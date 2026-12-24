using System.Globalization;
using System.Net;
using System.Text;
using System.Text.RegularExpressions;
using XE5Studio.Codec;

namespace XE5Studio.Fxw;

/// Parses Fuji X Weekly post HTML: the "Film Simulation: ..." settings block, title, sensor generation, first image, excerpt.
public static partial class FxwParser
{
    // ---------- text helpers ----------

    public static string Decode(string? s)
    {
        if (string.IsNullOrEmpty(s)) return "";
        var t = WebUtility.HtmlDecode(WebUtility.HtmlDecode(s)); // some fields are double-encoded (&amp;#8217;)
        return t.Replace(' ', ' ').Replace('−', '-').Replace(' ', ' ').Replace(' ', ' ');
    }

    /// HTML → plain text lines (line breaks at <br>, block ends, list items).
    public static List<string> HtmlToLines(string html)
    {
        var s = BreakRe().Replace(html, "\n");
        s = TagRe().Replace(s, "");
        s = Decode(s);
        return s.Split('\n').Select(l => SpaceRe().Replace(l, " ").Trim()).ToList();
    }

    public static string PlainText(string? html, int max)
    {
        if (string.IsNullOrEmpty(html)) return "";
        var s = TagRe().Replace(html, " ");
        s = SpaceRe().Replace(Decode(s), " ").Trim();
        if (s.EndsWith("[…]") || s.EndsWith("[...]")) s = s[..s.LastIndexOf('[')].TrimEnd();
        if (s.Length <= max) return s;
        var cut = s[..(max - 1)];
        int sp = cut.LastIndexOf(' ');
        if (sp > max / 2) cut = cut[..sp];
        return cut.TrimEnd(',', ';', ':', '.', ' ') + "…";
    }

    // ---------- title / sensor / image ----------

    /// "Kodak Vericolor III 160 — A Fujifilm Recipe for X-Trans V Cameras" → "Kodak Vericolor III 160";
    /// "Fujifilm X-E4 (X-Trans IV) Film Simulation Recipe: Pushed CineStill 800T" → "Pushed CineStill 800T".
    public static string CleanTitle(string fullTitle)
    {
        var t = fullTitle.Trim();
        int rc = t.LastIndexOf("Recipe:", StringComparison.OrdinalIgnoreCase);
        if (rc >= 0 && rc + 7 < t.Length) return t[(rc + 7)..].Trim();
        foreach (var sep in new[] { " — ", " – ", " -- ", " - " })
        {
            int i = t.IndexOf(sep, StringComparison.Ordinal);
            if (i > 0)
            {
                var after = t[(i + sep.Length)..];
                if (after.Contains("Recipe", StringComparison.OrdinalIgnoreCase) || after.Contains("Fujifilm", StringComparison.OrdinalIgnoreCase))
                    return t[..i].Trim();
            }
        }
        return t;
    }

    static readonly (string model, string sensor)[] Models =
    [
        // X-Trans V
        ("X-T5", "X-Trans V"), ("X-H2S", "X-Trans V"), ("X-H2", "X-Trans V"), ("X100VI", "X-Trans V"), ("X-S20", "X-Trans V"),
        ("X-T50", "X-Trans V"), ("X-M5", "X-Trans V"), ("X-E5", "X-Trans V"), ("X-Pro4", "X-Trans V"), ("GFX100 II", "X-Trans V"),
        // X-Trans IV
        ("X100V", "X-Trans IV"), ("X-T4", "X-Trans IV"), ("X-T3", "X-Trans IV"), ("X-T30", "X-Trans IV"), ("X-Pro3", "X-Trans IV"),
        ("X-E4", "X-Trans IV"), ("X-S10", "X-Trans IV"),
        // X-Trans III
        ("X-T2", "X-Trans III"), ("X-T20", "X-Trans III"), ("X-Pro2", "X-Trans III"), ("X100F", "X-Trans III"), ("X-E3", "X-Trans III"),
        ("X-H1", "X-Trans III"),
        // X-Trans II
        ("X-T1", "X-Trans II"), ("X-T10", "X-Trans II"), ("X100T", "X-Trans II"), ("X100S", "X-Trans II"), ("X70", "X-Trans II"),
        ("X-E2S", "X-Trans II"), ("X-E2", "X-Trans II"), ("X30", "X-Trans II"),
        // Bayer
        ("X-A", "Bayer"), ("X-T200", "Bayer"), ("X-T100", "Bayer"), ("XF10", "Bayer"),
    ];

