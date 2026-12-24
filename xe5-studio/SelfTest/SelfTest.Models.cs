using System.Text.Json;
using XE5Studio.Camera;
using XE5Studio.Camera.Wpd;
using XE5Studio.Codec;

namespace XE5Studio.Tests;

/// Model awareness (capability table ∩ probe) and the codec fixes from docs/camera-support.md, on fake bodies only.
public static partial class SelfTest
{
    // Fake bodies from camera-support.md §3.
    static readonly ushort[] Block = Enumerable.Range(0xD18C, 0xD1A5 - 0xD18C + 1).Select(i => (ushort)i).ToArray();
    static FakeBody XT5 => new("X-T5", "4.20", 7, Advertised: Block, Serial: "XT5");
    static FakeBody XS20(string fw = "2.10") => new("X-S20", fw, 4, Absent: [0xD198], Advertised: Block.Where(p => p != 0xD198).ToArray(), Serial: "XS20");
    static FakeBody GFX100S => new("GFX100S", "2.13", 6, Advertised: [], Serial: "GFX");   // block not advertised but answers
    static FakeBody XT30II => new("X-T30 II", "2.04", 7, Advertised: [], Serial: "XT30II"); // advertises nothing, works
    static FakeBody XT3 => new("X-T3", "5.00", 0, Serial: "XT3");                           // no slot block at all

    static void RunModelTests()
    {
        Codec_ResearchFixes();
        Codec_WriteOrder();
        Models_LookupAndTable();
        Models_FindCameraAnyFujiPid();
        Fake_XT5().GetAwaiter().GetResult();
        Fake_XS20().GetAwaiter().GetResult();
        Fake_GFX100S().GetAwaiter().GetResult();
        Fake_XT30II().GetAwaiter().GetResult();
        Fake_XT3().GetAwaiter().GetResult();
        Fake_UnknownModel().GetAwaiter().GetResult();
    }

    static CameraService Svc(MockTransport m) =>
        new(m, settleMs: 0) { CachePath = Path.Combine(Path.GetTempPath(), "fujilit-model-" + Guid.NewGuid().ToString("N") + ".json") };

    // ---------------- codec fixes ----------------

