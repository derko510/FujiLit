// Seasonal scene evidence (winter vs summer). Mirrored in xe5-studio/Catalog/CatalogSearch.cs (class Scenes).
//
// The "winter" tag also fires on "December"/"January"/"Christmas" (tags.mjs), so a summer recipe written in January
// carries it. These helpers ask what the post actually talks about:
//   strength(e, scene)  mentions of the scene's words (body keywords or excerpt) + 3 per word in the name + 1 for a
//                       specific tag; with core = true only the scene's core words count (snow, ski..., not "winter")
//   fits(e, scene)      the recipe really is about the scene (core words, name, or mountains for Snow & Mountains)
//                       and not more about the opposite one
//   conflicts(e, scene) the opposite scene dominates (a summer recipe for "snowboarding")
import { tokenize } from "./text.mjs";

export const SCENES = {
  winter: {
    words: ["snow", "snowy", "winter", "wintry", "ski", "skiing", "skier", "snowboard", "snowboarding", "alpine", "frost", "frosty", "blizzard", "snowfall"],
    // "Snow & Mountains" is about snow, not the season: a post that only says "this winter" (or "January") isn't.
    core: ["snow", "snowy", "ski", "skiing", "skier", "snowboard", "snowboarding", "alpine", "frost", "frosty", "blizzard", "snowfall"],
    tags: ["snow", "ski", "snowboard"],
    extra: { mountain: 2 }, // a post about mountains counts when it says so twice
    triggers: ["snowboarding", "snowboard", "skiing", "ski", "snow", "snowy", "winter", "alpine", "frost"],
  },
  summer: {
    words: ["summer", "summertime", "beach", "sunny", "sunshine", "tropical", "surf", "surfing", "seaside"],
    tags: ["beach"],
    extra: {},
    triggers: ["summer", "beach", "surf", "surfing", "sunny", "tropical", "seaside"],
  },
};
const OPPOSITE = { winter: "summer", summer: "winter" };
export const SHELF_SCENE = { "snow-mountains": "winter", "summer-beach": "summer" };

// Mentions of a word: the body keyword count (top 80 tokens only), or the excerpt when the word fell out of those.
const mentions = (e, w, ex) => Math.max(e.keywords?.[w] || 0, ex.get(w) || 0);
const excerptCounts = (e) => {
  const m = new Map();
  for (const t of tokenize(e.excerpt || "")) m.set(t, (m.get(t) || 0) + 1);
  return m;
};

export function strength(e, scene, core = false) {
  const s = SCENES[scene];
  const ex = excerptCounts(e);
  const name = new Set(tokenize(e.name || ""));
  let n = 0;
  for (const w of (core && s.core) || s.words) n += mentions(e, w, ex);
  for (const w of s.words) if (name.has(w)) n += 3;
  if (s.tags.some((t) => (e.tags || []).includes(t))) n += 1;
  return n;
}

export function conflicts(e, scene) {
  const opp = OPPOSITE[scene];
  return !!opp && strength(e, opp) > strength(e, scene);
}

export function fits(e, scene) {
  const s = SCENES[scene];
  const ex = excerptCounts(e);
  const extra = Object.entries(s.extra).some(([w, min]) => mentions(e, w, ex) >= min);
  return (strength(e, scene, true) > 0 || extra) && !conflicts(e, scene);
}

/** The scene a query word belongs to ("snowboarding" -> winter), else null. */
export function sceneOf(word) {
  const t = String(word || "").toLowerCase();
  for (const [k, s] of Object.entries(SCENES)) if (s.triggers.includes(t)) return k;
  return null;
}
