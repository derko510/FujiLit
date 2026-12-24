using System.Text.Json;
using XE5Studio.Camera;
using XE5Studio.Codec;

namespace XE5Studio.Tests;

/// Review round 2, package E: write guards, body checks on restore, unplug mid-write, the camera journal. Mock camera only.
public static partial class SelfTest
{
    static void RunSafetyTests()
    {
        Safety_EnvParsing();
        Safety_WriteGuards().GetAwaiter().GetResult();
        Safety_BodyChecks().GetAwaiter().GetResult();
        Safety_UnplugMidWrite().GetAwaiter().GetResult();
        Safety_UnplugMidLoad().GetAwaiter().GetResult();
        Safety_Journal().GetAwaiter().GetResult();
    }

    static Recipe Changed(int seedSlot)
    {
        var r = RecipeCodec.Decode(SeedRaw(seedSlot), MockTransport.Seed[seedSlot - 1].name, seedSlot).Recipe;
        r.Raw = null; r.Highlight = 1; r.Shadow = 1.5; r.Color = -3; r.Sharpness = 2;
        return r;
    }

    static void Safety_EnvParsing()
    {
        Dictionary<string, string?> e = new() { ["FUJILIT_WRITE_SLOTS"] = "C4, 5;9", ["FUJILIT_READONLY"] = "1" };
        Func<string, string?> env = k => e.TryGetValue(k, out var v) ? v : null;
        Check(CameraSafety.WriteSlotsFromEnv(env) is { } ws && ws.SequenceEqual([4, 5]), "FUJILIT_WRITE_SLOTS parsed (C4, 5; 9 ignored)");
        Check(CameraSafety.ReadOnlyFromEnv(env), "FUJILIT_READONLY honoured");
        Check(CameraSafety.ReadOnlyFromEnv(k => k == "XE5_READONLY" ? "1" : null), "XE5_READONLY still honoured");
        Check(!CameraSafety.ReadOnlyFromEnv(_ => null) && CameraSafety.WriteSlotsFromEnv(_ => null) == null, "no guards by default");
    }

    static async Task Safety_WriteGuards()
    {
        var mock = new MockTransport(currentSlot: 1);
        var ro = new CameraService(mock, settleMs: 0) { ReadOnly = true, WriteSlots = null };
        var st = await ro.GetStatusAsync();
        Check(st.ReadOnly && st.Serial == "MOCK", "status carries readOnly and serial");
        int before = mock.SetCount;
        bool blocked = false;
        try { await ro.WriteSlotAsync(3, Changed(1), "X"); } catch (CameraWriteBlockedException) { blocked = true; }
        Check(blocked && mock.SetCount == before, "read-only: write refused before the camera is touched");
        blocked = false;
        try { await ro.RenameSlotAsync(3, "X"); } catch (CameraWriteBlockedException) { blocked = true; }
        Check(blocked && mock.SetCount == before, "read-only: rename refused");
        var reads = await ro.ReadSlotsAsync();
        Check(reads.Slots.Count == 7 && reads.Serial == "MOCK", "read-only still reads (slot selector only), serial on the read");

        var one = new CameraService(mock, settleMs: 0) { ReadOnly = false, WriteSlots = [4] };
        before = mock.SetCount; // the read above stepped the selector
        blocked = false;
        try { await one.WriteSlotAsync(3, Changed(1), "X"); } catch (CameraWriteBlockedException e) { blocked = e.Message.Contains("Slot 4") && e.Message.Contains("Slot 3"); }
        Check(blocked && mock.SetCount == before, "write-slots: Slot 3 refused when only Slot 4 is allowed");
        blocked = false;
        try { await one.LoadBagAsync([new BagItem(4, Changed(1), null, null), new BagItem(5, Changed(2), null, null)]); } catch (CameraWriteBlockedException) { blocked = true; }
        Check(blocked && mock.SetCount == before, "write-slots: a load touching Slot 5 is refused whole");
        var ok = await one.WriteSlotAsync(4, Changed(1), "Allowed");
        Check(ok.Ok, "write-slots: Slot 4 written", ok.Error);
    }

    static async Task Safety_BodyChecks()
    {
        var mock = new MockTransport(currentSlot: 1);
        var svc = new CameraService(mock, settleMs: 0) { ReadOnly = false, WriteSlots = null };
        await svc.GetStatusAsync();
        int before = mock.SetCount;
        string? code = null;
        try { await svc.WriteSlotAsync(2, Changed(1), "X", new BodyExpectation("X-S20", "XS20")); }
        catch (BodyMismatchException e) { code = e.Code; }
        Eq("otherModel", code, "restore from an X-S20 backup onto the X-E5 refused");
        code = null;
        try { await svc.WriteSlotAsync(2, Changed(1), "X", new BodyExpectation("X-S20", null), allowOtherBody: true); }
        catch (BodyMismatchException e) { code = e.Code; }
        Eq("otherModel", code, "another model is refused even with allowOtherBody");
        code = null;
        try { await svc.WriteSlotAsync(2, Changed(1), "X", new BodyExpectation("X-E5", "SOMEONE-ELSES")); }
        catch (BodyMismatchException e) { code = e.Code; }
        Eq("otherBody", code, "same model, different serial refused");
        Check(mock.SetCount == before, "nothing written by refused restores");
        var forced = await svc.WriteSlotAsync(2, Changed(1), "X", new BodyExpectation("X-E5", "SOMEONE-ELSES"), allowOtherBody: true);
        Check(forced.Ok, "same model, other serial allowed with allowOtherBody", forced.Error);
        var same = await svc.WriteSlotAsync(2, Changed(2), "Y", new BodyExpectation("x-e5", "mock"));
        Check(same.Ok, "same body (case and dash insensitive) restores", same.Error);
        var old = await svc.WriteSlotAsync(2, Changed(3), "Z", new BodyExpectation(null, null));
        Check(old.Ok, "unstamped old backup isn't checked", old.Error);
    }

