using System.Collections.Concurrent;
using System.Text.Json;
using System.Text.Json.Serialization;
using XE5Studio.Catalog;
using XE5Studio.Codec;

namespace XE5Studio.Fxw;

/// A search result. Also carries the shelf-card / feed fields (simId, name, look, filmSim, photo, thumb, w, h, color).
/// Image URLs are Fuji X Weekly source URLs; the UI loads them through /api/img?u=…&w=….
public sealed record FxwResult(
    long Id, string Title, string FullTitle, string? Url, string? Date, string? Sensor, bool Xe5Compatible,
    string? Image, string Excerpt, Recipe Recipe)
{
    /// Why this result matched (DESIGN.md §6.3): name, name:partial, word:x, caption:x, filmSim:x, setting:x, synonym:x, fuzzy:a→b, closest:x.
    public List<string> MatchedOn { get; init; } = [];
    public double Score { get; init; }

    /// Catalog id ("fxw-…") or "live:<post id>" for posts newer than the catalog. Use with GET /api/sims/{simId}.
    public string SimId { get; init; } = "live:" + Id;
    public string Name => Title;
    public string? Look { get; init; }
    public string? LookSummary => Look;
    public string? FilmSim => Recipe.FilmSim;
    public string? Photo => Image;
    public string? Thumb { get; init; }
    public int? W { get; init; }
    public int? H { get; init; }
    public string? Color { get; init; }
    public bool WorksOnXe5 => Xe5Compatible;
    public string Source => "Fuji X Weekly";
    /// "catalog" (local index) or "live" (WordPress.com search).
    public string Origin { get; init; } = "live";
}

public sealed record FxwSearchResponse(
    string Query, List<string> Terms, int Total, int Page, bool HasMore, List<FxwResult> Results, string? Warning,
    bool ClosestMatches, List<string> Corrections, string Source)
{
    /// Film simulation -> count over all results (not just this page), for the filter row.
    public Dictionary<string, int>? FilmSims { get; init; }
    /// "best" (rank) or "newest".
    public string Sort { get; init; } = "best";
    /// True when the live (WordPress.com) part didn't answer within the time budget: these are catalog results only and the
    /// live part is still being fetched in the background. Ask again in ~1.5 s for the merged list (it's cached by then).
    public bool LivePending { get; init; }
}

public sealed class FxwUnavailableException(string message) : Exception(message);

/// Searches Fuji X Weekly: the local catalog (data/fxw-catalog.json, ported search.mjs ranking) first, merged with live
/// results from the WordPress.com public REST API (the site's own wp-json is closed).
public sealed class FxwService
{
    const string Api = "https://public-api.wordpress.com/rest/v1.1/sites/fujixweekly.com/posts/";
    const int PerPage = 20;
    static readonly TimeSpan CacheTtl = TimeSpan.FromMinutes(30);

    readonly HttpClient _http;
    readonly SemaphoreSlim _one = new(3, 3); // at most 3 requests at a time to the API (was 1: searches took 3–10 s cold)
    readonly ConcurrentDictionary<string, (DateTime at, object value)> _cache = new();
    readonly ConcurrentDictionary<string, Lazy<LiveRun>> _inflight = new();
    readonly Catalog.CatalogStore? _catalog;

    /// How long a search waits for the live part before answering with catalog results (livePending: true).
    /// FUJILIT_LIVE_BUDGET_MS overrides (0 = never wait). Was 900 ms, which made every first search take ~0.9 s
    /// (review round 2, P2-2); the clients re-ask a livePending answer every ~1.5 s, so a short wait loses nothing.
    public TimeSpan LiveBudget { get; init; } = TimeSpan.FromMilliseconds(
        int.TryParse(Environment.GetEnvironmentVariable("FUJILIT_LIVE_BUDGET_MS"), out var ms) ? Math.Max(0, ms) : 250);

    public FxwService(HttpClient? http = null, Catalog.CatalogStore? catalog = null)
    {
        _catalog = catalog;
        _http = http ?? new HttpClient { Timeout = TimeSpan.FromSeconds(25) };
        _http.DefaultRequestHeaders.UserAgent.Clear();
        _http.DefaultRequestHeaders.UserAgent.ParseAdd("FujiLit/1.0");
    }

