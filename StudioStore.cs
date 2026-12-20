using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

internal sealed class StudioConflictException() : IOException(
    "This name already exists or the file changed. Refresh the library and try again.");

// Portable editor documents only. The renderer identifies files by kind, name
// and content revision. No path, plug-in state or audio is stored in the JSON.
internal sealed class StudioStore(string root, bool isDefault)
{
    public sealed record Entry(string kind, string name, string revision, long updated, SharedInstrument? instrument = null);
    sealed record Document(Entry Info, byte[] Bytes, DateTime Modified);
    readonly PreviewStore location = new(root, allowHardLinks: isDefault);
    static readonly UTF8Encoding Utf8 = new(false, true);
    const int MaxBytes = 128 * 1024;
    public string Folder => location.Folder;

    static (string folder, string extension) Kind(string kind) => kind switch
    {
        "kit" => ("Kits", ".td27kit"),
        "layout" => ("Layouts", ".td27layout"),
        "setlist" => ("SetLists", ".td27set"),
        "slot" => ("KitPresets", ".td27vsti"),
        _ => throw new ArgumentException("Unknown document kind.", nameof(kind))
    };

    public static void ValidateName(string name)
    {
        if (string.IsNullOrWhiteSpace(name) || name.Length > 80 || name.Trim() != name || name.EndsWith('.') ||
            name.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0 || name.Any(char.IsControl) ||
            name.Any(c => c is >= '\u202A' and <= '\u202E' or >= '\u2066' and <= '\u2069'))
            throw new ArgumentException("Choose a valid Windows file name (1–80 characters).", nameof(name));
        _ = Utf8.GetByteCount(name); // Also reject unpaired surrogate code units.
        string device = name.Split('.', 2)[0].TrimEnd().ToUpperInvariant();
        if (device is "CON" or "PRN" or "AUX" or "NUL" or "CONIN$" or "CONOUT$" or "CLOCK$" ||
            (device.Length == 4 && device[..3] is "COM" or "LPT" && "0123456789¹²³".Contains(device[3])))
            throw new ArgumentException("This file name is reserved by Windows.", nameof(name));
    }

    // Slot bindings use the three-digit kit number printed in the editor.
    // Reject renamed sync conflicts and alternate spellings of the same number.
    static void ValidateDocumentName(string kind, string name)
    {
        ValidateName(name);
        if (kind == "slot" && (name.Length != 3 || !name.All(char.IsAsciiDigit) ||
            name == "000" || string.CompareOrdinal(name, "100") > 0))
            throw new ArgumentException("Expected a kit number from 001 to 100.", nameof(name));
    }

    static string Revision(byte[] bytes) => Convert.ToHexStringLower(SHA256.HashData(bytes));

    // Keep only the portable layout schema. The JS layout validator checks
    // assignable zones, routing, split combinations and placement on import.
    static bool Point(JsonElement data) => data.ValueKind == JsonValueKind.Array &&
        data.GetArrayLength() == 3 && data.EnumerateArray().All(n =>
            n.ValueKind == JsonValueKind.Number && n.TryGetDouble(out double x) && double.IsFinite(x));

    static bool Count(JsonElement data, string key, out int value)
    {
        value = 0;
        return data.TryGetProperty(key, out var item) && item.ValueKind == JsonValueKind.Number &&
            item.TryGetInt32(out value) && value is >= 0 and <= 6;
    }

    static bool PortableCables(JsonElement cables, HashSet<int> splits)
    {
        if (cables.ValueKind != JsonValueKind.Object) return false;
        var usb = new HashSet<string>();
        foreach (var cable in cables.EnumerateObject())
        {
            if (cable.Name is not ("0" or "1" or "3" or "5" or "7" or "9" or "11" or "13" or "15" or "18" or "20" or "22") ||
                splits.Contains(int.Parse(cable.Name)) || cable.Value.ValueKind != JsonValueKind.String) return false;
            string? mode = cable.Value.GetString();
            if (mode is "mono" or "stereo") continue;
            if (mode is not ("usb1" or "usb2" or "usb3") || !usb.Add(mode)) return false;
        }
        return true;
    }

