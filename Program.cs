using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using System.Reflection;
using System.Text.Json;
using System.Runtime.InteropServices;
using System.Collections.Concurrent;

static class Program
{
    [STAThread]
    static void Main(string[] args)
    {
        ApplicationConfiguration.Initialize();
        if (InstrumentBridge.RunChild(args)) return;
        using var single = new Mutex(true, "Local\\Td27KitStudio09" +
#if DEBUG
         "-dev"
#else
   ""
#endif
         , out var ok);
        if (!ok) { MessageBox.Show("TD-27 Editor is already running.\nTD-27 Editor ist bereits geöffnet."); return; }
        Application.Run(new EditorForm());
    }
}

sealed class EditorForm : Form
{
    [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr hwnd, int attribute, ref int value, int size);
    readonly WebView2 web = new() { Dock = DockStyle.Fill, DefaultBackgroundColor = Color.FromArgb(16, 19, 23) };
    MidiPort? port;
    LearnSpeech? speech;
    long speechId;
#if DEBUG
    object? simulatedSpeech;
#endif
    readonly LiveInstrument instrument;
    readonly UsbAudio audio;
    readonly StudioBridge files;
    CoreWebView2? edge;
    Rectangle? stageRestore;
    FormWindowState stageState;
    void ShowStage(bool enabled)
    {
        if (!enabled) instrument.ClearStageKey();
        if (test || enabled == stageRestore.HasValue) return;
        if (enabled)
        {
            var screen = Screen.FromControl(this);
            stageState = WindowState;
            stageRestore = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
            WindowState = FormWindowState.Normal;
            FormBorderStyle = FormBorderStyle.None;
            Bounds = screen.Bounds;
        }
        else if (stageRestore is Rectangle bounds)
        {
            FormBorderStyle = FormBorderStyle.Sizable;
            Bounds = bounds;
            WindowState = stageState;
            stageRestore = null;
        }
    }
    const string home = "https://td27.local/";
#if DEBUG
    readonly bool test = Environment.GetCommandLineArgs().Contains("--test");
#else
 readonly bool test = false;
#endif
    public EditorForm()
    {
        instrument = new LiveInstrument(this, Reply);
        audio = new UsbAudio(Reply, test, this);
        files = new StudioBridge(Reply, test, this, instrument, () => port != null, () => audio.Active);
        Text = "TD-27 Editor    ·    Kit Studio"; Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        BackColor = Color.FromArgb(16, 19, 23); StartPosition = FormStartPosition.CenterScreen;
        var s = Screen.PrimaryScreen!.WorkingArea;
        MinimumSize = new Size(Math.Min(960, s.Width), Math.Min(620, s.Height));
        Size = new Size(Math.Min(s.Width, 1580), Math.Min(s.Height, 995));
        if (!test && (s.Width <= 1600 || s.Height <= 1000)) WindowState = FormWindowState.Maximized;
        if (test) { StartPosition = FormStartPosition.Manual; Location = new Point(-2300, 0); Size = new Size(1480, 924); ShowInTaskbar = false; }
        Controls.Add(web);
        FormClosing += (_, e) =>
        {
            if (e.CloseReason != CloseReason.UserClosing) return;
            if (audio.ChangingFolder || files.Working) { e.Cancel = true; return; }
            if (!audio.Capturing) return;
            e.Cancel = true;
            Reply(new { type = "usbClose" });
        };
        FormClosed += (_, _) => { audio.Dispose(); CloseSpeech(); port?.Dispose(); instrument.Dispose(); web.Dispose(); };
        Shown += async (_, _) =>
        {
            int dark = 1; DwmSetWindowAttribute(Handle, 20, ref dark, 4);
            try { await StartWeb(); }
            catch (Exception x) { if (test) File.WriteAllText("error.log", x.ToString()); else MessageBox.Show("Could not start the editor. Please check Microsoft Edge WebView2 Runtime.\nBitte die WebView2 Runtime prüfen.\n\n" + x.Message, Text); Close(); }
        };
    }
    async Task StartWeb()
    {
        var path = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "TD27-KitStudio", test ? "Test" : "Profile");
        var env = await CoreWebView2Environment.CreateAsync(null, path);
        await web.EnsureCoreWebView2Async(env);
        edge = web.CoreWebView2;
        edge.Settings.AreBrowserAcceleratorKeysEnabled = false;
        edge.Settings.AreDefaultContextMenusEnabled = false;
        edge.Settings.AreDevToolsEnabled = test;
        edge.Settings.IsStatusBarEnabled = false;
        edge.Settings.IsPasswordAutosaveEnabled = false;
        edge.Settings.IsGeneralAutofillEnabled = false;
        edge.Settings.IsZoomControlEnabled = false;
        edge.Settings.IsPinchZoomEnabled = false;
        edge.NewWindowRequested += (_, a) => a.Handled = true;
        edge.NavigationStarting += (_, a) =>
        {
            if (audio.Active || files.Working || (a.Uri != home && a.Uri != home + "index.html")) a.Cancel = true;
            else { ShowStage(false); CloseSpeech(); }
        };
        edge.AddWebResourceRequestedFilter("https://*/*", CoreWebView2WebResourceContext.All, CoreWebView2WebResourceRequestSourceKinds.All);
        edge.WebResourceRequested += (_, a) =>
        {
            var url = a.Request.Uri;
            var f = url.StartsWith(home, StringComparison.Ordinal) ? url.Substring(home.Length) : "!";
            if (f == "") f = "index.html";
            var data = Assembly.GetExecutingAssembly().GetManifestResourceStream("ui." + f);
            var mime = Path.GetExtension(f) switch { ".css" => "text/css", ".js" => "text/javascript", _ => "text/html" };
            a.Response = env.CreateWebResourceResponse(data ?? Stream.Null, data != null ? 200 : 404, data != null ? "OK" : "Not found", "Content-Type: " + mime + "; charset=utf-8\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nContent-Security-Policy: default-src 'self'; connect-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src data: blob:; media-src blob: data:; object-src 'none'; frame-src 'none'");
        };
        edge.DownloadStarting += (_, a) =>
        {
            var name = Path.GetFileName(a.ResultFilePath);
            if (!new[] { ".td27", ".td27kit", ".td27groove", ".mid", ".wav", ".zip", ".txt" }.Contains(Path.GetExtension(name).ToLowerInvariant())) { a.Cancel = true; return; }
            a.Handled = true;
#if DEBUG
            if (test) { a.ResultFilePath = Path.GetFullPath("download-" + name); return; }
#endif
            var deferral = a.GetDeferral();
            BeginInvoke(() =>
            {
                try
                {
                    using var save = new SaveFileDialog { FileName = name, DefaultExt = Path.GetExtension(name).TrimStart('.'), RestoreDirectory = true, OverwritePrompt = true };
                    if (save.ShowDialog(this) == DialogResult.OK) a.ResultFilePath = save.FileName;
                    else a.Cancel = true;
                }
                finally { deferral.Complete(); }
            });
        };
        edge.WebMessageReceived += (_, a) =>
        {
            if (!a.Source.StartsWith(home, StringComparison.Ordinal)) return;
            try
            {
                using var j = JsonDocument.Parse(a.WebMessageAsJson); var p = j.RootElement;
                var cmd = p.GetProperty("cmd").GetString();
                if (cmd == "planPdf") { _ = SavePlanPdfAsync(p, env); return; }
                if (cmd == "studioFiles")
                {
                    files.Command(p.Clone(), audio.Capturing);
                    return;
                }
                if (cmd == "usbAudio")
                {
                    audio.Command(p, instrument.IsRunning);
                    return;
                }
                if (cmd is "learnSpeak" or "learnSilence")
                {
                    SpeechCommand(cmd, p);
                    return;
                }
                if (cmd != null && cmd.StartsWith("vst", StringComparison.Ordinal))
                {
                    if (cmd == "vstStageKey" && !stageRestore.HasValue) return;
                    if (!test || cmd == "vstList") instrument.Command(cmd, p, port != null, audio.Active);
                    return;
                }
                switch (cmd)
                {
                    case "stageFullscreen": ShowStage(p.GetProperty("value").GetBoolean()); break;
                    case "ports": Reply(new { type = "ports", inputs = MidiPort.Inputs(), outputs = MidiPort.Outputs() }); break;
                    case "close": Disconnect(); Reply(new { type = "closed" }); break;
                    case "open":
                        Disconnect(); if (test) throw new Exception("Test");
                        instrument.BeforeEditorConnect();
                        var token = Guid.NewGuid(); current = token;
                        port = new MidiPort(packet =>
                        {
                            instrument.FromEditor(packet);
                            Dispatch(token, () => Reply(new { type = "midi", bytes = packet.Select(b => (int)b).ToArray() }));
                        },
                         error => Dispatch(token, () => { Disconnect(); Reply(new { type = "error", error }); }));
                        port.Open(p.GetProperty("input").GetInt32(), p.GetProperty("output").GetInt32()); Reply(new { type = "open" }); break;
                    case "send":
                        if (port == null) return;
                        var bytes = p.GetProperty("bytes").EnumerateArray().Select(v => v.GetByte()).ToArray();
                        if (bytes.Length <= 512 && bytes.Length > 1 && (bytes[0] is >= 0x80 and < 0xA0 or >= 0xC0 and < 0xD0 ||
                          (bytes[0] == 0xf0 && bytes[^1] == 0xf7 && (bytes[1] == 0x7e || (bytes.Length >= 14 && bytes[1] == 0x41 && bytes[3] == 0 && bytes[4] == 0 && bytes[5] == 0 && bytes[6] == 0x63 && bytes[7] is 0x11 or 0x12))))) port.Send(bytes);
                        break;
                    case "zoom": web.ZoomFactor = Math.Clamp(p.GetProperty("value").GetDouble(), 0.55, 1.8); break;
                }
            }
            catch (Exception e) { Disconnect(); Reply(new { type = "error", error = e.Message }); }
        };
        web.Resize += (_, _) => Fit(); Fit();
        edge.NavigationCompleted += (_, a) =>
        {
            if (a.IsSuccess) Reply(new { type = "runtimeInfo", os = Environment.OSVersion.Version.ToString(),
                runtime = Environment.Version.ToString(), webview = env.BrowserVersionString, build = Application.ProductVersion });
        };
#if DEBUG
        if (test) edge.NavigationCompleted += async (_, a) =>
        {
            try { await Task.Delay(650); await RunTests(); } catch (Exception x) { File.WriteAllText("error.log", x.ToString()); }
            Close();
        };
#endif
        edge.Navigate(home);
    }
    bool savingPlanPdf;
    async Task SavePlanPdfAsync(JsonElement request, CoreWebView2Environment environment)
    {
        if (savingPlanPdf) return;
        savingPlanPdf = true;
        string status = "error";
        try
        {
            // Read the message before the event handler disposes its JsonDocument.
            string? lang = request.GetProperty("lang").GetString();
            int slot = request.GetProperty("slot").GetInt32();
            if (lang is not ("de" or "en") || slot is < 1 or > 100) return;

            var view = edge!;
            if (await view.ExecuteScriptAsync("!!document.querySelector('dialog[open] .planSheet')") != "true") return;
            var settings = environment.CreatePrintSettings();
            settings.Orientation = CoreWebView2PrintOrientation.Portrait;
            settings.PageWidth = 210.0 / 25.4;
            settings.PageHeight = 297.0 / 25.4;
            settings.ScaleFactor = 1;
            settings.MarginTop = settings.MarginBottom = settings.MarginLeft = settings.MarginRight = 0;
            settings.ShouldPrintHeaderAndFooter = false;
            settings.ShouldPrintBackgrounds = true;

            // Snapshot the displayed layout before the file picker can delay the save.
            using var pdf = await view.PrintToPdfStreamAsync(settings);
            using var bytes = new MemoryStream();
            pdf.CopyTo(bytes);
            if (!bytes.GetBuffer().AsSpan(0, (int)bytes.Length).StartsWith("%PDF-"u8)) return;

            string destination;
#if DEBUG
            if (test) destination = Path.GetFullPath($"plan-{slot}.pdf");
            else
#endif
            {
                // Leave the WebView2 callback before starting a modal message loop.
                await Task.Yield();
                if (IsDisposed || Disposing) return;
                using var save = new SaveFileDialog
                {
                    Title = lang == "de" ? "Belegungsplan als PDF speichern" : "Save wiring plan as PDF",
                    FileName = lang == "de" ? $"TD-27-Belegungsplan-Kit-{slot}.pdf" : $"TD-27-Wiring-Plan-Kit-{slot}.pdf",
                    Filter = "PDF (*.pdf)|*.pdf", DefaultExt = "pdf", AddExtension = true,
                    RestoreDirectory = true, OverwritePrompt = true
                };
                if (save.ShowDialog(this) != DialogResult.OK) { status = "cancel"; return; }
                destination = save.FileName;
                if (!string.Equals(Path.GetExtension(destination), ".pdf", StringComparison.OrdinalIgnoreCase)) return;
            }
            // Keep a previous export intact if the new PDF cannot be written in full.
            var temp = Path.Combine(Path.GetDirectoryName(destination)!, Path.GetRandomFileName());
            bytes.Position = 0;
            var file = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None, 65536, true);
            try
            {
                await using (file) await bytes.CopyToAsync(file);
                File.Move(temp, destination, true);
            }
            catch { File.Delete(temp); throw; }
            status = "saved";
        }
        catch (Exception) { /* PDF errors must never reach the MIDI disconnect handler. */ }
        finally
        {
            savingPlanPdf = false;
            try { if (!IsDisposed && !Disposing) Reply(new { type = "planPdf", status }); }
            catch (Exception) when (IsDisposed || Disposing || web.IsDisposed) { }
        }
    }
    Guid current;
    void Disconnect() { SilenceSpeech(); current = Guid.Empty; var x = port; port = null; x?.Dispose(); if (x != null) instrument.OnDisconnect(); }
    void CloseSpeech() { SilenceSpeech(); var old = speech; speech = null; old?.Dispose(); }
    void SilenceSpeech()
    {
        speechId = 0;
#if DEBUG
        simulatedSpeech = null;
#endif
        speech?.Silence();
    }
