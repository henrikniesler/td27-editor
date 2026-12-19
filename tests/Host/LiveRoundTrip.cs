using System.Text.Json;

// Exercise the actual editor capture and recall path on the WinForms thread.
// Both machine profiles and both synced folders live under a fresh temp root.
internal sealed partial class LiveInstrument
{
    internal static void TestShared(string plugin, string? initial)
    {
        using var ctx = new ApplicationContext();
        using Form owner = new();
        _ = owner.Handle;
        Exception? failed = null;
        owner.BeginInvoke(async () =>
        {
            var temp = Directory.CreateTempSubdirectory("TD27-SharedHost-");
            try { await RoundTrip(owner, temp, plugin, initial); }
            catch (Exception ex) { failed = ex; }
            finally
            {
                try { temp.Delete(recursive: true); }
                catch (Exception ex) { failed ??= ex; }
                ctx.ExitThread();
            }
        });
        Application.Run(ctx);
        if (failed != null) throw failed;
    }

    static async Task RoundTrip(Form owner, DirectoryInfo temp, string plugin, string? initial)
    {
        const string layout = """{"format":"TD27-Layout/1","layout":{"nt":0,"nc":0,"rows":[]}}""";
        string Local(string part) => temp.CreateSubdirectory(part).FullName;
        var home = new StudioStore(Local("home"), false);
        var laptop = new StudioStore(Local("laptop"), false);
        var ready = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var captured = new TaskCompletionSource<JsonElement>(TaskCreationOptions.RunContinuationsAsynchronously);
        void Notify(object data)
        {
            var m = JsonSerializer.SerializeToElement(data);
            string type = m.GetProperty("type").GetString()!;
            if (type == "vstCaptured") captured.TrySetResult(m);
            if (type != "vst") return;
            string state = m.GetProperty("state").GetString()!;
            if (state == "ready") ready.TrySetResult();
            if (state == "error") ready.TrySetException(new IOException(m.GetProperty("error").GetString()));
        }

        StudioStore.Entry first;
        using (var editor = new LiveInstrument(owner, Notify, Local("pc-settings")))
        {
            editor.AddPlugin(plugin);
            editor.Discover(false);
            editor.Start(JsonSerializer.SerializeToElement(new { plugin = 0, output = 0, input = -1,
                latency = 20, volume = 28, host = "naudio" }), false, initial);
            await ready.Task.WaitAsync(TimeSpan.FromSeconds(125));
            first = await editor.SharePreset(home, "Live", "", layout, default, live: true, de: false);
            await editor.Capture(123);
            var snapshot = await captured.Task.WaitAsync(TimeSpan.FromSeconds(5));
            var other = await editor.SharePreset(home, "Rehearsal", "", layout, snapshot, live: false, de: false);
            if (other.instrument == null || first.instrument?.classId != other.instrument.classId)
                throw new InvalidDataException("Local snapshot and live instrument IDs differ.");
        }
        if (laptop.CopyMissingFrom(home) != 2) throw new InvalidDataException("Incomplete transfer.");
        ready = new(TaskCreationOptions.RunContinuationsAsynchronously);
        string host = InstrumentBridge.NativeAvailable ? "native" : "naudio";
        string settings = Local("laptop-settings");
        var setup = new InstrumentSetup(plugin, "offline", null, 10, 0, host);
        // Model the user's previous approval on the second computer.
        new InstrumentProfiles(Path.Combine(settings, "Profiles"))
            .Remember(setup, new(laptop.Folder, first.instrument!.classId));
        using var player = new LiveInstrument(owner, Notify, settings);
        if (!await player.RecallShared(laptop, first.name, first.revision, () => true, () => false, 35, 40, false))
            throw new InvalidOperationException("Failed to prepare the saved host.");
        await ready.Task.WaitAsync(TimeSpan.FromSeconds(125));
        if (player.active != setup || !player.playing || player.stagedPath != null ||
            Directory.EnumerateFiles(Path.Combine(settings, "Staging")).Any())
            throw new InvalidOperationException("Wrong laptop routing, mute level or staging lifetime.");
        Console.WriteLine("PASS | live capture and local layout export → second editor profile, automatic restore, local host and mute");
    }
}
