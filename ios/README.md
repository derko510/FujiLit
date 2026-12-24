# FujiLit for iPhone and iPad

A personal SwiftUI app (iOS 16+) for Fujifilm film-simulation recipes, built around the X-E5.

- **Camera** tab: connects to the X-E5 over USB-C and reads custom slots C1–C7 (name, film simulation, and every setting) through raw PTP commands. Read-only.
- **Discover** tab: searches Fuji X Weekly, pulls out each post's "Film Simulation: …" settings block, shows the first photo, and links back to the post. Searching "snowboarding" runs snow, winter, ski and mountain.

There's no Mac involved. GitHub Actions builds the app on a free macOS runner, and you install it from Windows with a free Apple ID.

## Files

| Path | What it is |
| --- | --- |
| `project.yml` | XcodeGen spec. The `.xcodeproj` and `Info.plist` are generated from it, never hand-edited. |
| `FujiLit/FujiLitApp.swift` | App entry, tab bar, Camera tab views |
| `FujiLit/PTPCamera.swift` | PTP containers, Fujifilm slot properties, ImageCaptureCore camera manager |
| `FujiLit/Discover.swift` | Fuji X Weekly search, HTML and recipe parsing, Discover views |
| `../.github/workflows/ios-build.yml` | CI that builds the unsigned `FujiLit.ipa` |

## Install it (free, from Windows)

1. **Push to GitHub.** Commit the `ios/` folder and `.github/workflows/ios-build.yml`, then push. The workflow runs on any push that touches `ios/**`. If the `FujiLit` folder isn't a git repository yet, create an empty repo on GitHub and run this from the `FujiLit` folder:

   ```
   git init
   git add ios .github/workflows/ios-build.yml
   git commit -m "Add FujiLit iOS app"
   git branch -M main
   git remote add origin https://github.com/<you>/FujiLit.git
   git push -u origin main
   ```
2. **Run the workflow.** On GitHub, open the repo's **Actions** tab and pick **iOS build (unsigned IPA)**. If it didn't start on its own, click **Run workflow**. It takes about 5–10 minutes. Private repos spend free Actions minutes, and macOS minutes count 10×. Public repos are free.
3. **Download the .ipa.** Open the finished run. Under **Artifacts**, download **FujiLit-ipa**. GitHub hands you a `.zip`; unzip it to get `FujiLit.ipa`.
4. **Set up Sideloadly on Windows.**
   - Install Sideloadly from sideloadly.io.
   - Install iTunes and iCloud from Apple's website (the classic installers, not the Microsoft Store versions). Sideloadly needs their drivers to see the iPhone.
5. **Install the app.**
   - Plug the iPhone into the PC and tap **Trust** on the phone.
   - In Sideloadly, drag in `FujiLit.ipa`, choose your iPhone, and type your Apple ID email. A free Apple ID works. Using a spare Apple ID is a good idea.
   - Click **Start** and enter your Apple ID password and any two-factor code when Sideloadly asks. Sideloadly signs the app with a free development certificate and installs it.
6. **Turn on Developer Mode** (iOS 16+). On the iPhone, open **Settings > Privacy & Security > Developer Mode**, switch it on, and restart. After the restart, confirm **Turn On**. The switch only shows up after you've tried to install a sideloaded app once.
7. **Trust your developer profile.** Open **Settings > General > VPN & Device Management**, tap your Apple ID under Developer App, and tap **Trust**.
8. **Open FujiLit.**

### The 7-day limit

Apps signed with a free Apple ID **stop opening after 7 days**. To keep using FujiLit, plug the phone in and run Sideloadly again with the same `.ipa` and Apple ID (your data stays). Sideloadly can also refresh it automatically over Wi-Fi while the PC is on. A free Apple ID can have at most 3 sideloaded apps at a time.

## Using the Camera tab

1. Connect the X-E5 to the iPhone or iPad with a USB-C cable. An iPhone with a Lightning port needs Apple's Lightning to USB 3 Camera Adapter.
2. On the camera, choose the **USB RAW CONV./BACKUP RESTORE** connection mode.
3. Open FujiLit. iOS asks for camera access the first time; allow it.
4. When the status turns green, tap **Read C1–C7**.

