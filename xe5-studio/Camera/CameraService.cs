using System.Runtime.InteropServices;
using XE5Studio.Codec;

namespace XE5Studio.Camera;

public sealed record CameraStatus(
    bool Connected, string? Model, string? Firmware, int? CurrentSlot, string? Error, bool Busy, bool Mock,
    [property: System.Text.Json.Serialization.JsonIgnore] string Kind = "absent")
{
    /// "ready" | "unsupported" (connected, but the body has no custom slots over USB) | "absent" | "wrongMode" | "inUse" | "busy".
    public string State => Busy ? "busy" : Connected ? (Support == "unsupported" ? "unsupported" : "ready") : Kind;
    /// Name to show ("X-T30 II"); the Model string itself for bodies not in the table.
    public string? DisplayName { get; init; }
    /// "X-Trans V", "GFX (X-Processor 4)", … (null for unknown bodies).
    public string? Generation { get; init; }
    /// Custom slots this body has (4, 6 or 7); 0 when it has none over USB.
    public int? SlotCount { get; init; }
    /// "rangefinder" | "slr" | "fixed-lens" | null (for the camera drawing).
    public string? BodyStyle { get; init; }
    public CapabilitiesView? Capabilities { get; init; }
    /// "confirmed" | "likely" | "experimental" | "unsupported".
    public string? Support { get; init; }
    /// FujiLit has loaded onto this model at this firmware before (CameraModels.LoadedOn). False: say so before a load.
    public bool Verified { get; init; }
    /// The body's serial number from GetDeviceInfo (null when the camera doesn't report one). Backups are stamped with it.
    public string? Serial { get; init; }
    /// True when FUJILIT_READONLY=1 (or XE5_READONLY=1): every write is refused.
    public bool ReadOnly { get; init; }
    /// FUJILIT_WRITE_SLOTS: the only slots that may be written this session (null = all).
    public IReadOnlyList<int>? WriteSlots { get; init; }

    public static CameraStatus Of(DeviceInfo info, CameraCaps caps, int? slot, bool mock) =>
        new CameraStatus(true, info.Model, info.Firmware, slot, caps.SlotsSupported ? null : caps.Message, false, mock)
        {
            DisplayName = caps.DisplayName, Generation = caps.Generation, SlotCount = caps.SlotCount, BodyStyle = caps.BodyStyle,
            Capabilities = caps.View(), Support = caps.Support, Verified = caps.Verified, Serial = string.IsNullOrWhiteSpace(info.Serial) ? null : info.Serial.Trim(),
        };
}

public sealed record SlotInfo(int Slot, string Name, Recipe Recipe, List<string> Unknown, List<string> Likely)
{
    /// Catalog sim id ("fxw-…") whose settings are identical to this slot (null when none).
    public string? MatchSimId { get; init; }
    /// When nothing matches exactly: the closest catalog sim (Catalog.NearestSim: simId, name, filmSim, photo, thumb, w, h,
    /// color, differs[], distance, sameFilmSim). Null when matchSimId is set.
    public object? Nearest { get; init; }
    /// Catalog id of the nearest sim (same as nearest.simId); null when matchSimId is set or nothing is close enough.
    public string? NearestSimId { get; init; }
    /// 0..1, how close the nearest sim is (1 = identical; 0.5 ≈ three tone steps apart). Null with NearestSimId.
    public double? NearestScore { get; init; }
}

public sealed record BagItem(int Slot, Recipe Recipe, string? Name, string? SimId);

public sealed record SlotLoadResult(
    int Slot, string? SimId, bool Ok, string? Name, Recipe? Written, List<Mismatch> Mismatches, List<SkippedField> Skipped,
    List<WriteFailure> Failures, string? Error)
{
    public List<string> Unchanged { get; init; } = [];
    public List<WriteFailure> RejectedButMatching { get; init; } = [];
    public List<SkippedField> Unsupported { get; init; } = [];
}

public sealed record LoadResult(bool Ok, string? BackupPath, List<SlotLoadResult> Results, int? RestoredTo, string? Error);

public sealed record SlotsResult(List<SlotInfo> Slots, int? RestoredTo)
{
    /// When the slots were read from the camera.
    public DateTimeOffset ReadAt { get; init; } = DateTimeOffset.Now;
    /// True when served from the last read (?cached=true) instead of the camera.
    public bool Cached { get; init; }
    public string? Model { get; init; }
    public string? DisplayName { get; init; }
    public int SlotCount { get; init; }
    /// Body serial and firmware at the time of the read (backups are stamped with them).
    public string? Serial { get; init; }
    public string? Firmware { get; init; }
}

public sealed record Mismatch(string Field, object? Expected, object? Actual);

/// A property the camera refused to set (SetDevicePropValue response other than 0x2001 OK).
public sealed record WriteFailure(string Field, string Prop, uint ResponseCode)
{
    public string ResponseCodeHex => $"0x{ResponseCode:X4}";
    public string ResponseName => Ptp.ResponseName(ResponseCode);
}

public sealed record WriteResult(
    bool Ok, uint ResponseCode, string ResponseCodeHex, Recipe? Written, List<Mismatch> Mismatches,
    List<SkippedField> Skipped, List<WriteFailure> Failures, int? RestoredTo, string? Error)
{
    /// Settings already at the target value, so not written (e.g. "kelvin", "D19C").
    public List<string> Unchanged { get; init; } = [];
    /// Refused by the camera but already reading back the intended value: not a failure.
    public List<WriteFailure> RejectedButMatching { get; init; } = [];
    /// Values this body can't take (not written), each with the reason ("The X-S20 doesn't have Smooth Skin Effect.").
    public List<SkippedField> Unsupported { get; init; } = [];
}

