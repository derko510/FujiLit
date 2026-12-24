using System.Globalization;
using System.Text.Json.Serialization;
using XE5Studio.Codec;

namespace XE5Studio.Camera;

/// How Reala Ace (film sim 0x14) is available on a body (docs/camera-support.md §3 "Missing settings by generation").
public enum RealaAce { Unknown, Builtin, Firmware, None }

/// One row of the capability table. Source for every value: docs/camera-support.md (§3 model table, "Missing settings by
/// generation", §4). Values marked "inferred" there are permissive here: when unsure, allow and let the read-back decide.
public sealed record ModelSpec(
    string Name, string Generation, string BodyStyle, int Slots, string Support, bool DirectBlock = true,
    double ToneStep = 0.5, bool SmoothSkin = true, bool? Nostalgic = true, RealaAce Reala = RealaAce.Unknown, string? RealaMinFw = null,
    bool? WbAutoPriority = true, bool FxBlue = true, bool Clarity = true, bool Drp = true, bool Cce = true, int MonoAxes = 2,
    string? MonoMgMinFw = null, bool GrainSize = true, bool FilmSimDial = false);

/// The probe of one connection: which D18x codes answer GetDevicePropValue.
public sealed record ProbeResult(bool SlotBlock, IReadOnlySet<ushort> Absent, int? SlotCount = null);

public sealed record Unavailable(string Field, string? Value, string Reason);

/// What /api/camera shows under "capabilities".
public sealed record CapabilitiesView(
    List<string> Settings, List<string> FilmSims, List<string> WbModes, double ToneStep, bool FilmSimDial, List<Unavailable> Unavailable);

/// Effective capabilities of the connected body = capability table ∩ live probe (unknown models: probe only).
public sealed class CameraCaps
{
    public required string Model { get; init; }
    public string? Firmware { get; init; }
    public required string DisplayName { get; init; }
    public string? Generation { get; init; }
    /// "rangefinder" (flat top: X-E, X-Pro, X-M), "slr" (centre viewfinder hump: X-T, X-H, X-S, most GFX),
    /// "fixed-lens" (X100 series, GFX100RF), or null (unknown model).
    public string? BodyStyle { get; init; }
    /// "confirmed" | "likely" | "experimental" | "unsupported".
    public required string Support { get; init; }
    public bool Known { get; init; }
    /// FujiLit has loaded onto this model at this firmware (CameraModels.LoadedOn). False for every other body, whatever
    /// its `Support`: the UI says so before the load, not after.
    public bool Verified { get; init; }
    /// Firmware versions of this model FujiLit has loaded onto ("1.12"); empty when never.
    public List<string> VerifiedOn { get; init; } = [];
    public bool SlotsSupported { get; init; }
    public int SlotCount { get; init; }
    public string? Message { get; init; }
    public List<string> Settings { get; init; } = [];
    public List<string> FilmSims { get; init; } = [];
    public List<string> WbModes { get; init; } = [];
    public double ToneStep { get; init; } = 0.5;
    public bool FilmSimDial { get; init; }
    public List<Unavailable> Unavailable { get; init; } = [];
    [JsonIgnore] public IReadOnlySet<ushort> AbsentProps { get; init; } = new HashSet<ushort>();

    public CapabilitiesView View() => new(Settings, FilmSims, WbModes, ToneStep, FilmSimDial, Unavailable);

    public CodecLimits Limits() => new(Settings, FilmSims, WbModes, ToneStep);

    /// Why a setting / value can't be used on this body (null = it can).
    public string? WhyNot(string field, string? value = null) =>
        Unavailable.FirstOrDefault(u => u.Field == field && (u.Value == null || (value != null && string.Equals(u.Value, value, StringComparison.OrdinalIgnoreCase))))?.Reason
        ?? (!Settings.Contains(field) ? $"The {DisplayName} doesn't have {CameraModels.Label(field)}." : null);

