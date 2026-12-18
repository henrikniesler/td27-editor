#nullable enable
using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;

/// <summary>Duplex MIDI 1.0 via WinMM. Receive and error run on a worker thread.</summary>
public sealed class MidiPort : IDisposable
{
    private readonly Action<byte[]> receive;
    private readonly Action<string> error;
    private readonly object gate = new();
    private Session? current;
    private bool disposed;

    public MidiPort(Action<byte[]> receive, Action<string> error)
    {
        this.receive = receive ?? throw new ArgumentNullException(nameof(receive));
        this.error = error ?? throw new ArgumentNullException(nameof(error));
    }

    public static string[] Inputs() => Names(true);
    public static string[] Outputs() => Names(false);

    private static string[] Names(bool input)
    {
        var names = new string[input ? midiInGetNumDevs() : midiOutGetNumDevs()];
        for (int i = 0; i < names.Length; i++)
            names[i] = Name(input, i) ?? $"MIDI {(input ? "IN" : "OUT")} {i + 1} (unavailable)";
        return names;
    }

    private static string? Name(bool input, int id)
    {
        // MIDIINCAPSW and MIDIOUTCAPSW share the prefix ending in WCHAR szPname[32].
        var buffer = new byte[input ? 76 : 84];
        uint rc = input ? midiInGetDevCapsW((nuint)id, buffer, (uint)buffer.Length)
                        : midiOutGetDevCapsW((nuint)id, buffer, (uint)buffer.Length);
        if (rc != 0) return null;
        var name = System.Text.Encoding.Unicode.GetString(buffer, 8, 64);
        int end = name.IndexOf('\0');
        return end < 0 ? name : name[..end];
    }

    public void Open(int input, int output)
    {
        ArgumentOutOfRangeException.ThrowIfNegative(output);
        StartSession(input, output);
    }

    // A performance input needs neither a MIDI output nor a SysEx exchange.
    public void OpenInput(int input) => StartSession(input, -1);

    private void StartSession(int input, int output)
    {
        ArgumentOutOfRangeException.ThrowIfNegative(input);
        lock (gate)
        {
            ObjectDisposedException.ThrowIf(disposed, this);
            current?.Stop();
            current = new Session(input, output, receive, error);
            try { current.Start(); }
            catch { current.Stop(); current = null; throw; }
        }
    }

    public void Send(byte[] packet)
    {
        ArgumentNullException.ThrowIfNull(packet);
        if (packet.Length == 0) throw new ArgumentException("Empty MIDI packet.");
        bool sysex = packet[0] == 0xF0;
        if ((sysex ? packet.Length is < 2 or > 65535 || packet[^1] != 0xF7
                   : packet.Length != ShortSize(packet[0]))
            || packet.AsSpan(1, packet.Length - (sysex ? 2 : 1)).ContainsAnyInRange((byte)128, (byte)255))
            throw new ArgumentException("Invalid or incomplete MIDI packet.");
        lock (gate)
        {
            ObjectDisposedException.ThrowIf(disposed, this);
            if (current == null) throw new InvalidOperationException("MIDI is not connected.");
            current.Submit((byte[])packet.Clone());
        }
    }

    public void Close()
    {
        lock (gate)
        {
            Session? last = current;
            current = null;
            last?.Stop();
        }
    }

    public void Dispose()
    {
        lock (gate) { disposed = true; Close(); }
    }

    private static int ShortSize(byte status) => status switch
    {
        >= 0x80 and < 0xC0 or >= 0xE0 and <= 0xEF or 0xF2 => 3,
        >= 0xC0 and < 0xE0 or 0xF1 or 0xF3 => 2,
        0xF6 or 0xF8 or 0xFA or 0xFB or 0xFC or 0xFE or 0xFF => 1,
        _ => 0
    };

    private const uint InClose = 0x3C2, Data = 0x3C3, LongData = 0x3C4,
        InError = 0x3C5, LongError = 0x3C6, OutClose = 0x3C8, Done = 0x3C9, MoreData = 0x3CC;
    private const uint FunctionCallback = 0x30000;
    private const uint StillPlaying = 65;

