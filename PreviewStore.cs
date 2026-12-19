using System.Buffers.Binary;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

// Each exact module kit revision owns its recordings, separate from user samples.
internal sealed class PreviewStore(string root)
{
    internal static readonly int[] Velocities = [16, 32, 48, 64, 80, 96, 112, 127];
    const int Zones = 24, MaxSnapshot = 128 * 1024;
    [DllImport("kernel32.dll", EntryPoint = "CreateHardLinkW", CharSet = CharSet.Unicode, ExactSpelling = true)]
    static extern bool CreateHardLink(string link, string existing, nint security);
    static readonly Lock commit = new();
    public sealed record Source(string key, int zone, int mask, int? slot = null);
    sealed record Entry(string key, string snapshot, int[] masks, long updated, int[][] sizes);
    public string Folder => root;
    DriveInfo Volume => new(Path.GetPathRoot(root)!);
    public long Free => Volume.AvailableFreeSpace;

    // An estimate only. Carry still falls back to copying when a link fails.
    public bool HardLinks
    {
        get
        {
            try
            {
                var drive = Volume;
                return OperatingSystem.IsWindows() && drive.DriveType is DriveType.Fixed or DriveType.Removable &&
                    drive.DriveFormat.Equals("NTFS", StringComparison.OrdinalIgnoreCase);
            }
            catch (Exception ex) when (Unavailable(ex) || ex is ArgumentException) { return false; }
        }
    }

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

