using Buffer = MonitorOutput.StereoBuffer;

// Pure DSP checks. No enumeration, device, microphone, plugin or MIDI needed.
static void Check(bool ok, string detail)
{
    if (!ok) throw new InvalidOperationException(detail);
}

static float[] Constant(int frames, float level)
{
    float[] buffer = new float[frames * 2];
    Array.Fill(buffer, level);
    return buffer;
}

static void Feed(Buffer source, ReadOnlySpan<float> samples, int rate = 48000)
{
    int block = rate / 100 * 2;
    for (int i = 0; i < samples.Length; i += block)
        source.Feed(samples.Slice(i, Math.Min(block, samples.Length - i)));
}

static void Tone(int input, int output, int frequency, bool reject = false)
{
    var source = new Buffer(input, output, .5f);
    float[] chunk = new float[2 * input * 13 / 100];
    for (int i = 0; i < chunk.Length; i += 2)
    {
        chunk[i] = (float)(.8 * Math.Sin(Math.PI * frequency * i / input));
        chunk[i + 1] = -.5f * chunk[i];
    }
    Feed(source, chunk, input);
    float[] result = new float[output / 10];
    Check(source.Read(result) == result.Length, "Callback stopped");
    Check(source.WaveFormat.SampleRate == output && source.WaveFormat.Channels == 2, "Device format");
    double error = 0;
    for (int i = output / 50; i < result.Length; i += 2)
    {
        double target = reject ? 0 : .4 * Math.Sin(Math.PI * frequency * i / output);
        error = Math.Max(error, Math.Abs(result[i] - target));
        Check(Math.Abs(result[i + 1] + .5f * result[i]) < .000001f, "Stereo relationship");
    }
    Check(error < (reject ? .0001 : .01), $"Tone {frequency} Hz, peak error {error}");
}

static void ClockDrift(int ppm, int packetMs)
{
    // At 1,200 ppm the two clocks drift apart by 144 ms in two minutes.
    // Simulate 10 or 80 ms input packets against a 4 ms output buffer.
    var source = new Buffer(12000, 12000, .8f);
    float[] input = Constant(12 * packetMs, .25f);
    float[] output = new float[96];
    double next = 0;
    for (int t = 0; t < 120000; t += 4)
    {
        while (next <= t)
        {
            source.Feed(input);
            next += packetMs / (1 + ppm * .000001);
        }
        source.Read(output);
        if (t > 200)
            foreach (float sample in output)
                Check(Math.Abs(sample - .2f) < .00001f, "Clock drift dropout");
    }
}

Check(MonitorOutput.IsModule("Roland TD-27 1/2") && MonitorOutput.IsModule("td 27")
    && !MonitorOutput.IsModule("Focusrite USB ASIO"), "Output route guard");
Tone(44100, 48000, 1000);
Tone(48000, 44100, 1000);
Tone(96000, 48000, 33000, reject: true);
Console.WriteLine("PASS | output filter, independent stereo, 44.1/48 kHz conversion, alias suppression");
ClockDrift(-1200, 10);
ClockDrift(1200, 10);
ClockDrift(-1200, 80);
ClockDrift(1200, 80);
Console.WriteLine("PASS | 10/80 ms packets, +/-1200 ppm clock drift over two simulated minutes each");

var monitor = new Buffer(48000, 48000, 2f);
var samples = Constant(480, 1);
monitor.Read(samples);
Check(samples.All(f => f == 0), "No input must be silent");
Feed(monitor, Constant(3840, 3));
monitor.Read(samples);
Check(samples[0] is > 0 and < .1f && samples[^1] == 1, "Start ramp and limiter");
monitor.Gain = 0;
monitor.Read(samples);
Check(samples.All(f => f == 0), "Mute");
monitor.Gain = 1;
monitor.Feed(Constant(48000, 1));
monitor.Read(samples);
Check(samples.All(f => f == 0), "Discard stale queue");
Feed(monitor, Constant(3840, -.5f));
monitor.Read(samples);
Check(Math.Abs(samples[^1] + .5f) < .00001f, "Resume after overflow");
for (int i = 0; i < 10; i++) monitor.Read(samples);
Check(samples.All(f => f == 0), "Silence on starvation");
Feed(monitor, Constant(3840, .5f));
monitor.Read(samples);
Check(Math.Abs(samples[^1] - .5f) < .00001f, "Resume after starvation");
var packet = Constant(480, .25f);
long start = GC.GetAllocatedBytesForCurrentThread();
for (int i = 0; i < 100; i++)
{
    monitor.Feed(packet);
    monitor.Read(samples);
}
Check(GC.GetAllocatedBytesForCurrentThread() == start, "Allocation inside callbacks");
Console.WriteLine("PASS | limits, mute, overrun/underrun recovery, allocation-free buffer callbacks");
