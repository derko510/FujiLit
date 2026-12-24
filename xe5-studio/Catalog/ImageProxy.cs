using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace XE5Studio.Catalog;

/// GET /api/img?u=&lt;source url&gt;&amp;w=&lt;px&gt; : fetches Fuji X Weekly photos once (resized by the wp.com image CDN)
/// and serves them from a disk cache (%LOCALAPPDATA%\FujiLit\imgcache). Only fujixweekly.com and *.wp.com are allowed.
/// Any failure is a 404 so the UI shows its no-photo tile. Also records each photo's average colour.
public sealed class ImageProxy : IDisposable
{
    readonly string _dir;
    readonly HttpClient _http;
    /// Downloads in flight at once (was 6). The wp.com CDN speaks HTTP/2, so these share a few connections.
    public const int MaxDownloads = 16;
    /// Background warm-up never holds more than this many of the download slots, so the UI's own requests always get through.
    public const int WarmupDownloads = 4;
    readonly SemaphoreSlim _downloads = new(MaxDownloads, MaxDownloads);
    readonly ConcurrentDictionary<string, SemaphoreSlim> _keyLocks = new();
    /// Cache key -> file, so a hit doesn't scan the cache folder (thousands of files) on every request.
    readonly ConcurrentDictionary<string, string> _index = new();
    /// Widths the UI asked for (>= 240 px), to warm the size it actually uses.
    readonly ConcurrentDictionary<int, int> _widthsAsked = new();
    readonly ColorStore _colors;
    readonly CancellationTokenSource _stop = new();
    const long MaxBytes = 20 * 1024 * 1024;
    const long CacheLimitBytes = 2L * 1024 * 1024 * 1024; // trimmed to ~75% at startup when exceeded

    public ColorStore Colors => _colors;