The app remembers the active custom slot (property `0xD18C`), switches through 1–7 to read each slot, then switches back, even when a read fails. Nothing else is written to the camera. Open **Diagnostics** to see each step and any PTP error codes.

## How the PTP passthrough works

- `ICDeviceBrowser` finds the camera. The app asks for contents and control authorization first (`requestContentsAuthorization`, and `requestControlAuthorization`, which needs iOS 14+).
- `ICDevice.requestOpenSession(options:completion:)` opens the session. ImageCaptureCore sends the PTP OpenSession command itself.
- Each command is a 12-byte container built by hand (u32 length, u16 type 1, u16 opcode, u32 transaction ID, then u32 parameters, little-endian). It goes out through
  `ICCameraDevice.requestSendPTPCommand(_ ptpCommand: Data, outData ptpData: Data?, completion: @escaping (Data, Data, Error?) -> Void)`.
  Apple's docs list it for iOS 13.0+ and give the completion's two blobs as `responseData` and `ptpResponseData`.
- For SetDevicePropValue, the 2-byte value goes in `outData` as a bare payload, with no container header.

## Things I couldn't confirm (no Mac or iPhone to test on)

- **Nothing has been compiled yet.** The Swift was checked by hand against Apple's documentation. The first Actions run is the first real compile.
- **The completion's two `Data` blobs.** Apple's docs don't say which blob is the data phase and which is the response, or whether they keep their 12-byte container headers. The code accepts either order and either form: it looks for a type-3 response container to check the code (anything other than `0x2001` is an error), strips the header from a type-2 data container, and otherwise treats a blob without a header as raw payload. Diagnostics logs both blobs (length and first bytes) for every command, so one run on the camera settles it. After each slot switch the app reads `0xD18C` back and stops with an error if the camera didn't actually switch.
- **`outData` format.** The code assumes ImageCaptureCore wraps `outData` in the data container itself. If SetDevicePropValue (`0xD18C`) fails, the camera may want a full container instead.
- **Which devices the browser looks for.** The app leaves `ICDeviceBrowser.browsedDeviceTypeMask` at its default, which should include local cameras. If the status never leaves "Looking for a camera", set that mask to camera + local devices first.
- **Session readiness.** The app allows reads as soon as the session opens. ImageCaptureCore might only accept PTP passthrough after `deviceDidBecomeReady(withCompleteContentCatalog:)`, which the Diagnostics log shows as "Content catalog ready".
- **Transaction IDs.** ImageCaptureCore may replace the transaction ID with its own. The app just increments a counter.
- **Whether iOS shows the X-E5 at all in RAW CONV./BACKUP RESTORE mode.** In that mode the camera has no storage, and iOS's camera support is built around importing photos. If the camera never appears, check whether the camera's USB card-reader mode makes it appear. That would show iOS can see the camera, though that mode probably won't accept the custom-slot commands.
- **Entitlements.** On iOS, ImageCaptureCore needs no special entitlement. The app only declares `NSCameraUsageDescription`. (macOS sandboxed apps need the USB and camera entitlements, which doesn't apply here.) If iOS turns out to require photo-library access to see the camera, add `NSPhotoLibraryUsageDescription` to `project.yml`.
- **Settings that aren't decoded yet.** Grain values other than 6 (Off), D-range priority values other than 0 (Off), and white-balance modes other than Auto, Daylight and `0x8021` show as raw values. High ISO NR uses Fujifilm's SDK table (`0x0000` = +2 … `0x8000` = −4); only 0 and −4 were confirmed on the X-E5. The monochrome WC/MG values are shown unscaled.
- **The Fuji X Weekly parser.** It's tuned to "Label: value" lines starting at "Film Simulation:". Posts that format their recipes differently show "No recipe block" and still link to the post.
- **Sideloading the unsigned IPA.** Sideloadly re-signs it, so it should install. That step hasn't been tried with this build.
