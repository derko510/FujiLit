using System.Globalization;

namespace XE5Studio.Codec;

public enum Confidence { Verified, Likely, Unknown, NotApplicable }

public sealed record FieldDecode(string Field, object? Value, Confidence Confidence);

public sealed record DecodedSlot(Recipe Recipe, List<string> Unknown, List<string> Likely);

public sealed record PlannedWrite(ushort Prop, short Value, string Field, string From)
{
    /// Other values that count as "the camera has it" when read back (grain Off is written as 1 but reads back as 6 or 7).
    public short[]? Accept { get; init; }
    public bool Accepts(short v) => v == Value || (Accept != null && Accept.Contains(v));
}

public sealed record SkippedField(string Field, string Reason);

public sealed record EncodePlan(List<PlannedWrite> Writes, List<SkippedField> Skipped)
{
    /// Values the connected body can't take (filled by CameraCaps.Filter), with the reason.
    public List<SkippedField> Unsupported { get; init; } = [];
}

/// What a body allows (from CameraCaps); null = everything the codec knows.
public sealed record CodecLimits(IReadOnlyCollection<string> Settings, IReadOnlyCollection<string> FilmSims, IReadOnlyCollection<string> WbModes, double ToneStep);

/// Decodes raw custom-slot property values (D18E–D1A5, the same wire encoding on every Fujifilm body with the block) to a Recipe
/// and encodes a Recipe back to raw values. Each code is marked verified (seen on this project's X-E5) or sourced
/// (docs/camera-support.md §5, from other bodies / open-source projects); sourced codes decode with Confidence.Likely.
/// Unknown codes decode to null. Which values a given body accepts is decided by CameraCaps, not here.
public static class RecipeCodec
{
    public static string Key(ushort prop) => prop.ToString("X4"); // 0xD192 -> "D192"

    /// Every Recipe setting field the codec handles, in property order.
    public static readonly string[] Fields =
    [
        "dynamicRange", "dRangePriority", "filmSim", "monoWC", "monoMG", "grainRoughness", "grainSize", "colorChrome",
        "colorChromeFxBlue", "smoothSkin", "wbMode", "wbRed", "wbBlue", "kelvin", "highlight", "shadow", "color", "sharpness",
        "highIsoNR", "clarity",
    ];

    /// All slot properties read from the camera (D18D name is handled separately as a string).
    public static readonly ushort[] SlotProps = Enumerable.Range(0xD18E, 0xD1A5 - 0xD18E + 1).Select(i => (ushort)i).ToArray();

    /// Properties without a Recipe field. Read and kept in raw; never written by the app.
    public static readonly ushort[] PassiveProps = [0xD18E, 0xD18F, 0xD1A3, 0xD1A4, 0xD1A5];

    // ---- code tables: raw (as ushort) -> (value, verified) ----
    // true = verified on this project's X-E5 (fw 1.12); false = sourced from docs/camera-support.md §5 (not yet seen here).
    // Film sims 0x01–0x14: rawji order, menu-confirmed 4–15 on X-T50 (sourced); 11 and 17 read on the X-E5.
    static readonly Dictionary<ushort, (string, bool)> FilmSims = new()
    {
        [1] = ("Provia/Standard", false), [2] = ("Velvia/Vivid", false), [3] = ("Astia/Soft", false),
        [4] = ("Pro Neg. Hi", false), [5] = ("Pro Neg. Std", false), [6] = ("Monochrome", false),
        [7] = ("Monochrome+Ye", false), [8] = ("Monochrome+R", false), [9] = ("Monochrome+G", false),
        [10] = ("Sepia", false), [11] = ("Classic Chrome", true), [12] = ("Acros", false),
        [13] = ("Acros+Ye", false), [14] = ("Acros+R", false), [15] = ("Acros+G", false),
        [16] = ("Eterna/Cinema", false), [17] = ("Classic Neg.", true), [18] = ("Eterna Bleach Bypass", false),
        [19] = ("Nostalgic Neg.", false), [20] = ("Reala Ace", false),
    };

