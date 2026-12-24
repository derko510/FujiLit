using XE5Studio.Codec;
using XE5Studio.Import;

namespace XE5Studio.Tests;

/// Screenshot import: the OCR-text parser on realistic fixtures, plus a rendered-card OCR round trip (Windows OCR).
public static partial class SelfTest
{
    // Each fixture is text the way Windows OCR returns it for that kind of screenshot.
    const string FxClean = """
        Kodak Portra 400 v2
        Film Simulation: Classic Chrome
        Grain Effect: Weak, Small
        Color Chrome Effect: Strong
        Color Chrome FX Blue: Off
        White Balance: 5200K, +2 Red & -4 Blue
        Dynamic Range: DR400
        Highlight: -1
        Shadow: -0.5
        Color: +2
        Sharpness: -2
        High ISO NR: -4
        Clarity: -2
        ISO: Auto, up to ISO 6400
        Exposure Compensation: +1/3 to +2/3 (typically)
        """;

    // TikTok overlay: no colons, odd line breaks, emoji, stylized dashes, Nostalgic Negative spelled out.
    const string FxTikTok = """
        ✨ golden hour recipe ✨
        Film Simulation
        Nostalgic Negative
        Grain Strong Large
        Color Chrome Strong
        FX Blue Weak
        White Balance Auto
        Red 2 Blue −4
        DR400
        Highlights −1
        Shadows +1
        Color +3
        Sharpness –2
        Noise Reduction —4
        Clarity −3
        @fujifilm.ootd #fujifilm #xe5
        """;

    // Abbreviated card: WB / CCE / CC FX Blue / DR / Tone Curve / NR, Reala Ace, kelvin with a comma.
    const string FxAbbrev = """
        REALA SUMMER
        Film Sim: Reala Ace
        WB 5,600 K R+3 B-5
        CCE Weak | CC FX Blue Strong
        DR200
        Tone Curve H-1 S+0.5
        Color 0 Sharp -1
        NR -4 Clarity +2
        Grain Off
        EV +1/3
        """;

    // OCR typos: l/1, O/0, '+' read as 't', 'VV' for W, semicolon, missing sign on shadow.
    const string FxTypos = """
        Wh1te Bal: Daylight, t3 Red & -5 Blue
        Fi1m Simulation: C1assic Neg
        Grain Effect: VVeak, Smal1
        Color Chrome Effect: 0ff
        Highlight: t1
        Shadow 2
        Color: -l
        Sharpness —2
        Noise Reduction: -4
        Clarity; -O
        Dynamic Range: DR4OO
        """;

    // Two recipes in one screenshot.
    const string FxMulti = """
        Recipe 1: Blue Hour
        Film Simulation: Eterna Bleach Bypass
        Grain Effect: Weak, Large
        White Balance: 3200K, +7 Red & -8 Blue
        Dynamic Range: DR200
        Highlight: -2
        Shadow: +1
        Color: -4
        Recipe 2: Silver Tones
        Film Simulation: Acros + R
        Grain Effect: Strong, Small
        Monochromatic Color: WC +2 MG -1
        White Balance: Auto, 0 Red & 0 Blue
        Dynamic Range: DR-Auto
        Highlight: +1
        Shadow: +2.5
        """;

    // A caption with no settings.
    const string FxNone = """
        Spent the weekend in the mountains
        with my X-E5. Shot everything on my
        favourite recipe, link in bio!
        1,204 likes
        """;

    static string EddyText => string.Join("\n", TestCard.EddyLines);

    static ParsedRecipe One(string text, string label)
    {
        var list = RecipeTextParser.Parse(text);
        Check(list.Count == 1 && list[0].Recipe != null, $"{label}: one recipe", $"{list.Count} entries, recipe {(list.Count > 0 && list[0].Recipe != null ? "ok" : "null")}");
        return list[0];
    }

