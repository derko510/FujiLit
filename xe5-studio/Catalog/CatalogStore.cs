using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using XE5Studio.Codec;

namespace XE5Studio.Catalog;

public sealed class CatalogImage
{
    [JsonPropertyName("src")] public string? Src { get; set; }
    [JsonPropertyName("thumb")] public string? Thumb { get; set; }
    [JsonPropertyName("width")] public int? Width { get; set; }
    [JsonPropertyName("height")] public int? Height { get; set; }
    [JsonPropertyName("alt")] public string? Alt { get; set; }
    // Accept the short names too.
    [JsonPropertyName("w")] public int? W { set { Width ??= value; } get => null; }
    [JsonPropertyName("h")] public int? H { set { Height ??= value; } get => null; }
}

/// One recipe ("sim") from data/fxw-catalog.json, built by tools/fxw-catalog. Ids look like "fxw-119590".
public sealed class CatalogEntry
{
    [JsonPropertyName("id"), JsonConverter(typeof(IdConverter))] public string Id { get; set; } = "";
    [JsonPropertyName("source")] public string? Source { get; set; }
    [JsonPropertyName("author")] public string? Author { get; set; }
    [JsonPropertyName("sourceUrl")] public string? SourceSite { get; set; }
    [JsonPropertyName("sources")] public List<JsonElement>? Sources { get; set; }
    [JsonPropertyName("duplicateIds")] public List<string>? DuplicateIds { get; set; }
    [JsonPropertyName("recipeBy")] public string? RecipeBy { get; set; }
    [JsonPropertyName("name")] public string Name { get; set; } = "";
    [JsonPropertyName("fullTitle")] public string? FullTitle { get; set; }
    [JsonPropertyName("url")] public string? Url { get; set; }
    [JsonPropertyName("date")] public string? Date { get; set; }
    [JsonPropertyName("sensor")] public string? Sensor { get; set; }
    [JsonPropertyName("cameras")] public List<string>? Cameras { get; set; }
    [JsonPropertyName("image")] public string? Image { get; set; }
    [JsonPropertyName("images")] public List<CatalogImage>? Images { get; set; }
    [JsonPropertyName("excerpt")] public string? Excerpt { get; set; }
    [JsonPropertyName("recipe")] public Recipe? Recipe { get; set; }
    [JsonPropertyName("tags")] public List<string>? Tags { get; set; }
    [JsonPropertyName("keywords")] public Dictionary<string, int>? Keywords { get; set; }
    [JsonPropertyName("lookSummary")] public string? LookSummary { get; set; }

    [JsonIgnore] public bool WorksOnXe5 => Sensor is "X-Trans V" or "X-Trans IV";

    /// Post ids this entry stands for (its own plus merged duplicates), for de-duplicating live search results.
    [JsonIgnore] public HashSet<long> PostIds { get; } = [];

    /// Photos that look like title graphics (a video post's title card); kept, but never the cover or the hero.
    [JsonIgnore] public HashSet<string> TextImages { get; set; } = [];

    /// Photos for the entry: images[] when present, else the single lead image.
    [JsonIgnore]
    public List<CatalogImage> Photos =>
        Images is { Count: > 0 } ? Images.Where(i => !string.IsNullOrEmpty(i.Src)).ToList()
        : Image != null ? [new CatalogImage { Src = Image }] : [];

    sealed class IdConverter : JsonConverter<string>
    {
        public override string Read(ref Utf8JsonReader r, Type t, JsonSerializerOptions o) =>
            r.TokenType == JsonTokenType.Number ? "fxw-" + r.GetInt64() : r.GetString() ?? "";
        public override void Write(Utf8JsonWriter w, string v, JsonSerializerOptions o) => w.WriteStringValue(v);
    }
}

