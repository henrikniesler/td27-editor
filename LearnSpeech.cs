using System.Globalization;
using System.Runtime.InteropServices;

// Keep SAPI activation and device I/O off the MIDI/UI thread. This is a
// single replaceable cue, not a playback queue. Null requests silence.
sealed class LearnSpeech : IDisposable
{
    sealed record Cue(long Id, string Text, string Language, int Volume, bool Completion);
    internal const int MaxTextLength = 1200;
    const int AsyncPlainTextPurge = 1 | 2 | 16; // SVSFlagsAsync, SVSFPurgeBeforeSpeak, SVSFIsNotXML
    readonly object gate = new();
    readonly Action<long, string> report;
    readonly Thread worker;
    Cue? latest;
    bool closed;

    public LearnSpeech(Action<long, string> report)
    {
        this.report = report;
        worker = new Thread(Run) { Name = "TD-27 pad announcements", IsBackground = true };
        worker.Start();
    }

    public void Speak(long id, string text, string language, int volume, bool completion = false) =>
        Post(new Cue(id, text, language, volume, completion));

    public void Silence() => Post(null);

    void Post(Cue? cue)
    {
        lock (gate)
        {
            if (closed) return;
            latest = cue;
            Monitor.Pulse(gate);
        }
    }

    public void Dispose()
    {
        lock (gate)
        {
            closed = true;
            latest = null;
            Monitor.Pulse(gate);
        }
        worker.Join(250);
    }

    bool Current(Cue cue)
    {
        lock (gate) return !closed && ReferenceEquals(latest, cue);
    }

    void Run()
    {
        Cue? current = null;
        dynamic? voice = null;
        string? selected = null;
        try
        {
            while (true)
            {
                lock (gate)
                {
                    while (!closed && ReferenceEquals(latest, current)) Monitor.Wait(gate);
                    if (closed) return;
                    current = latest;
                }
                string status;
                try
                {
                    if (current == null)
                    {
                        voice?.Speak("", AsyncPlainTextPurge);
                        continue;
                    }
                    voice ??= Activator.CreateInstance(Type.GetTypeFromProgID("SAPI.SpVoice", true)!)!;
                    if (selected != current.Language)
                    {
                        if (selected != null) voice.Speak("", AsyncPlainTextPurge);
                        selected = SelectVoice((object)voice, current.Language) ? current.Language : null;
                    }
                    if (!Current(current)) continue; // interrupted during a cold start
                    if (selected == null) status = "missing";
                    else
                    {
                        SpeakPlain((object)voice, current.Text, current.Volume);
                        status = "ok";
                        if (current.Completion)
                        {
                            if (!Current(current)) continue;
                            report(current.Id, status);
                            // Poll only this worker. Short waits let a replacement
                            // or silence purge even a long checklist instruction.
                            if (!WaitForPlayback((object)voice, () => Current(current))) continue;
                            status = "done";
                        }
                    }
                }
                catch (Exception)
                {
                    ReleaseVoice((object?)voice);
                    voice = null;
                    selected = null;
                    status = "error";
                }
                if (current != null && Current(current)) report(current.Id, status);
            }
        }
        finally { ReleaseVoice((object?)voice); }
    }

    // SAPI Language is a list of hexadecimal Windows language IDs. Accept
    // regional variants, but never silently substitute a different language.
    internal static bool SelectVoice(dynamic voice, string language)
    {
        int primary = language switch { "de" => 7, "en" => 9, _ => -1 };
        dynamic tokens = voice.GetVoices();
        try
        {
            for (int i = 0; i < tokens.Count; i++)
            {
                dynamic token = tokens.Item(i);
                try
                {
                    string ids = token.GetAttribute("Language");
                    foreach (string value in ids.Split(';'))
                    {
                        if (int.TryParse(value, NumberStyles.HexNumber, CultureInfo.InvariantCulture, out var id)
                            && (id & 0x3ff) == primary)
                        {
                            voice.Voice = token;
                            return true;
                        }
                    }
                }
                finally { Marshal.ReleaseComObject((object)token); }
            }
            return false;
        }
        finally { Marshal.ReleaseComObject((object)tokens); }
    }

    internal static void SpeakPlain(dynamic voice, string text, int volume)
    {
        voice.Volume = (short)volume;
        voice.Speak(text, AsyncPlainTextPurge);
    }

    internal static bool WaitForPlayback(dynamic voice, Func<bool> current)
    {
        while (current())
        {
            if (!voice.WaitUntilDone(25)) continue;
            if (!current()) return false;
            dynamic status = voice.Status;
            try { Marshal.ThrowExceptionForHR((int)status.LastHResult); }
            finally { Marshal.ReleaseComObject((object)status); }
            return true;
        }
        return false;
    }

    static void ReleaseVoice(dynamic? voice)
    {
        if (voice == null) return;
        try { voice.Speak("", AsyncPlainTextPurge); } catch (Exception) { }
        try { Marshal.ReleaseComObject((object)voice); } catch (Exception) { }
    }
}
