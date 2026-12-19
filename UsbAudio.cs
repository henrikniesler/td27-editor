using System.Runtime.InteropServices;
using System.Text.Json;

// All device lifetime changes run on the editor STA. Only immutable takes and
// file lookups cross to the worker pool. No audio failure tears down MIDI.
internal sealed class UsbAudio : IDisposable
{
    [DllImport("kernel32.dll")] static extern uint SetThreadExecutionState(uint flags);
    readonly Action<object> reply;
    readonly bool test;
    readonly IWin32Window owner;
    readonly PreviewLibrary library;
    PreviewStore store => library.Store;
    int writes;
    readonly System.Windows.Forms.Timer poll = new() { Interval = 90 };
    AudioInput? input;
    MonitorOutput? output;
    string? inputKey;
    int inputPair;
    bool disposed;
    string? captureFault;
    string? kitKey;
    byte[]? pendingAudio;
    (int zone, int velocity)? take;
    bool Recording { get; set; }
    bool batch;
    // Keep the window and power guards active between per-kit audio sessions,
    // including the initial MIDI checks and the return to the original kit.
    public bool Capturing => Recording || batch;
    public bool ChangingFolder { get; private set; }
    public bool Active => Capturing || ChangingFolder || output != null;

    public UsbAudio(Action<object> reply, bool test, IWin32Window owner)
    {
        this.reply = reply;
        this.test = test;
        this.owner = owner;
        var local = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "TD27-KitStudio");
        library = new(Path.Combine(local, test ? "TestKitPreviews" : "KitPreviews", "v1"),
            test ? null : Path.Combine(local, "preview-folder.json"));
        poll.Tick += (_, _) => Meter();
    }

    void Meter()
    {
        var error = input?.Error ?? output?.Error;
        if (!string.IsNullOrEmpty(error))
        {
            if (Recording) captureFault = error;
            CloseDevices();
            reply(new { type = "usbFault", error });
            return;
        }
        if (input != null) reply(new { type = "usbMeter", peak = input.Peak });
    }

    void CloseDevices()
    {
        poll.Stop();
        var sink = output;
        output = null;
        if (sink != null)
        {
            if (input != null) input.Samples -= sink.Feed;
            try { sink.Dispose(); } catch { }
        }
        take = null;
        pendingAudio = null;
        var source = input;
        input = null;
        inputKey = null;
        try { source?.Dispose(); } catch { }
    }

    AudioInput Source()
    {
        if (captureFault != null || input == null || input.Error != null)
            throw new InvalidOperationException(captureFault ?? input?.Error ?? "No USB audio input");
        return input;
    }

    void Connect(JsonElement data, bool monitor)
    {
        if (test || Recording || (monitor && (batch || output != null))) throw new InvalidOperationException("Audio busy");
        var key = data.GetProperty("input").GetString();
        int pair = data.GetProperty("inputPair").GetInt32();
        if (string.IsNullOrWhiteSpace(key) || pair is < 0 or > 31) throw new ArgumentException("Input");
        if (input != null && (key != inputKey || pair != inputPair))
            throw new InvalidOperationException("Stop monitoring before changing input");
        try
        {
            captureFault = null;
            input ??= new AudioInput(key, pair);
            inputKey = key;
            inputPair = pair;
            var source = Source();
            if (monitor)
            {
                string sink = data.GetProperty("output").GetString() ?? "";
                if (sink.Length == 0 || sink == "wasapi:" + key) throw new ArgumentException("Output");
                output = new MonitorOutput(sink, source.Rate, data.GetProperty("outputPair").GetInt32(), Gain(data));
                source.Samples += output.Feed;
            }
            else
            {
                store.EnsureFolder();
                if (store.Free < data.GetProperty("seconds").GetInt32() * (long)source.Rate * 4 + 128L * 1024 * 1024)
                    throw new IOException("Disk full");
                kitKey = store.Register(data.GetProperty("snapshot").GetString() ?? "");
                Recording = true;
                SetThreadExecutionState(0x80000001); // Keep the PC awake, allow its display to turn off.
            }
            poll.Start();
        }
        catch
        {
            if (output == null) CloseDevices();
            throw;
        }
    }

    static float Gain(JsonElement data) => Math.Clamp(data.GetProperty("volume").GetInt32(), 0, 100) / 100f;

    public async void Command(JsonElement data, bool vst)
    {
        long request = 0;
        bool de = false, writing = false, switching = false;
        try
        {
            request = data.GetProperty("request").GetInt64();
            var op = data.GetProperty("op").GetString();
            de = data.TryGetProperty("lang", out var lang) && lang.ValueEquals("de");
            if (ChangingFolder && op is not ("gain" or "off" or "list" or "wait"))
                throw new InvalidOperationException(de ? "Ordnerwechsel läuft." : "Changing recording folder.");
            if (op is "pickFolder" or "changeFolder")
            {
                if (Capturing || writes != 0) throw new InvalidOperationException(de ? "Aufnahme läuft." : "Recording in progress.");
                ChangingFolder = switching = true;
            }
            if (op is "save" or "reuse") { writes++; writing = true; }
            object? result = null;
            int Zone() => data.GetProperty("zone").GetInt32();
            int Velocity() => data.GetProperty("velocity").GetInt32();
            switch (op)
            {
                case "wait":
                    // Minimized WebViews can coalesce JS timers into multi-second intervals.
                    await Task.Delay(Math.Clamp(data.GetProperty("ms").GetInt32(), 0, 15000));
                    break;
                case "list":
                    result = new { inputs = AudioInput.Devices(), outputs = MonitorOutput.Devices() };
                    break;
                case "estimateInfo":
                {
                    var selected = data.TryGetProperty("input", out var id) ? id.GetString() : null;
                    int pair = data.TryGetProperty("inputPair", out var channels) ? channels.GetInt32() : 0;
                    int rate = input != null && selected == inputKey && pair == inputPair
                        ? input.Rate
                        : test ? 0 : AudioInput.EstimateRate(selected, pair);
                    result = new { rate, hardLinks = store.HardLinks, free = store.Free };
                    break;
                }
                case "pickFolder":
                {
                    bool useDefault = data.GetProperty("useDefault").GetBoolean();
                    string? selected = null;
                    if (!useDefault && !test)
                    {
                        // Leave the WebView message callback before opening a modal dialog.
                        string initial = library.Folder;
                        await Task.Yield();
                        if (!await Task.Run(() => Directory.Exists(initial))) initial = "";
                        if (disposed) return;
                        using var dialog = new FolderBrowserDialog
                        {
                            Description = de ? "Ordner für Offline-Aufnahmen wählen" : "Choose the offline recording folder",
                            UseDescriptionForTitle = true,
                            InitialDirectory = initial,
                            ShowNewFolderButton = true,
                        };
                        if (dialog.ShowDialog(owner) == DialogResult.OK) selected = dialog.SelectedPath;
                    }
                    result = library.Propose(selected, useDefault);
                    break;
                }
                case "changeFolder":
                {
                    string token = data.GetProperty("token").GetString() ?? "";
                    bool copy = data.GetProperty("copy").GetBoolean();
                    result = await Task.Run(() => library.Change(token, copy));
                    break;
                }
                case "index":
                    result = await Task.Run(() => library.Index(de));
                    break;
                case "reuse":
                {
                    if (Recording) throw new InvalidOperationException("Recording");
                    var snapshot = data.GetProperty("snapshot").GetString() ?? "";
                    var sources = data.GetProperty("sources");
                    if (sources.GetArrayLength() is < 1 or > 192) throw new ArgumentException("Invalid sources");
                    var rows = sources.EnumerateArray().Select(row => new PreviewStore.Source(
                        row.GetProperty("key").GetString() ?? "", row.GetProperty("zone").GetInt32(),
                        row.GetProperty("mask").GetInt32(),
                        row.TryGetProperty("slot", out var fromSlot) ? fromSlot.GetInt32() : null)).ToArray();
                    result = await Task.Run(() =>
                    {
                        var target = store.Register(snapshot);
                        return new { key = target, masks = store.Reuse(target, rows) };
                    });
                    break;
                }
                case "read":
                    var key = data.GetProperty("key").GetString() ?? "";
                    var zone = Zone();
                    var v = Velocity();
                    var source = store;
                    result = await Task.Run(() => source.Read(key, zone, v));
                    break;
                case "batchBegin":
                    if (vst || Capturing) throw new InvalidOperationException("Audio busy");
                    batch = true;
                    SetThreadExecutionState(0x80000001);
                    break;
                case "batchEnd":
                    EndBatch();
                    break;
                case "on":
                case "session":
                    if (vst) throw new InvalidOperationException("Unload VSTi first");
                    Connect(data, op == "on");
                    result = new { rate = Source().Rate, input = Source().Label, output = output?.Label, key = kitKey };
                    break;
                case "gain":
                    if (output != null) output.Gain = Gain(data);
                    break;
                case "off":
                    if (Capturing) throw new InvalidOperationException("Recording");
                    CloseDevices();
                    break;
                case "arm":
                    if (!Recording || take != null) throw new InvalidOperationException("Recorder not available");
                    _ = store.FileFor(kitKey!, Zone(), Velocity());
                    Source().Begin();
                    take = (Zone(), Velocity());
                    break;
                case "finish":
                    if (!Recording || take == null || take.Value != (Zone(), Velocity()) || pendingAudio != null)
                        throw new InvalidOperationException("Take mismatch");
                    try { pendingAudio = Source().Finish(); }
                    catch (InvalidDataException) { take = null; result = "silent"; }
                    break;
                case "save":
                    if (!Recording || take == null || take.Value != (Zone(), Velocity()) || pendingAudio == null)
                        throw new InvalidOperationException("Take mismatch");
                    var (takeZone, velocity) = take.Value;
                    var recordingKey = kitKey!;
                    take = null;
                    byte[] audio = pendingAudio;
                    pendingAudio = null;
                    await Task.Run(() => store.Save(recordingKey, takeZone, velocity, audio));
                    result = "saved";
                    break;
                case "end":
                    EndSession();
                    break;
                default: throw new ArgumentException("Audio command");
            }
            if (!disposed) reply(new { type = "usbReply", request, result });
        }
        catch (Exception ex)
        {
            if (!disposed) reply(new { type = "usbReply", request, error = PreviewLibrary.Explain(ex, de) });
        }
        finally
        {
            if (switching) ChangingFolder = false;
            if (writing) writes--;
        }
    }

    void EndSession()
    {
        if (!Recording) return;
        if (!batch) SetThreadExecutionState(0x80000000);
        Recording = false;
        kitKey = null;
        pendingAudio = null;
        captureFault = null;
        take = null;
        if (output == null) CloseDevices();
        else input?.CancelTake();
    }

    void EndBatch()
    {
        if (!batch) return;
        try { EndSession(); }
        finally
        {
            batch = false;
            SetThreadExecutionState(0x80000000);
        }
    }

    public void Dispose()
    {
        disposed = true;
        EndBatch();
        EndSession();
        CloseDevices();
        poll.Dispose();
    }
}
