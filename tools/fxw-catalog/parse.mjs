// Parser for Fuji X Weekly recipe posts (WordPress.com public API post objects).
// Pure functions, no I/O, so build.mjs and the tests share exactly the same logic.

import { deriveTags } from "./tags.mjs";
import { keywordCounts } from "./text.mjs";
import { lookSummary } from "./looks.mjs";
import { SOURCES } from "./sources.mjs";
import { cleanName, demoteTextImages } from "./names.mjs";

// ---------------------------------------------------------------------------
// HTML -> text helpers
// ---------------------------------------------------------------------------

const NAMED_ENTITIES = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", hellip: "…",
  ndash: "–", mdash: "—", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”",
  times: "×", deg: "°", minus: "−", prime: "′", Prime: "″", frac12: "½",
  eacute: "é", egrave: "è", aacute: "á", agrave: "à", ouml: "ö", uuml: "ü", auml: "ä",
  ntilde: "ñ", ccedil: "ç", copy: "©", reg: "®", trade: "™", bull: "•", middot: "·",
};

export function decodeEntities(s) {
  if (!s) return "";
  // Run twice so double-encoded strings such as "&amp;#8217;" come out right.
  for (let i = 0; i < 2; i++) {
    s = s.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (m, e) => {
      if (e[0] === "#") {
        const cp = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isFinite(cp) && cp > 0 && cp < 0x110000 ? String.fromCodePoint(cp) : m;
      }
      return NAMED_ENTITIES[e] ?? NAMED_ENTITIES[e.toLowerCase()] ?? m;
    });
  }
  return s;
}

const stripTags = (s) => s.replace(/<[^>]+>/g, "");
const clean = (s) => decodeEntities(stripTags(s)).replace(/[   ]/g, " ").replace(/\s+/g, " ").trim();

/** A photo caption line, e.g. "Seats – Hot Springs, AR – Fujifilm X-E4 – Magenta Negative". */
export function isCaptionLine(line) {
  if (line.length > 160) return false;
  const dashes = (line.match(/\s[–—-]\s/g) || []).length;
  return dashes >= 2 && /(Fujifilm|Fuji\b|X100|X-[A-Z0-9]|GFX|X70|XF\d)/.test(line);
}

/**
 * Split post HTML into plain-text lines, one per <p>/<br>/<li>/heading.
 * Figure captions are returned separately so they don't pollute the excerpt.
 */
export function htmlToLines(html) {
  html = (html || "").replace(/<(script|style)[\s\S]*?<\/\1>/gi, "");
  const captions = [];
  html = html.replace(/<figcaption[^>]*>([\s\S]*?)<\/figcaption>/gi, (_, c) => {
    const t = clean(c);
    if (t) captions.push(t);
    return "\n";
  });
  html = html.replace(/<figure[\s\S]*?<\/figure>/gi, "\n");
  const text = html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|li|h[1-6]|div|blockquote|tr|ul|ol)>/gi, "\n")
    .replace(/<(p|li|h[1-6]|div)(\s[^>]*)?>/gi, "\n");
  const lines = [];
  for (const raw of text.split("\n")) {
    const l = clean(raw);
    if (!l) continue;
    if (isCaptionLine(l)) captions.push(l);
    else lines.push(l);
  }
  return { lines, captions };
}

export function firstImage(html) {
  const m = /<img\b[^>]*?\ssrc\s*=\s*["']([^"']+)["']/i.exec(html || "");
  return m ? decodeEntities(m[1]) : null;
}

