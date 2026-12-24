using System.Diagnostics;
using System.Drawing.Drawing2D;
using System.Globalization;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using Microsoft.Win32;

namespace FujiLit.Desktop;

/// The FujiLit window: frameless (the page draws the 40px title bar, DESIGN.md 4.3) but still a real
/// WS_THICKFRAME/WS_CAPTION window, so Windows keeps rounded corners, the shadow, Snap, Aero Shake and the
/// left/right/bottom resize borders. Only the caption is removed (WM_NCCALCSIZE).
///
/// Two small areas are cut out of the web view (SetWindowRgn) and handled natively, because the WebView2 child
/// window would otherwise swallow WM_NCHITTEST:
///  - a 6px strip along the top edge (not when maximised) that returns HTTOP / HTTOPLEFT / HTTOPRIGHT, painted in
///    the page's title-bar colour with its 1px --plate-edge line;
///  - the page's maximise button rectangle (reported by HostBridge.js), which returns HTMAXBUTTON so hovering it
///    shows Windows 11 Snap Layouts. The button is drawn here to the same spec as the page's buttons.
public sealed class MainWindow : Form
{
    static readonly Size LogicalSize = new(1280, 820);
    static readonly Size LogicalMinSize = new(960, 640);
    const int TopResizeLogical = 6;
    static readonly string StateFile = Path.Combine(Paths.DataDir, "window.json");

    readonly ServerHost _server;
    readonly HostOptions _options;
    readonly WebView2 _web;
    bool _webReady, _serverReady, _navigated;

    // native-drawn pieces
    RectangleF _maxRectCss = RectangleF.Empty; // from the page, CSS px
    Rectangle _maxRect = Rectangle.Empty;      // client px
    bool _maxHover, _maxPressed, _trackingNc;
    Color _barBg, _fg, _fgInactive, _hover, _pressed, _edge;

    sealed record SavedWindow(int X, int Y, int Width, int Height, bool Maximized);

    public MainWindow(ServerHost server, HostOptions options)
    {
        _server = server;
        _options = options;
        Text = "FujiLit";
        StartPosition = FormStartPosition.Manual;
        AutoScaleMode = AutoScaleMode.None; // sizes are scaled by hand from DeviceDpi
        FormBorderStyle = FormBorderStyle.Sizable;
        DoubleBuffered = true;
        KeyPreview = false;
        try
        {
            using var ico = Assembly.GetExecutingAssembly().GetManifestResourceStream("FujiLit.ico");
            if (ico != null) Icon = new Icon(ico);
        }
        catch { }
        ApplyThemeDefaults(SystemUsesDarkTheme());

        _web = new WebView2 { Dock = DockStyle.Fill, DefaultBackgroundColor = BackColor, TabIndex = 0 };
        Controls.Add(_web);

        Load += (_, _) => RestoreWindowState();
        Shown += async (_, _) => await StartAsync();
        FormClosing += OnFormClosing;
        Resize += (_, _) => { UpdateNativeRegions(); PostWindowState(); };
        SystemEvents.UserPreferenceChanged += OnUserPreferenceChanged;
        _server.Exited += code => { try { BeginInvoke(() => OnServerExited(code)); } catch { } };
    }

    float DpiScale => DeviceDpi / 96f;
    // CSS px -> client px: display scaling times the app's own zoom (Ctrl + / -).
    float PageScale => DpiScale * (float)(_web?.ZoomFactor ?? 1.0);
    int Px(int logical) => (int)Math.Round(logical * DpiScale);
    int TopResize => WindowState == FormWindowState.Normal ? Px(TopResizeLogical) : 0;

    // =====================================================================================================
    // startup: window and web view first (plate painted at once), server in parallel, navigate when both ready
    // =====================================================================================================

    async Task StartAsync()
    {
        var webTask = InitWebViewAsync();
        var serverTask = StartServerAsync();
        await Task.WhenAll(webTask, serverTask);
    }

    async Task StartServerAsync()
    {
        while (true)
        {
            try
            {
                await _server.StartAsync(null, CancellationToken.None);
                _serverReady = true;
                NavigateIfReady();
                return;
            }
            catch (ServerStartException e)
            {
                var tail = e.LogTail.Length > 1500 ? "…" + e.LogTail[^1500..] : e.LogTail;
                var r = MessageBox.Show(this,
                    $"FujiLit couldn't start its local server.\n\n{e.Message}\n\n{tail}\n\nFull log: {ServerHost.LogPath}",
                    "FujiLit", MessageBoxButtons.RetryCancel, MessageBoxIcon.Warning);
                if (r != DialogResult.Retry) { Close(); return; }
            }
        }
    }

