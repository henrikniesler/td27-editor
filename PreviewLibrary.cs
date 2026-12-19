// A shared recording library contains the existing self-contained kit snapshots and WAVs.
internal sealed class PreviewLibrary(string defaultPath, string? settingsPath)
    : LibraryFolder<PreviewStore>(defaultPath, settingsPath, (path, local) => new(path, allowHardLinks: local))
{
    internal sealed record IndexInfo(object[] catalog, long free, string folder, bool isDefault,
        string folderError = "", int copied = 0);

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
        if (Folder.Length == 0)
            return new([], 0, "", false, de ? "Bitte den Aufnahmeordner neu wählen." : "Please select the recording folder again.");
        var source = Store;
        bool isDefault = IsDefault;
        try { return Scan(source, isDefault); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or InvalidDataException or ArgumentException or NotSupportedException)
        {
            return new([], 0, source.Folder, isDefault, Explain(e, de));
        }
    }

    public IndexInfo Change(string token, bool copy) => Switch(token, (target, local) =>
    {
        target.EnsureFolder();
        int copied = copy ? target.CopyMissingFrom(Store) : 0;
        return Scan(target, local, copied);
    });
}
