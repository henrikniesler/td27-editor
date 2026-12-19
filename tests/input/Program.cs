// Synthetic packets only. Never enumerate, open or record an actual audio device.
using NAudio.CoreAudioApi;
using NAudio.Wave;
using System.Runtime.InteropServices;
using System.Text.Json;

static void Check(bool value)
{
    if (!value) throw new InvalidOperationException("Audio input assertion failed.");
}

static void Throws<T>(Action action) where T : Exception
{
    try { action(); }
    catch (T) { return; }
    throw new Exception($"Expected {typeof(T).Name}.");
}

const int rate = 48000;
// Incomplete requests must not fall through to a default recording device.
Check(AudioInput.EstimateRate(null, 0) == 0 && AudioInput.EstimateRate("   ", 0) == 0);
Check(AudioInput.EstimateRate("unused", -1) == 0 && AudioInput.EstimateRate("unused", 32) == 0);
var format = WaveFormat.CreateIeeeFloatWaveFormat(rate, 6);
Throws<InvalidOperationException>(() => new StereoCapture(format, -1));
Throws<InvalidOperationException>(() => new StereoCapture(format, 3));
var capture = new StereoCapture(format, 2);
float[]? monitor = null;
capture.Samples += data => monitor = data;
float[] frames = new float[6 * rate / 4];
for (int i = 0; i < frames.Length; i += 6)
{
    frames[i] = 1; // unrelated, clipped channel
    if (i < 6 * rate / 25) continue;
    frames[i + 4] = -0.5f;
    frames[i + 5] = 0.125f;
}

var packet = MemoryMarshal.AsBytes(frames.AsSpan()).ToArray();
long frame = 0;
void Send(AudioClientBufferFlags flags = 0)
{
    capture.Receive(packet, flags, frame, 0);
    frame += frames.Length / 6;
}

Send(AudioClientBufferFlags.Silent);
Check(monitor!.All(x => x == 0) && capture.Peak == 0);
capture.Begin();
Throws<InvalidOperationException>(capture.Begin);
Send();
Check(monitor!.Length == rate / 2 && monitor[^2] == -0.5f && monitor[^1] == 0.125f && capture.Peak == 0.5f);
using (var wav = new WaveFileReader(new MemoryStream(capture.Finish())))
{
    Check(wav.WaveFormat.Encoding == WaveFormatEncoding.Pcm && wav.WaveFormat.Channels == 2 &&
          wav.WaveFormat.BitsPerSample == 16 && wav.WaveFormat.SampleRate == rate);
    Check(wav.Length == 4 * (rate / 4 - rate / 25 + rate / 250));
    var data = new byte[wav.Length];
    wav.ReadExactly(data);
    var pcm = MemoryMarshal.Cast<byte, short>(data);
    Check(pcm[0] == 0 && pcm[2 * rate / 250] == -16384 && pcm[2 * rate / 250 + 1] == 4096);
    Check(pcm[^1] == 0 && pcm[^2] == 0);
}
Console.WriteLine("PASS | USB channels 5/6, stereo monitoring and PCM WAV with preserved levels and trimmed onset");

capture.Begin();
Send(AudioClientBufferFlags.Silent);
Throws<InvalidDataException>(() => capture.Finish());
capture.Begin();
Send(AudioClientBufferFlags.DataDiscontinuity);
Throws<InvalidOperationException>(() => capture.Finish());
capture.Begin();
frame += 1;
Send();
Throws<InvalidOperationException>(() => capture.Finish());
capture.Begin();
Throws<InvalidOperationException>(() => capture.Finish());
capture.Begin();
Send();
capture.Cancel();
Throws<InvalidOperationException>(() => capture.Finish());
capture.Begin();
for (int i = 0; i < 61; i++) Send();
Throws<InvalidOperationException>(() => capture.Finish());
var clipped = new StereoCapture(format);
clipped.Begin();
clipped.Receive(packet, 0, 0, 0);
Throws<InvalidOperationException>(() => clipped.Finish());
capture.Begin();
Send();
capture.Fail("Disconnected");
Throws<InvalidOperationException>(() => capture.Finish());
Throws<InvalidOperationException>(capture.Begin);
Console.WriteLine("PASS | silence, dropped packets, short/aborted and oversized takes, clipping and disconnection");

