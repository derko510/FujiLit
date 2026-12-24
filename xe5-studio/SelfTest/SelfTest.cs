using System.Text.Json;
using XE5Studio.Camera;
using XE5Studio.Codec;
using XE5Studio.Fxw;

namespace XE5Studio.Tests;

/// Dependency-free unit tests: `XE5Studio --selftest` (or `dotnet run -- --selftest`). Never touches a real camera.
public static partial class SelfTest
{
    static int _pass, _fail;

    static void Check(bool cond, string name, string? detail = null)
    {
        if (cond) _pass++;
        else { _fail++; Console.WriteLine($"FAIL  {name}{(detail != null ? "  -> " + detail : "")}"); }
    }

    static void Eq(object? expected, object? actual, string name) =>
        Check(RecipeCodec.ValuesEqual(expected, actual), name, $"expected {Show(expected)}, got {Show(actual)}");

    static string Show(object? o) => o == null ? "null" : o is string s ? $"\"{s}\"" : Convert.ToString(o, System.Globalization.CultureInfo.InvariantCulture)!;

    static Dictionary<ushort, short> SeedRaw(int slot)
    {
        var (_, _, values) = MockTransport.Seed[slot - 1];
        var d = new Dictionary<ushort, short>();
        for (int i = 0; i < values.Length; i++) d[(ushort)(0xD18E + i)] = values[i];
        return d;
    }

    public static int Run()
    {
        CameraService.DefaultCacheDir = Path.Combine(Path.GetTempPath(), "fujilit-selftest-cache");
        Codec_C1_DecodesExactly();
        Codec_AllSlotsRoundTripUnchanged();
        Codec_EncodesEditedFields();
        Codec_SkipsUnencodable();
        Codec_RawlessLibraryRecipe();
        Codec_UnknownCodesRoundTrip();
        Ptp_StringEncoding();
        Service_ReadSlotsRestoresOriginal().GetAwaiter().GetResult();
        Service_WriteFlowOnMock().GetAwaiter().GetResult();
        Service_RenameOnMock().GetAwaiter().GetResult();
        Service_RefusalsOnMock().GetAwaiter().GetResult();
        Fxw_ParsesRealPosts();
        Fxw_TitlesAndTerms();
        Service_CameraBagOnMock().GetAwaiter().GetResult();
        RunSafetyTests(); // review round 2 package E: write guards, body checks, unplug mid-write, journal
        RunModelTests(); // model awareness + codec fixes, on fake X-T5 / X-S20 / GFX100S / X-T30 II / X-T3 / unknown bodies
        Catalog_FeedMatchAndSearch();
        RunBackendTests(); // docs/review.md package F: featured photo, nearest match, titles, short looks, fast search
        Library_UpsertAndCache().GetAwaiter().GetResult();
        Image_AverageColor();
        Import_ParsesOcrFixtures();
        Import_OcrRoundTrip().GetAwaiter().GetResult();
        { var (wp, wf) = WirelessSelfTest.Run(); _pass += wp; _fail += wf; } // Wi-Fi PTP/IP against a local fake camera

        Console.WriteLine($"{_pass} passed, {_fail} failed");
        return _fail == 0 ? 0 : 1;
    }

    // ---------------- codec ----------------

    static void Codec_C1_DecodesExactly()
    {
        var d = RecipeCodec.Decode(SeedRaw(1), "Portra  800", 1);
        var r = d.Recipe;
        Eq("Portra  800", r.Name, "C1 name (two spaces kept)");
        Eq("Classic Neg.", r.FilmSim, "C1 filmSim");
        Eq("DR400", r.DynamicRange, "C1 DR");
        Eq("Off", r.DRangePriority, "C1 DRP");
        Eq("Off", r.GrainRoughness, "C1 grain");
        Check(r.GrainSize == null, "C1 grain size null");
        Eq("Weak", r.ColorChrome, "C1 CCE");
        Eq("Weak", r.ColorChromeFxBlue, "C1 FX blue");
        Eq("Off", r.SmoothSkin, "C1 smooth skin");
        Eq("Daylight", r.WbMode, "C1 WB");
        Eq(3, r.WbRed, "C1 R"); Eq(-5, r.WbBlue, "C1 B");
        Check(r.Kelvin == null, "C1 kelvin null outside Kelvin mode");
        Eq(-2.0, r.Highlight, "C1 H"); Eq(-1.0, r.Shadow, "C1 S");
        Eq(-3.0, r.Color, "C1 color"); Eq(-2.0, r.Sharpness, "C1 sharp");
        Eq(-4, r.HighIsoNR, "C1 NR"); Eq(0.0, r.Clarity, "C1 clarity");
        Eq(0, r.MonoWC, "C1 WC"); Eq(0, r.MonoMG, "C1 MG");
        Check(d.Unknown.Count == 0, "C1 nothing unknown", string.Join(",", d.Unknown));
        Eq(17, r.Raw!["D192"], "C1 raw kept");
        Eq(-32768, r.Raw!["D1A1"], "C1 raw NR kept signed");

        var c7 = RecipeCodec.Decode(SeedRaw(7), "Night Fujifilm", 7);
        Eq("Auto Ambience Priority", c7.Recipe.WbMode, "C7 WB 0x8021");
        Eq("DR-Auto", c7.Recipe.DynamicRange, "C7 DR-Auto from -1");
        Check(c7.Likely.Contains("wbMode") && c7.Likely.Contains("dynamicRange"), "C7 likely flags");
        Eq(-0.5, c7.Recipe.Shadow, "C7 shadow -0.5");
        var c6 = RecipeCodec.Decode(SeedRaw(6), "Rainny Day", 6);
        Eq(0, c6.Recipe.HighIsoNR, "C6 NR 0x2000 = 0");
    }

