using System.Collections.Concurrent;
using System.Diagnostics;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.Marshalling;
using Microsoft.Win32;
using NAudio.CoreAudioApi;
using NAudio.Vst3;
using NAudio.Wave;

internal sealed record InstrumentMetrics(int Rate, int Frames, int PluginSamples, int OutputSamples,
    long Hits, double MeanMs, double MaxMs);

// Lives exclusively in the instrument child. The owner creates and disposes the
// module and its HWND editor on the same STA. Only Read runs on the audio thread.
internal sealed class InstrumentEngine : ISampleProvider, IDisposable
{
    private readonly Action<string> error;
    private readonly object midiGate = new();
    private readonly System.Threading.Lock outputGate = new();
    private readonly int uiThread = Environment.CurrentManagedThreadId;
    private readonly Vst3Module module;
    private Renderer renderer = null!;
    private Renderer? standby;
    private bool prepared, managingStandby;
    private volatile bool renderingTail, cancelTail;
    private TailMixer tailMixer;
    private const int MaxFrames = 1024;
    private readonly float[] tailBuffer = new float[MaxFrames * 2];
    private const int OfflineFrames = 64;
    private readonly int fixedFrames;
    private readonly int outputSamples = -1;
    private MMDevice? endpoint;
    private WasapiPlayer? player;
    private AsioDevice? asio;
    private volatile bool disposed;
    private bool switching;

    public string Name { get; }
    public string Format { get; }
    public WaveFormat WaveFormat => renderer.WaveFormat;
    public bool Ringing => renderingTail && !cancelTail;

    public static string[] AsioNames()
    {
        // Merely listing the choices must never instantiate a driver.
        using var key = Registry.LocalMachine.OpenSubKey(@"SOFTWARE\ASIO");
        return key?.GetSubKeyNames().Order(StringComparer.OrdinalIgnoreCase).ToArray() ?? [];
    }

    public InstrumentEngine(string path, string output, int latencyMs, int volume, Action<string> error,
        string? restorePath = null)
    {
        this.error = error;
        try
        {
            if (!Path.IsPathFullyQualified(path) || !path.EndsWith(".vst3", StringComparison.OrdinalIgnoreCase))
                throw new ArgumentException("Select a local VST3 instrument.");
            // Both instances share a single factory and DLL lifetime. Exiting
            // the standby instance must never unload the active one's module.
            module = Vst3Module.Load(path);
            if (output == "offline")
            {
                // Test harness only. Do not enumerate or open a playback device.
                fixedFrames = OfflineFrames;
                renderer = new Renderer(module, 48000, volume, restorePath);
                Name = renderer.Plugin.ClassInfo.Name;
                Format = $"Offline · 48000 Hz · {fixedFrames} frames";
            }
            else if (output.StartsWith("asio:", StringComparison.OrdinalIgnoreCase))
            {
                string driver = output[5..];
                if (!AsioNames().Contains(driver, StringComparer.OrdinalIgnoreCase))
                    throw new ArgumentException("ASIO driver not found.");
                asio = AsioDevice.Open(driver);
                renderer = new Renderer(module, asio.CurrentSampleRate, volume, restorePath);
                Name = renderer.Plugin.ClassInfo.Name;
                asio.InitPlayback(new AsioPlaybackOptions { Source = this.ToWaveProvider() });
                fixedFrames = asio.FramesPerBuffer;
                outputSamples = asio.OutputLatencySamples;
                asio.Stopped += OnStopped;
                asio.DriverResetRequest += ResetRequested;
                Format = $"ASIO · {driver} · {asio.CurrentSampleRate} Hz · {asio.FramesPerBuffer} frames";
                asio.Start();
            }
            else
            {
                if (output.Length != 0 && !output.Equals("wasapi", StringComparison.OrdinalIgnoreCase)
                    && !output.StartsWith("wasapi:", StringComparison.OrdinalIgnoreCase))
                    throw new ArgumentException("Unknown playback device.");
                using var enumerator = new MMDeviceEnumerator();
                endpoint = output.Length > 7 ? enumerator.GetDevice(output[7..]) :
                    enumerator.GetDefaultAudioEndpoint(DataFlow.Render, Role.Console);
                if (endpoint.DataFlow != DataFlow.Render || endpoint.State != DeviceState.Active)
                    throw new InvalidOperationException("The selected audio output is unavailable.");
                var builder = new WasapiPlayerBuilder().WithDevice(endpoint).WithSharedMode()
                    .WithEventSync().WithLatency(Math.Clamp(latencyMs, 3, 500)).WithMmcssThreadPriority();
                if (latencyMs <= 10) builder.WithLowLatency();
                player = builder.Build();
                int rate = player.DeviceMixFormat.SampleRate;
                renderer = new Renderer(module, rate, volume, restorePath);
                Name = renderer.Plugin.ClassInfo.Name;
                player.Init(this.ToWaveProvider());
                player.PlaybackStopped += OnStopped;
                Format = $"WASAPI · {player.DeviceFriendlyName} · {rate} Hz · {player.LatencyMilliseconds} ms" +
                    $" · VST3 ≤ {renderer.Plugin.MaxBlockSize} frames";
                player.Play();
            }
        }
        catch
        {
            Dispose();
            throw;
        }
    }

