// Empty marker files simulate a locally discovered plug-in. No module is loaded.
internal static class ProfileTests
{
    static void Check(bool ok)
    {
        if (!ok) throw new Exception("Local VSTi pairing failed.");
    }

    public static void Run()
    {
        var temp = Directory.CreateTempSubdirectory("TD27-Profiles-");
        try
        {
            string Local(string part) => temp.CreateSubdirectory(part).FullName;
            string Module(string part)
            {
                string path = Path.Combine(Local(part), "Drums.vst3");
                File.WriteAllBytes(path, []);
                return path;
            }
            var home = Module("home");
            var laptop = Module("laptop");
            var profiles = new InstrumentProfiles(Local("preferences"));
            var reference = new SharedInstrument("Drums", new string('A', 32), new string('b', 64));
            string library = Local("shared");
            var local = new InstrumentSetup(laptop, "asio:Local", "Pads", 10, 25, "native");
            var other = local with { Plugin = home, Output = "wasapi", Volume = 0 };
            Check(profiles.Resolve(reference, library, null, [], 35, 40).setup == null);
            Check(profiles.Resolve(reference, library, null, [home, laptop], 35, 40).setup == null);
            var (initial, approved) = profiles.Resolve(reference, library, null, [laptop], 99, 40);
            Check(!approved && initial is { Output: "wasapi", Input: null, Volume: 35, Latency: 40 });
            profiles.Remember(local);
            Check(profiles.Resolve(reference, library, null, [home], 35, 40) == (local, false));
            profiles.Remember(local, new(library, reference.classId));
            Check(profiles.Resolve(reference, library, null, [home], 35, 40) == (local, true));
            Check(!profiles.Resolve(reference, library, other, [], 35, 40).approved);
            Check(!profiles.Resolve(reference, Local("new"), null, [], 35, 40).approved);
            Check(!profiles.Resolve(reference with { classId = new string('C', 32) }, library, null, [], 35, 40).approved);
            Check(profiles.Resolve(reference, library, local with { Volume = 0 }, [], 35, 40).setup?.Volume == 0);
            profiles.Remember(local with { Latency = 20 });
            Check(profiles.Resolve(reference, library, null, [], 35, 40) == (local with { Latency = 20 }, true));
            File.Delete(laptop);
            Check(profiles.Resolve(reference, library, null, [], 35, 40).setup == null);
            Check(!profiles.Resolve(reference, library, null, [home], 35, 40).approved);
            Check(!Directory.EnumerateFileSystemEntries(library).Any());
            Console.WriteLine("PASS | per-PC host and device preferences, missing or ambiguous VSTi, folder and class approval");
        }
        finally { temp.Delete(recursive: true); }
    }
}
