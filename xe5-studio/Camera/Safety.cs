using System.Runtime.InteropServices;
using System.Text.Json;

namespace XE5Studio.Camera;

/// Write guards read from the environment (docs/camera-test-plan.md):
///   FUJILIT_READONLY=1 (or the older XE5_READONLY=1)  the transport refuses every property write except the slot selector.
///   FUJILIT_WRITE_SLOTS=4[,5]                          writes, restores, renames and loads are refused for any other slot.
public static class CameraSafety
{
    public static bool ReadOnlyFromEnv(Func<string, string?>? env = null)
    {
        env ??= Environment.GetEnvironmentVariable;
        return env("FUJILIT_READONLY") == "1" || env("XE5_READONLY") == "1";
    }

    /// Null = every slot may be written.
    public static IReadOnlyList<int>? WriteSlotsFromEnv(Func<string, string?>? env = null)
    {
        env ??= Environment.GetEnvironmentVariable;
        var v = env("FUJILIT_WRITE_SLOTS");
        if (string.IsNullOrWhiteSpace(v)) return null;
        return v.Split([',', ' ', ';'], StringSplitOptions.RemoveEmptyEntries)
            .Select(s => s.Trim().TrimStart('C', 'c'))
            .Select(s => int.TryParse(s, out var n) ? n : 0).Where(n => n is >= 1 and <= 7).Distinct().Order().ToList();
    }

    /// True for the exceptions a transport throws when the camera goes away mid-operation (unplug, power off, Wi-Fi drop).
    public static bool IsConnectionLoss(Exception e) =>
        e is COMException or ObjectDisposedException or IOException or System.Net.Sockets.SocketException or CameraUnavailableException;
}

/// The camera went away in the middle of a write or load. Maps to HTTP 503 { state: "absent", disconnected: true, ... }.
public sealed class CameraDisconnectedException(string message, int? slot, string stage, IReadOnlyList<string> written, IReadOnlyList<int> slotsDone)
    : CameraUnavailableException(message)
{
    /// The slot being worked on when the connection dropped (null if before any slot was selected).
    public int? Slot { get; } = slot;
    /// "connect" | "backup" | "write" | "verify" | "restore".
    public string Stage { get; } = stage;
    /// Settings of Slot that the camera had accepted (0x2001) before the drop: the slot may be half-changed.
    public IReadOnlyList<string> Written { get; } = written;
    /// Slots whose write had finished before the drop (a camera-bag load).
    public IReadOnlyList<int> SlotsDone { get; } = slotsDone;
    /// The file backup a camera-bag load made before writing (null when none was made).
    public string? BackupPath { get; init; }
}

/// What a restore expects the connected body to be (from the backup's stamp).
public sealed record BodyExpectation(string? Model, string? Serial);

/// The connected body is not the one a backup came from. Maps to HTTP 409 { code: "otherModel" | "otherBody" }.
public sealed class BodyMismatchException(string message, string code, BodyExpectation expected, string? cameraModel, string? cameraSerial)
    : Exception(message)
{
    public string Code { get; } = code;
    public BodyExpectation Expected { get; } = expected;
    public string? CameraModel { get; } = cameraModel;
    public string? CameraSerial { get; } = cameraSerial;
}

/// A write was refused by FUJILIT_WRITE_SLOTS. Maps to HTTP 403.
public sealed class CameraWriteBlockedException(string message) : Exception(message);

/// Wraps a transport and appends one JSON line per camera call to %LOCALAPPDATA%\FujiLit\logs\camera-YYYYMMDD[.mock].jsonl
/// (FUJILIT_LOG_DIR overrides the folder). Property writes, connects, failures and service notes are always logged;
/// property reads only with FUJILIT_CAMERA_LOG=verbose. Logging never throws into the camera path.
public sealed class JournalTransport : IPtpTransport
{
    readonly IPtpTransport _t;
    readonly bool _verbose;
    readonly object _lock = new();
    public string Dir { get; }

    public JournalTransport(IPtpTransport inner, string? dir = null, bool? verbose = null)
    {
        _t = inner;
        Dir = dir ?? Environment.GetEnvironmentVariable("FUJILIT_LOG_DIR")
            ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "FujiLit", "logs");
        _verbose = verbose ?? string.Equals(Environment.GetEnvironmentVariable("FUJILIT_CAMERA_LOG"), "verbose", StringComparison.OrdinalIgnoreCase);
    }

    public IPtpTransport Inner => _t;
    public bool IsMock => _t.IsMock;
    public string FilePath => Path.Combine(Dir, $"camera-{DateTime.Now:yyyyMMdd}{(_t.IsMock ? ".mock" : "")}.jsonl");

    readonly List<string> _tail = [];
    /// The last 200 journal lines of this run (for GET /api/camera/diagnostics).
    public IReadOnlyList<string> Tail { get { lock (_lock) return _tail.ToList(); } }

    public void Note(string ev, object? data = null) => Append(new Dictionary<string, object?> { ["ev"] = ev, ["data"] = data });

    void Append(Dictionary<string, object?> entry)
    {
        try
        {
            entry = new Dictionary<string, object?> { ["t"] = DateTimeOffset.Now.ToString("O") }.Concat(entry).ToDictionary(k => k.Key, k => k.Value);
            var line = JsonSerializer.Serialize(entry);
            lock (_lock)
            {
                _tail.Add(line);
                if (_tail.Count > 200) _tail.RemoveAt(0);
                Directory.CreateDirectory(Dir);
                File.AppendAllText(FilePath, line + Environment.NewLine);
            }
        }
        catch { /* never break the camera path for a log line */ }
    }

    static string Hex(ushort p) => $"{p:X4}";
    static string Bytes(byte[] b) => b.Length <= 2 ? (b.Length == 2 ? BitConverter.ToInt16(b, 0).ToString() : Convert.ToHexString(b)) : Convert.ToHexString(b);

    public DeviceInfo EnsureConnected()
    {
        try
        {
            var info = _t.EnsureConnected();
            return info;
        }
        catch (Exception e) { Append(new() { ["ev"] = "connect-failed", ["error"] = e.GetType().Name + ": " + e.Message }); throw; }
    }

    public void Reset() { Append(new() { ["ev"] = "reset" }); _t.Reset(); }

    public byte[] GetProp(ushort prop)
    {
        try
        {
            var v = _t.GetProp(prop);
            if (_verbose) Append(new() { ["ev"] = "get", ["prop"] = Hex(prop), ["value"] = Bytes(v) });
            return v;
        }
        catch (PtpResponseException e)
        {
            if (_verbose) Append(new() { ["ev"] = "get", ["prop"] = Hex(prop), ["resp"] = $"0x{e.Code:X4}" });
            throw;
        }
        catch (Exception e) { Append(new() { ["ev"] = "get-failed", ["prop"] = Hex(prop), ["error"] = e.GetType().Name + ": " + e.Message }); throw; }
    }

    public uint SetProp(ushort prop, byte[] data)
    {
        try
        {
            var r = _t.SetProp(prop, data);
            Append(new() { ["ev"] = "set", ["prop"] = Hex(prop), ["value"] = prop == Ptp.PropName ? Ptp.DecodeString(data) : Bytes(data), ["resp"] = $"0x{r:X4}", ["respName"] = Ptp.ResponseName(r) });
            return r;
        }
        catch (Exception e) { Append(new() { ["ev"] = "set-failed", ["prop"] = Hex(prop), ["value"] = Bytes(data), ["error"] = e.GetType().Name + ": " + e.Message }); throw; }
    }

    public void Dispose() => _t.Dispose();
}