    /// Remove the planned writes this body can't take. Values that are neutral (Off / 0) are dropped silently; the rest are
    /// listed in Unsupported with the reason. Never adds writes.
    public EncodePlan Filter(EncodePlan plan)
    {
        var writes = new List<PlannedWrite>();
        var unsupported = new List<SkippedField>();
        string? wb = null;
        var wbWrite = plan.Writes.FirstOrDefault(w => w.Prop == 0xD199);
        if (wbWrite != null) wb = RecipeCodec.DecodeProp(0xD199, wbWrite.Value).FirstOrDefault()?.Value as string;

        foreach (var w in plan.Writes)
        {
            var decoded = RecipeCodec.DecodeProp(w.Prop, w.Value, wb);
            var fields = RecipeCodec.FieldsOf(w.Prop).Split('/');
            string? reason = null;
            bool neutral = decoded.All(d => d.Value is null || (d.Value is string s && s == "Off") || (d.Value is int i && i == 0) || (d.Value is double x && x == 0));

            if (AbsentProps.Contains(w.Prop) || fields.Any(f => !Settings.Contains(f)))
            {
                if (!neutral) reason = WhyNot(fields.First(f => !Settings.Contains(f) || AbsentProps.Contains(w.Prop)));
                else continue; // e.g. smooth skin Off on an X-S20: nothing to say
            }
            else if (w.Prop == 0xD192 && decoded[0].Value is string sim && !FilmSims.Contains(sim, StringComparer.OrdinalIgnoreCase))
                reason = WhyNot("filmSim", sim) ?? $"The {DisplayName} doesn't have {sim}.";
            else if (w.Prop == 0xD199 && decoded[0].Value is string mode && !WbModes.Contains(mode, StringComparer.OrdinalIgnoreCase))
                reason = WhyNot("wbMode", mode) ?? $"The {DisplayName} doesn't have the {mode} white balance.";
            else if (w.Prop is 0xD19D or 0xD19E && ToneStep >= 1 && w.Value % 10 != 0)
                reason = $"The {DisplayName} sets {CameraModels.Label(fields[0])} in whole steps, so {(w.Value / 10.0).ToString("0.0", CultureInfo.InvariantCulture)} isn't available.";

            if (reason != null) unsupported.Add(new SkippedField(string.Join("/", fields), reason));
            else writes.Add(w);
        }
        return plan with { Writes = writes, Unsupported = [.. plan.Unsupported, .. unsupported] };
    }
}

/// The capability table, keyed by the DeviceInfo Model string (never by USB PID: PIDs collide, see camera-support.md §4).
public static class CameraModels
{
    const string XT5 = "X-Trans V", XT4 = "X-Trans IV", XT3 = "X-Trans III";
    const string GfxXp5 = "GFX (X-Processor 5)", GfxXp4 = "GFX (X-Processor 4)", GfxXpPro = "GFX (X-Processor Pro)";
    const string Rf = "rangefinder", Slr = "slr", Fixed = "fixed-lens";

    public const string NoSlotsMessage = "This camera doesn't support custom slots over USB.";

    /// Bodies without the direct D18C/D18D–D1A5 block (camera-support.md §3: "Backup-path only" / "No").
    static ModelSpec Old(string name, string gen, string style, int slots = 7, bool drp = false, bool cce = false, int mono = 0) =>
        new(name, gen, style, slots, "unsupported", DirectBlock: false, ToneStep: 1, Nostalgic: false, Reala: RealaAce.None,
            WbAutoPriority: false, FxBlue: false, Clarity: false, Drp: drp, Cce: cce, MonoAxes: mono, GrainSize: false);

