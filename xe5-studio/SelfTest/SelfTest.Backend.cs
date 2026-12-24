using System.Net;
using System.Text.Json;
using XE5Studio.Catalog;
using XE5Studio.Codec;
using XE5Studio.Fxw;

namespace XE5Studio.Tests;

/// Package F (docs/review.md): featured photo, nearest slot match, shelf titles, short looks, fast search. No network.
public static partial class SelfTest
{
    static void RunBackendTests()
    {
        var cat = new CatalogStore();
        Looks_Short();
        if (!cat.Loaded) { Console.WriteLine("(catalog not found; package F catalog tests skipped)"); return; }
        Catalog_FeaturedWidestLandscape(cat);
        Catalog_ShelfTitleFollowsCamera(cat);
        Catalog_NearestSlot(cat);
        Search_LiveBudget(cat).GetAwaiter().GetResult();
    }

    static void Looks_Short()
    {
        Eq("Very warm, soft, fine grain", Looks.Short(new Recipe { FilmSim = "Classic Neg.", WbRed = 4, WbBlue = -4, Highlight = -2, Shadow = -1, GrainRoughness = "Weak", GrainSize = "Small" }, []),
            "short look: warm/soft/grain");
        Eq("B&W, punchy, strong grain", Looks.Short(new Recipe { FilmSim = "Acros", Highlight = 2, Shadow = 2, GrainRoughness = "Strong", GrainSize = "Small" }, []),
            "short look: mono");
        Eq("Cool, Classic Chrome base", Looks.Short(new Recipe { FilmSim = "Classic Chrome", WbRed = -2, WbBlue = 2 }, []), "short look: one trait + base");
        Check(Looks.Short(new Recipe { FilmSim = "Provia/Standard" }, []).Length > 0, "short look never empty");
    }

    static void Catalog_FeaturedWidestLandscape(CatalogStore cat)
    {
        var opts = new JsonSerializerOptions(JsonSerializerDefaults.Web);
        int landscapeOk = 0, days = 60, w1200Picks = 0;
        var seen = new HashSet<string>();
        string? shelfId = null;
        for (int d = 0; d < days; d++)
        {
            var sh = JsonSerializer.SerializeToElement(cat.Shelves(new DateTime(2026, 12, 1).AddDays(d % 28)), opts);
            var f = sh.GetProperty("featured");
            shelfId = f.GetProperty("collection").GetProperty("id").GetString();
            var sim = f.GetProperty("sim");
            var e = cat.Get(sim.GetProperty("simId").GetString())!;
            var best = CatalogStore.WidestLandscape(e)!;
            if (sim.GetProperty("photo").GetString() == best.Src) landscapeOk++;
            seen.Add(e.Id);
            if (best.Width >= 1200 && best.Width > best.Height) w1200Picks++;
        }
        Eq(days, landscapeOk, "featured card carries the sim's widest landscape photo");
        // The season shelf's sims with a >= 1200 px landscape photo (the review: only 1 of 24 Snow sims has >= 1600).
        int wide = AllShelf(cat, shelfId!).Count(e => CatalogStore.WidestLandscape(e) is { Width: >= 1200 } p && p.Width > p.Height);
        if (wide > 0) Eq(days, w1200Picks, "featured: only sims with a >= 1200 px landscape photo when the shelf has any");
        int widest1600 = AllShelf(cat, shelfId!).Count(e => CatalogStore.WidestLandscape(e) is { Width: >= 1600 } p && p.Width > p.Height);
        if (widest1600 > 0)
            Check(seen.Any(id => CatalogStore.WidestLandscape(cat.Get(id)!) is { Width: >= 1600 }), "featured rotation includes the >= 1600 px sims");
        Console.WriteLine($"(featured, {shelfId}: {wide} sims with a >= 1200 px landscape photo, {widest1600} with >= 1600; {seen.Count} picked over {days} days)");
        var card = JsonSerializer.SerializeToElement(cat.Shelves(new DateTime(2026, 12, 3)), opts).GetProperty("shelves")[0].GetProperty("sims")[0];
        Check(card.GetProperty("look").GetString()!.Split(',').Length <= 4 && card.GetProperty("lookSummary").GetString()!.Length > 0, "shelf card: short look + full lookSummary");
    }

    static List<CatalogEntry> AllShelf(CatalogStore cat, string shelfId)
    {
        var list = new List<CatalogEntry>();
        string? cur = null;
        do
        {
            var p = cat.Feed(cur, null, "shelf:" + shelfId);
            list.AddRange(p.Items.Select(i => cat.Get(i.SimId)!));
            cur = p.NextCursor;
        } while (cur != null);
        return list;
    }

    static void Catalog_ShelfTitleFollowsCamera(CatalogStore cat)
    {
        var opts = new JsonSerializerOptions(JsonSerializerDefaults.Web);
        string Title() => JsonSerializer.SerializeToElement(cat.Shelves(new DateTime(2026, 10, 1)), opts).GetProperty("shelves").EnumerateArray()
            .First(s => s.GetProperty("id").GetString() == "x-e5").GetProperty("title").GetString()!;
        try
        {
            Eq("Made for your X-E5", Title(), "shelf title: no camera yet");
            cat.Camera = () => ("X-T5", "X-Trans V");
            Eq("Made for your X-T5", Title(), "shelf title names an X-Trans V camera");
            cat.Camera = () => ("X-T30 II", "X-Trans IV");
            Eq("Newest X-Trans V recipes", Title(), "shelf title for another generation");
        }
        finally { cat.Camera = () => (null, null); }
    }

