using System.Buffers;
using System.Buffers.Binary;
using System.Diagnostics;
using System.Runtime.InteropServices;
using NAudio.CoreAudioApi;
using NAudio.Wave;

/// One explicitly selected capture endpoint shared by the monitor and the sampler.
/// Never follow default-device changes (a disconnected module must not open a mic).
internal sealed class AudioInput : IDisposable
{
    readonly MMDevice endpoint;
    readonly WasapiRecorder? recorder;
    readonly StereoCapture stream = null!;
    int disposed;

    public string Label { get; }
    public int Rate => stream.Rate;
    public float Peak => stream.Peak;
    public string? Error => stream.Error;
    public event Action<float[]>? Samples
    {
        add => stream.Samples += value;
        remove => stream.Samples -= value;
    }

    public static object Devices()
    {
        using var enumerator = new MMDeviceEnumerator();
        using var devices = enumerator.EnumerateAudioEndPoints(DataFlow.Capture, DeviceState.Active);
        var list = new List<object>();
        foreach (var device in devices)
        {
            using (device) list.Add(new { key = device.ID, label = device.FriendlyName });
        }
        return list.ToArray();
    }

    // Query only the shared engine format. No stream initialization, recorder,
    // default endpoint lookup or microphone access is needed for an estimate.
    public static int EstimateRate(string? key, int pair)
    {
        if (string.IsNullOrWhiteSpace(key) || key.Contains('\0') || pair is < 0 or > 31) return 0;
        try
        {
            using var enumerator = new MMDeviceEnumerator();
            using var device = enumerator.GetDevice(key);
            if (device.DataFlow != DataFlow.Capture || device.State != DeviceState.Active) return 0;
            using var client = device.CreateAudioClient();
            // Apply the same format and pair checks as capture, entirely in memory.
            return new StereoCapture(client.MixFormat, pair).Rate;
        }
        catch (Exception ex) when (ex is COMException or IOException or UnauthorizedAccessException or
                                   ArgumentException or NotSupportedException or InvalidOperationException)
        {
            return 0; // Unplugged, unavailable or unsupported.
        }
    }

    public AudioInput(string key, int pair = 0)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(key);
        using var enumerator = new MMDeviceEnumerator();
        endpoint = enumerator.GetDevice(key);
        try
        {
            if (endpoint.DataFlow != DataFlow.Capture || endpoint.State != DeviceState.Active)
                throw new InvalidOperationException("The selected recording device is unavailable.");
            Label = endpoint.FriendlyName;
            recorder = new WasapiRecorderBuilder().WithDevice(endpoint).WithSharedMode()
                .WithEventSync().WithBufferLength(80).WithMmcssThreadPriority("Audio").Build();
            stream = new StereoCapture(recorder.WaveFormat, pair);
            recorder.DataAvailable += stream.Receive;
            recorder.RecordingStopped += Stopped;
            recorder.StartRecording();
        }
        catch
        {
            Dispose();
            throw;
        }
    }

    void Stopped(object? sender, StoppedEventArgs e) =>
        stream.Fail(e.Exception?.Message ?? "Recording device stopped. Reconnect the audio input.");

    public void Begin() => stream.Begin();
    public void CancelTake() => stream.Cancel();
    public byte[] Finish() => stream.Finish();

    public void Dispose()
    {
        if (Interlocked.Exchange(ref disposed, 1) != 0) return;
        stream?.Fail("Audio input closed.");
        stream?.Cancel();
        try
        {
            if (recorder != null)
            {
                if (stream != null) recorder.DataAvailable -= stream.Receive;
                recorder.RecordingStopped -= Stopped;
                recorder.Dispose();
            }
        }
        finally { endpoint.Dispose(); }
    }
}

// Kept independent of the device so packet handling can run against synthetic data.
internal sealed class StereoCapture
{
    readonly object gate = new();
    readonly int channels, bytesPerSample, pairOffset;
    readonly bool floating;
    readonly int capacity;
    long lastPacket = Stopwatch.GetTimestamp();
    long? nextFrame;
    volatile float peak;
    string? failure;

    float[]? take;
    int count;
    long started;
    string? rejected;

    public event Action<float[]>? Samples;
    public int Rate { get; }
    public float Peak => peak;
    public string? Error => Volatile.Read(ref failure) ??
        (Stopwatch.GetElapsedTime(Volatile.Read(ref lastPacket)).TotalSeconds > 2
            ? "No audio packets. Check the USB connection and Windows recording device." : null);

    public StereoCapture(WaveFormat format, int pair = 0)
    {
        if (format is WaveFormatExtensible ext) format = ext.ToStandardWaveFormat();
        Rate = format.SampleRate;
        channels = format.Channels;
        bytesPerSample = format.BitsPerSample / 8;
        floating = format.Encoding == WaveFormatEncoding.IeeeFloat;
        if (Rate is < 8000 or > 192000 || channels < 1 || format.BlockAlign != bytesPerSample * channels ||
            !(floating && format.BitsPerSample == 32 ||
              format.Encoding == WaveFormatEncoding.Pcm && format.BitsPerSample is 16 or 24 or 32))
            throw new NotSupportedException($"Unsupported recording format {format}.");
        if (pair < 0 || pair >= Math.Max(1, channels / 2))
            throw new InvalidOperationException($"The selected input exposes {channels} channel(s). Select a valid stereo pair.");
        pairOffset = pair * 2 * bytesPerSample;
        capacity = Rate * 2 * 15;
    }

    public void Fail(string message) => Interlocked.CompareExchange(ref failure, message, null);