    static readonly Dictionary<ushort, (string, bool)> Strength = new()
    {
        [1] = ("Off", true), [2] = ("Weak", true), [3] = ("Strong", true),
    };

    // D199: all 14 written on an X-H2 (sourced). Underwater is 0x0008; 0x8008–0x800A are Custom 1–3 (an earlier version of
    // this table had Underwater = 0x800A, which is Custom 3).
    static readonly Dictionary<ushort, (string, bool)> WhiteBalance = new()
    {
        [2] = ("Auto", true), [4] = ("Daylight", true), [6] = ("Incandescent", false), [8] = ("Underwater", false),
        [0x8001] = ("Fluorescent 1", false), [0x8002] = ("Fluorescent 2", false), [0x8003] = ("Fluorescent 3", false),
        [0x8006] = ("Shade", false), [0x8007] = ("Kelvin", false),
        [0x8008] = ("Custom 1", false), [0x8009] = ("Custom 2", false), [0x800A] = ("Custom 3", false),
        [0x8020] = ("Auto White Priority", false), [0x8021] = ("Auto Ambience Priority", false),
    };

    static readonly Dictionary<ushort, (string, bool)> DynamicRanges = new()
    {
        [100] = ("DR100", true), [200] = ("DR200", true), [400] = ("DR400", true), [0xFFFF] = ("DR-Auto", false),
    };

    // D191: Off 0 (verified); Weak 1, Strong 2, Auto 0x8000 (sourced: X-H2, X-T50, X-S10).
    static readonly Dictionary<ushort, (string, bool)> DRangePriorities = new()
    {
        [0] = ("Off", true), [1] = ("Weak", false), [2] = ("Strong", false), [0x8000] = ("Auto", false),
    };

    // D195 grain is asymmetric (sourced, every tested body): WRITE Off = 1, Weak/Small 2, Strong/Small 3, Weak/Large 4,
    // Strong/Large 5. READ Off = 6 (small size remembered; verified on the X-E5) or 7 (large remembered). Writes of 0, 6, 7, 8
    // are refused 0x201C (that is the D195 refusal seen on the X-E5 on 30 Nov).
    static readonly Dictionary<ushort, (string roughness, string? size, bool verified)> GrainReads = new()
    {
        [6] = ("Off", null, true), [7] = ("Off", null, false),
        [2] = ("Weak", "Small", false), [3] = ("Strong", "Small", false), [4] = ("Weak", "Large", false), [5] = ("Strong", "Large", false),
    };

    public const short GrainOffWrite = 1;
    static readonly short[] GrainOffReads = [1, 6, 7];

    static short? GrainWriteCode(string roughness, string? size) =>
        (roughness.ToLowerInvariant(), size?.Trim().ToLowerInvariant()) switch
        {
            ("off", _) => GrainOffWrite,
            ("weak", "small") => 2, ("strong", "small") => 3, ("weak", "large") => 4, ("strong", "large") => 5,
            _ => null,
        };

    /// Film sims that take monochromatic color (D193/D194); colour sims refuse those writes (sourced).
    public static bool IsMonoSim(string? sim) =>
        sim != null && (sim.Trim().StartsWith("Acros", StringComparison.OrdinalIgnoreCase) || sim.Trim().StartsWith("Monochrome", StringComparison.OrdinalIgnoreCase));

    public static IReadOnlyList<string> FilmSimNames { get; } = FilmSims.OrderBy(kv => kv.Key).Select(kv => kv.Value.Item1).ToArray();
    public static IReadOnlyList<string> WbModeNames { get; } = WhiteBalance.Values.Select(v => v.Item1).ToArray();

    static readonly Dictionary<ushort, (int, bool)> HighIsoNRs = new()
    {
        [0x8000] = (-4, true), [0x7000] = (-3, false), [0x4000] = (-2, false), [0x3000] = (-1, false),
        [0x2000] = (0, true), [0x1000] = (1, false), [0x0000] = (2, false), [0x6000] = (3, false), [0x5000] = (4, false),
    };