    static async Task Safety_UnplugMidWrite()
    {
        var mock = new MockTransport(currentSlot: 1);
        var svc = new CameraService(mock, settleMs: 0) { ReadOnly = false, WriteSlots = null };
        await svc.GetStatusAsync();
        mock.UnplugAfterSets = 3; // select C3, two settings, then the cable comes out
        CameraDisconnectedException? lost = null;
        try { await svc.WriteSlotAsync(3, Changed(1), null); } catch (CameraDisconnectedException e) { lost = e; }
        Check(lost != null, "unplug mid-write surfaces as CameraDisconnectedException");
        Check(lost is { Slot: 3, Stage: "write" } && lost.Written.Count == 2, "names the slot, the stage and the 2 settings already changed",
            lost == null ? null : $"{lost.Slot} {lost.Stage} {lost.Written.Count}");
        Check(lost?.Message.Contains("half-written") == true, "message says the slot may be half-written", lost?.Message);
        var st = await svc.GetStatusAsync();
        Check(!st.Connected && st.State == "absent", "status is absent right after the unplug", st.State);
        mock.Replug();
        st = await svc.GetStatusAsync();
        Check(st.Connected, "reconnects after replug");

        mock.UnplugAfterSets = 0; // the selector itself fails
        lost = null;
        try { await svc.WriteSlotAsync(5, Changed(1), null); } catch (CameraDisconnectedException e) { lost = e; }
        Check(lost is { Stage: "select" } && lost.Written.Count == 0 && lost.Message.Contains("Nothing on it changed"), "unplug before the first setting: nothing changed", lost?.Message);
        mock.Replug();
    }

    static async Task Safety_UnplugMidLoad()
    {
        var dir = Path.Combine(Path.GetTempPath(), "fujilit-selftest-" + Guid.NewGuid().ToString("N"));
        try
        {
            BagItem[] bag = [new BagItem(2, Changed(1), null, null), new BagItem(4, Changed(5), null, null)];
            // Dry run to find where Slot 4's write starts.
            var dry = new MockTransport(currentSlot: 6);
            await new CameraService(dry, settleMs: 0) { BackupDir = dir, ReadOnly = false, WriteSlots = null }.LoadBagAsync(bag);
            int sel4 = dry.Sets.FindIndex(7, s => s.Prop == Ptp.PropSlot && s.Value == 4); // after the 7 backup selects
            Check(sel4 > 8, "dry load: found Slot 4's select", sel4.ToString());

            var mock = new MockTransport(currentSlot: 6) { UnplugAfterSets = sel4 + 2 }; // select C4 and one setting, then unplug
            var svc = new CameraService(mock, settleMs: 0) { BackupDir = dir, ReadOnly = false, WriteSlots = null };
            CameraDisconnectedException? lost = null;
            try { await svc.LoadBagAsync(bag); } catch (CameraDisconnectedException e) { lost = e; }
            Check(lost != null, "unplug mid-load surfaces as CameraDisconnectedException");
            Check(lost is { Slot: 4, Stage: "write" } && lost.Written.Count == 1 && lost.SlotsDone.SequenceEqual([2]),
                "load: names Slot 4, one setting changed, Slot 2 done", lost == null ? null : $"{lost.Slot} {lost.Stage} {lost.Written.Count} [{string.Join(",", lost.SlotsDone)}]");
            Check(lost?.BackupPath is string p && File.Exists(p), "load: the backup file was written before the drop");
            if (lost?.BackupPath is string bp)
            {
                var root = JsonDocument.Parse(File.ReadAllText(bp)).RootElement;
                Check(root.GetProperty("serial").GetString() == "MOCK" && root.GetProperty("model").GetString() == "X-E5", "load backup file is stamped with model and serial");
            }
        }
        finally { try { Directory.Delete(dir, true); } catch { } }
    }

    static async Task Safety_Journal()
    {
        var dir = Path.Combine(Path.GetTempPath(), "fujilit-selftest-log-" + Guid.NewGuid().ToString("N"));
        try
        {
            var j = new JournalTransport(new MockTransport(currentSlot: 1), dir, verbose: false);
            var svc = new CameraService(j, settleMs: 0) { ReadOnly = false, WriteSlots = null };
            await svc.GetStatusAsync();
            var res = await svc.WriteSlotAsync(3, Changed(1), "Journal");
            Check(res.Ok, "journalled write ok", res.Error);
            var lines = File.ReadAllLines(j.FilePath);
            Check(j.FilePath.EndsWith(".mock.jsonl"), "mock journal is a separate file");
            Check(lines.Any(l => l.Contains("\"ev\":\"probe\"")) && lines.Any(l => l.Contains("\"ev\":\"write-begin\"")) && lines.Any(l => l.Contains("\"ev\":\"write-end\"")),
                "journal has probe, write-begin and write-end");
            Check(lines.Count(l => l.Contains("\"ev\":\"set\"")) >= 5 && !lines.Any(l => l.Contains("\"ev\":\"get\"")), "journal logs every set, reads only when verbose");
            var diag = JsonSerializer.SerializeToElement(svc.Diagnostics(), new JsonSerializerOptions(JsonSerializerDefaults.Web));
            Check(diag.GetProperty("device").GetProperty("serial").GetString() == "MOCK" && diag.GetProperty("journal").GetProperty("recent").GetArrayLength() > 0,
                "diagnostics show the body and recent journal lines");
        }
        finally { try { Directory.Delete(dir, true); } catch { } }
    }
}
