using System.Diagnostics;
using System.Net;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Http.Json;
using XE5Studio.Camera;
using XE5Studio.Catalog;
using XE5Studio.Codec;
using XE5Studio.Fxw;
using XE5Studio.Hosting;
using XE5Studio.Library;

namespace XE5Studio;

/// FujiLit local service on http://127.0.0.1:5185 (API + UI files). Started by FujiLit.Desktop or on its own.
///   --mock              camera API served from built-in C1–C7 data (also XE5_MOCK=1)
///   --parent-pid <pid>  exit when that process exits (the desktop window)
///   --selftest          run the unit tests and exit
///   --fujilit-server    accepted and ignored (FujiLit.Desktop passes it when it runs this entry point in its own exe)
/// Entry point XE5Studio.Program.Main(string[]) in assembly FujiLit.Server: FujiLit.Desktop finds it by reflection, keep it stable.
/// Exit codes: 0 normal, 1 tests failed, 2 port 5185 in use (check GET /api/health: FujiLit may already be running).
public static class Program
{
    /// Fixed at 5185. FUJILIT_PORT overrides it for development/testing only.
    public static readonly int Port = int.TryParse(Environment.GetEnvironmentVariable("FUJILIT_PORT"), out var p) && p > 0 ? p : 5185;
    public static readonly string Url = $"http://127.0.0.1:{Port}";
    public const string Version = "1.0.0";

    public static int Main(string[] args)
    {
        if (args.Contains("--selftest")) return Tests.SelfTest.Run();
        int rt = Array.IndexOf(args, "--render-test-cards");
        if (rt >= 0)
        {
            // Dev helper: writes the OCR self-test cards as PNGs (for curl tests of /api/import/image).
            var dir = rt + 1 < args.Length ? args[rt + 1] : ".";
            Directory.CreateDirectory(dir);
            File.WriteAllBytes(Path.Combine(dir, "eddy-card.png"), Import.TestCard.EddyCardAsync().GetAwaiter().GetResult());
            File.WriteAllBytes(Path.Combine(dir, "fxw-two-column.png"), Import.TestCard.FxwTwoColumnCardAsync().GetAwaiter().GetResult());
            Console.WriteLine("Wrote eddy-card.png and fxw-two-column.png to " + Path.GetFullPath(dir));
            return 0;
        }

        bool mock = args.Contains("--mock") || Environment.GetEnvironmentVariable("XE5_MOCK") == "1";
        int? parentPid = null;
        int pi = Array.IndexOf(args, "--parent-pid");
        if (pi >= 0 && pi + 1 < args.Length && int.TryParse(args[pi + 1], out var ppid)) parentPid = ppid;
        // Command-line flags are ours only (--fujilit-server from FujiLit.Desktop, --mock, --parent-pid); none go to ASP.NET config.
        var hostArgs = Array.Empty<string>();

        WebApplication app;
        try
        {
            app = BuildWebApp(hostArgs, mock);
            app.StartAsync().GetAwaiter().GetResult();
        }
        catch (IOException e)
        {
            Console.Error.WriteLine($"Port {Port} is already in use ({e.Message}). FujiLit may already be running: check {Url}/api/health");
            return 2;
        }

        if (parentPid is int pid) WatchParent(app, pid);
        Console.WriteLine($"FujiLit service at {Url}{(mock ? "  (mock camera)" : "")}. Ctrl+C to stop.");
        app.WaitForShutdown();
        return 0;
    }

    /// Stop when the desktop window's process exits (or is already gone).
    static void WatchParent(WebApplication app, int pid)
    {
        try
        {
            var parent = Process.GetProcessById(pid);
            parent.EnableRaisingEvents = true;
            parent.Exited += (_, _) => app.Lifetime.StopApplication();
            if (parent.HasExited) app.Lifetime.StopApplication();
        }
        catch (ArgumentException) { app.Lifetime.StopApplication(); } // no such process
    }