    public void Begin()
    {
        lock (gate)
        {
            if (Error is string error) throw new InvalidOperationException(error);
            if (take != null) throw new InvalidOperationException("A recording is already in progress.");
            take = ArrayPool<float>.Shared.Rent(capacity);
            count = 0;
            rejected = null;
            started = Stopwatch.GetTimestamp();
        }
    }

    public void Cancel()
    {
        lock (gate)
        {
            if (take != null) ArrayPool<float>.Shared.Return(take);
            take = null;
        }
    }

    public byte[] Finish()
    {
        float[] data;
        int length;
        string? reason;
        lock (gate)
        {
            data = take ?? throw new InvalidOperationException("No recording in progress.");
            take = null;
            length = count;
            reason = Error ?? rejected;
            if (length < Rate / 5 || length < (Stopwatch.GetElapsedTime(started).TotalSeconds - 0.2) * Rate * 2)
                reason ??= "Too few audio frames received. Check the selected input and repeat the take.";
        }
        // Never hold the callback lock while encoding a complete recording.
        try
        {
            if (reason != null) throw new InvalidOperationException(reason);
            return Encode(data.AsSpan(0, length));
        }
        finally { ArrayPool<float>.Shared.Return(data); }
    }

    public void Receive(ReadOnlySpan<byte> packet, AudioClientBufferFlags flags, long position, long qpc)
    {
        if (Volatile.Read(ref failure) != null || packet.IsEmpty) return;
        try
        {
            int stride = channels * bytesPerSample;
            if (packet.Length % stride != 0) throw new InvalidDataException("Incomplete audio frame.");
            int frames = packet.Length / stride;
            var stereo = new float[frames * 2];
            float max = 0;
            if ((flags & AudioClientBufferFlags.Silent) == 0)
            {
                // Preserve the selected pair without downmixing other USB buses.
                for (int i = 0; i < frames; i++, packet = packet[stride..])
                {
                    float l = Read(packet[pairOffset..]);
                    float r = channels == 1 ? l : Read(packet[(pairOffset + bytesPerSample)..]);
                    if (!float.IsFinite(l) || !float.IsFinite(r))
                        throw new InvalidDataException("Invalid audio samples from the recording device.");
                    max = Math.Max(max, Math.Max(Math.Abs(l), Math.Abs(r)));
                    stereo[2 * i] = Math.Clamp(l, -1, 1);
                    stereo[2 * i + 1] = Math.Clamp(r, -1, 1);
                }
            }

            peak = Math.Min(1, Math.Max(max, peak * MathF.Exp(-frames / (0.25f * Rate))));
            Volatile.Write(ref lastPacket, Stopwatch.GetTimestamp());
            bool timed = (flags & AudioClientBufferFlags.TimestampError) == 0;
            bool lost = nextFrame.HasValue && timed && position != nextFrame;
            nextFrame = timed ? position + frames : null;
            lock (gate)
            {
                if (take != null && rejected == null)
                {
                    if (lost || (flags & AudioClientBufferFlags.DataDiscontinuity) != 0)
                        rejected = "Audio packets were lost. Check USB and repeat the take.";
                    else if (count + stereo.Length > capacity)
                        rejected = "Recording exceeded 15 seconds. Choose a shorter capture time.";
                    else if (max >= 32767f / 32768)
                        rejected = "Audio input clipped. Lower the module's USB level and repeat the take.";
                    else
                    {
                        stereo.CopyTo(take, count);
                        count += stereo.Length;
                    }
                }
            }
            Samples?.Invoke(stereo);
        }
        catch (Exception ex) { Fail(ex.Message); }
    }

    float Read(ReadOnlySpan<byte> s)
    {
        if (floating) return BinaryPrimitives.ReadSingleLittleEndian(s);
        return bytesPerSample switch
        {
            2 => BinaryPrimitives.ReadInt16LittleEndian(s) / 32768f,
            3 => (s[0] << 8 | s[1] << 16 | s[2] << 24) / 2147483648f,
            _ => BinaryPrimitives.ReadInt32LittleEndian(s) / 2147483648f
        };
    }

    byte[] Encode(ReadOnlySpan<float> samples)
    {
        int first = -1;
        float max = 0;
        for (int i = 0; i < samples.Length; i++)
        {
            float absolute = Math.Abs(samples[i]);
            max = Math.Max(max, absolute);
            if (first < 0 && absolute > 2f / 32768) first = i / 2;
        }
        if (max < 8f / 32768)
            throw new InvalidDataException("No audible hit. Check MIDI note, USB routing and recording level.");

        // Trim leading digital silence. Keep 4 ms before onset and the relative dynamics
        // of all eight layers. A short tail fade avoids clicks on truncated cymbals.
        samples = samples[(Math.Max(0, first - Rate / 250) * 2)..];
        var wav = new byte[44 + samples.Length * 2];
        using var writer = new BinaryWriter(new MemoryStream(wav));
        writer.Write("RIFF"u8);
        writer.Write(wav.Length - 8);
        writer.Write("WAVEfmt "u8);
        writer.Write(16);
        writer.Write((ushort)1);
        writer.Write((ushort)2);
        writer.Write(Rate);
        writer.Write(Rate * 4);
        writer.Write((ushort)4);
        writer.Write((ushort)16);
        writer.Write("data"u8);
        writer.Write(wav.Length - 44);
        var pcm = MemoryMarshal.Cast<byte, short>(wav.AsSpan(44));
        int fade = Rate / 200;
        for (int i = 0; i < samples.Length; i++)
        {
            float gain = Math.Min(1f, (samples.Length / 2 - 1 - i / 2) / (float)fade);
            pcm[i] = (short)MathF.Round(samples[i] * 32768f * gain);
        }
        return wav;
    }
}