    // Keep a single native callback alive. A late notification from a removed
    // device must never be routed to a new session, even if a handle is reused.
    private static readonly ConcurrentDictionary<nint, Session> sessions = new();
    private static int serial;
    private static readonly Callback callback = OnEvent;
    private static void OnEvent(nint handle, uint message, nint id, nint arg, nint timestamp)
    {
        if (message is Data or MoreData && (byte)arg == 0xFE) return;
        if (sessions.TryGetValue(id, out var port)) port.Post(message, arg);
    }

    private sealed class Session(int input, int output, Action<byte[]> receive, Action<string> error)
    {
        private readonly nint id = Interlocked.Increment(ref serial);
        private readonly TaskCompletionSource ready = new(TaskCreationOptions.RunContinuationsAsynchronously);
        private readonly AutoResetEvent signal = new(false);
        private readonly ConcurrentQueue<(uint code, nint arg)> events = new();
        private readonly ConcurrentQueue<byte[]> outgoing = new();
        private readonly Dictionary<nint, Buffer> buffers = new();
        private readonly List<byte> frame = new();
        private volatile bool stopping;
        private Thread? thread;
        private nint hIn, hOut;
        private Buffer? pending;
        private long deadline;

        public void Start()
        {
            thread = new Thread(Run) { IsBackground = true, Name = "MIDI WinMM" };
            thread.Start();
            ready.Task.WaitAsync(TimeSpan.FromSeconds(4)).GetAwaiter().GetResult();
        }

        public void Stop()
        {
            stopping = true;
            Wake();
            if (thread != null && thread != Thread.CurrentThread && thread.IsAlive) thread.Join(700);
        }

        public void Submit(byte[] packet)
        {
            if (output < 0) throw new InvalidOperationException("Input-only MIDI port.");
            if (stopping) throw new InvalidOperationException("MIDI connection closed.");
            if (outgoing.Count >= 512) throw new InvalidOperationException("MIDI output queue full.");
            outgoing.Enqueue(packet);
            Wake();
        }

        // No driver calls, application code or buffer manipulation in WinMM callbacks.
        public void Post(uint code, nint arg)
        {
            if (stopping) return;
            events.Enqueue((code, arg));
            Wake();
        }

        private void Wake()
        {
            try { signal.Set(); }
            catch (ObjectDisposedException) { } // Stop raced a final callback.
        }

        private void Run()
        {
            Exception? failure = null;
            sessions[id] = this;
            try
            {
                string inName = Name(true, input) ?? throw new InvalidOperationException("MIDI input unavailable.");
                string? outName = output < 0 ? null : Name(false, output) ?? throw new InvalidOperationException("MIDI output unavailable.");
                Check(midiInOpen(out hIn, (uint)input, callback, id, FunctionCallback), "Opening MIDI input");
                if (output >= 0) Check(midiOutOpen(out hOut, (uint)output, callback, id, FunctionCallback), "Opening MIDI output");
                for (int i = 0; i < 16; i++)
                {
                    var b = new Buffer(4096);
                    buffers.Add(b.Header, b);
                    Check(midiInPrepareHeader(hIn, b.Header, HeaderSize), "Preparing MIDI input");
                    b.Prepared = true;
                    Check(midiInAddBuffer(hIn, b.Header, HeaderSize), "Allocating MIDI input buffers");
                }
                Check(midiInStart(hIn), "Starting MIDI input");
                ready.TrySetResult();
                long nextProbe = Environment.TickCount64 + 2000;
                while (!stopping)
                {
                    for (int i = 0; i < 128 && !stopping && events.TryDequeue(out var e); i++)
                        Handle(e.code, e.arg);
                    if (stopping) break;
                    long now = Environment.TickCount64;
                    if (now >= nextProbe)
                    {
                        // WinMM does not consistently report unplug events. Never
                        // silently reconnect to another device at the same index.
                        if ((Name(true, input) != inName && Array.IndexOf(Inputs(), inName) < 0)
                            || (outName != null && Name(false, output) != outName && Array.IndexOf(Outputs(), outName) < 0))
                            throw new InvalidOperationException("MIDI device disconnected.");
                        nextProbe = now + 2000;
                    }
                    if (pending != null && now >= deadline)
                        throw new TimeoutException("MIDI output timed out.");
                    if (pending == null && outgoing.TryDequeue(out var packet))
                        Write(packet);
                    else if (events.IsEmpty)
                        signal.WaitOne(250);
                }
            }
            catch (Exception ex) { if (!stopping) failure = ex; }
            finally
            {
                bool report = !stopping;
                stopping = true;
                sessions.TryRemove(id, out _);
                try { Release(); }
                finally { signal.Dispose(); }
                if (failure != null && !ready.TrySetException(failure) && report)
                {
                    try { error(failure.Message); }
                    catch (Exception) { /* The owning window may have closed. */ }
                }
            }
        }

