using System.Runtime.InteropServices.WindowsRuntime;
using Windows.Graphics.Imaging;
using Windows.Media.Ocr;
using Windows.Storage.Streams;

namespace XE5Studio.Import;

/// One OCR text row: words grouped by vertical overlap, left to right. Height = median word height in OCR pixels
/// (used to guess the title: the biggest text).
public sealed record OcrRow(string Text, double Height);

public sealed record OcrPass(string Language, string Variant, List<OcrRow> Rows)
{
    public string Text => string.Join("\n", Rows.Select(r => r.Text));
}

/// Windows' built-in OCR (Windows.Media.Ocr, ships with Windows 10/11; offline, free). Decodes with WIC through
/// Windows.Graphics.Imaging (PNG, JPEG, GIF, BMP, TIFF, WebP and HEIC/AVIF when the codec is installed), then OCRs an
/// upscaled, grayscale, contrast-stretched copy, because screenshot text is small.
public static class ImageOcr
{
    public const long MaxBytes = 15L * 1024 * 1024;
    const int TargetShortSide = 2000;   // upscale until the shorter side is about this many pixels
    const double MaxScale = 3.0;
    const long MaxPixels = 36_000_000;  // after scaling

    /// Gray = the OCR copy (Width × Height); OrigWidth × OrigHeight = the decoded, upright image (photoRegion coordinates).
    public sealed record Image(byte[] Gray, int Width, int Height)
    {
        public int OrigWidth { get; init; } = Width;
        public int OrigHeight { get; init; } = Height;
    }

    public sealed record Box(double X, double Y, double W, double H);

    public sealed class DecodeException(string message) : Exception(message);

    /// Engines to try, in order: en-US, then the user-profile languages (deduplicated). Empty if no OCR language is installed.
    public static List<OcrEngine> Engines()
    {
        var list = new List<OcrEngine>();
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        void Add(OcrEngine? e)
        {
            if (e != null && seen.Add(e.RecognizerLanguage.LanguageTag)) list.Add(e);
        }
        try { Add(OcrEngine.TryCreateFromLanguage(new Windows.Globalization.Language("en-US"))); } catch { }
        try { Add(OcrEngine.TryCreateFromUserProfileLanguages()); } catch { }
        try
        {
            foreach (var tag in Windows.System.UserProfile.GlobalizationPreferences.Languages)
                try { Add(OcrEngine.TryCreateFromLanguage(new Windows.Globalization.Language(tag))); } catch { }
        }
        catch { }
        return list;
    }

