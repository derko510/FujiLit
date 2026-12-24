using System.Net.Sockets;
using XE5Studio.Camera;
using XE5Studio.Camera.Wpd;

namespace XE5Studio.Wireless;

public enum WifiHandshakeMode
{
    /// Init packet, OpenSession, then read-only polling of 0xD212 until the camera grants access. No property writes.
    Minimal,
    /// Minimal, then also write ClientState 0xDF01 = 5 and RemoteVersion 0xDF24 like libfuji's remote-mode setup.
    /// Refused (skipped with a log line) when the read-only tripwire is on.
    Remote,
}

public sealed class PtpIpOptions
{
    public required string Host { get; init; }
    public int Port { get; init; } = FujiPtpIp.CommandPort;
    /// Event channel port; default Port + 1 (55741). Only used when OpenEvents is true.
    public int? EventPort { get; init; }
    public bool OpenEvents { get; init; }
    public string ClientName { get; init; } = "FujiLit";
    public byte[]? Guid { get; init; }
    public int ConnectTimeoutMs { get; init; } = 2500;
    /// Per read/write timeout. Fuji cameras are slow (libfuji waits 3 s per response); writes of a whole slot take longer.
    public int IoTimeoutMs { get; init; } = 10000;
    /// How long to keep polling while the camera shows "press OK to allow access".
    public int AccessWaitMs { get; init; } = 30000;
    public int AccessPollMs { get; init; } = 100;
    /// libfuji: "Fuji cameras require at least 50ms before OpenSession".
    public int OpenSessionDelayMs { get; init; } = 50;
    /// libgphoto2 retries a refused init once after 500 ms.
    public int InitRetryDelayMs { get; init; } = 500;
    public WifiHandshakeMode Mode { get; init; } = WifiHandshakeMode.Minimal;
    /// null = read XE5_READONLY from the environment.
    public bool? ReadOnly { get; init; }
    /// Wire log (op, prop, response code). null = off.
    public Action<string>? Log { get; init; }
}

public static class WifiMessages
{
    public static string NotReachable(string host, int port) =>
        $"No camera answered on Wi-Fi at {host}:{port}. Make sure the X-E5's wireless connection is active and this PC is joined to " +
        "the camera's own Wi-Fi network (FUJIFILM-X-E5-xxxx), then try again. Check XE5_CAMERA_IP (usually 192.168.0.1).";

    public const string Refused =
        "The X-E5 refused the Wi-Fi connection. Look at the camera screen: if it asks to allow this device, press OK. " +
        "If it shows a pairing or registration message, the camera may only accept apps it has been paired with.";

    public const string AccessTimeout =
        "The X-E5 is waiting for you to allow the connection. Press OK on the camera, then try again.";

    public const string Lost =
        "Lost the Wi-Fi connection to the camera. Check the camera is still on with its wireless connection active and that this PC " +
        "is still joined to the camera's Wi-Fi network, then try again.";

    public static string SessionRejected(uint code) =>
        $"The X-E5 accepted the Wi-Fi connection but would not open a session (response 0x{code:X4}). Turn the camera's wireless " +
        "connection off and on, then try again.";
}

/// PTP over Fuji's PTP/IP flavour (TCP 55740). Same contract as WpdTransport: CameraService serializes all calls.
/// Socket/IO/timeout failures are mapped to CameraUnavailableException so the service reports them in plain language.
public sealed class PtpIpTransport : IPtpTransport
{
    readonly PtpIpOptions _o;
    readonly bool _readOnly;
    TcpClient? _tcp;
    NetworkStream? _stream;
    DeviceInfo? _info;
    uint _tid;
    bool _sessionOpen;
    EventChannel? _events;

    public PtpIpTransport(PtpIpOptions options)
    {
        _o = options;
        _readOnly = options.ReadOnly ?? CameraSafety.ReadOnlyFromEnv();
    }

    public bool IsMock => false;
    public bool ReadOnly => _readOnly;
    public string? CameraName { get; private set; }
    public int? CameraState { get; private set; }
    public int EventsReceived => _events?.Count ?? 0;

    void Log(string s) => _o.Log?.Invoke("[wifi] " + s);

    // ---------------- connection ----------------