    static string? SensorIn(string text)
    {
        var m = SensorRe().Match(text);
        if (m.Success) return "X-Trans " + m.Groups[1].Value.ToUpperInvariant();
        var g = GenRe().Match(text); // "5th-Gen Fujifilm Cameras"
        if (g.Success) return g.Groups[1].Value switch { "5" => "X-Trans V", "4" => "X-Trans IV", "3" => "X-Trans III", _ => "X-Trans II" };
        if (BayerRe().IsMatch(text)) return "Bayer";
        return null;
    }

    static string? ModelSensorIn(string text)
    {
        int best = int.MaxValue; string? sensor = null;
        foreach (var (model, s) in Models)
        {
            var m = Regex.Match(text, @"(?<![\w-])" + Regex.Escape(model) + @"(?![\w])", RegexOptions.IgnoreCase);
            if (m.Success && m.Index < best) { best = m.Index; sensor = s; }
        }
        return sensor;
    }

    /// Sensor generation: from the title ("X-Trans V", "X100V (X-Trans IV & V)" → first mentioned), then the post text
    /// before the settings block, then camera model names.
    public static string? DetectSensor(string fullTitle, string textBeforeSettings)
    {
        return SensorIn(fullTitle) ?? SensorIn(textBeforeSettings) ?? ModelSensorIn(fullTitle) ?? ModelSensorIn(textBeforeSettings);
    }

    public static bool IsXe5Compatible(string? sensor) => sensor is "X-Trans V" or "X-Trans IV";

    public static string? FirstImage(string html)
    {
        var m = ImgRe().Match(html);
        return m.Success ? Decode(m.Groups[1].Value) : null;
    }

    // ---------- settings block ----------

    enum Key { FilmSim, Mono, Toning, Grain, ColorChrome, ColorChromeBlue, SmoothSkin, WhiteBalance, DynamicRange, DRangePriority,
        Highlight, Shadow, Color, Sharpness, NoiseReduction, Clarity, Iso, ExposureComp }

    static Key? KeyOf(string rawKey)
    {
        var k = ParenRe().Replace(rawKey, " ");
        k = SpaceRe().Replace(k, " ").Trim().ToLowerInvariant();
        return k switch
        {
            "film simulation" => Key.FilmSim,
            "monochromatic color" or "monochrome color" or "monochromatic colour" => Key.Mono,
            "toning" => Key.Toning,
            "grain effect" or "grain" => Key.Grain,
            "color chrome effect" or "colour chrome effect" => Key.ColorChrome,
            "color chrome fx blue" or "color chrome effect blue" or "color chrome blue" or "colour chrome fx blue" => Key.ColorChromeBlue,
            "smooth skin effect" or "smooth skin" => Key.SmoothSkin,
            "white balance" => Key.WhiteBalance,
            "dynamic range" => Key.DynamicRange,
            "d-range priority" or "d range priority" or "dynamic range priority" => Key.DRangePriority,
            "highlight" or "highlights" or "highlight tone" => Key.Highlight,
            "shadow" or "shadows" or "shadow tone" => Key.Shadow,
            "color" or "colour" or "saturation" => Key.Color,
            "sharpness" or "sharpening" => Key.Sharpness,
            "high iso nr" or "noise reduction" or "high iso noise reduction" or "nr" => Key.NoiseReduction,
            "clarity" => Key.Clarity,
            "iso" => Key.Iso,
            "exposure compensation" => Key.ExposureComp,
            _ => null,
        };
    }

    static (Key key, string value)? SettingLine(string line)
    {
        int c = line.IndexOf(':');
        if (c <= 0 || c > 45) return null;
        var key = KeyOf(line[..c]);
        if (key == null) return null;
        // Parentheticals in the key belong to the value ("Monochromatic Color (Toning): Off (WC 0 & MG 0)").
        return (key.Value, line[(c + 1)..].Trim());
    }

    public static bool HasSettingsBlock(string html) =>
        html.Contains("Film Simulation", StringComparison.OrdinalIgnoreCase) && FindBlock(HtmlToLines(html)).start >= 0;

    static (int start, List<(Key key, string value)> items) FindBlock(List<string> lines)
    {
        for (int i = 0; i < lines.Count; i++)
        {
            var s = SettingLine(lines[i]);
            if (s is not { key: Key.FilmSim }) continue;
            var items = new List<(Key, string)> { s.Value };
            int blanks = 0;
            for (int j = i + 1; j < lines.Count && items.Count < 30; j++)
            {
                if (lines[j].Length == 0) { if (++blanks > 4) break; continue; }
                var sl = SettingLine(lines[j]);
                if (sl == null || sl.Value.key == Key.FilmSim) break;
                blanks = 0;
                items.Add(sl.Value);
            }
            // A real settings block has several settings, not just a sentence mentioning "Film Simulation:".
            if (items.Count >= 4) return (i, items);
        }
        return (-1, []);
    }