const attr = (tag, name) => {
  const m = new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, "i").exec(tag);
  return m ? decodeEntities(m[2] ?? m[3]) : null;
};
const SKIP_IMG = /(icon|logo|badge|avatar|gravatar|button|banner|app-store|google-play|play-store|patreon|kofi|ko-fi|emoji|spinner|pixel|sprite|signature|qr-?code)/i;
const isPhoton = (u) => /^https?:\/\/(i\d\.wp\.com|[^/]+\.files\.wordpress\.com)\//i.test(u);
/** WordPress Photon/.files URLs accept ?w=N; build a resized variant, else null. */
function photonResize(u, w) {
  if (!isPhoton(u)) return null;
  const [base, q = ""] = u.split("?");
  const keep = q.split("&").filter((p) => p && !/^(w|h|resize|fit|crop)=/i.test(p));
  return `${base}?${[`w=${w}`, ...keep].join("&")}`;
}
const baseKey = (u) => u.split("?")[0].replace(/-\d+x\d+(?=\.\w+$)/, "").replace(/^https?:\/\/i\d\.wp\.com\//, "https://");

/**
 * Sample photos from a post body: [{src, thumb, width, height, alt}], max `max`.
 * Skips icons/logos/app badges, images under ~400 px, extreme banners, and images
 * that link somewhere other than an image file (affiliate products, "see also" thumbnails).
 * src = largest srcset candidate up to 1600 px; thumb = candidate nearest 600 px
 * (or a Photon ?w=600 URL), null if neither is available.
 */
export function extractImages(html, max = 12, opts = {}) {
  const { host = null, photon = null, rank = null, cover = null } = opts;
  const out = [];
  const seen = new Set();
  const re = /(?:<a\b([^>]*)>\s*)?(<img\b[^>]*>)/gi;
  for (const m of (html || "").matchAll(re)) {
    if (!rank && out.length >= max) break;
    const tag = m[2];
    const href = m[1] ? attr(" " + m[1], "href") : null;
    if (href && !/\/wp-content\/uploads\/|\.(jpe?g|png|webp|gif)(\?|$)|i\d\.wp\.com|files\.wordpress\.com/i.test(href) &&
        !(attr(tag, "data-permalink") && href === attr(tag, "data-permalink"))) continue;
    let src = attr(tag, "src") || attr(tag, "data-src");
    if (!src || /^data:/.test(src)) continue;
    if (host && src.startsWith("//")) src = "https:" + src;
    else if (host && src.startsWith("/")) src = host + src;
    if (/bhphotovideo|amazon\.|amzn|affiliate|doubleclick|adsystem/i.test(src)) continue;
    if (SKIP_IMG.test(src.split("?")[0]) || SKIP_IMG.test(attr(tag, "class") || "")) continue;
    const orig = (attr(tag, "data-orig-size") || "").split(",").map(Number);
    let ow = orig[0] || Number(attr(tag, "width")) || null;
    let oh = orig[1] || Number(attr(tag, "height")) || null;
    if (ow && ow < 400) continue;
    if (oh && oh < 250) continue;
    if (ow && oh && (ow / oh > 3 || oh / ow > 3)) continue;
    if (/\.png(\?|$)/i.test(src) && (!ow || ow < 600)) continue; // small PNGs are UI art, not photos
    const key = baseKey(src);
    if (seen.has(key)) continue;
    seen.add(key);

    const cands = (attr(tag, "srcset") || "").split(/,\s+(?=https?:)/).map((c) => {
      const [u, d] = c.trim().split(/\s+/);
      return { u, w: parseInt(d, 10) };
    }).filter((c) => c.u && c.w > 0);
    let best = null, thumb = null;
    if (cands.length) {
      best = cands.filter((c) => c.w <= 1700).sort((a, b) => b.w - a.w)[0] ?? cands.sort((a, b) => a.w - b.w)[0];
      thumb = cands.filter((c) => c.w >= 450).sort((a, b) => Math.abs(a.w - 600) - Math.abs(b.w - 600))[0] ?? null;
    }
    let width = ow, height = oh, finalSrc = best?.u ?? src;
    if (!best) {
      const origFile = attr(tag, "data-orig-file");
      if (origFile && (!ow || ow <= 1700)) finalSrc = origFile;
      else if (ow > 1700 && photonResize(src, 1600)) { finalSrc = photonResize(src, 1600); }
    }
    const scaleTo = (w) => (ow && oh && w ? { width: w, height: Math.round((oh * w) / ow) } : { width: ow, height: oh });
    if (best) ({ width, height } = scaleTo(Math.min(best.w, ow || best.w)));
    else if (ow > 1700) ({ width, height } = scaleTo(1600));
    if (photon && !best) finalSrc = photon(src, 1600);
    let thumbSrc = thumb && thumb.u !== finalSrc ? thumb.u : photon ? photon(src, 600) : null;
    if (!thumbSrc && (!ow || ow > 700)) thumbSrc = photonResize(finalSrc, 600);
    const alt = (attr(tag, "alt") || attr(tag, "data-image-caption") || "").replace(/<[^>]+>/g, "").trim() || null;
    const altClean = alt && !/^[\w.-]+$/.test(alt) ? alt : null; // drop filename-style alts
    out.push({ src: finalSrc, thumb: thumbSrc, width: width || null, height: height || null, alt: altClean });
  }
  if (cover) {
    const src = host && cover.startsWith("/") ? host + cover : cover;
    const k = baseKey(src);
    const i = out.findIndex((o) => baseKey(o.src) === k);
    const item = i >= 0 ? out.splice(i, 1)[0] : { src: photon ? photon(src, 1600) : src, thumb: photon ? photon(src, 600) : photonResize(src, 600), width: null, height: null, alt: null };
    out.unshift(item);
  }
  if (rank) {
    const head = cover ? out.slice(0, 1) : [];
    const rest = out.slice(head.length).map((o, i) => ({ o, i, r: rank(o) })).sort((a, b) => a.r - b.r || a.i - b.i).map((x) => x.o);
    return [...head, ...rest].slice(0, max);
  }
  return out.slice(0, max);
}

// ---------------------------------------------------------------------------
// Settings-block labels
// ---------------------------------------------------------------------------

// label text (lowercased, normalised) -> field key. "core" labels count towards
// recognising a block; "extra" labels may sit inside a block but are ignored.
const LABELS = [
  [/^film simulation$/, "filmSim"],
  [/^(monochromatic colou?r( \(toning\))?|(b&w )?toning|mono(chrome)? colou?r)$/, "mono"],
  [/^grain( effect)?$/, "grain"],
  [/^colou?r chrome (effect )?(fx )?blue$|^colou?r chrome fx blue$|^col\.? chr\.? (fx )?blue$/, "colorChromeFxBlue"],
  [/^colou?r chrome( effect)?$|^col\.? chr\.?( effect)?$/, "colorChrome"],
  [/^white balance$/, "wb"],
  [/^dynamic range$/, "dynamicRange"],
  [/^d-?range priority( \(dr-?p\))?$/, "dRangePriority"],
  [/^high?t?lights?( tone)?$/, "highlight"], // also the "Hightlight" typo
  [/^shadows?( tone)?$/, "shadow"],
  [/^highlights? (&|and) shadows?$/, "highlightShadow"],
  [/^tone curve$/, "toneCurve"],
  [/^colou?r$/, "color"],
  [/^sharpness|^sharpening$|^sharpeness$/, "sharpness"],
  [/^(high iso nr|noise[- ]reduction|high iso noise reduction|nr|iso n\.? ?r\.?)$/, "highIsoNR"],
  [/^clarity$/, "clarity"],
  [/^iso$/, "iso"],
  [/^exposure( compensation)?$|^ev( comp\.?| compensation)?$/, "exposureComp"],
];
const EXTRA_LABELS = /^(interframe nr|smooth skin( effect)?|long exposure nr|colou?r space|filters?|tone|lens modulation optimizer)$/;
const CORE_KEYS = new Set(["filmSim", "grain", "colorChrome", "colorChromeFxBlue", "wb", "dynamicRange", "highlight",
  "shadow", "color", "sharpness", "highIsoNR", "clarity", "iso", "exposureComp", "mono", "dRangePriority",
  "highlightShadow", "toneCurve"]);

function classifyLine(line) {
  const m = /^([A-Za-z][A-Za-z .&()\-/+]{0,45}?)\s*:\s*(.*)$/.exec(line);
  if (!m) return null;
  const label = m[1].toLowerCase().replace(/\s+/g, " ").trim();
  for (const [re, key] of LABELS) if (re.test(label)) return { key, value: m[2].trim(), label: m[1] };
  if (EXTRA_LABELS.test(label)) return { key: null, value: m[2].trim(), label: m[1] };
  return null;
}

/** Find settings blocks: runs of consecutive "Label: value" lines with ≥ 5 core labels. */
export function findBlocks(lines) {
  const blocks = [];
  let i = 0;
  while (i < lines.length) {
    const c = classifyLine(lines[i]);
    if (!c) { i++; continue; }
    const start = i;
    const fields = [];
    while (i < lines.length) {
      const cc = classifyLine(lines[i]);
      if (!cc) break;
      fields.push(cc);
      i++;
    }
    const core = new Set(fields.filter((f) => f.key && CORE_KEYS.has(f.key)).map((f) => f.key));
    if (core.size >= 5) blocks.push({ start, end: i, fields });
  }
  return blocks;
}

// ---------------------------------------------------------------------------
// Value normalisers (FujiLit vocabulary — see xe5-studio/API.md)
// ---------------------------------------------------------------------------

export function normalizeFilmSim(raw) {
  if (!raw) return null;
  let s = raw.toLowerCase().replace(/[“”"’']/g, "").replace(/\s+/g, " ").trim();
  if (s.length > 70) return null;
  // "Acros (including +Ye, +R, or +G)" -> "acros"
  const noParen = s.replace(/\(.*?\)/g, "").replace(/\(.*$/, "").trim();
  const t = noParen || s;
  if (/^any\b/.test(t)) return null;
  if (/bleach/.test(t)) return "Eterna Bleach Bypass";
  if (/eterna|cinema/.test(t)) return "Eterna/Cinema";
  if (/classic neg/.test(t)) return "Classic Neg.";
  if (/classic chrome/.test(t)) return "Classic Chrome";
  if (/nostalgic/.test(t)) return "Nostalgic Neg.";
  if (/reala/.test(t)) return "Reala Ace";
  if (/pro ?neg\.? ?(hi|high)/.test(t)) return "Pro Neg. Hi";
  if (/pro ?neg\.? ?(std|standard)/.test(t)) return "Pro Neg. Std";
  if (/sepia/.test(t)) return "Sepia";
  const filt = /^(acros|mono(?:chrome)?)\s+(yellow|red|green)\s+filter/.exec(t); // film.recipes spelling
  if (filt) return (filt[1] === "acros" ? "Acros" : "Monochrome") + { yellow: "+Ye", red: "+R", green: "+G" }[filt[2]];
  const mono = /^(acros|monochrome)\s*(?:\+\s*(ye|y|r|g)\b)?/.exec(t);
  if (mono) {
    const base = mono[1] === "acros" ? "Acros" : "Monochrome";
    const f = mono[2] ? { ye: "+Ye", y: "+Ye", r: "+R", g: "+G" }[mono[2]] : "";
    return base + f;
  }
  if (/^provia|^standard|^std\b|provia\/st/.test(t)) return "Provia/Standard";
  if (/^velvia|^vivid/.test(t)) return "Velvia/Vivid";
  if (/^astia|^soft\b/.test(t)) return "Astia/Soft";
  return null;
}

export function parseNumber(raw) {
  if (raw == null) return null;
  const s = String(raw).replace(/[−–—]/g, "-");
  const m = /([+-]?\s?\d+(?:\.\d+)?)/.exec(s);
  if (!m) return null;
  const n = Number(m[1].replace(/\s/g, ""));
  return Number.isFinite(n) ? (Object.is(n, -0) ? 0 : n) : null;
}

/** First Off/Weak/Strong mentioned, e.g. "Strong (X-Trans IV), Weak (X-Trans V)" -> "Strong". */
export function parseStrength(raw) {
  const m = /\b(off|weak|strong)\b/i.exec(raw || "");
  return m ? m[1][0].toUpperCase() + m[1].slice(1).toLowerCase() : null;
}

export function parseGrain(raw) {
  const roughness = parseStrength(raw);
  if (!roughness) return { grainRoughness: null, grainSize: null };
  if (roughness === "Off") return { grainRoughness: "Off", grainSize: null };
  const size = /\b(small|large)\b/i.exec(raw);
  return { grainRoughness: roughness, grainSize: size ? size[1][0].toUpperCase() + size[1].slice(1).toLowerCase() : null };
}

export function parseWhiteBalance(raw) {
  const s = (raw || "").replace(/[−–—]/g, "-");
  const head = s.split(",")[0].toLowerCase();
  let wbMode = null, kelvin = null;
  const k = /(\d{4,5})\s*k\b/i.exec(s);
  if (k) { wbMode = "Kelvin"; kelvin = Number(k[1]); }
  else if (/white priority|keep white/.test(head)) wbMode = "Auto White Priority";
  else if (/ambi[ae]nce|atmosphere/.test(head)) wbMode = "Auto Ambience Priority";
  else if (/fluorescent\s*\(?1|daylight fluorescent/.test(head)) wbMode = "Fluorescent 1";
  else if (/fluorescent\s*\(?2|warm.white fluorescent|day white fluorescent/.test(head)) wbMode = "Fluorescent 2";
  else if (/fluorescent\s*\(?3|cool white/.test(head)) wbMode = "Fluorescent 3";
  else if (/incandescent|tungsten/.test(head)) wbMode = "Incandescent";
  else if (/underwater/.test(head)) wbMode = "Underwater";
  else if (/shade|cloudy/.test(head)) wbMode = "Shade";
  else if (/daylight|fine|sunlight|sunny/.test(head)) wbMode = "Daylight";
  else if (/\bauto\b|\bawb\b/.test(head)) wbMode = "Auto";
  const r = /([+-]?\d+(?:\.\d+)?)\s*R(?:ed)?\b/i.exec(s);
  const b = /([+-]?\d+(?:\.\d+)?)\s*B(?:lue)?\b/i.exec(s);
  return { wbMode, kelvin, wbRed: r ? parseNumber(r[1]) : null, wbBlue: b ? parseNumber(b[1]) : null };
}

export function parseDynamicRange(raw) {
  const s = (raw || "").toUpperCase();
  const out = { dynamicRange: null, dRangePriority: null };
  if (/D-?RANGE PRIORITY|DR-?P\b/.test(s)) {
    out.dRangePriority = /AUTO/.test(s) ? "Auto" : parseStrength(s);
    return out;
  }
  const m = /DR\s*-?\s*(100|200|400)\b|\b(100|200|400)\s*%/.exec(s);
  if (m) out.dynamicRange = "DR" + (m[1] || m[2]);
  else if (/AUTO/.test(s)) out.dynamicRange = "DR-Auto";
  return out;
}

export function parseMono(raw) {
  const s = (raw || "").replace(/[−–—]/g, "-");
  const wc = /WC\s*([+-]?\d+(?:\.\d+)?)|([+-]?\d+(?:\.\d+)?)\s*WC/i.exec(s);
  const mg = /MG\s*([+-]?\d+(?:\.\d+)?)|([+-]?\d+(?:\.\d+)?)\s*MG/i.exec(s);
  if (wc || mg) return { monoWC: wc ? parseNumber(wc[1] ?? wc[2]) : 0, monoMG: mg ? parseNumber(mg[1] ?? mg[2]) : 0 };
  if (/\boff\b/i.test(s)) return { monoWC: 0, monoMG: 0 };
  return { monoWC: null, monoMG: null };
}

const cleanStr = (s) => (s || "").replace(/\s+/g, " ").trim() || null;

const EMPTY_RECIPE = () => ({
  filmSim: null, monoWC: null, monoMG: null, grainRoughness: null, grainSize: null, colorChrome: null,
  colorChromeFxBlue: null, wbMode: null, kelvin: null, wbRed: null, wbBlue: null, dynamicRange: null,
  dRangePriority: null, highlight: null, shadow: null, color: null, sharpness: null, highIsoNR: null,
  clarity: null, iso: null, exposureComp: null,
});

/** Turn a block's fields (+ optional unlabeled film-sim header line) into a recipe object. */
export function parseBlockFields(fields, headerLine) {
  const r = EMPTY_RECIPE();
  for (const { key, value } of fields) {
    if (!key) continue;
    switch (key) {
      case "filmSim": r.filmSim ??= normalizeFilmSim(value); break;
      case "mono": Object.assign(r, parseMono(value)); break;
      case "grain": Object.assign(r, parseGrain(value)); break;
      case "colorChrome": r.colorChrome = parseStrength(value); break;
      case "colorChromeFxBlue": r.colorChromeFxBlue = parseStrength(value); break;
      case "wb": Object.assign(r, parseWhiteBalance(value)); break;
      case "dynamicRange": {
        const d = parseDynamicRange(value);
        r.dynamicRange = d.dynamicRange ?? r.dynamicRange;
        r.dRangePriority = d.dRangePriority ?? r.dRangePriority;
        break;
      }
      case "dRangePriority": r.dRangePriority = /auto/i.test(value) ? "Auto" : parseStrength(value); break;
      case "highlight": r.highlight = parseNumber(value); break;
      case "shadow": r.shadow = parseNumber(value); break;
      case "highlightShadow": r.highlight = r.shadow = parseNumber(value); break;
      case "toneCurve": {
        const v = value.replace(/[−–—]/g, "-");
        const h = /([+-]?\d+(?:\.\d+)?)\s*H\b|highlights?\s*([+-]?\d+(?:\.\d+)?)/i.exec(v);
        const sh = /([+-]?\d+(?:\.\d+)?)\s*S\b|shadows?\s*([+-]?\d+(?:\.\d+)?)/i.exec(v);
        if (h) r.highlight = parseNumber(h[1] ?? h[2]);
        if (sh) r.shadow = parseNumber(sh[1] ?? sh[2]);
        break;
      }
      case "color": r.color = parseNumber(value); break;
      case "sharpness": r.sharpness = parseNumber(value); break;
      case "highIsoNR": r.highIsoNR = parseNumber(value); break;
      case "clarity": r.clarity = parseNumber(value); break;
      case "iso": r.iso = cleanStr(value); break;
      case "exposureComp": r.exposureComp = cleanStr(value); break;
    }
  }
  if (!r.filmSim && headerLine) r.filmSim = normalizeFilmSim(headerLine);
  if (r.dRangePriority && !r.dynamicRange) r.dynamicRange = null;
  const isMono = r.filmSim && /^(Acros|Monochrome|Sepia)/.test(r.filmSim);
  if (!isMono) { r.monoWC = null; r.monoMG = null; }
  if (r.wbMode !== "Kelvin") r.kelvin = null;
  return r;
}

// ---------------------------------------------------------------------------
// Title, sensor, cameras
// ---------------------------------------------------------------------------

const MODEL_RE = /\b(X100VI|X100V|X100F|X100T|X100S|X100|X-Pro\s?[1-3]|X-T\s?(?:100|200|50|30 III|30 II|30|20|10|5|4|3|2|1)|X-E\s?[1-5]|X-E2S|X-H\s?2S|X-H\s?[12]|X-S\s?(?:10|20)|X-M\s?[15]|X-A\s?[1-7]|X70|XF10|XF1|X30|X-Half|GFX\s?\d+[A-Z]*(?:\s(?:II|RF))?|GFX100RF)\b/g;

const SENSOR_BY_MODEL = [
  [/^(X-T5|X-H2S|X-H2|X-S20|X100VI|X-T50|X-E5|X-M5|X-T30 III)$/, "X-Trans V"],
  [/^(X-T4|X-T3|X-T30 II|X-T30|X-Pro3|X100V|X-S10|X-E4)$/, "X-Trans IV"],
  [/^(X-T2|X-T20|X-Pro2|X-E3|X-H1|X100F)$/, "X-Trans III"],
  [/^(X-T1|X-T10|X-E2S|X-E2|X100T|X100S|X70|X30)$/, "X-Trans II"],
  [/^(X-Pro1|X-E1|X-M1)$/, "X-Trans I"],
  [/^(X-A[1-7]|X-T100|X-T200|XF10|X100|X-Half)$/, "Bayer"],
];
const SENSOR_RANK = { "X-Trans V": 6, "X-Trans IV": 5, "X-Trans III": 4, "X-Trans II": 3, "X-Trans I": 2, Bayer: 1, GFX: 0 };

// "X-Pro 3" -> "X-Pro3", "GFX 100S II" -> "GFX100S II"; keeps the space before II/III/RF.
const normModel = (m) => m.replace(/^(X-(?:Pro|T|E|H|S|M|A))\s+/, "$1").replace(/^GFX\s+/, "GFX");

export function sensorForModel(model) {
  if (/^GFX/.test(model)) return "GFX";
  for (const [re, s] of SENSOR_BY_MODEL) if (re.test(model)) return s;
  return null;
}

export function extractModels(text) {
  const out = [];
  for (const m of (text || "").matchAll(MODEL_RE)) {
    const model = normModel(m[1]);
    if (!out.includes(model)) out.push(model);
  }
  return out;
}

const pickNewest = (sensors) => sensors.filter(Boolean).sort((a, b) => SENSOR_RANK[b] - SENSOR_RANK[a])[0] ?? null;

/** Sensor wording in a title or WP tag, e.g. "X-Trans IV & V", "5th-Gen", "Fifth-Generation". */
export function sensorFromText(text) {
  const t = text || "";
  const found = [];
  const re = /X-Trans\s*(V|IV|III|II|I|5|4|3|2|1)\b((?:\s*(?:&|and|\+|\/|,)\s*(?:X-Trans\s*)?(?:V|IV|III|II|I)\b)*)/gi;
  const roman = { "5": "V", "4": "IV", "3": "III", "2": "II", "1": "I" };
  for (const m of t.matchAll(re)) {
    found.push("X-Trans " + (roman[m[1]] ?? m[1].toUpperCase()));
    for (const x of (m[2] || "").matchAll(/\b(V|IV|III|II|I)\b/g)) found.push("X-Trans " + x[1]);
  }
  if (/\b(5th|fifth)[- ]gen/i.test(t)) found.push("X-Trans V");
  if (/\b(4th|fourth)[- ]gen/i.test(t)) found.push("X-Trans IV");
  if (/\b(3rd|third)[- ]gen/i.test(t)) found.push("X-Trans III");
  if (/\bbayer\b/i.test(t)) found.push("Bayer");
  if (/\bGFX\b/.test(t) && !found.length) found.push("GFX");
  return pickNewest(found);
}

/** Extract the recipe name from a post title. */
export function parseTitle(title) {
  const t = decodeEntities(title).replace(/\s+/g, " ").trim();
  const stripRecipe = (s) => s.replace(/(?:^|\s+)(?:[-—–:]\s*)?(?:A\s+)?(?:Fujifilm\s+)?(?:Film Simulation\s+|Video\s+)?(?:Recipes?|Settings?)$/i, "").trim();
  const parts = t.split(/\s+[—–]\s+|\s+-{1,2}\s+/);
  if (parts.length > 1) {
    const left = parts[0];
    const right = parts.slice(1).join(" — ");
    const plus = /\+\s*(.+?)\s+(?:Film Simulation\s+)?Recipe\b/i.exec(right);
    if (plus && !/X-|X\d|GFX|Trans/.test(plus[1]) && !/recipe/i.test(left) && !/fujifilm/i.test(plus[1])) return plus[1].trim();
    if (/recipe|fujifilm/i.test(right) || !/recipe/i.test(left)) return stripRecipe(left) || left;
    return stripRecipe(right) || right;
  }
  const colon = /Recipe\s*:\s*(.+)$/i.exec(t);
  if (colon) return colon[1].trim();
  let s = t.replace(/^\[Not\]\s*/i, "").replace(/^My\s+/i, "").replace(/^Fujifilm\s+/i, "");
  s = s.replace(/^(?:X[-\w]+|GFX\S*)(?:\s*\([^)]*\))?\s+(?=\S)/, "");
  s = stripRecipe(s);
  return s || t;
}

// ---------------------------------------------------------------------------
// Post -> catalog entry
// ---------------------------------------------------------------------------

const BOILERPLATE = /fuji x weekly app|patron|see also|find this film simulation recipe|^example photo|^comparison|^\*{0,3}update|^share this|^like this/i;

function makeExcerpt(proseLines) {
  const text = proseLines.join(" ").replace(/\s+/g, " ").trim();
  if (text.length <= 200) return text;
  const cut = text.slice(0, 199);
  const sp = cut.lastIndexOf(" ");
  return (sp > 120 ? cut.slice(0, sp) : cut).replace(/[\s,;:.]+$/, "") + "…";
}

/** Author named in the title ("… Recipe by Hiroshi Fujiwara", "October Gold, Autumn Tones by Marcel Fraij"). */
export function authorFromTitle(title) {
  const m = /\bby\s+([A-Z][\p{L}’'.-]+(?:\s+(?:van |de |von )?[A-Z][\p{L}’'.-]+){0,3})\s*[!?.)]*$/u.exec(title || "");
  return m ? m[1] : null;
}

/**
 * Parse one WordPress.com post object ({ID,title,URL,date,content,tags[,featured_image]}).
 * `source` is an entry of SOURCES (default: Fuji X Weekly).
 * Returns { entry } on success, { skip: reason } for non-recipe posts,
 * or { fail: reason } for posts that look like recipes but couldn't be parsed.
 */
export function parsePost(post, source = SOURCES.fxw) {
  const fullTitle = decodeEntities(post.title || "").trim();
  const isFxw = source.key === "fxw";
  const html = source.preprocess ? source.preprocess(post.content || "") : post.content || "";
  if (isFxw && /\b(nikon|ricoh|canon|sony|olympus|om system|lumix|panasonic|iphone|leica)\b/i.test(fullTitle) && !/fujifilm|fuji\b/i.test(fullTitle))
    return { skip: "not a Fujifilm recipe" };
  if (source.requireTable && !source.requireTable.test(post.content || "")) return { skip: "no settings table (locked / app-only)" };
  const { lines, captions } = htmlToLines(html);
  const blocks = findBlocks(lines);
  if (!blocks.length) {
    // A "candidate" has a few recipe labels but no recognisable block.
    const hits = lines.filter((l) => { const c = classifyLine(l); return c && c.key && CORE_KEYS.has(c.key); }).length;
    if (hits >= 3) return { fail: "labels present but no settings block found" };
    return { skip: isFxw ? "no settings block" : "no settings table (locked / app-only)" };
  }
  if (isFxw && /\b\d+\b[^—]*\brecipes\b/i.test(fullTitle)) return { skip: "multi-recipe post" };
  if (blocks.length > 2 && !/^.+ — /.test(fullTitle)) return { skip: `roundup post (${blocks.length} blocks)` };

  const block = blocks[0];
  let header = block.start > 0 ? lines[block.start - 1] : null;
  // Film-sim header split over two lines, e.g. "Monochrome" / "+Y, +R, +G)".
  if (header && !normalizeFilmSim(header) && block.start > 1 && /^[+(]/.test(header)) header = lines[block.start - 2];
  const recipe = parseBlockFields(block.fields, header);
  if (!recipe.filmSim) return { fail: `unrecognised film simulation (${(block.fields.find((f) => f.key === "filmSim")?.value ?? header ?? "").slice(0, 60)})` };
  const filled = ["dynamicRange", "highlight", "shadow", "color", "sharpness", "highIsoNR", "wbMode", "grainRoughness", "dRangePriority"]
    .filter((k) => recipe[k] != null).length;
  if (filled < 4) return { fail: `too few settings parsed (${filled})` };

  const prose = lines.slice(0, Math.max(0, block.start - (recipe.filmSim && header && normalizeFilmSim(header) ? 1 : 0)))
    .filter((l) => !BOILERPLATE.test(l) && !classifyLine(l));
  let name = cleanName(parseTitle(fullTitle), fullTitle);
  if (!isFxw) name = name.split(/,\s+/)[0].replace(/\s+(?:Film\s+)?Recipe\b.*$/i, "").replace(/\s+by\s+[A-Z].*$/, "").trim() || name;
  // `author` is always the publisher (Ritchie Roesch); a guest creator named in the title
  // ("… Recipe by Hiroshi Fujiwara") goes to `recipeBy`.
  const author = source.author;
  const recipeBy = authorFromTitle(fullTitle);
  const wpTags = Object.keys(post.tags || {});

  // Cameras: models in the title and in sentences that talk about compatibility.
  const compat = prose.filter((l) => /compatib|for (?:the )?fujifilm|works? (?:on|with)|cameras?/i.test(l)).join(" ");
  const cameras = extractModels(fullTitle + " " + compat);
  let sensor = sensorFromText(fullTitle);
  if (!sensor) {
    const titleModels = extractModels(fullTitle);
    if (titleModels.length) sensor = pickNewest(titleModels.map(sensorForModel).filter((s) => s !== "GFX")) ?? (titleModels.some((m) => /^GFX/.test(m)) ? "GFX" : null);
  }
  if (!sensor && compat) sensor = sensorFromText(compat) ?? pickNewest(extractModels(compat).map(sensorForModel).filter((s) => s && s !== "GFX"));
  if (!sensor) sensor = pickNewest(wpTags.map(sensorFromText));
  if (!sensor && (recipe.filmSim === "Reala Ace" || recipe.filmSim === "Nostalgic Neg.")) sensor = "X-Trans V";
  if (!sensor && recipe.clarity != null && recipe.colorChromeFxBlue != null) sensor = "X-Trans IV";

  const entry = {
    id: `${source.key}-${post.ID}`,
    source: source.name,
    author,
    ...(recipeBy ? { recipeBy } : {}),
    sourceUrl: source.sourceUrl,
    sources: [{ name: source.name, author, url: post.URL, title: fullTitle, date: post.date }],
    name,
    fullTitle,
    url: post.URL,
    date: post.date,
    sensor,
    cameras,
    image: null,
    images: [],
    excerpt: makeExcerpt(prose),
    recipe,
    tags: [],
    lookSummary: null,
    keywords: {},
  };
  entry.images = extractImages(html, 12, { host: source.host, photon: source.photon, rank: source.rankImage, cover: post.featured_image || null });
  entry.image = entry.images[0]?.src ?? firstImage(html);
  entry.tags = deriveTags(entry, { prose: prose.join(" "), captions: captions.join(" \n "), title: fullTitle });
  demoteTextImages(entry); // a video post's title card is not the sim's cover photo
  // Whole-body keywords (prose before AND after the block, plus captions), stored
  // as a compact token -> count map; the article text itself is never stored.
  const bodyLines = lines.filter((l, i) => (i < block.start - 1 || i >= block.end) && !BOILERPLATE.test(l) && !classifyLine(l));
  entry.lookSummary = lookSummary(entry);
  entry.keywords = keywordCounts([...bodyLines, ...captions].join(" "));
  return { entry };
}
