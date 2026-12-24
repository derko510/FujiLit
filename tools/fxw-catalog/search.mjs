#!/usr/bin/env node
// Offline search over data/fxw-catalog.json. Pure + exported so the backend can
// reuse (or port to C#) the exact same logic; the CLI is at the bottom.
//
//   node tools/fxw-catalog/search.mjs snowboarding --xe5
//   node tools/fxw-catalog/search.mjs "warm kodak" --limit 10 --sensor "X-Trans IV" --json
//
// Algorithm (see README "Search algorithm" for the full write-up):
//   1. Pre-pass on the raw query: camera models ("x100v", "x-t5") -> cam:<model>,
//      "dr400"/"dr-auto" -> @dr:<value>, "x-trans iv" -> @sensor:<value>.
//   2. Tokenise (text.mjs), drop stopwords, then greedily match the longest
//      CONCEPTS key (up to 4 tokens: "golden hour", "classic chrome", "film noir").
//   3. Each query word/phrase becomes a GROUP of weighted expansions:
//        the word itself (1.0), concept synonyms (0.6), settings predicates (1.0).
//      Unknown words are fuzzy-corrected against the catalog vocabulary + concept
//      keys (edit distance 1 for 5–7 letters, 2 for 8+) and prefix-expanded.
//   4. Per entry, a group scores the MAX over its expansions of weight × field score:
//        name 6 | full title 4 | tag 4 | camera 5 (same-sensor 2) | predicate 5
//        + excerpt 2  or  body keyword 1 + min(1.5, ln tf)
//   5. total = Σ group scores × (0.4 + 0.6 × groupsMatched / groups)
//            + phrase bonus (whole query in name +10, title +6, excerpt +3)
//            + recency 0..1 (linear over the catalog's date range)
//   6. Never empty: if nothing scores, retry with looser fuzzy matching (distance
//      3, 2-letter prefixes); if still nothing, return the newest recipes.
//      Either way the response says closest: true.
//   7. `missing` lists the query groups that matched no entry, so the backend
//      can send just those words to the live WordPress.com search and merge.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { tokenize, STOPWORDS, SITE_WORDS } from "./text.mjs";
import { sensorForModel } from "./parse.mjs";
import { warmth, isMono } from "./looks.mjs";
import { fits as sceneFits, conflicts as sceneConflicts, sceneOf } from "./scene.mjs";