    /// Decode (respecting EXIF orientation) to an 8-bit grayscale image, upscaled for OCR and contrast-stretched.
    public static async Task<Image> PrepareAsync(byte[] bytes)
    {
        BitmapDecoder decoder;
        SoftwareBitmap sb;
        try
        {
            var ras = new MemoryStream(bytes, writable: false).AsRandomAccessStream();
            decoder = await BitmapDecoder.CreateAsync(ras);
            uint pw = decoder.PixelWidth, ph = decoder.PixelHeight;
            if (pw == 0 || ph == 0) throw new DecodeException("The image is empty.");
            var transform = new BitmapTransform();
            var orientation = ExifOrientationMode.RespectExifOrientation;
            if ((long)pw * ph > 40_000_000)
            {
                // Huge photo: let WIC shrink it first (orientation ignored so the scaled size can't be misapplied).
                double f = Math.Sqrt(30_000_000.0 / ((double)pw * ph));
                transform.ScaledWidth = (uint)Math.Max(1, pw * f);
                transform.ScaledHeight = (uint)Math.Max(1, ph * f);
                transform.InterpolationMode = BitmapInterpolationMode.Fant;
                orientation = ExifOrientationMode.IgnoreExifOrientation;
            }
            sb = await decoder.GetSoftwareBitmapAsync(BitmapPixelFormat.Bgra8, BitmapAlphaMode.Premultiplied, transform,
                orientation, ColorManagementMode.DoNotColorManage);
        }
        catch (DecodeException) { throw; }
        catch (Exception e)
        {
            throw new DecodeException("That file couldn't be opened as an image (" + ShortReason(e) + "). Try a PNG or JPEG screenshot.");
        }

        int w = sb.PixelWidth, h = sb.PixelHeight;
        var bgra = new byte[w * h * 4];
        sb.CopyToBuffer(bgra.AsBuffer());
        sb.Dispose();

        // Grayscale (Rec. 601 luma). Transparent pixels count as white (premultiplied alpha → add the missing white).
        var gray = new byte[w * h];
        for (int i = 0, p = 0; i < gray.Length; i++, p += 4)
        {
            int a = bgra[p + 3];
            int y = (bgra[p + 2] * 299 + bgra[p + 1] * 587 + bgra[p] * 114) / 1000;
            gray[i] = (byte)Math.Min(255, y + (255 - a));
        }

        double scale = Math.Clamp((double)TargetShortSide / Math.Min(w, h), 1.0, MaxScale);
        double maxDim = OcrEngine.MaxImageDimension;
        scale = Math.Min(scale, maxDim / Math.Max(w, h));
        scale = Math.Min(scale, Math.Sqrt((double)MaxPixels / ((double)w * h)));
        Image img = new(gray, w, h);
        if (scale > 1.05) img = Resize(img, (int)(w * scale), (int)(h * scale));
        else if (scale < 0.999) img = Resize(img, (int)(w * scale), (int)(h * scale)); // only when over MaxImageDimension
        Stretch(img.Gray);
        return img with { OrigWidth = w, OrigHeight = h };
    }

    static string ShortReason(Exception e) => e is System.Runtime.InteropServices.COMException ce ? $"0x{ce.HResult:X8}" : e.GetType().Name;

    /// Bilinear resize (good enough for 1–3× upscales of screenshot text).
    public static Image Resize(Image src, int nw, int nh)
    {
        nw = Math.Max(1, nw); nh = Math.Max(1, nh);
        var dst = new byte[nw * nh];
        double sx = (double)src.Width / nw, sy = (double)src.Height / nh;
        int sw = src.Width, sh = src.Height;
        var s = src.Gray;
        Parallel.For(0, nh, y =>
        {
            double fy = (y + 0.5) * sy - 0.5;
            int y0 = Math.Clamp((int)Math.Floor(fy), 0, sh - 1), y1 = Math.Min(y0 + 1, sh - 1);
            double wy = Math.Clamp(fy - y0, 0, 1);
            int row = y * nw;
            for (int x = 0; x < nw; x++)
            {
                double fx = (x + 0.5) * sx - 0.5;
                int x0 = Math.Clamp((int)Math.Floor(fx), 0, sw - 1), x1 = Math.Min(x0 + 1, sw - 1);
                double wx = Math.Clamp(fx - x0, 0, 1);
                double top = s[y0 * sw + x0] * (1 - wx) + s[y0 * sw + x1] * wx;
                double bot = s[y1 * sw + x0] * (1 - wx) + s[y1 * sw + x1] * wx;
                dst[row + x] = (byte)Math.Round(top * (1 - wy) + bot * wy);
            }
        });
        return new Image(dst, nw, nh);
    }

    /// Contrast boost: stretch the 1st..99th percentile to 0..255.
    public static void Stretch(byte[] g)
    {
        var hist = new int[256];
        foreach (var v in g) hist[v]++;
        long lowCut = g.Length / 100, highCut = g.Length - g.Length / 100;
        int lo = 0, hi = 255; long acc = 0;
        for (int i = 0; i < 256; i++) { acc += hist[i]; if (acc > lowCut) { lo = i; break; } }
        acc = 0;
        for (int i = 0; i < 256; i++) { acc += hist[i]; if (acc >= highCut) { hi = i; break; } }
        if (hi - lo < 16) return; // flat image: nothing to stretch
        var lut = new byte[256];
        for (int i = 0; i < 256; i++) lut[i] = (byte)Math.Clamp((i - lo) * 255 / (hi - lo), 0, 255);
        for (int i = 0; i < g.Length; i++) g[i] = lut[g[i]];
    }

