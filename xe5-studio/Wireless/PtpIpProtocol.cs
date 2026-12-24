using System.Buffers.Binary;
using System.Text;

namespace XE5Studio.Wireless;

/// Fujifilm's flavour of PTP/IP, as implemented by libgphoto2 (camlibs/ptp2/fujiptpip.c) and petabyt/libfuji (lib/fuji.c).
/// It is NOT standard PTP/IP (no Cmd_Request/Start_Data/End_Data packets, no Init_Event handshake on port 15740):
///  * one 82-byte init packet with a magic "protocol version" 0x8f53e4f2, answered by a variable-length ack;
///  * after that, plain PTP-over-USB style containers on the same TCP stream:
///      u32 length (incl. header) | u16 type (1 cmd, 2 data, 3 response, 4 event) | u16 code | u32 transaction id | payload
///  * goodbye: 08 00 00 00 FF FF FF FF.
/// All integers little-endian. See docs/wireless.md.
public static class FujiPtpIp
{
    public const int CommandPort = 55740;          // FUJI_CMD_IP_PORT
    public const int EventPortOffset = 1;          // 55741, only listening after remote/live-view setup (libgphoto2 comment)
    public const uint ProtocolVersion = 0x8f53e4f2; // FUJI_PROTOCOL_VERSION
    public const int InitPacketLength = 82;
    public const int MaxClientNameChars = 26;      // (82 - 28 - 1) / 2 per libgphoto2

    public const uint InitCommandRequest = 1, InitCommandAck = 2, InitFail = 5;
    public const ushort TypeCommand = 1, TypeData = 2, TypeResponse = 3, TypeEvent = 4;

    public const ushort OpGetDeviceInfo = 0x1001, OpOpenSession = 0x1002, OpCloseSession = 0x1003;
    public const ushort OpGetDevicePropValue = 0x1015, OpSetDevicePropValue = 0x1016;
    public const uint RespOk = 0x2001, RespSessionAlreadyOpen = 0x201E;

    // Fuji vendor properties used during the handshake (libfuji lib/fujiptp.h).
    public const ushort PropEventsList = 0xD212;   // u16 count, then { u16 code, u32 value } per changed property
    public const ushort PropCameraState = 0xDF00;  // 0 = waiting for the user to press OK on the camera
    public const ushort PropClientState = 0xDF01;  // set by the client (5 = remote mode); may raise a Yes/No dialog
    public const ushort PropRemoteVersion = 0xDF24;
    public const uint RemoteVersionToSet = 0x2000C; // FUJI_CAM_CONNECT_REMOTE_VER
    public const int CameraStateWaitForAccess = 0;

    public static readonly byte[] Goodbye = [0x08, 0x00, 0x00, 0x00, 0xFF, 0xFF, 0xFF, 0xFF];

    /// Fixed client GUID (libfuji uses a constant too). The camera may remember it as the "registered" client.
    public static readonly byte[] DefaultGuid =
        [0x46, 0x75, 0x6A, 0x69, 0x4C, 0x69, 0x74, 0x2D, 0x58, 0x45, 0x35, 0x2D, 0x50, 0x43, 0x00, 0x01];

    public static byte[] BuildInit(string clientName, byte[]? guid = null)
    {
        guid ??= DefaultGuid;
        if (guid.Length != 16) throw new ArgumentException("GUID must be 16 bytes.");
        var p = new byte[InitPacketLength];
        BinaryPrimitives.WriteUInt32LittleEndian(p.AsSpan(0), InitPacketLength);
        BinaryPrimitives.WriteUInt32LittleEndian(p.AsSpan(4), InitCommandRequest);
        BinaryPrimitives.WriteUInt32LittleEndian(p.AsSpan(8), ProtocolVersion);
        guid.CopyTo(p, 12);
        var name = clientName.Length > MaxClientNameChars ? clientName[..MaxClientNameChars] : clientName;
        Encoding.Unicode.GetBytes(name).CopyTo(p, 28); // rest stays zero = null terminator
        return p;
    }

