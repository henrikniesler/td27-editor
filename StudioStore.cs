using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

internal sealed class StudioConflictException() : IOException(
    "This name already exists or the file changed. Refresh the library and try again.");

// Portable editor documents only. The renderer identifies files by kind, name
// and content revision. No path, plug-in state or audio is stored in the JSON.
internal sealed class StudioStore(string root, bool isDefault)
{
    public sealed record Entry(string kind, string name, string revision, long updated);
    sealed record Document(Entry Info, byte[] Bytes, DateTime Modified);
    readonly PreviewStore location = new(root, allowHardLinks: isDefault);
    static readonly UTF8Encoding Utf8 = new(false, true);
    const int MaxBytes = 128 * 1024;
    public string Folder => location.Folder;

    static (string folder, string extension) Kind(string kind) => kind switch
    {
        "kit" => ("Kits", ".td27kit"),
        "layout" => ("Layouts", ".td27layout"),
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

    static bool PortableLayout(JsonElement data)
    {
        if (data.ValueKind != JsonValueKind.Object || !Count(data, "nt", out int toms) ||
            !Count(data, "nc", out int cymbals) || !data.TryGetProperty("rows", out var rows) ||
            rows.ValueKind != JsonValueKind.Array || rows.GetArrayLength() != toms + cymbals) return false;
        foreach (var row in rows.EnumerateArray())
        {
            if (row.ValueKind != JsonValueKind.Object ||
                !row.TryGetProperty("name", out var name) || name.ValueKind != JsonValueKind.String ||
                name.GetString() is not { Length: > 0 and <= 12 } ||
                !row.TryGetProperty("z", out var zone) || zone.ValueKind != JsonValueKind.Number ||
                !zone.TryGetInt32(out int z) || z is < 0 or > 23 ||
                row.EnumerateObject().Any(p => p.Name is not ("name" or "z" or "pos")) ||
                (row.TryGetProperty("pos", out var position) && !Point(position))) return false;
        }
        return data.EnumerateObject().All(p => p.Name switch
        {
            "nt" or "nc" or "rows" => true,
            "left" or "graphite" => p.Value.ValueKind is JsonValueKind.True or JsonValueKind.False,
            "fixed" => p.Value.ValueKind == JsonValueKind.Object &&
                p.Value.EnumerateObject().All(f => f.Name is "0" or "1" or "9" && Point(f.Value)),
            "splits" => p.Value.ValueKind == JsonValueKind.Array && p.Value.EnumerateArray().All(n =>
                n.ValueKind == JsonValueKind.Number && n.TryGetInt32(out int z) && z is >= 0 and <= 23),
            _ => false
        });
    }

    static void Validate(string kind, byte[] bytes)
    {
        if (bytes.Length is < 1 or > MaxBytes) throw new InvalidDataException("Invalid document size.");
        if (kind == "kit")
        {
            PreviewStore.Validate(bytes, moduleOnly: false);
            return;
        }
        try
        {
            using var json = JsonDocument.Parse(bytes, new JsonDocumentOptions { MaxDepth = 8, AllowDuplicateProperties = false });
            var value = json.RootElement;
            if (value.ValueKind != JsonValueKind.Object || value.GetPropertyCount() != 2 ||
                !value.TryGetProperty("format", out var format) || format.ValueKind != JsonValueKind.String ||
                !format.ValueEquals("TD27-Layout/1") || !value.TryGetProperty("layout", out var layout) || !PortableLayout(layout))
                throw new InvalidDataException("Invalid portable TD-27 layout.");
        }
        catch (JsonException ex) { throw new InvalidDataException("Invalid TD-27 layout JSON.", ex); }
    }

    string? Subfolder(string kind, bool create)
    {
        var (folder, _) = Kind(kind);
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

    static Document Open(string kind, string path, string? expected = null)
    {
        string name = Path.GetFileNameWithoutExtension(path);
        ValidateName(name);
        PreviewStore.CheckLocal(path);
        using var stream = File.Open(path, FileMode.Open, FileAccess.Read, FileShare.Read | FileShare.Delete);
        if (stream.Length is < 1 or > MaxBytes) throw new InvalidDataException("Invalid document size.");
        byte[] bytes = new byte[stream.Length];
        stream.ReadExactly(bytes);
        string revision = Revision(bytes);
        if (expected != null && revision != expected) throw new StudioConflictException();
        try { Validate(kind, bytes); }
        catch (InvalidOperationException ex) { throw new InvalidDataException("Invalid document text.", ex); }
        DateTime stamp = File.GetLastWriteTimeUtc(stream.SafeFileHandle);
        return new(new(kind, name, revision, new DateTimeOffset(stamp).ToUnixTimeMilliseconds()), bytes, stamp);
    }

    public Entry[] List(out int skipped)
    {
        skipped = 0;
        var entries = new List<Entry>();
        foreach (string kind in new[] { "kit", "layout" })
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
        ValidateName(name);
        var dir = Subfolder(kind, create: false);
        if (dir == null || string.IsNullOrEmpty(revision)) throw new StudioConflictException();
        var path = Find(dir, name + Kind(kind).extension) ?? throw new StudioConflictException();
        return Open(kind, path, revision);
    }

    public string Read(string kind, string name, string revision) => Utf8.GetString(Current(kind, name, revision).Bytes);

    public Entry Save(string kind, string name, string revision, string json)
    {
        ArgumentNullException.ThrowIfNull(revision);
        ValidateName(name);
        _ = Kind(kind);
        if (string.IsNullOrEmpty(json) || json.Length > MaxBytes) throw new InvalidDataException("Invalid document size.");
        var bytes = Utf8.GetBytes(json);
        Validate(kind, bytes);
        return Write(kind, name, revision, bytes, null);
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

    Entry Write(string kind, string name, string revision, byte[] bytes, DateTime? modified)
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
            File.Move(temp, path, overwrite: existing != null);
            return new(kind, Path.GetFileNameWithoutExtension(path), Revision(bytes), updated);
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
                Write(entry.kind, entry.name, "", doc.Bytes, doc.Modified);
                ++count;
            }
            catch (StudioConflictException) { } // Existing destination wins, even after an interrupted copy.
        }
        return count;
    }
}
