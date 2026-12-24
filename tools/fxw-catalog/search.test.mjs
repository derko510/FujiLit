// Search tests. The first block uses a tiny synthetic catalog (fully deterministic);
// the second runs the user's example queries against the real data/fxw-catalog.json
// (skipped if the catalog hasn't been built yet).
// Run: cd tools/fxw-catalog && node --test   (or: node --test tools/fxw-catalog/parse.test.mjs tools/fxw-catalog/search.test.mjs)
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { search, parseQuery, buildIndex, editDistance, warmth, DEFAULT_CATALOG, loadCatalog } from "./search.mjs";

const R = (o) => ({
  filmSim: "Classic Chrome", monoWC: null, monoMG: null, grainRoughness: "Weak", grainSize: "Small", colorChrome: "Weak",
  colorChromeFxBlue: "Off", wbMode: "Auto", kelvin: null, wbRed: 0, wbBlue: 0, dynamicRange: "DR400", dRangePriority: null,
  highlight: 0, shadow: 0, color: 0, sharpness: 0, highIsoNR: -4, clarity: 0, iso: null, exposureComp: null, ...o,
});
const E = (id, name, date, recipe, tags, extra = {}) => ({
  id, name, fullTitle: `${name} — Fujifilm Film Simulation Recipe`, url: `https://fujixweekly.com/${id}`, date,
  sensor: "X-Trans V", cameras: ["X-T5"], excerpt: "", recipe: R(recipe), tags, keywords: {}, images: [], ...extra,
});
const MINI = [
  E("fxw-1", "Alpine Snow", "2025-01-10", { wbRed: -2, wbBlue: 3 }, ["snow", "winter", "ski", "snowboard", "cool"], { keywords: { snowboarding: 3, mountain: 4 } }),
  E("fxw-2", "Kodak Gold 200", "2023-10-24", { wbRed: 4, wbBlue: -5, color: 3 }, ["kodak", "warm", "summer", "vibrant"], { excerpt: "Golden summer colour like Kodak Gold film." }),
  E("fxw-3", "Tokyo Nights", "2024-05-01", { filmSim: "Classic Neg.", wbMode: "Kelvin", kelvin: 3200, wbRed: 1, wbBlue: 2 }, ["night", "street", "cool"], { keywords: { tokyo: 5, neon: 3 } }),
  E("fxw-4", "Noir Street", "2022-02-02", { filmSim: "Acros+R", highlight: 3, shadow: 3 }, ["b&w", "high-contrast", "street"], { sensor: "X-Trans IV" }),
  E("fxw-5", "Faded Nineties", "2021-06-01", { filmSim: "Classic Neg.", color: -3, highlight: -1, shadow: -1 }, ["faded", "vintage"], { sensor: "X-Trans III", cameras: ["X100F"], keywords: { "90s": 3, disposable: 2 } }),
  E("fxw-6", "Woodland Green", "2020-09-09", { filmSim: "Eterna/Cinema", wbRed: -2, wbBlue: -6, highlight: 2, shadow: 2 }, ["landscape", "cinematic"], { sensor: "X-Trans IV", cameras: ["X100V"], keywords: { forest: 6, moody: 2 } }),
  E("fxw-7", "Autumn Leaves", "2019-10-10", { filmSim: "Classic Chrome", wbRed: 3, wbBlue: -3 }, ["autumn", "warm"], { sensor: "X-Trans IV", keywords: { foliage: 4 } }),
  E("fxw-8", "Sunset Coast", "2024-07-07", { filmSim: "Velvia/Vivid", wbRed: 2, wbBlue: -2, color: 4 }, ["beach", "summer", "vibrant", "warm"], { keywords: { sunset: 4, ocean: 3 } }),
  E("fxw-9", "Kodak Portra Cool", "2018-03-03", { wbRed: -2, wbBlue: 4 }, ["kodak", "cool", "portrait"], { sensor: "X-Trans III" }),
];
const top = (q, opts) => search(MINI, q, { limit: 3, ...opts }).results.map((r) => r.id);