    static bool PortableLayout(JsonElement data)
    {
        if (data.ValueKind != JsonValueKind.Object || !Count(data, "nt", out int toms) ||
            !Count(data, "nc", out int cymbals) || !data.TryGetProperty("rows", out var rows) ||
            rows.ValueKind != JsonValueKind.Array || rows.GetArrayLength() != toms + cymbals) return false;
        var splits = new HashSet<int>();
        if (data.TryGetProperty("splits", out var pairs))
        {
            if (pairs.ValueKind != JsonValueKind.Array) return false;
            foreach (var pair in pairs.EnumerateArray())
                if (pair.ValueKind != JsonValueKind.Number || !pair.TryGetInt32(out int head) ||
                    head is not (3 or 5 or 7 or 11 or 13 or 18 or 20 or 22) || !splits.Add(head)) return false;
        }
        foreach (var row in rows.EnumerateArray())
        {
            if (row.ValueKind != JsonValueKind.Object ||
                !row.TryGetProperty("name", out var name) || name.ValueKind != JsonValueKind.String ||
                name.GetString() is not { Length: > 0 and <= 12 } ||
                !row.TryGetProperty("z", out var zone) || zone.ValueKind != JsonValueKind.Number ||
                !zone.TryGetInt32(out int z) || z is < 0 or > 23 ||
                row.EnumerateObject().Any(p => p.Name is not ("name" or "z" or "pos")) ||
                (row.TryGetProperty("pos", out var position) && !Point(position))) return false;
            // Legacy layouts encode a split by assigning a pad to the rim.
            if (z is 4 or 6 or 8 or 12 or 14 or 19 or 21 or 23) splits.Add(z - 1);
        }
        return data.EnumerateObject().All(p => p.Name switch
        {
            "nt" or "nc" or "rows" or "splits" => true,
            "left" or "graphite" => p.Value.ValueKind is JsonValueKind.True or JsonValueKind.False,
            "fixed" => p.Value.ValueKind == JsonValueKind.Object &&
                p.Value.EnumerateObject().All(f => f.Name is "0" or "1" or "9" && Point(f.Value)),
            "cables" => PortableCables(p.Value, splits),
            _ => false
        });
    }

    // Kit references are zero-based, just like the editor's set-list steps.
    // The TD-27 name is ASCII. Song titles and stage notes may be Unicode.
    static bool PortableSetList(JsonElement data)
    {
        static bool Number(JsonElement row, string key, int min, int max, bool allowZero = false) =>
            row.TryGetProperty(key, out var item) && item.ValueKind == JsonValueKind.Number &&
            item.TryGetInt32(out int n) && ((allowZero && n == 0) || (n >= min && n <= max));
        static bool Text(JsonElement row, string key, int limit, bool lines = false) =>
            row.TryGetProperty(key, out var item) && item.ValueKind == JsonValueKind.String &&
            item.GetString() is { } s && s.Length <= limit &&
            s.All(c => !char.IsControl(c) || (lines && c is '\n' or '\t'));

        return data.GetPropertyCount() == 3 &&
            data.TryGetProperty("name", out var name) && name.ValueKind == JsonValueKind.String &&
            name.GetString() is { Length: > 0 and <= 12 } title && title.Trim() == title &&
            title.All(c => c is >= ' ' and <= '~') &&
            data.TryGetProperty("steps", out var steps) && steps.ValueKind == JsonValueKind.Array &&
            steps.GetArrayLength() is > 0 and <= 32 && steps.EnumerateArray().All(row =>
                row.ValueKind == JsonValueKind.Object && row.GetPropertyCount() == 4 &&
                Number(row, "kit", 0, 99) && Number(row, "bpm", 20, 300, allowZero: true) &&
                Text(row, "title", 96) && Text(row, "notes", 768, lines: true));
    }