    private void OnStopped(object? sender, StoppedEventArgs args)
    {
        if (!disposed) error(args.Exception?.Message ?? "Audio playback stopped. Reopen the instrument.");
    }

    private void ResetRequested(object? sender, EventArgs args)
    {
        if (!disposed) error("ASIO driver requested a reset. Reopen the instrument.");
    }

    public void ShowEditor()
    {
        ObjectDisposedException.ThrowIf(disposed, this);
        if (Environment.CurrentManagedThreadId != uiThread)
            throw new InvalidOperationException("Open the editor on its owning UI thread.");
        if (!managingStandby && !switching) renderer.ShowEditor();
    }

    public void SavePreset(string path)
    {
        ObjectDisposedException.ThrowIf(disposed, this);
        if (Environment.CurrentManagedThreadId != uiThread)
            throw new InvalidOperationException("Save on the instrument's UI thread.");
        if (switching || managingStandby) throw new InvalidOperationException("A preset change is in progress.");
        renderer.SavePreset(path);
    }

    private bool CanChangePreset()
    {
        ObjectDisposedException.ThrowIf(disposed, this);
        if (Environment.CurrentManagedThreadId != uiThread)
            throw new InvalidOperationException("Change presets on the instrument's UI thread.");
        return !switching && !managingStandby;
    }

    private bool CanUseStandby()
    {
        if (!CanChangePreset() || Ringing) return false;
        // Panic may have cancelled the tail from the MIDI thread in the
        // middle of a callback. Join that block before touching its plug-in.
        if (renderingTail)
        {
            lock (outputGate) renderingTail = false;
        }
        return true;
    }

    public bool PreparePreset(string path)
    {
        if (!CanUseStandby()) return false;
        prepared = false;
        managingStandby = true;
        try
        {
            // The STA owns the standby instance. Its private, muted render
            // blocks never reach the hardware or the active MIDI queue.
            var next = new PresetState(renderer.Plugin).Read(path);
            bool fresh = standby == null;
            standby ??= new Renderer(module, WaveFormat.SampleRate, 0, cls: renderer.Plugin.ClassInfo);
            if (!standby.LoadPreset(next, offline: true)) return false;
            standby.Prime(fresh);
            prepared = true;
            return true;
        }
        catch (Exception)
        {
            // A second instance is optional. Losing it must never stop the
            // live instance or resurrect an earlier preparation.
            ReleaseStandby();
            return false;
        }
        finally { managingStandby = false; }
    }

    public bool ActivatePreset(bool ringOut = false)
    {
        if (!CanUseStandby() || !prepared || standby == null) return false;
        managingStandby = true;
        try
        {
            // No file access, native processing or disposal at the handoff.
            // Only already sounding notes can follow us across this boundary.
            renderer.HideEditor();
            lock (outputGate)
            lock (midiGate)
            {
                if (ringOut)
                {
                    renderer.ReleaseNotes();
                    tailMixer = new(WaveFormat.SampleRate);
                }
                standby.TakeOver(renderer);
                (renderer, standby) = (standby, renderer);
                prepared = false;
                cancelTail = false;
                renderingTail = ringOut;
            }
            return true;
        }
        finally { managingStandby = false; }
    }

    public bool DiscardPreset()
    {
        if (!CanUseStandby()) return false;
        managingStandby = true;
        try { ReleaseStandby(); }
        finally { managingStandby = false; }
        return true;
    }

    private void ReleaseStandby()
    {
        prepared = false;
        var old = standby;
        standby = null;
        old?.Dispose();
    }

    public bool LoadPreset(string path)
    {
        if (!CanChangePreset()) return false;
        prepared = false;
        // Validate and read the complete file while the old kit is still playable.
        var state = new PresetState(renderer.Plugin);
        Vst3PresetContents next;
        try { next = state.Read(path); }
        catch (Exception e) when (e is IOException or InvalidDataException or ArgumentException or
                                      UnauthorizedAccessException or NotSupportedException or OverflowException)
        {
            return false;
        }
        // Never block the pipe worker on state changes or play a burst of
        // accumulated hits once the new samples are available.
        lock (midiGate) switching = true;
        try { return renderer.LoadPreset(next, offline: player == null && asio == null); }
        finally { lock (midiGate) switching = false; }
    }

