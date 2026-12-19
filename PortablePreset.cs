using System.Buffers.Binary;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

internal sealed record SharedInstrument(string name, string classId, string digest)
{
    internal static SharedInstrument Parse(JsonElement data)
    {
        if (data.ValueKind != JsonValueKind.Object || data.GetPropertyCount() != 3 ||
            !data.TryGetProperty("name", out var n) || n.ValueKind != JsonValueKind.String ||
            !data.TryGetProperty("classId", out var id) || id.ValueKind != JsonValueKind.String ||
            !data.TryGetProperty("digest", out var hash) || hash.ValueKind != JsonValueKind.String)
            throw new InvalidDataException("Invalid instrument reference.");
        var result = new SharedInstrument(n.GetString()!, id.GetString()!.ToUpperInvariant(), hash.GetString()!);
        CheckName(result.name);
        if (!ValidId(result.classId) || result.digest.Length != 64 ||
            !result.digest.All(c => c is >= '0' and <= '9' or >= 'a' and <= 'f'))
            throw new InvalidDataException("Invalid instrument identity.");
        return result;
    }

    internal static bool ValidId(string id) =>
        id.Length == 32 && id.All(char.IsAsciiHexDigit) && id.Any(c => c != '0');

    internal static void CheckName(string name)
    {
        if (string.IsNullOrWhiteSpace(name) || name.Length > 128 || name is "." or ".." ||
            name.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0 || name.Any(char.IsControl) ||
            name.Any(c => c is >= '\u202A' and <= '\u202E' or >= '\u2066' and <= '\u2069'))
            throw new InvalidDataException("Expected a VST3 display name, without a path.");
    }
}

// Inspect the container only. Keep the verified file open for the entire copy.
// The plug-in's state is opaque and must only be interpreted by its host.
internal sealed class PortablePreset : IDisposable
{
    const int HeaderSize = 48, EntrySize = 20, MaxBytes = 128 * 1024 * 1024;
    readonly FileStream stream;
    public SharedInstrument Instrument { get; }

    internal PortablePreset(string path, string name, SharedInstrument? expected = null)
    {
        SharedInstrument.CheckName(name);
        stream = Open(path);
        try
        {
            Instrument = new(name, Inspect(stream), Digest(stream));
            if (expected != null && expected != Instrument)
                throw new InvalidDataException("Preset digest or VST3 class ID does not match the layout.");
        }
        catch
        {
            stream.Dispose();
            throw;
        }
    }

    public static string ReadClassId(string path)
    {
        using var file = Open(path);
        return Inspect(file);
    }

    static string DirectoryFor(string path)
    {
        if (string.IsNullOrWhiteSpace(path) || !Path.IsPathFullyQualified(path) ||
            !path.EndsWith(".vstpreset", StringComparison.OrdinalIgnoreCase))
            throw new InvalidDataException("Expected a native VST3 preset path.");
        StudioStore.ValidateName(Path.GetFileNameWithoutExtension(path));
        var parent = new PreviewStore(Path.GetDirectoryName(path)!, allowHardLinks: false);
        parent.EnsureFolder();
        return parent.Folder;
    }

    static FileStream Open(string path)
    {
        _ = DirectoryFor(path);
        PreviewStore.CheckLocal(path);
        return File.OpenRead(path);
    }

    static string Digest(Stream input)
    {
        input.Position = 0;
        return Convert.ToHexStringLower(SHA256.HashData(input));
    }

    // Steinberg VST3 Preset File v1, public.sdk/source/vst/vstpresetfile.h.
    // The FUID is the ASCII value in the file, independent of host GUID byte order.
    static string Inspect(Stream input)
    {
        if (input.Length is < HeaderSize + 1 + 8 + EntrySize or > MaxBytes)
            throw new InvalidDataException("Invalid VST3 preset size (maximum 128 MiB).");
        Span<byte> header = stackalloc byte[HeaderSize];
        input.Position = 0;
        input.ReadExactly(header);
        string id = Encoding.ASCII.GetString(header[8..40]).ToUpperInvariant();
        long list = BinaryPrimitives.ReadInt64LittleEndian(header[40..]);
        if (!header[..4].SequenceEqual("VST3"u8) || BinaryPrimitives.ReadInt32LittleEndian(header[4..]) != 1 ||
            !SharedInstrument.ValidId(id) || list <= HeaderSize || list > input.Length - 8 - EntrySize)
            throw new InvalidDataException("Invalid VST3 preset header.");

        input.Position = list;
        Span<byte> index = stackalloc byte[8];
        input.ReadExactly(index);
        int count = BinaryPrimitives.ReadInt32LittleEndian(index[4..]);
        if (!index[..4].SequenceEqual("List"u8) || count is < 1 or > 4 || list + 8 + count * EntrySize != input.Length)
            throw new InvalidDataException("Invalid VST3 chunk list.");

        Span<byte> entry = stackalloc byte[EntrySize];
        var chunks = new Dictionary<string, (long start, long end)>();
        for (int i = 0; i < count; ++i)
        {
            input.ReadExactly(entry);
            var kind = Encoding.ASCII.GetString(entry[..4]);
            long start = BinaryPrimitives.ReadInt64LittleEndian(entry[4..]);
            long size = BinaryPrimitives.ReadInt64LittleEndian(entry[12..]);
            if (kind is not ("Comp" or "Cont" or "Info" or "Prog") || start < HeaderSize || start > list ||
                size < 0 || size > list - start || kind == "Comp" && size == 0 ||
                chunks.ContainsKey(kind) || chunks.Values.Any(c => start < c.end && start + size > c.start))
                throw new InvalidDataException("Invalid VST3 chunk range or type.");
            chunks.Add(kind, (start, start + size));
        }
        if (!chunks.ContainsKey("Comp")) throw new InvalidDataException("Missing VST3 component state.");
        return id;
    }

    internal void CopyTo(string destination, bool shared)
    {
        string dir = DirectoryFor(destination);
        if (!shared && (dir.StartsWith(@"\\") || new DriveInfo(Path.GetPathRoot(dir)!).DriveType == DriveType.Network))
            throw new InvalidDataException("A local staging folder is required.");

        bool Exists()
        {
            try { PreviewStore.CheckLocal(destination); }
            catch (FileNotFoundException) { return false; }
            if (!shared) throw new IOException("The staging file already exists.");
            // A digest-based filename is not evidence that the file is intact.
            using var present = new PortablePreset(destination, Instrument.name, Instrument);
            return true;
        }

        if (Exists()) return;
        string temp = Path.Combine(dir, ".td27-" + Guid.NewGuid().ToString("N") + ".part");
        try
        {
            using (var output = new FileStream(temp, FileMode.CreateNew, FileAccess.ReadWrite, FileShare.None))
            {
                stream.Position = 0;
                stream.CopyTo(output);
                output.Flush(true);
                if (output.Length != stream.Length || Digest(output) != Instrument.digest)
                    throw new InvalidDataException("Incomplete VST3 preset copy.");
            }
            try { File.Move(temp, destination, overwrite: false); }
            catch (IOException)
            {
                if (!shared || !Exists()) throw;
            }
        }
        finally { File.Delete(temp); }
    }

    public void Dispose() => stream.Dispose();
}
