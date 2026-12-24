using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;
using XE5Studio.Codec;
using XE5Studio.Fxw;

namespace XE5Studio.Import;

/// One recipe read from OCR text. Recipe is null when the text didn't hold enough settings.
public sealed class ParsedRecipe
{
    public Recipe? Recipe { get; set; }
    public string? Name { get; set; }
    /// Fields that were read but may be wrong (OCR fix-ups, clamped, missing sign, fuzzy match), plus fields whose label
    /// was seen but whose value couldn't be read (those stay null in the recipe).
    public List<string> LowConfidence { get; } = [];
    /// Per-field confidence 0..1 for every field that was read.
    public Dictionary<string, double> Confidence { get; } = [];
    public int FieldCount => Confidence.Count;
    public string SegmentText { get; set; } = "";
}

/// Lenient recipe parser for OCR'd screenshots (TikTok / Instagram overlays, Fuji X Weekly cards, camera menus).
/// Label-anchored: finds setting labels anywhere in the text (with or without colons, abbreviations, OCR-mangled
/// letters) and reads each value up to the next label. Pure and offline; see SelfTest for the fixtures.
public static partial class RecipeTextParser
{
    /// Minimum settings for a block to count as a recipe (film simulation + 1, or any 3).
    public const int MinFields = 3;

    enum Key { FilmSim, Mono, Grain, GrainRough, GrainSize, Cce, Ccb, Skin, Wb, WbShift, Kelvin, Dr, Drp, H, S, ToneCurve,
        Color, Sharp, Nr, Clarity, Iso, Ev }

    [Flags] enum F { None = 0, Colon = 1, Number = 2, Exact = 4 }

    static readonly (string alias, Key key, F flags)[] Aliases =
    [
        ("film simulation", Key.FilmSim, F.None), ("film sim", Key.FilmSim, F.None), ("simulation", Key.FilmSim, F.None),
        ("film", Key.FilmSim, F.Colon), ("sim", Key.FilmSim, F.Colon | F.Exact),
        ("monochromatic color", Key.Mono, F.None), ("monochromatic colour", Key.Mono, F.None), ("monochrome color", Key.Mono, F.None),
        ("mono color", Key.Mono, F.None), ("toning", Key.Mono, F.Colon),
        ("grain effect roughness", Key.GrainRough, F.None), ("grain roughness", Key.GrainRough, F.None),
        ("grain effect size", Key.GrainSize, F.None), ("grain size", Key.GrainSize, F.None),
        ("grain effect", Key.Grain, F.None), ("grain", Key.Grain, F.None),
        ("color chrome fx blue", Key.Ccb, F.None), ("colour chrome fx blue", Key.Ccb, F.None), ("color chrome effect blue", Key.Ccb, F.None),
        ("color chrome blue", Key.Ccb, F.None), ("colour chrome blue", Key.Ccb, F.None), ("colour chrome effect blue", Key.Ccb, F.None),
        ("color chrome fxb", Key.Ccb, F.None), ("colour chrome fxb", Key.Ccb, F.None), ("chrome fx blue", Key.Ccb, F.None), ("cc fx blue", Key.Ccb, F.Exact),
        ("ccfx blue", Key.Ccb, F.Exact), ("cc fxb", Key.Ccb, F.Exact), ("ccfxb", Key.Ccb, F.Exact), ("fx blue", Key.Ccb, F.Exact),
        ("ccb", Key.Ccb, F.Exact), ("fxb", Key.Ccb, F.Exact | F.Colon),
        ("color chrome effect", Key.Cce, F.None), ("colour chrome effect", Key.Cce, F.None), ("color chrome", Key.Cce, F.None),
        ("colour chrome", Key.Cce, F.None), ("cc effect", Key.Cce, F.Exact), ("cce", Key.Cce, F.Exact), ("cc", Key.Cce, F.Exact | F.Colon),
        ("smooth skin effect", Key.Skin, F.None), ("smooth skin", Key.Skin, F.None),
        ("white balance shift", Key.WbShift, F.None), ("wb shift", Key.WbShift, F.Exact), ("shift", Key.WbShift, F.Colon),
        ("white balance", Key.Wb, F.None), ("white bal", Key.Wb, F.None), ("w/b", Key.Wb, F.Exact), ("awb", Key.Wb, F.Exact | F.Colon), ("wb", Key.Wb, F.Exact),
        ("kelvin", Key.Kelvin, F.Number),
        ("d-range priority", Key.Drp, F.None), ("d range priority", Key.Drp, F.None), ("dynamic range priority", Key.Drp, F.None),
        ("drp", Key.Drp, F.Exact),
        ("dynamic range", Key.Dr, F.None), ("dr", Key.Dr, F.Exact),
        ("tone curve", Key.ToneCurve, F.None),
        ("highlight tone", Key.H, F.None), ("highlights", Key.H, F.None), ("highlight", Key.H, F.None), ("hl", Key.H, F.Exact | F.Number),
        ("h", Key.H, F.Exact | F.Number),
        ("shadow tone", Key.S, F.None), ("shadows", Key.S, F.None), ("shadow", Key.S, F.None), ("sh", Key.S, F.Exact | F.Number),
        ("s", Key.S, F.Exact | F.Number),
        ("high iso noise reduction", Key.Nr, F.None), ("high iso nr", Key.Nr, F.None), ("iso nr", Key.Nr, F.Exact),
        ("noise reduction", Key.Nr, F.None), ("nr", Key.Nr, F.Exact), ("noise", Key.Nr, F.None),
        ("color", Key.Color, F.None), ("colour", Key.Color, F.None), ("saturation", Key.Color, F.None), ("sat", Key.Color, F.Exact | F.Number),
        ("sharpness", Key.Sharp, F.None), ("sharpening", Key.Sharp, F.None), ("sharp", Key.Sharp, F.None),
        ("clarity", Key.Clarity, F.None),
        ("iso", Key.Iso, F.Exact),
        ("exposure compensation", Key.Ev, F.None), ("exposure comp", Key.Ev, F.None), ("exp comp", Key.Ev, F.None),
        ("exposure", Key.Ev, F.None), ("ev", Key.Ev, F.Exact),
    ];

    static readonly Dictionary<string, Key> GroupKeys = []; // must be initialized before LabelRe
    static readonly Regex LabelRe = BuildLabelRegex();

