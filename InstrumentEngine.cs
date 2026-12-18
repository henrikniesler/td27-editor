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
internal sealed class InstrumentEngine : IDisposable
{
    private readonly Action<string> error;
    private readonly object midiGate = new();
    private readonly int uiThread = Environment.CurrentManagedThreadId;
    private readonly Renderer renderer = null!;
    private const int OfflineFrames = 64;
    private readonly int fixedFrames;
    private readonly int outputSamples = -1;
    private MMDevice? endpoint;
    private WasapiPlayer? player;
    private AsioDevice? asio;
    private EditorWindow? editor;
    private volatile bool disposed;

    public string Name { get; }
    public string Format { get; }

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
            if (output == "offline")
            {
                // Test harness only. Do not enumerate or open a playback device.
                fixedFrames = OfflineFrames;
                renderer = new Renderer(path, 48000, volume, restorePath);
                Name = renderer.Plugin.ClassInfo.Name;
                Format = $"Offline · 48000 Hz · {fixedFrames} frames";
            }
            else if (output.StartsWith("asio:", StringComparison.OrdinalIgnoreCase))
            {
                string driver = output[5..];
                if (!AsioNames().Contains(driver, StringComparer.OrdinalIgnoreCase))
                    throw new ArgumentException("ASIO driver not found.");
                asio = AsioDevice.Open(driver);
                renderer = new Renderer(path, asio.CurrentSampleRate, volume, restorePath);
                Name = renderer.Plugin.ClassInfo.Name;
                asio.InitPlayback(new AsioPlaybackOptions { Source = renderer.ToWaveProvider() });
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
                renderer = new Renderer(path, rate, volume, restorePath);
                Name = renderer.Plugin.ClassInfo.Name;
                player.Init(renderer.ToWaveProvider());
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
        if (editor is null || editor.IsDisposed)
            editor = new EditorWindow(renderer.Plugin, Name);
        if (editor.WindowState == FormWindowState.Minimized) editor.WindowState = FormWindowState.Normal;
        if (!editor.Visible) editor.Show();
        editor.Activate();
    }

    public void SavePreset(string path)
    {
        ObjectDisposedException.ThrowIf(disposed, this);
        if (Environment.CurrentManagedThreadId != uiThread)
            throw new InvalidOperationException("Save on the instrument's UI thread.");
        renderer.SavePreset(path);
    }

    public void Send(byte[] packet, long qpcTicks = 0)
    {
        lock (midiGate)
        {
            if (!disposed) renderer.Send(packet, qpcTicks);
        }
    }

    public InstrumentMetrics GetMetrics() => renderer.GetMetrics(fixedFrames, outputSamples);

    public float RenderOffline()
    {
        ObjectDisposedException.ThrowIf(disposed, this);
        if (asio != null || player != null) throw new InvalidOperationException("Playback device is active.");
        Span<float> stereo = stackalloc float[OfflineFrames * 2];
        renderer.Read(stereo);
        float peak = 0;
        foreach (float sample in stereo) peak = Math.Max(peak, Math.Abs(sample));
        return peak;
    }

    public void SetVolume(int volume) => renderer.SetVolume(volume);

    public void Panic()
    {
        lock (midiGate)
        {
            if (!disposed) renderer.Panic();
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
            try { editor?.Dispose(); }
            finally { renderer?.Dispose(); }
        }
    }

    // Independent of the selected output. An offline test can pull stereo blocks
    // directly from this provider without opening an audio endpoint.
    internal sealed class Renderer : ISampleProvider, IDisposable
    {
        private readonly Vst3Module module;
        public Vst3Plugin Plugin { get; }
        private readonly Vst3InstrumentSampleProvider source;
        private readonly int channels;
        private readonly float[] scratch;
        private readonly InstrumentEvents events = new();
        private volatile int callbackFrames = -1;
        private readonly System.Threading.Lock renderGate = new();
        private volatile float gain;
        private volatile bool silenced;
        private bool disposed;
        public WaveFormat WaveFormat { get; }

