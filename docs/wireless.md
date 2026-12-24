# Wireless connection to the X-E5 for FujiLit

Researched 2026-11-30. Sources were read-only: public source code, the Fujifilm online manual and news articles. Nothing here was tested on the real camera. **Verified** means a primary source says it (code, a capture log or the manual). **Uncertain** means it is inferred, comes from news coverage, or comes from a different camera model.

## 0. Correction to the starting assumption

We started from the idea that "the FujiStyle iOS app writes recipes wirelessly to the X-E5". The sources don't support that:

- **FujiStyle** has an App Store listing that says to set the camera to **USB RAW CONV./BACKUP RESTORE** before importing recipes. PetaPixel groups FujiStyle with the apps that need the camera plugged in. Notebookcheck reports a "one-tap transfer" beta inside FujiStyle, but it doesn't say which link it uses.
- **Huginn** (iPhone/iPad, from "The Forge") is the app reported as the first to send recipes to C1–C7 *wirelessly*, and coverage says it uses **Bluetooth**. Reportedly it works even when the camera is switched off and in a bag (the X-E5 has **CONNECT WHILE POWER OFF**). **Color X** also claims wireless sending and says it was "tested on the X-E5". Neither app documents its protocol. The PetaPixel article returned 403, so the Huginn and Color X claims come from search-result snippets plus a stack-archive.com summary. They are hearsay-level.
- The **Fuji X Weekly app** sends recipes over a USB-C cable.
- **No source shows that the slot properties D18C–D1A5 can be read or written over Wi-Fi in any mode.** Everything Wi-Fi-related below is how Fuji's Wi-Fi works in general (image transfer and remote shooting). Whether it reaches the custom-setting properties is the main open question.

The practical result is that Wi-Fi PTP/IP is the **cheapest thing to test**, because it is the same PTP opcodes we already use over USB, now over TCP. It is not a known-working path. If it fails, the evidence points to BLE, which is how Huginn does it.

## 1. Bluetooth LE

### Pairing (verified: X-E5 manual + libfuji `lib/bluetooth.c`)
- On the camera, **hold the Bluetooth button** (or go to MENU > Network/USB > **Bluetooth/SMARTPHONE SETTING > PAIRING REGISTRATION**). The app pairs and the user confirms that the code on the phone matches the code on the camera. The camera can hold several paired devices, chosen with **SELECT PAIRING DESTINATION**.
- libfuji reads a 4-byte **token** from the camera's BLE advertisement (manufacturer data) while it is in pairing mode, and saves it for later reconnects.
- There are two pairing services:
  - **Legacy** (`91f1de68-…`): the client writes the token to the pair characteristic, then writes its client name to the identity characteristic.
  - **Secure** (`123d8f06-…`), used when the legacy service is missing: the client creates an OS-level bond, reads a 4-byte status, sets byte 3 to 0x20 and writes it back, then sends its name.
- libfuji has a TODO saying that newer cameras require a bonded device chosen in SELECT PAIRING DESTINATION, or the connection is rejected.

### What BLE carries (verified from libfuji UUID table and code)
- **Wi-Fi credentials:** the camera's AP SSID and password are readable from characteristics in service `4e941240-…`.
- **Wi-Fi trigger:** writing `04 00` to `CHR_WIFI_TRIGGER` (`600655e6-…`, in the "shutter" service) makes the camera **start its Wi-Fi access point**. An indication characteristic then reports progress: `2,0` while the service starts, `1,0` once the AP is up. If the camera is busy, libfuji tells the user to "switch to liveview".
- **Remote shutter**: press and release commands.
- **Time and location:** the camera notifies; the app writes the current time and a geotag struct.
- **File download over BLE:** a "files" service hands out a file-info record (40-byte name + u32 size) and then chunks of about 242 bytes of data. Two file types are triggered from the shutter service: **BACKUP** (`f1897eb9-…`) and **STATUS** (`2674f0b0-…`). So the camera can export a **settings backup file over BLE**.
- **Lens name/firmware**, device name and firmware version.
- **Upload/restore of a backup over BLE is not implemented in libfuji.** Whether the camera accepts one, and in what format, is **unknown**.

### Can BLE set image-quality properties?
- **Uncertain.** libfuji shows nothing like SetDevicePropValue over BLE. It only shows backup *download*.
- Huginn's claim (writes C1–C7 over Bluetooth with the camera off) means *some* BLE write path exists. It is probably either a backup-restore upload or a GATT settings channel that libfuji hasn't mapped. Finding out would need a BLE capture of XApp or Huginn (Android HCI snoop log), which is out of scope here.
- XApp's own **Backup/Restore** feature ("all camera settings except network settings and custom white balance") hints that whole-camera settings can travel wirelessly, but the XApp page doesn't say which radio carries them.