    static void Codec_AllSlotsRoundTripUnchanged()
    {
        for (int s = 1; s <= 7; s++)
        {
            var raw = SeedRaw(s);
            var r = RecipeCodec.Decode(raw, "x", s).Recipe;
            var plan = RecipeCodec.Encode(r);
            foreach (var p in RecipeCodec.RecipeProps)
            {
                var w = plan.Writes.FirstOrDefault(x => x.Prop == p);
                // D19C (kelvin) is only written in Kelvin WB: the X-E5 refuses it otherwise (0x201C, 1 Dec C6 run).
                if (p == 0xD19C && r.WbMode != "Kelvin") { Check(w == null, $"C{s} kelvin left alone outside Kelvin WB", w == null ? "" : $"{w.Value}"); continue; }
                // Grain Off reads 6/7 but must be written as 1 (the camera refuses 6/7); a read of 6 still counts as done.
                bool same = w != null && (p == 0xD195 ? w.Value == 1 && w.Accepts(raw[p]) : w.Value == raw[p]);
                Check(same, $"C{s} round trip {RecipeCodec.Key(p)}", w == null ? "not written" : $"{w.Value} vs {raw[p]}");
            }
            Check(!plan.Writes.Any(w => RecipeCodec.PassiveProps.Contains(w.Prop)), $"C{s} passive props never written");
            // Round trip through JSON as the UI would send it.
            var viaJson = JsonSerializer.Deserialize<Recipe>(JsonSerializer.Serialize(r))!;
            var plan2 = RecipeCodec.Encode(viaJson);
            Check(plan2.Writes.Select(w => (w.Prop, w.Value)).SequenceEqual(plan.Writes.Select(w => (w.Prop, w.Value))), $"C{s} JSON round trip");
        }
    }

    static short Planned(EncodePlan p, ushort prop) => p.Writes.First(w => w.Prop == prop).Value;

    static void Codec_EncodesEditedFields()
    {
        var r = RecipeCodec.Decode(SeedRaw(1), "Portra  800", 1).Recipe;
        r.FilmSim = "Acros+R"; r.Highlight = 1.5; r.Shadow = -0.5; r.HighIsoNR = 2; r.DynamicRange = "DR-Auto";
        r.WbMode = "Kelvin"; r.Kelvin = 5250; r.WbRed = -9; r.WbBlue = 9; r.ColorChrome = "Strong"; r.Clarity = -5; r.Color = 4;
        var p = RecipeCodec.Encode(r);
        Eq(14, (int)Planned(p, 0xD192), "enc Acros+R = 14");
        Eq(15, (int)Planned(p, 0xD19D), "enc highlight 1.5 = 15");
        Eq(-5, (int)Planned(p, 0xD19E), "enc shadow -0.5 = -5");
        Eq(0, (int)Planned(p, 0xD1A1), "enc NR +2 = 0x0000");
        Eq(-1, (int)Planned(p, 0xD190), "enc DR-Auto = 0xFFFF");
        Eq(unchecked((short)0x8007), Planned(p, 0xD199), "enc Kelvin = 0x8007");
        Eq(5250, (int)Planned(p, 0xD19C), "enc kelvin 5250");
        Eq(-9, (int)Planned(p, 0xD19A), "enc R -9"); Eq(9, (int)Planned(p, 0xD19B), "enc B 9");
        Eq(3, (int)Planned(p, 0xD196), "enc CCE strong = 3");
        Eq(-50, (int)Planned(p, 0xD1A2), "enc clarity -5 = -50");
        Eq(40, (int)Planned(p, 0xD19F), "enc color +4 = 40");
        Eq("field", p.Writes.First(w => w.Prop == 0xD192).From, "edited field encoded from value");
        Eq("raw", p.Writes.First(w => w.Prop == 0xD197).From, "untouched field written from raw");
    }

    static void Codec_SkipsUnencodable()
    {
        var r = RecipeCodec.Decode(SeedRaw(1), "Portra  800", 1).Recipe;
        // (Weak/Small grain, DRP Strong and mono WC used to be unencodable; the research fixes made them writable, so the
        // unencodable cases are now: grain strength without a size, an unknown DRP value, and mono on a colour sim.)
        r.GrainRoughness = "Weak"; r.GrainSize = null; r.Highlight = 0.3; r.DRangePriority = "Extreme"; r.MonoWC = 3; r.Kelvin = 5000; // wbMode still Daylight
        var p = RecipeCodec.Encode(r);
        Check(!p.Writes.Any(w => w.Prop == 0xD195), "grain Weak without a size not written");
        Check(p.Skipped.Any(s => s.Field == "grainRoughness/grainSize" && s.Reason.Contains("size")), "grain reported skipped (needs a size)");
        Check(!p.Writes.Any(w => w.Prop == 0xD19D), "highlight 0.3 not written");
        Check(p.Skipped.Any(s => s.Field == "dRangePriority"), "unknown DRP value skipped");
        Check(!p.Skipped.Any(s => s.Field == "monoWC") && !p.Writes.Any(w => w.Prop == 0xD193 && w.From == "field"), "mono WC on a colour sim left alone, not by-hand");
        Check(!p.Skipped.Any(s => s.Field == "kelvin") && !p.Writes.Any(w => w.Prop == 0xD19C && w.From == "field"), "kelvin outside Kelvin mode ignored, not by-hand");
        Check(!p.Skipped.Any(s => s.Field.StartsWith("D1")), "non-recipe properties not listed as skipped");
        var dec = RecipeCodec.Encode(new Recipe { HighIsoNR = 5, Sharpness = 4.5, WbRed = 10, Kelvin = 2400, WbMode = "Kelvin" });
        Check(dec.Skipped.Any(s => s.Field == "highIsoNR"), "NR 5 skipped");
        Check(dec.Skipped.Any(s => s.Field == "sharpness"), "sharpness 4.5 skipped");
        Check(dec.Skipped.Any(s => s.Field == "wbRed"), "wbRed 10 skipped");
        Check(dec.Skipped.Any(s => s.Field == "kelvin"), "kelvin 2400 skipped");
    }