    public void Send(byte[] packet, long qpcTicks = 0)
    {
        lock (midiGate)
        {
            if (disposed) return;
            if (packet is [>= 0xb0 and <= 0xbf, 120 or 123, < 128, ..]) cancelTail = true;
            if (!switching) renderer.Send(packet, qpcTicks);
        }
    }

    public InstrumentMetrics GetMetrics() => renderer.GetMetrics(fixedFrames, outputSamples);

    public int Read(Span<float> output)
    {
        // The driver stays bound to this provider. Select one instance for
        // the entire callback and never wait for the UI in an audio callback.
        if (!outputGate.TryEnter())
        {
            output.Clear();
            return output.Length & ~1;
        }
        try
        {
            int length = renderer.Read(output);
            // Publish completion only after the final access to the old renderer.
            // No plug-in or editor is destroyed by the audio callback.
            if (renderingTail && !MixTail(output[..length])) renderingTail = false;
            return length;
        }
        finally { outputGate.Exit(); }
    }

    private bool MixTail(Span<float> output)
    {
        while (!output.IsEmpty)
        {
            if (cancelTail) return false;
            var old = tailBuffer.AsSpan(0, Math.Min(output.Length, tailBuffer.Length));
            standby!.ReadUnscaled(old);
            if (cancelTail || !tailMixer.Mix(output[..old.Length], old, renderer.Gain)) return false;
            output = output[old.Length..];
        }
        return true;
    }

    // Audio-thread state only. Use stereo sample frames, not wall time or
    // callback counts, so the cutoffs are identical at every block size.
    internal struct TailMixer(int rate)
    {
        private const float Quiet = 0.00025118864f; // -72 dBFS
        private readonly int quietLimit = (int)Math.Ceiling(rate * 0.4);
        private readonly int fadeLength = (int)Math.Ceiling(rate * 0.3);
        private long remaining = 30L * rate;
        private int quietFrames;

        public bool Mix(Span<float> live, ReadOnlySpan<float> previous, float gain)
        {
            for (int i = 0; i < live.Length; i += 2)
            {
                float l = previous[i], r = previous[i + 1];
                // Detect only the old instrument, before user volume and fade.
                quietFrames = MathF.Abs(l) < Quiet && MathF.Abs(r) < Quiet ? quietFrames + 1 : 0;
                --remaining;
                float scale = remaining < fadeLength ? gain * remaining / fadeLength : gain;
                live[i] = Math.Clamp(live[i] + l * scale, -1f, 1f);
                live[i + 1] = Math.Clamp(live[i + 1] + r * scale, -1f, 1f);
                if (quietFrames >= quietLimit || remaining == 0) return false;
            }
            return true;
        }
    }

    public float RenderOffline()
    {
        ObjectDisposedException.ThrowIf(disposed, this);
        if (asio != null || player != null) throw new InvalidOperationException("Playback device is active.");
        Span<float> stereo = stackalloc float[OfflineFrames * 2];
        Read(stereo);
        float peak = 0;
        foreach (float sample in stereo) peak = Math.Max(peak, Math.Abs(sample));
        return peak;
    }

    public void SetVolume(int volume)
    {
        lock (midiGate)
        {
            if (!disposed) renderer.SetVolume(volume);
        }
    }

    public void Panic()
    {
        lock (midiGate)
        {
            if (disposed) return;
            cancelTail = true;
            if (!switching) renderer.Panic();
        }
    }

    public void Dispose()
    {
        lock (midiGate)
        {
            if (disposed) return;
            disposed = true;
        }
        // Join the rendering thread before terminating the view/controller.
        try
        {
            if (player != null)
            {
                player.PlaybackStopped -= OnStopped;
                player.Dispose();
            }
            if (asio != null)
            {
                asio.Stopped -= OnStopped;
                asio.DriverResetRequest -= ResetRequested;
                asio.Dispose();
            }
        }
        finally
        {
            endpoint?.Dispose();
            try { ReleaseStandby(); }
            finally
            {
                try { renderer?.Dispose(); }
                finally { module?.Dispose(); }
            }
        }
    }

    // Independent of the selected output. An offline test can pull stereo blocks
    // directly from this provider without opening an audio endpoint.
    internal sealed class Renderer : ISampleProvider, IDisposable
    {
        public Vst3Plugin Plugin { get; }
        private EditorWindow? editor;
        private readonly Vst3InstrumentSampleProvider source;
        private readonly int channels;
        private readonly float[] scratch;
        private readonly InstrumentEvents events = new();
        private volatile int callbackFrames = -1;
        private readonly System.Threading.Lock renderGate = new();
        private volatile float gain;
        public float Gain => gain;
        private volatile bool silenced;
        private bool failed;
        private bool disposed;
        public WaveFormat WaveFormat { get; }

