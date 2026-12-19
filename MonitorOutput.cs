using NAudio.CoreAudioApi;
using NAudio.Wave;

// The capture device is shared with the recorder. Only this listen path changes
// rate and gain. Construct and dispose it on the owning UI thread.
internal sealed class MonitorOutput : IDisposable
{
    readonly StereoBuffer source;
    MMDevice? endpoint;
    WasapiPlayer? player;
    AsioDevice? asio;
    volatile bool disposed;
    volatile string? error;

    public string Label { get; }
    public string? Error
    {
        get
        {
            if (!disposed && error == null && Environment.TickCount64 - source.LastPull > 5000)
                Fail("No response from the monitor output. Check the device and restart monitoring.");
            return error;
        }
    }

    public float Gain { get => source.Gain; set => source.Gain = value; }
    public void Feed(float[] interleavedStereo)
    {
        if (!disposed && error == null) source.Feed(interleavedStereo);
    }

    // Don't offer a route back into the module. User-renamed and aggregate
    // endpoints still need to be checked by the person selecting the output.
    internal static bool IsModule(string name) =>
        string.Concat(name.Where(char.IsLetterOrDigit)).Contains("TD27", StringComparison.OrdinalIgnoreCase);
    static bool IsModule(MMDevice device) => IsModule(device.FriendlyName) || IsModule(device.DeviceFriendlyName);

    public static object Devices()
    {
        var devices = new List<object>();
        try
        {
            // Name lookup only. Opening a driver could seize an interface in use.
            foreach (var name in AsioDevice.GetDriverNames().Order(StringComparer.OrdinalIgnoreCase))
                if (!IsModule(name)) devices.Add(new { key = "asio:" + name, label = "ASIO · " + name });
        }
        catch (Exception) { /* ASIO enumeration can fail independently of WASAPI. */ }
        try
        {
            using var enumerator = new MMDeviceEnumerator();
            using var endpoints = enumerator.EnumerateAudioEndPoints(DataFlow.Render, DeviceState.Active);
            foreach (var device in endpoints)
                using (device)
                    if (!IsModule(device))
                        devices.Add(new { key = "wasapi:" + device.ID, label = "WASAPI · " + device.FriendlyName });
        }
        catch (Exception) { /* Keep available ASIO outputs if Windows audio is unavailable. */ }
        return devices.ToArray();
    }

    public MonitorOutput(string key, int inputRate, int pair, float gain)
    {
        if (pair is < 0 or > 31) throw new ArgumentOutOfRangeException(nameof(pair));
        try
        {
            if (key.StartsWith("asio:", StringComparison.Ordinal))
            {
                string driver = key[5..];
                if (IsModule(driver) || !AsioDevice.GetDriverNames().Contains(driver, StringComparer.OrdinalIgnoreCase))
                    throw new InvalidOperationException("Choose a separate, available ASIO interface.");
                asio = AsioDevice.Open(driver);
                int left = 2 * pair;
                if (left + 1 >= asio.Capabilities.NbOutputChannels)
                    throw new InvalidOperationException("This interface does not have the selected stereo pair.");
                source = new StereoBuffer(inputRate, asio.CurrentSampleRate, gain);
                asio.InitPlayback(AsioPlaybackOptions.From(source, [left, left + 1]));
                asio.Stopped += OnStopped;
                asio.DriverResetRequest += ResetRequested;
                Label = $"ASIO · {driver} · {left + 1}/{left + 2} · {asio.CurrentSampleRate} Hz";
                asio.Start();
            }
            else if (key.StartsWith("wasapi:", StringComparison.Ordinal) && key.Length > 7 && pair == 0)
            {
                using var enumerator = new MMDeviceEnumerator();
                endpoint = enumerator.GetDevice(key[7..]);
                if (endpoint.DataFlow != DataFlow.Render || endpoint.State != DeviceState.Active || IsModule(endpoint))
                    throw new InvalidOperationException("Choose a separate, available Windows audio output.");
                player = new WasapiPlayerBuilder().WithDevice(endpoint).WithSharedMode().WithEventSync()
                    .WithLatency(40).WithMmcssThreadPriority().Build();
                int rate = player.DeviceMixFormat.SampleRate;
                source = new StereoBuffer(inputRate, rate, gain);
                player.Init(source.ToWaveProvider());
                player.PlaybackStopped += OnStopped;
                Label = $"WASAPI · {player.DeviceFriendlyName} · {rate} Hz";
                player.Play();
            }
            else throw new ArgumentException("Select a monitor output. Windows outputs use stereo pair 1/2.");
        }
        catch
        {
            Dispose();
            throw;
        }
    }

