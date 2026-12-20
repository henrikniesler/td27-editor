using System.Buffers.Binary;
using System.Diagnostics;
using System.IO.Pipes;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text.Json;
using System.Threading.Channels;
using Microsoft.Win32.SafeHandles;

// Every plug-in lives in a separate process. This protects the editor's
// message loop and audio/MIDI workers, but is not a sandbox for untrusted DLLs.
internal sealed class InstrumentBridge : IDisposable
{
    const string ChildFlag = "--td27-instrument";
    const string NonceVariable = "TD27_PRIVATE_INSTRUMENT_SESSION";
    const string PipePrefix = "TD27-Instrument-";
    const int MaxFrame = 65536;
    const byte Silence = 1, OpenUI = 2, Volume = 3, Ping = 4, Save = 5, Load = 6,
        Prepare = 7, Activate = 8, Discard = 9;
    static string NativePath => Path.Combine(Path.GetDirectoryName(Environment.ProcessPath!)!, "VST3-Host.exe");
    internal static bool NativeAvailable => File.Exists(NativePath);
    sealed record Settings(string Path, string Output, int Latency, int Volume, string? RestorePath, string Host, int Protocol = 1);
    sealed record Report(string State, string Name = "", string Format = "", string Error = "", long RequestId = 0,
                         InstrumentMetrics? Metrics = null, float Peak = -1, bool CanLoadPreset = false,
                         bool CanPreload = false, bool CanRingOut = false, bool Ringing = false);
    const int CommandBytes = 12; // little endian packed MIDI/control + Windows performance counter
    readonly record struct Command(uint Word, byte[]? Payload = null, long Timestamp = 0);
    sealed record PresetRequest(long Id, string Path);
    sealed class PendingPreset(long id, byte command)
    {
        public readonly long Id = id;
        public readonly byte Command = command;
        public readonly TaskCompletionSource<bool> Result = new(TaskCreationOptions.RunContinuationsAsynchronously);
    }

    [DllImport("kernel32.dll")]
    static extern bool GetNamedPipeClientProcessId(SafePipeHandle pipe, out uint pid);
    [DllImport("kernel32.dll")]
    static extern bool GetNamedPipeServerProcessId(SafePipeHandle pipe, out uint pid);
    [DllImport("kernel32.dll")]
    static extern uint SetErrorMode(uint mode);
    [DllImport("kernel32.dll")]
    static extern int WerSetFlags(uint flags);

    static bool PresetPath(string? path) => path is { Length: > 0 } &&
        Path.IsPathFullyQualified(path) && !path.Contains('\0') &&
        path.EndsWith(".vstpreset", StringComparison.OrdinalIgnoreCase);

    static bool Valid(Settings options)
    {
        return options.Protocol == 1 && options.Host is "native" or "naudio" && Path.IsPathFullyQualified(options.Path) &&
            options.Path.EndsWith(".vst3", StringComparison.OrdinalIgnoreCase) &&
            !options.Path.Contains('\0') && options.Latency is >= 1 and <= 500 &&
            options.Volume is >= 0 and <= 100 &&
            (options.RestorePath == null || PresetPath(options.RestorePath)) &&
            options.Output is { Length: > 0 and <= 4096 } && !options.Output.Contains('\0') &&
            (options.Output == "wasapi" ||
#if TD27_HOST_TEST
             options.Output == "offline" ||
#endif
             (options.Output.StartsWith("wasapi:", StringComparison.Ordinal) && options.Output.Length > 7) ||
             (options.Output.StartsWith("asio:", StringComparison.Ordinal) && options.Output.Length > 5));
    }

    sealed class Session(Settings settings)
    {
        public readonly Settings Options = settings;
        public readonly CancellationTokenSource Exit = new();
        public readonly TaskCompletionSource Ended = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public readonly Channel<Command> Commands = Channel.CreateBounded<Command>(new BoundedChannelOptions(512)
        {
            SingleReader = true, SingleWriter = false, AllowSynchronousContinuations = false
        });
        public volatile bool Ready;
        public int Gain = settings.Volume;
        public long NextRequestId;
        public PendingPreset? Preset;
        public bool CanLoadPreset, CanRingOut, CanPreload, IsSuperiorDrummer;
        public volatile bool Ringing;
        public long Activation;
#if TD27_HOST_TEST
        public int ChildProcessId;
#endif
        public string? Failure;
        public void Stop(string? message = null)
        {
            if (message != null && !Exit.IsCancellationRequested)
                Interlocked.CompareExchange(ref Failure, message, null);
            Ready = false;
            _ = Exit.CancelAsync();
            Commands.Writer.TryComplete();
        }
        public void Post(uint command, long timestamp = 0)
        {
            // Never block a MIDI callback. A sustained overload must not
            // discard note-offs while continuing to play indefinitely.
            if (Ready && !Commands.Writer.TryWrite(new(command, Timestamp:timestamp)) && Ready)
                Stop("VST MIDI queue overflow. Instrument stopped.");
        }
    }