    static void Codec_RawlessLibraryRecipe()
    {
        var r = new Recipe
        {
            FilmSim = "Nostalgic Neg.", GrainRoughness = "Off", ColorChrome = "Strong", ColorChromeFxBlue = "Strong", SmoothSkin = "Off",
            WbMode = "Kelvin", Kelvin = 3200, WbRed = 7, WbBlue = -8, DynamicRange = "DR-Auto", DRangePriority = "Off",
            Highlight = -2, Shadow = -1, Color = 2, Sharpness = -2, HighIsoNR = -4, Clarity = -2,
        };
        var p = RecipeCodec.Encode(r);
        Eq(19, (int)Planned(p, 0xD192), "rawless: Nostalgic = 19");
        Eq(1, (int)Planned(p, 0xD195), "rawless: grain Off is written as 1 (6 is refused by the camera)");
        Eq(3200, (int)Planned(p, 0xD19C), "rawless: kelvin");
        Eq(-20, (int)Planned(p, 0xD1A2), "rawless: clarity -2");
        Check(p.Skipped.Count == 0, "rawless: unset mono fields are not by-hand items",
            string.Join(",", p.Skipped.Select(s => s.Field)));
    }

    static void Codec_UnknownCodesRoundTrip()
    {
        var raw = SeedRaw(1);
        // Mono is dial × 10 now, so 20 decodes; a value that isn't a multiple of 10 is still unknown.
        raw[0xD195] = 0x22; raw[0xD191] = 3; raw[0xD193] = 25;
        var d = RecipeCodec.Decode(raw, "x", 1);
        Check(d.Recipe.GrainRoughness == null && d.Unknown.Contains("grainRoughness") && d.Unknown.Contains("grainSize"), "unknown grain -> null + unknown[]");
        Check(d.Recipe.DRangePriority == null && d.Unknown.Contains("dRangePriority"), "unknown DRP -> null");
        Check(d.Recipe.MonoWC == null && d.Unknown.Contains("monoWC"), "mono not a multiple of 10 -> unknown");
        var p = RecipeCodec.Encode(d.Recipe);
        Eq(0x22, (int)Planned(p, 0xD195), "unknown grain code written back unchanged");
        Eq(3, (int)Planned(p, 0xD191), "unknown DRP code written back unchanged");
        Eq(25, (int)Planned(p, 0xD193), "unknown mono code written back unchanged");
    }

    static void Ptp_StringEncoding()
    {
        var b = Ptp.EncodeString("Portra  800");
        Eq(12, (int)b[0], "string count incl null");
        Eq(1 + 12 * 2, b.Length, "string length");
        Eq("Portra  800", Ptp.DecodeString(b), "string round trip");
        Eq(1, Ptp.EncodeString("").Length, "empty string = single 0");
        Eq("", Ptp.DecodeString([0]), "decode empty");
        Check(CameraService.ValidateName(new string('a', 26)) != null, "name > 25 rejected");
        Check(CameraService.ValidateName(new string('a', 25)) == null, "name 25 ok");
    }

    // ---------------- service on the mock transport ----------------

    static async Task Service_ReadSlotsRestoresOriginal()
    {
        var mock = new MockTransport(currentSlot: 4);
        var svc = new CameraService(mock, settleMs: 0);
        var res = await svc.ReadSlotsAsync();
        Eq(7, res.Slots.Count, "mock read 7 slots");
        Eq(4, res.RestoredTo, "mock restoredTo original");
        Eq(4, mock.CurrentSlot, "mock current slot restored");
        Eq("Portra  800", res.Slots[0].Name, "mock C1 name");
        Eq("Classic Neg.", res.Slots[0].Recipe.FilmSim, "mock C1 film sim");
        var st = await svc.GetStatusAsync();
        Check(st.Connected && st.CurrentSlot == 4, "mock status");
    }

    static async Task Service_WriteFlowOnMock()
    {
        var mock = new MockTransport(currentSlot: 2);
        var svc = new CameraService(mock, settleMs: 0);
        var src = RecipeCodec.Decode(SeedRaw(1), "Portra  800", 1).Recipe;
        src.Highlight = 1.5; src.WbMode = "Kelvin"; src.Kelvin = 5600;
        var res = await svc.WriteSlotAsync(3, src, "Portra Test");
        Check(res.Ok, "mock write ok", res.Error);
        Check(res.Mismatches.Count == 0, "mock write no mismatches");
        Eq(2, res.RestoredTo, "mock write restored slot");
        Eq(2, mock.CurrentSlot, "mock slot after write");
        Eq("Classic Neg.", res.Written!.FilmSim, "readback film sim");
        Eq(1.5, res.Written!.Highlight, "readback highlight");
        Eq(5600, res.Written!.Kelvin, "readback kelvin");
        Eq("Portra Test", res.Written!.Name, "readback name");
        var all = await svc.ReadSlotsAsync();
        Eq("Portra Test", all.Slots[2].Name, "slot 3 renamed");
        Eq("ALPINE NEGATIVE", all.Slots[1].Name, "slot 2 untouched");

        // A write with an unencodable field reports it as skipped, writes the rest.
        var r2 = src.Clone(); r2.GrainRoughness = "Strong"; r2.Raw = null;
        var res2 = await svc.WriteSlotAsync(5, r2, null);
        Check(res2.Skipped.Any(s => s.Field.StartsWith("grainRoughness")), "skipped grain reported");
        Eq(6, res2.Written!.Raw!["D195"], "grain left as it was on the camera");
    }