    static Regex BuildLabelRegex()
    {
        var parts = new List<string>();
        int n = 0;
        foreach (var (alias, key, flags) in Aliases.OrderByDescending(a => a.alias.Length))
        {
            var sb = new StringBuilder();
            bool exact = flags.HasFlag(F.Exact) || alias.Length <= 3;
            foreach (var ch in alias)
            {
                if (ch == ' ') sb.Append(exact ? @"[\s\-_.]?" : @"[\s\-_.]*");
                else if (ch == '-') sb.Append(@"[\s\-]?");
                else if (ch == '/') sb.Append(@"\s?/?\s?");
                else if (!exact && (ch == 'i' || ch == 'l')) sb.Append(@"[il1|!]");
                else if (!exact && ch == 'o') sb.Append("[o0]");
                else sb.Append(Regex.Escape(ch.ToString()));
            }
            string tail = flags.HasFlag(F.Number)
                ? @"(?=\s*[:=]?\s*(?:[+\-±]|t(?=\s?\d))?\s*(?:\d|[o](?![a-z])|\.\d|½))"
                : @"(?![a-z])";
            if (flags.HasFlag(F.Colon)) tail += @"(?=\s*[:=])";
            var g = "k" + n++;
            GroupKeys[g] = key;
            // Single letters (H, S) and short tags must not follow '-' or '/': "X-H2", "X-S20" are camera models.
            string guard = flags.HasFlag(F.Number) && alias.Length <= 2 ? @"(?<![a-z0-9\-])" : @"(?<![a-z0-9])";
            parts.Add($"(?<{g}>{guard}{sb}{tail})");
        }
        return new Regex(string.Join("|", parts), RegexOptions.IgnoreCase | RegexOptions.CultureInvariant | RegexOptions.Compiled);
    }

    sealed record Label(Key Key, int Start, int End);

    static List<Label> FindLabels(string text)
    {
        var list = new List<Label>();
        foreach (Match m in LabelRe.Matches(text))
        {
            foreach (var (g, key) in GroupKeys)
                if (m.Groups[g].Success) { list.Add(new Label(key, m.Index, m.Index + m.Length)); break; }
        }
        return list;
    }

    // ---------------- normalization ----------------

    /// Unicode dashes → '-', full-width punctuation → ASCII, emoji / bullets → space, collapse spaces. Keeps line breaks.
    public static string Normalize(string text)
    {
        var sb = new StringBuilder(text.Length);
        foreach (var c0 in text.Replace("\r\n", "\n").Replace('\r', '\n'))
        {
            char c = c0 switch
            {
                '−' or '–' or '—' or '‒' or '―' or '‐' or '‑' or '﹣' or '－' or '⁻' => '-',
                '＋' or '⁺' or '✚' => '+',
                '：' or '﹕' or '∶' => ':',
                ' ' or ' ' or ' ' or ' ' or '\t' => ' ',
                '’' or '‘' or '`' or '´' => '\'',
                '“' or '”' => '"',
                '，' => ',',
                '／' => '/',
                _ => c0,
            };
            if (char.IsLetterOrDigit(c) || c == '\n' || " +-.,:/&%½()'\"#@=±|!".Contains(c)) sb.Append(c);
            else if (char.IsLowSurrogate(c)) continue;
            else sb.Append(' ');
        }
        var s = sb.ToString();
        // "-|" / "+l" / "- I" → "-1" (OCR reads 1 as l, I or |), only right after a sign.
        s = SignOneRe().Replace(s, "${1}${2}l"); // Fix() turns "-l" into "-1" later and flags it
        // "H +1 / S 0" read as "H +1 Is O": the slash became "I".
        s = SlashSRe().Replace(s, " / $1 ");
        s = s.Replace('|', ' ');
        var lines = s.Split('\n').Select(l => SpacesRe().Replace(l, " ").Trim());
        return string.Join("\n", lines);
    }

    // ---------------- entry point ----------------

    public static List<ParsedRecipe> Parse(string text) =>
        Parse(text.Split('\n').Select(l => new OcrRow(l, 0)).ToList());

    /// Parse OCR rows (text + text height, for the title guess). Returns one entry per recipe found; if nothing parses,
    /// one entry with Recipe = null.
    public static List<ParsedRecipe> Parse(IReadOnlyList<OcrRow> rows)
    {
        var lines = rows.Select(r => new OcrRow(Normalize(r.Text).Replace('\n', ' '), r.Height))
            .Where(r => r.Text.Length > 0).ToList();
        if (lines.Count == 0) return [new ParsedRecipe()];

        var text = string.Join("\n", lines.Select(l => l.Text));
        var lineStarts = new List<int>();
        for (int i = 0, pos = 0; i < lines.Count; i++) { lineStarts.Add(pos); pos += lines[i].Text.Length + 1; }
        int LineOf(int pos)
        {
            int idx = lineStarts.BinarySearch(pos);
            return idx >= 0 ? idx : ~idx - 1;
        }

        var labels = FindLabels(text);
        // Settings lines start with a label (after a bullet / number at most); a label word inside a title
        // ("Kodak Color Plus 200") doesn't make it one.
        var labelLines = new HashSet<int>(labels.Where(l =>
        {
            int li = LineOf(l.Start);
            var prefix = text[lineStarts[li]..l.Start];
            return prefix.Length <= 4 && !prefix.Any(char.IsLetter);
        }).Select(l => LineOf(l.Start)));

        // Anchors: "Film Simulation" labels whose value names a film simulation; else bare film-sim lines.
        var anchors = new List<int>(); // line indexes
        for (int i = 0; i < labels.Count; i++)
        {
            if (labels[i].Key != Key.FilmSim) continue;
            var v = ValueOf(text, labels, i, 2);
            if (FilmSim(v).name != null) anchors.Add(LineOf(labels[i].Start));
        }
        anchors = anchors.Distinct().ToList();
        var bareSimLines = new List<int>();
        if (anchors.Count == 0)
        {
            for (int li = 0; li < lines.Count; li++)
            {
                if (labelLines.Contains(li)) continue;
                var words = lines[li].Text.Split(' ', StringSplitOptions.RemoveEmptyEntries);
                if (words.Length > 4) continue;
                var (name, conf) = FilmSim(lines[li].Text);
                if (name != null && conf >= 0.7 && IsWholeSimLine(lines[li].Text)) bareSimLines.Add(li);
            }
            anchors = bareSimLines;
        }

        // Segments: one per anchor (with the title lines just above it), or the whole text.
        var segments = new List<(int fromLine, int toLine, int anchorLine)>();
        if (anchors.Count <= 1) segments.Add((0, lines.Count, anchors.Count == 1 ? anchors[0] : -1));
        else
        {
            var starts = new List<int>();
            for (int k = 0; k < anchors.Count; k++)
            {
                int s = anchors[k];
                if (k > 0)
                {
                    // Walk up over title-like lines (no labels) that sit between the previous recipe and this anchor.
                    int floor = anchors[k - 1] + 1;
                    while (s - 1 >= floor && !labelLines.Contains(s - 1) && IsTitleLike(lines[s - 1].Text) && anchors[k] - (s - 1) <= 3) s--;
                }
                starts.Add(k == 0 ? 0 : s);
            }
            for (int k = 0; k < anchors.Count; k++)
                segments.Add((starts[k], k + 1 < anchors.Count ? starts[k + 1] : lines.Count, anchors[k]));
        }

        var results = new List<ParsedRecipe>();
        foreach (var (from, to, anchorLine) in segments)
        {
            var segLines = lines.Skip(from).Take(to - from).ToList();
            var segText = string.Join("\n", segLines.Select(l => l.Text));
            var pr = ParseSegment(segText, bareSimLines.Contains(anchorLine) ? anchorLine - from : -1);
            pr.Name = GuessName(segLines, labelLines.Select(l => l - from).Where(l => l >= 0 && l < segLines.Count).ToHashSet(),
                bareSimLines.Contains(anchorLine) ? anchorLine - from : -1);
            if (pr.Recipe != null) pr.Recipe.Name = pr.Name;
            results.Add(pr);
        }
        var good = results.Where(r => r.Recipe != null).ToList();
        if (good.Count > 0) return good;
        // Nothing parsed: one empty entry (keep the name guess for the UI's message).
        return [new ParsedRecipe { Name = results.FirstOrDefault()?.Name, SegmentText = text }];
    }