// ---------------------------------------------------------------------------
// Concept / synonym table. Key = what the user may type (word or phrase).
// Values = expansions (weight 0.6). "@..." entries are settings predicates
// (weight 1.0, see PREDICATES). The key's own words always count at weight 1.0.
// ---------------------------------------------------------------------------
export const CONCEPTS = {
  // activities & seasons
  snowboarding: ["snow", "winter", "ski", "snowboard", "mountain", "cold", "alpine"],
  snowboard: ["snow", "winter", "ski", "mountain", "cold", "alpine"],
  skiing: ["snow", "winter", "ski", "snowboard", "mountain", "cold", "alpine"],
  ski: ["snow", "winter", "snowboard", "mountain", "alpine"],
  snow: ["winter", "cold", "ski", "snowy", "frost"],
  winter: ["snow", "cold", "frost", "december", "january", "christmas"],
  cold: ["winter", "snow", "@cool"],
  christmas: ["winter", "holiday", "december", "snow"],
  beach: ["ocean", "coast", "sea", "sand", "surf", "summer", "tropical"],
  ocean: ["sea", "beach", "coast", "water", "wave"],
  sea: ["ocean", "beach", "coast", "water"],
  surf: ["beach", "ocean", "wave", "summer"],
  summer: ["sunny", "sun", "beach", "warm", "july"],
  autumn: ["fall", "foliage", "october", "leaves"],
  fall: ["autumn", "foliage", "october", "leaves"],
  "fall foliage": ["autumn", "foliage", "fall", "leaves", "october"],
  foliage: ["autumn", "fall", "leaves"],
  spring: ["blossom", "bloom", "flower", "april"],
  flowers: ["flower", "bloom", "blossom", "garden", "spring"],
  hiking: ["mountain", "trail", "forest", "landscape", "nature"],
  wedding: ["portrait", "people", "skin"],
  // light
  night: ["dark", "neon", "evening", "nighttime", "lights", "tungsten", "800t", "cinestill"],
  neon: ["night", "lights", "city", "sign", "800t", "cinestill"],
  "golden hour": ["golden", "sunset", "sunrise", "warm", "@warm"],
  sunset: ["golden", "dusk", "sunrise", "evening", "warm"],
  sunrise: ["golden", "dawn", "sunset", "morning"],
  "blue hour": ["dusk", "twilight", "evening", "@cool", "blue"],
  overcast: ["cloudy", "clouds", "gray", "grey", "rain", "fog"],
  cloudy: ["overcast", "clouds", "gray"],
  rain: ["rainy", "wet", "overcast", "storm"],
  fog: ["foggy", "mist", "overcast"],
  indoor: ["indoors", "interior", "tungsten", "incandescent", "artificial"],
  indoors: ["indoor", "interior", "tungsten", "incandescent"],
  tungsten: ["incandescent", "indoor", "night", "800t"],
  "low light": ["night", "dark", "indoor"],
  // places & scenes
  tokyo: ["japan", "city", "neon", "street", "urban"],
  japan: ["tokyo", "kyoto", "japanese"],
  city: ["urban", "street", "downtown", "building"],
  urban: ["city", "street", "downtown"],
  street: ["urban", "city", "people", "downtown"],
  forest: ["tree", "woods", "nature", "green", "pine"],
  woods: ["forest", "tree", "nature"],
  desert: ["arizona", "sand", "cactus", "saguaro", "dry"],
  mountains: ["mountain", "alpine", "peak", "landscape", "hiking"],
  mountain: ["alpine", "peak", "landscape", "hiking"],
  landscape: ["nature", "mountain", "scenic", "vista"],
  nature: ["landscape", "forest", "outdoor", "tree"],
  portrait: ["people", "skin", "face", "portraiture"],
  people: ["portrait", "street", "skin"],
  travel: ["vacation", "trip", "journey"],
  food: ["restaurant", "cafe", "meal"],
  architecture: ["building", "city", "urban"],
  // colours
  green: ["teal", "forest", "@green"],
  teal: ["cyan", "green", "blue"],
  blue: ["teal", "cyan", "@cool"],
  orange: ["amber", "warm", "@warm"],
  red: ["crimson", "warm"],
  yellow: ["golden", "warm"],
  pink: ["magenta", "pastel"],
  magenta: ["pink", "purple"],
  purple: ["magenta", "violet"],
  pastel: ["faded", "soft", "@faded"],
  // moods
  moody: ["dark", "dramatic", "contrast", "shadow", "@hicon", "low-key"],
  dark: ["moody", "dramatic", "shadow", "night"],
  dramatic: ["moody", "contrast", "@hicon"],
  dreamy: ["soft", "pastel", "faded", "@locon", "@faded", "ethereal"],
  soft: ["@locon", "pastel", "gentle", "faded"],
  gritty: ["grain", "contrast", "@hicon", "street", "push"],
  clean: ["neutral", "natural", "crisp", "standard"],
  natural: ["neutral", "accurate", "true"],
  bright: ["airy", "light", "vibrant"],
  airy: ["bright", "light", "soft"],
  // looks / settings
  warm: ["@warm", "golden", "amber"],
  warmer: ["@warm", "warm"],
  cool: ["@cool", "blue", "cold"],
  cooler: ["@cool", "cool", "blue"],
  "high contrast": ["@hicon", "contrast", "punchy"],
  contrasty: ["@hicon", "contrast"],
  punchy: ["@hicon", "@vibrant", "vibrant"],
  "low contrast": ["@locon", "soft", "flat"],
  faded: ["@faded", "muted", "matte", "washed"],
  muted: ["@faded", "faded", "desaturated"],
  vibrant: ["@vibrant", "vivid", "saturated", "colorful"],
  saturated: ["@vibrant", "vibrant", "vivid"],
  colorful: ["@vibrant", "vibrant"],
  "b&w": ["@bw", "monochrome", "acros", "black"],
  bw: ["@bw", "monochrome", "acros"],
  "black and white": ["@bw", "monochrome", "acros", "b&w"],
  monochrome: ["@bw", "acros", "b&w"],
  noir: ["@bw", "@hicon", "b&w", "dark", "dramatic"],
  "film noir": ["@bw", "@hicon", "b&w", "noir", "dark", "dramatic", "cinematic"],
  cinematic: ["cinema", "movie", "eterna", "cinestill", "@sim:Eterna/Cinema"],
  movie: ["cinematic", "cinema", "eterna"],
  grain: ["grainy", "gritty", "film"],
  grainy: ["grain", "gritty"],
  // eras
  vintage: ["retro", "old", "nostalgic", "faded", "expired", "classic"],
  retro: ["vintage", "old", "nostalgic", "classic"],
  nostalgic: ["vintage", "retro", "nostalgia", "@sim:Nostalgic Neg."],
  old: ["vintage", "retro", "expired", "aged"],
  expired: ["vintage", "faded", "old"],
  "50s": ["1950s", "1950", "vintage", "retro"],
  "60s": ["1960s", "1960", "vintage", "retro"],
  "70s": ["1970s", "1970", "vintage", "retro", "faded", "warm"],
  "80s": ["1980s", "1980", "vintage", "retro"],
  "90s": ["1990s", "1990", "vintage", "retro", "disposable", "point-and-shoot"],
  "2000s": ["y2k", "digital", "ccd"],
  // brands & film stocks
  kodak: ["portra", "gold", "ektar", "ektachrome", "kodachrome", "colorplus", "ultramax", "tri-x"],
  portra: ["kodak", "portrait", "negative"],
  gold: ["kodak", "golden", "warm"],
  "kodak gold": ["gold", "kodak", "golden", "warm"],
  ektar: ["kodak", "vibrant", "saturated"],
  ektachrome: ["kodak", "slide", "chrome"],
  kodachrome: ["kodak", "slide", "chrome"],
  ultramax: ["kodak", "gold"],
  colorplus: ["kodak", "gold"],
  "tri-x": ["kodak", "@bw", "b&w", "trix"],
  trix: ["tri-x", "kodak", "@bw"],
  tmax: ["t-max", "kodak", "@bw"],
  fuji: ["fujicolor", "superia", "velvia", "provia", "astia", "pro 400h", "natura", "c200"],
  fujicolor: ["fuji", "superia", "c200", "negative"],
  superia: ["fujicolor", "fuji", "negative"],
  velvia: ["fuji", "vibrant", "slide", "@sim:Velvia/Vivid"],
  provia: ["fuji", "slide", "@sim:Provia/Standard"],
  astia: ["fuji", "slide", "@sim:Astia/Soft"],
  cinestill: ["800t", "night", "tungsten", "cinema", "halation"],
  "800t": ["cinestill", "night", "tungsten"],
  vision3: ["kodak", "cinema", "cinematic", "eterna"],
  ilford: ["hp5", "delta", "fp4", "@bw"],
  hp5: ["ilford", "@bw", "push"],
  agfa: ["agfacolor", "vista", "apx"],
  lomography: ["lomo", "lomochrome"],
  // film simulations (settings-aware)
  "classic chrome": ["@sim:Classic Chrome", "chrome"],
  "classic neg": ["@sim:Classic Neg."],
  "classic negative": ["@sim:Classic Neg."],
  "nostalgic neg": ["@sim:Nostalgic Neg."],
  "nostalgic negative": ["@sim:Nostalgic Neg."],
  "reala ace": ["@sim:Reala Ace", "reala"],
  reala: ["@sim:Reala Ace"],
  "eterna bleach bypass": ["@sim:Eterna Bleach Bypass", "bleach"],
  "bleach bypass": ["@sim:Eterna Bleach Bypass", "bleach"],
  eterna: ["@sim:Eterna/Cinema", "@sim:Eterna Bleach Bypass", "cinematic"],
  "pro neg hi": ["@sim:Pro Neg. Hi"],
  "pro neg std": ["@sim:Pro Neg. Std"],
  "pro neg": ["@sim:Pro Neg. Hi", "@sim:Pro Neg. Std"],
  acros: ["@simprefix:Acros", "@bw", "b&w"],
  sepia: ["@sim:Sepia", "@bw"],
};