    /// Kelvin values for Kelvin WB mode: 2500..10000 in 10 K steps (recipes use values like 5250K / 7300K).
    /// D19C is assumed to hold the plain Kelvin value (likely; only 10000 has been observed).
    public static readonly int[] KelvinValues = Enumerable.Range(0, (10000 - 2500) / 10 + 1).Select(i => 2500 + i * 10).ToArray();

    // ---- per-property specs ----
    sealed record Spec(ushort Prop, string[] Fields, Func<ushort, Recipe, FieldDecode[]> Decode, Func<Recipe, (short? value, string? error)> Encode);

    static FieldDecode[] One(string field, object? v, Confidence c) => [new FieldDecode(field, v, c)];

    static Func<ushort, Recipe, FieldDecode[]> TableDecode(string field, Dictionary<ushort, (string, bool)> table) =>
        (raw, _) => table.TryGetValue(raw, out var e)
            ? One(field, e.Item1, e.Item2 ? Confidence.Verified : Confidence.Likely)
            : One(field, null, Confidence.Unknown);

    static Func<Recipe, (short?, string?)> TableEncode(string field, Dictionary<ushort, (string, bool)> table, Func<Recipe, string?> get) =>
        r =>
        {
            var v = get(r);
            if (v == null) return (null, "not set");
            foreach (var kv in table)
                if (string.Equals(kv.Value.Item1, v.Trim(), StringComparison.OrdinalIgnoreCase)) return (unchecked((short)kv.Key), null);
            return (null, $"the camera code for \"{v}\" is not known yet");
        };

    static Func<ushort, Recipe, FieldDecode[]> TenthsDecode(string field) =>
        (raw, _) => One(field, unchecked((short)raw) / 10.0, Confidence.Verified);

    static Func<Recipe, (short?, string?)> TenthsEncode(Func<Recipe, double?> get, double min, double max, double step) =>
        r =>
        {
            var v = get(r);
            if (v == null) return (null, "not set");
            if (v < min - 1e-9 || v > max + 1e-9) return (null, $"{Fmt(v.Value)} is outside {Fmt(min)}..{Fmt(max)}");
            var steps = v.Value / step;
            if (Math.Abs(steps - Math.Round(steps)) > 1e-6) return (null, $"{Fmt(v.Value)} is not a multiple of {Fmt(step)}");
            return ((short)Math.Round(v.Value * 10), null);
        };

    static Func<Recipe, (short?, string?)> IntRangeEncode(Func<Recipe, int?> get, int min, int max) =>
        r =>
        {
            var v = get(r);
            if (v == null) return (null, "not set");
            if (v < min || v > max) return (null, $"{v} is outside {min}..{max}");
            return ((short)v.Value, null);
        };

    static string Fmt(double d) => d.ToString("0.#", CultureInfo.InvariantCulture);

    const string MonoOnly = "only used with monochrome film simulations";
    public const int MonoMax = 18;

    // D193/D194 monochromatic color: dial × 10, multiples of 10 only (sourced: X-H2, X-S10). 0 verified on the X-E5.
    static Func<ushort, Recipe, FieldDecode[]> MonoDecode(string field) =>
        (raw, _) =>
        {
            short v = unchecked((short)raw);
            return v % 10 == 0 ? One(field, v / 10, v == 0 ? Confidence.Verified : Confidence.Likely) : One(field, null, Confidence.Unknown);
        };

    static Func<Recipe, (short?, string?)> MonoEncode(Func<Recipe, int?> get, string axis) =>
        r =>
        {
            var v = get(r);
            if (v == null) return (null, "not set");
            // Colour sims refuse D193/D194 (sourced), so a colour recipe's mono value is left as it is, like kelvin outside Kelvin.
            if (r.FilmSim != null && !IsMonoSim(r.FilmSim)) return (null, MonoOnly);
            // Raw range ±180 (= dial ±18) on X-H2 / X-S10 (sourced).
            if (v < -MonoMax || v > MonoMax) return (null, $"monochromatic color {axis} {v} is outside -{MonoMax}..{MonoMax}");
            return ((short)(v.Value * 10), null);
        };

