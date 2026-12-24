/* FujiLit world kit: film swatches, film badges, large stock tiles and rebate strips (DESIGN.md 7.3).
   tab()   -> the compact swatch: the film's box colours as a small two-tone chip (sits beside a name).
   badge() -> the canister-label pill: swatch + short film name in the edge voice (+ optional count).
   Plain JS. All text via textContent. Registers FujiLit.components.stock and, when the
   bridge has none, FujiLit.stock(filmSim). Also exposed on window.FujiLitKit.stock. */
(function () {
  "use strict";

  const BW_BAND = { A: "#d0d0cc", M: "#bdbdb8" };
  const FILTER_BAND = { Ye: "#d8c24a", R: "#b8463c", G: "#4f8a50" };

  // Canonical film simulations, in camera menu order. 20 entries.
  // Short names as printed on the badge (the camera menu's own wording, trimmed of the alt name).
  const LABEL = {
    "Provia/Standard": "Provia", "Velvia/Vivid": "Velvia", "Astia/Soft": "Astia", "Classic Chrome": "Classic Chrome",
    "Reala Ace": "Reala Ace", "Pro Neg. Hi": "Pro Neg. Hi", "Pro Neg. Std": "Pro Neg. Std", "Classic Neg.": "Classic Neg.",
    "Nostalgic Neg.": "Nostalgic Neg.", "Eterna/Cinema": "Eterna", "Eterna Bleach Bypass": "Bleach Bypass", Sepia: "Sepia",
  };
  function labelOf(name) {
    if (!name) return "";
    if (LABEL[name]) return LABEL[name];
    const m = /^(Acros|Monochrome)(?:\+(Ye|R|G))?$/.exec(name);
    if (m) return m[1] + (m[2] ? "+" + m[2] : "");
    return String(name);
  }

  const BASE = [
    { name: "Provia/Standard", code: "STD", main: "#1f5fae", band: "#d9dde2" },
    { name: "Velvia/Vivid", code: "V", main: "#7a1f6b", band: "#1d8f4e" },
    { name: "Astia/Soft", code: "S", main: "#b9677b", band: "#9fb7c9" },
    { name: "Classic Chrome", code: "CC", main: "#56666d", band: "#b89a6a" },
    { name: "Reala Ace", code: "RA", main: "#1f7f86", band: "#e3c36b" },
    { name: "Pro Neg. Hi", code: "NH", main: "#9b5a3c", band: "#3f5f73" },
    { name: "Pro Neg. Std", code: "NS", main: "#8f7a6b", band: "#55707d" },
    { name: "Classic Neg.", code: "NC", main: "#1f5c4f", band: "#d9722e" },
    { name: "Nostalgic Neg.", code: "NN", main: "#b87a1f", band: "#5f3f2c" },
    { name: "Eterna/Cinema", code: "E", main: "#3f5f66", band: "#a79b7f" },
    { name: "Eterna Bleach Bypass", code: "EB", main: "#6f7d7f", band: "#c6c0b0" },
  ];
  const MONO = [
    { family: "Acros", code: "A", main: "#1c1c1c" },
    { family: "Monochrome", code: "M", main: "#3a3a3a" },
  ];
  const SEPIA = { name: "Sepia", code: "SP", main: "#8a623c", band: "#e0c79c" };
  const UNKNOWN = { name: "", code: "?", main: "#4a4c4a", band: "#8d908a" };

  const LIST = BASE.slice();
  MONO.forEach((m) => {
    LIST.push({ name: m.family, code: m.code, main: m.main, band: BW_BAND[m.code] });
    ["Ye", "R", "G"].forEach((f) => LIST.push({ name: m.family + "+" + f, code: m.code, main: m.main, band: FILTER_BAND[f], filter: f }));
  });
  LIST.push(SEPIA);
  const BY_NAME = {};
  LIST.forEach((s) => { BY_NAME[s.name] = s; });

  // Badge swatch: one colour per film, from the film-simulation badge mockup (lighter, readable on the
  // badge's near-black pill). Filter variants of Acros and Monochrome share their family's colour.
  const SWATCH = {
    "Velvia/Vivid": "#d969a9", "Provia/Standard": "#5489e0", "Astia/Soft": "#b79bc9", "Classic Chrome": "#8596ac",
    "Classic Neg.": "#d27753", "Nostalgic Neg.": "#d3a15b", "Reala Ace": "#68aa8b", "Eterna/Cinema": "#81b1b5",
    Acros: "#d3cfc3", Monochrome: "#81828a",
    // Not in the mockup; picked in the same family of tints.
    "Pro Neg. Hi": "#cf8f6c", "Pro Neg. Std": "#b3a493", "Eterna Bleach Bypass": "#a9b6b4", Sepia: "#c9a477",
  };
  const swatchOf = (name) => SWATCH[name] || SWATCH[String(name || "").replace(/\+.*$/, "")] || "#8d908a";

  // ---- contrast: pick white or #0b0b0a for the code, whichever reads better ----
  function lum(hex) {
    const n = parseInt(hex.slice(1), 16);
    const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
      v /= 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  }
  function contrast(a, b) {
    const la = lum(a), lb = lum(b);
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
  }
  function inkFor(main) {
    return contrast(main, "#ffffff") >= contrast(main, "#0b0b0a") ? "#ffffff" : "#0b0b0a";
  }

  // ---- name normalisation: accepts camera, catalog and loose spellings ----
  function resolve(filmSim) {
    if (!filmSim) return null;
    if (BY_NAME[filmSim]) return BY_NAME[filmSim];
    let s = String(filmSim).toLowerCase().replace(/film\s*simulation\s*:?/g, "").replace(/filter/g, "").trim();
    const flat = s.replace(/[^a-z0-9]/g, "");
    let filter = null;
    const fm = s.match(/(?:\+|\s|-)\s*(ye|yellow|y|r|red|g|green)\s*$/);
    if (fm) filter = { ye: "Ye", yellow: "Ye", y: "Ye", r: "R", red: "R", g: "G", green: "G" }[fm[1]];
    const has = (k) => flat.indexOf(k) !== -1;
    let name = null;
    if (has("bleach")) name = "Eterna Bleach Bypass";
    else if (has("eterna") || has("cinema")) name = "Eterna/Cinema";
    else if (has("classicchrome") || flat === "cc") name = "Classic Chrome";
    else if (has("classicneg") || flat === "nc") name = "Classic Neg.";
    else if (has("nostalgic") || flat === "nn") name = "Nostalgic Neg.";
    else if ((has("proneg") || has("pronegative")) && has("hi")) name = "Pro Neg. Hi";
    else if (has("proneg") || has("pronegative")) name = "Pro Neg. Std";
    else if (has("reala")) name = "Reala Ace";
    else if (has("velvia") || has("vivid")) name = "Velvia/Vivid";
    else if (has("astia") || flat === "soft") name = "Astia/Soft";
    else if (has("provia") || has("standard") || flat === "std") name = "Provia/Standard";
    else if (has("acros")) name = "Acros" + (filter ? "+" + filter : "");
    else if (has("monochrome") || flat.indexOf("mono") === 0 || has("blackandwhite") || flat === "bw") name = "Monochrome" + (filter ? "+" + filter : "");
    else if (has("sepia")) name = "Sepia";
    return name ? BY_NAME[name] : null;
  }

  /** stock(filmSim) -> { code, main, band, ink, name, label, filter, known } */
  function data(filmSim) {
    const s = resolve(filmSim);
    const src = s || UNKNOWN;
    const name = s ? s.name : (filmSim ? String(filmSim) : "");
    return {
      code: src.code, main: src.main, band: src.band, ink: inkFor(src.main), swatch: s ? swatchOf(s.name) : "#8d908a",
      name, label: labelOf(name), filter: src.filter || null, known: !!s,
    };
  }

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function paint(e, d) {
    e.style.setProperty("--stock-main", d.main);
    e.style.setProperty("--stock-band", d.band);
    e.style.setProperty("--stock-ink", d.ink);
    e.style.setProperty("--stock-swatch", d.swatch);
  }

  /** Compact swatch: the film's box colours, for use beside a printed name. opts.label: accessible label override. */
  function tab(filmSim, opts) {
    opts = opts || {};
    const d = data(filmSim);
    const t = el("span", "fl-stock" + (d.known ? "" : " is-unknown"));
    paint(t, d);
    t.setAttribute("role", "img");
    t.setAttribute("aria-label", opts.label || (d.name || "Film simulation unknown"));
    if (!opts.noTitle) t.title = d.name || "Film simulation unknown";
    if (d.name) t.dataset.filmSim = d.name;
    return t;
  }

  /** Film badge: a slim pill with the swatch and the short film name, like a canister label.
      opts: { overlay: true for use on photos, count: number shown after the name, label: accessible label } */
  function badge(filmSim, opts) {
    opts = opts || {};
    const d = data(filmSim);
    const b = el("span", "fl-film" + (opts.overlay ? " is-overlay" : "") + (d.known ? "" : " is-unknown"));
    paint(b, d);
    if (d.name) b.dataset.filmSim = d.name;
    const sw = el("span", "fl-film-swatch");
    sw.setAttribute("aria-hidden", "true");
    b.appendChild(sw);
    b.appendChild(el("span", "fl-film-name", d.label || "Unknown film"));
    if (opts.count != null) b.appendChild(el("span", "fl-film-count", String(opts.count)));
    if (opts.label) b.setAttribute("aria-label", opts.label);
    if (!opts.noTitle) b.title = d.name || "Film simulation unknown";
    return b;
  }

  /** Large stock tile (no-photo / failed-photo tile). Fills its parent box. */
  function tile(filmSim, name, opts) {
    opts = opts || {};
    const d = data(filmSim);
    const t = el("div", "fl-stock-tile" + (opts.compact ? " is-compact" : ""));
    paint(t, d);
    t.setAttribute("role", "img");
    t.setAttribute("aria-label", [name, d.name].filter(Boolean).join(", ") || "No photo");
    const inner = el("div", "fl-stock-tile-inner");
    inner.setAttribute("aria-hidden", "true");
    inner.appendChild(el("span", "fl-stock-tile-code", d.label || "Unknown film"));
    if (name) inner.appendChild(el("span", "fl-stock-tile-name", name));
    t.appendChild(inner);
    return t;
  }

  /** Rebate strip: black, amber edge print. opts: { right, height, name, round: 'all'|'bottom'|'none' } */
  function rebate(filmSim, opts) {
    opts = opts || {};
    const d = data(filmSim);
    const r = el("div", "fl-rebate" + (opts.round === "all" ? " is-round" : opts.round === "none" ? " is-square" : ""));
    if (opts.height) r.style.height = opts.height + "px";
    if (opts.skeleton) { r.classList.add("is-blank"); r.setAttribute("aria-hidden", "true"); return r; }
    r.appendChild(tab(filmSim, { noTitle: true }));
    const label = opts.name != null ? opts.name : (d.label || "Unknown");
    const nm = el("span", "fl-rebate-name fl-edge", label);
    r.appendChild(nm);
    if (opts.right != null && opts.right !== "") r.appendChild(el("span", "fl-rebate-right fl-edge", String(opts.right)));
    return r;
  }

  const api = {
    data, tab, badge, tile, rebate, label: (s) => data(s).label, resolve: (s) => { const x = resolve(s); return x ? x.name : null; },
    list: LIST.map((s) => s.name),
    table: LIST.map((s) => ({ name: s.name, code: s.code, main: s.main, band: s.band, ink: inkFor(s.main), swatch: swatchOf(s.name), label: labelOf(s.name), filter: s.filter || null })),
  };

  window.FujiLitKit = window.FujiLitKit || {};
  window.FujiLitKit.stock = api;
  function register() {
    const F = window.FujiLit;
    if (!F) return;
    F.components = F.components || {};
    F.components.stock = api;
    if (typeof F.stock !== "function") F.stock = data;
  }
  register();
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", register);
})();