    void OnServerExited(int code)
    {
        if (IsDisposed) return;
        var r = MessageBox.Show(this,
            $"FujiLit's local server stopped unexpectedly (exit code {code}).\n\nRestart it?\n\nLog: {ServerHost.LogPath}",
            "FujiLit", MessageBoxButtons.YesNo, MessageBoxIcon.Warning);
        if (r != DialogResult.Yes) { Close(); return; }
        _serverReady = false;
        _navigated = false;
        _ = StartServerAsync();
    }

    async Task InitWebViewAsync()
    {
        try
        {
            Directory.CreateDirectory(Paths.DataDir);
            // User data (cookies, localStorage, cache) lives in %LOCALAPPDATA%\FujiLit\EBWebView.
            var env = await CoreWebView2Environment.CreateAsync(null, Paths.DataDir);
            await _web.EnsureCoreWebView2Async(env);
        }
        catch (WebView2RuntimeNotFoundException)
        {
            var r = MessageBox.Show(this,
                "FujiLit needs the Microsoft Edge WebView2 Runtime, which isn't installed.\n\nOpen the download page now?",
                "FujiLit", MessageBoxButtons.YesNo, MessageBoxIcon.Warning);
            if (r == DialogResult.Yes) OpenExternal("https://developer.microsoft.com/microsoft-edge/webview2/");
            Close();
            return;
        }
        catch (Exception e)
        {
            MessageBox.Show(this, "FujiLit couldn't create its window: " + e.Message, "FujiLit", MessageBoxButtons.OK, MessageBoxIcon.Error);
            Close();
            return;
        }

        var core = _web.CoreWebView2;
        var s = core.Settings;
        bool debugTools = IsDebugBuild || Environment.GetEnvironmentVariable("FUJILIT_DEVTOOLS") == "1";
        s.IsNonClientRegionSupportEnabled = true;   // `app-region: drag` on the page's title bar moves the window
        s.AreDevToolsEnabled = debugTools;
        s.AreDefaultContextMenusEnabled = debugTools; // no browser context menu in Release
        s.AreBrowserAcceleratorKeysEnabled = debugTools; // no F5 / Ctrl+F / Ctrl+P / Ctrl+Shift+I in Release (Ctrl+C/V still work)
        // Ctrl + / Ctrl - / Ctrl 0 and Ctrl+mouse wheel zoom the whole app; the level is remembered between launches.
        s.IsZoomControlEnabled = true;
        s.IsPinchZoomEnabled = true;
        string zoomFile = Path.Combine(Paths.DataDir, "zoom.txt");
        try
        {
            if (File.Exists(zoomFile) && double.TryParse(File.ReadAllText(zoomFile).Trim(), System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var z))
                _web.ZoomFactor = Math.Clamp(z, 0.5, 2.5);
        }
        catch { /* first launch or unreadable: stay at 100% */ }
        _web.ZoomFactorChanged += (_, _) =>
        {
            UpdateNativeRegions();
            try { Directory.CreateDirectory(Paths.DataDir); File.WriteAllText(zoomFile, _web.ZoomFactor.ToString("0.###", System.Globalization.CultureInfo.InvariantCulture)); }
            catch { /* not critical */ }
        };
        s.IsStatusBarEnabled = false;
        s.IsSwipeNavigationEnabled = false;
        s.IsBuiltInErrorPageEnabled = true;
        s.IsPasswordAutosaveEnabled = false;
        s.IsGeneralAutofillEnabled = false;

        string bridge = ReadResource("HostBridge.js");
        if (Environment.GetEnvironmentVariable("FUJILIT_TESTBAR") == "1") bridge = "window.__fujilitTestBar = true;\n" + bridge;
        await core.AddScriptToExecuteOnDocumentCreatedAsync(bridge);

        core.NewWindowRequested += (_, e) => { e.Handled = true; OpenExternal(e.Uri); };
        core.NavigationStarting += (_, e) =>
        {
            if (IsAppUri(e.Uri) || e.Uri.StartsWith("about:", StringComparison.OrdinalIgnoreCase) || e.Uri.StartsWith("data:", StringComparison.OrdinalIgnoreCase)) return;
            e.Cancel = true;
            OpenExternal(e.Uri); // "View original" and any other outside link -> default browser
        };
        core.NavigationCompleted += (_, _) => PostWindowState();
        core.DocumentTitleChanged += (_, _) =>
        {
            var t = core.DocumentTitle;
            Text = string.IsNullOrWhiteSpace(t) || t.StartsWith("http", StringComparison.OrdinalIgnoreCase) || t.StartsWith("data:", StringComparison.OrdinalIgnoreCase) ? "FujiLit" : t;
        };
        core.WebMessageReceived += OnWebMessage;
        core.ProcessFailed += (_, e) =>
        {
            if (e.ProcessFailedKind is CoreWebView2ProcessFailedKind.RenderProcessExited or CoreWebView2ProcessFailedKind.RenderProcessUnresponsive)
                BeginInvoke(() => { try { _web.Reload(); } catch { } });
        };

        _webReady = true;
        if (!_serverReady) core.NavigateToString(PlaceholderHtml());
        NavigateIfReady();
    }