    static bool IsWholeSimLine(string line)
    {
        var s = Regex.Replace(line.ToLowerInvariant(), @"\b(fuji(film)?|film|sim(ulation)?|recipe|base|:)\b", " ");
        return s.Count(char.IsLetter) <= 24;
    }

    /// Value text of label i: up to the next label, at most maxLines non-empty lines; leading ':' / '=' removed.
    static string ValueOf(string text, List<Label> labels, int i, int maxLines)
    {
        int end = i + 1 < labels.Count ? labels[i + 1].Start : text.Length;
        var v = text[labels[i].End..end];
        v = v.TrimStart(' ', ':', '=', '.');
        if (v.StartsWith("- ") && v.Length > 2 && "+-".Contains(v[2])) v = v[2..]; // "Color - +2"
        var parts = v.Split('\n').Select(p => p.Trim()).ToList();
        // Skip leading empty lines (value on the next line), then keep up to maxLines non-empty lines.
        var kept = new List<string>();
        foreach (var p in parts)
        {
            if (p.Length == 0) { if (kept.Count > 0) break; continue; }
            kept.Add(p);
            if (kept.Count >= maxLines) break;
        }
        return string.Join("\n", kept).Trim(' ', ',', ';', '/', '&');
    }

    // ---------------- one recipe ----------------

