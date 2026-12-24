// De-duplicate recipes (Fuji X Weekly reposts recipes, e.g. updated "v2" posts).
//
// Two records are the SAME recipe when their settings fingerprints match:
//   filmSim, grainRoughness, grainSize, colorChrome, colorChromeFxBlue, wbMode, kelvin,
//   wbRed, wbBlue, dynamicRange, highlight, shadow, color, sharpness, highIsoNR, clarity
// A fingerprint is only trusted when it has a film sim and at least 9 non-null fields,
// so sparse old recipes (X-Trans I/II with no grain/chrome/clarity) don't collide by accident.
//
// Merge: keep the NEWEST post (the latest version) as primary; append the older posts
// to `sources` (so every "View original" link still works), union tags/cameras, fill
// photos up to 12 (primary's first), sum keyword counts, and list merged ids in duplicateIds.
//
// Pass 2 (versions): records whose names match once "v2"/"v3"/"Recipe"/"Film Simulation"
// are stripped, with the same film sim AND sensor, are updated reposts of one recipe:
// merged the same way (newest kept). Same name on a different sensor is a deliberate
// per-sensor variant and stays separate.
//
// Names one letter apart (same numbers, film sim and sensor) with different settings
// are NOT merged; they're returned as `review` pairs for a human to look at.

import { lookSummary } from "./looks.mjs";

export const FINGERPRINT_FIELDS = ["filmSim", "grainRoughness", "grainSize", "colorChrome", "colorChromeFxBlue", "wbMode",
  "kelvin", "wbRed", "wbBlue", "dynamicRange", "highlight", "shadow", "color", "sharpness", "highIsoNR", "clarity"];
const MIN_FIELDS = 9;

export function fingerprint(recipe) {
  if (!recipe?.filmSim) return null;
  const vals = FINGERPRINT_FIELDS.map((k) => recipe[k] ?? null);
  if (vals.filter((v) => v !== null).length < MIN_FIELDS) return null;
  return vals.map((v) => (v === null ? "-" : String(v))).join("|");
}

const imgKey = (u) => (u || "").split("?")[0].replace(/^https?:\/\/(i\d\.wp\.com\/)?/, "").replace(/-\d+x\d+(?=\.\w+$)/, "");

function merge(primary, other, { unionTags = true } = {}) {
  const m = { ...primary };
  const seenSrc = new Set((m.sources || []).map((s) => s.url));
  m.sources = [...(m.sources || []), ...(other.sources || []).filter((s) => !seenSrc.has(s.url))];
  m.duplicateIds = [...new Set([...(m.duplicateIds || []), other.id, ...(other.duplicateIds || [])])].filter((id) => id !== m.id);
  if (unionTags) m.tags = [...new Set([...(m.tags || []), ...(other.tags || [])])];
  m.cameras = [...new Set([...(m.cameras || []), ...(other.cameras || [])])];
  const seenImg = new Set((m.images || []).map((i) => imgKey(i.src)));
  m.images = [...(m.images || [])];
  for (const img of other.images || []) {
    if (m.images.length >= 12) break;
    if (!seenImg.has(imgKey(img.src))) { m.images.push(img); seenImg.add(imgKey(img.src)); }
  }
  m.image = m.images[0]?.src ?? m.image ?? other.image;
  m.sensor ??= other.sensor;
  if (!m.excerpt && other.excerpt) m.excerpt = other.excerpt;
  const kw = { ...(m.keywords || {}) };
  for (const [k, v] of Object.entries(other.keywords || {})) kw[k] = (kw[k] || 0) + v;
  m.keywords = Object.fromEntries(Object.entries(kw).sort((a, b) => b[1] - a[1]).slice(0, 100));
  m.lookSummary = lookSummary(m);
  return m;
}

const normName = (n) => (n || "").toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "")
  .replace(/\b(v\d+|version \d+|recipe|film|simulation|fujifilm|the|a)\b/g, "").replace(/[^a-z0-9]+/g, "");