    static readonly Spec[] Specs =
    [
        new(0xD190, ["dynamicRange"], TableDecode("dynamicRange", DynamicRanges), TableEncode("dynamicRange", DynamicRanges, r => r.DynamicRange)),
        new(0xD191, ["dRangePriority"], TableDecode("dRangePriority", DRangePriorities), TableEncode("dRangePriority", DRangePriorities, r => r.DRangePriority)),
        new(0xD192, ["filmSim"], TableDecode("filmSim", FilmSims), TableEncode("filmSim", FilmSims, r => r.FilmSim)),
        new(0xD193, ["monoWC"], MonoDecode("monoWC"), MonoEncode(r => r.MonoWC, "warm–cool")),
        new(0xD194, ["monoMG"], MonoDecode("monoMG"), MonoEncode(r => r.MonoMG, "magenta–green")),
        new(0xD195, ["grainRoughness", "grainSize"],
            (raw, _) => GrainReads.TryGetValue(raw, out var g)
                ? [new FieldDecode("grainRoughness", g.roughness, g.verified ? Confidence.Verified : Confidence.Likely),
                   new FieldDecode("grainSize", g.size, g.size == null ? Confidence.NotApplicable : Confidence.Likely)]
                : [new FieldDecode("grainRoughness", null, Confidence.Unknown), new FieldDecode("grainSize", null, Confidence.Unknown)],
            r =>
            {
                if (r.GrainRoughness == null) return (null, "not set");
                var rough = r.GrainRoughness.Trim();
                if (GrainWriteCode(rough, r.GrainSize) is short code) return (code, null);
                if (rough.Equals("Weak", StringComparison.OrdinalIgnoreCase) || rough.Equals("Strong", StringComparison.OrdinalIgnoreCase))
                    return (null, r.GrainSize == null
                        ? $"grain \"{rough}\" needs a size (Small or Large)"
                        : $"grain size \"{r.GrainSize}\" isn't Small or Large");
                return (null, $"grain \"{rough}\" isn't Off, Weak or Strong");
            }),
        new(0xD196, ["colorChrome"], TableDecode("colorChrome", Strength), TableEncode("colorChrome", Strength, r => r.ColorChrome)),
        new(0xD197, ["colorChromeFxBlue"], TableDecode("colorChromeFxBlue", Strength), TableEncode("colorChromeFxBlue", Strength, r => r.ColorChromeFxBlue)),
        new(0xD198, ["smoothSkin"], TableDecode("smoothSkin", Strength), TableEncode("smoothSkin", Strength, r => r.SmoothSkin)),
        new(0xD199, ["wbMode"], TableDecode("wbMode", WhiteBalance), TableEncode("wbMode", WhiteBalance, r => r.WbMode)),
        new(0xD19A, ["wbRed"], (raw, _) => One("wbRed", (int)unchecked((short)raw), Confidence.Verified), IntRangeEncode(r => r.WbRed, -9, 9)),
        new(0xD19B, ["wbBlue"], (raw, _) => One("wbBlue", (int)unchecked((short)raw), Confidence.Verified), IntRangeEncode(r => r.WbBlue, -9, 9)),
        new(0xD19C, ["kelvin"],
            // Only meaningful in Kelvin mode; the camera reports 10000 otherwise. ctx.WbMode is the decoded WB of the same slot.
            (raw, ctx) => string.Equals(ctx.WbMode, "Kelvin", StringComparison.OrdinalIgnoreCase)
                ? One("kelvin", (int)raw, Confidence.Likely)
                : One("kelvin", null, Confidence.NotApplicable),
            r =>
            {
                if (!string.Equals(r.WbMode, "Kelvin", StringComparison.OrdinalIgnoreCase))
                    return (null, r.Kelvin == null ? "only used when white balance is Kelvin" : "kelvin is only written when white balance is Kelvin");
                if (r.Kelvin == null) return (null, "not set");
                if (r.Kelvin < 2500 || r.Kelvin > 10000 || r.Kelvin % 10 != 0) return (null, $"{r.Kelvin}K is outside 2500..10000 K (10 K steps)");
                return ((short)r.Kelvin.Value, null);
            }),
        new(0xD19D, ["highlight"], TenthsDecode("highlight"), TenthsEncode(r => r.Highlight, -2, 4, 0.5)),
        new(0xD19E, ["shadow"], TenthsDecode("shadow"), TenthsEncode(r => r.Shadow, -2, 4, 0.5)),
        new(0xD19F, ["color"], TenthsDecode("color"), TenthsEncode(r => r.Color, -4, 4, 1)),
        new(0xD1A0, ["sharpness"], TenthsDecode("sharpness"), TenthsEncode(r => r.Sharpness, -4, 4, 1)),
        new(0xD1A1, ["highIsoNR"],
            (raw, _) => HighIsoNRs.TryGetValue(raw, out var e)
                ? One("highIsoNR", e.Item1, e.Item2 ? Confidence.Verified : Confidence.Likely)
                : One("highIsoNR", null, Confidence.Unknown),
            r =>
            {
                if (r.HighIsoNR == null) return (null, "not set");
                foreach (var kv in HighIsoNRs) if (kv.Value.Item1 == r.HighIsoNR) return (unchecked((short)kv.Key), null);
                return (null, $"{r.HighIsoNR} is outside -4..4");
            }),
        new(0xD1A2, ["clarity"], TenthsDecode("clarity"), TenthsEncode(r => r.Clarity, -5, 5, 1)),
    ];