    static void Import_ParsesOcrFixtures()
    {
        // ---- clean Fuji X Weekly block ----
        var p = One(FxClean, "fx clean");
        if (p.Recipe is Recipe a)
        {
            Eq("Kodak Portra 400 v2", p.Name, "fx clean name");
            Eq("Classic Chrome", a.FilmSim, "fx clean sim");
            Eq("Weak", a.GrainRoughness, "fx clean grain"); Eq("Small", a.GrainSize, "fx clean grain size");
            Eq("Strong", a.ColorChrome, "fx clean cce"); Eq("Off", a.ColorChromeFxBlue, "fx clean fxb");
            Eq("Kelvin", a.WbMode, "fx clean wb mode"); Eq(5200, a.Kelvin, "fx clean kelvin");
            Eq(2, a.WbRed, "fx clean red"); Eq(-4, a.WbBlue, "fx clean blue");
            Eq("DR400", a.DynamicRange, "fx clean dr");
            Eq(-1.0, a.Highlight, "fx clean h"); Eq(-0.5, a.Shadow, "fx clean s"); Eq(2.0, a.Color, "fx clean color");
            Eq(-2.0, a.Sharpness, "fx clean sharp"); Eq(-4, a.HighIsoNR, "fx clean nr"); Eq(-2.0, a.Clarity, "fx clean clarity");
            Check(a.Iso?.Contains("6400") == true, "fx clean iso merged", a.Iso);
            Check(a.ExposureCompensation?.StartsWith("+1/3") == true, "fx clean ev", a.ExposureCompensation);
            Check(p.LowConfidence.Count == 0, "fx clean all confident", string.Join(",", p.LowConfidence));
        }

        // ---- TikTok overlay ----
        p = One(FxTikTok, "tiktok");
        if (p.Recipe is Recipe t)
        {
            Eq("golden hour", p.Name, "tiktok name (recipe suffix dropped)");
            Eq("Nostalgic Neg.", t.FilmSim, "tiktok sim");
            Eq("Strong", t.GrainRoughness, "tiktok grain"); Eq("Large", t.GrainSize, "tiktok grain size");
            Eq("Strong", t.ColorChrome, "tiktok cce"); Eq("Weak", t.ColorChromeFxBlue, "tiktok fxb");
            Eq("Auto", t.WbMode, "tiktok wb"); Eq(2, t.WbRed, "tiktok red (label first)"); Eq(-4, t.WbBlue, "tiktok blue");
            Eq("DR400", t.DynamicRange, "tiktok dr");
            Eq(-1.0, t.Highlight, "tiktok h"); Eq(1.0, t.Shadow, "tiktok s"); Eq(3.0, t.Color, "tiktok color");
            Eq(-2.0, t.Sharpness, "tiktok sharp (en dash)"); Eq(-4, t.HighIsoNR, "tiktok nr (em dash)"); Eq(-3.0, t.Clarity, "tiktok clarity");
        }

        // ---- abbreviations ----
        p = One(FxAbbrev, "abbrev");
        if (p.Recipe is Recipe b)
        {
            Eq("Reala Summer", p.Name, "abbrev name title-cased");
            Eq("Reala Ace", b.FilmSim, "abbrev sim");
            Eq(5600, b.Kelvin, "abbrev kelvin 5,600 K"); Eq(3, b.WbRed, "abbrev R+3"); Eq(-5, b.WbBlue, "abbrev B-5");
            Eq("Weak", b.ColorChrome, "abbrev CCE"); Eq("Strong", b.ColorChromeFxBlue, "abbrev CC FX Blue");
            Eq("DR200", b.DynamicRange, "abbrev DR200");
            Eq(-1.0, b.Highlight, "abbrev tone curve H"); Eq(0.5, b.Shadow, "abbrev tone curve S");
            Eq(0.0, b.Color, "abbrev color"); Eq(-1.0, b.Sharpness, "abbrev sharp");
            Eq(-4, b.HighIsoNR, "abbrev NR"); Eq(2.0, b.Clarity, "abbrev clarity");
            Eq("Off", b.GrainRoughness, "abbrev grain off");
            Eq("+1/3", b.ExposureCompensation, "abbrev EV");
        }

        // ---- OCR typos ----
        p = One(FxTypos, "typos");
        if (p.Recipe is Recipe c)
        {
            Eq("Classic Neg.", c.FilmSim, "typos C1assic Neg");
            Eq("Daylight", c.WbMode, "typos Wh1te Bal"); Eq(3, c.WbRed, "typos t3 red"); Eq(-5, c.WbBlue, "typos blue");
            Eq("Weak", c.GrainRoughness, "typos VVeak"); Eq("Small", c.GrainSize, "typos Smal1");
            Eq("Off", c.ColorChrome, "typos 0ff");
            Eq(1.0, c.Highlight, "typos t1"); Eq(2.0, c.Shadow, "typos unsigned shadow");
            Eq(-1.0, c.Color, "typos -l"); Eq(-2.0, c.Sharpness, "typos em dash"); Eq(-4, c.HighIsoNR, "typos nr");
            Eq(0.0, c.Clarity, "typos -O"); Eq("DR400", c.DynamicRange, "typos DR4OO");
            Check(p.LowConfidence.Contains("shadow"), "typos: unsigned nonzero shadow flagged", string.Join(",", p.LowConfidence));
            Check(p.LowConfidence.Contains("highlight") && p.LowConfidence.Contains("color"), "typos: fixed-up values flagged", string.Join(",", p.LowConfidence));
        }

        // ---- two recipes ----
        var multi = RecipeTextParser.Parse(FxMulti);
        Check(multi.Count == 2 && multi.All(m => m.Recipe != null), "multi: two recipes", multi.Count.ToString());
        if (multi.Count == 2 && multi.All(m => m.Recipe != null))
        {
            Eq("Blue Hour", multi[0].Name, "multi name 1"); Eq("Silver Tones", multi[1].Name, "multi name 2");
            Eq("Eterna Bleach Bypass", multi[0].Recipe!.FilmSim, "multi sim 1"); Eq("Acros+R", multi[1].Recipe!.FilmSim, "multi sim 2 Acros + R");
            Eq(3200, multi[0].Recipe!.Kelvin, "multi kelvin"); Eq(7, multi[0].Recipe!.WbRed, "multi red"); Eq(-8, multi[0].Recipe!.WbBlue, "multi blue");
            Eq(-4.0, multi[0].Recipe!.Color, "multi color 1 (not from recipe 2)");
            Eq(2, multi[1].Recipe!.MonoWC, "multi WC"); Eq(-1, multi[1].Recipe!.MonoMG, "multi MG");
            Eq("DR-Auto", multi[1].Recipe!.DynamicRange, "multi DR-Auto"); Eq(2.5, multi[1].Recipe!.Shadow, "multi shadow 2.5");
            Eq(0, multi[1].Recipe!.WbRed, "multi zero red");
        }

        // ---- titles that contain label words / camera models ----
        p = One("Fujifilm X-H2 Recipe: Test\nFilm Simulation: Classic Chrome\nHighlight: -1\nShadow: -1\nColor: +2", "x-h2 title");
        if (p.Recipe is Recipe xh)
        {
            Eq("Test", p.Name, "x-h2 title name"); Eq(-1.0, xh.Highlight, "x-h2 title: H not read from model name");
            Eq(-1.0, xh.Shadow, "x-h2 shadow"); Eq(2.0, xh.Color, "x-h2 color");
        }
        p = One("Kodak Color Plus 200\nFilm Simulation: Classic Neg.\nColor: +2\nHighlight: 0\nShadow: -1", "color-plus title");
        if (p.Recipe is Recipe kc)
        {
            Eq("Kodak Color Plus 200", p.Name, "color-plus name"); Eq(2.0, kc.Color, "color-plus: color not from title");
        }

        // ---- no recipe ----
        var none = RecipeTextParser.Parse(FxNone);
        Check(none.Count == 1 && none[0].Recipe == null, "no recipe -> recipe null");

        // ---- the user's TikTok card (Eddy's Point & Shoot) ----
        CheckEddy(RecipeTextParser.Parse(EddyText), "eddy text");

        // ---- unit bits ----
        Eq("Eterna Bleach Bypass", RecipeTextParser.FilmSim("ETERNA BLEACH BYPASS").name, "sim eterna bb");
        Eq("Acros+R", RecipeTextParser.FilmSim("Acros+R").name, "sim Acros+R");
        Eq("Acros", RecipeTextParser.FilmSim("Acros recipe").name, "sim Acros (not +R)");
        Eq("Classic Neg.", RecipeTextParser.FilmSim("Classic Negative").name, "sim Classic Negative");
        Eq("Classic Chrome", RecipeTextParser.FilmSim("Clasic Chrom").name, "sim fuzzy Clasic Chrom");
        var clamp = RecipeTextParser.Parse("Film Simulation: Provia\nHighlight: +6\nColor: -7\nWhite Balance: 12000K");
        if (clamp[0].Recipe is Recipe cl)
        {
            Eq(4.0, cl.Highlight, "clamp highlight"); Eq(-4.0, cl.Color, "clamp color"); Eq(10000, cl.Kelvin, "clamp kelvin");
            Check(clamp[0].LowConfidence.Contains("highlight") && clamp[0].LowConfidence.Contains("kelvin"), "clamped values flagged");
        }
        else Check(false, "clamp fixture parsed");
    }

