// Parser tests against real Fuji X Weekly posts saved in ./fixtures.
// Run: cd tools/fxw-catalog && node --test   (or: node --test tools/fxw-catalog/parse.test.mjs tools/fxw-catalog/search.test.mjs)
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  parsePost, parseTitle, normalizeFilmSim, parseWhiteBalance, parseGrain, parseDynamicRange, parseMono,
  decodeEntities, sensorFromText, extractImages,
} from "./parse.mjs";
import { lookSummary } from "./looks.mjs";
import { dedupe, fingerprint } from "./dedupe.mjs";

const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures");
const load = (name) => JSON.parse(fs.readFileSync(path.join(FIX, name + ".json"), "utf8"));
const parse = (name) => {
  const r = parsePost(load(name));
  assert.ok(r.entry, `expected ${name} to parse, got ${JSON.stringify(r)}`);
  return r.entry;
};

test("X-Trans V: Kodak Gold 200 (X-T5)", () => {
  const e = parse("xtrans5-kodak-gold-200");
  assert.equal(e.id, "fxw-58658");
  assert.equal(e.name, "Kodak Gold 200");
  assert.equal(e.sensor, "X-Trans V");
  assert.equal(e.source, "Fuji X Weekly");
  assert.equal(e.author, "Ritchie Roesch");
  assert.ok(e.cameras.includes("X-T5"));
  assert.deepEqual(
    { ...e.recipe },
    {
      filmSim: "Classic Chrome", monoWC: null, monoMG: null, grainRoughness: "Strong", grainSize: "Small",
      colorChrome: "Weak", colorChromeFxBlue: "Off", wbMode: "Daylight", kelvin: null, wbRed: 4, wbBlue: -5,
      dynamicRange: "DR400", dRangePriority: null, highlight: -1.5, shadow: 0.5, color: 3, sharpness: -2,
      highIsoNR: -4, clarity: -2, iso: "Auto, up to ISO 6400", exposureComp: "+2/3 to +1 (typically)",
    },
  );
  assert.ok(e.tags.includes("kodak") && e.tags.includes("warm"));
  assert.ok(e.excerpt.length > 0 && e.excerpt.length <= 200);
});

test("X-Trans IV: Magenta Negative (X-E4) with Kelvin WB and 'Color Chrome Effect Blue' label", () => {
  const e = parse("xtrans4-magenta-negative");
  assert.equal(e.name, "Magenta Negative");
  assert.equal(e.sensor, "X-Trans IV");
  assert.equal(e.recipe.filmSim, "Classic Neg."); // unlabeled "Classic Negative" header line
  assert.equal(e.recipe.wbMode, "Kelvin");
  assert.equal(e.recipe.kelvin, 5100);
  assert.equal(e.recipe.wbRed, 4);
  assert.equal(e.recipe.wbBlue, 2);
  assert.equal(e.recipe.colorChromeFxBlue, "Strong");
  assert.equal(e.recipe.highIsoNR, -4); // "Noise Reduction" label
  assert.equal(e.recipe.grainSize, "Large");
});

test("X-Trans III: Mystery Chrome (title 'Recipe: Name', no Clarity / CC FX Blue)", () => {
  const e = parse("xtrans3-mystery-chrome");
  assert.equal(e.name, "Mystery Chrome");
  assert.equal(e.sensor, "X-Trans III");
  assert.equal(e.recipe.filmSim, "Classic Chrome");
  assert.equal(e.recipe.clarity, null);
  assert.equal(e.recipe.colorChromeFxBlue, null);
  assert.equal(e.recipe.grainRoughness, "Strong");
  assert.equal(e.recipe.grainSize, null);
  assert.ok(!(e.tags.includes("high-contrast") && e.tags.includes("low-contrast")));
});

