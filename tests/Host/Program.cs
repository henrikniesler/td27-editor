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
        try
        {
            await Session("naudio", path, initial, a);
            if (native) await Session("native", path, a, b);
            await Session("naudio", path, native ? b : a, null);
            Console.WriteLine(native ? "PASS | NAudio → Universal Host → NAudio preset round trip"
                                  : "PASS | NAudio preset restored in a fresh process");
        }
        finally
        {
            File.Delete(a);
            File.Delete(b);
            temp.Delete();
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
        async Task<double> Play()
        {
            // Some samplers stream their kit asynchronously after activation.
            for (int attempt = 0; attempt < 12; attempt++)
            {
                bridge.Send([0xB9, 4, 0]);
                bridge.Send([0x99, 36, 112]);
                bridge.Send([0x99, 38, 108]);
                hits += 2;
                var report = await Expect("metrics", 15, hits);
                bridge.Send([0x89, 36, 0]);
                bridge.Send([0x99, 38, 0]);
                double peak = report.GetProperty("peak").GetDouble();
                if (peak > 0.0001) return peak;
                await Task.Delay(750);
            }
            throw new InvalidOperationException($"{host} is silent. Check the kit and channel 10 notes 36 and 38.");
        }

        Console.WriteLine($"RUN  | {host} | offline 48000 Hz, 64 frames | restore {restore != null}");
        bridge.Start(path, "offline", 10, 50, restore, host);
        await Expect("ready", 125);
        double peak = await Play();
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
        bridge.Stop();
        await Expect("stopped", 5);
        Console.WriteLine($"PASS | {host} | peak {peak:F4}, {hits} timed hits, CC4, panic, mute, resume, stop");
    }
}