        public Renderer(Vst3Module module, int rate, int volume, string? restorePath = null,
            Vst3ClassInfo? cls = null)
        {
            if (rate <= 0) throw new InvalidOperationException("Invalid device sample rate.");
            try
            {
                cls ??= module.GetClasses().FirstOrDefault(c => c.IsInstrument) ??
                    throw new InvalidOperationException("This module does not export a VST3 instrument.");
                Plugin = module.CreatePlugin(cls, rate, MaxFrames);
                if (!Plugin.IsInstrument || Plugin.OutputChannelCount < 1)
                    throw new InvalidOperationException("The instrument has no usable audio output.");
                if (restorePath != null)
                {
                    var state = new PresetState(Plugin);
                    var initial = state.Read(restorePath);
                    state.Restore(initial.ComponentState, initial.ControllerState);
                }
                source = new Vst3InstrumentSampleProvider(Plugin);
                events.Install(Plugin);
                channels = source.WaveFormat.Channels;
                WaveFormat = WaveFormat.CreateIeeeFloatWaveFormat(rate, 2);
                scratch = channels == 2 ? [] : new float[checked(Plugin.MaxBlockSize * channels)];
                SetVolume(volume);
            }
            catch
            {
                Dispose();
                throw;
            }
        }

        public void SetVolume(int volume) => gain = Math.Clamp(volume, 0, 100) / 100f;

        public void ShowEditor()
        {
            if (editor is null || editor.IsDisposed)
                editor = new EditorWindow(Plugin, Plugin.ClassInfo.Name);
            if (editor.WindowState == FormWindowState.Minimized) editor.WindowState = FormWindowState.Normal;
            if (!editor.Visible) editor.Show();
            editor.Activate();
        }

        public void HideEditor()
        {
            if (editor is { IsDisposed: false, Visible: true }) editor.Hide();
        }

        public void Prime(bool fresh)
        {
            // SD3 can acknowledge the state before its first streamed samples
            // are ready. Advance muted blocks in real time during preparation.
            // This is a bounded head start, not a sample-readiness signal.
            int prerollMs = new PresetState(Plugin).ContinueProcessing ? (fresh ? 150 : 35) : 0;
            Task.Factory.StartNew(() =>
            {
                Span<float> stereo = stackalloc float[OfflineFrames * 2];
                long start = Stopwatch.GetTimestamp();
                for (int i = 0; ; i++)
                {
                    Read(stereo);
                    if (i >= 3 && Stopwatch.GetElapsedTime(start).TotalMilliseconds >= prerollMs) break;
                    if (prerollMs > 0) Thread.Sleep(1);
                }
            }, CancellationToken.None, TaskCreationOptions.LongRunning, TaskScheduler.Default).GetAwaiter().GetResult();
        }

        public void TakeOver(Renderer previous)
        {
            // Both renderers are quiescent and MIDI is excluded here.
            events.ContinueTiming(previous.events);
            callbackFrames = previous.callbackFrames;
            gain = previous.gain;
            previous.gain = 0;
        }

        public void ReleaseNotes()
        {
            events.ReleaseForPreset();
            Plugin.EnqueueControlChange(64, 0); // Lift sustain without choking one-shots.
        }

        public bool LoadPreset(Vst3PresetContents next, bool offline)
        {
            ObjectDisposedException.ThrowIf(disposed, this);
            var state = new PresetState(Plugin);
            (byte[] component, byte[] controller) previous;
            lock (renderGate)
            {
                try { previous = state.Capture(); }
                catch (Exception e) when (e is InvalidDataException or InvalidOperationException or
                                              TargetInvocationException or NotSupportedException)
                {
                    // This plug-in cannot give us a recovery point.
                    return false;
                }
                events.ReleaseForPreset();
                silenced = true;
                state.DiscardPendingChanges();
                if (!state.ContinueProcessing) return TryRestore(state.Restore);
            }

            // SD3 waits for its audio thread inside IComponent.setState. The
            // VST3 SDK permits that call on the UI thread during processing.
            // Only this call overlaps rendering, with the output silenced and
            // MIDI suspended. Controller and queue changes stay exclusive.
            return TryRestore((component, controller) =>
            {
                if (offline) ApplyOffline(state, component);
                else state.ApplyComponent(component);
                lock (renderGate) state.SyncController(component, controller);
            });

            bool TryRestore(Action<byte[], byte[]?> restore)
            {
                try
                {
                    restore(next.ComponentState, next.ControllerState);
                    return true;
                }
                catch (Exception)
                {
                    try { restore(previous.component, previous.controller); }
                    catch (Exception ex)
                    {
                        lock (renderGate) failed = true;
                        throw new InvalidOperationException("The instrument could not restore its previous state.", ex);
                    }
                    return false;
                }
            }
        }