        private void Handle(uint code, nint arg)
        {
            switch (code)
            {
                case InClose:
                case OutClose:
                    throw new InvalidOperationException("MIDI device disconnected.");
                case Data:
                case MoreData:
                    int count = ShortSize((byte)arg);
                    if (count > 0) receive(BitConverter.GetBytes((uint)arg)[..count]);
                    break;
                case InError:
                    frame.Clear();
                    break;
                case LongData:
                case LongError:
                    if (!buffers.TryGetValue(arg, out var b)) break;
                    byte[] data = b.Read();
                    Check(midiInAddBuffer(hIn, b.Header, HeaderSize), "Requeuing MIDI input");
                    if (code == LongError) frame.Clear();
                    else Decode(data);
                    break;
                case Done:
                    if (pending?.Header != arg) break;
                    Check(midiOutUnprepareHeader(hOut, arg, HeaderSize), "Releasing MIDI output buffer");
                    pending.Free();
                    pending = null;
                    break;
            }
        }

        private void Decode(byte[] data)
        {
            // A SysEx frame can span several driver buffers, or arrive together
            // with another frame. Ignore realtime bytes interspersed by the driver.
            foreach (byte value in data)
            {
                if (stopping) return;
                if (value >= 0xF8) continue;
                if (value == 0xF0) { frame.Clear(); frame.Add(value); continue; }
                if (frame.Count == 0) continue;
                if (value == 0xF7)
                {
                    frame.Add(value);
                    receive(frame.ToArray());
                    frame.Clear();
                }
                else if (value >= 0x80 || frame.Count >= 1_048_576) frame.Clear();
                else frame.Add(value);
            }
        }

        private void Write(byte[] data)
        {
            if (data[0] != 0xF0)
            {
                uint word = 0;
                for (int i = 0; i < data.Length; i++) word |= (uint)data[i] << (8 * i);
                Check(midiOutShortMsg(hOut, word), "Sending MIDI");
                return;
            }
            pending = new Buffer(data.Length);
            Marshal.Copy(data, 0, pending.Payload, data.Length);
            Check(midiOutPrepareHeader(hOut, pending.Header, HeaderSize), "Preparing MIDI output");
            pending.Prepared = true;
            // Allow time for serial DIN MIDI in addition to USB and driver latency.
            deadline = Environment.TickCount64 + 2000 + data.Length / 3;
            Check(midiOutLongMsg(hOut, pending.Header, HeaderSize), "Sending SysEx");
        }

        private void Release()
        {
            if (hIn != 0)
            {
                midiInReset(hIn);
                foreach (Buffer b in buffers.Values) b.Return(hIn, true);
                midiInClose(hIn);
            }
            if (hOut != 0)
            {
                pending?.Return(hOut, false);
                midiOutClose(hOut);
            }
        }
    }

    private static void Check(uint code, string action)
    {
        if (code == 0) return;
        string reason = code switch
        {
            2 or 3 or 5 => "Device unavailable",
            4 => "Port in use by another application",
            6 => "Driver unavailable",
            67 => "Device not ready",
            _ => $"WinMM error {code}"
        };
        throw new InvalidOperationException($"{action} failed. {reason}.");
    }

