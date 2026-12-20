using System.Diagnostics;
using System.Text.Json;
using System.Threading.Channels;

// Run the apphost so the bridge can launch this executable as its NAudio child.
// Supply a trusted VST3 with a playable drum kit on channel 10, notes 36 and 38.
internal static class Program
{
    [STAThread]
    static int Main(string[] args)
    {
        ApplicationConfiguration.Initialize();
        if (InstrumentBridge.RunChild(args)) return 0;
        if (args.Length is < 1 or > 2)
        {
            Console.Error.WriteLine("Usage: Host.exe <instrument.vst3> [initial.vstpreset]");
            return 2;
        }
        try
        {
            Run(Path.GetFullPath(args[0]), args.Length == 2 ? Path.GetFullPath(args[1]) : null)
                .GetAwaiter().GetResult();
            LiveInstrument.TestShared(Path.GetFullPath(args[0]), args.Length == 2 ? Path.GetFullPath(args[1]) : null);
            return 0;
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine("FAIL | " + ex.Message);
            return 1;
        }
    }

    static async Task Run(string path, string? initial)
    {
        bool native = InstrumentBridge.NativeAvailable;
        if (!native) Console.WriteLine("SKIP | VST3-Host.exe absent, testing NAudio only");
        var temp = Directory.CreateTempSubdirectory("TD27-Host-");
        string a = Path.Combine(temp.FullName, "naudio.vstpreset");
        string b = Path.Combine(temp.FullName, "native.vstpreset");
        string CopyLayout(string source, string name)
        {
            const string data = """{"format":"TD27-Layout/1","layout":{"nt":0,"nc":0,"rows":[]}}""";
            var home = new StudioStore(temp.CreateSubdirectory("home").FullName, false);
            var laptop = new StudioStore(temp.CreateSubdirectory("laptop").FullName, false);
            var entry = home.SaveWithInstrument(name, "", data, Path.GetFileNameWithoutExtension(path), source);
            if (laptop.CopyMissingFrom(home) != 1) throw new InvalidDataException("Layout copy failed.");
            var staged = Path.Combine(temp.FullName, name + ".vstpreset");
            if (laptop.StageInstrument(name, entry.revision, staged) != entry.instrument)
                throw new InvalidDataException("Incorrect instrument on the second PC.");
            Console.WriteLine($"PASS | saved, copied and verified layout with {new FileInfo(staged).Length} preset bytes");
            return staged;
        }
        try
        {
            await Session("naudio", path, initial, a);
            string staged = CopyLayout(a, "Rehearsal");
            if (native)
            {
                await Session("native", path, staged, b);
                staged = CopyLayout(b, "Live");
            }
            await Session("naudio", path, staged, null);
            Console.WriteLine(native ? "PASS | NAudio → Universal Host → NAudio preset round trip"
                                  : "PASS | NAudio preset restored in a fresh process");
        }
        finally
        {
            temp.Delete(recursive: true);
        }
    }

    static async Task Session(string host, string path, string? restore, string? save)
    {
        var notices = Channel.CreateUnbounded<JsonElement>();
        using var bridge = new InstrumentBridge(message =>
            notices.Writer.TryWrite(JsonSerializer.SerializeToElement(message)));

        async Task<JsonElement> Expect(string expected, int seconds, long hits = 0)
        {
            if (expected == "metrics") bridge.RenderTestBatch();
            using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(seconds));
            try
            {
                while (true)
                {
                    var message = await notices.Reader.ReadAsync(timeout.Token);
                    switch (message.GetProperty("type").GetString())
                    {
                        case "vst":
                            string? state = message.GetProperty("state").GetString();
                            if (state == expected) return message;
                            if (state == "error") throw new InvalidOperationException(message.GetProperty("error").GetString());
                            if (state != "loading") throw new InvalidOperationException($"Unexpected {host} state {state}.");
                            break;
                        case "vstMetrics" when expected == "metrics":
                            if (message.GetProperty("host").GetString() != host ||
                                message.GetProperty("rate").GetInt32() != 48000 ||
                                message.GetProperty("frames").GetInt32() != 64 ||
                                message.GetProperty("pluginSamples").GetInt32() < -1 ||
                                message.GetProperty("outputSamples").GetInt32() != -1 ||
                                message.GetProperty("peak").GetDouble() < 0)
                                throw new InvalidDataException($"Invalid {host} offline metrics.");
                            long count = message.GetProperty("hits").GetInt64();
                            double mean = message.GetProperty("meanMs").GetDouble();
                            if (count != hits || mean <= 0 || message.GetProperty("maxMs").GetDouble() < mean)
                                throw new InvalidDataException($"Invalid {host} timing for {hits} note-ons.");
                            if (bridge.CanRingOut && message.GetProperty("ringing").GetBoolean() != bridge.Ringing)
                                throw new InvalidDataException($"{host} bridge and child tail states disagree.");
                            return message;
                    }
                }
            }
            catch (OperationCanceledException)
            {
                throw new TimeoutException($"Timed out waiting for {host} {expected}.");
            }
        }

