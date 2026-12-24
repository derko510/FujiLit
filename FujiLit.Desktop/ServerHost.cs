using System.ComponentModel;
using System.Diagnostics;
using System.Net.Http;
using System.Runtime.InteropServices;
using System.Text;

namespace FujiLit.Desktop;

/// Starts the xe5-studio server as a child process and waits until it answers.
///
/// Modes (HostOptions.Mode):
///  - "bundled": this exe re-launched with `--fujilit-server`, which runs the referenced server assembly's own entry
///    point. One file to ship, one runtime, but still a separate process: a crash in camera/COM code can't take the
///    window down, and the server keeps its own flags, mutex and shutdown logic.
///  - "dotnet":  `dotnet run --project ..\xe5-studio` (development; serves wwwroot from disk so UI edits show live).
///  - "external": nothing is started; the window uses a server already listening on the URL.
///
/// Every started server gets `--headless --parent-pid <this pid>` (plus `--mock` when asked). The child is put in a
/// Job object that kills it if this process dies unexpectedly. On a normal exit, if the server has /api/health (and so
/// the --parent-pid contract), the kill is disarmed so the server can shut down gracefully when it sees this process go;
/// an older server without /api/health is killed with the job instead of being left behind.
public sealed class ServerHost : IDisposable
{
    readonly HostOptions _o;
    readonly HttpClient _http = new() { Timeout = TimeSpan.FromSeconds(2) };
    readonly StringBuilder _logTail = new();
    readonly object _logLock = new();
    StreamWriter? _log;
    Process? _proc;
    IntPtr _job;
    bool _hasHealthEndpoint;

    public string Url => _o.Url;
    public string Description { get; private set; } = "";
    public static string LogPath => Path.Combine(Paths.DataDir, "server.log");

    public ServerHost(HostOptions options) => _o = options;

    /// Starts (or attaches to) the server and returns once it answers HTTP. Throws ServerStartException otherwise.
    public async Task StartAsync(IProgress<string>? progress, CancellationToken ct)
    {
        Directory.CreateDirectory(Paths.DataDir);

        if (_o.Mode == "external" || await ProbeAsync(ct) != null)
        {
            Description = _o.Mode == "external" ? $"external server at {Url}" : $"already-running server at {Url}";
            progress?.Report(Description);
            await WaitReadyAsync(TimeSpan.FromSeconds(_o.Mode == "external" ? 30 : 5), ct);
            return;
        }

        if (_job != IntPtr.Zero) { CloseHandle(_job); _job = IntPtr.Zero; } // restart after a crash
        _proc?.Dispose();
        _proc = null;

        var psi = BuildStartInfo();
        OpenLog(psi);
        Description = $"{_o.Mode} server: {psi.FileName} {psi.Arguments}";
        progress?.Report(_o.Mode == "dotnet" ? "Building and starting the server (dotnet run)…" : "Starting the server…");

        try { _proc = Process.Start(psi) ?? throw new ServerStartException("The server process didn't start.", ""); }
        catch (Win32Exception e) { throw new ServerStartException($"Couldn't start the server ({psi.FileName}): {e.Message}", ""); }

        _proc.OutputDataReceived += (_, e) => Log(e.Data);
        _proc.ErrorDataReceived += (_, e) => Log(e.Data);
        _proc.BeginOutputReadLine();
        _proc.BeginErrorReadLine();
        AttachToJob(_proc);

        // `dotnet run` builds first, so give it much longer.
        await WaitReadyAsync(TimeSpan.FromSeconds(_o.Mode == "dotnet" ? 240 : 45), ct);

        var started = _proc;
        started.EnableRaisingEvents = true;
        started.Exited += (_, _) =>
        {
            if (_disposing || started != _proc) return;
            int code = -1;
            try { code = started.ExitCode; } catch { }
            Log($"[host] server exited unexpectedly (exit code {code}).");
            Exited?.Invoke(code);
        };
        if (started.HasExited && !_disposing) Exited?.Invoke(started.ExitCode);
    }