public sealed record RenameResult(bool Ok, string? Name, int? RestoredTo, string? Error);

/// Thrown when the camera is busy with another long operation.
public sealed class CameraBusyException(string message) : Exception(message);

/// Owns the camera transport and serializes every operation (whole operations, not single PTP calls),
/// so a slot read can never interleave with another slot read/write.
public sealed class CameraService : IDisposable
{
    readonly IPtpTransport _t;
    readonly SemaphoreSlim _gate = new(1, 1);
    readonly int _settleMs;
    CameraStatus _last;

    public const int MaxNameLength = 25;

    public CameraService(IPtpTransport transport, int? settleMs = null)
    {
        _t = transport;
        _settleMs = settleMs ?? (transport.IsMock ? 20 : 300);
        _last = new CameraStatus(false, null, null, null, transport.IsMock ? null : CameraMessages.NotFound, false, transport.IsMock);
    }

    public bool IsMock => _t.IsMock;

    // ---------------- write guards and diagnostics (docs/camera-test-plan.md) ----------------

    /// FUJILIT_READONLY=1 / XE5_READONLY=1: every write, restore, rename and load is refused before the camera is touched.
    public bool ReadOnly { get; init; } = CameraSafety.ReadOnlyFromEnv();
    /// FUJILIT_WRITE_SLOTS=4: only these slots may be written (null = all).
    public IReadOnlyList<int>? WriteSlots { get; init; } = CameraSafety.WriteSlotsFromEnv();

    DeviceInfo? _info;
    /// The connected body's DeviceInfo from the last probe (null before the first connection). Never touches the camera.
    public DeviceInfo? Device => _info;
    public JournalTransport? Journal => _t as JournalTransport;
    void Note(string ev, object? data = null) => Journal?.Note(ev, data);

    CameraStatus StatusOf(DeviceInfo info, CameraCaps caps, int? slot) =>
        CameraStatus.Of(info, caps, slot, _t.IsMock) with { ReadOnly = ReadOnly, WriteSlots = WriteSlots };

    void GuardWrite(string what, IEnumerable<int> slots)
    {
        if (ReadOnly)
        {
            Note("write-blocked", new { what, reason = "readOnly" });
            throw new CameraWriteBlockedException("FujiLit is in read-only mode (FUJILIT_READONLY=1), so nothing was written to the camera.");
        }
        if (WriteSlots is { } allowed && slots.FirstOrDefault(n => !allowed.Contains(n)) is int bad && bad != 0)
        {
            Note("write-blocked", new { what, slot = bad, allowed });
            throw new CameraWriteBlockedException(
                $"Only {string.Join(" and ", allowed.Select(n => "Slot " + n))} may be written in this session (FUJILIT_WRITE_SLOTS). Slot {bad} was not touched.");
        }
    }

    static string Norm(string? model) => new((model ?? "").Where(char.IsLetterOrDigit).Select(char.ToUpperInvariant).ToArray());
    static string Tail4(string s) => s.Length <= 4 ? s : s[^4..];

    /// Throws BodyMismatchException when the connected body isn't the one a backup came from.
    /// A different model is always refused (use the review instead); a different serial of the same model only without allowOtherBody.
    void CheckBody(BodyExpectation expect, bool allowOtherBody, CameraCaps caps)
    {
        var model = _info?.Model;
        var serial = string.IsNullOrWhiteSpace(_info?.Serial) ? null : _info!.Serial.Trim();
        if (!string.IsNullOrWhiteSpace(expect.Model) && Norm(expect.Model) != Norm(model))
        {
            Note("body-mismatch", new { code = "otherModel", expect.Model, cameraModel = model });
            throw new BodyMismatchException(
                $"This backup was made on an {expect.Model}, but the camera connected now is {(caps.DisplayName is { } d ? "an " + d : "a different camera")}. " +
                "Nothing was written. To use these settings on this camera, load them through the review instead.",
                "otherModel", expect, model, serial);
        }
        if (!allowOtherBody && !string.IsNullOrWhiteSpace(expect.Serial) && serial != null && !string.Equals(expect.Serial.Trim(), serial, StringComparison.OrdinalIgnoreCase))
        {
            Note("body-mismatch", new { code = "otherBody", expect.Serial, cameraSerial = serial });
            throw new BodyMismatchException(
                $"This backup came from a different {caps.DisplayName ?? model} (serial ending {Tail4(expect.Serial.Trim())}); the one connected ends {Tail4(serial)}. Nothing was written.",
                "otherBody", expect, model, serial);
        }
    }

    /// For GET /api/camera/diagnostics: what FujiLit knows about the body, the guards, and the camera journal. Never touches the camera.
    public object Diagnostics() => new
    {
        mock = _t.IsMock,
        readOnly = ReadOnly,
        writeSlots = WriteSlots,
        device = _info == null ? null : new
        {
            model = _info.Model, firmware = _info.Firmware, manufacturer = _info.Manufacturer, serial = _info.Serial,
            advertised = _info.AdvertisedProps?.Count,
            advertisesSlotBlock = _info.AdvertisedProps?.Count(p => p >= Ptp.PropSlot && p <= 0xD1A5),
        },
        caps = _caps == null ? null : new
        {
            _caps.Model, _caps.DisplayName, _caps.Generation, _caps.Support, _caps.SlotCount, _caps.Known,
            absent = _caps.AbsentProps.Order().Select(RecipeCodec.Key).ToList(),
        },
        status = _last,
        journal = Journal == null ? null : new { path = Journal.FilePath, recent = Journal.Tail.TakeLast(60).ToList() },
    };