    void NavigateIfReady()
    {
        if (!_webReady || !_serverReady || _navigated || _web.CoreWebView2 == null) return;
        _navigated = true;
        _web.CoreWebView2.Navigate(_server.Url + "/");
    }

    bool IsAppUri(string uri) =>
        uri.Equals(_server.Url, StringComparison.OrdinalIgnoreCase) || uri.StartsWith(_server.Url + "/", StringComparison.OrdinalIgnoreCase);

    static bool IsDebugBuild =>
#if DEBUG
        true;
#else
        false;
#endif

    static string ReadResource(string name)
    {
        using var s = Assembly.GetExecutingAssembly().GetManifestResourceStream(name) ?? throw new InvalidOperationException(name + " missing");
        using var r = new StreamReader(s);
        return r.ReadToEnd();
    }

    /// Painted while the server starts: the plate L (title bar + sidebar) and the content ground, nothing else.
    string PlaceholderHtml()
    {
        bool dark = SystemUsesDarkTheme();
        string plate = dark ? "#232524" : "#d9dbd9", ground = dark ? "#161716" : "#f3f4f3", label = dark ? "#a9aba6" : "#5c5f5b";
        string edge = dark ? "rgba(255,255,255,.08)" : "rgba(255,255,255,.7)", hair = dark ? "rgba(255,255,255,.10)" : "rgba(0,0,0,.14)";
        return $$"""
            <!doctype html><html><head><meta charset="utf-8"><title>FujiLit</title><style>
            html,body{margin:0;height:100%;background:{{ground}};overflow:hidden;font:600 12px/1 "Segoe UI Variable Text","Segoe UI",system-ui,sans-serif;cursor:default;user-select:none}
            .bar{position:fixed;inset:0 0 auto 0;height:40px;background:{{plate}};box-shadow:inset 0 1px 0 {{edge}};border-bottom:1px solid {{hair}};box-sizing:border-box;
                 display:flex;align-items:center;padding-left:16px;gap:8px;color:{{label}};letter-spacing:.14em;app-region:drag;-webkit-app-region:drag}
            .side{position:fixed;top:40px;left:0;bottom:0;width:220px;background:{{plate}};border-right:1px solid {{hair}}}
            .msg{position:fixed;left:220px;right:0;top:50%;text-align:center;color:{{label}};letter-spacing:.02em;font-weight:400;opacity:0;transition:opacity .4s}
            .msg.on{opacity:1}
            </style></head><body>
            <div class="bar"><svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><rect x="1" y="3" width="14" height="11" rx="2" fill="#0b0b0a"/><path d="M3 6h10v6H3z" fill="#1f5c4f"/><path d="M13 6v6H3z" fill="#d9722e"/><circle cx="8" cy="4.6" r="1" fill="#d93a34"/></svg>FUJILIT</div>
            <div class="side"></div><div class="msg" id="m">Starting FujiLit…</div>
            <script>setTimeout(()=>document.getElementById('m').classList.add('on'),1500)</script>
            </body></html>
            """;
    }

    // =====================================================================================================
    // page <-> host messages
    // =====================================================================================================

    void OnWebMessage(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        if (!IsAppUri(e.Source) && !e.Source.StartsWith("data:", StringComparison.OrdinalIgnoreCase)) return;
        try
        {
            using var doc = JsonDocument.Parse(e.WebMessageAsJson);
            var m = doc.RootElement;
            if (m.ValueKind != JsonValueKind.Object || !m.TryGetProperty("type", out var typeEl)) return;
            switch (typeEl.GetString())
            {
                case "ready":
                    PostWindowState();
                    break;
                case "window": // U1 shell (app.js): { type:"window", action:"minimize"|"maximize"|"close"|"drag"|"ready" }
                    switch (m.TryGetProperty("action", out var a) ? a.GetString() : null)
                    {
                        case "ready": PostWindowState(); break;
                        case "maximize": RunCommand("toggle-maximize"); break;
                        case var other: RunCommand(other); break;
                    }
                    break;
                case "command":
                    RunCommand(m.TryGetProperty("command", out var c) ? c.GetString() : null);
                    break;
                case "open-external":
                    if (m.TryGetProperty("url", out var u) && u.GetString() is string url) OpenExternal(url);
                    break;
                case "max-rect":
                    _maxRectCss = m.TryGetProperty("rect", out var r) && r.ValueKind == JsonValueKind.Object
                        ? new RectangleF(r.GetProperty("x").GetSingle(), r.GetProperty("y").GetSingle(), r.GetProperty("width").GetSingle(), r.GetProperty("height").GetSingle())
                        : RectangleF.Empty;
                    UpdateNativeRegions();
                    break;
                case "colors":
                    if (m.TryGetProperty("colors", out var col)) ApplyPageColors(col);
                    break;
                case "loading": // HostBridge.js relays the shell's 'loading' event; a finished load resets the held-close count
                    if (!(m.TryGetProperty("busy", out var busy) && busy.ValueKind == JsonValueKind.True)) _heldCloses = 0;
                    break;
            }
        }
        catch (Exception ex) { Debug.WriteLine("bad web message: " + ex.Message); }
    }

