using XE5Studio.Camera;
using XE5Studio.Codec;
using XE5Studio.Wireless;

namespace XE5Studio.Tests;

/// Wi-Fi (Fuji PTP/IP) transport tests against FakePtpIpCamera on 127.0.0.1. Never touches a real camera or the network config.
public static class WirelessSelfTest
{
    static int _pass, _fail;

    static void Check(bool cond, string name, string? detail = null)
    {
        if (cond) _pass++;
        else { _fail++; Console.WriteLine($"FAIL  wifi: {name}{(detail != null ? "  -> " + detail : "")}"); }
    }

    static string Hex(byte[] b) => Convert.ToHexString(b);

    /// Returns (passed, failed).
    public static (int, int) Run()
    {
        _pass = _fail = 0;
        GoldenBytes();
        Factory();
        Run("full service read/write", ServiceOverWifi);
        Run("fragmented replies", Fragmented);
        Run("press OK wait", PressOk);
        Run("init refused", InitRefused);
        Run("read-only tripwire", ReadOnlyTripwire);
        Run("remote mode", RemoteMode);
        Run("errors", Errors);
        Run("connection loss", ConnectionLoss);
        Run("device info / events", DeviceInfoAndEvents);
        return (_pass, _fail);
    }

    static void Run(string name, Action t)
    {
        try { t(); }
        catch (Exception e) { _fail++; Console.WriteLine($"FAIL  wifi: {name} threw {e.GetType().Name}: {e.Message}"); }
    }

    static PtpIpTransport Client(FakePtpIpCamera fake, bool readOnly = false, WifiHandshakeMode mode = WifiHandshakeMode.Minimal,
        int accessWaitMs = 3000, bool events = false, List<string>? log = null) => new(new PtpIpOptions
    {
        Host = "127.0.0.1",
        Port = fake.Port,
        EventPort = fake.EventPort,
        OpenEvents = events,
        ReadOnly = readOnly,
        Mode = mode,
        AccessWaitMs = accessWaitMs,
        AccessPollMs = 5,
        OpenSessionDelayMs = 0,
        InitRetryDelayMs = 10,
        ConnectTimeoutMs = 2000,
        IoTimeoutMs = 3000,
        Log = log == null ? null : s => { lock (log) log.Add(s); },
    });

    // ---------------- golden bytes from the sources ----------------

    static void GoldenBytes()
    {
        // 82-byte init (libgphoto2 fujiptpip.c, libfuji FujiInitPacket; fudge X-T5 log "ptpip_cmd_write: 82").
        var init = FujiPtpIp.BuildInit("FujiLit");
        Check(init.Length == 82, "init is 82 bytes", init.Length.ToString());
        Check(Hex(init[..12]) == "5200000001000000F2E4538F", "init header len=0x52 type=1 version=0x8f53e4f2", Hex(init[..12]));
        Check(Hex(init[28..42]) == "460075006A0069004C0069007400", "init name UTF-16LE at offset 28", Hex(init[28..42]));
        Check(init[42] == 0 && init[43] == 0 && init[81] == 0, "init name null-terminated, zero padded");
        var longName = FujiPtpIp.BuildInit(new string('a', 40));
        Check(longName.Length == 82 && longName[28 + 25 * 2] == (byte)'a' && longName[28 + 26 * 2] == 0, "init name capped at 26 chars");

        // OpenSession: 16 bytes, tid 1, session 1 (fudge X-T5 log "Sending 1002 with 1 params / ptpip_cmd_write: 16").
        var open = FujiPtpIp.BuildCommand(FujiPtpIp.OpOpenSession, 1, 1);
        Check(Hex(open) == "10000000010002100100000001000000", "OpenSession golden bytes", Hex(open));
        // GetDevicePropValue(0xD18C): 16 bytes.
        Check(Hex(FujiPtpIp.BuildCommand(FujiPtpIp.OpGetDevicePropValue, 7, 0xD18C)) == "1000000001001510070000008CD10000", "GetDevicePropValue golden bytes");
        // u16 SetDevicePropValue data phase: 14 bytes (X-T5 log "ptpip_cmd_write: 16" then "ptpip_cmd_write: 14").
        var data = FujiPtpIp.BuildData(FujiPtpIp.OpSetDevicePropValue, 9, Ptp.U16(3));
        Check(Hex(data) == "0E0000000200161009000000" + "0300", "SetDevicePropValue u16 data golden bytes", Hex(data));
        // Goodbye (libfuji ptp_report_error).
        Check(Hex(FujiPtpIp.Goodbye) == "08000000FFFFFFFF", "goodbye bytes");

        // 68-byte ack as seen on the X-T5 ("ptpip_cmd_read: 4" then "ptpip_cmd_read: 64").
        var ack = FujiPtpIp.BuildInitAck(1, "X-T5");
        Check(ack.Length == 68, "ack 68 bytes");
        var parsed = FujiPtpIp.ParseInitAck(ack);
        Check(parsed.Ok && parsed.CameraName == "X-T5" && parsed.ConnectionNumber == 1, "ack parses", parsed.ToString());
        var fail = FujiPtpIp.ParseInitAck(FujiPtpIp.BuildInitFail(0x2019));
        Check(!fail.Ok && fail.Type == FujiPtpIp.InitFail && fail.FailReason == 0x2019, "init fail parses");
        var shortAck = FujiPtpIp.ParseInitAck(FujiPtpIp.BuildInitAck(2, "X-E5", 44));
        Check(shortAck.Ok && shortAck.CameraName == "X-E5", "variable-length ack parses");

        // Response parse; events list parse (libfuji PtpFujiEvents).
        var resp = FujiPtpIp.ParseContainer(FujiPtpIp.BuildResponse(0x2001, 5));
        Check(resp.Type == 3 && resp.Code == 0x2001 && resp.TransactionId == 5 && resp.Payload.Length == 0, "response container parses");
        var ev = FujiPtpIp.ParseEvents(FujiPtpIp.BuildEvents([(0xDF00, 6), (0xD222, 0x9E)]));
        Check(ev.Count == 2 && ev[0] == (0xDF00, 6u) && ev[1] == (0xD222, 0x9Eu), "events list round trip");
        Check(FujiPtpIp.ParseContainer(FujiPtpIp.Goodbye).IsGoodbye, "goodbye recognised");
    }