    void Fail(string message)
    {
        if (disposed) return;
        error = message;
        source.Gain = 0;
    }
    void OnStopped(object? sender, StoppedEventArgs args) =>
        Fail(args.Exception?.Message ?? "The monitor output stopped.");
    void ResetRequested(object? sender, EventArgs args) =>
        Fail("ASIO settings changed. Restart monitoring.");

    public void Dispose()
    {
        if (disposed) return;
        disposed = true;
        if (source != null) source.Gain = 0;
        if (asio != null)
        {
            asio.Stopped -= OnStopped;
            asio.DriverResetRequest -= ResetRequested;
            asio.Dispose();
        }
        try
        {
            if (player != null)
            {
                player.PlaybackStopped -= OnStopped;
                player.Dispose();
            }
        }
        finally { endpoint?.Dispose(); }
    }

    // One writer (capture callback), one reader (playback callback). Publish
    // positions only after completing a block. Neither callback allocates or
    // waits for the other. The filter history stays inside the unread span.
    internal sealed class StereoBuffer : ISampleProvider
    {
        const int Phases = 1024;
        readonly int inputRate, mask, taps;
        readonly float[] ring, filter;
        readonly double ratio;
        readonly float fadeStep;
        long written, read, lastPull = Environment.TickCount64;
        int overflow, packetSize;
        bool playing;
        double phase, drift;
        volatile float gain;
        float volume;

        public WaveFormat WaveFormat { get; }
        public long LastPull => Volatile.Read(ref lastPull);
        public float Gain { get => gain; set => gain = float.IsFinite(value) ? Math.Clamp(value, 0, 1) : 0; }

        public StereoBuffer(int inputRate, int outputRate, float gain)
        {
            if (inputRate is < 8000 or > 384000 || outputRate is < 8000 or > 384000)
                throw new ArgumentException("Invalid monitor sample rate.");
            this.inputRate = inputRate;
            WaveFormat = WaveFormat.CreateIeeeFloatWaveFormat(outputRate, 2);
            Gain = gain;
            ratio = (double)inputRate / outputRate;
            int capacity = 1;
            while (capacity < inputRate / 3) capacity *= 2;
            mask = capacity - 1;
            ring = new float[capacity * 2];
            fadeStep = 1f / (outputRate * .005f);
            taps = 64 * Math.Clamp((int)Math.Ceiling(ratio), 1, 4);
            filter = BuildFilter(taps, .965 / Math.Max(1, ratio));
            written = taps / 2 - 1; // Start with silent history so the first attack is retained.
        }

        // Blackman-windowed sinc. Precompute fractional delays at the device
        // rates so downsampling also removes energy above the new Nyquist.
        static float[] BuildFilter(int taps, double cutoff)
        {
            float[] table = new float[taps * Phases];
            for (int p = 0; p < Phases; p++)
            {
                Span<float> row = table.AsSpan(p * taps, taps);
                double sum = 0;
                for (int i = 0; i < taps; i++)
                {
                    double x = i - (taps / 2 - 1) - (double)p / Phases;
                    double angle = 2 * Math.PI * x / taps;
                    double window = .42 + .5 * Math.Cos(angle) + .08 * Math.Cos(2 * angle);
                    double sinc = x == 0 ? cutoff : Math.Sin(Math.PI * x * cutoff) / (Math.PI * x);
                    row[i] = (float)(sinc * window);
                    sum += row[i];
                }
                for (int i = 0; i < taps; i++) row[i] /= (float)sum;
            }
            return table;
        }

