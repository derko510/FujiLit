using System.Text;
using System.Text.RegularExpressions;
using XE5Studio.Codec;

namespace XE5Studio.Catalog;

/// C# port of tools/fxw-catalog/text.mjs: lowercase, split on non [a-z0-9&+], light stemming.
public static class Text
{
    public static readonly HashSet<string> StopWords = new((
        "a an the and or but if of in on at to for from by with without into onto over under about as is are was were be " +
        "been being am it its it's this that these those there here than then so too very can could would should will " +
        "just also not no yes my me i we you your our they them their he she his her what which who whom when where why " +
        "how all any some more most much many such only own same other another each both few one two three like get got " +
        "make made use used using up down out off again once do does did doing have has had having lot really little bit " +
        "think thought know see seen look looks looked looking way well even still however because while though although " +
        "s t don didn isn wasn ve ll re d m").Split(' ', StringSplitOptions.RemoveEmptyEntries));

    public static string Stem(string t)
    {
        if (t.Length > 4 && t.EndsWith("ies")) return t[..^3] + "y";
        if (t.Length > 4 && t.EndsWith('s') && !(t.EndsWith("ss") || t.EndsWith("us") || t.EndsWith("is"))) return t[..^1];
        return t;
    }

    public static List<string> Tokenize(string? text)
    {
        var res = new List<string>();
        if (string.IsNullOrEmpty(text)) return res;
        var s = text.ToLowerInvariant().Replace('‘', '\'').Replace('’', '\'').Replace('`', '\'').Replace("'", "");
        var sb = new StringBuilder();
        void Flush()
        {
            if (sb.Length == 0) return;
            var tok = sb.ToString().Trim('&', '+');
            sb.Clear();
            if (tok.Length > 0) res.Add(Stem(tok));
        }
        foreach (var ch in s)
        {
            if ((ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9') || ch == '&' || ch == '+') sb.Append(ch);
            else Flush();
        }
        Flush();
        return res;
    }

    public static string NormKey(string? s) => string.Join(" ", Tokenize(s));
}

/// C# port of tools/fxw-catalog/looks.mjs.
public static class Looks
{
    public static bool IsMono(Recipe? r) => r?.FilmSim is string f && (f.StartsWith("Acros") || f.StartsWith("Monochrome") || f.StartsWith("Sepia"));

    public static double Warmth(Recipe? r)
    {
        if (r == null || IsMono(r)) return 0;
        double w = (r.WbRed ?? 0) - (r.WbBlue ?? 0);
        if (r.WbMode == "Kelvin" && r.Kelvin is int k && k > 0) w += (k - 5500) / 500.0;
        if (r.WbMode == "Shade") w += 2;
        if (r.WbMode is "Incandescent" or "Fluorescent 3") w -= 3;
        return w;
    }

    static readonly Dictionary<string, string> SimFlavor = new()
    {
        ["Classic Chrome"] = "Classic Chrome", ["Classic Neg."] = "Classic Neg.", ["Nostalgic Neg."] = "Nostalgic Neg.",
        ["Reala Ace"] = "Reala Ace", ["Provia/Standard"] = "Provia", ["Velvia/Vivid"] = "Velvia", ["Astia/Soft"] = "Astia",
        ["Pro Neg. Hi"] = "Pro Neg. Hi", ["Pro Neg. Std"] = "Pro Neg. Std", ["Eterna/Cinema"] = "Eterna", ["Eterna Bleach Bypass"] = "Eterna Bleach Bypass",
    };

    static string JoinAnd(List<string> xs) => xs.Count > 1 ? string.Join(", ", xs.Take(xs.Count - 1)) + " and " + xs[^1] : xs.Count == 1 ? xs[0] : "";

    public static string Summary(Recipe r, IReadOnlyCollection<string> tags)
    {
        double h = r.Highlight ?? 0, s = r.Shadow ?? 0, c = r.Color ?? 0;
        var tone = new List<string>();
        if (h + s >= 4) tone.Add("punchy contrast");
        else if (h + s <= -3) tone.Add("very soft, low contrast");
        else
        {
            if (h <= -1) tone.Add("soft highlights"); else if (h >= 2) tone.Add("bright highlights");
            if (s >= 2) tone.Add("deep shadows"); else if (s <= -1) tone.Add("lifted shadows");
        }
        if (tone.Count == 0) tone.Add("balanced contrast");
        string? grain = r.GrainRoughness == "Strong" ? (r.GrainSize == "Large" ? "heavy grain" : "strong grain") : r.GrainRoughness == "Weak" ? "fine grain" : null;
        var extras = tone.Concat(grain != null ? [grain] : Array.Empty<string>()).ToList();

        if (IsMono(r))
        {
            var bas = r.FilmSim == "Sepia" ? "Sepia-toned monochrome" : h + s >= 4 ? "High-contrast black and white" : h + s <= -2 ? "Soft black and white" : "Black and white";
            var toned = (r.MonoWC ?? 0) > 0 ? ", warm-toned" : (r.MonoWC ?? 0) < 0 ? ", cool-toned" : "";
            var mx = extras.Where(x => !(bas != "Black and white" && x.Contains("contrast"))).ToList();
            var mj = mx.Count == 0 ? "" : " with " + JoinAnd(mx);
            return $"{bas}{toned}{mj} ({r.FilmSim})";
        }
        double w = Warmth(r) + (tags.Contains("warm") && !tags.Contains("cool") ? 1 : 0) - (tags.Contains("cool") && !tags.Contains("warm") ? 1 : 0);
        var temp = w >= 6 ? "Very warm" : w >= 2.5 ? "Warm" : w <= -6 ? "Very cool" : w <= -2.5 ? "Cool" : "Neutral";
        var color = c >= 3 ? "vivid color" : c >= 1 ? "rich color" : c <= -3 ? "muted, faded color" : c <= -1 ? "subdued color" : "natural color";
        var sim = r.FilmSim != null && SimFlavor.TryGetValue(r.FilmSim, out var f) ? f : null;
        return $"{temp}, {color} with {JoinAnd(extras)}{(sim != null ? $", built on {sim}" : "")}";
    }

    /// 3–4 words on what sets a sim apart, strongest trait first ("Cool, soft, fine grain"). Shelf cards use it instead of
    /// the full sentence, which reads near-identical across a shelf and gets cut at ~30 characters.
    public static string Short(Recipe? r, IReadOnlyCollection<string> tags)
    {
        if (r == null) return "";
        double h = r.Highlight ?? 0, s = r.Shadow ?? 0, c = r.Color ?? 0, cl = r.Clarity ?? 0;
        var traits = new List<(string word, double weight)>();
        string? lead = null;
        if (IsMono(r))
        {
            lead = r.FilmSim == "Sepia" ? "Sepia" : "B&W";
            if ((r.MonoWC ?? 0) >= 2) traits.Add(("warm-toned", (r.MonoWC ?? 0) / 2.0));
            else if ((r.MonoWC ?? 0) <= -2) traits.Add(("cool-toned", -(r.MonoWC ?? 0) / 2.0));
        }
        else
        {
            double w = Warmth(r) + (tags.Contains("warm") && !tags.Contains("cool") ? 1 : 0) - (tags.Contains("cool") && !tags.Contains("warm") ? 1 : 0);
            if (w >= 2.5) traits.Add((w >= 6 ? "very warm" : "warm", w / 2.5));
            else if (w <= -2.5) traits.Add((w <= -6 ? "very cool" : "cool", -w / 2.5));
            if (c >= 2) traits.Add(("vivid", c / 1.5)); else if (c >= 1) traits.Add(("rich color", c / 1.5));
            else if (c <= -2) traits.Add(("faded", -c / 1.5)); else if (c <= -1) traits.Add(("muted", -c / 1.5));
        }
        if (h + s >= 3) traits.Add(("punchy", (h + s) / 2));
        else if (h + s <= -2) traits.Add(("soft", -(h + s) / 2));
        else if (s >= 2) traits.Add(("deep shadows", s / 2));
        else if (s <= -1) traits.Add(("lifted shadows", -s));
        else if (h <= -1) traits.Add(("gentle highlights", -h));
        if (r.GrainRoughness == "Strong") traits.Add((r.GrainSize == "Large" ? "heavy grain" : "strong grain", 1.5));
        else if (r.GrainRoughness == "Weak") traits.Add(("fine grain", 0.9));
        if (cl <= -2) traits.Add(("dreamy", -cl / 2.5)); else if (cl >= 2) traits.Add(("crisp", cl / 2.5));

        var words = traits.OrderByDescending(t => t.weight).Select(t => t.word).Take(lead != null ? 2 : 3).ToList();
        if (lead != null) words.Insert(0, lead);
        if (words.Count == 0) words.Add("neutral");
        if (words.Count == 1 && !IsMono(r)) words.Add(r.FilmSim != null && SimFlavor.TryGetValue(r.FilmSim, out var f) ? f + " base" : "natural color");
        var text = string.Join(", ", words);
        return char.ToUpperInvariant(text[0]) + text[1..];
    }

    /// warm | cool | neutral bucket used by "similar" feeds.
    public static string WarmBucket(Recipe r, IReadOnlyCollection<string> tags)
    {
        if (IsMono(r)) return "mono";
        var w = Warmth(r);
        if (tags.Contains("warm") || w >= 2.5) return "warm";
        if (tags.Contains("cool") || w <= -2.5) return "cool";
        return "neutral";
    }
}

/// Seasonal scene evidence (winter vs summer). C# port of tools/fxw-catalog/scene.mjs.
/// The "winter" tag also fires on "December"/"January"/"Christmas", so a summer recipe written in January carries it;
/// these ask what the post actually talks about.
public static class Scenes
{
    sealed record Scene(string[] Words, string[]? Core, string[] Tags, (string word, int min)[] Extra, string[] Triggers);

    static readonly Dictionary<string, Scene> All = new()
    {
        ["winter"] = new(
            ["snow", "snowy", "winter", "wintry", "ski", "skiing", "skier", "snowboard", "snowboarding", "alpine", "frost", "frosty", "blizzard", "snowfall"],
            // "Snow & Mountains" is about snow, not the season: a post that only says "this winter" (or "January") isn't.
            ["snow", "snowy", "ski", "skiing", "skier", "snowboard", "snowboarding", "alpine", "frost", "frosty", "blizzard", "snowfall"],
            ["snow", "ski", "snowboard"], [("mountain", 2)],
            ["snowboarding", "snowboard", "skiing", "ski", "snow", "snowy", "winter", "alpine", "frost"]),
        ["summer"] = new(
            ["summer", "summertime", "beach", "sunny", "sunshine", "tropical", "surf", "surfing", "seaside"],
            null, ["beach"], [],
            ["summer", "beach", "surf", "surfing", "sunny", "tropical", "seaside"]),
    };
    static readonly Dictionary<string, string> Opposite = new() { ["winter"] = "summer", ["summer"] = "winter" };

    /// Shelves whose membership must pass Fits.
    public static readonly Dictionary<string, string> ShelfScene = new() { ["snow-mountains"] = "winter", ["summer-beach"] = "summer" };

    static Dictionary<string, int> ExcerptCounts(CatalogEntry e) =>
        Text.Tokenize(e.Excerpt).GroupBy(t => t).ToDictionary(g => g.Key, g => g.Count());

    /// Mentions of a word: the body keyword count (top 80 tokens only), or the excerpt when the word fell out of those.
    static int Mentions(CatalogEntry e, string w, Dictionary<string, int> ex) =>
        Math.Max(e.Keywords != null && e.Keywords.TryGetValue(w, out var c) ? c : 0, ex.GetValueOrDefault(w));

    /// Mentions of the scene's words + 3 per word in the name + 1 for a specific tag; core = only the core words count.
    public static int Strength(CatalogEntry e, string scene, bool core = false)
    {
        var s = All[scene];
        var ex = ExcerptCounts(e);
        var name = Text.Tokenize(e.Name).ToHashSet();
        int n = 0;
        foreach (var w in core && s.Core != null ? s.Core : s.Words) n += Mentions(e, w, ex);
        foreach (var w in s.Words) if (name.Contains(w)) n += 3;
        if (s.Tags.Any(t => e.Tags?.Contains(t) == true)) n += 1;
        return n;
    }

    /// The opposite scene dominates (a summer recipe for "snowboarding").
    public static bool Conflicts(CatalogEntry e, string scene) => Opposite.TryGetValue(scene, out var o) && Strength(e, o) > Strength(e, scene);

    /// The recipe really is about the scene (core words, its name, or mountains for Snow &amp; Mountains), and not more about the opposite one.
    public static bool Fits(CatalogEntry e, string scene)
    {
        var s = All[scene];
        var ex = ExcerptCounts(e);
        bool extra = s.Extra.Any(x => Mentions(e, x.word, ex) >= x.min);
        return (Strength(e, scene, true) > 0 || extra) && !Conflicts(e, scene);
    }

    /// The scene a query word belongs to ("snowboarding" -> winter), else null.
    public static string? Of(string? word)
    {
        var t = (word ?? "").ToLowerInvariant();
        foreach (var (k, s) in All) if (s.Triggers.Contains(t)) return k;
        return null;
    }
}

public sealed record SearchGroup(string Label, string? Corrected, List<(string term, double w)> Ex);

/// Why a group matched: the winning expansion term, its weight (1 = the user's own word) and the field it hit
/// (predicate | camera | sameSensor | name | title | tag | excerpt | keyword).
public sealed record MatchInfo(string Label, string Term, double Weight, string Field);

public sealed record CatalogHit(CatalogEntry Entry, double Score, List<string> Matched)
{
    public List<MatchInfo> Why { get; init; } = [];
}

public sealed record CatalogSearchResult(string Query, List<SearchGroup> Groups, bool Closest, List<string> Missing, int Total, List<CatalogHit> Results);

/// C# port of tools/fxw-catalog/search.mjs (same concepts, weights and fallbacks).
public sealed class CatalogSearch
{
    // ---- concepts (key = what the user may type) ----
    static readonly Dictionary<string, string[]> Concepts = new()
    {
        ["snowboarding"] = ["snow", "winter", "ski", "snowboard", "mountain", "cold", "alpine"],
        ["snowboard"] = ["snow", "winter", "ski", "mountain", "cold", "alpine"],
        ["skiing"] = ["snow", "winter", "ski", "snowboard", "mountain", "cold", "alpine"],
        ["ski"] = ["snow", "winter", "snowboard", "mountain", "alpine"],
        ["snow"] = ["winter", "cold", "ski", "snowy", "frost"],
        ["winter"] = ["snow", "cold", "frost", "december", "january", "christmas"],
        ["cold"] = ["winter", "snow", "@cool"],
        ["christmas"] = ["winter", "holiday", "december", "snow"],
        ["beach"] = ["ocean", "coast", "sea", "sand", "surf", "summer", "tropical"],
        ["ocean"] = ["sea", "beach", "coast", "water", "wave"],
        ["sea"] = ["ocean", "beach", "coast", "water"],
        ["surf"] = ["beach", "ocean", "wave", "summer"],
        ["summer"] = ["sunny", "sun", "beach", "warm", "july"],
        ["autumn"] = ["fall", "foliage", "october", "leaves"],
        ["fall"] = ["autumn", "foliage", "october", "leaves"],
        ["fall foliage"] = ["autumn", "foliage", "fall", "leaves", "october"],
        ["foliage"] = ["autumn", "fall", "leaves"],
        ["spring"] = ["blossom", "bloom", "flower", "april"],
        ["flowers"] = ["flower", "bloom", "blossom", "garden", "spring"],
        ["hiking"] = ["mountain", "trail", "forest", "landscape", "nature"],
        ["wedding"] = ["portrait", "people", "skin"],
        ["night"] = ["dark", "neon", "evening", "nighttime", "lights", "tungsten", "800t", "cinestill"],
        ["neon"] = ["night", "lights", "city", "sign", "800t", "cinestill"],
        ["golden hour"] = ["golden", "sunset", "sunrise", "warm", "@warm"],
        ["sunset"] = ["golden", "dusk", "sunrise", "evening", "warm"],
        ["sunrise"] = ["golden", "dawn", "sunset", "morning"],
        ["blue hour"] = ["dusk", "twilight", "evening", "@cool", "blue"],
        ["overcast"] = ["cloudy", "clouds", "gray", "grey", "rain", "fog"],
        ["cloudy"] = ["overcast", "clouds", "gray"],
        ["rain"] = ["rainy", "wet", "overcast", "storm"],
        ["fog"] = ["foggy", "mist", "overcast"],
        ["indoor"] = ["indoors", "interior", "tungsten", "incandescent", "artificial"],
        ["indoors"] = ["indoor", "interior", "tungsten", "incandescent"],
        ["tungsten"] = ["incandescent", "indoor", "night", "800t"],
        ["low light"] = ["night", "dark", "indoor"],
        ["tokyo"] = ["japan", "city", "neon", "street", "urban"],
        ["japan"] = ["tokyo", "kyoto", "japanese"],
        ["city"] = ["urban", "street", "downtown", "building"],
        ["urban"] = ["city", "street", "downtown"],
        ["street"] = ["urban", "city", "people", "downtown"],
        ["forest"] = ["tree", "woods", "nature", "green", "pine"],
        ["woods"] = ["forest", "tree", "nature"],
        ["desert"] = ["arizona", "sand", "cactus", "saguaro", "dry"],
        ["mountains"] = ["mountain", "alpine", "peak", "landscape", "hiking"],
        ["mountain"] = ["alpine", "peak", "landscape", "hiking"],
        ["landscape"] = ["nature", "mountain", "scenic", "vista"],
        ["nature"] = ["landscape", "forest", "outdoor", "tree"],
        ["portrait"] = ["people", "skin", "face", "portraiture"],
        ["people"] = ["portrait", "street", "skin"],
        ["travel"] = ["vacation", "trip", "journey"],
        ["food"] = ["restaurant", "cafe", "meal"],
        ["architecture"] = ["building", "city", "urban"],
        ["green"] = ["teal", "forest", "@green"],
        ["teal"] = ["cyan", "green", "blue"],
        ["blue"] = ["teal", "cyan", "@cool"],
        ["orange"] = ["amber", "warm", "@warm"],
        ["red"] = ["crimson", "warm"],
        ["yellow"] = ["golden", "warm"],
        ["pink"] = ["magenta", "pastel"],
        ["magenta"] = ["pink", "purple"],
        ["purple"] = ["magenta", "violet"],
        ["pastel"] = ["faded", "soft", "@faded"],
        ["moody"] = ["dark", "dramatic", "contrast", "shadow", "@hicon", "low-key"],
        ["dark"] = ["moody", "dramatic", "shadow", "night"],
        ["dramatic"] = ["moody", "contrast", "@hicon"],
        ["dreamy"] = ["soft", "pastel", "faded", "@locon", "@faded", "ethereal"],
        ["soft"] = ["@locon", "pastel", "gentle", "faded"],
        ["gritty"] = ["grain", "contrast", "@hicon", "street", "push"],
        ["clean"] = ["neutral", "natural", "crisp", "standard"],
        ["natural"] = ["neutral", "accurate", "true"],
        ["bright"] = ["airy", "light", "vibrant"],
        ["airy"] = ["bright", "light", "soft"],
        ["warm"] = ["@warm", "golden", "amber"],
        ["warmer"] = ["@warm", "warm"],
        ["cool"] = ["@cool", "blue", "cold"],
        ["cooler"] = ["@cool", "cool", "blue"],
        ["high contrast"] = ["@hicon", "contrast", "punchy"],
        ["contrasty"] = ["@hicon", "contrast"],
        ["punchy"] = ["@hicon", "@vibrant", "vibrant"],
        ["low contrast"] = ["@locon", "soft", "flat"],
        ["faded"] = ["@faded", "muted", "matte", "washed"],
        ["muted"] = ["@faded", "faded", "desaturated"],
        ["vibrant"] = ["@vibrant", "vivid", "saturated", "colorful"],
        ["saturated"] = ["@vibrant", "vibrant", "vivid"],
        ["colorful"] = ["@vibrant", "vibrant"],
        ["b&w"] = ["@bw", "monochrome", "acros", "black"],
        ["bw"] = ["@bw", "monochrome", "acros"],
        ["black and white"] = ["@bw", "monochrome", "acros", "b&w"],
        ["monochrome"] = ["@bw", "acros", "b&w"],
        ["noir"] = ["@bw", "@hicon", "b&w", "dark", "dramatic"],
        ["film noir"] = ["@bw", "@hicon", "b&w", "noir", "dark", "dramatic", "cinematic"],
        ["cinematic"] = ["cinema", "movie", "eterna", "cinestill", "@sim:Eterna/Cinema"],
        ["movie"] = ["cinematic", "cinema", "eterna"],
        ["grain"] = ["grainy", "gritty", "film"],
        ["grainy"] = ["grain", "gritty"],
        ["vintage"] = ["retro", "old", "nostalgic", "faded", "expired", "classic"],
        ["retro"] = ["vintage", "old", "nostalgic", "classic"],
        ["nostalgic"] = ["vintage", "retro", "nostalgia", "@sim:Nostalgic Neg."],
        ["old"] = ["vintage", "retro", "expired", "aged"],
        ["expired"] = ["vintage", "faded", "old"],
        ["50s"] = ["1950s", "1950", "vintage", "retro"],
        ["60s"] = ["1960s", "1960", "vintage", "retro"],
        ["70s"] = ["1970s", "1970", "vintage", "retro", "faded", "warm"],
        ["80s"] = ["1980s", "1980", "vintage", "retro"],
        ["90s"] = ["1990s", "1990", "vintage", "retro", "disposable", "point-and-shoot"],
        ["2000s"] = ["y2k", "digital", "ccd"],
        ["kodak"] = ["portra", "gold", "ektar", "ektachrome", "kodachrome", "colorplus", "ultramax", "tri-x"],
        ["portra"] = ["kodak", "portrait", "negative"],
        ["gold"] = ["kodak", "golden", "warm"],
        ["kodak gold"] = ["gold", "kodak", "golden", "warm"],
        ["ektar"] = ["kodak", "vibrant", "saturated"],
        ["ektachrome"] = ["kodak", "slide", "chrome"],
        ["kodachrome"] = ["kodak", "slide", "chrome"],
        ["ultramax"] = ["kodak", "gold"],
        ["colorplus"] = ["kodak", "gold"],
        ["tri-x"] = ["kodak", "@bw", "b&w", "trix"],
        ["trix"] = ["tri-x", "kodak", "@bw"],
        ["tmax"] = ["t-max", "kodak", "@bw"],
        ["fuji"] = ["fujicolor", "superia", "velvia", "provia", "astia", "pro 400h", "natura", "c200"],
        ["fujicolor"] = ["fuji", "superia", "c200", "negative"],
        ["superia"] = ["fujicolor", "fuji", "negative"],
        ["velvia"] = ["fuji", "vibrant", "slide", "@sim:Velvia/Vivid"],
        ["provia"] = ["fuji", "slide", "@sim:Provia/Standard"],
        ["astia"] = ["fuji", "slide", "@sim:Astia/Soft"],
        ["cinestill"] = ["800t", "night", "tungsten", "cinema", "halation"],
        ["800t"] = ["cinestill", "night", "tungsten"],
        ["vision3"] = ["kodak", "cinema", "cinematic", "eterna"],
        ["ilford"] = ["hp5", "delta", "fp4", "@bw"],
        ["hp5"] = ["ilford", "@bw", "push"],
        ["agfa"] = ["agfacolor", "vista", "apx"],
        ["lomography"] = ["lomo", "lomochrome"],
        ["classic chrome"] = ["@sim:Classic Chrome", "chrome"],
        ["classic neg"] = ["@sim:Classic Neg."],
        ["classic negative"] = ["@sim:Classic Neg."],
        ["nostalgic neg"] = ["@sim:Nostalgic Neg."],
        ["nostalgic negative"] = ["@sim:Nostalgic Neg."],
        ["reala ace"] = ["@sim:Reala Ace", "reala"],
        ["reala"] = ["@sim:Reala Ace"],
        ["eterna bleach bypass"] = ["@sim:Eterna Bleach Bypass", "bleach"],
        ["bleach bypass"] = ["@sim:Eterna Bleach Bypass", "bleach"],
        ["eterna"] = ["@sim:Eterna/Cinema", "@sim:Eterna Bleach Bypass", "cinematic"],
        ["pro neg hi"] = ["@sim:Pro Neg. Hi"],
        ["pro neg std"] = ["@sim:Pro Neg. Std"],
        ["pro neg"] = ["@sim:Pro Neg. Hi", "@sim:Pro Neg. Std"],
        ["acros"] = ["@simprefix:Acros", "@bw", "b&w"],
        ["sepia"] = ["@sim:Sepia", "@bw"],
    };

    static readonly Dictionary<string, (string key, string[] terms)> ConceptIndex =
        Concepts.GroupBy(kv => Text.NormKey(kv.Key)).ToDictionary(g => g.Key, g => (g.First().Key, g.First().Value));

    const int MaxPhrase = 4;
    const double WName = 6, WTitle = 4, WTag = 4, WCamera = 5, WSameSensor = 2, WPredicate = 5, WExcerpt = 2, WKwBase = 1, WKwMax = 1.5,
        WPhraseName = 10, WPhraseTitle = 6, WPhraseExcerpt = 3, WRecency = 1,
        // FujiLit additions (not in search.mjs): tag with no support in the post text, photo caption hit, scene evidence, X-Trans V boost.
        WTagOnly = 2, WCaption = 3, WSceneMax = 3, WSceneEach = 0.75, WXtransV = 3,
        // Round 2 (search.mjs has it too): the look line ("Cool, muted color with soft highlights...") is the recipe's own description.
        WLook = 3;

    static string CamNorm(string m) => Regex.Replace(m.ToLowerInvariant(), @"[\s-]+", "");

    // ---- index ----
    sealed class Doc
    {
        public required CatalogEntry E;
        public required HashSet<string> Name, Title, Tags, Excerpt, Cams, Sim, Alt, Look;
        public required Dictionary<string, int> Keywords;
        public required string NameStr, TitleStr, ExcerptStr;
        public long Time;
    }

    readonly List<Doc> _docs;
    readonly Dictionary<string, int> _vocab = new();
    readonly List<string> _vocabList;
    readonly long _minT, _maxT;

    public CatalogSearch(IReadOnlyList<CatalogEntry> catalog)
    {
        _docs = catalog.Select(e =>
        {
            var name = Text.Tokenize(e.Name).ToHashSet();
            var title = Text.Tokenize(e.FullTitle).ToHashSet();
            var tags = (e.Tags ?? []).SelectMany(t => Text.Tokenize(t).Prepend(t)).ToHashSet();
            var excerpt = Text.Tokenize(e.Excerpt).ToHashSet();
            var kw = e.Keywords ?? new Dictionary<string, int>();
            var cams = (e.Cameras ?? []).Select(CamNorm).ToHashSet();
            var sim = Text.Tokenize(e.Recipe?.FilmSim).ToHashSet();
            var alt = (e.Images ?? []).SelectMany(i => Text.Tokenize(i.Alt)).Where(t => !Text.StopWords.Contains(t)).ToHashSet();
            var look = Text.Tokenize(e.LookSummary).Where(t => !Text.StopWords.Contains(t)).ToHashSet();
            var all = new HashSet<string>(name); all.UnionWith(title); all.UnionWith(tags); all.UnionWith(excerpt); all.UnionWith(kw.Keys); all.UnionWith(sim);
            foreach (var t in all) _vocab[t] = _vocab.GetValueOrDefault(t) + 1;
            return new Doc
            {
                E = e, Name = name, Title = title, Tags = tags, Excerpt = excerpt, Keywords = kw, Cams = cams, Sim = sim, Alt = alt, Look = look,
                NameStr = Text.NormKey(e.Name), TitleStr = Text.NormKey(e.FullTitle), ExcerptStr = Text.NormKey(e.Excerpt),
                Time = DateTimeOffset.TryParse(e.Date, out var dt) ? dt.ToUnixTimeMilliseconds() : long.MinValue,
            };
        }).ToList();
        foreach (var k in ConceptIndex.Keys) if (!k.Contains(' ')) _vocab.TryAdd(k, 0);
        _vocabList = _vocab.Keys.ToList();
        var times = _docs.Select(d => d.Time).Where(t => t != long.MinValue).ToList();
        _minT = times.Count > 0 ? times.Min() : 0;
        _maxT = times.Count > 0 ? times.Max() : 0;
    }

    // ---- predicates ----
    static double Hs(Recipe r) => (r.Highlight ?? 0) + (r.Shadow ?? 0);
    static bool HasTag(CatalogEntry e, string t) => e.Tags?.Contains(t) == true;

    static bool EvalPredicate(string term, CatalogEntry e)
    {
        var body = term[1..];
        int colon = body.IndexOf(':');
        var name = colon >= 0 ? body[..colon] : body;
        var arg = colon >= 0 ? body[(colon + 1)..] : "";
        var r = e.Recipe ?? new Recipe();
        return name switch
        {
            "sim" => r.FilmSim == arg,
            "simprefix" => (r.FilmSim ?? "").StartsWith(arg),
            "dr" => r.DynamicRange == arg,
            "sensor" => e.Sensor == arg,
            "warm" => HasTag(e, "warm") || Looks.Warmth(r) >= 4,
            "cool" => HasTag(e, "cool") || Looks.Warmth(r) <= -4,
            "hicon" => HasTag(e, "high-contrast") || Hs(r) >= 3,
            "locon" => HasTag(e, "low-contrast") || Hs(r) <= -2,
            "faded" => HasTag(e, "faded"),
            "vibrant" => HasTag(e, "vibrant") || (!Looks.IsMono(r) && (r.Color ?? 0) >= 3),
            "bw" => Looks.IsMono(r) || HasTag(e, "b&w"),
            "green" => !Looks.IsMono(r) && (r.WbBlue ?? 0) <= -4 && (r.WbRed ?? 0) <= 0,
            _ => false,
        };
    }

    // ---- fuzzy ----
    public static int EditDistance(string a, string b, int max = 2)
    {
        if (Math.Abs(a.Length - b.Length) > max) return max + 1;
        var prev2 = new int[b.Length + 1]; var prev = new int[b.Length + 1]; var cur = new int[b.Length + 1];
        for (int j = 0; j <= b.Length; j++) prev[j] = j;
        for (int i = 1; i <= a.Length; i++)
        {
            cur[0] = i; int rowMin = cur[0];
            for (int j = 1; j <= b.Length; j++)
            {
                int cost = a[i - 1] == b[j - 1] ? 0 : 1;
                cur[j] = Math.Min(Math.Min(prev[j] + 1, cur[j - 1] + 1), prev[j - 1] + cost);
                if (i > 1 && j > 1 && a[i - 1] == b[j - 2] && a[i - 2] == b[j - 1]) cur[j] = Math.Min(cur[j], prev2[j - 2] + 1);
                if (cur[j] < rowMin) rowMin = cur[j];
            }
            if (rowMin > max) return max + 1;
            for (int j = 0; j <= b.Length; j++) { prev2[j] = prev[j]; prev[j] = cur[j]; }
        }
        return prev[b.Length];
    }

    static int MaxDistFor(int len, bool loose) => loose ? (len >= 5 ? 3 : len >= 4 ? 1 : 0) : len >= 8 ? 2 : len >= 5 ? 1 : 0;

    // ---- query parsing ----
    static readonly Regex CameraRe = new(@"\b(x100\s?(?:vi|v|f|t|s)?|x-?\s?(?:pro\s?[1-3]|t\s?\d{1,3}|e\s?[1-5]|h\s?2s|h\s?[12]|s\s?(?:10|20)|m\s?[15]|a\s?[1-7])|x70|xf10|gfx\s?\d+[a-z]*)\b", RegexOptions.IgnoreCase);
    static readonly Regex SensorRe = new(@"\bx-?\s?trans\s?(v|iv|iii|ii|i|5|4|3|2|1)\b", RegexOptions.IgnoreCase);
    static readonly Regex DrRe = new(@"\bdr\s?-?\s?(100|200|400|auto)\b", RegexOptions.IgnoreCase);
    static readonly Dictionary<string, string> Roman = new() { ["5"] = "V", ["4"] = "IV", ["3"] = "III", ["2"] = "II", ["1"] = "I" };

    static List<(string, double)> ExpansionsFor(string[] conceptTerms, IEnumerable<string> own)
    {
        var ex = own.Select(t => (t, 1.0)).ToList();
        int word = 0;
        foreach (var t in conceptTerms)
        {
            if (t.StartsWith('@')) ex.Add((t, 1.0));
            // FujiLit change vs search.mjs (flat 0.6): the first two expansions are the closest scenes (snowboarding -> snow, winter).
            else { var k = Text.NormKey(t); if (k.Length > 0) ex.Add((k, word++ < 2 ? 0.75 : 0.6)); }
        }
        return ex;
    }

    public List<SearchGroup> ParseQuery(string query, bool loose = false)
    {
        var q = (query ?? "").ToLowerInvariant();
        var groups = new List<SearchGroup>();
        q = CameraRe.Replace(q, m => { groups.Add(new SearchGroup(m.Value.Trim(), null, [("cam:" + CamNorm(m.Value), 1.0)])); return " "; });
        q = SensorRe.Replace(q, m =>
        {
            var g = m.Groups[1].Value;
            var s = "X-Trans " + (Roman.TryGetValue(g, out var r) ? r : g.ToUpperInvariant());
            groups.Add(new SearchGroup(m.Value.Trim(), null, [("@sensor:" + s, 1.0)]));
            return " ";
        });
        q = DrRe.Replace(q, m =>
        {
            var g = m.Groups[1].Value;
            var v = g == "auto" ? "DR-Auto" : "DR" + g;
            groups.Add(new SearchGroup(m.Value.Trim(), null, [("@dr:" + v, 1.0)]));
            return " ";
        });
        q = Regex.Replace(q, @"\bblack\s*(?:and|&)\s*white\b", " b&w ");

        var toks = Text.Tokenize(q).Where(t => !Text.StopWords.Contains(t) && t != "but").ToList();
        for (int i = 0; i < toks.Count;)
        {
            bool matched = false;
            for (int n = Math.Min(MaxPhrase, toks.Count - i); n >= 1; n--)
            {
                var key = string.Join(" ", toks.Skip(i).Take(n));
                if (ConceptIndex.TryGetValue(key, out var c))
                {
                    var own = n == 1 ? new[] { key } : toks.Skip(i).Take(n).Prepend(key).ToArray();
                    groups.Add(new SearchGroup(c.key, null, ExpansionsFor(c.terms, own)));
                    i += n; matched = true; break;
                }
            }
            if (matched) continue;
            groups.Add(WordGroup(toks[i++], loose));
        }
        return groups;
    }

    SearchGroup WordGroup(string t, bool loose)
    {
        var ex = new List<(string, double)> { (t, 1.0) };
        if (_vocab.GetValueOrDefault(t) > 0) return new SearchGroup(t, null, ex);
        int max = MaxDistFor(t.Length, loose);
        string? best = null; int bestD = int.MaxValue;
        if (max > 0)
            foreach (var v in _vocabList)
            {
                if (v.Contains(' ')) continue;
                int d = EditDistance(t, v, max);
                if (d <= max && (best == null || d < bestD || (d == bestD && _vocab.GetValueOrDefault(v) > _vocab.GetValueOrDefault(best)))) { best = v; bestD = d; }
            }
        if (best != null)
        {
            double w = bestD == 1 ? 0.9 : 0.75;
            ex.Add((best, w));
            if (ConceptIndex.TryGetValue(best, out var c)) foreach (var (term, xw) in ExpansionsFor(c.terms, [])) ex.Add((term, xw * w));
        }
        int minPrefix = loose ? 2 : 3;
        if (t.Length >= minPrefix)
            foreach (var v in _vocabList.Where(v => v != t && v.StartsWith(t) && !v.Contains(' ')).OrderByDescending(v => _vocab.GetValueOrDefault(v)).Take(5))
                ex.Add((v, 0.6));
        return new SearchGroup(t, best, ex);
    }

    // ---- scoring ----
    static double TermScore(string term, Doc d) => TermScore(term, d, out _, out _);

    static double TermScore(string term, Doc d, out string field) => TermScore(term, d, out field, out _);

    /// strong = the hit is in the name, title, a tag the post text supports, the film sim, the look line, a settings
    /// predicate or the camera list. Body text (excerpt, keywords, captions) or a bare tag alone is weak evidence.
    static double TermScore(string term, Doc d, out string field, out bool strong)
    {
        field = ""; strong = false;
        if (term.StartsWith('@')) { field = "predicate"; strong = EvalPredicate(term, d.E); return strong ? WPredicate : 0; }
        if (term.StartsWith("cam:"))
        {
            var m = term[4..];
            if (d.Cams.Contains(m)) { field = "camera"; strong = true; return WCamera; }
            var s = SensorForCamNorm(m);
            field = "sameSensor";
            strong = s != null && d.E.Sensor == s;
            return strong ? WSameSensor : 0;
        }
        double sc = 0;
        if (term.Contains(' '))
        {
            if (d.NameStr.Contains(term)) { sc += WName; field = "name"; strong = true; } else if (d.TitleStr.Contains(term)) { sc += WTitle; field = "title"; strong = true; }
            if (d.ExcerptStr.Contains(term)) { sc += WExcerpt; if (field == "") field = "excerpt"; }
            return sc;
        }
        if (d.Name.Contains(term)) { sc += WName; field = "name"; strong = true; } else if (d.Title.Contains(term)) { sc += WTitle; field = "title"; strong = true; }
        bool inText = d.Excerpt.Contains(term) || d.Keywords.ContainsKey(term) || d.Alt.Contains(term);
        if (d.Tags.Contains(term) || d.Sim.Contains(term))
        {
            // FujiLit change vs search.mjs: a tag the post text never mentions is weaker evidence than the scene itself.
            bool supported = d.Sim.Contains(term) || inText || field == "name";
            sc += supported ? WTag : WTagOnly;
            if (supported) strong = true;
            if (field == "") field = "tag";
        }
        if (d.Look.Contains(term)) { sc += WLook; strong = true; if (field == "") field = "look"; }
        if (d.Alt.Contains(term)) { sc += WCaption; if (field == "") field = "caption"; }
        if (d.Excerpt.Contains(term)) { sc += WExcerpt; if (field == "") field = "excerpt"; }
        else if (d.Keywords.TryGetValue(term, out var tf) && tf > 0) { sc += WKwBase + Math.Min(WKwMax, Math.Log(tf)); if (field == "") field = "keyword"; }
        return sc;
    }

    /// Sensor for a normalised camera token ("x100v", "xt5", "xpro3").
    public static string? SensorForCamNorm(string m)
    {
        m = m.ToLowerInvariant();
        if (m.StartsWith("gfx")) return "GFX";
        string[] v = ["xt5", "xh2s", "xh2", "xs20", "x100vi", "xt50", "xe5", "xm5", "xt30iii"];
        string[] iv = ["xt4", "xt3", "xt30ii", "xt30", "xpro3", "x100v", "xs10", "xe4"];
        string[] iii = ["xt2", "xt20", "xpro2", "xe3", "xh1", "x100f"];
        string[] ii = ["xt1", "xt10", "xe2s", "xe2", "x100t", "x100s", "x70", "x30"];
        string[] i1 = ["xpro1", "xe1", "xm1"];
        if (v.Contains(m)) return "X-Trans V";
        if (iv.Contains(m)) return "X-Trans IV";
        if (iii.Contains(m)) return "X-Trans III";
        if (ii.Contains(m)) return "X-Trans II";
        if (i1.Contains(m)) return "X-Trans I";
        if (Regex.IsMatch(m, @"^(xa[1-7]|xt100|xt200|xf10|x100)$")) return "Bayer";
        return null;
    }

    (double score, List<string> matched, bool strong) ScoreDoc(Doc d, List<SearchGroup> groups, string phrase) => ScoreDoc(d, groups, phrase, null);

    /// The scene a group is about ("snowboarding" -> winter), from its own words.
    static string? GroupScene(SearchGroup g) =>
        Scenes.Of(g.Label) ?? g.Ex.Where(x => x.w >= 1).Select(x => Scenes.Of(x.term)).FirstOrDefault(x => x != null);

    (double score, List<string> matched, bool strong) ScoreDoc(Doc d, List<SearchGroup> groups, string phrase, List<MatchInfo>? why)
    {
        double sum = 0; int hit = 0; bool strong = false;
        var matched = new List<string>();
        foreach (var g in groups)
        {
            // Round 2: a seasonal word never matches a recipe about the opposite season (no summer recipes for
            // "snowboarding"); on a recipe that isn't about the scene (its only link is a "winter" tag from "back in
            // January") only the user's own word counts, not the related ones.
            var scene = GroupScene(g);
            if (scene != null && Scenes.Conflicts(d.E, scene)) continue;
            bool ownOnly = scene != null && !Scenes.Fits(d.E, scene);
            double best = 0; MatchInfo? bestWhy = null; bool bestStrong = false;
            foreach (var (term, w) in g.Ex)
            {
                if (ownOnly && w < 1) continue;
                var s = w * TermScore(term, d, out var field, out var st);
                if (s > best) { best = s; bestWhy = new MatchInfo(g.Label, term, w, field); bestStrong = st || w >= 1; }
            }
            if (best > 0) { sum += best; hit++; matched.Add(g.Label); if (bestStrong) strong = true; if (why != null && bestWhy != null) why.Add(bestWhy); }
        }
        if (sum == 0) return (0, matched, false);
        double score = sum * (0.4 + 0.6 * ((double)hit / groups.Count));
        score += SceneBonus(d, groups);
        if (phrase.Contains(' '))
        {
            if (d.NameStr.Contains(phrase)) { score += WPhraseName; strong = true; }
            else if (d.TitleStr.Contains(phrase)) { score += WPhraseTitle; strong = true; }
            else if (d.ExcerptStr.Contains(phrase)) score += WPhraseExcerpt;
        }
        if (_maxT > _minT && d.Time != long.MinValue) score += WRecency * (d.Time - _minT) / (double)(_maxT - _minT);
        return (score, matched, strong);
    }

    /// FujiLit addition: a scene the post actually talks about (several of a concept's words repeated in the post
    /// keywords, or in photo captions) outranks a lone tag. "snowboarding" -> snow, ski, mountain, winter... in the text.
    double SceneBonus(Doc d, List<SearchGroup> groups)
    {
        double bonus = 0;
        foreach (var g in groups)
        {
            if (g.Ex.Count < 2) continue;
            int seen = g.Ex.Select(x => x.term).Where(t => !t.StartsWith('@') && !t.StartsWith("cam:") && !t.Contains(' ')).Distinct()
                .Count(t => (d.Keywords.TryGetValue(t, out var tf) && tf >= 2) || d.Alt.Contains(t));
            bonus += Math.Min(WSceneMax, WSceneEach * seen);
        }
        return bonus;
    }

    public static HashSet<string>? SensorFilter(string? sensor)
    {
        if (string.IsNullOrWhiteSpace(sensor)) return null;
        var s = sensor.Replace(" ", "");
        if (Regex.IsMatch(s, @"^(xe5|x-e5|xtransv\+|v\+iv)$", RegexOptions.IgnoreCase)) return ["X-Trans V", "X-Trans IV"];
        return [sensor];
    }

    /// One scoring pass over every doc for a query (no sensor filter); views filter and re-sort it.
    sealed record Pass(List<SearchGroup> Groups, List<(Doc d, double score, List<string> matched, bool strong, bool scene)> Scored);

    readonly System.Collections.Concurrent.ConcurrentDictionary<string, Lazy<Pass>> _passes = new();

    /// Ranked once per (query, loose) and shared: the search dropdown asks q:x and the results page asks q:x,xe5 at the
    /// same moment; both reuse this pass (Lazy: concurrent callers wait for the one computation).
    Pass RunPass(string query, bool loose, string phrase)
    {
        var key = (loose ? "L|" : "S|") + query.ToLowerInvariant();
        if (_passes.Count > 256) _passes.Clear();
        return _passes.GetOrAdd(key, _ => new Lazy<Pass>(() =>
        {
            var groups = ParseQuery(query, loose);
            var scored = new List<(Doc, double, List<string>, bool, bool)>();
            if (groups.Count > 0)
                foreach (var d in _docs)
                {
                    var (score, matched, strong) = ScoreDoc(d, groups, phrase);
                    if (score > 0) scored.Add((d, score, matched, strong, SceneBonus(d, groups) > 0));
                }
            return new Pass(groups, scored);
        }, LazyThreadSafetyMode.ExecutionAndPublication)).Value;
    }

    public CatalogSearchResult Search(string query, int limit = 10, string? sensor = null)
    {
        query ??= "";
        var allowed = SensorFilter(sensor);
        var docs = allowed != null ? _docs.Where(d => d.E.Sensor != null && allowed.Contains(d.E.Sensor)).ToList() : _docs;
        bool xe5 = allowed != null && allowed.Contains("X-Trans V") && allowed.Contains("X-Trans IV");
        var phrase = string.Join(" ", Text.Tokenize(query).Where(t => !Text.StopWords.Contains(t)));

        (List<SearchGroup> groups, List<(Doc d, double score, List<string> matched, bool strong)> scored, List<string> missing) Run(bool loose)
        {
            var pass = RunPass(query, loose, phrase);
            var hits = pass.Groups.ToDictionary(g => g.Label, _ => 0);
            var scored = new List<(Doc d, double score, List<string> matched, bool strong)>();
            foreach (var (d, s0, matched, strong, scene) in pass.Scored)
            {
                if (allowed != null && (d.E.Sensor == null || !allowed.Contains(d.E.Sensor))) continue;
                var score = s0;
                // FujiLit addition: with the X-E5 filter, recipes written for X-Trans V come first among close scores.
                if (xe5 && d.E.Sensor == "X-Trans V") score += scene ? WXtransV : 1;
                scored.Add((d, score, matched, strong));
                foreach (var m in matched) if (hits.ContainsKey(m)) hits[m]++;
            }
            // Round 2: strong hits (name, title, a supported tag, look line, settings, the user's own word) always rank
            // above recipes that only mention a related word in the body.
            scored.Sort((a, b) => a.strong != b.strong ? b.strong.CompareTo(a.strong)
                : b.score != a.score ? b.score.CompareTo(a.score) : string.CompareOrdinal(b.d.E.Date, a.d.E.Date));
            return (pass.Groups, scored, hits.Where(kv => kv.Value == 0).Select(kv => kv.Key).ToList());
        }

        var res = Run(false);
        bool closest = false;
        if (res.scored.Count == 0)
        {
            var loose = Run(true);
            closest = true;
            if (loose.scored.Count > 0) res = (loose.groups, loose.scored, res.missing);
        }
        var results = res.scored.Take(limit).Select(s =>
        {
            var why = new List<MatchInfo>();
            ScoreDoc(s.d, res.groups, phrase, why);
            return new CatalogHit(s.d.E, Math.Round(s.score, 2), s.matched) { Why = why };
        }).ToList();
        if (results.Count == 0)
            results = docs.OrderByDescending(d => d.E.Date, StringComparer.Ordinal).Take(limit).Select(d => new CatalogHit(d.E, 0, [])).ToList();
        return new CatalogSearchResult(query, res.groups, closest, res.missing, closest ? results.Count : res.scored.Count, results);
    }
}