// Settings predicates on entry.recipe (and its precomputed tags).
export { warmth };
const hs = (r) => (r.highlight ?? 0) + (r.shadow ?? 0);
export const PREDICATES = {
  warm: (e) => e.tags.includes("warm") || warmth(e.recipe) >= 4,
  cool: (e) => e.tags.includes("cool") || warmth(e.recipe) <= -4,
  hicon: (e) => e.tags.includes("high-contrast") || hs(e.recipe) >= 3,
  locon: (e) => e.tags.includes("low-contrast") || hs(e.recipe) <= -2,
  faded: (e) => e.tags.includes("faded"),
  vibrant: (e) => e.tags.includes("vibrant") || (!isMono(e.recipe) && (e.recipe.color ?? 0) >= 3),
  bw: (e) => isMono(e.recipe) || e.tags.includes("b&w"),
  green: (e) => !isMono(e.recipe) && (e.recipe.wbBlue ?? 0) <= -4 && (e.recipe.wbRed ?? 0) <= 0, // green-ish shift
};

function evalPredicate(term, e) {
  const [name, arg] = term.slice(1).split(/:(.*)/s);
  if (name === "sim") return e.recipe.filmSim === arg;
  if (name === "simprefix") return (e.recipe.filmSim || "").startsWith(arg);
  if (name === "dr") return e.recipe.dynamicRange === arg;
  if (name === "sensor") return e.sensor === arg;
  return PREDICATES[name] ? PREDICATES[name](e) : false;
}

