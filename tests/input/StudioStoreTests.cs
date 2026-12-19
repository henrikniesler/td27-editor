// Two independent editor profiles and one synthetic library. No real user files.
internal static class StudioStoreTests
{
    static void Check(bool ok)
    {
        if (!ok) throw new InvalidOperationException("Studio document assertion failed.");
    }

    static void Fails<T>(Action action) where T : Exception
    {
        try { action(); }
        catch (T) { return; }
        throw new Exception($"Expected {typeof(T).Name}.");
    }

    public static void Run(string snapshot)
    {
        var temp = Directory.CreateTempSubdirectory("TD27-Studio-");
        try
        {
            string local = Path.Combine(temp.FullName, "Local");
            string shared = temp.CreateSubdirectory("Band & Proberäume").FullName;
            string absent = Path.Combine(temp.FullName, "Disconnected");
            var unavailable = new StudioStore(absent, isDefault: false);
            Fails<DirectoryNotFoundException>(() => unavailable.List(out _));
            Fails<DirectoryNotFoundException>(() => unavailable.Save("kit", "Test", "", snapshot));
            Check(!Directory.Exists(absent));
            var desktop = new StudioStore(local, isDefault: true);
            var laptop = new StudioStore(shared, isDefault: false);
            Check(desktop.List(out int skipped).Length == 0 && skipped == 0 && !Directory.Exists(local));

            const string layout = """
                {"format":"TD27-Layout/1","layout":{"nt":1,"nc":1,"left":false,"graphite":true,
                "fixed":{"0":[10,20,50],"1":[47,62,54],"9":[50,35,42]},"splits":[3],
                "rows":[{"name":"Tom 1","z":3,"pos":[2,4,50]},{"name":"Becken","z":4,"pos":[4,8,90]}]}}
                """;
            foreach (string invalid in new[] { "", ".", "..", " test", "bad.", "a/b", @"a\b", @"C:\file", "a:b",
                "a?", "foo*", "NUL", "a\nb", "con.Ini", "PRN .2", "Com1", "LPT¹", "CONOUT$", "X\u202Etxt", new string('x', 81) })
                Fails<ArgumentException>(() => StudioStore.ValidateName(invalid));
            Fails<ArgumentException>(() => desktop.Save("kit", "../Escape", "", snapshot));
            Fails<ArgumentException>(() => desktop.Save("layouts", "X", "", layout));
            Fails<InvalidDataException>(() => desktop.Save("kit", "X", "", layout));
            Fails<InvalidDataException>(() => desktop.Save("kit", "X", "", snapshot.Replace("module", "unknown")));
            Fails<InvalidDataException>(() => desktop.Save("kit", "X", "", snapshot.Replace("\"blocks\":", "\"missing\":")));
            foreach (string invalid in new[] { "{}", layout.Replace("Layout/1", "Layout/2"),
                layout.Replace("\"layout\":", "\"instrument\":{\"id\":\"local\"},\"layout\":"),
                layout.Replace("\"nt\":", "\"vstPath\":\"private\",\"nt\":"),
                layout.Replace("\"z\":3", "\"z\":3,\"preset\":\"private\""),
                layout.Replace("\"nt\":1", "\"nt\":1,\"nt\":1") })
                Fails<InvalidDataException>(() => desktop.Save("layout", "X", "", invalid));
            Check(!Directory.Exists(local));

            const string name = "Pröberaum 日本 🥁";
            string demo = snapshot.Replace("module", "demo"), file = snapshot.Replace("module", "file");
            var kit = desktop.Save("kit", name, "", snapshot);
            var setup = desktop.Save("layout", name, "", layout);
            Check(kit.kind == "kit" && kit.name == name && kit.revision.Length == 64 && kit.updated > 0);
            Check(desktop.Read("kit", name, kit.revision) == snapshot);
            Check(desktop.Read("layout", name, setup.revision) == layout);
            Fails<StudioConflictException>(() => desktop.Save("kit", name.ToUpperInvariant(), "", file));
            Fails<StudioConflictException>(() => desktop.Save("layout", name.Normalize(System.Text.NormalizationForm.FormD), "", layout));
            Fails<StudioConflictException>(() => desktop.Read("kit", name, ""));
            var edited = desktop.Save("kit", name, kit.revision, demo);
            Check(edited.revision != kit.revision);
            Fails<StudioConflictException>(() => desktop.Save("kit", name, kit.revision, file));
            Fails<StudioConflictException>(() => desktop.Read("kit", name, kit.revision));
            Check(desktop.Read("kit", name, edited.revision) == demo);

            string kitPath = Path.Combine(local, "Kits", name + ".td27kit");
            string layoutPath = Path.Combine(local, "Layouts", name + ".td27layout");
            Check(File.ReadAllText(kitPath) == demo && File.ReadAllText(layoutPath) == layout);
            var date = new DateTime(2024, 6, 8, 12, 0, 0, DateTimeKind.Utc);
            File.SetLastWriteTimeUtc(layoutPath, date);
            File.WriteAllText(Path.Combine(local, "Kits", "broken.td27kit"), "{}");
            File.WriteAllText(Path.Combine(local, "Layouts", "secret.td27layout"), """{"instrument":"local"}""");
            File.WriteAllText(Path.Combine(local, "Kits", "other.txt"), snapshot);
            Check(desktop.List(out skipped).Length == 2 && skipped == 2);
            var collision = laptop.Save("kit", name.ToLowerInvariant(), "", file);
            Check(laptop.CopyMissingFrom(desktop) == 1 && laptop.CopyMissingFrom(desktop) == 0);
            Check(laptop.List(out skipped).Length == 2 && skipped == 0);
            Check(laptop.Read("kit", name, collision.revision) == file);
            Check(File.GetLastWriteTimeUtc(Path.Combine(shared, "Layouts", name + ".td27layout")) == date);
            using (File.Open(layoutPath, FileMode.Open, FileAccess.Read, FileShare.None))
                Check(laptop.Read("layout", name, setup.revision) == layout);
            Check(File.ReadAllText(kitPath) == demo && File.ReadAllText(layoutPath) == layout);

            // Two editors using the same baseline must not silently overwrite each other.
            int successful = 0;
            Parallel.ForEach(new[] { demo, snapshot }, data =>
            {
                var other = new StudioStore(shared, isDefault: false);
                try { other.Save("kit", name, collision.revision, data); Interlocked.Increment(ref successful); }
                catch (StudioConflictException) { }
            });
            Check(successful == 1 && laptop.List(out skipped).Length == 2 && skipped == 0);
            Check(!Directory.EnumerateFiles(shared, "*.part", SearchOption.AllDirectories).Any());
            Check(!Directory.EnumerateFiles(shared, "*.lock", SearchOption.AllDirectories).Any());
            File.Delete(kitPath);
            Fails<StudioConflictException>(() => desktop.Save("kit", name, edited.revision, file));
            Check(!File.Exists(kitPath));
            Console.WriteLine("PASS | portable kits and layouts, Unicode, isolation, migration, timestamps and competing revisions");
        }
        finally { temp.Delete(recursive: true); }
    }
}