    readonly object gate = new();
    readonly Action<object> notify;
    volatile Session? current;
    bool disposed;
    Task tail = Task.CompletedTask;

    public InstrumentBridge(Action<object> notify) => this.notify = notify;

    public void Start(string path, string output, int latencyMs, int volume, string? restorePath = null, string host = "naudio")
    {
        lock (gate)
        {
            if (disposed) return;
            current?.Stop();
            var session = new Session(new(Path.TrimEndingDirectorySeparator(path), output, latencyMs,
                Math.Clamp(volume, 0, 100), restorePath, host));
            current = session;
            Task previous = tail;
            tail = Task.Run(async () =>
            {
                Publish(session, "loading");
                // Let the previous process release the audio device first.
                await previous.ConfigureAwait(false);
                await RunParent(session).ConfigureAwait(false);
            });
        }
    }

    public void Stop() => current?.Stop();
    // Drop callbacks from the outgoing instance before the replacement opens
    // its MIDI port. Start still waits for the old audio process via tail.
    public void StopForReplacement()
    {
        lock (gate)
        {
            current?.Stop();
            current = null;
        }
    }
    public void Panic() => current?.Post(Silence);
    public bool CanLoadPreset => current is { Ready: true, CanLoadPreset: true };
    public bool CanPreload => current is { Ready: true, CanPreload: true };
    public bool CanRingOut => current is { Ready: true, CanPreload: true, CanRingOut: true };
    public bool Ringing => current is { Ready: true, Ringing: true };
    public long Activation => current?.Activation ?? 0;
#if TD27_HOST_TEST
    internal int ChildProcessId => current?.ChildProcessId ?? 0;
    // Queue a single device-free render behind the commands under test.
    // Periodic heartbeats would let an older render race a panic or mute.
    public void RenderTestBatch() => current?.Post(Ping);
#endif
    public void ShowEditor() => current?.Post(OpenUI);
    public async Task SavePresetAsync(string path)
    {
        if (!await RequestPreset(Save, path).ConfigureAwait(false))
            throw new IOException("The instrument could not save its preset.");
    }

    public Task<bool> LoadPresetAsync(string path) => RequestPreset(Load, path);
    public Task<bool> PreparePresetAsync(string path) => RequestPreset(Prepare, path);
    public Task<bool> ActivatePresetAsync(bool ringOut = false) =>
        RequestPreset(Activate, ringOut && CanRingOut ? "ringout" : "standby");
    public Task<bool> DiscardPresetAsync() => RequestPreset(Discard, "standby");

