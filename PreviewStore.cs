using System.Buffers.Binary;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

// Each exact module kit revision owns its recordings, separate from user samples.
internal sealed class PreviewStore(string root)
{
    internal static readonly int[] Velocities = [16, 32, 48, 64, 80, 96, 112, 127];
    const int Zones = 24, MaxSnapshot = 128 * 1024;
    sealed record Entry(string key, string snapshot, int[] masks, long updated);
    public string Folder => root;
    public long Free => new DriveInfo(Path.GetPathRoot(root)!).AvailableFreeSpace;

    static string Key(byte[] bytes) => Convert.ToHexStringLower(SHA256.HashData(bytes));
    static bool ValidKey(string key) => key is { Length: 64 } && key.All(c => c is >= '0' and <= '9' or >= 'a' and <= 'f');

    // Same kit pages and sizes as ui/engine.js and ui/params.js. Validate the
    // archive structure here. The editor checks parameter meanings when loading.
    static int PageSize(int page) => page switch
    {
        0 => 52, 1 => 164, 3 => 23, 4 => 19, 16 or 18 or 20 => 134,
        >= 32 and <= 55 => 46,
        >= 64 and <= 87 or >= 96 and <= 119 => 27,
        >= 128 and <= 151 or >= 160 and <= 183 => 33,
        >= 192 and <= 203 => 11,
        224 => 86, 240 => 83, _ => -1
    };

    static void Validate(byte[] bytes)
    {
        try
        {
            using var json = JsonDocument.Parse(bytes, new JsonDocumentOptions { MaxDepth = 4, AllowDuplicateProperties = false });
            var kit = json.RootElement;
            if (kit.ValueKind != JsonValueKind.Object || kit.GetPropertyCount() != 4 ||
                !kit.TryGetProperty("format", out var format) || format.ValueKind != JsonValueKind.String || !format.ValueEquals("TD27-Studio/1") ||
                !kit.TryGetProperty("source", out var source) || source.ValueKind != JsonValueKind.String || !source.ValueEquals("module") ||
                !kit.TryGetProperty("slot", out var slot) || slot.ValueKind != JsonValueKind.Number || !slot.TryGetInt32(out int n) || n is < 0 or > 99 ||
                !kit.TryGetProperty("blocks", out var blocks) || blocks.ValueKind != JsonValueKind.Object || blocks.GetPropertyCount() != 141)
                throw new InvalidDataException("A complete TD-27 module kit is required.");
            int first = (4 << 21) + n * 32768;
            foreach (var block in blocks.EnumerateObject())
            {
                if (!int.TryParse(block.Name, out int address) || address < first || address.ToString() != block.Name ||
                    (address - first) % 128 != 0 || block.Value.ValueKind != JsonValueKind.Array ||
                    block.Value.GetArrayLength() != PageSize((address - first) / 128))
                    throw new InvalidDataException("Invalid kit block.");
                foreach (var value in block.Value.EnumerateArray())
                    if (value.ValueKind != JsonValueKind.Number || !value.TryGetByte(out byte b) || b >= 128)
                        throw new InvalidDataException("Invalid MIDI data in kit.");
            }
        }
        catch (JsonException ex) { throw new InvalidDataException("Invalid kit snapshot.", ex); }
    }

