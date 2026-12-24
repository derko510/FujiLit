# FujiLit — local API contract

The FujiLit service (`FujiLit.Server.exe`, project `xe5-studio`) is ASP.NET Core on **`http://127.0.0.1:5185`** (loopback only). It serves the UI from `wwwroot/` and JSON under `/api`. All JSON is camelCase. Errors are HTTP 4xx/5xx with `{ "error": "plain-language message" }`.

Owner of this file and every backend row in DESIGN.md §10: the backend agent. UI agents read it; keep it accurate.

## Running

| How | Command |
|---|---|
| From the desktop app | FujiLit.Desktop runs entry point `XE5Studio.Program.Main` of assembly `FujiLit.Server` as `FujiLit.exe --fujilit-server --parent-pid <pid> [--mock]` (built by `FujiLit\publish.ps1`). Standalone: `FujiLit.Server.exe --parent-pid <pid>`. The service exits when that process exits. |
| Development | `dotnet run --project xe5-studio -- --mock` |
| Tests | `FujiLit.Server.exe --selftest` (no camera, no network; exit 0 = all passed) |
| Publish (service only) | `pwsh -File xe5-studio\publish.ps1` → `FujiLit\dist\FujiLit.Server.exe` (uses its own `obj\ServerPublish`, never writes `FujiLit.exe`) |

