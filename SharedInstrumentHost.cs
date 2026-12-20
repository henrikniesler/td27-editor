using System.Text.Json;
using Setup = InstrumentSetup;

internal sealed class PresetUnavailableException(string message) : IOException(message);

internal sealed partial class LiveInstrument
{
    // Only the local, validated copy is passed to the child. Keep it alive until
    // the plug-in has consumed the state or the host has stopped.
    string? stagedPath, standbyPath;
    InstrumentProfiles.Trust? pendingApproval;
    sealed record PreparedSlot(int Session, string Folder, string Name, string Revision);

    // Verify the exact bytes used for recall. No plug-in instantiation, ASIO
    // enumeration, approval prompt or writes during a set-list check.
    internal sealed record SlotReport(string state, string plugin = "");
    internal Task<Dictionary<string, SlotReport>> CheckSlots(StudioStore store, string[] names)
    {
        var current = playing ? active : null;
        var installed = plugins.ToArray();
        SlotReport Check(string name)
        {
            try
            {
                if (store.Slot(name)?.instrument is not { } link) return new("unlinked");
                using var preset = store.Verified(link);
                var (setup, approved) = profiles.Resolve(link, store.Folder, current, installed, 35, 20);
                return new(setup == null ? "unknown" : approved ? "ready" : "untrusted", link.name);
            }
            catch (CloudPreviewException) { return new("online"); }
            catch (FileNotFoundException) { return new("missing"); }
            catch (Exception ex) when (ex is IOException or InvalidDataException or UnauthorizedAccessException
                or ArgumentException or NotSupportedException or JsonException)
            {
                return new("invalid");
            }
        }
        return Task.Run(() => names.ToDictionary(n => n, Check));
    }
    PreparedSlot? prepared;

    void ClearStaging()
    {
        prepared = null;
        if (standbyPath != null) RemoveStaging(standbyPath);
        standbyPath = null;
        if (stagedPath != null) RemoveStaging(stagedPath);
        stagedPath = null;
        pendingApproval = null;
    }