    // Activity / mood words → search terms.
    static readonly (string[] words, string[] terms)[] Synonyms =
    [
        (["snowboarding", "snowboard", "skiing", "ski", "snow", "snowy", "winter"], ["snow", "winter", "ski", "mountain"]),
        (["beach", "ocean", "sea", "surf", "surfing", "coast", "seaside"], ["beach", "summer", "sun"]),
        (["summer", "sunny"], ["summer", "sun"]),
        (["night", "nighttime", "evening", "neon"], ["night"]),
        (["portrait", "portraits", "people", "wedding"], ["portrait"]),
        (["b&w", "bw", "b/w", "black and white", "black & white", "monochrome", "mono", "grayscale"], ["monochrome", "acros"]),
        (["autumn", "fall", "foliage"], ["autumn", "fall"]),
        (["spring", "flowers", "bloom"], ["spring", "flowers"]),
        (["sunset", "golden hour", "sunrise"], ["sunset", "golden hour"]),
        (["landscape", "landscapes", "hiking", "hike", "mountains", "mountain", "nature"], ["landscape", "mountain"]),
        (["city", "urban", "architecture"], ["city", "urban"]),
        (["street", "street photography"], ["street"]),
        (["forest", "woods", "trees"], ["forest"]),
        (["rain", "rainy", "overcast", "cloudy", "fog", "foggy"], ["rain", "overcast"]),
        (["indoor", "indoors", "tungsten"], ["indoor"]),
        (["vintage", "retro", "nostalgic", "70s", "1970s", "80s", "1980s"], ["vintage"]),
        (["travel", "vacation", "trip"], ["travel"]),
        (["cinematic", "movie", "film look"], ["cinematic"]),
        (["moody", "dark", "gloomy", "dramatic"], ["moody"]),
        (["green", "greens", "lush"], ["green", "forest"]),
        (["neon", "tokyo", "japan"], ["night", "city"]),
        (["warm", "golden"], ["warm"]),
        (["faded", "pastel", "matte"], ["faded", "pastel"]),
    ];

    public static IEnumerable<string> SynonymWords() => Synonyms.SelectMany(s => s.words).Distinct();

    /// Synonym terms for a word or phrase (empty when it has none).
    public static IEnumerable<string> SynonymsFor(string wordOrPhrase)
    {
        var w = wordOrPhrase.Trim().ToLowerInvariant();
        return Synonyms.Where(s => s.words.Contains(w)).SelectMany(s => s.terms).Distinct();
    }

    public static List<string> ExpandTerms(string query)
    {
        var q = query.Trim().ToLowerInvariant();
        var terms = new List<string>();
        void Add(IEnumerable<string> ts) { foreach (var t in ts) if (!terms.Contains(t)) terms.Add(t); }

        // Whole-phrase match first ("black and white", "golden hour").
        foreach (var (words, ts) in Synonyms) if (words.Contains(q)) { Add(ts); return terms; }

        var rest = new List<string>();
        var tokens = q.Split([' ', ',', ';'], StringSplitOptions.RemoveEmptyEntries);
        foreach (var tok in tokens)
        {
            var hit = Synonyms.FirstOrDefault(s => s.words.Contains(tok));
            if (hit.terms != null) Add(hit.terms); else rest.Add(tok);
        }
        if (rest.Count > 0) Add([string.Join(" ", rest)]);
        if (terms.Count == 0 && q.Length > 0) terms.Add(q);
        return terms.Take(6).ToList();
    }

    bool TryCache<T>(string key, out T value)
    {
        if (_cache.TryGetValue(key, out var e) && DateTime.UtcNow - e.at < CacheTtl && e.value is T t) { value = t; return true; }
        value = default!;
        return false;
    }

    void PutCache(string key, object value)
    {
        _cache[key] = (DateTime.UtcNow, value);
        if (_cache.Count > 500)
            foreach (var k in _cache.Where(kv => DateTime.UtcNow - kv.Value.at >= CacheTtl).Select(kv => kv.Key).ToList()) _cache.TryRemove(k, out _);
    }

    sealed record TermPage(int Found, List<FxwResult> Results);