    async Task<bool> RequestPreset(byte command, string path)
    {
        var s = current;
        if (s == null || !s.Ready || s.Exit.IsCancellationRequested)
            throw new InvalidOperationException("No instrument is ready.");
        if (command == Load && !s.CanLoadPreset)
            throw new InvalidOperationException("The selected host does not support live preset changes.");
        if (command >= Prepare && !s.CanPreload)
            throw new InvalidOperationException("The selected host does not support a standby instrument.");
        if (command is Prepare or Discard && s.Ringing) return false;
        if (command is not (Activate or Discard) && !PresetPath(path))
            throw new ArgumentException("Expected an absolute .vstpreset path.");
        var pending = new PendingPreset(Interlocked.Increment(ref s.NextRequestId), command);
        if (Interlocked.CompareExchange(ref s.Preset, pending, null) != null)
            throw new InvalidOperationException("A preset operation is already in progress.");
        try
        {
            // Only the authenticated child sees the native file path. The hot
            // MIDI path never waits for disk I/O or for the plug-in's UI thread.
            byte[] payload = Frame(new PresetRequest(pending.Id, path));
            if (!s.Ready || s.Exit.IsCancellationRequested || !s.Commands.Writer.TryWrite(new(command, payload)))
                throw new InvalidOperationException("Instrument stopped or command queue full.");
            bool success = await pending.Result.Task.WaitAsync(TimeSpan.FromSeconds(command == Save ? 15 : 120),
                s.Exit.Token).ConfigureAwait(false);
            // SD3 can defer part of sample loading until its STA returns to the
            // message loop. Give it idle time before advertising standby.
            if (success && command == Prepare && s.IsSuperiorDrummer)
                await Task.Delay(450, s.Exit.Token).ConfigureAwait(false);
            return success;
        }
        catch (Exception ex) when (ex is OperationCanceledException or TimeoutException)
        {
            // The caller removes incomplete presets on failure. Let the child
            // finish or terminate first so a delayed write can't recreate one.
            if (ex is TimeoutException) s.Stop("VST preset operation timed out.");
            try { await s.Ended.Task.WaitAsync(TimeSpan.FromSeconds(2)).ConfigureAwait(false); }
            catch (TimeoutException) { }
            if (ex is TimeoutException) throw;
            throw new InvalidOperationException("The instrument stopped during the preset operation.");
        }
        finally { Interlocked.CompareExchange(ref s.Preset, null, pending); }
    }
    public void SetVolume(int volume)
    {
        var s = current;
        if (s == null) return;
        int v = Math.Clamp(volume, 0, 100);
        Volatile.Write(ref s.Gain, v);
        s.Post((uint)(Volume | (v << 8)));
    }
    public void Send(byte[] packet)
    {
        long stamp = Stopwatch.GetTimestamp();
        var s = current;
        if (s == null || !s.Ready || packet is not { Length: 2 or 3 }) return;
        int status = packet[0];
        if (status is < 0x80 or > 0xEF || packet[1] > 127) return;
        int length = status is >= 0xC0 and < 0xE0 ? 2 : 3;
        if (packet.Length != length || (length == 3 && packet[2] > 127)) return;
        // A copy in one integer, safe even when the caller reuses the buffer.
        s.Post((uint)(status | packet[1] << 8 | (length == 3 ? packet[2] << 16 : 0)),stamp);
    }

    public void Dispose()
    {
        Task end;
        lock (gate)
        {
            if (disposed) return;
            disposed = true;
            current?.Stop();
            current = null;
            end = tail;
        }
        // Give normal teardown a chance before the process exits. A stuck
        // native plug-in is also covered by the child's parent-death watcher.
        try { end.Wait(1600); } catch (AggregateException) { }
    }

    // Native plug-in and IO exceptions can include local paths. Never forward
    // such strings or the private save protocol to the web view.
    static string PublicText(string text,string fallback) =>
        text.Contains('\\') || text.Contains(":/") || text.StartsWith('/') ? fallback : text;

    void Publish(Session s, string state, string name = "", string format = "", string error = "")
    {
        lock (gate)
        {
            if (disposed || current != s) return;
            if (state is "stopped" or "error") current = null;
            else if (s.Exit.IsCancellationRequested) return;
            name = PublicText(name,"VST3");
            format = PublicText(format,"");
            error = PublicText(error,"VST host failed. Check the plug-in, preset and audio device.");
            try { notify(new { type = "vst", state, name, format, error,
                canLoadPreset = s.CanLoadPreset, canPreload = s.CanPreload, canRingOut = s.CanRingOut }); }
            catch (Exception) { /* Editor is closing. */ }
        }
    }

    void PublishMetrics(Session s, Report report)
    {
        if (report.Metrics is not { } m) return;
        lock (gate)
        {
            if (disposed || current != s || !s.Ready || s.Exit.IsCancellationRequested) return;
            try
            {
                notify(new { type = "vstMetrics", host = s.Options.Host, rate = m.Rate, frames = m.Frames,
                    ringing = s.Ringing, activation = s.Activation,
                    pluginSamples = m.PluginSamples, outputSamples = m.OutputSamples,
#if TD27_HOST_TEST
                    peak = report.Peak,
#endif
                    hits = m.Hits, meanMs = m.MeanMs, maxMs = m.MaxMs });
            }
            catch (Exception) { /* Editor is closing. */ }
        }
    }

