// Tokenising shared by the indexer (parse.mjs) and the search (search.mjs).
// It is deliberately simple so the C# backend can mirror it exactly.
//
//   1. lowercase; curly quotes -> straight; "&" kept inside "b&w"
//   2. split on anything that isn't a-z, 0-9, "&" or "+"; trim stray "&"/"+"
//   3. stem: "ies" -> "y" ("memories" -> "memory"); trailing "s" dropped when the
//      word is longer than 4 letters and doesn't end in "ss"/"us"/"is"
//      ("mountains" -> "mountain", "glass" stays). Nothing else.

export const STOPWORDS = new Set((
  "a an the and or but if of in on at to for from by with without into onto over under about as is are was were be " +
  "been being am it its it's this that these those there here than then so too very can could would should will " +
  "just also not no yes my me i we you your our they them their he she his her what which who whom when where why " +
  "how all any some more most much many such only own same other another each both few one two three like get got " +
  "make made use used using up down out off again once do does did doing have has had having lot really little bit " +
  "think thought know see seen look looks looked looking way well even still however because while though although " +
  "s t don didn isn wasn ve ll re d m"
).split(/\s+/));

// Words that appear in nearly every Fuji X Weekly post and carry no search signal.
export const SITE_WORDS = new Set((
  "fujifilm fuji recipe recipes film simulation simulations camera cameras photo photos photograph photographs " +
  "picture pictures image images jpeg jpegs camera-made captured shot shots setting settings weekly app patron x " +
  "post blog article example examples below above"
).split(/\s+/));

export function stem(t) {
  if (t.length > 4 && t.endsWith("ies")) return t.slice(0, -3) + "y";
  if (t.length > 4 && t.endsWith("s") && !/(ss|us|is)$/.test(t)) return t.slice(0, -1);
  return t;
}

/** Tokenise text into stemmed tokens (stopwords kept unless dropStop). */
export function tokenize(text, { dropStop = false } = {}) {
  const out = [];
  const s = String(text || "").toLowerCase().replace(/[‘’`]/g, "'").replace(/'/g, "");
  for (let tok of s.split(/[^a-z0-9&+]+/)) {
    tok = tok.replace(/^[&+]+|[&+]+$/g, "");
    if (!tok) continue;
    if (dropStop && STOPWORDS.has(tok)) continue;
    out.push(stem(tok));
  }
  return out;
}

/** Compact keyword map for a post body: top N tokens by count, stop/site words removed. */
export function keywordCounts(text, max = 80) {
  const counts = new Map();
  for (const t of tokenize(text, { dropStop: true })) {
    if (t.length < 3 || SITE_WORDS.has(t) || /^\d+$/.test(t) && t.length < 3) continue;
    counts.set(t, (counts.get(t) || 0) + 1);
  }
  return Object.fromEntries([...counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, max));
}