    async Task<TermPage> FetchTermAsync(string term, int page, CancellationToken ct)
    {
        var url = $"{Api}?search={Uri.EscapeDataString(term)}&number={PerPage}&page={page}&fields=ID,title,URL,date,content,excerpt";
        if (TryCache<TermPage>(url, out var cached)) return cached;

        await _one.WaitAsync(ct);
        try
        {
            if (TryCache<TermPage>(url, out var again)) return again;
            using var resp = await _http.GetAsync(url, ct);
            if (!resp.IsSuccessStatusCode) throw new FxwUnavailableException($"Fuji X Weekly search returned HTTP {(int)resp.StatusCode}.");
            await using var stream = await resp.Content.ReadAsStreamAsync(ct);
            using var doc = await JsonDocument.ParseAsync(stream, cancellationToken: ct);
            var result = ParseApiResponse(doc.RootElement);
            PutCache(url, result);
            return result;
        }
        finally { _one.Release(); }
    }

    static TermPage ParseApiResponse(JsonElement root)
    {
        int found = root.TryGetProperty("found", out var f) && f.TryGetInt32(out var fi) ? fi : 0;
        var list = new List<FxwResult>();
        if (root.TryGetProperty("posts", out var posts) && posts.ValueKind == JsonValueKind.Array)
            foreach (var p in posts.EnumerateArray())
            {
                try
                {
                    var r = FxwParser.ParsePost(
                        p.TryGetProperty("ID", out var id) && id.TryGetInt64(out var idv) ? idv : 0,
                        Str(p, "title"), Str(p, "URL"), Str(p, "date"), Str(p, "content"), Str(p, "excerpt"));
                    if (r != null) list.Add(r);
                }
                catch { /* one malformed post must not break the search */ }
            }
        return new TermPage(found, list);
    }

    static string? Str(JsonElement e, string name) => e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;

    public async Task<FxwSearchResponse> SearchAsync(string query, int page, bool xtransVOnly, CancellationToken ct = default, string? sort = null)
    {
        query = Validate(query);
        page = Math.Clamp(page, 1, 50);
        bool newest = CatalogStore.IsNewest(sort);
        var key = $"search|{query.ToLowerInvariant()}|{page}|{xtransVOnly}|{newest}";
        if (TryCache<FxwSearchResponse>(key, out var cached)) return cached;
        var all = await RankedAsync(query, xtransVOnly, page, ct);
        var ordered = newest ? all.Results.OrderByDescending(r => r.Date, StringComparer.Ordinal).ToList() : all.Results;
        var response = new FxwSearchResponse(query, all.Terms, all.Results.Count, page,
            all.Results.Count > page * PerPage || all.LiveHasMore,
            ordered.Skip((page - 1) * PerPage).Take(PerPage).ToList(), all.Warning, all.Closest, all.Corrections, all.Source)
        { FilmSims = Counts(all.Results), Sort = newest ? "newest" : "best", LivePending = all.LivePending };
        if (!all.LiveFailed && !all.LivePending) PutCache(key, response);
        return response;
    }

    static string Validate(string? query)
    {
        query = (query ?? "").Trim();
        if (query.Length == 0) throw new ArgumentException("Enter something to search for, like \"snowboarding\" or \"night\".");
        if (query.Length > 100) throw new ArgumentException("The search is too long (100 characters max).");
        return query;
    }

    sealed record Ranked(List<FxwResult> Results, List<string> Terms, List<string> Corrections, bool Closest, string? Warning, bool LiveHasMore, bool LiveFailed, string Source)
    {
        public bool LivePending { get; init; }
    }

    /// A shared live search. Served = a response already went out saying livePending, so someone will ask again: keep going.
    sealed class LiveRun
    {
        public required Task<FxwSearchResponse> Task;
        public required CancellationTokenSource Cts;
        public int Waiters;
        public bool Served;
    }

