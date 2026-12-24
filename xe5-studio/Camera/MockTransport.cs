namespace XE5Studio.Camera;

/// What a fake camera body looks like over PTP (for --mock and the self-tests).
/// Slots: how many C slots the selector accepts (0 = no slot block at all, like an X-T3).
/// Absent: properties that answer AbsentCode (0x200A DevicePropNotSupported or 0x2002 GeneralError) to get and set.
/// Advertised: DevicePropertiesSupported from GetDeviceInfo (FujiLit must not rely on it).
public sealed record FakeBody(
    string Model = "X-E5", string Firmware = "1.12", int Slots = 7, ushort[]? Absent = null, ushort AbsentCode = 0x200A,
    ushort[]? Advertised = null, string Serial = "MOCK");

/// In-memory camera seeded with the real C1–C7 values read from the X-E5 (fw 1.12). Used for --mock and for tests.
/// Other bodies (FakeBody) reuse the same seed for their first N slots, minus their absent properties.
public sealed class MockTransport : IPtpTransport
{
    readonly object _lock = new();
    readonly Dictionary<int, Dictionary<ushort, short>> _slots = new();
    readonly Dictionary<int, string> _names = new();
    int _current;

    public FakeBody Body { get; }
    public bool IsMock => true;
    public int SetCount { get; private set; }
    /// Every property read (for checking the probe runs once per connection).
    public int GetCount { get; private set; }
    /// Test hook: properties the fake camera refuses to set (response 0x201D), like the real X-E5 does for some.
    public HashSet<ushort> RefuseProps { get; } = [];
    /// Test hook: properties it refuses but still changes (to exercise read-back acceptance).
    public HashSet<ushort> RefuseButApply { get; } = [];
    /// Every SetDevicePropValue, in order (prop, value as int16).
    public List<(ushort Prop, short Value)> Sets { get; } = [];

    public MockTransport(int currentSlot = 1) : this(new FakeBody(), currentSlot) { }

    public MockTransport(FakeBody body, int currentSlot = 1)
    {
        Body = body;
        _current = body.Slots == 0 ? 1 : Math.Min(currentSlot, body.Slots);
        foreach (var (slot, name, values) in Seed)
        {
            if (slot > Math.Max(body.Slots, 1)) break;
            _names[slot] = name;
            var d = new Dictionary<ushort, short>();
            for (int i = 0; i < values.Length; i++)
            {
                var p = (ushort)(0xD18E + i);
                if (body.Absent?.Contains(p) != true) d[p] = values[i];
            }
            _slots[slot] = d;
        }
    }

    // Values for D18E..D1A5 in order, exactly as read from the camera (signed int16).
    public static readonly (int slot, string name, short[] values)[] Seed =
    [
        (1, "Portra  800",        [7, 2, 400, 0, 17, 0, 0, 6, 2, 2, 1, 4, 3, -5, 10000, -20, -10, -30, -20, -32768, 0, 1, 1, 7]),
        (2, "ALPINE NEGATIVE",    [7, 2, -1, 0, 11, 0, 0, 6, 1, 3, 1, 2, 2, -4, 10000, -20, 10, 40, 0, -32768, 0, 1, 1, 7]),
        (3, "Kodak ultramax 400", [7, 2, 200, 0, 11, 0, 0, 6, 2, 1, 1, 2, -1, -5, 10000, 10, 10, 40, 0, -32768, 0, 1, 1, 7]),
        (4, "Summer Chrome",      [7, 2, -1, 0, 11, 0, 0, 6, 1, 1, 1, 2, 5, -6, 10000, -20, -20, 30, 0, -32768, 0, 1, 1, 7]),
        (5, "Warm Film",          [7, 2, 400, 0, 11, 0, 0, 6, 3, 3, 1, 2, 5, -6, 10000, -20, -20, 40, 0, -32768, 0, 1, 1, 7]),
        (6, "Rainny Day",         [7, 2, 400, 0, 17, 0, 0, 6, 2, 1, 1, 2, -1, -2, 10000, -20, 10, 0, 0, 8192, 0, 1, 1, 7]),
        (7, "Night Fujifilm",     [7, 2, -1, 0, 17, 0, 0, 6, 1, 1, 1, -32735, 0, 0, 10000, -20, -5, 20, 10, -32768, 0, 1, 1, 7]),
    ];

