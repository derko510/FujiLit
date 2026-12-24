// WPD COM interop for sending raw PTP/MTP operations to the camera via IPortableDevice.SendCommand.
// Based on the proof-of-concept that was verified on a real X-E5 (fw 1.12): ReadOp and WriteOp both work.
#nullable disable
using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

namespace XE5Studio.Camera.Wpd {

[StructLayout(LayoutKind.Sequential)]
public struct PROPERTYKEY { public Guid fmtid; public uint pid; public PROPERTYKEY(Guid g, uint p) { fmtid = g; pid = p; } }

[StructLayout(LayoutKind.Explicit, Size = 24)]
public struct PROPVARIANT {
    [FieldOffset(0)] public ushort vt;
    [FieldOffset(8)] public uint uintVal;
    [FieldOffset(8)] public IntPtr ptr;
}

[ComImport, Guid("6848f6f2-3155-4f86-b6f5-263eeeab3143"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IPortableDeviceValues {
    void GetCount(ref uint c);
    void GetAt(uint index, ref PROPERTYKEY key, IntPtr value);
    void SetValue(ref PROPERTYKEY key, IntPtr value);
    void GetValue(ref PROPERTYKEY key, IntPtr value);
    void SetStringValue(ref PROPERTYKEY key, [MarshalAs(UnmanagedType.LPWStr)] string v);
    void GetStringValue(ref PROPERTYKEY key, [MarshalAs(UnmanagedType.LPWStr)] out string v);
    void SetUnsignedIntegerValue(ref PROPERTYKEY key, uint v);
    void GetUnsignedIntegerValue(ref PROPERTYKEY key, out uint v);
    void SetSignedIntegerValue(ref PROPERTYKEY key, int v);
    void GetSignedIntegerValue(ref PROPERTYKEY key, out int v);
    void SetUnsignedLargeIntegerValue(ref PROPERTYKEY key, ulong v);
    void GetUnsignedLargeIntegerValue(ref PROPERTYKEY key, out ulong v);
    void SetSignedLargeIntegerValue(ref PROPERTYKEY key, long v);
    void GetSignedLargeIntegerValue(ref PROPERTYKEY key, out long v);
    void SetFloatValue(ref PROPERTYKEY key, float v);
    void GetFloatValue(ref PROPERTYKEY key, out float v);
    void SetErrorValue(ref PROPERTYKEY key, int v);
    void GetErrorValue(ref PROPERTYKEY key, out int v);
    void SetKeyValue(ref PROPERTYKEY key, ref PROPERTYKEY v);
    void GetKeyValue(ref PROPERTYKEY key, out PROPERTYKEY v);
    void SetBoolValue(ref PROPERTYKEY key, int v);
    void GetBoolValue(ref PROPERTYKEY key, out int v);
    void SetIUnknownValue(ref PROPERTYKEY key, [MarshalAs(UnmanagedType.IUnknown)] object v);
    void GetIUnknownValue(ref PROPERTYKEY key, [MarshalAs(UnmanagedType.IUnknown)] out object v);
    void SetGuidValue(ref PROPERTYKEY key, ref Guid v);
    void GetGuidValue(ref PROPERTYKEY key, out Guid v);
    void SetBufferValue(ref PROPERTYKEY key, [MarshalAs(UnmanagedType.LPArray, SizeParamIndex = 2)] byte[] v, uint cb);
    void GetBufferValue(ref PROPERTYKEY key, out IntPtr v, out uint cb);
    void SetIPortableDeviceValuesValue(ref PROPERTYKEY key, IPortableDeviceValues v);
    void GetIPortableDeviceValuesValue(ref PROPERTYKEY key, out IPortableDeviceValues v);
    void SetIPortableDevicePropVariantCollectionValue(ref PROPERTYKEY key, IPortableDevicePropVariantCollection v);
    void GetIPortableDevicePropVariantCollectionValue(ref PROPERTYKEY key, out IPortableDevicePropVariantCollection v);
    void SetIPortableDeviceKeyCollectionValue(ref PROPERTYKEY key, IntPtr v);
    void GetIPortableDeviceKeyCollectionValue(ref PROPERTYKEY key, out IntPtr v);
    void SetIPortableDeviceValuesCollectionValue(ref PROPERTYKEY key, IntPtr v);
    void GetIPortableDeviceValuesCollectionValue(ref PROPERTYKEY key, out IntPtr v);
    void RemoveValue(ref PROPERTYKEY key);
    void CopyValuesFromPropertyStore(IntPtr store);
    void CopyValuesToPropertyStore(IntPtr store);
    void Clear();
}

[ComImport, Guid("89b2e422-4f1b-4316-bcef-a44afea83eb3"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IPortableDevicePropVariantCollection {
    void GetCount(ref uint c);
    void GetAt(uint i, ref PROPVARIANT v);
    void Add(ref PROPVARIANT v);
    void GetType(out ushort vt);
    void ChangeType(ushort vt);
    void Clear();
    void RemoveAt(uint i);
}

[ComImport, Guid("625e2df8-6392-4cf0-9ad1-3cfa5f17775c"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IPortableDevice {
    void Open([MarshalAs(UnmanagedType.LPWStr)] string id, IPortableDeviceValues clientInfo);
    void SendCommand(uint flags, IPortableDeviceValues parameters, out IPortableDeviceValues results);
    void Content(out IntPtr content);
    void Capabilities(out IntPtr caps);
    void Cancel();
    void Close();
    void Advise(uint flags, IntPtr cb, IntPtr p, [MarshalAs(UnmanagedType.LPWStr)] out string cookie);
    void Unadvise([MarshalAs(UnmanagedType.LPWStr)] string cookie);
    void GetPnPDeviceID([MarshalAs(UnmanagedType.LPWStr)] out string id);
}

/// IPortableDeviceManager (PortableDeviceApi.dll). String buffers are passed as raw pointers to avoid char-marshalling ambiguity.
[ComImport, Guid("a1567595-4c2f-4574-a6fa-ecef917b9a40"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IPortableDeviceManager {
    void GetDevices([In, Out, MarshalAs(UnmanagedType.LPArray)] IntPtr[] pPnPDeviceIDs, ref uint pcPnPDeviceIDs);
    void RefreshDeviceList();
    void GetDeviceFriendlyName([MarshalAs(UnmanagedType.LPWStr)] string id, IntPtr name, ref uint cch);
    void GetDeviceDescription([MarshalAs(UnmanagedType.LPWStr)] string id, IntPtr desc, ref uint cch);
    void GetDeviceManufacturer([MarshalAs(UnmanagedType.LPWStr)] string id, IntPtr manufacturer, ref uint cch);
    void GetDeviceProperty([MarshalAs(UnmanagedType.LPWStr)] string id, [MarshalAs(UnmanagedType.LPWStr)] string prop, IntPtr data, ref uint cb, ref uint type);
    void GetPrivateDevices([In, Out, MarshalAs(UnmanagedType.LPArray)] IntPtr[] pPnPDeviceIDs, ref uint pcPnPDeviceIDs);
}

public sealed class WpdDeviceEntry {
    public string Id; public string FriendlyName; public string Description; public string Manufacturer;
}

public static class DeviceManager {
    static object Create(string clsid) { return Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid(clsid), true)); }

    public static List<WpdDeviceEntry> List() {
        var mgr = (IPortableDeviceManager)Create("0af10cec-2ecd-4b92-9581-34f6ae0637f3");
        try {
            try { mgr.RefreshDeviceList(); } catch { }
            uint n = 0;
            mgr.GetDevices(null, ref n);
            var list = new List<WpdDeviceEntry>();
            if (n == 0) return list;
            var ptrs = new IntPtr[n];
            mgr.GetDevices(ptrs, ref n);
            for (int i = 0; i < n; i++) {
                if (ptrs[i] == IntPtr.Zero) continue;
                string id = Marshal.PtrToStringUni(ptrs[i]);
                Marshal.FreeCoTaskMem(ptrs[i]);
                list.Add(new WpdDeviceEntry {
                    Id = id,
                    FriendlyName = Str(mgr, id, 0),
                    Description = Str(mgr, id, 1),
                    Manufacturer = Str(mgr, id, 2),
                });
            }
            return list;
        } finally { Marshal.ReleaseComObject(mgr); }
    }

    static string Str(IPortableDeviceManager mgr, string id, int which) {
        try {
            uint cch = 0;
            Call(mgr, which, id, IntPtr.Zero, ref cch);
            if (cch == 0) return "";
            IntPtr buf = Marshal.AllocHGlobal((int)cch * 2 + 2);
            try {
                Call(mgr, which, id, buf, ref cch);
                return Marshal.PtrToStringUni(buf) ?? "";
            } finally { Marshal.FreeHGlobal(buf); }
        } catch { return ""; }
    }

    static void Call(IPortableDeviceManager mgr, int which, string id, IntPtr buf, ref uint cch) {
        switch (which) {
            case 0: mgr.GetDeviceFriendlyName(id, buf, ref cch); break;
            case 1: mgr.GetDeviceDescription(id, buf, ref cch); break;
            default: mgr.GetDeviceManufacturer(id, buf, ref cch); break;
        }
    }
}

public sealed class PtpDevice : IDisposable {
    static readonly Guid CMD_CAT = new Guid("F0422A9C-5DC8-4440-B5BD-5DF28835658A");
    static readonly Guid MTP = new Guid("4d545058-1a2e-4106-a357-771e0819fc56");
    static readonly Guid CLIENT = new Guid("204D9F0C-2292-4080-9F42-40664E70F859");
    static PROPERTYKEY K(Guid g, uint p) { return new PROPERTYKEY(g, p); }
    static PROPERTYKEY CATEGORY = K(CMD_CAT, 1001), ID = K(CMD_CAT, 1002), HR = K(CMD_CAT, 1003);
    static PROPERTYKEY OPCODE = K(MTP, 1001), PARAMS = K(MTP, 1002), RESP = K(MTP, 1003),
        CONTEXT = K(MTP, 1006), TOTAL = K(MTP, 1007), TOREAD = K(MTP, 1008), NREAD = K(MTP, 1009), TOWRITE = K(MTP, 1010), DATA = K(MTP, 1012);

    IPortableDevice dev;
    public string DeviceId { get; }
    public uint LastResponse;

    static object Create(string clsid) { return Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid(clsid), true)); }
    static IPortableDeviceValues NewValues() { return (IPortableDeviceValues)Create("0c15d503-d017-47ce-9016-7b3f978721cc"); }

    public PtpDevice(string deviceId) {
        DeviceId = deviceId;
        dev = (IPortableDevice)Create("728a21c5-3d9e-48d7-9810-864848f0f404");
        var ci = NewValues();
        var name = K(CLIENT, 2); ci.SetStringValue(ref name, "XE5 Studio");
        var maj = K(CLIENT, 3); ci.SetUnsignedIntegerValue(ref maj, 1);
        var min = K(CLIENT, 4); ci.SetUnsignedIntegerValue(ref min, 0);
        var rev = K(CLIENT, 5); ci.SetUnsignedIntegerValue(ref rev, 0);
        dev.Open(deviceId, ci);
    }

    public void Dispose() {
        var d = dev; dev = null;
        if (d == null) return;
        try { d.Close(); } catch { }
        try { Marshal.ReleaseComObject(d); } catch { }
    }

    IPortableDeviceValues Cmd(uint cmdId) {
        var v = NewValues(); var g = MTP;
        v.SetGuidValue(ref CATEGORY, ref g); v.SetUnsignedIntegerValue(ref ID, cmdId); return v;
    }
    static void Check(IPortableDeviceValues r) { int hr; r.GetErrorValue(ref HR, out hr); if (hr != 0) throw new COMException("WPD command failed", hr); }

    IPortableDevice Dev { get { if (dev == null) throw new ObjectDisposedException("PtpDevice"); return dev; } }

    /// Run a PTP operation with a data phase sent to the camera (e.g. SetDevicePropValue 0x1016).
    public uint WriteOp(ushort op, byte[] data, params uint[] args) {
        var p = Cmd(14);
        p.SetUnsignedIntegerValue(ref OPCODE, op);
        var col = (IPortableDevicePropVariantCollection)Create("08a99e2f-6d6d-4b80-af5a-baf2bcbe4cb9");
        foreach (var a in args) { var pv = new PROPVARIANT(); pv.vt = 19; pv.uintVal = a; col.Add(ref pv); }
        p.SetIPortableDevicePropVariantCollectionValue(ref PARAMS, col);
        p.SetUnsignedLargeIntegerValue(ref TOTAL, (ulong)data.Length);
        IPortableDeviceValues r; Dev.SendCommand(0, p, out r); Check(r);
        string ctx; r.GetStringValue(ref CONTEXT, out ctx);
        var wp = Cmd(16);
        wp.SetStringValue(ref CONTEXT, ctx);
        wp.SetUnsignedIntegerValue(ref TOWRITE, (uint)data.Length);
        wp.SetBufferValue(ref DATA, data, (uint)data.Length);
        IPortableDeviceValues wr; Dev.SendCommand(0, wp, out wr); Check(wr);
        var ep = Cmd(17); ep.SetStringValue(ref CONTEXT, ctx);
        IPortableDeviceValues er; Dev.SendCommand(0, ep, out er); Check(er);
        uint resp; er.GetUnsignedIntegerValue(ref RESP, out resp); LastResponse = resp;
        return resp;
    }

    /// Run a PTP operation that returns a data phase (read-only operations).
    public byte[] ReadOp(ushort op, params uint[] args) {
        var p = Cmd(13);
        p.SetUnsignedIntegerValue(ref OPCODE, op);
        var col = (IPortableDevicePropVariantCollection)Create("08a99e2f-6d6d-4b80-af5a-baf2bcbe4cb9");
        foreach (var a in args) { var pv = new PROPVARIANT(); pv.vt = 19; pv.uintVal = a; col.Add(ref pv); }
        p.SetIPortableDevicePropVariantCollectionValue(ref PARAMS, col);
        IPortableDeviceValues r; Dev.SendCommand(0, p, out r); Check(r);
        string ctx; r.GetStringValue(ref CONTEXT, out ctx);
        ulong total; r.GetUnsignedLargeIntegerValue(ref TOTAL, out total);
        var ms = new MemoryStream();
        while ((ulong)ms.Length < total) {
            uint want = (uint)Math.Min(total - (ulong)ms.Length, 262144UL);
            var rp = Cmd(15);
            rp.SetStringValue(ref CONTEXT, ctx);
            rp.SetUnsignedIntegerValue(ref TOREAD, want);
            rp.SetBufferValue(ref DATA, new byte[want], want);
            IPortableDeviceValues rr; Dev.SendCommand(0, rp, out rr); Check(rr);
            IntPtr buf; uint cb; rr.GetBufferValue(ref DATA, out buf, out cb);
            uint got; rr.GetUnsignedIntegerValue(ref NREAD, out got);
            var chunk = new byte[got]; Marshal.Copy(buf, chunk, 0, (int)got); Marshal.FreeCoTaskMem(buf);
            ms.Write(chunk, 0, chunk.Length);
            if (got == 0) break;
        }
        var ep = Cmd(17); ep.SetStringValue(ref CONTEXT, ctx);
        IPortableDeviceValues er; Dev.SendCommand(0, ep, out er); Check(er);
        uint resp; er.GetUnsignedIntegerValue(ref RESP, out resp); LastResponse = resp;
        return ms.ToArray();
    }
}

/// Little-endian PTP dataset reader.
public sealed class PtpReader {
    readonly byte[] b; public int Pos;
    public PtpReader(byte[] data, int pos = 0) { b = data; Pos = pos; }
    public bool More { get { return Pos < b.Length; } }
    public byte U8() { return b[Pos++]; }
    public ushort U16() { var v = BitConverter.ToUInt16(b, Pos); Pos += 2; return v; }
    public uint U32() { var v = BitConverter.ToUInt32(b, Pos); Pos += 4; return v; }
    public string Str() { int n = U8(); if (n == 0) return ""; var s = Encoding.Unicode.GetString(b, Pos, (n - 1) * 2); Pos += n * 2; return s; }
    public ushort[] A16() { uint n = U32(); var a = new ushort[n]; for (int i = 0; i < n; i++) a[i] = U16(); return a; }
}
}