    static ParsedRecipe ParseSegment(string seg, int bareSimLine)
    {
        var pr = new ParsedRecipe { SegmentText = seg };
        var r = new Recipe { Tags = [], Notes = "", Source = "Screenshot" };
        var labels = FindLabels(seg);

        // Same key repeated on the same line inside its own value (e.g. "ISO: Auto up to ISO 6400"): merge.
        for (int i = 1; i < labels.Count; i++)
        {
            if (labels[i].Key == labels[i - 1].Key && !seg[labels[i - 1].End..labels[i].Start].Contains('\n'))
            {
                labels[i - 1] = labels[i - 1] with { End = labels[i - 1].End };
                labels.RemoveAt(i); i--;
                // (value of the first now runs over the second label's text)
            }
        }

        var seen = new HashSet<string>();      // fields whose label was seen
        void Set(string field, double conf)
        {
            if (pr.Confidence.ContainsKey(field)) return;
            pr.Confidence[field] = Math.Round(conf, 2);
        }
        bool Has(string field) => pr.Confidence.ContainsKey(field);

        if (bareSimLine >= 0)
        {
            var line = seg.Split('\n')[bareSimLine];
            var (name, conf) = FilmSim(line);
            if (name != null) { r.FilmSim = name; Set("filmSim", conf); }
        }

        for (int i = 0; i < labels.Count; i++)
        {
            var key = labels[i].Key;
            string v = ValueOf(seg, labels, i, 2);
            string first = v.Split('\n')[0];
            switch (key)
            {
                case Key.FilmSim:
                    {
                        seen.Add("filmSim");
                        if (Has("filmSim")) break;
                        var (name, conf) = FilmSim(v);
                        if (name != null) { r.FilmSim = name; Set("filmSim", conf); }
                        break;
                    }
                case Key.Mono:
                    {
                        var (wc, mg, conf) = Mono(v);
                        if (wc != null && !Has("monoWC")) { r.MonoWC = wc; Set("monoWC", conf); }
                        if (mg != null && !Has("monoMG")) { r.MonoMG = mg; Set("monoMG", conf); }
                        break;
                    }
                case Key.Grain or Key.GrainRough or Key.GrainSize:
                    {
                        seen.Add("grainRoughness");
                        var (rough, size, conf) = Grain(v);
                        if (key != Key.GrainSize && rough != null && !Has("grainRoughness"))
                        {
                            r.GrainRoughness = rough; Set("grainRoughness", conf);
                            if (rough == "Off" && !Has("grainSize")) { r.GrainSize = null; }
                        }
                        if (key != Key.GrainRough && size != null && !Has("grainSize")) { r.GrainSize = size; Set("grainSize", conf); }
                        if (key == Key.GrainSize && size == null) seen.Add("grainSize");
                        break;
                    }
                case Key.Cce: Strength(first, "colorChrome", s => r.ColorChrome = s); break;
                case Key.Ccb: Strength(first, "colorChromeFxBlue", s => r.ColorChromeFxBlue = s); break;
                case Key.Skin: Strength(first, "smoothSkin", s => r.SmoothSkin = s); break;
                case Key.Drp:
                    {
                        seen.Add("dRangePriority");
                        var (s, conf) = Level(first, ["off", "auto", "weak", "strong"]);
                        if (s != null && !Has("dRangePriority")) { r.DRangePriority = s; Set("dRangePriority", conf); }
                        break;
                    }
                case Key.Dr:
                    {
                        seen.Add("dynamicRange");
                        var (s, conf) = DynamicRange(first);
                        if (s != null && !Has("dynamicRange")) { r.DynamicRange = s; Set("dynamicRange", conf); }
                        break;
                    }
                case Key.Wb or Key.Kelvin:
                    {
                        seen.Add("wbMode");
                        WhiteBalance(key == Key.Kelvin ? "Kelvin " + v : v, r, pr, Set, Has);
                        break;
                    }
                case Key.WbShift:
                    Shift(v, r, Set, Has);
                    break;
                case Key.H: Tone(first, "highlight", -2, 4, 0.5, d => r.Highlight = d); break;
                case Key.S: Tone(first, "shadow", -2, 4, 0.5, d => r.Shadow = d); break;
                case Key.ToneCurve:
                    {
                        // "Tone Curve: -1 / +0.5" without H / S letters.
                        var nums = NumAllRe().Matches(Fix(first).text).Select(m => m.Value).ToList();
                        if (nums.Count >= 2 && !Has("highlight") && !Has("shadow"))
                        {
                            Tone(nums[0], "highlight", -2, 4, 0.5, d => r.Highlight = d, 0.8);
                            Tone(nums[1], "shadow", -2, 4, 0.5, d => r.Shadow = d, 0.8);
                        }
                        break;
                    }
                case Key.Color: Tone(first, "color", -4, 4, 1, d => r.Color = d); break;
                case Key.Sharp: Tone(first, "sharpness", -4, 4, 1, d => r.Sharpness = d); break;
                case Key.Nr: Tone(first, "highIsoNR", -4, 4, 1, d => r.HighIsoNR = (int)d); break;
                case Key.Clarity: Tone(first, "clarity", -5, 5, 1, d => r.Clarity = d); break;
                case Key.Iso:
                    {
                        seen.Add("iso");
                        var s = RawText(first);
                        if (s.Length > 0 && s.Any(char.IsLetterOrDigit) && !Has("iso")) { r.Iso = s; Set("iso", 1); }
                        break;
                    }
                case Key.Ev:
                    {
                        seen.Add("exposureCompensation");
                        var (s, changed) = Fix(RawText(first));
                        if (s.Length > 0 && s.Any(char.IsDigit) && !Has("exposureCompensation"))
                        { r.ExposureCompensation = s; Set("exposureCompensation", changed ? 0.7 : 1); }
                        break;
                    }
            }

            void Strength(string val, string field, Action<string> assign)
            {
                seen.Add(field);
                var (s, conf) = Level(val, ["off", "weak", "strong"]);
                if (s != null && !Has(field)) { assign(s); Set(field, conf); }
            }

            void Tone(string val, string field, double min, double max, double step, Action<double> assign, double baseConf = 1)
            {
                seen.Add(field);
                if (Has(field)) return;
                var (num, conf) = Number(val, min, max, step, signMatters: true);
                if (num != null) { assign(num.Value); Set(field, Math.Min(conf, baseConf)); }
            }
        }

        // WB shift written away from the WB label ("R+2 B-4" on its own line): search the whole block for a red AND blue pair.
        if (!Has("wbRed") && !Has("wbBlue")) Shift(seg, r, Set, Has, requireBoth: true, baseConf: 0.8);
        if (r.WbMode == null && r.Kelvin != null) { r.WbMode = "Kelvin"; Set("wbMode", 0.8); }
        // Half a WB shift ("R : 4 B :" where OCR dropped the "-4"): flag the missing half.
        if (Has("wbRed") != Has("wbBlue")) seen.Add(Has("wbRed") ? "wbBlue" : "wbRed");

        foreach (var (field, conf) in pr.Confidence) if (conf < 0.9) pr.LowConfidence.Add(field);
        foreach (var field in seen) if (!pr.Confidence.ContainsKey(field) && !pr.LowConfidence.Contains(field)) pr.LowConfidence.Add(field);

        // Notes: sentence-like lines after the first setting that don't start with a label
        // ("I have a Tiffen Black Pro-Mist 1/8 filter on at all times").
        {
            var segLines = seg.Split('\n');
            int pos = 0, firstLabelPos = labels.Count > 0 ? labels[0].Start : int.MaxValue;
            var notes = new List<string>();
            foreach (var line in segLines)
            {
                int start = pos; pos += line.Length + 1;
                if (start <= firstLabelPos) continue;
                bool startsWithLabel = labels.Any(l => l.Start == start);
                int words = line.Split(' ', StringSplitOptions.RemoveEmptyEntries).Length;
                if (!startsWithLabel && words >= 5 && line.Count(char.IsLetter) >= 15) notes.Add(SentenceCase(line));
            }
            if (notes.Count > 0) r.Notes = string.Join("\n", notes);
        }

        int fields = pr.Confidence.Keys.Count(k => k is not ("iso" or "exposureCompensation"));
        bool enough = fields >= MinFields || (r.FilmSim != null && fields >= 2);
        pr.Recipe = enough ? r : null;
        if (!enough) { pr.Confidence.Clear(); pr.LowConfidence.Clear(); }
        return pr;
    }

    static string RawText(string s)
    {
        s = s.Trim(' ', ',', ';', ':', '-', '.');
        return s.Length > 60 ? s[..60].TrimEnd() : s;
    }

    // ---------------- value parsers ----------------

    /// OCR fix-ups for numeric values only: "t2" → "+2", "-O" → "-0", "-l" → "-1", "1,5" → "1.5", "½" → ".5".
    static (string text, bool changed) Fix(string v)
    {
        var s = v.Replace(" ½", ".5").Replace("½", ".5");
        s = HalfRe().Replace(s, "$1.5");
        var orig = s;
        s = PlusTRe().Replace(s, "+");
        s = SignORe().Replace(s, "0");
        s = SignLRe().Replace(s, "1");
        s = DigitORe().Replace(s, "0");
        s = LoneORe().Replace(s, "0");
        s = LoneLRe().Replace(s, "1");
        s = CommaHalfRe().Replace(s, ".");
        return (s, s != orig);
    }