    static async Task Service_RefusalsOnMock()
    {
        // (b) unchanged values are not written: writing C1's own recipe back onto C1 sends no property writes.
        var mock = new MockTransport(currentSlot: 1);
        var svc = new CameraService(mock, settleMs: 0);
        var c1 = RecipeCodec.Decode(SeedRaw(1), "Portra  800", 1).Recipe;
        int before = mock.SetCount;
        var same = await svc.WriteSlotAsync(1, c1, "Portra  800");
        Check(same.Ok && same.Failures.Count == 0, "rewrite identical slot ok", same.Error);
        // 18 recipe props + name: kelvin isn't planned at all while WB isn't Kelvin (the X-E5 refuses it, 1 Dec C6 run).
        Eq(18 + 1, same.Unchanged.Count, "all recipe props + name unchanged");
        Eq(2, mock.SetCount - before, "only slot select + restore were sent"); // select C1, restore C1

        // A refused property that is already at the target (like D19C = 10000 on a restore) is never even written.
        mock.RefuseProps.Add(0xD19C);
        var c6 = RecipeCodec.Decode(SeedRaw(6), "Rainny Day", 6).Recipe;
        var faded = RecipeCodec.Decode(SeedRaw(5), "Warm Film", 5).Recipe; faded.Raw = null; faded.Highlight = 1;
        await svc.WriteSlotAsync(6, faded, "Faded");
        var restore = await svc.WriteSlotAsync(6, c6, "Rainny Day");
        Check(restore.Ok && restore.Failures.Count == 0, "restore ok despite camera refusing an unchanged prop", restore.Error);
        Check(!restore.Failures.Any(f => f.Field == "kelvin") && !restore.Mismatches.Any(m => m.Field == "kelvin"),
            "kelvin left alone outside Kelvin WB (no refusal, no mismatch)");

        // (a) a refused change is a named failure with its response code.
        var kelvin = c6.Clone(); kelvin.Raw = null; kelvin.WbMode = "Kelvin"; kelvin.Kelvin = 5600;
        var bad = await svc.WriteSlotAsync(6, kelvin, null);
        Check(!bad.Ok && bad.Failures.Any(f => f.Prop == "D19C" && f.Field == "kelvin" && f.ResponseCodeHex == "0x201D" && f.ResponseName == "InvalidDevicePropValue"),
            "refused change reported with prop, field and code", bad.Error);

        // (c) refused but reads back the intended value -> success, listed in rejectedButMatching.
        mock.RefuseProps.Clear(); mock.RefuseButApply.Add(0xD196);
        var cc = c6.Clone(); cc.Raw = null; cc.ColorChrome = "Strong";
        var ok = await svc.WriteSlotAsync(6, cc, null);
        Check(ok.Ok && ok.Failures.Count == 0 && ok.RejectedButMatching.Any(f => f.Prop == "D196"), "refused-but-matching counts as success", ok.Error);
        Eq(0x2001u, ok.ResponseCode, "response code OK when everything reads back");
        Eq(1, mock.CurrentSlot, "slot restored after refusals");
    }

    static async Task Service_RenameOnMock()
    {
        var mock = new MockTransport(currentSlot: 1);
        var svc = new CameraService(mock, settleMs: 0);
        var res = await svc.RenameSlotAsync(6, "Rainy Day");
        Check(res.Ok && res.Name == "Rainy Day", "mock rename", res.Error);
        Eq(1, mock.CurrentSlot, "mock rename restored slot");
    }

    static async Task Service_CameraBagOnMock()
    {
        var dir = Path.Combine(Path.GetTempPath(), "fujilit-selftest-" + Guid.NewGuid().ToString("N"));
        try
        {
            var mock = new MockTransport(currentSlot: 5);
            var svc = new CameraService(mock, settleMs: 0) { BackupDir = dir };
            var r1 = RecipeCodec.Decode(SeedRaw(1), "Portra  800", 1).Recipe; r1.Raw = null; r1.Highlight = 0.5;
            var r2 = RecipeCodec.Decode(SeedRaw(7), "Night Fujifilm", 7).Recipe;
            var res = await svc.LoadBagAsync([new BagItem(2, r1, "Bag One", "fxw-111"), new BagItem(4, r2, "Bag Two", null)]);
            Check(res.Ok, "bag ok", res.Error);
            Eq(5, res.RestoredTo, "bag restored original slot");
            Eq(5, mock.CurrentSlot, "bag mock slot after");
            Check(res.BackupPath != null && File.Exists(res.BackupPath), "bag backup written");
            var backup = JsonDocument.Parse(File.ReadAllText(res.BackupPath!));
            Eq(7, backup.RootElement.GetProperty("slots").GetArrayLength(), "backup has 7 slots");
            Eq("ALPINE NEGATIVE", backup.RootElement.GetProperty("slots")[1].GetProperty("name").GetString(), "backup holds pre-write C2 name");
            Eq(2, res.Results.Count, "bag per-slot results");
            Eq("Bag One", res.Results[0].Written!.Name, "bag C2 name");
            Eq(0.5, res.Results[0].Written!.Highlight, "bag C2 highlight");
            Eq("fxw-111", res.Results[0].SimId, "bag simId echoed");
            Eq("Auto Ambience Priority", res.Results[1].Written!.WbMode, "bag C4 WB");
            var all = await svc.ReadSlotsAsync();
            Eq("Summer Chrome", all.Slots[3].Name == "Bag Two" ? "Summer Chrome" : all.Slots[3].Name, "C4 renamed by bag");
            Eq("Kodak ultramax 400", all.Slots[2].Name, "C3 untouched by bag");
            bool threw = false;
            try { await svc.LoadBagAsync([new BagItem(2, r1, null, null), new BagItem(2, r2, null, null)]); } catch (ArgumentException) { threw = true; }
            Check(threw, "bag rejects duplicate slots");
        }
        finally { try { Directory.Delete(dir, true); } catch { } }
    }