    public DeviceInfo EnsureConnected()
    {
        if (_stream != null && _info != null) return _info;
        Reset();
        try
        {
            var ack = ConnectAndInit();
            if (!ack.Ok)
            {
                Log($"init refused (type {ack.Type}, reason 0x{ack.FailReason:X}); retrying once in {_o.InitRetryDelayMs} ms");
                Reset();
                Thread.Sleep(_o.InitRetryDelayMs);
                ack = ConnectAndInit();
                if (!ack.Ok) { Reset(); throw new CameraUnavailableException(WifiMessages.Refused, "inUse"); }
            }
            CameraName = ack.CameraName;
            Log($"init ack: camera \"{ack.CameraName}\", connection {ack.ConnectionNumber}");

            if (_o.OpenSessionDelayMs > 0) Thread.Sleep(_o.OpenSessionDelayMs);
            // libfuji: Fuji starts OpenSession with transaction id 1, not 0.
            _tid = 1;
            var (resp, _) = Transact(FujiPtpIp.OpOpenSession, null, 1u);
            if (resp != FujiPtpIp.RespOk && resp != FujiPtpIp.RespSessionAlreadyOpen)
            {
                Reset();
                throw new CameraUnavailableException(WifiMessages.SessionRejected(resp), "inUse");
            }
            _sessionOpen = true;

            WaitForAccess();
            if (_o.Mode == WifiHandshakeMode.Remote) ConfigureRemoteMode();
            if (_o.OpenEvents) OpenEventChannel();

            _info = ReadDeviceInfo();
            return _info;
        }
        catch (CameraUnavailableException) { Reset(); throw; }
        catch (Exception e) when (IsConnectionError(e))
        {
            Log("connect failed: " + e.GetType().Name + ": " + e.Message);
            bool neverConnected = _stream == null;
            Reset();
            throw new CameraUnavailableException(neverConnected ? WifiMessages.NotReachable(_o.Host, _o.Port) : WifiMessages.Lost);
        }
    }

    FujiPtpIp.InitAck ConnectAndInit()
    {
        var tcp = new TcpClient { NoDelay = true };
        try
        {
            using (var cts = new CancellationTokenSource(_o.ConnectTimeoutMs))
                tcp.ConnectAsync(_o.Host, _o.Port, cts.Token).AsTask().GetAwaiter().GetResult();
        }
        catch (Exception e) when (e is OperationCanceledException or SocketException)
        {
            tcp.Dispose();
            Log($"TCP connect to {_o.Host}:{_o.Port} failed: {e.Message}");
            throw new CameraUnavailableException(WifiMessages.NotReachable(_o.Host, _o.Port));
        }
        tcp.ReceiveTimeout = _o.IoTimeoutMs;
        tcp.SendTimeout = _o.IoTimeoutMs;
        _tcp = tcp;
        _stream = tcp.GetStream();
        Log($"TCP connected to {_o.Host}:{_o.Port}; sending 82-byte init as \"{_o.ClientName}\"");
        _stream.Write(FujiPtpIp.BuildInit(_o.ClientName, _o.Guid));
        var reply = FujiPtpIp.ReadPacket(_stream) ?? throw new EndOfStreamException("Camera closed the connection during init.");
        return FujiPtpIp.ParseInitAck(reply);
    }

    /// Polls the events list (0xD212) until CameraState 0xDF00 leaves "wait for access". Read-only.
    void WaitForAccess()
    {
        var deadline = Environment.TickCount64 + _o.AccessWaitMs;
        bool told = false;
        while (true)
        {
            int? state = ReadCameraState();
            CameraState = state;
            if (state == null) { Log("camera state not reported; continuing"); return; }
            if (state != FujiPtpIp.CameraStateWaitForAccess) { Log($"camera state {state}; access granted"); return; }
            if (!told) { Log("camera is waiting for OK to allow access"); told = true; }
            if (Environment.TickCount64 > deadline) throw new CameraUnavailableException(WifiMessages.AccessTimeout, "inUse");
            Thread.Sleep(_o.AccessPollMs);
        }
    }

    int? ReadCameraState()
    {
        var (resp, data) = Transact(FujiPtpIp.OpGetDevicePropValue, null, FujiPtpIp.PropEventsList);
        if (resp == FujiPtpIp.RespOk)
        {
            foreach (var (code, value) in FujiPtpIp.ParseEvents(data))
                if (code == FujiPtpIp.PropCameraState) return (int)value;
            // The list only carries changes; ask for the property itself.
        }
        var (r2, d2) = Transact(FujiPtpIp.OpGetDevicePropValue, null, FujiPtpIp.PropCameraState);
        if (r2 != FujiPtpIp.RespOk || d2.Length < 2) return CameraState; // keep the last known value (or null)
        return d2.Length >= 4 ? (int)BitConverter.ToUInt32(d2, 0) : BitConverter.ToUInt16(d2, 0);
    }

