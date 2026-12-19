// Two independent editor profiles and a shared directory. No real user settings.
internal static class LibraryTests
{
    static void Check(bool valid)
    {
        if (!valid) throw new InvalidOperationException("Recording folder assertion failed.");
    }

    static void Fails<T>(Action action) where T : Exception
    {
        try { action(); }
        catch (T) { return; }
        throw new Exception($"Expected {typeof(T).Name}.");
    }

    public static void Run(string snapshot, byte[] wave)
    {
        var temp = Directory.CreateTempSubdirectory("TD27-Library-");
        try
        {
            string PathFor(string name) => Path.Combine(temp.FullName, name);
            string config = PathFor("laptop.json");
            PreviewLibrary Laptop() => new(PathFor("laptop"), config);
            PreviewLibrary Desktop() => new(PathFor("desktop"), PathFor("desktop.json"));
            var laptop = Laptop();
            var shared = temp.CreateSubdirectory("Offline & Proberäume").FullName;
            Check(laptop.Index(false) is { isDefault: true, catalog.Length: 0, folderError: "" });
            var local = laptop.Store;
            var key = local.Register(snapshot);
            local.Save(key, 1, 16, wave);

            var cancelled = laptop.Propose(shared, false)!;
            Check(laptop.Propose(null, false) == null);
            Fails<InvalidOperationException>(() => laptop.Change(cancelled.token, true));
            var choice = laptop.Propose(shared, false)!;
            Fails<InvalidOperationException>(() => laptop.Change("bogus", true));
            Check(laptop.Store == local && !File.Exists(config));
            choice = laptop.Propose(shared, false)!;
            var saved = laptop.Change(choice.token, true);
            Check(saved is { copied: 1, catalog.Length: 1, isDefault: false, folderError: "" });
            Fails<InvalidOperationException>(() => laptop.Change(choice.token, false));
            Check(laptop.Store.Folder == shared && !laptop.Store.HardLinks);
            Check(local.Read(key, 1, 16).SequenceEqual(wave));
            Check(laptop.Propose(shared + Path.DirectorySeparatorChar, false)!.same);
            Check(Laptop().Folder == shared);

            var desktop = Desktop();
            Check(desktop.Index(false).isDefault);
            var view = desktop.Change(desktop.Propose(shared, false)!.token, false);
            Check(view is { copied: 0, catalog.Length: 1 } && !Directory.Exists(PathFor("desktop")));
            Check(Desktop().Store.Read(key, 1, 16).SequenceEqual(wave));
            laptop.Store.Save(key, 1, 32, wave);
            Check(desktop.Store.Read(key, 1, 32).SequenceEqual(wave));
            Check(desktop.Change(desktop.Propose(null, true)!.token, false).catalog.Length == 0);
            Check(Desktop().Index(false).isDefault && Laptop().Folder == shared);

            string missing = PathFor("disconnected");
            Fails<DirectoryNotFoundException>(() => laptop.Change(laptop.Propose(missing, false)!.token, true));
            Check(laptop.Folder == shared && Laptop().Folder == shared && !Directory.Exists(missing));
            Directory.Move(shared, missing);
            var offline = Laptop();
            Check(offline.Index(true) is { folderError.Length: > 0, isDefault: false, catalog.Length: 0 });
            Fails<DirectoryNotFoundException>(() => offline.Store.Register(snapshot));
            Check(!Directory.Exists(shared));
            Directory.Move(missing, shared);
            Check(offline.Index(false).catalog.Length == 1);
            Check(offline.Change(offline.Propose(null, true)!.token, true).copied == 1);
            Check(Laptop().Index(false) is { catalog.Length: 1, isDefault: true });

            File.WriteAllText(config, "broken");
            var broken = Laptop();
            Check(broken.Index(true) is { folderError.Length: > 0, isDefault: false });
            Fails<InvalidDataException>(() => broken.Store.EnsureFolder());
            Check(broken.Change(broken.Propose(null, true)!.token, false).isDefault);
            Check(Laptop().Index(false).folderError == "");
            Check(PreviewLibrary.Explain(new CloudPreviewException(), true).Contains("Immer auf diesem Gerät"));
            Check(PreviewLibrary.Explain(new CloudPreviewException(), false).Contains("Always keep on this device"));
            Console.WriteLine("PASS | two profiles, portable library, safe copy, cancellation, offline drive, reset and recovery");
        }
        finally { temp.Delete(recursive: true); }
    }
}
