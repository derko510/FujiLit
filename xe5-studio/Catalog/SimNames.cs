using System.Text.RegularExpressions;

namespace XE5Studio.Catalog;

/// Display names and cover photos. C# port of tools/fxw-catalog/names.mjs (its CASES table in names.test.mjs is the
/// contract for both). Applied when the catalog loads, so an older data/fxw-catalog.json shows clean names too, and to
/// live Fuji X Weekly posts.
///   "PRO Negative 160C Film Simulation Recipe for Fujifilm X-Trans IV &amp; X-Trans V" -> "PRO Negative 160C"
///   "Using AI to Create Film Simulation Recipes + Urban Dreams X100V (X-Trans IV)" -> "Urban Dreams"
public static class SimNames
{
    const RegexOptions I = RegexOptions.IgnoreCase | RegexOptions.CultureInvariant;
    const string Camera = @"(?:X-?Trans\s*(?:V|IV|III|II|I)\b|X-?(?:Pro|[A-Z]{1,2})\s?\d+\w*|X100\w*|X\d{2,3}\b|GFX\s?\w+|XF\d+)";

    static readonly Regex GenericPrefix = new(@"\b(film simulations?|recipes?|using|creating|create|new|ai)\b", I);
    static readonly Regex CameraRe = new(Camera, I);
    static readonly Regex TrailingCamera = new(@"(?:\s+(?:Fujifilm\s+)?" + Camera + @")+\s*$", I);
    static readonly Regex OnlyCamera = new(@"^(?:Fujifilm\s+)?" + Camera + "$", I);
    static readonly Regex LeadingCamera = new(@"^(?:Fujifilm\s+)?" + Camera + @"\s+(?=\S)", I);
    static readonly Regex FilmSim = new(@"^(?:provia|velvia|astia|acros|eterna|classic chrome|classic neg(?:ative|\.)?|pro neg\.? (?:hi|std)|nostalgic neg(?:ative|\.)?|reala ace|monochrome|sepia)$", I);
    static readonly Regex FilmStock = new(@"\b(kodak|fuji\w*|agfa\w*|ilford|cinestill|lomo\w*|polaroid|konica|ektachrome|kodachrome|portra|superia|sensia|apx|hp5|tri-?x)\b", I);
    static readonly Regex Quotes = new(@"^[“""'‘](.+)[”""'’]$");
    static readonly Regex Spaces = new(@"\s+");

    static string Tidy(string s) => Regex.Replace(Spaces.Replace(s, " "), @"^[\s\-–—:,;!?.]+|[\s\-–—:,;!?]+$", "").Trim();

    static string Strip(string s)
    {
        var t = Spaces.Replace(s, " ").Trim();
        t = Regex.Replace(t, @"^\[Not\]\s*", "", I);
        t = Regex.Replace(t, @"^There[’']s a\s+", "", I);
        t = Regex.Replace(t, @"^My\s+", "", I);
        t = Regex.Replace(t, @"\s+(?:Film\s+Simulation\s+)?(?:Recipes?|Settings)\s+(?:on|for)\s+(?:the\s+)?(?:Fujifilm|X-?Trans|X-?\w*\d).*$", "", I);
        t = Regex.Replace(t, @",?\s+(?:a|an|for)\s+(?:the\s+)?Fujifilm\b.*$", "", I);
        t = Regex.Replace(t, @"\s+for\s+(?:the\s+)?(?:Fujifilm\b|X-?Trans\b).*$", "", I);
        t = Regex.Replace(t, @"\s*\b(?:Film\s+Simulation\s+)?(?:Recipes?|Settings)\b[!.]*", " ", I);
        t = Regex.Replace(t, @",\s*(Part\s+\d+(?:\s+of\s+\d+)?)\s*$", " ($1)", I);
        t = Regex.Replace(t, @"\s*\(([^)]*)\)", m => CameraRe.IsMatch(m.Groups[1].Value) || Regex.IsMatch(m.Groups[1].Value, @"^\s*for\b", I) ? "" : m.Value);
        t = Tidy(t);
        t = TrailingCamera.Replace(t, "");
        if (!OnlyCamera.IsMatch(t)) t = LeadingCamera.Replace(t, "");
        t = Tidy(t);
        var fs = Regex.Match(t, @"^(.+?)\s*\(([^)]+)\)$");
        if (fs.Success && FilmSim.IsMatch(fs.Groups[1].Value.Trim()) && FilmStock.IsMatch(fs.Groups[2].Value)) t = fs.Groups[2].Value.Trim();
        var q = Quotes.Match(t);
        if (q.Success) t = q.Groups[1].Value.Trim();
        return Tidy(t);
    }

