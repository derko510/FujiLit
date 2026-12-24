using System.Runtime.InteropServices;
using System.Text;
using XE5Studio.Camera.Wpd;

namespace XE5Studio.Camera;

/// GetDeviceInfo. Model is what identifies the body (never the USB PID). AdvertisedProps (DevicePropertiesSupported) is kept
/// for logging only: Fuji bodies leave the slot block out (GFX100S) or advertise nothing at all (X-T30 II) and still answer.
public sealed record DeviceInfo(string Model, string Firmware, string Manufacturer, string Serial)
{
    public IReadOnlyList<ushort>? AdvertisedProps { get; init; }
}

/// Thrown when the camera is absent / not reachable. Maps to HTTP 503 with a plain-language message.
/// State: "absent" (nothing found), "wrongMode" (a Fujifilm USB device is present but not as the WPD camera),
/// "inUse" (found but another program holds it), "absent" also for a lost connection.
public class CameraUnavailableException(string message, string state = "absent") : Exception(message)
{
    public string State { get; } = state;
}

/// Looks for any present USB device with Fujifilm's vendor id (04CB) via cfgmgr32, independent of WPD.
public static class UsbProbe
{
    const int CR_SUCCESS = 0;
    const uint CM_GETIDLIST_FILTER_ENUMERATOR = 0x1, CM_GETIDLIST_FILTER_PRESENT = 0x100;

    [System.Runtime.InteropServices.DllImport("cfgmgr32.dll", CharSet = System.Runtime.InteropServices.CharSet.Unicode)]
    static extern int CM_Get_Device_ID_List_SizeW(out uint len, string filter, uint flags);

    [System.Runtime.InteropServices.DllImport("cfgmgr32.dll", CharSet = System.Runtime.InteropServices.CharSet.Unicode)]
    static extern int CM_Get_Device_ID_ListW(string filter, char[] buffer, uint len, uint flags);

    public static List<string> FujifilmUsbDevices()
    {
        try
        {
            uint flags = CM_GETIDLIST_FILTER_ENUMERATOR | CM_GETIDLIST_FILTER_PRESENT;
            if (CM_Get_Device_ID_List_SizeW(out var len, "USB", flags) != CR_SUCCESS || len == 0) return [];
            var buf = new char[len];
            if (CM_Get_Device_ID_ListW("USB", buf, len, flags) != CR_SUCCESS) return [];
            return new string(buf).Split('\0', StringSplitOptions.RemoveEmptyEntries)
                .Where(id => id.Contains("VID_04CB", StringComparison.OrdinalIgnoreCase)).ToList();
        }
        catch { return []; }
    }
}

/// Thrown when the camera answers a PTP operation with a non-OK response code.
public sealed class PtpResponseException(ushort op, uint prop, uint code)
    : Exception($"Camera rejected operation 0x{op:X4} on 0x{prop:X4} (response 0x{code:X4}).")
{
    public uint Code { get; } = code;
}

/// Minimal seam over the camera: get/set device property values. Implemented by WPD (real) and in-memory mock.
public interface IPtpTransport : IDisposable
{
    bool IsMock { get; }
    /// Ensure an open session; throws CameraUnavailableException with a plain-language message if not possible.
    DeviceInfo EnsureConnected();
    /// Close the current session (next EnsureConnected reopens).
    void Reset();
    byte[] GetProp(ushort prop);
    /// SetDevicePropValue; returns the PTP response code (0x2001 = OK).
    uint SetProp(ushort prop, byte[] data);
}

public static class Ptp
{
    public const ushort OpGetDeviceInfo = 0x1001;
    public const ushort OpGetDevicePropValue = 0x1015;
    public const ushort OpSetDevicePropValue = 0x1016;
    public const uint RespOk = 0x2001;

    public const ushort PropSlot = 0xD18C;
    public const ushort PropName = 0xD18D;

    public static byte[] U16(int v) => BitConverter.GetBytes(unchecked((ushort)v));

    /// PTP response code names (ISO 15740) for failures.
    public static string ResponseName(uint code) => code switch
    {
        0x2001 => "OK", 0x2002 => "GeneralError", 0x2003 => "SessionNotOpen", 0x2005 => "OperationNotSupported",
        0x2006 => "ParameterNotSupported", 0x2007 => "IncompleteTransfer", 0x200A => "DevicePropNotSupported",
        0x200F => "AccessDenied", 0x2019 => "DeviceBusy", 0x201B => "InvalidParameter", 0x201C => "InvalidDevicePropFormat",
        0x201D => "InvalidDevicePropValue", 0x201E => "InvalidParameter", _ => "Unknown",
    };

    public static short ToInt16(byte[] b)
    {
        if (b.Length < 2) throw new InvalidDataException($"Expected 2 bytes, got {b.Length}.");
        return BitConverter.ToInt16(b, 0);
    }

    /// PTP string: u8 char count including the null terminator, then UTF-16LE chars including the null. Empty = single 0 byte.
    public static byte[] EncodeString(string s)
    {
        if (s.Length == 0) return [0];
        if (s.Length > 254) throw new ArgumentException("PTP string too long.");
        var chars = Encoding.Unicode.GetBytes(s + "\0");
        var buf = new byte[1 + chars.Length];
        buf[0] = (byte)(s.Length + 1);
        Buffer.BlockCopy(chars, 0, buf, 1, chars.Length);
        return buf;
    }

    public static string DecodeString(byte[] b)
    {
        if (b.Length < 1 || b[0] == 0) return "";
        int n = b[0] - 1;
        n = Math.Min(n, (b.Length - 1) / 2);
        return Encoding.Unicode.GetString(b, 1, n * 2);
    }
}

