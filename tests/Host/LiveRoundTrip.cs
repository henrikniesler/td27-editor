using System.Diagnostics;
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
        Action? verifyStaging = null;
        var changes = new List<(string? Slot, string? State)>();
        TaskCompletionSource<JsonElement>? block = null;
        long tail = 0;
        int restarts = 0;
        void Notify(object data)
        {
            var m = JsonSerializer.SerializeToElement(data);
            string type = m.GetProperty("type").GetString()!;
            if (type == "vstMetrics") block?.TrySetResult(m);
            if (type == "vstCaptured") captured.TrySetResult(m);
            if (type == "vstPreset")
            {
                string? status = m.GetProperty("state").GetString();
                if (m.TryGetProperty("preloaded", out _))
                    tail = m.GetProperty("ringing").GetBoolean() ? m.GetProperty("activation").GetInt64() : 0;
                changes.Add((m.GetProperty("kitSlot").GetString(), status));
                if (status == "loading") verifyStaging?.Invoke();
                return;
            }
            if (type == "vstRestore")
            {
                restarts++;
                verifyStaging?.Invoke();
            }
            if (type != "vst") return;
            string state = m.GetProperty("state").GetString()!;
            if (state == "ready") ready.TrySetResult();
            if (state == "error") ready.TrySetException(new IOException(m.GetProperty("error").GetString()));
        }

        StudioStore.Entry first, kit1;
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
            kit1 = await editor.SharePreset(home, "001", "", "", default, live: true, de: false, kind: "slot");
        }
        if (laptop.CopyMissingFrom(home) != 3) throw new InvalidDataException("Incomplete transfer.");
        string host = InstrumentBridge.NativeAvailable ? "native" : "naudio";
        string settings = Local("laptop-settings");
        var setup = new InstrumentSetup(plugin, "offline", null, 10, 0, host);
        // Model the user's previous approval on the second computer.
        new InstrumentProfiles(Path.Combine(settings, "Profiles"))
            .Remember(setup, new(laptop.Folder, first.instrument!.classId));
        using var player = new LiveInstrument(owner, Notify, settings);
        var reports = await player.CheckSlots(laptop, ["001", "002"]);
        player.SetStageKey(JsonSerializer.SerializeToElement(new[] { 0x99, 72 }));
        if (!player.Reserved([0x99, 72, 127]) || player.Reserved([0x98, 72, 100]) ||
            player.Reserved([0x99, 72, 0]) || player.Reserved([0x99, 73, 127]))
            throw new InvalidDataException("Stage switch filtering failed.");
        player.ClearStageKey();
        if (player.Reserved([0x99, 72, 127])) throw new InvalidDataException("Stage switch remained active.");
        if (reports["001"].state != "ready" || reports["002"].state != "unlinked" ||
            player.playing || restarts != 0)
            throw new InvalidDataException("Soundcheck started a host or reported incorrect assignments.");
        if (!GroovePacket([0x99, 38, 101]) || !GroovePacket([0xB9, 4, 17]) || !GroovePacket([0xD9, 80]) ||
            GroovePacket([0x99, 128, 40]) || GroovePacket([0x90, 4]) || GroovePacket([0xC9, 21]) ||
            GroovePacket([0xF0, 0x7E, 0xF7]) || GroovePacket([0xB9, 123, 0]))
            throw new InvalidDataException("Invalid MIDI filter for recorded grooves.");
        Console.WriteLine("PASS | read-only preset verification and restricted VSTi MIDI playback");
        async Task<JsonElement> Render()
        {
            block = new(TaskCreationOptions.RunContinuationsAsynchronously);
            player.bridge.RenderTestBatch();
            var result = await block.Task.WaitAsync(TimeSpan.FromSeconds(10));
            block = null;
            return result;
        }
        void CheckPlayer()
        {
            if (player.active != setup || !player.playing || player.stagedPath != null ||
                Directory.EnumerateFiles(Path.Combine(settings, "Staging")).Any())
                throw new InvalidOperationException("Wrong laptop routing, mute level or staging lifetime.");
        }
        async Task Recall(StudioStore.Entry entry)
        {
            int before = player.generation, pid = player.bridge.ChildProcessId;
            bool warm = entry.kind == "slot" && player.bridge.CanLoadPreset;
            restarts = 0;
            changes.Clear();
            ready = new(TaskCreationOptions.RunContinuationsAsynchronously);
            // Verify the exact bytes at handoff. A plug-in is free to serialize
            // the same state differently if saved again after restoration.
            int handoffs = 0;
            verifyStaging = () =>
            {
                var expected = entry.instrument ?? throw new InvalidDataException("Missing VSTi reference.");
                var path = player.stagedPath ?? throw new InvalidDataException("Missing staged preset.");
                using var preset = new PortablePreset(path, expected.name, expected);
                handoffs++;
            };
            var clock = Stopwatch.StartNew();
            if (!await player.RecallShared(laptop, entry.name, entry.revision, () => true, () => false,
                    35, 40, false, kind: entry.kind))
                throw new InvalidOperationException("Failed to prepare the saved host.");
            if (warm)
            {
                if (pid <= 0 || player.bridge.ChildProcessId != pid || player.generation != before ||
                    restarts != 0 || ready.Task.IsCompleted)
                    throw new InvalidOperationException("A linked kit replaced its running instrument.");
                if (changes.Count != 2 || changes[0] != (entry.name, "loading") || changes[1] != (entry.name, "ready"))
                    throw new InvalidOperationException("Expected one in-place notification pair for the selected slot.");
                Console.WriteLine($"TIME | {host} slot {entry.name} | applied in {clock.Elapsed.TotalMilliseconds:F1} ms including staging and digest check");
            }
            else
            {
                await ready.Task.WaitAsync(TimeSpan.FromSeconds(125));
                if (changes.Count != 0 || restarts != 1)
                    throw new InvalidOperationException("Expected a single new host.");
            }
            verifyStaging = null;
            if (handoffs != 1) throw new InvalidDataException("Expected a single preset handoff.");
            CheckPlayer();
        }

        await Recall(first);
        Console.WriteLine("PASS | live capture and local layout export → second editor profile, automatic restore, local host and mute");
        bool supportsLoad = player.bridge.CanLoadPreset;
        if (!supportsLoad)
            Console.WriteLine("SKIP | Older Universal Host. Linked kit changes will exercise restart fallback.");

        // Take the second snapshot on the other host when available. Do not
        // assume two captures must differ: deterministic plug-ins may dedupe.
        var kit2 = await player.SharePreset(laptop, "002", "", "", default, live: true, de: false, kind: "slot");
        if (home.CopyMissingFrom(laptop) != 1) throw new InvalidDataException("Incomplete return transfer.");
        foreach (var library in new[] { home, laptop })
        {
            var slots = library.Slots(out int skipped).OrderBy(e => e.name).ToArray();
            if (skipped != 0 || slots.Length != 2 || slots[0].name != "001" || slots[1].name != "002" ||
                slots.Any(e => e.kind != "slot") || slots[0].revision != kit1.revision || slots[1].revision != kit2.revision)
                throw new InvalidDataException("Unexpected synced slot bindings.");
        }
        await Recall(kit1);
        await Recall(kit2);
        await Recall(kit1);
        int token = player.generation;
        int pid = player.bridge.ChildProcessId;
        if (supportsLoad)
            Console.WriteLine($"PASS | {host} | linked kits 001 → 002 → 001 in the same child {pid} and editor generation");
        restarts = 0;
        changes.Clear();
        if (player.bridge.CanPreload)
        {
            Task<string> Prepare(StudioStore store, StudioStore.Entry e) =>
                player.PrepareSlot(store, e.name, e.revision, () => false);
            if (await Prepare(home, kit2) != "untrusted" ||
                await player.PrepareSlot(laptop, kit2.name, kit2.revision, () => true) != "unavailable")
                throw new InvalidOperationException("Standby bypassed folder trust or USB isolation.");
            foreach (var e in new[] { kit2, kit1 })
            {
                var watch = Stopwatch.StartNew();
                if (await Prepare(laptop, e) != "ready" || changes.Count != 0)
                    throw new InvalidOperationException("Standby did not prepare silently.");
                var prepareMs = watch.Elapsed.TotalMilliseconds;
                CheckPlayer();
                if (player.bridge.CanRingOut)
                {
                    player.bridge.Send([0x99, 49, 112]);
                    await Render();
                    player.bridge.Send([0x89, 49, 0]);
                }
                watch.Restart();
                if (!await player.RecallShared(laptop, e.name, e.revision, () => true, () => false,
                        35, 40, false, "slot", useStandby: true) ||
                    changes.Count != 1 || changes[0] != (e.name, "ready") || player.prepared != null ||
                    player.bridge.ChildProcessId != pid || player.generation != token || restarts != 0)
                    throw new InvalidOperationException("Prepared slot did not switch in place.");
                Console.WriteLine($"TIME | {host} slot {e.name} | prepare {prepareMs:F1} ms, activate with binding check {watch.Elapsed.TotalMilliseconds:F1} ms");
                if (player.bridge.Ringing)
                {
                    if (tail == 0 || tail != player.bridge.Activation || await Prepare(laptop, kit1) != "ringing" ||
                        await player.DiscardStandby())
                        throw new InvalidOperationException("The editor did not reserve the outgoing instance.");
                    int batches = 0;
                    while (player.bridge.Ringing)
                    {
                        var status = await Render();
                        if (++batches > 360 || status.GetProperty("activation").GetInt64() != tail ||
                            status.GetProperty("ringing").GetBoolean() != player.bridge.Ringing ||
                            status.GetProperty("peak").GetDouble() != 0)
                            throw new InvalidDataException("Stale tail status, missing timeout or unexpected unmute.");
                    }
                    Console.WriteLine($"PASS | {host} slot {e.name} | standby held for {batches} muted batches until decay");
                }
                CheckPlayer();
                changes.Clear();
            }
            if (await Prepare(laptop, kit2) != "ready") throw new InvalidOperationException("Preload failed.");
            try
            {
                int checks = 0;
                await player.RecallShared(laptop, kit2.name, kit2.revision, () => true, () => false, 35, 40,
                    false, "slot", () => ++checks > 1, useStandby: true);
                throw new InvalidOperationException("Superseded standby activated.");
            }
            catch (OperationCanceledException) { }
            Console.WriteLine($"PASS | {host} | set list 001 → 002 → 001, trust, USB, mute, cancellation and staging");
        }
        try
        {
            // Model a newer selection arriving while the target file is being staged.
            await player.RecallShared(laptop, kit2.name, kit2.revision, () => true, () => false, 35, 40, false,
                kind: "slot", cancelled: () => Directory.EnumerateFiles(Path.Combine(settings, "Staging")).Any());
            throw new InvalidOperationException("Superseded kit recall accepted.");
        }
        catch (OperationCanceledException) { }
        CheckPlayer();
        if (player.generation != token || player.bridge.ChildProcessId != pid || changes.Count != 0 || restarts != 0)
            throw new InvalidOperationException("Cancelled switch interrupted playback.");
        laptop.RemoveSlot(kit2.name, kit2.revision);
        try
        {
            await player.RecallShared(laptop, kit2.name, kit2.revision, () => true, () => false, 35, 40, false,
                kind: "slot", useStandby: true);
            throw new InvalidOperationException("Stale kit link accepted.");
        }
        catch (Exception ex) when (ex is StudioConflictException or PresetUnavailableException) { }
        CheckPlayer();
        if (player.generation != token || player.bridge.ChildProcessId != pid || changes.Count != 0 || restarts != 0)
            throw new InvalidOperationException("Stale link interrupted playback.");
        await player.DiscardStandby();
        int distinct = kit1.instrument == kit2.instrument ? 1 : 2;
        Console.WriteLine($"PASS | synced slots 001 → 002 → 001 ({distinct} distinct preset files), staged digests, local host and mute, superseded and stale links rejected");
    }
}
