using XE5Studio.Codec;

namespace XE5Studio.Import;

/// Sample-photo area of the screenshot, in the uploaded image's (upright) pixels; ImageWidth/ImageHeight = that image's size.
public sealed record PhotoRegion(int ImageIndex, int X, int Y, int W, int H, int ImageWidth, int ImageHeight);

public sealed record ImportedRecipe(
    int ImageIndex,
    string? FileName,
    Recipe? Recipe,
    string? Name,
    string? Notes,
    List<string> LowConfidence,
    Dictionary<string, double> Confidence,
    string RawText,
    string? OcrLanguage,
    PhotoRegion? PhotoRegion);

/// `message` and `error` carry the same plain-language text.
public sealed record ImportError(int ImageIndex, string? FileName, string Message)
{
    public string Error => Message;
}

public sealed record ImportResult(List<ImportedRecipe> Recipes, List<ImportError> Errors);

/// POST /api/import/image: OCR each screenshot with Windows' built-in engine and parse recipe settings out of the text.
public static class ImportService
{
    public const int MaxImages = 20;
    /// A pass that reads at least this many fields is good enough; otherwise try the inverted image / other languages.
    const int GoodEnough = 8;
    static readonly SemaphoreSlim Gate = new(1, 1); // OCR is CPU/memory heavy: one image at a time

    /// bytes = null means the upload was over 15 MB (reported per image).
    public static async Task<ImportResult> ImportAsync(IReadOnlyList<(string? fileName, byte[]? bytes)> files, CancellationToken ct = default)
    {
        var recipes = new List<ImportedRecipe>();
        var errors = new List<ImportError>();
        var engines = ImageOcr.Engines();
        for (int i = 0; i < files.Count; i++)
        {
            var (name, bytes) = files[i];
            if (bytes == null || bytes.LongLength > ImageOcr.MaxBytes) { errors.Add(new(i, name, "That image is bigger than 15 MB.")); continue; }
            if (bytes.Length == 0) { errors.Add(new(i, name, "That file is empty.")); continue; }
            if (engines.Count == 0)
            {
                errors.Add(new(i, name, "Windows text recognition isn't installed. Add an English language pack in Windows Settings > Time & language > Language."));
                continue;
            }
            await Gate.WaitAsync(ct);
            try
            {
                var read = await ReadImageAsync(bytes, engines, ct);
                PhotoRegion? region = read.photo is var (x, y, w, h) ? new PhotoRegion(i, x, y, w, h, read.width, read.height) : null;
                foreach (var p in read.parsed)
                    recipes.Add(new ImportedRecipe(i, name, p.Recipe, p.Name, p.Recipe?.Notes is { Length: > 0 } n ? n : null,
                        p.LowConfidence, p.Confidence, read.rawText, read.language, region));
            }
            catch (ImageOcr.DecodeException e) { errors.Add(new(i, name, e.Message)); }
            catch (OperationCanceledException) { throw; }
            catch (Exception e) { errors.Add(new(i, name, "Couldn't read that image: " + e.Message)); }
            finally { Gate.Release(); }
        }
        return new ImportResult(recipes, errors);
    }

    static int Score(List<ParsedRecipe> list) => list.Where(p => p.Recipe != null).Sum(p => p.FieldCount);

    /// en-US on the contrast-boosted copy first; if few fields come out, the inverted copy (light text on dark photos),
    /// then the other user-profile languages. Keeps the pass that read the most fields.
    public static async Task<(List<ParsedRecipe> parsed, string rawText, string? language, (int, int, int, int)? photo, int width, int height)> ReadImageAsync(
        byte[] bytes, List<Windows.Media.Ocr.OcrEngine> engines, CancellationToken ct = default)
    {
        var img = await ImageOcr.PrepareAsync(bytes);
        ImageOcr.Image? inverted = null;
        (List<ParsedRecipe> parsed, string text, string? lang, int score, List<ImageOcr.Box> words)? best = null;
        foreach (var engine in engines)
        {
            foreach (var variant in new[] { "normal", "inverted" })
            {
                ct.ThrowIfCancellationRequested();
                var source = variant == "normal" ? img : (inverted ??= ImageOcr.Invert(img));
                var (rows, words) = await ImageOcr.RecognizeWithBoxesAsync(engine, source);
                var parsed = RecipeTextParser.Parse(rows);
                var text = string.Join("\n", rows.Select(r => r.Text));
                int score = Score(parsed);
                if (best == null || score > best.Value.score || (score == best.Value.score && score == 0 && text.Length > best.Value.text.Length))
                    best = (parsed, text, engine.RecognizerLanguage.LanguageTag, score, words);
                if (best.Value.score >= GoodEnough) goto done;
            }
        }
    done:
        var b = best!.Value;
        (int, int, int, int)? photo = null;
        try { photo = ImageOcr.PhotoRegion(img, b.words); } catch { }
        return (b.parsed, b.text, b.lang, photo, img.OrigWidth, img.OrigHeight);
    }
}
