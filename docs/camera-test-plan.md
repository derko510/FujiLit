# Supervised X-E5 test plan (review round 2, P0-1)

**Status: not run.** Nothing in this plan has been done on the real camera. It needs the owner's OK in chat, with the owner at the camera, and it uses one slot that he names. Until a run is recorded at the end of this file, treat every write path as untested on hardware.

## Why this run is needed

The codec changed after the last real write (30 Nov), and none of the change has run on a camera (`docs/camera-support.md`, "Implemented in FujiLit"):

1. Grain Off is now **written as 1** (it was 6, which the X-E5 refused with 0x201C). It should read back as 6 or 7.
2. The **write order** changed: DRP Off first, sim and mono toning in an order that depends on the target sim, then WB, Kelvin and the shifts.
3. The body is **identified from the DeviceInfo Model string** and probed once per connection (slot block, absent properties).
4. New this round: backups are stamped with the body's model and serial, restores refuse another body, a write notices an unplug, and every write is journalled.

The run proves each of these with **one write to one slot**, then **one restore of that slot**, and nothing else.

## What will be written

| # | Write | Slot | Purpose |
|---|---|---|---|
| A | One catalog sim, through the normal review sheet | The slot the owner names (call it **Slot N**; a spare one, e.g. C7) | New write order, a real diff across about 10–15 settings, name write |
| B | Put Slot N back from the backup made just before A | Slot N | Restore path, and it writes **grain Off = 1** if Slot N had grain Off before A |

Pick the sim for A so that it changes grain from Off to Weak or Strong. Most of the owner's slots have grain Off (raw 6), so almost any sim with grain on works. Then B has to write grain Off, which is the riskiest new code. Prefer a sim with **WB in Kelvin** (for example 5600K) and non-zero WB shifts, which tests the WB → Kelvin → shift order. Prefer a highlight or shadow half step (for example +1.5), because the X-E5 takes half steps. Name it under 25 characters.

Nothing else is written. The slot selector (D18C) is stepped during reads and always put back. That is not a setting change, but note which slot the camera showed before starting.

## Guards that make it a one-slot run

Set these in the shell that starts FujiLit for the run. They are new this round and are enforced in `CameraService` before the camera is touched.

| Variable | Value | Effect |
|---|---|---|
| `FUJILIT_READONLY` | `1` for step 1, then removed | The service and the transport refuse every write except the slot selector (403 `writeBlocked`) |
| `FUJILIT_WRITE_SLOTS` | `N` (the named slot) for steps 3–5 | Writes, restores, renames and loads to any other slot are refused (403) |
| `FUJILIT_CAMERA_LOG` | `verbose` | The journal records every property read too, so the probe and the read-backs are on file |
| `FUJILIT_LOG_DIR` | e.g. `%USERPROFILE%\Desktop\fujilit-x-e5-run` | The journal lands somewhere easy to attach |

`GET /api/camera` and `GET /api/camera/diagnostics` show `readOnly` and `writeSlots`, so you can check the guards before you press anything.

## Diagnostics available for the run

- **Journal:** `camera-YYYYMMDD.jsonl` in the log folder, one JSON line per event:
  - `probe`: model, firmware, manufacturer, serial, table or probe, support, slot count, absent properties, how many block properties are advertised, and the guards.
  - `write-begin`: slot, original slot, name, body, and the planned writes as `{field, prop, value}` **in write order**. Also skipped and unsupported fields.
  - `set`: each SetDevicePropValue with its prop, value, response code and response name.
  - `get` (verbose only): each read with its prop and value or response code.
  - `write-end`: accepted, unchanged, failures with codes, rejected-but-matching, mismatches, the **raw read-back** of every property, and the error.
  - `restore-begin` / `restore-end`: the same for the put back.
  - `disconnected`, `disconnected-mid-write`: the stage, the settings already accepted, and the slots done.
  - `body-mismatch`, `write-blocked`: refusals by the new guards.
- **`GET /api/camera/diagnostics`:** the DeviceInfo, the probed capabilities and the last 60 journal lines. Save it as JSON at each checkpoint below.
- **Server stderr** (`ServerHost.LogPath` in the desktop app, or the console when run from source) still prints each refusal and the probe summary.

## Steps

### 0. Rehearsal on the mock (no camera; do this the day before)

1. Run from source: `$env:FUJILIT_PORT=5275; $env:XE5_LIBRARY="<scratch>\lib.json"; $env:FUJILIT_LOG_DIR="<scratch>\logs"; $env:FUJILIT_WRITE_SLOTS="7"; dotnet run --project xe5-studio -- --mock`.
2. Run steps 2–6 against the mock. Confirm that the journal shows the plan, sets, read-backs and restore. Confirm that a write to another slot answers 403. Confirm that `dotnet run --project xe5-studio -- --selftest` is green (the `Safety_*` tests cover the guards, body checks, an unplug mid-write and mid-load, and the journal).

### 1. Read-only probe (no writes)

1. Close X RAW STUDIO and any import tool. On the X-E5, set CONNECTION SETTING > PC CONNECTION MODE to USB RAW CONV./BACKUP RESTORE, plug in, then power on. Write down which C slot the camera shows.
2. Start FujiLit with `FUJILIT_READONLY=1`, `FUJILIT_CAMERA_LOG=verbose` and `FUJILIT_LOG_DIR`. Do not set `--mock`.
3. Save `GET /api/camera` and `GET /api/camera/diagnostics`. **Check:**
   - `model` is `X-E5` and firmware is 1.12 (or note the new one).
   - `serial` is present. Write it down.
   - `support: "confirmed"`, `slotCount: 7`, `absent` is empty, and `readOnly: true`.
