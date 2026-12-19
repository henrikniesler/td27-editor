using System.Text.Json;

// Store only the local folder pointer on this PC. Files in the shared folder
// never contain the other computer's path. Only a native choice can be committed.
internal abstract class LibraryFolder<T> where T : class
{
    internal sealed record Choice(string folder, bool isDefault, bool same, string token);
    sealed record Selection(T store, string folder, bool isDefault);
    readonly Func<string, bool, T> open;
    readonly string defaultFolder;
    readonly string? settings;
    Choice? pending;
    Selection? current;
    public T Store => current?.store ?? throw new InvalidDataException("Invalid folder setting.");
    public string Folder => current?.folder ?? "";
    public bool IsDefault => current?.isDefault == true;
    bool DefaultPath(string path) => string.Equals(defaultFolder, path, StringComparison.OrdinalIgnoreCase);

    protected LibraryFolder(string defaultPath, string? settingsPath, Func<string, bool, T> open)
    {
        this.open = open;
        defaultFolder = Normalize(defaultPath);
        settings = settingsPath;
        current = new(open(defaultFolder, true), defaultFolder, true);
        if (settings == null) return;
        try
        {
            var stored = JsonSerializer.Deserialize<string>(File.ReadAllText(settings));
            if (stored != "")
            {
                string path = Normalize(stored);
                bool local = DefaultPath(path);
                current = new(open(path, local), path, local);
            }
        }
        catch (Exception e) when (e is FileNotFoundException or DirectoryNotFoundException) { }
        catch (Exception e) when (e is JsonException or IOException or UnauthorizedAccessException or
                                      ArgumentException or InvalidDataException or NotSupportedException)
        {
            // A broken setting must not silently divert writes to another disk.
            current = null;
        }
    }

    static string Normalize(string? path)
    {
        if (string.IsNullOrWhiteSpace(path) || !Path.IsPathFullyQualified(path))
            throw new InvalidDataException("Invalid folder.");
        return Path.TrimEndingDirectorySeparator(Path.GetFullPath(path));
    }

    public Choice? Propose(string? selected, bool useDefault)
    {
        pending = null;
        if (!useDefault && selected == null) return null;
        string folder = useDefault ? defaultFolder : Normalize(selected);
        bool same = string.Equals(folder, Folder, StringComparison.OrdinalIgnoreCase);
        var choice = new Choice(folder, DefaultPath(folder), same, Guid.NewGuid().ToString("N"));
        if (!same) pending = choice;
        return choice;
    }

    protected TResult Switch<TResult>(string token, Func<T, bool, TResult> prepare)
    {
        var choice = pending;
        pending = null;
        if (choice == null || choice.token != token) throw new InvalidOperationException("Select the folder again.");
        var target = open(choice.folder, choice.isDefault);
        var result = prepare(target, choice.isDefault);
        if (settings != null)
        {
            Directory.CreateDirectory(Path.GetDirectoryName(settings)!);
            string tmp = settings + "." + Guid.NewGuid().ToString("N") + ".tmp";
            try
            {
                File.WriteAllText(tmp, JsonSerializer.Serialize(choice.isDefault ? "" : choice.folder));
                File.Move(tmp, settings, overwrite: true);
            }
            finally { if (File.Exists(tmp)) File.Delete(tmp); }
        }
        current = new(target, choice.folder, choice.isDefault);
        return result;
    }
}