    public static readonly ModelSpec[] Table =
    [
        // ---- X-Processor 5 / X-Trans V (and X-T30 III: X-Trans IV sensor on XP5) ----
        new("X-E5", XT5, Rf, 7, "confirmed", Reala: RealaAce.Builtin, FilmSimDial: true),
        new("X-T5", XT5, Slr, 7, "confirmed", Reala: RealaAce.Firmware, RealaMinFw: "4.00"),
        new("X-H2", XT5, Slr, 7, "confirmed", Reala: RealaAce.Firmware, RealaMinFw: "5.00"),
        new("X-H2S", XT5, Slr, 7, "likely"),
        new("X-S20", XT5, Slr, 4, "confirmed", SmoothSkin: false, Reala: RealaAce.Firmware, RealaMinFw: "3.00"),
        new("X100VI", XT5, Fixed, 7, "confirmed", Reala: RealaAce.Builtin),
        new("X-T50", XT5, Slr, 7, "confirmed", Reala: RealaAce.Builtin, FilmSimDial: true),
        new("X-M5", XT5, Rf, 4, "confirmed", Reala: RealaAce.Builtin, FilmSimDial: true),
        new("X-T30 III", "X-Trans IV sensor, X-Processor 5", Slr, 7, "likely", Nostalgic: null, FilmSimDial: true),
        new("GFX100 II", GfxXp5, Slr, 6, "likely"),
        new("GFX100S II", GfxXp5, Slr, 6, "likely"),
        new("GFX100RF", GfxXp5, Fixed, 7, "confirmed"),
        // ---- X-Processor 4 ----
        new("GFX100S", GfxXp4, Slr, 6, "confirmed"),
        new("GFX 50S II", GfxXp4, Slr, 6, "likely"),
        new("GFX100", GfxXp4, Slr, 6, "likely", MonoMgMinFw: "4.00"),
        new("X-S10", XT4, Slr, 4, "confirmed", SmoothSkin: false, Nostalgic: false, Reala: RealaAce.None),
        new("X-T30 II", XT4, Slr, 7, "confirmed", Nostalgic: false, Reala: RealaAce.None),
        new("X100V", XT4, Fixed, 7, "confirmed", ToneStep: 1, Nostalgic: false, Reala: RealaAce.None, WbAutoPriority: false),
        new("X-E4", XT4, Rf, 7, "likely", Nostalgic: false, Reala: RealaAce.None, WbAutoPriority: null),
        // Conflicting reports (camera-support.md §3): allowed, but marked experimental.
        new("X-T4", XT4, Slr, 7, "experimental", Nostalgic: false, Reala: RealaAce.None, WbAutoPriority: null),
        new("X-Pro3", XT4, Rf, 7, "experimental", ToneStep: 1, Nostalgic: false, Reala: RealaAce.None, WbAutoPriority: false),
        // ---- no direct slot block ----
        Old("X-T3", XT4, Slr, drp: true, cce: true, mono: 1),
        Old("X-T30", XT4, Slr, drp: true, cce: true, mono: 1),
        Old("X-H1", XT3, Slr, drp: true),
        Old("X-T20", XT3, Slr), Old("X-T2", XT3, Slr), Old("X-E3", XT3, Rf), Old("X-Pro2", XT3, Rf), Old("X100F", XT3, Fixed),
        Old("GFX 50S", GfxXpPro, Slr), Old("GFX 50R", GfxXpPro, Rf),
        Old("X-T1", "X-Trans II", Slr), Old("X-T10", "X-Trans II", Slr), Old("X-E2", "X-Trans II", Rf), Old("X-E2S", "X-Trans II", Rf),
        Old("X100T", "X-Trans II", Fixed), Old("X70", "X-Trans II", Fixed),
    ];

    /// Bodies and firmware FujiLit itself has loaded onto in a supervised run (docs/camera-test-plan.md "Runs"). This, not
    /// `support`, decides `verified`: support says what other apps and owners report for the model; verified says FujiLit
    /// has written to that body at that firmware and read every value back. Add a row only after a run is recorded there.
    public static readonly (string Model, string Firmware)[] LoadedOn =
    [
        ("X-E5", "1.12"), // 2026-12-01, Slot 6, Kodacolor VR 200 then put back
    ];

    /// Has FujiLit loaded onto this model at this firmware? When the firmware isn't known (GET /api/codec?model= without
    /// &firmware=), any recorded run of the model counts. Another firmware on the same model is not verified.
    public static bool Verified(string? model, string? firmware)
    {
        var runs = VerifiedFirmware(model);
        if (runs.Count == 0) return false;
        if (string.IsNullOrWhiteSpace(firmware)) return true;
        return runs.Any(r => SameFirmware(r, firmware));
    }