    public sealed record InitAck(bool Ok, uint Type, uint ConnectionNumber, string CameraName, uint FailReason);

    /// Parses a full init reply (length prefix included). Ack: len, type=2, u32 conn number, 16-byte GUID, UTF-16 name.
    /// Fail: len, type=5, u32 reason.
    public static InitAck ParseInitAck(byte[] packet)
    {
        if (packet.Length < 8) throw new InvalidDataException($"Init reply too short ({packet.Length} bytes).");
        uint type = BinaryPrimitives.ReadUInt32LittleEndian(packet.AsSpan(4));
        if (type == InitFail)
            return new InitAck(false, type, 0, "", packet.Length >= 12 ? BinaryPrimitives.ReadUInt32LittleEndian(packet.AsSpan(8)) : 0);
        if (type != InitCommandAck) return new InitAck(false, type, 0, "", 0);
        uint conn = packet.Length >= 12 ? BinaryPrimitives.ReadUInt32LittleEndian(packet.AsSpan(8)) : 0;
        string name = "";
        if (packet.Length > 28)
        {
            int end = 28;
            while (end + 1 < packet.Length && (packet[end] != 0 || packet[end + 1] != 0)) end += 2;
            name = Encoding.Unicode.GetString(packet, 28, end - 28);
        }
        return new InitAck(true, type, conn, name, 0);
    }

    public static byte[] BuildInitAck(uint connectionNumber, string cameraName, int totalLength = 68)
    {
        var p = new byte[totalLength];
        BinaryPrimitives.WriteUInt32LittleEndian(p.AsSpan(0), (uint)totalLength);
        BinaryPrimitives.WriteUInt32LittleEndian(p.AsSpan(4), InitCommandAck);
        BinaryPrimitives.WriteUInt32LittleEndian(p.AsSpan(8), connectionNumber);
        var nameBytes = Encoding.Unicode.GetBytes(cameraName);
        int max = totalLength - 28 - 2;
        Array.Copy(nameBytes, 0, p, 28, Math.Min(nameBytes.Length, max - (max % 2)));
        return p;
    }

    public static byte[] BuildInitFail(uint reason)
    {
        var p = new byte[12];
        BinaryPrimitives.WriteUInt32LittleEndian(p.AsSpan(0), 12);
        BinaryPrimitives.WriteUInt32LittleEndian(p.AsSpan(4), InitFail);
        BinaryPrimitives.WriteUInt32LittleEndian(p.AsSpan(8), reason);
        return p;
    }

    public static byte[] BuildContainer(ushort type, ushort code, uint transactionId, ReadOnlySpan<byte> payload)
    {
        var p = new byte[12 + payload.Length];
        BinaryPrimitives.WriteUInt32LittleEndian(p.AsSpan(0), (uint)p.Length);
        BinaryPrimitives.WriteUInt16LittleEndian(p.AsSpan(4), type);
        BinaryPrimitives.WriteUInt16LittleEndian(p.AsSpan(6), code);
        BinaryPrimitives.WriteUInt32LittleEndian(p.AsSpan(8), transactionId);
        payload.CopyTo(p.AsSpan(12));
        return p;
    }

    public static byte[] BuildCommand(ushort code, uint transactionId, params uint[] parameters)
    {
        var payload = new byte[parameters.Length * 4];
        for (int i = 0; i < parameters.Length; i++) BinaryPrimitives.WriteUInt32LittleEndian(payload.AsSpan(i * 4), parameters[i]);
        return BuildContainer(TypeCommand, code, transactionId, payload);
    }

    public static byte[] BuildData(ushort code, uint transactionId, ReadOnlySpan<byte> data) => BuildContainer(TypeData, code, transactionId, data);