    static void Factory()
    {
        Func<string, string?> env(Dictionary<string, string> d) => k => d.TryGetValue(k, out var v) ? v : null;
        Check(TransportFactory.Create(true, env(new() { ["XE5_TRANSPORT"] = "wifi" })) is MockTransport, "factory: mock wins");
        Check(TransportFactory.Create(false, env(new())) is WpdTransport, "factory: USB by default");
        var t = TransportFactory.Create(false, env(new() { ["XE5_TRANSPORT"] = "WiFi", ["XE5_CAMERA_IP"] = "192.168.0.1", ["XE5_READONLY"] = "1" }));
        Check(t is PtpIpTransport { ReadOnly: true }, "factory: wifi selected, read-only honoured");
        var o = TransportFactory.OptionsFrom(env(new() { ["XE5_CAMERA_IP"] = "10.0.0.5", ["XE5_CAMERA_PORT"] = "15740", ["XE5_WIFI_MODE"] = "remote", ["XE5_WIFI_ACCESS_WAIT_S"] = "5" }));
        Check(o.Host == "10.0.0.5" && o.Port == 15740 && o.Mode == WifiHandshakeMode.Remote && o.AccessWaitMs == 5000 && o.ReadOnly == false, "factory: options parsed");
        Check(TransportFactory.OptionsFrom(env(new() { ["XE5_CAMERA_IP"] = "x" })).Port == 55740, "factory: default port 55740");
        bool threw = false;
        try { TransportFactory.Create(false, env(new() { ["XE5_TRANSPORT"] = "wifi" })); } catch (InvalidOperationException) { threw = true; }
        Check(threw, "factory: wifi without XE5_CAMERA_IP rejected");
        threw = false;
        try { TransportFactory.OptionsFrom(env(new() { ["XE5_CAMERA_IP"] = "x", ["XE5_WIFI_MODE"] = "loud" })); } catch (InvalidOperationException) { threw = true; }
        Check(threw, "factory: bad mode rejected");
    }

    // ---------------- against the fake camera ----------------

    static CameraService Service(IPtpTransport t, out string cache)
    {
        cache = Path.Combine(Path.GetTempPath(), "fujilit-wifi-" + Guid.NewGuid().ToString("N") + ".json");
        return new CameraService(t, settleMs: 0) { CachePath = cache };
    }