    static void RemoveStaging(string path)
    {
        try { File.Delete(path); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
    }

    void RememberSetup(InstrumentProfiles.Trust? approval = null)
    {
        if (active == null) return;
        try { profiles.Remember(active, approval); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or ArgumentException or InvalidDataException)
        {
            if (!disposed) reply(new { type = "vstWarning", error = "Local VSTi settings could not be saved. / Lokale VSTi-Einstellungen konnten nicht gespeichert werden." });
        }
    }

    static Setup? ReadSetup(string prefix)
    {
        var path = prefix + ".json";
        PreviewStore.CheckLocal(path);
        if (new FileInfo(path).Length > 65536) throw new InvalidDataException();
        return JsonSerializer.Deserialize<Setup>(File.ReadAllBytes(path));
    }

    string NewStagingPath()
    {
        var dir = new PreviewStore(Path.Combine(store, "Staging"));
        dir.EnsureFolder();
        return Path.Combine(dir.Folder, Guid.NewGuid().ToString("N") + ".vstpreset");
    }

    public async Task<StudioStore.Entry> SharePreset(StudioStore files, string name, string revision, string json,
        JsonElement request, bool live, bool de, string kind = "layout")
    {
        if (kind != "layout" && !(kind == "slot" && live)) throw new InvalidDataException();
        string? staged = null;
        try
        {
            string plugin, path;
            if (live)
            {
                if (!playing || active == null) throw new InvalidOperationException();
                var token = generation;
                plugin = active.Plugin;
                path = staged = NewStagingPath();
                await bridge.SavePresetAsync(path);
                if (disposed || generation != token || !playing) throw new InvalidOperationException();
            }
            else
            {
                var prefix = Snapshot(request);
                var setup = ReadSetup(prefix);
                if (setup == null || !Path.IsPathFullyQualified(setup.Plugin) ||
                    !setup.Plugin.EndsWith(".vst3", StringComparison.OrdinalIgnoreCase))
                    throw new InvalidDataException();
                plugin = setup.Plugin;
                path = prefix + ".vstpreset";
            }
            string label = Path.GetFileNameWithoutExtension(plugin);
            await Task.Run(() => PortablePreset.ReadClassId(path));
            return await Task.Run(() => kind == "slot"
                ? files.SaveSlot(name, revision, label, path)
                : files.SaveWithInstrument(name, revision, json, label, path));
        }
        catch (StudioConflictException) { throw; }
        catch (Exception e) when (e is FileNotFoundException or JsonException or InvalidOperationException or
                                      TimeoutException or InvalidDataException or FormatException)
        {
            if (kind == "slot")
                throw new PresetUnavailableException(de
                    ? $"VSTi-Preset für Kit {name} konnte nicht gespeichert werden."
                    : $"Could not save the VSTi preset for kit {name}.");
            throw new PresetUnavailableException(de
                ? "Das VSTi-Preset konnte nicht gespeichert werden. Aufbau unverändert."
                : "Could not save the VSTi preset. Layout unchanged.");
        }
        finally { if (staged != null) RemoveStaging(staged); }
    }

    // The renderer only names a kit. Never start a host, discover plug-ins,
    // ask for trust or change the current instrument for a speculative read.
    public async Task<string> PrepareSlot(StudioStore files, string name, string revision, Func<bool> usbBusy)
    {
        var target = new PreparedSlot(generation, files.Folder, name, revision);
        if (bridge.Ringing) return "ringing";
        bool Available() => !disposed && generation == target.Session && playing && bridge.CanPreload && !usbBusy();
        if (!Available()) return "unavailable";
        var entry = await Task.Run(() => files.Slot(name));
        if (entry?.revision != revision || entry.instrument is not { } reference) return "changed";
        if (!Available() || active == null || !InstrumentProfiles.Matches(active.Plugin, reference.name))
            return "different";
        var (setup, approved) = profiles.Resolve(reference, files.Folder, active, plugins, active.Volume, active.Latency);
        if (!approved || setup?.Plugin != active.Plugin) return "untrusted";
        if (target == prepared) return "ready";

        var path = standbyPath = NewStagingPath();
        try
        {
            await Task.Run(() => files.StageInstrument(name, revision, path, "slot"));
            if (!Available()) return "unavailable";
            prepared = null;
            if (!await bridge.PreparePresetAsync(path) || !Available()) return "failed";
            // A sync can finish while the plug-in prepares its samples.
            _ = await Task.Run(() => files.Read("slot", name, revision));
            if (!Available()) return "unavailable";
            prepared = target;
            return "ready";
        }
        finally
        {
            if (standbyPath == path) standbyPath = null;
            RemoveStaging(path);
        }
    }

    public async Task<bool> DiscardStandby()
    {
        prepared = null;
        return !playing || !bridge.CanPreload || await bridge.DiscardPresetAsync();
    }

    public async Task<bool> RecallShared(StudioStore files, string name, string revision, Func<bool> connected,
        Func<bool> usbBusy, int volume, int latency, bool de, string kind = "layout",
        Func<bool>? cancelled = null, bool useStandby = false)
    {
        if (kind is not ("layout" or "slot")) throw new InvalidDataException();
        bool slot = kind == "slot";
        string target = slot ? $"Kit {name}" : (de ? "den Aufbau" : "the layout");
        int token = generation;
        void Check()
        {
            if (cancelled?.Invoke() == true) throw new OperationCanceledException();
            if (disposed || token != generation || (running && !playing) || usbBusy())
                throw new PresetUnavailableException(de
                    ? $"USB-Abhören stoppen und {target} bei bereitem Host erneut laden."
                    : $"Stop USB monitoring and reload {target} when the host is ready.");
        }

        Check();
        if (slot && useStandby && playing && bridge.CanPreload &&
            prepared == new PreparedSlot(token, files.Folder, name, revision))
        {
            // Revalidate the tiny binding, never copy or re-apply the VST3
            // state on this path. Its verified bytes are already in memory.
            _ = await Task.Run(() => files.Read("slot", name, revision));
            Check();
            prepared = null;
            if (await bridge.ActivatePresetAsync(ringOut: true))
            {
                if (disposed || generation != token || !playing) throw new InvalidOperationException();
                reply(new { type = "vstPreset", state = "ready", kitSlot = name, preloaded = true,
                    ringing = bridge.Ringing, activation = bridge.Activation });
                return true;
            }
            Check(); // Standby unavailable. Fall through to the usual verified restore.
        }
        string path = NewStagingPath();
        try
        {
            SharedInstrument reference;
            try { reference = await Task.Run(() => files.StageInstrument(name, revision, path, kind)); }
            catch (Exception e) when (e is FileNotFoundException or DirectoryNotFoundException or InvalidDataException)
            {
                throw new PresetUnavailableException(de
                    ? $"VSTi-Preset fehlt oder ist beschädigt. OneDrive-Synchronisierung prüfen und {target} erneut laden."
                    : $"VSTi preset missing or damaged. Check OneDrive sync and reload {target}.");
            }
            Check();
            // A linked slot uses the current host and its open devices. Scanning
            // the VST3 trees and all system endpoints is only needed on startup
            // or when switching to another instrument.
            if (!slot || !playing || !InstrumentProfiles.Matches(active?.Plugin, reference.name))
                Discover(false);
            var (setup, approved) = profiles.Resolve(reference, files.Folder, playing ? active : null, plugins, volume, latency);
            if (setup == null)
                throw new PresetUnavailableException(de
                    ? $"{reference.name} auf diesem PC zuerst unter VSTi laden und {target} erneut öffnen."
                    : $"Load {reference.name} under VSTi on this PC first, then reopen {target}.");

            if (!approved)
            {
#if TD27_HOST_TEST
                throw new InvalidOperationException("This test requires an already paired, isolated profile.");
#else
                // A portable name is a display hint, never permission to launch
                // a module. Remember approval only after a successful restore.
                string output = outputs.FirstOrDefault(x => x.Key == setup.Output).Label ?? setup.Output;
                string message = de
                    ? $"Diesem Ordner für {reference.name} vertrauen?\n\n{files.Folder}\n\nLokales Plug-in\n{setup.Plugin}\n\nAusgang auf diesem PC\n{output}\n\nBeim Wechsel zu verknüpften Kits oder Aufbauten kann das Preset automatisch das laufende Instrument ersetzen. Ungesicherte Änderungen gehen dabei verloren. Nur eigene oder vertrauenswürdige Presets laden. Für andere Geräte zuerst unter VSTi einrichten."
                    : $"Trust this folder for {reference.name}?\n\n{files.Folder}\n\nLocal plug-in\n{setup.Plugin}\n\nOutput on this PC\n{output}\n\nSwitching to linked kits or layouts can automatically replace the active instrument. Unsaved changes will be lost. Use only your own or trusted presets. For other devices, configure VSTi first.";
                if (MessageBox.Show(owner, message, "TD-27 Editor · VSTi", MessageBoxButtons.YesNo,
                    MessageBoxIcon.Question, MessageBoxDefaultButton.Button2) != DialogResult.Yes)
                    throw new PresetUnavailableException(de ? "Laden abgebrochen." : "Preset loading cancelled.");
#endif
            }
            Check();
            // The folder may have synchronized during the confirmation dialog.
            _ = await Task.Run(() => files.Read(kind, name, revision));
            Check();
            var trust = new InstrumentProfiles.Trust(files.Folder, reference.classId);
            if (slot && playing && active != null &&
                string.Equals(active.Plugin, setup.Plugin, StringComparison.OrdinalIgnoreCase))
            {
                if (bridge.CanLoadPreset)
                    return await SwitchSlot(name, path, approved ? null : trust, de);
                // A protocol-1 host predating command 6 must never receive it.
                reply(new { type = "vstWarning", error = de
                    ? "Älterer Host startet neu. Für direkte Wechsel Universal Host ab 0.2.0 verwenden."
                    : "Older host restarting. Use Universal Host 0.2.0 or later for in-place switching." });
            }
            return Restore(setup, path, connected(), trust, slot ? name : null);
        }
        finally { if (stagedPath != path) RemoveStaging(path); }
    }

    // Keep the existing instance, audio stream, MIDI callback, mute and editor
    // window. No stop/start fallback after a rejected preset. Once setState
    // begins it must finish before the most recent queued slot can be applied.
    async Task<bool> SwitchSlot(string name, string path, InstrumentProfiles.Trust? approval, bool de)
    {
        int token = generation;
        prepared = null;
        stagedPath = path;
        try
        {
            reply(new { type = "vstPreset", state = "loading", kitSlot = name });
            bool ok = await bridge.LoadPresetAsync(path);
            if (disposed || generation != token || !playing) throw new InvalidOperationException();
            if (!ok)
                throw new PresetUnavailableException(de
                    ? $"Kit {name} · Preset abgelehnt. Das bisherige Instrument bleibt aktiv."
                    : $"Kit {name} · Preset rejected. The previous instrument is still active.");
            if (approval != null) RememberSetup(approval);
            reply(new { type = "vstPreset", state = "ready", kitSlot = name });
            return true;
        }
        catch (Exception e) when (e is IOException or InvalidOperationException or TimeoutException)
        {
            if (!disposed && generation == token)
                reply(new { type = "vstPreset", state = "error", kitSlot = name });
            if (e is PresetUnavailableException) throw;
            throw new PresetUnavailableException(de
                ? $"Kit {name} · Preset konnte nicht geladen werden. VSTi-Status prüfen."
                : $"Kit {name} · Preset load failed. Check the VSTi status.");
        }
        finally
        {
            // RecallShared removes our verified copy on return. A newer
            // generation may already own a different staging file.
            if (stagedPath == path) stagedPath = null;
        }
    }
}