    public static Image Invert(Image img)
    {
        var g = new byte[img.Gray.Length];
        for (int i = 0; i < g.Length; i++) g[i] = (byte)(255 - img.Gray[i]);
        return img with { Gray = g };
    }

    public static async Task<List<OcrRow>> RecognizeAsync(OcrEngine engine, Image img, bool fillGaps = true) =>
        (await RecognizeWithBoxesAsync(engine, img, fillGaps)).rows;

    public static async Task<(List<OcrRow> rows, List<Box> words)> RecognizeWithBoxesAsync(OcrEngine engine, Image img, bool fillGaps = true)
    {
        using var sb = SoftwareBitmap.CreateCopyFromBuffer(img.Gray.AsBuffer(), BitmapPixelFormat.Gray8, img.Width, img.Height);
        OcrResult res;
        try { res = await engine.RecognizeAsync(sb); }
        catch (ArgumentException)
        {
            // Some OCR builds only take BGRA8.
            using var bgra = SoftwareBitmap.Convert(sb, BitmapPixelFormat.Bgra8, BitmapAlphaMode.Premultiplied);
            res = await engine.RecognizeAsync(bgra);
        }
        var boxes = res.Lines.SelectMany(l => l.Words).Select(wd => new Box(wd.BoundingRect.X, wd.BoundingRect.Y, wd.BoundingRect.Width, wd.BoundingRect.Height)).ToList();
        var groups = Rows(res);
        var rows = new List<OcrRow>();
        foreach (var list in groups)
        {
            var hs = list.Select(t => t.h).OrderBy(v => v).ToList();
            var text = string.Join(" ", list.Select(t => t.text));
            if (fillGaps)
            {
                try { text += await TrailingInkAsync(engine, img, list, hs[hs.Count / 2]); } catch { }
            }
            rows.Add(new OcrRow(text, hs[hs.Count / 2]));
        }
        return (rows, boxes);
    }