    static bool Unusable(string x) =>
        x.Length == 0 || Regex.IsMatch(x, @"\?[!?]*$") || OnlyCamera.IsMatch(x) || Regex.IsMatch(x, @"^Fujifilm(?:\s+(?:Provia|Velvia|Astia|Acros|Eterna))?$", I);

    /// Clean a recipe's display name. `name` is the title-derived name; `fullTitle` the post title (used when the name is unusable).
    public static string Clean(string? name, string? fullTitle = null)
    {
        var original = (name ?? "").Trim();
        var s = original;
        var colon = Regex.Match(s, @"\bRecipes?\s*:\s*(.+)$", I);
        if (colon.Success) s = colon.Groups[1].Value;
        var tagline = Regex.Match(s, @"^([^:]+):\s+.*\bFilm Simulation$", I);
        if (tagline.Success) s = tagline.Groups[1].Value;
        var plus = Regex.Split(s, @"\s+\+\s+");
        if (plus.Length > 1) s = GenericPrefix.IsMatch(plus[0]) ? string.Join(" + ", plus.Skip(1)) : plus[0];
        var output = Strip(s);

        var title = Spaces.Replace(fullTitle ?? "", " ").Trim();
        if ((Unusable(s.Trim()) && !Regex.IsMatch(s, @"^There[’']s a\b", I)) || Unusable(output))
        {
            var or = Regex.Match(title, @"\bOr,\s+(?:My\s+)?(.+?)\s+Recipe\b", I);
            var parts = Regex.Split(title, @"\s+[—–]\s+|\s+-{1,2}\s+").Select(p => p.Trim()).ToList();
            var named = parts.Skip(1).FirstOrDefault(p => !GenericPrefix.IsMatch(p) && !Regex.IsMatch(p, @"fujifilm|\?$", I) && !OnlyCamera.IsMatch(p));
            var after = Regex.Match(title, @":\s*([^:]+)$");
            if (or.Success) output = Strip(or.Groups[1].Value);
            else if (named != null) output = Strip(named);
            else if (after.Success) output = Strip(Regex.Replace(after.Groups[1].Value, @"\bFilm Simulation\b", "", I));
        }
        return output.Length > 0 ? output : original;
    }

    /// True for an image that is likely a title graphic, not a photo: a video post's cover card, or a filename/caption that says so.
    public static bool IsTextImage(CatalogEntry e, CatalogImage img, int index)
    {
        var src = (img.Src ?? "").Split('?')[0];
        var file = Uri.UnescapeDataString(src[(src.LastIndexOf('/') + 1)..]);
        if (Regex.IsMatch(file, @"(title[-_ ]?card|youtube|thumbnail[-_]?card|banner|logo|infographic|cheat[-_ ]?sheet|screen[-_ ]?shot)", I)) return true;
        if (Regex.IsMatch(img.Alt ?? "", @"(title[- ]?card|screenshot|infographic)", I)) return true;
        bool video = (e.Tags?.Contains("video") ?? false) || Regex.IsMatch(e.FullTitle ?? "", @"\bvideo recipe\b", I);
        return index == 0 && video;
    }

    /// Move title graphics behind the photos (never drops one). Returns the demoted images' URLs.
    public static HashSet<string> DemoteTextImages(CatalogEntry e)
    {
        var imgs = e.Images;
        var demoted = new HashSet<string>();
        if (imgs == null || imgs.Count < 2) return demoted;
        var text = imgs.Select((im, i) => IsTextImage(e, im, i)).ToList();
        if (!text.Any(x => x) || text.All(x => x)) return demoted;
        e.Images = [.. imgs.Where((_, i) => !text[i]), .. imgs.Where((_, i) => text[i])];
        foreach (var (im, i) in imgs.Select((im, i) => (im, i))) if (text[i] && im.Src != null) demoted.Add(im.Src);
        e.Image = e.Images[0].Src;
        return demoted;
    }