## 2. Wi-Fi

### Which modes the X-E5 has (verified: X-E5 manual, Network/USB Setting Menus)
- **CONNECTION MODE** has USB options only: USB CARD READER, USB WEBCAM, and **USB RAW CONV./BACKUP RESTORE** (the mode FujiLit uses today). There is **no WIRELESS TETHER SHOOTING, no PC AUTO SAVE and no "Wireless Communication" menu item** on the X-E5, although older models had them.
- **NETWORK SETTING > ACCESS POINT SETTING** (simple or manual setup, IP auto or manual) does exist. The manual only uses it for **Frame.io Camera to Cloud**. Whether the camera also listens for PTP/IP on the home network in that state is **unverified, and probably not**.
- Smartphone Wi-Fi: the manual says the camera "automatically switches" to wireless LAN when transferring to the paired phone. Together with libfuji (BLE trigger, then reading the SSID and password over BLE), this is the XApp model. **The paired app asks for Wi-Fi over BLE, and the camera then runs its own access point.** The X-T5 capture log shows the camera at **192.168.0.1**, the usual Fuji AP address.
- **Main consequence:** on the X-E5 the camera's Wi-Fi AP probably comes up **only when a paired BLE client asks for it**. A PC therefore needs either its own BLE pairing or a paired phone to wake the AP first. This is the biggest practical risk.

### Fuji's PTP/IP flavour (verified from libgphoto2 `fujiptpip.c` + libfuji `fuji.c`/`fujiptp.h` + X-T5 log)
Fuji does **not** use standard PTP/IP (ISO 15740 on port 15740 with an Init_Event_Request on a second socket). No source shows Fuji using 15740.