// ---------------------------------------------------------------------------
// Fuzzy helpers
// ---------------------------------------------------------------------------
/** Optimal-string-alignment distance with early exit once > max. */
export function editDistance(a, b, max = 2) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const prev2 = new Array(b.length + 1), prev = new Array(b.length + 1), cur = new Array(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    cur[0] = i;
    let rowMin = cur[0];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) cur[j] = Math.min(cur[j], prev2[j - 2] + 1);
      if (cur[j] < rowMin) rowMin = cur[j];
    }
    if (rowMin > max) return max + 1;
    for (let j = 0; j <= b.length; j++) { prev2[j] = prev[j]; prev[j] = cur[j]; }
  }
  return prev[b.length];
}
const maxDistFor = (len, loose) => (loose ? (len >= 5 ? 3 : len >= 4 ? 1 : 0) : len >= 8 ? 2 : len >= 5 ? 1 : 0);

// ---------------------------------------------------------------------------
// Index (built once per catalog array, cached)
// ---------------------------------------------------------------------------
const normKey = (s) => tokenize(s).join(" ");
const CONCEPT_INDEX = new Map(Object.entries(CONCEPTS).map(([k, v]) => [normKey(k), { key: k, terms: v }]));
const MAX_PHRASE = 4;
const camNorm = (m) => m.toLowerCase().replace(/[\s-]+/g, "");

const indexCache = new WeakMap();
export function buildIndex(catalog) {
  if (indexCache.has(catalog)) return indexCache.get(catalog);
  const vocab = new Map(); // token -> document frequency
  const docs = catalog.map((e) => {
    const name = new Set(tokenize(e.name));
    const title = new Set(tokenize(e.fullTitle));
    const tags = new Set((e.tags || []).flatMap((t) => [t, ...tokenize(t)]));
    const excerpt = new Set(tokenize(e.excerpt));
    const keywords = e.keywords || {};
    const cams = new Set((e.cameras || []).map(camNorm));
    const sim = new Set(tokenize(e.recipe?.filmSim || ""));
    const look = new Set(tokenize(e.lookSummary || "").filter((t) => !STOPWORDS.has(t)));
    const all = new Set([...name, ...title, ...tags, ...excerpt, ...Object.keys(keywords), ...sim]);
    for (const t of all) vocab.set(t, (vocab.get(t) || 0) + 1);
    return { e, name, title, tags, excerpt, keywords, cams, sim, look,
      nameStr: normKey(e.name), titleStr: normKey(e.fullTitle), excerptStr: normKey(e.excerpt) };
  });
  for (const k of CONCEPT_INDEX.keys()) if (!k.includes(" ")) vocab.set(k, vocab.get(k) || 0);
  const times = catalog.map((e) => Date.parse(e.date)).filter(Number.isFinite);
  const idx = { docs, vocab, vocabList: [...vocab.keys()], minT: Math.min(...times), maxT: Math.max(...times) };
  indexCache.set(catalog, idx);
  return idx;
}

// ---------------------------------------------------------------------------
// Query parsing
// ---------------------------------------------------------------------------
const CAMERA_RE = /\b(x100\s?(?:vi|v|f|t|s)?|x-?\s?(?:pro\s?[1-3]|t\s?\d{1,3}|e\s?[1-5]|h\s?2s|h\s?[12]|s\s?(?:10|20)|m\s?[15]|a\s?[1-7])|x70|xf10|gfx\s?\d+[a-z]*)\b/gi;
const SENSOR_RE = /\bx-?\s?trans\s?(v|iv|iii|ii|i|5|4|3|2|1)\b/gi;
const DR_RE = /\bdr\s?-?\s?(100|200|400|auto)\b/gi;
const ROMAN = { 5: "V", 4: "IV", 3: "III", 2: "II", 1: "I" };