    static byte[] Frame<T>(T message)
    {
        byte[] json = JsonSerializer.SerializeToUtf8Bytes(message);
        if (json.Length > MaxFrame) throw new InvalidDataException("VST message too large.");
        byte[] frame = new byte[4 + json.Length];
        BinaryPrimitives.WriteInt32LittleEndian(frame, json.Length);
        json.CopyTo(frame, 4);
        return frame;
    }
    static async Task<T> ReadFrame<T>(Stream stream, CancellationToken token) where T : class
    {
        byte[] header = new byte[4];
        await stream.ReadExactlyAsync(header, token).ConfigureAwait(false);
        int n = BinaryPrimitives.ReadInt32LittleEndian(header);
        if (n is < 2 or > MaxFrame) throw new InvalidDataException("Invalid VST frame size.");
        byte[] json = new byte[n];
        await stream.ReadExactlyAsync(json, token).ConfigureAwait(false);
        return JsonSerializer.Deserialize<T>(json) ?? throw new InvalidDataException("Empty VST frame.");
    }

    static async Task WriteCommands(Session s, Stream stream, CancellationToken token)
    {
        byte[] bytes = new byte[64 * CommandBytes];
        try
        {
            var queue = s.Commands.Reader;
            while (await queue.WaitToReadAsync(token).ConfigureAwait(false))
            {
                token.ThrowIfCancellationRequested();
                int size = 0;
                while (size < bytes.Length && queue.TryRead(out var packet))
                {
                    BinaryPrimitives.WriteUInt32LittleEndian(bytes.AsSpan(size), packet.Word);
                    BinaryPrimitives.WriteInt64LittleEndian(bytes.AsSpan(size + 4), packet.Timestamp);
                    size += CommandBytes;
                    if (packet.Payload != null)
                    {
                        // Single writer: the length-prefixed request follows
                        // its control word without interleaved MIDI packets.
                        await stream.WriteAsync(bytes.AsMemory(0,size),token).ConfigureAwait(false);
                        await stream.WriteAsync(packet.Payload,token).ConfigureAwait(false);
                        size = 0;
                        break;
                    }
                }
                if (size != 0) await stream.WriteAsync(bytes.AsMemory(0,size),token).ConfigureAwait(false);
            }
        }
        catch (Exception) when (token.IsCancellationRequested) { }
        catch (Exception) { s.Stop("VST host connection lost."); }
    }