    /// One live search per (query, page, terms) at a time, shared by the X-E5-filtered and unfiltered views (the dropdown
    /// and the results page ask both at once; each filters the shared result). It runs detached from the HTTP request
    /// (30 s cap) so a search that answered early with catalog results still fills the cache for the next ask. If every
    /// request waiting on it is aborted before any answer went out (search-as-you-type prefixes), it is cancelled so it
    /// doesn't hold the API gate ahead of the query the user actually finished typing.
    LiveRun LiveShared(string query, int page, List<SearchTerm> terms)
    {
        var key = $"{query.ToLowerInvariant()}|{page}|{string.Join(",", terms.Select(t => t.Term))}";
        // Lazy: when two callers race, GetOrAdd may build two wrappers but only the stored one ever starts a fetch.
        Lazy<LiveRun>? mine = null;
        mine = new Lazy<LiveRun>(() =>
        {
            var cts = new CancellationTokenSource(TimeSpan.FromSeconds(30));
            var task = Task.Run(() => LiveSearchAsync(query, page, false, terms, false, cts.Token));
            // Remove only this run's entry (never a newer run stored under the same key).
            task.ContinueWith(_ => { _inflight.TryRemove(new KeyValuePair<string, Lazy<LiveRun>>(key, mine!)); cts.Dispose(); }, TaskScheduler.Default);
            return new LiveRun { Task = task, Cts = cts };
        }, LazyThreadSafetyMode.ExecutionAndPublication);
        return _inflight.GetOrAdd(key, mine).Value;
    }

    /// All results for a query in rank order: catalog hits (ported search.mjs) first, then live posts the catalog lacks.
    /// Without a catalog: live search only (raw query, words, corrections, synonyms).
    async Task<Ranked> RankedAsync(string query, bool xe5, int livePage, CancellationToken ct)
    {
        if (_catalog is not { Loaded: true })
        {
            var only = await LiveSearchAsync(query, livePage, xe5, null, true, ct);
            return new Ranked(only.Results, only.Terms, only.Corrections, only.ClosestMatches, only.Warning, only.HasMore, false, "live");
        }

        // The catalog ranks a query once (CatalogSearch caches the pass); the xe5 view filters and re-sorts that pass.
        // Live terms come from the unfiltered view so both views share one live fetch.
        var cat = _catalog.Search(query, 5000, xe5 ? "xe5" : null)!;
        var catAll = xe5 ? _catalog.Search(query, 1, null)! : cat;
        var corrections = cat.Groups.Where(g => g.Corrected != null).Select(g => $"{g.Label}→{g.Corrected}").ToList();
        var ownWords = cat.Groups.SelectMany(g => Catalog.Text.Tokenize(g.Label)).Where(t => t.Length >= 3).Distinct().ToList();
        var catResults = cat.Results.Select(h => FromCatalog(h, cat, ownWords)).ToList();

        // Live: the raw query plus groups the catalog matched nowhere (words the index lacks / posts newer than the catalog).
        var liveTerms = new List<SearchTerm> { new(query.ToLowerInvariant(), "query", "live:query", 5) };
        foreach (var m in catAll.Missing.Take(3)) if (m != query.ToLowerInvariant()) liveTerms.Add(new SearchTerm(m, "word", "word:" + m, 2));
        // ...and the closest scenes of each concept ("snowboarding" -> snow, winter), so new posts about them show up too.
        foreach (var g in catAll.Groups)
            foreach (var (term, w) in g.Ex.Where(x => x.w < 1 && !x.term.StartsWith('@') && !x.term.StartsWith("cam:")).Take(2))
                if (liveTerms.Count < 5 && liveTerms.All(t => t.Term != term)) liveTerms.Add(new SearchTerm(term, "synonym", "synonym:" + term, 1));
        FxwSearchResponse? live = null; string? warning = null; bool liveFailed = false, pending = false;
        var run = LiveShared(query, livePage, liveTerms);
        var liveTask = run.Task;
        Interlocked.Increment(ref run.Waiters);
        if (!liveTask.IsCompleted && LiveBudget > TimeSpan.Zero)
            await Task.WhenAny(liveTask, Task.Delay(LiveBudget, ct)); // never throws
        if (ct.IsCancellationRequested)
        {
            // The caller went away (a superseded keystroke). Drop the live fetch if nobody else wants it.
            if (Interlocked.Decrement(ref run.Waiters) == 0 && !run.Served && !liveTask.IsCompleted)
                try { run.Cts.Cancel(); } catch (ObjectDisposedException) { }
            ct.ThrowIfCancellationRequested();
        }
        Interlocked.Decrement(ref run.Waiters);
        if (!liveTask.IsCompleted) { pending = true; run.Served = true; } // answer with the catalog now; live keeps going
        else
        {
            try { live = await liveTask; }
            catch (Exception e) when (e is FxwUnavailableException or OperationCanceledException or HttpRequestException)
            { liveFailed = true; } // DESIGN: catalog present + offline = show nothing extra
        }

        var liveOnly = (live?.Results ?? []).Where(r => _catalog.GetByPostId(r.Id) == null && (!xe5 || r.Xe5Compatible)).ToList();
        var results = catResults.Concat(liveOnly).ToList();
        var terms = cat.Groups.Select(g => g.Label).Concat(liveTerms.Select(t => "live:" + t.Term)).Distinct().ToList();
        bool closest = cat.Closest && liveOnly.Count == 0;
        if (closest) warning = "No exact matches; showing the closest recipes.";
        return new Ranked(results, terms, corrections, closest, warning ?? live?.Warning, live?.HasMore ?? false, liveFailed, "catalog+live")
        { LivePending = pending };
    }

