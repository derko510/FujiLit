// Display names for sims and cover-photo choice. Mirrored in xe5-studio/Catalog/SimNames.cs (keep the two in step;
// the case table in names.test.mjs is the contract for both).
//
//   cleanName(name, fullTitle)  "PRO Negative 160C Film Simulation Recipe for Fujifilm X-Trans IV & X-Trans V" -> "PRO Negative 160C"
//                               "Using AI to Create Film Simulation Recipes + Urban Dreams X100V (X-Trans IV)" -> "Urban Dreams"
//   demoteTextImages(entry)     moves title graphics (a video post's title card) behind the photos

// A post-level prefix before " + " ("Using AI to Create Film Simulation Recipes + Urban Dreams").
const GENERIC_PREFIX = /\b(film simulations?|recipes?|using|creating|create|new|ai)\b/i;
// Camera / sensor wording that belongs to the post, not the recipe.
const CAMERA = String.raw`(?:X-?Trans\s*(?:V|IV|III|II|I)\b|X-?(?:Pro|[A-Z]{1,2})\s?\d+\w*|X100\w*|X\d{2,3}\b|GFX\s?\w+|XF\d+)`;
const CAMERA_RE = new RegExp(CAMERA, "i");
const TRAILING_CAMERA_RE = new RegExp(String.raw`(?:\s+(?:Fujifilm\s+)?${CAMERA})+\s*$`, "i");
const ONLY_CAMERA_RE = new RegExp(String.raw`^(?:Fujifilm\s+)?${CAMERA}$`, "i");
// Bare film-simulation names: "Provia Film Simulation Recipe (Fujichrome Sensia 100)" is named after the stock it emulates.
const FILM_SIM_RE = /^(?:provia|velvia|astia|acros|eterna|classic chrome|classic neg(?:ative|\.)?|pro neg\.? (?:hi|std)|nostalgic neg(?:ative|\.)?|reala ace|monochrome|sepia)$/i;
const FILM_STOCK_RE = /\b(kodak|fuji\w*|agfa\w*|ilford|cinestill|lomo\w*|polaroid|konica|ektachrome|kodachrome|portra|superia|sensia|apx|hp5|tri-?x)\b/i;
const QUOTES = /^[“"'‘](.+)[”"'’]$/;

const tidy = (s) => s.replace(/\s+/g, " ").replace(/^[\s\-–—:,;!?.]+|[\s\-–—:,;!?]+$/g, "").trim();

function strip(s) {
  let t = s.replace(/\s+/g, " ").trim();
  t = t.replace(/^\[Not\]\s*/i, "").replace(/^There[’']s a\s+/i, "").replace(/^My\s+/i, "");
  // "Recipe on the Fujifilm GFX100RF??!!", "Recipe for Fujifilm X-Trans IV & X-Trans V", ", a Fujifilm X-T5 (X-Trans V)"
  t = t.replace(/\s+(?:Film\s+Simulation\s+)?(?:Recipes?|Settings)\s+(?:on|for)\s+(?:the\s+)?(?:Fujifilm|X-?Trans|X-?\w*\d).*$/i, "");
  t = t.replace(/,?\s+(?:a|an|for)\s+(?:the\s+)?Fujifilm\b.*$/i, "");
  t = t.replace(/\s+for\s+(?:the\s+)?(?:Fujifilm\b|X-?Trans\b).*$/i, "");
  // "Film Simulation Recipe", "Recipe!", "Film Simulation Settings"
  t = t.replace(/\s*\b(?:Film\s+Simulation\s+)?(?:Recipes?|Settings)\b[!.]*/gi, " ");
  // "Kodacolor, Part 2" -> "Kodacolor (Part 2)"
  t = t.replace(/,\s*(Part\s+\d+(?:\s+of\s+\d+)?)\s*$/i, " ($1)");
  // Parentheticals: drop camera / sensor ones ("(For X-Trans III)", "(X-Trans IV)").
  t = t.replace(/\s*\(([^)]*)\)/g, (m, inner) => (CAMERA_RE.test(inner) || /^\s*for\b/i.test(inner) ? "" : m));
  t = tidy(t);
  // Camera models stuck on either end ("Urban Dreams X100V", "X-Trans IV Nostalgic Negative").
  t = t.replace(TRAILING_CAMERA_RE, "");
  if (!ONLY_CAMERA_RE.test(t)) t = t.replace(new RegExp(String.raw`^(?:Fujifilm\s+)?${CAMERA}\s+(?=\S)`, "i"), "");
  t = tidy(t);
  // "Provia (Fujichrome Sensia 100)" -> "Fujichrome Sensia 100"
  const fs = /^(.+?)\s*\(([^)]+)\)$/.exec(t);
  if (fs && FILM_SIM_RE.test(fs[1].trim()) && FILM_STOCK_RE.test(fs[2])) t = fs[2].trim();
  const q = QUOTES.exec(t);
  if (q) t = q[1].trim();
  return tidy(t);
}

/** Clean a recipe's display name. `name` is what parseTitle gave; `fullTitle` the post title (used when name is unusable). */
export function cleanName(name, fullTitle = "") {
  const original = String(name || "").trim();
  let s = original;
  // "Two Fujifilm X-Trans IV Film Simulation Recipes: Expired Slide + Expired Slide v2"
  const colon = /\bRecipes?\s*:\s*(.+)$/i.exec(s);
  if (colon) s = colon[1];
  // "Sepia: The Forgotten Film Simulation"
  const tagline = /^([^:]+):\s+.*\bFilm Simulation$/i.exec(s);
  if (tagline) s = tagline[1];
  // "A + B": the post's topic, then the recipe ("Using AI to Create Film Simulation Recipes + Urban Dreams"),
  // or two recipes in one post ("Expired Slide + Expired Slide v2": the first is this entry).
  const plus = s.split(/\s+\+\s+/);
  if (plus.length > 1) s = GENERIC_PREFIX.test(plus[0]) ? plus.slice(1).join(" + ") : plus[0];
  let out = strip(s);

  const title = String(fullTitle || "").replace(/\s+/g, " ").trim();
  // A question or a bare camera / film-sim heading isn't a recipe name; look in the full title.
  const unusable = (x) => !x || /\?[!?]*$/.test(x) || ONLY_CAMERA_RE.test(x) || /^Fujifilm(?:\s+(?:Provia|Velvia|Astia|Acros|Eterna))?$/i.test(x);
  if ((unusable(s.trim()) && !/^There[’']s a\b/i.test(s)) || unusable(out)) {
    const or = /\bOr,\s+(?:My\s+)?(.+?)\s+Recipe\b/i.exec(title);
    const parts = title.split(/\s+[—–]\s+|\s+-{1,2}\s+/).map((p) => p.trim());
    const named = parts.slice(1).find((p) => !GENERIC_PREFIX.test(p) && !/fujifilm|\?$/i.test(p) && !ONLY_CAMERA_RE.test(p));
    const after = /:\s*([^:]+)$/.exec(title);
    if (or) out = strip(or[1]);
    else if (named) out = strip(named);
    else if (after) out = strip(after[1].replace(/\bFilm Simulation\b/i, ""));
  }
  return out || original;
}

/** True for an image that is likely a title graphic rather than a photo: a video post's cover card, or a filename that says so. */
export function isTextImage(entry, img, index) {
  const file = decodeURIComponent(String(img?.src || "").split("?")[0].split("/").pop() || "");
  if (/(title[-_ ]?card|youtube|thumbnail[-_]?card|banner|logo|infographic|cheat[-_ ]?sheet|screen[-_ ]?shot)/i.test(file)) return true;
  if (/(title[- ]?card|screenshot|infographic)/i.test(img?.alt || "")) return true;
  const video = (entry.tags || []).includes("video") || /\bvideo recipe\b/i.test(entry.fullTitle || "");
  return index === 0 && video;
}

/** Move title graphics behind the photos (never drops one, so a sim keeps its only image). Returns the entry. */
export function demoteTextImages(entry) {
  const imgs = entry.images || [];
  if (imgs.length < 2) return entry;
  const text = imgs.map((im, i) => isTextImage(entry, im, i));
  if (!text.some(Boolean) || text.every(Boolean)) return entry;
  entry.images = [...imgs.filter((_, i) => !text[i]), ...imgs.filter((_, i) => text[i])];
  entry.image = entry.images[0].src;
  return entry;
}