function expansionsFor(conceptTerms, ownTokens) {
  const ex = ownTokens.map((t) => ({ term: t, w: 1 }));
  for (const t of conceptTerms) {
    if (t.startsWith("@")) ex.push({ term: t, w: 1 });
    else for (const tok of [normKey(t)]) if (tok) ex.push({ term: tok, w: 0.6 });
  }
  return ex;
}

/** Turn a query string into groups of weighted expansions. */
export function parseQuery(query, idx, { loose = false } = {}) {
  let q = String(query || "").toLowerCase();
  const groups = [];
  q = q.replace(CAMERA_RE, (m) => { groups.push({ label: m.trim(), ex: [{ term: "cam:" + camNorm(m), w: 1 }] }); return " "; });
  q = q.replace(SENSOR_RE, (m, g) => { const s = "X-Trans " + (ROMAN[g] || g.toUpperCase()); groups.push({ label: m.trim(), ex: [{ term: "@sensor:" + s, w: 1 }] }); return " "; });
  q = q.replace(DR_RE, (m, g) => { const v = g === "auto" ? "DR-Auto" : "DR" + g; groups.push({ label: m.trim(), ex: [{ term: "@dr:" + v, w: 1 }] }); return " "; });
  q = q.replace(/\bblack\s*(?:and|&)\s*white\b/g, " b&w ");

  const toks = tokenize(q).filter((t) => !STOPWORDS.has(t) && t !== "but");
  for (let i = 0; i < toks.length; ) {
    let matched = false;
    for (let n = Math.min(MAX_PHRASE, toks.length - i); n >= 1; n--) {
      const key = toks.slice(i, i + n).join(" ");
      const c = CONCEPT_INDEX.get(key);
      if (c) {
        // A phrase also matches its individual words, except generic ones ("film" in "film noir").
        const own = n === 1 ? [key] : [key, ...toks.slice(i, i + n).filter((t) => !SITE_WORDS.has(t) && t.length > 2)];
        groups.push({ label: c.key, ex: expansionsFor(c.terms, own) });
        i += n; matched = true; break;
      }
    }
    if (matched) continue;
    const t = toks[i++];
    groups.push(wordGroup(t, idx, loose));
  }
  return groups;
}

function wordGroup(t, idx, loose) {
  const ex = [{ term: t, w: 1 }];
  if (idx.vocab.get(t) > 0) return { label: t, ex };
  // Fuzzy: nearest concept key / vocabulary token.
  const max = maxDistFor(t.length, loose);
  let best = null;
  if (max > 0) {
    for (const v of idx.vocabList) {
      if (v.includes(" ")) continue;
      const d = editDistance(t, v, max);
      if (d <= max && (!best || d < best.d || (d === best.d && (idx.vocab.get(v) || 0) > (idx.vocab.get(best.v) || 0)))) best = { v, d };
    }
  }
  if (best) {
    const c = CONCEPT_INDEX.get(best.v);
    const w = best.d === 1 ? 0.9 : 0.75;
    ex.push({ term: best.v, w });
    if (c) for (const x of expansionsFor(c.terms, [])) ex.push({ term: x.term, w: x.w * w });
  }
  // Prefix: "snowb" -> "snowboard", "kodac" -> "kodachrome".
  const minPrefix = loose ? 2 : 3;
  if (t.length >= minPrefix) {
    const pre = idx.vocabList.filter((v) => v !== t && v.startsWith(t) && !v.includes(" "))
      .sort((a, b) => (idx.vocab.get(b) || 0) - (idx.vocab.get(a) || 0)).slice(0, 5);
    for (const v of pre) ex.push({ term: v, w: 0.6 });
  }
  return { label: t, ex, corrected: best?.v };
}

// ---------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------
const W = { name: 6, title: 4, tag: 4, camera: 5, sameSensor: 2, predicate: 5, excerpt: 2, kwBase: 1, kwMax: 1.5,
  phraseName: 10, phraseTitle: 6, phraseExcerpt: 3, recency: 1, extraExpansion: 0.3, look: 3 };