- Exit code **2** = port 5185 already in use (FujiLit is probably already running: call `/api/health`).
- `--mock` or `XE5_MOCK=1`: camera endpoints use the real C1–C7 values built in (a fake X-E5 fw 1.12); writes change only memory.
- Env (dev/test only): `FUJILIT_PORT` (default 5185), `FUJILIT_DATA` (folder with `fxw-catalog.json`), `XE5_LIBRARY` (library file), `FUJILIT_READONLY=1` (older name `XE5_READONLY=1`: refuses every camera write except the slot selector, at the service and in the transport), `FUJILIT_WRITE_SLOTS=4[,5]` (only those slots may be written, restored, renamed or loaded; others answer 403 `code: "writeBlocked"`), `FUJILIT_LOG_DIR` (camera journal folder, default `%LOCALAPPDATA%\FujiLit\logs`), `FUJILIT_CAMERA_LOG=verbose` (journal every property read too, not only writes), `FUJILIT_NO_PREFETCH=1` (no background image warm-up), `FUJILIT_WARM_WIDTH` (tile width to warm, default learned / 480), `FUJILIT_LIVE_BUDGET_MS` (how long search waits for live results, default 900; 0 = never).
- Wi-Fi prototype (not wired into Program.cs yet, see `..\docs\wireless.md`): `XE5_TRANSPORT=wifi` + `XE5_CAMERA_IP` (camera AP is usually 192.168.0.1) select the Fuji PTP/IP transport in `Wireless\`. Optional: `XE5_CAMERA_PORT` (55740), `XE5_WIFI_MODE=minimal|remote`, `XE5_WIFI_LOG=1`, `XE5_WIFI_ACCESS_WAIT_S`, `XE5_WIFI_EVENTS=1`, `XE5_WIFI_CLIENT_NAME`. `XE5_READONLY=1` applies to it too.
- Catalog data: `FujiLit\data\fxw-catalog.json` + `fxw-collections.json` (+ `fxw-catalog.meta.json`), found by walking up from the exe / working folder; a copy is embedded in the exe at build time. A rebuilt catalog is picked up within ~15 s without restarting.

## Shapes

### Recipe (camera / library / search — same field names as the claude.ai web app)
```jsonc
{
  "id": "string",                 // library only
  "name": "Portra  800",          // camera names are verbatim (C1 has two spaces)
  "filmSim": "Classic Neg.",      // Provia/Standard, Velvia/Vivid, Astia/Soft, Classic Chrome, Reala Ace, Pro Neg. Hi, Pro Neg. Std,
                                  // Classic Neg., Nostalgic Neg., Eterna/Cinema, Eterna Bleach Bypass, Acros, Acros+Ye, Acros+R, Acros+G,
                                  // Monochrome, Monochrome+Ye, Monochrome+R, Monochrome+G, Sepia
  "monoWC": 0, "monoMG": 0,       // -18..18 (camera code = value × 10); only written with an Acros/Monochrome sim
  "grainRoughness": "Off",        // Off | Weak | Strong
  "grainSize": null,              // Small | Large | null (null when Off; Weak/Strong need a size to be written)
  "colorChrome": "Weak", "colorChromeFxBlue": "Weak", "smoothSkin": "Off",   // Off | Weak | Strong
  "wbMode": "Daylight",           // Auto | Auto White Priority | Auto Ambience Priority | Kelvin | Daylight | Shade |
                                  // Fluorescent 1 | Fluorescent 2 | Fluorescent 3 | Incandescent | Underwater |
                                  // Custom 1 | Custom 2 | Custom 3
  "kelvin": null,                 // 2500..10000 when wbMode = Kelvin
  "wbRed": 3, "wbBlue": -5,       // -9..9
  "dynamicRange": "DR400",        // DR-Auto | DR100 | DR200 | DR400
  "dRangePriority": "Off",        // Off | Auto | Weak | Strong
  "highlight": -2, "shadow": -1,  // -2..4, 0.5 steps
  "color": -3, "sharpness": -2, "highIsoNR": -4,   // -4..4
  "clarity": 0,                   // -5..5
  "tags": [], "notes": "", "source": "Camera C1",
  "createdAt": 0, "updatedAt": 0, // unix ms (library)
  "raw": { "D192": 17 },          // camera codes as read (signed int16); kept so unknown codes round-trip on write
  // optional, present when known:
  "sourceUrl": "https://fujixweekly.com/…", "image": "https://…jpg", "sensor": "X-Trans V",
  "iso": "Auto, up to ISO 6400", "exposureCompensation": "0 to +2/3 (typically)", "toning": "…"
}
```
Any field may be `null` (unknown / not set). Unknown extra fields sent by the UI are kept.

### Sim (catalog record, DESIGN.md §9)
```jsonc
{
  "id": "fxw-119590",              // catalog id; "live:<post id>" for a post newer than the catalog
  "name": "Astia Azure", "fullTitle": "Astia Azure — A Fujifilm X-Trans IV & X-Trans V Film Simulation Recipe",
  "url": "https://fujixweekly.com/2026/11/09/…", "date": "2026-11-09",
  "source": "Fuji X Weekly", "author": "Ritchie Roesch", "recipeBy": null, "duplicateIds": [],
  "sensor": "X-Trans V", "cameras": ["X-T5", "X-E5", …], "worksOnXe5": true,
  "lookSummary": "Warm, subdued color with soft highlights, lifted shadows and fine grain, built on Astia",
  "look": "…same as lookSummary…",
  "tags": ["warm", "faded", …],
  "images": [{ "src": "https://i0.wp.com/…?w=1600&ssl=1", "thumb": "https://…", "width": 1600, "height": 1067, "alt": null, "color": "#8a7a66" }],
  "recipe": Recipe,                // name, source "Fuji X Weekly", sourceUrl = url, image, sensor filled in
  "live": false                    // true for live: sims (one image, sizes may be null → use a 3:2 box)
}
```
No article text is included (DESIGN.md guardrail).

### Card (shelves, featured) and feed item
```jsonc
// card
{ "simId": "fxw-119590", "name": "Astia Azure", "look": "Warm, soft, fine grain", "lookSummary": "Warm, subdued color with …",
  "filmSim": "Astia/Soft", "photo": "https://…", "thumb": "https://…", "w": 1600, "h": 1067, "color": "#8a7a66", "worksOnXe5": true,
  "url": "https://fujixweekly.com/2026/11/09/…" }   // url = source post (Saved state is keyed by it)
// look = 3–4 words on what sets this sim apart (strongest trait first); lookSummary = the full sentence (as on the sim page)
// feed item
{ "simId": "fxw-29598", "photo": "https://…", "thumb": "https://…", "w": 799, "h": 534, "name": "Kodachrome 25",
  "filmSim": "Classic Chrome", "color": "#744725", "worksOnXe5": true, "url": "https://fujixweekly.com/…",
  "matchedOn": ["name:partial", "setting:DR400"], "look": "…" }   // matchedOn + look only on q: feeds
```
- **Image URLs are Fuji X Weekly source URLs.** Load them through `/api/img?u=<url>&w=<px>` (e.g. `w=32` for the blurred placeholder, column width × DPR for tiles).
- **`color`** = the photo's average colour (`#rrggbb`), computed once from a 32 px copy and cached; `null` until computed (the service warms all catalog photos in the background shortly after start, ~1–2 min on first run).
- `w`/`h` are the catalog's pixel sizes (null for live sims).