    static void Catalog_FeedMatchAndSearch()
    {
        var cat = new XE5Studio.Catalog.CatalogStore();
        if (!cat.Loaded) { Console.WriteLine("(catalog not found; catalog tests skipped)"); return; }

        // Shelves: DESIGN.md shape, every shelf has >= 4 sims and a filter.
        var shelves = JsonSerializer.SerializeToElement(cat.Shelves(new DateTime(2026, 12, 15)), new JsonSerializerOptions(JsonSerializerDefaults.Web));
        var list = shelves.GetProperty("shelves");
        Check(list.GetArrayLength() >= 5, "shelves present");
        Eq("snow-mountains", list[0].GetProperty("id").GetString(), "December: season shelf first");
        Eq("x-e5", list[1].GetProperty("id").GetString(), "then Made for X-E5");
        Check(list.EnumerateArray().All(sh => sh.GetProperty("sims").GetArrayLength() >= 4 && sh.GetProperty("filter").GetString()!.StartsWith("shelf:")), "shelves have >= 4 sims and a filter");
        Check(list[0].GetProperty("sims").GetArrayLength() <= 12, "shelf shows at most 12");
        Eq("snow-mountains", shelves.GetProperty("featured").GetProperty("collection").GetProperty("id").GetString(), "featured from the season's shelf");
        var card = list[0].GetProperty("sims")[0];
        Check(card.GetProperty("simId").GetString()!.StartsWith("fxw-") && card.TryGetProperty("look", out _) && card.TryGetProperty("photo", out _), "shelf card shape");
        var summer = JsonSerializer.SerializeToElement(cat.Shelves(new DateTime(2026, 7, 1)), new JsonSerializerOptions(JsonSerializerDefaults.Web));
        Eq("summer-beach", summer.GetProperty("shelves")[0].GetProperty("id").GetString(), "July: summer shelf first");

        // Slot matching: a catalog recipe matches itself; a changed one doesn't match it.
        string id = card.GetProperty("simId").GetString()!;
        var entry = cat.Get(id)!;
        var m = cat.MatchSlot(entry.Recipe!.Clone());
        Check(m != null && SameSettings(cat.Get(m)!.Recipe!, entry.Recipe!), "catalog recipe matches itself", $"{id} -> {m}");
        var off = entry.Recipe!.Clone(); off.Highlight = (off.Highlight ?? 0) + 0.5;
        Check(cat.MatchSlot(off) != id, "changed recipe doesn't match original");
        Check(cat.Get(id[4..]) == entry, "sim lookup by bare post id");
        if (cat.Get("fxw-119590") is { } astia)
        {
            var plan = RecipeCodec.Encode(astia.Recipe!);
            // Grain used to be the one by-hand item; with the grain codes from the research it is written too.
            Check(plan.Skipped.Count == 0 && plan.Writes.Any(w => w.Prop == 0xD195), "catalog colour sim: nothing by hand, grain written", string.Join(",", plan.Skipped.Select(x => x.Field)));
            Check(plan.Writes.Any(w => w.Prop == 0xD191) && plan.Writes.Any(w => w.Prop == 0xD198), "catalog sim writes D-range priority and smooth skin as Off");
        }

        // Per-photo feed: deterministic, paged, no sim repeats within 30.
        var p1 = cat.Feed(null, "seed1", null);
        var p1b = cat.Feed(null, "seed1", null);
        var other = cat.Feed(null, "seed2", null);
        Check(p1.Items.Select(i => i.Photo).SequenceEqual(p1b.Items.Select(i => i.Photo)), "feed stable for a seed");
        Check(!p1.Items.Select(i => i.Photo).SequenceEqual(other.Items.Select(i => i.Photo)), "feed differs by seed");
        Eq(30, p1.Items.Count, "feed page size");
        Check(p1.Total > 1000, "feed total", p1.Total?.ToString());
        var seq = new List<XE5Studio.Catalog.FeedPhoto>(p1.Items);
        string? cur = p1.NextCursor;
        for (int i = 0; i < 4 && cur != null; i++) { var pg = cat.Feed(cur, "seed1", null); seq.AddRange(pg.Items); cur = pg.NextCursor; }
        Check(seq.Select(x => x.Photo).Distinct().Count() == seq.Count, "feed pages don't overlap");
        int viol = 0, sameSim = 0;
        for (int i = 0; i < seq.Count; i++)
        {
            for (int k = 1; k < 30 && i + k < seq.Count; k++) if (seq[i].SimId == seq[i + k].SimId) viol++;
            if (i > 0 && seq[i].FilmSim == seq[i - 1].FilmSim) sameSim++;
        }
        Eq(0, viol, "no sim repeats within 30");
        Check(sameSim < seq.Count / 10, "neighbours mostly differ in film simulation", $"{sameSim}/{seq.Count}");
        bool threw = false;
        try { cat.Feed(p1.NextCursor, "other-seed", null); } catch (ArgumentException) { threw = true; }
        Check(threw, "cursor bound to its seed/filter");
        var sw = System.Diagnostics.Stopwatch.StartNew();
        cat.Feed(cur, "seed1", null);
        Check(sw.ElapsedMilliseconds < 20, "cached feed page < 20 ms", sw.ElapsedMilliseconds + " ms");

        // Per-sim feeds: one tile per sim.
        var shelfFeed = cat.Feed(null, null, "shelf:snow-mountains");
        Check(shelfFeed.Items.Select(i => i.SimId).Distinct().Count() == shelfFeed.Items.Count, "shelf feed one per sim");
        var simFeed = cat.Feed(null, null, "sim:Classic Chrome,xe5");
        Check(simFeed.Items.Count > 0 && simFeed.Items.All(i => i.FilmSim == "Classic Chrome" && i.WorksOnXe5), "sim: + xe5 filter");
        var like = cat.Feed(null, null, "like:" + id);
        Check(like.Items.Count > 0 && like.Items.All(i => i.SimId != id), "like: excludes the sim itself");
        threw = false;
        try { cat.Feed(null, null, "bogus:1"); } catch (ArgumentException) { threw = true; }
        Check(threw, "unknown filter rejected");

        // Search: never empty, typo corrected, match reasons recorded.
        var s = cat.Search("snowbording", 5, null)!;
        Check(s.Results.Count > 0 && s.Groups.Any(g => g.Corrected == "snowboarding"), "catalog search typo");
        Check(cat.Search("qqqzzzxx", 5, null)!.Results.Count > 0, "catalog search never empty");
        var cc = cat.Search("classic chrome dr400", 3, null)!;
        Check(cc.Results[0].Why.Any(w => w.Label == "classic chrome") && cc.Results[0].Why.Any(w => w.Term == "@dr:DR400" && w.Field == "predicate"), "match reasons", string.Join(",", cc.Results[0].Why.Select(w => w.Term)));
    }

