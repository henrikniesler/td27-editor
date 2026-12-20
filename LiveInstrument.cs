using System.Text.Json;
using Setup = InstrumentSetup;
using NAudio.CoreAudioApi;

// UI commands use indexes into a native list. A kit file can never specify
// a module path. Discovery only enumerates names, without executing plug-ins.
internal sealed partial class LiveInstrument : IDisposable
{
    readonly Form owner;
    readonly Action<object> reply;
    readonly InstrumentBridge bridge;
    readonly string store;
    // Neither the module path nor the VST3 state passes through the web view.
    readonly InstrumentProfiles profiles;
    Setup? active;
    readonly List<string> plugins = [];
    readonly List<(string Key, string Label)> outputs = [];
    string[] inputs = [];
    MidiPort? performance;
    volatile bool manualInput, playing;
    volatile int stageKey = -1;
    int generation;
    bool running, disposed;
    public bool IsRunning => running;

    public LiveInstrument(Form owner, Action<object> reply, string? store = null)
    {
        this.owner = owner;
        this.reply = reply;
        this.store = store ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "TD27-KitStudio", "Instruments");
        profiles = new(Path.Combine(this.store, "Profiles"));
        bridge = new InstrumentBridge(message =>
        {
            var token = Volatile.Read(ref generation);
            Post(() =>
            {
                if (token != generation) return;
                var payload = JsonSerializer.SerializeToElement(message);
                if (payload.GetProperty("type").GetString() == "vstMetrics")
                {
                    if (playing) reply(message);
                    return;
                }
                var state = payload.GetProperty("state").GetString();
                playing = state == "ready";
                if (playing)
                {
                    RememberSetup(pendingApproval);
                    ClearStaging();
                }
                if (state is "stopped" or "error") ReleaseInput();
                reply(message);
            });
        });
    }

    void Post(Action fn)
    {
        try { owner.BeginInvoke(() => { if (!disposed) fn(); }); }
        catch (InvalidOperationException) { }
    }

    void AddPlugin(string path)
    {
        if (!path.EndsWith(".vst3", StringComparison.OrdinalIgnoreCase)) return;
        if (!plugins.Contains(path, StringComparer.OrdinalIgnoreCase)) plugins.Add(path);
    }

    void FindPlugins(string folder, int depth)
    {
        if (depth < 0 || !Directory.Exists(folder)) return;
        try
        {
            var options = new EnumerationOptions { IgnoreInaccessible = true, AttributesToSkip = FileAttributes.ReparsePoint };
            foreach (var item in new DirectoryInfo(folder).EnumerateFileSystemInfos("*", options))
            {
                if (item.Extension.Equals(".vst3", StringComparison.OrdinalIgnoreCase))
                    AddPlugin(item.FullName);
                else if (item is DirectoryInfo) FindPlugins(item.FullName, depth - 1);
            }
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { }
    }

    void Discover(bool report = true)
    {
#if TD27_HOST_TEST
        // The integration test supplies the plug-in, with no hardware access.
        outputs.Clear();
        outputs.Add(("offline", "Offline"));
#else
        plugins.RemoveAll(path => !Path.Exists(path));
        var common = Environment.GetFolderPath(Environment.SpecialFolder.CommonProgramFiles);
        var local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        FindPlugins(Path.Combine(common, "VST3"), 8);
        FindPlugins(Path.Combine(local, "Programs", "Common", "VST3"), 8);
        plugins.Sort(StringComparer.OrdinalIgnoreCase);
        inputs = MidiPort.Inputs();
        outputs.Clear();
        outputs.Add(("wasapi", "WASAPI"));
        try
        {
            using var enumerator = new MMDeviceEnumerator();
            foreach (var device in enumerator.EnumerateAudioEndPoints(DataFlow.Render, DeviceState.Active))
                using (device) outputs.Add(("wasapi:" + device.ID, "WASAPI · " + device.FriendlyName));
        }
        catch (Exception) { /* Default output and ASIO remain available. */ }
        foreach (string driver in InstrumentEngine.AsioNames())
            outputs.Add(("asio:" + driver, "ASIO · " + driver));
#endif
        if (report) ReportList();
    }

    void ReportList(int selected = -1)
    {
        var names = plugins.Select(path => Path.GetFileNameWithoutExtension(path)).ToArray();
        for (int i = 0; i < names.Length; i++)
            if (plugins.Count(p => Path.GetFileNameWithoutExtension(p) == Path.GetFileNameWithoutExtension(plugins[i])) > 1)
                names[i] += " (" + Path.GetFileName(Path.GetDirectoryName(plugins[i])) + ")";
        reply(new { type = "vstList", plugins = names, outputs = outputs.Select(x => x.Label), inputs, selected,
            nativeAvailable = InstrumentBridge.NativeAvailable });
    }

    void Browse()
    {
        if (running) return;
        using var picker = new OpenFileDialog
        {
            Title = "VST3 · Windows x64", Filter = "VST3 (*.vst3)|*.vst3", RestoreDirectory = true,
            CheckFileExists = true, Multiselect = false
        };
        if (picker.ShowDialog(owner) != DialogResult.OK) return;
        var path = Path.GetFullPath(picker.FileName);
        if (!path.EndsWith(".vst3", StringComparison.OrdinalIgnoreCase)) return;
        AddPlugin(path);
        ReportList(plugins.FindIndex(name => name.Equals(path, StringComparison.OrdinalIgnoreCase)));
    }

    void BrowsePreset(JsonElement request, bool connected)
    {
        if (running) return;
        try
        {
            using var picker = new OpenFileDialog
            {
                Title = "VST3 · Preset", Filter = "VST3 Preset (*.vstpreset)|*.vstpreset",
                RestoreDirectory = true, CheckFileExists = true, Multiselect = false
            };
            if (picker.ShowDialog(owner) == DialogResult.OK && !disposed)
                Start(request, connected, Path.GetFullPath(picker.FileName));
            else if (!disposed)
                reply(new { type = "vst", state = "stopped" });
        }
        catch (Exception ex)
        {
            ReleaseInput();
            if (!disposed) reply(new { type = "vst", state = "error", error = ex.Message });
        }
    }

    // Called on the WinMM worker, independently of WebView painting or SysEx reads.
    public void FromEditor(byte[] packet)
    {
        if (playing && !manualInput && Playable(packet) && !Reserved(packet)) bridge.Send(packet);
    }
    // Reserve only the learned note or pedal on its channel while on stage.
    // Pass releases through so a note or sustain held on entry can still end.
    bool Reserved(byte[] packet) => packet.Length == 3 && packet[2] > 0 &&
        ((packet[0] << 8) | packet[1]) == stageKey;
    public void ClearStageKey() => stageKey = -1;
    void SetStageKey(JsonElement key)
    {
        ClearStageKey();
        if (key.ValueKind != JsonValueKind.Array || key.GetArrayLength() != 2 ||
            !key[0].TryGetByte(out var status) || !key[1].TryGetByte(out var data)) return;
        if ((status & 0xF0) switch
        {
            0x90 => data < 128,
            0xB0 => data < 120 && data is not (4 or 16 or 17),
            _ => false,
        }) stageKey = (status << 8) | data;
    }
    static bool Playable(byte[] packet) =>
        packet.Length is 2 or 3 && packet[0] is >= 0x80 and < 0xC0 or >= 0xD0 and < 0xF0;

    public void BeforeEditorConnect()
    {
        if (!manualInput) return;
        performance?.Dispose();
        performance = null;
        manualInput = false;
        if (active != null) active = active with { Input = null };
        bridge.Panic();
        reply(new { type = "vstAuto" });
    }
    public void OnDisconnect()
    {
        if (!manualInput) bridge.Panic();
    }
    void ReleaseInput()
    {
        ++generation;
        ClearStaging();
        active = null;
        playing = false;
        running = false;
        performance?.Dispose();
        performance = null;
        manualInput = false;
    }

    void Start(JsonElement request, bool connected, string? restorePath = null)
    {
        if (running) return;
        int Read(string key) => request.GetProperty(key).GetInt32();
        int slot = Read("plugin"), output = Read("output"), input = Read("input");
        var host = request.TryGetProperty("host", out var h) ? h.GetString() : "naudio";
        if (host is not ("naudio" or "native") || (host == "native" && !InstrumentBridge.NativeAvailable))
            throw new InvalidOperationException("VST3 host unavailable.");
        if ((uint)slot >= plugins.Count || (uint)output >= outputs.Count || input < -1 || input >= inputs.Length)
            throw new InvalidOperationException("Check instrument, audio output and MIDI input.");
        if (!Path.Exists(plugins[slot])) throw new FileNotFoundException("VST3 module not found.");
        int token = ++generation;
        running = true;
        manualInput = !connected && input >= 0;
        if (manualInput)
        {
            if (MidiPort.Inputs().ElementAtOrDefault(input) != inputs[input])
                throw new InvalidOperationException("MIDI devices changed. Refresh the list.");
            performance = new MidiPort(packet =>
            {
                if (!manualInput || !playing || !Playable(packet)) return;
                if (!Reserved(packet)) bridge.Send(packet);
                Post(() =>
                {
                    if (token == generation && manualInput)
                        reply(new { type = "vstMidi", bytes = packet.Select(b => (int)b).ToArray() });
                });
            }, error => Post(() =>
            {
                if (token != generation || !manualInput) return;
                BeforeEditorConnect();
                reply(new { type = "vstWarning", error });
            }));
            performance.OpenInput(input);
        }
        active = new(plugins[slot], outputs[output].Key, manualInput ? inputs[input] : null,
            Math.Clamp(Read("latency"), 5, 200), Math.Clamp(Read("volume"), 0, 100), host);
        bridge.Start(active.Plugin, active.Output, active.Latency, active.Volume, restorePath, host);
    }

    string Snapshot(JsonElement request)
    {
        if (!Guid.TryParseExact(request.GetProperty("id").GetString(), "N", out var id))
            throw new InvalidDataException("Invalid VSTi reference.");
        return Path.Combine(store, id.ToString("N"));
    }

    static void Forget(string prefix)
    {
        File.Delete(prefix + ".json");
        File.Delete(prefix + ".vstpreset");
    }

    async Task Capture(int request)
    {
        var id = Guid.NewGuid().ToString("N");
        var prefix = Path.Combine(store, id);
        var setup = active;
        var token = generation;
        try
        {
            if (!playing || setup == null) throw new InvalidOperationException();
            Directory.CreateDirectory(store);
            await bridge.SavePresetAsync(prefix + ".vstpreset");
            if (disposed || generation != token || !playing || new FileInfo(prefix + ".vstpreset").Length == 0)
                throw new InvalidOperationException();
            // Each overwrite gets a fresh id. The page commits the new reference
            // before releasing the old one, so a failed save keeps the old kit.
            File.WriteAllBytes(prefix + ".json", JsonSerializer.SerializeToUtf8Bytes(setup));
            reply(new { type = "vstCaptured", request, id, name = Path.GetFileNameWithoutExtension(setup.Plugin) });
        }
        catch (Exception)
        {
            try { Forget(prefix); } catch (Exception) { }
            if (!disposed) reply(new { type = "vstCaptured", request, error = "capture" });
        }
    }

    void Recall(JsonElement request, bool connected)
    {
        var prefix = Snapshot(request);
        var path = prefix + ".vstpreset";
        var setup = ReadSetup(prefix);
        if (setup == null || !File.Exists(path) || !Path.IsPathFullyQualified(setup.Plugin) ||
            !setup.Plugin.EndsWith(".vst3", StringComparison.OrdinalIgnoreCase))
            throw new InvalidDataException();
        Restore(setup, path, connected);
    }

    bool Restore(Setup setup, string path, bool connected, InstrumentProfiles.Trust? approval = null,
        string? kitSlot = null)
    {
        // Version 0.15 used the same VST3 preset format with a different host ID.
        // Keep the original snapshot intact. New saves record the current host.
        var host = setup.Host switch { "lab" => "native", null => "naudio", _ => setup.Host };
        if (host is not ("naudio" or "native") || (host == "native" && !InstrumentBridge.NativeAvailable))
        {
            reply(new { type = "vstRecallError", error = "host", kitSlot });
            return false;
        }
        if (!Path.Exists(setup.Plugin))
        {
            reply(new { type = "vstRecallError", error = "plugin", kitSlot });
            return false;
        }
        // Match devices by stable key / exact name, never a stale list index.
        Discover(false);
        AddPlugin(setup.Plugin);
        int plugin = plugins.FindIndex(p => p.Equals(setup.Plugin, StringComparison.OrdinalIgnoreCase));
        int output = outputs.FindIndex(o => o.Key == setup.Output);
        int input = connected || setup.Input == null || inputs.Count(x => x == setup.Input) != 1
            ? -1 : Array.IndexOf(inputs, setup.Input);
        if (output < 0)
        {
            reply(new { type = "vstRecallError", error = "output", kitSlot });
            return false;
        }
        int latency = Math.Clamp(setup.Latency, 5, 200);
        int volume = active?.Volume == 0 ? 0 : Math.Clamp(setup.Volume, 0, 100);
        bool missingInput = !connected && setup.Input != null && input == -1;
        if (running) bridge.StopForReplacement();
        ReleaseInput();
        if (approval != null)
        {
            stagedPath = path;
            pendingApproval = approval;
        }
        ReportList(plugin);
        reply(new { type = "vstRestore", plugin, output, input, latency, volume, missingInput, host });
        try
        {
            Start(JsonSerializer.SerializeToElement(new { plugin, output, input, latency, volume, host }), connected, path);
            return true;
        }
        catch (Exception ex)
        {
            ReleaseInput();
            reply(new { type = "vst", state = "error", error = ex.Message });
            return false;
        }
    }

    async void Hit(int note, int channel, int velocity)
    {
        if (!playing || note is < 0 or > 127 || channel is < 0 or > 15 || velocity is < 1 or > 127) return;
        int token = generation;
        bridge.Send([(byte)(0x90 + channel), (byte)note, (byte)velocity]);
        await Task.Delay(130);
        if (!disposed && playing && token == generation)
            bridge.Send([(byte)(0x80 + channel), (byte)note, 0]);
    }

    // Recorded files can drive the instrument, never the hardware MIDI port.
    internal static bool GroovePacket(byte[] packet)
    {
        if (packet.Length is not (2 or 3) || packet.Skip(1).Any(b => b > 127)) return false;
        return (packet[0] & 0xF0) switch
        {
            0x80 or 0x90 or 0xA0 => packet.Length == 3,
            0xB0 => packet.Length == 3 && packet[1] is 4 or 16 or 17,
            0xD0 => packet.Length == 2,
            _ => false,
        };
    }

    public void Command(string cmd, JsonElement request, bool connected, bool usbActive = false)
    {
        try
        {
            int Read(string key) => request.GetProperty(key).GetInt32();
            if (usbActive && cmd is "vstStart" or "vstStartPreset" or "vstLoadPreset")
                throw new InvalidOperationException("Stop USB monitoring first. / Zuerst USB-Monitoring stoppen.");
            switch (cmd)
            {
                case "vstList": if (running) ReportList(); else Discover(); break;
                case "vstStageKey": SetStageKey(request.GetProperty("binding")); break;
                case "vstBrowse": Post(Browse); break;
                case "vstStart": Start(request, connected); break;
                case "vstStartPreset":
                    var selection = request.Clone();
                    Post(() => BrowsePreset(selection, connected));
                    break;
                case "vstCapture": _ = Capture(Read("request")); break;
                case "vstLoadPreset": Recall(request, connected); break;
                case "vstForget": Forget(Snapshot(request)); break;
                case "vstStop": if (playing) RememberSetup(); playing = false; bridge.Stop(); break;
                case "vstEditor": bridge.ShowEditor(); break;
                case "vstPanic": bridge.Panic(); break;
                case "vstGain":
                    int volume = Math.Clamp(Read("volume"), 0, 100);
                    if (active != null) active = active with { Volume = volume };
                    bridge.SetVolume(volume);
                    break;
                case "vstHit": Hit(Read("note"), Read("channel"), Read("velocity")); break;
                case "vstGroove":
                    var bytes = request.GetProperty("bytes");
                    if (!playing || bytes.GetArrayLength() is not (2 or 3)) break;
                    var packet = bytes.EnumerateArray().Select(v => v.GetByte()).ToArray();
                    if (GroovePacket(packet)) bridge.Send(packet);
                    break;
            }
        }
        catch (Exception ex)
        {
            if (cmd == "vstLoadPreset" || cmd == "vstForget")
            {
                reply(new { type = cmd == "vstForget" ? "vstForgetError" : "vstRecallError", error = "snapshot" });
                return;
            }
            if (cmd == "vstStart") ReleaseInput();
            reply(new { type = cmd == "vstStart" ? "vst" : "vstWarning", state = "error", error = ex.Message });
        }
    }

    public void Dispose()
    {
        disposed = true;
        if (playing) RememberSetup();
        ReleaseInput();
        bridge.Dispose();
    }
}