    /// Parse the first settings block in the post. Returns null when there is none.
    public static (Recipe recipe, int blockLine)? ParseSettings(string html)
    {
        var lines = HtmlToLines(html);
        var (start, items) = FindBlock(lines);
        if (start < 0) return null;
        var r = new Recipe { Tags = [], Notes = "" };
        bool haveMono = false, haveDrp = false, haveSkin = false;
        foreach (var (key, rawValue) in items)
        {
            var v = StripNote(rawValue);
            switch (key)
            {
                case Key.FilmSim: r.FilmSim = FilmSim(v); break;
                case Key.Mono:
                    {
                        var (wc, mg) = Mono(v);
                        if (wc != null || mg != null) { r.MonoWC = wc ?? 0; r.MonoMG = mg ?? 0; haveMono = true; }
                        break;
                    }
                case Key.Toning:
                    {
                        r.Toning = v;
                        var (wc, mg) = Mono(v);
                        if (wc != null || mg != null) { r.MonoWC = wc ?? 0; r.MonoMG = mg ?? 0; haveMono = true; }
                        break;
                    }
                case Key.Grain: (r.GrainRoughness, r.GrainSize) = Grain(v); break;
                case Key.ColorChrome: r.ColorChrome = Strength(v); break;
                case Key.ColorChromeBlue: r.ColorChromeFxBlue = Strength(v); break;
                case Key.SmoothSkin: r.SmoothSkin = Strength(v); haveSkin = true; break;
                case Key.WhiteBalance: WhiteBalance(v, r); break;
                case Key.DynamicRange: r.DynamicRange = DynamicRange(v); break;
                case Key.DRangePriority: r.DRangePriority = DRangePriority(v); haveDrp = true; break;
                case Key.Highlight: r.Highlight = Number(v); break;
                case Key.Shadow: r.Shadow = Number(v); break;
                case Key.Color: r.Color = Number(v); break;
                case Key.Sharpness: r.Sharpness = Number(v); break;
                case Key.NoiseReduction: r.HighIsoNR = Number(v) is double nr ? (int)Math.Round(nr) : null; break;
                case Key.Clarity: r.Clarity = Number(v); break;
                case Key.Iso: r.Iso = rawValue; break;
                case Key.ExposureComp: r.ExposureCompensation = rawValue; break;
            }
        }
        // Fuji X Weekly convention: a setting that isn't listed is off (it didn't exist on the recipe's camera).
        if (!haveDrp) r.DRangePriority = "Off";
        if (!haveSkin) r.SmoothSkin = "Off";
        if (!haveMono && r.FilmSim != null && (r.FilmSim.StartsWith("Acros") || r.FilmSim.StartsWith("Monochrome"))) { r.MonoWC = 0; r.MonoMG = 0; }
        return (r, start);
    }

    /// Remove trailing notes: "Weak, Small — Weak for X-T3/X-T30" → "Weak, Small".
    static string StripNote(string v)
    {
        foreach (var sep in new[] { " — ", " – ", " -- " })
        {
            int i = v.IndexOf(sep, StringComparison.Ordinal);
            if (i > 0) v = v[..i];
        }
        return v.Trim();
    }

    static string Squash(string s) => new(s.ToLowerInvariant().Where(char.IsLetterOrDigit).ToArray());

    public static string? FilmSim(string v)
    {
        var main = ParenRe().Replace(v, " ").Trim();
        var s = Squash(main.Replace("+", " plus "));
        (string prefix, string name)[] map =
        [
            ("eternableachbypass", "Eterna Bleach Bypass"), ("bleachbypass", "Eterna Bleach Bypass"),
            ("eterna", "Eterna/Cinema"), ("cinema", "Eterna/Cinema"),
            ("acrosplusye", "Acros+Ye"), ("acrosplusy", "Acros+Ye"), ("acrosplusr", "Acros+R"), ("acrosplusg", "Acros+G"), ("acros", "Acros"),
            ("monochromeplusye", "Monochrome+Ye"), ("monochromeplusy", "Monochrome+Ye"), ("monochromeplusr", "Monochrome+R"),
            ("monochromeplusg", "Monochrome+G"), ("monochrome", "Monochrome"),
            ("sepia", "Sepia"),
            ("classicchrome", "Classic Chrome"), ("classicneg", "Classic Neg."), ("nostalgicneg", "Nostalgic Neg."),
            ("realaace", "Reala Ace"), ("reala", "Reala Ace"),
            ("proneghi", "Pro Neg. Hi"), ("pronegstd", "Pro Neg. Std"), ("pronegstandard", "Pro Neg. Std"),
            ("provia", "Provia/Standard"), ("standard", "Provia/Standard"), ("std", "Provia/Standard"),
            ("velvia", "Velvia/Vivid"), ("vivid", "Velvia/Vivid"),
            ("astia", "Astia/Soft"), ("soft", "Astia/Soft"),
        ];
        foreach (var (p, name) in map) if (s.StartsWith(p)) return name;
        return null;
    }