    public static byte[] BuildResponse(uint responseCode, uint transactionId, params uint[] parameters)
    {
        var payload = new byte[parameters.Length * 4];
        for (int i = 0; i < parameters.Length; i++) BinaryPrimitives.WriteUInt32LittleEndian(payload.AsSpan(i * 4), parameters[i]);
        return BuildContainer(TypeResponse, checked((ushort)responseCode), transactionId, payload);
    }

    /// One container read from the stream. Length 8 with FF FF FF FF is the goodbye packet (Type = 0xFFFF).
    public sealed record Container(uint Length, ushort Type, ushort Code, uint TransactionId, byte[] Payload)
    {
        public bool IsGoodbye => Type == 0xFFFF;
        public uint Param(int i) => BinaryPrimitives.ReadUInt32LittleEndian(Payload.AsSpan(i * 4));
        public int ParamCount => Payload.Length / 4;
    }

    public const int MaxPacket = 64 * 1024 * 1024;

    /// Reads exactly one length-prefixed packet (blocking). Returns null on a clean end of stream before any byte.
    public static byte[]? ReadPacket(Stream s)
    {
        var head = new byte[4];
        if (!ReadExactly(s, head, 0, 4, allowEofAtStart: true)) return null;
        uint len = BinaryPrimitives.ReadUInt32LittleEndian(head);
        if (len < 8 || len > MaxPacket) throw new InvalidDataException($"Bad PTP/IP packet length {len}.");
        var p = new byte[len];
        head.CopyTo(p, 0);
        ReadExactly(s, p, 4, (int)len - 4, allowEofAtStart: false);
        return p;
    }

    public static Container ParseContainer(byte[] p)
    {
        uint len = BinaryPrimitives.ReadUInt32LittleEndian(p);
        if (len == 8 && BinaryPrimitives.ReadUInt32LittleEndian(p.AsSpan(4)) == 0xFFFFFFFF)
            return new Container(len, 0xFFFF, 0, 0, []);
        if (p.Length < 12) throw new InvalidDataException($"PTP container too short ({p.Length} bytes).");
        return new Container(len,
            BinaryPrimitives.ReadUInt16LittleEndian(p.AsSpan(4)),
            BinaryPrimitives.ReadUInt16LittleEndian(p.AsSpan(6)),
            BinaryPrimitives.ReadUInt32LittleEndian(p.AsSpan(8)),
            p[12..]);
    }

    static bool ReadExactly(Stream s, byte[] buf, int off, int count, bool allowEofAtStart)
    {
        int got = 0;
        while (got < count)
        {
            int n = s.Read(buf, off + got, count - got);
            if (n == 0)
            {
                if (got == 0 && allowEofAtStart) return false;
                throw new EndOfStreamException("Connection closed by the camera.");
            }
            got += n;
        }
        return true;
    }

    /// Parses the D212 events list: u16 count, then count × { u16 code, u32 value }.
    public static List<(ushort Code, uint Value)> ParseEvents(byte[] data)
    {
        var list = new List<(ushort, uint)>();
        if (data.Length < 2) return list;
        int n = BinaryPrimitives.ReadUInt16LittleEndian(data);
        for (int i = 0, pos = 2; i < n && pos + 6 <= data.Length; i++, pos += 6)
            list.Add((BinaryPrimitives.ReadUInt16LittleEndian(data.AsSpan(pos)), BinaryPrimitives.ReadUInt32LittleEndian(data.AsSpan(pos + 2))));
        return list;
    }

    public static byte[] BuildEvents(IReadOnlyList<(ushort Code, uint Value)> events)
    {
        var d = new byte[2 + events.Count * 6];
        BinaryPrimitives.WriteUInt16LittleEndian(d, (ushort)events.Count);
        for (int i = 0; i < events.Count; i++)
        {
            BinaryPrimitives.WriteUInt16LittleEndian(d.AsSpan(2 + i * 6), events[i].Code);
            BinaryPrimitives.WriteUInt32LittleEndian(d.AsSpan(4 + i * 6), events[i].Value);
        }
        return d;
    }
}