    public int CurrentSlot { get { lock (_lock) return _current; } }

    /// Test hook: simulate an unplug after this many more property writes (counting the slot selector). Once it fires, every
    /// call throws as WPD does when the cable is pulled (COMException), until Replug().
    public int? UnplugAfterSets { get; set; }
    public bool Unplugged { get; private set; }
    public void Unplug() { lock (_lock) Unplugged = true; }
    public void Replug() { lock (_lock) { Unplugged = false; UnplugAfterSets = null; } }

    void ThrowIfUnplugged()
    {
        if (Unplugged) throw new System.Runtime.InteropServices.COMException("WPD command failed (mock unplug)", unchecked((int)0x8007048F));
    }

    public DeviceInfo EnsureConnected()
    {
        lock (_lock)
        {
            if (Unplugged) throw new CameraUnavailableException(CameraMessages.NotFound);
            return new(Body.Model, Body.Firmware, "FUJIFILM", Body.Serial) { AdvertisedProps = Body.Advertised };
        }
    }

    public void Reset() { }

    bool InBlock(ushort prop) => prop >= Ptp.PropSlot && prop <= 0xD1A5;

    public byte[] GetProp(ushort prop)
    {
        lock (_lock)
        {
            ThrowIfUnplugged();
            GetCount++;
            if (InBlock(prop) && (Body.Slots == 0 || Body.Absent?.Contains(prop) == true))
                throw new PtpResponseException(Ptp.OpGetDevicePropValue, prop, Body.Slots == 0 ? 0x200Au : Body.AbsentCode);
            if (prop == Ptp.PropSlot) return Ptp.U16(_current);
            if (prop == Ptp.PropName) return Ptp.EncodeString(_names[_current]);
            if (_slots[_current].TryGetValue(prop, out var v)) return Ptp.U16(v);
            throw new PtpResponseException(Ptp.OpGetDevicePropValue, prop, 0x200A); // DevicePropNotSupported
        }
    }

    public uint SetProp(ushort prop, byte[] data)
    {
        lock (_lock)
        {
            ThrowIfUnplugged();
            if (UnplugAfterSets is int left)
            {
                if (left <= 0) { Unplugged = true; ThrowIfUnplugged(); }
                UnplugAfterSets = left - 1;
            }
            SetCount++;
            short value = data.Length >= 2 ? BitConverter.ToInt16(data, 0) : (short)0;
            if (prop != Ptp.PropName) Sets.Add((prop, value));
            if (InBlock(prop) && (Body.Slots == 0 || Body.Absent?.Contains(prop) == true))
                return Body.Slots == 0 ? 0x200Au : Body.AbsentCode;
            if (prop == Ptp.PropSlot)
            {
                int s = BitConverter.ToUInt16(data, 0);
                // X-M5 / GFX100S answer 0x200A past their last slot (camera-support.md §3); the X-E5 refuses 8+.
                if (s < 1 || s > Body.Slots) return Body.Slots < 7 ? 0x200Au : 0x201Cu;
                _current = s;
                return Ptp.RespOk;
            }
            if (RefuseProps.Contains(prop)) return 0x201D;
            if (RefuseButApply.Contains(prop)) { if (_slots[_current].ContainsKey(prop)) _slots[_current][prop] = value; return 0x201D; }
            if (prop == Ptp.PropName) { _names[_current] = Ptp.DecodeString(data); return Ptp.RespOk; }
            if (!_slots[_current].ContainsKey(prop)) return 0x200A;
            if (prop == 0xD195)
            {
                // Grain as every tested body behaves: Off is written as 1 and reads back 6 (small remembered) or 7 (large);
                // writes of 0, 6, 7, 8 are refused 0x201C.
                if (value is 0 or 6 or 7 or 8) return 0x201C;
                if (value == 1)
                {
                    var prev = _slots[_current][prop];
                    _slots[_current][prop] = (short)(prev is 4 or 5 or 7 ? 7 : 6);
                    return Ptp.RespOk;
                }
            }
            _slots[_current][prop] = value;
            return Ptp.RespOk;
        }
    }

    public void Dispose() { }
}
