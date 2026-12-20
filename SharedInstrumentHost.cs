using System.Text.Json;
using Setup = InstrumentSetup;

internal sealed class PresetUnavailableException(string message) : IOException(message);

internal sealed partial class LiveInstrument
{
    // Only the local, validated copy is passed to the child. Keep it alive until
    // the plug-in has consumed the state or the host has stopped.
    string? stagedPath;
    InstrumentProfiles.Trust? pendingApproval;

    void ClearStaging()
    {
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

    public async Task<bool> RecallShared(StudioStore files, string name, string revision, Func<bool> connected,
        Func<bool> usbBusy, int volume, int latency, bool de, string kind = "layout",
        Func<bool>? cancelled = null)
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
            return Restore(setup, path, connected(), new(files.Folder, reference.classId), slot ? name : null);
        }
        finally { if (stagedPath != path) RemoveStaging(path); }
    }
}