    static void Codec_ResearchFixes()
    {
        // White balance: Underwater = 0x0008; 0x8008–0x800A = Custom 1–3 (0x800A was wrongly Underwater).
        Eq(8, (int)Planned(RecipeCodec.Encode(new Recipe { WbMode = "Underwater" }), 0xD199), "WB Underwater = 0x0008");
        Eq("Custom 3", RecipeCodec.DecodeProp(0xD199, unchecked((short)0x800A))[0].Value, "WB 0x800A = Custom 3");
        Eq(unchecked((short)0x8008), Planned(RecipeCodec.Encode(new Recipe { WbMode = "Custom 1" }), 0xD199), "WB Custom 1 = 0x8008");

        // Grain: written 1..5, Off read back as 6 or 7.
        short G(string rough, string? size) => Planned(RecipeCodec.Encode(new Recipe { GrainRoughness = rough, GrainSize = size }), 0xD195);
        Eq(1, (int)G("Off", null), "grain Off writes 1");
        Eq(1, (int)G("Off", "Large"), "grain Off ignores size");
        Eq(2, (int)G("Weak", "Small"), "grain Weak/Small = 2");
        Eq(3, (int)G("Strong", "Small"), "grain Strong/Small = 3");
        Eq(4, (int)G("Weak", "Large"), "grain Weak/Large = 4");
        Eq(5, (int)G("Strong", "Large"), "grain Strong/Large = 5");
        var g7 = RecipeCodec.Decode(new Dictionary<ushort, short> { [0xD195] = 7 }, null).Recipe;
        Check(g7.GrainRoughness == "Off" && g7.GrainSize == null, "grain read 7 = Off (large remembered)");
        var g4 = RecipeCodec.Decode(new Dictionary<ushort, short> { [0xD195] = 4 }, null);
        Check(g4.Recipe.GrainRoughness == "Weak" && g4.Recipe.GrainSize == "Large" && g4.Likely.Contains("grainRoughness"), "grain read 4 = Weak/Large (sourced)");
        var off = RecipeCodec.Encode(new Recipe { GrainRoughness = "Off" }).Writes.First(w => w.Prop == 0xD195);
        Check(off.Accepts(6) && off.Accepts(7) && off.Accepts(1) && !off.Accepts(2), "grain Off accepts a read of 6 or 7");

        // D-range priority.
        Eq(1, (int)Planned(RecipeCodec.Encode(new Recipe { DRangePriority = "Weak" }), 0xD191), "DRP Weak = 1");
        Eq(2, (int)Planned(RecipeCodec.Encode(new Recipe { DRangePriority = "Strong" }), 0xD191), "DRP Strong = 2");
        Eq(-32768, (int)Planned(RecipeCodec.Encode(new Recipe { DRangePriority = "Auto" }), 0xD191), "DRP Auto = 0x8000");
        Eq("Auto", RecipeCodec.DecodeProp(0xD191, unchecked((short)0x8000))[0].Value, "DRP 0x8000 decodes Auto");

        // Mono WC/MG: dial × 10, only on mono sims.
        var acros = RecipeCodec.Encode(new Recipe { FilmSim = "Acros+R", MonoWC = 3, MonoMG = -2 });
        Eq(30, (int)Planned(acros, 0xD193), "mono WC 3 = 30");
        Eq(-20, (int)Planned(acros, 0xD194), "mono MG -2 = -20");
        Eq(3, RecipeCodec.DecodeProp(0xD193, 30)[0].Value, "mono 30 decodes 3");
        Check(RecipeCodec.Encode(new Recipe { FilmSim = "Acros", MonoWC = 19 }).Skipped.Any(s => s.Field == "monoWC"), "mono 19 out of range skipped");

        // /api/codec writable lists.
        var all = RecipeCodec.Writable();
        Check(all["grainRoughness"].SequenceEqual(new object[] { "Off", "Weak", "Strong" }) && all["grainSize"].Length == 2, "codec: all grain values writable");
        Check(all["wbMode"].Contains("Underwater") && all["wbMode"].Contains("Custom 3"), "codec: Underwater + Custom WB writable");
        Check(all["dRangePriority"].Length == 4 && all["monoWC"].Contains(5), "codec: DRP and mono writable");
        Check(RecipeCodec.LikelyValues()["grainRoughness"].Contains("Off"), "codec: grain Off write marked likely (sourced, not yet seen on the X-E5)");
    }

    static void Codec_WriteOrder()
    {
        int Pos(EncodePlan p, ushort prop) => p.Writes.FindIndex(w => w.Prop == prop);
        var r = new Recipe { DRangePriority = "Off", DynamicRange = "DR400", Highlight = -1, Shadow = 1, WbMode = "Kelvin", Kelvin = 5000, WbRed = 2, WbBlue = -3, FilmSim = "Classic Chrome", MonoWC = 0 };
        var p = RecipeCodec.Encode(r);
        Check(Pos(p, 0xD191) < Pos(p, 0xD190) && Pos(p, 0xD191) < Pos(p, 0xD19D) && Pos(p, 0xD191) < Pos(p, 0xD19E), "order: DRP Off before DR and tones");
        Check(Pos(p, 0xD199) < Pos(p, 0xD19C) && Pos(p, 0xD19C) < Pos(p, 0xD19A) && Pos(p, 0xD19C) < Pos(p, 0xD19B), "order: WB, then Kelvin, then shifts");
        r.DRangePriority = "Strong";
        p = RecipeCodec.Encode(r);
        Check(Pos(p, 0xD191) > Pos(p, 0xD190) && Pos(p, 0xD191) > Pos(p, 0xD19E), "order: DRP on goes after DR and tones");
        var mono = RecipeCodec.Encode(new Recipe { FilmSim = "Acros", MonoWC = 2 });
        Check(Pos(mono, 0xD192) < Pos(mono, 0xD193), "order: mono sim before mono toning");
        var colour = RecipeCodec.Encode(new Recipe { Raw = new() { ["D192"] = 11, ["D193"] = 0 }, FilmSim = "Classic Chrome", MonoWC = 0 });
        Check(Pos(colour, 0xD193) < Pos(colour, 0xD192), "order: mono reset before switching to a colour sim");
    }