#if DEBUG
    async Task CompleteTestVoice(long id, object cue)
    {
        await Task.Delay(100);
        if (simulatedSpeech == cue && !IsDisposed && speechId == id)
            Reply(new { type = "learnVoice", id, status = "done" });
    }
#endif
    void SpeechCommand(string cmd, JsonElement p)
    {
        long id = 0;
        try
        {
            if (cmd == "learnSilence") { SilenceSpeech(); return; }
            id = p.GetProperty("id").GetInt64();
            var text = p.GetProperty("text").GetString();
            var lang = p.GetProperty("lang").GetString();
            int volume = p.GetProperty("volume").GetInt32();
            bool completion = p.TryGetProperty("completion", out var flag) && flag.GetBoolean();
            if (id <= 0 || lang is not ("en" or "de") || volume is < 0 or > 100 ||
                string.IsNullOrWhiteSpace(text) || text.Length > LearnSpeech.MaxTextLength || text.Any(char.IsControl))
                throw new ArgumentException();
            speechId = id;
#if DEBUG
            if (test)
            {
                simulatedSpeech = new object();
                Reply(new { type = "learnVoice", id, status = "ok" });
                if (completion) _ = CompleteTestVoice(id, simulatedSpeech);
                return;
            }
#endif
            if (speech == null)
            {
                LearnSpeech? owner = null;
                speech = owner = new LearnSpeech((cueId, status) =>
                {
                    try
                    {
                        BeginInvoke(() =>
                        {
                            if (speech == owner && speechId == cueId && !IsDisposed)
                                Reply(new { type = "learnVoice", id = cueId, status });
                        });
                    }
                    catch (InvalidOperationException) { } // editor closed
                });
            }
            speech.Speak(id, text, lang, volume, completion);
        }
        catch (Exception)
        {
            // A bad announcement must never reach the MIDI disconnect handler.
            SilenceSpeech();
            Reply(new { type = "learnVoice", id, status = "error" });
        }
    }
    void Dispatch(Guid token, Action a) { try { if (!IsDisposed && IsHandleCreated) BeginInvoke(() => { if (current == token) a(); }); } catch (InvalidOperationException) { } }
    void Fit() { var dpi = DeviceDpi / 96.0; web.ZoomFactor = Math.Clamp(Math.Min(web.Width / dpi / 1130, web.Height / dpi / 680), 0.50, 1); }
    void Reply(object obj) => edge?.PostWebMessageAsJson(JsonSerializer.Serialize(obj));
#if DEBUG
    async Task RunTests()
    {
        await File.WriteAllTextAsync("checks.txt", "");
        foreach (var step in File.ReadAllLines("checks.js"))
        {
            if (string.IsNullOrWhiteSpace(step)) continue;
            if (step.StartsWith("shot "))
            {
                await Task.Delay(200); using var file = File.Create(step.Substring(5) + ".png"); await edge!.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, file);
            }
            else if (step.StartsWith("wait ")) await Task.Delay(int.Parse(step.Substring(5)));
            else if (step.StartsWith("size ")) { var v = step.Split(' '); Size = new Size(int.Parse(v[1]), int.Parse(v[2])); await Task.Delay(180); }
            else
            {
                var result = await edge!.ExecuteScriptAsync("(()=>{try{return (" + step + ")}catch(e){return 'FAIL '+e.stack}})()");
                await File.AppendAllTextAsync("checks.txt", result + "\n");
            }
        }
    }
#endif
}