    static SharedInstrument? Validate(string kind, string name, byte[] bytes)
    {
        if (bytes.Length is < 1 or > MaxBytes) throw new InvalidDataException("Invalid document size.");
        if (kind == "kit")
        {
            PreviewStore.Validate(bytes, moduleOnly: false);
            return null;
        }
        try
        {
            using var json = JsonDocument.Parse(bytes, new JsonDocumentOptions { MaxDepth = 8, AllowDuplicateProperties = false });
            var value = json.RootElement;
            if (value.ValueKind != JsonValueKind.Object ||
                !value.TryGetProperty("format", out var format) || format.ValueKind != JsonValueKind.String)
                throw new InvalidDataException("Invalid document format.");
            if (kind == "setlist")
            {
                if (!format.ValueEquals("TD27-SetList/1") || !PortableSetList(value))
                    throw new InvalidDataException("Invalid set list or song details.");
                return null;
            }
            if (kind == "slot")
            {
                if (!format.ValueEquals("TD27-KitPreset/1") || value.GetPropertyCount() != 3 ||
                    !value.TryGetProperty("slot", out var slot) || slot.ValueKind != JsonValueKind.String ||
                    !slot.ValueEquals(name) || !value.TryGetProperty("instrument", out var preset))
                    throw new InvalidDataException("Invalid kit preset assignment.");
                return SharedInstrument.Parse(preset);
            }
            if (!value.TryGetProperty("layout", out var layout) || !PortableLayout(layout))
                throw new InvalidDataException("Invalid portable TD-27 layout.");
            if (format.ValueEquals("TD27-Layout/1") && value.GetPropertyCount() == 2) return null;
            if (format.ValueEquals("TD27-Layout/2") && value.GetPropertyCount() == 3 &&
                value.TryGetProperty("instrument", out var instrument))
                return SharedInstrument.Parse(instrument);
            throw new InvalidDataException("Invalid TD-27 layout version or instrument reference.");
        }
        catch (JsonException ex) { throw new InvalidDataException("Invalid TD-27 document JSON.", ex); }
    }

    string? Subfolder(string kind, bool create) => StorageFolder(Kind(kind).folder, create);

    string? StorageFolder(string folder, bool create)
    {
        if (create) location.EnsureFolder();
        else if (location.CheckedRoot(create: false) != Folder) return null;
        string path = Path.Combine(Folder, folder);
        FileAttributes attributes;
        try { attributes = PreviewStore.CheckLocal(path); }
        catch (FileNotFoundException)
        {
            if (!create) return null;
            Directory.CreateDirectory(path);
            attributes = PreviewStore.CheckLocal(path);
        }
        if ((attributes & FileAttributes.Directory) == 0) throw new InvalidDataException("Expected a library folder.");
        return path;
    }

    static string NameKey(string name) => name.Normalize(NormalizationForm.FormC).ToUpperInvariant();
    static string? Find(string dir, string filename)
    {
        string wanted = NameKey(filename);
        return Directory.EnumerateFiles(dir).FirstOrDefault(f => NameKey(Path.GetFileName(f)) == wanted);
    }

    static byte[] ReadLocal(string path, out DateTime stamp)
    {
        PreviewStore.CheckLocal(path);
        using var stream = File.Open(path, FileMode.Open, FileAccess.Read, FileShare.Read | FileShare.Delete);
        if (stream.Length is < 1 or > MaxBytes) throw new InvalidDataException("Invalid document size.");
        byte[] bytes = new byte[stream.Length];
        stream.ReadExactly(bytes);
        stamp = File.GetLastWriteTimeUtc(stream.SafeFileHandle);
        return bytes;
    }