        long hits = 0;
        async Task<double> Play(int timeoutSeconds = 15)
        {
            // Some samplers stream their kit asynchronously after activation.
            for (int attempt = 0; attempt < 55; attempt++)
            {
                bridge.Send([0xB9, 4, 0]);
                bridge.Send([0x99, 36, 112]);
                bridge.Send([0x99, 38, 108]);
                hits += 2;
                var report = await Expect("metrics", timeoutSeconds, hits);
                bridge.Send([0x89, 36, 0]);
                bridge.Send([0x99, 38, 0]);
                double peak = report.GetProperty("peak").GetDouble();
                if (peak > 0.0001) return peak;
                await Task.Delay(Math.Min(200, 20 * (attempt + 1)));
            }
            throw new InvalidOperationException($"{host} is silent. Check the kit and channel 10 notes 36 and 38.");
        }

        Console.WriteLine($"RUN  | {host} | offline 48000 Hz, 64 frames | restore {restore != null}");
        var clock = Stopwatch.StartNew();
        bridge.Start(path, "offline", 10, 50, restore, host);
        await Expect("ready", 125);
        double readyMs = clock.Elapsed.TotalMilliseconds;
        int pid = bridge.ChildProcessId;
        if (pid <= 0) throw new InvalidOperationException($"{host} has no child process.");
        async Task CheckStandby(string preset, string wrongClass)
        {
            if (!bridge.CanPreload)
            {
                if (host != "native") throw new InvalidOperationException("The built-in host must support standby.");
                Console.WriteLine("SKIP | Older Universal Host without standby support.");
                return;
            }

            async Task Check(Task<bool> action, string operation, bool expected = true)
            {
                if (await action.WaitAsync(TimeSpan.FromSeconds(125)) != expected)
                    throw new InvalidOperationException($"{host} returned the wrong result for {operation}.");
                if (!bridge.CanPreload || bridge.ChildProcessId != pid)
                    throw new InvalidOperationException($"{host} replaced its process on {operation}.");
            }

            // Send MIDI and request a render before awaiting preparation.
            // An offline host can defer its metrics response until its STA
            // is free. The active renderer must still receive both hits.
            string staged = Path.ChangeExtension(preset, ".staged.vstpreset");
            File.Copy(preset, staged);
            async Task<double> Prepare()
            {
                var timer = Stopwatch.StartNew();
                await Check(bridge.PreparePresetAsync(staged), "prepare");
                return timer.Elapsed.TotalMilliseconds;
            }
            var preparation = Prepare();
            var during = Play(timeoutSeconds: 125);
            await Task.WhenAll(preparation, during);
            // The editor releases the staging file when preparation completes.
            // Activation must use the resident instance without reopening it.
            File.Delete(staged);
            Console.WriteLine($"TIME | {host} standby | prepared {await preparation:F1} ms, active peak {await during:F4}");
            var activation = Stopwatch.StartNew();
            await Check(bridge.ActivatePresetAsync(), "activate");
            double switchMs = activation.Elapsed.TotalMilliseconds;
            if (bridge.Ringing) throw new InvalidOperationException($"{host} enabled tails without a request.");
            long priorHits = hits;
            double activatedPeak = await Play();
            Console.WriteLine($"TIME | {host} standby | activated {switchMs:F1} ms, positive offline batch {activation.Elapsed.TotalMilliseconds:F1} ms, attempt {(hits - priorHits) / 2}, peak {activatedPeak:F4}");
            await Check(bridge.ActivatePresetAsync(), "activate consumed standby", false);

            await Check(bridge.PreparePresetAsync(preset), "prepare before discard");
            await Check(bridge.DiscardPresetAsync(), "discard");
            await Check(bridge.ActivatePresetAsync(), "activate discarded standby", false);
            await Play();

            await Check(bridge.PreparePresetAsync(preset), "prepare before invalid replacement");
            await Check(bridge.PreparePresetAsync(wrongClass), "prepare wrong class", false);
            await Check(bridge.ActivatePresetAsync(), "activate invalidated standby", false);
            await Play();

            await Check(bridge.PreparePresetAsync(preset), "prepare before direct load");
            await Check(bridge.LoadPresetAsync(preset), "direct load");
            await Check(bridge.ActivatePresetAsync(), "activate after direct load", false);
            await Play();

            // Changes to the live output after preparation must carry over.
            await Check(bridge.PreparePresetAsync(preset), "prepare before mute");
            bridge.SetVolume(0);
            await Check(bridge.ActivatePresetAsync(), "activate while muted");
            bridge.Send([0x99, 36, 112]);
            var quiet = await Expect("metrics", 15, ++hits);
            if (quiet.GetProperty("peak").GetDouble() != 0)
                throw new InvalidOperationException($"{host} lost mute during activation.");
            bridge.Send([0x89, 36, 0]);
            bridge.SetVolume(50);
            await Play();
            Console.WriteLine($"PASS | {host} standby | same child {pid}, MIDI, mute, one-shot activation, discard, invalidation on failed preparation and direct load");

            if (!bridge.CanRingOut)
            {
                if (host != "native") throw new InvalidOperationException("The built-in host must support tails.");
                Console.WriteLine("SKIP | Older Universal Host without cymbal tails.");
                return;
            }
            // Other plug-ins can gate immediately on note-off or generate
            // noise without notes. Exercise the audible-tail test with SD3.
            // ReadClassId returns the canonical VST3 file ID. The Windows
            // COM representation used by the component has different byte order.
            if (PortablePreset.ReadClassId(preset) != "565354534433617375706572696F7220" &&
                !Path.GetFileNameWithoutExtension(path).Equals("Superior Drummer 3", StringComparison.OrdinalIgnoreCase))
            {
                Console.WriteLine("SKIP | Audible cymbal tails require Superior Drummer 3.");
                return;
            }

            async Task<double> BeginTail()
            {
                await Check(bridge.PreparePresetAsync(preset), "prepare before cymbal strike");
                bridge.Send([0x99, 49, 117]);
                bridge.Send([0x99, 51, 109]);
                hits += 2;
                var strike = await Expect("metrics", 15, hits);
                bridge.Send([0x89, 49, 0]);
                bridge.Send([0x89, 51, 0]);
                if (strike.GetProperty("peak").GetDouble() <= 0.0001)
                    throw new InvalidOperationException($"{host} needs playable cymbals on notes 49 or 51.");

                await Check(bridge.ActivatePresetAsync(ringOut: true), "activate with cymbal tail");
                if (!bridge.Ringing) throw new InvalidOperationException($"{host} did not acknowledge the tail.");
                // No MIDI after activation. Only the outgoing instance can
                // explain a positive peak before the new kit's first hit.
                var solo = await Expect("metrics", 15, hits);
                double tail = solo.GetProperty("peak").GetDouble();
                if (!bridge.Ringing || tail <= 0.0001)
                    throw new InvalidOperationException($"{host} cut off the outgoing cymbal.");
                return tail;
            }

            double tailPeak = await BeginTail();
            await Check(bridge.PreparePresetAsync(preset), "prepare while ringing", false);
            await Check(bridge.DiscardPresetAsync(), "discard while ringing", false);
            bridge.Send([0x99, 36, 112]);
            bridge.Send([0x99, 38, 108]);
            hits += 2;
            var together = await Expect("metrics", 15, hits);
            bridge.Send([0x89, 36, 0]);
            bridge.Send([0x89, 38, 0]);
            if (!bridge.Ringing || together.GetProperty("peak").GetDouble() <= 0.0001)
                throw new InvalidOperationException($"{host} interrupted the tail during new hits.");

            // Each metrics request advances 64 blocks of 64 frames offline.
            // The final batch must release the old instance even with noise.
            const int batchFrames = 64 * 64, limit = (30 * 48000 + batchFrames - 1) / batchFrames;
            int batches = 2;
            while (bridge.Ringing && batches < limit)
            {
                await Expect("metrics", 15, hits);
                ++batches;
            }
            if (bridge.Ringing || bridge.ChildProcessId != pid)
                throw new InvalidOperationException($"{host} failed to release the tail within 30 seconds.");
            await Play();
            Console.WriteLine($"PASS | {host} tail | solo peak {tailPeak:F4}, two new hits, released by {batches * batchFrames / 48000d:F2} s of rendered audio");

            await BeginTail();
            bridge.SetVolume(0);
            var muted = await Expect("metrics", 15, hits);
            if (!bridge.Ringing || muted.GetProperty("peak").GetDouble() != 0)
                throw new InvalidOperationException($"{host} failed to mute the tail independently.");
            bridge.SetVolume(50);
            var resumed = await Expect("metrics", 15, hits);
            if (!bridge.Ringing || resumed.GetProperty("peak").GetDouble() <= 0.0001)
                throw new InvalidOperationException($"{host} lost the tail on unmute.");
            bridge.Panic();
            var stopped = await Expect("metrics", 15, hits);
            if (bridge.Ringing || stopped.GetProperty("peak").GetDouble() != 0 || bridge.ChildProcessId != pid)
                throw new InvalidOperationException($"{host} panic failed to stop the tail.");
            await Play();
            Console.WriteLine($"PASS | {host} tail | same child {pid}, preparation after release, mute, unmute, panic and recovery");
        }
        double peak = await Play();
        Console.WriteLine($"TIME | {host} cold | ready {readyMs:F1} ms, positive offline batch {clock.Elapsed.TotalMilliseconds:F1} ms");
        bridge.Panic();
        var panic = await Expect("metrics", 15, hits);
        if (panic.GetProperty("peak").GetDouble() != 0) throw new InvalidOperationException($"{host} panic failed. {panic}");
        bridge.SetVolume(0);
        bridge.Send([0x99, 36, 112]);
        var mute = await Expect("metrics", 15, ++hits);
        if (mute.GetProperty("peak").GetDouble() != 0) throw new InvalidOperationException($"{host} mute failed.");
        bridge.Send([0x89, 36, 0]);
        bridge.SetVolume(50);
        await Play();