describe("search (synthetic catalog)", () => {
  test("snowboarding expands to snow/winter/ski and finds the snow recipe", () => {
    const res = search(MINI, "snowboarding");
    assert.equal(res.results[0].id, "fxw-1");
    assert.ok(res.groups[0].terms.includes("snow") && res.groups[0].terms.includes("winter"));
  });
  test("typo 'snowbording' is fuzzy-corrected", () => {
    const res = search(MINI, "snowbording");
    assert.equal(res.groups[0].corrected, "snowboarding");
    assert.equal(res.results[0].id, "fxw-1");
  });
  test("prefix matching: 'tok' finds Tokyo", () => assert.equal(top("tok")[0], "fxw-3"));
  test("'kodak gold' phrase wins", () => assert.equal(top("kodak gold")[0], "fxw-2"));
  test("'tokyo neon night'", () => assert.equal(top("tokyo neon night")[0], "fxw-3"));
  test("'film noir' maps to b&w + high contrast", () => assert.equal(top("film noir")[0], "fxw-4"));
  test("'classic chrome dr400' maps onto filmSim + dynamicRange", () => {
    const res = search(MINI, "classic chrome dr400", { limit: 10 });
    const top3 = res.results.slice(0, 3);
    assert.ok(top3.every((r) => r.recipe.filmSim === "Classic Chrome" && r.recipe.dynamicRange === "DR400"));
  });
  test("'like portra but cooler': a cool Kodak look beats a warm one", () => {
    const ids = search(MINI, "like portra but cooler", { limit: 10 }).results.map((r) => r.id);
    assert.equal(ids[0], "fxw-9");
    assert.ok(ids.indexOf("fxw-9") < ids.indexOf("fxw-2"));
  });
  test("'moody green forest'", () => assert.equal(top("moody green forest")[0], "fxw-6"));
  test("'sunset beach'", () => assert.equal(top("sunset beach")[0], "fxw-8"));
  test("'fall foliage'", () => assert.equal(top("fall foliage")[0], "fxw-7"));
  test("'faded 90s'", () => assert.equal(top("faded 90s")[0], "fxw-5"));
  test("'x100v' matches the camera list", () => assert.equal(top("x100v")[0], "fxw-6"));
  test("gibberish never returns empty: closest matches", () => {
    const res = search(MINI, "qwzxvbnm", { limit: 3 });
    assert.equal(res.closest, true);
    assert.equal(res.results.length, 3);
    assert.deepEqual(res.missing, ["qwzxvbnm"]);
  });
  test("xe5 filter keeps X-Trans V + IV only", () => {
    const res = search(MINI, "faded vintage", { sensor: "xe5", limit: 10 });
    assert.ok(res.results.every((r) => r.sensor === "X-Trans V" || r.sensor === "X-Trans IV"));
    assert.ok(!res.results.some((r) => r.id === "fxw-5"));
  });
  test("missing lists words the catalog can't answer (for the live fallback)", () => {
    const res = search(MINI, "snow zzzzqqq");
    assert.ok(res.missing.includes("zzzzqqq"));
    assert.equal(res.results[0].id, "fxw-1");
  });
  test("results don't carry the keyword index", () => assert.equal(search(MINI, "snow").results[0].keywords, undefined));
  test("snowboarding: a summer recipe tagged 'winter' (from a date) doesn't come back", () => {
    const cat = [...MINI,
      E("fxw-20", "Summer Sun", "2026-06-01", { filmSim: "Reala Ace" }, ["winter", "summer", "vibrant"], { keywords: { summer: 9, sunny: 3 } }),
      E("fxw-21", "Fluorescent Night", "2026-01-05", { filmSim: "Nostalgic Neg." }, ["winter", "night"], { keywords: { christma: 2, night: 5 } })];
    const ids = search(cat, "snowboarding", { limit: 20 }).results.map((r) => r.id);
    assert.equal(ids[0], "fxw-1");
    assert.ok(!ids.includes("fxw-20") && !ids.includes("fxw-21"), ids.join(","));
  });
  test("a related word only in the body ranks below name/tag/look hits", () => {
    const cat = [...MINI,
      E("fxw-30", "Brand New Recipe", "2026-11-30", {}, ["street"], { keywords: { woods: 4 }, excerpt: "We walked through the woods." }),
      E("fxw-31", "Old Valley", "2015-01-01", {}, ["nature"], { keywords: {} })];
    const ids = search(cat, "forest", { limit: 20 }).results.map((r) => r.id);
    assert.ok(ids.indexOf("fxw-31") >= 0 && ids.indexOf("fxw-31") < ids.indexOf("fxw-30"), ids.join(","));
  });
  test("helpers", () => {
    assert.equal(editDistance("snowbording", "snowboarding", 2), 1);
    assert.ok(warmth(R({ wbRed: 4, wbBlue: -5 })) > 4);
    assert.ok(warmth(R({ wbMode: "Kelvin", kelvin: 3200, wbRed: 0, wbBlue: 0 })) < 0);
    assert.ok(parseQuery("dr400 x-t5", buildIndex(MINI)).some((g) => g.ex[0].term === "@dr:DR400"));
  });
});

