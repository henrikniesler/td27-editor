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
            SharedPresets(temp, layout);
        }
        finally { temp.Delete(recursive: true); }
    }

    static void SharedPresets(DirectoryInfo temp, string plain)
    {
        // Equivalent to Vst3Preset.Write for synthetic Comp = {1..5}, Cont = {6..8}.
        // No VST plug-in or host is loaded.
        const string classId = "67452301AB89EFCD0123456789ABCDEF";
        byte[] fixture = Convert.FromHexString(
            "56535433010000003637343532333031414238394546434430313233343536373839414243444546" +
            "380000000000000001020304050607084C69737402000000436F6D7030000000000000000500000000000000" +
            "436F6E7435000000000000000300000000000000");
        var local = temp.CreateSubdirectory("Native").FullName;
        var source = new StudioStore(temp.CreateSubdirectory("Stage").FullName, false);
        var target = new StudioStore(temp.CreateSubdirectory("StageCopy").FullName, false);
        string capture = Path.Combine(local, "capture.vstpreset");
        string staged = Path.Combine(local, "staged.vstpreset");
        string invalid = Path.Combine(local, "invalid.vstpreset");
        string digest = Convert.ToHexStringLower(System.Security.Cryptography.SHA256.HashData(fixture));
        var expected = new SharedInstrument("Test Drums", classId, digest);
        File.WriteAllBytes(capture, fixture);
        Check(PortablePreset.ReadClassId(capture) == classId);
        foreach (var (position, value) in new (int, byte)[] {
            (0, 0), (4, 2), (8, 0xff), (40, 47), (56, 1), (60, 3), (64, 0),
            (68, 0), (76, 0), (88, 52), (96, 7) })
        {
            var bad = fixture.ToArray();
            bad[position] = value;
            File.WriteAllBytes(invalid, bad);
            Fails<InvalidDataException>(() => PortablePreset.ReadClassId(invalid));
        }
        File.WriteAllBytes(invalid, fixture[..^1]);
        Fails<InvalidDataException>(() => source.SaveWithInstrument("Show", "", plain, expected.name, invalid));
        Fails<InvalidDataException>(() => source.SaveWithInstrument("Show", "", plain, capture, capture));
        Check(source.List(out _).Length == 0);

        var item = source.SaveWithInstrument("Show", "", plain, expected.name, capture);
        Check(item.instrument == expected && source.List(out _).Single() == item);
        string folder = Path.Combine(source.Folder, "Instruments");
        string state = Path.Combine(folder, digest + ".vstpreset");
        string json = source.Read(item.kind, item.name, item.revision);
        Check(json.Contains("TD27-Layout/2") && json.Contains(classId) && json.Contains(digest));
        Check(!json.Contains(local) && !json.Contains("capture.vstpreset") && File.ReadAllBytes(state).SequenceEqual(fixture));
        Fails<InvalidDataException>(() => source.Save("layout", "Foreign", "", json));
        Fails<InvalidDataException>(() => source.SaveWithInstrument("Foreign", "", json, expected.name, capture));
        Fails<InvalidDataException>(() => source.SaveKeepingInstrument("Show", item.revision, json));
        var changed = source.SaveKeepingInstrument("Show", item.revision, plain.Replace("Tom 1", "Tom 2"));
        Check(changed.revision != item.revision && changed.instrument == expected);
        Fails<StudioConflictException>(() => source.StageInstrument("Show", item.revision, staged));
        Fails<StudioConflictException>(() => source.SaveKeepingInstrument("Show", item.revision, plain));
        Check(!File.Exists(staged) && target.CopyMissingFrom(source) == 1);
        Check(target.StageInstrument("Show", changed.revision, staged) == expected);
        Check(File.ReadAllBytes(staged).SequenceEqual(fixture));
        Fails<IOException>(() => target.StageInstrument("Show", changed.revision, staged));
        Fails<InvalidDataException>(() => target.StageInstrument("Show", changed.revision, staged + ".json"));
        File.Delete(staged);

        var altered = fixture.ToArray();
        altered[49] ^= 0x10;
        File.WriteAllBytes(state, altered);
        Fails<InvalidDataException>(() => source.StageInstrument("Show", changed.revision, staged));
        Fails<InvalidDataException>(() => source.SaveWithInstrument("Duplicate", "", plain, expected.name, capture));
        Check(source.List(out _).Single() == changed && !File.Exists(staged));
        File.Delete(state);
        Check(target.CopyMissingFrom(source) == 0); // No preset lookup for an existing layout.
        Check(target.StageInstrument("Show", changed.revision, staged) == expected);
        File.Delete(staged);
        Check(source.List(out _).Single() == changed && source.Read("layout", "Show", changed.revision).Contains("Tom 2"));
        Fails<FileNotFoundException>(() => source.StageInstrument("Show", changed.revision, staged));
        var empty = new StudioStore(temp.CreateSubdirectory("MissingPreset").FullName, false);
        Fails<FileNotFoundException>(() => empty.CopyMissingFrom(source));
        Check(empty.List(out _).Length == 0);
        var preserved = source.SaveKeepingInstrument("Show", changed.revision, plain);
        Check(preserved.instrument == expected);
        var restored = source.SaveWithInstrument("Show", preserved.revision, plain, expected.name, capture);
        Check(restored.instrument == expected && File.ReadAllBytes(state).SequenceEqual(fixture));
        source.SaveWithInstrument("Live", "", plain, expected.name, capture);
        Check(Directory.EnumerateFiles(folder).Count() == 1);

        string file = Path.Combine(source.Folder, "Layouts", "Show.td27layout");
        File.WriteAllText(file, json.Replace(classId, new string('A', 32)));
        var mismatched = source.List(out _).Single(x => x.name == "Show");
        Fails<InvalidDataException>(() => source.StageInstrument("Show", mismatched.revision, staged));
        foreach (string bad in new[] { json.Replace(digest, "../other"), json.Replace(classId, "bad"),
            json.Replace("Test Drums", "C:/private"), json.Replace("\"classId\":", "\"output\":1,\"classId\":") })
        {
            File.WriteAllText(file, bad);
            Check(source.List(out int skipped).Length == 1 && skipped == 1);
        }
        Check(!Directory.EnumerateFiles(temp.FullName, "*.part", SearchOption.AllDirectories).Any());
        Console.WriteLine("PASS | synthetic VST3 integrity, deduplication, safe staging, layout portability and missing presets");
    }
}