public static class CameraMessages
{
    public const string NotFound =
        "No Fujifilm camera was found over USB. On the camera, open the menu and set CONNECTION SETTING > PC CONNECTION MODE " +
        "(CONNECTION MODE on some bodies) to \"USB RAW CONV./BACKUP RESTORE\". Then turn the camera off, connect it to this PC with a " +
        "USB data cable, and turn it on (set the mode first, then plug in, then power on). If it still isn't detected, try another cable or USB port.";

    public static string OpenFailed(int hr) =>
        $"A Fujifilm camera was detected but could not be opened (error 0x{hr:X8}). Close any other program that may be using the camera " +
        "(Fujifilm X RAW STUDIO, X Acquire, the Windows Photos import), then unplug the cable, turn the camera off and on, and plug it back in. " +
        "Make sure the camera is in USB RAW CONV./BACKUP RESTORE connection mode.";

    public const string WrongMode =
        "Fujifilm camera found, but it is in the wrong USB mode. On the camera set CONNECTION SETTING > PC CONNECTION MODE to " +
        "USB RAW CONV./BACKUP RESTORE. Turn the camera off, plug it in, then turn it on.";

    public const string Lost =
        "Lost the connection to the camera. Check the USB cable, make sure the camera is on and in USB RAW CONV./BACKUP RESTORE " +
        "connection mode, then try again.";
}

/// Real camera via Windows Portable Devices. Not thread-safe: CameraService serializes all calls.
public sealed class WpdTransport : IPtpTransport
{
    PtpDevice? _dev;
    DeviceInfo? _info;
    readonly bool _readOnly = CameraSafety.ReadOnlyFromEnv();
    public bool ReadOnly => _readOnly;

    public bool IsMock => false;

    /// Any Fujifilm device (VID 04CB, any PID: PIDs collide and are unknown for some bodies), else a FUJIFILM-made WPD device.
    /// Which body it is comes from GetDeviceInfo's Model afterwards.
    internal static WpdDeviceEntry? FindCamera(List<WpdDeviceEntry> devices)
    {
        return devices.FirstOrDefault(d => (d.Id ?? "").Contains("vid_04cb", StringComparison.OrdinalIgnoreCase))
            ?? devices.FirstOrDefault(d => (d.Manufacturer ?? "").Contains("FUJIFILM", StringComparison.OrdinalIgnoreCase));
    }

    public DeviceInfo EnsureConnected()
    {
        List<WpdDeviceEntry> devices;
        try { devices = DeviceManager.List(); }
        catch (Exception e)
        {
            Reset();
            throw new CameraUnavailableException("Windows Portable Devices is not available on this PC (" + e.Message + "). " + CameraMessages.NotFound);
        }

        var cam = FindCamera(devices);
        if (cam == null)
        {
            Reset();
            // A Fujifilm USB device that Windows doesn't expose as a portable device = camera in another USB mode.
            if (UsbProbe.FujifilmUsbDevices().Count > 0) throw new CameraUnavailableException(CameraMessages.WrongMode, "wrongMode");
            throw new CameraUnavailableException(CameraMessages.NotFound);
        }

        if (_dev != null && _info != null && string.Equals(_dev.DeviceId, cam.Id, StringComparison.OrdinalIgnoreCase))
            return _info;

        Reset();
        try { _dev = new PtpDevice(cam.Id); }
        catch (COMException e) { _dev = null; throw new CameraUnavailableException(CameraMessages.OpenFailed(e.HResult), "inUse"); }

        try { _info = ReadDeviceInfo(_dev, cam); }
        catch (Exception)
        {
            Reset();
            throw new CameraUnavailableException(CameraMessages.Lost);
        }
        return _info;
    }

    static DeviceInfo ReadDeviceInfo(PtpDevice dev, WpdDeviceEntry entry)
    {
        var d = dev.ReadOp(Ptp.OpGetDeviceInfo);
        var r = new PtpReader(d);
        r.U16(); r.U32(); r.U16(); r.Str(); r.U16();
        r.A16(); r.A16();
        var props = r.A16();
        r.A16(); r.A16();
        string manu = r.Str(), model = r.Str(), version = r.Str();
        string serial = r.More ? r.Str() : "";
        // No model string: use the WPD friendly name; if that's empty too the body is unknown (probe-only capabilities).
        if (string.IsNullOrWhiteSpace(model)) model = entry.FriendlyName ?? "";
        return new DeviceInfo(model, version, manu, serial) { AdvertisedProps = props };
    }

    public void Reset()
    {
        _dev?.Dispose();
        _dev = null;
        _info = null;
    }

    PtpDevice Dev => _dev ?? throw new CameraUnavailableException(CameraMessages.Lost);

    public byte[] GetProp(ushort prop)
    {
        var data = Dev.ReadOp(Ptp.OpGetDevicePropValue, prop);
        if (Dev.LastResponse != Ptp.RespOk) throw new PtpResponseException(Ptp.OpGetDevicePropValue, prop, Dev.LastResponse);
        return data;
    }

    public uint SetProp(ushort prop, byte[] data)
    {
        // Safety tripwire for test runs against the real camera: only the slot selector may be written.
        if (_readOnly && prop != Ptp.PropSlot)
            throw new InvalidOperationException($"Read-only mode (FUJILIT_READONLY=1): refusing to write property 0x{prop:X4} to the camera.");
        return Dev.WriteOp(Ptp.OpSetDevicePropValue, data, prop);
    }

    public void Dispose() => Reset();
}