    // ---------------- table ----------------

    static void Models_LookupAndTable()
    {
        string? F(string m) => CameraModels.Find(m)?.Name;
        Eq("X-T3", F("X-T3"), "find X-T3");
        Eq("X-T30", F("X-T30"), "find X-T30 (not X-T3)");
        Eq("X-T30 II", F("X-T30 II"), "find X-T30 II");
        Eq("X-T30 II", F("x-t30ii"), "find X-T30 II without space");
        Eq("X-T30 III", F("FUJIFILM X-T30 III"), "find X-T30 III with maker prefix");
        Eq("X-H2", F("X-H2"), "find X-H2"); Eq("X-H2S", F("X-H2S"), "find X-H2S");
        Eq("X100V", F("X100V"), "find X100V"); Eq("X100VI", F("X100VI"), "find X100VI");
        Eq("GFX100", F("GFX100"), "find GFX100"); Eq("GFX100S", F("GFX 100S"), "find GFX100S");
        Eq("GFX100 II", F("GFX100II"), "find GFX100 II"); Eq("GFX100S II", F("GFX100S II"), "find GFX100S II");
        Eq("GFX 50S II", F("GFX50S II"), "find GFX 50S II"); Eq("GFX 50S", F("GFX 50S"), "find GFX 50S");
        Check(CameraModels.Find("X-T6") == null && CameraModels.Find("") == null, "unknown model not found");
        Check(CameraModels.Table.Select(m => CameraModels.Normalize(m.Name)).Distinct().Count() == CameraModels.Table.Length, "table names unique");

        Check(CameraModels.FirmwareAtLeast("4.20", "4.00") == true && CameraModels.FirmwareAtLeast("3.10", "4.00") == false
              && CameraModels.FirmwareAtLeast("", "4.00") == null, "firmware comparison");

        var s20old = CameraModels.ForModel("X-S20", "2.10");
        Check(!s20old.FilmSims.Contains("Reala Ace") && s20old.WhyNot("filmSim", "Reala Ace")!.Contains("3.00"), "X-S20 fw 2.10: no Reala Ace, says which firmware");
        Check(CameraModels.ForModel("X-S20", "3.00").FilmSims.Contains("Reala Ace"), "X-S20 fw 3.00: Reala Ace");
        Check(!s20old.Settings.Contains("smoothSkin") && s20old.SlotCount == 4, "X-S20: no smooth skin, 4 slots");
        var s10 = CameraModels.ForModel("X-S10");
        Check(!s10.FilmSims.Contains("Nostalgic Neg.") && !s10.FilmSims.Contains("Reala Ace"), "X-S10: no Nostalgic Neg. or Reala Ace");
        var x100v = CameraModels.ForModel("X100V");
        Check(x100v.ToneStep == 1 && !x100v.WbModes.Contains("Auto White Priority"), "X100V: whole tone steps, plain Auto WB");
        Check(CameraModels.ForModel("GFX100S").SlotCount == 6 && CameraModels.ForModel("X-M5").SlotCount == 4, "GFX100S 6 slots, X-M5 4 slots");
        Check(CameraModels.ForModel("X-T4").Support == "experimental" && CameraModels.ForModel("X-H2S").Support == "likely", "conflicting -> experimental, likely stays likely");
        var t3 = CameraModels.ForModel("X-T3");
        Check(!t3.SlotsSupported && t3.Support == "unsupported" && t3.Message!.StartsWith(CameraModels.NoSlotsMessage), "X-T3: no slots over USB");
        var unknown = CameraModels.ForModel("X-T7");
        Check(unknown.Support == "experimental" && unknown.Settings.Count == RecipeCodec.Fields.Length && unknown.DisplayName == "X-T7", "unknown model: everything, experimental");

        // verified (review round 3, P1-2): per model AND firmware, from the recorded runs; independent of `support`.
        Check(CameraModels.ForModel("X-E5").Verified && CameraModels.ForModel("X-E5", "1.12").Verified
              && CameraModels.ForModel("FUJIFILM X-E5", "Ver1.12").Verified, "X-E5 fw 1.12 (or firmware unknown): verified");
        Check(!CameraModels.ForModel("X-E5", "1.20").Verified && CameraModels.ForModel("X-E5", "1.20").VerifiedOn.SequenceEqual(["1.12"]),
            "X-E5 fw 1.20: not verified, says which firmware was");
        Check(!CameraModels.ForModel("X-S20", "3.00").Verified && !CameraModels.ForModel("GFX100S").Verified && !CameraModels.ForModel("X-T5").Verified,
            "confirmed bodies FujiLit never loaded onto: not verified");
        Check(!t3.Verified && !unknown.Verified && CameraModels.ForModel("X-T5").VerifiedOn.Count == 0, "X-T3 and unknown models: not verified");

        // Model-aware /api/codec.
        var w = RecipeCodec.Writable(s20old.Limits());
        Check(w["smoothSkin"].Length == 0 && !w["filmSim"].Contains("Reala Ace") && w["filmSim"].Contains("Nostalgic Neg."), "codec?model=X-S20: no smooth skin, no Reala Ace on 2.10");
        Check(!RecipeCodec.Writable(x100v.Limits())["highlight"].Contains(1.5), "codec?model=X100V: whole tone steps");
        Check(RecipeCodec.Writable(t3.Limits()).Values.All(v => v.Length == 0), "codec?model=X-T3: nothing writable");

        // Filter: whole steps on the X100V.
        var plan = x100v.Filter(RecipeCodec.Encode(new Recipe { Highlight = 1.5, Shadow = 1 }));
        Check(!plan.Writes.Any(x => x.Prop == 0xD19D) && plan.Writes.Any(x => x.Prop == 0xD19E)
              && plan.Unsupported.Any(u => u.Field == "highlight" && u.Reason.Contains("whole steps")), "X100V refuses highlight 1.5 with a reason");
    }