    void RunCommand(string? command)
    {
        switch (command)
        {
            case "minimize": WindowState = FormWindowState.Minimized; break;
            case "toggle-maximize": ToggleMaximize(); break;
            case "close": Close(); break;
            case "drag":
                // Fallback for pages that can't use app-region: hand the drag to the window manager.
                // Only while the button is still down, or the move loop would start with nothing to end it.
                if ((MouseButtons & MouseButtons.Left) == 0) break;
                ReleaseCapture();
                SendMessage(Handle, WM_NCLBUTTONDOWN, (IntPtr)HTCAPTION, IntPtr.Zero);
                break;
        }
    }

    // =====================================================================================================
    // closing while a load is writing to the camera (review round 2 P1-5)
    // =====================================================================================================
    // Every close goes through here: the page's own close button, Alt+F4, the taskbar's "Close window", the system menu.
    // Closing the window also stops the server (it exits with its parent), which would cut a camera write in half. So:
    //  1st close during a load: held. The page is told (HostBridge "close-held"), which shows the app's own "a load is
    //     running" HUD and offers Close FujiLit when the load ends.
    //  2nd close during the same load: a native question, Wait (default) or Close anyway.
    // "Is a load running" = the page says so (FujiLit.state.loading / components.load.running()) OR the service says the
    // camera is busy (GET /api/camera busy:true), so a hung page can't hide a write. Windows shutdown and Task Manager
    // are never blocked.

    bool _closeConfirmed, _checkingClose;
    int _heldCloses;
    static readonly HttpClient Http = new() { Timeout = TimeSpan.FromMilliseconds(1500) };

    void OnFormClosing(object? sender, FormClosingEventArgs e)
    {
        if (_closeConfirmed || e.CloseReason is CloseReason.WindowsShutDown or CloseReason.TaskManagerClosing
            || !_navigated || _web?.CoreWebView2 == null)
        {
            SaveWindowState();
            return;
        }
        e.Cancel = true;
        if (!_checkingClose) _ = CloseIfIdleAsync();
    }

    async Task CloseIfIdleAsync()
    {
        _checkingClose = true;
        try
        {
            if (!await IsLoadRunningAsync())
            {
                CloseNow();
                return;
            }
            _heldCloses++;
            if (_heldCloses == 1)
            {
                try { _web.CoreWebView2?.PostWebMessageAsJson(JsonSerializer.Serialize(new { type = "close-held" })); } catch { }
                return;
            }
            var r = MessageBox.Show(this,
                "FujiLit is writing to your camera right now.\n\n" +
                "Closing now stops the write part-way, which can leave a slot half-changed. Your slots were backed up first, " +
                "so you could put it back later.\n\nWait for the load to finish?",
                "FujiLit", MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button1);
            // Re-check: the load may have finished while the question was open.
            if (r == DialogResult.No || !await IsLoadRunningAsync()) CloseNow();
        }
        finally { _checkingClose = false; }
    }

    void CloseNow()
    {
        _closeConfirmed = true;
        BeginInvoke(Close);
    }

    async Task<bool> IsLoadRunningAsync()
    {
        var page = PageSaysLoadingAsync();
        var service = ServiceSaysBusyAsync();
        await Task.WhenAll(page, service);
        return page.Result || service.Result;
    }

    async Task<bool> PageSaysLoadingAsync()
    {
        try
        {
            var core = _web?.CoreWebView2;
            if (core == null) return false;
            const string js = "(() => { try { const F = window.FujiLit; return !!(F && ((F.state && F.state.loading) || " +
                              "(F.components && F.components.load && typeof F.components.load.running === 'function' && F.components.load.running()))); } catch (e) { return false; } })()";
            var run = core.ExecuteScriptAsync(js);
            if (await Task.WhenAny(run, Task.Delay(1500)) != run) return false; // hung page: the service check decides
            return (await run).Trim() == "true";
        }
        catch { return false; }
    }

    async Task<bool> ServiceSaysBusyAsync()
    {
        try
        {
            using var doc = JsonDocument.Parse(await Http.GetStringAsync(_server.Url + "/api/camera"));
            return doc.RootElement.TryGetProperty("busy", out var b) && b.ValueKind == JsonValueKind.True;
        }
        catch { return false; }
    }