test("X-Trans III, 2017: Acros header 'Acros/Acros+R/Acros+G', 'Sharpening' and 'Shadows' labels", () => {
  const e = parse("xtrans3-acros-2017");
  assert.equal(e.name, "Acros");
  assert.equal(e.sensor, "X-Trans III");
  assert.equal(e.recipe.filmSim, "Acros");
  assert.equal(e.recipe.highlight, 2);
  assert.equal(e.recipe.shadow, 2);
  assert.equal(e.recipe.sharpness, 2);
  assert.equal(e.recipe.grainRoughness, "Off");
  assert.ok(e.tags.includes("b&w"));
});

test("B&W: Classic B&W with Monochromatic Color (Toning) and Incandescent WB", () => {
  const e = parse("bw-classic-bw");
  assert.equal(e.name, "Classic B&W"); // entities decoded
  assert.equal(e.recipe.filmSim, "Acros+G");
  assert.equal(e.recipe.monoWC, 0);
  assert.equal(e.recipe.monoMG, 0);
  assert.equal(e.recipe.wbMode, "Incandescent");
  assert.equal(e.recipe.wbRed, -9);
  assert.equal(e.recipe.wbBlue, 9);
  assert.ok(e.tags.includes("b&w"));
  assert.match(e.lookSummary, /black and white/i);
});

test("X-Trans II: PROvia (X70) with parenthetical values '-2 (Soft)'", () => {
  const e = parse("xtrans2-provia");
  assert.equal(e.name, "PROvia");
  assert.equal(e.sensor, "X-Trans II");
  assert.equal(e.recipe.filmSim, "Provia/Standard");
  assert.equal(e.recipe.highlight, -2);
  assert.equal(e.recipe.shadow, 1);
  assert.equal(e.recipe.wbMode, "Auto");
});

test("non-recipe post is skipped", () => {
  const r = parsePost(load("non-recipe-news"));
  assert.ok(r.skip && !r.entry);
});