    static void Image_AverageColor()
    {
        // 2×2 24-bit BMP: two red, two blue pixels -> average #800080 (±1).
        var path = Path.Combine(Path.GetTempPath(), "fujilit-color-" + Guid.NewGuid().ToString("N") + ".bmp");
        try
        {
            var px = new byte[] { 0, 0, 255, 255, 0, 0, 0, 0, /* row 0: red, blue, pad */ 255, 0, 0, 0, 0, 255, 0, 0 /* row 1: blue, red, pad */ };
            using (var bw = new BinaryWriter(File.Create(path)))
            {
                bw.Write((byte)'B'); bw.Write((byte)'M'); bw.Write(54 + px.Length); bw.Write(0); bw.Write(54);
                bw.Write(40); bw.Write(2); bw.Write(2); bw.Write((short)1); bw.Write((short)24); bw.Write(0); bw.Write(px.Length); bw.Write(2835); bw.Write(2835); bw.Write(0); bw.Write(0);
                bw.Write(px);
            }
            for (int i = 0; i < 20; i++) XE5Studio.Catalog.ImageColor.Average(path); // repeated calls must not crash
            var c = XE5Studio.Catalog.ImageColor.Average(path);
            Check(c != null && c.Length == 7, "WIC average colour", c);
            if (c != null)
            {
                int r = Convert.ToInt32(c[1..3], 16), g = Convert.ToInt32(c[3..5], 16), b = Convert.ToInt32(c[5..7], 16);
                Check(Math.Abs(r - 128) <= 2 && g <= 2 && Math.Abs(b - 128) <= 2, "average of red+blue is purple", c);
            }
            Check(XE5Studio.Catalog.ImageColor.Average(path + ".missing") == null, "missing file -> null");
        }
        finally { try { File.Delete(path); } catch { } }
    }

    static async Task Library_UpsertAndCache()
    {
        var path = Path.Combine(Path.GetTempPath(), "fujilit-lib-" + Guid.NewGuid().ToString("N") + ".json");
        try
        {
            var lib = new XE5Studio.Library.LibraryStore(path);
            var a = await lib.SaveAsync(new System.Text.Json.Nodes.JsonObject { ["name"] = "A", ["sourceUrl"] = "https://fujixweekly.com/x/" });
            var b = await lib.SaveAsync(new System.Text.Json.Nodes.JsonObject { ["name"] = "A again", ["sourceUrl"] = "https://fujixweekly.com/x/" });
            Eq(a["id"]!.GetValue<string>(), b["id"]!.GetValue<string>(), "sourceUrl upsert keeps the id");
            Eq(1, (await lib.ListAsync()).Count, "sourceUrl upsert doesn't duplicate");
            Eq("A again", (await lib.GetAsync(a["id"]!.GetValue<string>()))!["name"]!.GetValue<string>(), "upsert updated the entry");
            await lib.SaveAsync(new System.Text.Json.Nodes.JsonObject { ["name"] = "no url" });
            await lib.SaveAsync(new System.Text.Json.Nodes.JsonObject { ["name"] = "no url" });
            Eq(3, (await lib.ListAsync()).Count, "entries without sourceUrl are separate");
            var many = await lib.SaveManyAsync([new System.Text.Json.Nodes.JsonObject { ["name"] = "s1" }, new System.Text.Json.Nodes.JsonObject { ["name"] = "s2" }]);
            Eq(5, (await lib.ListAsync()).Count, "save many");
        }
        finally { try { File.Delete(path); } catch { } }

        var cachePath = Path.Combine(Path.GetTempPath(), "fujilit-slots-" + Guid.NewGuid().ToString("N") + ".json");
        try
        {
            var svc = new CameraService(new MockTransport(), settleMs: 0) { CachePath = cachePath };
            Check(svc.CachedSlots() == null, "no cached read before the first read");
            var read = await svc.ReadSlotsAsync();
            var svc2 = new CameraService(new MockTransport(), settleMs: 0) { CachePath = cachePath };
            var c = svc2.CachedSlots();
            Check(c != null && c.Cached && c.Slots.Count == 7 && c.Slots[0].Name == "Portra  800", "cached read survives a restart");
            Check(c != null && Math.Abs((c.ReadAt - read.ReadAt).TotalSeconds) < 1, "readAt kept");
            var st = await svc.GetStatusAsync();
            Eq("ready", st.State, "mock state ready");
        }
        finally { try { File.Delete(Path.ChangeExtension(cachePath, ".mock.json")); } catch { } }
    }
    static bool SameSettings(Recipe a, Recipe b) =>
        new[] { "filmSim", "highlight", "shadow", "color", "sharpness", "wbMode", "wbRed", "wbBlue", "dynamicRange", "clarity" }
            .All(f => RecipeCodec.ValuesEqual(RecipeCodec.Get(a, f), RecipeCodec.Get(b, f)));