        if (save != null)
        {
            await bridge.SavePresetAsync(save).WaitAsync(TimeSpan.FromSeconds(20));
            if (new FileInfo(save).Length <= 48) throw new InvalidDataException($"{host} saved an empty preset.");
        }
        if (!bridge.CanLoadPreset)
        {
            if (host != "native") throw new InvalidOperationException("The built-in host must support in-place loading.");
            Console.WriteLine("SKIP | Older Universal Host without in-place preset loading.");
        }
        else
        {
            string preset = save ?? restore ?? throw new InvalidOperationException("No preset to reload.");
            async Task Switch(string file, bool success)
            {
                if (await bridge.LoadPresetAsync(file).WaitAsync(TimeSpan.FromSeconds(125)) != success)
                    throw new InvalidOperationException($"{host} returned the wrong load result.");
                if (!bridge.CanLoadPreset || bridge.ChildProcessId != pid)
                    throw new InvalidOperationException($"{host} replaced its process on preset load.");
            }

            // Time the acknowledgement separately from the first non-silent
            // offline render. Neither measures the physical driver's dropout.
            clock.Restart();
            await Switch(preset, true);
            double loadMs = clock.Elapsed.TotalMilliseconds;
            double warmPeak = await Play();
            Console.WriteLine($"TIME | {host} warm | applied {loadMs:F1} ms, positive offline batch {clock.Elapsed.TotalMilliseconds:F1} ms, peak {warmPeak:F4}");

            // No Ping is queued between this note and the switch. Any stale
            // note rendered after the load would make the hit count too high.
            bridge.SetVolume(0);
            bridge.Send([0x99, 38, 110]);
            await Switch(preset, true);
            bridge.Send([0x99, 36, 112]);
            var quiet = await Expect("metrics", 15, ++hits);
            if (quiet.GetProperty("peak").GetDouble() != 0)
                throw new InvalidOperationException($"{host} lost mute during a preset change.");
            bridge.Send([0x89, 36, 0]);
            bridge.SetVolume(50);
            await Play();

            if (save != null)
            {
                // Change only one ASCII nibble of the test copy's VST3 class.
                // No incompatible state should reach the plug-in.
                string other = Path.ChangeExtension(save, ".other.vstpreset");
                string id = PortablePreset.ReadClassId(save);
                File.Copy(save, other);
                using (var stream = File.OpenWrite(other))
                {
                    stream.Position = 8;
                    stream.WriteByte(id[0] == 'A' ? (byte)'B' : (byte)'A');
                }
                if (PortablePreset.ReadClassId(other) == id) throw new InvalidDataException("Test class unchanged.");
                await Switch(other, false);
                await Play();
                Console.WriteLine($"PASS | {host} | wrong class rejected, playback preserved");
                await CheckStandby(save, other);
            }
            Console.WriteLine($"PASS | {host} | same child {pid}, retained mute, stale MIDI dropped, cumulative hit counts");
        }
        bridge.Stop();
        await Expect("stopped", 5);
        Console.WriteLine($"PASS | {host} | peak {peak:F4}, {hits} timed hits, CC4, panic, mute, resume, stop");
    }
}