        private void ApplyOffline(PresetState state, byte[] component)
        {
            // The offline test harness has no driver. Simulate its callback
            // only while SD3 waits for blocks, and join before touching the
            // controller, completing the request or attempting rollback.
            using var stop = new ManualResetEventSlim();
            var pump = Task.Factory.StartNew(() =>
            {
                Span<float> stereo = stackalloc float[OfflineFrames * 2];
                while (!stop.IsSet)
                {
                    Read(stereo);
                    stop.Wait(1);
                }
            }, CancellationToken.None, TaskCreationOptions.LongRunning, TaskScheduler.Default);
            try { state.ApplyComponent(component); }
            finally
            {
                stop.Set();
                pump.GetAwaiter().GetResult();
            }
        }

        public void SavePreset(string path)
        {
            ObjectDisposedException.ThrowIf(disposed, this);
            PresetState.CheckPath(path);
            if (Path.Exists(path)) throw new IOException("The preset already exists.");
            // Only the two native calls need exclusive access. File I/O is outside
            // the gate so the audio thread can resume before the save completes.
            byte[] component, controller;
            lock (renderGate) (component, controller) = new PresetState(Plugin).Capture();
            string temp = Path.Combine(Path.GetDirectoryName(path)!, Path.GetRandomFileName());
            var stream = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None);
            try
            {
                using (stream)
                {
                    Vst3Preset.Write(stream, Plugin.ClassInfo.ClassId, component, controller);
                    stream.Flush(true);
                }
                File.Move(temp, path, overwrite: false);
            }
            catch { File.Delete(temp); throw; }
        }

        public InstrumentMetrics GetMetrics(int fixedFrames, int outputSamples)
        {
            // WASAPI's reported milliseconds may be rounded and its current
            // padding isn't device latency. Use actual pulls and leave latency unknown.
            int frames = fixedFrames > 0 ? fixedFrames : callbackFrames;
            var (hits, mean, max) = events.GetTiming();
            return new(WaveFormat.SampleRate, frames, (int)Plugin.LatencySamples, outputSamples, hits, mean, max);
        }

        public void Send(ReadOnlySpan<byte> packet, long qpcTicks = 0)
        {
            if (packet.Length < 2 || packet[1] > 127) return;
            int command = packet[0] & 0xf0, channel = packet[0] & 15, key = packet[1];
            if (command == 0xd0) { Plugin.EnqueueChannelPressure(key / 127d); return; }
            if (packet.Length < 3 || packet[2] > 127) return;
            int value = packet[2];
            switch (command)
            {
                case 0x90 when value != 0:
                    events.Send(0, channel, key, value, qpcTicks);
                    silenced = false;
                    break;
                case 0x80:
                case 0x90:
                    events.Send(1, channel, key, value);
                    break;
                case 0xa0:
                    events.Send(3, channel, key, value);
                    break;
                case 0xb0:
                    if (key == 120 || key == 123) Panic();
                    else Plugin.EnqueueControlChange(key, value / 127d);
                    break;
                case 0xe0:
                    Plugin.EnqueuePitchBend((key + 128 * value) / 16383d);
                    break;
            }
        }

        public void Panic()
        {
            // Some samplers ignore note-offs on one-shots. Keep advancing their
            // tails silently until the next note played through this host.
            silenced = true;
            Plugin.EnqueueControlChange(64, 0);
            Plugin.EnqueueControlChange(120, 0);
            Plugin.EnqueueControlChange(123, 0);
            events.AllNotesOff();
        }

        public int Read(Span<float> output) => Read(output, applyGain: true);

        public void ReadUnscaled(Span<float> output) => Read(output, applyGain: false);

        private int Read(Span<float> output, bool applyGain)
        {
            if (output.Length >= 2) callbackFrames = output.Length / 2;
            // Never wait on potentially slow state calls inside a driver callback.
            if (!renderGate.TryEnter())
            {
                output.Clear();
                return output.Length & ~1;
            }
            try
            {
                if (!failed) return Render(output, applyGain);
                output.Clear();
                return output.Length & ~1;
            }
            finally { renderGate.Exit(); }
        }

        private int Render(Span<float> output, bool applyGain)
        {
            int length = output.Length & ~1;
            for (int offset = 0; offset < length;)
            {
                int n = Math.Min(Plugin.MaxBlockSize, (length - offset) / 2);
                events.BeginBlock();
                if (channels == 2)
                {
                    source.Read(output.Slice(offset, n * 2));
                    offset += n * 2;
                }
                else
                {
                    source.Read(scratch.AsSpan(0, n * channels));
                    for (int i = 0; i < n; i++)
                    {
                        output[offset++] = scratch[i * channels];
                        output[offset++] = scratch[i * channels + (channels == 1 ? 0 : 1)];
                    }
                }
            }
            float scale = silenced ? 0f : applyGain ? gain : 1f;
            for (int i = 0; i < length; i++)
            {
                float sample = output[i] * scale;
                output[i] = !float.IsFinite(sample) ? 0f : applyGain ? Math.Clamp(sample, -1f, 1f) : sample;
            }
            return length;
        }