    static void Models_FindCameraAnyFujiPid()
    {
        var other = new WpdDeviceEntry { Id = @"\\?\usb#vid_046d&pid_0825#1", Manufacturer = "Logitech", FriendlyName = "Webcam" };
        var xt5 = new WpdDeviceEntry { Id = @"\\?\usb#vid_04cb&pid_02fc#5", Manufacturer = "FUJIFILM", FriendlyName = "X-T5" };
        Check(WpdTransport.FindCamera([other, xt5]) == xt5, "any Fujifilm PID is accepted (X-T5 02FC)");
        Check(WpdTransport.FindCamera([other]) == null, "non-Fujifilm device ignored");
    }

    // ---------------- fake bodies ----------------

    static async Task Fake_XT5()
    {
        var m = new MockTransport(XT5, currentSlot: 2);
        var svc = Svc(m);
        var st = await svc.GetStatusAsync();
        Check(st.Connected && st.State == "ready" && st.DisplayName == "X-T5" && st.SlotCount == 7 && st.Support == "confirmed", "X-T5: status", $"{st.State} {st.SlotCount} {st.Support}");
        Check(st.Generation == "X-Trans V" && st.BodyStyle == "slr" && st.Capabilities!.FilmSims.Contains("Reala Ace") && st.Capabilities.ToneStep == 0.5, "X-T5: generation, body, Reala Ace on fw 4.20");

        // /api/camera JSON shape.
        var json = JsonSerializer.SerializeToElement(st, new JsonSerializerOptions(JsonSerializerDefaults.Web));
        Check(json.GetProperty("model").GetString() == "X-T5" && json.GetProperty("slotCount").GetInt32() == 7
              && json.GetProperty("capabilities").GetProperty("settings").GetArrayLength() == RecipeCodec.Fields.Length
              && json.GetProperty("capabilities").GetProperty("toneStep").GetDouble() == 0.5
              && json.GetProperty("support").GetString() == "confirmed" && json.GetProperty("state").GetString() == "ready",
            "X-T5: /api/camera JSON shape", json.ToString());
        Check(json.GetProperty("verified").GetBoolean() == false, "X-T5: /api/camera says verified false (FujiLit never loaded onto one)");
        var xe5 = await Svc(new MockTransport()).GetStatusAsync();
        Check(xe5.Model == "X-E5" && xe5.Firmware == "1.12" && xe5.Verified, "X-E5 fw 1.12 (the default fake body): connected status says verified", $"{xe5.Model} {xe5.Firmware} {xe5.Verified}");

        var slots = await svc.ReadSlotsAsync();
        Check(slots.Slots.Count == 7 && slots.SlotCount == 7 && slots.DisplayName == "X-T5" && m.CurrentSlot == 2, "X-T5: reads 7 slots, restores C2");
        var r = slots.Slots[0].Recipe.Clone(); r.Raw = null; r.FilmSim = "Reala Ace";
        var res = await svc.WriteSlotAsync(7, r, "Reala");
        Check(res.Ok && res.Written!.FilmSim == "Reala Ace" && res.Unsupported.Count == 0, "X-T5: writes Reala Ace to C7", res.Error);
    }