/// Feed item (DESIGN.md §9). SimId is the catalog id ("fxw-…") or "live:&lt;post id&gt;". Photo/thumb are source URLs;
/// the UI loads them through /api/img?u=…&amp;w=….
public sealed record FeedPhoto(
    string SimId, string? Photo, string? Thumb, int? W, int? H, string Name, string? FilmSim, string? Color, bool WorksOnXe5)
{
    /// Source post URL (the Saved state is keyed by it).
    public string? Url { get; init; }
    [JsonIgnore] public string? Date { get; init; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public List<string>? MatchedOn { get; init; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public string? Look { get; init; }
}

/// Shelf / featured card. Look = 3–4 words on what sets this sim apart ("Cool, soft, fine grain"); LookSummary = the full sentence.
public sealed record ShelfCard(string SimId, string Name, string? Look, string? FilmSim, string? Photo, string? Thumb, int? W, int? H, string? Color, bool WorksOnXe5, string? Url)
{
    public string? LookSummary { get; init; }
}

/// Nearest catalog sim for a camera slot that matches none exactly ("close to Kodak Ultramax 400").
/// Differs = the settings that differ (same film simulation is preferred whenever one exists).
public sealed record NearestSim(string SimId, string Name, string? FilmSim, string? Photo, string? Thumb, int? W, int? H, string? Color, List<string> Differs, double Distance)
{
    public bool SameFilmSim { get; init; }
    /// 0..1 closeness: 1 / (1 + distance / 3). 1 = identical settings, 0.5 = distance 3 (e.g. three tone steps).
    public double Score => Math.Round(1 / (1 + Distance / 3), 2);
}

public sealed record FeedPage(List<FeedPhoto> Items, string? NextCursor, int? Total)
{
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public bool? ClosestMatches { get; init; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public List<string>? Corrections { get; init; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public List<string>? Terms { get; init; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public string? Warning { get; init; }
    /// Film simulation -> count over the whole list (for the filter row); on per-sim feeds.
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public Dictionary<string, int>? FilmSims { get; init; }
    /// q: feeds only: live results were still loading; ask for the first page again in ~1.5 s for the merged list.
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public bool? LivePending { get; init; }
}

/// Loads the Fuji X Weekly catalog (data\ next to the project or exe, or the copy embedded at build time) and serves
/// shelves, sims, catalog search, the photo feed and slot matching from memory.
public sealed class CatalogStore
{
    public const string SourceName = "Fuji X Weekly";
    static readonly JsonSerializerOptions JsonOpts = new() { PropertyNameCaseInsensitive = true, NumberHandling = JsonNumberHandling.AllowReadingFromString };

    sealed class Snapshot
    {
        public required List<CatalogEntry> Entries;
        public required Dictionary<string, CatalogEntry> ById;
        public required Dictionary<long, CatalogEntry> ByPostId;
        public required CatalogSearch Search;
        public required List<ShelfDef> Shelves;
        public required string Origin;
        public (int done, int total)? Building;
        public DateTime CatalogMtime, CollectionsMtime;
        public string? CatalogPath, CollectionsPath;
    }

    public sealed record ShelfDef(string Id, string Title, string Subtitle, int Total, List<string> Ids);

    Snapshot? _snap;
    readonly object _lock = new();
    DateTime _lastCheck = DateTime.UtcNow;
    readonly Dictionary<string, List<FeedPhoto>> _feedCache = new();

    /// Average colour per source photo URL (set by Program from ImageProxy.Colors).
    public Func<string?, string?> ColorOf { get; set; } = _ => null;

    public bool Loaded => Snap != null;
    public int Count => Snap?.Entries.Count ?? 0;
    public string? Origin => Snap?.Origin;

    public CatalogStore() { try { Reload(); } catch (Exception e) { Console.Error.WriteLine("Catalog load failed: " + e.Message); } }

    Snapshot? Snap
    {
        get
        {
            // Pick up a rebuilt catalog without restarting (checked at most every 15 s).
            if (DateTime.UtcNow - _lastCheck > TimeSpan.FromSeconds(15))
            {
                _lastCheck = DateTime.UtcNow;
                var s = _snap;
                try
                {
                    var cat = FindDataFile("fxw-catalog.json");
                    var col = FindDataFile("fxw-collections.json");
                    bool changed = cat != s?.CatalogPath || (cat != null && File.GetLastWriteTimeUtc(cat) != s?.CatalogMtime) ||
                                   col != s?.CollectionsPath || (col != null && File.GetLastWriteTimeUtc(col) != s?.CollectionsMtime);
                    if (changed && cat != null) Reload();
                }
                catch (Exception e) { Console.Error.WriteLine("Catalog reload failed: " + e.Message); }
            }
            return _snap;
        }
    }

    // ---------------- loading ----------------

    static IEnumerable<string> DataDirs()
    {
        if (Environment.GetEnvironmentVariable("FUJILIT_DATA") is string env && env.Length > 0) yield return env;
        foreach (var start in new[] { AppContext.BaseDirectory, Directory.GetCurrentDirectory() })
        {
            var d = new DirectoryInfo(start);
            for (int i = 0; i < 7 && d != null; i++, d = d.Parent) yield return Path.Combine(d.FullName, "data");
        }
    }

    static string? FindDataFile(string name) => DataDirs().Select(d => Path.Combine(d, name)).FirstOrDefault(File.Exists);

    static Stream? Embedded(string name) => typeof(CatalogStore).Assembly.GetManifestResourceStream("data/" + name);

    static long? PostIdOf(string? id) =>
        id != null && id.StartsWith("fxw-") && long.TryParse(id[4..], out var n) ? n : id != null && long.TryParse(id, out var m) ? m : null;

    public void Reload()
    {
        var catPath = FindDataFile("fxw-catalog.json");
        List<CatalogEntry>? entries = null;
        string origin;
        if (catPath != null)
        {
            using var f = new FileStream(catPath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
            entries = JsonSerializer.Deserialize<List<CatalogEntry>>(f, JsonOpts);
            origin = catPath;
        }
        else if (Embedded("fxw-catalog.json") is Stream es)
        {
            using (es) entries = JsonSerializer.Deserialize<List<CatalogEntry>>(es, JsonOpts);
            origin = "embedded";
        }
        else { _snap = null; return; }
        entries ??= [];

        foreach (var e in entries)
        {
            e.Tags ??= [];
            // Round 2: clean display names ("PRO Negative 160C", not the raw post title) and keep title cards off the cover,
            // here as well as in tools/fxw-catalog, so a catalog built before that change reads right too.
            e.Name = SimNames.Clean(e.Name, e.FullTitle);
            e.TextImages = SimNames.DemoteTextImages(e);
            if (PostIdOf(e.Id) is long pid) e.PostIds.Add(pid);
            foreach (var dup in e.DuplicateIds ?? []) if (PostIdOf(dup) is long dp) e.PostIds.Add(dp);
            if (e.Sources != null)
                foreach (var s in e.Sources)
                    if (s.ValueKind == JsonValueKind.Object && s.TryGetProperty("id", out var sid) && PostIdOf(sid.ValueKind == JsonValueKind.Number ? sid.GetInt64().ToString() : sid.GetString()) is long p2)
                        e.PostIds.Add(p2);
            if (e.Recipe != null)
            {
                // Catalog uses "exposureComp"; the Recipe shape uses "exposureCompensation".
                if (e.Recipe.Extra?.Remove("exposureComp", out var ec) == true && ec.ValueKind == JsonValueKind.String) e.Recipe.ExposureCompensation ??= ec.GetString();
                e.Recipe.Name = e.Name;
                e.Recipe.Source = SourceName;
                e.Recipe.SourceUrl = e.Url;
                e.Recipe.Image = e.Photos.FirstOrDefault()?.Src;
                e.Recipe.Sensor = e.Sensor;
                e.Recipe.Tags ??= [.. e.Tags];
                e.Recipe.Notes ??= "";
                e.LookSummary ??= Looks.Summary(e.Recipe, e.Tags);
                // Same convention as the live parser (FxwParser): a setting the recipe doesn't list is off on the camera.
                e.Recipe.DRangePriority ??= "Off";
                e.Recipe.SmoothSkin ??= "Off";
                if (Looks.IsMono(e.Recipe)) { e.Recipe.MonoWC ??= 0; e.Recipe.MonoMG ??= 0; }
            }
        }
        entries = entries.Where(e => e.Recipe != null && e.Id.Length > 0).OrderByDescending(e => e.Date, StringComparer.Ordinal).ToList();
        var search = new CatalogSearch(entries);
        var byId = entries.GroupBy(e => e.Id).ToDictionary(g => g.Key, g => g.First());
        var byPost = new Dictionary<long, CatalogEntry>();
        foreach (var e in entries) foreach (var p in e.PostIds) byPost.TryAdd(p, e);

        // Shelves: titles and order from data/fxw-collections.json; full membership computed with the collections.mjs rules.
        var computed = BuildShelves(entries, search).ToDictionary(s => s.Id);
        var colPath = catPath != null ? FindDataFile("fxw-collections.json") : null;
        var shelves = new List<ShelfDef>();
        try
        {
            using var cs = colPath != null ? new FileStream(colPath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete) : Embedded("fxw-collections.json");
            if (cs != null)
            {
                using var doc = JsonDocument.Parse(cs);
                foreach (var c in doc.RootElement.GetProperty("collections").EnumerateArray())
                {
                    var id = c.GetProperty("id").GetString()!;
                    var fileIds = c.GetProperty("recipeIds").EnumerateArray()
                        .Select(x => x.ValueKind == JsonValueKind.Number ? "fxw-" + x.GetInt64() : x.GetString()!).Where(byId.ContainsKey).ToList();
                    // Seasonal shelves keep only sims really about the season (an older collections file may list
                    // a summer recipe tagged "winter" because its post mentions January).
                    if (Scenes.ShelfScene.TryGetValue(id, out var scene)) fileIds = fileIds.Where(x => Scenes.Fits(byId[x], scene)).ToList();
                    // The file's order first (DESIGN.md: shelves come from fxw-collections.json); the computed full list adds the rest for See all.
                    var ids = computed.TryGetValue(id, out var comp) ? fileIds.Concat(comp.Ids.Where(x => !fileIds.Contains(x))).ToList() : fileIds;
                    shelves.Add(new ShelfDef(id, c.GetProperty("title").GetString() ?? id, c.TryGetProperty("subtitle", out var st) ? st.GetString() ?? "" : "", ids.Count, ids));
                }
            }
        }
        catch (Exception e) { Console.Error.WriteLine("Collections file unreadable, using built-in shelves: " + e.Message); shelves.Clear(); }
        if (shelves.Count == 0) shelves = [.. computed.Values];

        (int, int)? building = null;
        try
        {
            var metaPath = catPath != null ? FindDataFile("fxw-catalog.meta.json") : null;
            if (metaPath != null)
            {
                using var md = JsonDocument.Parse(File.ReadAllText(metaPath));
                var src = md.RootElement.TryGetProperty("bySource", out var bs) && bs.TryGetProperty("fxw", out var fx) ? fx : md.RootElement;
                bool complete = src.TryGetProperty("complete", out var cp) && cp.ValueKind == JsonValueKind.True;
                if (!complete && src.TryGetProperty("postsScanned", out var ps) && src.TryGetProperty("postsFound", out var pf))
                    building = (ps.GetInt32(), pf.GetInt32());
            }
        }
        catch { }

        lock (_lock)
        {
            _snap = new Snapshot
            {
                Entries = entries, ById = byId, ByPostId = byPost, Search = search, Shelves = shelves, Origin = origin, Building = building,
                CatalogPath = catPath, CatalogMtime = catPath != null ? File.GetLastWriteTimeUtc(catPath) : default,
                CollectionsPath = colPath, CollectionsMtime = colPath != null ? File.GetLastWriteTimeUtc(colPath) : default,
            };
            _feedCache.Clear();
        }
    }

    // Port of tools/fxw-catalog/collections.mjs SHELVES / buildCollections (without the 24-item cut, for See all).
    sealed record ShelfRule(string Id, string Title, string Subtitle, string? Query, string[]? TagsAny, string[]? TagsAll, string? Sensor, bool ByDate);

    static readonly ShelfRule[] ShelfRules =
    [
        new("snow-mountains", "Snow & Mountains", "Crisp, cold looks for ski days, snowboarding and alpine trips", "snow winter ski mountain", ["snow", "winter", "ski", "snowboard"], null, null, false),
        new("night-neon", "Night & Neon", "Recipes that love city lights, tungsten and after-dark scenes", "night neon city lights", ["night"], null, null, false),
        new("warm-kodak", "Warm Kodak looks", "Portra, Gold, Ektar and friends: golden, nostalgic color", "warm kodak gold portra", null, ["kodak", "warm"], null, false),
        new("black-white", "Black & White", "Acros and Monochrome recipes, from soft to gritty", "black and white", ["b&w"], null, null, false),
        new("summer-beach", "Summer & Beach", "Sunny, bright looks for the coast and long summer days", "summer beach sunny ocean", ["summer", "beach"], null, null, false),
        new("moody-cinematic", "Moody & Cinematic", "Film-still color, deep shadows and dramatic contrast", "moody cinematic dramatic", ["cinematic"], null, null, false),
        new("vintage-faded", "Vintage & Faded", "Expired-film fades, retro color and soft contrast", "vintage faded retro", ["vintage", "faded"], null, null, false),
        new("portraits", "Portraits", "Flattering skin tones for people and portraits", "portrait skin tones people", ["portrait"], null, null, false),
        new("x-e5", "Made for your X-E5", "Written for cameras like yours, newest first", null, null, null, "X-Trans V", true),
        new("new", "New this week", "The latest recipes from Fuji X Weekly", null, null, null, null, true),
    ];

    static List<ShelfDef> BuildShelves(List<CatalogEntry> entries, CatalogSearch search)
    {
        var list = new List<ShelfDef>();
        foreach (var r in ShelfRules)
        {
            bool Keep(CatalogEntry e) =>
                (r.Sensor == null || e.Sensor == r.Sensor) &&
                (r.TagsAny == null || r.TagsAny.Any(t => e.Tags!.Contains(t))) &&
                (r.TagsAll == null || r.TagsAll.All(t => e.Tags!.Contains(t))) &&
                (!Scenes.ShelfScene.TryGetValue(r.Id, out var scene) || Scenes.Fits(e, scene));
            List<CatalogEntry> picked;
            if (r.Query != null && !r.ByDate)
            {
                picked = search.Search(r.Query, entries.Count).Results.Where(h => h.Score > 0).Select(h => h.Entry).Where(Keep).ToList();
                var seen = picked.Select(e => e.Id).ToHashSet();
                picked.AddRange(entries.Where(e => Keep(e) && !seen.Contains(e.Id)));
            }
            else picked = entries.Where(Keep).OrderByDescending(e => e.Date, StringComparer.Ordinal).ToList();
            list.Add(new ShelfDef(r.Id, r.Title, r.Subtitle, picked.Count, picked.Select(e => e.Id).ToList()));
        }
        return list;
    }

    // ---------------- cards / sims ----------------

    /// ~600 px rendition of a wp.com image (used as `thumb` when the catalog has none).
    public static string? ThumbOf(string? url, int width = 600)
    {
        if (string.IsNullOrEmpty(url) || !Uri.TryCreate(url, UriKind.Absolute, out var u)) return url;
        if (!u.Host.EndsWith("wp.com", StringComparison.OrdinalIgnoreCase)) return url;
        return $"{u.Scheme}://{u.Host}{u.AbsolutePath}?w={width}&ssl=1";
    }

    public ShelfCard Card(CatalogEntry e, CatalogImage? photo = null)
    {
        var p = photo ?? e.Photos.FirstOrDefault();
        return new ShelfCard(e.Id, e.Name, Looks.Short(e.Recipe, e.Tags ?? []), e.Recipe?.FilmSim, p?.Src, p?.Thumb ?? ThumbOf(p?.Src), p?.Width, p?.Height,
            ColorOf(p?.Src), e.WorksOnXe5, e.Url) { LookSummary = e.LookSummary };
    }

    /// The widest landscape photo of a sim (else its widest photo); null when it has none.
    public static CatalogImage? WidestLandscape(CatalogEntry e)
    {
        var all = e.Photos;
        var ps = all.Where(p => p.Src == null || !e.TextImages.Contains(p.Src)).ToList();
        if (ps.Count == 0) ps = all;
        return ps.Where(p => p.Width > 0 && p.Height > 0 && p.Width > p.Height).OrderByDescending(p => p.Width).FirstOrDefault()
            ?? ps.OrderByDescending(p => p.Width ?? 0).FirstOrDefault();
    }

    static int LandscapeWidth(CatalogEntry e) => WidestLandscape(e) is { Width: int w, Height: int h } && w > h ? w : 0;

    /// Set by Program from the connected camera (display name, generation) so the "Made for your …" shelf names it.
    public Func<(string? Name, string? Generation)> Camera { get; set; } = () => (null, null);

    /// Accepts "fxw-123", "123" (post id) or a merged duplicate's post id.
    public CatalogEntry? Get(string? id)
    {
        var s = Snap;
        if (s == null || string.IsNullOrEmpty(id)) return null;
        if (s.ById.TryGetValue(id, out var e)) return e;
        return PostIdOf(id) is long pid && s.ByPostId.TryGetValue(pid, out var e2) ? e2 : null;
    }

    public CatalogEntry? GetByPostId(long postId) => Snap?.ByPostId.GetValueOrDefault(postId);

    /// The sim object (DESIGN.md §9): the catalog record as stored, plus worksOnXe5, look and a color per image.
    public object SimObject(CatalogEntry e) => new
    {
        id = e.Id, name = e.Name, fullTitle = e.FullTitle, url = e.Url, date = e.Date?.Length >= 10 ? e.Date[..10] : e.Date,
        source = e.Source ?? SourceName, author = e.Author, recipeBy = e.RecipeBy, duplicateIds = e.DuplicateIds ?? [], sensor = e.Sensor, cameras = e.Cameras ?? [],
        worksOnXe5 = e.WorksOnXe5, lookSummary = e.LookSummary, look = e.LookSummary, tags = e.Tags,
        images = e.Photos.Select(p => new { src = p.Src, thumb = p.Thumb ?? ThumbOf(p.Src), width = p.Width, height = p.Height, alt = p.Alt, color = ColorOf(p.Src) }).ToList(),
        recipe = e.Recipe,
        live = false,
    };

    /// Every catalog photo: each sim's first photo (what shelves and per-sim feeds show) first, then the rest.
    public IEnumerable<string> AllPhotoUrls()
    {
        var s = Snap;
        if (s == null) return [];
        return s.Entries.Where(e => e.Photos.Count > 0).Select(e => e.Photos[0].Src!)
            .Concat(s.Entries.SelectMany(e => e.Photos.Skip(1).Select(p => p.Src!)));
    }

    public CatalogSearchResult? Search(string q, int limit, string? sensor) => Snap?.Search.Search(q, limit, sensor);

    /// The season's shelf: Snow & Mountains Dec–Mar, Summer & Beach Jun–Aug, otherwise none.
    static string? SeasonShelf(DateTime now) => now.Month is 12 or 1 or 2 or 3 ? "snow-mountains" : now.Month is 6 or 7 or 8 ? "summer-beach" : null;

    /// A post title standing in for a sim name ("Shooting with ChatGPT AI"): a sentence about the post, not a recipe.
    static readonly Regex PostTitleName = new(@"^\s*\w+ing\s+(with|the|my|a|an|on|in)\b|\bchatgpt\b", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
    public static bool LooksLikePostTitle(string? name) => !string.IsNullOrEmpty(name) && PostTitleName.IsMatch(name);

    /// The (at most 12) sims a shelf shows on the Store: no two with the same name (round-2 P2-3), no post titles on a
    /// mood shelf, and none in `skip` (sims an earlier shelf already showed).
    static IEnumerable<string> ShelfIds(Snapshot s, ShelfDef sh, HashSet<string>? skip = null, int take = 12)
    {
        var names = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        int n = 0;
        foreach (var id in sh.Ids)
        {
            if (n >= take) yield break;
            if (skip != null && skip.Contains(id)) continue;
            var e = s.ById.GetValueOrDefault(id);
            if (e == null) continue;
            var key = Regex.Replace(e.Name ?? id, @"\s+", " ").Trim();
            if (!names.Add(key)) continue;
            if (sh.Id is not ("x-e5" or "new") && LooksLikePostTitle(e.Name)) continue;
            n++;
            yield return id;
        }
    }

    /// For a seasonal hero: the widest landscape photo whose caption names the scene ("snow", "beach"), else null.
    /// Captions are rare in the catalog, so for snow the photo's own average colour also counts: a bright, nearly
    /// colourless frame (snow under a pale sky) rather than a street or a dumpster.
    CatalogImage? ScenePhoto(CatalogEntry e, string? scene)
    {
        if (scene == null) return null;
        var words = scene == "winter" ? new[] { "snow", "snowy", "ski", "skiing", "mountain", "mountains", "alpine", "winter", "frost" }
                                      : new[] { "beach", "summer", "ocean", "sea", "seaside", "surf", "sunny", "coast" };
        var land = e.Photos.Where(p => p.Width > 0 && p.Height > 0 && p.Width > p.Height && (p.Src == null || !e.TextImages.Contains(p.Src))).ToList();
        var captioned = land.Where(p => Text.Tokenize(p.Alt).Any(t => words.Contains(t))).OrderByDescending(p => p.Width).FirstOrDefault();
        if (captioned != null || scene != "winter") return captioned;
        CatalogImage? best = null; double bestScore = 0;
        foreach (var p in land)
        {
            if (SnowScore(ColorOf(p.Src)) is double sc && sc > bestScore) { best = p; bestScore = sc; }
        }
        return best;
    }

    /// How much an average colour looks like snow: light (≥ 0.62) and nearly grey, cool rather than warm. Null below that.
    static double? SnowScore(string? hex)
    {
        if (hex is not { Length: 7 } || hex[0] != '#') return null;
        try
        {
            double r = Convert.ToInt32(hex.Substring(1, 2), 16) / 255.0, g = Convert.ToInt32(hex.Substring(3, 2), 16) / 255.0, b = Convert.ToInt32(hex.Substring(5, 2), 16) / 255.0;
            double l = 0.2126 * r + 0.7152 * g + 0.0722 * b, sat = Math.Max(r, Math.Max(g, b)) - Math.Min(r, Math.Min(g, b));
            if (l < 0.62 || sat > 0.18 || r - b > 0.06) return null;
            return l - sat;
        }
        catch { return null; }
    }

    public object Shelves(DateTime? now = null)
    {
        var s = Snap;
        if (s == null) return new { featured = (object?)null, shelves = Array.Empty<object>(), catalog = new { ready = false, count = 0, building = (object?)null } };
        var today = now ?? DateTime.Now;
        var season = SeasonShelf(today);
        var ordered = new List<ShelfDef>();
        void Add(string? id) { var sh = s.Shelves.FirstOrDefault(x => x.Id == id); if (sh != null && !ordered.Contains(sh)) ordered.Add(sh); }
        Add(season); Add("x-e5"); Add("new");
        foreach (var sh in s.Shelves) Add(sh.Id);

        // Featured: from the season's collection (else Made for X-E5), rotating daily. The hero is shown large, so prefer sims
        // with a landscape photo of 1600 px or more, then 1200 px or more, then the rest; the card carries the sim's widest
        // landscape photo (w/h are that photo's pixels, so the UI never has to upscale it).
        var featShelf = s.Shelves.FirstOrDefault(x => x.Id == season) ?? s.Shelves.FirstOrDefault(x => x.Id == "x-e5") ?? s.Shelves.FirstOrDefault();
        object? featured = null;
        if (featShelf != null)
        {
            // The hero says "Snow & Mountains" over its photo, so it is one of the sims that shelf shows (review round 3,
            // round-2 P2-3), the ones most about the scene first, on a photo whose caption names the scene when it has one.
            var scene = Scenes.ShelfScene.GetValueOrDefault(featShelf.Id);
            var cands = ShelfIds(s, featShelf).Select(id => s.ById.GetValueOrDefault(id)).Where(e => e != null && e.Photos.Count > 0).Select(e => e!).ToList();
            if (scene != null && cands.Count > 3)
            {
                var strong = cands.Where(e => Scenes.Strength(e, scene, true) >= 3).ToList();
                if (strong.Count >= 3) cands = strong;
                // A sim with a photo captioned with the scene beats one whose widest photo is a street.
                var pictured = cands.Where(e => ScenePhoto(e, scene) != null).ToList();
                if (pictured.Count > 0) cands = pictured;
            }
            // Rotate among sims with a >= 1600 px landscape photo when there are 3+, else among those >= 1200 px (even just
            // one or two), else among all; a soft, upscaled hero is worse than a hero that repeats.
            var w1600 = cands.Where(e => LandscapeWidth(e) >= 1600).ToList();
            var w1200 = cands.Where(e => LandscapeWidth(e) >= 1200).ToList();
            var pool = (w1600.Count >= 3 ? w1600 : w1200.Count > 0 ? w1200 : cands)
                .OrderByDescending(e => e.WorksOnXe5).ThenByDescending(LandscapeWidth).Take(12).ToList();
            if (pool.Count > 0)
            {
                int day = (int)(today.Date - DateTime.UnixEpoch).TotalDays;
                var pick = pool[day % pool.Count];
                var scenePhoto = ScenePhoto(pick, scene);
                // scenePhoto: the photo was picked for its subject; the UI keeps it rather than swapping in a wider one.
                featured = new { collection = new { id = featShelf.Id, title = DisplayTitle(featShelf) }, sim = Card(pick, scenePhoto ?? WidestLandscape(pick)), scenePhoto = scenePhoto != null };
            }
        }
        // Cards shown on earlier shelves are skipped on Made for X-E5 / New this week so those two don't open with the same sims.
        var shown = new HashSet<string>();
        var shelves = new List<object>();
        foreach (var sh in ordered.Where(sh => sh.Ids.Count >= 4))
        {
            var ids = sh.Id is "x-e5" or "new" ? ShelfIds(s, sh, shown).ToList() : ShelfIds(s, sh).ToList();
            if (ids.Count < 4) ids = ShelfIds(s, sh).ToList();
            if (sh.Id is "x-e5" or "new") shown.UnionWith(ids);
            shelves.Add(new
            {
                id = sh.Id, title = DisplayTitle(sh), subtitle = sh.Subtitle, total = sh.Total, filter = "shelf:" + sh.Id,
                sims = ids.Select(id => s.ById.GetValueOrDefault(id)).Where(e => e != null).Select(e => Card(e!)).ToList(),
            });
        }
        return new
        {
            featured, shelves,
            catalog = new { ready = true, count = s.Entries.Count, building = s.Building is (int d, int t) ? new { done = d, total = t } : null },
        };
    }

    // ---------------- slot matching ----------------

    static readonly string[] MatchFields =
        ["filmSim", "grainRoughness", "grainSize", "colorChrome", "colorChromeFxBlue", "wbMode", "kelvin", "wbRed", "wbBlue",
         "dynamicRange", "highlight", "shadow", "color", "sharpness", "highIsoNR", "clarity", "monoWC", "monoMG", "smoothSkin", "dRangePriority"];

    /// A catalog sim whose settings equal the slot's (fields unknown on either side are ignored; at least 10 must compare).
    public string? MatchSlot(Recipe slot)
    {
        var s = Snap;
        if (s == null) return null;
        foreach (var e in s.Entries)
        {
            var r = e.Recipe!;
            int compared = 0; bool ok = true;
            foreach (var f in MatchFields)
            {
                if (f == "kelvin" && slot.WbMode != "Kelvin") continue;
                if (f == "grainSize" && slot.GrainRoughness == "Off") continue;
                if (f is "monoWC" or "monoMG" && !Looks.IsMono(slot)) continue;
                var a = RecipeCodec.Get(slot, f); var b = RecipeCodec.Get(r, f);
                if (a == null || b == null) continue;
                compared++;
                if (!RecipeCodec.ValuesEqual(a, b)) { ok = false; break; }
            }
            if (ok && compared >= 10) return e.Id;
        }
        return null;
    }

    static int Strength(object? v) => (v as string)?.Trim().ToLowerInvariant() switch { "off" => 0, "weak" => 1, "strong" => 2, _ => -1 };

    /// How far two recipes are apart, per field (0 = same). Fields unknown on either side are ignored.
    static List<(string field, double d)> Distance(Recipe slot, Recipe r)
    {
        var parts = new List<(string, double)>();
        void Num(string f, double weight)
        {
            if (Convert.ToDouble(RecipeCodec.Get(slot, f) ?? double.NaN) is var a && Convert.ToDouble(RecipeCodec.Get(r, f) ?? double.NaN) is var b
                && !double.IsNaN(a) && !double.IsNaN(b) && Math.Abs(a - b) > 1e-9) parts.Add((f, Math.Abs(a - b) * weight));
        }
        void Str(string f, double weight)
        {
            var a = RecipeCodec.Get(slot, f); var b = RecipeCodec.Get(r, f);
            if (a != null && b != null && !RecipeCodec.ValuesEqual(a, b)) parts.Add((f, weight));
        }
        void Lvl(string f, double weight)
        {
            int a = Strength(RecipeCodec.Get(slot, f)), b = Strength(RecipeCodec.Get(r, f));
            if (a >= 0 && b >= 0 && a != b) parts.Add((f, Math.Abs(a - b) * weight));
        }
        Str("filmSim", 10);
        Lvl("grainRoughness", 1);
        if (Strength(slot.GrainRoughness) > 0 && Strength(r.GrainRoughness) > 0) Str("grainSize", 0.5);
        Lvl("colorChrome", 1); Lvl("colorChromeFxBlue", 1);
        Str("wbMode", 2);
        if (slot.WbMode == "Kelvin" && r.WbMode == "Kelvin") Num("kelvin", 1 / 500.0);
        Num("wbRed", 0.5); Num("wbBlue", 0.5);
        Str("dynamicRange", 1);
        Num("highlight", 1); Num("shadow", 1); Num("color", 1); Num("sharpness", 0.5); Num("clarity", 0.5); Num("highIsoNR", 0.25);
        if (Looks.IsMono(slot) && Looks.IsMono(r)) { Num("monoWC", 0.5); Num("monoMG", 0.5); }
        return parts;
    }

    /// The closest catalog sim to a camera slot (for slots with no exact match): same film simulation when the catalog has
    /// one, then the smallest weighted settings distance; ties go to X-Trans IV/V recipes, then the newest.
    public const double MaxNearestDistance = 12; // score 0.2

    public NearestSim? NearestSlot(Recipe slot)
    {
        var s = Snap;
        if (s == null || slot.FilmSim == null) return null;
        var scored = s.Entries.Where(e => e.Photos.Count > 0)
            .Select(e => (e, parts: Distance(slot, e.Recipe!)))
            .Select(x => (x.e, x.parts, d: x.parts.Sum(p => p.d), same: RecipeCodec.ValuesEqual(slot.FilmSim, x.e.Recipe!.FilmSim)))
            .ToList();
        var pool = scored.Any(x => x.same) ? scored.Where(x => x.same) : scored;
        var best = pool.OrderBy(x => x.d).ThenByDescending(x => x.e.WorksOnXe5).ThenByDescending(x => x.e.Date, StringComparer.Ordinal).FirstOrDefault();
        // Too far to be useful (score under 0.2): no nearest at all, the UI shows the stock tile.
        if (best.e == null || best.d > MaxNearestDistance) return null;
        var p = best.e.Photos[0];
        return new NearestSim(best.e.Id, best.e.Name, best.e.Recipe!.FilmSim, p.Src, p.Thumb ?? ThumbOf(p.Src), p.Width, p.Height, ColorOf(p.Src),
            best.parts.OrderByDescending(x => x.d).Select(x => x.field).ToList(), Math.Round(best.d, 2)) { SameFilmSim = best.same };
    }

    // ---------------- feed ----------------

    public const int FeedPageSize = 30;
    const int NoRepeatWindow = 30;

    static uint Fnv(string s) { uint h = 2166136261; foreach (var c in s) { h ^= c; h *= 16777619; } return h; }

    /// mulberry32: tiny and stable across runtimes (System.Random's sequence is not guaranteed).
    sealed class Rng(uint seed)
    {
        uint _a = seed;
        public double Next()
        {
            uint t = _a += 0x6D2B79F5;
            t = (t ^ (t >> 15)) * (t | 1);
            t ^= t + ((t ^ (t >> 7)) * (t | 61));
            return (t ^ (t >> 14)) / 4294967296.0;
        }
    }

    public static FeedPhoto Photo(CatalogEntry e, CatalogImage p) =>
        new(e.Id, p.Src, p.Thumb ?? ThumbOf(p.Src), p.Width, p.Height, e.Name, e.Recipe?.FilmSim, null, e.WorksOnXe5) { Url = e.Url, Date = e.Date };

    /// Spread photos so no sim repeats within the window (min(30, sims in pool)) and neighbours differ in film simulation where possible.
    public static List<FeedPhoto> Interleave(List<FeedPhoto> input)
    {
        int distinct = input.Select(p => p.SimId).Distinct().Count();
        int window = Math.Max(1, Math.Min(NoRepeatWindow, distinct));
        var pending = new LinkedList<FeedPhoto>(input);
        var outList = new List<FeedPhoto>(input.Count);
        var lastPos = new Dictionary<string, int>();
        while (pending.Count > 0)
        {
            int pos = outList.Count;
            string? prevSim = pos > 0 ? outList[^1].FilmSim : null;
            LinkedListNode<FeedPhoto>? pick = null, okSpacing = null, best = null;
            int bestGap = -1, scanned = 0;
            for (var n = pending.First; n != null && scanned < 600; n = n.Next, scanned++)
            {
                int gap = lastPos.TryGetValue(n.Value.SimId, out var lp) ? pos - lp : int.MaxValue;
                if (gap >= window)
                {
                    if (n.Value.FilmSim != prevSim || prevSim == null) { pick = n; break; }
                    okSpacing ??= n;
                }
                if (gap > bestGap) { bestGap = gap; best = n; }
            }
            pick ??= okSpacing ?? best ?? pending.First!;
            outList.Add(pick.Value);
            lastPos[pick.Value.SimId] = pos;
            pending.Remove(pick);
        }
        return outList;
    }

    static readonly HashSet<string> GenericTags = ["fuji", "x-trans v", "x-trans iv", "x-trans iii", "x-trans ii", "bayer"];

    List<CatalogEntry> Similar(Snapshot s, CatalogEntry t)
    {
        var tTags = t.Tags!.Where(x => !GenericTags.Contains(x)).ToHashSet();
        var tBucket = Looks.WarmBucket(t.Recipe!, t.Tags!);
        return s.Entries.Where(e => e.Id != t.Id)
            .Select(e =>
            {
                int score = 0;
                if (e.Recipe!.FilmSim == t.Recipe!.FilmSim) score += 3;
                score += Math.Min(4, e.Tags!.Count(tTags.Contains));
                if (Looks.WarmBucket(e.Recipe, e.Tags!) == tBucket) score += 2;
                return (e, score);
            })
            .Where(x => x.score >= 4)
            .OrderByDescending(x => x.score).ThenByDescending(x => x.e.Date, StringComparer.Ordinal)
            .Select(x => x.e).ToList();
    }

    /// Parsed `filter`: kind = "" (all photos), like, shelf, sim, q; plus the ",xe5" flag.
    public sealed record FeedFilter(string Kind, string Arg, bool Xe5)
    {
        public bool PerSim => Kind is "shelf" or "sim" or "q";

        public static FeedFilter Parse(string? filter, string? q)
        {
            var parts = (filter ?? "").Split(',', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries).ToList();
            bool xe5 = parts.RemoveAll(p => p.Equals("xe5", StringComparison.OrdinalIgnoreCase)) > 0;
            var f = parts.Count > 0 ? string.Join(",", parts) : "";
            if (!string.IsNullOrWhiteSpace(q) && f.Length == 0) return new("q", q.Trim(), xe5); // legacy ?q=
            int colon = f.IndexOf(':');
            if (f.Length == 0) return new("", "", xe5);
            if (colon < 0) return new("shelf", f, xe5); // legacy: bare collection id
            var kind = f[..colon].ToLowerInvariant();
            var arg = f[(colon + 1)..].Trim();
            if (kind == "similar") kind = "like"; // legacy
            if (kind is not ("like" or "shelf" or "sim" or "q")) throw new ArgumentException($"Unknown feed filter \"{f}\". Use like:, shelf:, sim: or q:.");
            if (arg.Length == 0) throw new ArgumentException("The feed filter needs a value after the colon.");
            return new(kind, arg, xe5);
        }

        public string Key => $"{Kind}:{Arg.ToLowerInvariant()}:{Xe5}";
    }

    /// Feed for every filter except q: (which FxwService builds, since it merges live results).
    public List<FeedPhoto> BuildFeed(FeedFilter f, string seed)
    {
        var s = Snap ?? throw new InvalidOperationException("The recipe catalog isn't available.");
        IEnumerable<CatalogEntry> pool = s.Entries;
        if (f.Xe5) pool = pool.Where(e => e.WorksOnXe5);
        switch (f.Kind)
        {
            case "shelf":
                {
                    var shelf = s.Shelves.FirstOrDefault(sh => sh.Id.Equals(f.Arg, StringComparison.OrdinalIgnoreCase))
                        ?? throw new ArgumentException($"Unknown shelf \"{f.Arg}\".");
                    var allowed = pool.Select(e => e.Id).ToHashSet();
                    return shelf.Ids.Where(allowed.Contains).Select(id => s.ById[id]).Where(e => e.Photos.Count > 0).Select(e => Photo(e, e.Photos[0])).ToList();
                }
            case "sim":
                return pool.Where(e => string.Equals(e.Recipe?.FilmSim, f.Arg, StringComparison.OrdinalIgnoreCase) && e.Photos.Count > 0)
                    .Select(e => Photo(e, e.Photos[0])).ToList();
            case "like":
                {
                    var target = Get(f.Arg) ?? throw new ArgumentException("Unknown sim for More like this.");
                    var ranked = Similar(s, target).Where(e => !f.Xe5 || e.WorksOnXe5).ToList();
                    var photos = new List<FeedPhoto>();
                    for (int round = 0; ; round++)
                    {
                        bool any = false;
                        foreach (var e in ranked) { var ps = e.Photos; if (round < ps.Count) { photos.Add(Photo(e, ps[round])); any = true; } }
                        if (!any) break;
                    }
                    return Interleave(photos);
                }
            default:
                {
                    var photos = pool.SelectMany(e => e.Photos.Select(p => Photo(e, p))).ToList();
                    var rng = new Rng(Fnv(seed));
                    for (int i = photos.Count - 1; i > 0; i--) { int j = (int)(rng.Next() * (i + 1)); (photos[i], photos[j]) = (photos[j], photos[i]); }
                    return Interleave(photos);
                }
        }
    }

    /// True when a list is cached under key and the cursor was issued for it.
    public bool HasPage(string key, string cursor)
    {
        lock (_lock) if (!_feedCache.ContainsKey(key)) return false;
        try
        {
            var raw = cursor.Replace('-', '+').Replace('_', '/');
            var parts = Encoding.UTF8.GetString(Convert.FromBase64String(raw.PadRight((raw.Length + 3) / 4 * 4, '='))).Split(':');
            return parts.Length == 3 && parts[0] == "v1" && parts[2] == Fnv(key).ToString("x8");
        }
        catch { return false; }
    }

    public void Forget(string key) { lock (_lock) _feedCache.Remove(key); }

    /// Page a feed list (cached per key) with an opaque cursor bound to that key.
    public FeedPage Page(string key, Func<List<FeedPhoto>> build, string? cursor)
    {
        List<FeedPhoto>? list;
        lock (_lock) _feedCache.TryGetValue(key, out list);
        if (list == null)
        {
            list = build();
            lock (_lock)
            {
                if (_feedCache.Count > 64) _feedCache.Clear();
                _feedCache[key] = list;
            }
        }
        int offset = 0;
        if (!string.IsNullOrEmpty(cursor))
        {
            try
            {
                var raw = cursor.Replace('-', '+').Replace('_', '/');
                var parts = Encoding.UTF8.GetString(Convert.FromBase64String(raw.PadRight((raw.Length + 3) / 4 * 4, '='))).Split(':');
                if (parts.Length != 3 || parts[0] != "v1" || parts[2] != Fnv(key).ToString("x8")) throw new FormatException();
                offset = int.Parse(parts[1]);
            }
            catch { throw new ArgumentException("That feed cursor is no longer valid; start again without a cursor."); }
        }
        var items = list.Skip(offset).Take(FeedPageSize).Select(p => p.Color == null && ColorOf(p.Photo) is string c ? p with { Color = c } : p).ToList();
        int next = offset + items.Count;
        string? nextCursor = next < list.Count
            ? Convert.ToBase64String(Encoding.UTF8.GetBytes($"v1:{next}:{Fnv(key):x8}")).TrimEnd('=').Replace('+', '-').Replace('/', '_')
            : null;
        return new FeedPage(items, nextCursor, list.Count);
    }

    public FeedPage Feed(string? cursor, string? seed, string? filter, string? q = null, string? sort = null)
    {
        var f = FeedFilter.Parse(filter, q);
        if (f.Kind == "q") throw new InvalidOperationException("q: feeds are built by the search service.");
        seed = string.IsNullOrWhiteSpace(seed) ? "fujilit" : seed.Trim();
        bool newest = IsNewest(sort);
        var key = (f.PerSim ? f.Key : $"{f.Key}|{seed}") + (newest && f.PerSim ? "|newest" : "");
        var page = Page(key, () =>
        {
            var list = BuildFeed(f, seed);
            return newest && f.PerSim ? list.OrderByDescending(p => p.Date, StringComparer.Ordinal).ToList() : list;
        }, cursor);
        return f.PerSim ? page with { FilmSims = FilmSimCounts(key) } : page;
    }

    public static bool IsNewest(string? sort) => string.Equals(sort?.Trim(), "newest", StringComparison.OrdinalIgnoreCase);

    /// Film simulation counts over a whole cached feed list (one entry per sim on per-sim feeds).
    public Dictionary<string, int> FilmSimCounts(string key)
    {
        List<FeedPhoto>? list;
        lock (_lock) _feedCache.TryGetValue(key, out list);
        return (list ?? []).GroupBy(p => p.FilmSim ?? "Unknown").OrderByDescending(g => g.Count()).ToDictionary(g => g.Key, g => g.Count());
    }

    /// Served shelf titles (the collections file keeps its own).
    /// The X-Trans V shelf names the connected camera when it is an X-Trans V body ("Made for your X-T5"); for another
    /// generation it says what the shelf is; with no camera known it stays "Made for your X-E5".
    string DisplayTitle(ShelfDef sh)
    {
        if (sh.Id != "x-e5") return sh.Title;
        var (name, gen) = Camera();
        if (string.IsNullOrWhiteSpace(name)) return "Made for your X-E5";
        return gen == "X-Trans V" ? $"Made for your {name}" : "Newest X-Trans V recipes";
    }
}
