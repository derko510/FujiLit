/* FujiLit shell (U1). Plain JS, no frameworks. All dynamic text goes through textContent.
 *
 * Owns: the window chrome (title bar, sidebar, tab bar), the hash router, the window.FujiLit bridge,
 * the API client with its demo (?mock=1 only) layer, the Camera bag, the `saved` alias onto Favorites, model
 * awareness (camera(), cameraName(), slotCount()), and read-only plain views used only if a view file fails.
 * The shell never writes to the camera: loading belongs to components/load.js.
 */
(function () {
  "use strict";

  // ==================================================================
  // Domain constants
  // ==================================================================
  const FILM_SIMS = [
    "Provia/Standard", "Velvia/Vivid", "Astia/Soft", "Classic Chrome", "Reala Ace", "Pro Neg. Hi", "Pro Neg. Std",
    "Classic Neg.", "Nostalgic Neg.", "Eterna/Cinema", "Eterna Bleach Bypass", "Acros", "Acros+Ye", "Acros+R", "Acros+G",
    "Monochrome", "Monochrome+Ye", "Monochrome+R", "Monochrome+G", "Sepia",
  ];
  const OWS = ["Off", "Weak", "Strong"];
  const DR = ["DR-Auto", "DR100", "DR200", "DR400"];
  const isMono = (sim) => !!sim && /^(Acros|Monochrome)/.test(sim);

  // Stock tabs (DESIGN.md 7.3): code, main colour, band colour.
  const STOCK = {
    "Provia/Standard": ["STD", "#1f5fae", "#d9dde2"],
    "Velvia/Vivid": ["V", "#7a1f6b", "#1d8f4e"],
    "Astia/Soft": ["S", "#b9677b", "#9fb7c9"],
    "Classic Chrome": ["CC", "#56666d", "#b89a6a"],
    "Reala Ace": ["RA", "#1f7f86", "#e3c36b"],
    "Pro Neg. Hi": ["NH", "#9b5a3c", "#3f5f73"],
    "Pro Neg. Std": ["NS", "#8f7a6b", "#55707d"],
    "Classic Neg.": ["NC", "#1f5c4f", "#d9722e"],
    "Nostalgic Neg.": ["NN", "#b87a1f", "#5f3f2c"],
    "Eterna/Cinema": ["E", "#3f5f66", "#a79b7f"],
    "Eterna Bleach Bypass": ["EB", "#6f7d7f", "#c6c0b0"],
    "Sepia": ["SP", "#8a623c", "#e0c79c"],
  };
  const MONO_FILTER = { Ye: "#d8c24a", R: "#b8463c", G: "#4f8a50" };
  const STOCK_ALIASES = { provia: "Provia/Standard", standard: "Provia/Standard", velvia: "Velvia/Vivid", vivid: "Velvia/Vivid",
    astia: "Astia/Soft", soft: "Astia/Soft", eterna: "Eterna/Cinema", cinema: "Eterna/Cinema" };

  function relLum(hex) {
    const n = parseInt(hex.slice(1), 16);
    const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); });
    return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
  }
  function inkFor(main) {
    const L = relLum(main);
    const white = 1.05 / (L + 0.05), black = (L + 0.05) / (relLum("#0b0b0a") + 0.05);
    return white >= 4.5 || white >= black ? "#ffffff" : "#0b0b0a";
  }
  // Short names printed on the film badge (the camera menu's wording, trimmed of the alt name); same as components/stock.js.
  const STOCK_LABEL = { "Provia/Standard": "Provia", "Velvia/Vivid": "Velvia", "Astia/Soft": "Astia", "Eterna/Cinema": "Eterna", "Eterna Bleach Bypass": "Bleach Bypass" };
  /** stock(filmSim) -> { code, main, band, ink, name, label }. Never throws; unknown or empty gives a neutral tab with code "". */
  function stock(filmSim) {
    // The kit's resolver knows loose spellings ("Classic Negative", "Velvia"); use it when it recognises the film.
    try {
      const k = stockKit();
      if (k && typeof k.data === "function") { const d = k.data(filmSim); if (d && d.known) return d; }
    } catch (_) { /* table below */ }
    const s = stockRaw(filmSim);
    s.label = STOCK_LABEL[s.name] || s.name;
    return s;
  }
  function stockRaw(filmSim) {
    const raw = filmSim == null ? "" : String(filmSim).trim();
    let name = raw;
    if (!STOCK[name] && !/^(acros|monochrome)/i.test(name)) {
      const k = Object.keys(STOCK).find((s) => s.toLowerCase() === name.toLowerCase());
      if (k) name = k;
      else { const a = STOCK_ALIASES[name.toLowerCase().split(/[\s/]/)[0]]; if (a) name = a; }
    }
    if (STOCK[name]) { const [code, main, band] = STOCK[name]; return { code, main, band, ink: inkFor(main), name }; }
    const mono = /^(acros|monochrome)\s*(?:\+\s*(ye|r|g))?/i.exec(name);
    if (mono) {
      const acros = /^acros/i.test(mono[1]);
      const f = mono[2] ? mono[2][0].toUpperCase() + mono[2].slice(1).toLowerCase() : null;
      const main = acros ? "#1c1c1c" : "#3a3a3a";
      return { code: acros ? "A" : "M", main, band: f ? MONO_FILTER[f] : (acros ? "#d0d0cc" : "#bdbdb8"), ink: inkFor(main), name };
    }
    return { code: "", main: "#5c5f5b", band: "#a9aba6", ink: "#ffffff", name: raw };
  }

  // ==================================================================
  // Formatting
  // ==================================================================
  const MINUS = "\u2212";
  function signed(n) {
    if (n === null || n === undefined || n === "") return null;
    const v = Number(n);
    if (Number.isNaN(v)) return String(n);
    if (v === 0) return "0";
    const abs = Math.abs(v);
    return (v > 0 ? "+" : MINUS) + (Number.isInteger(abs) ? String(abs) : abs.toFixed(1));
  }
  const wbText = (r) => (!r.wbMode ? null : r.wbMode === "Kelvin" && r.kelvin ? `${r.kelvin}K` : r.wbMode);
  const wbShift = (r) => (r.wbRed == null && r.wbBlue == null ? null : `R ${signed(r.wbRed) ?? "?"}  B ${signed(r.wbBlue) ?? "?"}`);
  const grainText = (r) => (!r.grainRoughness ? null : r.grainRoughness === "Off" ? "Off" : r.grainSize ? `${r.grainRoughness}, ${r.grainSize}` : r.grainRoughness);

  const ROWS = [
    { key: "filmSim", label: "Film simulation", fields: ["filmSim"], fmt: (r) => r.filmSim },
    { key: "mono", label: "Monochromatic color", fields: ["monoWC", "monoMG"],
      fmt: (r) => (!isMono(r.filmSim) ? "Not used" : (r.monoWC == null && r.monoMG == null ? null : `WC ${signed(r.monoWC) ?? "?"}  MG ${signed(r.monoMG) ?? "?"}`)),
      muted: (r) => !isMono(r.filmSim) },
    { key: "grain", label: "Grain effect", fields: ["grainRoughness", "grainSize"], fmt: grainText },
    { key: "colorChrome", label: "Color chrome effect", fields: ["colorChrome"], fmt: (r) => r.colorChrome },
    { key: "colorChromeFxBlue", label: "Color chrome FX blue", fields: ["colorChromeFxBlue"], fmt: (r) => r.colorChromeFxBlue },
    { key: "wb", label: "White balance", fields: ["wbMode", "kelvin"], fmt: wbText },
    { key: "wbShift", label: "White balance shift", fields: ["wbRed", "wbBlue"], fmt: wbShift },
    { key: "dynamicRange", label: "Dynamic range", fields: ["dynamicRange"], fmt: (r) => r.dynamicRange },
    { key: "highlight", label: "Highlight", fields: ["highlight"], fmt: (r) => signed(r.highlight) },
    { key: "shadow", label: "Shadow", fields: ["shadow"], fmt: (r) => signed(r.shadow) },
    { key: "color", label: "Color", fields: ["color"], fmt: (r) => signed(r.color) },
    { key: "sharpness", label: "Sharpness", fields: ["sharpness"], fmt: (r) => signed(r.sharpness) },
    { key: "highIsoNR", label: "High ISO NR", fields: ["highIsoNR"], fmt: (r) => signed(r.highIsoNR) },
    { key: "clarity", label: "Clarity", fields: ["clarity"], fmt: (r) => signed(r.clarity) },
  ];
  const FIELD_LABELS = {
    filmSim: "Film simulation", monoWC: "Monochromatic color (WC)", monoMG: "Monochromatic color (MG)",
    grainRoughness: "Grain effect", grainSize: "Grain size", colorChrome: "Color chrome effect",
    colorChromeFxBlue: "Color chrome FX blue", smoothSkin: "Smooth skin effect", wbMode: "White balance",
    kelvin: "Kelvin", wbRed: "WB shift red", wbBlue: "WB shift blue", dynamicRange: "Dynamic range",
    dRangePriority: "D range priority", highlight: "Highlight", shadow: "Shadow", color: "Color",
    sharpness: "Sharpness", highIsoNR: "High ISO NR", clarity: "Clarity", name: "Name",
  };
  const RECIPE_FIELDS = ["filmSim", "monoWC", "monoMG", "grainRoughness", "grainSize", "colorChrome", "colorChromeFxBlue",
    "smoothSkin", "wbMode", "kelvin", "wbRed", "wbBlue", "dynamicRange", "dRangePriority", "highlight", "shadow",
    "color", "sharpness", "highIsoNR", "clarity"];

  function rowValue(row, recipe, unknown) {
    if (!recipe) return { text: "Not read yet", cls: "unknown" };
    if (unknown && row.fields.some((f) => unknown.includes(f))) return { text: "Unknown", cls: "unknown" };
    const v = row.fmt(recipe);
    if (v === null || v === undefined) return { text: "Unknown", cls: "unknown" };
    if (row.muted && row.muted(recipe)) return { text: v, cls: "muted" };
    return { text: String(v), cls: "" };
  }

  // ==================================================================
  // DOM helper: never uses innerHTML with data
  // ==================================================================
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v === null || v === undefined || v === false) continue;
        if (k === "class") el.className = v;
        else if (k === "text") el.textContent = v;
        else if (k === "style" && typeof v === "object") Object.assign(el.style, v);
        else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
        else if (k.startsWith("--")) el.style.setProperty(k, v);
        else if (v === true) el.setAttribute(k, "");
        else el.setAttribute(k, String(v));
      }
    }
    for (const kid of kids.flat()) {
      if (kid === null || kid === undefined || kid === false) continue;
      el.appendChild(typeof kid === "string" || typeof kid === "number" ? document.createTextNode(String(kid)) : kid);
    }
    return el;
  }

  // Icons (7.7): 24-unit grid, 1.6 stroke, round joins, currentColor. Constant markup only.
  const P = (d) => `<path d="${d}"/>`;
  const ICON_BODY = {
    browse: '<rect x="3.5" y="5" width="17" height="14" rx="2"/><circle cx="11" cy="11.5" r="3"/><path d="m13.2 13.7 2.8 2.8"/>',
    sims: '<rect x="4" y="7" width="13" height="13" rx="2"/><path d="M7.5 4h10.5a2 2 0 0 1 2 2v10.5"/>',
    favorites: '<path d="M12 19.5s-7-4.3-7-9.4A3.9 3.9 0 0 1 12 7.8a3.9 3.9 0 0 1 7 2.3c0 5.1-7 9.4-7 9.4z"/>',
    camera: '<path d="M4 8.5A2.5 2.5 0 0 1 6.5 6h1.7l1.3-2h5l1.3 2h1.7A2.5 2.5 0 0 1 20 8.5v8a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 16.5z"/><circle cx="12" cy="12.4" r="3.3"/>',
    bag: '<path d="M5.5 8h13l-1 11.5a1.5 1.5 0 0 1-1.5 1.4H8a1.5 1.5 0 0 1-1.5-1.4z"/><path d="M9 10V7a3 3 0 0 1 6 0v3"/>',
    plus: P("M12 5v14M5 12h14"),
    bookmark: P("M7 4.5h10v15l-5-3.6-5 3.6z"),
    bookmarkCheck: '<path d="M7 4.5h10v15l-5-3.6-5 3.6z"/><path d="m9.5 10 1.8 1.8 3.4-3.6"/>',
    externalLink: '<path d="M13.5 5H19v5.5M19 5l-8 8"/><path d="M17 13.5V18a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 5 18V9a1.5 1.5 0 0 1 1.5-1.5H11"/>',
    shuffle: '<path d="M4 7h3.5c4.5 0 4.5 10 9 10H20M4 17h3.5c1.6 0 2.6-1.3 3.4-3M13.1 10c.8-1.7 1.8-3 3.4-3H20"/><path d="m17.5 4.5 2.5 2.5-2.5 2.5M17.5 14.5l2.5 2.5-2.5 2.5"/>',
    search: '<circle cx="11" cy="11" r="6"/><path d="m16 16 4 4"/>',
    chevronLeft: P("M14.5 5.5 8 12l6.5 6.5"),
    chevronRight: P("M9.5 5.5 16 12l-6.5 6.5"),
    chevronDown: P("M6 9.5 12 15.5l6-6"),
    check: P("m5.5 12.5 4 4 9-9.5"),
    close: P("M6.5 6.5l11 11M17.5 6.5l-11 11"),
    warn: '<path d="M12 4 3 19.5h18z"/><path d="M12 10v4.5M12 17.2v.1"/>',
    refresh: '<path d="M19 12a7 7 0 1 1-2.05-4.95M19 4.5V8h-3.5"/>',
  };
  // Window glyphs: 10px with 1px strokes, drawn on a 10-unit grid.
  const WIN_BODY = {
    winMin: '<path d="M0 5.5h10"/>',
    winMax: '<rect x=".5" y=".5" width="9" height="9"/>',
    winRestore: '<rect x=".5" y="2.5" width="7" height="7"/><path d="M2.5 2.5V.5h7v7h-2"/>',
    winClose: '<path d="M.5.5l9 9M9.5.5l-9 9"/>',
  };
  /** icon(name, size?) -> SVGElement. Unknown names give an empty svg (never throws). */
  function icon(name, size) {
    const t = document.createElement("template");
    if (WIN_BODY[name]) {
      t.innerHTML = `<svg viewBox="0 0 10 10" width="10" height="10" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1" shape-rendering="crispEdges">${WIN_BODY[name]}</svg>`;
    } else {
      const s = size || 18;
      t.innerHTML = `<svg viewBox="0 0 24 24" width="${s}" height="${s}" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${ICON_BODY[name] || ""}</svg>`;
    }
    return t.content.firstChild;
  }

  function stockKit() { return components.stock || (window.FujiLitKit && window.FujiLitKit.stock) || null; }

  /** Film swatch for use beside a printed film name: components.stock.tab() when loaded, else a plain colour chip.
      No letter code (DESIGN.md 7.3); callers print the name themselves. */
  function stockTab(filmSim) {
    const k = stockKit();
    if (k && typeof k.tab === "function") { try { const t = k.tab(filmSim); if (t) return t; } catch (_) { /* plain below */ } }
    const s = stock(filmSim);
    return h("span", { class: "stock-tab", "--stock-main": s.main, "--stock-band": s.band, "--stock-ink": s.ink, title: s.name || null, "aria-hidden": "true" });
  }

  /** filmBadge(filmSim, { compact, overlay, count, label }) -> the film badge (DESIGN.md 7.3): a slim pill with the
      two-colour swatch and the short film name. components.stock.badge() when loaded, else the same markup with
      inline essentials. compact: the 18px size for dense rows. Shared by other packages via the bridge. */
  const BADGE_COMPACT = { height: "18px", minHeight: "18px", padding: "0 7px 0 4px", gap: "5px" };
  function filmBadge(filmSim, opts) {
    opts = opts || {};
    const k = stockKit();
    let b = null;
    if (k && typeof k.badge === "function") { try { b = k.badge(filmSim, opts); } catch (_) { b = null; } }
    if (!b) {
      const s = stock(filmSim);
      b = h("span", { class: "fl-film" + (opts.overlay ? " is-overlay" : "") + (s.code ? "" : " is-unknown"), title: s.name || "Film simulation unknown",
        "aria-label": opts.label || null, "data-film-sim": s.name || null,
        style: { display: "inline-flex", alignItems: "center", gap: "6px", maxWidth: "100%", whiteSpace: "nowrap", verticalAlign: "middle" } },
      h("span", { class: "fl-film-swatch", "aria-hidden": "true",
        style: { flex: "none", width: "8px", height: "12px", borderRadius: "2px", background: `linear-gradient(to right, ${s.main} 0 62%, ${s.band} 62% 100%)` } }),
      h("span", { class: "fl-film-name", text: s.label || "Unknown film",
        style: { minWidth: "0", overflow: "hidden", textOverflow: "ellipsis", font: "600 12px/14px var(--font-edge)", fontStretch: "75%", letterSpacing: ".06em", textTransform: "uppercase" } }),
      opts.count != null ? h("span", { class: "fl-film-count", text: String(opts.count) }) : null);
    }
    if (opts.compact) Object.assign(b.style, BADGE_COMPACT);
    return b;
  }

  // ==================================================================
  // Small utilities
  // ==================================================================
  const $ = (id) => document.getElementById(id);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  function clone(o) { return o == null ? o : JSON.parse(JSON.stringify(o)); }
  function store(key, val) { try { if (val === undefined) return JSON.parse(localStorage.getItem(key) || "null"); localStorage.setItem(key, JSON.stringify(val)); } catch (_) { return null; } return null; }
  function emitter() {
    const subs = new Set();
    return { on(fn) { subs.add(fn); return () => subs.delete(fn); }, fire(...a) { for (const fn of [...subs]) { try { fn(...a); } catch (e) { console.error(e); } } } };
  }

  // ==================================================================
  // Event bus: 'camera', 'slots', 'route', 'bag', 'saved', 'recipes', 'demo'
  // ==================================================================
  const bus = new Map();
  function on(event, fn) { if (!bus.has(event)) bus.set(event, emitter()); return bus.get(event).on(fn); }
  function emit(event, data) { const e = bus.get(event); if (e) e.fire(data); }

  // ==================================================================
  // State
  // ==================================================================
  const state = {
    demo: false,           // only ever true with ?mock=1 in the page URL; never switched on by a failure
    service: "unknown",    // "unknown" | "up" | "down": can the UI reach FujiLit's local service?
    camera: null,          // GET /api/camera as returned: { connected, model, displayName, slotCount, capabilities, state, ... }
    slots: null,           // [{ slot, name, recipe, unknown, matchSimId? }] or null (not read)
    slotsReadAt: null,
    reading: false,
    readStep: 0,
    loading: false,        // true while a load writes to the camera; camera polling pauses
    codec: { writable: {} },
    codecReady: false,     // true once GET /api/codec has answered with writable lists (fit() says "unknown" until then)
    recipes: [],          // library
  };
  // state.loading is set by components/load.js; changes fire 'loading' (true/false) so the shell can hold a window close.
  (() => {
    let loading = false;
    Object.defineProperty(state, "loading", {
      enumerable: true, configurable: true,
      get() { return loading; },
      set(v) { v = !!v; if (v === loading) return; loading = v; emit("loading", v); },
    });
  })();

  // ==================================================================
  // Demo data (?mock=1 only. A service that can't be reached is shown as such, never replaced by demo data.)
  // ==================================================================
  /* Generated from FujiLit/data/fxw-catalog.json: settings, photos, look summary and credit only; no article text. */
  const MOCK_SIMS = [{"id":30045,"name":"Winter Slide","url":"https://fujixweekly.com/2021/12/13/fujifilm-x-t1-x-trans-ii-film-simulation-recipe-winter-slide/","date":"2021-12-13","author":"Ritchie Roesch","sensor":"X-Trans II","xe5Compatible":false,"lookSummary":"Neutral, subdued color with deep shadows, built on Provia","tags":["cool","faded","snow","winter","provia standard","x-trans ii"],"kw":["snow","winter"],"images":[{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2021/12/51739878688_f8e8a23c17_c.jpg?fit=799%2C533&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2021/12/51739878688_f8e8a23c17_c.jpg?w=600&ssl=1","width":799,"height":533},{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2021/12/51739880048_ece3b7958f_c.jpg?fit=799%2C533&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2021/12/51739880048_ece3b7958f_c.jpg?w=600&ssl=1","width":799,"height":533},{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2021/12/51739891523_f287274142_c.jpg?fit=799%2C533&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2021/12/51739891523_f287274142_c.jpg?w=600&ssl=1","width":799,"height":533},{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2021/12/51738830982_acbd96f18b_c.jpg?fit=799%2C533&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2021/12/51738830982_acbd96f18b_c.jpg?w=600&ssl=1","width":799,"height":533}],"recipe":{"filmSim":"Provia/Standard","monoWC":null,"monoMG":null,"grainRoughness":null,"grainSize":null,"colorChrome":null,"colorChromeFxBlue":null,"wbMode":"Kelvin","kelvin":5000,"wbRed":-1,"wbBlue":-3,"dynamicRange":"DR200","dRangePriority":null,"highlight":0,"shadow":2,"color":-2,"sharpness":-1,"highIsoNR":-2,"clarity":null,"iso":"Auto up to ISO 3200","exposureComp":"+1/3 to +1 1/3 (typically)"}},{"id":105845,"name":"Classic Amber","url":"https://fujixweekly.com/2025/11/01/classic-amber-fujifilm-x-t5-x-trans-v-film-simulation-recipe/","date":"2025-11-01","author":"Ritchie Roesch","sensor":"X-Trans V","xe5Compatible":true,"lookSummary":"Very warm, vivid color with soft highlights, deep shadows and fine grain, built on Classic Neg.","tags":["warm","cool","vibrant","high-contrast","low-contrast","kodak","travel","landscape"],"kw":["mountain","forest","autumn"],"images":[{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2025/10/54893250263_abd29f0086_h.jpg?w=1600&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2025/10/54893250263_abd29f0086_h.jpg?resize=600%2C400&ssl=1","width":1600,"height":1067},{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2025/10/54892115132_747e4f09e6_h.jpg?w=1600&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2025/10/54892115132_747e4f09e6_h.jpg?resize=600%2C400&ssl=1","width":1600,"height":1067},{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2025/11/54893285470_65e1d7446d_h.jpg?w=1067&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2025/11/54893285470_65e1d7446d_h.jpg?resize=600%2C900&ssl=1","width":1067,"height":1600},{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2025/11/54893260670_c11744271f_h.jpg?w=1067&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2025/11/54893260670_c11744271f_h.jpg?resize=600%2C900&ssl=1","width":1067,"height":1600}],"recipe":{"filmSim":"Classic Neg.","monoWC":null,"monoMG":null,"grainRoughness":"Weak","grainSize":"Large","colorChrome":"Strong","colorChromeFxBlue":"Strong","wbMode":"Fluorescent 1","kelvin":null,"wbRed":1,"wbBlue":-6,"dynamicRange":"DR400","dRangePriority":null,"highlight":-1.5,"shadow":2.5,"color":4,"sharpness":-2,"highIsoNR":-4,"clarity":-3,"iso":"Auto, up to ISO 6400","exposureComp":"+2/3 to +1 (typically)"}},{"id":105604,"name":"Vivid Velvia","url":"https://fujixweekly.com/2025/10/28/vivid-velvia-fujifilm-x-e5-x-trans-v-film-simulation-recipe/","date":"2025-10-28","author":"Ritchie Roesch","sensor":"X-Trans V","xe5Compatible":true,"lookSummary":"Warm, vivid color with soft highlights, lifted shadows and fine grain, built on Velvia","tags":["vibrant","low-contrast","fuji","night","portrait","travel","landscape","autumn"],"kw":["mountain","autumn"],"images":[{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2025/10/54884021426_00708247d4_h.jpg?w=1600&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2025/10/54884021426_00708247d4_h.jpg?resize=600%2C400&ssl=1","width":1600,"height":1067},{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2025/10/54880059910_ff45163337_h.jpg?w=1067&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2025/10/54880059910_ff45163337_h.jpg?resize=600%2C900&ssl=1","width":1067,"height":1600},{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2025/10/54880058350_449f95ed9f_h.jpg?w=1067&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2025/10/54880058350_449f95ed9f_h.jpg?resize=600%2C900&ssl=1","width":1067,"height":1600},{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2025/10/54884398099_907e6451c1_h.jpg?w=1067&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2025/10/54884398099_907e6451c1_h.jpg?resize=600%2C900&ssl=1","width":1067,"height":1600}],"recipe":{"filmSim":"Velvia/Vivid","monoWC":null,"monoMG":null,"grainRoughness":"Weak","grainSize":"Small","colorChrome":"Strong","colorChromeFxBlue":"Weak","wbMode":"Auto Ambience Priority","kelvin":null,"wbRed":1,"wbBlue":-3,"dynamicRange":"DR400","dRangePriority":null,"highlight":-1,"shadow":-1,"color":4,"sharpness":1,"highIsoNR":-4,"clarity":3,"iso":"Auto, up to ISO 6400","exposureComp":"+1/3 to +1 (typically)"}},{"id":30739,"name":"Analog Monochrome","url":"https://fujixweekly.com/2022/01/05/fujifilm-x-h1-x-trans-iii-x-t3-x-t30-film-simulation-recipe-analog-monochrome/","date":"2022-01-05","author":"Ritchie Roesch","sensor":"X-Trans III","xe5Compatible":false,"lookSummary":"High-contrast black and white with fine grain (Acros+G)","tags":["b&w","high-contrast","snow","winter","indoor","acros+g","x-trans iii"],"kw":["snow","winter"],"images":[{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2022/01/51800771452_eb297506cd_c.jpg?fit=799%2C533&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2022/01/51800771452_eb297506cd_c.jpg?w=600&ssl=1","width":799,"height":533},{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2022/01/51802083049_81f00eced1_c.jpg?fit=799%2C533&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2022/01/51802083049_81f00eced1_c.jpg?w=600&ssl=1","width":799,"height":533},{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2022/01/51800747727_c988716936_c.jpg?fit=799%2C533&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2022/01/51800747727_c988716936_c.jpg?w=600&ssl=1","width":799,"height":533},{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2022/01/51801714201_2b080638c7_c.jpg?fit=799%2C533&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2022/01/51801714201_2b080638c7_c.jpg?w=600&ssl=1","width":799,"height":533}],"recipe":{"filmSim":"Acros+G","monoWC":null,"monoMG":null,"grainRoughness":"Weak","grainSize":null,"colorChrome":null,"colorChromeFxBlue":null,"wbMode":"Incandescent","kelvin":null,"wbRed":-8,"wbBlue":-8,"dynamicRange":"DR400","dRangePriority":null,"highlight":1,"shadow":3,"color":null,"sharpness":-1,"highIsoNR":-4,"clarity":null,"iso":"Auto up to ISO 12800","exposureComp":"+1/3 to +2/3 (typically)"}},{"id":22255,"name":"Faded Negative","url":"https://fujixweekly.com/2021/02/22/fujifilm-x100v-film-simulation-recipe-faded-negative/","date":"2021-02-22","author":"Ritchie Roesch","sensor":"X-Trans IV","xe5Compatible":true,"lookSummary":"Very warm, subdued color with punchy contrast and fine grain, built on Classic Neg.","tags":["warm","faded","high-contrast","snow","winter","portrait","landscape","classic neg"],"kw":["snow","winter","forest"],"images":[{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2021/02/50958024712_5cf2a2cbe4_c.jpg?fit=799%2C533&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2021/02/50958024712_5cf2a2cbe4_c.jpg?w=600&ssl=1","width":799,"height":533},{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2021/02/50957724256_c9de37319c_c.jpg?fit=799%2C534&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2021/02/50957724256_c9de37319c_c.jpg?w=600&ssl=1","width":799,"height":534},{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2021/02/50957935201_086141cfbe_c.jpg?fit=799%2C534&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2021/02/50957935201_086141cfbe_c.jpg?w=600&ssl=1","width":799,"height":534},{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2021/02/50956574153_3566dba084_c.jpg?fit=799%2C533&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2021/02/50956574153_3566dba084_c.jpg?w=600&ssl=1","width":799,"height":533}],"recipe":{"filmSim":"Classic Neg.","monoWC":null,"monoMG":null,"grainRoughness":"Weak","grainSize":"Large","colorChrome":"Strong","colorChromeFxBlue":"Strong","wbMode":"Auto","kelvin":null,"wbRed":4,"wbBlue":-6,"dynamicRange":"DR400","dRangePriority":null,"highlight":3,"shadow":4,"color":-2,"sharpness":-2,"highIsoNR":-4,"clarity":0,"iso":"Auto, up to ISO 6400","exposureComp":"+2/3 to +1 1/3 for the 1st exposure, 0 to +1/3 for the 2nd exposure (typically)"}},{"id":7891,"name":"Fujicolor Pro 400H","url":"https://fujixweekly.com/2018/12/23/my-fujifilm-x-t20-fujicolor-pro-400h-film-simulation-recipe/","date":"2018-12-23","author":"Ritchie Roesch","sensor":"X-Trans III","xe5Compatible":false,"lookSummary":"Neutral, vivid color with deep shadows and fine grain, built on Pro Neg. Std","tags":["warm","cool","faded","vibrant","high-contrast","fuji","snow","winter"],"kw":["snow","winter","mountain"],"images":[{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2018/12/44583659780_66ef7dfffd_z.jpg?fit=640%2C427&ssl=1","thumb":null,"width":640,"height":427},{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2018/12/31437082337_381f4e6131_z.jpg?fit=427%2C640&ssl=1","thumb":null,"width":427,"height":640},{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2018/12/46384649441_a9817a8e5f_z.jpg?fit=640%2C427&ssl=1","thumb":null,"width":640,"height":427},{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2018/12/45662766704_9c26430f25_z.jpg?fit=640%2C427&ssl=1","thumb":null,"width":640,"height":427}],"recipe":{"filmSim":"Pro Neg. Std","monoWC":null,"monoMG":null,"grainRoughness":"Weak","grainSize":null,"colorChrome":null,"colorChromeFxBlue":null,"wbMode":"Auto","kelvin":null,"wbRed":2,"wbBlue":1,"dynamicRange":"DR200","dRangePriority":null,"highlight":0,"shadow":3,"color":4,"sharpness":0,"highIsoNR":-3,"clarity":null,"iso":"Auto up to ISO 6400","exposureComp":"+2/3 to +1 (typically)"}},{"id":21633,"name":"Ektachrome","url":"https://fujixweekly.com/2021/01/25/fujifilm-gfx-50s-film-simulation-recipe-ektachrome/","date":"2021-01-25","author":"Ritchie Roesch","sensor":"GFX","xe5Compatible":false,"lookSummary":"Very cool, vivid color with balanced contrast and fine grain, built on Classic Chrome","tags":["warm","cool","vibrant","kodak","snow","winter","classic chrome","gfx"],"kw":["snow","winter"],"images":[{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2021/01/50872836891_8afe5cb049_c.jpg?fit=799%2C533&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2021/01/50872836891_8afe5cb049_c.jpg?w=600&ssl=1","width":799,"height":533},{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2021/01/50872830111_9a4cec5996_c.jpg?fit=799%2C533&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2021/01/50872830111_9a4cec5996_c.jpg?w=600&ssl=1","width":799,"height":533},{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2021/01/50873831918_97fa5d3351_c.jpg?fit=533%2C799&ssl=1","thumb":null,"width":533,"height":799},{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2021/01/50873831888_1d087eb59c_c.jpg?fit=533%2C799&ssl=1","thumb":null,"width":533,"height":799}],"recipe":{"filmSim":"Classic Chrome","monoWC":null,"monoMG":null,"grainRoughness":"Weak","grainSize":null,"colorChrome":"Weak","colorChromeFxBlue":null,"wbMode":"Kelvin","kelvin":7100,"wbRed":-6,"wbBlue":5,"dynamicRange":"DR400","dRangePriority":null,"highlight":1,"shadow":1,"color":3,"sharpness":1,"highIsoNR":-4,"clarity":null,"iso":"Auto up to ISO 6400","exposureComp":"+1/3 to +2/3 (typically)"}},{"id":31356,"name":"Scanned Negative","url":"https://fujixweekly.com/2022/01/24/fujifilm-x-t1-x-trans-ii-film-simulation-recipe-scanned-negative/","date":"2022-01-24","author":"Ritchie Roesch","sensor":"X-Trans II","xe5Compatible":false,"lookSummary":"Neutral, subdued color with soft highlights, built on Pro Neg. Std","tags":["faded","snow","winter","pro neg std","x-trans ii"],"kw":["snow","winter","mountain"],"images":[{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2022/01/51841472215_7349764341_c.jpg?fit=799%2C533&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2022/01/51841472215_7349764341_c.jpg?w=600&ssl=1","width":799,"height":533},{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2022/01/51833277917_b6c9af745a_c.jpg?fit=799%2C534&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2022/01/51833277917_b6c9af745a_c.jpg?w=600&ssl=1","width":799,"height":534},{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2022/01/51833263242_5a759fe360_c.jpg?fit=799%2C533&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2022/01/51833263242_5a759fe360_c.jpg?w=600&ssl=1","width":799,"height":533},{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2022/01/51834562704_8f723b71c9_c.jpg?fit=799%2C533&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2022/01/51834562704_8f723b71c9_c.jpg?w=600&ssl=1","width":799,"height":533}],"recipe":{"filmSim":"Pro Neg. Std","monoWC":null,"monoMG":null,"grainRoughness":null,"grainSize":null,"colorChrome":null,"colorChromeFxBlue":null,"wbMode":"Kelvin","kelvin":5300,"wbRed":-5,"wbBlue":-4,"dynamicRange":"DR200","dRangePriority":null,"highlight":-1,"shadow":0,"color":-2,"sharpness":0,"highIsoNR":-2,"clarity":null,"iso":"Auto up to ISO 3200","exposureComp":"+1/3 to +2/3 (typically)"}},{"id":22301,"name":"Winter Blue","url":"https://fujixweekly.com/2021/02/21/fujifilm-x-m1-x-trans-i-film-simulation-recipe-winter-blue/","date":"2021-02-21","author":"Ritchie Roesch","sensor":"X-Trans I","xe5Compatible":false,"lookSummary":"Neutral, subdued color with soft highlights, built on Velvia","tags":["faded","vibrant","snow","winter","velvia vivid","x-trans i"],"kw":["snow","winter"],"images":[{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2021/02/50957836237_abfd91d78c_c.jpg?fit=799%2C533&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2021/02/50957836237_abfd91d78c_c.jpg?w=600&ssl=1","width":799,"height":533},{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2021/02/50957836257_5bb3f594ca_c.jpg?fit=799%2C534&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2021/02/50957836257_5bb3f594ca_c.jpg?w=600&ssl=1","width":799,"height":534},{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2021/02/50957836572_dce0dcb5e1_c.jpg?fit=799%2C533&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2021/02/50957836572_dce0dcb5e1_c.jpg?w=600&ssl=1","width":799,"height":533},{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2021/02/50957726936_bbc5ef8a48_c.jpg?fit=799%2C533&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2021/02/50957726936_bbc5ef8a48_c.jpg?w=600&ssl=1","width":799,"height":533}],"recipe":{"filmSim":"Velvia/Vivid","monoWC":null,"monoMG":null,"grainRoughness":null,"grainSize":null,"colorChrome":null,"colorChromeFxBlue":null,"wbMode":"Daylight","kelvin":null,"wbRed":0,"wbBlue":2,"dynamicRange":"DR400","dRangePriority":null,"highlight":-1,"shadow":0,"color":-2,"sharpness":0,"highIsoNR":-2,"clarity":null,"iso":"Auto, up to ISO 3200","exposureComp":"+2/3 (typically)"}},{"id":37594,"name":"Kodak Max 800","url":"https://fujixweekly.com/2022/08/23/fujifilm-x-e4-x-trans-iv-film-simulation-recipe-kodak-max-800/","date":"2022-08-23","author":"Ritchie Roesch","sensor":"X-Trans IV","xe5Compatible":true,"lookSummary":"Neutral, subdued color with soft highlights and strong grain, built on Classic Neg.","tags":["warm","cool","kodak","winter","landscape","classic neg","x-trans iv"],"kw":["winter","city","desert"],"images":[{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2021/12/51766890510_af98c68271_c.jpg?fit=799%2C533&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2021/12/51766890510_af98c68271_c.jpg?w=600&ssl=1","width":799,"height":533},{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2021/12/51765056072_65484ef40a_c.jpg?fit=799%2C533&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2021/12/51765056072_65484ef40a_c.jpg?w=600&ssl=1","width":799,"height":533},{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2021/12/51766878080_a979d9bcc6_c.jpg?fit=799%2C533&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2021/12/51766878080_a979d9bcc6_c.jpg?w=600&ssl=1","width":799,"height":533},{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2021/12/51765185082_c2b3e906a0_c.jpg?fit=799%2C533&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2021/12/51765185082_c2b3e906a0_c.jpg?w=600&ssl=1","width":799,"height":533}],"recipe":{"filmSim":"Classic Neg.","monoWC":null,"monoMG":null,"grainRoughness":"Strong","grainSize":"Small","colorChrome":"Strong","colorChromeFxBlue":"Off","wbMode":"Kelvin","kelvin":7300,"wbRed":-5,"wbBlue":-2,"dynamicRange":"DR400","dRangePriority":null,"highlight":-2,"shadow":1,"color":-1,"sharpness":-2,"highIsoNR":-4,"clarity":-4,"iso":"Auto, up to ISO 6400","exposureComp":"0 to +2/3 (typically)"}},{"id":30927,"name":"Kodak GT 800-5","url":"https://fujixweekly.com/2022/01/11/fujifilm-x-h1-film-simulation-recipe-kodak-gt-800-5/","date":"2022-01-11","author":"Ritchie Roesch","sensor":"X-Trans III","xe5Compatible":false,"lookSummary":"Very warm, muted, faded color with deep shadows and strong grain, built on Pro Neg. Std","tags":["warm","faded","high-contrast","kodak","winter","travel","landscape","spring"],"kw":["winter","mountain"],"images":[{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2022/01/51808659885_6764a1e4be_c.jpg?fit=799%2C533&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2022/01/51808659885_6764a1e4be_c.jpg?w=600&ssl=1","width":799,"height":533},{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2022/01/51813500523_6935174527_c.jpg?fit=800%2C531&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2022/01/51813500523_6935174527_c.jpg?w=600&ssl=1","width":800,"height":531},{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2022/01/51808080738_7b931534be_c.jpg?fit=799%2C533&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2022/01/51808080738_7b931534be_c.jpg?w=600&ssl=1","width":799,"height":533},{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2022/01/51806961802_a64561eaec_c.jpg?fit=799%2C533&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2022/01/51806961802_a64561eaec_c.jpg?w=600&ssl=1","width":799,"height":533}],"recipe":{"filmSim":"Pro Neg. Std","monoWC":null,"monoMG":null,"grainRoughness":"Strong","grainSize":null,"colorChrome":null,"colorChromeFxBlue":null,"wbMode":"Kelvin","kelvin":7100,"wbRed":7,"wbBlue":-5,"dynamicRange":"DR400","dRangePriority":null,"highlight":0,"shadow":3,"color":-3,"sharpness":-2,"highIsoNR":-4,"clarity":null,"iso":"Auto up to ISO 6400","exposureComp":"+1/3 to +1 (typically)"}},{"id":16123,"name":"Cine Teal","url":"https://fujixweekly.com/2020/06/25/fujifilm-x-t20-x-trans-iii-film-simulation-recipe-cine-teal/","date":"2020-06-25","author":"Ritchie Roesch","sensor":"X-Trans III","xe5Compatible":false,"lookSummary":"Very warm, muted, faded color with soft highlights, deep shadows and fine grain, built on Pro Neg. Std","tags":["warm","cool","faded","cinematic","street","portrait","landscape","spring"],"kw":["mountain","city"],"images":[{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2020/06/50012501463_e209c64aea_c.jpg?fit=799%2C533&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2020/06/50012501463_e209c64aea_c.jpg?w=600&ssl=1","width":799,"height":533},{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2020/06/50013213342_4367ff98c1_c.jpg?fit=799%2C533&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2020/06/50013213342_4367ff98c1_c.jpg?w=600&ssl=1","width":799,"height":533},{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2020/06/50013291687_47ac97062c_c.jpg?fit=799%2C533&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2020/06/50013291687_47ac97062c_c.jpg?w=600&ssl=1","width":799,"height":533},{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2020/06/50012502848_1d35a0588b_c.jpg?fit=799%2C533&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2020/06/50012502848_1d35a0588b_c.jpg?w=600&ssl=1","width":799,"height":533}],"recipe":{"filmSim":"Pro Neg. Std","monoWC":null,"monoMG":null,"grainRoughness":"Weak","grainSize":null,"colorChrome":null,"colorChromeFxBlue":null,"wbMode":"Kelvin","kelvin":4500,"wbRed":2,"wbBlue":-8,"dynamicRange":"DR400","dRangePriority":null,"highlight":-1,"shadow":3,"color":-3,"sharpness":-1,"highIsoNR":-3,"clarity":null,"iso":"Auto up to ISO 6400","exposureComp":"+2/3 to +1 (typically)"}},{"id":119590,"name":"Astia Azure","url":"https://fujixweekly.com/2026/11/09/astia-azure-a-fujifilm-x-trans-iv-x-trans-v-film-simulation-recipe/","date":"2026-11-09","author":"Ritchie Roesch","sensor":"X-Trans V","xe5Compatible":true,"lookSummary":"Warm, subdued color with soft highlights, lifted shadows and fine grain, built on Astia","tags":["warm","faded","low-contrast","fuji","night","landscape","astia soft","x-trans v"],"kw":["mountain","night","desert"],"images":[{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2024/04/53629924356_c12e27380b_h.jpg?w=1600&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2024/04/53629924356_c12e27380b_h.jpg?resize=600%2C400&ssl=1","width":1600,"height":1067},{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2024/04/53580464308_4bd2a2e061_h.jpg?w=1600&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2024/04/53580464308_4bd2a2e061_h.jpg?resize=600%2C399&ssl=1","width":1600,"height":1065},{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2024/04/53630410140_be43d5ae46_h.jpg?w=1599&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2024/04/53630410140_be43d5ae46_h.jpg?resize=600%2C400&ssl=1","width":1599,"height":1066},{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2024/03/53581172792_6d9d844d1c_h.jpg?w=1600&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2024/03/53581172792_6d9d844d1c_h.jpg?resize=600%2C400&ssl=1","width":1600,"height":1067}],"recipe":{"filmSim":"Astia/Soft","monoWC":null,"monoMG":null,"grainRoughness":"Weak","grainSize":"Small","colorChrome":"Strong","colorChromeFxBlue":"Strong","wbMode":"Shade","kelvin":null,"wbRed":-2,"wbBlue":-2,"dynamicRange":"DR400","dRangePriority":null,"highlight":-1.5,"shadow":-1,"color":-2,"sharpness":-2,"highIsoNR":-4,"clarity":2,"iso":"Auto, up to ISO 6400","exposureComp":"+2/3 to +1 1/3 (typically)"}},{"id":119482,"name":"Atlantic Sunrise","url":"https://fujixweekly.com/2026/11/06/atlantic-sunrise-a-fujifilm-film-simulation-recipe/","date":"2026-11-06","author":"Ritchie Roesch","sensor":"X-Trans V","xe5Compatible":true,"lookSummary":"Very warm, rich color with soft highlights and lifted shadows, built on Provia","tags":["warm","low-contrast","kodak","night","portrait","landscape","provia standard","x-trans v"],"kw":["portrait"],"images":[{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2026/11/55621727268_15412bb3fc_h.jpg?w=1600&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2026/11/55621727268_15412bb3fc_h.jpg?resize=600%2C400&ssl=1","width":1600,"height":1067},{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2026/11/55624540539_8c37f8ca10_h.jpg?w=1600&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2026/11/55624540539_8c37f8ca10_h.jpg?resize=600%2C400&ssl=1","width":1600,"height":1067},{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2026/11/006-AtlanticSunriseRecipe-XtransV-DanAllen-SunsetAdirondackMountains.jpg?w=1600&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2026/11/006-AtlanticSunriseRecipe-XtransV-DanAllen-SunsetAdirondackMountains.jpg?resize=600%2C400&ssl=1","width":1600,"height":1067},{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2026/11/005-AtlanticSunriseRecipe-XtransV-DanAllen-Sunrise-LakeOntario.jpg?w=1067&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2026/11/005-AtlanticSunriseRecipe-XtransV-DanAllen-Sunrise-LakeOntario.jpg?resize=600%2C900&ssl=1","width":1067,"height":1600}],"recipe":{"filmSim":"Provia/Standard","monoWC":null,"monoMG":null,"grainRoughness":"Off","grainSize":null,"colorChrome":"Strong","colorChromeFxBlue":"Weak","wbMode":"Daylight","kelvin":null,"wbRed":4,"wbBlue":-2,"dynamicRange":"DR400","dRangePriority":null,"highlight":-1,"shadow":-1,"color":2,"sharpness":1,"highIsoNR":-4,"clarity":0,"iso":"Auto, up to ISO 6400","exposureComp":"-2 to +2/3 (typically)"}},{"id":118609,"name":"AgfaChrome RSX II 200 Expired","url":"https://fujixweekly.com/2026/10/27/agfachrome-rsx-ii-200-expired-a-film-simulation-recipe-for-5th-gen-fujifilm-cameras/","date":"2026-10-27","author":"Ritchie Roesch","sensor":"X-Trans V","xe5Compatible":true,"lookSummary":"Very warm, subdued color with soft highlights and strong grain, built on Eterna Bleach Bypass","tags":["warm","faded","cinematic","vintage","summer","night","street","portrait"],"kw":["night","street","autumn"],"images":[{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2026/10/55614369075_2e74af15c2_h.jpg?w=1599&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2026/10/55614369075_2e74af15c2_h.jpg?resize=600%2C400&ssl=1","width":1599,"height":1066},{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2026/10/55610092489_70f20982e8_h.jpg?w=1067&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2026/10/55610092489_70f20982e8_h.jpg?resize=600%2C900&ssl=1","width":1067,"height":1600},{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2026/10/55608434843_7373d4fe0f_h.jpg?w=1067&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2026/10/55608434843_7373d4fe0f_h.jpg?resize=600%2C900&ssl=1","width":1067,"height":1600},{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2026/10/55608257561_188411cdcf_h.jpg?w=1067&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2026/10/55608257561_188411cdcf_h.jpg?resize=600%2C900&ssl=1","width":1067,"height":1600}],"recipe":{"filmSim":"Eterna Bleach Bypass","monoWC":null,"monoMG":null,"grainRoughness":"Strong","grainSize":"Small","colorChrome":"Off","colorChromeFxBlue":"Strong","wbMode":"Auto Ambience Priority","kelvin":null,"wbRed":3,"wbBlue":-5,"dynamicRange":"DR-Auto","dRangePriority":null,"highlight":-1.5,"shadow":0.5,"color":-2,"sharpness":1,"highIsoNR":-4,"clarity":3,"iso":"Auto, up to ISO 6400","exposureComp":"-1/3 to +2/3 (typically)"}},{"id":118510,"name":"KinaColor 26","url":"https://fujixweekly.com/2026/10/22/kinacolor-26-film-simulation-recipe/","date":"2026-10-22","author":"Ritchie Roesch","sensor":"X-Trans V","xe5Compatible":true,"lookSummary":"Very warm, vivid color with lifted shadows and fine grain, built on Classic Neg.","tags":["warm","vibrant","summer","night","street","indoor","classic neg","x-trans v"],"kw":[],"images":[{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2026/10/55604220573_06d3b78509_h.jpg?w=1600&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2026/10/55604220573_06d3b78509_h.jpg?resize=600%2C400&ssl=1","width":1600,"height":1066},{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2026/10/55597227669_4cab5c720c_h.jpg?w=1067&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2026/10/55597227669_4cab5c720c_h.jpg?resize=600%2C900&ssl=1","width":1067,"height":1600},{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2026/10/55571369470_63e9108ed9_h.jpg?w=1067&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2026/10/55571369470_63e9108ed9_h.jpg?resize=600%2C900&ssl=1","width":1067,"height":1600},{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2026/10/55569914957_9b3bd3a232_h.jpg?w=1067&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2026/10/55569914957_9b3bd3a232_h.jpg?resize=600%2C900&ssl=1","width":1067,"height":1600}],"recipe":{"filmSim":"Classic Neg.","monoWC":null,"monoMG":null,"grainRoughness":"Weak","grainSize":"Small","colorChrome":"Strong","colorChromeFxBlue":"Weak","wbMode":"Auto","kelvin":null,"wbRed":3,"wbBlue":-5,"dynamicRange":"DR200","dRangePriority":null,"highlight":1,"shadow":-1,"color":4,"sharpness":-1,"highIsoNR":-4,"clarity":0,"iso":"Auto, up to ISO 6400","exposureComp":"-1/3 to +1/3 (typically)"}},{"id":118246,"name":"CineStill 800T v2","url":"https://fujixweekly.com/2026/09/29/cinestill-800t-v2-a-fujifilm-recipes-for-x-trans-v-cameras/","date":"2026-09-29","author":"Ritchie Roesch","sensor":"X-Trans V","xe5Compatible":true,"lookSummary":"Neutral, vivid color with bright highlights and strong grain, built on Reala Ace","tags":["cool","vibrant","cinematic","summer","night","reala ace","x-trans v"],"kw":[],"images":[{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2026/09/55549619049_14facf7edb_h.jpg?w=1600&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2026/09/55549619049_14facf7edb_h.jpg?resize=600%2C400&ssl=1","width":1600,"height":1067},{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2026/09/55549831670_0de6b74762_h.jpg?w=1067&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2026/09/55549831670_0de6b74762_h.jpg?resize=600%2C900&ssl=1","width":1067,"height":1600},{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2026/09/55556312972_084efb7175_h.jpg?w=1600&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2026/09/55556312972_084efb7175_h.jpg?resize=600%2C400&ssl=1","width":1600,"height":1067},{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2026/09/55557627275_685060210f_h.jpg?w=1600&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2026/09/55557627275_685060210f_h.jpg?resize=600%2C399&ssl=1","width":1600,"height":1065}],"recipe":{"filmSim":"Reala Ace","monoWC":null,"monoMG":null,"grainRoughness":"Strong","grainSize":"Small","colorChrome":"Off","colorChromeFxBlue":"Off","wbMode":"Kelvin","kelvin":4500,"wbRed":-1,"wbBlue":-3,"dynamicRange":"DR200","dRangePriority":null,"highlight":2,"shadow":0,"color":4,"sharpness":-1,"highIsoNR":-4,"clarity":-3,"iso":"Auto, up to ISO 6400","exposureComp":"-1/3 to +1/3 (typically)"}},{"id":116480,"name":"Retro Slide","url":"https://fujixweekly.com/2026/08/10/retro-slide-a-fujifilm-recipe-for-5th-gen-x-trans-v-cameras/","date":"2026-08-10","author":"Ritchie Roesch","sensor":"X-Trans V","xe5Compatible":true,"lookSummary":"Very cool, vivid color with deep shadows and fine grain, built on Nostalgic Neg.","tags":["cool","vibrant","kodak","vintage","summer","night","street","landscape"],"kw":["city"],"images":[{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2026/08/55455843450_1c6c6e5965_h.jpg?w=1600&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2026/08/55455843450_1c6c6e5965_h.jpg?resize=600%2C400&ssl=1","width":1600,"height":1067},{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2026/08/55454493922_46be626ac7_h.jpg?w=1067&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2026/08/55454493922_46be626ac7_h.jpg?resize=600%2C900&ssl=1","width":1067,"height":1600},{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2026/08/55454503362_481c1a3056_h.jpg?w=1600&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2026/08/55454503362_481c1a3056_h.jpg?resize=600%2C400&ssl=1","width":1600,"height":1067},{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2026/08/55455472411_70f0b34e5d_h.jpg?w=1600&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2026/08/55455472411_70f0b34e5d_h.jpg?resize=600%2C400&ssl=1","width":1600,"height":1067}],"recipe":{"filmSim":"Nostalgic Neg.","monoWC":null,"monoMG":null,"grainRoughness":"Weak","grainSize":"Small","colorChrome":"Strong","colorChromeFxBlue":"Weak","wbMode":"Kelvin","kelvin":5000,"wbRed":-1,"wbBlue":3,"dynamicRange":"DR400","dRangePriority":null,"highlight":0,"shadow":2,"color":4,"sharpness":-1,"highIsoNR":-4,"clarity":2,"iso":"Auto, up to ISO 6400","exposureComp":"+2/3 to +1 (typically)"}},{"id":116109,"name":"Classic Retro","url":"https://fujixweekly.com/2026/07/11/classic-retro-a-fujifilm-recipe-for-fifth-generation-cameras/","date":"2026-07-11","author":"Ritchie Roesch","sensor":"X-Trans V","xe5Compatible":true,"lookSummary":"Warm, subdued color with bright highlights, lifted shadows and strong grain, built on Classic Neg.","tags":["faded","vintage","street","classic neg","x-trans v"],"kw":["city"],"images":[{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2026/07/55383559708_ed69198b00_h.jpg?w=1600&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2026/07/55383559708_ed69198b00_h.jpg?resize=600%2C400&ssl=1","width":1600,"height":1067},{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2026/07/55383543728_10eea42a33_h.jpg?w=1067&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2026/07/55383543728_10eea42a33_h.jpg?resize=600%2C900&ssl=1","width":1067,"height":1600},{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2026/07/55379942337_8eceffa9e3_h.jpg?w=1600&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2026/07/55379942337_8eceffa9e3_h.jpg?resize=600%2C400&ssl=1","width":1600,"height":1067},{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2026/07/55381062009_1f7dfc929b_h.jpg?w=1600&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2026/07/55381062009_1f7dfc929b_h.jpg?resize=600%2C400&ssl=1","width":1600,"height":1067}],"recipe":{"filmSim":"Classic Neg.","monoWC":null,"monoMG":null,"grainRoughness":"Strong","grainSize":"Small","colorChrome":"Strong","colorChromeFxBlue":"Strong","wbMode":"Daylight","kelvin":null,"wbRed":0,"wbBlue":-3,"dynamicRange":"DR400","dRangePriority":null,"highlight":4,"shadow":-2,"color":-1,"sharpness":-2,"highIsoNR":-4,"clarity":2,"iso":"Auto, up to ISO 6400","exposureComp":"-2/3 to -1 (typically)"}},{"id":115153,"name":"Provia Positive","url":"https://fujixweekly.com/2026/05/27/fujifilm-recipe-provia-positive/","date":"2026-05-27","author":"Ritchie Roesch","sensor":"X-Trans V","xe5Compatible":true,"lookSummary":"Warm, vivid color with soft highlights and strong grain, built on Provia","tags":["warm","cool","vibrant","fuji","street","portrait","landscape","spring"],"kw":[],"images":[{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2026/05/55295174081_a2be04ccdd_h.jpg?w=1600&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2026/05/55295174081_a2be04ccdd_h.jpg?resize=600%2C400&ssl=1","width":1600,"height":1067},{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2026/05/55275063575_1bb87fd137_h.jpg?w=1067&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2026/05/55275063575_1bb87fd137_h.jpg?resize=600%2C900&ssl=1","width":1067,"height":1600},{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2026/05/55285175278_f1ef9c5d75_h.jpg?w=1600&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2026/05/55285175278_f1ef9c5d75_h.jpg?resize=600%2C400&ssl=1","width":1600,"height":1067},{"src":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2026/05/55280431237_652d493b3e_h.jpg?w=1600&ssl=1","thumb":"https://i0.wp.com/fujixweekly.com/wp-content/uploads/2026/05/55280431237_652d493b3e_h.jpg?resize=600%2C401&ssl=1","width":1600,"height":1068}],"recipe":{"filmSim":"Provia/Standard","monoWC":null,"monoMG":null,"grainRoughness":"Strong","grainSize":"Small","colorChrome":"Strong","colorChromeFxBlue":"Strong","wbMode":"Auto White Priority","kelvin":null,"wbRed":2,"wbBlue":-3,"dynamicRange":"DR400","dRangePriority":null,"highlight":-1,"shadow":1,"color":4,"sharpness":-1,"highIsoNR":-4,"clarity":2,"iso":"Auto, up to ISO 6400","exposureComp":"+1/3 to +1 (typically)"}}];

  const mbase = { monoWC: 0, monoMG: 0, grainRoughness: "Off", grainSize: null, smoothSkin: "Off", kelvin: null, dRangePriority: "Off", clarity: 0, tags: [], notes: "" };
  const mk = (o) => Object.assign({}, mbase, o);
  const MOCK_SLOTS = [
    { slot: 1, name: "Portra  800", unknown: [], recipe: mk({ filmSim: "Classic Neg.", dynamicRange: "DR400", colorChrome: "Weak", colorChromeFxBlue: "Weak", wbMode: "Daylight", wbRed: 3, wbBlue: -5, highlight: -2, shadow: -1, color: -3, sharpness: -2, highIsoNR: -4 }) },
    { slot: 2, name: "ALPINE NEGATIVE", unknown: [], recipe: mk({ filmSim: "Classic Chrome", dynamicRange: "DR-Auto", colorChrome: "Off", colorChromeFxBlue: "Strong", wbMode: "Auto", wbRed: 2, wbBlue: -4, highlight: -2, shadow: 1, color: 4, sharpness: 0, highIsoNR: -4 }) },
    { slot: 3, name: "Kodak ultramax 400", unknown: [], recipe: mk({ filmSim: "Classic Chrome", dynamicRange: "DR200", colorChrome: "Weak", colorChromeFxBlue: "Off", wbMode: "Auto", wbRed: -1, wbBlue: -5, highlight: 1, shadow: 1, color: 4, sharpness: 0, highIsoNR: -4 }) },
    { slot: 4, name: "Summer Chrome", unknown: [], recipe: mk({ filmSim: "Classic Chrome", dynamicRange: "DR-Auto", colorChrome: "Off", colorChromeFxBlue: "Off", wbMode: "Auto", wbRed: 5, wbBlue: -6, highlight: -2, shadow: -2, color: 3, sharpness: 0, highIsoNR: -4 }) },
    { slot: 5, name: "Warm Film", unknown: [], recipe: mk({ filmSim: "Classic Chrome", dynamicRange: "DR400", colorChrome: "Strong", colorChromeFxBlue: "Strong", wbMode: "Auto", wbRed: 5, wbBlue: -6, highlight: -2, shadow: -2, color: 4, sharpness: 0, highIsoNR: -4 }) },
    { slot: 6, name: "Rainny Day", unknown: [], recipe: mk({ filmSim: "Classic Neg.", dynamicRange: "DR400", colorChrome: "Weak", colorChromeFxBlue: "Off", wbMode: "Auto", wbRed: -1, wbBlue: -2, highlight: -2, shadow: 1, color: 0, sharpness: 0, highIsoNR: 0 }) },
    { slot: 7, name: "Night Fujifilm", unknown: [], recipe: mk({ filmSim: "Classic Neg.", dynamicRange: "DR-Auto", colorChrome: "Off", colorChromeFxBlue: "Off", wbMode: "Auto Ambience Priority", wbRed: 0, wbBlue: 0, highlight: -2, shadow: -0.5, color: 2, sharpness: 1, highIsoNR: -4 }) },
  ];
  function range(a, b, step) { const out = []; for (let v = a; v <= b + 1e-9; v += step) out.push(Math.round(v * 10) / 10); return out; }
  // Demo bodies, mirroring Camera/Models.cs. ?mock=1&camera=X-S20 picks one (default X-E5); unknown names fall back to X-E5.
  const WB_MODES = ["Auto", "Daylight", "Incandescent", "Underwater", "Fluorescent 1", "Fluorescent 2", "Fluorescent 3", "Shade", "Kelvin",
    "Custom 1", "Custom 2", "Custom 3", "Auto White Priority", "Auto Ambience Priority"];
  const MOCK_BODIES = {
    "X-E5": { generation: "X-Trans V", slotCount: 7, bodyStyle: "rangefinder", firmware: "1.12", support: "confirmed", filmSimDial: true },
    "X-T5": { generation: "X-Trans V", slotCount: 7, bodyStyle: "slr", firmware: "4.20", support: "likely" },
    "X-S20": { generation: "X-Trans V", slotCount: 4, bodyStyle: "slr", firmware: "2.10", support: "likely", noSettings: ["smoothSkin"], noSims: ["Reala Ace"] },
    "GFX100S": { generation: "GFX", slotCount: 6, bodyStyle: "slr", firmware: "3.10", support: "likely" },
    "X-T3": { generation: "X-Trans IV", slotCount: 0, bodyStyle: "slr", firmware: "4.10", support: "unsupported", state: "unsupported" },
  };
  // URL: ?mock=1&cam=X-S20 (also body= or camera=) picks the body; cam=wrongMode | inUse | absent | unsupported picks a
  // state instead (same parameters as components/connection.js).
  const MOCK_STATES = ["ready", "absent", "wrongMode", "inUse", "busy", "unsupported"];
  const mockKey = (v) => { const w = String(v || "").toUpperCase().replace(/[\s-]+/g, ""); return Object.keys(MOCK_BODIES).find((k) => k.toUpperCase().replace(/-/g, "") === w) || null; };
  const mockStateOf = (v) => MOCK_STATES.find((s) => s.toLowerCase() === String(v || "").toLowerCase()) || null;
  /* One demo camera (review round 3, P1-3). The URL sets where it starts; FujiLit.demoCamera.set() (the connection
     card's simulate() and Ctrl+Alt+U) and ?unplugAfter=N change it from then on. Everything in demo asks this one
     place (GET /api/camera, slot reads and writes, the codec), so a load's check between slots sees a simulated
     unplug exactly as it would see a real one. */
  let demoCamOverride = null;   // { model, state } once something has changed the demo camera; null = the URL's
  let demoWrites = 0;           // successful demo slot writes this session, for ?unplugAfter=N
  function mockBodyFromUrl() {
    const q = new URLSearchParams(location.search);
    const cam = q.get("cam");
    const st = mockStateOf(cam);
    const model = mockKey(q.get("body")) || mockKey(cam) || mockKey(q.get("camera")) || (st === "unsupported" ? "X-T3" : "X-E5");
    return { model, state: st && st !== "ready" ? st : (MOCK_BODIES[model].state || "ready") };
  }
  function mockBody() {
    const pick = demoCamOverride || mockBodyFromUrl();
    const b = Object.assign({ model: pick.model }, MOCK_BODIES[pick.model]);
    if (pick.state && pick.state !== "ready") b.state = pick.state; else delete b.state;
    return b;
  }
  /** demoCamera (demo only): the one demo camera the shell, the connection card and the load all read.
   *   get() -> { model, state }; set(x) with a state ("ready" | "absent" | "wrongMode" | "inUse" | "busy" |
   *   "unsupported") or a body ("X-S20"), the same words as connection.simulate(); on(fn) -> unsubscribe.
   *   A change emits "demo:camera" and runs one camera check, so the sidebar status and "camera" listeners follow.
   *   No-op outside demo. */
  const demoCamEvents = emitter();
  const demoCamera = {
    get() { const b = mockBody(); return { model: b.model, state: b.state || "ready" }; },
    set(x) {
      if (!state.demo) return demoCamera.get();
      const cur = demoCamera.get();
      const model = mockKey(x);
      const st = mockStateOf(x);
      if (model) demoCamOverride = { model, state: MOCK_BODIES[model].state || "ready" };
      else if (st === "unsupported") demoCamOverride = { model: MOCK_BODIES[cur.model].slotCount ? "X-T3" : cur.model, state: st };
      else if (st) demoCamOverride = { model: st === "ready" && !MOCK_BODIES[cur.model].slotCount ? "X-E5" : cur.model, state: st };
      else return cur;
      const now = demoCamera.get();
      if (now.model !== cur.model || now.state !== cur.state) {
        demoCamEvents.fire(now);
        emit("demo:camera", now);
        if (booted) checkCamera().catch(() => {});
      }
      return now;
    },
    on(fn) { return demoCamEvents.on(fn); },
  };
  function mockCodec() {
    const b = mockBody();
    const writable = {
      filmSim: FILM_SIMS.filter((s) => !(b.noSims || []).includes(s)), monoWC: range(-18, 18, 1), monoMG: range(-18, 18, 1),
      grainRoughness: OWS.slice(), grainSize: ["Small", "Large"], colorChrome: OWS.slice(), colorChromeFxBlue: OWS.slice(), smoothSkin: OWS.slice(),
      wbMode: WB_MODES.slice(), kelvin: range(2500, 10000, 10), wbRed: range(-9, 9, 1), wbBlue: range(-9, 9, 1),
      dynamicRange: ["DR100", "DR200", "DR400", "DR-Auto"], dRangePriority: ["Off", "Weak", "Strong", "Auto"],
      highlight: range(-2, 4, 0.5), shadow: range(-2, 4, 0.5), color: range(-4, 4, 1), sharpness: range(-4, 4, 1),
      highIsoNR: range(-4, 4, 1), clarity: range(-5, 5, 1),
    };
    for (const f of b.noSettings || []) writable[f] = [];
    // Same shape as GET /api/codec (API.md). `likely` = sourced codes not yet verified on a real body.
    return {
      model: b.model, displayName: b.model, support: b.support, slotCount: b.slotCount, toneStep: 0.5, writable,
      likely: { grainRoughness: OWS.slice(), grainSize: ["Small", "Large"], dynamicRange: ["DR-Auto"], dRangePriority: ["Weak", "Strong", "Auto"],
        highIsoNR: [-3, -2, -1, 1, 2, 3, 4], kelvin: writable.kelvin.slice(), wbMode: WB_MODES.filter((m) => !["Auto", "Daylight"].includes(m)) },
      unavailable: [], maxNameLength: 25,
    };
  }
  function mockCamera() {
    const b = mockBody();
    const codec = mockCodec();
    const settings = Object.keys(codec.writable).filter((f) => codec.writable[f].length);
    // Like the real service: model fields are null while no usable camera is connected.
    if (b.state === "absent" || b.state === "wrongMode" || b.state === "inUse") {
      const error = { absent: null, wrongMode: "A Fujifilm camera is plugged in, but it isn't in USB RAW CONV./BACKUP RESTORE mode.",
        inUse: "Another program is using the camera." }[b.state];
      return { connected: false, model: null, displayName: null, firmware: null, currentSlot: null, state: b.state, mock: true, busy: false, error,
        generation: null, slotCount: null, bodyStyle: null, support: null, capabilities: null };
    }
    return {
      connected: true, model: b.model, displayName: b.model, firmware: b.firmware, currentSlot: b.slotCount ? 1 : null,
      state: b.state || "ready", mock: true, busy: b.state === "busy",
      error: b.state === "unsupported" ? `The ${b.model} doesn't support custom slots over USB.` : null,
      generation: b.generation, slotCount: b.slotCount, bodyStyle: b.bodyStyle, support: b.support,
      capabilities: { settings, filmSims: codec.writable.filmSim.slice(), wbModes: WB_MODES.slice(), toneStep: 0.5, filmSimDial: !!b.filmSimDial, unavailable: [] },
    };
  }
  // Mirrors the real codec: every value is writable on the X-E5, so the demo uses the same writable lists as GET /api/codec.
  // The codec follows the one demo camera (P1-3), so it is built per request, not once.
  let mockLibrary = [];
  const mockSlotsRead = { at: null };

  // ---- mock search: synonyms + typo correction, so "snowboarding" and "snowbording" both find sims ----
  const SYNONYMS = {
    snowboarding: ["snow", "winter", "ski", "mountain"], snowboard: ["snow", "winter", "ski", "mountain"],
    skiing: ["snow", "winter", "ski", "mountain"], ski: ["snow", "winter", "ski", "mountain"], snow: ["snow", "winter"],
    winter: ["winter", "snow"], mountain: ["mountain"], mountains: ["mountain"], beach: ["beach", "summer", "sun"],
    summer: ["summer", "sun", "beach"], night: ["night", "neon", "city"], neon: ["neon", "night"], portrait: ["portrait"],
    street: ["street", "city"], forest: ["forest", "autumn"], moody: ["night", "rain", "forest"], warm: ["warm"], "b&w": ["monochrome", "acros"],
    bw: ["monochrome", "acros"], kodak: ["kodak"], portra: ["portra"], gold: ["gold"],
  };
  function lev(a, b) {
    const m = a.length, n = b.length; const d = Array.from({ length: m + 1 }, (_, i) => [i]);
    for (let j = 1; j <= n; j++) d[0][j] = j;
    for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    return d[m][n];
  }
  function mockVocab() {
    const v = new Set(Object.keys(SYNONYMS));
    for (const s of MOCK_SIMS) { (s.kw || []).forEach((w) => v.add(w)); s.name.toLowerCase().split(/[^a-z0-9]+/).forEach((w) => w.length > 3 && v.add(w)); }
    return [...v];
  }
  function mockSearch(q) {
    const words = String(q || "").toLowerCase().split(/\s+/).filter(Boolean);
    const vocab = mockVocab();
    const corrections = [];
    const terms = new Set();
    for (let w of words) {
      if (!vocab.includes(w) && w.length > 4) {
        let best = null, bd = 3;
        for (const c of vocab) { const d = lev(w, c); if (d < bd) { bd = d; best = c; } }
        if (best && bd <= 2) { corrections.push({ from: w, to: best }); w = best; }
      }
      (SYNONYMS[w] || [w]).forEach((t) => terms.add(t));
      terms.add(w);
    }
    const scored = [];
    for (const s of MOCK_SIMS) {
      let score = 0; const hints = [];
      const name = s.name.toLowerCase(); const fs = (s.recipe.filmSim || "").toLowerCase();
      for (const t of terms) {
        if (name.includes(t)) { score += 5; hints.push("name:partial"); }
        if ((s.kw || []).includes(t)) { score += 3; hints.push(corrections.length ? `fuzzy:${corrections[0].from}\u2192${corrections[0].to}` : (words.includes(t) ? `word:${t}` : `synonym:${t}`)); }
        if ((s.tags || []).some((g) => g.includes(t))) { score += 2; hints.push(`word:${t}`); }
        if (fs.includes(t)) { score += 4; hints.push(`filmSim:${s.recipe.filmSim}`); }
        if ((s.lookSummary || "").toLowerCase().includes(t)) score += 1;
      }
      if (score > 0) scored.push({ s, score, hints: [...new Set(hints)].slice(0, 2) });
    }
    scored.sort((a, b) => b.score - a.score);
    let closestMatches = false;
    let list = scored;
    if (!list.length && words.length) { closestMatches = true; list = MOCK_SIMS.slice(0, 8).map((s) => ({ s, hints: ["closest:"] })); }
    return {
      items: list.map(({ s, hints }) => feedItemOf(s, 0, hints)), nextCursor: null, total: list.length,
      closestMatches, corrections, terms: [...terms],
    };
  }
  function feedItemOf(s, i, matchedOn) {
    const im = s.images[i] || s.images[0] || {};
    return { simId: String(s.id), photo: im.src, thumb: im.thumb || im.src, w: im.width || 3, h: im.height || 2, name: s.name,
      filmSim: s.recipe && s.recipe.filmSim, look: s.lookSummary, color: null, matchedOn: matchedOn && matchedOn.length ? matchedOn : undefined };
  }
  function mockFeed(filter) {
    const f = String(filter || "");
    const parts = f.split(",").map((x) => x.trim()).filter(Boolean);
    const q = parts.find((p) => p.startsWith("q:"));
    if (q) return mockSearch(q.slice(2));
    const sim = parts.find((p) => p.startsWith("sim:"));
    const like = parts.find((p) => p.startsWith("like:"));
    let pool = MOCK_SIMS;
    if (sim) { const n = sim.slice(4).toLowerCase(); pool = pool.filter((s) => (s.recipe.filmSim || "").toLowerCase() === n); return { items: pool.map((s) => feedItemOf(s, 0)), nextCursor: null, total: pool.length }; }
    if (like) pool = pool.filter((s) => String(s.id) !== like.slice(5));
    const items = [];
    const depth = Math.max(...pool.map((s) => s.images.length), 0);
    for (let i = 0; i < depth; i++) pool.forEach((s) => { if (s.images[i]) items.push(feedItemOf(s, i)); });
    return { items, nextCursor: null, total: items.length };
  }
  function mockShelves() {
    const card = (s) => Object.assign(feedItemOf(s, 0), { look: s.lookSummary });
    const snow = MOCK_SIMS.filter((s) => (s.kw || []).some((k) => ["snow", "winter", "mountain"].includes(k)));
    const xe5 = MOCK_SIMS.filter((s) => s.xe5Compatible);
    return {
      featured: snow[0] ? { collection: "Snow & Mountains", sim: card(snow[0]) } : null,
      shelves: [
        { id: "snow-mountains", title: "Snow & Mountains", subtitle: "Cold light, bright whites", total: snow.length, filter: "shelf:snow-mountains", sims: snow.slice(0, 12).map(card) },
        { id: "x-e5", title: camera().known && takesLoads() ? `Made for your ${cameraName()}` : "Newest sims", subtitle: camera().known && takesLoads() ? "Written for cameras like yours, newest first" : "The latest from Fuji X Weekly", total: xe5.length, filter: "shelf:x-e5", sims: xe5.slice(0, 12).map(card) },
      ],
      catalog: { ready: true, count: MOCK_SIMS.length, building: null },
    };
  }
  function mockSimDetail(id) {
    const want = String(id).replace(/^fxw-/, "");
    const s = MOCK_SIMS.find((x) => String(x.id) === want);
    if (!s) return null;
    return {
      id: String(s.id), name: s.name, url: s.url, date: s.date, author: s.author || "Ritchie Roesch", source: "Fuji X Weekly",
      sensor: s.sensor, xe5Compatible: s.xe5Compatible, worksOnXe5: s.xe5Compatible, lookSummary: s.lookSummary, look: s.lookSummary,
      tags: s.tags, images: s.images.map((i) => ({ src: i.src, thumb: i.thumb, width: i.width, height: i.height, color: null })),
      recipe: clone(s.recipe),
    };
  }
  function httpError(status, message, data) { const e = new Error(message); e.status = status; e.data = data || { error: message }; return e; }

  /** In-memory demo backend. Never touches the network; camera writes go only to MOCK_SLOTS. */
  async function mockRoute(method, path, body, confirm) {
    const [p, qs = ""] = path.split("?");
    const q = new URLSearchParams(qs);
    let m;
    await sleep(60);
    if (method === "GET" && p === "/api/camera") return mockCamera();
    const body0 = mockBody();
    if (/^\/api\/camera\/slots/.test(p) && ["absent", "wrongMode", "inUse"].includes(body0.state)) {
      throw httpError(503, "The camera isn't connected.", { error: "The camera isn't connected.", state: body0.state });
    }
    if (method === "GET" && p === "/api/camera/slots") {
      if (!body0.slotCount) throw httpError(503, `The ${body0.model} doesn't support custom slots over USB.`, { error: `The ${body0.model} doesn't support custom slots over USB.`, state: "unsupported" });
      for (let i = 1; i <= body0.slotCount; i++) { state.readStep = i; emit("slots:reading", i); await sleep(110); }
      mockSlotsRead.at = new Date().toISOString();
      return { slots: clone(MOCK_SLOTS.slice(0, body0.slotCount)), restoredTo: 1, readAt: mockSlotsRead.at, cached: false,
        model: body0.model, displayName: body0.model, slotCount: body0.slotCount };
    }
    if (method === "GET" && p === "/api/codec") return mockCodec();
    if (method === "GET" && p === "/api/recipes") return clone(mockLibrary).sort((a, b) => b.updatedAt - a.updatedAt);
    if (method === "POST" && p === "/api/recipes") {
      const t = Date.now(); const rec = clone(body || {});
      const same = rec.sourceUrl ? mockLibrary.find((x) => x.sourceUrl === rec.sourceUrl) : rec.id ? mockLibrary.find((x) => x.id === rec.id) : null;
      if (same) { Object.assign(same, rec, { id: same.id, updatedAt: t }); return clone(same); }
      rec.id = "r-" + Math.random().toString(36).slice(2, 9); rec.createdAt = t; rec.updatedAt = t;
      mockLibrary.unshift(rec);
      return clone(rec);
    }
    if (method === "DELETE" && (m = /^\/api\/recipes\/(.+)$/.exec(p))) {
      const id = decodeURIComponent(m[1]); const before = mockLibrary.length;
      mockLibrary = mockLibrary.filter((x) => x.id !== id);
      if (mockLibrary.length === before) throw httpError(404, "That sim isn't in My Sims any more.");
      return { ok: true };
    }
    if (method === "POST" && (m = /^\/api\/camera\/slots\/(\d)\/write$/.exec(p))) {
      if (!confirm) throw httpError(428, "Writing to the camera needs confirmation (header X-Confirm: write).");
      const n = Number(m[1]);
      if (!(n >= 1 && n <= body0.slotCount)) throw httpError(400, `The ${body0.model} has ${body0.slotCount} custom slots (C1–C${body0.slotCount}), so C${n} doesn't exist.`);
      await sleep(700);
      // Same result shape and meaning as the real write (API.md): ok = everything reads back as intended.
      // Values the codec can't take are skipped (set by hand), not written. ?mismatch=1 makes one setting read back
      // differently (ok: false, with mismatches and failures), so the "read back differently" path can be seen in demo.
      const prevRecipe = MOCK_SLOTS[n - 1].recipe;
      const written = clone(body.recipe); const mismatches = [], skipped = [], unsupported = [], failures = [], unchanged = [];
      const codec0 = mockCodec();
      for (const f of RECIPE_FIELDS) {
        const allowed = codec0.writable[f];
        if (written[f] == null) continue;
        if (allowed && !allowed.some((a) => String(a) === String(written[f]))) {
          // Like the service: a value this body can't take is `unsupported` (with the reason); neutral values for a
          // setting it doesn't have are dropped silently; anything else is `skipped` (code not known yet).
          const neutral = written[f] === 0 || written[f] === "Off";
          if (!allowed.length) { if (!neutral) unsupported.push({ field: f, reason: `The ${body0.model} doesn't have ${(FIELD_LABELS[f] || f).toLowerCase()}.` }); }
          else if (f === "filmSim") unsupported.push({ field: f, reason: `The ${body0.model} doesn't have ${written[f]}.` });
          else skipped.push({ field: f, reason: "FujiLit can't set this value yet" });
          written[f] = prevRecipe[f];
        } else if (String(prevRecipe[f]) === String(written[f])) unchanged.push(f);
      }
      if (new URLSearchParams(location.search).get("mismatch") === "1") {
        const f = written.highlight != null ? "highlight" : "color";
        const expected = written[f]; const actual = prevRecipe[f] != null && String(prevRecipe[f]) !== String(expected) ? prevRecipe[f] : Number(expected || 0) - 1;
        mismatches.push({ field: f, expected, actual });
        failures.push({ field: f, prop: "0xD1A6", responseCode: 8220, responseCodeHex: "0x201C", responseName: "InvalidDevicePropValue" });
        written[f] = actual;
      }
      MOCK_SLOTS[n - 1] = { slot: n, name: body.name, unknown: [], recipe: clone(written) };
      // ?unplugAfter=N (P1-3): the cable comes out once N slots have been written, so the load's check before its
      // next slot finds no camera and the "Camera unplugged after Slot N" card can be walked in demo.
      demoWrites++;
      const unplugAfter = Number(new URLSearchParams(location.search).get("unplugAfter"));
      if (unplugAfter >= 1 && demoWrites === unplugAfter) demoCamera.set("absent");
      const ok = !mismatches.length && !failures.length;
      return { ok, responseCode: 8193, responseCodeHex: "0x2001", written, mismatches, skipped, unsupported, failures, unchanged,
        rejectedButMatching: [], restoredTo: 1, error: ok ? null : `Slot ${n} was written, but ${mismatches.length} setting read back differently.` };
    }
    if (method === "POST" && (m = /^\/api\/camera\/slots\/(\d)\/rename$/.exec(p))) {
      if (!confirm) throw httpError(428, "Renaming a camera slot needs confirmation (header X-Confirm: write).");
      await sleep(400); MOCK_SLOTS[Number(m[1]) - 1].name = body.name; return { ok: true, name: body.name, error: null };
    }
    if (method === "GET" && p === "/api/feed") return mockFeed(q.get("filter") || (q.get("q") ? "q:" + q.get("q") : ""));
    if (method === "GET" && p === "/api/shelves") return mockShelves();
    if (method === "GET" && (m = /^\/api\/sims\/(.+)$/.exec(p))) {
      const s = mockSimDetail(decodeURIComponent(m[1]));
      if (!s) throw httpError(404, "That sim isn't in the catalog.");
      return s;
    }
    if (method === "GET" && p === "/api/fxw/search") return { query: q.get("q"), terms: [], total: 0, page: 1, hasMore: false, results: [] };
    throw httpError(404, "Unknown API endpoint.");
  }
  const MOCK_STATEFUL = /^\/api\/(camera|recipes|codec)(\/|$)/;
  function mockFileNames(p) {
    const rel = p.replace(/^\/api\//, "").replace(/^\/+|\/+$/g, "");
    const segs = rel.split("/");
    const names = [segs.join("-")];
    if (segs.length > 1) { names.push(segs[0]); if (segs[0].endsWith("s")) names.push(segs[0].slice(0, -1)); }
    return [...new Set(names)];
  }
  async function demoGet(path, signal) {
    const p = path.split("?")[0];
    const qs = new URLSearchParams(path.split("?")[1] || "");
    const inlineFirst = MOCK_STATEFUL.test(p)
      || (p === "/api/feed" && (/(^|,)q:/.test(qs.get("filter") || "") || qs.get("q")))
      || (/^\/api\/sims\//.test(p) && mockSimDetail(decodeURIComponent(p.slice(10))));
    if (!inlineFirst) {
      for (const name of mockFileNames(p)) {
        try {
          const res = await fetch(`mock/${name}.json`, { signal, cache: "no-store" });
          if (res.ok) {
            const data = await res.json();
            try {
              if (p === "/api/feed" && data && Array.isArray(data.items)) data.items.forEach((it) => { if (!simCache.has(String(it.simId))) cacheSim(it); });
              if (p === "/api/shelves" && data) {
                (data.shelves || []).forEach((sh) => (sh.sims || sh.items || []).forEach((it) => { if (!simCache.has(String(it.simId != null ? it.simId : it.id))) cacheSim(it); }));
                if (data.featured && data.featured.sim) cacheSim(data.featured.sim);
              }
            } catch (_) { /* cache is best effort */ }
            // A generic mock/sim.json stands in for every id: keep the requested id, and the name/photos already seen in a feed.
            if (/^\/api\/sims\//.test(p) && data && typeof data === "object" && !Array.isArray(data)) {
              const id = decodeURIComponent(p.slice(10));
              if (String(data.id) !== id) {
                const c = simCache.get(id);
                Object.assign(data, { id });
                if (c) {
                  data.name = c.name;
                  if (c.filmSim && data.recipe) data.recipe = Object.assign({}, data.recipe, { filmSim: c.filmSim });
                  if (c.look) { data.look = c.look; data.lookSummary = c.lookSummary || c.look; }
                  if (c.images.length) data.images = c.images.map((i) => ({ src: i.src, thumb: i.thumb, width: i.w, height: i.h, color: i.color }));
                }
              }
            }
            return data;
          }
        } catch (e) { if (e && e.name === "AbortError") throw e; }
      }
    }
    return mockRoute("GET", path, undefined, false);
  }

  // ==================================================================
  // API client. One stable object; each call dispatches on state.demo.
  // ==================================================================
  async function req(method, path, body, confirm, signal) {
    const headers = { Accept: "application/json" };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (confirm) headers["X-Confirm"] = "write";
    const res = await fetch(path, { method, headers, signal, body: body !== undefined ? JSON.stringify(body) : undefined });
    let data = null;
    try { data = await res.json(); } catch (_) { /* empty body */ }
    if (!res.ok) throw httpError(res.status, (data && data.error) || "FujiLit's service had a problem with that request.", data);
    return data;
  }
  const api = {
    /** api.get(path, { signal }) -> parsed JSON. Demo: mock/<path-with-dashes>.json, else the inline demo backend. */
    get(path, opts) { const signal = opts && opts.signal; return state.demo ? demoGet(path, signal) : req("GET", path, undefined, false, signal); },
    /** api.post(path, body, confirm) -> parsed JSON. confirm=true adds X-Confirm: write. Demo never hits the network. */
    post(path, body, confirm) { return state.demo ? mockRoute("POST", path, body, !!confirm) : req("POST", path, body === undefined ? {} : body, !!confirm); },
    del(path) { return state.demo ? mockRoute("DELETE", path) : req("DELETE", path); },
    // Convenience wrappers kept from the earlier shell.
    camera() { return api.get("/api/camera"); },
    slots() { return api.get("/api/camera/slots"); },
    codec() { return api.get("/api/codec"); },
    recipes() { return api.get("/api/recipes"); },
    saveRecipe(r) { return api.post("/api/recipes", r); },
    deleteRecipe(id) { return api.del("/api/recipes/" + encodeURIComponent(id)); },
    write(n, recipe, name) { return api.post(`/api/camera/slots/${n}/write`, { recipe, name }, true); },
    rename(n, name) { return api.post(`/api/camera/slots/${n}/rename`, { name }, true); },
  };
  /**
   * friendlyError(e, what?) -> one plain sentence for a toast or an inline error. Never shows a status code.
   * what: what the person was doing, as a verb phrase: "save that", "read your camera", "load the feed".
   *   friendlyError(err, "save that") -> "Couldn't save that. Try again."
   * The service's own message is kept only when it is already plain language (camera states, slot limits).
   */
  function friendlyError(e, what) {
    const act = String(what || "do that").trim().replace(/[.!]+$/, "");
    const head = `Couldn't ${act}.`;
    if (e && e.name === "AbortError") return "";
    const status = e && e.status;
    if (!status) {
      // fetch threw (no response): the service is down, or the code failed before the request.
      if (e && e instanceof TypeError && /fetch|network|load failed/i.test(String(e.message))) return `${head} FujiLit's service isn't responding. It retries on its own; try again in a moment.`;
      const m = e && typeof e.message === "string" ? e.message.trim() : "";
      return m && plainMessage(m) ? m : `${head} Try again.`;
    }
    const m = (e.data && typeof e.data.error === "string" && e.data.error) || (typeof e.message === "string" ? e.message : "");
    if (status === 404) return plainMessage(m) ? m : `${head} It isn't there any more.`;
    if (status === 428) return `${head} The camera needs a confirmed load. Use Load onto camera in the Camera bag.`;
    if (status === 503 || status === 409) return plainMessage(m) ? `${head} ${m}` : `${head} The camera is busy or not connected. Check the cable and try again.`;
    if (status >= 500) return `${head} Try again.`;
    return plainMessage(m) ? `${head} ${m}` : `${head} Try again.`;
  }
  /** A service message fit to show as is: a sentence, no status codes, no exception names, not too long. */
  function plainMessage(m) {
    m = String(m || "").trim();
    return !!m && m.length <= 200 && !/service returned an error|\(\d{3}\)|exception|stack|\bat [A-Z]\w+\.|0x[0-9a-f]{3,}|null reference|undefined|NaN/i.test(m);
  }
  /** isDemo() -> true only when the page was opened with ?mock=1. Demo never writes to a camera. */
  function isDemo() { return !!state.demo; }

  /** imgUrl(src, width?) -> a URL to put in <img src>. Live: sized through /api/img; demo: the source as is. */
  function imgUrl(src, w) {
    if (!src) return null;
    if (state.demo || /^\/api\/img/.test(src) || /^(data|blob):/.test(src)) return src;
    if (!/^https?:/.test(src)) return src;
    return `/api/img?u=${encodeURIComponent(src)}${w ? `&w=${Math.round(w)}` : ""}`;
  }

  // ==================================================================
  // Sims: one normalised shape for the plain views
  // ==================================================================
  const simCache = new Map(); // id -> normalised sim (feed items are partial: recipe may be null)
  /** Normalised sim: { id, name, url, look, filmSim, recipe|null, images:[{src,thumb,w,h,color}], author, xe5 } */
  function normSim(raw) {
    if (!raw) return null;
    const recipe = raw.recipe || null;
    let images = (raw.images || []).map((i) => ({ src: i.src || i.photo, thumb: i.thumb || i.src, w: i.width || i.w, h: i.height || i.h, color: i.color || null }));
    if (!images.length && (raw.photo || raw.thumb || raw.image)) images = [{ src: raw.photo || raw.image, thumb: raw.thumb || raw.photo || raw.image, w: raw.w, h: raw.h, color: raw.color || null }];
    return {
      id: String(raw.simId != null ? raw.simId : raw.id),
      name: raw.name || raw.title || "Untitled sim",
      url: raw.url || raw.sourceUrl || null,
      look: raw.look || raw.lookSummary || null,
      lookSummary: raw.lookSummary || raw.look || null,
      filmSim: raw.filmSim || (recipe && recipe.filmSim) || null,
      recipe, images,
      author: raw.author || "Ritchie Roesch",
      xe5: raw.worksOnXe5 != null ? raw.worksOnXe5 : raw.xe5Compatible != null ? raw.xe5Compatible : null,
    };
  }
  function cacheSim(raw) {
    const s = normSim(raw);
    if (!s) return s;
    const prev = simCache.get(s.id);
    const merged = prev ? Object.assign({}, prev, Object.fromEntries(Object.entries(s).filter(([k, v]) => v != null && !(Array.isArray(v) && !v.length)))) : s;
    if (prev && prev.images.length > merged.images.length) merged.images = prev.images;
    simCache.set(s.id, merged);
    return merged;
  }
  async function getSim(id, signal) {
    id = String(id);
    const c = simCache.get(id);
    if (c && c.recipe && c.images.length) return c;
    try { return cacheSim(await api.get("/api/sims/" + encodeURIComponent(id), { signal })); }
    catch (e) { if (c) return c; throw e; }
  }

  /** Search used by the plain results view: catalog first, live Fuji X Weekly second. Returns { items, total, corrections, closestMatches }. */
  async function searchSims(q, signal) {
    const enc = encodeURIComponent;
    const perSim = (items) => { const seen = new Set(); return (items || []).filter((it) => { const k = String(it.simId); if (seen.has(k)) return false; seen.add(k); return true; }); };
    for (const url of [`/api/feed?filter=${enc("q:" + q)}`, `/api/feed?q=${enc(q)}`]) {
      try {
        const r = await api.get(url, { signal });
        const items = perSim(r && r.items);
        if (items.length || state.demo) { items.forEach(cacheSim); return { items, total: r.total != null ? r.total : items.length, corrections: r.corrections || [], closestMatches: !!r.closestMatches, livePending: r.livePending === true }; }
      } catch (e) { if (e && e.name === "AbortError") throw e; }
    }
    const r = await api.get(`/api/fxw/search?q=${enc(q)}&xtransV=true`, { signal });
    const items = (r.results || []).map((x) => {
      const sim = cacheSim({ id: "live:" + x.id, name: x.title, url: x.url, image: x.image, recipe: x.recipe, xe5Compatible: x.xe5Compatible });
      return { simId: sim.id, photo: x.image, thumb: x.image, w: null, h: null, name: x.title, filmSim: x.recipe && x.recipe.filmSim };
    });
    return { items, total: items.length, corrections: [], closestMatches: false };
  }

  // ==================================================================
  // Camera bag: client state in localStorage ("fujilit.bag")
  // Item shape: { simId: string, slot: 1..slotCount(), name, filmSim, thumb, url, recipe|null, addedAt }
  // Slots past the camera's last one (e.g. C5 to C7 on a 4-slot X-S20) stay in the bag but never load; bag.js shows them.
  // ==================================================================
  const BAG_KEY = "fujilit.bag";
  const MAX_SLOTS = 7;
  const bagEvents = emitter();
  let bagItems = (store(BAG_KEY) || []).filter((x) => x && x.simId && x.slot >= 1 && x.slot <= MAX_SLOTS);
  function bagChanged() { bagItems.sort((a, b) => a.slot - b.slot); store(BAG_KEY, bagItems); updateBagButton(); bagEvents.fire(bag.items()); emit("bag", bag.items()); }
  const bag = {
    items() { return clone(bagItems); },
    /** add(sim, slot?) -> the bag item, or false when refused (bag full, no id). Re-adding a sim returns its existing item. */
    add(sim, slot) {
      const s = normSim(sim) || {};
      if (!s.id || s.id === "undefined") return false;
      const existing = bagItems.find((x) => x.simId === s.id);
      if (existing) { if (slot) bag.move(s.id, slot); return clone(existing); }
      const count = slotCount();
      const taken = new Set(bagItems.map((x) => x.slot));
      const free = []; for (let i = 1; i <= count; i++) if (!taken.has(i)) free.push(i);
      if (!free.length) { toast(camera().known ? `Your Camera bag is full: the ${cameraName()} has ${count} slots. Remove a sim to add another.` : "Your Camera bag is full. Remove a sim to add another."); return false; }
      const inUse = state.camera && state.camera.currentSlot;
      slot = Number(slot);
      let n = slot >= 1 && slot <= count && !taken.has(slot) ? slot : null;
      if (!n) n = free.find((i) => i !== inUse) || free[0];
      const cached = simCache.get(s.id);
      const item = { simId: s.id, slot: n, name: s.name, filmSim: s.filmSim, thumb: (s.images[0] && (s.images[0].thumb || s.images[0].src)) || null,
        url: s.url || (cached && cached.url) || null, recipe: s.recipe || (cached && cached.recipe) || null, addedAt: Date.now() };
      bagItems.push(item);
      // Adding never opens the drawer (review round 3, P2-1): browsing carries on, the HUD offers "Open bag", and
      // the drawer opens only from the Bag button, B, or an explicit "Open bag".
      bagChanged();
      return clone(item);
    },
    remove(simId) { const n = bagItems.length; bagItems = bagItems.filter((x) => x.simId !== String(simId)); if (bagItems.length !== n) bagChanged(); },
    /** move(simId, slot): another item already on that slot swaps to this item's old slot. */
    move(simId, slot) {
      const it = bagItems.find((x) => x.simId === String(simId));
      slot = Number(slot);
      if (!it || !(slot >= 1 && slot <= slotCount()) || it.slot === slot) return;
      const other = bagItems.find((x) => x.slot === slot);
      if (other) other.slot = it.slot;
      it.slot = slot;
      bagChanged();
    },
    clear() { if (bagItems.length) { bagItems = []; bagChanged(); } },
    has(simId) { return bagItems.some((x) => x.simId === String(simId)); },
    on(fn) { return bagEvents.on(fn); },
  };
  function addToBag(sim) {
    const it = bag.add(sim);
    if (it) toast(`Added to Camera bag, Slot ${it.slot}`, { action: "Open bag", onAction: () => openBag() });
    return it;
  }

  // ==================================================================
  // One way to keep a sim (review P1-3): the heart. FujiLit.favorites (views/favorites.js) is the store; the
  // library tag is "favorite". `saved` stays on the bridge as a thin alias so older callers keep working, and
  // records tagged "saved" by earlier versions are migrated in place to favorites (tag added, nothing deleted).
  // ==================================================================
  const savedEvents = emitter();
  const favStore = () => (window.FujiLit && window.FujiLit.favorites) || null;
  const tagsOf = (r) => (Array.isArray(r && r.tags) ? r.tags.map((t) => String(t).toLowerCase()) : []);
  async function loadRecipes() {
    try { state.recipes = (await api.recipes()) || []; } catch (_) { state.recipes = state.recipes || []; }
    updateNav();
    emit("recipes", state.recipes);
    savedEvents.fire();
    migrateSaved();
  }
  let migrating = false;
  /** Earlier versions kept "Saved" sims as library records tagged "saved" with the post link in sourceUrl.
      Each becomes a favorite in place: same record (upsert by id), "favorite" added to its tags, the link copied
      to `url` (where favorites keep it). Idempotent; never deletes; skipped in demo. */
  async function migrateSaved() {
    if (migrating || state.demo) return;
    const todo = state.recipes.filter((r) => r && r.id && tagsOf(r).includes("saved") && !tagsOf(r).includes("favorite") && !tagsOf(r).includes("backup"));
    if (!todo.length) return;
    migrating = true;
    try {
      const favs = state.recipes.filter((r) => tagsOf(r).includes("favorite"));
      let order = favs.length ? Math.min(...favs.map((f) => Number(f.order) || 0)) : 0;
      for (const r of todo) {
        const rec = Object.assign(clone(r), { tags: [...new Set([...(r.tags || []), "favorite"])], url: r.url || r.sourceUrl || null,
          favKind: r.favKind || "saved", order: r.order != null ? r.order : --order });
        await api.saveRecipe(rec);
      }
      state.recipes = (await api.recipes()) || state.recipes;
      emit("recipes", state.recipes);
      updateNav();
    } catch (e) { console.error("Couldn't move saved sims to Favorites", e); }
    finally { migrating = false; }
  }
  const saved = {
    /** has(sourceUrlOrSim) -> true when it is a favorite. */
    has(x) {
      const f = favStore();
      if (!x) return false;
      if (f && typeof f.has === "function") { try { return !!f.has(x); } catch (_) { return false; } }
      const url = typeof x === "string" ? x : x.url || x.sourceUrl;
      return !!url && state.recipes.some((r) => tagsOf(r).includes("favorite") && (r.url === url || r.sourceUrl === url));
    },
    /** toggle(sim) -> Promise<boolean> (true when it is now a favorite). Same as the heart. */
    async toggle(sim) {
      const f = favStore();
      if (!f || typeof f.toggle !== "function") throw new Error("Favorites aren't available right now. Try again in a moment.");
      const out = await f.toggle(sim);
      savedEvents.fire();
      return out;
    },
    on(fn) { return savedEvents.on(fn); },
  };
  on("favorites", () => savedEvents.fire());

  // ==================================================================
  // HUD / toast (U8's components.hud takes over when present)
  // ==================================================================
  let toastTimer = null;
  /** toast(msg, { action?, onAction? }) */
  function toast(msg, opts) {
    const hud = components.hud;
    if (hud && typeof hud.show === "function") { try { hud.show(msg, opts || {}); return; } catch (e) { console.error(e); } }
    const t = $("toast");
    if (!t) return;
    t.replaceChildren(h("span", { text: msg }));
    if (opts && opts.action && opts.onAction) {
      t.append(h("button", { class: "toast-action", type: "button", onclick: () => { t.classList.remove("show"); opts.onAction(); } }, opts.action));
    }
    t.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove("show"), opts && opts.action ? 5000 : 2500);
  }

  // ==================================================================
  // Sheets (review / confirm dialogs)
  // ==================================================================
  let sheetReturnFocus = null;
  let sheetLocked = false;
  /** openSheet(build: () => Node[], { wide? }) */
  function openSheet(build, opts) {
    const layer = $("sheet-layer"), sheet = $("sheet");
    if (layer.hidden) sheetReturnFocus = document.activeElement;
    layer.hidden = false; layer.classList.remove("closing");
    sheet.className = "sheet" + (opts && opts.wide ? " wide" : "");
    sheet.replaceChildren(...build());
    const f = sheet.querySelector("[autofocus]") || sheet.querySelector("input, select, textarea, button:not(.btn-commit)");
    if (f) setTimeout(() => f.focus(), 30);
  }
  function closeSheet() {
    if (sheetLocked) return;
    const layer = $("sheet-layer"), sheet = $("sheet");
    if (!layer || layer.hidden) return;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    layer.classList.add("closing");
    setTimeout(() => {
      layer.hidden = true; sheet.replaceChildren(); layer.classList.remove("closing");
      if (sheetReturnFocus && document.contains(sheetReturnFocus)) sheetReturnFocus.focus();
    }, reduce ? 0 : 160);
  }
  const sheetOpen = () => { const l = $("sheet-layer"); return l && !l.hidden; };
  function sheetHead(title, sub) {
    return h("div", { class: "sheet-head" }, h("h2", { class: "sheet-title", id: "sheet-title", text: title }), sub ? h("p", { class: "sheet-sub", text: sub }) : null);
  }

  // ==================================================================
  // Components registry (U2–U8 put themselves here)
  // ==================================================================
  const componentTarget = {};
  const components = new Proxy(componentTarget, {
    set(t, k, v) {
      t[k] = v;
      try { onComponentRegistered(String(k)); } catch (e) { console.error(e); }
      emit("component", String(k));
      return true;
    },
  });
  /** Swap a live plain fallback for a component that registered after it was drawn. */
  function onComponentRegistered(name) {
    if (name === "bag" && bagOpen) {
      const panel = $("bag-panel");
      if (panel && panel.dataset.owner !== "component") mountBagPanel(panel);
    }
  }
  /** Scoped subscriptions: each plain fallback keeps its unsubscribers and drops them all at once. */
  function subs() {
    const offs = [];
    return { add(off) { offs.push(off); return off; }, clear() { while (offs.length) { try { offs.pop()(); } catch (_) { /* ignore */ } } } };
  }

  // ==================================================================
  // Router: hash routes, views stay mounted (each view owns a scroll container)
  // ==================================================================
  const views = new Map();   // pattern -> { pattern, re, keys, def, el, key, plain, scroll }
  const routeEvents = emitter();
  let active = null;
  let booted = false;
  let navDepth = 0;
  let lastNonBag = "#/browse";

  function compile(pattern) {
    const keys = [];
    const src = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\/:([A-Za-z_]\w*)/g, (_, k) => { keys.push(k); return "/([^/]+)"; });
    return { re: new RegExp("^" + src + "/?$"), keys };
  }
  function viewEl(pattern) {
    return h("section", { class: "view", "data-view": pattern, "data-active": "false", inert: true });
  }
  /**
   * registerView(pattern, { render(el, params), update?(el, params), show?(el, params), hide?(el) })
   * pattern: "/browse", "/sim/:id", ... params: path params plus query params as strings, e.g. { id: "123" } or { q: "moody forest" }.
   * render is called once per distinct path+query (update instead, if given, after the first render).
   * A later registration of the same pattern replaces the earlier one (the plain Phase 0 view) and re-renders if current.
   */
  function registerView(pattern, def, _plain) {
    // Accept "/my-sims", "#/my-sims", "my-sims" alike.
    pattern = "/" + String(pattern || "").replace(/^#/, "").replace(/^\/+/, "");
    const prev = views.get(pattern);
    if (prev && _plain && !prev.plain) return;
    const { re, keys } = compile(pattern);
    const v = { pattern, re, keys, def: def || {}, el: null, key: null, plain: !!_plain, scroll: 0 };
    if (prev && prev.plain && typeof prev.def.retire === "function") { try { prev.def.retire(); } catch (e) { console.error(e); } }
    if (prev && prev.el) {
      prev.el.dataset.retired = "1";
      v.el = viewEl(pattern);
      prev.el.replaceWith(v.el);
      if (active === prev) { try { prev.def.hide && prev.def.hide(prev.el); } catch (e) { console.error(e); } active = null; }
    }
    views.set(pattern, v);
    if (booted) resolve();
  }
  function parseHash() {
    let raw = location.hash.replace(/^#/, "");
    if (!raw || raw === "/") raw = "/browse";
    const i = raw.indexOf("?");
    const path = i < 0 ? raw : raw.slice(0, i);
    const query = new URLSearchParams(i < 0 ? "" : raw.slice(i + 1));
    return { path, query, hash: "#" + raw };
  }
  function matchPath(path) {
    for (const v of views.values()) {
      const m = v.re.exec(path);
      if (m) { const p = {}; v.keys.forEach((k, i) => { p[k] = decodeURIComponent(m[i + 1]); }); return { v, p }; }
    }
    return null;
  }
  function current() {
    const c = parseHash();
    const m = c.path === "/bag" ? null : matchPath(c.path);
    return { path: c.path, hash: c.hash, pattern: m ? m.v.pattern : c.path === "/bag" ? "/bag" : null, params: Object.assign({}, m ? m.p : {}, Object.fromEntries(c.query)) };
  }
  function showView(v, params, key) {
    const content = $("content");
    if (!v.el) { v.el = viewEl(v.pattern); content.append(v.el); }
    if (active && active !== v) {
      active.scroll = active.el.scrollTop;
      active.el.dataset.active = "false"; active.el.inert = true;
      try { active.def.hide && active.def.hide(active.el); } catch (e) { console.error(e); }
    }
    const fresh = v.key === null;
    if (v.key !== key) {
      try {
        if (!fresh && typeof v.def.update === "function") v.def.update(v.el, params);
        else { v.el.replaceChildren(); v.def.render && v.def.render(v.el, params); }
      } catch (e) {
        console.error(e);
        v.el.replaceChildren(h("div", { class: "page" }, h("p", { class: "inline-error", text: "This page couldn't be shown. Try going back." })));
      }
      if (!fresh) v.scroll = 0;
      v.key = key;
    }
    const wasActive = active === v;
    active = v;
    v.el.dataset.active = "true"; v.el.inert = false;
    if (!wasActive) {
      v.el.scrollTop = v.scroll || 0;
      try { v.def.show && v.def.show(v.el, params); } catch (e) { console.error(e); }
    }
  }
  function resolve() {
    const c = parseHash();
    // One library (P1-2): the old Favorites route is the My Sims Favorites tab.
    if (/^\/favorites\/?$/.test(c.path)) { history.replaceState(null, "", "#/my-sims?show=favorites"); return resolve(); }
    if (c.path === "/bag") {
      if (!active) { const m = matchPath("/browse"); if (m) showView(m.v, {}, "/browse?"); }
      openBagPanel();
    } else {
      closeBagPanel();
      lastNonBag = c.hash;
      const m = matchPath(c.path) || matchPath("/browse");
      if (!m) return;
      const params = Object.assign({}, m.p, Object.fromEntries(c.query));
      showView(m.v, params, c.path + "?" + c.query.toString());
    }
    syncSearchField();
    updateNav();
    const cur = current();
    routeEvents.fire(cur);
    emit("route", cur);
  }
  const route = {
    /** go(hash): "#/sim/123" or "/sim/123". Keeps ?mock=1 (only the hash changes). */
    go(hash) {
      const target = "#" + String(hash || "#/browse").replace(/^#/, "");
      if (target === location.hash) { resolve(); return; }
      navDepth++;
      location.hash = target;
    },
    back() {
      if (navDepth > 0) { navDepth--; history.back(); }
      else if (parseHash().path === "/bag") route.go(lastNonBag === "#/bag" ? "#/browse" : lastNonBag);
      else route.go("#/browse");
    },
    current,
    on(fn) { return routeEvents.on(fn); },
    /** replace(hash): change the hash without adding a history entry (search typing). */
    replace(hash) { const target = "#" + String(hash).replace(/^#/, ""); if (target !== location.hash) { history.replaceState(null, "", target); resolve(); } },
  };
  window.addEventListener("hashchange", () => { resolve(); });

  // ==================================================================
  // Chrome: title bar, sidebar, tab bar, camera status
  // ==================================================================
  const NAV = [
    { id: "browse", label: "Browse Sims", short: "Browse", hash: "#/browse", icon: "browse", match: /^\/(browse|feed|shelf|sim)(\/|$)/ },
    // One library, one door (review round 2, P1-2). My Sims opens on its Favorites tab (?show=favorites; the other
    // tabs are From my camera and Backups). The item's count is the number of favorites, and its accessible name
    // says so. #/favorites still lands here (redirected by views/favorites.js and by resolve() below).
    { id: "my-sims", label: "My Sims", short: "My Sims", hash: "#/my-sims?show=favorites", icon: "sims",
      match: /^\/(my-sims|favorites)(\/|$)/, title: "My Sims: Favorites, From my camera and Backups" },
    { id: "my-camera", label: "My Camera", short: "Camera", hash: "#/my-camera", icon: "camera", match: /^\/my-camera/ },
  ];
  function buildNav() {
    const side = $("nav"), tabs = $("tabbar");
    if (side) side.replaceChildren(...NAV.map((n) => h("a", { class: "nav-item", href: n.hash, "data-nav": n.id, title: n.title || null },
      h("span", { class: "nav-dot", "aria-hidden": "true" }), icon(n.icon), h("span", { class: "nav-label", text: n.label }))));
    if (tabs) tabs.replaceChildren(...NAV.map((n) => h("a", { class: "tab-item", href: n.hash, "data-nav": n.id },
      h("span", { class: "nav-dot", "aria-hidden": "true" }), icon(n.icon, 22), h("span", { class: "tab-label", text: n.short }))));
  }
  function updateNav() {
    let { path, query } = parseHash();
    if (path === "/bag") {
      const i = lastNonBag.indexOf("?");
      path = (i < 0 ? lastNonBag : lastNonBag.slice(0, i)).replace(/^#/, "");
      query = new URLSearchParams(i < 0 ? "" : lastNonBag.slice(i + 1));
    }
    const cur = NAV.find((n) => n.match.test(path));
    document.querySelectorAll("[data-nav]").forEach((a) => {
      if (cur && a.dataset.nav === cur.id) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
    });
    const pt = $("page-title");
    if (pt) pt.textContent = cur ? cur.label : "FujiLit";
    // No count on My Sims (review round 3, P2-13): a bare number beside a section holding Favorites, camera saves and
    // Backups read as "8 sims" when it counted favorites only. The Favorites tab shows its own count.
    document.title = cur && cur.id !== "browse" ? `${cur.label} \u2013 FujiLit` : "FujiLit";
  }
  on("favorites", () => updateNav());
  function updateBagButton() {
    const b = $("bag-btn"), c = $("bag-count");
    if (!b || !c) return;
    // A body with no USB slots (e.g. X-T3) takes no loads, so there is no bag to open (review round 3, P2-8).
    // The bag keeps its sims for the next camera; the button returns when one that takes loads connects.
    b.hidden = !takesLoads();
    const n = bagItems.length;
    const prev = c.textContent;
    c.textContent = n ? String(n) : "";
    c.hidden = !n;
    b.setAttribute("aria-label", n ? `Camera bag, ${n} sim${n === 1 ? "" : "s"}` : "Camera bag, empty");
    if (n && prev !== String(n)) { c.classList.remove("pulse"); void c.offsetWidth; c.classList.add("pulse"); }
  }
  /** A displayable value, or "" for null/undefined/"null"/"undefined"/blank. */
  function shown(v) { if (v == null) return ""; const t = String(v).trim(); return /^(null|undefined)$/i.test(t) ? "" : t; }
  function updateCameraStatus() {
    const el = $("camera-status");
    if (!el) return;
    const cam = state.camera;
    let dot = "", text = "Checking\u2026", title = "";
    if (state.service === "down") { dot = "off"; text = "Reconnecting\u2026"; title = "FujiLit's service isn't responding. Retrying every few seconds."; }
    else if (state.reading) { dot = "reading"; text = "Reading\u2026"; }
    else if (cam && cam.state === "wrongMode") {
      // The service reports no model in wrong mode; name the remembered body if there is one (review P2-6).
      dot = "warn"; text = `${camera().known ? cameraName() : "Camera"}, wrong USB mode`;
      title = "Set PC CONNECTION MODE to USB RAW CONV./BACKUP RESTORE on the camera.";
    }
    else if (cam && cam.state === "inUse") { dot = "warn"; text = "Camera in use"; title = "Another program is using the camera."; }
    // Grey dot: connected, but nothing can load (review round 3, P2-8). Green means "yes, it works".
    else if (cam && cam.connected && cam.state === "unsupported") { dot = ""; text = `${cameraName()}, no USB slots`; title = `The ${cameraName()} can't load sims over USB. Set sims on it by hand.`; }
    else if (cam && cam.connected) { dot = "on"; text = state.demo ? `Demo ${cameraName()}` : cameraName(); }
    else if (cam) { dot = "off"; text = "No camera"; }
    el.replaceChildren(h("span", { class: "status-dot " + dot, "aria-hidden": "true" }), h("span", { class: "status-text" + (dot === "off" ? " dim" : ""), text }));
    el.title = title || (state.demo && cam && cam.connected ? "Demo mode: a sample camera. Nothing is written to a real camera." : "");
    el.setAttribute("aria-label", `Camera status: ${text}`);
    updateDemoFlag();
  }
  /** The demo marker: visible at every width whenever demo is on (title bar on desktop, a strip above the tab bar on phone). */
  function updateDemoFlag() {
    document.documentElement.classList.toggle("is-demo", !!state.demo);
  }
  /** Skip link: focus the active view (it owns the scroll), so Tab continues inside the page. */
  function wireSkipLink() {
    const a = $("skip-link");
    if (!a) return;
    a.addEventListener("click", (e) => {
      e.preventDefault();
      const target = (active && active.el) || $("content");
      if (!target) return;
      if (!target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
      target.focus({ preventScroll: true });
    });
  }

  // ---- search field in the title bar ----
  /** The field shows a query only on #/browse?q= (review P1-8). Anywhere else it is cleared, focused or not, so it
      never looks like a filter on a page it doesn't filter. While typing on Browse it is left alone. */
  function syncSearchField() {
    const input = $("search-input");
    if (!input) return;
    const c = parseHash();
    if (c.path === "/browse") {
      if (document.activeElement === input) return;
      input.value = c.query.get("q") || "";
    } else if (input.value) {
      input.value = "";
    }
  }
  function submitSearch(q) {
    q = (q || "").trim();
    const qs = new URLSearchParams(); if (q) qs.set("q", q);
    route.go(q ? `#/browse?${qs.toString()}` : "#/browse");
  }
  function wireSearch() {
    const form = $("search-form"), input = $("search-input");
    if (!form || !input) return;
    form.addEventListener("submit", (e) => { e.preventDefault(); submitSearch(input.value); });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !e.defaultPrevented) {
        e.preventDefault();
        const had = parseHash().query.get("q");
        input.value = "";
        if (had) route.go("#/browse");
        else input.blur();
      }
    });
  }

  // ---- window controls (WebView2 host only) ----
  function hostPost(msg) { try { window.chrome.webview.postMessage(msg); } catch (_) { /* plain browser */ } }
  // Closing mid-load (review P1-11): a load is never cut between slots. The close is held and the HUD says why (not a
  // sheet: the load's own sheet stays put). When the load ends, its result stays on screen and the HUD offers Close.
  let closeAfterLoad = false;
  function requestClose() {
    if (!state.loading) { hostPost({ type: "window", action: "close" }); return; }
    closeAfterLoad = true;
    toast("A load is running. Wait for it to finish before closing FujiLit.");
  }
  on("loading", (busy) => {
    if (busy || !closeAfterLoad) return;
    closeAfterLoad = false;
    toast("The load has finished.", { action: "Close FujiLit", onAction: () => hostPost({ type: "window", action: "close" }) });
  });
  // In a plain browser, a reload or tab close mid-load asks first.
  window.addEventListener("beforeunload", (e) => { if (state.loading) { e.preventDefault(); e.returnValue = ""; } });
  function wireWindow() {
    const wv = window.chrome && window.chrome.webview;
    const ctl = $("win-controls");
    document.documentElement.classList.toggle("in-host", !!wv);
    if (!wv || !ctl) return;
    ctl.hidden = false;
    const maxBtn = $("win-max");
    $("win-min").addEventListener("click", () => hostPost({ type: "window", action: "minimize" }));
    maxBtn.addEventListener("click", () => hostPost({ type: "window", action: "maximize" }));
    $("win-close").addEventListener("click", requestClose);
    const bar = $("titlebar");
    const isChrome = (t) => !t.closest("input, button, a, form, [data-no-drag]");
    bar.addEventListener("dblclick", (e) => { if (isChrome(e.target)) hostPost({ type: "window", action: "maximize" }); });
    bar.addEventListener("mousedown", (e) => { if (e.button === 0 && e.detail === 1 && isChrome(e.target)) hostPost({ type: "window", action: "drag" }); });
    wv.addEventListener("message", (e) => {
      const d = e.data || {};
      if (d.type !== "window") return;
      if (typeof d.active === "boolean") document.documentElement.classList.toggle("window-inactive", !d.active);
      if (d.state) {
        const maxed = d.state === "maximized";
        document.documentElement.classList.toggle("window-maximized", maxed);
        maxBtn.replaceChildren(icon(maxed ? "winRestore" : "winMax"));
        maxBtn.setAttribute("aria-label", maxed ? "Restore" : "Maximize");
      }
    });
    hostPost({ type: "window", action: "ready" });
  }

  // ==================================================================
  // Camera
  // ==================================================================
  // Model awareness. GET /api/camera carries { model, displayName, generation, slotCount, bodyStyle, capabilities,
  // support } while a camera is connected and nulls otherwise. The last connected body is remembered (in memory and
  // in localStorage), so an unplug doesn't turn "your X-T5" back into "your X-E5". With nothing ever connected: X-E5, 7 slots.
  const MODEL_KEY = "fujilit.camera.model";
  const MODEL_FIELDS = ["model", "displayName", "generation", "slotCount", "bodyStyle", "capabilities", "support"];
  const DEFAULT_MODEL = { model: "X-E5", displayName: "X-E5", generation: "X-Trans V", slotCount: 7, bodyStyle: "rangefinder",
    capabilities: { settings: RECIPE_FIELDS.slice(), filmSims: FILM_SIMS.slice(), toneStep: 0.5 }, support: "confirmed", known: false };
  let lastModel = (() => {
    const s = store(MODEL_KEY);
    return s && typeof s === "object" && s.model ? Object.assign({}, DEFAULT_MODEL, s, { known: true }) : Object.assign({}, DEFAULT_MODEL);
  })();
  let modelSig = JSON.stringify(lastModel);
  /** Fold a fresh /api/camera answer into the remembered body. Returns true when the body changed. */
  function rememberModel(cam) {
    if (!cam || !cam.connected || !cam.model) return false;
    const next = { known: true };
    for (const k of MODEL_FIELDS) next[k] = cam[k] != null ? cam[k] : (k === "displayName" ? cam.model : DEFAULT_MODEL[k]);
    if (!Number.isInteger(next.slotCount) || next.slotCount < 0) next.slotCount = DEFAULT_MODEL.slotCount;
    const caps = Object.assign({}, DEFAULT_MODEL.capabilities, next.capabilities || {});
    next.capabilities = caps;
    const sig = JSON.stringify(next);
    if (sig === modelSig) return false;
    lastModel = next; modelSig = sig;
    if (!state.demo) store(MODEL_KEY, Object.fromEntries(MODEL_FIELDS.map((k) => [k, next[k]])));
    return true;
  }
  /** camera() -> the current camera with fallbacks; never null, never throws. connected/state/firmware/currentSlot
      are live; model/displayName/generation/slotCount/bodyStyle/capabilities/support fall back to the last connected
      body, then to the X-E5. `known` is false while it is only the X-E5 default. */
  function camera() {
    const live = state.camera || {};
    const out = Object.assign({}, live);
    for (const k of MODEL_FIELDS) if (out[k] == null) out[k] = clone(lastModel[k]);
    out.capabilities = Object.assign({}, DEFAULT_MODEL.capabilities, out.capabilities || {});
    if (!out.displayName) out.displayName = out.model || DEFAULT_MODEL.displayName;
    out.connected = !!live.connected;
    out.known = !!(live.connected && live.model) || lastModel.known;
    return out;
  }
  /** cameraName() -> "X-E5", "X-T5", ... for copy such as `Works on your ${cameraName()}`. Before any body has ever
      connected it is "camera" (review P2-9), so `your ${cameraName()}` reads "your camera", never an assumed X-E5. */
  function cameraName() { const c = camera(); if (!c.known) return "camera"; return shown(c.displayName) || shown(c.model) || "camera"; }
  /** slotCount() -> how many custom slots (C1..Cn) the camera has: 4, 6 or 7. Never 0 (an unsupported body still
      reports 7 here; check camera().state === "unsupported" for that case). */
  function slotCount() { const n = Number(camera().slotCount); return Number.isInteger(n) && n >= 1 && n <= MAX_SLOTS ? n : 7; }
  function slotNumbers() { return Array.from({ length: slotCount() }, (_, i) => i + 1); }

  // ---- Camera fit (review P1-1): what the connected (or last connected) body does with a sim ----
  // One answer for the sim page, shelf titles, the "works on my camera" filter and the bag. Built from the body's
  // `support`/`state`/`capabilities` (GET /api/camera) and the model-aware codec (GET /api/codec), never from the
  // sim's sensor generation. Re-render on the 'fit' event (fired when the codec, the body or its state changes).
  /** True for a body that can never take sims over USB (state/support "unsupported", or 0 slots). */
  function bodyUnsupported(c) {
    c = c || camera();
    return c.state === "unsupported" || c.support === "unsupported" || (c.slotCount === 0 && (c.connected || c.known));
  }
  /** takesLoads() -> false only when the known body has no custom slots over USB (e.g. X-T3). Unknown body: true. */
  function takesLoads() { const c = camera(); return !(c.known && bodyUnsupported(c)); }
  const NEUTRAL = (v) => v === 0 || v === "Off" || v === "0";
  function fitValue(f, v) { return typeof v === "number" ? (signed(v) || String(v)) : String(v); }
  /** Fields a recipe actually sets (same rules as the write path: Kelvin only in Kelvin mode, mono toning only on a
      mono sim, grain size only with grain on). */
  function setFields(recipe) {
    return RECIPE_FIELDS.filter((f) => {
      const v = recipe[f];
      if (v === null || v === undefined || v === "") return false;
      if (f === "kelvin" && recipe.wbMode !== "Kelvin") return false;
      if ((f === "monoWC" || f === "monoMG") && !isMono(recipe.filmSim)) return false;
      if (f === "grainSize" && (!recipe.grainRoughness || recipe.grainRoughness === "Off")) return false;
      return true;
    });
  }
  /**
   * fit(sim) -> { status, known, camera, line, byHand, missing, checked } (synchronous; never throws).
   *   sim: a sim, feed item or card ({ simId|id, filmSim?, recipe? }); a feed item without a recipe is checked on its
   *        film simulation alone (checked: "filmSim") and upgraded once the full sim is cached.
   *   status: "loads"   every setting loads onto this body;
   *           "partly"  it loads, but `byHand` settings must be set on the camera and/or `missing` ones don't exist here;
   *           "byHand"  this body can't take sims over USB (X-T3 and older): show a by-hand checklist, no bag/Load;
   *           "unknown" no body has ever connected, the codec hasn't arrived yet, or the sim has no settings. Show
   *                     no claim; filters should let it through.
   *   byHand:  [{ field, label, value, reason }] settings the camera has but FujiLit can't write: set them by hand.
   *            For status "byHand" this is every setting in the recipe (the full checklist).
   *   missing: [{ field, label, value, reason }] settings or values this body doesn't have (left out on load).
   *   line:    the one-line claim for the sim page ("Works on your X-S20", "Loads on your X-S20, 1 setting left out",
   *            "Your X-T3 can't load sims over USB. Set it by hand."), or null for "unknown".
   *   camera:  cameraName() at the time of the call; known: a body has connected at least once.
   */
  function fit(sim) {
    const c = camera();
    const name = cameraName();
    const out = { status: "unknown", known: !!c.known, camera: name, line: null, byHand: [], missing: [], checked: "none" };
    try {
      if (!sim) return out;
      const id = sim.simId != null ? String(sim.simId) : sim.id != null ? String(sim.id) : null;
      const cached = id ? simCache.get(id) : null;
      const recipe = (sim.recipe && typeof sim.recipe === "object" && sim.recipe) || (cached && cached.recipe) || null;
      const filmSim = (recipe && recipe.filmSim) || sim.filmSim || (cached && cached.filmSim) || null;
      if (!c.known) return out;
      const entry = (f, v, reason) => ({ field: f, label: FIELD_LABELS[f] || f, value: fitValue(f, v), reason });
      if (bodyUnsupported(c)) {
        out.status = "byHand";
        out.checked = recipe ? "recipe" : filmSim ? "filmSim" : "none";
        const why = `Your ${name} can't load sims over USB. Set this on the camera.`;
        out.byHand = recipe ? setFields(recipe).map((f) => entry(f, recipe[f], why)) : filmSim ? [entry("filmSim", filmSim, why)] : [];
        out.line = `Your ${name} can't load sims over USB. Set it by hand.`;
        return out;
      }
      const codec = state.codec || {};
      const w = codec.writable || {};
      if (!state.codecReady || !Object.keys(w).length) return out;
      if (!recipe && !filmSim) return out;
      const caps = c.capabilities || {};
      const hasSetting = (f) => !Array.isArray(caps.settings) || !caps.settings.length || caps.settings.includes(f) || (Array.isArray(w[f]) && w[f].length > 0);
      const bodyFilms = Array.isArray(caps.filmSims) && caps.filmSims.length ? caps.filmSims : null;
      const unavail = [].concat(codec.unavailable || [], caps.unavailable || []);
      const fields = recipe ? setFields(recipe) : ["filmSim"];
      const valueOf = (f) => (recipe ? recipe[f] : filmSim);
      for (const f of fields) {
        const v = valueOf(f);
        const allowed = w[f];
        if (Array.isArray(allowed) && allowed.some((a) => String(a) === String(v))) continue;
        if (f === "filmSim") {
          if (bodyFilms && !bodyFilms.some((s) => String(s) === String(v))) { out.missing.push(entry(f, v, `Your ${name} doesn't have ${v}.`)); continue; }
        } else if (!hasSetting(f) || (Array.isArray(allowed) && !allowed.length)) {
          if (!NEUTRAL(v)) out.missing.push(entry(f, v, `Your ${name} doesn't have ${(FIELD_LABELS[f] || f).toLowerCase()}.`));
          continue;
        }
        const u = unavail.find((x) => x && x.field === f && (x.value == null || String(x.value) === String(v)));
        if (u) { out.missing.push(entry(f, v, u.reason || `Your ${name} can't take this value.`)); continue; }
        out.byHand.push(entry(f, v, "FujiLit can't write this value yet. Set it on the camera after loading."));
      }
      out.checked = recipe ? "recipe" : "filmSim";
      const nb = out.byHand.length, nm = out.missing.length, n = nb + nm;
      const s = (k) => (k === 1 ? "" : "s");
      if (!n) { out.status = "loads"; out.line = `Works on your ${name}`; }
      else {
        out.status = "partly";
        // A missing film simulation changes the whole look, so it is named rather than counted.
        out.line = out.missing.some((m) => m.field === "filmSim") ? `Your ${name} doesn't have ${filmSim}`
          : nm && nb ? `Loads on your ${name}, ${n} setting${s(n)} to check`
          : nb ? `Loads on your ${name}, ${nb} setting${s(nb)} by hand`
          : `Loads on your ${name}, ${nm} setting${s(nm)} left out`;
      }
    } catch (e) { console.error(e); }
    return out;
  }
  /**
   * canLoad() -> { ok, reason, label, state } "can a load start right now?" (not "does this body take loads": that is
   * takesLoads()). label is the text for a Load button in that state; reason a sentence for a caption, or null.
   *   state: "ready" | "noLoader" | "service" | "unsupported" | "absent" | "wrongMode" | "inUse" | "busy"
   */
  function canLoad() {
    const c = camera();
    const name = cameraName();
    const no = (st, label, reason) => ({ ok: false, state: st, label, reason });
    if (!(components.load && typeof components.load.start === "function")) return no("noLoader", "Loading isn't available", "Close FujiLit and open it again, then try loading once more.");
    if (state.service === "down") return no("service", "Reconnecting…", "FujiLit's service isn't responding. It retries on its own.");
    if (c.known && bodyUnsupported(c)) return no("unsupported", `Your ${name} can't load sims`, `Your ${name} can't load sims over USB. Set them on the camera by hand.`);
    const live = state.camera || {};
    if (live.state === "wrongMode") return no("wrongMode", "Camera in the wrong USB mode", "On the camera set PC CONNECTION MODE to USB RAW CONV./BACKUP RESTORE, then plug it in again.");
    if (live.state === "inUse") return no("inUse", "Camera in use by another app", "Close X RAW STUDIO or the Windows Photos import, then unplug and plug in again.");
    if (!live.connected) return no("absent", `Connect your ${name} to load`, null);
    if (live.busy || live.state === "busy" || state.loading || state.reading) return no("busy", "Camera busy…", "Wait for the camera to finish, then try again.");
    return { ok: true, state: "ready", label: "Load onto camera", reason: null };
  }

  // ---- Dismissal memory (review P2-6): "Not now" and similar choices that should stick across launches ----
  const DISMISS_KEY = () => "fujilit.dismissed" + (state.demo ? ".mock" : "");
  const dismissed = {
    /** has(key) -> true while a dismissal is remembered (and not expired). */
    has(key) { const m = store(DISMISS_KEY()) || {}; const v = m[String(key)]; if (!v) return false; if (v === true || v > Date.now()) return true; dismissed.clear(key); return false; },
    /** set(key, { days? }): remember it (for `days`, or until cleared). */
    set(key, opts) { const m = store(DISMISS_KEY()) || {}; const d = opts && Number(opts.days); m[String(key)] = d > 0 ? Date.now() + d * 864e5 : true; store(DISMISS_KEY(), m); },
    /** clear(key): forget it. */
    clear(key) { const m = store(DISMISS_KEY()) || {}; if (String(key) in m) { delete m[String(key)]; store(DISMISS_KEY(), m); } },
  };

  async function checkCamera() {
    try {
      state.camera = await api.camera();
      serviceUp();
    } catch (e) {
      if (e && e.status) { serviceUp(); state.camera = { connected: false, error: friendlyError(e, "check the camera") }; }
      else { serviceDown(); state.camera = { connected: false, error: "FujiLit's service isn't responding. It's retrying every few seconds." }; }
    }
    const wasKnown = lastModel.known;
    const changed = rememberModel(state.camera);
    updateCameraStatus();
    // The first body ever seen: pages drawn before it said "your camera"; draw the current one again with its name.
    if (changed && !wasKnown && lastModel.known && booted && active) { active.key = null; resolve(); }
    emit("camera", camera());
    const sig = `${state.camera.connected}|${state.camera.state || ""}|${state.camera.model || ""}`;
    // Refetch the codec once per connection change (never on every poll), when it was built for another body.
    const codecStale = sig !== cameraSig && !!(state.camera.connected && state.camera.model && state.codec && state.codec.model !== state.camera.model);
    if (changed) { emit("model", camera()); refreshCodec(); updateBagButton(); }
    else if (codecStale) refreshCodec();
    if (sig !== cameraSig) { cameraSig = sig; if (!changed && !codecStale) emitFit(); }
    return state.camera;
  }
  let cameraSig = "";
  /** 'fit' fires whenever fit() / canLoad() / takesLoads() may answer differently. */
  function emitFit() { updateBagButton(); emit("fit", { camera: camera(), codecReady: !!state.codecReady }); }
  async function refreshCodec() {
    // Connected: no query, so the service answers from the camera's probed capabilities (API.md). Not connected:
    // the last connected body's table entry, so the review still narrows to what that body can take.
    const m = camera();
    const qs = !m.connected && lastModel.known && m.model ? `?model=${encodeURIComponent(m.model)}` : "";
    try {
      state.codec = (await api.get("/api/codec" + qs)) || { writable: {} };
      state.codecReady = !!(state.codec.writable && Object.keys(state.codec.writable).length);
      emit("codec", state.codec);
    } catch (_) { /* keep the last one */ }
    emitFit();
  }
  // The service: when it can't be reached the UI says so and retries (the camera poll, every 2s). When it comes back,
  // the library and codec are re-read and the current page is drawn again. Demo is never a fallback.
  function serviceUp() {
    const was = state.service;
    state.service = "up";
    if (was === "down") {
      toast("Reconnected to FujiLit's service");
      refreshCodec(); loadRecipes();
      if (active) { active.key = null; resolve(); }
      emit("service", "up");
    }
  }
  function serviceDown() {
    if (state.service === "down") return;
    state.service = "down";
    emit("service", "down");
  }
  let readPromise = null;
  /** readSlots() -> slots array (shared promise while a read is running). */
  function readSlots() {
    if (readPromise) return readPromise;
    state.reading = true; state.readStep = 0;
    updateCameraStatus(); emit("slots:reading", 0);
    readPromise = (async () => {
      try {
        const res = await api.slots();
        state.slots = (res && res.slots) || [];
        state.slotsReadAt = (res && res.readAt) || new Date().toISOString();
        if (res && res.restoredTo && state.camera) state.camera.currentSlot = res.restoredTo;
        emit("slots", state.slots);
        return state.slots;
      } finally {
        state.reading = false; state.readStep = 0; readPromise = null;
        updateCameraStatus();
      }
    })();
    return readPromise;
  }

  // ==================================================================
  // Plain Phase 0 pieces (replaced by U3/U5/U6/U7 as they land)
  // ==================================================================
  function plainPhoto(src, w, hgt, alt, color) {
    const box = h("span", { class: "plain-photo", style: { aspectRatio: w && hgt ? `${w} / ${hgt}` : "3 / 2", background: color || "" } });
    if (src) {
      const img = h("img", { src: imgUrl(src, 640), alt: alt || "", loading: "lazy", decoding: "async", draggable: "false" });
      img.addEventListener("error", () => { img.remove(); box.classList.add("no-photo"); });
      box.append(img);
    } else box.classList.add("no-photo");
    return box;
  }
  function filmLine(filmSim) {
    if (!filmSim) return null;
    return h("span", { class: "film-line" }, filmBadge(filmSim));
  }
  const HINTS = (m) => {
    if (!m) return null;
    let x;
    if (m === "name" || m === "name:partial") return "Name matches";
    if ((x = /^word:(.+)$/.exec(m))) return `Mentions \u201c${x[1]}\u201d`;
    if ((x = /^caption:(.+)$/.exec(m))) return `Photo caption mentions \u201c${x[1]}\u201d`;
    if ((x = /^filmSim:(.+)$/.exec(m))) return `${x[1]} look`;
    if ((x = /^synonym:(.+)$/.exec(m))) return `Related to \u201c${x[1]}\u201d`;
    if ((x = /^fuzzy:(.+)\u2192(.+)$/.exec(m)) || (x = /^fuzzy:(.+)->(.+)$/.exec(m))) return `Read \u201c${x[1]}\u201d as \u201c${x[2]}\u201d`;
    if (/^closest:/.test(m)) return "Closest match";
    return null;
  };
  function saveButton(sim) {
    const s = normSim(sim);
    const btn = h("button", { class: "btn", type: "button" });
    const paint = () => {
      const on = saved.has(simCache.get(s.id) || s);
      btn.replaceChildren(icon("favorites", 16), on ? "In Favorites" : "Favorite");
      btn.setAttribute("aria-pressed", String(on));
    };
    btn.addEventListener("click", async (e) => {
      e.stopPropagation(); btn.disabled = true;
      try { await saved.toggle(simCache.get(s.id) || s); } catch (err) { toast(friendlyError(err, "add it to Favorites")); }
      btn.disabled = false; paint();
    });
    let seen = false;
    const off = saved.on(() => { if (btn.isConnected) seen = true; else if (seen) { off(); return; } paint(); });
    paint();
    return btn;
  }
  function addButton(sim, cls) {
    const s = normSim(sim);
    const btn = h("button", { class: "btn btn-accent" + (cls ? " " + cls : ""), type: "button" });
    const paint = () => {
      const it = bagItems.find((x) => x.simId === s.id);
      btn.replaceChildren(it ? icon("check", 16) : icon("plus", 16), it ? `In Camera bag, Slot ${it.slot}` : "Add to Camera");
      btn.classList.toggle("is-in-bag", !!it);
    };
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (bag.has(s.id)) { openBag(); return; }
      addToBag(simCache.get(s.id) || s);
    });
    let seen = false;
    const off = bag.on(() => { if (btn.isConnected) seen = true; else if (seen) { off(); return; } paint(); });
    paint();
    return btn;
  }
  function openSimPage(id) { route.go("#/sim/" + encodeURIComponent(id)); }

  function plainTile(item) {
    const sim = cacheSim(item);
    const hints = (Array.isArray(item.matchedOn) ? item.matchedOn : []).map(HINTS).filter(Boolean).slice(0, 2);
    const open = h("a", { class: "plain-tile-open", href: "#/sim/" + encodeURIComponent(sim.id) },
      plainPhoto(item.thumb || item.photo, item.w, item.h, "", item.color),
      h("span", { class: "plain-tile-name", text: sim.name }));
    return h("li", { class: "plain-tile" }, open,
      h("div", { class: "plain-tile-meta" }, filmLine(sim.filmSim), hints.length ? h("span", { class: "hint", text: hints.join(", ") }) : null),
      h("div", { class: "plain-tile-actions" }, addButton(sim, "btn-sm"), saveButton(sim)));
  }
  function plainGrid(items) { return h("ul", { class: "plain-grid", role: "list" }, items.map(plainTile)); }
  function skeletonGrid(n) { return h("ul", { class: "plain-grid", "aria-hidden": "true" }, Array.from({ length: n }, () => h("li", { class: "plain-tile skeleton" }, h("span", { class: "plain-photo" }), h("span", { class: "bar" })))); }
  function examples() {
    return h("div", { class: "chips" }, ["snowboarding", "night", "beach", "portrait", "b&w", "kodak gold"].map((t) => h("button", { class: "chip", type: "button", onclick: () => submitSearch(t) }, t)));
  }

  /** emptyState({ icon?, title, text?, action?, inline? }) -> the one empty-state block (styles.css .fl-empty).
      Whole-screen: centred with a 48px line icon. inline: left-aligned where the content would be, no icon. */
  function emptyState(o) {
    o = o || {};
    return h("div", { class: "fl-empty" + (o.inline ? " is-inline" : ""), role: o.role || null },
      !o.inline && o.icon ? h("span", { class: "fl-empty-icon", "aria-hidden": "true" }, icon(o.icon, 48)) : null,
      o.title ? h("h2", { class: "fl-empty-title", text: o.title }) : null,
      o.text ? h("p", { class: "fl-empty-text", text: o.text }) : null,
      o.action ? h("div", { class: "fl-empty-actions" }, o.action) : null);
  }

  /**
   * popover(anchor, build, opts?) -> { el, close() } the one shared popover (styles.css .fl-popover, review P2-8).
   *   build(close) -> Node | Node[]: the content; use .fl-popover-item buttons, .fl-popover-sep, .fl-popover-caption.
   *   opts: { label (accessible name), role ("dialog" default, or "menu"), align ("start" | "end"), onClose() }.
   * Fixed-positioned under the anchor (above it when there's no room), so no scroll container clips it. Esc, a click
   * outside, scrolling the page or resizing closes it, and focus returns to the anchor. One open at a time.
   */
  let openPop = null;
  function popover(anchor, build, opts) {
    opts = opts || {};
    if (openPop) openPop.close(false);
    const el = h("div", { class: "fl-popover", role: opts.role || "dialog", "aria-label": opts.label || null, tabindex: "-1" });
    let closed = false;
    const ac = new AbortController();
    const close = (refocus) => {
      if (closed) return;
      closed = true; ac.abort(); el.remove();
      if (openPop && openPop.el === el) openPop = null;
      if (refocus !== false && anchor && document.contains(anchor)) anchor.focus();
      try { opts.onClose && opts.onClose(); } catch (e) { console.error(e); }
    };
    const kids = build(close);
    el.append(...[].concat(kids).filter(Boolean));
    document.body.append(el);
    const place = () => {
      const r = anchor && anchor.getBoundingClientRect ? anchor.getBoundingClientRect() : { left: 8, right: 8, top: 8, bottom: 8 };
      const pw = el.offsetWidth, ph = el.offsetHeight, vw = innerWidth, vh = innerHeight, gap = 6;
      let x = opts.align === "end" ? r.right - pw : r.left;
      x = Math.max(8, Math.min(x, vw - pw - 8));
      let y = r.bottom + gap;
      if (y + ph > vh - 8 && r.top - gap - ph >= 8) { y = r.top - gap - ph; el.style.transformOrigin = "bottom left"; }
      el.style.position = "fixed"; el.style.left = `${Math.round(x)}px`; el.style.top = `${Math.round(Math.max(8, y))}px`;
    };
    place();
    const sig = { signal: ac.signal };
    document.addEventListener("pointerdown", (e) => { if (!el.contains(e.target) && !(anchor && anchor.contains(e.target))) close(false); }, Object.assign({ capture: true }, sig));
    el.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); return; }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        const items = [...el.querySelectorAll(".fl-popover-item:not(:disabled):not([aria-disabled='true'])")];
        if (!items.length) return;
        e.preventDefault();
        const i = items.indexOf(document.activeElement);
        items[(i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length].focus();
      }
    }, sig);
    window.addEventListener("resize", () => close(false), sig);
    document.addEventListener("scroll", (e) => { if (!el.contains(e.target)) close(false); }, Object.assign({ capture: true, passive: true }, sig));
    const first = el.querySelector("[autofocus], .fl-popover-item:not(:disabled), button:not(:disabled), input, select, a[href]");
    setTimeout(() => (first || el).focus(), 0);
    openPop = { el, close };
    return openPop;
  }

  // Browse (plain): search results for ?q=, otherwise the first page of the feed.
  function plainBrowseView() {
    let ctrl = null;
    return {
      render(el, params) {
        if (ctrl) ctrl.abort();
        ctrl = new AbortController();
        const signal = ctrl.signal;
        const q = (params.q || "").trim();
        const page = h("div", { class: "page" });
        el.append(page);
        if (q) {
          const status = h("p", { class: "status-line", role: "status", text: "Searching Fuji X Weekly\u2026" });
          const body = h("div", null, skeletonGrid(8));
          page.append(h("h1", { class: "large-title", text: "Results" }), status, body);
          searchSims(q, signal).then((r) => {
            if (signal.aborted) return;
            if (!r.items.length) {
              status.textContent = `Nothing came back for \u201c${q}\u201d. Try a film name like \u201cPortra\u201d, or a scene like \u201cnight\u201d.`;
              body.replaceChildren(examples());
              return;
            }
            if (r.closestMatches) status.textContent = `No exact match for \u201c${q}\u201d. Here are the closest sims.`;
            else if (r.corrections && r.corrections.length) status.textContent = `Showing sims for ${r.corrections.map((c) => c.to).join(" ")}.`;
            else status.textContent = `${r.items.length} sim${r.items.length === 1 ? "" : "s"} for \u201c${q}\u201d`;
            body.replaceChildren(plainGrid(r.items));
          }).catch((e) => {
            if (signal.aborted || (e && e.name === "AbortError")) return;
            status.textContent = "Can't reach Fuji X Weekly. Check your internet connection, then try again.";
            body.replaceChildren(h("button", { class: "btn", type: "button", onclick: () => { const v = views.get("/browse"); if (v) v.key = null; resolve(); } }, "Try again"));
          });
        } else {
          const body = h("div", null, skeletonGrid(8));
          page.append(h("h1", { class: "large-title", text: "Browse Sims" }), body);
          api.get("/api/feed?filter=", { signal }).then((r) => {
            if (signal.aborted) return;
            const items = (r.items || []).filter((it, i, a) => a.findIndex((x) => String(x.simId) === String(it.simId)) === i).slice(0, 30);
            body.replaceChildren(items.length ? plainGrid(items) : emptyState({ inline: true, title: "No sims in the catalog yet", text: "Search still works: try \u201csnowboarding\u201d.", action: examples() }));
          }).catch(() => {
            if (signal.aborted) return;
            body.replaceChildren(emptyState({ inline: true, title: "The catalog isn't ready yet", text: "Search still works: try \u201csnowboarding\u201d.", action: examples() }));
          });
        }
      },
      hide() { /* keep results mounted for Back */ },
    };
  }
  function plainShelfView() {
    return {
      render(el, params) {
        const page = h("div", { class: "page" });
        const body = h("div", null, skeletonGrid(8));
        page.append(h("button", { class: "back-btn", type: "button", onclick: () => route.back() }, icon("chevronLeft"), "Back"),
          h("h1", { class: "large-title", text: params.id.replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase()) }), body);
        el.append(page);
        api.get(`/api/feed?filter=${encodeURIComponent("shelf:" + params.id)}`).then((r) => {
          const items = (r.items || []).filter((it, i, a) => a.findIndex((x) => String(x.simId) === String(it.simId)) === i);
          body.replaceChildren(items.length ? plainGrid(items) : emptyState({ inline: true, title: "This shelf is empty", text: "Its sims will show here when the catalog next updates.",
            action: h("a", { class: "btn", href: "#/browse" }, "Browse Sims") }));
        }).catch((e) => body.replaceChildren(h("p", { class: "inline-error", text: friendlyError(e, "open this shelf") })));
      },
    };
  }

  // Sim page (plain)
  function settingsList(recipe, unknown) {
    return h("dl", { class: "settings" }, ROWS.flatMap((row) => {
      const v = rowValue(row, recipe, unknown);
      return [h("dt", { text: row.label }), h("dd", { class: "value " + v.cls, text: v.text })];
    }), recipe && recipe.iso ? [h("dt", { text: "ISO" }), h("dd", { class: "value", text: recipe.iso })] : null,
    recipe && (recipe.exposureComp || recipe.exposureCompensation) ? [h("dt", { text: "Exposure compensation" }), h("dd", { class: "value", text: recipe.exposureComp || recipe.exposureCompensation })] : null);
  }
  function plainSimView() {
    return {
      render(el, params) {
        const page = h("div", { class: "page sim-page" });
        el.append(page);
        const back = h("button", { class: "back-btn", type: "button", onclick: () => route.back() }, icon("chevronLeft"), "Back");
        const cached = simCache.get(String(params.id));
        const draw = (s) => {
          let idx = 0;
          const big = h("div", { class: "gallery-main" });
          const thumbs = h("div", { class: "gallery-thumbs" });
          const counter = h("span", { class: "edge" });
          const showPhoto = (i) => {
            idx = i; const im = s.images[i];
            big.replaceChildren(im ? plainPhoto(im.src, 3, 2, `${s.name}, sample photo ${i + 1}`, im.color) : plainPhoto(null));
            counter.textContent = s.images.length ? `${i + 1} of ${s.images.length}` : "";
            [...thumbs.children].forEach((t, j) => t.setAttribute("aria-current", String(j === i)));
          };
          s.images.forEach((im, i) => thumbs.append(h("button", { class: "thumb", type: "button", "aria-label": `Photo ${i + 1}`, onclick: () => showPhoto(i) },
            h("img", { src: imgUrl(im.thumb || im.src, 160), alt: "", loading: "lazy", draggable: "false" }))));
          const missing = s.recipe ? RECIPE_FIELDS.filter((f) => ["filmSim", "wbMode", "dynamicRange", "highlight", "shadow", "color"].includes(f) && s.recipe[f] == null) : ["recipe"];
          const add = takesLoads() ? addButton(s, "btn-lg") : null;
          if (add && !s.recipe) { add.disabled = true; add.title = "FujiLit couldn't read this sim's settings."; }
          const details = h("details", { class: "recipe-details" }, h("summary", null, icon("chevronDown", 16), "Recipe details"), settingsList(s.recipe, []));
          if (store("fujilit.detailsOpen")) details.open = true;
          details.addEventListener("toggle", () => store("fujilit.detailsOpen", details.open));
          page.replaceChildren(back,
            h("div", { class: "sim-layout" },
              h("div", { class: "sim-gallery" }, big, h("div", { class: "rebate" }, filmLine(s.filmSim), counter), thumbs,
                s.images.length ? null : h("p", { class: "status-line", text: "No sample photos for this sim yet." })),
              h("div", { class: "sim-info" },
                h("h1", { class: "sim-name", text: s.name }),
                s.lookSummary || s.look ? h("p", { class: "sim-look", text: s.lookSummary || s.look }) : null,
                filmLine(s.filmSim),
                (() => {
                  const f = fit(s);
                  if (f.status === "loads") return h("p", { class: "works" }, icon("check", 16), f.line);
                  if (f.line) return h("p", { class: "caption", text: f.line });
                  return null;
                })(),
                s.xe5 === false ? h("p", { class: "caption", text: `Made for older cameras. It may look different on your ${cameraName()}.` }) : null,
                missing.length && s.recipe ? h("span", { class: "tag tag-caution", text: "Some settings missing" }) : null,
                h("div", { class: "sim-actions" }, add, saveButton(s)),
                h("p", { class: "credit" }, h("span", { text: `Recipe by ${s.author || "Ritchie Roesch"} \u00b7 Fuji X Weekly` }),
                  s.url ? h("a", { class: "link", href: s.url, target: "_blank", rel: "noopener noreferrer" }, "View original", icon("externalLink", 14)) : null),
                details)));
          showPhoto(0);
        };
        if (cached) draw(cached); else page.append(back, h("p", { class: "status-line", text: "Loading\u2026" }));
        getSim(params.id).then((s) => { if (el.isConnected) draw(s); }).catch((e) => {
          if (!cached) page.replaceChildren(back, h("p", { class: "inline-error", text: e.status === 404 ? "That sim isn't in the catalog." : friendlyError(e, "open this sim") }));
        });
      },
    };
  }

  // My Sims (plain)
  function plainMySimsView() {
    const sub = subs();
    return {
      render(el) {
        sub.clear();
        const page = h("div", { class: "page" });
        el.append(page);
        const draw = () => {
          if (el.dataset.retired) { sub.clear(); return; }
          const savedList = state.recipes.filter((r) => !tagsOf(r).includes("backup"));
          const backups = state.recipes.filter((r) => tagsOf(r).includes("backup"));
          const row = (r) => h("li", { class: "list-row" },
            h("span", { class: "list-main" }, h("span", { class: "list-name", text: r.name || "Untitled" }), r.source ? h("span", { class: "caption", text: r.source }) : null),
            r.filmSim ? filmBadge(r.filmSim, { compact: true }) : null,
            r.simId && !String(r.simId).startsWith("live:") ? h("a", { class: "btn btn-plain", href: "#/sim/" + encodeURIComponent(r.simId) }, "Open") : null,
            h("button", { class: "btn btn-plain btn-danger", type: "button", onclick: async () => {
              try {
                await api.deleteRecipe(r.id); await loadRecipes();
                const undo = async () => { try { await api.saveRecipe(r); await loadRecipes(); } catch (e) { toast(friendlyError(e, "put it back")); } };
                toast(tagsOf(r).includes("backup") ? "Backup removed" : "Removed from Favorites", { action: "Undo", onAction: undo });
              } catch (e) { toast(friendlyError(e, "remove it")); }
            } }, "Remove"));
          page.replaceChildren(h("h1", { class: "large-title", text: "My Sims" }));
          if (!state.recipes.length) {
            page.append(emptyState({ icon: "favorites", title: "No sims here yet", text: "Tap the heart on any sim to keep it here.", action: h("a", { class: "btn", href: "#/browse" }, "Browse Sims") }));
            return;
          }
          if (savedList.length) page.append(h("h2", { class: "section-title", text: "Favorites" }), h("ul", { class: "list", role: "list" }, savedList.map(row)));
          if (backups.length) page.append(h("h2", { class: "section-title", text: "Backups" }), h("ul", { class: "list", role: "list" }, backups.map(row)));
        };
        draw();
        sub.add(on("recipes", draw));
      },
      retire() { sub.clear(); },
      show() { loadRecipes(); },
    };
  }

  // My Camera (plain)
  function plainMyCameraView() {
    const sub = subs();
    return {
      render(el) {
        sub.clear();
        const page = h("div", { class: "page" });
        el.append(page);
        const draw = () => {
          if (el.dataset.retired) { sub.clear(); return; }
          const cam = state.camera;
          const readBtn = h("button", { class: "btn btn-accent", type: "button", disabled: !(cam && cam.connected) || state.reading,
            onclick: () => readSlots().catch((e) => toast(friendlyError(e, "read your camera"))) }, state.reading ? `Reading Slot ${state.readStep || 1}\u2026` : "Read my camera");
          page.replaceChildren(h("h1", { class: "large-title", text: "My Camera" }),
            h("div", { class: "cam-head" },
              h("span", { class: "cam-model", text: cam && cam.connected ? `${cameraName()}${shown(cam.firmware) ? `, firmware ${shown(cam.firmware)}` : ""}` : `Connect your ${cameraName()} to see what's on it.` }),
              readBtn));
          if (cam && !cam.connected && cam.error) page.append(h("p", { class: "caption", text: cam.error }));
          if (!state.slots) return;
          page.append(h("ul", { class: "list", role: "list" }, state.slots.map((s) => h("li", { class: "list-row slot-row" },
            h("span", { class: "slot-label" }, h("span", { class: "index-dot" + (cam && cam.currentSlot === s.slot ? " on" : ""), "aria-hidden": "true" }), h("span", { text: `Slot ${s.slot}` }), h("span", { class: "edge slot-code", text: "C" + s.slot })),
            h("span", { class: "list-main" }, h("span", { class: "list-name slot-name", text: s.name || "Unnamed" }), s.recipe && s.recipe.filmSim ? null : h("span", { class: "caption", text: "Film simulation unknown" })),
            s.recipe && s.recipe.filmSim ? filmBadge(s.recipe.filmSim, { compact: true }) : null,
            cam && cam.currentSlot === s.slot ? h("span", { class: "caption", text: "In use" }) : null))));
          if (state.slotsReadAt) page.append(h("p", { class: "caption", text: `As of ${new Date(state.slotsReadAt).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}` }));
        };
        draw();
        sub.add(on("slots", draw)); sub.add(on("camera", draw)); sub.add(on("slots:reading", draw));
      },
      retire() { sub.clear(); },
    };
  }

  // ==================================================================
  // Camera bag panel (drawer on desktop, own screen on phone)
  // ==================================================================
  let bagOpen = false;
  /** openBag(): opens the Camera bag (route #/bag). */
  function openBag() { if (parseHash().path !== "/bag") route.go("#/bag"); }
  function closeBag() { if (parseHash().path === "/bag") route.back(); }
  function openBagPanel() {
    const layer = $("drawer-layer"), panel = $("bag-panel");
    if (!layer || !panel) return;
    if (!bagOpen) {
      bagOpen = true;
      const was = document.activeElement;
      bagReturnFocus = was && was !== document.body && !panel.contains(was) ? was : null;
      document.documentElement.classList.add("bag-open");
      layer.hidden = false;
      requestAnimationFrame(() => layer.classList.add("open"));
      mountBagPanel(panel);
      setTimeout(() => { const f = panel.querySelector("[autofocus], button, a"); if (f) f.focus(); }, 60);
    }
  }
  let plainBagSub = null;
  function mountBagPanel(panel) {
    if (plainBagSub) { plainBagSub.clear(); plainBagSub = null; }
    panel.replaceChildren();
    const comp = components.bag;
    if (comp && typeof comp.render === "function") {
      panel.dataset.owner = "component";
      try { comp.render(panel); return; } catch (e) { console.error(e); panel.replaceChildren(); }
    }
    panel.dataset.owner = "plain";
    renderPlainBag(panel);
  }
  function closeBagPanel() {
    const layer = $("drawer-layer");
    if (!bagOpen || !layer) return;
    bagOpen = false;
    document.documentElement.classList.remove("bag-open");
    layer.classList.remove("open");
    const comp = components.bag;
    if (comp && typeof comp.hide === "function") { try { comp.hide(); } catch (e) { console.error(e); } }
    if (plainBagSub) { plainBagSub.clear(); plainBagSub = null; }
    // Focus goes back where it was before the bag opened (review P2-11), else to the Bag button; never to <body>.
    const panel = $("bag-panel");
    const focusWasInBag = panel && panel.contains(document.activeElement);
    const back = bagReturnFocus; bagReturnFocus = null;
    if (focusWasInBag || document.activeElement === document.body) {
      const target = back && document.contains(back) && !back.closest("[inert], [data-active='false']") ? back : $("bag-btn");
      const visible = target && target.getClientRects().length;
      if (visible) target.focus({ preventScroll: true });
      else if (active && active.el) { if (!active.el.hasAttribute("tabindex")) active.el.setAttribute("tabindex", "-1"); active.el.focus({ preventScroll: true }); }
    }
    setTimeout(() => { if (!bagOpen) { layer.hidden = true; const p = $("bag-panel"); p.replaceChildren(); delete p.dataset.owner; } }, matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 280); // --dur-slow
  }
  let bagReturnFocus = null;
  function renderPlainBag(panel) {
    const sub = subs();
    plainBagSub = sub;
    const draw = () => {
      if (!panel.isConnected || !bagOpen || panel.dataset.owner !== "plain" || plainBagSub !== sub) { sub.clear(); return; }
      const items = bag.items();
      const head = h("div", { class: "drawer-head" },
        h("div", null, h("h2", { class: "sheet-title", id: "bag-title", text: "Camera bag" }),
          items.length ? h("p", { class: "caption", text: `${items.length} sim${items.length === 1 ? "" : "s"} to load` }) : null),
        h("button", { class: "icon-btn", type: "button", "aria-label": "Close Camera bag", onclick: closeBag }, icon("close")));
      if (!items.length) {
        panel.replaceChildren(head, h("div", { class: "drawer-body empty" },
          h("p", { text: camera().known ? `Your Camera bag is empty. Add up to ${slotCount()} sims, then load them onto your ${cameraName()} in one go.`
            : "Your Camera bag is empty. Add sims, then load them onto your camera in one go." }),
          h("button", { class: "btn", type: "button", onclick: () => { route.go("#/browse"); } }, "Browse Sims")));
        return;
      }
      const slotName = (n) => { const s = state.slots && state.slots.find((x) => x.slot === n); return s ? s.name || "Unnamed" : null; };
      const rows = items.map((it) => {
        const sel = h("select", { class: "slot-select", "aria-label": `Slot for ${it.name}` },
          slotNumbers().map((n) => h("option", { value: String(n), text: `Slot ${n}  C${n}`, selected: n === it.slot ? true : null })));
        sel.value = String(it.slot);
        sel.addEventListener("change", () => bag.move(it.simId, Number(sel.value)));
        const rep = slotName(it.slot);
        return h("li", { class: "bag-row", "data-sim": it.simId },
          sel,
          h("span", { class: "bag-thumb" }, it.thumb ? h("img", { src: imgUrl(it.thumb, 96), alt: "", draggable: "false" }) : null),
          h("span", { class: "list-main" }, h("span", { class: "list-name", text: it.name }),
            h("span", { class: "caption replaces" }, "replaces ", h("span", { class: "slot-name", text: rep != null ? rep : "the current slot" }))),
          h("button", { class: "icon-btn", type: "button", "aria-label": `Remove ${it.name} from Camera bag`,
            onclick: () => { bag.remove(it.simId); toast("Removed from Camera bag", { action: "Undo", onAction: () => { bagItems.push(it); bagChanged(); } }); } }, icon("close", 16)));
      });
      const used = new Set(items.map((i) => i.slot));
      const stay = slotNumbers().filter((n) => !used.has(n));
      const can = canLoad();
      const loadBtn = h("button", { class: "btn btn-accent btn-lg btn-block", type: "button", disabled: !can.ok, onclick: () => loadBag() }, can.label);
      panel.replaceChildren(head,
        h("div", { class: "drawer-body" }, h("ul", { class: "bag-list", role: "list" }, rows)),
        h("div", { class: "drawer-foot" },
          camera().known && stay.length && stay.length < slotCount() ? h("p", { class: "caption", text: `${stay.length === 1 ? "Slot" : "Slots"} ${listJoin(stay)} ${stay.length === 1 ? "stays" : "stay"} as ${stay.length === 1 ? "it is" : "they are"}.` }) : null,
          can.reason && !can.ok ? h("p", { class: "caption", text: can.reason }) : null,
          loadBtn));
    };
    sub.add(bag.on(draw)); sub.add(on("slots", draw)); sub.add(on("camera", draw)); sub.add(on("fit", draw));
    draw();
    if (!state.slots && state.camera && state.camera.connected && !state.reading) readSlots().catch(() => {});
  }
  function listJoin(a) { return a.length < 2 ? a.join("") : a.slice(0, -1).join(", ") + " and " + a[a.length - 1]; }

  // ==================================================================
  // Loading onto the camera belongs to components/load.js alone (review P1-12). The shell has no write path:
  // if load.js is missing or fails to start, it says so and writes nothing.
  // ==================================================================
  /** unwritableFields(recipe) -> [{ field, value }] the codec can't set (to set by hand). Read-only helper. */
  function unwritableFields(recipe) {
    const w = (state.codec && state.codec.writable) || {};
    const out = [];
    for (const f of RECIPE_FIELDS) {
      const v = recipe[f];
      if (v === null || v === undefined) continue;
      if (f === "kelvin" && recipe.wbMode !== "Kelvin") continue;
      if ((f === "monoWC" || f === "monoMG") && !isMono(recipe.filmSim)) continue;
      if (f === "grainSize" && recipe.grainRoughness === "Off") continue;
      const allowed = w[f];
      if (!allowed || !allowed.some((a) => String(a) === String(v))) out.push({ field: f, value: v });
    }
    return out;
  }
  /** loadBag(opts?): hands the bag to components.load.start(items, opts). Never writes anything itself. */
  function loadBag(opts) {
    const comp = components.load;
    if (comp && typeof comp.start === "function") {
      try { return comp.start(bag.items(), opts); } catch (e) { console.error(e); }
    }
    openSheet(() => [
      sheetHead("Loading isn't available", "Nothing was written to your camera. Close FujiLit and open it again, then try loading once more."),
      h("div", { class: "sheet-foot" }, h("span", { class: "grow" }), h("button", { class: "btn btn-lg", type: "button", autofocus: true, onclick: closeSheet }, "Close")),
    ]);
    return null;
  }

  // ==================================================================
  // Keyboard
  // ==================================================================
  function typing(t) { return t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)); }
  document.addEventListener("keydown", (e) => {
    if (sheetOpen()) {
      if (e.key === "Escape") { e.preventDefault(); closeSheet(); }
      if (e.key === "Tab") {
        const items = [...$("sheet").querySelectorAll("button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea, a[href], summary, [tabindex]:not([tabindex='-1'])")];
        if (!items.length) return;
        const first = items[0], last = items[items.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
      return;
    }
    if (e.defaultPrevented) return;
    const input = $("search-input");
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); input && input.focus(); input && input.select(); return; }
    if (e.altKey && e.key === "ArrowLeft") { e.preventDefault(); route.back(); return; }
    if (e.key === "Escape") {
      const c = parseHash();
      if (c.path === "/bag" || /^\/(sim|shelf)\//.test(c.path)) { e.preventDefault(); route.back(); }
      else if (c.path === "/browse" && c.query.get("q")) { e.preventDefault(); if (input) input.value = ""; route.go("#/browse"); }
      return;
    }
    if (typing(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "/") { e.preventDefault(); input && input.focus(); return; }
    if (e.key === "b" || e.key === "B") { e.preventDefault(); parseHash().path === "/bag" ? closeBag() : openBag(); }
  });

  // No web tells: no browser context menu outside fields; links to the source open outside the app.
  document.addEventListener("contextmenu", (e) => { if (!typing(e.target)) e.preventDefault(); });
  document.addEventListener("dragstart", (e) => { if (e.target && e.target.tagName === "IMG" && !e.target.closest("[data-sim-drag]")) e.preventDefault(); });

  // ==================================================================
  // Bridge (DESIGN.md section 10). Signatures are stable; additions are marked "extra".
  // ==================================================================
  window.FujiLit = {
    h, icon, toast, openSheet, closeSheet,
    api,
    state,
    route,
    registerView: (pattern, def) => registerView(pattern, def, false),
    stock,
    bag,
    saved,
    on, emit,
    components,
    // extra (stable): helpers other packages may use
    imgUrl,                 // imgUrl(src, w) -> sized image URL (proxied live, direct in demo)
    getSim,                 // getSim(id) -> Promise<normalised sim>; cached
    normSim,                // normSim(raw) -> { id, name, url, look, filmSim, recipe, images:[{src,thumb,w,h,color}], author, xe5 }
    searchSims,             // searchSims(q, signal) -> { items, total, corrections, closestMatches, livePending }
    addToBag,               // bag.add + "Added to Camera bag, Slot N" HUD with "Open bag"; never opens the drawer itself
    openBag, closeBag,      // route to / away from #/bag
    loadBag,                // starts the load (components.load.start(items) if present)
    readSlots,              // GET /api/camera/slots, shared while running; emits 'slots'
    checkCamera,            // GET /api/camera; emits 'camera'
    loadRecipes,            // refresh the library; emits 'recipes'
    submitSearch,           // submitSearch(q) -> #/browse?q=
    stockTab,               // film swatch (no code) for use beside a printed film name
    filmBadge,              // filmBadge(filmSim, { compact, overlay, count, label }) -> film badge pill (DESIGN.md 7.3)
    settingsRows: ROWS, fieldLabels: FIELD_LABELS, signed, rowValue, unwritableFields,
    get demo() { return state.demo; },
    // review round (Dec 2026)
    isDemo,                 // isDemo() -> true only with ?mock=1; demo never writes to a camera and is never a fallback
    friendlyError,          // friendlyError(e, "save that") -> "Couldn't save that. Try again." (never a status code)
    camera,                 // camera() -> { connected, state, firmware, currentSlot, model, displayName, generation, slotCount, bodyStyle, capabilities: { settings, filmSims, toneStep, ... }, support, known }
    cameraName,             // cameraName() -> "X-E5", "X-T5", ... (last connected body; X-E5 before any)
    slotCount,              // slotCount() -> 4, 6 or 7 (never 0)
    slotNumbers,            // slotNumbers() -> [1..slotCount()]
    emptyState,             // emptyState({ icon, title, text, action }) -> the one empty-state block (.fl-empty)
    // review round 2 (Dec 2026)
    fit,                    // fit(sim) -> { status: "loads"|"partly"|"byHand"|"unknown", line, byHand[], missing[], known, camera, checked }; re-render on 'fit'
    canLoad,                // canLoad() -> { ok, state, label, reason }: can a load start right now
    takesLoads,             // takesLoads() -> false only for a known body with no USB slots (hide the bag / Add to Camera)
    dismissed,              // dismissed.has(key) / .set(key, { days? }) / .clear(key): remembered "Not now" choices
    popover,                // popover(anchor, build, { label, align }) -> { el, close() }: the one .fl-popover
    // review round 3 (Dec 2026)
    demoCamera,             // demo only: get() -> { model, state }; set("absent" | "ready" | ... | "X-S20"); on(fn). The one demo camera
    version: 4,
  };

  // Plain Phase 0 views (any later registerView of the same pattern replaces these).
  registerView("/browse", plainBrowseView(), true);
  registerView("/feed", plainBrowseView(), true);
  registerView("/shelf/:id", plainShelfView(), true);
  registerView("/sim/:id", plainSimView(), true);
  registerView("/my-sims", plainMySimsView(), true);
  registerView("/my-camera", plainMyCameraView(), true);

  // ==================================================================
  // Boot (after every deferred component/view script has run)
  // ==================================================================
  function enableDemo() { if (!state.demo) { state.demo = true; emit("demo", true); updateCameraStatus(); } }

  async function boot() {
    buildNav();
    wireSearch();
    wireWindow();
    wireSkipLink();
    $("bag-btn").addEventListener("click", () => (parseHash().path === "/bag" ? closeBag() : openBag()));
    $("drawer-scrim").addEventListener("click", closeBag);
    $("sheet-backdrop").addEventListener("click", closeSheet);
    $("camera-status").addEventListener("click", () => emit("camera:card", state.camera));
    updateBagButton();
    const params = new URLSearchParams(location.search);
    if (params.get("mock") === "1") enableDemo();
    // ?q= in the page URL starts a search (the hash route #/browse?q= is the in-app form).
    if (params.get("q") && !location.hash) history.replaceState(null, "", `#/browse?${new URLSearchParams({ q: params.get("q") })}`);
    booted = true;
    resolve();
    const input = $("search-input");
    if (input && !/^\/(sim|bag)/.test(parseHash().path)) {
      // Focused at launch so typing searches at once, but resting: no ring, no widening, until it is used.
      const form = input.closest(".search");
      if (form) {
        form.classList.add("is-resting");
        const wake = () => { form.classList.remove("is-resting"); window.removeEventListener("keydown", onKey, true); };
        const onKey = (e) => {
          const k = e.key || "";
          if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === "k") { wake(); return; }
          // Modifier presses, Tab and shortcut chords (Alt+Tab, Ctrl+Alt+U...) leave it resting.
          if (/^(Control|Alt|Shift|Meta|Tab|Escape|CapsLock|OS)$/.test(k) || e.ctrlKey || e.altKey || e.metaKey) return;
          if (e.target === input || k === "/") wake();
        };
        window.addEventListener("keydown", onKey, true); // window: the search dropdown stops Ctrl+K before document sees it
        input.addEventListener("pointerdown", wake, { once: true });
        input.addEventListener("blur", wake, { once: true });
      }
      input.focus();
    }
    // Demo only ever comes from ?mock=1 (above). A service that can't be reached shows "Reconnecting…" and the poll
    // below keeps retrying; the library and codec are re-read when it answers (serviceUp).
    await checkCamera();
    await refreshCodec();
    await loadRecipes();
    let last = 0;
    setInterval(() => {
      if (state.demo || document.hidden || state.reading || state.loading) return;
      const connected = state.camera && state.camera.connected;
      const now = Date.now();
      if (now - last >= (connected ? 10000 : 2000)) { last = now; checkCamera(); }
    }, 1000);
  }
  let bootStarted = false;
  function bootOnce() { if (bootStarted) return; bootStarted = true; boot(); }
  const myScript = document.currentScript;
  function whenScriptsSettled(cb) {
    // Every component/view <script> after app.js, counted on load or error, so a missing file never blocks boot.
    const all = [...document.querySelectorAll("script[src]")];
    const later = myScript && all.includes(myScript) ? all.slice(all.indexOf(myScript) + 1) : all.filter((x) => !/(^|\/)app\.js(\?|$)/.test(x.getAttribute("src")));
    let pending = 0;
    const done = () => { if (--pending <= 0) cb(); };
    for (const sc of later) {
      pending++;
      sc.addEventListener("load", done, { once: true });
      sc.addEventListener("error", done, { once: true });
    }
    if (!pending) cb();
  }
  const domReady = new Promise((r) => (document.readyState === "loading" ? document.addEventListener("DOMContentLoaded", r, { once: true }) : r()));
  const scriptsReady = new Promise((r) => whenScriptsSettled(r));
  Promise.all([domReady, scriptsReady]).then(bootOnce);
  // Safety net: window load fires after every script has loaded or failed.
  window.addEventListener("load", bootOnce, { once: true });
  if (document.readyState === "complete") setTimeout(bootOnce, 0);
})();