foreach (int bits in new[] {16, 24, 32})
{
    var mono = new StereoCapture(new WaveFormat(44100, bits, 1));
    float[]? samples = null;
    mono.Samples += x => samples = x;
    byte[] input = new byte[2 * bits / 8];
    input[bits / 8 - 1] = 0xc0;
    input[^1] = 0x20;
    mono.Receive(input, 0, 0, 0);
    Check(samples is [-0.5f, -0.5f, 0.25f, 0.25f]);
}
var invalid = new StereoCapture(new WaveFormatExtensible(rate, 32, 2));
float[] values = [float.NaN, 0];
invalid.Receive(MemoryMarshal.AsBytes(values.AsSpan()), 0, 0, 0);
Check(invalid.Error != null);
Console.WriteLine("PASS | 16/24/32-bit mono PCM conversion and invalid float rejection");

// Use a fresh directory, never the application's private preview library.
static string Kit(int slot, int revision)
{
    var blocks = new SortedDictionary<int, int[]>();
    void Pages(int first, int count, int size)
    {
        for (int i = first; i < first + count; ++i)
            blocks.Add((4 << 21) + slot * 32768 + i * 128, new int[size]);
    }
    Pages(0, 1, 52); Pages(1, 1, 164); Pages(3, 1, 23); Pages(4, 1, 19);
    foreach (int i in new[] {16, 18, 20}) Pages(i, 1, 134);
    Pages(32, 24, 46); Pages(64, 24, 27); Pages(96, 24, 27);
    Pages(128, 24, 33); Pages(160, 24, 33); Pages(192, 12, 11);
    Pages(224, 1, 86); Pages(240, 1, 83);
    blocks.First().Value[0] = revision;
    return JsonSerializer.Serialize(new { format = "TD27-Studio/1", slot, source = "module", blocks });
}