    static int Validate(byte[] bytes)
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
            return n;
        }
        catch (JsonException ex) { throw new InvalidDataException("Invalid kit snapshot.", ex); }
    }

    static void CheckLocal(string path)
    {
        if ((File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0)
            throw new InvalidDataException("Linked preview paths are not supported.");
    }

    static byte[] LoadSnapshot(string dir, string key) => LoadSnapshot(dir, key, out _);

    static byte[] LoadSnapshot(string dir, string key, out int slot)
    {
        CheckLocal(dir);
        string path = Path.Combine(dir, "kit.json");
        CheckLocal(path);
        using var s = File.OpenRead(path);
        if (s.Length is < 1 or > MaxSnapshot) throw new InvalidDataException("Invalid snapshot size.");
        var bytes = new byte[s.Length];
        s.ReadExactly(bytes);
        if (Key(bytes) != key) throw new InvalidDataException("Kit snapshot does not match the preview folder.");
        slot = Validate(bytes);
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
    static bool Complete(Stream s) => Complete(s, out _);

    static bool Complete(Stream s, out int size)
    {
        size = 0;
        long length = s.Length;
        Span<byte> h = stackalloc byte[44];
        if (length < 48 || length > 16L * 384000 * 4 + 44 || length % 4 != 0 ||
            s.ReadAtLeast(h, h.Length, false) != h.Length) return false;
        int rate = BinaryPrimitives.ReadInt32LittleEndian(h[24..]);
        bool valid = h[..4].SequenceEqual("RIFF"u8) && h[8..16].SequenceEqual("WAVEfmt "u8) &&
            BinaryPrimitives.ReadInt32LittleEndian(h[4..]) == length - 8 &&
            BinaryPrimitives.ReadInt32LittleEndian(h[16..]) == 16 &&
            BinaryPrimitives.ReadInt16LittleEndian(h[20..]) == 1 &&
            BinaryPrimitives.ReadInt16LittleEndian(h[22..]) == 2 &&
            rate is >= 8000 and <= 384000 &&
            BinaryPrimitives.ReadInt32LittleEndian(h[28..]) == rate * 4 &&
            BinaryPrimitives.ReadInt16LittleEndian(h[32..]) == 4 &&
            BinaryPrimitives.ReadInt16LittleEndian(h[34..]) == 16 &&
            h[36..40].SequenceEqual("data"u8) &&
            BinaryPrimitives.ReadInt32LittleEndian(h[40..]) == length - 44 &&
            length - 44 <= rate * 4 * 16;
        if (valid) size = (int)length;
        return valid;
    }

    public byte[] Read(string key, int zone, int velocity)
    {
        using var s = File.OpenRead(FileFor(key, zone, velocity));
        if (!Complete(s, out int size)) throw new InvalidDataException("Incomplete preview WAV");
        var data = new byte[size];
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
            // Replace the name, never write through a link shared by another revision.
            lock (commit) File.Move(tmp, path, replace);
        }
        finally { File.Delete(tmp); }
    }

    static bool Unavailable(Exception ex) => ex is IOException or UnauthorizedAccessException or InvalidDataException;

    // The editor compares sounds. A take always stays on its zone and velocity.
    // Legacy selections without an explicit source slot are local to the target slot.
    public int[] Reuse(string targetKey, IReadOnlyList<Source> sources)
    {
        ArgumentNullException.ThrowIfNull(sources);
        if (!ValidKey(targetKey)) throw new ArgumentException("Invalid target key.", nameof(targetKey));
        if (sources.Count > Zones * Velocities.Length) throw new ArgumentOutOfRangeException(nameof(sources));
        var requests = sources.ToArray();
        int[] requested = new int[Zones];
        foreach (var row in requests)
        {
            if (row == null || !ValidKey(row.key) || row.key == targetKey || row.zone is < 0 or >= Zones ||
                row.slot is < 0 or > 99 || row.mask is < 1 or > 255 || (requested[row.zone] & row.mask) != 0)
                throw new ArgumentException("Invalid or overlapping preview selections.", nameof(sources));
            requested[row.zone] |= row.mask;
        }

        string target = Path.Combine(root, targetKey);
        _ = LoadSnapshot(target, targetKey, out int slot);
        var transfers = new List<(string dir, Source row)>();
        foreach (var group in requests.GroupBy(row => row.key))
        {
            string dir = Path.Combine(root, group.Key);
            int priorSlot;
            try { _ = LoadSnapshot(dir, group.Key, out priorSlot); }
            catch (Exception ex) when (Unavailable(ex)) { continue; } // Revision vanished or was damaged.
            foreach (var row in group)
            {
                if (priorSlot != (row.slot ?? slot))
                    throw new ArgumentException("Preview does not match the selected source slot.", nameof(sources));
                transfers.Add((dir, row));
            }
        }

        // Validate the entire plan before the first write. A missing take can
        // still be recorded normally, as indicated by its absent mask bit.
        foreach (var (dir, row) in transfers)
            for (int bit = 0; bit < Velocities.Length; bit++)
                if ((row.mask & (1 << bit)) != 0)
                    Carry(WavePath(dir, row.zone, Velocities[bit]), WavePath(target, row.zone, Velocities[bit]));
        return Scan(target).masks;
    }

    void Carry(string source, string destination)
    {
        // Serialize the validity check and publication with Save, including
        // retries that arrive after a fresh take has already been published.
        lock (commit)
        {
            string tmp = destination + "." + Guid.NewGuid().ToString("N") + ".part";
            try
            {
                bool replace = File.Exists(destination);
                if (replace)
                {
                    CheckLocal(destination);
                    using var existing = File.OpenRead(destination);
                    if (Complete(existing)) return;
                }
                CheckLocal(source);
                using (var original = File.OpenRead(source))
                {
                    if (!Complete(original)) return;
                    if (!OperatingSystem.IsWindows() || !CreateHardLink(tmp, source, 0))
                    {
                        if (Free < original.Length + 128L * 1024 * 1024) return;
                        using var copy = new FileStream(tmp, FileMode.CreateNew, FileAccess.Write, FileShare.None);
                        original.Position = 0;
                        original.CopyTo(copy);
                        copy.Flush(true);
                    }
                }
                File.Move(tmp, destination, replace);
            }
            catch (Exception ex) when (Unavailable(ex)) { /* Missing or busy. Scan reports actual availability. */ }
            finally { if (File.Exists(tmp)) File.Delete(tmp); }
        }
    }

    static (int[] masks, long updated, int[][] sizes) Scan(string dir)
    {
        var updated = File.GetLastWriteTimeUtc(Path.Combine(dir, "kit.json"));
        int[] masks = new int[Zones];
        var sizes = new int[Zones][];
        var available = Directory.EnumerateFiles(dir, "*.wav").ToHashSet(StringComparer.OrdinalIgnoreCase);
        for (int zone = 0; zone < Zones; ++zone)
        {
            sizes[zone] = new int[Velocities.Length];
            for (int bit = 0; bit < Velocities.Length; ++bit)
            {
                var file = WavePath(dir, zone, Velocities[bit]);
                if (!available.Contains(file)) continue;
                try
                {
                    CheckLocal(file);
                    using var s = File.OpenRead(file);
                    if (!Complete(s, out int bytes)) continue;
                    sizes[zone][bit] = bytes;
                    masks[zone] |= 1 << bit;
                    var time = File.GetLastWriteTimeUtc(file);
                    if (time > updated) updated = time;
                }
                catch (Exception ex) when (Unavailable(ex)) { }
            }
        }
        return (masks, new DateTimeOffset(updated).ToUnixTimeMilliseconds(), sizes);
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
                var (masks, updated, sizes) = Scan(dir);
                items.Add(new(key, snapshot, masks, updated, sizes));
            }
            catch (Exception ex) when (Unavailable(ex)) { }
        }
        return items.OrderByDescending(x => x.updated).ThenBy(x => x.key, StringComparer.Ordinal).ToArray();
    }
}