    static (int? wc, int? mg) Mono(string v)
    {
        int? wc = null, mg = null;
        var a = WcRe().Match(v); if (a.Success) wc = ToInt(a.Groups[1].Success && a.Groups[1].Length > 0 ? a.Groups[1].Value : a.Groups[2].Value);
        var b = MgRe().Match(v); if (b.Success) mg = ToInt(b.Groups[1].Success && b.Groups[1].Length > 0 ? b.Groups[1].Value : b.Groups[2].Value);
        if (wc == null && mg == null && v.StartsWith("Off", StringComparison.OrdinalIgnoreCase)) { wc = 0; mg = 0; }
        return (wc, mg);
    }

    static int? ToInt(string s) => double.TryParse(s.Replace("+", ""), NumberStyles.Float, CultureInfo.InvariantCulture, out var d) ? (int)Math.Round(d) : null;

    static (string? roughness, string? size) Grain(string v)
    {
        var low = v.ToLowerInvariant();
        if (low.StartsWith("off")) return ("Off", null);
        string? rough = low.Contains("strong") ? "Strong" : low.Contains("weak") ? "Weak" : null;
        string? size = low.Contains("large") ? "Large" : low.Contains("small") ? "Small" : null;
        return (rough, rough == null ? null : size);
    }

    static string? Strength(string v)
    {
        var low = v.Trim().ToLowerInvariant();
        if (low.StartsWith("off") || low.StartsWith("n/a")) return "Off";
        if (low.StartsWith("weak")) return "Weak";
        if (low.StartsWith("strong")) return "Strong";
        return null;
    }

    static string? DRangePriority(string v)
    {
        var low = v.Trim().ToLowerInvariant();
        if (low.StartsWith("off")) return "Off";
        if (low.StartsWith("auto")) return "Auto";
        if (low.StartsWith("weak")) return "Weak";
        if (low.StartsWith("strong")) return "Strong";
        return null;
    }

    static string? DynamicRange(string v)
    {
        var s = Squash(v);
        if (s.StartsWith("drauto") || s.StartsWith("auto")) return "DR-Auto";
        if (s.StartsWith("dr400") || s.StartsWith("400")) return "DR400";
        if (s.StartsWith("dr200") || s.StartsWith("200")) return "DR200";
        if (s.StartsWith("dr100") || s.StartsWith("100")) return "DR100";
        return null;
    }

    static void WhiteBalance(string v, Recipe r)
    {
        int comma = v.IndexOf(',');
        var mode = (comma >= 0 ? v[..comma] : v).Trim();
        var shift = comma >= 0 ? v[(comma + 1)..] : "";
        var k = KelvinRe().Match(mode);
        var m = Squash(mode);
        if (k.Success) { r.WbMode = "Kelvin"; r.Kelvin = int.Parse(k.Groups[1].Value, CultureInfo.InvariantCulture); }
        else if (m.StartsWith("autowhite")) r.WbMode = "Auto White Priority";
        else if (m.StartsWith("autoambi") || m.StartsWith("ambience") || m.StartsWith("ambiance")) r.WbMode = "Auto Ambience Priority";
        else if (m.StartsWith("auto")) r.WbMode = "Auto";
        else if (m.StartsWith("daylight") || m.StartsWith("fine") || m.StartsWith("sunny")) r.WbMode = "Daylight";
        else if (m.StartsWith("shade") || m.StartsWith("cloudy")) r.WbMode = "Shade";
        else if (m.StartsWith("incandescent") || m.StartsWith("tungsten")) r.WbMode = "Incandescent";
        else if (m.StartsWith("fluorescent")) r.WbMode = m.Contains('3') ? "Fluorescent 3" : m.Contains('2') ? "Fluorescent 2" : "Fluorescent 1";
        else if (m.StartsWith("underwater")) r.WbMode = "Underwater";
        if (shift.Length == 0) shift = v; // "Auto +2 Red & -3 Blue" without comma
        var red = RedRe().Match(shift); if (red.Success) r.WbRed = ToInt(red.Groups[1].Value);
        var blue = BlueRe().Match(shift); if (blue.Success) r.WbBlue = ToInt(blue.Groups[1].Value);
    }