    void ConfigureRemoteMode()
    {
        if (_readOnly)
        {
            Log("XE5_READONLY=1: skipping the remote-mode writes to 0xDF01/0xDF24");
            return;
        }
        var resp = RawSet(FujiPtpIp.PropClientState, Ptp.U16(5));
        Log($"set ClientState 0xDF01=5 -> 0x{resp:X4}");
        ReadCameraState();
        var (r, d) = Transact(FujiPtpIp.OpGetDevicePropValue, null, FujiPtpIp.PropRemoteVersion);
        if (r == FujiPtpIp.RespOk && d.Length >= 4 && BitConverter.ToUInt32(d, 0) != 0xFFFFFFFF)
        {
            resp = RawSet(FujiPtpIp.PropRemoteVersion, BitConverter.GetBytes(FujiPtpIp.RemoteVersionToSet));
            Log($"set RemoteVersion 0xDF24=0x{FujiPtpIp.RemoteVersionToSet:X} -> 0x{resp:X4}");
        }
    }

    void OpenEventChannel()
    {
        int port = _o.EventPort ?? _o.Port + FujiPtpIp.EventPortOffset;
        try
        {
            _events = EventChannel.Open(_o.Host, port, _o.ConnectTimeoutMs, Log);
            Log($"event channel open on {port}");
        }
        catch (Exception e)
        {
            // The camera only listens on 55741 after remote/live-view setup; property access does not need it.
            Log($"event channel on {port} not available ({e.Message}); continuing without it");
        }
    }

    DeviceInfo ReadDeviceInfo()
    {
        // Unknown name -> "" (unknown body, probe-only capabilities), never a guessed model.
        string fallbackModel = string.IsNullOrWhiteSpace(CameraName) ? "" : CameraName!;
        var (resp, data) = Transact(FujiPtpIp.OpGetDeviceInfo, null);
        if (resp == FujiPtpIp.RespOk && data.Length > 8)
        {
            try
            {
                var r = new PtpReader(data);
                r.U16(); r.U32(); r.U16(); r.Str(); r.U16();
                r.A16(); r.A16(); r.A16(); r.A16(); r.A16();
                string manu = r.Str(), model = r.Str(), version = r.Str();
                string serial = r.More ? r.Str() : "";
                return new DeviceInfo(string.IsNullOrWhiteSpace(model) ? fallbackModel : model, version, manu, serial);
            }
            catch (Exception e) when (e is ArgumentException or IndexOutOfRangeException) { Log("DeviceInfo unparsable; using the init name"); }
        }
        // libgphoto2: "the Fuji X-T4 does only return an empty deviceinfo" over Wi-Fi.
        return new DeviceInfo(fallbackModel, "", "FUJIFILM", "");
    }

    public void Reset()
    {
        _events?.Dispose();
        _events = null;
        if (_stream != null)
        {
            try
            {
                _tcp!.ReceiveTimeout = 1000; _tcp.SendTimeout = 1000;
                if (_sessionOpen) Transact(FujiPtpIp.OpCloseSession, null);
            }
            catch { }
            try { _stream.Write(FujiPtpIp.Goodbye); } catch { }
        }
        try { _stream?.Dispose(); } catch { }
        try { _tcp?.Dispose(); } catch { }
        _stream = null;
        _tcp = null;
        _info = null;
        _sessionOpen = false;
    }

    public void Dispose() => Reset();

    // ---------------- properties ----------------

    public byte[] GetProp(ushort prop)
    {
        var (resp, data) = Guarded(() => Transact(FujiPtpIp.OpGetDevicePropValue, null, prop));
        if (resp != FujiPtpIp.RespOk) throw new PtpResponseException(Ptp.OpGetDevicePropValue, prop, resp);
        return data;
    }

    public uint SetProp(ushort prop, byte[] data)
    {
        // Same tripwire as WpdTransport: only the slot selector may be written.
        if (_readOnly && prop != Ptp.PropSlot)
            throw new InvalidOperationException($"XE5_READONLY=1: refusing to write property 0x{prop:X4} to the camera.");
        return Guarded(() => RawSet(prop, data));
    }

