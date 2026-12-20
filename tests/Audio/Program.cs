using System.Diagnostics;
using System.Runtime.InteropServices;
using NAudio.Vst3;

// A real instrument is optional. This test never opens MIDI ports or a playback device.
internal static class Program
{
    static void Check(bool ok)
    {
        if (!ok) throw new InvalidOperationException("VST3 event or audio assertion failed.");
    }

    [STAThread]
    static int Main(string[] args)
    {
        Check(Marshal.SizeOf<InstrumentEvent>() == 48);
        var events = new InstrumentEvents();
        events.Send(0, 9, 36, 112);
        events.Send(3, 9, 36, 127);
        events.AllNotesOff();
        events.BeginBlock();
        Check(events.GetEventCount() == 3);
        Check(events.GetEvent(0, out var a) == 0 && a.Channel == 9 && a.Type == 0 && a.Pitch == 36 &&
            a.OnVelocity == 112 / 127f && a.OnNoteId == -1);
        Check(events.GetEvent(1, out var b) == 0 && b.Type == 3 && b.PressureOrOffVelocity == 1);
        Check(events.GetEvent(2, out var c) == 0 && c.Type == 1 && c.Pitch == 36 && c.OffOrPressureNoteId == -1);
        Check(events.GetEvent(-1, out _) != 0 && events.GetEvent(3, out _) != 0);
        events.BeginBlock();
        Check(events.GetEventCount() == 0);
        Console.WriteLine("PASS | VST3 events, pressure and panic");
        Check(events.GetTiming() == (0, 0, 0));
        long start = Stopwatch.GetTimestamp() - Stopwatch.Frequency / 100;
        events.Send(0, 9, 36, 100, start);
        events.Send(3, 9, 36, 127, start);
        events.Send(1, 9, 36, 64, start);
        events.Send(0, 9, 38, 0, start);
        events.Send(0, 9, 40, 100, long.MaxValue);
        Check(events.GetTiming().Hits == 0);
        events.BeginBlock();
        var first = events.GetTiming();
        Check(first.Hits == 1 && first.MeanMs >= 9.99 && first.MaxMs == first.MeanMs);
        events.BeginBlock();
        Check(events.GetTiming() == first);
        events.Send(0, 9, 36, 112, Stopwatch.GetTimestamp());
        events.BeginBlock();
        var both = events.GetTiming();
        Check(both.Hits == 2 && both.MaxMs >= first.MaxMs && both.MeanMs <= both.MaxMs);
        Console.WriteLine("PASS | cumulative timing of timestamped note-ons at render block entry");
        var old = new InstrumentEvents();
        old.Send(0, 9, 36, 112, start);
        old.BeginBlock();
        old.Send(1, 9, 36, 0); // Pending release of an already sounding note.
        old.Send(0, 9, 38, 112, start); // This note should never reach the new preset.
        old.ReleaseForPreset();
        old.BeginBlock();
        Check(old.GetEventCount() == 1 && old.GetEvent(0, out var off) == 0 &&
              off.Type == 1 && off.Channel == 9 && off.Pitch == 36 && old.GetTiming().Hits == 1);
        old.ReleaseForPreset();
        old.BeginBlock();
        Check(old.GetEventCount() == 0);
        Console.WriteLine("PASS | in-place load releases sounding notes and discards queued hits");
        old.Send(0, 9, 40, 100, start);
        var upcoming = new InstrumentEvents();
        upcoming.ContinueTiming(old);
        upcoming.BeginBlock();
        Check(upcoming.GetTiming() == old.GetTiming() && upcoming.GetEventCount() == 0);
        upcoming.Send(0, 9, 40, 100, start);
        upcoming.BeginBlock();
        Check(upcoming.GetTiming().Hits == 2 && old.GetTiming().Hits == 1);
        Console.WriteLine("PASS | standby inherits timing without copying the old event queue");
        CheckTailMixer();
        if (args.Length != 1) return 0;

        ApplicationConfiguration.Initialize();
        using var ctx = new ApplicationContext();
        using var dispatcher = new Control();
        _ = dispatcher.Handle;
        dispatcher.BeginInvoke(async () =>
        {
            string path = Path.GetFullPath(args[0]);
            string snapshot = Path.Combine(Path.GetTempPath(), Guid.NewGuid().ToString("N") + ".vstpreset");
            try
            {
                using (var module = Vst3Module.Load(path))
                using (var renderer = new InstrumentEngine.Renderer(module, 48000, 50))
                {
                    await Task.Run(() => CheckDrumAudio(renderer));
                    renderer.SavePreset(snapshot);
                    Check(new FileInfo(snapshot).Length > 48);
                    try { renderer.SavePreset(snapshot); Check(false); }
                    catch (IOException) { }
                }
                using (var module = Vst3Module.Load(path))
                using (var restored = new InstrumentEngine.Renderer(module, 48000, 50, snapshot))
                    await Task.Run(() => CheckDrumAudio(restored));
                Console.WriteLine("PASS | VST3 state stored and loaded in a fresh instance");
                using var engine = new InstrumentEngine(path, "offline", 0, 50,
                    message => throw new InvalidOperationException(message));
                Check(engine.GetMetrics() is { Rate: 48000, Frames: 64, OutputSamples: -1, Hits: 0 });
                engine.Send([0x99, 36, 112], Stopwatch.GetTimestamp());
                engine.Send([0x99, 36, 0], Stopwatch.GetTimestamp());
                Check(engine.GetMetrics().Hits == 0);
                Check(engine.RenderOffline() is >= 0 and <= 1);
                var metrics = engine.GetMetrics();
                Check(metrics.Hits == 1 && metrics.MeanMs >= 0 && metrics.MeanMs == metrics.MaxMs);
                Console.WriteLine("PASS | offline 64-frame engine and metrics");
                engine.Send([0x99, 38, 112], Stopwatch.GetTimestamp());
                Check(engine.LoadPreset(snapshot));
                Check(engine.RenderOffline() == 0 && engine.GetMetrics().Hits == 1);
                File.Delete(snapshot);
                Check(!engine.LoadPreset(snapshot));
                engine.Send([0x99, 36, 112], Stopwatch.GetTimestamp());
                engine.RenderOffline();
                Check(engine.GetMetrics().Hits == 2);
                engine.SavePreset(snapshot);
                Check(new FileInfo(snapshot).Length > 48);
                Console.WriteLine("PASS | in-place VST3 state, missing file rejection, retained timing and re-save");
                CheckStandby(engine, snapshot);
                CheckRinging(engine, snapshot);
            }
            catch (Exception ex) { Console.Error.WriteLine(ex.Message); Environment.ExitCode = 1; }
            finally { File.Delete(snapshot); ctx.ExitThread(); }
        });
        Application.Run(ctx);
        return Environment.ExitCode;
    }