    static void Catalog_NearestSlot(CatalogStore cat)
    {
        var e = cat.Get(JsonSerializer.SerializeToElement(cat.Shelves(new DateTime(2026, 12, 3)), new JsonSerializerOptions(JsonSerializerDefaults.Web))
            .GetProperty("shelves")[0].GetProperty("sims")[0].GetProperty("simId").GetString())!;
        var slot = e.Recipe!.Clone(); slot.Highlight = (slot.Highlight ?? 0) + 0.5;
        var n = cat.NearestSlot(slot)!;
        Check(n != null && n.SameFilmSim && n.Distance <= 0.5 && n.Differs.All(f => f == "highlight"), "nearest: a nudged catalog recipe is 0.5 away, same sim",
            n == null ? "null" : $"{n.SimId} {n.Distance} {string.Join(",", n.Differs)}");
        var c1 = RecipeCodec.Decode(SeedRaw(1), "Portra  800", 1).Recipe;
        var n1 = cat.NearestSlot(c1)!;
        Check(n1 != null && n1.FilmSim == "Classic Neg." && n1.Photo != null && n1.Name.Length > 0, "nearest for the X-E5's C1: a Classic Neg. sim with a photo", n1?.Name);
        Check(cat.NearestSlot(new Recipe()) == null, "nearest: no film sim -> null");
    }

    /// Fake WordPress.com API: answers every search after a delay with one post the catalog doesn't have.
    sealed class SlowWp(TimeSpan delay, string content) : HttpMessageHandler
    {
        int _inFlight;
        public int MaxInFlight;
        public int Calls;
        public int Completed;
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage req, CancellationToken ct)
        {
            Interlocked.Increment(ref Calls);
            int now = Interlocked.Increment(ref _inFlight);
            lock (this) MaxInFlight = Math.Max(MaxInFlight, now);
            try
            {
                await Task.Delay(delay, ct);
                Interlocked.Increment(ref Completed);
                var post = new { ID = 999999001L, title = "Kodak Test Stock", URL = "https://fujixweekly.com/2026/12/01/kodak-test-stock/", date = "2026-12-01T00:00:00", content, excerpt = "" };
                var json = JsonSerializer.Serialize(new { found = 1, posts = new[] { post } });
                return new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(json, System.Text.Encoding.UTF8, "application/json") };
            }
            finally { Interlocked.Decrement(ref _inFlight); }
        }
    }

    static async Task Search_LiveBudget(CatalogStore cat)
    {
        var content = Fixtures().First(f => f.ID == 112245).content; // a real settings block
        var wp = new SlowWp(TimeSpan.FromMilliseconds(1500), content);
        var svc = new FxwService(new HttpClient(wp), cat) { LiveBudget = TimeSpan.FromMilliseconds(300) };

        var sw = System.Diagnostics.Stopwatch.StartNew();
        var first = await svc.SearchAsync("kodak night", 1, false);
        long ms = sw.ElapsedMilliseconds;
        Check(ms < 1200, "search answers within the live budget (catalog first)", ms + " ms");
        Check(first.LivePending && first.Results.Count > 0 && first.Results.All(r => r.Origin == "catalog"), "pending search: catalog results, livePending");

        var feed = await svc.QueryFeedAsync("kodak night", false, null, default);
        Check(feed.LivePending == true && feed.Items.Count > 0, "pending q: feed page flagged livePending");
        if (feed.NextCursor != null)
        {
            var p2 = await svc.QueryFeedAsync("kodak night", false, feed.NextCursor, default);
            Check(p2.Items.Count > 0, "page 2 of a pending feed stays on the same list");
        }

        FxwSearchResponse? merged = null;
        for (int i = 0; i < 40 && (merged == null || merged.LivePending); i++)
        {
            await Task.Delay(100);
            merged = await svc.SearchAsync("kodak night", 1, false);
        }
        Check(merged != null && !merged.LivePending, "live part finishes in the background");
        Check(merged!.Total == first.Total + 1, "the next ask merges the live post", $"{first.Total} -> {merged.Total}");
        Check(wp.MaxInFlight > 1, "live terms are fetched in parallel", wp.MaxInFlight.ToString());
        var mergedFeed = await svc.QueryFeedAsync("kodak night", false, null, default);
        var feedItems = new List<FeedPhoto>(mergedFeed.Items);
        for (var cur = mergedFeed.NextCursor; cur != null;)
        {
            var pg = await svc.QueryFeedAsync("kodak night", false, cur, default);
            feedItems.AddRange(pg.Items); cur = pg.NextCursor;
        }
        Check(mergedFeed.LivePending == null && mergedFeed.Total == feed.Total + 1 && feedItems.Any(i => i.SimId == "live:999999001"),
            "merged q: feed has the live post, no longer pending", $"{feed.Total} -> {mergedFeed.Total}");

        sw.Restart();
        await svc.SearchAsync("kodak night", 1, false);
        Check(sw.ElapsedMilliseconds < 100, "repeat search is cached", sw.ElapsedMilliseconds + " ms");

        // Search-as-you-type: a request aborted before it answered cancels its live fetch (it would hold the API gate).
        var wp2 = new SlowWp(TimeSpan.FromMilliseconds(1500), content);
        var svc2 = new FxwService(new HttpClient(wp2), cat) { LiveBudget = TimeSpan.FromMilliseconds(900) };
        using (var abort = new CancellationTokenSource(TimeSpan.FromMilliseconds(150)))
        {
            bool cancelled = false;
            try { await svc2.SearchAsync("portr", 1, false, abort.Token); } catch (OperationCanceledException) { cancelled = true; }
            Check(cancelled, "aborted search request ends cancelled");
        }
        await Task.Delay(1800);
        Check(wp2.Calls > 0 && wp2.Completed == 0, "abandoned prefix's live fetch was cancelled", $"calls {wp2.Calls}, completed {wp2.Completed}");
    }

}