    static void ServiceOverWifi()
    {
        var mock = new MockTransport(currentSlot: 3);
        using var fake = new FakePtpIpCamera(mock);
        using var t = Client(fake);
        var info = t.EnsureConnected();
        Check(info.Model == "X-E5" && info.Firmware == "1.12" && info.Serial == "FAKE0001", "device info read", info.ToString());
        Check(ReferenceEquals(info, t.EnsureConnected()), "EnsureConnected returns cached info when connected");

        var cmds = fake.Commands.ToArray();
        Check(cmds.Length > 0 && cmds[0].Code == FujiPtpIp.OpOpenSession && cmds[0].Tid == 1 && cmds[0].Params is [1], "OpenSession first, tid 1, session 1",
            cmds.Length > 0 ? $"0x{cmds[0].Code:X4} tid {cmds[0].Tid}" : "none");
        Check(Hex(cmds[0].Raw) == "10000000010002100100000001000000", "OpenSession on the wire matches golden bytes");
        Check(cmds.Skip(1).Select(c => c.Tid).SequenceEqual(cmds.Skip(1).Select((_, i) => (uint)(i + 2))), "transaction ids increase by one");
        Check(fake.Sets.IsEmpty, "minimal handshake writes no properties");
        Check(fake.InitPackets.TryPeek(out var init) && Hex(init![..12]) == "5200000001000000F2E4538F", "init on the wire");

        var svc = Service(t, out var cache);
        try
        {
            var res = svc.ReadSlotsAsync().GetAwaiter().GetResult();
            Check(res.Slots.Count == 7, "read 7 slots over wifi");
            Check(res.Slots[0].Name == "Portra  800" && res.Slots[0].Recipe.FilmSim == "Classic Neg.", "C1 over wifi", res.Slots[0].Name);
            Check(res.Slots[6].Recipe.WbMode == "Auto Ambience Priority", "C7 WB over wifi");
            Check(res.RestoredTo == 3 && mock.CurrentSlot == 3, "slot restored after read");

            var src = res.Slots[0].Recipe.Clone();
            src.Highlight = 1.5; src.WbMode = "Kelvin"; src.Kelvin = 5600;
            var w = svc.WriteSlotAsync(5, src, "Wifi Test").GetAwaiter().GetResult();
            Check(w.Ok && w.Mismatches.Count == 0, "write slot over wifi", w.Error);
            Check(w.Written?.Name == "Wifi Test" && w.Written?.Highlight == 1.5 && w.Written?.Kelvin == 5600, "write read back over wifi");
            Check(mock.CurrentSlot == 3, "slot restored after write");
            Check(fake.Sets.Any(s => s.Prop == 0xD19D && BitConverter.ToInt16(s.Data) == 15), "highlight 1.5 sent as 15");
            var setRaw = fake.RawSetPackets.First();
            Check(setRaw.Length == 14 && setRaw[4] == 2, "u16 set data phase is 14 bytes, type 2", setRaw.Length.ToString());
        }
        finally { try { File.Delete(cache); } catch { } }
        t.Dispose();
        Thread.Sleep(50);
        Check(fake.Commands.Any(c => c.Code == FujiPtpIp.OpCloseSession), "CloseSession on dispose");
        Check(fake.Goodbyes == 1, "goodbye sent on dispose", fake.Goodbyes.ToString());
    }

    static void Fragmented()
    {
        var mock = new MockTransport(currentSlot: 2);
        using var fake = new FakePtpIpCamera(mock) { Fragment = true };
        using var t = Client(fake);
        Check(t.EnsureConnected().Model == "X-E5", "fragmented: connect");
        Check(Ptp.ToInt16(t.GetProp(Ptp.PropSlot)) == 2, "fragmented: slot read");
        Check(Ptp.DecodeString(t.GetProp(Ptp.PropName)) == "ALPINE NEGATIVE", "fragmented: name read");
        Check(t.SetProp(Ptp.PropSlot, Ptp.U16(4)) == Ptp.RespOk && mock.CurrentSlot == 4, "fragmented: slot write");
    }

    static void PressOk()
    {
        var log = new List<string>();
        using (var fake = new FakePtpIpCamera(new MockTransport()) { WaitForOkPolls = 4 })
        using (var t = Client(fake, log: log))
        {
            t.EnsureConnected();
            Check(t.CameraState == 6, "access granted after OK", t.CameraState?.ToString());
            Check(fake.Commands.Count(c => c.Code == FujiPtpIp.OpGetDevicePropValue && c.Params[0] == FujiPtpIp.PropEventsList) >= 5, "polled D212 while waiting");
            Check(fake.Sets.IsEmpty, "waiting for OK writes nothing");
            lock (log) Check(log.Any(l => l.Contains("waiting for OK")), "wire log mentions OK wait");
        }
        using (var fake = new FakePtpIpCamera(new MockTransport()) { WaitForOkPolls = 100000 })
        using (var t = Client(fake, accessWaitMs: 150))
        {
            CameraUnavailableException? ex = null;
            try { t.EnsureConnected(); } catch (CameraUnavailableException e) { ex = e; }
            Check(ex != null && ex.Message == WifiMessages.AccessTimeout, "OK never pressed -> plain message", ex?.Message);
        }
    }