    public static IReadOnlyList<ushort> RecipeProps { get; } = Specs.Select(s => s.Prop).ToArray();

    public static string FieldsOf(ushort prop) =>
        Specs.FirstOrDefault(s => s.Prop == prop) is { } s ? string.Join("/", s.Fields) : Key(prop);

    // ---- field access by name ----
    public static object? Get(Recipe r, string field) => field switch
    {
        "filmSim" => r.FilmSim, "monoWC" => r.MonoWC, "monoMG" => r.MonoMG,
        "grainRoughness" => r.GrainRoughness, "grainSize" => r.GrainSize,
        "colorChrome" => r.ColorChrome, "colorChromeFxBlue" => r.ColorChromeFxBlue, "smoothSkin" => r.SmoothSkin,
        "wbMode" => r.WbMode, "kelvin" => r.Kelvin, "wbRed" => r.WbRed, "wbBlue" => r.WbBlue,
        "dynamicRange" => r.DynamicRange, "dRangePriority" => r.DRangePriority,
        "highlight" => r.Highlight, "shadow" => r.Shadow, "color" => r.Color, "sharpness" => r.Sharpness,
        "highIsoNR" => r.HighIsoNR, "clarity" => r.Clarity,
        _ => throw new ArgumentException("unknown field " + field),
    };

    static void Set(Recipe r, string field, object? v)
    {
        switch (field)
        {
            case "filmSim": r.FilmSim = (string?)v; break;
            case "monoWC": r.MonoWC = (int?)v; break;
            case "monoMG": r.MonoMG = (int?)v; break;
            case "grainRoughness": r.GrainRoughness = (string?)v; break;
            case "grainSize": r.GrainSize = (string?)v; break;
            case "colorChrome": r.ColorChrome = (string?)v; break;
            case "colorChromeFxBlue": r.ColorChromeFxBlue = (string?)v; break;
            case "smoothSkin": r.SmoothSkin = (string?)v; break;
            case "wbMode": r.WbMode = (string?)v; break;
            case "kelvin": r.Kelvin = (int?)v; break;
            case "wbRed": r.WbRed = (int?)v; break;
            case "wbBlue": r.WbBlue = (int?)v; break;
            case "dynamicRange": r.DynamicRange = (string?)v; break;
            case "dRangePriority": r.DRangePriority = (string?)v; break;
            case "highlight": r.Highlight = (double?)v; break;
            case "shadow": r.Shadow = (double?)v; break;
            case "color": r.Color = (double?)v; break;
            case "sharpness": r.Sharpness = (double?)v; break;
            case "highIsoNR": r.HighIsoNR = (int?)v; break;
            case "clarity": r.Clarity = (double?)v; break;
            default: throw new ArgumentException("unknown field " + field);
        }
    }

