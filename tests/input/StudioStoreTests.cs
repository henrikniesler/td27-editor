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
                "cables":{"0":"mono","1":"usb1","9":"usb2","15":"usb3","22":"stereo"},
                "rows":[{"name":"Tom 1","z":3,"pos":[2,4,50]},{"name":"Becken","z":4,"pos":[4,8,90]}]}}
                """;
            foreach (string invalid in new[] {
                layout.Replace("\"usb2\"", "\"usb1\""), layout.Replace("\"usb1\"", "\"usb4\""),
                layout.Replace("\"mono\"", "\"split\""), layout.Replace("\"mono\"", "null"),
                layout.Replace("\"22\":", "\"02\":"), layout.Replace("\"22\":", "\"23\":"),
                layout.Replace("\"22\":", "\"3\":"), layout.Replace("[3]", "[3,22]"),
                layout.Replace("\"splits\":[3],", "").Replace("\"22\":", "\"3\":"),
                """{"format":"TD27-Layout/1","layout":{"nt":0,"nc":0,"rows":[],"cables":[]}}""" })
                Fails<InvalidDataException>(() => desktop.Save("layout", "X", "", invalid));
            const string legacy = """
                {"format":"TD27-Layout/1","layout":{"nt":1,"nc":0,"rows":[{"name":"Tom 1","z":4}]}}
                """;
            var old = new StudioStore(temp.CreateSubdirectory("Legacy").FullName, false);
            var imported = old.Save("layout", "Legacy", "", legacy);
            Check(old.Read("layout", "Legacy", imported.revision) == legacy);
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
            SharedPresets(temp, layout, snapshot);
            SetLists(temp);
            Versions(temp, snapshot);
        }
        finally { temp.Delete(recursive: true); }
    }

    static void Versions(DirectoryInfo temp, string snapshot)
    {
        var pc = new StudioStore(temp.CreateSubdirectory("VersionsPC").FullName, false);
        var laptop = new StudioStore(temp.CreateSubdirectory("VersionsLaptop").FullName, false);
        var offline = new StudioStore(Path.Combine(temp.FullName, "MissingVersions"), false);
        const string label = "Live / Bühne 🥁";
        const string meta = """{"format":"TD27-KitVersion/1","time":1786000000001,"name":"Live / Bühne 🥁","reason":"manual","kit":""";
        string manual = meta + snapshot.Replace("[1,0,0,0,", "[76,105,118,101,") + "}";
        string auto = manual.Replace("manual", "edit").Replace(label, "").Replace("1786000000001", "1786000000002");
        string other = manual.Replace("module", "file");
        string expected = Convert.ToHexStringLower(System.Security.Cryptography.SHA256.HashData(
            System.Text.Encoding.UTF8.GetBytes(manual)));
        string dir = Path.Combine(pc.Folder, "KitVersions");
        Check(pc.Versions(0, out int skipped).Length == 0 && skipped == 0);
        Fails<FileNotFoundException>(() => pc.ReadVersion(0, expected));
        Fails<DirectoryNotFoundException>(() => offline.SaveVersion(0, manual));
        Fails<DirectoryNotFoundException>(() => offline.Versions(0, out _));
        Check(!Directory.Exists(offline.Folder));
        foreach (var invalid in new[] { -1, 100 })
            Fails<ArgumentOutOfRangeException>(() => pc.Versions(invalid, out _));
        foreach (var revision in new[] { "", "../escape", expected.ToUpperInvariant(), new string('g', 64) })
            Fails<InvalidDataException>(() => pc.ReadVersion(0, revision));
        foreach (string bad in new[] { "{}", "[", snapshot, manual.Replace("KitVersion/1", "KitVersion/2"),
            manual.Replace(label, ""), manual.Replace(label, new string('x', 73)), manual.Replace(label, @"\u0000"),
            manual.Replace("manual", "other"), manual.Replace("manual", "copy"),
            manual.Replace("1786000000001", "-1"), manual.Replace("1786000000001", "1.5"),
            manual.Replace("1786000000001", "9000000000000000"),
            manual.Replace("\"time\":", "\"time\":1,\"time\":"),
            manual.Replace("\"name\":", "\"path\":\"private\",\"name\":"),
            manual.Replace("\"slot\":0", "\"slot\":0,\"slot\":0"),
            manual.Replace("[76,105,118,101,", "[128,105,118,101,"),
            manual.Replace("8388608", "8388609"), manual.Replace("module", "other") })
            Fails<InvalidDataException>(() => pc.SaveVersion(0, bad));
        Fails<InvalidDataException>(() => pc.SaveVersion(1, manual));
        Check(!Directory.Exists(dir));

        var first = pc.SaveVersion(0, manual);
        string path = Path.Combine(dir, "001-" + expected + ".td27version");
        Check(first == new StudioStore.VersionEntry(expected, 1786000000001, label, "manual", "Live"));
        Check(File.ReadAllText(path) == manual);
        var date = new DateTime(2024, 6, 8, 12, 0, 0, DateTimeKind.Utc);
        File.SetLastWriteTimeUtc(path, date);
        Check(pc.SaveVersion(0, manual) == first && File.GetLastWriteTimeUtc(path) == date);
        Check(pc.List(out skipped).Length == 0 && skipped == 0 && laptop.CopyMissingFrom(pc) == 0);
        Check(!Directory.Exists(Path.Combine(laptop.Folder, "KitVersions")));

        // Simulate file sync. Equal display names and timestamps may refer to independent edits.
        var second = laptop.SaveVersion(0, other);
        var remote = Directory.CreateDirectory(Path.Combine(laptop.Folder, "KitVersions")).FullName;
        File.Copy(path, Path.Combine(remote, Path.GetFileName(path)));
        Check(laptop.ReadVersion(0, expected) == manual && first.revision != second.revision);
        Check(laptop.ReadVersion(0, second.revision) == other);
        Parallel.For(0, 4, _ => new StudioStore(laptop.Folder, false).SaveVersion(0, auto));
        var rows = laptop.Versions(0, out skipped);
        Check(rows.Length == 3 && skipped == 0 && rows[0].reason == "edit" && rows[0].name == "");
        Check(laptop.Versions(99, out skipped).Length == 0 && skipped == 0);
        Check(!Directory.EnumerateFiles(remote, "*.part").Any());

        // An external overwrite, conflict copy or wrong-slot file cannot be restored.
        File.WriteAllText(path, other);
        Fails<InvalidDataException>(() => pc.ReadVersion(0, expected));
        Fails<InvalidDataException>(() => pc.SaveVersion(0, manual));
        Check(File.ReadAllText(path) == other);
        File.WriteAllText(Path.Combine(dir, "001-" + expected + "-HOME.td27version"), manual);
        File.WriteAllText(Path.Combine(dir, "002-" + expected + ".td27version"), manual);
        Check(pc.Versions(0, out skipped).Length == 0 && skipped == 2);
        Check(pc.Versions(1, out skipped).Length == 0 && skipped == 1);
        Fails<InvalidDataException>(() => pc.ReadVersion(1, expected));
        File.Delete(path);
        Fails<FileNotFoundException>(() => pc.ReadVersion(0, expected));
        Check(pc.SaveVersion(0, manual) == first);
        Check(pc.Versions(0, out skipped).Single() == first && skipped == 1);
        Console.WriteLine("PASS | two-PC version history, Unicode, immutable retries, simultaneous writes, damaged files and folder isolation");
    }

    static void SetLists(DirectoryInfo temp)
    {
        var source = new StudioStore(temp.CreateSubdirectory("SetsPC").FullName, false);
        var target = new StudioStore(temp.CreateSubdirectory("SetsLaptop").FullName, false);
        const string row = """{"kit":0,"title":"Zoë 🎵","bpm":0,"notes":"Klick\nZwei Takte"}""";
        static string Show(string rows) => """{"format":"TD27-SetList/1","name":"Live","steps":[""" + rows + "]}";
        string full = Show(string.Join(",", Enumerable.Repeat(row, 32)));
        string last = Show(row.Replace(":0,", ":99,").Replace("bpm\":99", "bpm\":300"));
        string valid = Show(row);
        foreach (var bad in new[] { Show(""), Show(string.Join(",", Enumerable.Repeat(row, 33))),
            valid.Replace("List/1", "List/2"), valid.Replace("Live", ""), valid.Replace("Live", "Über"),
            valid.Replace("Live", "1234567890123"), valid.Replace("Live", " Live"),
            valid.Replace("Zoë", new string('x', 97)), valid.Replace("Zwei", new string('x', 769)),
            valid.Replace("Zoë", @"\n"), valid.Replace("Klick", @"\u0000"),
            valid.Replace("\"kit\":0", "\"kit\":100"), valid.Replace("\"kit\":0", "\"kit\":-1"),
            valid.Replace("\"bpm\":0", "\"bpm\":19"), valid.Replace("\"bpm\":0", "\"bpm\":301"),
            valid.Replace("\"bpm\":0", "\"bpm\":60.5"), valid.Replace("\"bpm\":0", "\"bpm\":\"92\""),
            valid.Replace("\"kit\"", "\"kit\":0,\"kit\""), valid.Replace("\"title\"", "\"instrument\""),
            valid.Replace("\"name\"", "\"path\":\"private\",\"name\"") })
            Fails<InvalidDataException>(() => source.Save("setlist", "Show", "", bad));

        var first = source.Save("setlist", "Bühne", "", full);
        Check(first.instrument == null && source.SetLists(out int skipped).Single() == first && skipped == 0);
        string dir = Path.Combine(source.Folder, "SetLists");
        Check(File.ReadAllText(Path.Combine(dir, "Bühne.td27set")) == full);
        File.WriteAllText(Path.Combine(dir, "broken.td27set"), Show(""));
        Check(source.List(out skipped).Single() == first && skipped == 1);
        Check(target.CopyMissingFrom(source) == 1 && target.SetLists(out skipped).Single() == first && skipped == 0);
        Fails<StudioConflictException>(() => source.Save("setlist", "BÜHNE", "", last));
        var updated = source.Save("setlist", first.name, first.revision, last);
        Fails<StudioConflictException>(() => source.Save("setlist", first.name, first.revision, valid));
        Fails<StudioConflictException>(() => source.Read("setlist", first.name, first.revision));
        Check(source.Read("setlist", first.name, updated.revision) == last);
        Check(target.CopyMissingFrom(source) == 0 && target.Read("setlist", first.name, first.revision) == full);
        Console.WriteLine("PASS | set lists, repeated kits, Unicode cues, validation, migration and revision conflicts");
    }

    static void SharedPresets(DirectoryInfo temp, string plain, string snapshot)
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
        Check(json.Contains("\"cables\":") && json.Contains("\"15\":\"usb3\""));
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
        SlotBindings(temp, plain, snapshot, capture, invalid, staged);
    }

    static void SlotBindings(DirectoryInfo temp, string plain, string snapshot, string capture, string invalid, string staged)
    {
        var pc = new StudioStore(temp.CreateSubdirectory("SlotPC").FullName, false);
        var laptop = new StudioStore(temp.CreateSubdirectory("SlotLaptop").FullName, false);
        const string plugin = "Test Drums";
        string slots = Path.Combine(pc.Folder, "KitPresets");
        foreach (var bad in new[] { "000", "1", "01", "0001", "101", "0+1", "٠٠١", "001-PC", "../001" })
        {
            Fails<ArgumentException>(() => pc.SaveSlot(bad, "", plugin, capture));
            Fails<ArgumentException>(() => pc.RemoveSlot(bad, "x"));
        }
        Fails<InvalidDataException>(() => pc.SaveSlot("001", "", plugin, invalid));
        Check(pc.Slots(out int skipped).Length == 0 && skipped == 0 && !Directory.Exists(slots));

        var kit = pc.Save("kit", "001", "", snapshot);
        var layout = pc.SaveWithInstrument("001", "", plain, plugin, capture);
        var first = pc.SaveSlot("001", "", plugin, capture);
        var last = pc.SaveSlot("100", "", plugin, capture);
        Check(pc.Slot("001") == first && pc.Slot("100") == last && pc.Slot("099") == null);
        Fails<ArgumentException>(() => pc.Slot("../001"));
        Check(first.kind == "slot" && first.name == "001" && first.instrument == layout.instrument &&
            last.instrument == first.instrument && last.revision != first.revision);
        string presets = Path.Combine(pc.Folder, "Instruments");
        string preset = Directory.EnumerateFiles(presets).Single();
        string json = pc.Read("slot", "001", first.revision);
        Check(json.Contains("TD27-KitPreset/1") && !json.Contains("layout") && !json.Contains("blocks") &&
            !json.Contains("capture.vstpreset") && File.ReadAllText(Path.Combine(slots, "001.td27vsti")) == json);
        Fails<InvalidDataException>(() => pc.Save("slot", "001", first.revision, json));
        Fails<StudioConflictException>(() => pc.SaveSlot("001", "", plugin, capture));
        Fails<StudioConflictException>(() => pc.RemoveSlot("001", ""));
        Fails<StudioConflictException>(() => pc.RemoveSlot("001", last.revision));

        // A slot index must work while unrelated documents and presets are in use.
        using (File.Open(Path.Combine(pc.Folder, "Kits", "001.td27kit"), FileMode.Open, FileAccess.Read, FileShare.None))
        using (File.Open(Path.Combine(pc.Folder, "Layouts", "001.td27layout"), FileMode.Open, FileAccess.Read, FileShare.None))
        using (File.Open(preset, FileMode.Open, FileAccess.Read, FileShare.None))
            Check(pc.Slots(out skipped).Length == 2 && skipped == 0);
        Check(pc.List(out skipped).Length == 4 && skipped == 0);
        Check(laptop.CopyMissingFrom(pc) == 4 && laptop.CopyMissingFrom(pc) == 0);
        Check(laptop.StageInstrument("100", last.revision, staged, "slot") == last.instrument);
        Check(File.ReadAllBytes(staged).SequenceEqual(File.ReadAllBytes(capture)));
        File.Delete(staged);

        // Different sounds on the same plug-in get independent snapshots.
        var changed = File.ReadAllBytes(capture);
        changed[48] ^= 0x40;
        var second = Path.Combine(temp.FullName, "second.vstpreset");
        File.WriteAllBytes(second, changed);
        var updated = pc.SaveSlot("001", first.revision, plugin, second);
        Check(updated.instrument!.digest != first.instrument!.digest);
        Fails<StudioConflictException>(() => pc.StageInstrument("001", first.revision, staged, "slot"));
        Fails<StudioConflictException>(() => pc.RemoveSlot("001", first.revision));
        Fails<StudioConflictException>(() => pc.SaveSlot("001", first.revision, plugin, capture));
        Check(laptop.CopyMissingFrom(pc) == 0 && laptop.Read("slot", "001", first.revision) == json);
        Check(pc.StageInstrument("001", updated.revision, staged, "slot") == updated.instrument);
        Check(File.ReadAllBytes(staged).SequenceEqual(changed));
        File.Delete(staged);
        Check(pc.RemoveSlot("001", updated.revision) && pc.RemoveSlot("100", last.revision));
        Fails<StudioConflictException>(() => pc.RemoveSlot("001", updated.revision));
        Check(!Directory.EnumerateFiles(slots).Any() && Directory.EnumerateFiles(presets).Count() == 2);
        Check(pc.Read("kit", "001", kit.revision) == snapshot &&
            pc.StageInstrument("001", layout.revision, staged) == layout.instrument);
        File.Delete(staged);

        // Renamed, malformed and computer-specific sync files must never be selected.
        File.WriteAllText(Path.Combine(slots, "001-PC.td27vsti"), json);
        File.WriteAllText(Path.Combine(slots, "002.td27vsti"), json);
        foreach (var bad in new[] { json.Replace("KitPreset/1", "KitPreset/2"), json.Replace("001", "000"),
            json.Replace("\"slot\":", "\"slot\":\"001\",\"slot\":"), json.Replace(plugin, "C:/private"),
            json.Replace("\"instrument\":", "\"output\":1,\"instrument\":") })
        {
            File.WriteAllText(Path.Combine(slots, "001.td27vsti"), bad);
            Check(pc.Slots(out skipped).Length == 0 && skipped == 3);
        }
        Check(!Directory.EnumerateFiles(slots, "*.part").Any() && !Directory.EnumerateFiles(slots, "*.lock").Any());
        Console.WriteLine("PASS | per-kit VSTi slot bindings, revision checks, independent layouts, shared presets and sync conflicts");
    }
}
