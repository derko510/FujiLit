using System.Reflection;
using System.Runtime.InteropServices;

namespace FujiLit.Desktop;

static class Program
{
    /// Flag that turns this exe into the bundled xe5-studio server (see ServerHost).
    public const string ServerFlag = "--fujilit-server";

    const string InstanceMutex = "Local\\FujiLit.Desktop.SingleInstance"; // the server holds its own "Local\FujiLit.SingleInstance"
    const string ActivateEvent = "Local\\FujiLit.Desktop.Activate";

    [STAThread]
    static int Main(string[] args)
    {
        if (args.Length > 0 && args[0] == ServerFlag) return RunBundledServer(args[1..]);

        using var mutex = new Mutex(true, InstanceMutex, out bool first);
        if (!first)
        {
            // Bring the running window forward instead of opening a second one.
            try { using var ev = EventWaitHandle.OpenExisting(ActivateEvent); ev.Set(); } catch { }
            return 0;
        }
        using var activate = new EventWaitHandle(false, EventResetMode.AutoReset, ActivateEvent);

        Application.SetHighDpiMode(HighDpiMode.PerMonitorV2);
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);

        var options = HostOptions.Parse(args);
        using var server = new ServerHost(options);
        var form = new MainWindow(server, options);

        var waiter = new Thread(() =>
        {
            while (true)
            {
                activate.WaitOne();
                if (form.IsDisposed) return;
                try { form.BeginInvoke(form.BringToFrontFromSecondInstance); } catch { return; }
            }
        }) { IsBackground = true, Name = "activate-listener" };
        waiter.Start();

        Application.Run(form);
        return 0;
    }

    /// Runs the xe5-studio server (referenced assembly "FujiLit") through its own entry point, so every server behaviour
    /// (flags, single-instance mutex, shutdown, parent-pid watchdog) stays owned by the server project. Called via
    /// reflection so the server can change its Program class freely (even to top-level statements).
    static int RunBundledServer(string[] serverArgs)
    {
#if !BUNDLED_SERVER
        Console.Error.WriteLine("This build doesn't bundle the server (Debug). Use --server=dotnet or a Release build.");
        return 3;
#else
        try
        {
            var asm = Assembly.Load("FujiLit.Server");
            var entry = asm.EntryPoint ?? throw new InvalidOperationException("The server assembly has no entry point.");
            object?[] invokeArgs = entry.GetParameters().Length == 0 ? [] : [serverArgs];
            var result = entry.Invoke(null, invokeArgs);
            if (result is Task<int> ti) return ti.GetAwaiter().GetResult();
            if (result is Task t) { t.GetAwaiter().GetResult(); return 0; }
            return result is int code ? code : 0;
        }
        catch (TargetInvocationException e) when (e.InnerException != null)
        {
            Console.Error.WriteLine("FujiLit server crashed: " + e.InnerException);
            return 3;
        }
        catch (Exception e)
        {
            Console.Error.WriteLine("FujiLit server failed to start: " + e);
            return 3;
        }
#endif
    }
}

/// Command-line and environment options for the window process.
public sealed record HostOptions(bool Mock, string Mode, string Url, string? ServerProject, string[] ExtraServerArgs)
{
    public const int DefaultPort = 5185;

    /// Flags: --mock (or XE5_MOCK=1) runs the server with the built-in mock camera.
    ///        --server=dotnet|bundled|external  (or FUJILIT_SERVER) picks how the server is started:
    ///            dotnet   = `dotnet run --project ..\xe5-studio` (default for Debug builds run from a checkout)
    ///            bundled  = this exe re-launched in server mode (default for Release / published)
    ///            external = don't start anything; use a server already listening on the URL
    ///        --url=http://127.0.0.1:5185 (or FUJILIT_URL) overrides the server URL.
    public static HostOptions Parse(string[] args)
    {
        bool mock = args.Contains("--mock") || Environment.GetEnvironmentVariable("XE5_MOCK") == "1";
        string? Arg(string name) => args.FirstOrDefault(a => a.StartsWith(name + "=", StringComparison.OrdinalIgnoreCase))?[(name.Length + 1)..];

        string url = (Arg("--url") ?? Environment.GetEnvironmentVariable("FUJILIT_URL") ?? $"http://127.0.0.1:{DefaultPort}").TrimEnd('/');
        string? project = FindServerProject();
        string? mode = (Arg("--server") ?? Environment.GetEnvironmentVariable("FUJILIT_SERVER"))?.Trim().ToLowerInvariant();
        if (mode is not ("dotnet" or "bundled" or "external"))
        {
#if BUNDLED_SERVER
            mode = "bundled";
#else
            mode = "dotnet";
#endif
        }
#if BUNDLED_SERVER
        if (mode == "dotnet" && project == null) mode = "bundled";
#else
        if (mode == "bundled") mode = "dotnet";
#endif

        var extra = args.Where(a => !a.StartsWith("--server=", StringComparison.OrdinalIgnoreCase)
                                 && !a.StartsWith("--url=", StringComparison.OrdinalIgnoreCase)
                                 && a != "--mock").ToArray();
        return new HostOptions(mock, mode, url, project, extra);
    }

    /// The xe5-studio project folder when running from a source checkout (bin\...\FujiLit.Desktop.exe), else null.
    static string? FindServerProject()
    {
        var d = new DirectoryInfo(AppContext.BaseDirectory);
        for (int i = 0; i < 7 && d != null; i++, d = d.Parent)
        {
            var candidate = Path.Combine(d.FullName, "xe5-studio", "XE5Studio.csproj");
            if (File.Exists(candidate)) return Path.GetDirectoryName(candidate);
        }
        return null;
    }
}

public static class Paths
{
    public static readonly string DataDir =
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "FujiLit");
}