4. Read My Camera (or `GET /api/camera/slots`). **Check:**
   - All 7 names match the camera's menu exactly, including double spaces.
   - Each slot's film sim, DR, grain, WB and tones match the camera's menu for at least Slot N and one other slot.
   - The camera shows the same C slot as before.
5. **Stop** if any check fails. The journal and diagnostics are the bug report.

### 2. Backup

1. Restart FujiLit without `FUJILIT_READONLY`, with `FUJILIT_WRITE_SLOTS=N`.
2. In My Camera, Backups, or through the load (the review sheet backs up first), make a backup. **Check:**
   - My Sims > Backups shows the new set as "From your X-E5, \<date\>".
   - Its library entries carry `model: "X-E5"` and the `serial` from step 1.3.
   - Slot N's entry has `raw` codes. Copy Slot N's `raw` into the run notes; it is the reference for step 5.

### 3. Write A (one slot)

1. Add the chosen sim to the Camera bag on **Slot N only**, and open the review. Check that the review names only Slot N and that the diff matches what you expect.
2. Press Load once. Do not touch the cable or the window while it runs. Closing is now held during a load: Alt+F4 and the taskbar's close are deferred, and a second close asks first.
3. Save the result sheet (screenshot), `GET /api/camera/diagnostics`, and the journal's `write-begin`, `set` and `write-end` lines.

### 4. Read-back checks (by hand, on the camera)

1. Unplug, or set the camera to USB CARD READER. Then open the camera menu and look at Slot N. **Compare each setting** with the sim:
   - film sim, grain (strength and size), CCE, FX Blue, WB mode, Kelvin, R/B shift, highlight, shadow, colour, sharpness, NR, clarity, DR, DRP, and the name.
2. **Compare with FujiLit's read-back** (`write-end.readBack` and the result sheet). Any field where the camera, the read-back and the sim disagree goes into the run notes with its raw code.
3. **Check:** the `set` lines appear in the order shown by `write-begin.plan`. Write down any response code other than 0x2001, and whether that field still read back correctly (`rejectedButMatching`).
4. Take one test photo on Slot N if convenient. This is optional.

### 5. Restore B and check

1. Plug back in (same mode, same order: mode, plug, power). Check that `GET /api/camera` shows the same `serial`.
2. Put Slot N back: from the result sheet's Undo or Put back, or from My Camera > Backups > Put back > Slot N. Confirm in the popover.
3. **Check:**
   - `restore-end.ok` is true.
   - `restore-end.readBack` equals the Slot N `raw` saved in step 2. Grain may read 6 or 7 for Off; both count as Off.
   - The `set` line for D195 wrote **1**, not 6, and the camera answered 0x2001.
4. On the camera menu, check that Slot N matches its pre-run state and that the camera shows the C slot from step 1.1.

### 6. Collect

The run folder should contain:
- the journal (`camera-*.jsonl`);
- the diagnostics JSON from steps 1.3, 3.3 and 5.3;
- screenshots of the review, the result sheet and the camera menu;
- the run notes, with every mismatch and any response code other than 0x2001.

Add a dated entry under "Runs" below, and update `docs/camera-support.md`: move grain Off = 1 and the write order from "sourced" to "verified" if they passed.

## Stop rules

Stop at once, and do not write again, if any of these happen:
- Step 1 shows a different model, a missing serial, a slot count other than 7, or any absent property.
- A write answers with an error code that does not read back correctly.
- The read-back differs from the camera menu.
- The camera ends on a different C slot.
- FujiLit reports a disconnect.

If FujiLit reports a disconnect, the error names the slot and the settings already changed (`written`). Plug back in and put Slot N back from the step-2 backup. Read-only mode (`FUJILIT_READONLY=1`) is always the safe way to restart.

## If the cable comes out mid-write

New this round:
- The service stops at the first failed call.
- It does not try to restore the selector on a dead link.
- It answers 503 with `disconnected: true`, the `slot`, the `stage`, and the settings the camera had already accepted.
- `GET /api/camera` reports `absent` at once.

The run does not test this on purpose: it is covered by the mock self-tests only.

## Runs

Each run here is also a row in `CameraModels.LoadedOn` (`xe5-studio\Camera\Models.cs`): that table, not `support`, makes `verified` true for that model and firmware. Add the row only after the run is written up below.

### 2026-12-01: X-E5 fw 1.12, Slot 6 (supervised, approved by the owner)
- Read-only check: C6 "Rainny Day" read correctly (grain raw 6 = Off).
- Backup set `backup-20261201-091916` (all 7 slots), then load of **Kodacolor VR 200** (fxw-95554) into C6: **ok**, no mismatches, nothing skipped. Verified on read-back: grain **Weak/Large written as 4**, WB **Kelvin 3000K +8R -8B** (WB -> Kelvin -> shift order works), half-step tones **H +1.5 S +2.5**, clarity -2, DR200, CC Strong, FX Blue Weak.
- Restore of Rainny Day from the backup: every visible setting matches. **Grain Off written as 1 reads back as 7** (Off, as sourced). One refusal: **D19C kelvin = 10000 rejected with 0x201C while WB is Auto**; the stored, inert Kelvin value stayed 3000. Fixed in RecipeCodec.Encode: raw D19C is no longer round-tripped unless WB is Kelvin.
- Result: grain codes (Off=1, Weak/Large=4) and the WB->Kelvin->shift write order are **verified on the X-E5**.
