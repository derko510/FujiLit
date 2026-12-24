namespace XE5Studio.Fxw;

/// One live search term and why it is searched.
public sealed record SearchTerm(string Term, string Kind, string Label, int Weight);

/// Free-text query analysis: raw query, words, typo corrections, synonyms, and recognised settings
/// (film simulation, dynamic range, camera model / sensor) used for ranking and matchedOn explanations.
public sealed class FxwQuery
{
    public string Raw { get; }
    public List<string> Words { get; } = [];
    public List<(string from, string to)> Corrections { get; } = [];
    public List<SearchTerm> Terms { get; } = [];
    public string? FilmSim { get; private set; }
    public string? DynamicRange { get; private set; }
    public string? Sensor { get; private set; }
    public string? CameraModel { get; private set; }

    const int MaxTerms = 8;

    static readonly HashSet<string> StopWords =
        ["a", "an", "the", "and", "or", "for", "with", "of", "in", "on", "to", "my", "recipe", "recipes", "fujifilm", "fuji", "film", "simulation", "look", "style", "like"];

    // squashed alias -> canonical film simulation
    static readonly (string alias, string sim)[] FilmAliases =
    [
        ("classicchrome", "Classic Chrome"), ("classicneg", "Classic Neg."), ("classicnegative", "Classic Neg."),
        ("nostalgicneg", "Nostalgic Neg."), ("nostalgicnegative", "Nostalgic Neg."), ("realaace", "Reala Ace"), ("reala", "Reala Ace"),
        ("eternableachbypass", "Eterna Bleach Bypass"), ("bleachbypass", "Eterna Bleach Bypass"), ("eterna", "Eterna/Cinema"),
        ("proneghi", "Pro Neg. Hi"), ("pronegstd", "Pro Neg. Std"), ("provia", "Provia/Standard"), ("velvia", "Velvia/Vivid"),
        ("astia", "Astia/Soft"), ("acros", "Acros"), ("monochrome", "Monochrome"), ("sepia", "Sepia"),
    ];

    static readonly string[] CameraModels =
        ["x-e5", "x-t5", "x-h2s", "x-h2", "x100vi", "x-s20", "x-t50", "x-m5", "x100v", "x-t4", "x-t3", "x-t30", "x-pro3", "x-e4", "x-s10",
         "x-t2", "x-t20", "x-pro2", "x100f", "x-e3", "x-h1", "x-t1", "x100t", "x100s", "x70", "x-e2", "gfx"];

    static string Squash(string s) => new(s.ToLowerInvariant().Where(char.IsLetterOrDigit).ToArray());

    /// Words the fuzzy matcher may correct to (synonym keys, film names, common recipe words).
    static readonly Lazy<string[]> Vocabulary = new(() =>
        FxwService.SynonymWords()
            .Concat(["kodak", "portra", "ektar", "ektachrome", "kodachrome", "gold", "ultramax", "colorplus", "fujicolor", "superia",
                     "cinestill", "ilford", "agfa", "vista", "velvia", "provia", "astia", "acros", "eterna", "classic", "chrome",
                     "negative", "nostalgic", "reala", "sepia", "monochrome", "vintage", "moody", "green", "warm", "cool", "pastel",
                     "faded", "tokyo", "neon", "expired", "pushed", "tri-x", "kentmere", "lomography", "cinematic", "matte", "bright"])
            .Where(w => !w.Contains(' '))
            .Distinct()
            .ToArray());