    /// Windows OCR drops short, isolated tokens ("+1", "−4", "Weak") that sit after a wide gap, as in two-column cards
    /// or at a line's end. Look for ink to the right of a row's last word; if there is some, OCR a small strip made of
    /// the row's last word + a normal word gap + that ink, and append the words that land on the ink part.
    static async Task<string> TrailingInkAsync(OcrEngine engine, Image img, List<(string text, double x, double y, double w, double h)> row, double h)
    {
        double top = row.Min(t => t.y), bottom = row.Max(t => t.y + t.h);
        var last = row[^1];
        int y0 = (int)Math.Max(0, top - h * 0.15), y1 = (int)Math.Min(img.Height, bottom + h * 0.15);
        int start = (int)(last.x + last.w + h * 0.35);
        int limit = (int)Math.Min(img.Width, last.x + last.w + h * 25);
        if (start >= limit || y1 - y0 < 4) return "";
        // Background = median of the band; ink = clearly different.
        var sample = new List<byte>();
        for (int y = y0; y < y1; y += 3) for (int x = start; x < limit; x += 3) sample.Add(img.Gray[y * img.Width + x]);
        if (sample.Count == 0) return "";
        sample.Sort();
        int bg = sample[sample.Count / 2];
        bool Ink(int x)
        {
            int n = 0;
            for (int y = y0; y < y1; y++) if (Math.Abs(img.Gray[y * img.Width + x] - bg) > 90 && ++n >= 2) return true;
            return false;
        }
        int inkL = -1, inkR = -1, blank = 0;
        for (int x = start; x < limit; x++)
        {
            if (Ink(x)) { if (inkL < 0) inkL = x; inkR = x; blank = 0; }
            else if (inkL >= 0 && ++blank > h * 1.5) break;
        }
        if (inkL < 0 || inkR - inkL < h * 0.2) return "";
        // Busy photo texture rather than text: give up.
        int inkCols = 0;
        for (int x = inkL; x <= inkR; x++) if (Ink(x)) inkCols++;
        if (inkR - inkL > h * 12) return "";

        int m = (int)h, gap = (int)(h * 0.6);
        // Context: the row's last three words (a lone ":" or "B" isn't enough for the engine to see a text line).
        var ctxFirst = row[Math.Max(0, row.Count - 3)];
        int ctxL = (int)Math.Max(0, ctxFirst.x - 2), ctxW = (int)Math.Min(img.Width - ctxL, last.x + last.w - ctxFirst.x + 4);
        int inkW = inkR - inkL + 1;
        int W = m + ctxW + gap + inkW + m, H = (y1 - y0) + 2 * m;
        var g = new byte[W * H];
        Array.Fill(g, (byte)bg);
        for (int y = y0; y < y1; y++)
        {
            int dst = (y - y0 + m) * W;
            Array.Copy(img.Gray, y * img.Width + ctxL, g, dst + m, ctxW);
            Array.Copy(img.Gray, y * img.Width + inkL, g, dst + m + ctxW + gap, inkW);
        }
        using var sb = SoftwareBitmap.CreateCopyFromBuffer(g.AsBuffer(), BitmapPixelFormat.Gray8, W, H);
        var res = await engine.RecognizeAsync(sb);
        double inkStart = m + ctxW + gap * 0.5;
        var extra = res.Lines.SelectMany(l => l.Words)
            .Where(wd => wd.BoundingRect.X >= inkStart && wd.Text.Any(char.IsLetterOrDigit))
            .OrderBy(wd => wd.BoundingRect.X).Select(wd => wd.Text).Take(4).ToList();
        return extra.Count == 0 ? "" : " " + string.Join(" ", extra);
    }

    /// The sample photo inside a screenshot: the largest connected area of textured (non-flat) cells that no OCR word
    /// covers. Returned in OrigWidth × OrigHeight pixels; null when no area covers at least 8% of the image.
    public static (int x, int y, int w, int h)? PhotoRegion(Image img, List<Box> words)
    {
        int cell = Math.Max(8, Math.Min(img.Width, img.Height) / 60);
        int gw = img.Width / cell, gh = img.Height / cell;
        if (gw < 4 || gh < 4) return null;
        var textMask = new bool[gw, gh];
        foreach (var b in words)
        {
            double pad = b.H * 0.4;
            int x0 = Math.Max(0, (int)((b.X - pad) / cell)), x1 = Math.Min(gw - 1, (int)((b.X + b.W + pad) / cell));
            int y0 = Math.Max(0, (int)((b.Y - pad) / cell)), y1 = Math.Min(gh - 1, (int)((b.Y + b.H + pad) / cell));
            for (int x = x0; x <= x1; x++) for (int y = y0; y <= y1; y++) textMask[x, y] = true;
        }
        var photo = new bool[gw, gh];
        for (int gy = 0; gy < gh; gy++)
            for (int gx = 0; gx < gw; gx++)
            {
                if (textMask[gx, gy]) continue;
                long sum = 0, sq = 0; int n = 0;
                for (int y = gy * cell; y < (gy + 1) * cell; y += 2)
                    for (int x = gx * cell; x < (gx + 1) * cell; x += 2)
                    {
                        int v = img.Gray[y * img.Width + x];
                        sum += v; sq += v * v; n++;
                    }
                double mean = (double)sum / n, sd = Math.Sqrt(Math.Max(0, (double)sq / n - mean * mean));
                // Flat page background (white/black/solid UI colour) has almost no variation; photos do.
                photo[gx, gy] = sd > 6 || (mean > 25 && mean < 230);
            }
        // Largest 4-connected component.
        var seen = new bool[gw, gh];
        (int x0, int y0, int x1, int y1, int count) best = default;
        var stack = new Stack<(int, int)>();
        for (int sy = 0; sy < gh; sy++)
            for (int sx = 0; sx < gw; sx++)
            {
                if (!photo[sx, sy] || seen[sx, sy]) continue;
                int minX = sx, minY = sy, maxX = sx, maxY = sy, count = 0;
                stack.Push((sx, sy)); seen[sx, sy] = true;
                while (stack.Count > 0)
                {
                    var (x, y) = stack.Pop(); count++;
                    minX = Math.Min(minX, x); maxX = Math.Max(maxX, x); minY = Math.Min(minY, y); maxY = Math.Max(maxY, y);
                    foreach (var (nx, ny) in new[] { (x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1) })
                        if (nx >= 0 && ny >= 0 && nx < gw && ny < gh && photo[nx, ny] && !seen[nx, ny]) { seen[nx, ny] = true; stack.Push((nx, ny)); }
                }
                if (count > best.count) best = (minX, minY, maxX, maxY, count);
            }
        if (best.count < gw * gh * 0.08) return null;
        double f = (double)img.OrigWidth / img.Width;
        int rx = (int)(best.x0 * cell * f), ry = (int)(best.y0 * cell * f);
        int rw = Math.Min(img.OrigWidth - rx, (int)((best.x1 - best.x0 + 1) * cell * f));
        int rh = Math.Min(img.OrigHeight - ry, (int)((best.y1 - best.y0 + 1) * cell * f));
        return (rx, ry, rw, rh);
    }