    async Task RunParent(Session s)
    {
        string name = "", format = "";
        Process? child = null;
        var token = s.Exit.Token;
        try
        {
            token.ThrowIfCancellationRequested();
            if (!Valid(s.Options)) throw new InvalidDataException("Invalid VST path or audio settings.");
            string nonce = Convert.ToHexString(RandomNumberGenerator.GetBytes(32));
            using var pipe = new NamedPipeServerStream(PipePrefix + nonce, PipeDirection.InOut, 1,
                PipeTransmissionMode.Byte, PipeOptions.Asynchronous | PipeOptions.CurrentUserOnly | PipeOptions.FirstPipeInstance);
            if (s.Options.Host == "native" && !NativeAvailable)
                throw new FileNotFoundException("VST3-Host.exe is missing.");
            var info = new ProcessStartInfo(s.Options.Host == "native" ? NativePath : Environment.ProcessPath!)
            {
                UseShellExecute = false, CreateNoWindow = true, ErrorDialog = false
            };
            info.ArgumentList.Add(ChildFlag);
            info.ArgumentList.Add(Environment.ProcessId.ToString(System.Globalization.CultureInfo.InvariantCulture));
            info.Environment[NonceVariable] = nonce;
            child = Process.Start(info) ?? throw new IOException("VST host could not start.");
#if TD27_HOST_TEST
            s.ChildProcessId = child.Id;
#endif
            using (var handshake = CancellationTokenSource.CreateLinkedTokenSource(token))
            {
                handshake.CancelAfter(TimeSpan.FromSeconds(15));
                void OnExit(object? sender, EventArgs e)
                {
                    try { _ = handshake.CancelAsync(); } catch (ObjectDisposedException) { }
                }
                child.Exited += OnExit;
                try
                {
                    child.EnableRaisingEvents = true;
                    await pipe.WaitForConnectionAsync(handshake.Token).ConfigureAwait(false);
                    if (!GetNamedPipeClientProcessId(pipe.SafePipeHandle, out uint pid) || pid != child.Id)
                        throw new IOException("VST host identity check failed.");
                    // Only the authenticated child receives the path and settings.
                    await pipe.WriteAsync(Frame(s.Options),handshake.Token).ConfigureAwait(false);
                }
                finally { child.Exited -= OnExit; }
            }
            using var io = CancellationTokenSource.CreateLinkedTokenSource(token);
            Task sender = Task.CompletedTask;
            try
            {
                io.CancelAfter(TimeSpan.FromSeconds(120));
                var report = await ReadFrame<Report>(pipe,io.Token).ConfigureAwait(false);
                token.ThrowIfCancellationRequested();
                if (report.State != "ready") throw new InvalidOperationException(report.Error);
                name = report.Name ?? ""; format = report.Format ?? "";
                io.CancelAfter(Timeout.Infinite);
                s.CanLoadPreset = report.CanLoadPreset;
                s.CanPreload = report.CanPreload;
                s.CanRingOut = s.CanPreload && report.CanRingOut;
                s.IsSuperiorDrummer = name.Equals("Superior Drummer 3", StringComparison.OrdinalIgnoreCase) ||
                    Path.GetFileNameWithoutExtension(s.Options.Path).Equals("Superior Drummer 3", StringComparison.OrdinalIgnoreCase);
                s.Ready = true;
                if (Volatile.Read(ref s.Gain) != s.Options.Volume)
                    s.Post((uint)(Volume | (Volatile.Read(ref s.Gain) << 8)));
                sender = WriteCommands(s,pipe,io.Token);
                Publish(s,"ready",name,format);
                PublishMetrics(s,report);
                // The acknowledgement round trip crosses the MIDI worker and
                // the STA. A stuck editor or hung audio command is contained.
                using var beat = new System.Threading.Timer(_=>s.Post(Ping), null,
                    s.Options.Output == "offline" ? Timeout.Infinite : 1000, 1000);
                // While the spare instance is playing, ask the audio engine
                // for its status more often. Only rendered samples decide
                // when the slot is free. Offline tests drive their own blocks.
                void UpdateTail(bool ringing)
                {
                    if (s.Ringing == ringing) return;
                    s.Ringing = ringing;
                    if (s.Options.Output != "offline")
                    {
                        int interval = ringing ? 100 : 1000;
                        beat.Change(interval, interval);
                    }
                }
                while (true)
                {
                    var read = ReadFrame<Report>(pipe, io.Token);
                    try { report = await read.WaitAsync(TimeSpan.FromSeconds(12), io.Token).ConfigureAwait(false); }
                    catch (TimeoutException) when (Volatile.Read(ref s.Preset) != null)
                    {
                        // The instrument STA may be loading samples. RequestPreset
                        // owns the longer deadline and stops the session on timeout.
                        report = await read.ConfigureAwait(false);
                    }
                    byte command = report.State switch
                    {
                        "saved" or "saveFailed" => Save,
                        "loaded" or "loadFailed" => Load,
                        "prepared" or "prepareFailed" => Prepare,
                        "activated" or "activateFailed" => Activate,
                        "discarded" or "discardFailed" => Discard,
                        _ => 0
                    };
                    if (command != 0)
                    {
                        var pending = Volatile.Read(ref s.Preset);
                        if (pending != null && pending.Id == report.RequestId && pending.Command == command)
                        {
                            if (report.State == "activated")
                            {
                                s.Activation = report.RequestId;
                                UpdateTail(s.CanRingOut && report.Ringing);
                            }
                            pending.Result.TrySetResult(report.State is "saved" or "loaded" or
                                "prepared" or "activated" or "discarded");
                        }
                        continue;
                    }
                    if (report.State != "alive") throw new InvalidOperationException(report.Error);
                    if (s.Ringing) UpdateTail(report.Ringing);
                    PublishMetrics(s,report);
                }
            }
            finally
            {
                s.Ready = false;
                await io.CancelAsync().ConfigureAwait(false);
                try { await sender.WaitAsync(TimeSpan.FromMilliseconds(300)).ConfigureAwait(false); }
                catch (TimeoutException) { }
            }
        }
        catch (Exception) when (token.IsCancellationRequested) { }
        catch (OperationCanceledException) { s.Stop("VST host did not respond in time."); }
        catch (TimeoutException) { s.Stop("VST host did not respond in time."); }
        catch (IOException e) when (e is EndOfStreamException || (child != null && child.HasExited))
        { s.Stop("VST host exited unexpectedly. Check the plug-in and audio output."); }
        catch (Exception e) { s.Stop(string.IsNullOrWhiteSpace(e.Message) ? "VST host failed." : e.Message); }
        finally
        {
            s.Stop();
            if (child != null)
            {
                try
                {
                    // The pipe was closed on leaving the try block. Give the
                    // engine time to dispose on its STA, then enforce the limit.
                    if (!child.WaitForExit(1000)) { child.Kill(); child.WaitForExit(250); }
                }
                catch (Exception) { }
                child.Dispose();
            }
            s.Ended.TrySetResult();
            Publish(s,s.Failure == null ? "stopped" : "error",name,format,s.Failure ?? "");
        }
    }