    public static bool ValuesEqual(object? a, object? b)
    {
        if (a == null || b == null) return a == null && b == null;
        if (a is string sa && b is string sb) return string.Equals(sa.Trim(), sb.Trim(), StringComparison.OrdinalIgnoreCase);
        if (IsNumber(a) && IsNumber(b)) return Math.Abs(Convert.ToDouble(a) - Convert.ToDouble(b)) < 1e-6;
        return Equals(a, b);
    }

    static bool IsNumber(object o) => o is int or long or short or double or float or decimal;

    // ---- decode ----
    /// Decode raw slot values (prop -> signed int16 as read) into a Recipe.
    public static DecodedSlot Decode(IReadOnlyDictionary<ushort, short> raw, string? name, int? slot = null)
    {
        var r = new Recipe
        {
            Name = name,
            Source = slot is int s ? $"Camera C{s}" : null,
            Tags = [],
            Notes = "",
            Raw = raw.OrderBy(kv => kv.Key).ToDictionary(kv => Key(kv.Key), kv => (int)kv.Value),
        };
        var unknown = new List<string>();
        var likely = new List<string>();
        // Decode in property order so WB (D199) is set before kelvin (D19C) consults it.
        foreach (var spec in Specs)
        {
            if (!raw.TryGetValue(spec.Prop, out var v))
            {
                foreach (var f in spec.Fields) if (!unknown.Contains(f)) unknown.Add(f);
                continue;
            }
            foreach (var fd in spec.Decode(unchecked((ushort)v), r))
            {
                Set(r, fd.Field, fd.Value);
                if (fd.Confidence == Confidence.Unknown && !unknown.Contains(fd.Field)) unknown.Add(fd.Field);
                if (fd.Confidence == Confidence.Likely && !likely.Contains(fd.Field)) likely.Add(fd.Field);
            }
        }
        return new DecodedSlot(r, unknown, likely);
    }

    static Dictionary<ushort, short> RawFromRecipe(Recipe r)
    {
        var d = new Dictionary<ushort, short>();
        if (r.Raw == null) return d;
        foreach (var kv in r.Raw)
        {
            var k = kv.Key.Trim();
            if (k.StartsWith("0x", StringComparison.OrdinalIgnoreCase)) k = k[2..];
            if (ushort.TryParse(k, NumberStyles.HexNumber, CultureInfo.InvariantCulture, out var prop))
                d[prop] = unchecked((short)kv.Value);
        }
        return d;
    }