    static void CheckEddy(List<ParsedRecipe> list, string label)
    {
        Check(list.Count == 1 && list[0].Recipe != null, $"{label}: one recipe", list.Count + " entries");
        if (list.Count == 0 || list[0].Recipe is not Recipe e) return;
        // OCR may drop the apostrophe in a condensed font; the text fixture must keep it.
        if (label.StartsWith("ocr")) Eq("Eddys Point & Shoot", list[0].Name?.Replace("'", ""), $"{label} name");
        else Eq("Eddy's Point & Shoot", list[0].Name, $"{label} name");
        Eq("Classic Neg.", e.FilmSim, $"{label} sim");
        Eq("Strong", e.GrainRoughness, $"{label} grain"); Eq("Large", e.GrainSize, $"{label} grain size");
        Eq("Off", e.ColorChrome, $"{label} cce"); Eq("Weak", e.ColorChromeFxBlue, $"{label} colour chrome blue");
        Eq("Auto", e.WbMode, $"{label} wb"); Eq(4, e.WbRed, $"{label} R : 4");
        // Windows OCR drops the "−4" after "B :" on the rendered card (Bahnschrift Condensed) at every scale tried; the
        // parser must then flag wbBlue for the user to check instead of guessing.
        if (label.StartsWith("ocr") && e.WbBlue == null)
            Check(list[0].LowConfidence.Contains("wbBlue"), $"{label} missing B value flagged", string.Join(",", list[0].LowConfidence));
        else Eq(-4, e.WbBlue, $"{label} B : -4");
        Eq("DR200", e.DynamicRange, $"{label} DR 200");
        Eq(1.0, e.Highlight, $"{label} H +1"); Eq(0.0, e.Shadow, $"{label} S 0");
        Eq(3.0, e.Color, $"{label} colour"); Eq(-4.0, e.Sharpness, $"{label} sharpness");
        Eq(-4, e.HighIsoNR, $"{label} nr"); Eq(0.0, e.Clarity, $"{label} clarity (first one, not the note's -3)");
        var notes = e.Notes ?? "";
        Check(notes.Contains("tiffen black pro mist", StringComparison.OrdinalIgnoreCase)
              && notes.Contains("set clarity to -3", StringComparison.OrdinalIgnoreCase), $"{label} notes", notes);
    }