    /// Raised (on a worker thread) when a server this host started exits while the window is still open.
    public event Action<int>? Exited;
    volatile bool _disposing;

    ProcessStartInfo BuildStartInfo()
    {
        if (_o.Mode == "dotnet" && _o.ServerProject == null)
            throw new ServerStartException("Couldn't find ..\\xe5-studio\\XE5Studio.csproj to run the server from (Debug build).", "");
        var serverArgs = new List<string> { "--parent-pid", Environment.ProcessId.ToString() };
        if (_o.Mock) serverArgs.Add("--mock");
        serverArgs.AddRange(_o.ExtraServerArgs);

        ProcessStartInfo psi;
        if (_o.Mode == "dotnet")
        {
            psi = new ProcessStartInfo(FindDotnet()) { WorkingDirectory = _o.ServerProject! };
            foreach (var a in new[] { "run", "--project", _o.ServerProject!, "--" }) psi.ArgumentList.Add(a);
        }
        else
        {
            psi = new ProcessStartInfo(Environment.ProcessPath!) { WorkingDirectory = AppContext.BaseDirectory };
            psi.ArgumentList.Add(Program.ServerFlag);
        }
        foreach (var a in serverArgs) psi.ArgumentList.Add(a);
        psi.UseShellExecute = false;
        psi.CreateNoWindow = true;
        psi.RedirectStandardOutput = true;
        psi.RedirectStandardError = true;
        psi.StandardOutputEncoding = Encoding.UTF8;
        psi.StandardErrorEncoding = Encoding.UTF8;
        if (_o.Mock) psi.Environment["XE5_MOCK"] = "1";
        psi.Environment["DOTNET_CLI_TELEMETRY_OPTOUT"] = "1";
        psi.Environment["DOTNET_NOLOGO"] = "1";
        return psi;
    }