    public static bool RunChild(string[] args)
    {
        if (args.Length == 0 || args[0] != ChildFlag) return false;
        // Consume malformed helper invocations silently, before the editor mutex.
        try
        {
            // Child only: no critical-error, GP-fault or missing-file dialogs.
            SetErrorMode(0x0001 | 0x0002 | 0x8000);
            try { _ = WerSetFlags(0x20); } catch (EntryPointNotFoundException) { } // WER_FAULT_REPORTING_NO_UI
            var nonce = Environment.GetEnvironmentVariable(NonceVariable);
            Environment.SetEnvironmentVariable(NonceVariable,null);
            if (args.Length != 2 || nonce is not { Length:64 } || !nonce.All(Uri.IsHexDigit) ||
                !int.TryParse(args[1],out int pid) || pid <= 0 || pid == Environment.ProcessId) return true;
            var parent = Process.GetProcessById(pid);
            if (!string.Equals(parent.MainModule?.FileName,Environment.ProcessPath,StringComparison.OrdinalIgnoreCase) ||
                parent.StartTime > Process.GetCurrentProcess().StartTime) return true;
            using var pipe = new NamedPipeClientStream(".",PipePrefix+nonce,PipeDirection.InOut,
                PipeOptions.Asynchronous | PipeOptions.CurrentUserOnly,TokenImpersonationLevel.Identification);
            pipe.Connect(8000);
            if (!GetNamedPipeServerProcessId(pipe.SafePipeHandle,out uint actual) || actual != pid || parent.HasExited)
                return true;
            // Keep a handle to the verified process, not just its recyclable PID.
            // Independent of the pipe, the UI loop and the thread pool.
            new Thread(() =>
            {
                try { parent.WaitForExit(); } catch (Exception) { }
                Process.GetCurrentProcess().Kill();
            }) { Name="VST parent watcher", IsBackground=true }.Start();
            using var start = new CancellationTokenSource(TimeSpan.FromSeconds(10));
            var settings = ReadFrame<Settings>(pipe,start.Token).GetAwaiter().GetResult();
            if (!Valid(settings) || settings.Host != "naudio")
                throw new InvalidDataException("Invalid VST settings.");
            RunEngine(pipe,settings);
        }
        catch (Exception) { /* A closed pipe reports startup failure to the parent. */ }
        return true;
    }