### matchedOn (search hints, DESIGN.md §6.3)
`name`, `name:partial`, `word:<w>`, `caption:<w>`, `filmSim:<sim>`, `setting:<DR400 | X-Trans V | X100V>`, `synonym:<w>`, `fuzzy:<typed>→<read as>`, `closest:<…>`. Anything else (e.g. `live:query`, `new`) is not meant to be shown.

## Endpoints

### Service
| Method | Path | Returns |
|---|---|---|
| GET | `/api/health` | `{ ok: true, app: "FujiLit", version, pid, mock, url, ui, catalog: { ready, count, origin }, colors }` — for the desktop host to know the service is up |

### Camera
| Method | Path | Body | Returns |
|---|---|---|---|
| GET | `/api/camera` | — | `{ connected, model, firmware, currentSlot, error, busy, mock, state, displayName, generation, slotCount, bodyStyle, capabilities: { settings: [field…], filmSims: [name…], wbModes: [name…], toneStep, filmSimDial, unavailable: [{ field, value, reason }] }, support }` (model fields are null while not connected). `state`: `"ready"` \| `"unsupported"` (connected, but the body has no custom slots over USB, e.g. X-T3; `error` = "This camera doesn't support custom slots over USB. …", `slotCount` 0) \| `"absent"` \| `"wrongMode"` (a Fujifilm USB device is present but not in USB RAW CONV./BACKUP RESTORE mode) \| `"inUse"` (another program holds it) \| `"busy"` (a read/write is running; other fields are the last known). Always fast (≤3 s), never 5xx. `error` is plain language. See **Model awareness** below. |
| GET | `/api/camera/slots` | — | `{ slots: [{ slot: 1..slotCount, name, recipe, unknown: [field…], likely: [field…], matchSimId, nearestSimId, nearestScore, nearest }], restoredTo, readAt, cached: false, model, displayName, slotCount }`. **`nearestSimId`** (only when `matchSimId` is null): catalog id of the closest sim; **`nearestScore`** 0..1 how close (1 = identical, 0.5 ≈ three tone steps apart; = 1 / (1 + distance / 3)); both null when nothing is within distance 12 (score < 0.2) or the slot has no film sim. Real X-E5 slots (mock data) score 0.2–0.35, so captions mostly read "Nearest in the catalog"; "Close to" is for ≥ 0.5 (DESIGN.md §5 D). `nearest` is the same match with the card fields, `{ simId, name, filmSim, photo, thumb, w, h, color, differs: [field…, biggest difference first], distance, score, sameFilmSim }`; same film simulation whenever the catalog has one, then the smallest weighted settings distance (tones/colour 1 per step, WB mode 2, shifts 0.5, Kelvin 1 per 500 K, grain/CCE 1 per level, DR 1, sharpness/clarity 0.5, NR 0.25); null when the slot has no film sim. Reads C1–C*slotCount* (4, 6 or 7 by body) by stepping the slot selector, then restores the original slot. `unknown`: fields whose raw code isn't decoded yet (null in recipe); settings the body doesn't have are never listed. `likely`: decoded from sourced, not yet verified codes. `matchSimId`: catalog sim with identical settings, else null. 503 `{ error, state: "unsupported" }` on a body without slots. |
| GET | `/api/camera/slots?cached=true` | — | Same shape from the last read (kept across restarts), `cached: true`; never touches the camera. 404 if never read. |
| POST | `/api/camera/backup` | — | Reads every slot (slotCount) and saves them to the library as one set (each entry: the slot's recipe with `raw`, `name` = slot name, `tags: ["backup"]`, `setId`, `slot`, `backupAt` (ms), and the body it came from: `model`, `displayName`, `serial`, `firmware`). Returns `{ setId, ids: [slotCount library ids, C1..], readAt, restoredTo, model, displayName, serial, firmware }`. Read-only on the camera. |
| GET | `/api/camera/diagnostics` | — | Never touches the camera. `{ mock, readOnly, writeSlots, device: { model, firmware, manufacturer, serial, advertised, advertisesSlotBlock }, caps: { model, displayName, generation, support, slotCount, known, absent[] }, status, journal: { path, recent[] } }`. For the supervised camera run (`..\docs\camera-test-plan.md`). |
| GET | `/api/codec?model=&firmware=` | — | `{ model, displayName, support, slotCount, toneStep, writable: { field: [values…] }, likely: { field: [values…] }, unavailable: [{ field, value, reason }], maxNameLength: 25 }`. Model-aware: with `?model=X-S20` (and optionally `&firmware=3.00`) it uses the capability table; without it, the connected camera's probed capabilities (never touches the camera); with neither (nothing connected yet) every value the codec knows and `model: null`. A setting the body doesn't have has an empty list (e.g. `smoothSkin: []` on X-S20); film sims, WB modes and tone steps are narrowed. `likely` = values whose camera code is **sourced** (docs/camera-support.md), not yet verified on the X-E5. The UI disables anything not in `writable`. |
| POST | `/api/camera/slots/{n}/write` | `{ recipe, name }` + header `X-Confirm: write` | `{ ok, responseCode, responseCodeHex, written: Recipe (read back), mismatches: [{ field, expected, actual }], skipped: [{ field, reason }], unsupported: [{ field, reason }], failures: [{ field, prop, responseCode, responseCodeHex, responseName }], unchanged: [field…], rejectedButMatching: [failure…], restoredTo, error }`. Properties already at the target value are **not written** (listed in `unchanged`). A property the camera refuses but that reads back the intended value goes to `rejectedButMatching` and is not a failure. `ok` = everything reads back as intended. Values the camera code isn't known for are **skipped, not errors** (`skipped` = settings to set by hand). Values **this body can't take** are not written and listed in `unsupported` with the reason (e.g. "The X-S20 doesn't have Smooth Skin Effect.", "Reala Ace needs firmware 3.00 or later on the X-S20 (this one has 2.10). …", "The X100V sets highlight tone in whole steps, so 1.5 isn't available."); neutral values (Off / 0) for a missing setting are dropped silently. A slot past the body's last one → 400 ("The X-S20 has 4 custom slots (C1–C4), so C5 doesn't exist."). Raw codes from `recipe.raw` are written unchanged when the field still matches them (except grain Off, always written as 1). |
| POST | `/api/camera/slots/{n}/restore` | `{ backupId }` + `X-Confirm: write` | Same as write: puts a backed-up slot (library id from `/api/camera/backup`) back on slot `n`, including its name. 404 unknown id; 400 if the entry has no `raw`. Only onto the body it came from: a backup stamped with another `model` answers 409 `{ error, code: "otherModel", backupModel, backupSerial, cameraModel, cameraSerial }` (load it through the review instead; there is no override); the same model with another `serial` answers 409 `code: "otherBody"` unless the body has `allowOtherBody: true`. Backups without a stamp aren't checked. |
| POST | `/api/camera/slots/{n}/rename` | `{ name }` + `X-Confirm: write` | `{ ok, name, restoredTo, error }` |
| POST | `/api/camera/load` | `{ items: [{ slot, simId \| recipe, name? }] }` + `X-Confirm: write` | Optional one-call bag load: file backup of every slot to `%APPDATA%\FujiLit\backups\<time>.json` (with `model`, `firmware`, `slotCount`), write each slot, read all back. `{ ok, backupPath, results: [{ slot, simId, ok, name, written, mismatches, skipped, unsupported, failures, error }], restoredTo, error }`. A slot past the body's last one → 400 before anything is touched. DESIGN.md's flow uses backup + write per slot instead. |

- **What the X-E5 (fw 1.12) refuses over PTP** (first real write test, 30 Nov): a load of Faded Negative into C6 wrote 15 properties with no refusals. The restore of that slot also wrote **D193 mono WC = 0, D194 mono MG = 0, D195 grain = 6 (Off) and D19C kelvin = 10000**. All four were already at those values, on a colour recipe not in Kelvin mode, and all four came back refused, while the slot read back identical to the backup. The research (docs/camera-support.md §5) explains all four: grain Off must be **written as 1** (it reads back as 6 or 7, and 6/7 are refused as writes, 0x201C); mono WC/MG are refused on colour sims; Kelvin is refused unless WB = Kelvin. Fixed: grain Off is now written as 1 and a read of 6/7 counts as Off (unchanged / verified); mono values are only written with an Acros/Monochrome sim; unchanged values are skipped. D18E/D18F (image size/quality), D1A3 (lens modulation optimizer), D1A4 (colour space) and D1A5 (X RAW Studio's live image size, not a slot setting) are never written. Refusals are also logged to the service's stderr with the property, old/new value and code.
- **Write order** (interlocks from the research): D-range priority Off first (while it is on, DR and highlight/shadow are refused) or, when turning it on, after DR and tones; the film sim before mono toning when going to a mono sim, mono toning first when going to a colour sim; WB, then Kelvin, then the WB shifts.
- **Backups in the library:** `POST /api/camera/backup` entries are ordinary library recipes, so `GET /api/recipes` lists them: `tags: ["backup"]`, `setId: "backup-<yyyyMMdd-HHmmss>"`, `slot` 1–7, `backupAt`, and `raw`. Group by `setId` for "Backups" in My Sims. Use an entry's `id` as `backupId` for restore. (`/api/camera/load`'s own backup is a separate JSON file in `%APPDATA%\FujiLit\backups`, not in the library.)- Missing `X-Confirm: write` → **428**. Camera not connected → **503** `{ error, state }`. Camera busy > 60 s → 409.
- Names: max 25 characters. Writes always restore the originally selected slot afterwards (except after an unplug, below).
- **Unplugged mid-write** (write, restore, rename, load): **503** `{ error, state: "absent", disconnected: true, slot, stage: "select"|"write"|"verify"|"backup", written: [fields the camera had already accepted on that slot], slotsDone: [slots finished before the drop, load only], backupPath }`. `written` empty with stage `select` = nothing on the camera changed; non-empty = that slot may be half-written, put it back from the backup. `GET /api/camera` reports `absent` straight after. `GET /api/camera` also carries `serial`, `readOnly` and `writeSlots`.
- **Write guards:** `FUJILIT_READONLY=1` → **403** `{ error, code: "writeBlocked" }` on every write before the camera is touched; `FUJILIT_WRITE_SLOTS=4` → the same for any other slot.
- **Camera journal:** one JSON line per property write (prop, value, response), per probe, write begin/end (plan, accepted, failures, mismatches, raw read-back), load begin/end and disconnect, in `%LOCALAPPDATA%\FujiLit\logs\camera-YYYYMMDD.jsonl` (`.mock.jsonl` under `--mock`). Reads too with `FUJILIT_CAMERA_LOG=verbose`.
- Real-camera writes need the owner's explicit OK (DESIGN.md §10).

#### Model awareness (`Camera/Models.cs`, research in `..\docs\camera-support.md`)
- **Which camera:** any Fujifilm device (USB VID 04CB, any PID) exposed as a portable device. The body is identified **only by the GetDeviceInfo Model string** (case, spaces and hyphens ignored; exact match, so X-T3 ≠ X-T30 ≠ X-T30 II), never by the USB PID (PIDs collide). DevicePropertiesSupported is logged but never trusted (GFX100S and X-T30 II leave the block out and still answer). GetDevicePropDesc is never called.
- **Probe (once per connection, cached until the transport is reset):** GetDevicePropValue `D18C`, `D18D`, `D18E`–`D1A5`; a code answering `0x200A` or `0x2002` (twice) is "not on this body" and is never read or written again. `D18C` refused on a body the table says has no slot block (X-T3, X-T30, X-Trans III, older) or on an unknown body → `state: "unsupported"`. A table body with slots that fails `D18C` is treated as a lost connection, not a verdict. Bodies not in the table also get their slot count probed by selecting C1, C2, … until the camera refuses or the selector doesn't move (then the original slot is put back).
- **Effective capabilities = table ∩ probe.** The table holds slots (4: X-S10, X-S20, X-M5; 6: GFX100S, GFX100 II, GFX100S II, GFX 50S II, GFX100; otherwise 7), missing settings (no smooth skin on X-S10/X-S20; FX Blue, clarity, grain size, magenta–green mono only on X-Pro3 and later), film sims (Nostalgic Neg. is X-Trans V / GFX only; Reala Ace built in on X-E5, X-T50, X-M5, X100VI, from firmware X-T5 4.00, X-H2 5.00, X-S20 3.00, absent on X-Trans IV), tone step (1 on X100V/X-Pro3, 0.5 elsewhere), plain-Auto-only WB on X100V/X-Pro3, the film-sim dial (X-E5, X-T50, X-M5, X-T30 III: the dial must be on **C** for a slot's sim to apply), generation, body style and support. Unknown models: probe only, with X-Trans V defaults (`support: "experimental"`, `generation: null`, `displayName` = the Model string).
- **`support`:** `"confirmed"` (hands-on read + write reported by others), `"likely"` (same generation, listed by Fuji's apps, no hands-on report), `"experimental"` (conflicting reports: X-T4, X-Pro3; or not in the table), `"unsupported"` (no slots over USB). This is what the sources say about the model, not what FujiLit has done.
- **`verified`** (bool, on `GET /api/camera` and `GET /api/codec`): FujiLit itself has loaded onto this model **at this firmware** in a supervised run (`CameraModels.LoadedOn`, written up in `docs\camera-test-plan.md` "Runs"; today X-E5 fw 1.12 only). `/api/codec?model=` without `&firmware=` counts any recorded run of the model. `/api/codec` also sends `verifiedOn: ["1.12"]` (the firmware versions FujiLit has loaded onto for that model; empty when never). The UI keys its "FujiLit hasn't loaded onto an X-S20 before" line on `verified: false`, not on `support`, and shows it before the load (review round 3, P1-2).
- **`bodyStyle`** (for the camera drawing): `"rangefinder"` (flat top: X-E, X-Pro, X-M, GFX 50R), `"slr"` (centre hump: X-T, X-H, X-S, GFX100/100S/II/50S II), `"fixed-lens"` (X100 series, X70, GFX100RF), `null` for unknown bodies.
- **Fake bodies (`--selftest`, `MockTransport(FakeBody)`):** X-E5 (default, `--mock`), X-T5 fw 4.20 (7), X-S20 fw 2.10 (4, D198 absent), GFX100S (6, nothing advertised), X-T30 II (7, nothing advertised), X-T3 (no slot block), and an unknown "X-T7" (5 slots probed, D198 answers 0x2002).

### Library (My Sims)
| Method | Path | Body | Returns |
|---|---|---|---|
| GET | `/api/recipes` | — | `Recipe[]` newest first (by `createdAt`) |
| POST | `/api/recipes` | `Recipe` | saved `Recipe`. **Upsert:** same `id` → update; no/unknown `id` but the same non-null `sourceUrl` as an existing entry → that entry is updated (no duplicate); otherwise created. `createdAt` is kept, `updatedAt` set. |
| DELETE | `/api/recipes/{id}` | — | `{ ok: true }`; 404 if missing |

File: `%APPDATA%\XE5 Studio\library.json` (atomic writes).

### Catalog: shelves, sims, feed, images
| Method | Path | Returns |
|---|---|---|
| GET | `/api/shelves` | `{ featured: { collection: { id, title }, sim: Card } \| null, shelves: [{ id, title, subtitle, total, filter: "shelf:<id>", sims: [up to 12 Cards] }], catalog: { ready, count, building: { done, total } \| null } }`. Order: the season's shelf (Snow & Mountains Dec–Mar, Summer & Beach Jun–Aug), the X-Trans V shelf (id `x-e5`), New this week, then the rest in `fxw-collections.json` order; cards follow the file's `recipeIds` order. The `x-e5` shelf's served title follows the connected camera: "Made for your X-T5" for an X-Trans V body, "Newest X-Trans V recipes" for another generation, "Made for your X-E5" before any camera is seen; subtitle "Written for cameras like yours, newest first". It and New this week never show the same sims (New skips ones already shown). Shelves with fewer than 4 sims are left out. **Featured** rotates daily within the season's shelf (else `x-e5`), only among sims with a landscape photo ≥ 1600 px when there are 3+, else ≥ 1200 px when any, else all; its card carries the sim's **widest landscape photo** (`photo`/`w`/`h` are that photo, so never draw it wider than `w`). `/api/browse` is an alias. |
| GET | `/api/sims/{id}` | Sim. `id` = `fxw-<n>`, a bare post id, or `live:<post id>` (answered from recent search results; 404 "search again" if not seen; a live id that is in the catalog returns the catalog sim). |
| GET | `/api/feed?cursor=&seed=&filter=&sort=` | `{ items: [feed item ×≤30], nextCursor \| null, total, filmSims?, livePending? }`. See below. |
| GET | `/api/img?u=<source url>&w=<px>` | The photo (resized by the wp.com image CDN when `w` is given, 16–2400), cached on disk in `%LOCALAPPDATA%\FujiLit\imgcache`, `Cache-Control: public, max-age=31536000, immutable`. Only `fujixweekly.com` and `*.wp.com` (i0–i3.wp.com…) on default ports. **Any failure → 404** (show the no-photo tile). Up to 16 downloads at once over HTTP/2 (was 6); cache hits are looked up in memory, not by scanning the folder. **Warm-up** (off with `FUJILIT_NO_PREFETCH=1`), 5 s after start, at most 4 downloads at a time so UI requests always get through: (1) the 32 px copy of every catalog photo (placeholder + colour), (2) every photo at the tile width the UI has asked for most (default 480; `FUJILIT_WARM_WIDTH` overrides), each sim's first photo before the rest. So request tiles at the same few widths (the feed's `THUMB_STEPS`) to hit the warm cache. |

**Feed filters** (`filter`, comma-separated; add `xe5` to keep only X-Trans V/IV, e.g. `sim:Classic Chrome,xe5` or just `xe5`):

| filter | Grid | Order |
|---|---|---|
| empty | per photo (all photos of the catalog) | shuffled by `seed`; no sim repeats within 30 tiles (or as spread as the pool allows); neighbours differ in film simulation where possible |
| `like:<simId>` | per photo, "More like this" | similar sims (same film simulation, shared tags, same warm/cool/mono family), round-robin by similarity, same spacing rules |
| `shelf:<id>` | per sim, first photo | the shelf's full order (all `total` sims, not just the 12 on the shelf) |
| `sim:<film simulation>` | per sim | newest first |
| `q:<text>` | per sim (best photo: first whose caption matches, else first) | search rank (catalog first, then live posts); response also has `closestMatches`, `corrections`, `terms`, `warning`; items have `matchedOn` and `look` |

- `sort=newest` (per-sim feeds: `shelf:`, `sim:`, `q:`) orders newest first instead of shelf/rank order. Per-sim feeds also return `filmSims: { "Classic Chrome": 14, … }` counted over the whole list (every page), for the filter row.
- `seed` fixes the order (same seed + filter = same grid, so Back shows the same tiles); new seed = Shuffle. Default seed `"fujilit"`.
- `cursor` is opaque and bound to its seed + filter (400 if reused with another). `total` = items in the whole list.
- Served from memory; a cached page takes 1–3 ms (first page of a new seed ~10–50 ms). Legacy params still accepted: `?q=`, bare shelf id, `similar:<id>`.

### Screenshot import (Windows OCR, offline)
| Method | Path | Body | Returns |
|---|---|---|---|
| POST | `/api/import/image` | `multipart/form-data`, one or more image files (any field name; the UI uses `files`). PNG, JPEG, WebP, GIF, BMP, TIFF, HEIC/AVIF (if the Windows codec is installed). ≤ 15 MB each, ≤ 20 per request. | `{ recipes: [Import], errors: [{ imageIndex, fileName, message, error }] }` |

```jsonc
// Import (one per recipe found; at least one per readable image)
{
  "imageIndex": 0,                 // position of the file in the upload
  "fileName": "IMG_1234.png",
  "recipe": Recipe | null,         // null = "We couldn't read the settings" (fewer than film sim + 1 or any 3 settings)
  "name": "Eddy's Point & Shoot",  // guess: biggest title-like line above the settings (ALL CAPS → Title Case); may be null
  "notes": "I have a Tiffen …",    // sentence lines after the settings (also in recipe.notes); null if none
  "lowConfidence": ["shadow", "wbBlue"],  // check these: read with an OCR fix-up (O→0, l→1, t→+), fuzzy match,
                                   // clamped to range, a nonzero tone value with no sign, or label seen but value
                                   // unreadable (that field is null in recipe)
  "confidence": { "filmSim": 1, "shadow": 0.7 },  // 0..1 for every field that was read
  "rawText": "EDDY'S POINT & SHOOT\nFILM SIM : …", // the whole image's OCR text (rows left→right, top→bottom)
  "ocrLanguage": "en-US",
  "photoRegion": { "imageIndex": 0, "x": 37, "y": 37, "w": 451, "h": 689, "imageWidth": 1240, "imageHeight": 760 } | null
                                   // sample photo inside the screenshot, in the uploaded image's upright pixels
                                   // (largest textured area with no text); null if none covers ≥ 8% of the image
}
```
- `recipe` uses the Recipe shape: `source: "Screenshot"`, `name` = the guess, `tags: []`, no `id`/`raw`. **null = not found** (fields are never defaulted to "Off"); `lowConfidence` = found but shaky. Values are clamped to the camera ranges above.
- Several recipes in one image (repeated "Film Simulation" lines, or bare film-sim lines) → several entries with the same `imageIndex` and `rawText`.
- Per-image problems (not an image, > 15 MB, OCR language missing) go in `errors` with HTTP 200; `message` and `error` are the same text. 400 only for a non-multipart body or no files.
- OCR: en-US first, then the Windows user-profile languages; each image is upscaled (short side ~2000 px), grayscale, contrast-stretched; an inverted copy is tried when few settings come out; short values isolated after a wide gap (two-column cards) are re-read separately. ~0.2–0.5 s per image. Images are not stored.
- Saving: POST the edited recipe to `/api/recipes`. A data-URL `image` (≈2 MB) is accepted and stored as-is in the library.

### Search
| Method | Path | Returns |
|---|---|---|
| GET | `/api/fxw/search?q=<text>&page=1&xtransV=true&sort=newest` | `{ query, terms, total, page, hasMore, results: [Result ×≤20], warning, closestMatches, corrections: ["snowbording→snowboarding"], source: "catalog+live" \| "live", filmSims: { sim: count over all results }, sort: "best" \| "newest", livePending }` |

Result = card fields + search fields:
```jsonc
{ "simId": "fxw-47528", "id": 47528, "title": "Summer of 1960", "name": "Summer of 1960",
  "fullTitle": "Summer of 1960 — Fujifilm X-T5 (X-Trans V) Film Simulation Recipe", "url": "https://fujixweekly.com/…",
  "date": "2023-03-22", "sensor": "X-Trans V", "xe5Compatible": true, "worksOnXe5": true,
  "image": "https://…", "photo": "https://…", "thumb": "https://…", "w": 1600, "h": 1067, "color": "#…",
  "look": "…", "lookSummary": "…", "filmSim": "Nostalgic Neg.", "excerpt": "…", "recipe": Recipe,
  "matchedOn": ["synonym:moody", "word:forest"], "score": 9.4, "source": "Fuji X Weekly", "origin": "catalog" | "live" }
```

**Speed (`livePending`).** Search and the `q:` feed answer within the live budget (~0.9 s, `FUJILIT_LIVE_BUDGET_MS`). If the live WordPress.com part isn't back by then, the response carries the catalog results with `livePending: true` and the live fetch keeps running in the background (its terms 3 at a time, was 1 at a time; 30 s cap; one per query). Ask for the **first page** again ~1.5 s later (repeat while `livePending` stays true, up to ~10 s): once the live part is in, the merged list is served from cache in a few ms. Later pages of a pending `q:` feed (its cursor) stay on the catalog-only list they started with. Measured on 1 Dec against the real API: cold queries took 2–10 s before, ~0.9 s now; repeats 2–20 ms.

How search works:
- **Catalog first** — C# port of `tools/fxw-catalog/search.mjs` (same concepts, fuzzy correction, settings predicates such as `dr400`, `x100v`, `x-trans iv`, phrase bonus, recency, never-empty fallback). FujiLit additions on top: a concept's first two expansions weigh 0.75 instead of 0.6; a tag the post text never mentions counts 2 instead of 4; photo captions count 3; a scene bonus when several of a concept's words recur in the post keywords (≥2 mentions) or captions; with `xtransV=true`, X-Trans V recipes get +3 when they have scene evidence (+1 otherwise).
- **Then live** — WordPress.com public API (`fujixweekly.com`; at most 3 requests at a time, 30-minute cache, User-Agent `FujiLit/1.0`) for the raw query, the words the catalog matched nowhere, and the leading synonyms; posts already in the catalog (including merged duplicates) are dropped, the rest are parsed and appended with `simId: "live:<post id>"` and `origin: "live"`.
- Offline with a catalog: catalog results only, no error. Offline without a catalog: 502 "Can't reach Fuji X Weekly…".
- Without a catalog: live search only (raw query, each word, typo corrections, synonyms; then recent recipes as closest matches).