    /// matchedOn for a catalog hit, mapped to the DESIGN.md §6.3 vocabulary; picks the photo whose caption mentions a query word.
    FxwResult FromCatalog(CatalogHit h, CatalogSearchResult cat, List<string> ownWords)
    {
        var e = h.Entry;
        var why = new List<string>();
        int nameHits = 0, wordGroups = 0;
        foreach (var m in h.Why)
        {
            var g = cat.Groups.FirstOrDefault(x => x.Label == m.Label);
            if (g?.Corrected != null) { why.Add($"fuzzy:{g.Label}→{g.Corrected}"); continue; }
            if (m.Term.StartsWith("@sim:")) { why.Add("filmSim:" + m.Term[5..]); continue; }
            if (m.Term.StartsWith("@simprefix:")) { why.Add("filmSim:" + m.Term[11..]); continue; }
            if (m.Term.StartsWith("@dr:")) { why.Add("setting:" + m.Term[4..]); continue; }
            if (m.Term.StartsWith("@sensor:")) { why.Add("setting:" + m.Term[8..]); continue; }
            if (m.Term.StartsWith("cam:")) { why.Add("setting:" + m.Label.ToUpperInvariant()); continue; }
            if (m.Term.StartsWith('@')) { why.Add("synonym:" + m.Label); continue; }
            wordGroups++;
            if (m.Weight < 1) { why.Add("synonym:" + m.Term); continue; }
            if (m.Field == "name") { nameHits++; continue; }
            why.Add("word:" + m.Term);
        }
        if (nameHits > 0) why.Insert(0, nameHits == wordGroups && wordGroups == cat.Groups.Count ? "name" : "name:partial");

        // Photo: the first whose caption mentions a query word, else the first photo.
        var photos = e.Photos;
        CatalogImage? photo = photos.FirstOrDefault();
        foreach (var p in photos)
        {
            var alt = Catalog.Text.Tokenize(p.Alt);
            var w = ownWords.FirstOrDefault(alt.Contains);
            if (w != null) { photo = p; why.Add("caption:" + w); break; }
        }
        if (cat.Closest) why.Add("closest:catalog");
        why = why.Distinct().ToList();

        return new FxwResult(PostId(e.Id), e.Name, e.FullTitle ?? e.Name, e.Url, e.Date?.Length >= 10 ? e.Date[..10] : e.Date, e.Sensor, e.WorksOnXe5,
            photo?.Src, e.Excerpt ?? "", e.Recipe!)
        {
            SimId = e.Id, Score = h.Score, MatchedOn = why, Look = e.LookSummary, Origin = "catalog",
            Thumb = photo?.Thumb ?? CatalogStore.ThumbOf(photo?.Src), W = photo?.Width, H = photo?.Height, Color = _catalog?.ColorOf(photo?.Src),
        };
    }

    static long PostId(string id) => id.StartsWith("fxw-") && long.TryParse(id[4..], out var n) ? n : 0;