    static void CheckTailMixer()
    {
        foreach (int rate in new[] { 44100, 48000, 96000 })
        {
            var mix = new InstrumentEngine.TailMixer(rate);
            int samples = rate * 2 / 5 * 2; // 400 ms, stereo
            var live = new float[samples];
            var old = new float[samples];
            Array.Fill(live, 0.25f);
            Array.Fill(old, 0.000251f);
            // A single loud right-channel sample just before the deadline
            // extends the tail even if the user has muted the master.
            old[^1] = -0.000252f;
            Check(mix.Mix(live, old, 0f) && live.All(v => v == 0.25f));
            Check(mix.Mix(live.AsSpan(0, samples - 2), old, 1f));
            Check(!mix.Mix(live.AsSpan(0, 4), old, 1f));
            Check(live[0] > live[2] && live[1] > live[3]); // Stops in mid-block.
        }

        var limiter = new InstrumentEngine.TailMixer(1000);
        float[] current = [0.8f, -0.8f, 0.1f, 0.1f];
        Check(limiter.Mix(current, [1f, -1f, -0.5f, 0.5f], 0.5f));
        Check(current[0] == 1f && current[1] == -1f &&
              Math.Abs(current[2] + 0.15f) < 1e-6 && Math.Abs(current[3] - 0.35f) < 1e-6);

        var sustained = new InstrumentEngine.TailMixer(1000);
        var dry = new float[2000];
        var noise = new float[2000];
        Array.Fill(noise, 1f);
        for (int i = 0; i < 29; i++) Check(sustained.Mix(dry, noise, 1f));
        Array.Clear(dry);
        Check(!sustained.Mix(dry, noise, 1f));
        Check(dry[1399] == 1f && dry[1400] < 1f && dry[1699] == 0.5f && dry[^1] == 0f);
        Console.WriteLine("PASS | stereo quiet threshold, live mix, gain, clipping and 30 s safety fade");
    }

    static void CheckStandby(InstrumentEngine engine, string snapshot)
    {
        Check(!engine.ActivatePreset());
        var before = engine.GetMetrics().Hits;
        engine.Send([0x99, 36, 112], Stopwatch.GetTimestamp());
        Check(engine.PreparePreset(snapshot));
        engine.RenderOffline();
        Check(engine.GetMetrics().Hits == before + 1);
        engine.SetVolume(0);
        engine.Send([0x99, 38, 112], Stopwatch.GetTimestamp());
        File.Delete(snapshot);
        Check(engine.ActivatePreset() && !engine.Ringing && !engine.ActivatePreset());
        engine.Send([0x99, 36, 112], Stopwatch.GetTimestamp());
        Check(engine.RenderOffline() == 0 && engine.GetMetrics().Hits == before + 2);
        engine.SetVolume(50);
        engine.SavePreset(snapshot);
        // Keep the live side pulling audio while the STA reuses the parked
        // instance. The muted standby must never consume the live MIDI queue.
        using var stop = new ManualResetEventSlim();
        using var started = new ManualResetEventSlim();
        var playback = Task.Factory.StartNew(() =>
        {
            engine.Send([0x99, 38, 108], Stopwatch.GetTimestamp());
            engine.RenderOffline();
            started.Set();
            while (!stop.Wait(1)) Check(engine.RenderOffline() is >= 0 and <= 1);
        }, CancellationToken.None, TaskCreationOptions.LongRunning, TaskScheduler.Default);
        try
        {
            Check(started.Wait(TimeSpan.FromSeconds(10)));
            Check(engine.PreparePreset(snapshot) && engine.ActivatePreset());
            Check(engine.GetMetrics().Hits == before + 3);
        }
        finally
        {
            stop.Set();
            playback.GetAwaiter().GetResult();
        }
        Check(engine.PreparePreset(snapshot));
        Check(engine.DiscardPreset());
        Check(!engine.ActivatePreset());
        Check(engine.PreparePreset(snapshot));
        Check(engine.LoadPreset(snapshot) && !engine.ActivatePreset());
        Check(engine.PreparePreset(snapshot));
        File.Delete(snapshot);
        Check(!engine.PreparePreset(snapshot) && !engine.ActivatePreset());
        engine.Send([0x99, 38, 112], Stopwatch.GetTimestamp());
        engine.RenderOffline();
        Check(engine.GetMetrics().Hits == before + 4);
        Console.WriteLine("PASS | muted standby, one-shot activation, reuse, discard and failed replacement");
    }