        public Renderer(string path, int rate, int volume, string? restorePath = null)
        {
            if (rate <= 0) throw new InvalidOperationException("Invalid device sample rate.");
            if (!Path.IsPathFullyQualified(path) || !path.EndsWith(".vst3", StringComparison.OrdinalIgnoreCase))
                throw new ArgumentException("Select a local VST3 instrument.");
            module = Vst3Module.Load(path);
            try
            {
                var cls = module.GetClasses().FirstOrDefault(c => c.IsInstrument) ??
                    throw new InvalidOperationException("This module does not export a VST3 instrument.");
                Plugin = module.CreatePlugin(cls, rate, 1024);
                if (!Plugin.IsInstrument || Plugin.OutputChannelCount < 1)
                    throw new InvalidOperationException("The instrument has no usable audio output.");
                if (restorePath != null) new PresetState(Plugin).Restore(restorePath);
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

        public int Read(Span<float> output)
        {
            if (output.Length >= 2) callbackFrames = output.Length / 2;
            // Never wait on a potentially slow getState inside a driver callback.
            if (!renderGate.TryEnter())
            {
                output.Clear();
                return output.Length & ~1;
            }
            try { return Render(output); }
            finally { renderGate.Exit(); }
        }

        private int Render(Span<float> output)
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
            float scale = silenced ? 0f : gain;
            for (int i = 0; i < length; i++)
            {
                float sample = output[i] * scale;
                output[i] = float.IsFinite(sample) ? Math.Clamp(sample, -1f, 1f) : 0f;
            }
            return length;
        }

        public void Dispose()
        {
            if (disposed) return;
            disposed = true;
            try { Plugin?.Dispose(); }
            finally { module.Dispose(); }
        }
    }

    // NAudio.Vst3 3.4.0's public LoadPreset discards the native setState result,
    // and SavePreset silently replaces failures with empty chunks. Keep its stream
    // adapter and standard file format, but check each actual plug-in return code.
    // Like the MIDI adapter below, revalidate these hooks when changing NAudio.
    private sealed class PresetState(Vst3Plugin plugin)
    {
        private const int NotImplemented = unchecked((int)0x80004001);

        [UnsafeAccessor(UnsafeAccessorKind.StaticMethod, Name = "CaptureBlob")]
        private static extern byte[] CaptureBlob(Vst3Plugin? type, Func<nint, int> write);
        [UnsafeAccessor(UnsafeAccessorKind.StaticMethod, Name = "ApplyBlob")]
        private static extern void ApplyBlob(Vst3Plugin? type, Func<nint, int> read, byte[] bytes);
        [UnsafeAccessor(UnsafeAccessorKind.Field, Name = "_hasSeparateController")]
        private static extern ref bool HasSeparateController(Vst3Plugin plugin);
        [UnsafeAccessor(UnsafeAccessorKind.Field, Name = "_processing")]
        private static extern ref bool Processing(Vst3Plugin plugin);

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

        public void Restore(string path)
        {
            CheckPath(path);
            var state = Vst3Preset.Read(path);
            if (state.FormatVersion != 1 || state.ComponentState.Length == 0)
                throw new InvalidDataException("Unsupported or empty VST3 preset.");
            if (!string.Equals(state.ClassId, plugin.ClassInfo.ClassId, StringComparison.OrdinalIgnoreCase))
                throw new InvalidDataException("This preset belongs to a different VST3 instrument.");

            // Only during construction, before the audio device starts. On failure
            // the constructor disposes the stopped instance without playing a note.
            Call("_processor", "SetProcessing", (byte)0, optional: true);
            Processing(plugin) = false;
            Apply("_component", "SetState", state.ComponentState);
            if (HasSeparateController(plugin))
                Apply("_controller", "SetComponentState", state.ComponentState, optional: true);
            if (state.ControllerState is { Length: > 0 } controller)
                Apply("_controller", "SetState", controller);
            Call("_processor", "SetProcessing", (byte)1, optional: true);
            Processing(plugin) = true;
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

    public void BeginBlock()
    {
        count = 0;
        long newHits = 0, total = 0, longest = 0;
        while (count < block.Length && queue.TryDequeue(out var pending))
        {
            block[count++] = pending.Event;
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
