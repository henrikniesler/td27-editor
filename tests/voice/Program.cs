using System.Runtime.InteropServices;

// dotnet run --project tests/voice/Voice.csproj
// Exercise the real asynchronous SAPI implementation without speaker output.
foreach (string lang in new[] { "en", "de" })
{
    dynamic voice = Activator.CreateInstance(Type.GetTypeFromProgID("SAPI.SpVoice", true)!)!;
    dynamic stream = Activator.CreateInstance(Type.GetTypeFromProgID("SAPI.SpMemoryStream", true)!)!;
    try
    {
        if (LearnSpeech.SelectVoice((object)voice, "unknown"))
            throw new Exception("Unexpected language fallback");
        if (!LearnSpeech.SelectVoice((object)voice, lang))
        {
            Console.WriteLine($"SKIP | No local {lang} voice");
            continue;
        }
        voice.AudioOutputStream = stream;
        if (voice.AudioOutputStream == null) throw new Exception("No memory output");
        string cue = lang == "en" ? "Read the kit. " : "Kit einlesen. ";
        string text = string.Concat(Enumerable.Repeat(cue, 85)) + "Check now.";
        if (text.Length != LearnSpeech.MaxTextLength) throw new Exception("Cue length");
        LearnSpeech.SpeakPlain((object)voice, text, 65);
        if (LearnSpeech.WaitForPlayback((object)voice, () => false))
            throw new Exception("Superseded cue completed");
        LearnSpeech.SpeakPlain((object)voice, text, 65);
        using var limit = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        if (!LearnSpeech.WaitForPlayback((object)voice, () => !limit.IsCancellationRequested))
            throw new Exception("SAPI completion timeout");
        byte[] audio = stream.GetData();
        if (audio.Length < 100000 || audio.Count(x => x != 0) < 10000)
            throw new Exception("Missing or silent SAPI output");
        Console.WriteLine($"PASS | {lang} · {text.Length} characters · {audio.Length} bytes in memory");
    }
    finally
    {
        Marshal.ReleaseComObject((object)voice);
        Marshal.ReleaseComObject((object)stream);
    }
}