    public ImageProxy(string? dir = null)
    {
        var root = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "FujiLit");
        _dir = dir ?? Path.Combine(root, "imgcache");
        Directory.CreateDirectory(_dir);
        _colors = new ColorStore(Path.Combine(dir != null ? dir : root, "colors.json"));
        _http = new HttpClient(new SocketsHttpHandler
        {
            AllowAutoRedirect = false, AutomaticDecompression = System.Net.DecompressionMethods.All,
            MaxConnectionsPerServer = MaxDownloads, EnableMultipleHttp2Connections = true,
            PooledConnectionIdleTimeout = TimeSpan.FromMinutes(2),
        })
        {
            Timeout = TimeSpan.FromSeconds(30),
            DefaultRequestVersion = System.Net.HttpVersion.Version20,
            DefaultVersionPolicy = HttpVersionPolicy.RequestVersionOrLower,
        };
        _http.DefaultRequestHeaders.UserAgent.ParseAdd("FujiLit/1.0");
        _ = Task.Run(() => { Trim(); BuildIndex(); });
    }

    void BuildIndex()
    {
        try
        {
            foreach (var f in Directory.EnumerateFiles(_dir))
            {
                if (f.EndsWith(".part")) continue;
                _index.TryAdd(Path.GetFileNameWithoutExtension(f), f);
            }
        }
        catch { }
    }

    string? Cached(string key)
    {
        if (_index.TryGetValue(key, out var p))
        {
            if (File.Exists(p)) return p;
            _index.TryRemove(key, out _);
        }
        var found = Directory.EnumerateFiles(_dir, key + ".*").FirstOrDefault(f => !f.EndsWith(".part"));
        if (found != null) _index[key] = found;
        return found;
    }

    /// The width most often asked for at 240 px or more (default 480, FUJILIT_WARM_WIDTH overrides).
    public int WarmWidth()
    {
        if (int.TryParse(Environment.GetEnvironmentVariable("FUJILIT_WARM_WIDTH"), out var env) && env >= 32) return Math.Min(env, 2400);
        return _widthsAsked.IsEmpty ? 480 : _widthsAsked.OrderByDescending(kv => kv.Value).ThenByDescending(kv => kv.Key).First().Key;
    }

    public static bool IsAllowed(Uri u) =>
        (u.Scheme == "https" || u.Scheme == "http") && u.IsDefaultPort && (Host(u, "fujixweekly.com") || Host(u, "wp.com"));

    static bool Host(Uri u, string domain) =>
        u.Host.Equals(domain, StringComparison.OrdinalIgnoreCase) || u.Host.EndsWith("." + domain, StringComparison.OrdinalIgnoreCase);

    /// The URL actually fetched: the wp.com CDN resizes on the fly (fujixweekly.com images go through i0.wp.com).
    public static Uri Resized(Uri u, int? w)
    {
        if (w is not int width) return u;
        width = Math.Clamp(width, 16, 2400);
        if (Host(u, "wp.com")) return new Uri($"https://{u.Host}{u.AbsolutePath}?w={width}&ssl=1");
        if (Host(u, "fujixweekly.com")) return new Uri($"https://i0.wp.com/{u.Host}{u.AbsolutePath}?w={width}&ssl=1");
        return u;
    }

    static string Hash(string s) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(s)))[..32].ToLowerInvariant();

    static string ContentTypeFor(string ext) => ext switch
    {
        ".png" => "image/png", ".gif" => "image/gif", ".webp" => "image/webp", ".avif" => "image/avif", _ => "image/jpeg",
    };

    static string ExtFor(string? contentType) => contentType switch
    {
        "image/png" => ".png", "image/gif" => ".gif", "image/webp" => ".webp", "image/avif" => ".avif", _ => ".jpg",
    };

    static IResult NotFound(string why) => Results.Json(new { error = why }, statusCode: 404);

    public async Task<IResult> ServeAsync(string? url, int? w, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(url) || !Uri.TryCreate(url, UriKind.Absolute, out var source) || !IsAllowed(source))
            return NotFound("Only Fuji X Weekly images (fujixweekly.com, wp.com) can be loaded.");
        if (w is int asked && asked >= 240) _widthsAsked.AddOrUpdate(Math.Clamp(asked, 16, 2400), 1, (_, n) => n + 1);
        var (path, error) = await FetchAsync(source, w, ct);
        if (path == null) return NotFound(error ?? "Image not available.");
        return new CachedFileResult(path, ContentTypeFor(Path.GetExtension(path).ToLowerInvariant()));
    }

    /// Download (or find in cache) the image; returns the cached file path.
    public async Task<(string? path, string? error)> FetchAsync(Uri source, int? w, CancellationToken ct)
    {
        var target = Resized(source, w);
        var key = Hash(target.AbsoluteUri);
        var cached = Cached(key);
        if (cached != null) { Touch(cached); return (cached, null); }

        var gate = _keyLocks.GetOrAdd(key, _ => new SemaphoreSlim(1, 1));
        await gate.WaitAsync(ct);
        try
        {
            cached = Cached(key);
            if (cached != null) return (cached, null);

            await _downloads.WaitAsync(ct);
            try
            {
                var current = target;
                for (int hop = 0; hop < 4; hop++)
                {
                    using var resp = await _http.GetAsync(current, HttpCompletionOption.ResponseHeadersRead, ct);
                    if ((int)resp.StatusCode is >= 300 and < 400 && resp.Headers.Location is Uri loc)
                    {
                        current = loc.IsAbsoluteUri ? loc : new Uri(current, loc);
                        if (!IsAllowed(current)) return (null, "Image redirected to a host that isn't allowed.");
                        continue;
                    }
                    if (!resp.IsSuccessStatusCode) return (null, $"Image not available (HTTP {(int)resp.StatusCode}).");
                    var type = resp.Content.Headers.ContentType?.MediaType ?? "";
                    if (!type.StartsWith("image/") || type == "image/svg+xml") return (null, "That address isn't a photo.");
                    if (resp.Content.Headers.ContentLength > MaxBytes) return (null, "Image too large.");

                    var final = Path.Combine(_dir, key + ExtFor(type));
                    var tmp = final + "." + Guid.NewGuid().ToString("N") + ".part";
                    await using (var src = await resp.Content.ReadAsStreamAsync(ct))
                    await using (var dst = File.Create(tmp))
                    {
                        var buf = new byte[81920]; long total = 0; int n;
                        while ((n = await src.ReadAsync(buf, ct)) > 0)
                        {
                            total += n;
                            if (total > MaxBytes) { dst.Close(); File.Delete(tmp); return (null, "Image too large."); }
                            await dst.WriteAsync(buf.AsMemory(0, n), ct);
                        }
                    }
                    File.Move(tmp, final, overwrite: true);
                    _index[key] = final;
                    if (!_colors.Has(source.AbsoluteUri) && ImageColor.Average(final) is string color) _colors.Set(source.AbsoluteUri, color);
                    return (final, null);
                }
                return (null, "Too many redirects.");
            }
            catch (HttpRequestException) { return (null, "Couldn't download the image (offline?)."); }
            catch (TaskCanceledException) when (!ct.IsCancellationRequested) { return (null, "The image download timed out."); }
            finally { _downloads.Release(); }
        }
        finally { gate.Release(); }
    }

    static void Touch(string path) { try { File.SetLastAccessTimeUtc(path, DateTime.UtcNow); } catch { } }

    sealed class CachedFileResult(string path, string contentType) : IResult
    {
        public Task ExecuteAsync(HttpContext ctx)
        {
            ctx.Response.Headers.CacheControl = "public, max-age=31536000, immutable";
            return Results.File(path, contentType).ExecuteAsync(ctx);
        }
    }

    /// Background warm-up (off with FUJILIT_NO_PREFETCH=1), at most WarmupDownloads at a time:
    /// 1. the 32 px copy of every catalog photo with no colour yet (the UI's blurred placeholder; also gives the colour);
    /// 2. the full-size tile of every photo at the width the UI asks for most (WarmWidth: default 480, learned from requests),
    ///    in the order given (callers pass each sim's first photo before the rest), so the Store and Feed open from disk.
    public void StartColorWarmup(Func<IEnumerable<string>> photoUrls)
    {
        if (Environment.GetEnvironmentVariable("FUJILIT_NO_PREFETCH") == "1") return;
        _ = Task.Run(async () =>
        {
            try
            {
                await Task.Delay(TimeSpan.FromSeconds(5), _stop.Token);
                var all = photoUrls().Distinct().ToList();
                await WarmAsync(all.Where(u => !_colors.Has(u)).ToList(), 32, color: true);
                _colors.Flush();
                // Give the UI a moment to ask for tiles first, so the learned width is the one it really uses.
                await Task.Delay(TimeSpan.FromSeconds(10), _stop.Token);
                int width = WarmWidth();
                await WarmAsync(all, width, color: false);
                Console.Error.WriteLine($"Image warm-up done: {all.Count} photos at 32 px and {width} px.");
            }
            catch (OperationCanceledException) { }
        });
    }

    async Task WarmAsync(List<string> urls, int width, bool color)
    {
        using var sem = new SemaphoreSlim(WarmupDownloads, WarmupDownloads);
        var tasks = urls.Select(async u =>
        {
            await sem.WaitAsync(_stop.Token);
            try
            {
                if (!Uri.TryCreate(u, UriKind.Absolute, out var src) || !IsAllowed(src)) return;
                var (path, _) = await FetchAsync(src, width, _stop.Token);
                if (color && path != null && !_colors.Has(u) && ImageColor.Average(path) is string c) _colors.Set(u, c);
            }
            catch (OperationCanceledException) { }
            catch { }
            finally { sem.Release(); }
        });
        await Task.WhenAll(tasks);
    }

    void Trim()
    {
        try
        {
            var files = new DirectoryInfo(_dir).GetFiles();
            foreach (var p in files.Where(f => f.Name.EndsWith(".part") && f.LastWriteTimeUtc < DateTime.UtcNow.AddHours(-1))) p.Delete();
            long total = files.Sum(f => f.Length);
            if (total <= CacheLimitBytes) return;
            foreach (var f in files.OrderBy(f => f.LastAccessTimeUtc))
            {
                if (total <= CacheLimitBytes * 3 / 4) break;
                total -= f.Length;
                try { f.Delete(); } catch { }
            }
        }
        catch { }
    }

    public void Dispose() { _stop.Cancel(); _colors.Flush(); }
}

