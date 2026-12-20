using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

internal sealed record InstrumentSetup(string Plugin, string Output, string? Input, int Latency, int Volume, string Host = "naudio");

// Device choices and trust decisions belong to this PC. Never deserialize
// these settings from a shared layout or resolve a DLL relative to its folder.
internal sealed class InstrumentProfiles(string directory)
{
    internal sealed record Trust(string Folder, string ClassId);
    sealed record Profile(InstrumentSetup Setup, Trust? Approved);

    static bool Same(string? a, string? b) => string.Equals(a, b, StringComparison.OrdinalIgnoreCase);
    internal static bool Matches(string? plugin, string name) =>
        !string.IsNullOrEmpty(plugin) && Path.IsPathFullyQualified(plugin) &&
        plugin.EndsWith(".vst3", StringComparison.OrdinalIgnoreCase) &&
        Same(Path.GetFileNameWithoutExtension(plugin), name);
    string FileFor(string name) => Path.Combine(directory,
        Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(name.ToUpperInvariant()))) + ".json");

    Profile? Read(string name)
    {
        try
        {
            var profile = JsonSerializer.Deserialize<Profile>(File.ReadAllBytes(FileFor(name)));
            return Matches(profile?.Setup?.Plugin, name) ? profile : null;
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or JsonException or ArgumentException)
        {
            return null;
        }
    }

    // Only successful local starts can establish a profile. Moving a plug-in
    // invalidates its old approval. A regular start preserves an existing link.
    public void Remember(InstrumentSetup setup, Trust? approval = null)
    {
        string name = Path.GetFileNameWithoutExtension(setup.Plugin);
        if (!Matches(setup.Plugin, name)) throw new InvalidDataException();
        var previous = Read(name);
        if (previous != null && Same(previous.Setup.Plugin, setup.Plugin))
            approval ??= previous.Approved;
        var next = new Profile(setup, approval);
        if (next == previous) return;
        Directory.CreateDirectory(directory);
        string file = FileFor(name), temp = file + "." + Guid.NewGuid().ToString("N") + ".part";
        try
        {
            File.WriteAllBytes(temp, JsonSerializer.SerializeToUtf8Bytes(next));
            File.Move(temp, file, overwrite: true);
        }
        finally { File.Delete(temp); }
    }

    public (InstrumentSetup? setup, bool approved) Resolve(SharedInstrument requested, string folder,
        InstrumentSetup? active, IEnumerable<string> installed, int volume, int latency)
    {
        var user = Read(requested.name);
        InstrumentSetup? setup = Matches(active?.Plugin, requested.name) ? active : user?.Setup;
        if (setup == null || !Path.Exists(setup.Plugin))
        {
            var matches = installed.Where(path => Matches(path, requested.name) && Path.Exists(path))
                .Distinct(StringComparer.OrdinalIgnoreCase).Take(2).ToArray();
            if (matches.Length != 1) return (null, false);
            setup = new(matches[0], "wasapi", null, Math.Clamp(latency, 5, 200), Math.Clamp(volume, 0, 35));
        }
        bool approved = user?.Approved is { } known && Same(setup.Plugin, user.Setup.Plugin) &&
            Same(folder, known.Folder) && Same(requested.classId, known.ClassId);
        if (active?.Volume == 0) setup = setup with { Volume = 0 };
        return (setup, approved);
    }
}
