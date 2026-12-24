using XE5Studio.Camera;

namespace XE5Studio.Wireless;

/// Chooses the camera transport from the environment. Not wired into Program.cs yet; to opt in, replace
///   IPtpTransport transport = mock ? new MockTransport() : new WpdTransport();
/// with
///   IPtpTransport transport = XE5Studio.Wireless.TransportFactory.Create(mock);
///
/// Environment (dev/test only, see docs/wireless.md):
///   XE5_TRANSPORT=wifi        use PtpIpTransport instead of USB (anything else / unset = USB via WPD)
///   XE5_CAMERA_IP             camera address, required for wifi (camera access point is usually 192.168.0.1)
///   XE5_CAMERA_PORT           default 55740
///   XE5_WIFI_CLIENT_NAME      name shown to the camera, default "FujiLit" (max 26 chars)
///   XE5_WIFI_MODE             minimal (default, no handshake writes) | remote (also writes 0xDF01/0xDF24; skipped under XE5_READONLY=1)
///   XE5_WIFI_ACCESS_WAIT_S    seconds to wait for OK on the camera, default 30
///   XE5_WIFI_EVENTS=1         also open the event channel (port + 1)
///   XE5_WIFI_LOG=1            log every PTP/IP op, property and response code to stderr
///   XE5_READONLY=1            honoured: only the slot selector 0xD18C may be written
public static class TransportFactory
{
    public static IPtpTransport Create(bool mock) => Create(mock, Environment.GetEnvironmentVariable);

    public static IPtpTransport Create(bool mock, Func<string, string?> env)
    {
        if (mock) return new MockTransport();
        if (!string.Equals(env("XE5_TRANSPORT")?.Trim(), "wifi", StringComparison.OrdinalIgnoreCase)) return new WpdTransport();
        return new PtpIpTransport(OptionsFrom(env));
    }

    public static PtpIpOptions OptionsFrom(Func<string, string?> env)
    {
        string? host = env("XE5_CAMERA_IP")?.Trim();
        if (string.IsNullOrEmpty(host))
            throw new InvalidOperationException("XE5_TRANSPORT=wifi needs XE5_CAMERA_IP (the camera's address, usually 192.168.0.1).");

        int port = FujiPtpIp.CommandPort;
        if (env("XE5_CAMERA_PORT") is { Length: > 0 } p && (!int.TryParse(p, out port) || port is < 1 or > 65535))
            throw new InvalidOperationException($"XE5_CAMERA_PORT \"{p}\" is not a valid port.");

        var mode = WifiHandshakeMode.Minimal;
        if (env("XE5_WIFI_MODE") is { Length: > 0 } m && !Enum.TryParse(m, ignoreCase: true, out mode))
            throw new InvalidOperationException($"XE5_WIFI_MODE \"{m}\" must be minimal or remote.");

        int waitS = 30;
        if (env("XE5_WIFI_ACCESS_WAIT_S") is { Length: > 0 } w && (!int.TryParse(w, out waitS) || waitS < 0))
            throw new InvalidOperationException($"XE5_WIFI_ACCESS_WAIT_S \"{w}\" must be a whole number of seconds.");

        bool log = env("XE5_WIFI_LOG") == "1";
        return new PtpIpOptions
        {
            Host = host,
            Port = port,
            ClientName = env("XE5_WIFI_CLIENT_NAME") is { Length: > 0 } n ? n : "FujiLit",
            Mode = mode,
            AccessWaitMs = waitS * 1000,
            OpenEvents = env("XE5_WIFI_EVENTS") == "1",
            ReadOnly = CameraSafety.ReadOnlyFromEnv(env),
            Log = log ? s => Console.Error.WriteLine(s) : null,
        };
    }
}