    void ToggleMaximize() => WindowState = WindowState == FormWindowState.Maximized ? FormWindowState.Normal : FormWindowState.Maximized;

    void PostWindowState()
    {
        if (_web?.CoreWebView2 == null) return;
        bool active = ContainsFocus || ActiveForm == this, maximized = WindowState == FormWindowState.Maximized;
        try
        {
            // HostBridge.js shape, then U1's app.js shape.
            _web.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new { type = "window-state", active, maximized }));
            _web.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new
            {
                type = "window", active,
                state = maximized ? "maximized" : WindowState == FormWindowState.Minimized ? "minimized" : "normal",
            }));
        }
        catch { }
    }

    public void BringToFrontFromSecondInstance()
    {
        if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
        Show();
        Activate();
        SetForegroundWindow(Handle);
    }

    static void OpenExternal(string uri)
    {
        if (!Uri.TryCreate(uri, UriKind.Absolute, out var u) || (u.Scheme != "http" && u.Scheme != "https" && u.Scheme != "mailto")) return;
        try { Process.Start(new ProcessStartInfo(u.AbsoluteUri) { UseShellExecute = true }); } catch { }
    }

    protected override void OnActivated(EventArgs e) { base.OnActivated(e); PostWindowState(); Invalidate(); }
    protected override void OnDeactivate(EventArgs e) { base.OnDeactivate(e); PostWindowState(); Invalidate(); }

    // =====================================================================================================
    // native regions: top resize strip and the Snap-Layouts maximise button
    // =====================================================================================================

    void UpdateNativeRegions()
    {
        if (!IsHandleCreated || _web == null) return;
        var client = ClientRectangle;
        _maxRect = _maxRectCss.IsEmpty || WindowState == FormWindowState.Minimized
            ? Rectangle.Empty
            : Rectangle.Round(new RectangleF(_maxRectCss.X * PageScale, _maxRectCss.Y * PageScale, _maxRectCss.Width * PageScale, _maxRectCss.Height * PageScale));
        if (!_maxRect.IsEmpty) _maxRect.Intersect(client);

        var region = new Region(client);
        if (TopResize > 0) region.Exclude(new Rectangle(0, 0, client.Width, TopResize));
        if (!_maxRect.IsEmpty) region.Exclude(_maxRect);
        var old = _web.Region;
        _web.Region = region;
        old?.Dispose();
        Invalidate();
    }

    protected override void OnPaintBackground(PaintEventArgs e)
    {
        var g = e.Graphics;
        int top = TopResize;
        if (top > 0)
        {
            using var bg = new SolidBrush(_barBg);
            g.FillRectangle(bg, 0, 0, ClientSize.Width, top);
            using var edge = new SolidBrush(Blend(_edge, _barBg));
            g.FillRectangle(edge, 0, 0, ClientSize.Width, Math.Max(1, Px(1) / 1)); // the plate's 1px lighter top edge
        }
        if (!_maxRect.IsEmpty) PaintMaxButton(g);
    }

    protected override void OnPaint(PaintEventArgs e) { /* everything is drawn in OnPaintBackground */ }

    void PaintMaxButton(Graphics g)
    {
        var r = _maxRect;
        using (var bg = new SolidBrush(_barBg)) g.FillRectangle(bg, r);
        if (_maxPressed || _maxHover)
        {
            using var hb = new SolidBrush(Blend(_maxPressed ? _pressed : _hover, _barBg));
            g.FillRectangle(hb, r);
        }
        // The plate's 1px top edge runs through the button too.
        if (r.Top == 0 && WindowState == FormWindowState.Normal)
        {
            using var edge = new SolidBrush(Blend(_edge, _barBg));
            g.FillRectangle(edge, r.Left, 0, r.Width, Math.Max(1, Px(1)));
        }

        bool active = ActiveForm == this || ContainsFocus;
        var color = active ? _fg : _fgInactive;
        int size = Px(10), stroke = Math.Max(1, (int)Math.Floor(DpiScale));
        int x = r.Left + (r.Width - size) / 2, y = r.Top + (r.Height - size) / 2;
        g.SmoothingMode = SmoothingMode.None;
        using var brush = new SolidBrush(color);
        if (WindowState == FormWindowState.Maximized)
        {
            int off = Px(2), inner = size - off;
            StrokeRect(g, brush, x, y + off, inner, inner, stroke);                  // front square
            g.FillRectangle(brush, x + off, y, inner, stroke);                         // back square: top edge
            g.FillRectangle(brush, x + size - stroke, y, stroke, inner);               // back square: right edge
        }
        else
        {
            StrokeRect(g, brush, x, y, size, size, stroke);
        }
    }

    static void StrokeRect(Graphics g, Brush b, int x, int y, int w, int h, int s)
    {
        g.FillRectangle(b, x, y, w, s);
        g.FillRectangle(b, x, y + h - s, w, s);
        g.FillRectangle(b, x, y, s, h);
        g.FillRectangle(b, x + w - s, y, s, h);
    }

    void SetMaxHover(bool hover, bool pressed)
    {
        if (hover == _maxHover && pressed == _maxPressed) return;
        _maxHover = hover;
        _maxPressed = pressed;
        if (!_maxRect.IsEmpty) Invalidate(_maxRect);
    }

    // =====================================================================================================
    // colours
    // =====================================================================================================

    void ApplyThemeDefaults(bool dark)
    {
        // DESIGN.md 7.2 tokens; replaced by the page's computed values once it reports them.
        _barBg = dark ? Hex("#232524") : Hex("#d9dbd9");
        _fg = dark ? Hex("#ecece8") : Hex("#1a1b1a");
        _fgInactive = dark ? Hex("#7f827d") : Hex("#6b6e69");
        _hover = dark ? Color.FromArgb(18, 255, 255, 255) : Color.FromArgb(15, 0, 0, 0);
        _pressed = dark ? Color.FromArgb(31, 255, 255, 255) : Color.FromArgb(26, 0, 0, 0);
        _edge = dark ? Color.FromArgb(20, 255, 255, 255) : Color.FromArgb(179, 255, 255, 255);
        BackColor = _barBg;
        if (IsHandleCreated) ApplyDwmAttributes(dark);
    }

    void ApplyPageColors(JsonElement c)
    {
        Color Get(string name, Color fallback) => c.TryGetProperty(name, out var v) && ParseCss(v.GetString()) is Color col ? col : fallback;
        var bg = Get("bg", _barBg);
        _barBg = bg.A < 255 ? Blend(bg, BackColor) : bg;
        _fg = Get("fg", _fg);
        _fgInactive = Get("fgInactive", _fgInactive);
        _hover = Get("hover", _hover);
        _pressed = Get("pressed", _pressed);
        _edge = Get("edge", _edge);
        BackColor = _barBg;
        Invalidate();
    }

    static Color Hex(string h) => ColorTranslator.FromHtml(h);

    static readonly Regex CssRgb = new(@"rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+%?))?\s*\)", RegexOptions.Compiled);

    static Color? ParseCss(string? s)
    {
        if (string.IsNullOrWhiteSpace(s)) return null;
        var m = CssRgb.Match(s);
        if (!m.Success) return null;
        int C(int i) => Math.Clamp((int)Math.Round(double.Parse(m.Groups[i].Value, CultureInfo.InvariantCulture)), 0, 255);
        double a = 1;
        if (m.Groups[4].Success)
        {
            var v = m.Groups[4].Value;
            a = v.EndsWith('%') ? double.Parse(v[..^1], CultureInfo.InvariantCulture) / 100 : double.Parse(v, CultureInfo.InvariantCulture);
        }
        return Color.FromArgb(Math.Clamp((int)Math.Round(a * 255), 0, 255), C(1), C(2), C(3));
    }

    static Color Blend(Color top, Color under)
    {
        double a = top.A / 255.0;
        return Color.FromArgb(255,
            (int)Math.Round(top.R * a + under.R * (1 - a)),
            (int)Math.Round(top.G * a + under.G * (1 - a)),
            (int)Math.Round(top.B * a + under.B * (1 - a)));
    }

    void OnUserPreferenceChanged(object? sender, UserPreferenceChangedEventArgs e)
    {
        if (e.Category != UserPreferenceCategory.General || !IsHandleCreated) return;
        BeginInvoke(() => ApplyDwmAttributes(SystemUsesDarkTheme()));
    }

    static bool SystemUsesDarkTheme()
    {
        try
        {
            using var k = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize");
            return k?.GetValue("AppsUseLightTheme") is int v && v == 0;
        }
        catch { return true; }
    }

    // =====================================================================================================
    // window state (size/position remembered in %LOCALAPPDATA%\FujiLit\window.json)
    // =====================================================================================================

    void RestoreWindowState()
    {
        // The window rect includes Windows' invisible resize borders; add them so the *visible* window is 1280x820.
        var extra = InvisibleFrame();
        MinimumSize = new Size(Px(LogicalMinSize.Width) + extra.Width, Px(LogicalMinSize.Height) + extra.Height);
        var wa = Screen.FromPoint(Cursor.Position).WorkingArea;
        var size = new Size(Math.Min(Px(LogicalSize.Width) + extra.Width, wa.Width), Math.Min(Px(LogicalSize.Height) + extra.Height, wa.Height));
        var rect = new Rectangle(wa.Left + (wa.Width - size.Width) / 2, wa.Top + (wa.Height - size.Height) / 2, size.Width, size.Height);
        bool max = false;
        try
        {
            if (File.Exists(StateFile) && JsonSerializer.Deserialize<SavedWindow>(File.ReadAllText(StateFile)) is { } st
                && st.Width >= 300 && st.Height >= 200)
            {
                var saved = new Rectangle(st.X, st.Y, st.Width, st.Height);
                // Only restore if a decent piece of the title bar is on some screen.
                var grab = new Rectangle(saved.X + 40, saved.Y, Math.Max(40, saved.Width - 200), 32);
                if (Screen.AllScreens.Any(sc => sc.WorkingArea.IntersectsWith(grab))) rect = saved;
                max = st.Maximized;
            }
        }
        catch { /* corrupt state file: use defaults */ }
        Bounds = rect;
        if (max) WindowState = FormWindowState.Maximized;
    }

    /// Width/height of the invisible resize borders (window rect minus the DWM-visible frame).
    Size InvisibleFrame()
    {
        try
        {
            if (GetWindowRect(Handle, out var wr) && DwmGetWindowAttribute(Handle, DWMWA_EXTENDED_FRAME_BOUNDS, out var vr, Marshal.SizeOf<RECT>()) == 0)
            {
                int w = (wr.right - wr.left) - (vr.right - vr.left), h = (wr.bottom - wr.top) - (vr.bottom - vr.top);
                if (w >= 0 && w < 64 && h >= 0 && h < 64) return new Size(w, h);
            }
        }
        catch { }
        return Size.Empty;
    }

    void SaveWindowState()
    {
        try
        {
            var b = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
            Directory.CreateDirectory(Paths.DataDir);
            File.WriteAllText(StateFile, JsonSerializer.Serialize(new SavedWindow(b.X, b.Y, b.Width, b.Height, WindowState == FormWindowState.Maximized)));
        }
        catch { }
    }

    protected override void OnDpiChanged(DpiChangedEventArgs e)
    {
        base.OnDpiChanged(e);
        MinimumSize = new Size((int)Math.Round(LogicalMinSize.Width * e.DeviceDpiNew / 96f), (int)Math.Round(LogicalMinSize.Height * e.DeviceDpiNew / 96f));
        UpdateNativeRegions();
    }

    // =====================================================================================================
    // Win32 frame handling
    // =====================================================================================================

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        ApplyDwmAttributes(SystemUsesDarkTheme());
        // Recalculate the frame now that WM_NCCALCSIZE removes the caption.
        SetWindowPos(Handle, IntPtr.Zero, 0, 0, 0, 0, SWP_FRAMECHANGED | SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);
    }

    void ApplyDwmAttributes(bool dark)
    {
        int on = dark ? 1 : 0, round = DWMWCP_ROUND;
        try
        {
            DwmSetWindowAttribute(Handle, DWMWA_USE_IMMERSIVE_DARK_MODE, ref on, sizeof(int)); // dark border / system menu
            DwmSetWindowAttribute(Handle, DWMWA_WINDOW_CORNER_PREFERENCE, ref round, sizeof(int));
        }
        catch { /* pre-Windows 11 */ }
    }

    protected override void WndProc(ref Message m)
    {
        switch (m.Msg)
        {
            case WM_NCCALCSIZE when m.WParam != IntPtr.Zero:
            {
                // Let Windows compute the normal frame, then give the caption area back to the client.
                var p = Marshal.PtrToStructure<NCCALCSIZE_PARAMS>(m.LParam);
                int originalTop = p.rgrc0.top;
                base.WndProc(ref m);
                p = Marshal.PtrToStructure<NCCALCSIZE_PARAMS>(m.LParam);
                p.rgrc0.top = originalTop;
                if (IsZoomed(Handle))
                {
                    // A maximised window hangs its frame off-screen; keep the client on the monitor.
                    int dpi = (int)GetDpiForWindow(Handle);
                    p.rgrc0.top += GetSystemMetricsForDpi(SM_CYSIZEFRAME, dpi) + GetSystemMetricsForDpi(SM_CXPADDEDBORDER, dpi);
                }
                Marshal.StructureToPtr(p, m.LParam, false);
                m.Result = IntPtr.Zero;
                return;
            }

            case WM_NCACTIVATE:
                // Stop DefWindowProc repainting the (hidden) caption when focus changes.
                m.LParam = new IntPtr(-1);
                base.WndProc(ref m);
                PostWindowState();
                Invalidate();
                return;

            case WM_NCHITTEST:
            {
                base.WndProc(ref m);
                if ((int)m.Result != HTCLIENT) return;
                var pt = PointToClient(new Point(unchecked((short)(long)m.LParam), unchecked((short)((long)m.LParam >> 16))));
                if (!_maxRect.IsEmpty && _maxRect.Contains(pt)) { m.Result = (IntPtr)HTMAXBUTTON; return; }
                int top = TopResize;
                if (top > 0 && pt.Y < top)
                {
                    int corner = Px(16);
                    m.Result = (IntPtr)(pt.X < corner ? HTTOPLEFT : pt.X >= ClientSize.Width - corner ? HTTOPRIGHT : HTTOP);
                }
                return;
            }

            case WM_NCMOUSEMOVE:
                if ((int)m.WParam == HTMAXBUTTON)
                {
                    SetMaxHover(true, _maxPressed && (MouseButtons & MouseButtons.Left) != 0);
                    if (!_trackingNc)
                    {
                        var tme = new TRACKMOUSEEVENT { cbSize = (uint)Marshal.SizeOf<TRACKMOUSEEVENT>(), dwFlags = TME_LEAVE | TME_NONCLIENT, hwndTrack = Handle };
                        _trackingNc = TrackMouseEvent(ref tme);
                    }
                }
                else SetMaxHover(false, false);
                break; // fall through to DefWindowProc: it drives the Snap Layouts flyout

            case WM_NCMOUSELEAVE:
                _trackingNc = false;
                SetMaxHover(false, false);
                break;

            case WM_NCLBUTTONDOWN when (int)m.WParam == HTMAXBUTTON:
            case WM_NCLBUTTONDBLCLK when (int)m.WParam == HTMAXBUTTON:
                // Handle the click ourselves: DefWindowProc would draw a classic caption button over the page.
                SetMaxHover(true, true);
                m.Result = IntPtr.Zero;
                return;

            case WM_NCLBUTTONUP when (int)m.WParam == HTMAXBUTTON:
                if (_maxPressed) { SetMaxHover(true, false); ToggleMaximize(); }
                m.Result = IntPtr.Zero;
                return;

            case WM_NCRBUTTONUP when (int)m.WParam == HTMAXBUTTON:
                m.Result = IntPtr.Zero;
                return;
        }
        base.WndProc(ref m);
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing) SystemEvents.UserPreferenceChanged -= OnUserPreferenceChanged;
        base.Dispose(disposing);
    }

    // ---------------- interop ----------------

    const int WM_NCCALCSIZE = 0x0083, WM_NCHITTEST = 0x0084, WM_NCACTIVATE = 0x0086, WM_NCMOUSEMOVE = 0x00A0,
        WM_NCLBUTTONDOWN = 0x00A1, WM_NCLBUTTONUP = 0x00A2, WM_NCLBUTTONDBLCLK = 0x00A3, WM_NCRBUTTONUP = 0x00A5, WM_NCMOUSELEAVE = 0x02A2;
    const int HTCLIENT = 1, HTCAPTION = 2, HTMAXBUTTON = 9, HTTOP = 12, HTTOPLEFT = 13, HTTOPRIGHT = 14;
    const int SM_CYSIZEFRAME = 33, SM_CXPADDEDBORDER = 92;
    const uint SWP_NOSIZE = 0x1, SWP_NOMOVE = 0x2, SWP_NOZORDER = 0x4, SWP_NOACTIVATE = 0x10, SWP_FRAMECHANGED = 0x20;
    const uint TME_LEAVE = 0x2, TME_NONCLIENT = 0x10;
    const int DWMWA_USE_IMMERSIVE_DARK_MODE = 20, DWMWA_WINDOW_CORNER_PREFERENCE = 33, DWMWCP_ROUND = 2;

    [StructLayout(LayoutKind.Sequential)] struct RECT { public int left, top, right, bottom; }
    [StructLayout(LayoutKind.Sequential)]
    struct NCCALCSIZE_PARAMS { public RECT rgrc0, rgrc1, rgrc2; public IntPtr lppos; }
    [StructLayout(LayoutKind.Sequential)]
    struct TRACKMOUSEEVENT { public uint cbSize, dwFlags; public IntPtr hwndTrack; public uint dwHoverTime; }

    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr hWnd, IntPtr after, int x, int y, int cx, int cy, uint flags);
    [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr hWnd);
    [DllImport("user32.dll")] static extern uint GetDpiForWindow(IntPtr hWnd);
    [DllImport("user32.dll")] static extern int GetSystemMetricsForDpi(int index, int dpi);
    [DllImport("user32.dll")] static extern bool TrackMouseEvent(ref TRACKMOUSEEVENT tme);
    [DllImport("user32.dll")] static extern bool ReleaseCapture();
    [DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr hWnd, int msg, IntPtr w, IntPtr l);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int value, int size);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr hwnd, int attr, out RECT value, int size);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hWnd, out RECT r);
    const int DWMWA_EXTENDED_FRAME_BOUNDS = 9;
}