    static void InitRefused()
    {
        using (var fake = new FakePtpIpCamera(new MockTransport()) { RejectInits = 1 })
        using (var t = Client(fake))
        {
            t.EnsureConnected();
            Check(fake.Connections == 2, "refused once -> retried and connected", fake.Connections.ToString());
        }
        using (var fake = new FakePtpIpCamera(new MockTransport()) { RejectInits = 5 })
        using (var t = Client(fake))
        {
            CameraUnavailableException? ex = null;
            try { t.EnsureConnected(); } catch (CameraUnavailableException e) { ex = e; }
            Check(ex != null && ex.State == "inUse" && ex.Message == WifiMessages.Refused, "refused twice -> CameraUnavailable", ex?.Message);
        }
    }

    static void ReadOnlyTripwire()
    {
        var mock = new MockTransport(currentSlot: 1);
        using var fake = new FakePtpIpCamera(mock);
        using var t = Client(fake, readOnly: true);
        t.EnsureConnected();
        bool threw = false;
        try { t.SetProp(Ptp.PropName, Ptp.EncodeString("nope")); } catch (InvalidOperationException) { threw = true; }
        Check(threw, "read-only: name write refused");
        threw = false;
        try { t.SetProp(0xD192, Ptp.U16(14)); } catch (InvalidOperationException) { threw = true; }
        Check(threw, "read-only: recipe prop write refused");
        Check(t.SetProp(Ptp.PropSlot, Ptp.U16(6)) == Ptp.RespOk && mock.CurrentSlot == 6, "read-only: slot selector still writable");
        Check(fake.Sets.All(s => s.Prop == Ptp.PropSlot), "read-only: nothing but 0xD18C reached the camera");

        // Whole service write path under the tripwire: fails cleanly, nothing but slot selection reaches the camera.
        var svc = Service(t, out var cache);
        try
        {
            var src = svc.ReadSlotsAsync().GetAwaiter().GetResult().Slots[0].Recipe.Clone();
            src.Highlight = 1.0;
            try { svc.WriteSlotAsync(2, src, "Blocked").GetAwaiter().GetResult(); } catch { }
            Check(fake.Sets.All(s => s.Prop == Ptp.PropSlot), "read-only: service write sent only slot selection");
        }
        finally { try { File.Delete(cache); } catch { } }
    }

    static void RemoteMode()
    {
        using (var fake = new FakePtpIpCamera(new MockTransport()))
        using (var t = Client(fake, mode: WifiHandshakeMode.Remote))
        {
            t.EnsureConnected();
            Check(fake.Sets.Any(s => s.Prop == FujiPtpIp.PropClientState && BitConverter.ToUInt16(s.Data) == 5), "remote: ClientState 0xDF01 = 5");
            Check(fake.Sets.Any(s => s.Prop == FujiPtpIp.PropRemoteVersion && BitConverter.ToUInt32(s.Data) == 0x2000C), "remote: RemoteVersion 0xDF24 = 0x2000C");
        }
        using (var fake = new FakePtpIpCamera(new MockTransport()))
        using (var t = Client(fake, readOnly: true, mode: WifiHandshakeMode.Remote))
        {
            t.EnsureConnected();
            Check(fake.Sets.IsEmpty, "remote + read-only: handshake writes skipped");
        }
    }