        public void Dispose()
        {
            if (disposed) return;
            disposed = true;
            try { editor?.Dispose(); }
            finally { Plugin?.Dispose(); }
        }
    }

    // NAudio.Vst3 3.4.0's public LoadPreset discards the native setState result,
    // and SavePreset silently replaces failures with empty chunks. Keep its stream
    // adapter and standard file format, but check each actual plug-in return code.
    // Like the MIDI adapter below, revalidate these hooks when changing NAudio.
    private sealed class PresetState(Vst3Plugin plugin)
    {
        private const int NotImplemented = unchecked((int)0x80004001);
        // NAudio exposes the raw Windows TUID, not the preset header's text.
        private const string SuperiorDrummer3 = "535453563344736175706572696F7220";
        public bool ContinueProcessing => Processing(plugin) &&
            string.Equals(plugin.ClassInfo.ClassId, SuperiorDrummer3, StringComparison.OrdinalIgnoreCase);

        [UnsafeAccessor(UnsafeAccessorKind.StaticMethod, Name = "CaptureBlob")]
        private static extern byte[] CaptureBlob(Vst3Plugin? type, Func<nint, int> write);
        [UnsafeAccessor(UnsafeAccessorKind.StaticMethod, Name = "ApplyBlob")]
        private static extern void ApplyBlob(Vst3Plugin? type, Func<nint, int> read, byte[] bytes);
        [UnsafeAccessor(UnsafeAccessorKind.Field, Name = "_hasSeparateController")]
        private static extern ref bool HasSeparateController(Vst3Plugin plugin);
        [UnsafeAccessor(UnsafeAccessorKind.Field, Name = "_processing")]
        private static extern ref bool Processing(Vst3Plugin plugin);
        [UnsafeAccessor(UnsafeAccessorKind.Field, Name = "_immediateParamChanges")]
        private static extern ref ConcurrentQueue<(uint, double)> PendingParameters(Vst3Plugin plugin);
        [UnsafeAccessor(UnsafeAccessorKind.Field, Name = "_midiCcToParam")]
        private static extern ref Dictionary<short, uint> MidiMap(Vst3Plugin plugin);

        // The three COM interfaces are internal to NAudio. Use their generated
        // interop methods so no raw native vtable offsets are needed.
        private int Call(string field, string method, object arg, bool optional = false)
        {
            var info = typeof(Vst3Plugin).GetField(field, BindingFlags.NonPublic | BindingFlags.Instance);
            var target = info?.GetValue(plugin);
            if (target == null || info!.FieldType.GetMethod(method) is not { } entry)
                throw new NotSupportedException("The VST3 state adapter is incompatible with this host.");
            int hr = (int)entry.Invoke(target, [arg])!;
            if (hr != 0 && !(optional && hr == NotImplemented))
                throw new InvalidOperationException($"VST3 {field[1..]}.{method} failed (0x{hr:X8}).");
            return hr;
        }

        public static void CheckPath(string path)
        {
            if (!Path.IsPathFullyQualified(path) || !path.EndsWith(".vstpreset", StringComparison.OrdinalIgnoreCase))
                throw new ArgumentException("Expected an absolute .vstpreset path.");
        }

        public (byte[], byte[]) Capture()
        {
            var component = CaptureBlob(null, p => Call("_component", "GetState", p));
            if (component.Length == 0) throw new InvalidDataException("The instrument returned no preset state.");
            // A combined component/controller may store everything in Comp.
            var controller = CaptureBlob(null, p => Call("_controller", "GetState", p, optional: true));
            return (component, controller);
        }

        public Vst3PresetContents Read(string path)
        {
            CheckPath(path);
            var state = Vst3Preset.Read(path);
            if (state.FormatVersion != 1 || state.ComponentState.Length == 0)
                throw new InvalidDataException("Unsupported or empty VST3 preset.");
            if (!string.Equals(state.ClassId, plugin.ClassInfo.ClassId, StringComparison.OrdinalIgnoreCase))
                throw new InvalidDataException("This preset belongs to a different VST3 instrument.");
            return state;
        }

        public void Restore(byte[] component, byte[]? controller)
        {
            // A rejected setState leaves the processor stopped for rollback.
            if (Processing(plugin))
            {
                Call("_processor", "SetProcessing", (byte)0, optional: true);
                Processing(plugin) = false;
            }
            ApplyComponent(component);
            SyncController(component, controller);
            Call("_processor", "SetProcessing", (byte)1, optional: true);
            Processing(plugin) = true;
        }

        public void ApplyComponent(byte[] component) => Apply("_component", "SetState", component);

        public void SyncController(byte[] component, byte[]? controller)
        {
            if (HasSeparateController(plugin))
                Apply("_controller", "SetComponentState", component, optional: true);
            if (controller is { Length: > 0 }) Apply("_controller", "SetState", controller);
            DiscardPendingChanges();
            RefreshMidiMap();
        }

        public void DiscardPendingChanges()
        {
            // Do not let a queued CC or an edit from the previous kit override
            // a restored parameter on the first process block.
            while (PendingParameters(plugin).TryDequeue(out _)) { }
        }

        private void RefreshMidiMap()
        {
            // NAudio caches the channel-zero controller assignments once at
            // startup. A preset can change them, including the hi-hat CC.
            var field = typeof(Vst3Plugin).GetField("_controller", BindingFlags.NonPublic | BindingFlags.Instance);
            if (field?.GetValue(plugin) is not IInstrumentMidiMapping mapping) return;
            var map = MidiMap(plugin);
            map.Clear();
            for (short cc = 0; cc <= 129; cc++)
                if (mapping.GetMidiControllerAssignment(0, 0, cc, out uint param) == 0) map[cc] = param;
        }

        private void Apply(string field, string method, byte[] data, bool optional = false)
        {
            bool called = false;
            ApplyBlob(null, p =>
            {
                called = true;
                return Call(field, method, p, optional);
            }, data);
            if (!called) throw new InvalidOperationException("Could not initialize the VST3 state stream.");
        }
    }

    private sealed class EditorWindow : Form
    {
        private readonly Panel surface = new();
        private Vst3PluginView? view;

        public EditorWindow(Vst3Plugin plugin, string name)
        {
            Text = name + " · TD-27 Editor";
            StartPosition = FormStartPosition.CenterScreen;
            AutoScaleMode = AutoScaleMode.None;
            AutoScroll = true;
            Controls.Add(surface);
            try
            {
                view = plugin.CreateView() ?? throw new NotSupportedException("No native VST3 editor available.");
                view.Resized += OnViewResized;
                OnViewResized(view, view.GetSize());
                view.AttachTo(surface.Handle, surface.DeviceDpi / 96f);
                OnViewResized(view, view.GetSize());
                DpiChanged += (_, e) => view?.SetContentScaleFactor(e.DeviceDpiNew / 96f);
            }
            catch
            {
                Dispose();
                throw;
            }
        }

        private void OnViewResized(object? sender, Vst3ViewSize size)
        {
            if (size.Width <= 0 || size.Height <= 0) return;
            // Scroll oversized fixed editors rather than clipping their controls.
            var area = Screen.FromControl(this).WorkingArea;
            surface.Size = new Size(size.Width, size.Height);
            if (WindowState == FormWindowState.Normal)
                ClientSize = new Size(Math.Min(size.Width, area.Width - 48), Math.Min(size.Height, area.Height - 80));
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing && view is { } current)
            {
                view = null;
                current.Resized -= OnViewResized;
                current.Dispose();
            }
            base.Dispose(disposing);
        }
    }
}

