using System.Text.Json;

internal static class LibraryPicker
{
    public static async Task<string?> Choose(IWin32Window owner, string initial, string description)
    {
        // Leave the WebView message callback before opening a modal dialog.
        await Task.Yield();
        if (!await Task.Run(() => Directory.Exists(initial))) initial = "";
        if (owner is Control { IsDisposed: true }) return null;
        using var picker = new FolderBrowserDialog
        {
            Description = description,
            UseDescriptionForTitle = true,
            InitialDirectory = initial,
            ShowNewFolderButton = true,
        };
        return picker.ShowDialog(owner) == DialogResult.OK ? picker.SelectedPath : null;
    }
}

internal sealed class StudioLibrary(string defaultPath, string? settingsPath)
    : LibraryFolder<StudioStore>(defaultPath, settingsPath, (path, local) => new(path, local))
{
    static object Scan(StudioStore store, bool isDefault, int copied = 0, bool listsOnly = false)
    {
        var entries = listsOnly ? store.SetLists(out int skipped) : store.List(out skipped);
        return new { folder = store.Folder, isDefault, entries, skipped, copied, folderError = "" };
    }

    public object Index(bool de, bool listsOnly = false)
    {
        try { return Scan(Store, IsDefault, listsOnly: listsOnly); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or InvalidDataException or
                                      ArgumentException or NotSupportedException)
        {
            string folderError = Folder == ""
                ? (de ? "Bitte den Ordner neu wählen." : "Please select the folder again.")
                : StudioBridge.Explain(e, de);
            return new { folder = Folder, isDefault = IsDefault, entries = Array.Empty<StudioStore.Entry>(), skipped = 0, folderError };
        }
    }

    public object Change(string token, bool copy) => Switch(token, (target, local) =>
    {
        int count = copy ? target.CopyMissingFrom(Store) : 0;
        return Scan(target, local, count);
    });
}