    /// Group words into rows by vertical overlap (OcrLine order splits two-column cards), then left to right.
    static List<List<(string text, double x, double y, double w, double h)>> Rows(OcrResult res)
    {
        var words = new List<(string text, double x, double y, double w, double h)>();
        foreach (var line in res.Lines)
            foreach (var word in line.Words)
            {
                var r = word.BoundingRect;
                words.Add((word.Text, r.X, r.Y, r.Width, r.Height));
            }
        words.Sort((a, b) => (a.y + a.h / 2).CompareTo(b.y + b.h / 2));
        var rows = new List<(double top, double bottom, List<(string text, double x, double y, double w, double h)> words)>();
        foreach (var wd in words)
        {
            int best = -1; double bestOverlap = 0;
            for (int i = Math.Max(0, rows.Count - 6); i < rows.Count; i++)
            {
                var (top, bottom, _) = rows[i];
                double overlap = Math.Min(bottom, wd.y + wd.h) - Math.Max(top, wd.y);
                double minH = Math.Min(bottom - top, wd.h);
                if (minH <= 0) continue;
                double ratio = overlap / minH;
                if (ratio > 0.5 && ratio > bestOverlap) { best = i; bestOverlap = ratio; }
            }
            if (best < 0) rows.Add((wd.y, wd.y + wd.h, [wd]));
            else
            {
                var (top, bottom, list) = rows[best];
                list.Add(wd);
                // Keep the row's band anchored to its median word so one tall word doesn't swallow the next row.
                var hs = list.Select(t => t.h).OrderBy(v => v).ToList();
                var ys = list.Select(t => t.y + t.h / 2).OrderBy(v => v).ToList();
                double mh = hs[hs.Count / 2], my = ys[ys.Count / 2];
                rows[best] = (my - mh / 2, my + mh / 2, list);
            }
        }
        var result = new List<List<(string text, double x, double y, double w, double h)>>();
        foreach (var (_, _, list) in rows.OrderBy(r => r.top))
        {
            list.Sort((a, b) => a.x.CompareTo(b.x));
            result.Add(list);
        }
        return result;
    }
}