    static async Task Import_OcrRoundTrip()
    {
        var engines = ImageOcr.Engines();
        if (engines.Count == 0) { Console.WriteLine("SKIP  OCR round trip (no Windows OCR language installed)"); return; }

        var eddy = await TestCard.EddyCardAsync();
        var res = await ImportService.ImportAsync([("eddy-card.png", eddy)]);
        Check(res.Errors.Count == 0, "ocr eddy: no errors", string.Join("; ", res.Errors.Select(x => x.Message)));
        var parsed = res.Recipes.Select(r =>
        {
            var pr = new ParsedRecipe { Recipe = r.Recipe, Name = r.Name };
            pr.LowConfidence.AddRange(r.LowConfidence);
            return pr;
        }).ToList();
        CheckEddy(parsed, "ocr eddy");
        var region = res.Recipes.FirstOrDefault()?.PhotoRegion;
        // The card's photo is at x 40..480 of 1240 px.
        Check(region != null && region.X < 120 && region.X + region.W > 380 && region.X + region.W < 560, "ocr eddy photo region",
            region == null ? "null" : $"{region.X},{region.Y} {region.W}x{region.H}");
        if (res.Recipes.FirstOrDefault() is { } er && er.Recipe == null) Console.WriteLine("      raw OCR text:\n" + er.RawText);

        var fxw = await TestCard.FxwTwoColumnCardAsync();
        var res2 = await ImportService.ImportAsync([("fxw.png", fxw)]);
        var f = res2.Recipes.FirstOrDefault();
        Check(f?.Recipe != null, "ocr two-column: parsed");
        if (f?.Recipe is Recipe r)
        {
            Eq("Golden Hour Slide", f.Name, "ocr two-column name");
            Eq("Nostalgic Neg.", r.FilmSim, "ocr two-column sim");
            Eq(5200, r.Kelvin, "ocr two-column kelvin"); Eq(2, r.WbRed, "ocr two-column red"); Eq(-4, r.WbBlue, "ocr two-column blue");
            Eq(-1.5, r.Highlight, "ocr two-column h"); Eq(1.0, r.Shadow, "ocr two-column s"); Eq(-4, r.HighIsoNR, "ocr two-column nr");
            Eq("DR400", r.DynamicRange, "ocr two-column dr"); Eq(-3.0, r.Clarity, "ocr two-column clarity");
        }
        else if (f != null) Console.WriteLine("      raw OCR text:\n" + f.RawText);

        var dark = await ImportService.ImportAsync([("dark.png", await TestCard.DarkCardAsync())]);
        var d = dark.Recipes.FirstOrDefault();
        Check(d?.Recipe is { FilmSim: "Classic Chrome", WbRed: 1, WbBlue: -3, DynamicRange: "DR200", Highlight: 2.0, Clarity: -4.0 }
              && d.Name == "Moody Night", "ocr white-on-dark card", d?.RawText);

        var bad = await ImportService.ImportAsync([("junk.png", new byte[] { 1, 2, 3, 4 }), ("big.png", null)]);
        Check(bad.Errors.Count == 2 && bad.Recipes.Count == 0 && bad.Errors[0].ImageIndex == 0 && bad.Errors[1].ImageIndex == 1,
            "undecodable / oversize images reported per image");
    }
}