    public static double? Number(string v)
    {
        var s = v.Replace(" ½", ".5").Replace("½", ".5");
        var m = NumRe().Match(s);
        if (!m.Success) return null;
        return double.TryParse(m.Value.Replace("+", ""), NumberStyles.Float, CultureInfo.InvariantCulture, out var d) ? d : null;
    }

    // ---------- full post ----------

    public static FxwResult? ParsePost(long id, string? titleHtml, string? url, string? date, string? contentHtml, string? excerptHtml)
    {
        if (string.IsNullOrEmpty(contentHtml)) return null;
        var parsed = ParseSettings(contentHtml);
        if (parsed == null) return null;
        var (recipe, blockLine) = parsed.Value;

        var fullTitle = SpaceRe().Replace(Decode(titleHtml), " ").Trim();
        // CleanTitle's own outputs are pinned (and the import parser uses it); the display-name clean-up runs after it.
        var title = Catalog.SimNames.Clean(CleanTitle(fullTitle), fullTitle);
        var lines = HtmlToLines(contentHtml);
        var before = string.Join("\n", lines.Take(blockLine));
        var sensor = DetectSensor(fullTitle, before);
        var image = FirstImage(contentHtml);
        var excerpt = PlainText(string.IsNullOrWhiteSpace(excerptHtml) ? before : excerptHtml, 200);
        var day = date != null && date.Length >= 10 ? date[..10] : date;

        recipe.Name = title;
        recipe.Source = "Fuji X Weekly";
        recipe.SourceUrl = url;
        recipe.Image = image;
        recipe.Sensor = sensor;
        return new FxwResult(id, title, fullTitle, url, day, sensor, IsXe5Compatible(sensor), image, excerpt, recipe);
    }

    // ---------- regexes ----------
    [GeneratedRegex(@"<br\s*/?>|</p>|</li>|</h[1-6]>|</div>|</figure>|</blockquote>|</tr>", RegexOptions.IgnoreCase)] private static partial Regex BreakRe();
    [GeneratedRegex(@"<[^>]*>")] private static partial Regex TagRe();
    [GeneratedRegex(@"[ \t\r\f\v]+")] private static partial Regex SpaceRe();
    [GeneratedRegex(@"\([^)]*\)")] private static partial Regex ParenRe();
    [GeneratedRegex(@"X-?Trans\s*(III|II|IV|V|I)\b", RegexOptions.IgnoreCase)] private static partial Regex SensorRe();
    [GeneratedRegex(@"\bBayer\b", RegexOptions.IgnoreCase)] private static partial Regex BayerRe();
    [GeneratedRegex(@"\b([2-5])(?:st|nd|rd|th)[- ]Gen(?:eration)?\b", RegexOptions.IgnoreCase)] private static partial Regex GenRe();
    [GeneratedRegex(@"<img\b[^>]*?\bsrc\s*=\s*[""']([^""']+)[""']", RegexOptions.IgnoreCase)] private static partial Regex ImgRe();
    [GeneratedRegex(@"WC\s*:?\s*([+-]?\d+(?:\.\d+)?)|([+-]?\d+(?:\.\d+)?)\s*WC", RegexOptions.IgnoreCase)] private static partial Regex WcRe();
    [GeneratedRegex(@"MG\s*:?\s*([+-]?\d+(?:\.\d+)?)|([+-]?\d+(?:\.\d+)?)\s*MG", RegexOptions.IgnoreCase)] private static partial Regex MgRe();
    [GeneratedRegex(@"(\d{4,5})\s*K\b", RegexOptions.IgnoreCase)] private static partial Regex KelvinRe();
    [GeneratedRegex(@"([+-]?\d+)\s*Red", RegexOptions.IgnoreCase)] private static partial Regex RedRe();
    [GeneratedRegex(@"([+-]?\d+)\s*Blue", RegexOptions.IgnoreCase)] private static partial Regex BlueRe();
    [GeneratedRegex(@"[+-]?(?:\d+(?:\.\d+)?|\.\d+)")] private static partial Regex NumRe();
}