    /// The firmware versions FujiLit has loaded onto for this model ("1.12"); empty when never.
    public static List<string> VerifiedFirmware(string? model)
    {
        var k = Normalize(model);
        return k.Length == 0 ? [] : LoadedOn.Where(r => Normalize(r.Model) == k).Select(r => r.Firmware).ToList();
    }

    /// "1.12" == "Ver1.12" == "1.12.0"; otherwise an exact, case-insensitive match.
    static bool SameFirmware(string a, string b)
    {
        static Version? V(string s)
        {
            var m = System.Text.RegularExpressions.Regex.Match(s, @"\d+(\.\d+)*");
            return m.Success && Version.TryParse(m.Value.Contains('.') ? m.Value : m.Value + ".0", out var v)
                ? new Version(v.Major, v.Minor, Math.Max(v.Build, 0)) : null;
        }
        var (va, vb) = (V(a), V(b));
        return va != null && vb != null ? va == vb : string.Equals(a.Trim(), b.Trim(), StringComparison.OrdinalIgnoreCase);
    }

    /// "FUJIFILM X-T30 II" / "x-t30ii" / "X-T30 II" -> "XT30II". Exact match only (X-T3 ≠ X-T30 ≠ X-T30 II).
    public static string Normalize(string? model)
    {
        var s = (model ?? "").ToUpperInvariant().Trim();
        if (s.StartsWith("FUJIFILM")) s = s[8..];
        return new string(s.Where(char.IsLetterOrDigit).ToArray());
    }

    public static ModelSpec? Find(string? model)
    {
        var k = Normalize(model);
        return k.Length == 0 ? null : Table.FirstOrDefault(m => Normalize(m.Name) == k);
    }

    static readonly Dictionary<string, string> Labels = new()
    {
        ["filmSim"] = "film simulations", ["monoWC"] = "monochromatic color (warm–cool)", ["monoMG"] = "monochromatic color (magenta–green)",
        ["grainRoughness"] = "Grain Effect", ["grainSize"] = "Grain Effect size", ["colorChrome"] = "Color Chrome Effect",
        ["colorChromeFxBlue"] = "Color Chrome FX Blue", ["smoothSkin"] = "Smooth Skin Effect", ["wbMode"] = "white balance",
        ["kelvin"] = "Kelvin white balance", ["wbRed"] = "white balance shift", ["wbBlue"] = "white balance shift",
        ["dynamicRange"] = "dynamic range", ["dRangePriority"] = "D-Range Priority", ["highlight"] = "highlight tone",
        ["shadow"] = "shadow tone", ["color"] = "color", ["sharpness"] = "sharpness", ["highIsoNR"] = "high ISO noise reduction",
        ["clarity"] = "Clarity",
    };

    public static string Label(string field) => Labels.TryGetValue(field, out var l) ? l : field;

    /// Firmware "4.20" >= "4.00"? null when the camera's version can't be read (then nothing is refused).
    public static bool? FirmwareAtLeast(string? have, string min)
    {
        if (string.IsNullOrWhiteSpace(have)) return null;
        var m = System.Text.RegularExpressions.Regex.Match(have, @"\d+(\.\d+)*");
        if (!m.Success || !Version.TryParse(m.Value.Contains('.') ? m.Value : m.Value + ".0", out var h)) return null;
        return h >= Version.Parse(min);
    }

    /// Capabilities for a model name without a probe (GET /api/codec?model=). Unknown models get everything.
    public static CameraCaps ForModel(string model, string? firmware = null) =>
        Resolve(model, firmware, null);