    uint RawSet(ushort prop, byte[] data) => Transact(FujiPtpIp.OpSetDevicePropValue, data, prop).Response;

    T Guarded<T>(Func<T> f)
    {
        if (_stream == null) throw new CameraUnavailableException(WifiMessages.Lost);
        try { return f(); }
        catch (Exception e) when (IsConnectionError(e))
        {
            Log("connection error: " + e.GetType().Name + ": " + e.Message);
            _sessionOpen = false; // don't try a polite CloseSession on a dead socket
            Reset();
            throw new CameraUnavailableException(WifiMessages.Lost);
        }
    }

    static bool IsConnectionError(Exception e) =>
        e is IOException or SocketException or ObjectDisposedException or InvalidDataException or TimeoutException;

    /// One PTP transaction: command, optional host->camera data phase, then data (camera->host) and/or response.
    (uint Response, byte[] Data) Transact(ushort op, byte[]? dataOut, params uint[] parameters)
    {
        var s = _stream ?? throw new IOException("Not connected.");
        uint tid = _tid++;
        var cmd = FujiPtpIp.BuildCommand(op, tid, parameters);
        s.Write(cmd);
        // Two separate writes, like libgphoto2/libfuji (X-T5 log: "ptpip_cmd_write: 16" then "ptpip_cmd_write: 14").
        if (dataOut != null) s.Write(FujiPtpIp.BuildData(op, tid, dataOut));

        byte[] dataIn = [];
        while (true)
        {
            var raw = FujiPtpIp.ReadPacket(s) ?? throw new EndOfStreamException("Connection closed by the camera.");
            var c = FujiPtpIp.ParseContainer(raw);
            if (c.IsGoodbye) throw new EndOfStreamException("Camera said goodbye.");
            switch (c.Type)
            {
                case FujiPtpIp.TypeData:
                    dataIn = dataIn.Length == 0 ? c.Payload : [.. dataIn, .. c.Payload];
                    break;
                case FujiPtpIp.TypeResponse:
                    if (c.TransactionId != tid)
                    {
                        Log($"stale response tid {c.TransactionId} (expected {tid}); ignored");
                        dataIn = [];
                        continue;
                    }
                    Log($"op 0x{op:X4} {(parameters.Length > 0 ? $"0x{parameters[0]:X4} " : "")}tid {tid} -> 0x{c.Code:X4}" +
                        (dataIn.Length > 0 ? $" ({dataIn.Length} bytes)" : ""));
                    return (c.Code, dataIn);
                case FujiPtpIp.TypeEvent:
                    Log($"event 0x{c.Code:X4} on command channel");
                    break;
                default:
                    throw new InvalidDataException($"Unexpected PTP/IP container type {c.Type}.");
            }
        }
    }

    /// Optional second TCP connection (55741). Fuji does not use the standard Init_Event handshake here: libgphoto2
    /// just connects. We only read and count/log event containers.
    sealed class EventChannel : IDisposable
    {
        readonly TcpClient _tcp;
        readonly Thread _thread;
        int _count;
        public int Count => Volatile.Read(ref _count);

        EventChannel(TcpClient tcp, Action<string> log)
        {
            _tcp = tcp;
            _thread = new Thread(() =>
            {
                try
                {
                    var s = _tcp.GetStream();
                    while (FujiPtpIp.ReadPacket(s) is { } raw)
                    {
                        var c = FujiPtpIp.ParseContainer(raw);
                        Interlocked.Increment(ref _count);
                        log($"event 0x{c.Code:X4}" + (c.ParamCount > 0 ? $" param 0x{c.Param(0):X}" : ""));
                    }
                }
                catch { }
            }) { IsBackground = true, Name = "ptpip-events" };
            _thread.Start();
        }

        public static EventChannel Open(string host, int port, int timeoutMs, Action<string> log)
        {
            var tcp = new TcpClient { NoDelay = true };
            try
            {
                using var cts = new CancellationTokenSource(timeoutMs);
                tcp.ConnectAsync(host, port, cts.Token).AsTask().GetAwaiter().GetResult();
            }
            catch { tcp.Dispose(); throw; }
            return new EventChannel(tcp, log);
        }

        public void Dispose() { try { _tcp.Dispose(); } catch { } }
    }
}