    static async Task Fake_XS20()
    {
        var m = new MockTransport(XS20(), currentSlot: 1);
        var svc = Svc(m);
        var st = await svc.GetStatusAsync();
        Check(st.State == "ready" && st.SlotCount == 4 && st.DisplayName == "X-S20", "X-S20: 4 slots");
        Check(!st.Capabilities!.Settings.Contains("smoothSkin") && st.Capabilities.Unavailable.Any(u => u.Field == "smoothSkin"), "X-S20: no smooth skin, with a reason");
        Check(!st.Capabilities.FilmSims.Contains("Reala Ace"), "X-S20 fw 2.10: no Reala Ace");

        int gets = m.GetCount;
        await svc.GetStatusAsync();
        Eq(1, m.GetCount - gets, "probe runs once per connection (second status reads only the slot)");

        var slots = await svc.ReadSlotsAsync();
        Check(slots.Slots.Count == 4 && slots.Slots.All(s => !s.Unknown.Contains("smoothSkin")), "X-S20: reads only C1–C4; absent smooth skin isn't 'unknown'");
        Check(!m.Sets.Any(s => s.Prop == Ptp.PropSlot && s.Value > 4), "X-S20: never selects C5+");

        bool threw = false; string? msg = null;
        try { await svc.WriteSlotAsync(5, slots.Slots[0].Recipe, null); } catch (ArgumentException e) { threw = true; msg = e.Message; }
        Check(threw && msg!.Contains("4 custom slots"), "X-S20: C5 refused with the reason", msg);

        var r = slots.Slots[0].Recipe.Clone(); r.Raw = null; r.SmoothSkin = "Strong"; r.FilmSim = "Reala Ace"; r.Highlight = 1;
        m.Sets.Clear();
        var res = await svc.WriteSlotAsync(2, r, null);
        Check(res.Ok, "X-S20: write ok without the unsupported values", res.Error);
        Check(res.Unsupported.Any(u => u.Field == "smoothSkin" && u.Reason.Contains("X-S20")) && res.Unsupported.Any(u => u.Field == "filmSim" && u.Reason.Contains("3.00")),
            "X-S20: smooth skin and Reala Ace refused with reasons", string.Join(" | ", res.Unsupported.Select(u => u.Reason)));
        Check(!m.Sets.Any(s => s.Prop == 0xD198) && !m.Sets.Any(s => s.Prop == 0xD192 && s.Value == 20), "X-S20: neither was sent to the camera");
        Eq(1.0, res.Written!.Highlight, "X-S20: the rest was written");

        // An X-E5 backup (smooth skin Off) restored onto the X-S20: the neutral value is dropped silently.
        var c1 = RecipeCodec.Decode(SeedRaw(1), "Portra  800", 1).Recipe;
        var back = await svc.WriteSlotAsync(3, c1, "Portra  800");
        Check(back.Ok && back.Unsupported.Count == 0, "X-S20: X-E5 backup restores, smooth skin Off dropped silently", back.Error);

        var newer = await Svc(new MockTransport(XS20("3.00"))).GetStatusAsync();
        Check(newer.Capabilities!.FilmSims.Contains("Reala Ace"), "X-S20 fw 3.00: Reala Ace");
    }