    /// Table ∩ probe. probe == null means "not probed" (all codes assumed present).
    public static CameraCaps Resolve(string? model, string? firmware, ProbeResult? probe)
    {
        var spec = Find(model);
        var absent = probe?.Absent ?? new HashSet<ushort>();
        string display = spec?.Name ?? (string.IsNullOrWhiteSpace(model) ? "camera" : model.Trim());
        var unavailable = new List<Unavailable>();

        // ---- settings ----
        var settings = new List<string>(RecipeCodec.Fields);
        void Drop(string field, string why)
        {
            if (settings.Remove(field)) unavailable.Add(new Unavailable(field, null, why));
        }
        if (spec != null)
        {
            if (!spec.SmoothSkin) Drop("smoothSkin", $"The {display} doesn't have Smooth Skin Effect.");
            if (!spec.FxBlue) Drop("colorChromeFxBlue", $"The {display} doesn't have Color Chrome FX Blue.");
            if (!spec.Cce) Drop("colorChrome", $"The {display} doesn't have Color Chrome Effect.");
            if (!spec.Clarity) Drop("clarity", $"The {display} doesn't have Clarity.");
            if (!spec.Drp) Drop("dRangePriority", $"The {display} doesn't have D-Range Priority.");
            if (!spec.GrainSize) Drop("grainSize", $"The {display} has grain strength only, no grain size.");
            if (spec.MonoAxes < 1) Drop("monoWC", $"The {display} doesn't have monochromatic color.");
            if (spec.MonoAxes < 2) Drop("monoMG", $"The {display} doesn't have the magenta–green monochromatic color axis.");
            else if (spec.MonoMgMinFw != null && FirmwareAtLeast(firmware, spec.MonoMgMinFw) == false)
                Drop("monoMG", $"The magenta–green monochromatic color axis needs firmware {spec.MonoMgMinFw} or later on the {display} (this one has {firmware}).");
        }
        foreach (var p in absent.OrderBy(p => p))
            foreach (var f in RecipeCodec.FieldsOf(p).Split('/'))
                if (RecipeCodec.Fields.Contains(f)) Drop(f, $"The {display} doesn't have {Label(f)} (the camera doesn't answer {RecipeCodec.Key(p)}).");

        // ---- film sims ----
        var sims = new List<string>(RecipeCodec.FilmSimNames);
        void DropSim(string sim, string why)
        {
            if (sims.Remove(sim)) unavailable.Add(new Unavailable("filmSim", sim, why));
        }
        if (spec != null)
        {
            if (spec.Nostalgic == false) DropSim("Nostalgic Neg.", $"The {display} doesn't have Nostalgic Neg.");
            if (spec.Reala == RealaAce.None) DropSim("Reala Ace", $"The {display} doesn't have Reala Ace.");
            else if (spec.Reala == RealaAce.Firmware && FirmwareAtLeast(firmware, spec.RealaMinFw!) == false)
                DropSim("Reala Ace", $"Reala Ace needs firmware {spec.RealaMinFw} or later on the {display} (this one has {firmware}). Update the camera to use it.");
        }

        // ---- white balance ----
        var wb = new List<string>(RecipeCodec.WbModeNames);
        if (spec?.WbAutoPriority == false)
            foreach (var m in new[] { "Auto White Priority", "Auto Ambience Priority" })
                if (wb.Remove(m)) unavailable.Add(new Unavailable("wbMode", m, $"The {display} has plain Auto white balance only."));

        // ---- slots ----
        bool block = (spec?.DirectBlock ?? true) && (probe?.SlotBlock ?? true);
        int slots = !block ? 0 : spec != null ? spec.Slots : probe?.SlotCount ?? 7;
        if (block && slots == 0) block = false; // unknown model whose selector refused C1
        string support = !block ? "unsupported" : spec?.Support ?? "experimental";

        return new CameraCaps
        {
            Model = model?.Trim() ?? "",
            Firmware = firmware,
            DisplayName = display,
            Generation = spec?.Generation,
            BodyStyle = spec?.BodyStyle,
            Support = support,
            Known = spec != null,
            Verified = block && Verified(spec?.Name ?? model, firmware),
            VerifiedOn = VerifiedFirmware(spec?.Name ?? model),
            SlotsSupported = block,
            SlotCount = slots,
            Message = block ? null
                : $"{NoSlotsMessage} FujiLit can't read or write C1–C7 on the {display}; set custom settings on the camera instead.",
            Settings = block ? settings : [],
            FilmSims = block ? sims : [],
            WbModes = block ? wb : [],
            ToneStep = spec?.ToneStep ?? 0.5, // unknown: X-Trans V default (camera-support.md §6.6)
            FilmSimDial = spec?.FilmSimDial ?? false,
            Unavailable = block ? unavailable : [],
            AbsentProps = absent,
        };
    }
}