/// Average colour per source photo URL, persisted to colors.json (saved at most every 10 s).
public sealed class ColorStore
{
    readonly string _path;
    readonly ConcurrentDictionary<string, string> _map;
    int _dirty;
    readonly Timer _timer;

    public ColorStore(string path)
    {
        _path = path;
        try { _map = new(JsonSerializer.Deserialize<Dictionary<string, string>>(File.ReadAllText(path)) ?? []); }
        catch { _map = new(); }
        _timer = new Timer(_ => Flush(), null, TimeSpan.FromSeconds(10), TimeSpan.FromSeconds(10));
    }

    public int Count => _map.Count;
    public bool Has(string url) => _map.ContainsKey(url);
    public string? Get(string? url) => url != null && _map.TryGetValue(url, out var c) ? c : null;
    public void Set(string url, string color) { _map[url] = color; Interlocked.Exchange(ref _dirty, 1); }

    public void Flush()
    {
        if (Interlocked.Exchange(ref _dirty, 0) == 0) return;
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(_path)!);
            var tmp = _path + ".tmp";
            File.WriteAllText(tmp, JsonSerializer.Serialize(_map));
            File.Move(tmp, _path, overwrite: true);
        }
        catch { Interlocked.Exchange(ref _dirty, 1); }
    }
}