    static Document Open(string kind, string path, string? expected = null)
    {
        string name = Path.GetFileNameWithoutExtension(path);
        ValidateDocumentName(kind, name);
        byte[] bytes = ReadLocal(path, out DateTime stamp);
        string revision = Revision(bytes);
        if (expected != null && revision != expected) throw new StudioConflictException();
        SharedInstrument? instrument;
        try { instrument = Validate(kind, name, bytes); }
        catch (InvalidOperationException ex) { throw new InvalidDataException("Invalid document text.", ex); }
        return new(new(kind, name, revision, new DateTimeOffset(stamp).ToUnixTimeMilliseconds(), instrument), bytes, stamp);
    }

    // History is an opt-in archive. Keep it separate from the editable
    // documents, normal library scans and the folder migration command.
    public sealed record VersionEntry(string revision, long time, string name, string reason, string title);
    const string VersionFolder = "KitVersions", VersionExtension = ".td27version";

    static string VersionPrefix(int slot)
    {
        if (slot is < 0 or > 99) throw new ArgumentOutOfRangeException(nameof(slot));
        return (slot + 1).ToString("D3", System.Globalization.CultureInfo.InvariantCulture) + "-";
    }

    static string VersionName(int slot, string revision)
    {
        if (revision is not { Length: 64 } || !revision.All(char.IsAsciiHexDigitLower))
            throw new InvalidDataException("Invalid kit version reference.");
        return VersionPrefix(slot) + revision + VersionExtension;
    }

    static VersionEntry ParseVersion(int slot, byte[] bytes)
    {
        if (bytes.Length is < 1 or > MaxBytes) throw new InvalidDataException("Invalid kit version size.");
        try
        {
            using var json = JsonDocument.Parse(bytes, new JsonDocumentOptions { MaxDepth = 5, AllowDuplicateProperties = false });
            var value = json.RootElement;
            if (value.ValueKind != JsonValueKind.Object || value.GetPropertyCount() != 5 ||
                !value.TryGetProperty("format", out var format) || !format.ValueEquals("TD27-KitVersion/1") ||
                !value.TryGetProperty("time", out var time) || !time.TryGetInt64(out long ms) || ms is < 0 or > 8640000000000000 ||
                !value.TryGetProperty("name", out var label) || label.GetString() is not { Length: <= 72 } name || name.Any(char.IsControl) ||
                !value.TryGetProperty("reason", out var why) || why.GetString() is not string reason ||
                reason is not ("manual" or "edit" or "copy" or "compare" or "reset" or "load" or "project" or "restore") ||
                (reason == "manual" ? string.IsNullOrWhiteSpace(name) : name.Length != 0) ||
                !value.TryGetProperty("kit", out var kit) || PreviewStore.Validate(Utf8.GetBytes(kit.GetRawText()), moduleOnly: false) != slot)
                throw new InvalidDataException("Invalid kit version.");

            // Same 12 single-byte characters as textAt(kit.c) in the editor.
            string address = ((4 << 21) + slot * 32768).ToString(System.Globalization.CultureInfo.InvariantCulture);
            var common = kit.GetProperty("blocks").GetProperty(address);
            var title = new string(common.EnumerateArray().Take(12).Select(ch => (char)ch.GetByte())
                .Select(ch => char.IsControl(ch) ? ' ' : ch).ToArray()).Trim();
            return new(Revision(bytes), ms, name, reason, title);
        }
        catch (Exception ex) when (ex is JsonException or InvalidOperationException)
        {
            throw new InvalidDataException("Invalid kit version JSON.", ex);
        }
    }

    static VersionEntry OpenVersion(int slot, string path, out byte[] bytes)
    {
        bytes = ReadLocal(path, out _);
        var entry = ParseVersion(slot, bytes);
        if (Path.GetFileName(path) != VersionName(slot, entry.revision))
            throw new InvalidDataException("The saved kit version has changed.");
        return entry;
    }

