using System.Runtime.InteropServices;
using System.Runtime.InteropServices.WindowsRuntime;
using Windows.Graphics.Imaging;
using Windows.Storage.Streams;

namespace XE5Studio.Import;

/// Renders recipe-card PNGs in code (GDI text into a DIB, PNG via WinRT BitmapEncoder; no packages) for the OCR
/// round-trip self-test and for manual curl tests (`--render-test-cards <folder>`).
public static class TestCard
{
    public sealed record Text(string Value, int X, int Y, int Size, bool Bold = false, string Font = "Segoe UI");

    /// The user's TikTok card: photo on the left, black all-caps condensed text on white.
    public static readonly string[] EddyLines =
    [
        "EDDY'S POINT & SHOOT",
        "FILM SIM : CLASSIC NEGATIVE",
        "GRAIN : STRONG, LARGE",
        "COLOUR CHROME : OFF",
        "COLOUR CHROME BLUE : WEAK",
        "WHITE BALANCE : AUTO R : 4 B : −4",
        "DYNAMIC RANGE : 200",
        "TONE CURVE : H +1 / S 0",
        "COLOUR : +3",
        "SHARPNESS : −4",
        "NOISE REDUCTION : −4",
        "CLARITY : 0",
        "I HAVE A TIFFEN BLACK PRO MIST 1/8 FILTER ON AT ALL TIMES",
        "IF YOU DONT HAVE ONE, SET CLARITY TO −3",
    ];

    public static Task<byte[]> EddyCardAsync()
    {
        string font = FontExists("Bahnschrift Condensed") ? "Bahnschrift Condensed" : "Arial Narrow";
        var texts = new List<Text>();
        int y = 60;
        for (int i = 0; i < EddyLines.Length; i++)
        {
            bool title = i == 0, note = i >= EddyLines.Length - 2;
            int size = title ? 46 : note ? 22 : 30;
            texts.Add(new Text(EddyLines[i], 520, y, size, title, font));
            y += title ? 76 : note ? 34 : 46;
        }
        return RenderAsync(1240, y + 50, texts, photo: (40, 40, 440, y - 30));
    }

    /// A Fuji X Weekly-style two-column card: labels in one column, values in another, title on top.
    public static Task<byte[]> FxwTwoColumnCardAsync()
    {
        (string label, string value)[] rows =
        [
            ("Film Simulation", "Nostalgic Neg."), ("Grain Effect", "Weak, Small"), ("Color Chrome Effect", "Strong"),
            ("Color Chrome FX Blue", "Weak"), ("White Balance", "5200K, +2 Red & -4 Blue"), ("Dynamic Range", "DR400"),
            ("Highlight", "-1.5"), ("Shadow", "+1"), ("Color", "+2"), ("Sharpness", "-2"), ("High ISO NR", "-4"),
            ("Clarity", "-3"), ("ISO", "Auto, up to ISO 6400"), ("Exposure Compensation", "+1/3 to +2/3"),
        ];
        var texts = new List<Text> { new("Golden Hour Slide", 60, 40, 44, true) };
        int y = 130;
        foreach (var (label, value) in rows)
        {
            texts.Add(new Text(label, 60, y, 24));
            texts.Add(new Text(value, 420, y, 24, true));
            y += 40;
        }
        return RenderAsync(900, y + 40, texts, photo: null);
    }

    /// White text on a dark background (TikTok-style overlay), to exercise the inverted OCR pass.
    public static Task<byte[]> DarkCardAsync()
    {
        string[] lines = ["Moody Night", "Film Simulation: Classic Chrome", "Grain: Strong, Small", "White Balance: Auto, +1 Red & -3 Blue",
            "Dynamic Range: DR200", "Highlight: +2", "Shadow: +3", "Color: -2", "Clarity: -4"];
        var texts = lines.Select((l, i) => new Text(l, 60, 40 + i * 52, i == 0 ? 40 : 28, i == 0)).ToList();
        return RenderAsync(900, 40 + lines.Length * 52 + 30, texts, photo: null, dark: true);
    }