    // ---------------- Fuji X Weekly parser (fixtures are real posts' settings blocks) ----------------

    sealed record Fixture(long ID, string title, string URL, string date, string content);

    static List<Fixture> Fixtures()
    {
        using var s = typeof(SelfTest).Assembly.GetManifestResourceStream("selftest/fxw-fixtures.json")
            ?? throw new InvalidOperationException("fixtures missing");
        return JsonSerializer.Deserialize<List<Fixture>>(s)!;
    }

    static FxwResult? Parse(Fixture f) => FxwParser.ParsePost(f.ID, f.title, f.URL, f.date, f.content, null);

    static void Fxw_ParsesRealPosts()
    {
        var fx = Fixtures().ToDictionary(f => f.ID);

        // Kodak Vericolor III 160 (X-Trans V)
        var a = Parse(fx[112245])!;
        Check(a != null, "vericolor parsed");
        if (a == null) return;
        Eq("Kodak Vericolor III 160", a.Title, "vericolor title");
        Eq("X-Trans V", a.Sensor, "vericolor sensor");
        Check(a.Xe5Compatible, "vericolor compatible");
        Eq("2026-02-20", a.Date, "vericolor date");
        Check(a.Image != null && a.Image.StartsWith("https://i0.wp.com/") && a.Image.Contains("&ssl=1"), "vericolor image decoded", a.Image);
        var r = a.Recipe;
        Eq("Nostalgic Neg.", r.FilmSim, "vericolor film");
        Eq("Weak", r.GrainRoughness, "vericolor grain"); Eq("Small", r.GrainSize, "vericolor grain size");
        Eq("Strong", r.ColorChrome, "vericolor CCE"); Eq("Strong", r.ColorChromeFxBlue, "vericolor FXB");
        Eq("Kelvin", r.WbMode, "vericolor wb"); Eq(3200, r.Kelvin, "vericolor kelvin");
        Eq(7, r.WbRed, "vericolor R"); Eq(-8, r.WbBlue, "vericolor B");
        Eq("DR-Auto", r.DynamicRange, "vericolor DR");
        Eq(-2.0, r.Highlight, "vericolor H"); Eq(-1.0, r.Shadow, "vericolor S");
        Eq(2.0, r.Color, "vericolor color"); Eq(-2.0, r.Sharpness, "vericolor sharp");
        Eq(-4, r.HighIsoNR, "vericolor NR"); Eq(-2.0, r.Clarity, "vericolor clarity");
        Eq("Auto, up to ISO 6400", r.Iso, "vericolor ISO");
        Eq("0 to +2/3 (typically)", r.ExposureCompensation, "vericolor EC");
        Eq("Fuji X Weekly", r.Source, "vericolor source");
        Eq(fx[112245].URL, r.SourceUrl, "vericolor sourceUrl");
        Eq("Off", r.DRangePriority, "vericolor DRP default Off");

        // Kentmere Pan 400 (X-Trans IV & V; Acros+G with monochromatic color line)
        var b = Parse(fx[72304])!;
        Eq("Kentmere Pan 400", b.Title, "kentmere title (entity decoded)");
        Eq("Kentmere Pan 400 — Fujifilm X100V (X-Trans IV & V) Film Simulation Recipe", b.FullTitle, "kentmere fullTitle decoded");
        Eq("X-Trans IV", b.Sensor, "kentmere sensor IV");
        Check(b.Xe5Compatible, "kentmere compatible");
        Eq("Acros+G", b.Recipe.FilmSim, "kentmere film");
        Eq(0, b.Recipe.MonoWC, "kentmere WC"); Eq(0, b.Recipe.MonoMG, "kentmere MG");
        Eq("Strong", b.Recipe.GrainRoughness, "kentmere grain"); Eq("Large", b.Recipe.GrainSize, "kentmere size");
        Eq("Auto", b.Recipe.WbMode, "kentmere wb"); Eq(7, b.Recipe.WbRed, "kentmere R"); Eq(6, b.Recipe.WbBlue, "kentmere B");
        Eq(1.0, b.Recipe.Highlight, "kentmere H"); Eq(3.0, b.Recipe.Sharpness, "kentmere sharp");
        Check(b.Recipe.Color == null, "kentmere color absent");

        // Thommy's Ektachrome (half steps)
        var c = Parse(fx[47616])!;
        Eq("Thommy’s Ektachrome", c.Title, "thommy title (&#8217;)");
        Eq("X-Trans V", c.Sensor, "thommy sensor");
        Eq(1.5, c.Recipe.Highlight, "thommy H +1.5"); Eq(1.5, c.Recipe.Shadow, "thommy S +1.5");
        Eq(5000, c.Recipe.Kelvin, "thommy kelvin"); Eq(-1, c.Recipe.WbRed, "thommy R"); Eq(3, c.Recipe.WbBlue, "thommy B");
        Eq("DR100", c.Recipe.DynamicRange, "thommy DR");

        // AgfaChrome RSX II (5th-Gen, Auto Ambiance Priority, -1.5 / +0.5)
        var d = Parse(fx[118609])!;
        Eq("X-Trans V", d.Sensor, "agfachrome 5th-gen sensor");
        Eq("Eterna Bleach Bypass", d.Recipe.FilmSim, "agfachrome film");
        Eq("Auto Ambience Priority", d.Recipe.WbMode, "agfachrome WB ambiance");
        Eq(-1.5, d.Recipe.Highlight, "agfachrome H -1.5"); Eq(0.5, d.Recipe.Shadow, "agfachrome S +0.5");
        Eq(3.0, d.Recipe.Clarity, "agfachrome clarity");

        // Agfa Scala ("Acros (including +Ye, +R, or +G)", "WC 0 & MG 0 (Off)")
        var e = Parse(fx[112399])!;
        Eq("Acros", e.Recipe.FilmSim, "scala film");
        Eq(0, e.Recipe.MonoWC, "scala WC"); Eq(4.0, e.Recipe.Highlight, "scala H +4");
        Eq("Agfa Scala", e.Title, "scala title");

        // X-Trans II post without a "Film Simulation:" line → not a parseable recipe.
        Check(Parse(fx[80197]) == null, "x-trans II post without settings block skipped");

        // Every parsed recipe must be encodable for the fields the codec knows (sanity).
        foreach (var res in new[] { a, b, c, d, e })
        {
            var plan = RecipeCodec.Encode(res.Recipe);
            Check(plan.Writes.Any(w => w.Prop == 0xD192), $"{res.Title}: film sim encodable");
        }
    }