    static void CheckLocal(string path)
    {
        if ((File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0)
            throw new InvalidDataException("Linked preview paths are not supported.");
    }

    static byte[] LoadSnapshot(string dir, string key)
    {
        CheckLocal(dir);
        string path = Path.Combine(dir, "kit.json");
        CheckLocal(path);
        using var s = File.OpenRead(path);
        if (s.Length is < 1 or > MaxSnapshot) throw new InvalidDataException("Invalid snapshot size.");
        var bytes = new byte[s.Length];
        s.ReadExactly(bytes);
        if (Key(bytes) != key) throw new InvalidDataException("Kit snapshot does not match the preview folder.");
        Validate(bytes);
        return bytes;
    }

    public string Register(string snapshot)
    {
        if (string.IsNullOrEmpty(snapshot) || Encoding.UTF8.GetByteCount(snapshot) > MaxSnapshot)
            throw new InvalidDataException("Invalid snapshot size.");
        var bytes = Encoding.UTF8.GetBytes(snapshot);
        Validate(bytes);
        string key = Key(bytes), dir = Path.Combine(root, key);
        Directory.CreateDirectory(dir);
        CheckLocal(dir);
        string path = Path.Combine(dir, "kit.json");
        if (!File.Exists(path))
        {
            try { WriteAtomic(path, bytes, replace: false); }
            catch (IOException) when (File.Exists(path)) { } // Another registration won the race.
        }
        if (!LoadSnapshot(dir, key).AsSpan().SequenceEqual(bytes))
            throw new InvalidDataException("The saved kit has changed.");
        return key;
    }

    static string WavePath(string dir, int zone, int velocity) => Path.Combine(dir, $"{zone:D2}-{velocity:D3}.wav");

    public string FileFor(string key, int zone, int velocity)
    {
        if (!ValidKey(key)) throw new ArgumentException("Invalid kit key.", nameof(key));
        if (zone is < 0 or >= Zones) throw new ArgumentOutOfRangeException(nameof(zone));
        if (Array.IndexOf(Velocities, velocity) < 0) throw new ArgumentOutOfRangeException(nameof(velocity));
        string dir = Path.Combine(root, key);
        _ = LoadSnapshot(dir, key);
        string path = WavePath(dir, zone, velocity);
        if (File.Exists(path)) CheckLocal(path);
        return path;
    }

    // Only canonical stereo PCM files written by this editor are accepted.
    static bool Complete(Stream s)
    {
        Span<byte> h = stackalloc byte[44];
        if (s.Length < 48 || s.Length > 16L * 384000 * 4 + 44 || s.Length % 4 != 0 ||
            s.ReadAtLeast(h, h.Length, false) != h.Length) return false;
        int rate = BinaryPrimitives.ReadInt32LittleEndian(h[24..]);
        return h[..4].SequenceEqual("RIFF"u8) && h[8..16].SequenceEqual("WAVEfmt "u8) &&
            BinaryPrimitives.ReadInt32LittleEndian(h[4..]) == s.Length - 8 &&
            BinaryPrimitives.ReadInt32LittleEndian(h[16..]) == 16 &&
            BinaryPrimitives.ReadInt16LittleEndian(h[20..]) == 1 &&
            BinaryPrimitives.ReadInt16LittleEndian(h[22..]) == 2 &&
            rate is >= 8000 and <= 384000 &&
            BinaryPrimitives.ReadInt32LittleEndian(h[28..]) == rate * 4 &&
            BinaryPrimitives.ReadInt16LittleEndian(h[32..]) == 4 &&
            BinaryPrimitives.ReadInt16LittleEndian(h[34..]) == 16 &&
            h[36..40].SequenceEqual("data"u8) &&
            BinaryPrimitives.ReadInt32LittleEndian(h[40..]) == s.Length - 44 &&
            s.Length - 44 <= rate * 4 * 16;
    }

    public byte[] Read(string key, int zone, int velocity)
    {
        using var s = File.OpenRead(FileFor(key, zone, velocity));
        if (!Complete(s)) throw new InvalidDataException("Incomplete preview WAV");
        var data = new byte[s.Length];
        s.Position = 0;
        s.ReadExactly(data);
        return data;
    }

    public void Save(string key, int zone, int velocity, byte[] bytes)
    {
        var path = FileFor(key, zone, velocity);
        if (!Complete(new MemoryStream(bytes, false))) throw new InvalidDataException("Invalid preview WAV");
        if (Free < bytes.Length + 128L * 1024 * 1024) throw new IOException("Disk full");
        WriteAtomic(path, bytes, replace: true);
    }

    static void WriteAtomic(string path, byte[] bytes, bool replace)
    {
        var tmp = path + "." + Guid.NewGuid().ToString("N") + ".part";
        try
        {
            using (var f = new FileStream(tmp, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            {
                f.Write(bytes);
                f.Flush(true);
            }
            File.Move(tmp, path, replace);
        }
        finally { File.Delete(tmp); }
    }

    public object[] Catalog()
    {
        if (!Directory.Exists(root)) return [];
        var items = new List<Entry>();
        foreach (var dir in Directory.EnumerateDirectories(root))
        {
            string key = Path.GetFileName(dir);
            if (!ValidKey(key)) continue;
            try
            {
                string snapshot = Encoding.UTF8.GetString(LoadSnapshot(dir, key));
                var updated = File.GetLastWriteTimeUtc(Path.Combine(dir, "kit.json"));
                int[] masks = new int[Zones];
                var available = Directory.EnumerateFiles(dir, "*.wav").ToHashSet(StringComparer.OrdinalIgnoreCase);
                for (int zone = 0; zone < Zones; ++zone)
                    for (int bit = 0; bit < Velocities.Length; ++bit)
                    {
                        var file = WavePath(dir, zone, Velocities[bit]);
                        if (!available.Contains(file)) continue;
                        try
                        {
                            CheckLocal(file);
                            using var s = File.OpenRead(file);
                            if (!Complete(s)) continue;
                            masks[zone] |= 1 << bit;
                            var time = File.GetLastWriteTimeUtc(file);
                            if (time > updated) updated = time;
                        }
                        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or InvalidDataException) { }
                    }
                items.Add(new(key, snapshot, masks, new DateTimeOffset(updated).ToUnixTimeMilliseconds()));
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or InvalidDataException) { }
        }
        return items.OrderByDescending(x => x.updated).ThenBy(x => x.key, StringComparer.Ordinal).ToArray();
    }
}
