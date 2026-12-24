using System.Reflection;
using Microsoft.Extensions.FileProviders;
using Microsoft.Extensions.Primitives;

namespace XE5Studio.Hosting;

/// Chooses where the UI files come from: a physical wwwroot (development, or next to the exe) if one exists,
/// otherwise the copy embedded in the executable at build time (single-file publish).
public static class WebRoot
{
    public static (IFileProvider provider, string description) Resolve()
    {
        foreach (var dir in Candidates())
            if (Directory.Exists(dir) && File.Exists(Path.Combine(dir, "index.html")))
                return (new PhysicalFileProvider(dir), dir);
        return (new EmbeddedWebRootProvider(typeof(WebRoot).Assembly), "embedded");
    }

    static IEnumerable<string> Candidates()
    {
        yield return Path.Combine(Directory.GetCurrentDirectory(), "wwwroot");
        yield return Path.Combine(AppContext.BaseDirectory, "wwwroot");
        // Running bin\Debug\...\XE5Studio.exe directly from a dev checkout: walk up to the project folder.
        var d = new DirectoryInfo(AppContext.BaseDirectory);
        for (int i = 0; i < 6 && d != null; i++, d = d.Parent)
            if (File.Exists(Path.Combine(d.FullName, "XE5Studio.csproj")))
            {
                yield return Path.Combine(d.FullName, "wwwroot");
                yield break;
            }
    }
}

/// Serves resources embedded with LogicalName "wwwroot/<relative path>".
public sealed class EmbeddedWebRootProvider : IFileProvider
{
    readonly Assembly _asm;
    readonly Dictionary<string, string> _files = new(StringComparer.OrdinalIgnoreCase); // "css/app.css" -> resource name
    readonly DateTimeOffset _modified;

    public EmbeddedWebRootProvider(Assembly asm)
    {
        _asm = asm;
        foreach (var name in asm.GetManifestResourceNames())
        {
            var n = name.Replace('\\', '/');
            if (n.StartsWith("wwwroot/", StringComparison.OrdinalIgnoreCase)) _files[n["wwwroot/".Length..]] = name;
        }
        try { _modified = File.GetLastWriteTimeUtc(Environment.ProcessPath ?? AppContext.BaseDirectory); }
        catch { _modified = DateTimeOffset.UtcNow; }
    }

    static string Norm(string p) => p.Replace('\\', '/').Trim('/');

    public IFileInfo GetFileInfo(string subpath)
    {
        var key = Norm(subpath);
        return _files.TryGetValue(key, out var res)
            ? new EmbeddedFile(_asm, res, Path.GetFileName(key), _modified)
            : new NotFoundFileInfo(subpath);
    }

    public IDirectoryContents GetDirectoryContents(string subpath)
    {
        var prefix = Norm(subpath);
        if (prefix.Length > 0) prefix += "/";
        var entries = new List<IFileInfo>();
        var dirs = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var kv in _files)
        {
            if (!kv.Key.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)) continue;
            var rest = kv.Key[prefix.Length..];
            int slash = rest.IndexOf('/');
            if (slash < 0) entries.Add(new EmbeddedFile(_asm, kv.Value, rest, _modified));
            else dirs.Add(rest[..slash]);
        }
        if (entries.Count == 0 && dirs.Count == 0 && prefix.Length > 0) return NotFoundDirectoryContents.Singleton;
        entries.AddRange(dirs.Select(d => (IFileInfo)new EmbeddedDir(d, _modified)));
        return new Contents(entries);
    }

    public IChangeToken Watch(string filter) => NullChangeToken.Singleton;

    sealed class Contents(List<IFileInfo> items) : IDirectoryContents
    {
        public bool Exists => true;
        public IEnumerator<IFileInfo> GetEnumerator() => items.GetEnumerator();
        System.Collections.IEnumerator System.Collections.IEnumerable.GetEnumerator() => GetEnumerator();
    }

    sealed class EmbeddedFile(Assembly asm, string resource, string name, DateTimeOffset modified) : IFileInfo
    {
        long? _len;
        public bool Exists => true;
        public long Length { get { if (_len == null) { using var s = CreateReadStream(); _len = s.Length; } return _len.Value; } }
        public string? PhysicalPath => null;
        public string Name => name;
        public DateTimeOffset LastModified => modified;
        public bool IsDirectory => false;
        public Stream CreateReadStream() => asm.GetManifestResourceStream(resource) ?? throw new FileNotFoundException(resource);
    }

    sealed class EmbeddedDir(string name, DateTimeOffset modified) : IFileInfo
    {
        public bool Exists => true;
        public long Length => -1;
        public string? PhysicalPath => null;
        public string Name => name;
        public DateTimeOffset LastModified => modified;
        public bool IsDirectory => true;
        public Stream CreateReadStream() => throw new InvalidOperationException("directory");
    }
}