function lev(a, b) {
  if (Math.abs(a.length - b.length) > 2) return 3;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}

/**
 * @param entries catalog entries (any order)
 * @returns { catalog (newest first), merged: number of records folded into another, groups: [{keptId, mergedIds}], review: [{a, b, names, filmSim}] }
 */
export function dedupe(entries) {
  const byDate = [...entries].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : String(b.id).localeCompare(String(a.id)))); // newest first
  const byFp = new Map();
  const out = [];
  const groups = new Map();
  let merged = 0;
  for (const e of byDate) {
    const fp = fingerprint(e.recipe);
    const hit = fp && byFp.get(fp);
    if (hit) {
      const idx = out.indexOf(hit);
      const m = merge(hit, e);
      out[idx] = m;
      byFp.set(fp, m);
      merged += 1 + (e.duplicateIds?.length || 0);
      const g = groups.get(m.id) || [];
      g.push(e.id, ...(e.duplicateIds || []));
      groups.set(m.id, g);
    } else {
      out.push(e);
      if (fp) byFp.set(fp, e);
    }
  }
  // Pass 2 — versions: same name once "v2"/"v3" is stripped, same film sim AND same
  // sensor = an updated repost of one recipe. Keep the newest; older posts go to sources.
  // (Same name on a different sensor is a deliberate per-sensor variant and is kept.)
  const versions = [];
  const byName = new Map();
  const slots = [];
  // "Generation" = which of clarity / CC FX Blue / Color Chrome exist. Posts for X-T3/X-T30
  // (no clarity) vs X-T4-era (clarity) share a sensor label but are per-camera variants.
  const gen = (r) => [r.clarity, r.colorChromeFxBlue, r.colorChrome].map((v) => (v == null ? 0 : 1)).join("");
  const DAY = 86400000;
  for (const e of out) { // still newest first
    const key = `${normName(e.name)}|${e.recipe.filmSim}|${e.sensor}|${gen(e.recipe)}`;
    let kept = e.sensor && normName(e.name).length >= 4 ? byName.get(key) : null;
    // Published within 3 days of each other (e.g. "v1" and "v2" posted together) = a deliberate pair.
    if (kept && Math.abs(Date.parse(kept.e.date) - Date.parse(e.date)) < 3 * DAY) kept = null;
    if (kept) {
      const m = merge(kept.e, e, { unionTags: false }); // older settings differ: keep the newest post's tags
      kept.e = m;
      versions.push({ keptId: m.id, mergedId: e.id, names: [m.name, e.name] });
      merged += 1 + (e.duplicateIds?.length || 0);
      const g = groups.get(m.id) || [];
      g.push(e.id, ...(e.duplicateIds || []));
      groups.set(m.id, g);
    } else {
      const slot = { e };
      if (e.sensor && !byName.has(key)) byName.set(key, slot);
      slots.push(slot);
    }
  }
  const kept = slots.map((s) => s.e);

  // Near-identical names (one letter apart, same numbers), same film sim and sensor,
  // different settings -> flag for review only.
  const review = [];
  const digits = (s) => (s.match(/\d+/g) || []).join(",");
  for (let i = 0; i < kept.length; i++) {
    const a = kept[i], na = normName(a.name);
    if (na.length < 8) continue;
    for (let j = i + 1; j < kept.length; j++) {
      const b = kept[j];
      if (a.recipe.filmSim !== b.recipe.filmSim || a.sensor !== b.sensor) continue;
      const nb = normName(b.name);
      if (nb.length >= 8 && na !== nb && digits(na) === digits(nb) && lev(na, nb) <= 1)
        review.push({ a: a.id, b: b.id, names: [a.name, b.name], filmSim: a.recipe.filmSim });
    }
  }
  const catalog = kept.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : String(b.id).localeCompare(String(a.id))));
  return { catalog, merged, versions, groups: [...groups].map(([keptId, mergedIds]) => ({ keptId, mergedIds })), review };
}