// Never accept a folder path from the renderer. The native picker issues a
// single-use token. Every read or replacement also checks the file revision.
internal sealed class StudioBridge(Action<object> reply, bool test, Form owner, LiveInstrument instrument,
    Func<bool> connected, Func<bool> usbBusy)
{
    static readonly string local = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "TD27-KitStudio");
    readonly StudioLibrary library = new(
        test ? Path.GetFullPath("test-studio") : Path.Combine(local, "StudioFiles"),
        test ? null : Path.Combine(local, "studio-folder.json"));
    public bool Working { get; private set; }
    int recallGeneration;
    Task? standbyWork;

    internal static string Explain(Exception e, bool de) => e switch
    {
        PresetUnavailableException => e.Message,
        StudioConflictException => de
            ? "Name belegt oder Datei geändert. Bitte aktualisieren oder einen neuen Namen wählen."
            : "Name in use or file changed. Refresh or choose another name.",
        ArgumentException => de
            ? "Gültigen Windows-Dateinamen mit 1–80 Zeichen eingeben."
            : "Enter a valid Windows file name with 1–80 characters.",
        CloudPreviewException => de
            ? "Datei nur online verfügbar. Im Explorer „Immer auf diesem Gerät behalten“ wählen und nach der Synchronisierung aktualisieren."
            : "Online-only file. Choose “Always keep on this device” in Explorer and refresh after sync.",
        InvalidDataException => de
            ? "Ungültige Datei oder Ordnerstruktur. Bitte Auswahl prüfen."
            : "Invalid file or folder structure. Please check the selection.",
        UnauthorizedAccessException => de ? "Kein Zugriff auf den Ordner." : "Cannot access the folder.",
        InvalidOperationException => de ? "Bitte erneut auswählen." : "Please make a new selection.",
        _ => PreviewLibrary.Explain(e, de),
    };

    public async void Command(JsonElement data, bool capturing)
    {
        long request = 0;
        bool de = false, started = false, writingVersion = false;
        try
        {
            request = data.GetProperty("request").GetInt64();
            de = data.TryGetProperty("lang", out var lang) && lang.ValueEquals("de");
            string Text(string key) => data.GetProperty(key).GetString() ?? "";
            string op = Text("op");
            if (op == "historyFolder")
            {
                var location = new { folder = library.Folder, isDefault = library.IsDefault };
                if (!owner.IsDisposed) reply(new { type = "studioReply", request, result = location });
                return;
            }
            if (op is "historyList" or "historySave" or "historyRead")
            {
                // This is an equality check against the native picker, never a path
                // to open. A queued upload cannot follow a later folder change.
                var store = library.Store;
                if (Text("folder") != store.Folder) throw new InvalidOperationException();
                int slot = data.GetProperty("slot").GetInt32();
                writingVersion = op == "historySave";
                object history = await Task.Run<object>(() =>
                {
                    if (op == "historySave") return store.SaveVersion(slot, Text("json"));
                    if (op == "historyRead") return store.ReadVersion(slot, Text("revision"));
                    var entries = store.Versions(slot, out int skipped);
                    return new { entries, skipped };
                });
                if (!owner.IsDisposed) reply(new { type = "studioReply", request, result = history });
                return;
            }
            // Obsolete kit changes can cancel staging, even during a read or
            // the first-use prompt. Never interrupt a manual layout recall.
            if (op == "cancelSlot")
            {
                ++recallGeneration;
                if (!owner.IsDisposed) reply(new { type = "studioReply", request, result = true });
                return;
            }
            if (op == "soundcheck")
            {
                var list = data.GetProperty("names");
                if (list.GetArrayLength() is < 1 or > 32) throw new InvalidDataException();
                var names = list.EnumerateArray().Select(v => v.GetString() ?? "").Distinct().ToArray();
                var reports = await instrument.CheckSlots(library.Store, names);
                if (!owner.IsDisposed) reply(new { type = "studioReply", request, result = reports });
                return;
            }
            if (op == "slots")
            {
                var store = library.Store;
                string? number = data.TryGetProperty("name", out var selected) ? selected.GetString() : null;
                var snapshot = await Task.Run(() =>
                {
                    int skipped = 0;
                    StudioStore.Entry[] entries = number == null ? store.Slots(out skipped) :
                        store.Slot(number) is { } entry ? [entry] : [];
                    return new { folder = store.Folder, entries, skipped };
                });
                if (!owner.IsDisposed) reply(new { type = "studioReply", request, result = snapshot });
                return;
            }
            if (Working || capturing) throw new IOException(de ? "Editor beschäftigt." : "Editor busy.");
            // Loading a second instance can take seconds. Keep the editor,
            // playback, normal file reads and window close available meanwhile.
            if (op is "prepareSlot" or "discardStandby")
            {
                if (test || standbyWork != null) throw new InvalidOperationException();
                Task<string> operation = op == "prepareSlot"
                    ? instrument.PrepareSlot(library.Store, Text("name"), Text("revision"), usbBusy)
                    : Discard();
                standbyWork = operation;
                string status;
                try { status = await operation; }
                finally { standbyWork = null; }
                if (!owner.IsDisposed) reply(new { type = "studioReply", request, result = status });
                return;
            }
            Working = started = true;
            object? result;
            string mode = data.TryGetProperty("mode", out var value) ? value.GetString() ?? "none" : "none";
            if (op == "save" && mode != "none" && (Text("kind") != "layout" || mode is not ("live" or "local" or "keep")))
                throw new InvalidDataException();
            if (op == "pick")
            {
                bool reset = data.GetProperty("useDefault").GetBoolean();
                string? chosen = null;
                if (!reset && !test)
                    chosen = await LibraryPicker.Choose(owner, library.Folder,
                        de ? "Ordner für Kits, Aufbauten und Setlisten wählen" : "Choose the folder for kits, layouts and set lists");
#if DEBUG
                if (test && !reset && Directory.Exists("test-shared")) chosen = Path.GetFullPath("test-shared");
#endif
                result = library.Propose(chosen, reset);
            }
            else if (op is "recall" or "recallSlot" or "saveSlot" || (op == "save" && mode is "live" or "local"))
            {
                if (test) throw new PresetUnavailableException("Test mode");
                int generation = recallGeneration;
                if (standbyWork != null) await standbyWork.ConfigureAwait(ConfigureAwaitOptions.SuppressThrowing |
                    ConfigureAwaitOptions.ContinueOnCapturedContext);
                if (op is "recall" or "recallSlot")
                {
                    int Number(string key, int fallback) =>
                        data.TryGetProperty(key, out var item) && item.TryGetInt32(out int n) ? n : fallback;
                    result = await instrument.RecallShared(library.Store, Text("name"), Text("revision"),
                        connected, usbBusy, Number("volume", 35), Number("latency", 20), de,
                        op == "recallSlot" ? "slot" : "layout",
                        () => op == "recallSlot" && generation != recallGeneration,
                        useStandby: data.TryGetProperty("preloaded", out var preload) && preload.ValueKind == JsonValueKind.True);
                }
                else if (op == "saveSlot")
                    result = await instrument.SharePreset(library.Store, Text("name"), Text("revision"),
                        "", data, true, de, "slot");
                else result = await instrument.SharePreset(library.Store, Text("name"), Text("revision"),
                    Text("json"), data, mode == "live", de);
            }
            else
            {
                result = await Task.Run<object>(() => op switch
                {
                    "index" => library.Index(de),
                    "setlists" => library.Index(de, listsOnly: true),
                    "change" => library.Change(Text("token"), data.GetProperty("copy").GetBoolean()),
                    "read" => library.Store.Read(Text("kind"), Text("name"), Text("revision")),
                    "removeSlot" => library.Store.RemoveSlot(Text("name"), Text("revision")),
                    "save" when mode == "keep" => library.Store.SaveKeepingInstrument(Text("name"), Text("revision"), Text("json")),
                    "save" => library.Store.Save(Text("kind"), Text("name"), Text("revision"), Text("json")),
                    _ => throw new InvalidOperationException(),
                });
            }
            if (!owner.IsDisposed) reply(new { type = "studioReply", request, result });
        }
        catch (Exception e)
        {
            var code = e switch { StudioConflictException => "conflict", PresetUnavailableException => "preset",
                InvalidDataException when writingVersion => "invalid",
                ArgumentException => "name", _ => "file" };
            if (!owner.IsDisposed) reply(new { type = "studioReply", request, error = Explain(e, de), code });
        }
        finally { if (started) Working = false; }
    }

    async Task<string> Discard() => await instrument.DiscardStandby() ? "discarded" : "failed";
}