const hasCatalog = fs.existsSync(DEFAULT_CATALOG);
describe("search (real catalog: user's example queries)", { skip: !hasCatalog && "data/fxw-catalog.json not built" }, () => {
  const catalog = hasCatalog ? loadCatalog() : [];
  const run = (q, opts = {}) => search(catalog, q, { limit: 5, ...opts });
  const QUERIES = ["snowboarding", "moody green forest", "tokyo neon night", "kodak gold", "like portra but cooler",
    "classic chrome dr400", "film noir", "sunset beach", "x100v", "faded 90s", "fall foliage", "snowbording", "night", "warm kodak"];
  for (const q of QUERIES) test(`"${q}" returns results`, () => assert.ok(run(q).results.length > 0));
  test("snowboarding --xe5: snow/winter recipes, X-Trans V/IV only", () => {
    const res = run("snowboarding", { sensor: "xe5" });
    assert.ok(res.results.every((r) => ["X-Trans V", "X-Trans IV"].includes(r.sensor)));
    assert.ok(res.results.slice(0, 3).every((r) => r.tags.some((t) => ["snow", "winter", "ski"].includes(t))));
  });
  test("kodak gold: top result is a Kodak Gold recipe", () => assert.match(run("kodak gold").results[0].name, /gold/i));
  test("classic chrome dr400: top 5 are Classic Chrome at DR400", () =>
    assert.ok(run("classic chrome dr400").results.every((r) => r.recipe.filmSim === "Classic Chrome" && r.recipe.dynamicRange === "DR400")));
  test("film noir: top result is black and white", () => assert.ok(run("film noir").results[0].tags.includes("b&w")));
  test("x100v: top results list the X100V or share its sensor", () =>
    assert.ok(run("x100v").results.every((r) => r.cameras.includes("X100V") || r.sensor === "X-Trans IV")));
  test("snowbording (typo) behaves like snowboarding", () => {
    const a = run("snowboarding").results.map((r) => r.id);
    const b = run("snowbording").results.map((r) => r.id);
    assert.ok(b.filter((id) => a.includes(id)).length >= 3);
  });
  test("gibberish gives closest matches, not nothing", () => {
    const res = run("qwzxvbnm");
    assert.equal(res.closest, true);
    assert.ok(res.results.length > 0);
  });
  test("no duplicate ids", () => assert.equal(new Set(catalog.map((e) => e.id)).size, catalog.length));
});
