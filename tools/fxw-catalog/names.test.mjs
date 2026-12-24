// Display-name and cover-photo tests. The CASES table is the contract for xe5-studio/Catalog/SimNames.cs too.
// Run: cd tools/fxw-catalog && node --test
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { cleanName, demoteTextImages, isTextImage } from "./names.mjs";
import { fits, conflicts, strength } from "./scene.mjs";
import { DEFAULT_CATALOG, loadCatalog } from "./search.mjs";

// [name as parseTitle gave it, full post title, expected display name]
export const CASES = [
  ["PRO Negative 160C Film Simulation Recipe for Fujifilm X-Trans IV & X-Trans V", "PRO Negative 160C Film Simulation Recipe for Fujifilm X-Trans IV & X-Trans V", "PRO Negative 160C"],
  ["Using AI to Create Film Simulation Recipes + Urban Dreams X100V (X-Trans IV)", "Using AI to Create Film Simulation Recipes + Urban Dreams X100V (X-Trans IV) Film Simulation Recipe", "Urban Dreams"],
  ["Creating Your Own Film Simulation Recipe for a Unique Look + Emulsion ’86, a Fujifilm X-T5 (X-Trans V)", "", "Emulsion ’86"],
  ["Two Fujifilm X-Trans IV Film Simulation Recipes: Expired Slide + Expired Slide v2", "", "Expired Slide"],
  ["Two Fujifilm X-Trans IV Film Simulation Recipes: Kodachrome II", "", "Kodachrome II"],
  ["New Nostalgic Negative Film Simulation + X-Trans IV Nostalgic Negative Recipe!", "", "Nostalgic Negative"],
  ["There’s a Built-In FRGMT B&W Recipe on the Fujifilm GFX100RF??!!", "There’s a Built-In FRGMT B&W Recipe on the Fujifilm GFX100RF??!!", "Built-In FRGMT B&W"],
  ["Can AI Make a Fujifilm Recipe?", "Can AI Make a Fujifilm Recipe? — Kodak Ektachrome E100VS — Two Fujifilm X-T5 (X-Trans V + X-Trans IV) Film Simulation Recipes!!", "Kodak Ektachrome E100VS"],
  ["Sepia: The Forgotten Film Simulation", "Sepia: The Forgotten Film Simulation", "Sepia"],
  ["“Eterna”", "My Fujifilm X100F “Eterna” Film Simulation Recipe", "Eterna"],
  ["Kodacolor Film Simulation Recipe, Part 2", "", "Kodacolor (Part 2)"],
  ["“Classic Negative” Film Simulation Recipe (For X-Trans III)", "", "Classic Negative"],
  ["Provia Film Simulation Recipe (Fujichrome Sensia 100)", "", "Fujichrome Sensia 100"],
  ["Acros Film Simulation Recipe (Agfa APX 400)", "", "Agfa APX 400"],
  ["Eterna Recipe For X-Trans III", "", "Eterna"],
  ["Fujifilm X-T30", "Fujifilm X-T30 – New Feature: Eterna Film Simulation", "Eterna"],
  ["Fujifilm Provia", "Fujifilm Provia Film Simulation Settings – Or, My Agfa Optima 200 Recipe", "Agfa Optima 200"],
  ["PRO Neg. Hi Film Simulation Recipe (Portraits)", "", "PRO Neg. Hi (Portraits)"],
  // Clean names stay as they are.
  ["Kodak Gold 200", "Kodak Gold 200 — Fujifilm X-T5 (X-Trans V) Film Simulation Recipe", "Kodak Gold 200"],
  ["Fujifilm Negative", "Fujifilm Negative — Fujifilm X-T5 (X-Trans V) Film Simulation Recipe", "Fujifilm Negative"],
  ["Super HG Astia (Part 3 of 3)", "", "Super HG Astia (Part 3 of 3)"],
  ["The Rockwell (Velvia)", "", "The Rockwell (Velvia)"],
  ["Highs & Lows (Key)", "", "Highs & Lows (Key)"],
  ["Emulsion ’86", "", "Emulsion ’86"],
  ["CineStill 800T v2", "", "CineStill 800T v2"],
  ["1971 Kodak", "", "1971 Kodak"],
];

test("cleanName: case table", () => {
  for (const [name, title, want] of CASES) assert.equal(cleanName(name, title), want, name);
});

test("cleanName is idempotent and never empty", () => {
  for (const [name, title] of CASES) {
    const once = cleanName(name, title);
    assert.ok(once.length > 0);
    assert.equal(cleanName(once, title), once, name);
  }
});

test("demoteTextImages: a video post's title card goes behind the photos; a sole image stays", () => {
  const img = (n, w = 1600, h = 900) => ({ src: `https://fujixweekly.com/wp-content/uploads/${n}.jpg`, width: w, height: h, alt: null });
  const e = { fullTitle: "Chrome Color — A Video Recipe for Fujifilm Cameras", tags: ["video"], images: [img("card"), img("a"), img("b")] };
  assert.ok(isTextImage(e, e.images[0], 0));
  demoteTextImages(e);
  assert.deepEqual(e.images.map((i) => i.src.split("/").pop()), ["a.jpg", "b.jpg", "card.jpg"]);
  assert.equal(e.image, e.images[0].src);
  const solo = { fullTitle: "X — A Video Recipe", tags: ["video"], images: [img("card")] };
  demoteTextImages(solo);
  assert.equal(solo.images.length, 1);
  const photo = { fullTitle: "Kodak Gold 200 — Recipe", tags: [], images: [img("a", 1600, 1067), img("b", 1600, 1067)] };
  demoteTextImages(photo);
  assert.equal(photo.images[0].src.split("/").pop(), "a.jpg");
});

test("scene: a summer recipe tagged winter (from 'January') is not a winter recipe", () => {
  const summer = { name: "Summer Sun", tags: ["winter", "summer"], keywords: { summer: 9 } };
  const snow = { name: "Winter Slide", tags: ["snow", "winter"], keywords: { snow: 11, winter: 9 } };
  const datedOnly = { name: "Fluorescent Night", tags: ["winter", "night"], keywords: { christma: 2, night: 5 } };
  assert.ok(conflicts(summer, "winter") && !fits(summer, "winter"));
  assert.ok(fits(snow, "winter") && strength(snow, "winter") > 20);
  assert.ok(!fits(datedOnly, "winter"));
  assert.ok(fits(summer, "summer"));
});

const hasCatalog = fs.existsSync(DEFAULT_CATALOG);
test("real catalog: every name cleans to something short, without recipe/camera boilerplate", { skip: !hasCatalog && "no catalog" }, () => {
  for (const e of loadCatalog()) {
    const n = cleanName(e.name, e.fullTitle);
    assert.ok(n.length > 0 && n.length <= 48, `${e.id}: ${n}`);
    assert.doesNotMatch(n, /film simulation recipe|\bfor fujifilm\b|x-trans/i, `${e.id}: ${n}`);
  }
});
