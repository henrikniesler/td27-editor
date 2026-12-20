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
            }
            catch (Exception ex) { Console.Error.WriteLine(ex.Message); Environment.ExitCode = 1; }
            finally { File.Delete(snapshot); ctx.ExitThread(); }
        });
        Application.Run(ctx);
        return Environment.ExitCode;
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
        Check(engine.ActivatePreset() && !engine.ActivatePreset());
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
        engine.DiscardPreset();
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
