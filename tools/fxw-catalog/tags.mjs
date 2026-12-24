// Tag rules for the Fuji X Weekly catalog. Each rule adds one or more tags when
// ANY of its conditions match:
//
//   title:  regex tested on the post title only
//   text:   regex tested on title + intro prose (one hit is enough) and on the
//           example-photo captions (needs 2+ hits, so one stray caption word
//           like "Winter Park" doesn't tag the whole recipe)
//   min:    body hits needed for `text` (default 1)
//   recipe: predicate on the parsed settings (r = entry.recipe)
//
// All regexes are case-insensitive and use word boundaries ("spring" does not
// match "Hot Springs"). Keep this table small and readable; search.mjs expands
// queries with synonyms, so tags only need the canonical word.

import { isMono, warmth } from "./looks.mjs";
const hs = (r) => (r.highlight ?? 0) + (r.shadow ?? 0);
const redShift = (r) => (r.wbRed ?? 0) - (r.wbBlue ?? 0);

export const TAG_RULES = [
  // ---- Look ---------------------------------------------------------------
  { tags: ["b&w"], text: /\b(b&w|b\/w|black[- ]and[- ]white|monochrome|monochromatic)\b/, recipe: isMono },
  // User rule: Kelvin <= 4000 with a red shift reads warm. A strong red-over-blue
  // shift, a high Kelvin value or Shade WB also warms the image.
  { tags: ["warm"], min: 2, text: /\b(warm|warmer|warmth|golden|amber)\b/,
    recipe: (r) => !isMono(r) && ((r.kelvin != null && r.kelvin <= 4000 && (r.wbRed ?? 0) > 0) || redShift(r) >= 5 || (r.kelvin ?? 0) >= 6300 || r.wbMode === "Shade") },
  // Low Kelvin without a compensating red shift, or a strong blue shift, reads cool.
  { tags: ["cool"], text: /\b(cool|cooler|cold|blue tones?|teal|icy)\b/,
    recipe: (r) => !isMono(r) && ((r.kelvin != null && r.kelvin <= 4000 && (r.wbRed ?? 0) <= 0) || redShift(r) <= -4 || /^Fluorescent/.test(r.wbMode || "")) },
  { tags: ["faded"], text: /\b(faded|muted|washed[- ]out|matte|desaturated|pastel)\b/,
    recipe: (r) => !isMono(r) && ((r.color ?? 0) <= -2 || ((r.highlight ?? 0) <= -1 && (r.shadow ?? 0) <= -1 && (r.color ?? 0) <= 0)) },
  { tags: ["vibrant"], min: 2, text: /\b(vibrant|vivid|saturated|punchy|bold colou?rs?)\b/,
    recipe: (r) => !isMono(r) && ((r.color ?? 0) >= 3 || r.filmSim === "Velvia/Vivid") },
  { tags: ["high-contrast"], text: /\b(high[- ]contrast|contrasty|punchy|gritty)\b/, recipe: (r) => hs(r) >= 3 },
  { tags: ["low-contrast"], text: /\b(low[- ]contrast|soft contrast|flat)\b/, recipe: (r) => hs(r) <= -2 },
  { tags: ["kodak"], title: /\b(kodak|portra|ektar|gold|ektachrome|kodachrome|tri-?x|t-?max|vision ?3|colou?rplus|ultramax|vericolor|elite chrome|aerochrome|plus-?x|500t|250d|50d|200t)\b/,
    min: 2, text: /\bkodak\b/ },
  { tags: ["fuji"], title: /\b(fujicolor|fujichrome|superia|velvia|provia|astia|pro 400h|400h|natura|reala|c200|fujifilm 200|eterna|acros|neopan|sensia|xtra)\b/ },
  { tags: ["cinematic"], title: /\b(cine|cinema|cinestill|vision ?3|500t|250d|50d|800t|movie|film noir)\b/,
    text: /\b(cinematic|cinema|movie|motion picture|hollywood)\b/, recipe: (r) => /^Eterna/.test(r.filmSim || "") },
  { tags: ["vintage"], text: /\b(vintage|retro|nostalgic|nostalgia|expired|old[- ]school|aged|antique|19[2-8]0s|'[5-8]0s)\b/,
    recipe: (r) => r.filmSim === "Nostalgic Neg." || r.filmSim === "Sepia" },

  // ---- Activity / scene ---------------------------------------------------
  { tags: ["snow"], text: /\b(snow|snowy|snowfall|snowing|skiing|ski|snowboard\w*|blizzard)\b/ },
  { tags: ["winter"], text: /\b(winter|wintry|wintertime|snow|snowy|frost|frosty|christmas|december|january)\b/ },
  { tags: ["ski", "snowboard"], text: /\b(ski|skis|skiing|skier|snowboard\w*|ski resort|slopes)\b/ },
  { tags: ["beach"], text: /\b(beach|beaches|ocean|seaside|coast|coastal|surf|surfing|shore|seashore|tropical)\b/ },
  { tags: ["summer"], text: /\b(summer|summertime|sunny|sunshine|hot day|july|august)\b/ },
  { tags: ["night"], title: /\b(night|neon|800t|500t|tungsten|nocturne|midnight)\b/,
    text: /\b(night|nighttime|night-time|neon|after dark|low[- ]light|nocturnal|city lights)\b/ },
  { tags: ["street"], text: /\b(street|streets|urban|city|downtown)\b/ },
  { tags: ["portrait"], text: /\b(portrait|portraits|portraiture|skin[- ]tones?|people|faces)\b/ },
  { tags: ["travel"], text: /\b(travel|travels|traveling|travelling|vacation|trip|journey|holiday)\b/ },
  { tags: ["landscape"], text: /\b(landscape|landscapes|mountain|mountains|nature|scenic|vista|desert|forest|canyon|national park)\b/ },
  { tags: ["indoor"], text: /\b(indoor|indoors|interior|interiors|tungsten|incandescent)\b/,
    recipe: (r) => r.wbMode === "Incandescent" },
  { tags: ["autumn"], text: /\b(autumn|fall colou?rs?|fall foliage|foliage|october|november)\b/ },
  { tags: ["spring"], text: /\b(spring|springtime|blossom|blossoms|bloom|blooming|cherry blossom)\b/ },
  { tags: ["video"], title: /\bvideo\b/ },
];

const count = (re, s) => (s.match(new RegExp(re.source, "gi")) || []).length;

/**
 * Derive searchable tags for a parsed entry.
 * @param entry  catalog entry (needs name, fullTitle, recipe, sensor)
 * @param text   { title, prose, captions } plain text from the post
 */
export function deriveTags(entry, text = {}) {
  const r = entry.recipe || {};
  const title = text.title ?? entry.fullTitle ?? entry.name ?? "";
  const body = `${title}\n${text.prose ?? entry.excerpt ?? ""}`;
  const captions = text.captions ?? "";
  const tags = new Set();
  for (const rule of TAG_RULES) {
    const hit =
      (rule.title && count(rule.title, title) > 0) ||
      (rule.text && (count(rule.text, body) >= (rule.min ?? 1) || count(rule.text, captions) >= 2)) ||
      (rule.recipe && rule.recipe(r));
    if (hit) rule.tags.forEach((t) => tags.add(t));
  }
  // Contradictions (both words appear in the prose): let the settings decide.
  if (tags.has("high-contrast") && tags.has("low-contrast")) tags.delete(hs(r) >= 0 ? "low-contrast" : "high-contrast");
  if (tags.has("warm") && tags.has("cool")) tags.delete(warmth(r) >= 0 ? "cool" : "warm");
  // Structural tags: film simulation family and sensor generation.
  if (r.filmSim) tags.add(r.filmSim.toLowerCase().replace(/[./]/g, " ").replace(/\s+/g, " ").trim());
  if (entry.sensor) tags.add(entry.sensor.toLowerCase());
  return [...tags];
}
