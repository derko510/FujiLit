#!/usr/bin/env node
// Curated "Browse Sims" shelves built from the catalog's tags + the search ranking.
//   node tools/fxw-catalog/collections.mjs        regenerate data/fxw-collections.json
// build.mjs also calls buildCollections() after every crawl.
//
// Each shelf rule:
//   query    ranked with search() (same scoring as the search box)
//   tagsAny  keep recipes having at least one of these tags
//   tagsAll  keep recipes having all of these tags
//   sensor   keep recipes for this sensor only
//   sort     "score" (default) or "date" (newest first)

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { search } from "./search.mjs";
import { SHELF_SCENE, fits } from "./scene.mjs";

export const SHELF_SIZE = 24;

export const SHELVES = [
  { id: "snow-mountains", title: "Snow & Mountains", subtitle: "Crisp, cold looks for ski days, snowboarding and alpine trips",
    rule: { query: "snow winter ski mountain", tagsAny: ["snow", "winter", "ski", "snowboard"] } },
  { id: "night-neon", title: "Night & Neon", subtitle: "Recipes that love city lights, tungsten and after-dark scenes",
    rule: { query: "night neon city lights", tagsAny: ["night"] } },
  { id: "warm-kodak", title: "Warm Kodak looks", subtitle: "Portra, Gold, Ektar and friends: golden, nostalgic color",
    rule: { query: "warm kodak gold portra", tagsAll: ["kodak", "warm"] } },
  { id: "black-white", title: "Black & White", subtitle: "Acros and Monochrome recipes, from soft to gritty",
    rule: { query: "black and white", tagsAny: ["b&w"] } },
  { id: "summer-beach", title: "Summer & Beach", subtitle: "Sunny, bright looks for the coast and long summer days",
    rule: { query: "summer beach sunny ocean", tagsAny: ["summer", "beach"] } },
  { id: "moody-cinematic", title: "Moody & Cinematic", subtitle: "Film-still color, deep shadows and dramatic contrast",
    rule: { query: "moody cinematic dramatic", tagsAny: ["cinematic"] } },
  { id: "vintage-faded", title: "Vintage & Faded", subtitle: "Expired-film fades, retro color and soft contrast",
    rule: { query: "vintage faded retro", tagsAny: ["vintage", "faded"] } },
  { id: "portraits", title: "Portraits", subtitle: "Flattering skin tones for people and portraits",
    rule: { query: "portrait skin tones people", tagsAny: ["portrait"] } },
  { id: "x-e5", title: "Made for your X-E5", subtitle: "Written for cameras like yours, newest first",
    rule: { sensor: "X-Trans V", sort: "date" } },
  { id: "new", title: "New this week", subtitle: "The latest recipes from Fuji X Weekly",
    rule: { sort: "date" } },
];

export function buildCollections(catalog, shelves = SHELVES, size = SHELF_SIZE) {
  return shelves.map(({ id, title, subtitle, rule }) => {
    const keep = (e) =>
      (!rule.sensor || e.sensor === rule.sensor) &&
      (!rule.tagsAny || rule.tagsAny.some((t) => e.tags.includes(t))) &&
      (!rule.tagsAll || rule.tagsAll.every((t) => e.tags.includes(t))) &&
      // Seasonal shelves: the post must really be about the scene (the "winter" tag also fires on "January").
      (!SHELF_SCENE[id] || fits(e, SHELF_SCENE[id]));
    let picked;
    if (rule.query && rule.sort !== "date") {
      const ranked = search(catalog, rule.query, { limit: catalog.length }).results.filter((r) => r.score > 0);
      const byId = new Map(catalog.map((e) => [e.id, e]));
      picked = ranked.map((r) => byId.get(r.id)).filter(keep);
      // Tag-matching recipes the query didn't rank still belong on the shelf (appended newest first).
      const seen = new Set(picked.map((e) => e.id));
      picked.push(...catalog.filter((e) => keep(e) && !seen.has(e.id)));
    } else {
      picked = catalog.filter(keep).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
    }
    return { id, title, subtitle, rule, total: picked.length, recipeIds: picked.slice(0, size).map((e) => e.id) };
  });
}

export function writeCollections(catalog, outFile) {
  const collections = buildCollections(catalog);
  fs.writeFileSync(outFile, JSON.stringify({ builtAt: new Date().toISOString(), shelfSize: SHELF_SIZE, collections }, null, 2) + "\n");
  return collections;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const data = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../data");
  const catalog = JSON.parse(fs.readFileSync(path.join(data, "fxw-catalog.json"), "utf8"));
  for (const c of writeCollections(catalog, path.join(data, "fxw-collections.json")))
    console.log(`${c.title.padEnd(28)} ${String(c.recipeIds.length).padStart(3)} shown / ${c.total} matching`);
}