    static (double? value, double conf) Number(string v, double min, double max, double step, bool signMatters)
    {
        var (s, changed) = Fix(v);
        if (PlusMinusZeroRe().IsMatch(s)) return (0, changed ? 0.7 : 1);
        var m = NumRe().Match(s);
        // The number must lead the value ("Color: +2"), not sit after words ("Color Plus 200" in a title).
        if (!m.Success || m.Index > 12 || s[..m.Index].Any(char.IsLetter)) return (null, 0);
        if (!double.TryParse(m.Groups[2].Value, NumberStyles.Float, CultureInfo.InvariantCulture, out var d)) return (null, 0);
        bool signed = m.Groups[1].Success && m.Groups[1].Length > 0;
        if (m.Groups[1].Value == "-") d = -d;
        double conf = changed ? 0.7 : 1;
        if (signMatters && !signed && d != 0) conf = Math.Min(conf, 0.6); // a dropped minus is the silent failure
        double snapped = Math.Round(d / step) * step;
        if (Math.Abs(snapped - d) > 1e-9) conf = Math.Min(conf, 0.6);
        double clamped = Math.Clamp(snapped, min, max);
        if (clamped != snapped) conf = Math.Min(conf, 0.5);
        return (clamped, conf);
    }

    static string Squash(string s) => new(s.ToLowerInvariant().Where(char.IsLetterOrDigit).ToArray());

    /// Letters-only squash with OCR digit→letter fixes ("0ff" → "off", "5trong" → "strong", "c1assic" → "classic").
    static string SquashLetters(string s)
    {
        var sb = new StringBuilder();
        foreach (var c in s.ToLowerInvariant().Replace("vv", "w"))
        {
            char x = c switch { '0' => 'o', '1' or '|' or '!' => 'l', '5' => 's', '8' => 'b', _ => c };
            if (char.IsLetter(x)) sb.Append(x);
        }
        return sb.ToString();
    }

    static (string? value, double conf) Level(string v, string[] options)
    {
        var tokens = Regex.Split(v.ToLowerInvariant(), @"[^a-z0-9|!]+").Where(t => t.Length > 0).Take(3).Select(SquashLetters).ToList();
        if (tokens.Count == 0) return (null, 0);
        var t = tokens[0];
        if (t is "n" or "na" or "none" or "no" or "nil" && options.Contains("off")) return ("Off", 1);
        foreach (var o in options)
            if (t == o || (t.StartsWith(o) && t.Length <= o.Length + 2)) return (Cap(o), 1);
        foreach (var o in options)
            if (o.Length >= 3 && t.Length >= 2 && Lev(t, o) <= (o.Length >= 5 ? 2 : 1)) return (Cap(o), 0.7);
        if (options.Contains("off") && t is "of" or "oft" or "otf" or "ofr" or "oif") return ("Off", 0.7);
        return (null, 0);
    }

    static string Cap(string o) => char.ToUpperInvariant(o[0]) + o[1..];

    static (string? rough, string? size, double conf) Grain(string v)
    {
        var tokens = Regex.Split(v.Split('\n')[0].ToLowerInvariant() + " " + (v.Contains('\n') ? v.Split('\n')[1].ToLowerInvariant() : ""),
            @"[^a-z0-9|!]+").Where(t => t.Length > 0).Select(SquashLetters).Where(t => t.Length > 0).Take(5).ToList();
        if (tokens.Count == 0) return (null, null, 0);
        double conf = 1;
        string? rough = null, size = null;
        var t0 = tokens[0];
        if (t0 is "off" or "none" or "no" or "n" or "na" || (t0 is "of" or "oft" or "otf" or "ofr")) return ("Off", null, t0 is "off" or "none" or "no" ? 1 : 0.7);
        foreach (var t in tokens)
        {
            if (rough == null)
            {
                if (t.StartsWith("weak")) { rough = "Weak"; continue; }
                if (t.StartsWith("strong")) { rough = "Strong"; continue; }
                if (t.Length >= 3 && Lev(t, "weak") <= 1) { rough = "Weak"; conf = 0.7; continue; }
                if (t.Length >= 4 && Lev(t, "strong") <= 2) { rough = "Strong"; conf = 0.7; continue; }
                if (t == "w") { rough = "Weak"; conf = 0.7; continue; }
            }
            if (size == null)
            {
                if (t.StartsWith("small") || t == "sm") { size = "Small"; continue; }
                if (t.StartsWith("large") || t == "lg" || t == "big") { size = "Large"; continue; }
                if (t.Length >= 3 && Lev(t, "small") <= 1) { size = "Small"; conf = Math.Min(conf, 0.7); continue; }
                if (t.Length >= 3 && Lev(t, "large") <= 1) { size = "Large"; conf = Math.Min(conf, 0.7); continue; }
                if (rough != null && t == "s") { size = "Small"; conf = Math.Min(conf, 0.8); continue; }
                if (rough != null && t == "l") { size = "Large"; conf = Math.Min(conf, 0.8); continue; }
            }
            if (rough != null && size != null) break;
        }
        // "Small" / "Large" alone: only a size (from a "Grain Size" label).
        return (rough, size, conf);
    }

    static (string? dr, double conf) DynamicRange(string v)
    {
        var (s, changed) = Fix(v);
        var low = s.ToLowerInvariant();
        if (Regex.IsMatch(low, @"^\W*(dr\W*)?auto")) return ("DR-Auto", 1);
        var m = Regex.Match(low, @"(?<!\d)(100|200|400)(?!\d)");
        if (m.Success && m.Index <= 8) return ("DR" + m.Value, changed ? 0.7 : 1);
        var o = Regex.Match(low, @"(?<![a-z\d])([124])[o0]{2}(?!\d)");
        if (o.Success && o.Index <= 8) return ("DR" + o.Groups[1].Value + "00", 0.7);
        return (null, 0);
    }

