using System.Text.Json;
using NAudio.CoreAudioApi;

// UI commands use indexes into a native list. A kit file can never specify
// a module path. Discovery only enumerates names, without executing plug-ins.
internal sealed class LiveInstrument : IDisposable
{
    readonly Form owner;
    readonly Action<object> reply;
    readonly InstrumentBridge bridge;
    readonly List<string> plugins = [];
    readonly List<(string Key, string Label)> outputs = [];
    string[] inputs = [];
    MidiPort? performance;
    volatile bool manualInput, playing;
    int generation;
    bool running, disposed;

    public LiveInstrument(Form owner, Action<object> reply)
    {
        this.owner = owner;
        this.reply = reply;
        bridge = new InstrumentBridge(message => Post(() =>
        {
            var state = JsonSerializer.SerializeToElement(message).GetProperty("state").GetString();
            playing = state == "ready";
            if (state is "stopped" or "error") ReleaseInput();
            reply(message);
        }));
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

    void Discover()
    {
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
        ReportList();
    }

    void ReportList(int selected = -1)
    {
        var names = plugins.Select(path => Path.GetFileNameWithoutExtension(path)).ToArray();
        for (int i = 0; i < names.Length; i++)
            if (plugins.Count(p => Path.GetFileNameWithoutExtension(p) == Path.GetFileNameWithoutExtension(plugins[i])) > 1)
                names[i] += " (" + Path.GetFileName(Path.GetDirectoryName(plugins[i])) + ")";
        reply(new { type = "vstList", plugins = names, outputs = outputs.Select(x => x.Label), inputs, selected });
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

    // Called on the WinMM worker, independently of WebView painting or SysEx reads.
    public void FromEditor(byte[] packet)
    {
        if (playing && !manualInput && Playable(packet)) bridge.Send(packet);
    }
    static bool Playable(byte[] packet) =>
        packet.Length is 2 or 3 && packet[0] is >= 0x80 and < 0xC0 or >= 0xD0 and < 0xF0;

    public void BeforeEditorConnect()
    {
        if (!manualInput) return;
        performance?.Dispose();
        performance = null;
        manualInput = false;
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
        playing = false;
        running = false;
        performance?.Dispose();
        performance = null;
        manualInput = false;
    }

    void Start(JsonElement request, bool connected)
    {
        if (running) return;
        int Read(string key) => request.GetProperty(key).GetInt32();
        int slot = Read("plugin"), output = Read("output"), input = Read("input");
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
                bridge.Send(packet);
                if (packet[0] is >= 0x90 and <= 0x9F && packet.Length == 3 && packet[2] != 0)
                    Post(() =>
                    {
                        if (token == generation && manualInput)
                            reply(new { type = "vstIn", channel = packet[0] & 15, note = packet[1], velocity = packet[2] });
                    });
            }, error => Post(() =>
            {
                if (token != generation || !manualInput) return;
                BeforeEditorConnect();
                reply(new { type = "vstWarning", error });
            }));
            performance.OpenInput(input);
        }
        bridge.Start(plugins[slot], outputs[output].Key, Math.Clamp(Read("latency"), 5, 200), Read("volume"));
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

    public void Command(string cmd, JsonElement request, bool connected)
    {
        try
        {
            int Read(string key) => request.GetProperty(key).GetInt32();
            switch (cmd)
            {
                case "vstList": if (running) ReportList(); else Discover(); break;
                case "vstBrowse": Post(Browse); break;
                case "vstStart": Start(request, connected); break;
                case "vstStop": playing = false; bridge.Stop(); break;
                case "vstEditor": bridge.ShowEditor(); break;
                case "vstPanic": bridge.Panic(); break;
                case "vstGain": bridge.SetVolume(Read("volume")); break;
                case "vstHit": Hit(Read("note"), Read("channel"), Read("velocity")); break;
            }
        }
        catch (Exception ex)
        {
            if (cmd == "vstStart") ReleaseInput();
            reply(new { type = cmd == "vstStart" ? "vst" : "vstWarning", state = "error", error = ex.Message });
        }
    }

    public void Dispose()
    {
        disposed = true;
        ReleaseInput();
        bridge.Dispose();
    }
}