    // MIDIHDR has one-byte packing in mmsystem.h. One allocation owns both
    // header and data so neither can move while a driver holds their addresses.
    [StructLayout(LayoutKind.Sequential, Pack = 1)]
    private struct MidiHeader
    {
        public nint Data;
        public int Length, Recorded;
        public nint User;
        public uint Flags;
        public nint Next, Reserved;
        public uint Offset;
        public nint R0, R1, R2, R3, R4, R5, R6, R7;
    }
    private static readonly int HeaderSize = Marshal.SizeOf<MidiHeader>();

    private sealed class Buffer
    {
        public readonly nint Header, Payload;
        private readonly int capacity;
        public bool Prepared;
        public Buffer(int size)
        {
            capacity = size;
            Header = Marshal.AllocHGlobal(HeaderSize + size);
            Payload = Header + HeaderSize;
            Marshal.StructureToPtr(new MidiHeader { Data = Payload, Length = size }, Header, false);
        }
        public byte[] Read()
        {
            int recorded = Marshal.ReadInt32(Header, IntPtr.Size + 4);
            if ((uint)recorded > capacity) throw new InvalidOperationException("Invalid MIDI buffer length.");
            var bytes = new byte[recorded];
            Marshal.Copy(Payload, bytes, 0, recorded);
            Marshal.WriteInt32(Header, IntPtr.Size + 4, 0);
            return bytes;
        }
        public void Free() => Marshal.FreeHGlobal(Header);
        public void Return(nint handle, bool input)
        {
            if (!Prepared) { Free(); return; }
            for (int attempt = 0; attempt < 30; attempt++)
            {
                uint rc = input ? midiInUnprepareHeader(handle, Header, HeaderSize)
                                : midiOutUnprepareHeader(handle, Header, HeaderSize);
                if (rc == 0) { Free(); return; }
                if (rc != StillPlaying) break;
                // Reset sends All Notes Off. Only abort a stuck output, never
                // reset a healthy MIDI device just because the editor closed.
                if (!input && attempt == 15) midiOutReset(handle);
                Thread.Sleep(5);
            }
            // Never free a block that a faulty/disconnected driver may still use.
        }
    }

    // Native WinMM
    [UnmanagedFunctionPointer(CallingConvention.Winapi)]
    private delegate void Callback(nint handle, uint code, nint id, nint arg, nint timestamp);
    private const string Dll = "winmm.dll";
    [DllImport(Dll)] private static extern uint midiInGetNumDevs();
    [DllImport(Dll)] private static extern uint midiOutGetNumDevs();
    [DllImport(Dll)] private static extern uint midiInGetDevCapsW(nuint id, [Out] byte[] caps, uint size);
    [DllImport(Dll)] private static extern uint midiOutGetDevCapsW(nuint id, [Out] byte[] caps, uint size);
    [DllImport(Dll)] private static extern uint midiInOpen(out nint h, uint id, Callback fn, nint data, uint flags);
    [DllImport(Dll)] private static extern uint midiOutOpen(out nint h, uint id, Callback fn, nint data, uint flags);
    [DllImport(Dll)] private static extern uint midiInPrepareHeader(nint h, nint header, int size);
    [DllImport(Dll)] private static extern uint midiInUnprepareHeader(nint h, nint header, int size);
    [DllImport(Dll)] private static extern uint midiInAddBuffer(nint h, nint header, int size);
    [DllImport(Dll)] private static extern uint midiInStart(nint h);
    [DllImport(Dll)] private static extern uint midiInReset(nint h);
    [DllImport(Dll)] private static extern uint midiInClose(nint h);
    [DllImport(Dll)] private static extern uint midiOutPrepareHeader(nint h, nint header, int size);
    [DllImport(Dll)] private static extern uint midiOutUnprepareHeader(nint h, nint header, int size);
    [DllImport(Dll)] private static extern uint midiOutLongMsg(nint h, nint header, int size);
    [DllImport(Dll)] private static extern uint midiOutShortMsg(nint h, uint value);
    [DllImport(Dll)] private static extern uint midiOutReset(nint h);
    [DllImport(Dll)] private static extern uint midiOutClose(nint h);
}
