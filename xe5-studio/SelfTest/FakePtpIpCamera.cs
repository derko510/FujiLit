using System.Buffers.Binary;
using System.Collections.Concurrent;
using System.Net;
using System.Net.Sockets;
using System.Text;
using XE5Studio.Camera;
using XE5Studio.Wireless;

namespace XE5Studio.Tests;

/// A fake Fujifilm camera speaking Fuji's PTP/IP flavour on 127.0.0.1 (ephemeral ports only), backed by MockTransport.
/// It was written from the same sources as the client, so passing tests prove self-consistency, not camera behaviour;
/// WirelessSelfTest therefore also checks golden bytes taken from the libgphoto2/libfuji sources and an X-T5 log.
public sealed class FakePtpIpCamera : IDisposable
{
    public sealed record Cmd(ushort Code, uint Tid, uint[] Params, byte[] Raw);

    readonly MockTransport _cam;
    readonly TcpListener _listener;
    readonly TcpListener _eventListener;
    readonly CancellationTokenSource _cts = new();
    readonly List<Socket> _open = [];

    // ---- behaviour knobs ----
    public string AckName { get; init; } = "X-E5";
    public int AckLength { get; init; } = 68;
    /// Refuse this many init packets (type 5) before accepting.
    public int RejectInits { get; set; }
    /// D212 reports DF00 = 0 ("press OK") for this many polls.
    public int WaitForOkPolls { get; set; }
    public bool EmptyDeviceInfo { get; init; }
    /// Send replies in small pieces with pauses (TCP fragmentation).
    public bool Fragment { get; init; }
    /// Close the socket abruptly after this many operations on a connection (simulates Wi-Fi loss). 0 = never.
    public int DropAfterOps { get; set; }
    public HashSet<ushort> Unsupported { get; } = [];

    // ---- recordings ----
    public ConcurrentQueue<byte[]> InitPackets { get; } = new();
    public ConcurrentQueue<Cmd> Commands { get; } = new();
    public ConcurrentQueue<(ushort Prop, byte[] Data)> Sets { get; } = new();
    public ConcurrentQueue<byte[]> RawSetPackets { get; } = new();
    public int Connections => _connections;
    public int Goodbyes => _goodbyes;
    int _connections, _goodbyes;

    public int Port => ((IPEndPoint)_listener.LocalEndpoint).Port;
    public int EventPort => ((IPEndPoint)_eventListener.LocalEndpoint).Port;

    public FakePtpIpCamera(MockTransport cam)
    {
        _cam = cam;
        _listener = new TcpListener(IPAddress.Loopback, 0);
        _eventListener = new TcpListener(IPAddress.Loopback, 0);
        _listener.Start();
        _eventListener.Start();
        new Thread(AcceptLoop) { IsBackground = true, Name = "fake-ptpip" }.Start();
        new Thread(EventAcceptLoop) { IsBackground = true, Name = "fake-ptpip-events" }.Start();
    }

    void AcceptLoop()
    {
        while (!_cts.IsCancellationRequested)
        {
            Socket s;
            try { s = _listener.AcceptSocket(); } catch { return; }
            s.NoDelay = true; // so Fragment really produces small segments
            lock (_open) _open.Add(s);
            Interlocked.Increment(ref _connections);
            new Thread(() => Serve(s)) { IsBackground = true }.Start();
        }
    }

    void EventAcceptLoop()
    {
        while (!_cts.IsCancellationRequested)
        {
            Socket s;
            try { s = _eventListener.AcceptSocket(); } catch { return; }
            lock (_open) _open.Add(s);
            try
            {
                // One "property changed" event, standard code 0x4006 with the slot selector as parameter.
                var payload = new byte[4];
                BinaryPrimitives.WriteUInt32LittleEndian(payload, Ptp.PropSlot);
                s.Send(FujiPtpIp.BuildContainer(FujiPtpIp.TypeEvent, 0x4006, 0, payload));
            }
            catch { }
        }
    }

    void Send(Socket s, byte[] bytes)
    {
        if (!Fragment) { s.Send(bytes); return; }
        for (int i = 0; i < bytes.Length; i += 3)
        {
            s.Send(bytes, i, Math.Min(3, bytes.Length - i), SocketFlags.None);
            Thread.Sleep(1);
        }
    }