    static async Task Fake_GFX100S()
    {
        var dir = Path.Combine(Path.GetTempPath(), "fujilit-gfx-" + Guid.NewGuid().ToString("N"));
        try
        {
            var m = new MockTransport(GFX100S, currentSlot: 6);
            var svc = new CameraService(m, settleMs: 0) { BackupDir = dir, CachePath = Path.Combine(dir, "last-slots.json") };
            var st = await svc.GetStatusAsync();
            Check(st.State == "ready" && st.SlotCount == 6 && st.Support == "confirmed" && st.Generation == "GFX (X-Processor 4)", "GFX100S: 6 slots though nothing is advertised");
            var slots = await svc.ReadSlotsAsync();
            Check(slots.Slots.Count == 6 && m.CurrentSlot == 6, "GFX100S: reads C1–C6, restores C6");
            var r = slots.Slots[0].Recipe.Clone(); r.Raw = null; r.Highlight = 0.5;
            var load = await svc.LoadBagAsync([new BagItem(6, r, "Six", null)]);
            Check(load.Ok && load.Results[0].Written!.Highlight == 0.5, "GFX100S: bag load into C6", load.Error);
            var backup = JsonDocument.Parse(File.ReadAllText(load.BackupPath!));
            Eq(6, backup.RootElement.GetProperty("slots").GetArrayLength(), "GFX100S: backup has 6 slots");
            bool threw = false;
            try { await svc.LoadBagAsync([new BagItem(7, r, null, null)]); } catch (ArgumentException) { threw = true; }
            Check(threw, "GFX100S: C7 refused");
        }
        finally { try { Directory.Delete(dir, true); } catch { } }
    }

    static async Task Fake_XT30II()
    {
        var m = new MockTransport(XT30II, currentSlot: 4);
        var svc = Svc(m);
        var st = await svc.GetStatusAsync();
        Check(st.State == "ready" && st.SlotCount == 7 && st.Capabilities!.Settings.Count == RecipeCodec.Fields.Length,
            "X-T30 II: advertises nothing but every setting works");
        Check(!st.Capabilities!.FilmSims.Contains("Nostalgic Neg.") && st.Capabilities.ToneStep == 0.5, "X-T30 II: no Nostalgic Neg., half steps");
        var slots = await svc.ReadSlotsAsync();
        Check(slots.Slots.Count == 7, "X-T30 II: reads 7 slots");

        // Grain round trip as the body does it: Weak/Large -> 4; Off written as 1 reads back 7; never writes 6 or 7.
        var r = slots.Slots[1].Recipe.Clone(); r.Raw = null; r.GrainRoughness = "Weak"; r.GrainSize = "Large";
        var a = await svc.WriteSlotAsync(2, r, null);
        Check(a.Ok && a.Written!.GrainRoughness == "Weak" && a.Written.GrainSize == "Large", "X-T30 II: grain Weak/Large written", a.Error);
        r.GrainRoughness = "Off"; r.GrainSize = null;
        var b = await svc.WriteSlotAsync(2, r, null);
        Check(b.Ok && b.Mismatches.Count == 0 && b.Failures.Count == 0 && b.Written!.GrainRoughness == "Off" && b.Written.Raw!["D195"] == 7,
            "X-T30 II: grain Off written as 1, reads back 7, no mismatch", b.Error);
        Check(m.Sets.Any(s => s.Prop == 0xD195 && s.Value == 1) && !m.Sets.Any(s => s.Prop == 0xD195 && s.Value is 6 or 7), "X-T30 II: grain never written as 6/7");
        var c = await svc.WriteSlotAsync(2, r, null);
        Check(c.Ok && c.Unchanged.Contains("grainRoughness/grainSize"), "X-T30 II: grain Off already Off (7) counts as unchanged");
    }