    /// [name, full title, expected] — the same table as names.test.mjs; checked by SelfCheck().
    public static readonly (string name, string title, string want)[] Cases =
    [
        ("PRO Negative 160C Film Simulation Recipe for Fujifilm X-Trans IV & X-Trans V", "PRO Negative 160C Film Simulation Recipe for Fujifilm X-Trans IV & X-Trans V", "PRO Negative 160C"),
        ("Using AI to Create Film Simulation Recipes + Urban Dreams X100V (X-Trans IV)", "Using AI to Create Film Simulation Recipes + Urban Dreams X100V (X-Trans IV) Film Simulation Recipe", "Urban Dreams"),
        ("Creating Your Own Film Simulation Recipe for a Unique Look + Emulsion ’86, a Fujifilm X-T5 (X-Trans V)", "", "Emulsion ’86"),
        ("Two Fujifilm X-Trans IV Film Simulation Recipes: Expired Slide + Expired Slide v2", "", "Expired Slide"),
        ("Two Fujifilm X-Trans IV Film Simulation Recipes: Kodachrome II", "", "Kodachrome II"),
        ("New Nostalgic Negative Film Simulation + X-Trans IV Nostalgic Negative Recipe!", "", "Nostalgic Negative"),
        ("There’s a Built-In FRGMT B&W Recipe on the Fujifilm GFX100RF??!!", "There’s a Built-In FRGMT B&W Recipe on the Fujifilm GFX100RF??!!", "Built-In FRGMT B&W"),
        ("Can AI Make a Fujifilm Recipe?", "Can AI Make a Fujifilm Recipe? — Kodak Ektachrome E100VS — Two Fujifilm X-T5 (X-Trans V + X-Trans IV) Film Simulation Recipes!!", "Kodak Ektachrome E100VS"),
        ("Sepia: The Forgotten Film Simulation", "Sepia: The Forgotten Film Simulation", "Sepia"),
        ("“Eterna”", "My Fujifilm X100F “Eterna” Film Simulation Recipe", "Eterna"),
        ("Kodacolor Film Simulation Recipe, Part 2", "", "Kodacolor (Part 2)"),
        ("“Classic Negative” Film Simulation Recipe (For X-Trans III)", "", "Classic Negative"),
        ("Provia Film Simulation Recipe (Fujichrome Sensia 100)", "", "Fujichrome Sensia 100"),
        ("Acros Film Simulation Recipe (Agfa APX 400)", "", "Agfa APX 400"),
        ("Eterna Recipe For X-Trans III", "", "Eterna"),
        ("Fujifilm X-T30", "Fujifilm X-T30 – New Feature: Eterna Film Simulation", "Eterna"),
        ("Fujifilm Provia", "Fujifilm Provia Film Simulation Settings – Or, My Agfa Optima 200 Recipe", "Agfa Optima 200"),
        ("PRO Neg. Hi Film Simulation Recipe (Portraits)", "", "PRO Neg. Hi (Portraits)"),
        ("Kodak Gold 200", "Kodak Gold 200 — Fujifilm X-T5 (X-Trans V) Film Simulation Recipe", "Kodak Gold 200"),
        ("Fujifilm Negative", "Fujifilm Negative — Fujifilm X-T5 (X-Trans V) Film Simulation Recipe", "Fujifilm Negative"),
        ("Super HG Astia (Part 3 of 3)", "", "Super HG Astia (Part 3 of 3)"),
        ("The Rockwell (Velvia)", "", "The Rockwell (Velvia)"),
        ("Highs & Lows (Key)", "", "Highs & Lows (Key)"),
        ("Emulsion ’86", "", "Emulsion ’86"),
        ("CineStill 800T v2", "", "CineStill 800T v2"),
        ("1971 Kodak", "", "1971 Kodak"),
    ];

    /// Runs the case table; returns the failures ("name: got X, want Y"). For a self-test runner to call.
    public static List<string> SelfCheck()
    {
        var bad = new List<string>();
        foreach (var (name, title, want) in Cases)
        {
            var got = Clean(name, title);
            if (got != want) bad.Add($"{name}: got \"{got}\", want \"{want}\"");
            else if (Clean(got, title) != got) bad.Add($"{name}: not idempotent (\"{Clean(got, title)}\")");
        }
        return bad;
    }
}