export const WEIGHTS = W;

// Field hits. "strong" = name, title, tag, film sim, look line, settings predicate or camera; body text
// (excerpt / keywords) alone is weak evidence for a related word (see scoreDoc).
function termHit(term, d) {
  if (term.startsWith("@")) { const ok = evalPredicate(term, d.e); return { s: ok ? W.predicate : 0, strong: ok }; }
  if (term.startsWith("cam:")) {
    const m = term.slice(4);
    if (d.cams.has(m)) return { s: W.camera, strong: true };
    const model = m.replace(/^x(pro|t|e|h|s|m|a)/, (_, g) => "X-" + (g === "pro" ? "Pro" : g.toUpperCase())).replace(/^x100/, "X100").toUpperCase().replace("X-PRO", "X-Pro");
    const sens = sensorForModel(model);
    const ok = !!sens && d.e.sensor === sens;
    return { s: ok ? W.sameSensor : 0, strong: ok };
  }
  let s = 0, strong = false;
  if (term.includes(" ")) { // multi-word expansion such as "pro 400h"
    if (d.nameStr.includes(term)) { s += W.name; strong = true; } else if (d.titleStr.includes(term)) { s += W.title; strong = true; }
    if (d.excerptStr.includes(term)) s += W.excerpt;
    return { s, strong };
  }
  if (d.name.has(term)) { s += W.name; strong = true; } else if (d.title.has(term)) { s += W.title; strong = true; }
  if (d.tags.has(term) || d.sim.has(term)) { s += W.tag; strong = true; }
  if (d.look.has(term)) { s += W.look; strong = true; }
  if (d.excerpt.has(term)) s += W.excerpt;
  else if (d.keywords[term]) s += W.kwBase + Math.min(W.kwMax, Math.log(d.keywords[term]));
  return { s, strong };
}
// The scene a group is about ("snowboarding" -> winter), from its own words.
const groupScene = (g) => sceneOf(g.label) ?? g.ex.filter((x) => x.w === 1).map((x) => sceneOf(x.term)).find(Boolean) ?? null;

function scoreDoc(d, groups, phrase, idx) {
  let sum = 0, hit = 0, strong = false;
  const matched = [];
  for (const g of groups) {
    // A seasonal word never matches a recipe about the opposite season (no summer recipes for "snowboarding"), and
    // on a recipe that isn't about the scene (its only link is a "winter" tag from "back in January") only the user's
    // own word counts, not the related ones.
    const scene = groupScene(g);
    if (scene && sceneConflicts(d.e, scene)) continue;
    const ownOnly = !!scene && !sceneFits(d.e, scene);
    // Group score = best expansion + 30% of the other expansions that also hit (capped at
    // 2× best), so a recipe matching snow AND winter AND ski beats one matching only winter.
    let best = 0, total = 0, bestStrong = false;
    for (const { term, w } of g.ex) {
      if (ownOnly && w < 1) continue;
      const h = termHit(term, d);
      const s = w * h.s;
      total += s;
      if (s > best) { best = s; bestStrong = h.strong || w >= 1; }
    }
    const gs = best > 0 ? Math.min(2 * best, best + W.extraExpansion * (total - best)) : 0;
    if (gs > 0) { sum += gs; hit++; matched.push(g.label); if (bestStrong) strong = true; }
  }
  if (!sum) return { score: 0, matched, strong: false };
  let score = sum * (0.4 + 0.6 * (hit / groups.length));
  if (phrase && phrase.includes(" ")) {
    if (d.nameStr.includes(phrase)) { score += W.phraseName; strong = true; }
    else if (d.titleStr.includes(phrase)) { score += W.phraseTitle; strong = true; }
    else if (d.excerptStr.includes(phrase)) score += W.phraseExcerpt;
  }
  const t = Date.parse(d.e.date);
  if (idx.maxT > idx.minT && Number.isFinite(t)) score += W.recency * (t - idx.minT) / (idx.maxT - idx.minT);
  return { score, matched, strong };
}

export function sensorFilter(sensor) {
  if (!sensor) return null;
  const list = Array.isArray(sensor) ? sensor : [sensor];
  const out = new Set();
  for (const s of list) {
    if (/^(xe5|x-e5|xtransv\+|v\+iv)$/i.test(String(s).replace(/\s/g, ""))) { out.add("X-Trans V"); out.add("X-Trans IV"); }
    else out.add(s);
  }
  return out;
}