    static string FindDotnet()
    {
        foreach (var dir in (Environment.GetEnvironmentVariable("PATH") ?? "").Split(';', StringSplitOptions.RemoveEmptyEntries))
        {
            try { var p = Path.Combine(dir.Trim(), "dotnet.exe"); if (File.Exists(p)) return p; } catch { }
        }
        var pf = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "dotnet", "dotnet.exe");
        return File.Exists(pf) ? pf : "dotnet.exe";
    }

    async Task WaitReadyAsync(TimeSpan timeout, CancellationToken ct)
    {
        var sw = Stopwatch.StartNew();
        while (sw.Elapsed < timeout)
        {
            ct.ThrowIfCancellationRequested();
            if (_proc is { HasExited: true })
            {
                // Give the output readers a moment to flush the last lines.
                _proc.WaitForExit(500);
                throw new ServerStartException($"The server stopped while starting (exit code {_proc.ExitCode}).", Tail());
            }
            var status = await ProbeAsync(ct);
            if (status != null)
            {
                _hasHealthEndpoint = status == 200;
                Log($"[host] server ready after {sw.Elapsed.TotalSeconds:F1}s (/api/health -> {status})");
                return;
            }
            await Task.Delay(150, ct);
        }
        throw new ServerStartException($"The server didn't answer at {Url} within {timeout.TotalSeconds:F0} seconds.", Tail());
    }

    /// GET /api/health. Returns the HTTP status (any answer means the server is up; a 404 means an older server
    /// without the health endpoint), or null when nothing is listening yet.
    async Task<int?> ProbeAsync(CancellationToken ct)
    {
        try
        {
            using var res = await _http.GetAsync(Url + "/api/health", ct);
            return (int)res.StatusCode;
        }
        catch (HttpRequestException) { return null; }
        catch (TaskCanceledException) when (!ct.IsCancellationRequested) { return null; }
    }

    // ---------------- logging ----------------

    void OpenLog(ProcessStartInfo psi)
    {
        try
        {
            _log = new StreamWriter(new FileStream(LogPath, FileMode.Create, FileAccess.Write, FileShare.ReadWrite), Encoding.UTF8) { AutoFlush = true };
            _log.WriteLine($"[host] {DateTime.Now:O} starting: {psi.FileName} {string.Join(' ', psi.ArgumentList)}");
        }
        catch { _log = null; }
    }

    void Log(string? line)
    {
        if (line == null) return;
        lock (_logLock)
        {
            try { _log?.WriteLine(line); } catch { }
            _logTail.AppendLine(line);
            if (_logTail.Length > 8000) _logTail.Remove(0, _logTail.Length - 6000);
        }
    }

    string Tail() { lock (_logLock) return _logTail.ToString().Trim(); }

    // ---------------- job object ----------------

    void AttachToJob(Process p)
    {
        try
        {
            _job = CreateJobObject(IntPtr.Zero, null);
            if (_job == IntPtr.Zero) return;
            SetKillOnClose(true);
            if (!AssignProcessToJobObject(_job, p.Handle)) Log("[host] couldn't put the server in a job object; it relies on --parent-pid.");
        }
        catch (Exception e) { Log("[host] job object: " + e.Message); }
    }

    void SetKillOnClose(bool on)
    {
        if (_job == IntPtr.Zero) return;
        var info = new JOBOBJECT_EXTENDED_LIMIT_INFORMATION();
        info.BasicLimitInformation.LimitFlags = on ? JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE : 0;
        int len = Marshal.SizeOf<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>();
        IntPtr ptr = Marshal.AllocHGlobal(len);
        try
        {
            Marshal.StructureToPtr(info, ptr, false);
            SetInformationJobObject(_job, JobObjectExtendedLimitInformation, ptr, (uint)len);
        }
        finally { Marshal.FreeHGlobal(ptr); }
    }

    public void Dispose()
    {
        _disposing = true;
        if (_proc is { HasExited: false } && _hasHealthEndpoint)
        {
            // New server: it watches --parent-pid and shuts down gracefully when we exit. Don't kill it mid-request.
            SetKillOnClose(false);
            Log("[host] window closed; server will stop on its own (--parent-pid).");
        }
        else if (_proc is { HasExited: false })
        {
            Log("[host] window closed; stopping the server.");
            try { _proc.Kill(entireProcessTree: true); } catch { }
        }
        if (_job != IntPtr.Zero) { CloseHandle(_job); _job = IntPtr.Zero; }
        _http.Dispose();
        lock (_logLock) { try { _log?.Dispose(); } catch { } _log = null; }
    }

    const int JobObjectExtendedLimitInformation = 9;
    const uint JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x2000;

    [StructLayout(LayoutKind.Sequential)]
    struct JOBOBJECT_BASIC_LIMIT_INFORMATION
    {
        public long PerProcessUserTimeLimit, PerJobUserTimeLimit;
        public uint LimitFlags;
        public UIntPtr MinimumWorkingSetSize, MaximumWorkingSetSize;
        public uint ActiveProcessLimit;
        public UIntPtr Affinity;
        public uint PriorityClass, SchedulingClass;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct IO_COUNTERS { public ulong R, W, O, RB, WB, OB; }

    [StructLayout(LayoutKind.Sequential)]
    struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION
    {
        public JOBOBJECT_BASIC_LIMIT_INFORMATION BasicLimitInformation;
        public IO_COUNTERS IoInfo;
        public UIntPtr ProcessMemoryLimit, JobMemoryLimit, PeakProcessMemoryUsed, PeakJobMemoryUsed;
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr CreateJobObject(IntPtr attrs, string? name);
    [DllImport("kernel32.dll")] static extern bool SetInformationJobObject(IntPtr job, int cls, IntPtr info, uint len);
    [DllImport("kernel32.dll")] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
}

public sealed class ServerStartException(string message, string logTail) : Exception(message)
{
    public string LogTail { get; } = logTail;
}
