using System.Text.Json;
using System.Text.Json.Nodes;

namespace XE5Studio.Library;

/// Recipe library stored as a JSON array at %APPDATA%\XE5 Studio\library.json.
/// Recipes are kept as JsonObject so fields added by the UI are never dropped. Writes are atomic (temp file + replace).
public sealed class LibraryStore
{
    readonly string _path;
    readonly SemaphoreSlim _lock = new(1, 1);
    static readonly JsonSerializerOptions Pretty = new() { WriteIndented = true };

    public string FilePath => _path;

    public LibraryStore(string? path = null)
    {
        _path = path
            ?? Environment.GetEnvironmentVariable("XE5_LIBRARY")
            ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "XE5 Studio", "library.json");
    }

    List<JsonObject> Load()
    {
        if (!File.Exists(_path)) return [];
        var text = File.ReadAllText(_path);
        if (string.IsNullOrWhiteSpace(text)) return [];
        JsonNode? node;
        try { node = JsonNode.Parse(text); }
        catch (JsonException e)
        {
            // Keep a copy of the unreadable file rather than silently overwriting it.
            var backup = _path + ".corrupt-" + DateTime.Now.ToString("yyyyMMdd-HHmmss");
            File.Copy(_path, backup, true);
            throw new InvalidOperationException($"The library file could not be read ({e.Message}). A copy was saved to {backup}.");
        }
        return node is JsonArray arr ? arr.OfType<JsonObject>().ToList() : [];
    }

    void Save(List<JsonObject> items)
    {
        var dir = Path.GetDirectoryName(_path)!;
        Directory.CreateDirectory(dir);
        var arr = new JsonArray(items.Select(o => (JsonNode)o.DeepClone()).ToArray());
        var tmp = Path.Combine(dir, $".library.{Guid.NewGuid():N}.tmp");
        File.WriteAllText(tmp, arr.ToJsonString(Pretty));
        if (File.Exists(_path)) File.Replace(tmp, _path, null);
        else File.Move(tmp, _path);
    }

    static long Num(JsonObject o, string key)
    {
        try { return o[key] is JsonValue v && v.TryGetValue<long>(out var l) ? l : (o[key] is JsonValue d && d.TryGetValue<double>(out var dd) ? (long)dd : 0); }
        catch { return 0; }
    }

    static string? Id(JsonObject o) => o["id"] is JsonValue v && v.TryGetValue<string>(out var s) ? s : null;

    public async Task<List<JsonObject>> ListAsync()
    {
        await _lock.WaitAsync();
        try
        {
            return Load()
                .OrderByDescending(o => Num(o, "createdAt"))
                .ThenByDescending(o => Num(o, "updatedAt"))
                .ToList();
        }
        finally { _lock.Release(); }
    }

    static string? Str(JsonObject o, string key) => o[key] is JsonValue v && v.TryGetValue<string>(out var s) && !string.IsNullOrWhiteSpace(s) ? s : null;

    /// Upsert: by id when it exists; otherwise a recipe with the same non-null sourceUrl is updated instead of duplicated.
    public async Task<JsonObject> SaveAsync(JsonObject recipe)
    {
        await _lock.WaitAsync();
        try
        {
            var items = Load();
            var saved = Upsert(items, recipe, DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
            Save(items);
            return saved;
        }
        finally { _lock.Release(); }
    }

    /// Save several recipes in one atomic write (camera backup sets).
    public async Task<List<JsonObject>> SaveManyAsync(IEnumerable<JsonObject> recipes)
    {
        await _lock.WaitAsync();
        try
        {
            var items = Load();
            var now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            var saved = recipes.Select(r => Upsert(items, r, now)).ToList();
            Save(items);
            return saved;
        }
        finally { _lock.Release(); }
    }

    static JsonObject Upsert(List<JsonObject> items, JsonObject recipe, long now)
    {
        var id = Id(recipe);
        int idx = string.IsNullOrWhiteSpace(id) ? -1 : items.FindIndex(o => Id(o) == id);
        if (idx < 0 && Str(recipe, "sourceUrl") is string url)
        {
            idx = items.FindIndex(o => string.Equals(Str(o, "sourceUrl"), url, StringComparison.OrdinalIgnoreCase));
            if (idx >= 0) { id = Id(items[idx]); recipe["id"] = id; }
        }
        if (string.IsNullOrWhiteSpace(id)) { id = Guid.NewGuid().ToString("N"); recipe["id"] = id; }

        long created = idx >= 0 ? Num(items[idx], "createdAt") : Num(recipe, "createdAt");
        if (created <= 0) created = now;
        recipe["createdAt"] = created;
        recipe["updatedAt"] = now;

        var copy = (JsonObject)recipe.DeepClone();
        if (idx >= 0) items[idx] = copy; else items.Add(copy);
        return recipe;
    }

    public async Task<JsonObject?> GetAsync(string id)
    {
        await _lock.WaitAsync();
        try { return Load().FirstOrDefault(o => Id(o) == id); }
        finally { _lock.Release(); }
    }

    public async Task<bool> DeleteAsync(string id)
    {
        await _lock.WaitAsync();
        try
        {
            var items = Load();
            int removed = items.RemoveAll(o => Id(o) == id);
            if (removed > 0) Save(items);
            return removed > 0;
        }
        finally { _lock.Release(); }
    }
}