    // ---- encode ----
    /// Plan the property writes for a recipe. For each property: if the recipe carries a raw code and its fields still equal
    /// what that raw code decodes to, the raw code is written unchanged (so unknown codes round-trip). Otherwise the field
    /// value is encoded; null or non-encodable fields are skipped and reported. Properties without Recipe fields are never written.
    public static EncodePlan Encode(Recipe r)
    {
        var raw = RawFromRecipe(r);
        var writes = new List<PlannedWrite>();
        var skipped = new List<SkippedField>();

        // Context for kelvin decode: WB decoded from the recipe's own raw D199, else the recipe's wbMode.
        var ctx = new Recipe { WbMode = r.WbMode };
        if (raw.TryGetValue(0xD199, out var rawWb) && WhiteBalance.TryGetValue(unchecked((ushort)rawWb), out var wbe)) ctx.WbMode = wbe.Item1;

        foreach (var spec in Specs)
        {
            string fieldLabel = string.Join("/", spec.Fields);
            if (raw.TryGetValue(spec.Prop, out var rv))
            {
                // The X-E5 refuses a D19C write (0x201C) unless WB is Kelvin, and the stored value is inert then:
                // leave it as it is on the camera instead of trying to round-trip it (seen on the 1 Dec C6 restore).
                // Judge by the WB being written (the recipe's), not the WB the raw codes were read with.
                if (spec.Prop == 0xD19C && !string.Equals(r.WbMode, "Kelvin", StringComparison.OrdinalIgnoreCase)) continue;
                var decoded = spec.Decode(unchecked((ushort)rv), ctx);
                if (decoded.All(fd => ValuesEqual(fd.Value, Get(r, fd.Field))))
                {
                    writes.Add(Plan(spec.Prop, rv, fieldLabel, "raw"));
                    continue;
                }
            }
            var (value, error) = spec.Encode(r);
            if (value is short sv) writes.Add(Plan(spec.Prop, sv, fieldLabel, "field"));
            // skipped = values that were given but can't be written (the UI lists them as settings to set by hand).
            // Not-set fields, kelvin outside Kelvin mode and mono values on a colour sim are left as they are on the camera.
            else if (error is not ("not set" or "only used when white balance is Kelvin" or "kelvin is only written when white balance is Kelvin" or MonoOnly))
                skipped.Add(new SkippedField(fieldLabel, error ?? "not encodable"));
        }

        // PassiveProps (image size, quality, lens modulation optimizer, colour space, live image size) are not recipe
        // settings: never written and not listed in skipped (the UI shows skipped as settings to set by hand).

        return new EncodePlan(WriteOrder(writes, r), skipped);
    }

    /// Grain Off is written as 1 whatever raw Off code (6/7) the recipe carries; a read of 1, 6 or 7 all mean Off.
    static PlannedWrite Plan(ushort prop, short value, string field, string from) =>
        prop == 0xD195 && GrainOffReads.Contains(value)
            ? new PlannedWrite(prop, GrainOffWrite, field, from) { Accept = GrainOffReads }
            : new PlannedWrite(prop, value, field, from);

    /// Interlocks (camera-support.md §5 item 7): D-range priority Off before DR and tones (while it is on they are refused),
    /// or after them when it is being turned on; film sim before mono toning when going to a mono sim, after it when going
    /// to a colour sim; WB before Kelvin, Kelvin before the shifts (a Kelvin write zeroed the shifts on an X-S10).
    static List<PlannedWrite> WriteOrder(List<PlannedWrite> writes, Recipe r)
    {
        bool drpOn = writes.FirstOrDefault(w => w.Prop == 0xD191) is { } d && d.Value != 0;
        var sim = writes.FirstOrDefault(w => w.Prop == 0xD192) is { } s && FilmSims.TryGetValue(unchecked((ushort)s.Value), out var fs) ? fs.Item1 : r.FilmSim;
        bool toMono = IsMonoSim(sim);
        int Rank(ushort p) => p switch
        {
            0xD191 => drpOn ? 60 : 0,
            0xD193 => toMono ? 3 : 1,
            0xD194 => toMono ? 4 : 2,
            0xD192 => toMono ? 1 : 5,
            0xD199 => 10, 0xD19C => 11, 0xD19A => 12, 0xD19B => 13,
            0xD190 => 20, 0xD19D => 21, 0xD19E => 22,
            _ => 30 + (p - 0xD18E),
        };
        return writes.OrderBy(w => Rank(w.Prop)).ToList();
    }

    /// Decode one raw value of one property (wbMode = the slot's white balance, for kelvin).
    public static FieldDecode[] DecodeProp(ushort prop, short value, string? wbMode = null) =>
        Specs.FirstOrDefault(s => s.Prop == prop) is { } spec ? spec.Decode(unchecked((ushort)value), new Recipe { WbMode = wbMode }) : [];