| Item | Value |
|---|---|
| Command/data port | **TCP 55740** |
| Event port | **55741** |
| Live-view (JPEG) port | **55742** |
| When 55741/55742 open | libgphoto2: the camera only starts listening on them after **InitiateOpenCapture** (0x101C). In the X-T5 log they connect after the remote-mode setup. Property get/set doesn't need them |
| Init request | 82 bytes, little-endian: u32 length=0x52, u32 type=1 (InitCommandRequest), u32 **0x8f53e4f2** (Fuji "protocol version" magic), 16-byte client GUID, 54-byte UTF-16LE client name (max 26 chars + NUL) |
| Init ack | Variable length. Read the u32 length first, then length−4 bytes (the X-T5 log shows 4+64 = **68 bytes**; libfuji's struct comment disagrees). Type **2** = ack (connection number, camera GUID, camera name UTF-16). Type **5** = InitFail; libgphoto2 maps it to AccessDenied and retries once after 500 ms |
| Operation framing | USB-style containers, *not* PTP/IP Cmd_Request packets: **u32 length, u16 type (1 command, 2 data, 3 response, 4 event), u16 code, u32 transaction id**, then up to 5 u32 params. The log shows a 12-byte command with no params, 16 bytes for OpenSession/GetDevicePropValue, and **16 + 14** for SetDevicePropValue of a u16 (12-byte data header + 2 bytes) |
| Data from camera | Type-2 container (payload = length−12), then a type-3 response. Some replies are response-only |
| OpenSession | libfuji: Fuji starts at **transaction id 1**, not 0, and needs **≥ 50 ms** after the init ack before OpenSession in wireless-comm mode (the fudge test sleeps 500 ms). 0x201E SessionAlreadyOpen is accepted |
| Goodbye | `08 00 00 00 FF FF FF FF` on the command socket before closing |
| Camera state | Poll **GetDevicePropValue 0xD212** (events list: u16 count, then `{u16 code, u32 value}` entries). The **DF00 CameraState** entry: 0 = waiting for access (**user must press OK on the camera**), 1 = multiple transfer, 2 = full access, 3 = PC auto save, 6 = remote access |
| Client mode | **DF01 ClientState** is written by the client: 5 = remote mode, 20 = XApp remote image view. libfuji says this "causes cam to open a dialog (Yes/No accept connection)" on newer cameras |
| Versions | DF21/DF22/DF25/DF28 are version properties. **DF24 RemoteVersion** reads 0x2000B on the X-T5 and libfuji writes 0x2000C |
| DeviceInfo | libgphoto2: the X-T4 returns an **empty** DeviceInfo over Wi-Fi, so take the model from the init-ack name |

### Other Fuji Wi-Fi modes (verified in libfuji `discovery.c` / `docs/autosave.md`; not on the X-E5)
- **PC AUTO SAVE:** the camera broadcasts `DISCOVER … SERVICE:PCAUTOSAVE/1.0` to UDP 51542 (register) or 51541 (connect). The PC connects to the camera's TCP 51540 and sends `NOTIFY`, then runs a TCP server on 51542/51541 for `REGISTER`/`IMPORT`. After that it connects to 55740.
- **Wireless tether:** the PC broadcasts `DISCOVERY * HTTP/1.1 … SERVICE: PCSS/1.0` to UDP **51562**. The camera connects to the PC's TCP **51560** and sends its IP and `DSCPORT`. The PC replies `200 OK` and then opens PTP to that port. libfuji says it is "more standard MTP style" after OpenSession.
- Both need the PC to **listen** on LAN ports (a Windows Firewall prompt), and the X-E5 menu offers neither, so neither is coded.

## 3. Practical setup for this PC

- **Does the PC have to join the camera's AP?** Very likely yes. The X-E5's only documented Wi-Fi link to a client is its own AP, started on request over BLE. Joining it **drops the PC's internet** if the PC has one Wi-Fi adapter. Ethernet or a second (USB) Wi-Fi adapter keeps internet on the other interface.
- **Can the camera join home Wi-Fi instead?** Not for this, as far as the manual says. ACCESS POINT SETTING is documented only for Frame.io, and there is no PC AUTO SAVE or wireless tether on the X-E5.
- **What the user presses:** hold the Bluetooth button > PAIRING (for a phone app), then accept on the camera. When a client connects over Wi-Fi, the camera may show a prompt, and the user presses **OK** to allow access (DF00 = 0 until then).

### First hands-on test (to do together later, by hand; FujiLit never changes network settings)
1. Pair a phone with **FUJIFILM XApp** (hold the Bluetooth button > PAIRING, compare codes).
2. In XApp, start something that uses Wi-Fi (remote shooting or image import), so the camera brings up its AP. Note the SSID (expected `FUJIFILM-X-E5-xxxx`) and the camera IP (expected 192.168.0.1).
3. Close XApp on the phone so it releases the camera. The AP may shut down when the phone disconnects, which is a risk.
4. Join the PC to that SSID **by hand** in Windows.
5. **First make the one-line Program.cs change in section 5.** Without it `XE5_TRANSPORT` is ignored, the app quietly uses USB, and the test result is meaningless. Then run FujiLit with `XE5_TRANSPORT=wifi XE5_CAMERA_IP=192.168.0.1 XE5_READONLY=1 XE5_WIFI_LOG=1`. Press **OK** on the camera if asked.
6. Record:
   - whether the TCP connect, init ack and OpenSession succeed
   - the DF00 state
   - whether **GetDevicePropValue 0xD18C** returns a slot number, and the response code for D18D/D18E if not

Expected failure modes:

| Symptom | Likely cause |
|---|---|
| PC can't join the SSID | The AP is hidden or uses a password that XApp reads over BLE (libfuji reads the password and treats the SSID as hidden when it gets one). Windows needs the password, which we may not have without BLE |
| Connection refused | AP not started, or the phone still holds the camera |
| InitFail (type 5) | Client not registered or permitted |
| DF00 stays 0 | OK not pressed |
| **0x200A (DevicePropNotSupported) on D18C** | Custom-setting properties aren't exposed in this Wi-Fi mode. Then retry once with `XE5_WIFI_MODE=remote` (without READONLY, since it writes DF01/DF24) |

## 4. Recommendation

1. **Keep USB as the primary, supported path.** It is verified end to end.
2. **Path A: Wi-Fi PTP/IP, with BLE only to wake the AP (prototype below).** It reuses our PTP property code unchanged. Making it hands-free would need a Windows BLE client that does libfuji's pairing and the Wi-Fi trigger write (WinRT `Windows.Devices.Bluetooth`, which needs the TFM changed to `net8.0-windows10.0.19041.0`), and Windows would still have to join the camera AP. Until that exists, a paired phone wakes the AP.
3. **Path B: pure BLE writes like Huginn.** This could be the better user experience (no Wi-Fi switch, works with the camera off), but the protocol is unknown. It needs a BLE capture of XApp or Huginn (Android "Bluetooth HCI snoop log") and decoding of the backup-restore or settings characteristics. Only worth doing if path A's D18C test fails.

**Risks:**
- The camera may allow one paired or registered client per app, and pairing FujiLit could unpair the phone.
- There is a per-connection OK dialog.
- D18C–D1A5 may not be exposed in the Wi-Fi client modes (0x200A).
- Joining the AP drops the PC's internet.
- Firmware updates may change magic values or modes.
- This is reverse-engineered, personal-use interoperability with no official API.

## 5. Prototype in this repo (not wired into the app yet)

Files:
- `xe5-studio/Wireless/PtpIpProtocol.cs`: packet builders and parsers
- `xe5-studio/Wireless/PtpIpTransport.cs`: the `IPtpTransport` over TCP
- `xe5-studio/Wireless/TransportFactory.cs`: env-var selection
- `xe5-studio/SelfTest/FakePtpIpCamera.cs`: loopback fake camera backed by `MockTransport`
- `xe5-studio/SelfTest/WirelessSelfTest.cs`: tests, run with `dotnet run -- --selftest`

Environment variables:

| Variable | Meaning |
|---|---|
| `XE5_TRANSPORT=wifi` | Selects `PtpIpTransport` via `XE5Studio.Wireless.TransportFactory.Create(mock)`. Anything else gives the USB `WpdTransport` (or the mock with `--mock` / `XE5_MOCK=1`) |
| `XE5_CAMERA_IP` | Required with `wifi`, e.g. `192.168.0.1` |
| `XE5_CAMERA_PORT` | Default `55740` |
| `XE5_WIFI_CLIENT_NAME` | Default `FujiLit`, max 26 characters (shown on the camera) |
| `XE5_WIFI_MODE` | `minimal` (default): init, OpenSession, read-only D212 polling, **no property writes**. `remote`: also writes DF01=5 and DF24 like libfuji. These writes are **refused under `XE5_READONLY=1`** |
| `XE5_WIFI_LOG=1` | Logs every operation, property and response code to stderr, so a 0x200A is visible even though CameraService shows a generic message |
| `XE5_WIFI_ACCESS_WAIT_S` | Default `30`: how long to wait for OK on the camera (DF00 ≠ 0) |
| `XE5_WIFI_EVENTS=1` | Also opens the event channel (command port + 1 = 55741) and logs events. If it fails, the transport carries on, because the camera only listens there after remote setup |
| `XE5_READONLY=1` | Honoured: only 0xD18C (slot selector) may be written |

A bad value (for example `wifi` without `XE5_CAMERA_IP`) throws `InvalidOperationException` at startup with a plain message.

**Wiring (not done; Program.cs belongs to another agent right now):** replace

```csharp
IPtpTransport transport = mock ? new MockTransport() : new WpdTransport();
```

with

```csharp
IPtpTransport transport = XE5Studio.Wireless.TransportFactory.Create(mock);
```

The self-tests only prove that the client and the fake camera agree with each other. Both were written from the same reading of the sources. The golden-byte checks tie the client to the sources:
- The 82-byte init, the 16-byte OpenSession, the 16-byte GetDevicePropValue, the 16+14 set and the goodbye are checked byte for byte against the layouts in libgphoto2 and libfuji.
- For the ack, only the 68-byte length (from the X-T5 log) and the name offset of 28 come from the sources. That test is otherwise a round trip through our own builder.
- The command and data containers of a set go out as two separate writes, as in libgphoto2, libfuji and the log.

What the tests cover against the fake camera: init, OpenSession (tid 1), reading and writing all 7 slots through `CameraService`, TCP replies split into small pieces or merged into one write, the "press OK" wait and its timeout, a refused init being retried, the read-only tripwire, remote mode with and without READONLY, a 0x200A response, no camera at the address, a dropped connection and reconnecting, an empty DeviceInfo, and the event channel.

Known gap: if the connection drops in the middle of a read or write, `CameraService` turns it into an `InvalidOperationException`, because it only treats `COMException` as connection loss. The message still holds the Wi-Fi "Lost" text. A one-line follow-up in `CameraService` (also map `CameraUnavailableException` there) would make it a 503 like a USB loss.

## 6. Verified vs uncertain

| Claim | Status | Basis |
|---|---|---|
| Fuji Wi-Fi command port 55740, events 55741, live view 55742 | Verified | libgphoto2 `fujiptpip.c`, libfuji `fujiptp.h`, X-T5 log |
| 82-byte init with 0x8f53e4f2 magic | Verified | libgphoto2 + libfuji |
| Ack is 68 bytes | Verified for the X-T5 only | fudge test log; X-E5 untested |
| USB-style 12-byte containers over TCP | Verified | libgphoto2 framing + log byte counts |
| OpenSession at transaction id 1, ≥ 50 ms delay | Verified (as libfuji's practice) | libfuji `fuji.c` comments |
| D212/DF00 state polling, OK-on-camera wait | Verified for older/other bodies | libfuji + X-T5 log (DF00 = 6) |
| X-E5 has no wireless tether / PC AUTO SAVE | Verified | X-E5 online manual |
| X-E5 AP is started by the app over BLE | Likely, not verified | libfuji BLE trigger + manual wording |
| PC must join the camera AP (no home-network option) | Likely | Manual lists AP setting only for Frame.io |
| D18C–D1A5 readable/writable over Wi-Fi | **Unknown** | No source |
| BLE can write settings | Likely (some path exists) | Huginn coverage; protocol unknown |
| BLE backup download exists | Verified (code) | libfuji `bluetooth.c` |
| BLE backup restore/upload | Unknown | Not in libfuji |
| FujiStyle syncs over USB | Likely | App Store listing, PetaPixel |

## 7. Sources and what each taught us

- **libgphoto2 `camlibs/ptp2/fujiptpip.c`** (github.com/gphoto/libgphoto2): ports 55740/+1/+2; the 82-byte init layout and 0x8f53e4f2; init-ack offsets and the InitFail → AccessDenied retry after 500 ms; the 12-byte command/data/response framing; event/JPEG ports listening only after InitiateOpenCapture; X-T4 returning an empty DeviceInfo.
- **petabyt/libfuji `lib/fuji.c`**: the full connect sequence (handshake, 50 ms wait, OpenSession at tid 1, D212 polling until DF00 ≠ 0 with "press OK", DF24/DF25 reads, DF01 mode write that can pop a Yes/No dialog, version writes); the goodbye packet.
- **libfuji `lib/fujiptp.h`**: constants: ports, `FUJI_PROTOCOL_VERSION`, `FUJI_CAM_CONNECT_REMOTE_VER 0x2000C`, DF00 camera-state and DF01 client-state enums, the D212 events struct, and the feature list (wireless comm, XApp wireless comm, wireless tether, RAW CONV, …).
- **libfuji `lib/bluetooth.c`** (derived from gkoh/furble): BLE service/characteristic UUIDs; legacy-token vs secure-bond pairing; SSID/password read; Wi-Fi trigger `04 00`; shutter; geotag/time; BACKUP/STATUS file download in ~242-byte chunks. No upload.
- **libfuji `lib/discovery.c` + `docs/autosave.md`**: PC AUTO SAVE (51540/51541/51542) and wireless tether (UDP 51562 PCSS broadcast, camera → PC TCP 51560 with DSCPORT) handshakes.
- **libfuji `docs/testsuite/fudge-log-x5.txt`**: an **X-T5** log (not X-E5). Camera at 192.168.0.1:55740; init 82 bytes out, 4+64 back; byte counts of OpenSession/Get/Set; DF00 = 6 and RemoteVersion 0x2000B; 55741/55742 opened after remote setup.
- **hkr/fuji-cam-wifi-tool** (Unlicense, X-T10 era): the older flow (press "Wireless Communication", join the camera AP at 192.168.0.1, press OK on first connect). It confirms the size + `01 00` + opcode framing; its README calls the opcode "network byte order", but `15 10` is little-endian 0x1015.
- **gphoto PTP/IP doc** (gphoto.sourceforge.io/doc/ptpip.php): the standard PTP/IP flow on 15740 with Init_Event_Request, which Fuji does *not* follow.
- **X-E5 online manual** (fujifilm-dsc.com/en/manual/x-e5/connections/…): `network_usb_menu` gives the menu list (USB-only connection modes, ACCESS POINT SETTING, CONNECT WHILE POWER OFF); `usage_smartphone_app` gives pairing steps and the automatic switch to wireless LAN; `save_load_setting` says backup/restore is via FUJIFILM TETHER APP over **USB** in USB RAW CONV./BACKUP RESTORE.
- **FUJIFILM XApp page** (fujifilm-x.com): Bluetooth pairing; Backup/Restore of all settings except network and custom WB; the radio isn't stated.
- **PetaPixel, stack-archive.com, Fuji Rumors, App Store listings:** Huginn sends recipes to C1–C7 over Bluetooth with auto-reconnect; FujiStyle and Fuji X Recipe Generator need a cable. **Notebookcheck**: FujiStyle "one-tap" beta, connection unspecified. **Fuji X Weekly**: its app's recipe transfer is over USB-C.