    public static async Task<byte[]> RenderAsync(int width, int height, List<Text> texts, (int x, int y, int w, int h)? photo, bool dark = false)
    {
        var bmi = new BITMAPINFO { biSize = 40, biWidth = width, biHeight = -height, biPlanes = 1, biBitCount = 32 };
        IntPtr dc = CreateCompatibleDC(IntPtr.Zero);
        IntPtr bits;
        IntPtr dib = CreateDIBSection(dc, ref bmi, 0, out bits, IntPtr.Zero, 0);
        if (dib == IntPtr.Zero) { DeleteDC(dc); throw new InvalidOperationException("CreateDIBSection failed"); }
        IntPtr oldBmp = SelectObject(dc, dib);
        var pixels = new byte[width * height * 4];
        try
        {
            // White page, then a fake "photo" (smooth colour gradient with noise) so the OCR sees a real-looking card.
            var rnd = new Random(7);
            for (int yy = 0; yy < height; yy++)
                for (int xx = 0; xx < width; xx++)
                {
                    int p = (yy * width + xx) * 4;
                    byte b = dark ? (byte)28 : (byte)255, g = dark ? (byte)24 : (byte)255, r = dark ? (byte)22 : (byte)255;
                    if (photo is var (px, py, pw, ph) && xx >= px && xx < px + pw && yy >= py && yy < py + ph)
                    {
                        double fx = (xx - px) / (double)pw, fy = (yy - py) / (double)ph;
                        int n = rnd.Next(-18, 18);
                        r = (byte)Math.Clamp(200 - 120 * fy + n + 30 * Math.Sin(fx * 9), 0, 255);
                        g = (byte)Math.Clamp(150 - 60 * fy + n + 20 * Math.Cos(fy * 7), 0, 255);
                        b = (byte)Math.Clamp(90 + 100 * fy + n, 0, 255);
                    }
                    pixels[p] = b; pixels[p + 1] = g; pixels[p + 2] = r; pixels[p + 3] = 255;
                }
            Marshal.Copy(pixels, 0, bits, pixels.Length);

            SetBkMode(dc, 1); // TRANSPARENT
            SetTextColor(dc, dark ? 0xFFFFFFu : 0x000000u);
            foreach (var t in texts)
            {
                IntPtr font = CreateFontW(-t.Size, 0, 0, 0, t.Bold ? 700 : 400, 0, 0, 0, 1, 0, 0, 4 /* ANTIALIASED */, 0, t.Font);
                IntPtr oldFont = SelectObject(dc, font);
                TextOutW(dc, t.X, t.Y, t.Value, t.Value.Length);
                SelectObject(dc, oldFont);
                DeleteObject(font);
            }
            GdiFlush();
            Marshal.Copy(bits, pixels, 0, pixels.Length);
        }
        finally
        {
            SelectObject(dc, oldBmp);
            DeleteObject(dib);
            DeleteDC(dc);
        }
        for (int i = 3; i < pixels.Length; i += 4) pixels[i] = 255;

        using var ras = new InMemoryRandomAccessStream();
        var enc = await BitmapEncoder.CreateAsync(BitmapEncoder.PngEncoderId, ras);
        enc.SetPixelData(BitmapPixelFormat.Bgra8, BitmapAlphaMode.Ignore, (uint)width, (uint)height, 96, 96, pixels);
        await enc.FlushAsync();
        var outBytes = new byte[ras.Size];
        ras.Seek(0);
        await ras.ReadAsync(outBytes.AsBuffer(), (uint)outBytes.Length, InputStreamOptions.None);
        return outBytes;
    }

    static bool FontExists(string face)
    {
        IntPtr dc = CreateCompatibleDC(IntPtr.Zero);
        try
        {
            IntPtr font = CreateFontW(-20, 0, 0, 0, 400, 0, 0, 0, 1, 0, 0, 0, 0, face);
            IntPtr old = SelectObject(dc, font);
            var sb = new char[64];
            int n = GetTextFaceW(dc, sb.Length, sb);
            SelectObject(dc, old);
            DeleteObject(font);
            if (n <= 0) return false;
            int z = Array.IndexOf(sb, '\0');
            return string.Equals(new string(sb, 0, z >= 0 ? z : Math.Min(n, sb.Length)), face, StringComparison.OrdinalIgnoreCase);
        }
        finally { DeleteDC(dc); }
    }

    [StructLayout(LayoutKind.Sequential)]
    struct BITMAPINFO
    {
        public int biSize, biWidth, biHeight;
        public short biPlanes, biBitCount;
        public int biCompression, biSizeImage, biXPelsPerMeter, biYPelsPerMeter, biClrUsed, biClrImportant;
        public int bmiColors;
    }

    [DllImport("gdi32.dll")] static extern IntPtr CreateCompatibleDC(IntPtr hdc);
    [DllImport("gdi32.dll")] static extern bool DeleteDC(IntPtr hdc);
    [DllImport("gdi32.dll")] static extern IntPtr CreateDIBSection(IntPtr hdc, ref BITMAPINFO bmi, uint usage, out IntPtr bits, IntPtr section, uint offset);
    [DllImport("gdi32.dll")] static extern IntPtr SelectObject(IntPtr hdc, IntPtr obj);
    [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr obj);
    [DllImport("gdi32.dll")] static extern int SetBkMode(IntPtr hdc, int mode);
    [DllImport("gdi32.dll")] static extern uint SetTextColor(IntPtr hdc, uint color);
    [DllImport("gdi32.dll")] static extern bool GdiFlush();
    [DllImport("gdi32.dll", CharSet = CharSet.Unicode)] static extern bool TextOutW(IntPtr hdc, int x, int y, string s, int n);
    [DllImport("gdi32.dll", CharSet = CharSet.Unicode)] static extern int GetTextFaceW(IntPtr hdc, int n, [Out] char[] face);
    [DllImport("gdi32.dll", CharSet = CharSet.Unicode)]
    static extern IntPtr CreateFontW(int h, int w, int esc, int orient, int weight, uint italic, uint underline, uint strike,
        uint charset, uint outPrec, uint clipPrec, uint quality, uint pitch, string face);
}
