using System.Buffers.Binary;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Win32.SafeHandles;

internal sealed class CloudPreviewException() : IOException(
    "Cloud previews are online-only. Choose Always keep on this device and wait for sync.");

// Each exact module kit revision owns its recordings, separate from user samples.
internal sealed class PreviewStore
{
    readonly string root;
    readonly bool allowHardLinks;

    public PreviewStore(string root, bool allowHardLinks = true)
    {
        if (string.IsNullOrWhiteSpace(root) || !Path.IsPathFullyQualified(root))
            throw new ArgumentException("Choose an absolute preview folder.", nameof(root));
        this.root = Path.TrimEndingDirectorySeparator(Path.GetFullPath(root));
        if (this.root.StartsWith(@"\\?\") || this.root.StartsWith(@"\\.\") ||
            this.root[Path.GetPathRoot(this.root)!.Length..].Contains(':'))
            throw new ArgumentException("Choose a local folder or network share.", nameof(root));
        this.allowHardLinks = allowHardLinks;
    }

    internal static readonly int[] Velocities = [16, 32, 48, 64, 80, 96, 112, 127];
    const int Zones = 24, MaxSnapshot = 128 * 1024;
    [DllImport("kernel32.dll", EntryPoint = "CreateHardLinkW", CharSet = CharSet.Unicode, ExactSpelling = true)]
    static extern bool CreateHardLink(string link, string existing, nint security);
    [DllImport("kernel32.dll", EntryPoint = "GetDiskFreeSpaceExW", CharSet = CharSet.Unicode, ExactSpelling = true, SetLastError = true)]
    static extern bool FreeSpace(string path, out long available, nint total, nint totalFree);
    [DllImport("kernel32.dll", EntryPoint = "CreateFileW", CharSet = CharSet.Unicode, ExactSpelling = true, SetLastError = true)]
    static extern SafeFileHandle OpenMetadata(string path, uint access, FileShare share, nint security,
        FileMode mode, uint flags, nint template);
    [StructLayout(LayoutKind.Sequential)]
    struct AttributeTagInfo { public uint Attributes, Tag; }
    [DllImport("kernel32.dll", ExactSpelling = true, SetLastError = true)]
    static extern bool GetFileInformationByHandleEx(SafeFileHandle file, int infoClass, out AttributeTagInfo info, uint size);
    static readonly Lock commit = new();
    public sealed record Source(string key, int zone, int mask, int? slot = null);
    sealed record Entry(string key, string snapshot, int[] masks, long updated, int[][] sizes);
    public string Folder => root;
    public long Free
    {
        get
        {
            string path = CheckedRoot(create: false);
            if (!OperatingSystem.IsWindows()) return new DriveInfo(Path.GetPathRoot(path)!).AvailableFreeSpace;
            if (!Path.EndsInDirectorySeparator(path)) path += Path.DirectorySeparatorChar;
            if (!FreeSpace(NativePath(path), out long bytes, 0, 0)) throw StorageError();
            return bytes;
        }
    }

    // An estimate only. Carry still falls back to copying when a link fails.
    public bool HardLinks
    {
        get
        {
            try
            {
                if (!allowHardLinks || root.StartsWith(@"\\")) return false;
                var drive = new DriveInfo(Path.GetPathRoot(root)!);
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

    internal static int Validate(byte[] bytes, bool moduleOnly = true)
    {
        try
        {
            using var json = JsonDocument.Parse(bytes, new JsonDocumentOptions { MaxDepth = 4, AllowDuplicateProperties = false });
            var kit = json.RootElement;
            if (kit.ValueKind != JsonValueKind.Object || kit.GetPropertyCount() != 4 ||
                !kit.TryGetProperty("format", out var format) || format.ValueKind != JsonValueKind.String || !format.ValueEquals("TD27-Studio/1") ||
                !kit.TryGetProperty("source", out var source) || source.ValueKind != JsonValueKind.String ||
                !(source.ValueEquals("module") || (!moduleOnly && (source.ValueEquals("demo") || source.ValueEquals("file")))) ||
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

    static string NativePath(string path) => path.StartsWith(@"\\") ? @"\\?\UNC\" + path[2..] : @"\\?\" + path;
    static IOException StorageError() => new(new Win32Exception(Marshal.GetLastPInvokeError()).Message);

    // Read the tag on the object itself, without traversing a junction or symlink.
    static uint ReadTag(string path)
    {
        if (!OperatingSystem.IsWindows()) return 0;
        const uint openReparsePoint = 0x00200000, backupSemantics = 0x02000000;
        const int fileAttributeTagInfo = 9;
        using var file = OpenMetadata(NativePath(path), 0, FileShare.ReadWrite | FileShare.Delete,
            0, FileMode.Open, openReparsePoint | backupSemantics, 0);
        if (file.IsInvalid || !GetFileInformationByHandleEx(file, fileAttributeTagInfo, out var info, 8))
            throw StorageError();
        return info.Tag;
    }

    internal static void ValidateAttributes(FileAttributes attributes, uint tag)
    {
        // MS-FSCC IO_REPARSE_TAG_CLOUD and CLOUD_1 through CLOUD_F.
        bool reparse = (attributes & FileAttributes.ReparsePoint) != 0;
        if (reparse && (tag & 0xFFFF0FFFu) != 0x9000001Au)
            throw new InvalidDataException("Linked preview paths are not supported.");
        // An online-only file must not be mistaken for an absent take. Directory
        // flags can describe unrelated children of an otherwise local sync folder.
        // 0x40000 means extended attributes in GetFileAttributes. It only
        // means RECALL_ON_OPEN in certain directory enumeration records.
        const FileAttributes recallOnDataAccess = (FileAttributes)0x00400000;
        if ((attributes & FileAttributes.Directory) == 0 &&
            (attributes & (FileAttributes.Offline | recallOnDataAccess)) != 0)
            throw new CloudPreviewException();
    }

    internal static FileAttributes CheckLocal(string path)
    {
        var attributes = File.GetAttributes(path);
        ValidateAttributes(attributes, (attributes & FileAttributes.ReparsePoint) != 0 ? ReadTag(path) : 0);
        return attributes;
    }

    static bool ExistsLocal(string path)
    {
        try { CheckLocal(path); return true; }
        catch (FileNotFoundException) { return false; }
    }

    // Validate parents from the volume/share down before opening any children.
    // A disconnected custom folder must never silently become an empty library.
    internal string CheckedRoot(bool create)
    {
        string current = Path.GetPathRoot(root)!;
        foreach (var part in root[current.Length..].Split(Path.DirectorySeparatorChar, StringSplitOptions.RemoveEmptyEntries))
        {
            var next = Path.Combine(current, part);
            FileAttributes attributes;
            try { attributes = CheckLocal(next); }
            catch (FileNotFoundException)
            {
                if (!create)
                {
                    if (allowHardLinks) return current;
                    throw new DirectoryNotFoundException("The selected preview folder is unavailable.");
                }
                Directory.CreateDirectory(next);
                attributes = CheckLocal(next);
            }
            if ((attributes & FileAttributes.Directory) == 0)
                throw new DirectoryNotFoundException("The preview path is not a folder.");
            current = next;
        }
        return current;
    }

    public void EnsureFolder(bool create = false) => CheckedRoot(create || allowHardLinks);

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

    public string Register(string snapshot) => Register(snapshot, null);

    string Register(string snapshot, DateTime? modified)
    {
        if (string.IsNullOrEmpty(snapshot) || Encoding.UTF8.GetByteCount(snapshot) > MaxSnapshot)
            throw new InvalidDataException("Invalid snapshot size.");
        var bytes = Encoding.UTF8.GetBytes(snapshot);
        Validate(bytes);
        string key = Key(bytes), dir = Path.Combine(root, key);
        EnsureFolder();
        Directory.CreateDirectory(dir);
        CheckLocal(dir);
        string path = Path.Combine(dir, "kit.json");
        if (!ExistsLocal(path))
        {
            try { WriteAtomic(path, stream => stream.Write(bytes), replace: false, modified); }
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
        _ = CheckedRoot(create: false);
        string dir = Path.Combine(root, key);
        _ = LoadSnapshot(dir, key);
        string path = WavePath(dir, zone, velocity);
        _ = ExistsLocal(path);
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
        WriteAtomic(path, stream => stream.Write(bytes), replace: true);
    }

    static void WriteAtomic(string path, Action<Stream> write, bool replace, DateTime? modified = null)
    {
        var tmp = path + "." + Guid.NewGuid().ToString("N") + ".part";
        try
        {
            using (var f = new FileStream(tmp, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            {
                write(f);
                f.Flush(true);
            }
            if (modified.HasValue) File.SetLastWriteTimeUtc(tmp, modified.Value);
            // Replace the name, never write through a link shared by another revision.
            lock (commit) File.Move(tmp, path, replace);
        }
        finally { File.Delete(tmp); }
    }

    static bool Unavailable(Exception ex) => ex is not CloudPreviewException &&
        ex is IOException or UnauthorizedAccessException or InvalidDataException;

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

        _ = CheckedRoot(create: false);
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
                bool replace = ExistsLocal(destination);
                if (replace)
                {
                    using var existing = File.OpenRead(destination);
                    if (Complete(existing)) return;
                }
                CheckLocal(source);
                using (var original = File.OpenRead(source))
                {
                    if (!Complete(original)) return;
                    if (!allowHardLinks || !OperatingSystem.IsWindows() || !CreateHardLink(tmp, source, 0))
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

    // Enumerate only the expected names directly inside a validated kit folder.
    static IEnumerable<(string file, int zone, int bit)> Takes(string dir)
    {
        var available = Directory.EnumerateFiles(dir, "*.wav").ToHashSet(StringComparer.OrdinalIgnoreCase);
        for (int zone = 0; zone < Zones; ++zone)
            for (int bit = 0; bit < Velocities.Length; ++bit)
            {
                var file = WavePath(dir, zone, Velocities[bit]);
                if (available.Contains(file)) yield return (file, zone, bit);
            }
    }

    // Publish individual verified files without deleting the old library.
    // Rerunning after interruption skips every existing destination file.
    public int CopyMissingFrom(PreviewStore source)
    {
        ArgumentNullException.ThrowIfNull(source);
        if (source.CheckedRoot(create: false) != source.root) return 0;
        EnsureFolder();
        if (string.Equals(root, source.root, StringComparison.OrdinalIgnoreCase)) return 0;

        int copied = 0;
        foreach (var dir in Directory.EnumerateDirectories(source.root))
        {
            string key = Path.GetFileName(dir);
            if (!ValidKey(key)) continue;
            string snapshot;
            try { snapshot = Encoding.UTF8.GetString(LoadSnapshot(dir, key)); }
            catch (Exception ex) when (ex is FileNotFoundException or InvalidDataException) { continue; }

            bool registered = false;
            foreach (var (file, zone, bit) in Takes(dir))
            {
                try { CheckLocal(file); }
                catch (InvalidDataException) { continue; } // Never follow a redirected take.
                using var original = File.OpenRead(file);
                if (!Complete(original, out int bytes)) continue;
                if (!registered)
                {
                    var modified = File.GetLastWriteTimeUtc(Path.Combine(dir, "kit.json"));
                    if (Register(snapshot, modified) != key) throw new InvalidDataException("Unexpected kit identity.");
                    registered = true;
                }
                string destination = WavePath(Path.Combine(root, key), zone, Velocities[bit]);
                if (ExistsLocal(destination)) continue;
                if (Free < bytes + 128L * 1024 * 1024) throw new IOException("Disk full");
                original.Position = 0;
                WriteAtomic(destination, output =>
                {
                    original.CopyTo(output);
                    if (output.Length != bytes) throw new IOException("Incomplete preview copy.");
                }, replace: false, File.GetLastWriteTimeUtc(file));
                copied++;
            }
        }
        return copied;
    }

    static (int[] masks, long updated, int[][] sizes) Scan(string dir)
    {
        var updated = File.GetLastWriteTimeUtc(Path.Combine(dir, "kit.json"));
        int[] masks = new int[Zones];
        var sizes = new int[Zones][];
        for (int zone = 0; zone < Zones; ++zone)
            sizes[zone] = new int[Velocities.Length];
        foreach (var (file, zone, bit) in Takes(dir))
        {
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
            catch (Exception ex) when (ex is FileNotFoundException or InvalidDataException) { }
        }
        return (masks, new DateTimeOffset(updated).ToUnixTimeMilliseconds(), sizes);
    }

    public object[] Catalog()
    {
        if (CheckedRoot(create: false) != root) return [];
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
            catch (Exception ex) when (ex is FileNotFoundException or InvalidDataException) { }
        }
        return items.OrderByDescending(x => x.updated).ThenBy(x => x.key, StringComparer.Ordinal).ToArray();
    }
}