    static async Task Fake_XT3()
    {
        var m = new MockTransport(XT3);
        var svc = Svc(m);
        var st = await svc.GetStatusAsync();
        Check(st.Connected && st.State == "unsupported" && st.Support == "unsupported" && st.SlotCount == 0 && st.CurrentSlot == null,
            "X-T3: connected but unsupported", $"{st.State} {st.Support}");
        Check(st.Error != null && st.Error.StartsWith("This camera doesn't support custom slots over USB"), "X-T3: clear message", st.Error);
        CameraUnavailableException? ex = null;
        try { await svc.ReadSlotsAsync(); } catch (CameraUnavailableException e) { ex = e; }
        Check(ex != null && ex.State == "unsupported" && ex.Message.StartsWith("This camera doesn't support custom slots over USB"), "X-T3: slot read gives the message, not 'lost'");
        Eq(0, m.SetCount, "X-T3: nothing written, selector never touched");

        // An experimental table body (X-Pro3, reported failing at fw 2.00) whose selector refuses: the probe's verdict wins,
        // not a "lost connection" loop.
        var pro3 = await Svc(new MockTransport(new FakeBody("X-Pro3", "2.00", 0, Serial: "PRO3"))).GetStatusAsync();
        Check(pro3.Connected && pro3.State == "unsupported" && pro3.Error!.StartsWith("This camera doesn't support custom slots over USB"),
            "X-Pro3 without the block: unsupported, not lost", $"{pro3.State} {pro3.Error}");

        // Same body but not in the table: the probe alone decides.
        var unknown = await Svc(new MockTransport(new FakeBody("X-Q9", "1.00", 0, Serial: "Q9"))).GetStatusAsync();
        Check(unknown.State == "unsupported" && unknown.Error!.StartsWith("This camera doesn't support custom slots over USB"), "unknown body without the block: unsupported by probe");
    }

    static async Task Fake_UnknownModel()
    {
        // A future body: 5 slots, no smooth skin (answers 0x2002 GeneralError instead of 0x200A).
        var m = new MockTransport(new FakeBody("X-T7", "1.00", 5, Absent: [0xD198], AbsentCode: 0x2002, Serial: "XT7"), currentSlot: 3);
        var svc = Svc(m);
        var st = await svc.GetStatusAsync();
        Check(st.State == "ready" && st.Support == "experimental" && st.DisplayName == "X-T7" && st.Generation == null, "unknown model: experimental, named by its Model string");
        Check(st.SlotCount == 5 && m.CurrentSlot == 3, "unknown model: slot count probed (5), selector restored", $"{st.SlotCount} C{m.CurrentSlot}");
        Check(!st.Capabilities!.Settings.Contains("smoothSkin") && st.Capabilities.FilmSims.Contains("Reala Ace"), "unknown model: probe removes 0x2002 props, keeps all sims");
        var slots = await svc.ReadSlotsAsync();
        Eq(5, slots.Slots.Count, "unknown model: reads 5 slots");
    }
}