    FxwResult AsCard(FxwResult r)
    {
        _live[r.Id] = r with { MatchedOn = [] };
        return r with
        {
            SimId = "live:" + r.Id,
            Thumb = CatalogStore.ThumbOf(r.Image),
            Look = r.Look ?? Catalog.Looks.Summary(r.Recipe, Array.Empty<string>()),
            Color = _catalog?.ColorOf(r.Image),
            MatchedOn = r.MatchedOn.Select(m => m.StartsWith("dynamicRange:") ? "setting:" + m[13..] : m.StartsWith("camera:") ? "setting:" + m[7..]
                : m.StartsWith("sensor:") ? "setting:" + m[7..] : m).ToList(),
            Origin = "live",
        };
    }

    // ---------------- live sims ----------------

    readonly ConcurrentDictionary<long, FxwResult> _live = new();

    public Recipe? LiveRecipe(long postId) => _live.TryGetValue(postId, out var r) ? r.Recipe : null;

    /// GET /api/sims/live:<post id> — answered from posts seen in recent searches (same shape as a catalog sim).
    public object? LiveSim(long postId)
    {
        if (!_live.TryGetValue(postId, out var r)) return null;
        return new
        {
            id = "live:" + r.Id, name = r.Title, fullTitle = r.FullTitle, url = r.Url, date = r.Date, source = "Fuji X Weekly", author = (string?)null,
            sensor = r.Sensor, cameras = Array.Empty<string>(), worksOnXe5 = r.Xe5Compatible,
            lookSummary = r.Look ?? Catalog.Looks.Summary(r.Recipe, Array.Empty<string>()),
            look = r.Look ?? Catalog.Looks.Summary(r.Recipe, Array.Empty<string>()),
            tags = Array.Empty<string>(),
            images = r.Image == null ? [] : new[] { new { src = r.Image, thumb = CatalogStore.ThumbOf(r.Image), width = (int?)null, height = (int?)null, alt = (string?)null, color = _catalog?.ColorOf(r.Image) } },
            recipe = r.Recipe,
            live = true,
        };
    }

    /// Feed for filter q:<text> — one item per sim in rank order (catalog first, then live), with matchedOn.
    static Dictionary<string, int> Counts(IEnumerable<FxwResult> rs) =>
        rs.GroupBy(r => r.Recipe.FilmSim ?? "Unknown").OrderByDescending(g => g.Count()).ToDictionary(g => g.Key, g => g.Count());

    public async Task<FeedPage> QueryFeedAsync(string text, bool xe5, string? cursor, CancellationToken ct, string? sort = null)
    {
        if (_catalog == null) throw new InvalidOperationException("Feed needs the catalog service.");
        text = Validate(text);
        var key = $"q:{text.ToLowerInvariant()}:{xe5}";
        bool newest = CatalogStore.IsNewest(sort);
        var pageKey = key + (newest ? "|newest" : "");
        // Later pages of a list that was served while live results were pending stay on that list (its cursor is bound to it).
        var pendingKey = pageKey + "|pending";
        if (cursor != null && _catalog.HasPage(pendingKey, cursor))
        {
            var pp = _catalog.Page(pendingKey, () => [], cursor);
            return pp with { FilmSims = _catalog.FilmSimCounts(pendingKey), LivePending = true };
        }
        if (!TryCache<Ranked>("feed|" + key, out var ranked))
        {
            ranked = await RankedAsync(text, xe5, 1, ct);
            if (!ranked.LiveFailed && !ranked.LivePending) PutCache("feed|" + key, ranked);
        }
        var rows = newest ? ranked.Results.OrderByDescending(r => r.Date, StringComparer.Ordinal).ToList() : ranked.Results;
        if (ranked.LivePending) _catalog.Forget(pendingKey); // a fresh first page: rebuild from the newest catalog-only ranking
        var page = _catalog.Page(ranked.LivePending ? pendingKey : pageKey, () => rows.Select(r =>
            new FeedPhoto(r.SimId, r.Image, r.Thumb, r.W, r.H, r.Title, r.Recipe.FilmSim, r.Color, r.Xe5Compatible) { MatchedOn = r.MatchedOn, Look = r.Look, Url = r.Url, Date = r.Date }).ToList(), cursor);
        return page with
        {
            ClosestMatches = ranked.Closest, Corrections = ranked.Corrections, Terms = ranked.Terms, Warning = ranked.Warning,
            FilmSims = Counts(ranked.Results), LivePending = ranked.LivePending ? true : null,
        };
    }

