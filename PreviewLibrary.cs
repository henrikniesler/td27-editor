using System.Text.Json;

// Only the local pointer belongs to this PC. A shared library contains the
// existing self-contained kit snapshots and WAVs, without machine-specific paths.
internal sealed class PreviewLibrary
{
    internal sealed record Choice(string folder, bool isDefault, bool same, string token);
    internal sealed record IndexInfo(object[] catalog, long free, string folder, bool isDefault,
        string folderError = "", int copied = 0);

    readonly string defaultFolder;
    readonly string? settings;
    Choice? pending;
    PreviewStore? current;
    public PreviewStore Store => current ?? throw new InvalidDataException("Invalid recording folder setting.");
    public string Folder => current?.Folder ?? "";
    bool IsDefault(string path) => string.Equals(defaultFolder, path, StringComparison.OrdinalIgnoreCase);

    public PreviewLibrary(string defaultPath, string? settingsPath)
    {
        defaultFolder = Normalize(defaultPath);
        settings = settingsPath;
        current = new(defaultFolder);
        if (settings == null) return;
        try
        {
            var stored = JsonSerializer.Deserialize<string>(File.ReadAllText(settings));
            if (stored != "") current = Open(Normalize(stored));
        }
        catch (Exception e) when (e is FileNotFoundException or DirectoryNotFoundException) { }
        catch (Exception e) when (e is JsonException or IOException or UnauthorizedAccessException or
                                      ArgumentException or InvalidDataException or NotSupportedException)
        {
            // A broken setting must not silently divert a new session to another disk.
            current = null;
        }
    }

    static string Normalize(string? path)
    {
        if (string.IsNullOrWhiteSpace(path) || !Path.IsPathFullyQualified(path))
            throw new InvalidDataException("Invalid recording folder.");
        return Path.TrimEndingDirectorySeparator(Path.GetFullPath(path));
    }

    PreviewStore Open(string path) => new(path, allowHardLinks: IsDefault(path));

    // The WebView can confirm a native selection once. It cannot submit a path.
    public Choice? Propose(string? selected, bool useDefault)
    {
        pending = null;
        if (!useDefault && selected == null) return null;
        string folder = useDefault ? defaultFolder : Normalize(selected);
        bool same = string.Equals(folder, Folder, StringComparison.OrdinalIgnoreCase);
        var choice = new Choice(folder, IsDefault(folder), same, Guid.NewGuid().ToString("N"));
        if (!same) pending = choice;
        return choice;
    }

    static IndexInfo Scan(PreviewStore source, bool isDefault, int copied = 0) =>
        new(source.Catalog(), source.Free, source.Folder, isDefault, copied: copied);

    public static string Explain(Exception e, bool de) => e switch
    {
        CloudPreviewException => de
            ? "Aufnahmen sind nur online verfügbar. Im Explorer „Immer auf diesem Gerät behalten“ wählen, Synchronisierung abwarten und aktualisieren."
            : "Some recordings are online-only. Select “Always keep on this device” in File Explorer, wait for sync and refresh.",
        DirectoryNotFoundException or DriveNotFoundException => de
            ? "Ordner nicht erreichbar. Laufwerk oder Synchronisierung prüfen und aktualisieren."
            : "Folder unavailable. Check the drive or sync status and refresh.",
        UnauthorizedAccessException => de ? "Kein Zugriff auf den Aufnahmeordner." : "Cannot access the recording folder.",
        _ => e.Message,
    };

    public IndexInfo Index(bool de)
    {
        var source = current;
        bool isDefault = source != null && IsDefault(source.Folder);
        if (source == null)
            return new([], 0, "", false, de ? "Bitte den Aufnahmeordner neu wählen." : "Please select the recording folder again.");
        try { return Scan(source, isDefault); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or InvalidDataException or ArgumentException or NotSupportedException)
        {
            return new([], 0, source.Folder, isDefault, Explain(e, de));
        }
    }

    public IndexInfo Change(string token, bool copy)
    {
        var choice = pending;
        pending = null;
        if (choice == null || choice.token != token) throw new InvalidOperationException("Select the folder again.");
        var target = Open(choice.folder);
        target.EnsureFolder();
        int copied = copy ? target.CopyMissingFrom(Store) : 0;
        var result = Scan(target, choice.isDefault, copied);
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
        current = target;
        return result;
    }
}