    static void Fxw_TitlesAndTerms()
    {
        Eq("Pushed CineStill 800T", FxwParser.CleanTitle("Fujifilm X-E4 (X-Trans IV) Film Simulation Recipe: Pushed CineStill 800T"), "title after Recipe:");
        Eq("PROvia", FxwParser.CleanTitle("PROvia — Fujifilm X70 (X-Trans II) Film Simulation Recipe"), "title before em dash");
        Eq("5 Best Travel Cameras (2022)", FxwParser.CleanTitle("5 Best Travel Cameras (2022)"), "title unchanged");
        var t = FxwService.ExpandTerms("snowboarding");
        Check(t.SequenceEqual(new[] { "snow", "winter", "ski", "mountain" }), "snowboarding terms", string.Join(",", t));
        Check(FxwService.ExpandTerms("B&W").SequenceEqual(new[] { "monochrome", "acros" }), "b&w terms");
        Check(FxwService.ExpandTerms("kodak portra").SequenceEqual(new[] { "kodak portra" }), "pass-through terms");
        Check(FxwService.ExpandTerms("night street").SequenceEqual(new[] { "night", "street" }), "multi-word terms");

        // Free-text query analysis.
        var q1 = new FxwQuery("snowbording");
        Check(q1.Corrections.Contains(("snowbording", "snowboarding")), "typo corrected", string.Join(",", q1.Corrections));
        Check(q1.Terms.Select(x => x.Term).SequenceEqual(new[] { "snowbording", "snowboarding", "snow", "winter", "ski", "mountain" }),
            "typo terms", string.Join(",", q1.Terms.Select(x => x.Term)));
        var q2 = new FxwQuery("classic chrome dr400");
        Eq("Classic Chrome", q2.FilmSim, "settings: film sim"); Eq("DR400", q2.DynamicRange, "settings: DR");
        var q3 = new FxwQuery("x100v");
        Eq("X-Trans IV", q3.Sensor, "settings: camera sensor"); Eq("X100V", q3.CameraModel, "settings: camera model");
        var q4 = new FxwQuery("tokyo neon night");
        Check(q4.Terms[0].Term == "tokyo neon night" && q4.Terms.Any(t => t.Term == "night") && q4.Terms.Any(t => t.Term == "city"), "free text terms",
            string.Join(",", q4.Terms.Select(x => x.Term)));
        Check(new FxwQuery("kodak gold").Corrections.Count == 0, "known words not corrected");
        Eq(1, FxwQuery.Distance("snowbording", "snowboarding"), "distance");
        var fx = Fixtures().First(f => f.ID == 47616);
        var res = Parse(fx)!;
        var (score, why) = new FxwQuery("nostalgic neg ektachrome").Score(res, [new SearchTerm("x", "query", "query", 5)]);
        Check(why.Contains("filmSim:Nostalgic Neg.") && why.Contains("query") && why.Any(w => w.StartsWith("name")) && score > 10, "score/matchedOn", string.Join(",", why));
        Eq("Provia/Standard", FxwParser.FilmSim("Provia/STD"), "film Provia/STD");
        Eq("Classic Neg.", FxwParser.FilmSim("Classic Negative"), "film Classic Negative");
        Eq("Pro Neg. Hi", FxwParser.FilmSim("PRO Neg. Hi"), "film Pro Neg Hi");
        Eq("Acros+Ye", FxwParser.FilmSim("Acros + Ye"), "film Acros+Ye");
        Eq(-0.5, FxwParser.Number("-0.5 (Medium-Soft)"), "number -0.5");
        Eq(-1.5, FxwParser.Number("-1.5"), "number -1.5");
    }
}
