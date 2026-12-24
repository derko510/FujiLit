# Fujifilm camera support for custom-slot editing (C1–C7) over USB PTP

Researched 1 Dec 2026, for making FujiLit work with Fujifilm bodies other than the X-E5. FujiLit today drives the X-E5 (fw 1.12, VID `04CB` PID `0313`) in **USB RAW CONV./BACKUP RESTORE** mode. It selects a slot with `D18C`, then reads and writes `D18D`–`D1A5` with GetDevicePropValue `0x1015` / SetDevicePropValue `0x1016`.

## Evidence labels used in this file

- **Verified (primary)**: I read it in the source myself. That means source code, a camera dump, a Fujifilm page, or a test table written by the person who ran the test.
- **Relayed**: a secondary write-up says it, mainly zgrimz/fujifilm-ptp-reference ("the zgrimz reference"). I keep that write-up's own tags (Measured / Owner report / Published / Community). "Community" means a second-hand report with no raw data.
- **Inferred**: my own conclusion from the same generation, the menus or the processor. It is not tested.

---

## 1. Open-source projects that touch Fuji custom slots or recipes

| Project | What it does with slots | Bodies it names | Property codes | Evidence |
|---|---|---|---|---|
| **eggricesoy/filmkit** (WebUSB, TypeScript) | Reads and writes C1–C7 presets. Also RAW conversion through `D185`/`D183`. | X100VI is the only tested body. README: X-T5, X-H2, X-T30 "likely". `FUJI_PRODUCT_IDS` = X-T30 `02E3`, X100V `02E5`, X-T4 `02E7`, X100VI `0305` | `D18C` slot, `D18D` name, `D18E`–`D1A5` settings, Get/SetDevicePropValue only, no vendor opcode. Its comment table: D18E size, D18F quality, D190 DR%, D191 "?", D192 film sim, D193/D194 mono WC/MG ×10, D195 grain, D196 CCE, D197 FX Blue, D198 smooth skin, D199 WB, D19A/D19B shift, D19C K, D19D–D1A0 tones ×10, D1A1 NR, D1A2 clarity ×10, D1A3/D1A4/D1A5. | Verified: `src/ptp/constants.ts`, `QUICK_REFERENCE.md` (https://github.com/eggricesoy/filmkit) |
| **ILFforever/fujifilm-ptp-recipes** (docs + Python example) | Community docs for C1–C7 read/write. Keeps a tested-bodies table. | X-H2 fw 5.20 OK. X-T5 fw 4.20 OK. X-T30 II fw 2.04 OK. **X-Pro3 fw 2.00 fails** (read, write and names). | Same `D18C`/`D18D`/`D18E`–`D1A5` block. | Verified: `docs/tested-bodies.md` (https://github.com/ILFforever/fujifilm-ptp-recipes) |
| **zgrimz/fujifilm-ptp-reference** (docs + evidence packages) | The most complete per-body record of the bank protocol, encodings and interlocks. | See section 3. It covers X-T50, GFX100S, X-M5, X100VI, X100V, X-H2, GFX100RF, X-T5, X-S20, X-S10, X-E5, X-T30 II, X-Pro3, X-T3, X-T30, X-T20, X100F, X-H1, GFX100 II. | `D18C`–`D1A5`. It also names D1A3 = Lens Modulation Optimizer, D1A4 = colour space, D1A5 = X RAW Studio's *live* image size (not a bank setting). | Relayed: `docs/07-cameras.md`, `docs/03-encodings.md`, `docs/01-transport.md` (https://github.com/zgrimz/fujifilm-ptp-reference) |
| **petabyt/libfuji** (C; used by **petabyt/fudge**) | Implements USB RAW CONV mode, which covers RAW conversion plus whole-camera **backup/restore** through an uploaded settings object (`SendObjectInfo`, format `0x5000`). `D18C`/`D18D` appear only in a commented-out experiment in `lib/fuji_usb.c`. There is no slot editor. | `libfuji.json` "products": X-E5, X-M5, X-T50, X100VI, X-S20, GFX 100 II, X-T5, X-H2, X-H2S, X-T30 II, GFX 50S II, GFX 100S, X-E4, X-S10, X-T4, X100V, X-Pro3, GFX 100, X-T30, GFX 50R, X-T3, X-H1, X-E3, X-T20, X100F, GFX 50S, X-T2, X-Pro2, X-E2S, X70, X-T1 IR, X-T10, X-A2, XQ2, X100T, X30, X-T1, XQ1, X-E2, X-A1, X-M1. This is a connectivity list, not a slot list. | `D185` conversion profile, `D183` start, `D184` IOPCode, `D186`/`D187` compatibility codes. | Verified (https://github.com/petabyt/libfuji: `lib/fuji_usb.c`, `lib/fujiptp.h`, `docs/dev.md`, `docs/usb.md`) |
| **petabyt/fp** (archived; moved into libfuji `fp/`) | Parses the FP1/FP2/FP3 X RAW Studio XML profile files and the `D185` binary. This is the RAW-conversion profile, not a custom slot. | Sample d185 dumps from X-H1, X-Pro3 and "xt5". | `D185` only. | Verified (https://github.com/petabyt/libfuji/tree/master/fp) |
| **petabyt/libpict** | A generic PTP client library. It has no Fuji slot logic; the Fuji definitions live in libfuji. | – | – | Verified (repo tree) |
| **gphoto/libgphoto2** camlibs/ptp2 | No names for `D18C`–`D1A5` in `ptp.h`. Fuji props stop at `D189 SmoothSkinEffect`, then `D200`+. The model table in `library.c` gives PIDs (section 4). It always probes Fuji vendor op `0x902B` (GetDeviceInfo) for the real property list, because the standard list is incomplete. Its camera dumps are the useful part: `cameras/fuji-x100vi.txt` lists `0xd18c`–`0xd1a5` in Device Properties Supported, and each answers `0x2002` to GetDevicePropDesc. `cameras/fuji-gfx100-ii.txt` (tether mode, fw 2.21) gives `d18c rw u16 Enumeration [1,2,3,4,5,6]`, which means **6 slots**, and `d18d rw str`. | – | – | Verified (https://github.com/gphoto/libgphoto2/tree/master/camlibs/ptp2) |
| **pinpox/rawji** | RAW conversion and recipes over the `D185` profile. There is no C-slot editing. | Requires: X-T20, X-T30, X-T3, X-T4, X-H1, X-Pro3 "etc.". Tested: X-T30, X100F, X-T3, X-E5. | `D185` | Verified (README) |
| **p5k369/grawji** (GTK frontend on rawji) | Writes banks. It uses the D18x block where `D18C` is advertised, and otherwise patches the settings-backup object (X-T3 / X100F-era bodies; it relies on a checksum the camera verifies). Its PID table is in section 4. | – | – | PID table verified (`src/grawji/camera/camera_info.py`). Path routing relayed by zgrimz. |
| **justjake/fujimod** | `chart-slot` writes one C slot. It refuses every body except an X100VI on fw 1.31. | X100VI | `D18C`, `D18D`, `D18E`–`D1A4` | Verified (`crates/raw-conversion/README.md`) |
| Others found | gosku/**Filmcase** (X-S10 bank read/write); karaolidis/**fujicli** (X-T5 and X-S20, backup and banks); Junsudo/**fuji-ptp-notes** (GFX100RF); maam00/fujikit; AlPeFe/fuji-ptp-android, AntApper/FujiRecipesMac (X100VI only); xt30-recipe-lab (X-T30, read-only). | | | Relayed (zgrimz) or GitHub search listing only |

**Huginn** is a commercial iOS app (closed source). It writes C1–C7 over Bluetooth, or optionally over USB-C. No supported-model list is published. A FujiRumors reviewer suspects it assumes newest-body settings on every model, and recommends choosing the model first and greying out what the body lacks. Sources: https://www.fujirumors.com/?p=144863 and https://stack-archive.com/blog/huginn-fujifilm-recipe-wireless-app-2026/. The PetaPixel article returned 403 and was not read.

## 2. Commercial and official apps

| App | Model list (verbatim where possible) | Source |
|---|---|---|
| **FUJIFILM X RAW STUDIO** (needs USB RAW CONV./BACKUP RESTORE) | GFX100 II, GFX100, GFX100S II, GFX100S, GFX50S II, GFX 50S, GFX 50R, GFX100RF, X-H2S, X-H2, X-H1, X-Pro3, X-Pro2, X-T5, X-T4, X-T3, X-T2, X-S20, X-S10, X-T50, X-T30 III, X-T30 II, X-T30, X-T20, X-E5, X-E4, X-E3, X-M5, X100VI, X100V, X100F. Version 1.8.0 added profile-to-camera **custom-setting transfer for "X-Pro3 or newer"** (relayed by zgrimz; release notes not opened). | https://www.fujifilm-x.com/en-gb/support/compatibility/software/x-raw-studio/ (verified) |
| **FUJIFILM Tether App** | The same 31 bodies plus X-T1. Note \*4 (X-T50, X-T30 III/II, X-T30, X-T20, X-E5, X-E4, X-E3, X100VI, X100V, X100F) = "Only the BACKUP RESTORE function is available". \*2 (X-H2S, X-H2, X-H1, X-Pro3, X-Pro2, X-T5, X-T4, X-T3, X-T2, X-S20, X-S10, X-M5) = all functions with Tether Shooting Plug-in PRO. \*1 (all GFX) and \*3 (X-T1): footnote text **not retrieved**. | https://www.fujifilm-x.com/ro-ro/support/compatibility/software/tether-app/ (verified list); \*2/\*4 wording from search snippets of the en-us chart |
| **FUJIFILM XApp** (Bluetooth backup/restore of menus, excluding network and custom WB) | GFX100 II, GFX100, GFX100S II, GFX100S, GFX50S II, GFX 50R, GFX100RF, X-H2S, X-H2, X-Pro3, X-T5, X-T4, X-T3, X-S20, X-S10, X-T50, X-T30 III, X-T30 II, X-T30, X-E5, X-E4, X-M5, X100VI, X100V. Needs current firmware. | https://www.fujifilm-x.com/global/support/compatibility/software/xapp/ (verified) |
| **Fuji X Weekly app**: Recipe Transfer (USB-C, USB RAW CONV./BACKUP RESTORE) | "all X-Trans V cameras", "all X-Trans IV models except the X-T3 and X-T30", "newer GFX cameras". Slot count: "C1-C7 on many", "C1-C6 on some", "C1-C4 on others". | https://fujixweekly.com/2026/09/18/how-to-use-the-new-recipe-transfer-feature-in-the-fuji-x-weekly-app-a-practical-guide/ |
| **FujiStyle** (iOS; USB is a Pro feature, plus wireless on some models) | It writes C1–C7. Version 1.3.46 wireless list: X-T50, X-S20, X100VI, X-E5, X-T5, X-T30 III, X-T30, X-S10, X-H2, X-H2S, GFX100 II. Version 1.6.5 wireless adds X100V, X-E4, X-Pro3, GFX100S, GFX50S II, GFX 50R. No USB model list. Its beta claimed ">12 bodies tested" incl. X-T5, X-S20 and **X-T20** (X-Trans III, which suggests a non-D18x path for old bodies; inferred). | https://apps.apple.com/us/app/id6504739559; https://www.notebookcheck.net/Developer-makes-one-tap-Fuji-recipe-transfers-from-phone-to-camera-possible.1040911.0.html |
| **FujiShare** (beta, USB RAW CONV./BACKUP RESTORE, writes with per-setting read-back) | Writes on X100V and the X-Processor 5 bodies: X100VI, X-T5, X-T50, X-E5, X-M5, X-T30 III, X-S20, X-H2, X-H2S. **X-T4 and X-Pro3: read from JPEG only, banks not writable over USB.** GFX untested. | https://www.notebookcheck.net/New-FujiShare-beta-writes-7-Fujifilm-film-recipes-to-C1-C7-over-USB-with-read-back-checks.1378419.0.html |

**Mode name:** every source uses **USB RAW CONV./BACKUP RESTORE**. On some bodies it sits under CONNECTION SETTING > "PC CONNECTION MODE" or "CONNECTION MODE", and the menu location varies (Fuji X Weekly; fujimod README). The other modes are USB CARD READER and USB TETHER SHOOTING AUTO/FIXED, plus on newer bodies USB WEBCAM and Wireless Tether. In RAW CONV the camera's own menu is unavailable while it is connected (relayed, X-T50).

## 3. Model table

"Slot support" means the direct `D18C`/`D18D`–`D1A5` path that FujiLit uses.

- **Confirmed**: a primary or relayed hands-on report of read and write.
- **Likely**: same generation as confirmed bodies and listed by Fuji X Weekly, X RAW Studio ≥1.8 or FujiShare, but no hands-on report found.
- **Conflicting**: sources disagree.
- **Backup-path only**: the direct block is absent; banks can only be reached by patching the settings-backup object.
- **No**: the body has no direct block and no custom-setting transfer.

| Model | Gen (sensor / processor) | USB PID | Slots | Slot support | Notes |
|---|---|---|---|---|---|
| **X-E5** | X-Trans V / XP5 | `0313` (libgphoto2, grawji, own) | 7 | **Confirmed** (FujiLit, own) | `D18C` refuses 8+ (grawji, relayed). Film sim dial overrides a bank's sim unless set to C. FS RECIPE positions are stored separately from C banks; whether PTP reaches them is untested. |
| X-T5 | X-Trans V / XP5 | `02FC` | 7 | **Confirmed** (ILFforever fw 4.20; fujicli) | Reala Ace needs fw ≥ 4.00. |
| X-H2 | X-Trans V / XP5 | `02F2` | 7 | **Confirmed** (ILFforever fw 5.20) | Best-documented interlocks: D-range priority, mono ×10. Reala Ace needs fw ≥ 5.00. `D186`/`D187` = `X-H2_0200`. |
| X-H2S | X-Trans V / XP5 | `02F0` | 7 | Likely | Same family as the X-H2. Listed by FujiShare and FujiStyle. |
| X-S20 | X-Trans V / XP5 | `02F7` (libgphoto2); grawji also `02F6` | **4** | **Confirmed** (fujicli; grawji #114, relayed) | **`D198` smooth skin not supported (0x200A)**, and the advertised list has 59 properties. Reala Ace needs fw ≥ 3.00. |
| X100VI | X-Trans V / XP5 | `0305` | 7 | **Confirmed** (FilmKit; libgphoto2 dump shows block advertised) | FilmKit's reference body. |
| X-T50 | X-Trans V / XP5 | `0306` | 7 | **Confirmed** (zgrimz reference body, measured) | 61 advertised properties including the block. Has a film sim dial. |
| X-M5 | X-Trans V / XP5 | `030C`; one report `030D` | **4** | **Confirmed** (owner report, relayed; FilmKit #18) | Selecting 5 gives `0x200A`. Has a film sim dial. |
| X-T30 III | X-Trans IV sensor / XP5 | unknown | 7 (inferred) | Likely | FujiShare and FujiStyle list it; X RAW Studio supports it. Has a film sim dial and FS RECIPE. |
| GFX100 II | GFX / XP5 | `02FE` | **6** | Likely | libgphoto2 dump: `D18C` Enumeration 1–6 (tether mode). RAW-CONV bank path not reported. |
| GFX100S II | GFX / XP5 | `0301` | 6 (inferred, manual pattern) | Likely | |
| GFX100RF | GFX / XP5 | unknown | 7 | **Confirmed** (fuji-ptp-notes, relayed) | Clarity refused while the format is HEIF. In tether mode only `D18C`/`D18D` are advertised. |
| GFX100S | GFX / XP4 | `02E9` (grawji, libgphoto2 "2nd"); libgphoto2 also maps `02EA` | **6** | **Confirmed** (owner report fw 2.13, relayed) | Block **not advertised but answers**. Selecting 7 gives `0x200A`. `D1A5` refuses writes. |
| GFX 50S II | GFX / XP4 | reports `02DE`, the GFX100's PID (libgphoto2 #1282) | 6 (inferred) | Likely | Listed by FujiStyle. |
| GFX100 | GFX / XP4 | `02DE` | 6 (inferred) | Likely, untested | Magenta-green mono axis only from fw 4.00. |
| X-S10 | X-Trans IV / XP4 | `02EA` (libgphoto2 #603) | **4** | **Confirmed** (Filmcase, relayed) | 59 advertised; **`D198` missing**. Film sims 19/20 have no effect (no Nostalgic Neg. or Reala Ace). DR400 is gated by ISO. |
| X-T30 II | X-Trans IV / XP4 | unknown | 7 | **Confirmed** (community, ILFforever PR #2) | **GetDeviceInfo lists no properties; PropDesc gives `0x200A`; Get/Set work anyway.** Grain: write 1 → reads 6. |
| X100V | X-Trans IV / XP4 | `02E5` | 7 | **Confirmed**, partly (FilmKit #1, relayed) | 15 of 23 accepted. `D18E`, `D18F`, `D1A3`, `D1A4` gave `0x200A`; four others gave `0x201C`. |
| X-E4 | X-Trans IV / XP4 | `02E8` | 7 (inferred) | Likely | Fuji X Weekly includes it; half-step tones per X RAW Studio's tables. |
| X-T4 | X-Trans IV / XP4 | `02E6` (libgphoto2, grawji); `02E7` (FilmKit, rawji; unbacked) | 7 | **Conflicting** | Fuji X Weekly says it works; FujiShare says it can't be written over USB. grawji assumes the backup path. |
| X-Pro3 | X-Trans IV / XP4 | `02E4` | 7 | **Conflicting, leaning no** | Fails at fw 2.00 (ILFforever). X RAW Studio 1.8 says "X-Pro3 or newer" has transfer. Cause undiagnosed. |
| X-T3 | X-Trans IV / XP4 | `02DD` | 7 | **Backup-path only** | FilmKit #5: selects 1–7 fail. Excluded by Fuji X Weekly. WB shift is stored per WB mode, not per bank. |
| X-T30 | X-Trans IV / XP4 | `02E3` | 7 | **Backup-path only** | Same as X-T3. |
| X-H1 | X-Trans III / XP Pro | `02D7` | 7 | Backup-path only (inferred) | Strength-only grain. No CCE, FX Blue or clarity. |
| X-T20 | X-Trans III / XP Pro | `02D4` | 7 | **No direct path**: all 26 `D18C`–`D1A5` reads gave `0x200A` (fw 2.01, relayed) | FujiStyle claims an X-T20 write, probably by the backup path (inferred). |
| X100F | X-Trans III / XP Pro | `02D1` | 7 (inferred) | Backup-path only (grawji) | |
| X-Pro2, X-T2, X-E3 | X-Trans III / XP Pro | `02CB`, `02CD`, `02D6` | 7 (inferred) | Unlikely; backup path at best | X-E3 needs fw ≥ 1.20 for RAW CONV (libgphoto2 comment). |
| GFX 50S, GFX 50R | GFX / XP Pro | `02D3`, `02DC` | 6/7 (inferred) | Unlikely | Strength-only grain. |
| X-T1, X-E2/X-E2S, X-T10, X100T, X70, X-A series, older | X-Trans I/II and Bayer | e.g. X-T1 `02BF`, X-E2 `02B5`, X-T10 `02C8` | mostly none (IQ menu) | **No** | Not in X RAW Studio. |

### Missing settings by generation

These come from Fujifilm manuals, relayed by zgrimz §7 "Effect controls".

- **X-T20 / X-T2 / X-E3 / GFX 50S / 50R**: strength-only grain. No Color Chrome, FX Blue, clarity, D-range priority (X-H1 has DRP) or mono toning.
- **X-T3 / X-T30**: strength-only grain, CCE, D-range priority, warm-cool toning only. No FX Blue or clarity.
- **X-Pro3 and later** (X100V, X-S10, X-T30 II, X-E4, X-T4, all XP5, GFX100S/RF/II): grain strength + size, CCE, FX Blue, clarity, D-range priority, both mono axes.
- **Smooth skin `D198`**: absent on X-S10 and X-S20; present on X-T50, X-M5, X-H2 and others.
- **Film sims**: Nostalgic Neg. (`0x13`) is X-Trans V / GFX-only. Reala Ace (`0x14`) arrives by firmware: X-T5 4.00, X-H2 5.00, X-S20 3.00; built in on X-T50, X-M5, X-E5 and X100VI. X-S10 ignores 19/20.
- **Tone step**: Highlight and shadow are whole steps on X-T3/X-T30/X-Pro3/X100V, and half steps on X-T4, X-S10, X-E4, X-T30 II, GFX100S, GFX 50S II and all XP5 bodies. This comes from X RAW Studio's capability table via fujifilm-ptp-recipes (relayed).
- **Auto WB priority modes** (`0x8020`/`0x8021`): only on X-S10 / X-T30 II / XP5 / newer GFX. X-Pro3, X100V and older have plain Auto only.

## 4. USB product IDs (VID `0x04CB`)

These come from libgphoto2 `camlibs/ptp2/library.c` (verified), grawji `camera_info.py` (verified) and FilmKit `constants.ts` (verified).

| PID | Model | Note |
|---|---|---|
| `02BF` | X-T1 | |
| `02CB` / `02CD` / `02D1` | X-Pro2 / X-T2 / X100F | |
| `02D3` / `02DC` | GFX 50S / GFX 50R | |
| `02D4` / `02D6` / `02D7` | X-T20 / X-E3 / X-H1 | libfuji notes `02D7` is the same in RAW CONV and tether modes |
| `02DD` / `02E3` | X-T3 / X-T30 | |
| `02DE` | GFX100, **and GFX 50S II reports it too** | libgphoto2 issue #1282 (fw 2.12) |
| `02E4` / `02E5` | X-Pro3 / X100V | |
| `02E6` | X-T4 | FilmKit and rawji say `02E7` (unbacked) |
| `02E8` | X-E4 | |
| `02E9` | GFX100S | libgphoto2 also has a "GFX 100S" entry at `02EA` |
| `02EA` | X-S10 | libgphoto2 #603 |
| `02F0` / `02F2` | X-H2S / X-H2 | |
| `02F7` (`02F6` per grawji) | X-S20 | |
| `02FC` / `02FE` / `0301` | X-T5 / GFX100 II / GFX100S II | |
| `0305` / `0306` | X100VI / X-T50 | |
| `030C` (`030D` in one report) | X-M5 | Possibly differs by USB mode |
| `0313` | X-E5 | verified on the owner's camera |
| unknown | X-T30 II, X-T30 III, GFX100RF | grawji: "No public id is known yet" |

**Conclusion:** PIDs are not reliable enough to identify a body; they collide and conflict. Use them only to find Fuji devices (VID `04CB`). Take the identity from the DeviceInfo **Model** string, and use `D186`/`D187` (e.g. `X-T50_0100`, `X-H2_0200`) and `D184` IOPCode (e.g. `FF189504`) as a capability key.

## 5. Encodings: what is uniform and what differs

The wire encodings are the **same on every body with the block** (X-T50, X-M5, GFX100S, X-H2, X-S10, X-T30 II, X100VI; relayed, mostly measured or owner-reported). What differs per body is **which values are allowed**, **which properties exist**, and **interlocks**.

| Prop | Encoding (uniform) | Per-body differences |
|---|---|---|
| D190 DR | 100/200/400; Auto = `0xFFFF`; `0` refused | DR200/400 refused below an ISO floor (ISO gating; X-S10 base 160, GFX100S bank-dependent) |
| D191 D-range priority | Off `0`, Weak `1`, Strong `2`, Auto `0x8000` (read unsigned) | Absent on X-T20-class bodies. While it is on, `D190`, `D19D` and `D19E` are refused `0x201C` (X-H2, X-T50) |
| D192 film sim | `0x01`–`0x14` (rawji order; 4–15 menu-confirmed on X-T50) | Bodies without Nostalgic Neg. or Reala Ace ignore or refuse 19/20 |
| D193/D194 mono WC/MG | dial × 10, **multiples of 10 only** (±180 on X-H2/X-S10) | Refused on colour sims; X-T3/X-T30 have WC only; GFX100RF reportedly refuses `0` |
| D195 grain | **write**: Off `1`, Weak-Small `2`, Strong-Small `3`, Weak-Large `4`, Strong-Large `5`. **read**: Off = `6` (small remembered) or `7` (large remembered). Writes of `0`, `6`, `7`, `8` refused `0x201C` | Strength-only bodies untested |
| D196/D197/D198 CCE / FX Blue / smooth skin | Off `1`, Weak `2`, Strong `3` | `D198` absent on X-S10/X-S20 |
| D199 WB | Auto `0x0002`, Daylight `0x0004`, Incandescent `0x0006`, **Underwater `0x0008`**, Fluor. 1–3 `0x8001`–`0x8003`, Shade `0x8006`, Kelvin `0x8007`, **Custom 1–3 `0x8008`–`0x800A`**, Auto White Priority `0x8020`, Auto Ambience Priority `0x8021` (all 14 written on X-H2) | Priority modes only on newer bodies |
| D19A/D19B shift | signed −9..9 (read as u16 and sign-extend) | X-T3/X-T30/X-Trans III store the shift per WB mode, not per bank |
| D19C Kelvin | plain K, 2500–10000 | Writable only while WB = Kelvin; a Kelvin write zeroed the shifts on X-S10, so write K before the shifts |
| D19D/D19E/D19F/D1A0/D1A2 | signed ×10 | Half steps (±5) only on half-step bodies. Colour refused under mono sims. Clarity refused while the format is HEIF |
| D1A1 high-ISO NR | −4 `0x8000`, −3 `0x7000`, −2 `0x4000`, −1 `0x3000`, 0 `0x2000`, +1 `0x1000`, +2 `0x0000`, +3 `0x6000`, +4 `0x5000` | Same on all tested bodies |
| D18E / D18F | image size / quality | X100V gives `0x200A`. GFX100S reads 14 / 2 where X-T50 reads 7 / 4 |
| D1A3 / D1A4 / D1A5 | Lens Modulation Optimizer (1 on, 2 off) / colour space (1 sRGB, 2 Adobe) / X RAW Studio's *live* image size | `D1A5` refused on GFX100S; `D1A3` reportedly refused with no lens attached |
| D18D name | PTP string, ≤ 25 chars on the camera; an unnamed slot = count 1 + NUL | |
| GetDevicePropDesc | `0x2002` (X-E5, X-T50, X-M5, X-H2, X100VI) or `0x200A` (GFX100S, X-T30 II) | Never usable for ranges. Hard-code them |

### Where FujiLit's X-E5 codec disagreed with these sources

Written for review before any code changed. **Items 1–7 are now implemented** (see "Implemented in FujiLit" at the end of this file).

1. **Grain**: `RecipeCodec.cs` writes `6` for Off. Every tested body **refuses** `6` (and `7`) with `0x201C`; the write value for Off is `1`, which then reads back as 6 or 7. That is exactly the D195 refusal in API.md's 30 Nov test. Codes 2–5 give the missing Weak/Strong × Small/Large values.
2. **Underwater**: the codec has `0x800A`. Sources give Underwater = `0x0008`, and `0x800A` = Custom 3. Custom 1–3 = `0x8008`–`0x800A` are missing.
3. **D-range priority**: only Off=0 is known in the codec. Weak `1`, Strong `2` and Auto `0x8000` are confirmed on X-H2, X-T50 and X-S10.
4. **Mono WC/MG**: only 0 is known in the codec. The encoding is dial×10 in steps of 10, refused on colour sims. That explains the D193/D194 refusals on a colour recipe.
5. **Kelvin**: refused unless WB = Kelvin. That explains the D19C refusal.
6. **D1A3/D1A4/D1A5 labels**: API.md calls D1A4 "lens modulation optimizer" and D1A5 "colour space". The sources say D1A3 = LMO, D1A4 = colour space, D1A5 = live image size.
7. **Interlocks to handle in write order**: set D191 to Off before writing DR or tones. Set the film sim before Color (mono blocks it). Set WB before Kelvin, and Kelvin before the shifts. HEIF blocks Clarity. ISO gates DR200/400.

## 6. Recommended plan: make FujiLit model-aware

**Principle:** advertised lists and descriptors are unreliable on Fuji. Use them as hints only, and decide from **live probes** plus a small **capability table** keyed by model and firmware. Verify every write by reading it back (FujiLit already does this).

1. **Find the device.** Enumerate USB devices with VID `04CB`. Do not reject unknown PIDs.
2. **Identify the body.** Run GetDeviceInfo `0x1001` and read Manufacturer, **Model** and DeviceVersion (firmware). Optionally read `D186`/`D187` (`<Model>_<ver>`) and `D184` (IOPCode) as a capability key and for logging. Store `model` and `firmware` on the camera status (the `/api/camera` `model` field already exists).
3. **Check the mode.**
   - Read `D16E`: `6` means USB RAW CONV (X-T50, X-T3, X-T30, X-S10; relayed).
   - If `D16E` is unreadable, use the advertised-op shape instead. RAW CONV shows `0x900C/0x900D/0x901D` and no `0x100E`, with storages "Still"/"Live" Builtin RAM. Card-reader mode shows ~4–5 properties and an External Memory storage.
   - Otherwise report the existing `state: "wrongMode"`.
4. **Probe the block** (read-only and cheap; run once per connection and cache it per model + firmware):
   - GetDevicePropValue `D18C`. If it fails with `0x200A`, the body has **no direct block**. Report "slot editing not supported on this model over USB", suggesting backup-path or manual entry. That covers X-T3, X-T30 and X-Trans III.
   - Read `D18D`–`D1A5` one by one, as FujiLit already does per slot. Mark each code that gives `0x200A` as **absent** (D198 on X-S20/X-S10; D18E/D18F/D1A3/D1A4 on X100V). Absent properties are skipped, never written, and their UI controls are disabled.
   - If DeviceInfo or the vendor op `0x902B` lists `D18C`, treat that as confirmation. Its absence proves nothing (GFX100S, X-T30 II).
   - Never call GetDevicePropDesc.
5. **Count the slots.** Use the capability table first (4 for X-S10/X-S20/X-M5, 6 for GFX100S/GFX100 II/GFX100S II/GFX 50S II/GFX100, otherwise 7). If the model is unknown, probe by selecting `n = 1..7` and stopping at the first `0x200A` (or a selector that doesn't move). Always restore the original selector afterwards; it persists across sessions on the GFX100RF.
6. **Capability table** (`Camera/Models.cs` or a JSON file). One row per model, with optional firmware thresholds:
   - `slots`
   - `filmSims` allowed (Nostalgic Neg., and Reala Ace with its minimum firmware)
   - `toneStep` 1.0 or 0.5
   - `grain` strength+size or strength-only
   - `hasCce`, `hasFxBlue`, `hasClarity`, `hasDrp`, `monoAxes` 0/1/2, `hasSmoothSkin`, `wbAutoPriority`
   - `filmSimDial` (warn the user that the dial must be on **C**)
   - `knownGood` true/false: true only for confirmed bodies; others get a "first time on this model, backup first" banner
   - Merge it with the probe result: **effective capabilities = table ∩ probe**. For unknown models, use the probe plus X-Trans V defaults and mark everything "likely".
7. **Codec.** Keep one shared encoder (the encodings are uniform) and parameterize the validation: allowed values per capability, half steps, film sims. Apply the fixes in section 5: grain Off = `1`, WB table, D191 values, mono ×10, write order for the interlocks. Expose `/api/codec?model=` so the UI greys out unsupported values.
8. **Safety.** Before the first write to any body other than the X-E5, make a backup of every slot automatically (it already exists). Write in dependency order and read back each property. Treat `0x201C` on an unchanged value as non-fatal. Keep the `XE5_READONLY`-style guard as a general `FUJILIT_READONLY`.
9. **Test priority.** Ask owners for a read-only probe dump (step 4 output, plus Model, firmware and PID). Order of value: X-T5, X-S20 (4 slots, no D198), X-T30 II (no advertised props), X100V (missing props), then GFX100S (6 slots, unadvertised). Treat X-T4 and X-Pro3 as needing a probe before any claim of support.

## Implemented in FujiLit (1 Dec 2026)

Code: `xe5-studio\Camera\Models.cs` (table + effective capabilities), `Camera\CameraService.cs` (probe, slot count, filtering), `Codec\RecipeCodec.cs` (codes, write order), self-tests in `SelfTest\SelfTest.Models.cs`. API contract: `xe5-studio\API.md` ("Model awareness"). **Run on a real camera: the X-E5 only.** On 1 Dec 2026 a supervised load onto an X-E5 on firmware 1.12 (Slot 6, then put back) verified grain Off as 1, grain Weak/Large as 4, and the WB, Kelvin, shift write order; see `docs\camera-test-plan.md` "Runs". Every other body is tested only against fake bodies in the self-tests. `CameraModels.LoadedOn` records each run by model and firmware, and `verified` (on `/api/camera` and `/api/codec`) is true only for those, so the UI says "FujiLit hasn't loaded onto an X-S20 before" ahead of the load on every other body, whatever its `support`.

**From §6, done:**
- Step 1–2: any VID `04CB` device; identity from the DeviceInfo Model string only (normalised, exact match). No PID preference is left in `FindCamera`. Blank model strings become "unknown", never "X-E5".
- Step 4: probe once per connection (`D18C`, `D18D`, `D18E`–`D1A5`; `0x200A`/`0x2002` twice = absent). DevicePropertiesSupported is only logged. GetDevicePropDesc is never called.
- Step 5: slot count from the table; unknown models step the selector C1..C7 and restore it.
- Step 6: the table rows are the §3 model table. Effective capabilities = table ∩ probe; unknown models = probe + X-Trans V defaults, `support: "experimental"`. Firmware thresholds: Reala Ace (X-T5 4.00, X-H2 5.00, X-S20 3.00), GFX100 magenta–green mono (4.00).
- Step 7: one shared encoder; `/api/codec?model=` narrows values per body; writes drop values the body can't take and report them in `unsupported` with the reason.
- Not done: `D16E` mode check, `D186`/`D187`/`D184` capability keys, `0x902B`, the backup-object path for X-T3-class bodies, a per-body "first write, back up first" banner (the UI can use `support`), DR200/400 ISO gating, the HEIF/clarity interlock.

**Codec codes now in `RecipeCodec.cs`.** "Verified" = read or written on this project's X-E5. "Sourced" = from this file only.

| Prop | Value | Status |
|---|---|---|
| D195 grain | read 6 = Off | verified (X-E5 reads it) |
| D195 grain | read 7 = Off (large remembered) | sourced |
| D195 grain | write Off = 1; Weak/Small 2, Strong/Small 3, Weak/Large 4, Strong/Large 5 (same values read back) | sourced. 6/7 are never written; a read of 1, 6 or 7 counts as Off when checking a write |
| D199 WB | Underwater `0x0008`; Custom 1–3 `0x8008`–`0x800A` (`0x800A` was wrongly Underwater) | sourced |
| D191 D-range priority | Weak 1, Strong 2, Auto `0x8000` (Off 0 verified) | sourced |
| D193/D194 mono WC/MG | dial × 10, −18..18; only written with an Acros/Monochrome sim (else left as it is) | 0 verified, others sourced |
| Write order | DRP Off first (or last when turning it on); sim / mono order by target sim; WB → Kelvin → shifts | sourced (§5 item 7) |
| API.md labels | D1A3 = lens modulation optimizer, D1A4 = colour space, D1A5 = X RAW Studio live image size | fixed |

## Open questions and gaps

- PIDs are unknown for X-T30 II, X-T30 III and GFX100RF. The X-T4 (`02E6` vs `02E7`) and X-M5 (`030C`/`030D`) values conflict.
- X-T4 and X-Pro3 bank-path status: the X-Pro3 failure is undiagnosed.
- Strength-only grain encoding on older bodies: untested.
- Whether X-E5 / X-T30 III **FS RECIPE** slots are reachable over PTP: unknown.
- Tether App footnotes \*1 (GFX) and \*3 (X-T1): text not retrieved. Huginn model list: not published. The PetaPixel article returned 403.