    static void Errors()
    {
        using (var fake = new FakePtpIpCamera(new MockTransport()))
        using (var t = Client(fake))
        {
            fake.Unsupported.Add(0xD18C);
            t.EnsureConnected();
            PtpResponseException? ex = null;
            try { t.GetProp(0xD18C); } catch (PtpResponseException e) { ex = e; }
            Check(ex?.Code == 0x200A, "unsupported prop -> PtpResponseException 0x200A", ex?.Code.ToString("X"));
            Check(t.SetProp(0xD18C, Ptp.U16(1)) == 0x200A, "unsupported set -> response code returned");
            Check(Ptp.ToInt16(t.GetProp(0xD18E)) == 7, "session still usable after an error response");
        }

        // Nothing listening: a free port that we close again.
        var l = new System.Net.Sockets.TcpListener(System.Net.IPAddress.Loopback, 0);
        l.Start(); int port = ((System.Net.IPEndPoint)l.LocalEndpoint).Port; l.Stop();
        using var dead = new PtpIpTransport(new PtpIpOptions { Host = "127.0.0.1", Port = port, ConnectTimeoutMs = 1500, ReadOnly = false });
        var sw = System.Diagnostics.Stopwatch.StartNew();
        CameraUnavailableException? cu = null;
        try { dead.EnsureConnected(); } catch (CameraUnavailableException e) { cu = e; }
        Check(cu != null && cu.Message.Contains($"127.0.0.1:{port}"), "no camera -> NotReachable message", cu?.Message);
        Check(sw.ElapsedMilliseconds < 4000, "no camera fails fast", sw.ElapsedMilliseconds + " ms");
        bool threw = false;
        try { dead.GetProp(0xD18C); } catch (CameraUnavailableException) { threw = true; }
        Check(threw, "GetProp before connect -> CameraUnavailable, not a crash");

        // Service status over an unreachable camera reports a message, not an exception.
        var svc = new CameraService(dead, settleMs: 0);
        var st = svc.GetStatusAsync().GetAwaiter().GetResult();
        Check(!st.Connected && st.Error != null && st.Error.Contains("Wi-Fi"), "status: wifi message", st.Error);
    }

    static void ConnectionLoss()
    {
        var mock = new MockTransport(currentSlot: 1);
        using var fake = new FakePtpIpCamera(mock);
        using var t = Client(fake);
        t.EnsureConnected();
        fake.DropAll();
        CameraUnavailableException? ex = null;
        try { t.GetProp(Ptp.PropSlot); } catch (CameraUnavailableException e) { ex = e; }
        Check(ex?.Message == WifiMessages.Lost, "dropped connection -> Lost message", ex?.Message);
        var info = t.EnsureConnected();
        Check(info.Model == "X-E5" && Ptp.ToInt16(t.GetProp(Ptp.PropSlot)) == 1, "reconnects after loss");
        Check(fake.Connections == 2, "second TCP connection used", fake.Connections.ToString());

        // Drop in the middle of a service read: the service surfaces CameraUnavailable, the next read works.
        fake.DropAfterOps = 10;
        var svc = Service(t, out var cache);
        try
        {
            // CameraService only maps COMException to CameraUnavailable mid-operation, so today this surfaces as
            // InvalidOperationException carrying the Wi-Fi "Lost" text (see report: one-line CameraService follow-up).
            string? msg = null;
            try { svc.ReadSlotsAsync().GetAwaiter().GetResult(); } catch (Exception e) { msg = e.Message; }
            Check(msg != null && msg.StartsWith(WifiMessages.Lost), "mid-read drop -> error carries the Wi-Fi Lost message", msg);
            var again = svc.ReadSlotsAsync().GetAwaiter().GetResult();
            Check(again.Slots.Count == 7, "read works after reconnect");
        }
        finally { try { File.Delete(cache); } catch { } }
    }

    static void DeviceInfoAndEvents()
    {
        using (var fake = new FakePtpIpCamera(new MockTransport()) { EmptyDeviceInfo = true, AckName = "X-E5" })
        using (var t = Client(fake))
        {
            var info = t.EnsureConnected();
            Check(info.Model == "X-E5" && info.Manufacturer == "FUJIFILM", "empty DeviceInfo -> model from init ack", info.ToString());
        }
        using (var fake = new FakePtpIpCamera(new MockTransport()))
        using (var t = Client(fake, events: true))
        {
            t.EnsureConnected();
            for (int i = 0; i < 100 && t.EventsReceived == 0; i++) Thread.Sleep(10);
            Check(t.EventsReceived == 1, "event channel receives an event", t.EventsReceived.ToString());
        }
        // Event channel unavailable is not fatal (camera only listens after remote setup).
        using (var fake = new FakePtpIpCamera(new MockTransport()))
        using (var t = new PtpIpTransport(new PtpIpOptions { Host = "127.0.0.1", Port = fake.Port, EventPort = 1, OpenEvents = true, OpenSessionDelayMs = 0, ConnectTimeoutMs = 500, ReadOnly = false }))
        {
            Check(t.EnsureConnected().Model == "X-E5", "missing event channel is not fatal");
        }
    }
}