    // ---------------- last read (GET /api/camera/slots?cached=true) ----------------

    SlotsResult? _lastSlots;
    static readonly System.Text.Json.JsonSerializerOptions CacheJson = new(System.Text.Json.JsonSerializerDefaults.Web);

    /// Where the last slot read is kept so it survives restarts (separate file for --mock).
    public string CachePath { get; init; } = Path.Combine(
        DefaultCacheDir ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "FujiLit"), "last-slots.json");

    /// Test hook: where CameraService instances keep last-slots.json by default.
    public static string? DefaultCacheDir { get; set; }

    string EffectiveCachePath => _t.IsMock ? Path.ChangeExtension(CachePath, ".mock.json") : CachePath;

    void SaveCache(SlotsResult r)
    {
        _lastSlots = r;
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(EffectiveCachePath)!);
            var tmp = EffectiveCachePath + ".tmp";
            File.WriteAllText(tmp, System.Text.Json.JsonSerializer.Serialize(r, CacheJson));
            File.Move(tmp, EffectiveCachePath, overwrite: true);
        }
        catch { }
    }

    /// The last slots read from the camera (memory, else the file), marked cached; null if never read.
    public SlotsResult? CachedSlots()
    {
        if (_lastSlots == null)
        {
            try
            {
                if (File.Exists(EffectiveCachePath))
                    _lastSlots = System.Text.Json.JsonSerializer.Deserialize<SlotsResult>(File.ReadAllText(EffectiveCachePath), CacheJson);
            }
            catch { }
        }
        if (_lastSlots == null) return null;
        // Files written before slotCount existed: the number of slots read is the count.
        return _lastSlots with { Cached = true, SlotCount = _lastSlots.SlotCount > 0 ? _lastSlots.SlotCount : _lastSlots.Slots.Count };
    }

    // ---------------- status ----------------

    /// Fast status. Answers from cache while a long operation holds the camera; otherwise probes with a short timeout.
    public async Task<CameraStatus> GetStatusAsync() => (await GetStatusCoreAsync()) with { ReadOnly = ReadOnly, WriteSlots = WriteSlots };

    async Task<CameraStatus> GetStatusCoreAsync()
    {
        if (!_gate.Wait(0)) return _last with { Busy = true };
        var probe = Task.Run(() =>
        {
            try { return _last = Probe(); }
            finally { _gate.Release(); }
        });
        var done = await Task.WhenAny(probe, Task.Delay(3000));
        if (done == probe) return await probe;
        return _last with { Busy = true, Error = _last.Error ?? "The camera is not responding. Check that it is on and in USB RAW CONV./BACKUP RESTORE mode." };
    }

    CameraStatus Probe()
    {
        for (int attempt = 0; attempt < 2; attempt++)
        {
            try
            {
                var info = _t.EnsureConnected();
                _info = info;
                var caps = EnsureCaps(info);
                int? slot = caps.SlotsSupported ? ReadSlot() : null;
                return StatusOf(info, caps, slot);
            }
            catch (CameraUnavailableException e)
            {
                _capsKey = null; // unplugged: re-probe on the next connection (keep _caps for /api/codec)
                return new CameraStatus(false, null, null, null, e.Message, false, _t.IsMock, e.State);
            }
            catch (Exception e) when (e is COMException or PtpResponseException or InvalidDataException)
            {
                ResetTransport(); // stale handle (camera power-cycled / re-plugged): reopen once
                if (attempt == 1) return new CameraStatus(false, null, null, null, CameraMessages.Lost, false, _t.IsMock);
            }
        }
        return new CameraStatus(false, null, null, null, CameraMessages.Lost, false, _t.IsMock);
    }

    // ---------------- capabilities (table ∩ probe, once per connection) ----------------

    CameraCaps? _caps;
    string? _capsKey;

    /// Capabilities of the connected body from the last probe (null before the first connection). Never touches the camera.
    public CameraCaps? Caps => _caps;

    void ResetTransport()
    {
        _t.Reset();
        _caps = null;
        _capsKey = null;
    }

    static bool NotOnThisBody(PtpResponseException e) => e.Code is 0x200A or 0x2002;

    /// Probe the slot block once per connection (read-only except, for bodies not in the table, stepping the slot selector to
    /// count slots and putting it back). Never calls GetDevicePropDesc and ignores DevicePropertiesSupported.
    CameraCaps EnsureCaps(DeviceInfo info)
    {
        var key = $"{info.Model}|{info.Firmware}|{info.Serial}";
        if (_caps != null && _capsKey == key) return _caps;

        var spec = CameraModels.Find(info.Model);
        ProbeResult probe;
        if (spec is { DirectBlock: false })
            probe = new ProbeResult(false, new HashSet<ushort>());
        else
        {
            bool block = true;
            for (int attempt = 0; ; attempt++)
            {
                try { _t.GetProp(Ptp.PropSlot); break; }
                catch (PtpResponseException e) when (NotOnThisBody(e))
                {
                    if (attempt == 0) { Thread.Sleep(_settleMs); continue; }
                    // A confirmed body (e.g. the X-E5) failing twice is a connection problem, not a verdict. For likely /
                    // experimental bodies (X-T4, X-Pro3) and unknown ones, the probe decides.
                    if (spec?.Support == "confirmed") throw;
                    block = false;
                    break;
                }
            }
            var absent = new HashSet<ushort>();
            int? count = null;
            if (block)
            {
                foreach (var p in new[] { Ptp.PropName }.Concat(RecipeCodec.SlotProps))
                {
                    if (!PropAnswers(p)) absent.Add(p);
                }
                // The selector answers but no slot setting does: nothing to edit.
                if (RecipeCodec.RecipeProps.All(absent.Contains))
                {
                    if (spec?.Support == "confirmed") throw new PtpResponseException(Ptp.OpGetDevicePropValue, 0xD192, 0x200A);
                    block = false;
                }
                else if (spec == null) count = CountSlots();
            }
            probe = new ProbeResult(block, absent, count);
        }

        _caps = CameraModels.Resolve(info.Model, info.Firmware, probe);
        _capsKey = key;
        var adv = info.AdvertisedProps;
        Console.Error.WriteLine($"Camera: {(string.IsNullOrEmpty(info.Model) ? "(no model string)" : info.Model)} fw {info.Firmware}: " +
            $"{(_caps.Known ? "in the model table" : "not in the model table, probe only")}, support {_caps.Support}, {_caps.SlotCount} slot(s)" +
            (probe.Absent.Count > 0 ? $", absent {string.Join(" ", probe.Absent.Order().Select(RecipeCodec.Key))}" : "") +
            $", advertises {(adv == null ? "?" : adv.Count(p => p >= Ptp.PropSlot && p <= 0xD1A5).ToString())} of the D18C–D1A5 block (ignored).");
        Note("probe", new
        {
            model = info.Model, firmware = info.Firmware, manufacturer = info.Manufacturer, serial = info.Serial,
            known = _caps.Known, support = _caps.Support, slotCount = _caps.SlotCount, block = probe.SlotBlock,
            absent = probe.Absent.Order().Select(RecipeCodec.Key).ToList(),
            advertised = adv?.Count, advertisedBlock = adv?.Count(p => p >= Ptp.PropSlot && p <= 0xD1A5),
            readOnly = ReadOnly, writeSlots = WriteSlots,
        });
        return _caps;
    }

    /// One read of a property, retried once; false only when the camera says the property doesn't exist here.
    bool PropAnswers(ushort p)
    {
        for (int attempt = 0; ; attempt++)
        {
            try { _t.GetProp(p); return true; }
            catch (PtpResponseException e) when (NotOnThisBody(e)) { if (attempt >= 1) return false; }
            catch (InvalidDataException) { return true; }
        }
    }

    /// Unknown bodies: select C1, C2, … until the camera refuses or the selector doesn't move, then restore the original slot.
    int CountSlots()
    {
        int orig = ReadSlot();
        int count = 0;
        try
        {
            for (int n = 1; n <= 7; n++)
            {
                if (_t.SetProp(Ptp.PropSlot, Ptp.U16(n)) != Ptp.RespOk) break;
                Thread.Sleep(_settleMs);
                if (ReadSlot() != n) break;
                count = n;
            }
        }
        finally
        {
            try { _t.SetProp(Ptp.PropSlot, Ptp.U16(orig)); Thread.Sleep(_settleMs); } catch (PtpResponseException) { }
        }
        return count;
    }

    CameraCaps RequireSlots()
    {
        var caps = _caps ?? throw new CameraUnavailableException(CameraMessages.Lost);
        if (!caps.SlotsSupported) throw new CameraUnavailableException(caps.Message ?? CameraModels.NoSlotsMessage, "unsupported");
        return caps;
    }

    static void CheckSlot(CameraCaps caps, int n)
    {
        if (n < 1 || n > caps.SlotCount)
            throw new ArgumentException($"The {caps.DisplayName} has {caps.SlotCount} custom slots (C1–C{caps.SlotCount}), so C{n} doesn't exist.");
    }

    // ---------------- exclusive operation helper ----------------

    async Task<T> RunExclusive<T>(Func<T> work)
    {
        if (!await _gate.WaitAsync(TimeSpan.FromSeconds(60)))
            throw new CameraBusyException("The camera is busy with another operation. Try again in a moment.");
        try
        {
            return await Task.Run(() =>
            {
                Connect();
                try { return work(); }
                catch (Exception e) when (CameraSafety.IsConnectionLoss(e))
                {
                    // Lost after a good connect: unplug, power off or a dropped link. Forget the session so the next call
                    // re-probes, and make /api/camera say "absent" at once instead of answering from a stale status.
                    ResetTransport();
                    _last = new CameraStatus(false, null, null, null, CameraMessages.Lost, false, _t.IsMock);
                    Note("disconnected", new { error = e.GetType().Name + ": " + e.Message });
                    if (e is CameraUnavailableException) throw;
                    throw new CameraUnavailableException(CameraMessages.Lost);
                }
            });
        }
        finally { _gate.Release(); }
    }

    /// Connect and verify the session with a cheap read; reopen once if the handle is stale.
    void Connect()
    {
        for (int attempt = 0; ; attempt++)
        {
            try
            {
                var info = _t.EnsureConnected();
                _info = info;
                var caps = EnsureCaps(info);
                int? slot = caps.SlotsSupported ? ReadSlot() : null;
                _last = StatusOf(info, caps, slot);
                return;
            }
            catch (CameraUnavailableException e)
            {
                _capsKey = null;
                _last = new CameraStatus(false, null, null, null, e.Message, false, _t.IsMock, e.State);
                throw;
            }
            catch (Exception e) when (e is COMException or PtpResponseException or InvalidDataException)
            {
                ResetTransport();
                if (attempt >= 1)
                {
                    _last = new CameraStatus(false, null, null, null, CameraMessages.Lost, false, _t.IsMock);
                    throw new CameraUnavailableException(CameraMessages.Lost);
                }
            }
        }
    }

    int ReadSlot() => Ptp.ToInt16(_t.GetProp(Ptp.PropSlot));

    void SelectSlot(int n)
    {
        var resp = _t.SetProp(Ptp.PropSlot, Ptp.U16(n));
        if (resp != Ptp.RespOk) throw new PtpResponseException(Ptp.OpSetDevicePropValue, Ptp.PropSlot, resp);
        Thread.Sleep(_settleMs);
        int now = ReadSlot();
        if (now != n)
        {
            Thread.Sleep(_settleMs);
            now = ReadSlot();
            if (now != n) throw new InvalidOperationException($"The camera did not switch to C{n} (it reports C{now}).");
        }
        _last = _last with { CurrentSlot = n };
    }

    /// Restore the original slot; never throws. Returns the slot read back afterwards (null if unknown).
    int? Restore(int orig, List<string> errors)
    {
        try
        {
            var resp = _t.SetProp(Ptp.PropSlot, Ptp.U16(orig));
            if (resp != Ptp.RespOk) errors.Add($"Restoring C{orig} was rejected by the camera (0x{resp:X4}).");
            Thread.Sleep(_settleMs);
            int now = ReadSlot();
            if (now != orig) errors.Add($"Tried to restore C{orig} but the camera reports C{now}.");
            _last = _last with { CurrentSlot = now };
            return now;
        }
        catch (Exception e)
        {
            errors.Add($"Could not restore the original slot C{orig}: {e.Message}");
            return null;
        }
    }

    /// Read the selected slot's name and every property this body has (absent ones are skipped, never read).
    (Dictionary<ushort, short> raw, string name) ReadCurrentSlotValues(CameraCaps caps)
    {
        string name = caps.AbsentProps.Contains(Ptp.PropName) ? "" : Ptp.DecodeString(_t.GetProp(Ptp.PropName));
        var raw = new Dictionary<ushort, short>();
        foreach (var p in RecipeCodec.SlotProps)
            if (!caps.AbsentProps.Contains(p)) raw[p] = Ptp.ToInt16(_t.GetProp(p));
        return (raw, name);
    }

    /// Decode a slot; settings this body doesn't have are not "unknown" (the UI greys them out from the capabilities instead).
    static DecodedSlot DecodeFor(CameraCaps caps, Dictionary<ushort, short> raw, string name, int slot)
    {
        var d = RecipeCodec.Decode(raw, name, slot);
        return d with { Unknown = d.Unknown.Where(caps.Settings.Contains).ToList() };
    }

    // ---------------- read all slots ----------------

    public Task<SlotsResult> ReadSlotsAsync() => RunExclusive(() =>
    {
        var caps = RequireSlots();
        int orig = ReadSlot();
        var slots = new List<SlotInfo>();
        var errors = new List<string>();
        int? restored = null;
        Exception? failure = null;
        try
        {
            for (int s = 1; s <= caps.SlotCount; s++)
            {
                SelectSlot(s);
                var (raw, name) = ReadCurrentSlotValues(caps);
                var d = DecodeFor(caps, raw, name, s);
                slots.Add(new SlotInfo(s, name, d.Recipe, d.Unknown, d.Likely));
            }
        }
        catch (Exception e) { failure = e; }
        finally { restored = Restore(orig, errors); }

        if (failure != null)
        {
            var msg = failure.Message + (errors.Count > 0 ? " " + string.Join(" ", errors) : "");
            if (CameraSafety.IsConnectionLoss(failure)) throw new CameraUnavailableException(CameraMessages.Lost);
            throw new InvalidOperationException(msg, failure);
        }
        if (errors.Count > 0) throw new InvalidOperationException(string.Join(" ", errors));
        var result = new SlotsResult(slots, restored)
        {
            ReadAt = DateTimeOffset.Now, Model = _last.Model, DisplayName = caps.DisplayName, SlotCount = caps.SlotCount,
            Serial = string.IsNullOrWhiteSpace(_info?.Serial) ? null : _info!.Serial.Trim(), Firmware = _info?.Firmware,
        };
        SaveCache(result);
        return result;
    });

    // ---------------- write ----------------

    public static string? ValidateName(string? name)
    {
        if (name == null) return null;
        if (name.Length > MaxNameLength) return $"The slot name can be at most {MaxNameLength} characters.";
        if (name.Any(char.IsControl)) return "The slot name contains invalid characters.";
        return null;
    }

    /// Write one slot. With `expect` (a restore from a backup), the connected body must match the backup's stamp: see CheckBody.
    public Task<WriteResult> WriteSlotAsync(int n, Recipe recipe, string? name, BodyExpectation? expect = null, bool allowOtherBody = false)
    {
        if (n < 1 || n > 7) throw new ArgumentOutOfRangeException(nameof(n), "Slot must be 1..7.");
        if (ValidateName(name) is string err) throw new ArgumentException(err);
        GuardWrite(expect != null ? "restore" : "write", [n]);

        return RunExclusive(() =>
        {
            var caps = RequireSlots();
            CheckSlot(caps, n);
            if (expect != null) CheckBody(expect, allowOtherBody, caps);
            if (name != null && caps.AbsentProps.Contains(Ptp.PropName)) name = null;
            var plan = caps.Filter(RecipeCodec.Encode(recipe));
            int orig = ReadSlot();
            var errors = new List<string>();
            var st = new SlotWriteState();
            int? restored = null;
            string stage = "select";
            Exception? lost = null;
            Note(expect != null ? "restore-begin" : "write-begin", new
            {
                slot = n, originalSlot = orig, name, model = _info?.Model, serial = _info?.Serial, firmware = _info?.Firmware,
                plan = plan.Writes.Select(w => new { w.Field, prop = RecipeCodec.Key(w.Prop), w.Value }).ToList(),
                skipped = plan.Skipped.Select(s => s.Field).ToList(), unsupported = plan.Unsupported.Select(s => s.Field).ToList(),
            });
            try
            {
                SelectSlot(n);
                stage = "write";
                WriteSelected(plan, name, st);
                Thread.Sleep(_settleMs);
                stage = "verify";
                VerifySelected(caps, n, plan, name, st);
            }
            catch (Exception e) when (CameraSafety.IsConnectionLoss(e)) { lost = e; }
            catch (Exception e) { errors.Add(e.Message); }
            finally { if (lost == null) restored = Restore(orig, errors); }

            if (lost != null) throw Disconnected(n, stage, st.Accepted, [], null);

            errors.InsertRange(0, st.Problems());
            bool ok = errors.Count == 0;
            uint code = st.FirstBad != 0 ? st.FirstBad : Ptp.RespOk;
            Note(expect != null ? "restore-end" : "write-end", new
            {
                slot = n, ok, restoredTo = restored, accepted = st.Accepted, unchanged = st.Unchanged,
                failures = st.Failures.Select(f => new { f.Field, f.Prop, code = f.ResponseCodeHex }).ToList(),
                rejectedButMatching = st.RejectedButMatching.Select(f => f.Field).ToList(),
                mismatches = st.Mismatches, readBack = st.Written?.Raw, error = ok ? null : string.Join(" ", errors),
            });
            return new WriteResult(ok, code, $"0x{code:X4}", st.Written, st.Mismatches, plan.Skipped, st.Failures, restored,
                ok ? null : string.Join(" ", errors))
            { Unchanged = st.Unchanged, RejectedButMatching = st.RejectedButMatching, Unsupported = plan.Unsupported };
        });
    }

    /// Build the "camera went away" error for a write or load, and journal it.
    CameraDisconnectedException Disconnected(int? slot, string stage, IReadOnlyList<string> accepted, IReadOnlyList<int> slotsDone, string? backupPath)
    {
        string s = slot is int n ? $"Slot {n}" : "the camera";
        string msg = stage switch
        {
            "select" or "connect" => $"The camera was disconnected before anything was written to {s}. Nothing on it changed.",
            "backup" => "The camera was disconnected while FujiLit was backing up your slots. Nothing was written.",
            "write" when accepted.Count == 0 => $"The camera was disconnected while writing {s}, before any setting changed.",
            "write" => $"The camera was disconnected while writing {s}. {accepted.Count} setting{(accepted.Count == 1 ? " had" : "s had")} already changed, " +
                       $"so {s} may be half-written. Plug the camera back in and put {s} back from the backup.",
            "verify" => $"The camera was disconnected after {s} was written, before FujiLit could read it back. Plug it back in and check {s}.",
            _ => $"The camera was disconnected while working on {s}.",
        };
        if (slotsDone.Count > 0) msg += $" Already loaded before that: {string.Join(", ", slotsDone.Select(x => "Slot " + x))}.";
        if (backupPath != null) msg += " Your slots were backed up before the load.";
        Note("disconnected-mid-write", new { slot, stage, accepted, slotsDone, backupPath });
        return new CameraDisconnectedException(msg, slot, stage, accepted, slotsDone) { BackupPath = backupPath };
    }

    sealed class SlotWriteState
    {
        public List<WriteFailure> Failures { get; } = [];
        public List<Mismatch> Mismatches { get; } = [];
        public Recipe? Written { get; set; }
        public uint FirstBad { get; set; }
        public List<string> Unchanged { get; } = [];
        public List<WriteFailure> RejectedButMatching { get; } = [];
        /// Fields the camera answered 0x2001 to (in write order): what may have changed if the link drops mid-write.
        public List<string> Accepted { get; } = [];
        public IEnumerable<string> Problems()
        {
            if (Failures.Count > 0) yield return $"The camera rejected {Failures.Count} setting(s).";
            if (Mismatches.Count > 0) yield return $"{Mismatches.Count} setting(s) read back differently than written.";
        }
    }

    /// SetDevicePropValue for every planned property (+ name) on the currently selected slot.
    /// Properties already at the target value are not written (this X-E5 refuses some writes of an unchanged value).
    void WriteSelected(EncodePlan plan, string? name, SlotWriteState st)
    {
        foreach (var w in plan.Writes)
        {
            short? current = null;
            try { current = Ptp.ToInt16(_t.GetProp(w.Prop)); } catch (Exception e) when (e is PtpResponseException or InvalidDataException) { }
            if (current is short c && w.Accepts(c)) { st.Unchanged.Add(w.Field); continue; }
            var resp = _t.SetProp(w.Prop, Ptp.U16(w.Value));
            if (resp == Ptp.RespOk) st.Accepted.Add(w.Field);
            else
            {
                var fail = new WriteFailure(w.Field, RecipeCodec.Key(w.Prop), resp);
                Console.Error.WriteLine($"Camera refused {fail.Prop} ({fail.Field}) = {w.Value} (was {current?.ToString() ?? "?"}): {fail.ResponseCodeHex} {fail.ResponseName}");
                st.Failures.Add(fail);
                if (st.FirstBad == 0) st.FirstBad = resp;
            }
        }
        if (name != null)
        {
            string? currentName = null;
            try { currentName = Ptp.DecodeString(_t.GetProp(Ptp.PropName)); } catch (PtpResponseException) { }
            if (currentName == name) { st.Unchanged.Add("name"); return; }
            var resp = _t.SetProp(Ptp.PropName, Ptp.EncodeString(name));
            if (resp == Ptp.RespOk) st.Accepted.Add("name");
            else
            {
                var fail = new WriteFailure("name", RecipeCodec.Key(Ptp.PropName), resp);
                Console.Error.WriteLine($"Camera refused the slot name: {fail.ResponseCodeHex} {fail.ResponseName}");
                st.Failures.Add(fail);
                if (st.FirstBad == 0) st.FirstBad = resp;
            }
        }
    }

    /// Read the selected slot back and record differences from the plan. A refused property that nevertheless reads back
    /// the intended value is moved from Failures to RejectedButMatching (success).
    void VerifySelected(CameraCaps caps, int n, EncodePlan plan, string? name, SlotWriteState st)
    {
        var (actualRaw, actualName) = ReadCurrentSlotValues(caps);
        var actual = RecipeCodec.Decode(actualRaw, actualName, n).Recipe;
        st.Written = actual;

        var expectedRaw = new Dictionary<ushort, short>(actualRaw);
        foreach (var w in plan.Writes) expectedRaw[w.Prop] = w.Value;
        var expected = RecipeCodec.Decode(expectedRaw, name ?? actualName, n).Recipe;

        foreach (var w in plan.Writes)
        {
            if (actualRaw.TryGetValue(w.Prop, out var a) && w.Accepts(a)) continue;
            foreach (var f in w.Field.Split('/'))
            {
                var ev = RecipeCodec.Get(expected, f);
                var av = RecipeCodec.Get(actual, f);
                st.Mismatches.Add(new Mismatch(f, ev ?? $"raw {w.Value}", av ?? $"raw {(actualRaw.TryGetValue(w.Prop, out var x) ? x : (short)0)}"));
            }
        }
        if (name != null && actualName != name) st.Mismatches.Add(new Mismatch("name", name, actualName));

        foreach (var fail in st.Failures.ToList())
        {
            bool matches = fail.Prop == RecipeCodec.Key(Ptp.PropName)
                ? name != null && actualName == name
                : plan.Writes.FirstOrDefault(w => RecipeCodec.Key(w.Prop) == fail.Prop) is { } pw && actualRaw.TryGetValue(pw.Prop, out var v) && pw.Accepts(v);
            if (matches) { st.Failures.Remove(fail); st.RejectedButMatching.Add(fail); }
        }
        if (st.Failures.Count == 0) st.FirstBad = 0;
        else st.FirstBad = st.Failures[0].ResponseCode;
    }
    // ---------------- camera bag (batch write) ----------------

    /// Where slot backups go before a batch write. Default %APPDATA%\FujiLit\backups.
    public string BackupDir { get; init; } =
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "FujiLit", "backups");

    /// Back up all 7 slots to a JSON file, write each item's recipe/name to its slot, read every written slot back,
    /// then restore the originally selected slot. Nothing is written if the backup fails.
    public Task<LoadResult> LoadBagAsync(IReadOnlyList<BagItem> items)
    {
        if (items.Count == 0) throw new ArgumentException("The camera bag is empty.");
        if (items.Count > 7) throw new ArgumentException("At most 7 slots can be loaded.");
        foreach (var it in items)
        {
            if (it.Slot < 1 || it.Slot > 7) throw new ArgumentException("Slot must be between 1 and 7.");
            if (ValidateName(it.Name) is string err) throw new ArgumentException($"C{it.Slot}: {err}");
        }
        if (items.Select(i => i.Slot).Distinct().Count() != items.Count) throw new ArgumentException("Each slot can only be loaded once.");
        GuardWrite("load", items.Select(i => i.Slot));

        return RunExclusive(() =>
        {
            var caps = RequireSlots();
            foreach (var it in items) CheckSlot(caps, it.Slot);
            bool names = !caps.AbsentProps.Contains(Ptp.PropName);
            var plans = items.Select(i => (item: names ? i : i with { Name = null }, plan: caps.Filter(RecipeCodec.Encode(i.Recipe))))
                .OrderBy(x => x.item.Slot).ToList();
            int orig = ReadSlot();
            var errors = new List<string>();
            var states = plans.ToDictionary(p => p.item.Slot, _ => new SlotWriteState());
            var slotErrors = plans.ToDictionary(p => p.item.Slot, _ => new List<string>());
            string? backupPath = null;
            int? restored = null;
            bool backedUp = false;
            string stage = "backup";
            int? atSlot = null;
            var slotsDone = new List<int>();
            Exception? lost = null;
            Note("load-begin", new { slots = plans.Select(p => p.item.Slot).ToList(), originalSlot = orig, model = _info?.Model, serial = _info?.Serial });
            try
            {
                // 1. Backup (aborts the whole load on failure).
                var backup = new List<object>();
                for (int s = 1; s <= caps.SlotCount; s++)
                {
                    SelectSlot(s);
                    var (raw, nm) = ReadCurrentSlotValues(caps);
                    var d = DecodeFor(caps, raw, nm, s);
                    backup.Add(new { slot = s, name = nm, recipe = d.Recipe, unknown = d.Unknown });
                }
                Directory.CreateDirectory(BackupDir);
                backupPath = Path.Combine(BackupDir, DateTime.Now.ToString("yyyyMMdd-HHmmss-fff") + ".json");
                var info = _t.EnsureConnected();
                var json = System.Text.Json.JsonSerializer.Serialize(new
                {
                    takenAt = DateTimeOffset.Now, model = info.Model, displayName = caps.DisplayName, firmware = info.Firmware,
                    serial = string.IsNullOrWhiteSpace(info.Serial) ? null : info.Serial.Trim(), slotCount = caps.SlotCount, originalSlot = orig, slots = backup,
                }, new System.Text.Json.JsonSerializerOptions { WriteIndented = true, PropertyNamingPolicy = System.Text.Json.JsonNamingPolicy.CamelCase });
                var tmp = backupPath + ".tmp";
                File.WriteAllText(tmp, json);
                File.Move(tmp, backupPath);
                backedUp = true;
                Note("load-backup", new { path = backupPath });

                // 2. Write each slot.
                foreach (var (item, plan) in plans)
                {
                    atSlot = item.Slot; stage = "select";
                    try { SelectSlot(item.Slot); stage = "write"; WriteSelected(plan, item.Name, states[item.Slot]); slotsDone.Add(item.Slot); }
                    catch (Exception e) when (!CameraSafety.IsConnectionLoss(e)) { slotErrors[item.Slot].Add(e.Message); }
                }
                Thread.Sleep(_settleMs);

                // 3. Read them all back.
                foreach (var (item, plan) in plans)
                {
                    atSlot = item.Slot; stage = "verify";
                    try { SelectSlot(item.Slot); VerifySelected(caps, item.Slot, plan, item.Name, states[item.Slot]); }
                    catch (Exception e) when (!CameraSafety.IsConnectionLoss(e)) { slotErrors[item.Slot].Add(e.Message); }
                }
            }
            catch (Exception e) when (CameraSafety.IsConnectionLoss(e)) { lost = e; }
            catch (Exception e)
            {
                errors.Add(backedUp ? e.Message : "Backup failed, nothing was written: " + e.Message);
            }
            finally { if (lost == null) restored = Restore(orig, errors); }

            if (lost != null)
            {
                var accepted = atSlot is int a && states.TryGetValue(a, out var sst) ? sst.Accepted : [];
                throw Disconnected(atSlot, stage == "backup" ? "backup" : stage, accepted,
                    stage == "verify" ? plans.Select(p => p.item.Slot).ToList() : slotsDone, backupPath);
            }

            var results = plans.Select(p =>
            {
                var st = states[p.item.Slot];
                var errs = st.Problems().Concat(slotErrors[p.item.Slot]).ToList();
                bool attempted = backedUp;
                bool ok = attempted && errs.Count == 0 && st.Written != null;
                return new SlotLoadResult(p.item.Slot, p.item.SimId, ok, p.item.Name, st.Written, st.Mismatches, p.plan.Skipped, st.Failures,
                    !attempted ? "Not written." : errs.Count == 0 ? null : string.Join(" ", errs))
                { Unchanged = st.Unchanged, RejectedButMatching = st.RejectedButMatching, Unsupported = p.plan.Unsupported };
            }).ToList();
            bool allOk = errors.Count == 0 && results.All(r => r.Ok);
            Note("load-end", new { ok = allOk, restoredTo = restored, results = results.Select(r => new { r.Slot, r.Ok, r.Mismatches, r.Error }).ToList(), errors });
            return new LoadResult(allOk, backupPath, results, restored,
                allOk ? null : string.Join(" ", errors.Concat(results.Where(r => !r.Ok).Select(r => $"C{r.Slot}: {r.Error}"))));
        });
    }

    public Task<RenameResult> RenameSlotAsync(int n, string name)
    {
        if (n < 1 || n > 7) throw new ArgumentOutOfRangeException(nameof(n), "Slot must be 1..7.");
        if (ValidateName(name) is string err) throw new ArgumentException(err);
        GuardWrite("rename", [n]);
        return RunExclusive(() =>
        {
            var caps = RequireSlots();
            CheckSlot(caps, n);
            if (caps.AbsentProps.Contains(Ptp.PropName)) throw new ArgumentException($"The {caps.DisplayName} doesn't take slot names over USB.");
            int orig = ReadSlot();
            var errors = new List<string>();
            string? readBack = null;
            int? restored = null;
            string stage = "select";
            Exception? lost = null;
            try
            {
                SelectSlot(n);
                stage = "write";
                var resp = _t.SetProp(Ptp.PropName, Ptp.EncodeString(name));
                if (resp != Ptp.RespOk) errors.Add($"The camera rejected the new name (0x{resp:X4}).");
                Thread.Sleep(_settleMs);
                stage = "verify";
                readBack = Ptp.DecodeString(_t.GetProp(Ptp.PropName));
                if (readBack != name) errors.Add($"The camera now reports the name \"{readBack}\".");
            }
            catch (Exception e) when (CameraSafety.IsConnectionLoss(e)) { lost = e; }
            catch (Exception e) { errors.Add(e.Message); }
            finally { if (lost == null) restored = Restore(orig, errors); }
            if (lost != null) throw Disconnected(n, stage, stage == "verify" ? ["name"] : [], [], null);
            Note("rename", new { slot = n, name, readBack, ok = errors.Count == 0 });
            return new RenameResult(errors.Count == 0, readBack, restored, errors.Count == 0 ? null : string.Join(" ", errors));
        });
    }

    public void Dispose() => _t.Dispose();
}