test("images: up to 12 sample photos with src/thumb/size, no icons or affiliate images", () => {
  for (const name of ["xtrans5-kodak-gold-200", "xtrans4-magenta-negative", "bw-classic-bw"]) {
    const e = parse(name);
    assert.ok(e.images.length > 0 && e.images.length <= 12, name);
    assert.equal(e.image, e.images[0].src);
    for (const img of e.images) {
      assert.match(img.src, /^https:\/\//);
      assert.doesNotMatch(img.src, /icon|logo|bhphotovideo|amazon/i);
      if (img.width) assert.ok(img.width <= 1700);
    }
    assert.ok(e.images.some((i) => i.thumb), name);
  }
  const html = `<img src="https://x.com/app-store-icon.png" width="500" height="170"><a href="https://amzn.to/x"><img src="https://x.com/cam.jpg" width="800" height="600"></a>
    <img src="https://i0.wp.com/fujixweekly.com/wp-content/uploads/a.jpg?resize=1000%2C667&ssl=1" width="1000" height="667" data-orig-size="1600,1067"
    srcset="https://i0.wp.com/fujixweekly.com/wp-content/uploads/a.jpg?w=1600&ssl=1 1600w, https://i0.wp.com/fujixweekly.com/wp-content/uploads/a.jpg?resize=600%2C400&ssl=1 600w">`;
  const imgs = extractImages(html);
  assert.equal(imgs.length, 1);
  assert.equal(imgs[0].width, 1600);
  assert.equal(imgs[0].height, 1067);
  assert.match(imgs[0].thumb, /resize=600/);
});

test("title parsing", () => {
  assert.equal(parseTitle("Kodak Vericolor III 160 — A Fujifilm Recipe for X-Trans V Cameras"), "Kodak Vericolor III 160");
  assert.equal(parseTitle("Kentmere Pan 400 — Fujifilm X100V (X-Trans IV &amp; V) Film Simulation Recipe"), "Kentmere Pan 400");
  assert.equal(parseTitle("Fujifilm X-E4 (X-Trans IV) Film Simulation Recipe: Pacific Blues"), "Pacific Blues");
  assert.equal(parseTitle("Fujifilm Recipe: Provia Positive"), "Provia Positive");
  assert.equal(parseTitle("KinaColor 26 Film Simulation Recipe"), "KinaColor 26");
  assert.equal(parseTitle("My Fujifilm X100F Astia Film Simulation Recipe"), "Astia");
  assert.equal(parseTitle("Summer of &#8217;59 — A Fujifilm Recipe for Fifth-Generation Cameras"), "Summer of ’59");
});

test("value normalisers use FujiLit vocabulary", () => {
  assert.equal(normalizeFilmSim("Classic Negative"), "Classic Neg.");
  assert.equal(normalizeFilmSim("Nostalgic Neg."), "Nostalgic Neg.");
  assert.equal(normalizeFilmSim("Provia/STD"), "Provia/Standard");
  assert.equal(normalizeFilmSim("PRO Neg. Hi"), "Pro Neg. Hi");
  assert.equal(normalizeFilmSim("Acros (including +Ye, +R, or +G)"), "Acros");
  assert.equal(normalizeFilmSim("Acros+R"), "Acros+R");
  assert.equal(normalizeFilmSim("Eterna Bleach Bypass"), "Eterna Bleach Bypass");
  assert.equal(normalizeFilmSim("Eterna"), "Eterna/Cinema");
  assert.equal(normalizeFilmSim("Any (See Below)"), null);
  assert.deepEqual(parseWhiteBalance("3200K, +7 Red & -8 Blue"), { wbMode: "Kelvin", kelvin: 3200, wbRed: 7, wbBlue: -8 });
  assert.equal(parseWhiteBalance("Auto Ambiance Priority, +3 Red & -5 Blue").wbMode, "Auto Ambience Priority");
  assert.equal(parseWhiteBalance("Fluorescent 3 (“Cool White Fluorescent”), -2 Red & +4 Blue").wbMode, "Fluorescent 3");
  assert.equal(parseWhiteBalance("Daylight/Fine, -1 Red & -4 Blue").wbMode, "Daylight");
  assert.deepEqual(parseGrain("Weak, Small"), { grainRoughness: "Weak", grainSize: "Small" });
  assert.deepEqual(parseGrain("Off"), { grainRoughness: "Off", grainSize: null });
  assert.equal(parseDynamicRange("DR-Auto").dynamicRange, "DR-Auto");
  assert.equal(parseDynamicRange("D-Range Priority Strong").dRangePriority, "Strong");
  assert.deepEqual(parseMono("WC -1 & MG -1"), { monoWC: -1, monoMG: -1 });
  assert.equal(decodeEntities("B&amp;W &#8212; it&#8217;s"), "B&W — it’s");
  assert.equal(sensorFromText("A Fujifilm X-Trans IV & X-Trans V Film Simulation Recipe"), "X-Trans V");
  assert.equal(sensorFromText("A Fujifilm Recipe for Fifth-Generation Cameras"), "X-Trans V");
});

test("lookSummary is deterministic and settings-based", () => {
  const e = parse("xtrans5-kodak-gold-200");
  assert.equal(lookSummary(e), lookSummary(structuredClone(e)));
  assert.match(e.lookSummary, /warm/i);
  assert.match(e.lookSummary, /Classic Chrome/);
});

test("dedupe: identical settings merge, newest kept, sources listed", () => {
  const a = parse("xtrans4-magenta-negative");
  const b = { ...structuredClone(a), id: "fxw-1", date: "2026-01-01T00:00:00+00:00", name: "Magenta Negative v2",
    sources: [{ name: "Fuji X Weekly", author: "Ritchie Roesch", url: "https://fujixweekly.com/v2" }] };
  assert.equal(fingerprint(a.recipe), fingerprint(b.recipe));
  const { catalog, merged } = dedupe([a, b]);
  assert.equal(catalog.length, 1);
  assert.equal(merged, 1);
  assert.equal(catalog[0].id, "fxw-1");
  assert.deepEqual(catalog[0].duplicateIds, [a.id]);
  assert.deepEqual(catalog[0].sources.map((s) => s.url), ["https://fujixweekly.com/v2", a.url]);
  const other = parse("xtrans5-kodak-gold-200");
  assert.equal(dedupe([a, other]).catalog.length, 2);
});
