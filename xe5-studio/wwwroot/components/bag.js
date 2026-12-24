/* FujiLit — Camera bag (U6). Flow B: add rules, the bag drawer / phone screen, drag and keyboard
   reordering, the slot picker. The load itself lives in components/load.js.
   Plain JS. All dynamic text goes through textContent. Uses window.FujiLit (bag, api, state, toast, route,
   stock, on/emit) when present and degrades to local fallbacks when a piece is missing. */
(function () {
  "use strict";

  const FL = window.FujiLit || (window.FujiLit = {});
  FL.components = FL.components || {};

  const MAX = 7;
  const MINUS = "−";
  const SVGNS = "http://www.w3.org/2000/svg";

  // ------------------------------------------------------------------
  // DOM helpers (own copies so the component works without the bridge)
  // ------------------------------------------------------------------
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
  function s(tag, attrs, ...kids) {
    const el = document.createElementNS(SVGNS, tag);
    for (const [k, v] of Object.entries(attrs || {})) if (v !== null && v !== undefined) el.setAttribute(k, String(v));
    for (const kid of kids.flat()) if (kid) el.appendChild(kid);
    return el;
  }
  // Constant icon markup only, never data.
  const ICONS = {
    close: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M7 7l10 10M17 7 7 17" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
    bag: '<svg viewBox="0 0 24 24" width="48" height="48" aria-hidden="true"><path d="M5.5 8.5h13l-1 11.5h-11z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M9 8.5V7a3 3 0 0 1 6 0v1.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
    check: '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="m6 12.5 4 4 8-9" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    back: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="m15 5-7 7 7 7" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    plus: '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
  };
  function icon(name) {
    const t = document.createElement("template");
    t.innerHTML = ICONS[name];
    return t.content.firstChild;
  }
  function knurl() {
    // Fine diagonal hatch: the one texture, used on things you can grab (7.3/3).
    const lines = [];
    for (let i = -24; i < 12; i += 3) lines.push(`M${i} 24 L${i + 24} 0`);
    return s("svg", { viewBox: "0 0 10 24", width: 10, height: 24, "aria-hidden": "true", class: "fjb-knurl-art" },
      s("defs", null, s("clipPath", { id: "fjb-knurl-clip" }, s("rect", { x: 0, y: 0, width: 10, height: 24, rx: 2 }))),
      s("path", { d: lines.join(" "), stroke: "currentColor", "stroke-width": 1, fill: "none", "clip-path": "url(#fjb-knurl-clip)" }));
  }
  // replaceChildren() would print "null" for skipped parts.
  const fill = (el, ...nodes) => el.replaceChildren(...nodes.flat().filter((n) => n !== null && n !== undefined && n !== false));
  const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

  function toast(msg, opts) {
    try { if (typeof FL.toast === "function") return FL.toast(msg, opts); } catch (_) { /* HUD optional */ }
  }

  // ------------------------------------------------------------------
  // Stock tabs (7.3). Prefer the bridge's table; this copy is the fallback.
  // ------------------------------------------------------------------
  const STOCK = {
    "Provia/Standard": ["STD", "#1f5fae", "#d9dde2"], "Velvia/Vivid": ["V", "#7a1f6b", "#1d8f4e"],
    "Astia/Soft": ["S", "#b9677b", "#9fb7c9"], "Classic Chrome": ["CC", "#56666d", "#b89a6a"],
    "Reala Ace": ["RA", "#1f7f86", "#e3c36b"], "Pro Neg. Hi": ["NH", "#9b5a3c", "#3f5f73"],
    "Pro Neg. Std": ["NS", "#8f7a6b", "#55707d"], "Classic Neg.": ["NC", "#1f5c4f", "#d9722e"],
    "Nostalgic Neg.": ["NN", "#b87a1f", "#5f3f2c"], "Eterna/Cinema": ["E", "#3f5f66", "#a79b7f"],
    "Eterna Bleach Bypass": ["EB", "#6f7d7f", "#c6c0b0"], "Sepia": ["SP", "#8a623c", "#e0c79c"],
  };
  function lum(hex) {
    const c = hex.replace("#", "").match(/../g).map((x) => parseInt(x, 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  }
  function inkFor(main) { const L = lum(main); return (1.05) / (L + 0.05) >= (L + 0.05) / (lum("#0b0b0a") + 0.05) ? "#ffffff" : "#0b0b0a"; }
  function stock(filmSim) {
    if (!filmSim) return null;
    try {
      if (typeof FL.stock === "function") { const r = FL.stock(filmSim); if (r && r.main) return r; }
    } catch (_) { /* fall back */ }
    let row = STOCK[filmSim];
    if (!row) {
      const m = /^(Acros|Monochrome)(\+(Ye|R|G))?$/.exec(filmSim);
      if (!m) return null;
      const filter = { Ye: "#d8c24a", R: "#b8463c", G: "#4f8a50" }[m[3]];
      row = m[1] === "Acros" ? ["A", "#1c1c1c", filter || "#d0d0cc"] : ["M", "#3a3a3a", filter || "#bdbdb8"];
    }
    return { code: row[0], main: row[1], band: row[2], ink: inkFor(row[1]) };
  }
  // Film swatch for use beside a printed name (kit export): stock.tab() when loaded, else a plain colour chip. No letter code.
  function stockKit() { return (FL.components && FL.components.stock) || (window.FujiLitKit && window.FujiLitKit.stock) || null; }
  function stockTab(filmSim) {
    if (!filmSim) return null;
    const k = stockKit();
    if (k && typeof k.tab === "function") { try { const t = k.tab(filmSim); if (t) return t; } catch (_) { /* plain below */ } }
    const st = stock(filmSim);
    if (!st) return null;
    return h("span", { class: "fjb-stock", title: filmSim, "aria-hidden": "true", "--st-main": st.main, "--st-band": st.band, "--st-ink": st.ink });
  }
  // Film badge (7.3), compact 18px for bag rows: the shell's filmBadge, else stock.badge, else the short name as text.
  const BADGE_COMPACT = { height: "18px", minHeight: "18px", padding: "0 7px 0 4px", gap: "5px" };
  function filmBadge(filmSim) {
    if (!filmSim) return null;
    let b = null;
    try {
      if (typeof FL.filmBadge === "function") b = FL.filmBadge(filmSim, { compact: true });
      else { const k = stockKit(); if (k && typeof k.badge === "function") { b = k.badge(filmSim); Object.assign(b.style, BADGE_COMPACT); } }
    } catch (_) { b = null; }
    if (!b) { const st = stock(filmSim); b = h("span", { class: "fjb-slot-code", title: filmSim, text: (st && (st.label || st.name)) || filmSim }); }
    b.classList.add("fjb-bag-film");
    b.style.maxWidth = "50%"; // the sim name keeps at least half the line; a very long film name ellipsizes
    return b;
  }

  // ------------------------------------------------------------------
  // Photos: sized thumbs through /api/img, stock tile when there is none
  // ------------------------------------------------------------------
  function photoUrl(src, w) {
    if (!src) return null;
    if (/^(data:|blob:|\/|\.)/.test(src) && !/^\/\//.test(src)) return src;
    if (typeof FL.imgUrl === "function") { try { return FL.imgUrl(src, Math.round(w * (window.devicePixelRatio || 1))); } catch (_) { /* fall back */ } }
    return `/api/img?u=${encodeURIComponent(src)}&w=${Math.round(w * (window.devicePixelRatio || 1))}`;
  }
  function stockTile(filmSim, cls) {
    const st = stock(filmSim);
    // Colours only: a thumb this small can't carry the film name, so the row prints it as a badge instead.
    const el = h("span", { class: "fjb-ph-tile " + (cls || ""), "aria-hidden": "true" });
    if (st) { el.style.setProperty("--st-main", st.main); el.style.setProperty("--st-band", st.band); el.style.setProperty("--st-ink", st.ink); }
    if (filmSim) el.title = filmSim;
    return el;
  }
  function photo(src, filmSim, w, cls, color) {
    const box = h("span", { class: "fjb-ph " + (cls || "") });
    if (color) box.style.background = color;
    const url = photoUrl(src, w);
    if (!url) { box.append(stockTile(filmSim)); return box; }
    const img = h("img", { alt: "", loading: "lazy", decoding: "async", draggable: "false" });
    let triedRaw = false;
    img.addEventListener("error", () => {
      if (!triedRaw && src && url !== src && /^https?:/.test(src)) { triedRaw = true; img.src = src; return; }
      img.remove(); box.append(stockTile(filmSim));
      box.dispatchEvent(new CustomEvent("fjb-nophoto"));
    });
    img.addEventListener("load", () => box.classList.add("loaded"));
    img.src = url;
    box.append(img);
    return box;
  }

  // ------------------------------------------------------------------
  // Recipe fields
  // ------------------------------------------------------------------
  const RECIPE_FIELDS = ["filmSim", "monoWC", "monoMG", "grainRoughness", "grainSize", "colorChrome", "colorChromeFxBlue",
    "smoothSkin", "wbMode", "kelvin", "wbRed", "wbBlue", "dynamicRange", "dRangePriority", "highlight", "shadow",
    "color", "sharpness", "highIsoNR", "clarity"];
  function recipeOf(sim) {
    if (!sim) return null;
    // A bag item or sim that carries a `recipe` key (even null) means: that is the recipe. Don't read loose fields
    // like filmSim off it, or a thin recipe would skip fetching the full sim.
    if ("recipe" in sim && !(sim.recipe && typeof sim.recipe === "object")) return null;
    const src = (sim.recipe && typeof sim.recipe === "object") ? sim.recipe : (sim.settings && typeof sim.settings === "object") ? sim.settings : sim;
    const r = {};
    let any = false;
    for (const f of RECIPE_FIELDS) { r[f] = src[f] === undefined ? null : src[f]; if (r[f] != null) any = true; }
    return any ? r : null;
  }
  function thumbOf(sim) {
    if (!sim) return null;
    const im = Array.isArray(sim.images) && sim.images[0];
    return sim.thumb || sim.photo || (im && (im.thumb || im.src)) || sim.image || null;
  }
  function colorOf(sim) {
    const im = sim && Array.isArray(sim.images) && sim.images[0];
    return (sim && sim.color) || (im && im.color) || null;
  }

  // ------------------------------------------------------------------
  // Bag store: the bridge's FujiLit.bag, or a local fallback with the same API
  // ------------------------------------------------------------------
  const fallbackBag = (function () {
    const KEY = "fujilit.bag.v1";
    let list = [];
    const fns = new Set();
    try { list = JSON.parse(localStorage.getItem(KEY) || "[]") || []; } catch (_) { list = []; }
    const save = () => { try { localStorage.setItem(KEY, JSON.stringify(list)); } catch (_) { /* private mode */ } fns.forEach((f) => { try { f(); } catch (_) { /* listener */ } }); };
    const idOf = (sim) => sim && (sim.simId != null ? sim.simId : sim.id);
    return {
      items: () => list.slice(),
      add(sim, slot) {
        const id = idOf(sim);
        if (id == null || list.length >= MAX || list.some((x) => x.simId === id)) return false;
        list.push({ simId: id, slot: slot || null, sim });
        save(); return true;
      },
      remove(simId) { list = list.filter((x) => x.simId !== simId); save(); },
      move(simId, slot) {
        const it = list.find((x) => x.simId === simId);
        if (!it) return;
        const other = list.find((x) => x.slot === slot && x !== it);
        if (other) other.slot = it.slot;
        it.slot = slot; save();
      },
      clear() { list = []; save(); },
      on(fn) { fns.add(fn); return () => fns.delete(fn); },
    };
  })();
  function store() { return FL.bag && typeof FL.bag.items === "function" ? FL.bag : fallbackBag; }

  function norm(raw) {
    if (!raw) return null;
    const sim = raw.sim || raw;
    const simId = raw.simId != null ? raw.simId : (sim.simId != null ? sim.simId : sim.id);
    const recipe = recipeOf(sim) || recipeOf(raw);
    return {
      raw, sim, simId,
      slot: Number(raw.slot) || null,
      name: sim.name || raw.name || "Untitled sim",
      filmSim: sim.filmSim || (recipe && recipe.filmSim) || raw.filmSim || null,
      thumb: thumbOf(sim) || thumbOf(raw),
      color: colorOf(sim),
      recipe,
    };
  }
  function items() {
    let list = [];
    try { list = store().items() || []; } catch (_) { list = []; }
    return list.map(norm).filter((x) => x && x.simId != null).sort((a, b) => (a.slot || 99) - (b.slot || 99));
  }

  // ------------------------------------------------------------------
  // Camera and slots
  // ------------------------------------------------------------------
  const kit = { slotsCache: null, fetching: null, simCache: new Map(), readAt: null, fresh: false };
  function camera() {
    try { if (typeof FL.camera === "function") { const c = FL.camera(); if (c && typeof c === "object" && !(c instanceof Promise)) return c; } } catch (_) { /* bridge optional */ }
    return (FL.state && FL.state.camera) || null;
  }
  // How many custom slots the connected body has (4, 6 or 7) and what to call it. X-E5 and 7 when unknown.
  function slotCount() {
    let n = null;
    try { if (typeof FL.slotCount === "function") n = Number(FL.slotCount()); } catch (_) { n = null; }
    if (!(n >= 1 && n <= 7)) { const c = camera(); n = c && Number(c.slotCount); }
    return n >= 1 && n <= 7 ? n : MAX;
  }
  function cameraName() {
    try { if (typeof FL.cameraName === "function") { const s = FL.cameraName(); if (s && typeof s === "string") return s; } } catch (_) { /* bridge optional */ }
    const c = camera();
    return (c && (c.displayName || c.model)) || "X-E5";
  }
  function capacity() { return Math.min(MAX, slotCount()); }
  function connected() { const c = camera(); return !!(c && c.connected && (!c.state || c.state === "ready" || c.state === "busy")); }
  // Has any body connected yet? Before that, copy says "your camera" and no slot count is promised (review P2-9).
  function bodyKnown() { const c = camera(); return !!(c && (c.known || (c.connected && c.model))); }
  function yourCamera() { return bodyKnown() ? `your ${cameraName()}` : "your camera"; }
  // Can this body load at all? The shell's canLoad() when it has one; otherwise the camera's own state.
  // { ok, byHand }: byHand = connected, but the body has no custom slots over USB, so sims are set by hand.
  function loadGate() {
    const c = camera();
    let ext = null;
    try { if (typeof FL.canLoad === "function") ext = FL.canLoad(); } catch (_) { ext = null; }
    const connectLabel = `Connect ${yourCamera()} to load`;
    let takes = true;
    try { if (typeof FL.takesLoads === "function") takes = FL.takesLoads() !== false; } catch (_) { takes = true; }
    if (!takes || (c && c.connected && c.state === "unsupported") || (ext && typeof ext === "object" && ext.state === "unsupported")) {
      return { ok: false, byHand: true, label: (ext && ext.state === "unsupported" && ext.label) || `Your ${cameraName()} can't load sims`,
        reason: (ext && ext.state === "unsupported" && ext.reason) || `Your ${cameraName()} doesn't support custom slots over USB. Set sims on the camera by hand.` };
    }
    if (ext && typeof ext === "object") {
      // The shell's states: ready, absent, wrongMode, inUse, busy, service, noLoader (app.js canLoad()).
      // "busy" is the app's own slot read or a load: the camera is there, and the review reads it fresh anyway.
      if (ext.ok || (ext.state === "busy" && connected())) return { ok: connected(), byHand: false, label: connected() ? "Load onto camera" : connectLabel, reason: null };
      return { ok: false, byHand: false, label: ext.state === "absent" || !ext.label ? connectLabel : ext.label, reason: ext.reason || null };
    }
    if (ext === false) return { ok: false, byHand: false, label: connectLabel, reason: null };
    return { ok: connected(), byHand: false, label: connected() ? "Load onto camera" : connectLabel, reason: null };
  }
  function currentSlot() { const c = camera(); return (c && Number(c.currentSlot)) || null; }
  function slots() {
    const st = FL.state && FL.state.slots;
    if (Array.isArray(st) && st.length) return st;
    return kit.slotsCache;
  }
  function slotOf(n) { return (slots() || []).find((x) => Number(x.slot) === n) || null; }
  // ensureSlots(): what the bag rows show; any read will do. ensureSlots({ fresh: true }): the review sheet,
  // which must describe what is on the camera now, so it reads live and says when it couldn't.
  // Resolves to the slot list; kit.fresh tells whether it came from a live read just now.
  function ensureSlots(opts) {
    const fresh = !!(opts && opts.fresh);
    if (!fresh && slots()) return Promise.resolve(slots());
    if (!connected()) { kit.fresh = false; return Promise.resolve(slots() || null); }
    if (kit.fetching && (!fresh || kit.fetching.fresh)) return kit.fetching;
    const p = (async () => {
      const api = FL.api || {};
      let res = null, live = false;
      if (fresh) {
        try { if (typeof api.slots === "function") res = await api.slots(); else if (typeof api.get === "function") res = await api.get("/api/camera/slots"); live = !!(res && Array.isArray(res.slots)); } catch (_) { res = null; }
      } else {
        try { if (typeof FL.readSlots === "function") { const list = await FL.readSlots(); if (Array.isArray(list)) { res = { slots: list }; live = true; } } } catch (_) { res = null; }
        try { if (!(res && res.slots) && typeof api.get === "function") res = await api.get("/api/camera/slots?cached=true"); } catch (_) { res = null; }
        try { if (!(res && res.slots) && typeof api.slots === "function") { res = await api.slots(); live = !!(res && res.slots); } } catch (_) { res = null; }
      }
      if (res && Array.isArray(res.slots)) {
        kit.slotsCache = res.slots;
        kit.readAt = res.readAt || (live ? new Date().toISOString() : null);
        if (live && FL.state && Array.isArray(FL.state.slots)) FL.state.slots = res.slots;
      }
      kit.fresh = live;
      return live ? res.slots : slots();
    })().finally(() => { if (kit.fetching === p) kit.fetching = null; refresh(); });
    p.fresh = fresh;
    kit.fetching = p;
    refresh();
    return p;
  }
  function slotRecipe(n) { const sl = slotOf(n); return sl ? sl.recipe || null : null; }
  // A slot's face (review P1-4): the sim FujiLit loaded onto it (kept until the slot reads back a different name),
  // else the catalog sim it matches exactly (matchSimId, or the service's loadedSimId), else a close catalog sim.
  // Returns a sim-like { id, name, thumb, color, filmSim } or null; a sim still being fetched counts as null.
  function slotKit() { return (FL.components && FL.components.slot) || (window.FujiLitKit && window.FujiLitKit.slot) || null; }
  function fetchSim(id) {
    if (kit.simCache.has(id)) return kit.simCache.get(id);
    kit.simCache.set(id, null);
    const api = FL.api || {};
    if (typeof api.get === "function") {
      Promise.resolve(api.get(`/api/sims/${encodeURIComponent(id)}`)).then((sim) => { if (sim) { kit.simCache.set(id, sim); refresh(); } }).catch(() => { /* no photo */ });
    }
    return null;
  }
  function matchedSim(n) {
    const sl = slotOf(n);
    if (!sl) return null;
    const sk = slotKit();
    const face = sk && typeof sk.faceOf === "function" ? sk.faceOf(n, sl) : null;
    if (face && face.source === "loaded") return { id: face.simId, name: face.name, thumb: face.thumb || face.photo, color: face.color, filmSim: face.filmSim };
    const id = sl.matchSimId || sl.loadedSimId;
    if (id) { const sim = fetchSim(id); if (sim) return sim; }
    if (face) return { id: face.simId, name: face.name, thumb: face.thumb || face.photo, color: face.color, filmSim: face.filmSim };
    return null;
  }
  // After a load: remember which sim went onto the slot, so every slot tile can show its photo.
  function recordLoaded(n, it, name) {
    const sk = slotKit();
    if (!sk || !sk.loaded || !it) return;
    sk.loaded.set(n, { simId: it.simId, simName: it.name, name, thumb: it.thumb, color: it.color, filmSim: it.filmSim || (it.recipe && it.recipe.filmSim) });
  }
  function forgetLoaded(n) { const sk = slotKit(); if (sk && sk.loaded) sk.loaded.forget(n); }
  // After a write: the slot as the camera read it back. `uncertain` marks a slot that may be partly changed
  // (unplugged or failed mid-write): its settings are unknown until the next read.
  function setSlotsAfterWrite(n, name, recipe, uncertain) {
    if (uncertain) forgetLoaded(n);
    const list = (slots() || []).map((x) => Object.assign({}, x));
    const i = list.findIndex((x) => Number(x.slot) === n);
    const obj = Object.assign({}, i >= 0 ? list[i] : { slot: n }, uncertain
      ? { recipe: null, unknown: RECIPE_FIELDS.slice(), uncertain: true }
      : { name, recipe, unknown: [], uncertain: false });
    delete obj.matchSimId;
    if (i >= 0) list[i] = obj; else list.push(obj);
    list.sort((a, b) => a.slot - b.slot);
    if (FL.state && Array.isArray(FL.state.slots)) FL.state.slots = list;
    kit.slotsCache = list;
    try { if (typeof FL.emit === "function") FL.emit("slots", list); } catch (_) { /* optional */ }
  }

  // ------------------------------------------------------------------
  // Add rules (flow B): lowest slot not in the bag and not in use; at most 7
  // ------------------------------------------------------------------
  function nextSlot(excludeSimId) {
    const used = new Set(items().filter((i) => i.simId !== excludeSimId).map((i) => i.slot));
    const cur = currentSlot();
    for (let n = 1; n <= slotCount(); n++) if (!used.has(n) && n !== cur) return n;
    // Only the slot in use is left: the bag holds 7, so the seventh sim takes it.
    if (cur && !used.has(cur)) return cur;
    return null;
  }
  function add(sim, slot) {
    // The shell's bag already applies the add rule, the full HUD and the first-add open.
    if (!slot && typeof FL.addToBag === "function" && store() === FL.bag) return !!FL.addToBag(sim);
    const list = items();
    const id = sim && (sim.simId != null ? sim.simId : sim.id);
    if (list.some((i) => i.simId === id)) { open(); return true; }
    if (list.length >= capacity()) { toast("Your Camera bag is full. Remove a sim to add another."); return false; }
    const n = slot && !list.some((i) => i.slot === slot) ? slot : nextSlot();
    if (!n) { toast("Your Camera bag is full. Remove a sim to add another."); return false; }
    let ok = true;
    try { const r = store().add(sim, n); ok = r !== false && r !== null; } catch (_) { ok = false; }
    if (ok) toast("Added to Camera bag", { action: "Undo", onAction: () => remove(id, true) });
    return ok;
  }
  function remove(simId, silent) {
    const it = items().find((i) => i.simId === simId);
    if (!it) return;
    try { store().remove(simId); } catch (_) { /* store */ }
    if (!silent) toast("Removed from Camera bag", { action: "Undo", onAction: () => { try { store().add(it.raw.sim || it.sim, it.slot); } catch (_) { /* store */ } } });
  }
  function safeMove(simId, slot) { try { store().move(simId, slot); } catch (_) { /* store */ } }
  const idOf = (sim) => sim && (sim.simId != null ? sim.simId : sim.id);
  function snapshotBag() { return items().map((i) => ({ simId: i.simId, slot: i.slot, sim: i.raw.sim || i.sim })); }
  // Put the bag back exactly as a snapshot had it (used when a swap's review is cancelled).
  function restoreBag(snap) {
    quiet = true;
    try {
      items().forEach((i) => { if (!snap.some((s) => s.simId === i.simId)) { try { store().remove(i.simId); } catch (_) { /* store */ } } });
      snap.forEach((s) => { if (!items().some((i) => i.simId === s.simId)) { try { store().add(s.sim, s.slot); } catch (_) { /* store */ } } });
    } finally { quiet = false; }
    applyMapping(new Map(snap.map((s) => [s.simId, s.slot])));
    refresh();
  }
  // swap(sim, n): stage one sim on Slot n and open a review of that slot only. Cancelling the review takes back
  // exactly what the swap staged; other sims in the bag are neither loaded nor touched. Never writes by itself.
  function swap(sim, n) {
    n = Number(n);
    if (!sim || !(n >= 1 && n <= slotCount())) return false;
    const snap = snapshotBag();
    const rawId = idOf(sim);
    if (rawId == null) return false;
    const list = items();
    const mine = list.find((i) => String(i.simId) === String(rawId));
    const id = mine ? mine.simId : rawId;
    const occupant = list.find((i) => i.slot === n && String(i.simId) !== String(rawId));
    if (mine) {
      applyMapping(new Map(occupant ? [[id, n], [occupant.simId, mine.slot]] : [[id, n]]));
    } else {
      if (!occupant && list.length >= capacity()) { toast("Your Camera bag is full. Remove a sim to add another."); return false; }
      quiet = true;
      try {
        if (occupant) store().remove(occupant.simId);
        store().add(sim, n);
      } catch (_) { /* store */ } finally { quiet = false; }
      const added = items().find((i) => String(i.simId) === String(rawId));
      if (!added) { restoreBag(snap); toast("Couldn't add that sim to your Camera bag."); return false; }
      applyMapping(new Map([[added.simId, n]]));
    }
    refresh();
    const L = FL.components.load;
    if (!L || typeof L.open !== "function") { open(); return true; }
    const note = occupant && !items().some((i) => i.simId === occupant.simId)
      ? `This replaces ${occupant.name}, which was planned for Slot ${n} in your Camera bag.` : null;
    // The shell opens the bag by itself when the first sim goes in; let that settle, then review over it.
    setTimeout(() => L.open({ slots: [n], note, onCancel: () => restoreBag(snap) }), 120);
    return true;
  }
  // Assign slots so every sim lands where `desired` says, whatever the store's collision rule.
  function applyMapping(desired) {
    for (let pass = 0; pass < 3; pass++) {
      const wrong = items().filter((i) => desired.has(i.simId) && desired.get(i.simId) !== i.slot);
      if (!wrong.length) return;
      if (pass < 2) wrong.forEach((w) => safeMove(w.simId, desired.get(w.simId)));
      else {
        // Last resort for stores that refuse a move onto a taken slot: take the misplaced ones out and put them back.
        quiet = true;
        wrong.forEach((w) => { try { store().remove(w.simId); } catch (_) { /* store */ } });
        wrong.forEach((w) => { try { store().add(w.raw.sim || w.sim, desired.get(w.simId)); } catch (_) { /* store */ } });
        quiet = false;
      }
    }
  }

  // ------------------------------------------------------------------
  // Drawer / phone screen
  // ------------------------------------------------------------------
  // The shell owns the drawer layer, the #/bag route, the scrim, Esc and the B key. It calls
  // components.bag.render(panel) when the bag opens and components.bag.hide() when it closes.
  let root = null, listEl = null, subEl = null, footEl = null, liveEl = null, planBtn = null;
  let quiet = false;
  let planMode = false; // a row for every slot on the camera, not only the staged ones
  let liftState = null; // keyboard lift { simId, order:[simId], origin:[simId] }
  const mounted = () => !!(root && root.isConnected);

  function setPlan(on) {
    planMode = !!on;
    liftState = null;
    if (planBtn) { planBtn.setAttribute("aria-pressed", String(planMode)); planBtn.textContent = planMode ? "Show only changes" : bodyKnown() ? `Show all ${slotCount()} slots` : "Show every slot"; }
    if (root) root.classList.toggle("is-plan", planMode);
    refresh();
  }

  function mount(panel) {
    subEl = h("p", { class: "fjb-bag-sub", id: "fjb-bag-sub" });
    listEl = h("div", { class: "fjb-bag-list", role: "list", "aria-label": "Sims to load" });
    footEl = h("div", { class: "fjb-bag-foot" });
    liveEl = h("p", { class: "fjb-vh", "aria-live": "assertive" });
    planBtn = h("button", { class: "btn btn-plain fjb-plan-btn", type: "button", "aria-pressed": "false", onclick: () => setPlan(!planMode) });
    root = h("div", { class: "fjb-bag" },
      h("header", { class: "fjb-bag-head" },
        h("button", { class: "icon-btn fjb-bag-back", type: "button", "aria-label": "Back", onclick: close }, icon("back")),
        h("div", { class: "fjb-bag-titles" },
          h("h2", { class: "fjb-bag-title", id: "bag-title", text: "Camera bag" }),
          subEl, planBtn),
        h("button", { class: "icon-btn fjb-bag-close", type: "button", "aria-label": "Close Camera bag", onclick: close }, icon("close"))),
      h("div", { class: "fjb-bag-scroll" }, listEl),
      footEl, liveEl,
      h("p", { id: "fjb-bag-dnd-help", class: "fjb-vh", text: "Press Space to pick up, the up and down arrows to move, Space to drop. The slot labels renumber." }));
    panel.replaceChildren(root);
    setPlan(planMode);
    ensureSlots();
  }
  function hide() { closePicker(); closeChooser(); liftState = null; planMode = false; root = null; }

  // open({ plan: true }) opens the bag with a row for every slot ("Plan all 7 slots").
  function open(opts) {
    if (opts && opts.plan === true) { planMode = true; if (mounted()) { setPlan(true); return; } }
    if (typeof FL.openBag === "function") FL.openBag();
    else if (FL.route && typeof FL.route.go === "function") FL.route.go("#/bag");
    else location.hash = "#/bag";
  }
  function close() {
    closePicker();
    if (typeof FL.closeBag === "function") FL.closeBag();
    else if (FL.route && typeof FL.route.back === "function") FL.route.back();
    else history.back();
  }
  function toggle() { if (mounted()) close(); else open(); }

  function listWords(nums) {
    if (nums.length === 1) return String(nums[0]);
    return nums.slice(0, -1).join(", ") + " and " + nums[nums.length - 1];
  }
  function stayLine(list) {
    const used = new Set(list.map((i) => i.slot));
    const free = [];
    for (let n = 1; n <= slotCount(); n++) if (!used.has(n)) free.push(n);
    if (!free.length) return null;
    if (free.length === slotCount()) return null;
    return free.length === 1 ? `Slot ${free[0]} stays as it is.` : `Slots ${listWords(free)} stay as they are.`;
  }

  // The shared empty state (styles.css .fl-empty), inline in the drawer.
  function emptyState(text, ...actions) {
    return h("div", { class: "fl-empty is-inline fjb-bag-empty" },
      h("span", { class: "fl-empty-icon" }, icon("bag")),
      h("p", { class: "fl-empty-title", text: "Your Camera bag is empty" }),
      h("p", { class: "fl-empty-text", text }),
      actions.length ? h("div", { class: "fl-empty-actions" }, actions) : null);
  }
  // Connected body without custom slots over USB (X-T3 and older): the bag can't load, so it lists the sims to set
  // by hand, each opening its sim page (Copy settings and the by-hand checklist live there). No slots, no Load.
  function refreshByHand(list) {
    const name = cameraName();
    subEl.textContent = list.length ? `${list.length} sim${list.length === 1 ? "" : "s"} to set by hand` : "";
    subEl.hidden = !subEl.textContent;
    if (planBtn) planBtn.hidden = true;
    const why = h("div", { class: "fjb-hand-note", role: "note" },
      h("p", { class: "fjb-hand-lead", text: `Your ${name} is connected, but it doesn't support custom slots over USB.` }),
      h("p", { text: list.length
        ? "You can still set these sims on the camera by hand. Open one to see its settings and copy them."
        : "You can still browse sims and set them on the camera by hand." }));
    if (!list.length) {
      listEl.replaceChildren(why, h("div", { class: "fjb-hand-actions" }, h("button", { class: "btn", type: "button", onclick: () => goRoute("#/browse") }, "Browse Sims")));
      fill(footEl);
      footEl.hidden = true;
      return;
    } else {
      listEl.replaceChildren(why, ...list.map((it) => {
        const open = h("button", { class: "btn", type: "button", "data-part": "open", "aria-label": `Open ${it.name} to set it by hand`,
          onclick: () => { close(); goRoute(`#/sim/${encodeURIComponent(it.simId)}`); } }, "Open");
        const rm = h("button", { class: "icon-btn fjb-remove", type: "button", "data-part": "remove", "aria-label": `Remove ${it.name} from Camera bag`, onclick: () => remove(it.simId) }, icon("close"));
        const thumb = photo(it.thumb, it.filmSim, 48, "fjb-ph-row", it.color);
        return h("div", { class: "fjb-bag-row is-hand", role: "listitem", "data-sim": String(it.simId) },
          h("div", { class: "fjb-bag-body" },
            h("div", { class: "fjb-bag-line1" }, thumb, h("span", { class: "fjb-bag-name", text: it.name, title: it.name })),
            fitLine(it, true)),
          open, rm);
      }));
    }
    // The sims stay in the bag for a camera that can load them. No Load button: this body can't take one (review P2-8).
    footEl.hidden = false;
    fill(footEl, h("p", { class: "fjb-bag-note", text: "They stay in your Camera bag for a camera that can load them." }));
  }
  // What the connected body will do with this sim (the shell's fit()): only said when it isn't a plain "loads".
  function fitLine(it, byHand) {
    let f = null;
    try { if (typeof FL.fit === "function") f = FL.fit({ id: it.simId, simId: it.simId, name: it.name, recipe: it.recipe, filmSim: it.filmSim }); } catch (_) { f = null; }
    if (!f || f.status === "loads" || f.status === "unknown" || !f.line) return byHand ? h("div", { class: "fjb-bag-fit is-hand", text: "Set by hand" }) : null;
    if (f.status === "byHand" && byHand) return h("div", { class: "fjb-bag-fit is-hand", text: "Set by hand" });
    return h("div", { class: "fjb-bag-fit" + (f.status === "byHand" ? " is-hand" : ""), text: f.line });
  }

  function refresh() {
    if (!mounted()) return;
    const list = items();
    const order = liftState ? liftState.order.map((id) => list.find((i) => i.simId === id)).filter(Boolean) : list;
    const slotSeq = list.map((i) => i.slot).sort((a, b) => a - b);

    const cap = capacity(), count = slotCount(), known = bodyKnown();
    const gate = loadGate();
    // A body without custom slots over USB: no slots, no Load. The bag becomes a by-hand list (review P1-1).
    if (gate.byHand) { if (planMode) planMode = false; root.classList.remove("is-plan"); return refreshByHand(list); }
    const allSlots = known ? `all ${count} slots` : "every slot";
    subEl.textContent = !list.length ? (planMode ? (known ? `Pick a sim for any of your ${count} slots.` : "Pick a sim for any slot.") : "") : list.length >= cap && known ? `${list.length} sims to load. Your bag is full.` : `${list.length} sim${list.length === 1 ? "" : "s"} to load`;
    subEl.hidden = !subEl.textContent;
    if (planBtn) { planBtn.textContent = planMode ? "Show only changes" : `Show ${allSlots}`; planBtn.hidden = !list.length && !planMode; }

    if (!list.length && !planMode) {
      listEl.replaceChildren(emptyState(
        known ? `Add up to ${cap} sims, then load them onto ${yourCamera()} in one go.` : `Add sims, then load them onto ${yourCamera()} in one go.`,
        h("button", { class: "btn", type: "button", onclick: () => goRoute("#/browse") }, "Browse Sims"),
        h("button", { class: "btn btn-plain", type: "button", onclick: () => setPlan(true) }, known ? `Plan all ${count} slots` : "Plan every slot")));
      fill(footEl);
      footEl.hidden = true;
      return;
    }

    const focusedId = document.activeElement && document.activeElement.closest && document.activeElement.closest(".fjb-bag-row") ? document.activeElement.closest(".fjb-bag-row").dataset.sim : null;
    const focusedPart = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.part : null;

    if (planMode) {
      // Every slot in order: staged ones as bag rows, the rest as "keeps" rows you can fill.
      const rowsOut = [];
      for (let n = 1; n <= count; n++) {
        const it = list.find((i) => i.slot === n);
        rowsOut.push(it ? row(it, n) : keepRow(n));
      }
      list.filter((i) => !(i.slot >= 1 && i.slot <= count)).forEach((it) => rowsOut.push(row(it, it.slot)));
      listEl.replaceChildren(...rowsOut);
    } else {
      listEl.replaceChildren(...order.map((it, idx) => row(it, liftState ? slotSeq[idx] : it.slot)));
    }

    if (focusedId && focusedPart) {
      const el = listEl.querySelector(`.fjb-bag-row[data-sim="${CSS.escape(String(focusedId))}"] [data-part="${focusedPart}"]`);
      if (el) el.focus({ preventScroll: false });
    }

    if (!list.length) { fill(footEl); footEl.hidden = true; return; }
    footEl.hidden = false;

    const conn = gate.ok;
    const checking = conn && !slots() && !!kit.fetching;
    const stay = known ? stayLine(list) : null;
    const outside = known ? list.filter((i) => !(i.slot >= 1 && i.slot <= count)) : [];
    const loadBtn = h("button", {
      class: "btn btn-accent btn-lg btn-block", type: "button", disabled: !conn || outside.length === list.length,
      // Opens the review sheet only. The write itself needs the red button there.
      onclick: () => {
        kit.handoffAt = Date.now(); // Cancel on the review comes back here (review P2-10)
        close();
        setTimeout(() => {
          if (typeof FL.loadBag === "function") FL.loadBag();
          else if (FL.components.load && typeof FL.components.load.open === "function") FL.components.load.open();
        }, 0);
      },
    }, gate.label);
    fill(footEl,
      !conn && gate.reason ? h("p", { class: "fjb-bag-note", text: gate.reason }) : null,
      checking ? h("p", { class: "fjb-bag-note", role: "status" }, h("span", { class: "fjb-spinner", "aria-hidden": "true" }), "Checking your camera…") : null,
      outside.length ? h("p", { class: "fjb-bag-warn", text: `Your ${cameraName()} has ${count} slots, so ${outside.length === 1 ? `Slot ${outside[0].slot} can't be loaded. Move it to another slot` : `${outside.length} sims can't be loaded. Move them to other slots`}.` }) : null,
      stay ? h("p", { class: "fjb-bag-stay", text: stay }) : null,
      loadBtn);
  }

  // Plan mode: a slot nothing is staged for. It keeps what it has; "Choose a sim" stages one from Favorites.
  function keepRow(n) {
    const sl = slotOf(n);
    const inUse = currentSlot() === n;
    const ms = sl && matchedSim(n);
    const nm = sl && sl.name && sl.name.length ? sl.name : `C${n}`;
    const choose = h("button", { class: "btn btn-plain fjb-keep-choose", type: "button", "data-part": "choose", "aria-haspopup": "dialog", "aria-label": `Choose a sim for Slot ${n}`, onclick: (e) => openChooser(n, e.currentTarget) },
      icon("plus"), "Choose a sim");
    return h("div", { class: "fjb-bag-row fjb-keep-row", role: "listitem", "data-slot": String(n) },
      h("span", { class: "fjb-keep-gutter", "aria-hidden": "true" }),
      h("div", { class: "fjb-bag-body" },
        h("div", { class: "fjb-bag-line1" },
          h("span", { class: "fjb-slot-label is-static" },
            inUse ? h("span", { class: "fjb-index-dot", "aria-hidden": "true" }) : null,
            h("span", { class: "fjb-slot-n", text: `Slot ${n}` })),
          ms ? photo(thumbOf(ms), (sl.recipe && sl.recipe.filmSim) || ms.filmSim, 48, "fjb-ph-row", colorOf(ms)) : null,
          sl ? h("span", { class: "fjb-bag-name fjb-verbatim is-keep", text: nm, title: nm })
            : h("span", { class: "fjb-bag-name is-keep fjb-bag-rep-muted", text: kit.fetching ? "Checking your camera…" : "Not read yet" })),
        h("div", { class: "fjb-bag-replaces" }, h("span", { class: "fjb-bag-rep-word", text: "stays as it is" }))),
      choose);
  }

  // "Choose a sim" for an empty slot in plan mode: Favorites first; anything else is found by browsing.
  let chooser = null;
  function closeChooser(restore) {
    if (!chooser) return;
    const c = chooser; chooser = null;
    c.el.classList.add("closing");
    document.removeEventListener("pointerdown", c.outside, true);
    document.removeEventListener("keydown", c.keys, true);
    setTimeout(() => c.el.remove(), reduced() ? 0 : 120);
    if (restore && c.anchor && document.contains(c.anchor)) c.anchor.focus();
  }
  function openChooser(n, anchor) {
    if (chooser) { closeChooser(); return; }
    const favApi = FL.favorites;
    let favs = [];
    try { favs = favApi && typeof favApi.list === "function" ? favApi.list() || [] : []; } catch (_) { favs = []; }
    const staged = new Set(items().map((i) => String(i.simId)));
    const toSim = (f) => { try { return typeof favApi.bagSimOf === "function" ? favApi.bagSimOf(f) : f; } catch (_) { return f; } };
    const avail = favs.map((f) => ({ f, sim: toSim(f) })).filter((x) => x.sim && idOf(x.sim) != null && !staged.has(String(idOf(x.sim))));
    const pickFav = (sim) => {
      closeChooser();
      if (items().length >= capacity()) { toast("Your Camera bag is full. Remove a sim to add another."); return; }
      let ok = false;
      try { const r = store().add(sim, n); ok = r !== false && r !== null; } catch (_) { ok = false; }
      if (ok) { applyMapping(new Map([[idOf(sim), n]])); refresh(); announce(`${sim.name || "Sim"} is now planned for Slot ${n}.`); const el = listEl && listEl.querySelector(`.fjb-bag-row[data-sim="${CSS.escape(String(idOf(sim)))}"] [data-part="slot"]`); if (el) el.focus(); }
      else toast("Couldn't add that sim to your Camera bag.");
    };
    const opts = avail.slice(0, 12).map((x) => h("button", { class: "fjb-choose-item", type: "button", role: "menuitem", onclick: () => pickFav(x.sim) },
      photo(thumbOf(x.sim) || x.f.thumb || x.f.image, x.f.filmSim || (x.sim.recipe && x.sim.recipe.filmSim), 40, "fjb-ph-mini40", x.f.color || null),
      h("span", { class: "fjb-choose-name", text: x.f.name || x.sim.name || "Untitled sim" })));
    const browse = h("button", { class: "btn btn-plain", type: "button", role: "menuitem", onclick: () => { closeChooser(); close(); goRoute("#/browse"); } }, "Browse Sims");
    const el = h("div", { class: "fjb-pop fl-popover fjb-chooser", role: "dialog", "aria-label": `Choose a sim for Slot ${n}` },
      h("p", { class: "fjb-pop-title", text: `A sim for Slot ${n}` }),
      opts.length ? h("div", { class: "fjb-choose-list", role: "menu" }, opts)
        : h("div", { class: "fl-empty is-inline" }, h("p", { class: "fl-empty-text", text: favs.length ? "All your Favorites are already in the bag." : "Heart a sim to keep it in Favorites, and it shows up here." })),
      h("div", { class: "fjb-choose-foot" }, browse));
    document.body.appendChild(el);
    placePopover(el, anchor);
    const outside = (e) => { if (!el.contains(e.target) && e.target !== anchor && !anchor.contains(e.target)) closeChooser(); };
    const keys = (e) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeChooser(true); return; }
      const f = [...el.querySelectorAll("button")];
      const i = f.indexOf(document.activeElement);
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); f[(i + (e.key === "ArrowDown" ? 1 : f.length - 1) + f.length) % f.length].focus(); }
      if (e.key === "Tab") { e.preventDefault(); f[(i + (e.shiftKey ? f.length - 1 : 1) + f.length) % f.length].focus(); }
    };
    chooser = { el, anchor, outside, keys };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", keys, true);
    (el.querySelector(".fjb-choose-item") || browse).focus();
  }

  function replacesLine(n) {
    if (n > slotCount()) {
      return h("div", { class: "fjb-bag-replaces is-warn" }, h("span", { text: `Your ${cameraName()} has no Slot ${n}. Choose another slot.` }));
    }
    const sl = slotOf(n);
    const line = h("div", { class: "fjb-bag-replaces" }, h("span", { class: "fjb-bag-rep-word", text: "replaces" }));
    if (sl) {
      const ms = matchedSim(n);
      const fs = sl.recipe && sl.recipe.filmSim;
      if (ms) line.append(photo(thumbOf(ms), fs || ms.filmSim, 24, "fjb-ph-mini", colorOf(ms)));
      else if (fs) line.append(photo(null, fs, 24, "fjb-ph-mini"));
      const nm = sl.name && sl.name.length ? sl.name : `C${n}`;
      line.append(h("span", { class: "fjb-verbatim", text: nm, title: nm }));
    } else if (kit.fetching) {
      line.append(h("span", { class: "fjb-bag-rep-muted", text: "Checking your camera…" }));
    } else {
      line.replaceChildren(h("span", { class: "fjb-bag-rep-muted", text: `What's on Slot ${n} hasn't been read yet` }));
    }
    return line;
  }

  function row(it, slotN) {
    const inUse = currentSlot() === slotN;
    const lifted = liftState && liftState.simId === it.simId;
    // In plan mode rows sit at their slot, so reordering is done with the slot label instead of dragging.
    const handle = planMode ? h("span", { class: "fjb-keep-gutter", "aria-hidden": "true" }) : h("button", {
      class: "fjb-knurl", type: "button", "data-part": "handle",
      "aria-label": `Reorder ${it.name}, Slot ${slotN}`,
      "aria-describedby": "fjb-bag-dnd-help",
      "aria-pressed": lifted ? "true" : "false",
    }, knurl());
    if (!planMode) {
      handle.addEventListener("keydown", (e) => onHandleKey(e, it));
      handle.addEventListener("pointerdown", (e) => onPointerDown(e, it));
    }

    const slotBtn = h("button", {
      class: "fjb-slot-label", type: "button", "data-part": "slot", "aria-haspopup": "dialog",
      "aria-label": `Slot ${slotN}, C${slotN}${inUse ? ", in use on the camera" : ""}. Choose another slot`,
      onclick: (e) => openPicker(it, e.currentTarget),
    },
      inUse ? h("span", { class: "fjb-index-dot", "aria-hidden": "true" }) : null,
      h("span", { class: "fjb-slot-n", text: `Slot ${slotN}` }),
      h("span", { class: "fjb-slot-code", text: `C${slotN}` }));

    const rm = h("button", { class: "icon-btn fjb-remove", type: "button", "data-part": "remove", "aria-label": `Remove ${it.name} from Camera bag`, onclick: () => remove(it.simId) }, icon("close"));

    // With no photo, the compact film badge takes the thumb's place: its swatch carries the stock colours
    // and it names the film. (A photo stays a photo; the name keeps the rest of the line.)
    const thumb = photo(it.thumb, it.filmSim, 48, "fjb-ph-row", it.color);
    const toBadge = () => { const b = filmBadge(it.filmSim); if (b && thumb.parentNode) thumb.replaceWith(b); };
    thumb.addEventListener("fjb-nophoto", toBadge);
    const line1 = h("div", { class: "fjb-bag-line1" }, slotBtn, thumb, h("span", { class: "fjb-bag-name", text: it.name, title: it.name }));
    if (!thumb.querySelector("img") && it.filmSim) toBadge();

    return h("div", { class: "fjb-bag-row" + (lifted ? " lifted" : ""), role: "listitem", "data-sim": String(it.simId) },
      handle,
      h("div", { class: "fjb-bag-body" },
        line1,
        replacesLine(slotN),
        fitLine(it, false)),
      rm);
  }

  function goRoute(hash) {
    try { if (FL.route && typeof FL.route.go === "function") { FL.route.go(hash); return; } } catch (_) { /* fall back */ }
    location.hash = hash;
  }

  // ------------------------------------------------------------------
  // Keyboard reordering: Space lifts, arrows move, Space drops, Esc cancels
  // ------------------------------------------------------------------
  function announce(msg) { if (liveEl) { liveEl.textContent = ""; setTimeout(() => { liveEl.textContent = msg; }, 20); } }
  function onHandleKey(e, it) {
    if (e.key === " " || e.key === "Spacebar") {
      e.preventDefault();
      if (!liftState) {
        const ids = items().map((i) => i.simId);
        liftState = { simId: it.simId, order: ids.slice(), origin: ids.slice() };
        refresh();
        announce(`${it.name} lifted. Use the up and down arrows to move it, Space to drop it, Escape to cancel.`);
      } else dropLift();
      return;
    }
    if (!liftState) return;
    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();
      const o = liftState.order;
      const i = o.indexOf(liftState.simId);
      const j = e.key === "ArrowUp" ? i - 1 : i + 1;
      if (j < 0 || j >= o.length) return;
      o.splice(i, 1); o.splice(j, 0, liftState.simId);
      refresh();
      const slotSeq = items().map((x) => x.slot).sort((a, b) => a - b);
      announce(`${it.name}, Slot ${slotSeq[j]}`);
    } else if (e.key === "Escape") {
      e.preventDefault(); e.stopPropagation();
      cancelLift(true);
      announce("Move cancelled.");
    } else if (e.key === "Tab") {
      cancelLift(true);
    }
  }
  function dropLift() {
    if (!liftState) return;
    const st = liftState;
    liftState = null;
    commitOrder(st.order);
    const n = items().find((i) => i.simId === st.simId);
    announce(n ? `${n.name} dropped on Slot ${n.slot}.` : "Dropped.");
  }
  function cancelLift(rerender) { if (!liftState) return; liftState = null; if (rerender) refresh(); }
  function commitOrder(order) {
    const list = items();
    const slotSeq = list.map((i) => i.slot).sort((a, b) => a - b);
    const desired = new Map(order.map((id, idx) => [id, slotSeq[idx]]));
    applyMapping(desired);
    refresh();
  }

  // ------------------------------------------------------------------
  // Pointer dragging by the knurled handle
  // ------------------------------------------------------------------
  function onPointerDown(e, it) {
    if (e.button !== 0) return;
    const rowEl = e.currentTarget.closest(".fjb-bag-row");
    const rows = [...listEl.querySelectorAll(".fjb-bag-row")];
    const from = rows.indexOf(rowEl);
    if (from < 0 || rows.length < 2) return;
    e.preventDefault();
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    const pitch = rows.length > 1 ? rows[1].getBoundingClientRect().top - rows[0].getBoundingClientRect().top : rowEl.offsetHeight + 8;
    const startY = e.clientY;
    let to = from, moved = false;
    rowEl.classList.add("dragging");
    listEl.classList.add("is-dragging");
    const move = (ev) => {
      const dy = ev.clientY - startY;
      if (Math.abs(dy) > 3) moved = true;
      const minDy = -from * pitch, maxDy = (rows.length - 1 - from) * pitch;
      const cdy = Math.max(minDy - 12, Math.min(maxDy + 12, dy));
      rowEl.style.transform = `translateY(${cdy}px)`;
      to = Math.max(0, Math.min(rows.length - 1, Math.round(from + cdy / pitch)));
      rows.forEach((r, i) => {
        if (r === rowEl) return;
        let shift = 0;
        if (from < to && i > from && i <= to) shift = -pitch;
        if (from > to && i < from && i >= to) shift = pitch;
        r.style.transform = shift ? `translateY(${shift}px)` : "";
      });
    };
    const end = (ev, cancelled) => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      handle.removeEventListener("pointercancel", cancel);
      document.removeEventListener("keydown", esc, true);
      listEl.classList.remove("is-dragging");
      rows.forEach((r) => { r.style.transform = ""; r.classList.remove("dragging"); });
      if (cancelled || !moved || to === from) { refresh(); return; }
      const order = items().map((i) => i.simId);
      const [id] = order.splice(from, 1);
      order.splice(to, 0, id);
      commitOrder(order);
      const n = items().find((i) => i.simId === it.simId);
      if (n) announce(`${n.name} moved to Slot ${n.slot}.`);
    };
    const up = (ev) => end(ev, false);
    const cancel = (ev) => end(ev, true);
    const esc = (ev) => { if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); end(ev, true); } };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", cancel);
    document.addEventListener("keydown", esc, true);
  }

  // ------------------------------------------------------------------
  // Slot picker popover ("Which slot?", keys 1 to 7)
  // ------------------------------------------------------------------
  let picker = null;
  function closePicker(restore) {
    if (!picker) return;
    const p = picker;
    picker = null;
    p.el.classList.add("closing");
    document.removeEventListener("pointerdown", p.outside, true);
    document.removeEventListener("keydown", p.keys, true);
    setTimeout(() => p.el.remove(), reduced() ? 0 : 120);
    if (restore && p.anchor && document.contains(p.anchor)) p.anchor.focus();
  }
  function openPicker(it, anchor) {
    if (picker) { closePicker(); return; }
    const list = items();
    const cur = currentSlot();
    const tiles = [];
    const pick = (n) => {
      if (n === it.slot) { closePicker(true); return; }
      const other = list.find((x) => x.slot === n);
      const desired = new Map([[it.simId, n]]);
      if (other) desired.set(other.simId, it.slot);
      closePicker();
      applyMapping(desired);
      refresh();
      const rowEl = listEl.querySelector(`.fjb-bag-row[data-sim="${CSS.escape(String(it.simId))}"] [data-part="slot"]`);
      if (rowEl) rowEl.focus();
      announce(other ? `${it.name} is now on Slot ${n}. ${other.name} moved to Slot ${it.slot}.` : `${it.name} is now on Slot ${n}.`);
    };
    const count = slotCount();
    for (let n = 1; n <= count; n++) {
      const other = list.find((x) => x.slot === n && x.simId !== it.simId);
      const sl = slotOf(n);
      const ms = matchedSim(n);
      // One slot tile everywhere (review P2-2): components/slot.js draws it, with the photo of what is (or will be)
      // on the slot, else the slot's film colours with the code engraved once; "Slot n" under it.
      const fs = sl && sl.recipe && sl.recipe.filmSim;
      const face = other ? { thumb: other.thumb, color: other.color, filmSim: other.filmSim }
        : ms ? { thumb: thumbOf(ms), color: colorOf(ms), filmSim: fs || ms.filmSim } : { filmSim: fs };
      const sk = slotKit();
      const tileArt = sk && typeof sk.tile === "function"
        ? sk.tile(Object.assign({ n, size: 44, label: false, inUse: n === cur, name: sl ? sl.name : null }, face))
        : h("span", { class: "fjb-pick-face", "aria-hidden": "true" }, h("span", { class: "fjb-slot-engrave", text: `C${n}` }));
      const label = `Slot ${n}${sl && sl.name ? `, now ${sl.name}` : ""}${other ? `, ${other.name} is in the bag for it; picking it swaps them` : ""}${n === cur ? ", in use on the camera" : ""}`;
      const b = h("button", {
        class: "fjb-pick-slot" + (n === it.slot ? " current" : ""), type: "button", role: "radio",
        "aria-checked": n === it.slot ? "true" : "false", "aria-label": label, tabindex: n === it.slot ? "0" : "-1",
        onclick: () => pick(n),
      },
        h("span", { class: "fjb-pick-tile", "aria-hidden": "true" }, tileArt),
        h("span", { class: "fjb-pick-n", text: `Slot ${n}` }));
      tiles.push(b);
    }
    const el = h("div", { class: "fjb-pop fl-popover fjb-picker", role: "dialog", "aria-label": `Which slot for ${it.name}?` },
      h("p", { class: "fjb-pop-title", text: "Which slot?" }),
      h("div", { class: "fjb-pick-strip", role: "radiogroup", "aria-label": `Slots on your ${cameraName()}`, style: { gridTemplateColumns: `repeat(${count}, var(--fjb-pick-w, 44px))` } }, tiles),
      h("p", { class: "fjb-pop-hint", text: `Press 1 to ${count}, or pick a slot. A slot already in the bag swaps.` }));
    document.body.appendChild(el);
    placePopover(el, anchor);
    const outside = (e) => { if (!el.contains(e.target) && e.target !== anchor && !anchor.contains(e.target)) closePicker(); };
    const keys = (e) => {
      if (/^[1-9]$/.test(e.key) && Number(e.key) <= count) { e.preventDefault(); e.stopPropagation(); pick(Number(e.key)); return; }
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closePicker(true); return; }
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        const i = tiles.indexOf(document.activeElement);
        if (i < 0) return;
        e.preventDefault();
        const j = (i + (e.key === "ArrowRight" ? 1 : tiles.length - 1)) % tiles.length;
        tiles[j].focus();
      }
      if (e.key === "Tab") { e.preventDefault(); }
    };
    picker = { el, anchor, outside, keys };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", keys, true);
    (tiles[(it.slot || 1) - 1] || tiles[0]).focus();
  }
  function placePopover(el, anchor) {
    const r = anchor.getBoundingClientRect();
    const vw = innerWidth, vh = innerHeight;
    const w = el.offsetWidth, ph = el.offsetHeight;
    let left = Math.min(Math.max(8, r.left), vw - w - 8);
    let top = r.bottom + 8;
    if (top + ph > vh - 8) top = Math.max(8, r.top - ph - 8);
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
    el.style.transformOrigin = `${Math.max(12, r.left + r.width / 2 - left)}px ${top > r.top ? "0" : "100%"}`;
  }

  // ------------------------------------------------------------------
  // Wiring
  // ------------------------------------------------------------------
  // When the bag was empty and gets a sim from a store that doesn't open the bag itself, open it (flow A step 2).
  let prevCount = 0;
  function onBagChange() {
    if (quiet) return;
    const n = items().length;
    const wasEmpty = prevCount === 0;
    prevCount = n;
    if (wasEmpty && n > 0 && store() === fallbackBag && !(FL.components.load && FL.components.load.running())) open();
    refresh();
  }
  function wire() {
    prevCount = items().length;
    try { const st = store(); if (typeof st.on === "function") st.on(onBagChange); } catch (_) { /* store */ }
    try {
      if (typeof FL.on === "function") {
        FL.on("camera", () => { if (mounted() && connected() && !slots() && !kit.fetching) ensureSlots(); refresh(); });
        FL.on("slots", (list) => { kit.slotsCache = Array.isArray(list) && list.length ? list : null; refresh(); });
        FL.on("fit", () => refresh());
        FL.on("codec", () => refresh());
        FL.on("slot-faces", () => refresh());
      }
    } catch (_) { /* events optional */ }
    addEventListener("resize", () => { if (picker) closePicker(); if (chooser) closeChooser(); });
  }

  FL.components.bag = {
    // Shell contract: render(panel) when the drawer/screen opens, hide() when it closes.
    render: mount, hide,
    // open({ plan: true }) shows a row for every slot. swap(sim, n) stages one sim on Slot n and reviews only
    // that slot; cancelling takes back what it staged.
    open, close, toggle, add, remove, nextSlot, swap, plan: () => open({ plan: true }),
    isOpen: mounted,
    // Shared helpers for components/load.js
    kit: {
      h, s, icon, stock, stockTab, filmBadge, photo, thumbOf, colorOf, recipeOf, items, store, camera, connected, currentSlot,
      slots, slotOf, slotRecipe, ensureSlots, matchedSim, setSlotsAfterWrite, toast, goRoute, listWords, RECIPE_FIELDS, MINUS, reduced, placePopover,
      slotCount, cameraName, capacity, snapshotBag, restoreBag, readAt: () => kit.readAt, wasFresh: () => kit.fresh,
      loadGate, yourCamera, bodyKnown, recordLoaded, forgetLoaded,
      // True right after the bag's Load button handed over to the review, so Cancel can come back to the bag.
      cameFromBag: () => !!kit.handoffAt && Date.now() - kit.handoffAt < 3000,
    },
  };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", wire); else wire();
})();