    /// Live WordPress.com search: raw query, then each word, typo corrections and synonyms (see FxwQuery).
    async Task<FxwSearchResponse> LiveSearchAsync(string query, int page, bool xtransVOnly, List<SearchTerm>? termsOverride, bool allowFallback, CancellationToken ct)
    {
        var q = new FxwQuery(query);
        var found = new Dictionary<long, (FxwResult r, List<SearchTerm> by)>();
        int total = 0; bool hasMore = false; var failures = new List<string>(); int attempted = 0;

        async Task RunTerm(SearchTerm term)
        {
            attempted++;
            try
            {
                var tp = await FetchTermAsync(term.Term, page, ct);
                total += tp.Found;
                if (tp.Found > page * PerPage) hasMore = true;
                foreach (var r in tp.Results)
                {
                    if (!found.TryGetValue(r.Id, out var e)) found[r.Id] = e = (r, []);
                    e.by.Add(term);
                }
            }
            catch (Exception e) when (e is HttpRequestException or TaskCanceledException or FxwUnavailableException or JsonException)
            {
                if (ct.IsCancellationRequested) throw;
                failures.Add(term.Term);
            }
        }

        var usedTerms = (termsOverride ?? q.Terms).ToList();
        // All terms at once (the API gate allows 3 in flight); merged afterwards in term order so results are deterministic.
        var fetched = await Task.WhenAll(usedTerms.Select(async term =>
        {
            try { return (term, page: (TermPage?)await FetchTermAsync(term.Term, page, ct), ok: true); }
            catch (Exception e) when (e is HttpRequestException or TaskCanceledException or FxwUnavailableException or JsonException)
            {
                if (ct.IsCancellationRequested) throw;
                return (term, page: (TermPage?)null, ok: false);
            }
        }));
        foreach (var (term, tp, ok) in fetched)
        {
            attempted++;
            if (!ok || tp == null) { failures.Add(term.Term); continue; }
            total += tp.Found;
            if (tp.Found > page * PerPage) hasMore = true;
            foreach (var r in tp.Results)
            {
                if (!found.TryGetValue(r.Id, out var e)) found[r.Id] = e = (r, []);
                e.by.Add(term);
            }
        }

        // Never empty: fall back to recognised settings, then to recent recipes in general.
        bool closest = false;
        if (allowFallback && found.Count == 0 && failures.Count < attempted)
        {
            closest = true;
            var fallbacks = new List<SearchTerm>();
            if (q.FilmSim != null) fallbacks.Add(new SearchTerm(q.FilmSim.Split('/')[0] + " recipe", "fallback", "closest:" + q.FilmSim, 1));
            if (q.CameraModel != null) fallbacks.Add(new SearchTerm(q.CameraModel + " recipe", "fallback", "closest:" + q.CameraModel, 1));
            fallbacks.Add(new SearchTerm("film simulation recipe", "fallback", "closest:recent", 0));
            foreach (var fb in fallbacks)
            {
                usedTerms.Add(fb);
                await RunTerm(fb);
                if (found.Count > 0) break;
            }
        }
        if (failures.Count == attempted)
            throw new FxwUnavailableException("Can't reach Fuji X Weekly. Check your internet connection, then try again.");

        var scored = found.Values
            .Select(e => { var (score, why) = q.Score(e.r, e.by); return AsCard(e.r with { Score = score, MatchedOn = why }); })
            .ToList();
        var filtered = scored.Where(r => !xtransVOnly || r.Xe5Compatible).ToList();
        if (allowFallback && filtered.Count == 0 && scored.Count > 0) { filtered = scored; closest = true; } // show something rather than nothing

        var results = filtered
            .OrderByDescending(r => r.Score)
            .ThenByDescending(r => r.Date, StringComparer.Ordinal)
            .ToList();
        string? warning = failures.Count > 0 ? $"Some searches failed ({string.Join(", ", failures)}); results may be incomplete." : null;
        if (closest && warning == null) warning = "No exact matches; showing the closest recipes.";
        return new FxwSearchResponse(query, usedTerms.Select(t => t.Term).ToList(), total, page, hasMore, results, warning,
            closest, q.Corrections.Select(c => $"{c.from}→{c.to}").ToList(), "live");
    }
}