    public static WebApplication BuildWebApp(string[] hostArgs, bool mock)
    {
        var builder = WebApplication.CreateBuilder(new WebApplicationOptions
        {
            Args = hostArgs,
            ContentRootPath = AppContext.BaseDirectory,
        });
        builder.WebHost.ConfigureKestrel(o => o.Listen(IPAddress.Loopback, Port));
        builder.Logging.ClearProviders();
        builder.Logging.AddConsole();
        builder.Logging.SetMinimumLevel(LogLevel.Warning);
        builder.Services.Configure<JsonOptions>(o =>
        {
            o.SerializerOptions.PropertyNamingPolicy = JsonNamingPolicy.CamelCase;
            o.SerializerOptions.DictionaryKeyPolicy = null; // keep "D192" etc.
        });

        // Every camera write (and, with FUJILIT_CAMERA_LOG=verbose, every read) is journalled to %LOCALAPPDATA%\FujiLit\logs.
        IPtpTransport transport = new JournalTransport(mock ? new MockTransport() : new WpdTransport());
        var camera = new CameraService(transport);
        var library = new LibraryStore();
        var catalog = new CatalogStore();
        var images = new ImageProxy();
        catalog.ColorOf = images.Colors.Get;
        catalog.Camera = () => camera.Caps is { } c ? (c.DisplayName, c.Generation) : (null, null);
        var fxw = new FxwService(catalog: catalog);
        builder.Services.AddSingleton(camera);
        builder.Services.AddSingleton(library);
        builder.Services.AddSingleton(catalog);
        builder.Services.AddSingleton(fxw);
        builder.Services.AddSingleton(images);

        var app = builder.Build();
        app.Lifetime.ApplicationStarted.Register(() => images.StartColorWarmup(catalog.AllPhotoUrls));
        app.Lifetime.ApplicationStopping.Register(() => { images.Dispose(); camera.Dispose(); });

        // ---- static UI ----
        var (webRoot, webRootDesc) = WebRoot.Resolve();
        app.UseDefaultFiles(new DefaultFilesOptions { FileProvider = webRoot });
        app.UseStaticFiles(new StaticFileOptions
        {
            FileProvider = webRoot,
            OnPrepareResponse = ctx => ctx.Context.Response.Headers.CacheControl = "no-cache",
        });

        // ---- error mapping: always { error: "plain-language message" } ----
        app.Use(async (ctx, next) =>
        {
            try { await next(); }
            catch (Exception e) when (!ctx.Response.HasStarted)
            {
                var (status, msg) = e switch
                {
                    CameraWriteBlockedException => (403, e.Message),
                    BodyMismatchException => (409, e.Message),
                    CameraUnavailableException => (503, e.Message),
                    CameraBusyException => (409, e.Message),
                    FxwUnavailableException => (502, e.Message),
                    ArgumentException => (400, e.Message),
                    BadHttpRequestException or JsonException => (400, "The request body is not valid JSON."),
                    OperationCanceledException when ctx.RequestAborted.IsCancellationRequested => (499, "Request cancelled."),
                    _ => (500, "Something went wrong: " + e.Message),
                };
                if (status == 500) app.Logger.LogError(e, "Unhandled error");
                ctx.Response.StatusCode = status;
                if (e is CameraDisconnectedException cd)
                    await ctx.Response.WriteAsJsonAsync(new
                    {
                        error = msg, state = "absent", disconnected = true, slot = cd.Slot, stage = cd.Stage, written = cd.Written,
                        slotsDone = cd.SlotsDone, backupPath = cd.BackupPath,
                    });
                else if (e is BodyMismatchException bm)
                    await ctx.Response.WriteAsJsonAsync(new
                    {
                        error = msg, code = bm.Code, backupModel = bm.Expected.Model, backupSerial = bm.Expected.Serial,
                        cameraModel = bm.CameraModel, cameraSerial = bm.CameraSerial,
                    });
                else if (e is CameraWriteBlockedException) await ctx.Response.WriteAsJsonAsync(new { error = msg, code = "writeBlocked" });
                else if (e is CameraUnavailableException cu) await ctx.Response.WriteAsJsonAsync(new { error = msg, state = cu.State });
                else await ctx.Response.WriteAsJsonAsync(new { error = msg });
            }
        });

        static IResult Error(int status, string message) => Results.Json(new { error = message }, statusCode: status);

        static bool Confirmed(HttpRequest req) =>
            string.Equals(req.Headers["X-Confirm"].ToString().Trim(), "write", StringComparison.OrdinalIgnoreCase);

        // ---- health (for FujiLit.Desktop) ----
        app.MapGet("/api/health", () => Results.Json(new
        {
            ok = true, app = "FujiLit", version = Version, pid = Environment.ProcessId, mock, url = Url, ui = webRootDesc,
            catalog = new { ready = catalog.Loaded, count = catalog.Count, origin = catalog.Origin },
            colors = images.Colors.Count,
        }));

        // ---- camera ----
        app.MapGet("/api/camera", async () => Results.Json(await camera.GetStatusAsync()));

        app.MapGet("/api/camera/slots", async (bool? cached) =>
        {
            SlotsResult res;
            if (cached == true)
            {
                var c = camera.CachedSlots();
                if (c == null) return Error(404, "Your camera hasn't been read yet.");
                res = c;
            }
            else res = await camera.ReadSlotsAsync();
            var slots = res.Slots.Select(s =>
            {
                var m = catalog.MatchSlot(s.Recipe);
                var n = m == null ? catalog.NearestSlot(s.Recipe) : null;
                return s with { MatchSimId = m, Nearest = n, NearestSimId = n?.SimId, NearestScore = n?.Score };
            }).ToList();
            return Results.Json(res with { Slots = slots });
        });

        // Model-aware: ?model=X-S20[&firmware=3.00] uses the capability table; without it, the connected body's probed
        // capabilities (never touches the camera); with neither, every value the codec knows.
        app.MapGet("/api/codec", (string? model, string? firmware) =>
        {
            var caps = !string.IsNullOrWhiteSpace(model) ? CameraModels.ForModel(model, firmware) : camera.Caps;
            return Results.Json(new
            {
                model = caps?.Model,
                displayName = caps?.DisplayName,
                support = caps?.Support,
                slotCount = caps?.SlotCount,
                toneStep = caps?.ToneStep ?? 0.5,
                writable = RecipeCodec.Writable(caps?.Limits()),
                likely = RecipeCodec.LikelyValues(),
                unavailable = caps?.Unavailable ?? new List<Unavailable>(),
                maxNameLength = CameraService.MaxNameLength,
                // FujiLit has loaded onto this model at this firmware (CameraModels.LoadedOn, from docs/camera-test-plan.md
                // "Runs"): X-E5 fw 1.12 so far. Without a firmware, any recorded run of the model counts. Every other body
                // gets the "FujiLit hasn't loaded onto … before" line above the review's buttons.
                verified = caps?.Verified ?? false,
                verifiedOn = caps?.VerifiedOn ?? new List<string>(),
            });
        });

        // Back up all seven slots into the library as one dated set (reads only: steps the slot selector, then restores it).
        app.MapPost("/api/camera/backup", async () =>
        {
            var res = await camera.ReadSlotsAsync();
            var at = res.ReadAt;
            var setId = "backup-" + at.ToString("yyyyMMdd-HHmmss");
            var items = res.Slots.Select(s =>
            {
                var r = s.Recipe.Clone();
                r.Id = null;
                r.Name = s.Name;
                r.Source = $"Camera C{s.Slot}";
                r.Tags = ["backup"];
                var o = (JsonObject)JsonSerializer.SerializeToNode(r, CamelCase)!;
                o["setId"] = setId;
                o["slot"] = s.Slot;
                o["backupAt"] = at.ToUnixTimeMilliseconds();
                // The body it came from (review round 2 P1-4): shown on every backup, checked before any put back.
                o["model"] = res.Model;
                o["displayName"] = res.DisplayName;
                o["serial"] = res.Serial;
                o["firmware"] = res.Firmware;
                return o;
            }).ToList();
            var saved = await library.SaveManyAsync(items);
            return Results.Json(new
            {
                setId, ids = saved.Select(o => o["id"]!.GetValue<string>()).ToList(), readAt = at, restoredTo = res.RestoredTo,
                model = res.Model, displayName = res.DisplayName, serial = res.Serial, firmware = res.Firmware,
            });
        });

        // Read-only diagnostics for the supervised camera run (docs/camera-test-plan.md): body identity, probe result,
        // write guards and the last camera journal lines. Never touches the camera.
        app.MapGet("/api/camera/diagnostics", () => Results.Json(camera.Diagnostics()));

        app.MapPost("/api/camera/slots/{n:int}/write", async (int n, HttpRequest req) =>
        {
            if (!Confirmed(req)) return Error(428, "Writing to the camera needs confirmation (header X-Confirm: write).");
            if (n < 1 || n > 7) return Error(400, "Slot must be between 1 and 7.");
            var body = await req.ReadFromJsonAsync<WriteBody>();
            if (body?.Recipe == null) return Error(400, "Send { recipe, name }.");
            if (CameraService.ValidateName(body.Name) is string err) return Error(400, err);
            return Results.Json(await camera.WriteSlotAsync(n, body.Recipe, body.Name));
        });

        // Put a backed-up slot back (Undo / Put back): writes the backup's raw codes and name to slot n.
        app.MapPost("/api/camera/slots/{n:int}/restore", async (int n, HttpRequest req) =>
        {
            if (!Confirmed(req)) return Error(428, "Restoring a camera slot needs confirmation (header X-Confirm: write).");
            if (n < 1 || n > 7) return Error(400, "Slot must be between 1 and 7.");
            var body = await req.ReadFromJsonAsync<RestoreBody>();
            if (string.IsNullOrWhiteSpace(body?.BackupId)) return Error(400, "Send { backupId }.");
            var saved = await library.GetAsync(body.BackupId);
            if (saved == null) return Error(404, "That backup isn't in My Sims anymore.");
            var recipe = saved.Deserialize<Recipe>(CamelCase);
            if (recipe?.Raw == null || recipe.Raw.Count == 0) return Error(400, "That entry has no camera codes to restore (it isn't a camera backup).");
            var name = recipe.Name;
            if (name != null && name.Length > CameraService.MaxNameLength) name = name[..CameraService.MaxNameLength];
            // Only onto the body it came from: another model is refused (409 otherModel: load it through the review instead);
            // another body of the same model needs { allowOtherBody: true } (409 otherBody). Unstamped old backups aren't checked.
            static string? S(JsonObject o, string k) => o[k] is JsonValue v && v.TryGetValue<string>(out var s) && !string.IsNullOrWhiteSpace(s) ? s : null;
            var expect = new BodyExpectation(S(saved, "model"), S(saved, "serial"));
            return Results.Json(await camera.WriteSlotAsync(n, recipe, name, expect, body.AllowOtherBody == true));
        });

        app.MapPost("/api/camera/slots/{n:int}/rename", async (int n, HttpRequest req) =>
        {
            if (!Confirmed(req)) return Error(428, "Renaming a camera slot needs confirmation (header X-Confirm: write).");
            if (n < 1 || n > 7) return Error(400, "Slot must be between 1 and 7.");
            var body = await req.ReadFromJsonAsync<RenameBody>();
            if (body?.Name == null) return Error(400, "Send { name }.");
            if (CameraService.ValidateName(body.Name) is string err) return Error(400, err);
            return Results.Json(await camera.RenameSlotAsync(n, body.Name));
        });

        // Camera bag in one call (alternative to backup + write per slot): file backup, write each slot, read all back.
        app.MapPost("/api/camera/load", async (HttpRequest req) =>
        {
            if (!Confirmed(req)) return Error(428, "Loading recipes onto the camera needs confirmation (header X-Confirm: write).");
            var body = await req.ReadFromJsonAsync<LoadBody>();
            if (body?.Items == null || body.Items.Count == 0) return Error(400, "Send { items: [{ slot, simId | recipe, name }] }.");
            var items = new List<BagItem>();
            foreach (var it in body.Items)
            {
                Recipe? recipe = it.Recipe;
                string? simId = null;
                if (recipe == null && it.SimId is string sid)
                {
                    if (sid.StartsWith("live:") && long.TryParse(sid[5..], out var lp) && fxw.LiveRecipe(lp) is { } liveRecipe)
                        recipe = liveRecipe.Clone();
                    else if (catalog.Get(sid) is { } entry) recipe = entry.Recipe!.Clone();
                    else return Error(404, $"C{it.Slot}: that sim isn't in the catalog.");
                    simId = sid;
                }
                if (recipe == null) return Error(400, $"C{it.Slot}: send a simId or a recipe.");
                var name = it.Name ?? recipe.Name;
                if (name != null && name.Length > CameraService.MaxNameLength) name = name[..CameraService.MaxNameLength].TrimEnd();
                items.Add(new BagItem(it.Slot, recipe, name, simId));
            }
            return Results.Json(await camera.LoadBagAsync(items));
        });

        // ---- library ----
        app.MapGet("/api/recipes", async () => Results.Json(await library.ListAsync()));

        app.MapPost("/api/recipes", async (HttpRequest req) =>
        {
            JsonNode? node;
            try { node = await JsonNode.ParseAsync(req.Body); }
            catch (JsonException) { return Error(400, "The recipe is not valid JSON."); }
            if (node is not JsonObject obj) return Error(400, "Send a recipe object.");
            return Results.Json(await library.SaveAsync(obj));
        });

        app.MapDelete("/api/recipes/{id}", async (string id) =>
            await library.DeleteAsync(id) ? Results.Json(new { ok = true }) : Error(404, "That recipe isn't in the library."));

        // ---- Fuji X Weekly search ----
        app.MapGet("/api/fxw/search", async (string? q, int? page, bool? xtransV, string? sort, CancellationToken ct) =>
            Results.Json(await fxw.SearchAsync(q ?? "", page ?? 1, xtransV ?? false, ct, sort)));

        // ---- catalog: shelves, sims, feed, images ----
        app.MapGet("/api/shelves", () => Results.Json(catalog.Shelves()));

        app.MapGet("/api/sims/{id}", (string id) =>
        {
            if (id.StartsWith("live:", StringComparison.OrdinalIgnoreCase))
            {
                if (!long.TryParse(id[5..], out var postId)) return Error(404, "That sim isn't available.");
                if (catalog.GetByPostId(postId) is { } inCatalog) return Results.Json(catalog.SimObject(inCatalog));
                return fxw.LiveSim(postId) is { } live ? Results.Json(live) : Error(404, "That sim isn't available anymore. Search for it again.");
            }
            return catalog.Get(id) is { } e ? Results.Json(catalog.SimObject(e)) : Error(404, "That sim isn't in the catalog.");
        });

        app.MapGet("/api/feed", async (string? cursor, string? seed, string? filter, string? q, string? sort, CancellationToken ct) =>
        {
            var f = CatalogStore.FeedFilter.Parse(filter, q);
            if (f.Kind == "q") return Results.Json(await fxw.QueryFeedAsync(f.Arg, f.Xe5, cursor, ct, sort));
            if (!catalog.Loaded) return Error(503, "The recipe catalog isn't available yet.");
            return Results.Json(catalog.Feed(cursor, seed, filter, q, sort));
        });

        app.MapGet("/api/img", async (string? u, int? w, CancellationToken ct) => await images.ServeAsync(u, w, ct));

        // ---- screenshot import (Windows OCR, offline) ----
        app.MapPost("/api/import/image", async (HttpContext ctx) =>
        {
            var req = ctx.Request;
            // Up to 20 images × 15 MB: lift Kestrel's ~28 MB default for this route only.
            if (ctx.Features.Get<Microsoft.AspNetCore.Http.Features.IHttpMaxRequestBodySizeFeature>() is { IsReadOnly: false } limit)
                limit.MaxRequestBodySize = (long)Import.ImportService.MaxImages * Import.ImageOcr.MaxBytes + 1024 * 1024;
            if (!req.HasFormContentType) return Error(400, "Send the screenshots as multipart/form-data.");
            IFormCollection form;
            try
            {
                form = await req.ReadFormAsync(new Microsoft.AspNetCore.Http.Features.FormOptions
                {
                    MultipartBodyLengthLimit = (long)Import.ImportService.MaxImages * Import.ImageOcr.MaxBytes + 1024 * 1024,
                }, ctx.RequestAborted);
            }
            catch (Exception e) when (e is InvalidDataException or BadHttpRequestException or IOException)
            {
                return Error(400, "Those files couldn't be read (too big, or not a valid upload). Each image can be up to 15 MB.");
            }
            var files = form.Files;
            if (files.Count == 0) return Error(400, "Add at least one screenshot.");
            if (files.Count > Import.ImportService.MaxImages) return Error(400, $"Send at most {Import.ImportService.MaxImages} screenshots at a time.");
            var items = new List<(string?, byte[]?)>();
            foreach (var f in files)
            {
                if (f.Length > Import.ImageOcr.MaxBytes) { items.Add((f.FileName, null)); continue; } // null = too big, reported per image
                using var ms = new MemoryStream();
                await f.CopyToAsync(ms, ctx.RequestAborted);
                items.Add((f.FileName, ms.ToArray()));
            }
            return Results.Json(await Import.ImportService.ImportAsync(items, ctx.RequestAborted));
        });

        // Older name for /api/shelves (kept for early UI builds).
        app.MapGet("/api/browse", () => Results.Json(catalog.Shelves()));

        app.MapFallback("/api/{**rest}", () => Error(404, "Unknown API endpoint."));

        return app;
    }

    static readonly JsonSerializerOptions CamelCase = new(JsonSerializerDefaults.Web);

    sealed record WriteBody(Recipe? Recipe, string? Name);
    sealed record RenameBody(string? Name);
    sealed record RestoreBody(string? BackupId, bool? AllowOtherBody = null);
    sealed record LoadItem(int Slot, [property: System.Text.Json.Serialization.JsonConverter(typeof(LooseStringConverter))] string? SimId, Recipe? Recipe, string? Name);
    sealed record LoadBody(List<LoadItem>? Items);

    /// Accepts a JSON number or string for ids.
    sealed class LooseStringConverter : System.Text.Json.Serialization.JsonConverter<string?>
    {
        public override string? Read(ref Utf8JsonReader r, Type t, JsonSerializerOptions o) => r.TokenType switch
        {
            JsonTokenType.Number => r.TryGetInt64(out var l) ? l.ToString() : r.GetDouble().ToString(System.Globalization.CultureInfo.InvariantCulture),
            JsonTokenType.String => r.GetString(),
            JsonTokenType.Null => null,
            _ => throw new JsonException("simId must be a number or string"),
        };
        public override void Write(Utf8JsonWriter w, string? v, JsonSerializerOptions o) => w.WriteStringValue(v);
    }
}