var temp = Directory.CreateTempSubdirectory("TD27-PreviewStore-");
try
{
    var store = new PreviewStore(temp.FullName);
    var drive = new DriveInfo(temp.Root.FullName);
    Check(store.Free > 0 && store.Free <= drive.TotalSize);
    if (drive.DriveType == DriveType.Fixed && drive.DriveFormat == "NTFS") Check(store.HardLinks);
    int[] velocities = [16, 32, 48, 64, 80, 96, 112, 127];
    Check(PreviewStore.Velocities.SequenceEqual(velocities));
    Check(store.Catalog().Length == 0);
    var snapshot = Kit(0, 1);
    var key = store.Register(snapshot);
    var revision = store.Register(Kit(0, 2));
    var other = store.Register(Kit(99, 1));
    Check(key.Length == 64 && key != revision && key != other && revision != other);
    Check(key == store.Register(snapshot) && store.Catalog().Length == 3);
    foreach (string bad in new[] { "{}", "[", Kit(100, 1), Kit(0, 128),
        snapshot.Replace("module", "file"), snapshot.Replace("8388608", "8388609"),
        snapshot.Replace("\"slot\":0", "\"slot\":0,\"slot\":0") })
        Throws<InvalidDataException>(() => store.Register(bad));

    int[] Masks(string id)
    {
        var entries = JsonSerializer.SerializeToElement(new PreviewStore(temp.FullName).Catalog());
        var entry = entries.EnumerateArray().Single(x => x.GetProperty("key").GetString() == id);
        Check(entry.GetProperty("snapshot").GetString() == (id == key ? snapshot : id == revision ? Kit(0, 2) : Kit(99, 1)));
        int[] masks = entry.GetProperty("masks").Deserialize<int[]>()!;
        var sizes = entry.GetProperty("sizes").Deserialize<int[][]>()!;
        Check(sizes.Length == 24 && sizes.All(row => row.Length == velocities.Length));
        for (int zone = 0; zone < 24; zone++)
            for (int bit = 0; bit < velocities.Length; bit++)
                Check(((masks[zone] & (1 << bit)) != 0) ? sizes[zone][bit] >= 48 : sizes[zone][bit] == 0);
        return masks;
    }
    var source = new StereoCapture(WaveFormat.CreateIeeeFloatWaveFormat(rate, 2));
    long position = 0;
    var layers = new List<byte[]>();
    var expected = new int[24];
    for (int bit = 0; bit < velocities.Length; bit++)
    {
        int velocity = velocities[bit];
        // Distinct lengths let the catalog test catch swapped velocity indices.
        var stereo = new float[rate / 2 + bit * 2];
        for (int i = 0; i < stereo.Length; i += 2)
            stereo[i] = stereo[i + 1] = MathF.Sin(i * 0.01f) * velocity / 256f;
        source.Begin();
        source.Receive(MemoryMarshal.AsBytes(stereo.AsSpan()), 0, position, 0);
        position += stereo.Length / 2;
        var layer = source.Finish();
        layers.Add(layer);
        for (int zone = 0; zone < 24; ++zone)
        {
            string path = store.FileFor(key, zone, velocity);
            Check(Path.GetRelativePath(temp.FullName, path) == Path.Combine(key, $"{zone:D2}-{velocity:D3}.wav"));
            store.Save(key, zone, velocity, layer);
            Check(store.Read(key, zone, velocity).SequenceEqual(layer));
            expected[zone] |= 1 << bit;
        }
        Check(Masks(key).SequenceEqual(expected));
    }

    Check(Masks(revision).All(mask => mask == 0) && Masks(other).All(mask => mask == 0));
    store.Save(revision, 0, 16, layers[3]);
    LibraryTests.Run(snapshot, layers[3]);
    StudioStoreTests.Run(snapshot);
    ProfileTests.Run();
    store.Save(key, 0, 16, layers[7]);
    Throws<InvalidDataException>(() => store.Save(key, 0, 16, layers[0][..^4]));
    Check(store.Read(key, 0, 16).SequenceEqual(layers[7]) && store.Read(revision, 0, 16).SequenceEqual(layers[3]));
    Throws<FileNotFoundException>(() => store.Read(other, 0, 16));
    Check(Masks(revision) is [1, ..] && Masks(revision).Sum() == 1 && Masks(other).Sum() == 0);
    Check(!temp.EnumerateFiles("*.part", SearchOption.AllDirectories).Any());
    foreach (var (zone, velocity) in new[] { (-1, 16), (24, 16), (1, -1), (1, 0), (1, 17), (1, 128) })
        Throws<ArgumentOutOfRangeException>(() => store.FileFor(key, zone, velocity));
    foreach (string bad in new[] { "", key.ToUpperInvariant(), key[1..], key + "0", "../" + key, new string('g', 64) })
    {
        Throws<ArgumentException>(() => store.FileFor(bad, 0, 16));
        Throws<ArgumentException>(() => store.Read(bad, 0, 16));
        Throws<ArgumentException>(() => store.Save(bad, 0, 16, layers[0]));
    }

    foreach (string file in new[] {"24-016.wav", "02-017.wav", "03-016.wav.part"})
        File.WriteAllBytes(Path.Combine(temp.FullName, other, file), layers[0]);
    Check(Masks(other).Sum() == 0);
    var corrupt = layers[2].ToArray();
    corrupt[0] = 0;
    File.WriteAllBytes(store.FileFor(key, 23, 48), corrupt);
    File.WriteAllBytes(store.FileFor(key, 0, 112), layers[6][..^4]);
    Throws<InvalidDataException>(() => store.Read(key, 23, 48));
    Throws<InvalidDataException>(() => store.Read(key, 0, 112));
    expected[23] &= ~(1 << 2);
    expected[0] &= ~(1 << 6);
    Check(store.Register(snapshot) == key && Masks(key).SequenceEqual(expected));

    // Validate all selected revisions and masks before publishing any file.
    var before = Masks(revision);
    Throws<ArgumentException>(() => store.Reuse("../" + revision, []));
    foreach (var bad in new PreviewStore.Source[] {
        new("../" + key, 0, 1), new(key, -1, 1), new(key, 24, 1), new(key, 0, 0),
        new(key, 0, 256), new(key, 0, -1), new(revision, 0, 1), new(other, 0, 1),
        new(key, 1, 3), null! })
        Throws<ArgumentException>(() => store.Reuse(revision, [new(key, 1, 2), bad]));
    Throws<ArgumentException>(() => store.Reuse(revision,
        Enumerable.Repeat(new PreviewStore.Source(key, 0, 1), 193).ToArray()));
    Check(store.Reuse(revision, []).SequenceEqual(before));
    Check(store.Reuse(revision, [new(new string('f', 64), 1, 1)]).SequenceEqual(before));
    using (File.Open(store.FileFor(key, 1, 16), FileMode.Open, FileAccess.Read, FileShare.None))
        Check(store.Reuse(revision, [new(key, 1, 1)]).SequenceEqual(before));

    // A damaged target can be repaired, while its own good 0/16 take must win.
    File.WriteAllBytes(store.FileFor(revision, 0, 32), corrupt);
    var all = Enumerable.Range(0, 24).SelectMany(zone => Enumerable.Range(0, 8)
        .Select(bit => new PreviewStore.Source(key, zone, 1 << bit))).ToArray();
    Check(store.Reuse(revision, all).SequenceEqual(expected));
    Check(Masks(revision).SequenceEqual(expected));
    Check(store.Read(revision, 0, 16).SequenceEqual(layers[3]) && store.Read(revision, 0, 32).SequenceEqual(layers[1]));
    Check(store.Read(key, 0, 16).SequenceEqual(layers[7]) && Masks(key).SequenceEqual(expected));
    Check(!File.Exists(store.FileFor(revision, 23, 48)) && !File.Exists(store.FileFor(revision, 0, 112)));

    // A hard link shares an OS file lock until the first re-record. Other
    // filesystems can legitimately use the atomic copy fallback instead.
    bool linked = false;
    using (File.Open(store.FileFor(key, 1, 16), FileMode.Open, FileAccess.Read, FileShare.None))
    {
        try { Check(store.Read(revision, 1, 16).SequenceEqual(layers[0])); }
        catch (IOException) { linked = true; }
    }
    store.Save(revision, 1, 16, layers[7]);
    store.Save(key, 1, 32, layers[6]);
    Check(store.Reuse(revision, all).SequenceEqual(expected));
    Check(store.Read(key, 1, 16).SequenceEqual(layers[0]) && store.Read(revision, 1, 16).SequenceEqual(layers[7]));
    Check(store.Read(key, 1, 32).SequenceEqual(layers[6]) && store.Read(revision, 1, 32).SequenceEqual(layers[1]));
    Check(!temp.EnumerateFiles("*.part", SearchOption.AllDirectories).Any(x => x.DirectoryName != Path.Combine(temp.FullName, other)));
    Console.WriteLine($"PASS | validated per-slot reuse, 192 selections, protected existing takes, independent re-records ({(linked ? "hard links" : "copies")})");

    var future = DateTimeOffset.UtcNow.AddDays(1);
    File.SetLastWriteTimeUtc(store.FileFor(revision, 0, 16), future.UtcDateTime);
    var listing = JsonSerializer.SerializeToElement(store.Catalog());
    Check(listing[0].GetProperty("key").GetString() == revision && listing[0].GetProperty("updated").GetInt64() == future.ToUnixTimeMilliseconds());
    Check(!listing.GetRawText().Contains(temp.Name));
    var lengths = listing[0].GetProperty("sizes").Deserialize<int[][]>()!;
    Check(lengths[0][0] == layers[3].Length && lengths[1][0] == layers[7].Length);
    Check(lengths[0][6] == 0 && lengths[23][2] == 0);
    Check(lengths[2].SequenceEqual(layers.Select(x => x.Length)));
    Console.WriteLine("PASS | unknown input rate, storage estimates and exact WAV bytes by zone and velocity");
    string manifest = Path.Combine(temp.FullName, revision, "kit.json");
    File.WriteAllText(manifest, snapshot);
    Throws<InvalidDataException>(() => store.Register(Kit(0, 2)));
    Throws<InvalidDataException>(() => store.Read(revision, 0, 16));
    Check(File.ReadAllText(manifest) == snapshot);
    File.WriteAllText(Path.Combine(temp.FullName, other, "kit.json"), "{");
    Check(store.Catalog().Length == 1 && Masks(key).SequenceEqual(expected));
    Console.WriteLine("PASS | isolated kit revisions, 24 zones × 8 velocities, resume, replacement, damaged files and path bounds");

    // A pre-existing v0.17 folder has only kit.json and WAV files. Mix distinct
    // velocity layers from two revisions, ignoring a third damaged revision.
    string legacy = Kit(0, 3);
    string legacyKey = Convert.ToHexStringLower(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(legacy)));
    string folder = Directory.CreateDirectory(Path.Combine(temp.FullName, legacyKey)).FullName;
    File.WriteAllText(Path.Combine(folder, "kit.json"), legacy);
    File.WriteAllBytes(Path.Combine(folder, "00-112.wav"), layers[4]);
    string target = store.Register(Kit(0, 4));
    var combined = store.Reuse(target, [new(key, 0, 1), new(legacyKey, 0, 64), new(revision, 0, 128),
                                        new(legacyKey, 1, 255)]);
    Check(combined.Length == 24 && combined[0] == 65 && combined.Sum() == 65);
    Check(store.Read(target, 0, 16).SequenceEqual(layers[7]) && store.Read(target, 0, 112).SequenceEqual(layers[4]));
    Throws<InvalidDataException>(() => store.Reuse(revision, [new(key, 0, 1)]));
    Console.WriteLine("PASS | v0.17 files, disjoint sources, missing recordings and damaged revisions");

    // Share one snare head across four slots. Every row must identify the
    // donor's actual slot, including later rows grouped under the same key.
    const int snare = 1;
    string donor = store.Register(Kit(99, 2));
    var destinations = Enumerable.Range(4, 4).Select(slot => store.Register(Kit(slot, 1))).ToArray();
    for (int bit = 0; bit < 4; bit++)
        store.Save(donor, snare, velocities[bit], layers[bit]);
    File.WriteAllBytes(store.FileFor(donor, snare, velocities[4]), corrupt);
    foreach (var bad in new PreviewStore.Source[] {
        new(donor, snare, 2), new(donor, snare, 2, 4), new(donor, snare, 2, 98),
        new(key, snare, 2, 99), new(key, snare, 1, 0), new(destinations[0], snare, 2, 4),
        new(new string('f', 64), snare, 2, -1), new(new string('f', 64), snare, 2, 100) })
        Throws<ArgumentException>(() => store.Reuse(destinations[0], [new(donor, snare, 1, 99), bad]));
    Check(store.Reuse(destinations[0], []).Sum() == 0);

    PreviewStore.Source[] snareLayers = [new(donor, snare, 15, 99), new(donor, snare, 240, 99)];
    var partial = store.Reuse(destinations[0], snareLayers);
    Check(partial[snare] == 15 && partial.Sum() == 15);
    for (int bit = 4; bit < 8; bit++)
        store.Save(donor, snare, velocities[bit], layers[bit]);
    foreach (string destination in destinations)
    {
        var masks = store.Reuse(destination, snareLayers);
        Check(masks[snare] == 255 && masks.Sum() == 255);
        for (int bit = 0; bit < 8; bit++)
            Check(store.Read(destination, snare, velocities[bit]).SequenceEqual(layers[bit]));
    }

    store.Save(donor, snare, 16, layers[6]);
    store.Save(destinations[0], snare, 32, layers[7]);
    foreach (string destination in destinations)
    {
        Check(store.Reuse(destination, snareLayers)[snare] == 255);
        Check(store.Read(destination, snare, 16).SequenceEqual(layers[0]));
        Check(store.Read(destination, snare, 32).SequenceEqual(layers[destination == destinations[0] ? 7 : 1]));
    }
    Check(store.Read(donor, snare, 16).SequenceEqual(layers[6]) && store.Read(donor, snare, 32).SequenceEqual(layers[1]));
    Console.WriteLine("PASS | eight snare layers across four other kits, partial resume, source slot checks and independent edits");

    const FileAttributes cloud = FileAttributes.ReparsePoint;
    for (uint variant = 0; variant < 16; ++variant)
        PreviewStore.ValidateAttributes(cloud, 0x9000001Au | (variant << 12));
    PreviewStore.ValidateAttributes(cloud | FileAttributes.Offline | FileAttributes.Directory, 0x9000001A);
    foreach (uint redirect in new uint[] { 0xA000000C, 0xA0000003, 0x9000001C, 0xFFFFFFFF })
        Throws<InvalidDataException>(() => PreviewStore.ValidateAttributes(cloud, redirect));
    PreviewStore.ValidateAttributes(cloud | (FileAttributes)0x040000, 0x9000101A); // Extended attributes.
    foreach (var offline in new[] { FileAttributes.Offline, (FileAttributes)0x400000 })
        Throws<CloudPreviewException>(() => PreviewStore.ValidateAttributes(cloud | offline, 0x9000101A));
    Throws<ArgumentException>(() => new PreviewStore("relative"));
    Console.WriteLine("PASS | local Cloud Files tags, online-only warnings and redirect rejection");

    var oldDir = Directory.CreateTempSubdirectory("TD27-Local-");
    var newDir = Directory.CreateTempSubdirectory("TD27-Portable-");
    try
    {
        var old = new PreviewStore(oldDir.FullName);
        var portable = new PreviewStore(newDir.FullName, allowHardLinks: false);
        newDir.Delete();
        Throws<DirectoryNotFoundException>(() => portable.Catalog());
        Throws<DirectoryNotFoundException>(() => portable.Register(snapshot));
        Throws<DirectoryNotFoundException>(() => portable.EnsureFolder());
        Check(!Directory.Exists(portable.Folder));
        portable.EnsureFolder(create: true);
        Check(!portable.HardLinks && portable.Free > 0);

        old.Register(snapshot);
        old.Register(Kit(0, 2)); // Empty snapshot.
        old.Register(Kit(99, 1));
        old.Save(other, 23, 127, layers[7]);
        var when = new DateTime(2024, 6, 8, 12, 0, 0, DateTimeKind.Utc);
        File.SetLastWriteTimeUtc(Path.Combine(oldDir.FullName, other, "kit.json"), when);
        File.SetLastWriteTimeUtc(old.FileFor(other, 23, 127), when.AddMinutes(1));
        old.Save(key, 0, 16, layers[0]);
        old.Save(key, 0, 32, layers[1]);
        old.Save(key, 0, 48, layers[2]);
        File.WriteAllBytes(old.FileFor(key, 0, 64), corrupt);
        File.WriteAllBytes(Path.Combine(oldDir.FullName, key, "personal.wav"), layers[3]);
        File.WriteAllBytes(Path.Combine(oldDir.FullName, "personal.wav"), layers[3]);
        portable.Register(snapshot);
        portable.Save(key, 0, 16, layers[7]);
        File.WriteAllBytes(portable.FileFor(key, 0, 32), corrupt);
        var originalTime = File.GetLastWriteTimeUtc(portable.FileFor(key, 0, 16));
        Check(portable.CopyMissingFrom(old) == 2);
        Check(portable.CopyMissingFrom(old) == 0 && portable.CopyMissingFrom(portable) == 0);
        Check(portable.Catalog().Length == 2 && !Directory.Exists(Path.Combine(newDir.FullName, revision)));
        Check(!File.Exists(Path.Combine(newDir.FullName, "personal.wav")) &&
              !File.Exists(Path.Combine(newDir.FullName, key, "personal.wav")));
        Check(portable.Read(key, 0, 16).SequenceEqual(layers[7]) && old.Read(key, 0, 16).SequenceEqual(layers[0]));
        Check(File.GetLastWriteTimeUtc(portable.FileFor(key, 0, 16)) == originalTime);
        Check(File.ReadAllBytes(portable.FileFor(key, 0, 32)).SequenceEqual(corrupt));
        Check(!File.Exists(portable.FileFor(key, 0, 64)));
        Check(File.GetLastWriteTimeUtc(Path.Combine(newDir.FullName, other, "kit.json")) == when);
        Check(File.GetLastWriteTimeUtc(portable.FileFor(other, 23, 127)) == when.AddMinutes(1));
        using (File.Open(old.FileFor(key, 0, 48), FileMode.Open, FileAccess.Read, FileShare.None))
            Check(portable.Read(key, 0, 48).SequenceEqual(layers[2]));

        portable.Register(Kit(0, 2));
        Check(portable.Reuse(revision, [new(key, 0, 4)])[0] == 4);
        using (File.Open(portable.FileFor(key, 0, 48), FileMode.Open, FileAccess.Read, FileShare.None))
            Check(portable.Read(revision, 0, 48).SequenceEqual(layers[2]));
        old.Save(key, 0, 80, layers[4]);
        using (File.Open(old.FileFor(key, 0, 80), FileMode.Open, FileAccess.Read, FileShare.None))
            Throws<IOException>(() => portable.CopyMissingFrom(old));
        Check(portable.CopyMissingFrom(old) == 1 && portable.Read(key, 0, 80).SequenceEqual(layers[4]));
        Check(!newDir.EnumerateFiles("*.part", SearchOption.AllDirectories).Any());
        Console.WriteLine("PASS | portable migration, preserved times, conflict safety, resume and independent copies");
    }
    finally
    {
        DeleteTestFolder(oldDir);
        DeleteTestFolder(newDir);
    }
}
finally
{
    DeleteTestFolder(temp);
}

static void DeleteTestFolder(DirectoryInfo temp)
{
    if (!Directory.Exists(temp.FullName)) return;
    foreach (var dir in temp.EnumerateDirectories())
    {
        foreach (var file in dir.EnumerateFiles()) file.Delete();
        dir.Delete();
    }
    foreach (var file in temp.EnumerateFiles()) file.Delete();
    temp.Delete();
}