        public void Feed(ReadOnlySpan<float> stereo)
        {
            int frames = stereo.Length / 2;
            long pos = written;
            if (frames > mask + 1 - (pos - Volatile.Read(ref read)))
            {
                // Don't overwrite samples still being read. The reader will
                // discard stale audio and re-prime on the next callback.
                Volatile.Write(ref overflow, 1);
                return;
            }
            int offset = ((int)pos & mask) * 2;
            int first = Math.Min(frames * 2, ring.Length - offset);
            stereo[..first].CopyTo(ring.AsSpan(offset));
            stereo[first..(frames * 2)].CopyTo(ring);
            if (frames > packetSize) Volatile.Write(ref packetSize, frames);
            Volatile.Write(ref written, pos + frames);
        }

        public int Read(Span<float> output)
        {
            Volatile.Write(ref lastPull, Environment.TickCount64);
            int frames = output.Length / 2;
            int block = (int)Math.Ceiling(frames * ratio * 1.002);
            long pos = read;
            long end = Volatile.Read(ref written);
            // Reserve 60 ms for typical 10 ms input packets, or up to
            // 100 ms for drivers delivering the entire 80 ms capture buffer.
            int reserve = Math.Clamp(Volatile.Read(ref packetSize) * 5 / 4, inputRate * 60 / 1000, inputRate / 10);
            int target = reserve + block + taps;
            long count = end - pos;
            bool stale = Interlocked.Exchange(ref overflow, 0) != 0 || count > target + inputRate / 8;
            if (stale || (playing && count < block + taps))
            {
                // Discard the tail on a discontinuity. Keep only a silent
                // half-window so no old audio reappears when the input resumes.
                long restart = end - (taps / 2 - 1);
                for (long i = restart; i < end; i++)
                {
                    int j = ((int)i & mask) * 2;
                    ring[j] = ring[j + 1] = 0;
                }
                Volatile.Write(ref read, restart);
                count = 0;
                playing = false;
                volume = 0;
                phase = drift = 0;
            }
            if (!playing && count < target)
            {
                output.Clear();
                return output.Length;
            }

            // The TD-27 and the headphone interface have independent clocks.
            // Track average fill slowly, ignoring packet jitter. Limit the
            // correction to ±0.15% while keeping latency bounded.
            double desired = Math.Clamp((count - target) / (inputRate * 5d), -.0015, .0015);
            if (playing) drift += (desired - drift) * Math.Min(1, 2d * frames / WaveFormat.SampleRate);
            playing = true;
            double step = ratio * (1 + drift);
            float level = gain;
            if (level == 0) volume = 0;
            for (int i = 0; i < frames * 2; i += 2)
            {
                float left = 0, right = 0;
                int f = (int)(phase * Phases) * taps;
                for (int k = 0; k < taps; k++)
                {
                    int j = (((int)pos + k) & mask) * 2;
                    float a = filter[f + k];
                    left += ring[j] * a;
                    right += ring[j + 1] * a;
                }
                volume += Math.Clamp(level - volume, -fadeStep, fadeStep);
                output[i] = Sample(left * volume);
                output[i + 1] = Sample(right * volume);
                phase += step;
                pos += (int)phase;
                phase -= (int)phase;
            }
            if ((output.Length & 1) != 0) output[^1] = 0;
            Volatile.Write(ref read, pos);
            return output.Length;
        }

        static float Sample(float value) => float.IsFinite(value) ? Math.Clamp(value, -1, 1) : 0;
    }
}