    void Serve(Socket sock)
    {
        using var stream = new NetworkStream(sock, ownsSocket: true);
        try
        {
            var init = FujiPtpIp.ReadPacket(stream);
            if (init == null) return;
            InitPackets.Enqueue(init);
            bool valid = init.Length == FujiPtpIp.InitPacketLength
                && BinaryPrimitives.ReadUInt32LittleEndian(init.AsSpan(4)) == FujiPtpIp.InitCommandRequest
                && BinaryPrimitives.ReadUInt32LittleEndian(init.AsSpan(8)) == FujiPtpIp.ProtocolVersion;
            if (!valid || RejectInits > 0)
            {
                if (RejectInits > 0) RejectInits--;
                Send(sock, FujiPtpIp.BuildInitFail(0x2019)); // DeviceBusy-ish reason; the real code is unknown
                return;
            }
            Send(sock, FujiPtpIp.BuildInitAck(1, AckName, AckLength));

            bool session = false;
            int ops = 0;
            while (FujiPtpIp.ReadPacket(stream) is { } raw)
            {
                var c = FujiPtpIp.ParseContainer(raw);
                if (c.IsGoodbye) { Interlocked.Increment(ref _goodbyes); return; }
                if (c.Type != FujiPtpIp.TypeCommand) { Send(sock, FujiPtpIp.BuildResponse(0x2002, c.TransactionId)); continue; }
                var prms = Enumerable.Range(0, c.ParamCount).Select(c.Param).ToArray();
                Commands.Enqueue(new Cmd(c.Code, c.TransactionId, prms, raw));

                byte[]? dataIn = null;
                if (c.Code == FujiPtpIp.OpSetDevicePropValue)
                {
                    var draw = FujiPtpIp.ReadPacket(stream) ?? throw new EndOfStreamException();
                    RawSetPackets.Enqueue(draw);
                    var d = FujiPtpIp.ParseContainer(draw);
                    if (d.Type != FujiPtpIp.TypeData || d.TransactionId != c.TransactionId) { Send(sock, FujiPtpIp.BuildResponse(0x2002, c.TransactionId)); continue; }
                    dataIn = d.Payload;
                }

                if (DropAfterOps > 0 && ++ops > DropAfterOps) { DropAfterOps = 0; sock.Close(0); return; }

                var (resp, dataOut) = Handle(c.Code, prms, dataIn, ref session);
                var reply = FujiPtpIp.BuildResponse(resp, c.TransactionId);
                if (dataOut != null)
                {
                    // Coalesce data + response into one send (or fragment both): the client must cope with either.
                    var data = FujiPtpIp.BuildData(c.Code, c.TransactionId, dataOut);
                    Send(sock, [.. data, .. reply]);
                }
                else Send(sock, reply);
            }
        }
        catch { /* client went away */ }
    }

    (uint, byte[]?) Handle(ushort code, uint[] p, byte[]? dataIn, ref bool session)
    {
        switch (code)
        {
            case FujiPtpIp.OpOpenSession:
                if (session) return (FujiPtpIp.RespSessionAlreadyOpen, null);
                session = true;
                return (FujiPtpIp.RespOk, null);
            case FujiPtpIp.OpCloseSession:
                session = false;
                return (FujiPtpIp.RespOk, null);
        }
        if (!session) return (0x2003, null); // SessionNotOpen
        switch (code)
        {
            case FujiPtpIp.OpGetDeviceInfo:
                return (FujiPtpIp.RespOk, EmptyDeviceInfo ? [] : DeviceInfoBytes());
            case FujiPtpIp.OpGetDevicePropValue:
            {
                var prop = (ushort)p[0];
                if (prop == FujiPtpIp.PropEventsList)
                {
                    uint state = WaitForOkPolls > 0 ? 0u : 6u;
                    if (WaitForOkPolls > 0) WaitForOkPolls--;
                    return (FujiPtpIp.RespOk, FujiPtpIp.BuildEvents([(FujiPtpIp.PropCameraState, state), (0xD220, 1)]));
                }
                if (prop == FujiPtpIp.PropRemoteVersion) return (FujiPtpIp.RespOk, BitConverter.GetBytes(0x2000Bu));
                if (Unsupported.Contains(prop)) return (0x200A, null);
                try { return (FujiPtpIp.RespOk, _cam.GetProp(prop)); }
                catch (PtpResponseException e) { return (e.Code, null); }
            }
            case FujiPtpIp.OpSetDevicePropValue:
            {
                var prop = (ushort)p[0];
                Sets.Enqueue((prop, dataIn!));
                if (prop is FujiPtpIp.PropClientState or FujiPtpIp.PropRemoteVersion) return (FujiPtpIp.RespOk, null);
                if (Unsupported.Contains(prop)) return (0x200A, null);
                return (_cam.SetProp(prop, dataIn!), null);
            }
            default:
                return (0x2005, null); // OperationNotSupported
        }
    }

    static byte[] DeviceInfoBytes()
    {
        var ms = new MemoryStream();
        var w = new BinaryWriter(ms);
        void Str(string s)
        {
            if (s.Length == 0) { w.Write((byte)0); return; }
            w.Write((byte)(s.Length + 1)); w.Write(Encoding.Unicode.GetBytes(s + "\0"));
        }
        w.Write((ushort)100); w.Write(0u); w.Write((ushort)0); Str(""); w.Write((ushort)0);
        for (int i = 0; i < 5; i++) w.Write(0u); // five empty u16 arrays
        Str("FUJIFILM"); Str("X-E5"); Str("1.12"); Str("FAKE0001");
        return ms.ToArray();
    }

    /// Abruptly closes every open connection (both channels).
    public void DropAll()
    {
        lock (_open) { foreach (var s in _open) try { s.Close(0); } catch { } _open.Clear(); }
    }

    public void Dispose()
    {
        _cts.Cancel();
        try { _listener.Stop(); } catch { }
        try { _eventListener.Stop(); } catch { }
        DropAll();
    }
}