    public FxwQuery(string raw)
    {
        Raw = raw.Trim();
        var lower = Raw.ToLowerInvariant();
        var tokens = lower.Split([' ', ',', ';', '/', '|'], StringSplitOptions.RemoveEmptyEntries).ToList();

        // Settings recognition over 1..3-word windows.
        for (int n = 3; n >= 1; n--)
            for (int i = 0; i + n <= tokens.Count; i++)
            {
                var sq = Squash(string.Join("", tokens.Skip(i).Take(n)));
                if (FilmSim == null && FilmAliases.FirstOrDefault(a => a.alias == sq) is { sim: not null } fa) FilmSim = fa.sim;
            }
        foreach (var t in tokens)
        {
            var sq = Squash(t);
            if (sq is "dr100" or "dr200" or "dr400") DynamicRange = "DR" + sq[2..];
            else if (sq is "drauto") DynamicRange = "DR-Auto";
            var cam = CameraModels.FirstOrDefault(m => Squash(m) == sq);
            if (cam != null) { CameraModel = cam.ToUpperInvariant(); Sensor = FxwParser.DetectSensor(CameraModel, ""); }
            if (sq is "xtransv" or "xtrans5") Sensor = "X-Trans V";
            else if (sq is "xtransiv" or "xtrans4") Sensor = "X-Trans IV";
        }

        foreach (var t in tokens)
        {
            var w = t.Trim('.', '!', '?', '"', '\'');
            if (w.Length < 2 || StopWords.Contains(w)) continue;
            if (!Words.Contains(w)) Words.Add(w);
        }

        // Typo correction against the vocabulary (only for words that aren't known already).
        var vocab = Vocabulary.Value;
        foreach (var w in Words)
        {
            if (w.Length < 4 || vocab.Contains(w) || w.Any(char.IsDigit)) continue;
            int maxDist = w.Length <= 5 ? 1 : 2;
            var best = vocab
                .Select(v => (v, d: Distance(w, v)))
                .Where(x => x.d <= maxDist && Math.Abs(x.v.Length - w.Length) <= maxDist)
                .OrderBy(x => x.d).ThenBy(x => Math.Abs(x.v.Length - w.Length))
                .FirstOrDefault();
            if (best.v != null) Corrections.Add((w, best.v));
        }

        // Live search terms: raw query, then each word, then corrections, then synonyms.
        void Add(string term, string kind, string label, int weight)
        {
            term = term.Trim();
            if (term.Length == 0 || Terms.Count >= MaxTerms || Terms.Any(x => x.Term == term)) return;
            Terms.Add(new SearchTerm(term, kind, label, weight));
        }
        Add(lower, "query", "query", 5);
        if (Words.Count > 1) foreach (var w in Words) Add(w, "word", "word:" + w, 2);
        foreach (var (from, to) in Corrections) Add(to, "fuzzy", $"fuzzy:{from}→{to}", 3);
        var synSources = Words.Select(w => Corrections.FirstOrDefault(c => c.from == w).to ?? w).Prepend(lower).ToList();
        foreach (var src in synSources)
            foreach (var syn in FxwService.SynonymsFor(src))
                Add(syn, "synonym", "synonym:" + syn, 1);
    }

    /// Optimal string alignment distance (Damerau-Levenshtein with adjacent transpositions).
    public static int Distance(string a, string b)
    {
        var d = new int[a.Length + 1, b.Length + 1];
        for (int i = 0; i <= a.Length; i++) d[i, 0] = i;
        for (int j = 0; j <= b.Length; j++) d[0, j] = j;
        for (int i = 1; i <= a.Length; i++)
            for (int j = 1; j <= b.Length; j++)
            {
                int cost = a[i - 1] == b[j - 1] ? 0 : 1;
                d[i, j] = Math.Min(Math.Min(d[i - 1, j] + 1, d[i, j - 1] + 1), d[i - 1, j - 1] + cost);
                if (i > 1 && j > 1 && a[i - 1] == b[j - 2] && a[i - 2] == b[j - 1]) d[i, j] = Math.Min(d[i, j], d[i - 2, j - 2] + 1);
            }
        return d[a.Length, b.Length];
    }

    /// Score a parsed result against the query and explain the match.
    public (int score, List<string> matchedOn) Score(FxwResult r, IEnumerable<SearchTerm> foundBy)
    {
        var why = new List<string>();
        int score = 0;
        foreach (var t in foundBy) { score += t.Weight; if (!why.Contains(t.Label)) why.Add(t.Label); }

        var title = r.FullTitle.ToLowerInvariant();
        var text = (title + " " + r.Excerpt).ToLowerInvariant();
        var words = Words.Select(w => Corrections.FirstOrDefault(c => c.from == w).to ?? w).Distinct().ToList();
        int inTitle = words.Count(w => title.Contains(w));
        if (words.Count > 0 && inTitle == words.Count) { score += 6; why.Insert(0, "name"); }
        else if (inTitle > 0) { score += 2 * inTitle; why.Insert(0, "name:partial"); }
        else if (words.Any(w => text.Contains(w))) { score += 1; why.Add("text"); }

        if (FilmSim != null && r.Recipe.FilmSim == FilmSim) { score += 6; why.Add("filmSim:" + FilmSim); }
        if (DynamicRange != null && r.Recipe.DynamicRange == DynamicRange) { score += 4; why.Add("dynamicRange:" + DynamicRange); }
        if (CameraModel != null && title.Contains(CameraModel.ToLowerInvariant())) { score += 4; why.Add("camera:" + CameraModel); }
        else if (Sensor != null && r.Sensor == Sensor) { score += 3; why.Add("sensor:" + Sensor); }
        if (r.Xe5Compatible) score += 1;
        return (score, why);
    }
}