[GeneratedComInterface, Guid("DF0FF9F7-49B7-4669-B63A-B7327ADBF5E5")]
[InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
internal partial interface IInstrumentMidiMapping
{
    [PreserveSig] int GetMidiControllerAssignment(int bus, short channel, short cc, out uint parameter);
}

// VST3 IEventList ABI on Windows x64. NAudio.Vst3 3.4.0's managed Event
// has a 48-byte payload in addition to the 24-byte header. A native plug-in
// passes a 48-byte *total* destination to getEvent. Supply an exact-size
// input list for note on, note off and polyphonic pressure (cymbal choke).
[StructLayout(LayoutKind.Explicit, Size = 48)]
internal struct InstrumentEvent
{
    [FieldOffset(16)] public ushort Flags;
    [FieldOffset(18)] public ushort Type;
    [FieldOffset(24)] public short Channel;
    [FieldOffset(26)] public short Pitch;
    [FieldOffset(28)] public float PressureOrOffVelocity;
    [FieldOffset(32)] public int OffOrPressureNoteId;
    [FieldOffset(32)] public float OnVelocity;
    [FieldOffset(40)] public int OnNoteId;
}

[GeneratedComInterface, Guid("3A2C4214-3463-49FE-B2C4-F397B9695A44")]
[InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
internal partial interface IInstrumentEvents
{
    [PreserveSig] int GetEventCount();
    [PreserveSig] int GetEvent(int index, out InstrumentEvent ev);
    [PreserveSig] int AddEvent(ref InstrumentEvent ev);
}

[GeneratedComClass]
internal sealed partial class InstrumentEvents : IInstrumentEvents
{
    // Keep host timestamps outside the native 48-byte event.
    private readonly ConcurrentQueue<(InstrumentEvent Event, long QpcTicks)> queue = new();
    private readonly InstrumentEvent[] block = new InstrumentEvent[2048];
    private readonly bool[] held = new bool[16 * 128];
    private readonly bool[] playing = new bool[16 * 128];
    private bool releasePlaying;
    private int count;
    private int timingVersion;
    private long hits, sumTicks, maxTicks;

    // Pinned dependency. Revalidate this narrow adapter when upgrading NAudio.
    [UnsafeAccessor(UnsafeAccessorKind.Field, Name = "_inputEventsPtr")]
    private static extern ref nint InputEvents(Vst3Plugin plugin);

    public unsafe void Install(Vst3Plugin plugin)
    {
        ref var slot = ref InputEvents(plugin);
        if (slot == 0) throw new NotSupportedException("The instrument has no MIDI event bus.");
        var old = slot;
        slot = (nint)ComInterfaceMarshaller<IInstrumentEvents>.ConvertToUnmanaged(this);
        // Vst3Plugin.Dispose releases the replacement interface.
        Marshal.Release(old);
    }

    public void Send(ushort type, int channel, int key, int value, long qpcTicks = 0)
    {
        var ev = new InstrumentEvent { Flags = 1, Type = type, Channel = (short)channel, Pitch = (short)key };
        if (type != 3) held[128 * channel + key] = type == 0;
        if (type == 0) { ev.OnVelocity = value / 127f; ev.OnNoteId = -1; }
        else { ev.PressureOrOffVelocity = value / 127f; ev.OffOrPressureNoteId = -1; }
        queue.Enqueue((ev, type == 0 && value > 0 ? qpcTicks : 0));
    }

    public void AllNotesOff()
    {
        for (int i = 0; i < held.Length; i++)
            if (held[i]) Send(1, i / 128, i % 128, 0);
    }

    // Both producer and renderer are paused. Ignore unsounded hits and send
    // releases only for notes the processor actually received. A matching
    // note-off may still be queued even when the key is no longer held.
    public void ReleaseForPreset()
    {
        while (queue.TryDequeue(out _)) { }
        Array.Clear(held);
        count = 0;
        releasePlaying = true;
    }

    public void BeginBlock()
    {
        count = 0;
        if (releasePlaying)
        {
            // Write releases directly to the existing block. No replacement
            // queue or new queue segments are needed at the swap boundary.
            for (int i = 0; i < playing.Length; i++)
            {
                if (!playing[i]) continue;
                playing[i] = false;
                block[count++] = new InstrumentEvent
                {
                    Flags = 1, Type = 1, Channel = (short)(i / 128), Pitch = (short)(i % 128),
                    OffOrPressureNoteId = -1
                };
            }
            releasePlaying = false;
        }
        long newHits = 0, total = 0, longest = 0;
        while (count < block.Length && queue.TryDequeue(out var pending))
        {
            var ev = pending.Event;
            block[count++] = ev;
            if (ev.Type is 0 or 1) playing[128 * ev.Channel + ev.Pitch] = ev.Type == 0;
            if (pending.QpcTicks <= 0) continue;
            long elapsed = Stopwatch.GetTimestamp() - pending.QpcTicks;
            if (elapsed < 0) continue;
            newHits++;
            total += elapsed;
            longest = Math.Max(longest, elapsed);
        }
        if (newHits == 0) return;
        // Single audio writer. Only the telemetry reader retries on overlap.
        Interlocked.Increment(ref timingVersion);
        hits += newHits;
        sumTicks += total;
        maxTicks = Math.Max(maxTicks, longest);
        Interlocked.Increment(ref timingVersion);
    }

    public void ContinueTiming(InstrumentEvents previous)
    {
        Interlocked.Increment(ref timingVersion);
        hits = previous.hits;
        sumTicks = previous.sumTicks;
        maxTicks = previous.maxTicks;
        Interlocked.Increment(ref timingVersion);
    }

    public (long Hits, double MeanMs, double MaxMs) GetTiming()
    {
        while (true)
        {
            int version = Volatile.Read(ref timingVersion);
            if ((version & 1) != 0) continue;
            long n = hits, total = sumTicks, longest = maxTicks;
            Thread.MemoryBarrier();
            if (version != Volatile.Read(ref timingVersion)) continue;
            double ms = 1000d / Stopwatch.Frequency;
            return (n, n == 0 ? 0 : total * ms / n, longest * ms);
        }
    }

    public int GetEventCount() => count;
    public int GetEvent(int index, out InstrumentEvent ev)
    {
        if ((uint)index >= (uint)count) { ev = default; return 1; }
        ev = block[index];
        return 0;
    }
    public int AddEvent(ref InstrumentEvent ev) => 1;
}