    static void CheckRinging(InstrumentEngine engine, string snapshot)
    {
        engine.SavePreset(snapshot);
        Check(engine.PreparePreset(snapshot));
        engine.Send([0x99, 36, 112], Stopwatch.GetTimestamp());
        engine.Send([0x99, 38, 108], Stopwatch.GetTimestamp());
        for (int i = 0; i < 32; i++) engine.RenderOffline();
        long hits = engine.GetMetrics().Hits;
        engine.Send([0x99, 36, 112], Stopwatch.GetTimestamp()); // Must be dropped at handoff.
        Check(engine.ActivatePreset(ringOut: true) && engine.Ringing);
        Check(!engine.PreparePreset(snapshot) && !engine.DiscardPreset());
        float tail = engine.RenderOffline();
        Check(tail is >= 0 and <= 1 && engine.GetMetrics().Hits == hits);
        engine.Send([0x99, 38, 112], Stopwatch.GetTimestamp());
        Check(engine.RenderOffline() is >= 0 and <= 1 && engine.GetMetrics().Hits == hits + 1);
        engine.SetVolume(0);
        Check(engine.RenderOffline() == 0 && engine.Ringing);
        engine.SetVolume(50);
        Check(engine.LoadPreset(snapshot) && engine.Ringing);
        int blocks = 3;
        while (engine.Ringing && blocks < 22500)
        {
            if (blocks % 64 == 3) engine.Send([0x99, 38, 108]);
            Check(engine.RenderOffline() is >= 0 and <= 1);
            blocks++;
        }
        Check(!engine.Ringing && blocks >= 300 && engine.DiscardPreset());
        // The known synth fixture has a release envelope. Other optional
        // instruments may stop immediately or output constant background noise.
        if (engine.Name.Equals("vstfw Synth", StringComparison.OrdinalIgnoreCase))
            Check(tail > 0.001f && blocks is > 300 and < 22500);
        foreach (byte cc in new byte[] { 0, 120, 123 })
        {
            Check(engine.PreparePreset(snapshot));
            engine.Send([0x99, 36, 112]);
            engine.RenderOffline();
            Check(engine.ActivatePreset(true) && engine.Ringing);
            if (cc == 0) engine.Panic();
            else engine.Send([0xb9, cc, 0]);
            Check(!engine.Ringing && engine.DiscardPreset() && engine.RenderOffline() == 0);
        }
        Console.WriteLine($"PASS | {engine.Name} ringing peak {tail:F6}, {blocks} blocks, simultaneous hits, mute and panic");
    }

    static void CheckDrumAudio(InstrumentEngine.Renderer renderer)
    {
        var buffer = new float[512];
        float peak = 0;
        for (int i = 0; i < 1800; i++)
        {
            if (i % 96 == 12)
            {
                renderer.Send([0xB9, 4, 0]);
                renderer.Send([0x99, 36, 112]);
                renderer.Send([0x99, 38, 108]);
            }
            if (i % 96 == 36)
            {
                renderer.Send([0xA9, 38, 100]);
                renderer.Send([0x89, 36, 0]);
                renderer.Send([0x99, 38, 0]);
            }
            Check(renderer.Read(buffer) == buffer.Length);
            foreach (var sample in buffer)
            {
                Check(float.IsFinite(sample));
                peak = Math.Max(peak, Math.Abs(sample));
            }
            if (i % 96 == 80 && peak > 0.001f) break;
            Thread.Sleep(5);
        }
        Check(peak > 0.001f);
        renderer.Panic();
        renderer.Read(buffer);
        Check(buffer.All(s => s == 0));
        renderer.SetVolume(0);
        renderer.Send([0x99, 36, 110]);
        renderer.Read(buffer);
        Check(buffer.All(s => s == 0));
        Console.WriteLine($"PASS | offline stereo rendering | peak {peak:F4}, panic and mute");
    }
}