const publicEntry = ({ keywords, ...rest }) => rest;

/**
 * Search the catalog.
 * @param catalog  array from data/fxw-catalog.json
 * @param query    free text
 * @param opts     { limit = 10, sensor: "X-Trans V" | ["X-Trans V", ...] | "xe5" }
 * @returns { query, groups, closest, missing, total, results: [entry + {score, matched}] }
 */
export function search(catalog, query, opts = {}) {
  const limit = opts.limit ?? 10;
  const idx = buildIndex(catalog);
  const allowed = sensorFilter(opts.sensor ?? (opts.xe5 ? "xe5" : null));
  const docs = allowed ? idx.docs.filter((d) => allowed.has(d.e.sensor)) : idx.docs;
  const phrase = tokenize(query).filter((t) => !STOPWORDS.has(t)).join(" ");

  const run = (loose) => {
    const groups = parseQuery(query, idx, { loose });
    const hitsPerGroup = new Map(groups.map((g) => [g.label, 0]));
    const scored = [];
    if (groups.length) for (const d of docs) {
      const r = scoreDoc(d, groups, phrase, idx);
      if (r.score > 0) { scored.push({ d, ...r }); r.matched.forEach((m) => hitsPerGroup.set(m, hitsPerGroup.get(m) + 1)); }
    }
    // Strong hits (name, title, tag, look, settings, or the user's own word) always rank above recipes that only
    // mention a related word in the body text.
    scored.sort((a, b) => (b.strong - a.strong) || b.score - a.score || (a.d.e.date < b.d.e.date ? 1 : -1));
    return { groups, scored, missing: [...hitsPerGroup].filter(([, n]) => n === 0).map(([l]) => l) };
  };

  let res = run(false), closest = false;
  if (!res.scored.length) { const loose = run(true); closest = true; if (loose.scored.length) res = { ...loose, missing: res.missing }; }
  let results = res.scored.slice(0, limit).map((s) => ({ ...publicEntry(s.d.e), score: Math.round(s.score * 100) / 100, matched: s.matched }));
  if (!results.length) results = docs.slice().sort((a, b) => (a.e.date < b.e.date ? 1 : -1)).slice(0, limit)
    .map((d) => ({ ...publicEntry(d.e), score: 0, matched: [] }));
  return {
    query,
    groups: res.groups.map((g) => ({ label: g.label, corrected: g.corrected, terms: g.ex.map((x) => x.term) })),
    closest,
    missing: res.missing,
    total: closest ? results.length : res.scored.length,
    results,
  };
}

// ---------------------------------------------------------------------------
// Catalog loading + CLI
// ---------------------------------------------------------------------------
export const DEFAULT_CATALOG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../data/fxw-catalog.json");
export function loadCatalog(file = DEFAULT_CATALOG) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function cli(argv) {
  const words = [];
  const opts = { limit: 10 };
  let json = false, file = DEFAULT_CATALOG;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--xe5") opts.sensor = "xe5";
    else if (a === "--sensor") opts.sensor = argv[++i];
    else if (a === "--limit" || a === "-n") opts.limit = Number(argv[++i]);
    else if (a === "--json") json = true;
    else if (a === "--catalog") file = path.resolve(argv[++i]);
    else words.push(a);
  }
  if (!words.length) {
    console.log('Usage: node search.mjs <query…> [--xe5] [--sensor "X-Trans IV"] [--limit N] [--json] [--catalog file]');
    process.exit(1);
  }
  const res = search(loadCatalog(file), words.join(" "), opts);
  if (json) { console.log(JSON.stringify(res, null, 2)); return; }
  console.log(`"${res.query}" -> ${res.groups.map((g) => g.label + (g.corrected ? `(~${g.corrected})` : "")).join(" + ")}` +
    `${res.closest ? "  [closest matches]" : ""}  (${res.total} hits${res.missing.length ? `; no match for: ${res.missing.join(", ")}` : ""})`);
  res.results.forEach((r, i) => {
    console.log(`${String(i + 1).padStart(2)}. ${r.name}  [${r.recipe.filmSim ?? "?"}, ${r.sensor ?? "?"}]  score ${r.score}`);
    console.log(`    ${r.url}`);
    console.log(`    tags: ${r.tags.join(", ")}`);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) cli(process.argv.slice(2));