    public VersionEntry[] Versions(int slot, out int skipped)
    {
        string prefix = VersionPrefix(slot);
        skipped = 0;
        var dir = StorageFolder(VersionFolder, create: false);
        if (dir == null) return [];
        var result = new List<VersionEntry>();
        foreach (string path in Directory.EnumerateFiles(dir, prefix + "*" + VersionExtension))
        {
            try { result.Add(OpenVersion(slot, path, out _)); }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or InvalidDataException or ArgumentException)
            {
                skipped++;
            }
        }
        return result.OrderByDescending(row => row.time).ThenBy(row => row.revision, StringComparer.Ordinal).ToArray();
    }

    public string ReadVersion(int slot, string revision)
    {
        string file = VersionName(slot, revision);
        var dir = StorageFolder(VersionFolder, create: false) ?? throw new FileNotFoundException("Missing kit version.");
        OpenVersion(slot, Path.Combine(dir, file), out var bytes);
        return Utf8.GetString(bytes);
    }

    public VersionEntry SaveVersion(int slot, string json)
    {
        if (string.IsNullOrEmpty(json) || json.Length > MaxBytes) throw new InvalidDataException("Invalid kit version size.");
        var bytes = Utf8.GetBytes(json);
        var entry = ParseVersion(slot, bytes);
        string file = VersionName(slot, entry.revision);
        string dir = StorageFolder(VersionFolder, create: true)!;
        string path = Path.Combine(dir, file);
        // A retry or another PC publishing the same bytes is a no-op.
        // Never replace a different or unavailable file with the same name.
        if (!File.Exists(path))
        {
            string temp = Path.Combine(dir, ".td27-" + Guid.NewGuid().ToString("N") + ".part");
            var stream = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None);
            try
            {
                using (stream)
                {
                    stream.Write(bytes);
                    stream.Flush(true);
                }
                try { File.Move(temp, path, overwrite: false); return entry; }
                catch (IOException) when (File.Exists(path)) { }
            }
            finally { File.Delete(temp); }
        }
        if (!ReadLocal(path, out _).AsSpan().SequenceEqual(bytes))
            throw new InvalidDataException("The saved kit version has changed.");
        return entry;
    }

    public Entry[] List(out int skipped) => Scan(["kit", "layout", "slot", "setlist"], out skipped);
    public Entry[] SetLists(out int skipped) => Scan(["setlist"], out skipped);

    // Kit changes only need the small binding files, never all kits or plug-in binaries.
    public Entry[] Slots(out int skipped) => Scan(["slot"], out skipped);

    // The slot file name is canonical. A live switch should never enumerate
    // every other slot in a potentially cloud-backed folder.
    public Entry? Slot(string name)
    {
        ValidateDocumentName("slot", name);
        var dir = Subfolder("slot", create: false);
        if (dir == null) return null;
        try { return Open("slot", Path.Combine(dir, name + Kind("slot").extension)).Info; }
        catch (FileNotFoundException) { return null; }
    }

    Entry[] Scan(string[] kinds, out int skipped)
    {
        skipped = 0;
        var entries = new List<Entry>();
        foreach (string kind in kinds)
        {
            string? dir = Subfolder(kind, create: false);
            if (dir == null) continue;
            string extension = Kind(kind).extension;
            var names = new HashSet<string>();
            foreach (string path in Directory.EnumerateFiles(dir))
            {
                if (!path.EndsWith(extension, StringComparison.OrdinalIgnoreCase)) continue;
                try
                {
                    var item = Open(kind, path).Info;
                    if (names.Add(NameKey(item.name))) entries.Add(item);
                    else skipped++;
                }
                catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or InvalidDataException or ArgumentException)
                {
                    skipped++;
                }
            }
        }
        return entries.OrderByDescending(x => x.updated).ThenBy(x => x.kind, StringComparer.Ordinal)
            .ThenBy(x => x.name, StringComparer.OrdinalIgnoreCase).ToArray();
    }

    Document Current(string kind, string name, string revision)
    {
        ValidateDocumentName(kind, name);
        var dir = Subfolder(kind, create: false);
        if (dir == null || string.IsNullOrEmpty(revision)) throw new StudioConflictException();
        string filename = name + Kind(kind).extension;
        string path = kind == "slot" ? Path.Combine(dir, filename) :
            Find(dir, filename) ?? throw new StudioConflictException();
        try { return Open(kind, path, revision); }
        catch (FileNotFoundException) { throw new StudioConflictException(); }
    }

    public string Read(string kind, string name, string revision) => Utf8.GetString(Current(kind, name, revision).Bytes);

    // The renderer can only supply plain layouts, kits or set lists. Preset references
    // come from native captures or revision-checked documents on disk.
    static byte[] Plain(string kind, string name, string revision, string json)
    {
        ArgumentNullException.ThrowIfNull(revision);
        ValidateName(name);
        _ = Kind(kind);
        if (kind == "slot") throw new InvalidDataException("Kit presets require native capture.");
        if (string.IsNullOrEmpty(json) || json.Length > MaxBytes) throw new InvalidDataException("Invalid document size.");
        var bytes = Utf8.GetBytes(json);
        if (Validate(kind, name, bytes) != null)
            throw new InvalidDataException("A plain layout is required for saving.");
        return bytes;
    }

    static byte[] Attach(byte[] plain, SharedInstrument instrument)
    {
        using var json = JsonDocument.Parse(plain);
        var bytes = JsonSerializer.SerializeToUtf8Bytes(new
        {
            format = "TD27-Layout/2", layout = json.RootElement.GetProperty("layout"), instrument
        });
        if (bytes.Length > MaxBytes) throw new InvalidDataException("Invalid document size.");
        return bytes;
    }

    string PresetPath(SharedInstrument instrument, bool create)
    {
        var dir = StorageFolder("Instruments", create) ?? throw new FileNotFoundException("Missing VST3 preset folder.");
        return Path.Combine(dir, instrument.digest + ".vstpreset");
    }

    internal PortablePreset Verified(SharedInstrument instrument) =>
        new(PresetPath(instrument, create: false), instrument.name, instrument);

    public Entry Save(string kind, string name, string revision, string json) =>
        Write(kind, name, revision, Plain(kind, name, revision, json), null);

    public Entry SaveWithInstrument(string name, string revision, string json, string pluginName, string presetPath)
    {
        var bytes = Plain("layout", name, revision, json);
        using var preset = new PortablePreset(presetPath, pluginName);
        return WritePreset("layout", name, revision, Attach(bytes, preset.Instrument), preset);
    }

    public Entry SaveSlot(string name, string revision, string pluginName, string presetPath)
    {
        ArgumentNullException.ThrowIfNull(revision);
        ValidateDocumentName("slot", name);
        using var preset = new PortablePreset(presetPath, pluginName);
        var bytes = JsonSerializer.SerializeToUtf8Bytes(new
        {
            format = "TD27-KitPreset/1", slot = name, instrument = preset.Instrument
        });
        return WritePreset("slot", name, revision, bytes, preset);
    }

    Entry WritePreset(string kind, string name, string revision, byte[] bytes, PortablePreset preset) =>
        Write(kind, name, revision, bytes, null, preset.Instrument,
            () => preset.CopyTo(PresetPath(preset.Instrument, create: true), shared: true));

    public bool RemoveSlot(string name, string revision)
    {
        ValidateDocumentName("slot", name);
        var dir = Subfolder("slot", create: false);
        if (dir == null || string.IsNullOrEmpty(revision)) throw new StudioConflictException();
        string filename = name + Kind("slot").extension;
        using var reservation = Reserve(dir, filename);
        string path = Find(dir, filename) ?? throw new StudioConflictException();
        _ = Open("slot", path, revision);
        // Other slots and layouts may still reference the same preset.
        File.Delete(path);
        return true;
    }

    public Entry SaveKeepingInstrument(string name, string revision, string json)
    {
        var bytes = Plain("layout", name, revision, json);
        var instrument = revision == "" ? null : Current("layout", name, revision).Info.instrument;
        if (instrument != null) bytes = Attach(bytes, instrument);
        return Write("layout", name, revision, bytes, null, instrument);
    }

    public SharedInstrument StageInstrument(string name, string revision, string destinationPath, string kind = "layout")
    {
        if (kind is not ("layout" or "slot")) throw new InvalidDataException("No preset for this document kind.");
        var instrument = Current(kind, name, revision).Info.instrument ??
            throw new InvalidDataException("This document has no instrument.");
        using var preset = Verified(instrument);
        preset.CopyTo(destinationPath, shared: false);
        return instrument;
    }

    // Serialize revision checks and publication across editor processes on a
    // shared disk. The temporary lock is removed by Windows when the handle closes.
    static FileStream Reserve(string dir, string filename)
    {
        string token = Revision(Utf8.GetBytes(NameKey(filename)));
        string path = Path.Combine(dir, ".td27-" + token + ".lock");
        try { return new(path, FileMode.CreateNew, FileAccess.Write, FileShare.None, 1, FileOptions.DeleteOnClose); }
        catch (IOException e) when ((e.HResult & 0xFFFF) is 32 or 33 or 80 or 183) { throw new StudioConflictException(); }
    }

    Entry Write(string kind, string name, string revision, byte[] bytes, DateTime? modified,
        SharedInstrument? instrument = null, Action? publishPreset = null)
    {
        string dir = Subfolder(kind, create: true)!;
        string filename = name + Kind(kind).extension;
        string temp = Path.Combine(dir, ".td27-" + Guid.NewGuid().ToString("N") + ".part");
        try
        {
            using (var file = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            {
                file.Write(bytes);
                file.Flush(true);
            }
            if (modified.HasValue) File.SetLastWriteTimeUtc(temp, modified.Value);
            long updated = new DateTimeOffset(File.GetLastWriteTimeUtc(temp)).ToUnixTimeMilliseconds();
            using var reservation = Reserve(dir, filename);
            string? existing = Find(dir, filename);
            if (existing == null)
            {
                if (revision != "") throw new StudioConflictException();
            }
            else
            {
                if (revision == "") throw new StudioConflictException();
                _ = Open(kind, existing, revision);
            }
            string path = existing ?? Path.Combine(dir, filename);
            // Validate the target before publishing a preset. Publish JSON last,
            // so an interrupted copy cannot create a dangling reference.
            publishPreset?.Invoke();
            // A sync provider may have replaced the target during a large copy.
            if (publishPreset != null && existing != null) _ = Open(kind, existing, revision);
            File.Move(temp, path, overwrite: existing != null);
            return new(kind, Path.GetFileNameWithoutExtension(path), Revision(bytes), updated, instrument);
        }
        finally { File.Delete(temp); }
    }

    public int CopyMissingFrom(StudioStore source)
    {
        ArgumentNullException.ThrowIfNull(source);
        _ = location.CheckedRoot(create: false);
        if (string.Equals(Folder, source.Folder, StringComparison.OrdinalIgnoreCase)) return 0;
        int count = 0;
        foreach (var entry in source.List(out _))
        {
            var doc = source.Current(entry.kind, entry.name, entry.revision);
            try
            {
                Write(entry.kind, entry.name, "", doc.Bytes, doc.Modified, entry.instrument, () =>
                {
                    if (entry.instrument == null) return;
                    using var preset = source.Verified(entry.instrument);
                    preset.CopyTo(PresetPath(entry.instrument, create: true), shared: true);
                });
                ++count;
            }
            catch (StudioConflictException) { } // Existing destination wins, even after an interrupted copy.
        }
        return count;
    }
}