    static (int? wc, int? mg, double conf) Mono(string v)
    {
        var (s, changed) = Fix(v);
        int? wc = null, mg = null;
        // "WC +2 MG -1" (label first) wins over "+2 WC" (number first).
        int? Pick(string tag)
        {
            var lf = Regex.Match(s, tag + @"\s*:?\s*([+-]?\d+(?:\.\d+)?)", RegexOptions.IgnoreCase);
            if (lf.Success) return ToInt(lf.Groups[1].Value);
            var nf = Regex.Match(s, @"([+-]?\d+(?:\.\d+)?)\s*" + tag, RegexOptions.IgnoreCase);
            return nf.Success ? ToInt(nf.Groups[1].Value) : null;
        }
        wc = Pick("WC");
        mg = Pick("MG");
        double conf = changed ? 0.7 : 1;
        if (wc == null && mg == null && SquashLetters(s).StartsWith("off")) { wc = 0; mg = 0; }
        if (wc is int w && (w < -9 || w > 9)) { wc = Math.Clamp(w, -9, 9); conf = 0.5; }
        if (mg is int g && (g < -9 || g > 9)) { mg = Math.Clamp(g, -9, 9); conf = 0.5; }
        return (wc, mg, conf);
    }

    static int? ToInt(string s) => double.TryParse(s.Replace("+", "").Replace(" ", ""), NumberStyles.Float, CultureInfo.InvariantCulture, out var d) ? (int)Math.Round(d) : null;

    static void WhiteBalance(string v, Recipe r, ParsedRecipe pr, Action<string, double> set, Func<string, bool> has)
    {
        var (fixedText, changed) = Fix(v);
        var low = fixedText.ToLowerInvariant();
        // Kelvin: "5200K", "5,200 K", "5.200K", "52OOK", "Kelvin 5200".
        var digits = KelvinOcrRe().Replace(low, m => m.Value.Replace('o', '0').Replace('l', '1'));
        var k = KelvinRe().Match(digits);
        int? kelvin = null;
        if (k.Success) kelvin = int.Parse(k.Groups[1].Value + k.Groups[2].Value, CultureInfo.InvariantCulture);
        else if (low.Contains("kelvin") && Regex.Match(digits, @"(?<!\d)(\d{4,5})(?!\d)") is { Success: true } kb)
            kelvin = int.Parse(kb.Groups[1].Value, CultureInfo.InvariantCulture);
        if (kelvin != null && !has("kelvin"))
        {
            double conf = changed || digits != low ? 0.7 : 1;
            int c = Math.Clamp(kelvin.Value, 2500, 10000);
            if (c != kelvin) conf = 0.5;
            r.Kelvin = c; set("kelvin", conf);
            if (!has("wbMode")) { r.WbMode = "Kelvin"; set("wbMode", 1); }
        }
        if (!has("wbMode"))
        {
            var m = SquashLetters(low.Split('\n')[0]);
            string? mode =
                m.StartsWith("autowhite") || m.StartsWith("whitepriority") || m.StartsWith("awbwhite") ? "Auto White Priority" :
                m.StartsWith("autoambi") || m.StartsWith("ambience") || m.StartsWith("ambiance") || m.StartsWith("awbambi") ? "Auto Ambience Priority" :
                m.StartsWith("auto") || m.StartsWith("awb") ? "Auto" :
                m.StartsWith("daylight") || m.StartsWith("fine") || m.StartsWith("sunny") || m.StartsWith("sun") ? "Daylight" :
                m.StartsWith("shade") || m.StartsWith("cloudy") ? "Shade" :
                m.StartsWith("incandescent") || m.StartsWith("tungsten") ? "Incandescent" :
                m.StartsWith("fluorescent") ? (low.Contains('3') ? "Fluorescent 3" : low.Contains('2') ? "Fluorescent 2" : "Fluorescent 1") :
                m.StartsWith("underwater") ? "Underwater" :
                m.StartsWith("kelvin") ? "Kelvin" : null;
            if (mode == null && m.Length >= 5)
            {
                foreach (var (word, md) in new[] { ("daylight", "Daylight"), ("shade", "Shade"), ("incandescent", "Incandescent"), ("fluorescent", "Fluorescent 1") })
                    if (Lev(m[..Math.Min(m.Length, word.Length)], word) <= 2) { mode = md; set("wbMode", 0.7); break; }
            }
            if (mode != null) { r.WbMode = mode; set("wbMode", 1); }
        }
        Shift(v, r, set, has);
    }

    /// WB shift. Two styles: number first ("+2 Red & -4 Blue", "+2R -4B") or letter first ("R+2 B-4", "Red 2 Blue -4");
    /// whichever appears first in the text decides.
    static void Shift(string v, Recipe r, Action<string, double> set, Func<string, bool> has, bool requireBoth = false, double baseConf = 1)
    {
        var (s, changed) = Fix(v);
        var nf = ShiftNumFirstRe().Matches(s);
        var lf = ShiftLetterFirstRe().Matches(s);
        int nfAt = nf.Count > 0 ? nf[0].Index : int.MaxValue, lfAt = lf.Count > 0 ? lf[0].Index : int.MaxValue;
        if (nfAt == int.MaxValue && lfAt == int.MaxValue) return;
        bool numberFirst = nfAt < lfAt;
        int? red = null, blue = null;
        foreach (Match m in numberFirst ? nf : lf)
        {
            string sign = numberFirst ? m.Groups[1].Value : m.Groups[2].Value;
            string num = numberFirst ? m.Groups[2].Value : m.Groups[3].Value;
            string which = (numberFirst ? m.Groups[3].Value : m.Groups[1].Value).ToLowerInvariant();
            int n = int.Parse(num, CultureInfo.InvariantCulture) * (sign == "-" ? -1 : 1);
            if (which.StartsWith('r')) red ??= n; else blue ??= n;
        }
        if (requireBoth && (red == null || blue == null)) return;
        double conf = Math.Min(baseConf, changed ? 0.7 : 1);
        if (red != null && !has("wbRed")) { int c = Math.Clamp(red.Value, -9, 9); r.WbRed = c; set("wbRed", c != red ? 0.5 : conf); }
        if (blue != null && !has("wbBlue")) { int c = Math.Clamp(blue.Value, -9, 9); r.WbBlue = c; set("wbBlue", c != blue ? 0.5 : conf); }
    }

