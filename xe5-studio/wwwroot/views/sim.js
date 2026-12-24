/* FujiLit — Sim page (U5). DESIGN.md §4.2, §6.4, §7.6.
   Owns views/sim.{js,css} and mock/sim.json. Talks to other packages only through window.FujiLit
   and degrades to plain elements when a piece is not there. All data text goes through textContent. */
(function () {
  "use strict";

  // ------------------------------------------------------------------
  // Constants
  // ------------------------------------------------------------------
  // The "More like this" feed source. DESIGN.md §9 names the filter `like:<id>`; the build brief names
  // the source `similar:<id>`. Both are passed to the feed component; the HTTP fallback uses `like:`.
  const SIMILAR_SOURCE = (id) => "similar:" + id;
  const SIMILAR_FILTER = (id) => "like:" + id;
  const DETAILS_KEY = "fujilit.sim.detailsOpen";
  const MINUS = "\u2212";
  const SVGNS = "http://www.w3.org/2000/svg";

  // DESIGN.md §7.3 — used only when the bridge's stock() is absent.
  const STOCK = [
    [/^provia|^standard/i, "STD", "#1f5fae", "#d9dde2"],
    [/^velvia|^vivid/i, "V", "#7a1f6b", "#1d8f4e"],
    [/^astia|^soft/i, "S", "#b9677b", "#9fb7c9"],
    [/^classic chrome/i, "CC", "#56666d", "#b89a6a"],
    [/^reala/i, "RA", "#1f7f86", "#e3c36b"],
    [/^pro neg\.? ?hi/i, "NH", "#9b5a3c", "#3f5f73"],
    [/^pro neg\.? ?std/i, "NS", "#8f7a6b", "#55707d"],
    [/^classic neg/i, "NC", "#1f5c4f", "#d9722e"],
    [/^nostalgic/i, "NN", "#b87a1f", "#5f3f2c"],
    [/bleach/i, "EB", "#6f7d7f", "#c6c0b0"],
    [/^eterna|^cinema/i, "E", "#3f5f66", "#a79b7f"],
    [/^acros/i, "A", "#1c1c1c", "#d0d0cc"],
    [/^monochrome|^mono/i, "M", "#3a3a3a", "#bdbdb8"],
    [/^sepia/i, "SP", "#8a623c", "#e0c79c"],
  ];
  const FILTER_BAND = { Ye: "#d8c24a", R: "#b8463c", G: "#4f8a50" };

  // ------------------------------------------------------------------
  // Bridge access (late-bound; every piece optional)
  // ------------------------------------------------------------------
  const F = () => window.FujiLit || {};
  function h(tag, attrs, ...kids) {
    if (F().h) return F().h(tag, attrs, ...kids);
    const el = document.createElement(tag);
    if (attrs) for (const [k, v] of Object.entries(attrs)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === "class") el.className = v;
      else if (k === "text") el.textContent = v;
      else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
      else if (k.startsWith("--")) el.style.setProperty(k, v);
      else if (v === true) el.setAttribute(k, "");
      else el.setAttribute(k, String(v));
    }
    for (const kid of kids.flat()) {
      if (kid === null || kid === undefined || kid === false) continue;
      el.appendChild(typeof kid === "string" || typeof kid === "number" ? document.createTextNode(String(kid)) : kid);
    }
    return el;
  }
  function toast(msg) { try { if (F().toast) F().toast(msg); } catch (_) { /* no HUD */ } }
  function isDemo() {
    try { if (F().state && F().state.demo) return true; } catch (_) {}
    return new URLSearchParams(location.search).get("mock") === "1";
  }
  function reducedMotion() { return window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches; }
  function go(hash) { if (F().route && F().route.go) F().route.go(hash); else location.hash = hash; }
  function openBag() { if (typeof F().openBag === "function") F().openBag(); else go("#/bag"); }
  function back() { if (F().route && F().route.back) F().route.back(); else history.back(); }

  // Static icons (constant markup only, never data).
  const ICON = {
    chevronLeft: '<path d="M14.5 5.5 8 12l6.5 6.5"/>',
    chevronRight: '<path d="M9.5 5.5 16 12l-6.5 6.5"/>',
    chevronDown: '<path d="M6 9.5 12 15.5l6-6"/>',
    check: '<path d="m5.5 12.5 4 4 9-9.5"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    bookmark: '<path d="M7 4.5h10v15l-5-3.6-5 3.6z"/>',
    bookmarkCheck: '<path d="M7 4.5h10v15l-5-3.6-5 3.6z"/><path d="m9.4 10 1.9 1.9 3.4-3.6"/>',
    external: '<path d="M13.5 5H19v5.5M19 5l-8 8"/><path d="M17 13.5V18a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1h4.5"/>',
    copy: '<rect x="8.5" y="8.5" width="10.5" height="10.5" rx="1.6"/><path d="M15.5 8.5V6a1 1 0 0 0-1-1H6a1 1 0 0 0-1 1v8.5a1 1 0 0 0 1 1h2.5"/>',
    image: '<rect x="4" y="5.5" width="16" height="13" rx="1.5"/><path d="m4.5 16 4.5-4.5 3.5 3.5 2.5-2.5 4.5 4.5"/><circle cx="15.5" cy="9.5" r="1.4"/>',
    heart: '<path d="M12 19.3 5 12.5a4.2 4.2 0 0 1 6-6l1 1 1-1a4.2 4.2 0 0 1 6 6z"/>',
  };
  function icon(name, size) {
    const s = document.createElementNS(SVGNS, "svg");
    s.setAttribute("viewBox", "0 0 24 24");
    s.setAttribute("width", String(size || 18));
    s.setAttribute("height", String(size || 18));
    s.setAttribute("aria-hidden", "true");
    s.setAttribute("fill", "none");
    s.setAttribute("stroke", "currentColor");
    s.setAttribute("stroke-width", "1.6");
    s.setAttribute("stroke-linecap", "round");
    s.setAttribute("stroke-linejoin", "round");
    const t = document.createElement("template");
    t.innerHTML = '<svg xmlns="' + SVGNS + '">' + ICON[name] + "</svg>"; // constant markup only
    for (const n of Array.from(t.content.firstChild.childNodes)) s.appendChild(n);
    return s;
  }

  // ------------------------------------------------------------------
  // Data helpers
  // ------------------------------------------------------------------
  function recipeOf(sim) { return sim.recipe || sim; }
  function sourceUrl(sim) {
    return sim.url || (sim.sources && sim.sources[0] && sim.sources[0].url) || sim.sourceUrl || null;
  }
  function lookLine(sim) {
    // lookSummary is the full sentence; look is the 3–4 word card line (API.md), only a fallback here.
    const t = (sim.lookSummary || sim.look || "").trim();
    if (!t) return "";
    return /[.!?]$/.test(t) ? t : t + ".";
  }
  // The connected body (Package A adds these; fall back to the X-E5, seven slots, every film).
  function camName() {
    try { const n = typeof F().cameraName === "function" ? F().cameraName() : null; if (n) return String(n); } catch (_) {}
    return "camera";
  }
  function slotCount() {
    try { const n = typeof F().slotCount === "function" ? Number(F().slotCount()) : NaN; if (n >= 1 && n <= 12) return Math.floor(n); } catch (_) {}
    return 7;
  }
  const filmKey = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9+]/g, "");
  /** false only when the body's capabilities list its film simulations and this one isn't among them. */
  function bodyHasFilm(filmSim) {
    if (!filmSim) return true;
    let caps = null;
    try { const c = typeof F().camera === "function" ? F().camera() : null; caps = c && c.capabilities; } catch (_) { caps = null; }
    const list = caps && caps.filmSims;
    if (!list) return true;
    const want = filmKey(filmSim), base = filmKey(String(filmSim).split("/")[0]);
    const names = Array.isArray(list) ? list : typeof list === "object" ? Object.keys(list).filter((k) => list[k] !== false) : [];
    if (!names.length) return true;
    return names.some((n) => { const k = filmKey(n); return k === want || k === base || filmKey(String(n).split("/")[0]) === base; });
  }
  function friendly(e, what) {
    try { if (typeof F().friendlyError === "function") { const m = F().friendlyError(e, what); if (m) return String(m); } } catch (_) {}
    return "Couldn't " + what + ". Try again.";
  }
  // ------------------------------------------------------------------
  // Camera fit (review P1-1): what the connected body will do with this sim.
  //   loads   — every setting goes on over USB
  //   partly  — loads, but `fields` must be set on the camera by hand afterwards
  //   byHand  — this body takes nothing over USB (no custom slots): copy the settings, set them by hand
  //   noFilm  — the body doesn't have the film simulation at all
  // Package A's FujiLit.fit(sim) wins when present; this is the same rule from camera() + /api/codec.
  // ------------------------------------------------------------------
  function camNow() { try { return typeof F().camera === "function" ? (F().camera() || {}) : {}; } catch (_) { return {}; } }
  function noUsbSlots(c) {
    try { if (typeof F().takesLoads === "function") return F().takesLoads() === false; } catch (_) { /* below */ }
    return c.support === "unsupported" || c.state === "unsupported";
  }
  function fieldLabel(f) {
    const L = F().fieldLabels || {};
    return L[f] || String(f).replace(/([A-Z])/g, " $1").replace(/^./, (m) => m.toUpperCase());
  }
  // Normalised: { kind: loads|partly|byHand|noFilm|unknown, line, fields (set by hand), missing (left out) }.
  const labelsOf = (list) => [...new Set((list || []).map((x) => (typeof x === "string" ? x : x && (x.label || (x.field && fieldLabel(x.field))))).filter(Boolean))];
  function normFit(r) {
    if (!r || typeof r !== "object") return null;
    const kind = r.status || r.kind || null;
    if (!["loads", "partly", "byHand", "unknown"].includes(kind)) return null;
    const missingRaw = Array.isArray(r.missing) ? r.missing : [];
    // A body without the film simulation can't make this look at all: that is its own state.
    if (missingRaw.some((x) => x && x.field === "filmSim")) return { kind: "noFilm", line: null, fields: [], missing: labelsOf(missingRaw) };
    return { kind, line: r.line || null, fields: labelsOf(r.byHand), missing: labelsOf(missingRaw) };
  }
  // Package A's FujiLit.fit(sim) (DESIGN.md §10); the local rule below only when the shell predates it.
  function fitOf(sim) {
    try { if (typeof F().fit === "function") { const n = normFit(F().fit(sim)); if (n) return n; } } catch (_) { /* local rule below */ }
    const c = camNow();
    const yours = yourCam();
    if (c.known === false) return { kind: "unknown", line: null, fields: [], missing: [] };
    if (noUsbSlots(c)) return { kind: "byHand", line: `Your ${camName()} can't load sims over USB. Set it by hand.`, fields: [], missing: [] };
    const r = recipeOf(sim);
    if (!bodyHasFilm(r.filmSim)) return { kind: "noFilm", line: null, fields: [], missing: [] };
    // An empty codec means "not known yet", not "nothing is writable".
    const codec = F().state && F().state.codec;
    const known = codec && codec.writable && Object.keys(codec.writable).length > 0;
    if (!known) return { kind: "unknown", line: null, fields: [], missing: [] };
    if (typeof F().unwritableFields === "function") {
      const fields = labelsOf((safe(() => F().unwritableFields(r), []) || []).map((x) => fieldLabel(x.field)));
      if (fields.length) return { kind: "partly", line: `Loads on ${yours}, with ${fields.length} setting${fields.length === 1 ? "" : "s"} to set by hand`, fields, missing: [] };
    }
    return { kind: "loads", line: `Works on ${yours}`, fields: [], missing: [] };
  }
  /** "your X-S20" once a body is known, else "your camera" (review P2-9). */
  function yourCam() { const c = camNow(); return c.known === false ? "your camera" : "your " + camName(); }
  /** A quiet look caveat when the sim was written on another sensor generation than the connected body's, else null.
      Whether it loads is fit()'s answer alone (review round 3, P1-1); this only says the colours may differ, in one
      wording for every body, with no sensor name outside Recipe details (DESIGN 7.8). */
  function lookCaveat(sim) {
    const c = camNow();
    const gen = c.known === false ? null : c.generation;
    const sensor = sim && sim.sensor;
    if (!sensor || !gen || sensor === gen) return null;
    return `Made for other cameras. It may look a little different on ${yourCam()}.`;
  }
  async function copySettings(sim) {
    const text = settingsText(sim);
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch (_) {
      try {
        const ta = h("textarea", { "aria-hidden": "true", style: "position:fixed;left:-9999px;top:0;opacity:0" });
        ta.value = text; document.body.appendChild(ta); ta.select();
        ok = document.execCommand("copy"); ta.remove();
      } catch (_e) { ok = false; }
    }
    toast(ok ? "Settings copied" : "Couldn't copy the settings. Open Recipe details to read them.");
    return ok;
  }

  function isMono(fs) { return /^(acros|monochrome|sepia)/i.test(fs || ""); }
  function signed(v, digits) {
    if (v === null || v === undefined || v === "") return null;
    const n = Number(v);
    if (!isFinite(n)) return String(v);
    const abs = Math.abs(n);
    const body = digits ? abs.toFixed(digits) : (Number.isInteger(abs) ? String(abs) : String(abs));
    if (n > 0) return "+" + body;
    if (n < 0) return MINUS + body;
    return "0";
  }
  function trueMinus(s) { return s == null ? s : String(s).replace(/(^|[\s(])-(?=\d)/g, "$1" + MINUS); }

  // Recipes for older sensors (X-Trans I to III, Bayer) leave out settings those cameras don't have
  // (grain, color chrome, clarity). Those blanks are "not on that camera", not missing.
  const NEWER_ONLY = ["grainRoughness", "colorChrome", "colorChromeFxBlue", "clarity"];
  function olderCamera(sim) {
    return !!(sim && sim.sensor && /X-Trans (I|II|III)\b|Bayer/i.test(sim.sensor));
  }
  function notOnCamera(sim, key) {
    const r = recipeOf(sim || {});
    return olderCamera(sim) && NEWER_ONLY.includes(key) && (r[key] === null || r[key] === undefined);
  }

  // Which applicable settings are missing (null). Settings that do not apply are never counted.
  function missingSettings(r, sim) {
    const out = [];
    const skip = (key) => !!sim && notOnCamera(sim, key);
    const need = (key, label) => { if (!skip(key) && (r[key] === null || r[key] === undefined)) out.push(label); };
    need("filmSim", "Film Simulation");
    if (skip("grainRoughness")) { /* not on that camera */ }
    else if (r.grainRoughness === null || r.grainRoughness === undefined) out.push("Grain");
    else if (r.grainRoughness !== "Off" && (r.grainSize === null || r.grainSize === undefined)) out.push("Grain");
    need("colorChrome", "Color Chrome Effect");
    need("colorChromeFxBlue", "Color Chrome FX Blue");
    const wbMissing = r.wbMode == null || r.wbRed == null || r.wbBlue == null || (r.wbMode === "Kelvin" && r.kelvin == null);
    if (wbMissing) out.push("White Balance");
    need("dynamicRange", "Dynamic Range");
    need("highlight", "Highlight");
    need("shadow", "Shadow");
    if (!isMono(r.filmSim)) need("color", "Color");
    need("sharpness", "Sharpness");
    need("highIsoNR", "High ISO NR");
    need("clarity", "Clarity");
    return out;
  }

  function stockOf(filmSim) {
    try { if (F().stock) { const s = F().stock(filmSim); if (s && s.code) return s; } } catch (_) {}
    const fs = filmSim || "";
    for (const [re, code, main, band] of STOCK) {
      if (re.test(fs)) {
        const f = /\+(Ye|R|G)$/i.exec(fs);
        const b = f && (code === "A" || code === "M") ? FILTER_BAND[f[1].replace(/^y/, "Y")] || band : band;
        const ink = code === "S" || code === "RA" || code === "NN" ? "#0b0b0a" : "#ffffff";
        return { code, main, band: b, ink };
      }
    }
    return { code: "?", main: "#56666d", band: "#b89a6a", ink: "#ffffff" };
  }
  function stockTab(filmSim) {
    const c = F().components || {};
    try {
      const st = c.stock;
      const made = st && (typeof st.tab === "function" ? st.tab(filmSim) : typeof st === "function" ? st(filmSim) : null);
      if (made instanceof Node) return made;
    } catch (_) {}
    const s = stockOf(filmSim);
    const tab = h("span", { class: "sim-stock", role: "img", "aria-label": (filmSim || "Unknown") + " stock tab" }, h("span", { class: "sim-stock-code", text: s.code }));
    tab.style.setProperty("--stock-main", s.main);
    tab.style.setProperty("--stock-band", s.band);
    tab.style.setProperty("--stock-ink", s.ink);
    return tab;
  }

  // Large stock form for a sim with no photo, or a photo that failed (U2's tile when present).
  function noPhotoTile(filmSim, name) {
    try {
      const st = (F().components || {}).stock;
      if (st && typeof st.tile === "function") {
        const t = st.tile(filmSim, name || "");
        if (t instanceof Node) { t.classList.add("sim-nophoto-kit"); return t; }
      }
    } catch (_) {}
    const s = stockOf(filmSim);
    const tile = h("div", { class: "sim-nophoto", role: "img", "aria-label": [name, filmSim].filter(Boolean).join(", ") || "No photo" },
      h("span", { class: "sim-nophoto-code", text: s.code }), h("span", { class: "sim-nophoto-name", text: name || "" }));
    tile.style.setProperty("--stock-main", s.main); tile.style.setProperty("--stock-band", s.band); tile.style.setProperty("--stock-ink", s.ink);
    return tile;
  }

  function imgUrl(src, w) {
    if (!src) return null;
    if (typeof F().imgUrl === "function") { const u = safe(() => F().imgUrl(src, w), null); if (u) return u; }
    if (isDemo()) return src;
    return "/api/img?u=" + encodeURIComponent(src) + "&w=" + Math.round(w);
  }

  // ------------------------------------------------------------------
  // Loading
  // ------------------------------------------------------------------
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  class LoadError extends Error { constructor(kind, msg) { super(msg); this.kind = kind; } }

  // Demo data, fetched once: mock/sim.json (one full sim + catalogRecipes by id) and mock/feed.json (photos per sim).
  let mockSimP = null, mockFeedP = null;
  function mockSimFile() {
    if (!mockSimP) mockSimP = fetch("mock/sim.json").then((r) => { if (!r.ok) throw new LoadError("api", "The sample sim file is missing."); return r.json(); })
      .catch((e) => { mockSimP = null; throw e; });
    return mockSimP;
  }
  function mockFeedIndex() {
    if (!mockFeedP) mockFeedP = fetch("mock/feed.json").then((r) => (r.ok ? r.json() : { items: [] })).then((j) => {
      const idx = new Map();
      for (const it of (j.items || j || [])) {
        if (!it || it.simId == null) continue;
        const k = String(it.simId);
        if (!idx.has(k)) idx.set(k, []);
        idx.get(k).push(it);
      }
      for (const list of idx.values()) list.sort((a, b) => photoNo(a) - photoNo(b));
      return idx;
    }).catch(() => { mockFeedP = null; return new Map(); });
    return mockFeedP;
  }
  function photoNo(it) { const m = /#(\d+)$/.exec(it.id || ""); return m ? Number(m[1]) : 0; }
  const clone = (o) => JSON.parse(JSON.stringify(o));

  // A catalog sim in demo mode: photos and look from mock/feed.json, settings from catalogRecipes.
  async function demoSim(id, signal) {
    const [file, idx] = await Promise.all([mockSimFile(), mockFeedIndex()]);
    if (signal && signal.aborted) throw new DOMException("Aborted", "AbortError");
    // Catalog ids are "fxw-<post id>"; accept a bare post id too.
    if (!idx.has(id) && /^\d+$/.test(id) && idx.has("fxw-" + id)) id = "fxw-" + id;
    const items = idx.get(id);
    const tbl = (file.catalogRecipes || {})[id] || null;
    if (String(file.id) === id) { const s = clone(file); delete s.catalogRecipes; delete s.note; return s; }
    if (items && items.length) {
      const it = items[0];
      return {
        id, name: it.name, url: it.url || null, date: it.date || null, look: it.look || null,
        sensor: tbl ? tbl.sensor : null, tags: it.tags || [],
        author: "Ritchie Roesch", source: "Fuji X Weekly",
        images: items.slice(0, 12).map((x) => ({ src: x.photo, thumb: x.thumb || x.photo, width: x.w, height: x.h, color: x.color || null })),
        recipe: tbl && tbl.recipe ? clone(tbl.recipe) : { filmSim: it.filmSim || null },
      };
    }
    // Not in the feed mock (e.g. a live: result): the shell's cache from search may hold it.
    const g = F().getSim;
    if (typeof g === "function") {
      try {
        const s = await g(id, signal);
        // The shell's demo api falls back to mock/sim.json for any id; that sample is not this sim.
        const isSample = s && file.url && s.url === file.url;
        if (s && String(s.id) === id && !isSample) return s;
      } catch (e) { if (e && e.name === "AbortError") throw e; }
    }
    throw new LoadError("notFound", "");
  }

  // Demo-only state ids (mock-*), built from the one full sim in mock/sim.json.
  async function fetchMock(id) {
    const sim = clone(await mockSimFile());
    delete sim.catalogRecipes; delete sim.note;
    await sleep(id === "mock-slow" ? 2500 : 180);
    // Demo-only variants so every state can be seen with ?mock=1.
    if (id === "mock-error") throw new LoadError("api", "The catalog couldn't read this sim.");
    if (id === "mock-offline") throw new LoadError("offline", "");
    if (id === "mock-gone") throw new LoadError("notFound", "");
    if (id === "mock-nophotos") { sim.images = []; sim.image = null; }
    if (id === "mock-missing") { const r = sim.recipe; r.wbRed = null; r.grainRoughness = null; r.clarity = null; }
    if (id === "mock-old") { sim.sensor = "X-Trans II"; }
    if (id === "mock-live") {
      sim.images = (sim.images || []).slice(0, 4).map((im) => ({ src: im.src, thumb: im.thumb }));
      delete sim.lookSummary; delete sim.look;
    }
    sim.id = id;
    return sim;
  }

  async function loadSim(id, signal) {
    if (isDemo()) return /^mock-/.test(id) ? fetchMock(id) : demoSim(id, signal);
    const path = "/api/sims/" + encodeURIComponent(id);
    try {
      if (typeof F().getSim === "function") return await F().getSim(id, signal);
      const api = F().api;
      if (api && typeof api.get === "function") return await api.get(path, { signal });
      const res = await fetch(path, { signal, headers: { Accept: "application/json" } });
      if (res.status === 404) throw new LoadError("notFound", "");
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new LoadError("api", body.error || "");
      return body;
    } catch (e) {
      if (e.name === "AbortError" || e instanceof LoadError) throw e;
      if (e instanceof TypeError) throw new LoadError("offline", "");
      if (/404|not found/i.test(e.message || "")) throw new LoadError("notFound", "");
      throw new LoadError("api", e.message || "");
    }
  }

  // ------------------------------------------------------------------
  // Zoom transition: remember the tile that was clicked on the way here
  // ------------------------------------------------------------------
  let origin = null; // { rect, src, color, t }
  document.addEventListener("click", (e) => {
    const a = e.target && e.target.closest && e.target.closest('a[href^="#/sim/"], [data-sim-id]');
    if (!a) return;
    const img = a.querySelector("img");
    const box = img || a;
    const r = box.getBoundingClientRect();
    origin = { rect: r, src: img ? img.currentSrc || img.src : null, t: performance.now() };
  }, true);
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    const a = document.activeElement;
    if (a && a.matches && a.matches('a[href^="#/sim/"], [data-sim-id]')) {
      const img = a.querySelector("img");
      origin = { rect: (img || a).getBoundingClientRect(), src: img ? img.currentSrc || img.src : null, t: performance.now() };
    }
  }, true);
  // Returns { rect, src, animate }. When U4's feed opened us it has already run the zoom
  // (View Transition on "sim-hero", or its own ghost fallback), so we only paint its photo.
  function takeOrigin() {
    const f = F();
    const hand = f.feedHandoff;
    const mine = origin;
    origin = null;
    if (hand) {
      f.feedHandoff = null;
      const r = hand.rect;
      return { rect: r && { left: r.x, top: r.y, width: r.width, height: r.height }, src: hand.src, color: hand.color, animate: false };
    }
    if (!mine || !mine.rect) return null;
    if (mine.t && performance.now() - mine.t > 1500) return null;
    return Object.assign({ animate: true }, mine);
  }
  function zoomIn(stage, o, ms) {
    if (!o || !stage || !stage.animate) return;
    const duration = Math.max(80, ms || 280);
    const to = stage.getBoundingClientRect();
    if (!to.width || !o.rect.width) return;
    if (reducedMotion()) {
      stage.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: "ease-out" });
      return;
    }
    const sx = o.rect.width / to.width, sy = o.rect.height / to.height;
    const dx = o.rect.left - to.left, dy = o.rect.top - to.top;
    stage.style.transformOrigin = "0 0";
    stage.animate([
      { transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})` },
      { transform: "none" },
    ], { duration, easing: "cubic-bezier(.16,1,.3,1)" });
  }

  // Fly-to-bag (DESIGN §8.2). Skipped when the Bag button can't be found.
  function flyToBag(fromEl, src) {
    const target = document.querySelector("[data-bag-button], #bag-button, .bag-button, .titlebar-bag");
    if (!target || !fromEl || reducedMotion() || !document.body.animate) return;
    const a = fromEl.getBoundingClientRect(), b = target.getBoundingClientRect();
    const dot = h("div", { class: "sim-fly", "aria-hidden": "true" });
    if (src) dot.style.backgroundImage = 'url("' + String(src).replace(/["\\]/g, "") + '")';
    document.body.appendChild(dot);
    const x0 = a.left + a.width / 2 - 12, y0 = a.top + a.height / 2 - 12;
    const x1 = b.left + b.width / 2 - 12, y1 = b.top + b.height / 2 - 12;
    const mx = (x0 + x1) / 2, my = Math.min(y0, y1) - 120;
    dot.animate([
      { transform: `translate(${x0}px, ${y0}px) scale(1.6)`, opacity: 1 },
      { transform: `translate(${mx}px, ${my}px) scale(1.1)`, opacity: 1, offset: 0.5 },
      { transform: `translate(${x1}px, ${y1}px) scale(.6)`, opacity: 0.4 },
    ], { duration: 420, easing: "cubic-bezier(.16,1,.3,1)" }).onfinish = () => dot.remove();
  }

  // ------------------------------------------------------------------
  // The engraved scale (U2's component when present, else a faithful plain one)
  // ------------------------------------------------------------------
  function scale(opts) {
    const c = (F().components || {}).scale;
    try {
      let made = null;
      if (c) {
        if (typeof c.create === "function") made = c.create(opts);
        else if (typeof c.render === "function") made = c.render(opts);
        else if (typeof c === "function") made = c(opts);
      }
      if (made instanceof Node) return made;
    } catch (_) { /* fall through */ }
    return plainScale(opts);
  }
  function plainScale({ value, min, max, step, label }) {
    const W = 132, H = 16, pad = 2;
    const wrap = h("span", { class: "sim-scale" });
    const svg = document.createElementNS(SVGNS, "svg");
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    svg.setAttribute("width", String(W));
    svg.setAttribute("height", String(H));
    svg.setAttribute("class", "sim-scale-track");
    const span = max - min;
    const x = (v) => pad + ((v - min) / span) * (W - pad * 2);
    const has = value !== null && value !== undefined && isFinite(Number(value));
    const range = `range ${signed(min) === "0" ? "0" : signed(min)} to ${signed(max)}`;
    wrap.setAttribute("role", "img");
    wrap.setAttribute("aria-label", has ? `${label} ${signed(value)}, ${range}` : `${label}, not read yet`);
    for (let v = min; v <= max + 1e-9; v += step) {
      const whole = Math.abs(v - Math.round(v)) < 1e-9;
      const zero = Math.abs(v) < 1e-9;
      const len = zero ? 12 : whole ? 8 : 5;
      const ln = document.createElementNS(SVGNS, "line");
      const xx = Math.round(x(v)) + 0.5;
      ln.setAttribute("x1", xx); ln.setAttribute("x2", xx);
      ln.setAttribute("y1", String(H - len)); ln.setAttribute("y2", String(H));
      ln.setAttribute("class", zero ? "tick zero" : "tick");
      svg.appendChild(ln);
    }
    if (has) {
      const m = document.createElementNS(SVGNS, "rect");
      m.setAttribute("x", String(x(Number(value)) - 1.5));
      m.setAttribute("y", "1"); m.setAttribute("width", "3"); m.setAttribute("height", "14"); m.setAttribute("rx", "1");
      m.setAttribute("class", "marker");
      svg.appendChild(m);
    }
    wrap.appendChild(svg);
    wrap.appendChild(h("span", { class: "sim-value sim-scale-value", text: has ? signed(value) : "" }));
    if (!has) wrap.appendChild(h("span", { class: "sim-scale-empty", text: "Not read yet" }));
    return wrap;
  }

  // ------------------------------------------------------------------
  // Recipe details rows, in camera menu order
  // ------------------------------------------------------------------
  function detailsGroups(r) {
    const mono = isMono(r.filmSim);
    const grain = r.grainRoughness == null ? null
      : r.grainRoughness === "Off" ? "Off" : [r.grainRoughness, r.grainSize].filter(Boolean).join(", ");
    let wb = null;
    if (r.wbMode != null) wb = r.wbMode === "Kelvin" ? (r.kelvin != null ? r.kelvin + "K" : "Kelvin") : r.wbMode;
    const look = [
      { label: "Film simulation", text: r.filmSim },
    ];
    if (mono && (r.monoWC != null || r.monoMG != null)) {
      look.push({ label: "Monochromatic color", text: `WC ${signed(r.monoWC || 0)}  MG ${signed(r.monoMG || 0)}` });
    }
    look.push(
      { label: "Grain effect", text: grain, key: "grainRoughness" },
      { label: "Color chrome effect", text: r.colorChrome, key: "colorChrome" },
      { label: "Color chrome FX blue", text: r.colorChromeFxBlue, key: "colorChromeFxBlue" },
      { label: "White balance", text: wb },
      { label: "Red shift", scale: { value: r.wbRed, min: -9, max: 9, step: 1 }, sub: true },
      { label: "Blue shift", scale: { value: r.wbBlue, min: -9, max: 9, step: 1 }, sub: true },
      { label: "Dynamic range", text: r.dynamicRange },
    );
    if (r.dRangePriority && r.dRangePriority !== "Off") look.push({ label: "D-range priority", text: r.dRangePriority });
    const tone = [
      { label: "Highlight", scale: { value: r.highlight, min: -2, max: 4, step: 0.5 } },
      { label: "Shadow", scale: { value: r.shadow, min: -2, max: 4, step: 0.5 } },
    ];
    if (!mono) tone.push({ label: "Color", scale: { value: r.color, min: -4, max: 4, step: 1 } });
    tone.push(
      { label: "Sharpness", scale: { value: r.sharpness, min: -4, max: 4, step: 1 } },
      { label: "High ISO NR", scale: { value: r.highIsoNR, min: -4, max: 4, step: 1 } },
      { label: "Clarity", scale: { value: r.clarity, min: -5, max: 5, step: 1 }, key: "clarity" },
    );
    const shooting = [];
    if (r.iso) shooting.push({ label: "ISO", text: r.iso });
    const ev = r.exposureComp != null ? r.exposureComp : r.exposureCompensation;
    if (ev != null && ev !== "") shooting.push({ label: "Exposure compensation", text: typeof ev === "number" ? signed(ev) : trueMinus(ev) });
    const groups = [{ title: "Look", rows: look }, { title: "Tone", rows: tone }];
    if (shooting.length) groups.push({ title: "Shooting", rows: shooting });
    return groups;
  }
  function settingsText(sim) {
    const r = recipeOf(sim);
    const lines = [sim.name || "Sim"];
    for (const g of detailsGroups(r)) for (const row of g.rows) {
      const v = row.scale ? (row.scale.value == null ? "?" : signed(row.scale.value).replace(MINUS, "-")) : (row.text == null ? "?" : String(row.text).replace(new RegExp(MINUS, "g"), "-"));
      lines.push(row.label + ": " + v);
    }
    const u = sourceUrl(sim);
    if (u) lines.push(u);
    return lines.join("\n");
  }

  // ------------------------------------------------------------------
  // The view
  // ------------------------------------------------------------------
  const view = {
    el: null, id: null, sim: null, photo: 0, ctrl: null, active: false, unsubs: [],
    parts: {},
  };

  // Open by default from 1100px up, where the right column would otherwise sit half empty (review P2-7);
  // a choice the person made (open or closed) is remembered and wins.
  function readDetailsOpen() {
    let v = null;
    try { v = localStorage.getItem(DETAILS_KEY); } catch (_) { v = null; }
    if (v === "1") return true;
    if (v === "0") return false;
    return !!(window.matchMedia && matchMedia("(min-width: 1100px)").matches);
  }
  function writeDetailsOpen(v) { try { localStorage.setItem(DETAILS_KEY, v ? "1" : "0"); } catch (_) {} }

  function idFrom(params) {
    if (params) {
      if (typeof params === "string") return params;
      if (params.id) return params.id;
      if (params[1]) return params[1];
      if (params[0] && !String(params[0]).startsWith("#")) return params[0];
    }
    const cur = (F().route && F().route.current && F().route.current()) || location.hash;
    const m = /#?\/?sim\/([^?]+)/.exec(typeof cur === "string" ? cur : (cur && (cur.hash || cur.path)) || location.hash);
    return m ? decodeURIComponent(m[1]) : null;
  }

  function render(el, params) {
    const id = idFrom(params);
    view.el = el;
    view.active = true;
    if (!id) { renderError(new LoadError("notFound", "")); return; }
    if (view.id === id && view.sim && el.querySelector(".sim-page")) { refreshActions(); return; }
    view.id = id; view.sim = null; view.photo = 0;
    if (view.ctrl) view.ctrl.abort();
    view.ctrl = new AbortController();
    const zoomFrom = takeOrigin();
    renderLoading(zoomFrom);
    const ctrl = view.ctrl;
    loadSim(id, ctrl.signal).then((sim) => {
      if (ctrl.signal.aborted || view.id !== id) return;
      view.sim = sim;
      renderSim(sim, null);
    }).catch((e) => {
      if (e.name === "AbortError" || view.id !== id) return;
      renderError(e);
    });
  }

  function header() {
    const backBtn = h("button", { type: "button", class: "sim-back", onclick: back }, icon("chevronLeft"), h("span", { text: "Back" }));
    const right = h("div", { class: "sim-header-end", style: "display:flex;align-items:center;gap:4px" });
    view.parts.headerEnd = right;
    return h("header", { class: "sim-header" }, backBtn, right);
  }

  function renderLoading(zoomFrom) {
    const el = view.el;
    el.replaceChildren();
    const stage = h("div", { class: "sim-stage is-loading" });
    // The feed's View Transition morphs its tile into whatever carries "sim-hero" after navigation.
    stage.style.viewTransitionName = "sim-hero";
    setTimeout(() => { stage.style.viewTransitionName = ""; }, 700);
    if (zoomFrom && zoomFrom.color) stage.style.setProperty("--ph", zoomFrom.color);
    if (zoomFrom && zoomFrom.src) {
      const im = h("img", { class: "sim-photo is-shown", src: zoomFrom.src, alt: "" });
      stage.appendChild(im);
    }
    const page = h("article", { class: "sim-page", "aria-busy": "true", "aria-label": "Loading sim" },
      header(),
      h("div", { class: "sim-body" },
        h("div", { class: "sim-gallery" }, stage,
          h("div", { class: "sim-rebate" }),
          h("div", { class: "sim-thumbs" }, ...Array.from({ length: 6 }, () => h("span", { class: "sim-thumb is-skeleton" })))),
        h("div", { class: "sim-aside" },
          h("div", { class: "sim-bar w70 tall" }),
          h("div", { class: "sim-bar w90" }), h("div", { class: "sim-bar w50" }),
          h("div", { class: "sim-bar w40" }),
          h("div", { class: "sim-actions" }, h("span", { class: "sim-bar is-btn" }), h("span", { class: "sim-bar is-btn short" })))));
    el.appendChild(page);
    if (zoomFrom && zoomFrom.animate) { view.zoomAt = performance.now(); zoomIn(stage, zoomFrom); }
  }

  function renderError(e) {
    const el = view.el;
    el.replaceChildren();
    let title = "This sim couldn't be opened.";
    let detail = "Check that FujiLit is running, then try again.";
    if (e && e.kind === "offline") { title = "FujiLit's service isn't running."; detail = "Close FujiLit and open it again."; }
    if (e && e.kind === "notFound") { title = "This sim isn't in the catalog any more."; detail = "It may have been renamed. Search for it, or keep browsing."; }
    const retry = h("button", { type: "button", class: "btn btn-lg", onclick: () => { const id = view.id; view.id = null; render(el, { id }); } }, "Try again");
    const browse = h("button", { type: "button", class: "btn btn-lg btn-plain", onclick: () => go("#/browse") }, "Browse Sims");
    el.appendChild(h("article", { class: "sim-page" }, header(),
      h("div", { class: "sim-error", role: "alert" },
        h("h1", { class: "sim-error-title", text: title }),
        detail ? h("p", { class: "sim-error-detail", text: detail }) : null,
        h("div", { class: "sim-error-actions" }, e && e.kind === "notFound" ? null : retry, browse))));
  }

  // ---- gallery
  function buildGallery(sim) {
    const imgs = (sim.images || []).filter((i) => i && (i.src || i.thumb)).slice(0, 12);
    const fs = recipeOf(sim).filmSim;
    const stage = h("div", { class: "sim-stage", tabindex: imgs.length > 1 ? "0" : null, "aria-roledescription": imgs.length > 1 ? "carousel" : null, "aria-label": imgs.length ? `${sim.name} photos` : null });
    const counter = h("span", { class: "sim-rebate-count", "aria-live": "polite" });
    const rebate = h("div", { class: "sim-rebate" }, stockTab(fs), h("span", { class: "sim-rebate-name", text: (fs || "").toUpperCase() }), counter);
    const thumbs = h("div", { class: "sim-thumbs", role: imgs.length > 1 ? "tablist" : null, "aria-label": "Choose a photo" });
    const dots = h("div", { class: "sim-dots", "aria-hidden": "true" });
    view.parts.gallery = { stage, counter, thumbs, dots, imgs, layers: [] };

    if (!imgs.length) {
      stage.classList.add("is-empty");
      stage.appendChild(noPhotoTile(fs, sim.name));
      counter.textContent = "";
      const empty = h("p", { class: "sim-nophoto-copy" }, icon("image", 18), h("span", { text: "No sample photos for this sim yet." }));
      return h("div", { class: "sim-gallery" }, stage, rebate, empty);
    }

    imgs.forEach((im, i) => {
      const layer = h("div", { class: "sim-layer" });
      if (im.color) layer.style.setProperty("--ph", im.color);
      const iw = im.width || im.w, ih = im.height || im.h;
      layer.style.setProperty("--arn", iw && ih ? String(iw / ih) : "1.5");
      view.parts.gallery.layers.push(layer);
      stage.appendChild(layer);
      if (imgs.length > 1) {
        const tb = h("button", { type: "button", class: "sim-thumb", role: "tab", "aria-label": `Photo ${i + 1} of ${imgs.length}`, onclick: () => showPhoto(i, true) });
        if (im.color) tb.style.setProperty("--ph", im.color);
        const ti = h("img", { src: imgUrl(im.thumb || im.src, 144), alt: "", loading: "lazy", decoding: "async", draggable: "false" });
        ti.addEventListener("error", () => { ti.remove(); tb.classList.add("is-broken"); });
        tb.appendChild(ti);
        thumbs.appendChild(tb);
        dots.appendChild(h("span", { class: "sim-dot" }));
      }
    });

    if (imgs.length > 1) {
      const prev = h("button", { type: "button", class: "sim-stage-nav prev", "aria-label": "Previous photo", onclick: () => showPhoto(view.photo - 1, true) }, icon("chevronLeft", 20));
      const next = h("button", { type: "button", class: "sim-stage-nav next", "aria-label": "Next photo", onclick: () => showPhoto(view.photo + 1, true) }, icon("chevronRight", 20));
      stage.append(prev, next);
      // swipe
      let sx = null, sy = null;
      stage.addEventListener("pointerdown", (e) => { if (e.pointerType !== "mouse") { sx = e.clientX; sy = e.clientY; } });
      stage.addEventListener("pointerup", (e) => {
        if (sx === null) return;
        const dx = e.clientX - sx, dy = e.clientY - sy; sx = null;
        if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) showPhoto(view.photo + (dx < 0 ? 1 : -1), true);
      });
      stage.addEventListener("pointercancel", () => { sx = null; });
    }
    const thumbRow = imgs.length > 1 ? h("div", { class: "sim-thumbrow" }, thumbs, thumbScroller(thumbs)) : null;
    return h("div", { class: "sim-gallery" }, stage, rebate, thumbRow, imgs.length > 1 ? dots : null);
  }
  function thumbScroller(thumbs) {
    const b = h("button", { type: "button", class: "sim-thumbs-more", "aria-label": "More photos", onclick: () => {
      const end = thumbs.scrollLeft + thumbs.clientWidth >= thumbs.scrollWidth - 2;
      thumbs.scrollTo({ left: end ? 0 : thumbs.scrollLeft + thumbs.clientWidth - 40, behavior: reducedMotion() ? "auto" : "smooth" });
    } }, icon("chevronRight"));
    const sync = () => { b.hidden = thumbs.scrollWidth <= thumbs.clientWidth + 2; };
    requestAnimationFrame(sync);
    if (window.ResizeObserver) new ResizeObserver(sync).observe(thumbs);
    return b;
  }
  function ensureLayerImage(i) {
    const g = view.parts.gallery; if (!g) return;
    const layer = g.layers[i]; if (!layer || layer.dataset.loaded) return;
    layer.dataset.loaded = "1";
    const im = g.imgs[i];
    const w = Math.min(1600, Math.round((g.stage.clientWidth || 800) * (window.devicePixelRatio || 1)));
    const img = h("img", { class: "sim-photo", alt: `${view.sim.name}, photo ${i + 1} of ${g.imgs.length}`, decoding: "async", draggable: "false" });
    img.addEventListener("load", () => img.classList.add("is-shown"));
    img.addEventListener("error", () => {
      img.remove();
      layer.appendChild(noPhotoTile(recipeOf(view.sim).filmSim, view.sim.name));
    });
    img.src = imgUrl(im.src || im.thumb, w);
    layer.appendChild(img);
  }
  function showPhoto(i, user) {
    const g = view.parts.gallery; if (!g || !g.imgs.length) return;
    const n = g.imgs.length;
    i = ((i % n) + n) % n;
    view.photo = i;
    g.layers.forEach((l, k) => l.classList.toggle("is-current", k === i));
    Array.from(g.thumbs.children).forEach((t, k) => { t.setAttribute("aria-selected", k === i ? "true" : "false"); t.tabIndex = k === i ? 0 : -1; });
    Array.from(g.dots.children).forEach((d, k) => d.classList.toggle("is-current", k === i));
    g.counter.textContent = n > 1 ? `${i + 1} OF ${n}` : "";
    ensureLayerImage(i);
    ensureLayerImage((i + 1) % n);
    if (user) {
      const t = g.thumbs.children[i];
      if (t && t.scrollIntoView) t.scrollIntoView({ block: "nearest", inline: "nearest", behavior: reducedMotion() ? "auto" : "smooth" });
    }
  }

  // ---- right column
  function buildAside(sim, details) {
    const r = recipeOf(sim);
    const missing = missingSettings(r, sim);
    view.parts.missing = missing;
    const look = lookLine(sim);
    const fs = r.filmSim;
    const fit = view.parts.fit || fitOf(sim);
    view.parts.fit = fit;
    const hasFilm = fit.kind !== "noFilm";
    view.parts.noFilm = !hasFilm;
    const cam = camName();
    const url = sourceUrl(sim);
    const author = sim.author || (sim.sources && sim.sources[0] && sim.sources[0].author) || "Ritchie Roesch";
    const site = sim.source || (sim.sources && sim.sources[0] && sim.sources[0].name) || "Fuji X Weekly";

    const title = h("h1", { class: "sim-name", id: "sim-name", text: sim.name || "Untitled sim" });
    const stockRow = h("div", { class: "sim-stockrow" + (hasFilm ? "" : " is-unavailable") }, stockTab(fs), h("span", { class: "sim-filmsim", text: (fs || "Unknown").toUpperCase() }));
    // Say what loading will do on this body, not what sensor the sim was written for (review P1-1).
    // The fit line is the shell's fit(sim).line; the lists under it name what that means (review P1-1).
    let badge = null;
    let fitList = null;
    const check = () => h("span", { class: "sim-works-check" }, icon("check", 14));
    if (fit.kind === "noFilm") badge = h("p", { class: "sim-older sim-nofilm", text: `Your ${cam} doesn't have ${fs}, so this sim can't go on it.` });
    else if (fit.kind === "byHand") badge = h("p", { class: "sim-byhand-line" },
      h("strong", { text: fit.line || `Your ${cam} can't load sims over USB.` }),
      h("span", { text: " Copy the settings, then tick them off in Recipe details as you set them." }));
    else if ((fit.kind === "partly" || fit.kind === "loads") && fit.line) {
      badge = h("p", { class: "sim-works" + (fit.kind === "partly" ? " is-partly" : "") }, check(), h("span", { text: fit.line }));
      if (fit.fields.length || fit.missing.length) {
        fitList = h("div", { class: "sim-fitlist" },
          fit.fields.length ? h("p", null, h("span", { class: "sim-tag", text: "Set on camera" }), h("span", { text: " " + fit.fields.join(", ") })) : null,
          fit.missing.length ? h("p", null, h("span", { class: "sim-fitlist-head", text: `Left out, your ${cam} doesn't have ${fit.missing.length === 1 ? "it" : "them"}: ` }), h("span", { text: fit.missing.join(", ") })) : null);
      }
    }
    // "unknown": no body yet, or the codec hasn't answered. Claim nothing (review P2-9).
    const caveatText = fit.kind === "noFilm" ? null : lookCaveat(sim);
    const caveat = caveatText ? h("p", { class: "sim-older", text: caveatText }) : null;
    const tag = missing.length ? h("span", { class: "sim-tag", text: "Some settings missing" }) : null;

    const actions = h("div", { class: "sim-actions" });
    const bagState = h("div", { class: "sim-bagstate", "aria-live": "polite" });
    const reason = h("p", { class: "sim-reason" });
    view.parts.actions = actions; view.parts.bagState = bagState; view.parts.reason = reason;

    const credit = h("p", { class: "sim-credit" },
      h("span", { class: "sim-credit-text", text: `Recipe by ${author} \u00b7 ${site}` }),
      url ? h("a", { class: "sim-original", href: url, target: "_blank", rel: "noopener noreferrer", onclick: (e) => { e.preventDefault(); openOriginal(); } },
        h("span", { text: "View original" }), icon("external", 14)) : null);

    // Recipe details sit in this column under the actions (P2-10), so the wide layout has no empty half.
    return h("div", { class: "sim-aside" },
      title,
      look ? h("p", { class: "sim-look", text: look }) : null,
      stockRow,
      badge || tag ? h("div", { class: "sim-fit" + (fit.kind === "byHand" ? " is-byhand" : "") }, badge, tag) : null,
      fitList,
      caveat,
      actions, reason, bagState,
      credit,
      details || null);
  }

  function refreshActions() {
    const sim = view.sim; const p = view.parts;
    if (!sim || !p.actions) return;
    const bag = F().bag;
    const items = bag && bag.items ? safe(() => bag.items(), []) : [];
    const inBag = items.find((it) => (it.simId || it.id || (it.sim && it.sim.id)) === sim.id);
    const missing = p.missing || [];
    const noFilm = !!p.noFilm;
    const byHand = !!(p.fit && p.fit.kind === "byHand");
    const canAdd = !missing.length && !noFilm && !byHand && !!(bag && bag.add);

    // On a body with no USB slots the bag is a dead end, so the primary action is Copy settings.
    // Once the sim is in the bag the main button takes the next step (review round 3, P2-1): "Review and load"
    // opens the review sheet (never writes; its own red button does), or the bag when a load can't start now.
    const primary = () => byHand
      ? h("button", { type: "button", class: "btn btn-lg btn-accent sim-add sim-copy-primary", onclick: () => copySettings(sim) },
        icon("copy", 18), h("span", { text: "Copy settings" }))
      : inBag
        ? h("button", { type: "button", class: "btn btn-lg btn-accent sim-add sim-review", onclick: reviewAndLoad }, h("span", { text: "Review and load" }))
        : h("button", {
          type: "button", class: "btn btn-lg btn-accent sim-add", disabled: !canAdd,
          "aria-keyshortcuts": "A", "aria-describedby": missing.length || noFilm ? "sim-reason" : null, onclick: (e) => addToBag(e.currentTarget),
        }, icon("plus", 18), h("span", { text: "Add to Camera" }));
    const addBtn = primary();
    // The heart is the one way to keep a sim (review P1-3): it lands in My Sims, under Favorites.
    const favOn = favApi() ? isFav(sim) : false;
    const heartBtn = favApi() ? heartButton("btn btn-lg fl-heart fl-heart--sim", favOn, 18, true) : null;
    const ae = document.activeElement;
    const refocus = ae && ae.classList && ae.classList.contains("fl-heart") ? (ae.classList.contains("fl-heart--head") ? "head" : "sim") : null;
    p.actions.replaceChildren(addBtn, ...(heartBtn ? [heartBtn] : []));
    if (refocus === "sim" && heartBtn) heartBtn.focus({ preventScroll: true });
    view.parts.addBtn = addBtn;

    // phone header: Back and the heart only (P2-11)
    if (p.headerEnd) {
      const hh = favApi() ? heartButton("fl-heart fl-heart--head", favOn, 20) : null;
      p.headerEnd.replaceChildren(...(hh ? [hh] : []));
      if (refocus === "head" && hh) hh.focus({ preventScroll: true });
    }
    view.favPop = false;
    // Phone: the same primary in the pinned bar; the slot line prints once, under the look (P2-1).
    if (p.pinned) p.pinned.replaceChildren(primary());

    p.reason.id = "sim-reason";
    p.reason.textContent = byHand
      ? "Keep it in Favorites with the heart to find it again."
      : noFilm
      ? "You can still keep it with the heart."
      : missing.length
        ? `Add to Camera needs every setting. ${missing.length} ${missing.length === 1 ? "is" : "are"} missing; you can still keep it with the heart.`
        : (!bag || !bag.add ? "The Camera bag isn't available yet." : "");
    p.reason.hidden = !p.reason.textContent;

    if (inBag) {
      const slot = inBag.slot;
      p.bagState.replaceChildren(
        h("span", { class: "sim-bagstate-text" }, h("span", { text: "In Camera bag, " }), h("strong", { text: slot ? `Slot ${slot}` : "no slot yet" }), slot ? h("span", { class: "sim-slotcode", text: `C${slot}` }) : null),
        h("button", { type: "button", class: "btn btn-plain sim-link", onclick: openBag }, "Change"),
        h("button", { type: "button", class: "btn btn-plain btn-danger sim-link", onclick: () => { safe(() => bag.remove(sim.id)); toast("Removed from Camera bag"); refreshActions(); } }, "Remove"));
      p.bagState.hidden = false;
    } else {
      p.bagState.replaceChildren();
      p.bagState.hidden = true;
    }
  }
  function safe(fn, fallback) { try { return fn(); } catch (_) { return fallback; } }

  /** "Review and load": the review sheet when a load can start now, else the bag, which says why it can't. */
  function reviewAndLoad() {
    const f = F();
    const can = typeof f.canLoad === "function" ? safe(() => f.canLoad(), null) : null;
    if (can && can.ok && typeof f.loadBag === "function") { safe(() => f.loadBag()); return; }
    openBag();
  }

  function addToBag(fromEl) {
    const sim = view.sim; const bag = F().bag;
    if (!sim || !bag || !bag.add) return;
    if ((view.parts.missing || []).length || view.parts.noFilm) return;
    if (view.parts.fit && view.parts.fit.kind === "byHand") {
      toast(`Your ${camName()} can't load sims over USB. Copy the settings and set them by hand.`);
      return;
    }
    const items = safe(() => bag.items(), []);
    if (items.some((it) => (it.simId || it.id || (it.sim && it.sim.id)) === sim.id)) return; // idempotent
    if (items.length >= slotCount()) { toast("Your Camera bag is full. Remove a sim to add another."); return; }
    const g = view.parts.gallery;
    const im = g && g.imgs[view.photo];
    const from = fromEl || (g && g.stage);
    let ok;
    try {
      // The shell's addToBag adds and shows "Added to Camera bag" with Undo.
      if (typeof F().addToBag === "function") ok = F().addToBag(sim);
      else { ok = bag.add(sim); if (ok) toast("Added to Camera bag"); }
    } catch (err) { toast(friendly(err, "add it to the Camera bag")); return; }
    if (!ok) return;
    flyToBag(from, im ? imgUrl(im.thumb || im.src, 96) : null);
    refreshActions();
  }

  // ---- Favorites (FujiLit.favorites, owned by views/favorites.js; optional)
  function favApi() {
    const f = F().favorites;
    return f && typeof f.has === "function" && (typeof f.toggle === "function" || typeof f.add === "function") ? f : null;
  }
  function isFav(sim) {
    if (view.favBusy) return view.favWant;
    const fv = favApi(); if (!fv || !sim) return false;
    const url = sourceUrl(sim);
    return !!(safe(() => fv.has(sim.id), false) || (url && safe(() => fv.has(url), false)));
  }
  function heartButton(cls, on, size, withText) {
    const label = on ? "Remove from Favorites" : "Add to Favorites";
    const b = h("button", {
      type: "button", class: cls + (withText ? " has-text" : "") + (view.favPop && on ? " is-pop" : "") + (view.favBusy ? " is-busy" : ""),
      "aria-pressed": on ? "true" : "false", "aria-label": withText ? null : label, title: label + " (F)", "aria-keyshortcuts": "F",
      onclick: toggleFav,
    }, icon("heart", size), withText ? h("span", { text: on ? "In Favorites" : "Favorite" }) : null);
    // filled even before heart.css loads
    if (on) { const path = b.querySelector("path"); if (path) path.setAttribute("fill", "currentColor"); }
    return b;
  }
  async function toggleFav() {
    const sim = view.sim; const fv = favApi();
    if (!sim || !fv || view.favBusy) return;
    const was = isFav(sim);
    view.favBusy = true; view.favWant = !was; view.favPop = !was;
    refreshActions();
    try {
      if (was) {
        // remove() shows "Removed from Favorites" with Undo itself
        if (typeof fv.remove === "function") await fv.remove(sim.id && fv.has(sim.id) ? sim.id : sim);
        else await fv.toggle(sim);
      } else if (typeof fv.add === "function") {
        // The store shows "Added to Favorites" with Undo (one wording everywhere, review P1-2).
        await fv.add(sim);
      } else {
        await fv.toggle(sim);
      }
    } catch (err) {
      // the store reports its own failure in the HUD
    } finally {
      view.favBusy = false;
      if (view.sim === sim) refreshActions();
    }
  }

  function openOriginal() {
    const url = view.sim && sourceUrl(view.sim);
    if (!url || !/^https?:\/\//i.test(url)) return;
    const wv = window.chrome && window.chrome.webview;
    if (wv && wv.postMessage) { wv.postMessage({ type: "openExternal", url }); return; }
    window.open(url, "_blank", "noopener,noreferrer");
  }

  // ---- details
  function buildDetails(sim) {
    const r = recipeOf(sim);
    // With no USB slots, the details are the by-hand checklist: always open, each row can be ticked off.
    const byHand = !!(view.parts.fit && view.parts.fit.kind === "byHand");
    const open = byHand || readDetailsOpen();
    const panel = h("div", { class: "sim-details-panel" + (byHand ? " is-checklist" : ""), id: "sim-details-panel", hidden: !open });
    const toggle = h("button", { type: "button", class: "sim-disclosure", "aria-expanded": open ? "true" : "false", "aria-controls": "sim-details-panel" },
      h("span", { class: "sim-disclosure-chev" }, icon("chevronDown", 16)), h("span", { text: byHand ? "Recipe details to set by hand" : "Recipe details" }));
    toggle.addEventListener("click", () => {
      const now = toggle.getAttribute("aria-expanded") !== "true";
      toggle.setAttribute("aria-expanded", now ? "true" : "false");
      panel.hidden = !now;
      if (!byHand) writeDetailsOpen(now);
    });
    if (byHand) {
      panel.appendChild(h("p", { class: "sim-checklist-hint", text: `On your ${camName()}, open IMAGE QUALITY SETTING and set each one. Tick them off here as you go.` }));
    }
    const missing = view.parts.missing || [];
    if (missing.length) {
      const list = missing.join(", ");
      panel.appendChild(h("p", { class: "sim-missing" }, h("span", { class: "sim-tag", text: "Some settings missing" }),
        h("span", { text: `FujiLit couldn't read ${missing.length} setting${missing.length === 1 ? "" : "s"} for this sim: ${list}. Check ${missing.length === 1 ? "it" : "them"} in the original.` })));
    }
    for (const g of detailsGroups(r)) {
      const list = h("dl", { class: "sim-group" });
      for (const row of g.rows) {
        const dt = h("dt", { class: row.sub ? "is-sub" : null, text: row.label });
        let dd;
        if (row.key && notOnCamera(sim, row.key)) dd = h("dd", { class: "sim-value is-unknown", text: "Not on older cameras" });
        else if (row.scale) dd = h("dd", null, scale(Object.assign({ label: row.label }, row.scale)));
        else dd = h("dd", { class: row.text == null ? "sim-value is-unknown" : "sim-value", text: row.text == null ? "Not read yet" : String(row.text) });
        const settable = byHand && !(row.key && notOnCamera(sim, row.key)) && (row.scale ? row.scale.value != null : row.text != null);
        if (settable) {
          const tick = h("input", { type: "checkbox", class: "sim-tick", "aria-label": `${row.label} is set` });
          tick.addEventListener("change", () => tick.closest(".sim-row").classList.toggle("is-done", tick.checked));
          dt.prepend(tick);
        }
        list.appendChild(h("div", { class: "sim-row" + (row.sub ? " is-sub" : "") + (byHand ? " has-tick" : "") }, dt, dd));
      }
      panel.appendChild(h("section", { class: "sim-groupwrap", "aria-label": g.title }, h("h3", { class: "sim-group-title", text: g.title }), list));
    }
    if (!byHand) {
      const copy = h("button", { type: "button", class: "btn btn-plain sim-copy", onclick: () => copySettings(sim) },
        icon("copy", 16), h("span", { text: "Copy settings" }));
      panel.appendChild(copy);
    }
    return h("section", { class: "sim-details" }, toggle, panel);
  }

  // ---- more like this
  function buildMore(sim) {
    const host = h("div", { class: "sim-more-feed" });
    const sec = h("section", { class: "sim-more", "aria-labelledby": "sim-more-title" },
      h("h2", { class: "sim-more-title", id: "sim-more-title", text: "More like this" }), host);
    const feed = (F().components || {}).feed;
    // U4: FujiLit.components.feed({ source, mode, key }) -> { el, destroy(), ... }
    const opts = {
      source: SIMILAR_SOURCE(sim.id), mode: "photo", key: "sim-more:" + sim.id,
      // Hide the whole section when there is nothing similar, rather than an empty end line.
      onPage: (res, info) => { if (info && info.first) sec.hidden = !(res && res.items && res.items.length); },
    };
    let mounted = false;
    if (view.feed && view.feed.destroy) safe(() => view.feed.destroy());
    view.feed = null;
    try {
      if (typeof feed === "function") {
        const r = feed(opts);
        const node = r && (r.el instanceof Node ? r.el : r instanceof Node ? r : null);
        if (node) { host.appendChild(node); view.feed = r; mounted = true; }
      }
    } catch (_) { mounted = false; }
    if (!mounted) plainMore(host, sim, sec);
    return sec;
  }
  async function plainMore(host, sim, sec) {
    // Plain stand-in for U4's feed: a fixed grid of similar photos.
    let items = [];
    try {
      if (isDemo()) {
        const res = await fetch("mock/feed.json", { cache: "no-store" });
        if (res.ok) { const j = await res.json(); items = (j.items || j || []).filter((it) => it.simId !== sim.id); }
      } else {
        const res = await fetch("/api/feed?filter=" + encodeURIComponent(SIMILAR_FILTER(sim.id)));
        if (res.ok) items = ((await res.json()).items || []).filter((it) => it.simId !== sim.id);
      }
    } catch (_) { items = []; }
    if (!items.length) { sec.hidden = true; return; }
    const grid = h("div", { class: "sim-more-grid" });
    for (const it of items.slice(0, 12)) {
      const a = h("a", { class: "sim-more-tile", href: "#/sim/" + encodeURIComponent(it.simId), "data-sim-id": it.simId, "aria-label": it.name || "Sim" });
      if (it.color) a.style.setProperty("--ph", it.color);
      if (it.w && it.h) a.style.setProperty("--ar", `${it.w} / ${it.h}`);
      const im = h("img", { src: imgUrl(it.thumb || it.photo, 480), alt: "", loading: "lazy", decoding: "async", draggable: "false" });
      im.addEventListener("error", () => im.remove());
      a.append(im, h("span", { class: "sim-more-name", text: it.name || "" }));
      grid.appendChild(a);
    }
    host.appendChild(grid);
  }

  function renderSim(sim) {
    const el = view.el;
    view.parts = {};
    camSig = cameraSig();
    view.parts.fit = fitOf(sim);
    const gallery = buildGallery(sim);
    view.parts.missing = missingSettings(recipeOf(sim), sim);
    const details = buildDetails(sim);
    const aside = buildAside(sim, details);
    const pinned = h("div", { class: "sim-pinned" });
    view.parts.pinned = pinned;
    const page = h("article", { class: "sim-page", "aria-labelledby": "sim-name" },
      header(),
      h("div", { class: "sim-body" },
        h("div", { class: "sim-main" }, gallery),
        aside),
      buildMore(sim),
      pinned);
    // keep header ref (header() sets parts.headerEnd)
    // If the zoom from the tile is still running on the loading stage, continue it from where it is.
    const prevStage = el.querySelector(".sim-stage");
    const zooming = view.zoomAt && performance.now() - view.zoomAt < 280;
    const prevRect = zooming && prevStage ? prevStage.getBoundingClientRect() : null;
    el.replaceChildren(page);
    refreshActions();
    showPhoto(0, false);
    if (prevRect) zoomIn(gallery.querySelector(".sim-stage"), { rect: prevRect }, 280 - (performance.now() - view.zoomAt));
    view.zoomAt = 0;
    const pageTitle = sim.name ? sim.name + " \u2013 FujiLit" : "FujiLit";
    try { document.title = pageTitle; } catch (_) {}
  }

  // ------------------------------------------------------------------
  // Keyboard (§6.4): A add, F favorite (the heart; S does the same for old habits), B bag, O original, Left/Right photo
  // ------------------------------------------------------------------
  function typing(t) {
    if (!t) return false;
    const tag = t.tagName;
    return t.isContentEditable || tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
  }
  function overlayOpen() {
    for (const d of document.querySelectorAll('[role="dialog"][aria-modal="true"], dialog[open]')) {
      if (d.getClientRects().length && getComputedStyle(d).visibility !== "hidden") return true;
    }
    return false;
  }
  function onKey(e) {
    if (!view.active || !view.sim || !view.el || !view.el.isConnected) return;
    if (!view.el.getClientRects().length || view.el.closest('[inert], [data-active="false"]')) return; // mounted but hidden
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || typing(e.target) || overlayOpen()) return;
    const k = e.key;
    if (k === "a" || k === "A") { e.preventDefault(); addToBag(view.parts.addBtn); }
    else if ((k === "f" || k === "F" || k === "s" || k === "S") && favApi()) { e.preventDefault(); toggleFav(); }
    else if (k === "b" || k === "B") { e.preventDefault(); openBag(); }
    else if (k === "o" || k === "O") { e.preventDefault(); openOriginal(); }
    else if (k === "ArrowLeft" || k === "ArrowRight") {
      // Don't steal arrows from a focused control that uses them (except our gallery parts).
      const t = e.target;
      if (t && t !== document.body && t.closest && !t.closest(".sim-gallery") && t.closest(".sim-more, .sim-details")) return;
      if (!view.parts.gallery || view.parts.gallery.imgs.length < 2) return;
      e.preventDefault();
      showPhoto(view.photo + (k === "ArrowRight" ? 1 : -1), true);
    }
  }
  document.addEventListener("keydown", onKey);

  // ------------------------------------------------------------------
  // Registration
  // ------------------------------------------------------------------
  const definition = {
    render(el, params) { el.classList.add("sim-view"); render(el, params); },
    show() { view.active = true; if (view.sim) refreshActions(); },
    hide() { view.active = false; },
  };

  // A different body plugged in: the "Works on your …" line and film availability follow it.
  let camSig = null;
  function cameraSig() {
    const c = camNow();
    const caps = c.capabilities && c.capabilities.filmSims;
    const codec = F().state && F().state.codec;
    const w = codec && codec.writable ? Object.keys(codec.writable).filter((k) => (codec.writable[k] || []).length).length : 0;
    const fit = typeof F().fit === "function" && view.sim ? JSON.stringify(safe(() => F().fit(view.sim), null)) : "";
    return [camName(), slotCount(), c.support, c.state, c.generation, c.known, w, codec && codec.model, JSON.stringify(caps || null), fit].join("|");
  }
  function onCameraChange() {
    const sig = cameraSig();
    if (sig === camSig) return;
    camSig = sig;
    if (view.sim && view.el && view.el.querySelector(".sim-aside")) renderSim(view.sim);
  }

  let subscribed = false;
  function subscribe() {
    if (subscribed) return;
    const f = F();
    const again = () => { if (view.active && view.sim) refreshActions(); };
    try { if (f.bag && f.bag.on) { f.bag.on(again); subscribed = true; } } catch (_) {}
    // Favorites may register after this file runs, so listen on the shell's event bus.
    try { if (typeof f.on === "function") { f.on("favorites", again); f.on("camera", onCameraChange); f.on("codec", onCameraChange); f.on("model", onCameraChange); f.on("fit", onCameraChange); } } catch (_) {}
  }

  let registered = false;
  function register() {
    if (registered) return true;
    const f = window.FujiLit;
    if (!f || typeof f.registerView !== "function") return false;
    f.registerView("#/sim/:id", definition);
    registered = true;
    if (f.components) f.components.simPage = definition;
    subscribe();
    return true;
  }
  if (!register()) {
    // The shell may finish its bridge after this file runs; wait for it (up to 15 s).
    let tries = 0;
    const iv = setInterval(() => { if (register() || ++tries > 150) clearInterval(iv); }, 100);
  }
  // Exposed for the shell (and for testing): mount the sim page into any element.
  window.FujiLitSimView = { definition, register, render: (el, id) => definition.render(el, { id }) };
})();