    // ---- writable values for /api/codec ----
    /// Values the codec can encode, narrowed to what a body allows when limits are given (null = every value the codec knows).
    /// A setting the body doesn't have gets an empty list.
    public static Dictionary<string, object[]> Writable(CodecLimits? limits = null)
    {
        static object[] Names(Dictionary<ushort, (string, bool)> t) => t.Values.Select(v => (object)v.Item1).ToArray();
        static object[] Steps(double min, double max, double step)
        {
            var list = new List<object>();
            for (double v = min; v <= max + 1e-9; v += step) list.Add(Math.Round(v, 1));
            return list.ToArray();
        }
        static object[] Ints(int min, int max) => Enumerable.Range(min, max - min + 1).Select(i => (object)i).ToArray();
        double tone = limits?.ToneStep ?? 0.5;
        var all = new Dictionary<string, object[]>
        {
            ["filmSim"] = FilmSimNames.Where(s => limits == null || limits.FilmSims.Contains(s)).Select(s => (object)s).ToArray(),
            ["monoWC"] = Ints(-MonoMax, MonoMax),
            ["monoMG"] = Ints(-MonoMax, MonoMax),
            ["grainRoughness"] = ["Off", "Weak", "Strong"],
            ["grainSize"] = ["Small", "Large"],
            ["colorChrome"] = Names(Strength),
            ["colorChromeFxBlue"] = Names(Strength),
            ["smoothSkin"] = Names(Strength),
            ["wbMode"] = WbModeNames.Where(m => limits == null || limits.WbModes.Contains(m)).Select(m => (object)m).ToArray(),
            ["kelvin"] = KelvinValues.Select(k => (object)k).ToArray(),
            ["wbRed"] = Ints(-9, 9),
            ["wbBlue"] = Ints(-9, 9),
            ["dynamicRange"] = Names(DynamicRanges),
            ["dRangePriority"] = Names(DRangePriorities),
            ["highlight"] = Steps(-2, 4, tone),
            ["shadow"] = Steps(-2, 4, tone),
            ["color"] = Steps(-4, 4, 1),
            ["sharpness"] = Steps(-4, 4, 1),
            ["highIsoNR"] = HighIsoNRs.Values.Select(v => v.Item1).OrderBy(v => v).Select(v => (object)v).ToArray(),
            ["clarity"] = Steps(-5, 5, 1),
        };
        if (limits != null)
            foreach (var f in all.Keys.ToList())
                if (!limits.Settings.Contains(f)) all[f] = [];
        return all;
    }

    /// Which writable values are "likely": sourced from docs/camera-support.md, not yet verified on this project's X-E5.
    public static Dictionary<string, object[]> LikelyValues() => new()
    {
        ["filmSim"] = FilmSims.Values.Where(v => !v.Item2).Select(v => (object)v.Item1).ToArray(),
        ["monoWC"] = Enumerable.Range(-MonoMax, 2 * MonoMax + 1).Where(i => i != 0).Select(i => (object)i).ToArray(),
        ["monoMG"] = Enumerable.Range(-MonoMax, 2 * MonoMax + 1).Where(i => i != 0).Select(i => (object)i).ToArray(),
        // All grain writes are sourced: the X-E5 has only been seen READING Off (6); writing Off = 1 is from other bodies.
        ["grainRoughness"] = ["Off", "Weak", "Strong"],
        ["grainSize"] = ["Small", "Large"],
        ["wbMode"] = WhiteBalance.Values.Where(v => !v.Item2).Select(v => (object)v.Item1).ToArray(),
        ["kelvin"] = KelvinValues.Select(k => (object)k).ToArray(),
        ["dynamicRange"] = DynamicRanges.Values.Where(v => !v.Item2).Select(v => (object)v.Item1).ToArray(),
        ["dRangePriority"] = DRangePriorities.Values.Where(v => !v.Item2).Select(v => (object)v.Item1).ToArray(),
        ["highIsoNR"] = HighIsoNRs.Values.Where(v => !v.Item2).Select(v => (object)v.Item1).OrderBy(v => v).Select(v => (object)v).ToArray(),
    };
}