    /// Film simulation from a value ("Classic Neg", "CLASSIC NEGATIVE", "c1assic chrome", "Acros + R", "Reala Ace").
    public static (string? name, double conf) FilmSim(string v)
    {
        var line = v.Split('\n')[0];
        var low = line.ToLowerInvariant().Replace("+", " plus ");
        low = Regex.Replace(low, @"\(([^)]*)\)", " $1 ");
        low = Regex.Replace(low, @"^\W*((fuji(film)?|film|simulation|sim|base)\W+)+", "");
        low = SpacesRe().Replace(low, " ").Trim();

        var mono = Regex.Match(low, @"^(acros|acr0s|monochrome|monochr0me|mono)\s*(?:plus\s*|-\s*|\s)?(ye|yellow|y|r|red|g|green)?(?![a-z])");
        if (mono.Success)
        {
            bool acros = mono.Groups[1].Value.StartsWith("acr");
            string baseName = acros ? "Acros" : "Monochrome";
            string f = mono.Groups[2].Value;
            string suffix = f.StartsWith('y') ? "+Ye" : f.StartsWith('r') ? "+R" : f.StartsWith('g') ? "+G" : "";
            return (baseName + suffix, 1);
        }

        var s = SquashLetters(low);
        if (s.Length < 2) return (null, 0);
        (string prefix, string name)[] map =
        [
            ("eternableachbypass", "Eterna Bleach Bypass"), ("eternabb", "Eterna Bleach Bypass"), ("bleachbypass", "Eterna Bleach Bypass"),
            ("eterna", "Eterna/Cinema"), ("cinema", "Eterna/Cinema"),
            ("classicchrome", "Classic Chrome"), ("classicneg", "Classic Neg."), ("nostalgicneg", "Nostalgic Neg."),
            ("nostalgic", "Nostalgic Neg."), ("realaace", "Reala Ace"), ("reala", "Reala Ace"),
            ("proneghi", "Pro Neg. Hi"), ("pronegstd", "Pro Neg. Std"), ("pronegstandard", "Pro Neg. Std"),
            ("provia", "Provia/Standard"), ("velvia", "Velvia/Vivid"), ("astia", "Astia/Soft"), ("sepia", "Sepia"),
            ("standard", "Provia/Standard"), ("vivid", "Velvia/Vivid"), ("soft", "Astia/Soft"),
        ];
        foreach (var (p, name) in map) if (s.StartsWith(p)) return (name, 1);
        if (s.StartsWith("proneg")) return ("Pro Neg. Std", 0.6);
        // TikTok shorthand, only when it is the whole value.
        var whole = Squash(low);
        switch (whole)
        {
            case "cc": return ("Classic Chrome", 0.7);
            case "cn": return ("Classic Neg.", 0.7);
            case "nn": return ("Nostalgic Neg.", 0.7);
            case "ebb": return ("Eterna Bleach Bypass", 0.7);
        }
        // Fuzzy: OCR typos ("Clasic Chrom", "Nostalgk Neg", "Velvla").
        (string key, string name)[] fuzzy =
        [
            ("classicchrome", "Classic Chrome"), ("classicnegative", "Classic Neg."), ("classicneg", "Classic Neg."),
            ("nostalgicnegative", "Nostalgic Neg."), ("nostalgicneg", "Nostalgic Neg."), ("realaace", "Reala Ace"),
            ("eternableachbypass", "Eterna Bleach Bypass"), ("eterna", "Eterna/Cinema"), ("provia", "Provia/Standard"),
            ("velvia", "Velvia/Vivid"), ("astia", "Astia/Soft"), ("proneghi", "Pro Neg. Hi"), ("pronegstd", "Pro Neg. Std"),
            ("acros", "Acros"), ("monochrome", "Monochrome"), ("sepia", "Sepia"),
        ];
        string? best = null; int bestD = int.MaxValue;
        foreach (var (key, name) in fuzzy)
        {
            int allowed = key.Length >= 10 ? 2 : 1;
            for (int len = key.Length - allowed; len <= key.Length + 1; len++)
            {
                if (len < 4 || len > s.Length) continue;
                int d = Lev(s[..len], key);
                if (d <= allowed && d < bestD) { bestD = d; best = name; }
            }
        }
        return best != null ? (best, 0.7) : (null, 0);
    }

    static int Lev(string a, string b)
    {
        var d = new int[a.Length + 1, b.Length + 1];
        for (int i = 0; i <= a.Length; i++) d[i, 0] = i;
        for (int j = 0; j <= b.Length; j++) d[0, j] = j;
        for (int i = 1; i <= a.Length; i++)
            for (int j = 1; j <= b.Length; j++)
                d[i, j] = Math.Min(Math.Min(d[i - 1, j] + 1, d[i, j - 1] + 1), d[i - 1, j - 1] + (a[i - 1] == b[j - 1] ? 0 : 1));
        return d[a.Length, b.Length];
    }

    // ---------------- name guess ----------------

    static bool IsTitleLike(string line)
    {
        var t = line.Trim();
        if (t.Length < 3 || t.Length > 60) return false;
        if (t.Count(char.IsLetter) < 3) return false;
        if (JunkLineRe().IsMatch(t)) return false;
        var words = t.Split(' ', StringSplitOptions.RemoveEmptyEntries);
        if (words.Length > 8) return false;
        if (words.All(w => w.StartsWith('#') || w.StartsWith('@'))) return false;
        if (t.Count(char.IsDigit) > t.Count(char.IsLetter)) return false;
        return true;
    }

    static string? GuessName(List<OcrRow> lines, HashSet<int> labelLines, int bareSimLine)
    {
        int firstLabel = Enumerable.Range(0, lines.Count).FirstOrDefault(i => labelLines.Contains(i) || i == bareSimLine, lines.Count);
        var candidates = new List<(int idx, string text, double h)>();
        for (int i = 0; i < firstLabel; i++)
        {
            if (!IsTitleLike(lines[i].Text)) continue;
            var c = CleanName(lines[i].Text);
            if (c != null) candidates.Add((i, c, lines[i].Height));
        }
        if (candidates.Count == 0) return null;
        // Biggest text wins (OCR heights); without heights, or a tie within 10%, the first line.
        double maxH = candidates.Max(c => c.h);
        var pick = maxH > 0 ? candidates.First(c => c.h >= maxH * 0.9) : candidates[0];
        return pick.text;
    }