    static void RunEngine(NamedPipeClientStream pipe, Settings settings)
    {
        Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
        using var dispatcher = new Control();
        _ = dispatcher.Handle;
        using var lifetime = new ApplicationContext();
        using var closing = new CancellationTokenSource();
        InstrumentEngine? engine = null;
        Task? work = null;
        int ended = 0;
        var outputLock = new object();
        void ReportToParent(Report report)
        {
            lock(outputLock) pipe.Write(Frame(report));
        }
        void Finish(string? error = null)
        {
            if (Interlocked.Exchange(ref ended,1) != 0) return;
            _ = closing.CancelAsync();
            if (!string.IsNullOrEmpty(error))
            {
                try { ReportToParent(new("error",Error:error[..Math.Min(error.Length,2048)])); }
                catch (Exception) { }
            }
            try { dispatcher.BeginInvoke((Action)lifetime.ExitThread); }
            catch (InvalidOperationException) { }
        }
        void OnFailure(string error) => Finish(string.IsNullOrWhiteSpace(error) ? "VST engine failure." : error);
        void UiError(object sender, ThreadExceptionEventArgs args) => OnFailure(args.Exception.Message);

        async Task Receive()
        {
            byte[] frame = new byte[CommandBytes];
            try
            {
                while (!closing.IsCancellationRequested)
                {
                    await pipe.ReadExactlyAsync(frame,closing.Token).ConfigureAwait(false);
                    if (closing.IsCancellationRequested) break;
                    switch (frame[0])
                    {
                        case Silence: engine!.Panic(); break;
                        case Volume: engine!.SetVolume(Math.Clamp((int)frame[1],0,100)); break;
                        case OpenUI: dispatcher.BeginInvoke(() => { if (!closing.IsCancellationRequested) engine!.ShowEditor(); }); break;
                        case Ping:
                        {
                            float peak = -1;
#if TD27_HOST_TEST
                            if (settings.Output == "offline")
                                for (int i = 0; i < 64; ++i) peak = Math.Max(peak, engine!.RenderOffline());
#endif
                            dispatcher.BeginInvoke(() =>
                            {
                                if (!closing.IsCancellationRequested)
                                    ReportToParent(new("alive",Metrics:engine!.GetMetrics(),Peak:peak,Ringing:engine.Ringing));
                            });
                            break;
                        }
                        case Load or Prepare or Activate or Discard:
                        {
                            byte command = frame[0];
                            var request = await ReadFrame<PresetRequest>(pipe, closing.Token).ConfigureAwait(false);
                            dispatcher.BeginInvoke(() =>
                            {
                                if (closing.IsCancellationRequested) return;
                                try
                                {
                                    string state;
                                    if (command == Load)
                                        state = PresetPath(request.Path) && engine!.LoadPreset(request.Path)
                                            ? "loaded" : "loadFailed";
                                    else if (command == Prepare)
                                        state = PresetPath(request.Path) && engine!.PreparePreset(request.Path)
                                            ? "prepared" : "prepareFailed";
                                    else if (command == Activate)
                                        state = request.Path is "standby" or "ringout" &&
                                            engine!.ActivatePreset(request.Path == "ringout")
                                            ? "activated" : "activateFailed";
                                    else
                                    {
                                        state = request.Path == "standby" && engine!.DiscardPreset()
                                            ? "discarded" : "discardFailed";
                                    }
                                    ReportToParent(new(state, RequestId:request.Id, Ringing:engine!.Ringing));
                                }
                                catch (Exception ex) { OnFailure(ex.Message); }
                            });
                            break;
                        }
                        case Save:
                        {
                            var request = await ReadFrame<PresetRequest>(pipe,closing.Token).ConfigureAwait(false);
                            dispatcher.BeginInvoke(() =>
                            {
                                if (closing.IsCancellationRequested) return;
                                bool saved = false;
                                try
                                {
                                    if (PresetPath(request.Path) && !Path.Exists(request.Path))
                                    {
                                        engine!.SavePreset(request.Path);
                                        saved = true;
                                    }
                                }
                                catch (Exception) { /* Refusing state export is not an engine failure. */ }
                                ReportToParent(new(saved ? "saved" : "saveFailed",RequestId:request.Id));
                            });
                            break;
                        }
                        case >= 0x80 and < 0xF0:
                            int n = frame[0] is >= 0xC0 and < 0xE0 ? 2 : 3;
                            if (frame[1] <= 127 && (n==2 || frame[2] <= 127))
                                engine!.Send(frame[..n],BinaryPrimitives.ReadInt64LittleEndian(frame.AsSpan(4)));
                            break;
                        default: throw new InvalidDataException("Invalid VST command.");
                    }
                }
            }
            catch (Exception) when (closing.IsCancellationRequested) { }
            catch (IOException) { Finish(); }
            catch (Exception e) { OnFailure(e.Message); }
        }

        Application.ThreadException += UiError;
        try
        {
            dispatcher.BeginInvoke(() =>
            {
                try
                {
                    engine = new InstrumentEngine(settings.Path,settings.Output,settings.Latency,settings.Volume,OnFailure,settings.RestorePath);
                    if (closing.IsCancellationRequested) return;
                    ReportToParent(new("ready",engine.Name,engine.Format,CanLoadPreset:true,CanPreload:true,CanRingOut:true));
                    work = Task.Run(Receive);
                }
                catch (Exception e) { OnFailure(e.Message); }
            });
            Application.Run(lifetime);
        }
        finally
        {
            Interlocked.Exchange(ref ended,1);
            closing.Cancel();
            Application.ThreadException -= UiError;
            // Avoid racing teardown with an in-flight call into native code.
            if (work == null || work.Wait(500)) engine?.Dispose();
        }
    }
}
