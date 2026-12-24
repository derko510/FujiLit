// Deterministic one-line look description from the recipe settings + tags.
// Never uses the post text, so it reads the same for every recipe with the same settings.

export const isMono = (r) => /^(Acros|Monochrome|Sepia)/.test(r?.filmSim || "");

/** Warmth: red-minus-blue WB shift plus a Kelvin term (a higher K setting renders warmer). */
export function warmth(r) {
  if (!r || isMono(r)) return 0;
  let w = (r.wbRed ?? 0) - (r.wbBlue ?? 0);
  if (r.wbMode === "Kelvin" && r.kelvin) w += (r.kelvin - 5500) / 500;
  if (r.wbMode === "Shade") w += 2;
  if (r.wbMode === "Incandescent" || r.wbMode === "Fluorescent 3") w -= 3;
  return w;
}

const SIM_FLAVOR = {
  "Classic Chrome": "Classic Chrome", "Classic Neg.": "Classic Neg.", "Nostalgic Neg.": "Nostalgic Neg.",
  "Reala Ace": "Reala Ace", "Provia/Standard": "Provia", "Velvia/Vivid": "Velvia", "Astia/Soft": "Astia",
  "Pro Neg. Hi": "Pro Neg. Hi", "Pro Neg. Std": "Pro Neg. Std", "Eterna/Cinema": "Eterna", "Eterna Bleach Bypass": "Eterna Bleach Bypass",
};

/**
 * Examples:
 *   "Warm, faded color with soft highlights and fine grain, built on Classic Neg."
 *   "High-contrast black and white with deep shadows and heavy grain (Acros+R)"
 */
export function lookSummary(entry) {
  const r = entry.recipe || {};
  const tags = new Set(entry.tags || []);
  const h = r.highlight ?? 0, s = r.shadow ?? 0, c = r.color ?? 0;

  // Contrast / tone-curve phrase.
  const tone = [];
  if (h + s >= 4) tone.push("punchy contrast");
  else if (h + s <= -3) tone.push("very soft, low contrast");
  else {
    if (h <= -1) tone.push("soft highlights");
    else if (h >= 2) tone.push("bright highlights");
    if (s >= 2) tone.push("deep shadows");
    else if (s <= -1) tone.push("lifted shadows");
  }
  if (!tone.length) tone.push("balanced contrast");

  const grain = r.grainRoughness === "Strong" ? (r.grainSize === "Large" ? "heavy grain" : "strong grain")
    : r.grainRoughness === "Weak" ? "fine grain" : null;
  const extras = [...tone, ...(grain ? [grain] : [])];
  const joined = extras.length > 1 ? extras.slice(0, -1).join(", ") + " and " + extras.at(-1) : extras[0];

  if (isMono(r)) {
    const base = r.filmSim === "Sepia" ? "Sepia-toned monochrome" : h + s >= 4 ? "High-contrast black and white" : h + s <= -2 ? "Soft black and white" : "Black and white";
    const toned = (r.monoWC ?? 0) > 0 ? ", warm-toned" : (r.monoWC ?? 0) < 0 ? ", cool-toned" : "";
    const monoExtras = extras.filter((x) => !(base !== "Black and white" && /contrast/.test(x)));
    const mj = !monoExtras.length ? "" : " with " + (monoExtras.length > 1 ? monoExtras.slice(0, -1).join(", ") + " and " + monoExtras.at(-1) : monoExtras[0]);
    return `${base}${toned}${mj} (${r.filmSim})`;
  }

  const w = warmth(r) + (tags.has("warm") && !tags.has("cool") ? 1 : 0) - (tags.has("cool") && !tags.has("warm") ? 1 : 0);
  const temp = w >= 6 ? "Very warm" : w >= 2.5 ? "Warm" : w <= -6 ? "Very cool" : w <= -2.5 ? "Cool" : "Neutral";
  const color = c >= 3 ? "vivid color" : c >= 1 ? "rich color" : c <= -3 ? "muted, faded color" : c <= -1 ? "subdued color" : "natural color";
  const sim = SIM_FLAVOR[r.filmSim];
  return `${temp}, ${color} with ${joined}${sim ? `, built on ${sim}` : ""}`;
}