    static string? CleanName(string line)
    {
        var t = line.Replace("#", " ").Replace("@", " ");
        t = FxwParser.CleanTitle(SpacesRe().Replace(t, " ").Trim());
        t = Regex.Replace(t, @"^(?:recipe|no\.?|part)?\s*\d{1,2}\s*[:.)\-]\s+", "", RegexOptions.IgnoreCase);
        t = Regex.Replace(t, @"^(?:(?:my|new|the)\s+)?(?:fuji(?:film)?\s+)?(?:film\s+)?(?:simulation\s+)?recipe\s*[:\-]\s*", "", RegexOptions.IgnoreCase);
        t = Regex.Replace(t, @"\s*[\-:]?\s*(?:a\s+)?(?:fuji(?:film)?\s+)?(?:x-?e5\s+)?(?:film\s+)?(?:simulation\s+)?recipe\s*$", "", RegexOptions.IgnoreCase);
        t = t.Trim(' ', '-', ':', '"', '\'', ',', '.');
        if (t.Count(char.IsLetter) < 3) return null;
        if (t.Length > 40) t = t[..40].TrimEnd();
        return TitleCase(t);
    }

    /// ALL-CAPS overlay text → "Eddy's Point & Shoot"; mixed-case text is kept as written.
    static string TitleCase(string t)
    {
        if (t.Any(char.IsLower)) return t;
        var words = t.Split(' ').Select(w =>
        {
            if (w.Length == 0) return w;
            if (Regex.IsMatch(w, @"^(X-?[A-Z0-9]+|[A-Z]{1,3}\d+|\d.*|II|III|IV|VI?|XE5)$")) return w; // X-E5, DR400, 800T, IV
            var low = w.ToLowerInvariant();
            int i = low.IndexOf(low.FirstOrDefault(char.IsLetter));
            return i < 0 ? low : low[..i] + char.ToUpperInvariant(low[i]) + low[(i + 1)..];
        });
        return string.Join(" ", words);
    }

    static string SentenceCase(string t)
    {
        if (t.Any(char.IsLower)) return t;
        var low = t.ToLowerInvariant();
        low = Regex.Replace(low, @"(?<![a-z])i(?![a-z])", "I");
        int i = low.IndexOf(low.FirstOrDefault(char.IsLetter));
        return i < 0 ? low : low[..i] + char.ToUpperInvariant(low[i]) + low[(i + 1)..];
    }

    // ---------------- regexes ----------------
    [GeneratedRegex(@"[ ]{2,}")] private static partial Regex SpacesRe();
    [GeneratedRegex(@"([+\-])(\s?)[|lI](?![a-zA-Z])")] private static partial Regex SignOneRe();
    [GeneratedRegex(@"(?<=\d)\s+[I|l1]([sShH])\s+(?=[+\-]?\s?[0-9oO])")] private static partial Regex SlashSRe();
    [GeneratedRegex(@"(\d)\s+1/2(?!\d)")] private static partial Regex HalfRe();
    [GeneratedRegex(@"(?<![A-Za-z])[tT](?=\s?[0-9])|(?<=(?:^|[^A-Za-z])[RrBbHhSs])t(?=[0-9])")] private static partial Regex PlusTRe();
    [GeneratedRegex(@"(?<=[+\-]\s?)[oO](?![a-zA-Z]{2})")] private static partial Regex SignORe();
    [GeneratedRegex(@"(?<=[+\-]\s?)[lI|!](?![a-zA-Z]{2})")] private static partial Regex SignLRe();
    [GeneratedRegex(@"(?<=\d)[oO]|[oO](?=\d)")] private static partial Regex DigitORe();
    [GeneratedRegex(@"(?<![A-Za-z])[oO](?![A-Za-z])")] private static partial Regex LoneORe();
    [GeneratedRegex(@"(?<![A-Za-z])[lI|](?![A-Za-z])(?=\s*$|\s*[,;/]|\s+\D)")] private static partial Regex LoneLRe();
    [GeneratedRegex(@"(?<=\d),(?=5(?!\d))")] private static partial Regex CommaHalfRe();
    [GeneratedRegex(@"^\W*(?:±|\+\s?/\s?-|\+-)\s?0(?!\d)")] private static partial Regex PlusMinusZeroRe();
    [GeneratedRegex(@"([+\-])?\s?(\d+(?:\.\d+)?|\.\d+)")] private static partial Regex NumRe();
    [GeneratedRegex(@"[+\-]?\s?(?:\d+(?:\.\d+)?|\.\d+)")] private static partial Regex NumAllRe();
    [GeneratedRegex(@"WC\s*:?\s*([+-]?\d+(?:\.\d+)?)|([+-]?\d+(?:\.\d+)?)\s*WC", RegexOptions.IgnoreCase)] private static partial Regex WcRe();
    [GeneratedRegex(@"MG\s*:?\s*([+-]?\d+(?:\.\d+)?)|([+-]?\d+(?:\.\d+)?)\s*MG", RegexOptions.IgnoreCase)] private static partial Regex MgRe();
    [GeneratedRegex(@"\d[\dol,.\s]{2,6}k(?![a-z])")] private static partial Regex KelvinOcrRe();
    [GeneratedRegex(@"(?<![\d.,])(\d{1,2})[,.\s]?(\d{3})\s*k(?![a-z])")] private static partial Regex KelvinRe();
    [GeneratedRegex(@"([+\-]?)\s?(\d{1,2})\s*(red|r|blue|b)(?![a-z])", RegexOptions.IgnoreCase)] private static partial Regex ShiftNumFirstRe();
    [GeneratedRegex(@"(?<![a-z])(red|r|blue|b)(?![a-z])\s*[:=]?\s*([+\-]?)\s?(\d{1,2})(?!\d)", RegexOptions.IgnoreCase)] private static partial Regex ShiftLetterFirstRe();
    [GeneratedRegex(@"^(?:\d{1,2}:\d{2}.*|follow(ing)?|for you|like|share|comment|reply|search|explore|home|inbox|profile|friends|reels?|save|send|more|\d+(\.\d+)?[km]?|.*\b[\w-]+\.(com|net|org|co|io)\b.*|lte|5g|4g|wi-?fi|\d+%|.*\b(likes?|comments?|views?|followers?)\b.*)$", RegexOptions.IgnoreCase)] private static partial Regex JunkLineRe();
}
