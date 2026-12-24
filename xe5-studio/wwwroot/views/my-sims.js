/* FujiLit — My Sims (U7). Saved sims, sims saved from the camera, and camera backups.
   Plain JS. All dynamic text goes through textContent. Never writes to the real camera.
   Also defines window.FujiLitU7, the small kit my-camera.js shares (stock tabs, photos,
   API helpers, the Put back confirm and the grouped backups list). */
(function () {
  "use strict";

  // ------------------------------------------------------------------
  // Kit
  // ------------------------------------------------------------------
  const MINUS = "−";
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const F = () => window.FujiLit || {};

  function el(tag, attrs, ...kids) {
    const n = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v === null || v === undefined || v === false) continue;
        if (k === "class") n.className = v;
        else if (k === "text") n.textContent = v;
        else if (k.startsWith("on") && typeof v === "function") n.addEventListener(k.slice(2), v);
        else if (k.startsWith("--")) n.style.setProperty(k, v);
        else if (v === true) n.setAttribute(k, "");
        else n.setAttribute(k, String(v));
      }
    }
    for (const kid of kids.flat()) {
      if (kid === null || kid === undefined || kid === false) continue;
      n.appendChild(typeof kid === "string" || typeof kid === "number" ? document.createTextNode(String(kid)) : kid);
    }
    return n;
  }

  // Constant icon markup only (no data). 18px, 1.6 stroke, round joins.
  const SVG = {
    plus: '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
    remove: '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M7 7l10 10M17 7 7 17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
    check: '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="m6 12.5 4 4 8-9" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    search: '<svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true"><circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="m16 16 4.5 4.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
    bookmark: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M7 4h10v16l-5-3.6L7 20z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>',
    bookmarkCheck: '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M7 4h10v16l-5-3.6L7 20z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="m9.5 10 2 2 3.5-4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    undo: '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M9 7 5 11l4 4M5 11h9a5 5 0 0 1 0 10h-2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    refresh: '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M19 12a7 7 0 1 1-2.05-4.95M19 4.5V8h-3.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    heart: '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M12 19.5s-7-4.3-7-9.4A3.9 3.9 0 0 1 12 7.8a3.9 3.9 0 0 1 7 2.3c0 5.1-7 9.4-7 9.4z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>',
    chevronLeft: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M14.5 5.5 8 12l6.5 6.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    chevronRight: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M9.5 5.5 16 12l-6.5 6.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    chevronDown: '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="m6 9.5 6 6 6-6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    link: '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M9.5 6.5 15 12l-5.5 5.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    stack: '<svg viewBox="0 0 48 48" width="48" height="48" aria-hidden="true"><rect x="9" y="14" width="30" height="24" rx="2" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M13 10h22M17 6h14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><path d="m14 33 7-8 5 5 4-4 5 7" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>',
  };
  function icon(name) {
    const t = document.createElement("template");
    t.innerHTML = SVG[name]; // constant markup only
    return t.content.firstChild;
  }

  // Stock tabs (DESIGN 7.3). The bridge's FujiLit.stock() wins when present.
  const STOCK = {
    "Provia/Standard": ["STD", "#1f5fae", "#d9dde2"], "Velvia/Vivid": ["V", "#7a1f6b", "#1d8f4e"],
    "Astia/Soft": ["S", "#b9677b", "#9fb7c9"], "Classic Chrome": ["CC", "#56666d", "#b89a6a"],
    "Reala Ace": ["RA", "#1f7f86", "#e3c36b"], "Pro Neg. Hi": ["NH", "#9b5a3c", "#3f5f73"],
    "Pro Neg. Std": ["NS", "#8f7a6b", "#55707d"], "Classic Neg.": ["NC", "#1f5c4f", "#d9722e"],
    "Nostalgic Neg.": ["NN", "#b87a1f", "#5f3f2c"], "Eterna/Cinema": ["E", "#3f5f66", "#a79b7f"],
    "Eterna Bleach Bypass": ["EB", "#6f7d7f", "#c6c0b0"], "Sepia": ["SP", "#8a623c", "#e0c79c"],
  };
  const FILTER_BAND = { Ye: "#d8c24a", R: "#b8463c", G: "#4f8a50" };
  function lum(hex) {
    const c = hex.replace("#", "").match(/../g).map((x) => parseInt(x, 16) / 255)
      .map((v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  }
  function inkFor(main) {
    const L = lum(main);
    return (1.05 / (L + 0.05)) >= 4.5 ? "#ffffff" : "#0b0b0a";
  }
  function stock(filmSim) {
    const fl = F();
    if (typeof fl.stock === "function") {
      try { const s = fl.stock(filmSim); if (s && s.main) return s; } catch (_) { /* fall through */ }
    }
    let row = STOCK[filmSim];
    if (!row && filmSim && /^(Acros|Monochrome)/.test(filmSim)) {
      const acros = /^Acros/.test(filmSim);
      const f = (filmSim.match(/\+(Ye|R|G)$/) || [])[1];
      row = [acros ? "A" : "M", acros ? "#1c1c1c" : "#3a3a3a", f ? FILTER_BAND[f] : (acros ? "#d0d0cc" : "#bdbdb8")];
    }
    if (!row) return { code: "?", main: "#56666d", band: "#8d908a", ink: "#ffffff" };
    return { code: row[0], main: row[1], band: row[2], ink: inkFor(row[1]) };
  }
  function stockKit() { const fl = F(); return (fl.components && fl.components.stock) || (window.FujiLitKit && window.FujiLitKit.stock) || null; }
  const shortName = (filmSim) => { const s = stock(filmSim); return s.label || s.name || filmSim; };
  // Film swatch for use beside a printed film name (my-camera.js uses it too): stock.tab() when loaded,
  // else a plain colour chip. No letter code (DESIGN 7.3).
  function stockTab(filmSim) {
    const k = stockKit();
    if (k && typeof k.tab === "function") { try { const t = k.tab(filmSim); if (t) return t; } catch (_) { /* plain below */ } }
    const s = stock(filmSim);
    return el("span", { class: "u7-tab", "--tab-main": s.main, "--tab-band": s.band, "--tab-ink": s.ink || inkFor(s.main),
      title: filmSim || "Film simulation not read", "aria-hidden": "true" });
  }
  // Film badge (DESIGN 7.3): the shell's filmBadge, else stock.badge, else the short name in the edge voice.
  const BADGE_COMPACT = { height: "18px", minHeight: "18px", padding: "0 7px 0 4px", gap: "5px" };
  function filmBadge(filmSim, opts) {
    opts = opts || {};
    const fl = F();
    let b = null;
    try {
      if (typeof fl.filmBadge === "function") b = fl.filmBadge(filmSim, opts);
      else {
        const k = stockKit();
        if (k && typeof k.badge === "function") { b = k.badge(filmSim, opts); if (opts.compact) Object.assign(b.style, BADGE_COMPACT); }
      }
    } catch (_) { b = null; }
    return b || el("span", { class: "u7-edge u7-film-label", text: filmSim ? shortName(filmSim) : "Unknown", title: filmSim || null });
  }
  // Rebate strip under a card photo: stock.rebate() (swatch + short film name in edge print), as on Browse.
  function rebate(filmSim, right) {
    const k = stockKit();
    if (k && typeof k.rebate === "function") {
      try { const r = k.rebate(filmSim, filmSim ? { right: right || "" } : { skeleton: true }); if (r) return r; } catch (_) { /* plain below */ }
    }
    return el("div", { class: "u7-rebate" }, filmSim ? stockTab(filmSim) : null,
      filmSim ? el("span", { class: "u7-rebate-name", text: shortName(filmSim) }) : null,
      right ? el("span", { class: "u7-rebate-right", text: right }) : null);
  }

  // Photo in a fixed aspect box; falls back to the large stock tile, never an error.
  function imgUrl(src, w) {
    if (!src) return null;
    if (/^(data:|blob:|\/)/.test(src)) return src;
    const fl = F();
    if (typeof fl.imgUrl === "function") { try { const u = fl.imgUrl(src, w); if (u) return u; } catch (_) { /* below */ } }
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    return "/api/img?u=" + encodeURIComponent(src) + "&w=" + Math.round(w * dpr);
  }
  function stockTile(filmSim, name) {
    const k = stockKit();
    if (k && typeof k.tile === "function") { try { const t = k.tile(filmSim, name || ""); if (t) return t; } catch (_) { /* plain below */ } }
    const s = stock(filmSim);
    return el("div", { class: "u7-stocktile", "--tab-main": s.main, "--tab-band": s.band, "--tab-ink": s.ink || inkFor(s.main) },
      el("span", { class: "u7-stocktile-code", text: filmSim ? shortName(filmSim) : "", style: "font-size:28px;line-height:34px;text-transform:uppercase;overflow-wrap:anywhere" }),
      name ? el("span", { class: "u7-stocktile-name", text: name }) : null);
  }
  function photo(opts) {
    const box = el("div", { class: "u7-photo" + (opts.cls ? " " + opts.cls : "") });
    if (opts.color) box.style.backgroundColor = opts.color;
    const url = imgUrl(opts.src, opts.width || 320);
    if (!url) { box.appendChild(stockTile(opts.filmSim, opts.name)); return box; }
    const img = el("img", { alt: opts.alt || "", loading: "lazy", decoding: "async", draggable: "false" });
    img.addEventListener("load", () => img.classList.add("is-in"));
    img.addEventListener("error", () => { img.remove(); box.appendChild(stockTile(opts.filmSim, opts.name)); });
    img.src = url;
    box.appendChild(img);
    return box;
  }

  // The connected body (the shell's bridge; "camera" and seven slots until one is known).
  function camName() {
    const fl = F();
    try { const n = typeof fl.cameraName === "function" ? fl.cameraName() : null; if (n) return String(n); } catch (_) { /* fallback */ }
    return "camera";
  }
  /** "an X-E5", "a GFX100S": the article follows how the first letter is said (review round 3, P2-7). */
  const withArticle = (name) => (/^[AEFHILMNORSX]/i.test(String(name || "")) ? "an " : "a ") + name;
  /** A camera is plugged in and answering now (Put back needs one; review round 3, P2-9). */
  function connectedNow() {
    const fl = F();
    const c = (fl.state && fl.state.camera) || null;
    return !!(c && c.connected);
  }
  function slotCount() {
    const fl = F();
    try { const n = typeof fl.slotCount === "function" ? Number(fl.slotCount()) : NaN; if (n >= 1 && n <= 12) return Math.floor(n); } catch (_) { /* fallback */ }
    return 7;
  }
  function camNow() { try { const fl = F(); return typeof fl.camera === "function" ? (fl.camera() || {}) : {}; } catch (_) { return {}; } }
  function noUsb() {
    try { const fl = F(); if (typeof fl.takesLoads === "function") return fl.takesLoads() === false; } catch (_) { /* below */ }
    const c = camNow(); return c.support === "unsupported" || c.state === "unsupported";
  }
  /** The body a backup set came from (the service stamps `model` on each record, Program.cs). */
  function backupModel(items) { const r = (items || []).find((x) => x && x.model); return r ? String(r.model) : null; }
  const sameBody = (a, b) => String(a || "").toUpperCase().replace(/[\s-]+/g, "") === String(b || "").toUpperCase().replace(/[\s-]+/g, "");
  function friendly(e, what) {
    const fl = F();
    try { if (typeof fl.friendlyError === "function") { const m = fl.friendlyError(e, what); if (m) return String(m); } } catch (_) { /* fallback */ }
    return "Couldn't " + what + ". Try again.";
  }

  function isMock() {
    const fl = F();
    if (fl.state && fl.state.demo) return true;
    try { return new URLSearchParams(location.search).get("mock") === "1"; } catch (_) { return false; }
  }
  function toast(msg) {
    const fl = F();
    if (typeof fl.toast === "function") { try { fl.toast(msg); return; } catch (_) { /* ignore */ } }
  }
  function go(hash) {
    const fl = F();
    if (fl.route && typeof fl.route.go === "function") fl.route.go(hash); else location.hash = hash;
  }

  // API helpers: the bridge's api.get/api.post first, then the shell's older methods, then nothing.
  async function apiGet(path, opts) {
    const a = F().api || {};
    if (typeof a.get === "function") return a.get(path, opts || {});
    if (path === "/api/recipes" && a.recipes) return a.recipes();
    if (path === "/api/camera" && a.camera) return a.camera();
    if (path.startsWith("/api/camera/slots") && a.slots) return a.slots(opts && opts.onStep);
    if (isMock()) throw new Error("mock: no data for " + path);
    const r = await fetch(path, { signal: opts && opts.signal });
    if (!r.ok) throw Object.assign(new Error("HTTP " + r.status), { status: r.status });
    return r.json();
  }
  async function apiPost(path, body) {
    const a = F().api || {};
    if (path === "/api/recipes" && a.saveRecipe && (isMock() || typeof a.post !== "function")) return a.saveRecipe(body);
    if (typeof a.post === "function") return a.post(path, body);
    if (path === "/api/recipes" && a.saveRecipe) return a.saveRecipe(body);
    if (isMock()) return Object.assign(clone(body), { id: body.id || "u7-" + Math.random().toString(36).slice(2, 9), createdAt: Date.now(), updatedAt: Date.now() });
    const r = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (!r.ok) throw new Error("HTTP " + r.status);
    return r.json();
  }
  async function apiDelete(id) {
    const a = F().api || {};
    if (a.deleteRecipe) return a.deleteRecipe(id);
    if (typeof a.del === "function") return a.del("/api/recipes/" + encodeURIComponent(id));
    if (isMock()) return { ok: true };
    const r = await fetch("/api/recipes/" + encodeURIComponent(id), { method: "DELETE" });
    if (!r.ok) throw new Error("HTTP " + r.status);
    return r.json();
  }

  // Library, shared by both views. Demo mode adds one backup set when the library has none,
  // so the Backups group can be seen without a real load.
  const lib = { items: null, loading: null, listeners: new Set(), demoBackups: null };
  function isBackup(r) { return !!r && Array.isArray(r.tags) && r.tags.some((t) => String(t).toLowerCase() === "backup"); }
  function slotOf(r) {
    if (r && Number.isInteger(r.slot)) return r.slot;
    const m = r && typeof r.source === "string" && r.source.match(/C([1-7])\b/);
    return m ? Number(m[1]) : null;
  }
  function fromCamera(r) { return !isBackup(r) && !r.sourceUrl && typeof r.source === "string" && /camera/i.test(r.source); }
  function demoBackupSet() {
    if (lib.demoBackups) return lib.demoBackups;
    const fl = F();
    const slots = (fl.state && Array.isArray(fl.state.slots) && fl.state.slots.length) ? fl.state.slots : DEMO_SLOTS;
    const t = new Date(); t.setHours(19, 42, 0, 0);
    const at = t.getTime() - 864e5 * 0;
    lib.demoBackups = slots.map((s) => Object.assign(clone(s.recipe || {}), {
      id: "demo-backup-" + s.slot, name: s.name, source: "Camera C" + s.slot, slot: s.slot,
      tags: ["backup"], setId: "demo-set", createdAt: at, updatedAt: at, model: "X-E5", backupAt: at,
    }));
    return lib.demoBackups;
  }
  async function loadLibrary(force) {
    if (lib.items && !force) return lib.items;
    if (lib.loading && !force) return lib.loading;
    lib.loading = (async () => {
      let items;
      try { items = await apiGet("/api/recipes"); } catch (_) {
        const a = F().api || {};
        try { items = a.recipes ? await a.recipes() : null; } catch (_e) { items = null; }
        if (!items) items = isMock() ? clone(DEMO_LIBRARY) : null;
      }
      if (!Array.isArray(items)) items = items && Array.isArray(items.items) ? items.items : (items ? [] : null);
      if (items === null) { lib.items = null; throw new Error("service"); }
      return ingest(items);
    })();
    try { return await lib.loading; } finally { lib.loading = null; }
  }
  /** Take a fresh library list (from a load or the shell's "recipes" event). */
  function ingest(items) {
    items = Array.isArray(items) ? items : [];
    if (isMock() && !items.some(isBackup)) items = items.concat(demoBackupSet());
    lib.items = items.slice().sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));
    lib.listeners.forEach((fn) => { try { fn(lib.items); } catch (_) { /* ignore */ } });
    return lib.items;
  }
  function libChanged() { lib.listeners.forEach((fn) => { try { fn(lib.items); } catch (_) { /* ignore */ } }); }
  async function saveRecipe(rec) {
    const saved = await apiPost("/api/recipes", rec);
    const item = saved && saved.name ? saved : Object.assign({ id: "u7-" + Date.now() }, rec);
    lib.items = [item].concat((lib.items || []).filter((x) => x.id !== item.id));
    libChanged();
    return item;
  }
  async function removeRecipe(rec) {
    if (!String(rec.id).startsWith("demo-")) await apiDelete(rec.id);
    lib.items = (lib.items || []).filter((x) => x.id !== rec.id);
    if (lib.demoBackups) lib.demoBackups = lib.demoBackups.filter((x) => x.id !== rec.id);
    libChanged();
  }

  // Dates
  function dayLabel(ms) {
    return new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  }
  function ago(ms) {
    if (!ms) return "";
    const s = Math.max(0, (Date.now() - ms) / 1000);
    if (s < 45) return "read just now";
    if (s < 3600) return "read " + Math.max(1, Math.round(s / 60)) + " min ago";
    if (s < 86400) return "read " + Math.round(s / 3600) + " h ago";
    return "read " + dayLabel(ms);
  }

  // ------------------------------------------------------------------
  // Put back confirm popover (DESIGN 5.B): names the slot; Put back and Cancel.
  // Mock only: on the real camera the action stays switched off.
  // ------------------------------------------------------------------
  // The confirm sits in the shell's one popover (FujiLit.popover, .fl-popover) when it is there, else in a plain
  // fixed box with the same classes. A click outside or a scroll can close it mid-write: a failure is then said in
  // the HUD, so a camera write is never silent (review round 3, P2-3).
  let openPop = null;
  function closePop() {
    if (!openPop) return;
    const p = openPop;
    openPop = null;
    try { p.close(); } catch (_) { /* gone already */ }
  }
  function showPop(anchor, label, kids, onClosed) {
    const fl = F();
    if (typeof fl.popover === "function") {
      const handle = fl.popover(anchor, () => kids, { label, role: "dialog", align: "end", onClose: () => { if (openPop === handle) openPop = null; onClosed && onClosed(); } });
      handle.el.classList.add("u7-confirm");
      openPop = handle;
      return handle;
    }
    const node = el("div", { class: "fl-popover u7-confirm", role: "dialog", "aria-modal": "false", "aria-label": label }, kids);
    document.body.appendChild(node);
    const r = anchor.getBoundingClientRect();
    const w = Math.min(320, window.innerWidth - 32);
    node.style.position = "fixed"; node.style.width = w + "px";
    node.style.left = Math.min(Math.max(16, r.right - w), window.innerWidth - w - 16) + "px";
    const ph = node.offsetHeight;
    node.style.top = (r.bottom + 8 + ph > window.innerHeight - 16 ? Math.max(16, r.top - ph - 8) : r.bottom + 8) + "px";
    const onKey = (e) => { if (e.key === "Escape") { e.stopPropagation(); e.preventDefault(); handle.close(); } };
    const onDown = (e) => { if (!node.contains(e.target) && e.target !== anchor) handle.close(false); };
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("pointerdown", onDown, true);
    let done = false;
    const handle = { el: node, close(refocus) {
      if (done) return; done = true;
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("pointerdown", onDown, true);
      node.remove();
      if (openPop === handle) openPop = null;
      if (refocus !== false && anchor && anchor.isConnected) anchor.focus();
      onClosed && onClosed();
    } };
    openPop = handle;
    return handle;
  }
  function confirmPutBack(anchor, backup, onDone) {
    closePop();
    const n = slotOf(backup);
    const cam = camNow();
    const readOnly = !isMock() && !!cam.readOnly;
    const title = el("p", { class: "u7-pop-title" });
    title.textContent = "Put “" + backup.name + "” back on Slot " + n + "?";
    const msg = el("p", { class: "u7-pop-msg", text: readOnly
      ? "FujiLit is set to read your " + camName() + " only, so nothing on it changes."
      : "This replaces what is in Slot " + n + " now." });
    let handle = null, gone = false;
    const cancel = el("button", { class: "btn", type: "button", text: "Cancel", onclick: () => handle && handle.close() });
    const ok = el("button", { class: "btn btn-commit", type: "button", disabled: readOnly || null });
    ok.textContent = "Put back";
    let allowOtherBody = false;
    const fail = (text) => {
      ok.classList.remove("is-busy"); cancel.disabled = false;
      msg.textContent = text;
      msg.classList.add("is-error");
      if (gone) toast(text);
    };
    ok.addEventListener("click", async () => {
      ok.disabled = true; cancel.disabled = true;
      ok.classList.add("is-busy");
      try {
        await restoreBackup(backup, n, allowOtherBody);
        closePop();
        toast("Put back on Slot " + n);
        onDone && onDone();
      } catch (e) {
        const d = (e && e.data) || {};
        const said = typeof d.error === "string" && d.error.trim() ? d.error.trim() : null;
        if (d.code === "otherBody" && !allowOtherBody) {
          // Same model, another camera: a deliberate second confirm, never automatic.
          const where = d.cameraModel || camName();
          fail((said || "This backup was made on another " + where + ".") + " Its settings should carry over, but check the slot afterwards.");
          allowOtherBody = true;
          ok.textContent = "Put it back on this " + where + " anyway";
          ok.disabled = false;
          cancel.focus();
        } else if (d.code === "otherModel") {
          // Another model: no override here. The review is the way (it checks every setting against this body).
          fail((said || "This backup was made on " + (d.backupModel ? withArticle(d.backupModel) : "another camera") + ", so it can't go straight back on your " + camName() + ".")
            + " To use it anyway, choose Load a slot in Backups, which checks each setting first.");
          ok.hidden = true;
          cancel.textContent = "Close";
          cancel.focus();
        } else if (d.disconnected || (e && e.status === 503 && d.state === "absent")) {
          const written = Array.isArray(d.written) ? d.written : [];
          const labels = F().fieldLabels || {};
          const slot = d.slot || n;
          const what = written.length
            ? "Slot " + slot + " may be partly changed: the camera had already taken " + written.map((f) => labels[f] || f).join(", ") + "."
            : "Nothing on Slot " + slot + " changed.";
          fail("The camera disconnected while putting Slot " + slot + " back. " + what + " Reconnect it, then try Put back again.");
          ok.textContent = "Try again";
          ok.disabled = false;
        } else {
          fail(said ? said : "The camera didn't accept Slot " + n + ". Nothing in that slot changed.");
          ok.disabled = false;
        }
      }
    });
    handle = showPop(anchor, "Put back on Slot " + n, [title, msg, el("div", { class: "u7-pop-actions" }, cancel, ok)], () => { gone = true; });
    setTimeout(() => { if (!gone) cancel.focus(); }, 0); // never default-focus the camera action
  }
  /** POST /api/camera/slots/{n}/restore (X-Confirm: write). Errors keep the service's data (code, written, …)
      on e.data. The demo backend has no restore route, so in demo mode an "unknown endpoint" falls back to the
      in-memory put back. Demo backups (demo-*) never go to the service. */
  async function restoreBackup(backup, n, allowOtherBody) {
    const a = F().api || {};
    const demoOnly = String(backup.id || "").startsWith("demo-");
    if (typeof a.post === "function" && !demoOnly) {
      const body = { backupId: backup.id };
      if (allowOtherBody) body.allowOtherBody = true;
      try { return await a.post("/api/camera/slots/" + n + "/restore", body, true); } catch (e) {
        const unknown = e && e.status === 404 && /unknown api endpoint/i.test(e.message || "");
        if (!(isMock() && unknown)) throw e;
      }
    }
    if (!isMock()) throw new Error("FujiLit couldn't reach the camera.");
    return putBackMock(backup);
  }
  async function putBackMock(backup) {
    if (!isMock()) throw new Error("restore is switched off on the real camera");
    await sleep(900);
    const fl = F();
    const n = slotOf(backup);
    const rec = clone(backup);
    ["id", "tags", "setId", "createdAt", "updatedAt", "slot", "source", "raw"].forEach((k) => delete rec[k]);
    const st = fl.state || {};
    const slots = Array.isArray(st.slots) && st.slots.length ? st.slots : (window.FujiLitU7 && window.FujiLitU7.lastSlots) || null;
    if (slots) {
      const s = slots.find((x) => x.slot === n);
      if (s) {
        const merged = Object.assign({}, s.recipe || {});
        for (const [k, val] of Object.entries(rec)) if (val !== null && val !== undefined && k !== "name" && k !== "notes") merged[k] = val;
        s.name = backup.name; s.recipe = merged; s.matchSimId = backup.matchSimId || null;
      }
      if (typeof fl.emit === "function") { try { fl.emit("slots", slots); } catch (_) { /* ignore */ } }
    }
  }

  // Backups grouped by set/date, newest first: "Before loading, 30 Nov".
  function groupBackups(items) {
    const groups = new Map();
    for (const r of items.filter(isBackup)) {
      const at = r.createdAt || r.updatedAt || 0;
      const key = r.setId || String(Math.floor(at / 60000));
      if (!groups.has(key)) groups.set(key, { key, at, items: [] });
      const g = groups.get(key); g.items.push(r); g.at = Math.max(g.at, at);
    }
    const out = [...groups.values()].sort((a, b) => b.at - a.at);
    out.forEach((g) => g.items.sort((a, b) => (slotOf(a) || 9) - (slotOf(b) || 9)));
    return out;
  }
  /** The shell's inline empty line (.fl-empty), else a plain paragraph. */
  function inlineEmpty(text) {
    const fl = F();
    if (typeof fl.emptyState === "function") { try { const n = fl.emptyState({ text, inline: true }); if (n instanceof Node) return n; } catch (_) { /* plain below */ } }
    return el("p", { class: "u7-inline-empty", text });
  }
  /** How a backup set's body relates to the one FujiLit knows now: same, other (another model), unrecorded, unknown. */
  function setRelation(g) {
    const from = backupModel(g.items);
    if (!from) return { rel: "unrecorded", from: null };
    const cam = camNow();
    const here = cam.known === false ? null : (cam.model || null);
    if (!here) return { rel: "unknown", from };
    return { rel: sameBody(from, here) ? "same" : "other", from };
  }
  /** "From your X-E5, 1 Dec", "From an X-S20, 1 Dec", or "Before loading, 1 Dec" when the body wasn't recorded. */
  function setTitle(g, rel, from) {
    const day = dayLabel(g.at);
    if (rel === "same") return "From your " + from + ", " + day;
    if (from) return "From " + withArticle(from) + ", " + day;
    return "Before loading, " + day;
  }

  /**
   * Backups, one row per set (the same row My Camera shows, review round 3, P2-2): where it came from, how many
   * slots and when, the films as swatches, and one button that opens a slot chooser. A set from the same body
   * goes back through the Put back confirm; a set from another body goes through the load review, slot by slot.
   */
  function backupList(items, opts) {
    const groups = groupBackups(items);
    const wrap = el("div", { class: "u7-backups" });
    if (!groups.length) {
      // No count until a body has said how many slots it has (review round 3, P2-14).
      wrap.appendChild(inlineEmpty("No backups yet. FujiLit backs up every slot before each load, so you can put them back."));
      return wrap;
    }
    const limit = opts && opts.limit ? groups.slice(0, opts.limit) : groups;
    const usbOff = noUsb();
    const live = connectedNow();
    if (usbOff) wrap.appendChild(el("p", { class: "u7-bgroup-note", text: "Your " + camName() + " can't load slots over USB, so these can't be put back on it." }));
    else if (!live) wrap.appendChild(el("p", { class: "u7-bgroup-note", text: "Connect your camera to put a backup back." }));
    const list = el("ul", { class: "u7-bsets", role: "list" });
    for (const g of limit) {
      const { rel, from } = setRelation(g);
      const cross = rel === "other";
      const time = g.at ? new Date(g.at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }) : "";
      const count = g.items.length + (g.items.length === 1 ? " slot" : " slots");
      const caption = (cross ? "Made on another camera. " : rel === "unrecorded" ? "The camera wasn't recorded. " : "") + count + (time ? ", " + time : "");
      const put = el("button", { class: "btn u7-put", type: "button", "aria-haspopup": "dialog", "aria-expanded": "false" },
        icon("undo"), cross ? "Load a slot\u2026" : "Put back\u2026");
      // Put back needs the camera now; loading from another body's set only stages it in the review.
      if (usbOff || (!cross && !live)) {
        put.disabled = true;
        put.title = usbOff ? "Your " + camName() + " can't load slots over USB" : "Connect your camera first";
      }
      put.addEventListener("click", () => openSetChooser(put, g, rel, from, opts));
      const films = el("span", { class: "u7-bset-films", "aria-hidden": "true" }, g.items.slice(0, 7).map((r) => stockTab(r.filmSim)));
      list.appendChild(el("li", { class: "u7-bset" + (cross ? " is-cross" : "") },
        el("span", { class: "u7-bset-text" },
          el("span", { class: "u7-bset-title", text: setTitle(g, rel, from) }),
          el("span", { class: "u7-caption", text: caption })),
        films, put));
    }
    wrap.appendChild(list);
    return wrap;
  }

  /** Which slot of this set: one row per slot, blocked rows say why. */
  function openSetChooser(anchor, g, rel, from, opts) {
    if (openPop && openPop.anchor === anchor) { closePop(); return; }
    closePop();
    const N = slotCount();
    const cross = rel === "other";
    const cam = camNow();
    const rows = g.items.map((r) => {
      const n = slotOf(r);
      const why = !n ? "This backup didn't record its slot"
        : n > N ? "Your " + camName() + " has " + N + " slots, so there's no Slot " + n
          : (!isMock() && cam.readOnly === true) ? "FujiLit only reads this camera for now" : null;
      const b = el("button", { class: "fl-popover-item u7-choice" + (why ? " is-blocked" : ""), type: "button", disabled: why ? true : null },
        el("span", { class: "u7-choice-slot", text: n ? "Slot " + n : "Slot ?" }),
        el("span", { class: "u7-choice-main" },
          el("span", { class: "u7-choice-name u7-verbatim", text: r.name || "Untitled" }),
          why ? el("span", { class: "u7-choice-why", text: why }) : null),
        filmBadge(r.filmSim, { compact: true }));
      b.addEventListener("click", () => {
        const pop = openPop;
        openPop = null;
        if (pop) { try { pop.close(false); } catch (_) { /* gone */ } }
        if (cross) reviewBackup(r, n);
        else confirmPutBack(anchor, r, opts && opts.onPutBack);
      });
      return b;
    });
    const msg = cross
      ? "Made on " + withArticle(from) + ". Some settings may not carry over. Each slot opens the load review first."
      : "From before loading, " + dayLabel(g.at) + ". You'll confirm before anything changes.";
    anchor.setAttribute("aria-expanded", "true");
    const handle = showPop(anchor, (cross ? "Load a slot from the backup of " : "Put back from the backup of ") + dayLabel(g.at),
      [el("p", { class: "u7-pop-title", text: cross ? "Load which slot?" : "Put back which slot?" }),
        el("p", { class: "u7-pop-msg" + (cross ? " is-caution" : ""), text: msg }),
        el("div", { class: "u7-choices", role: "group", "aria-label": "Slots in this backup" }, rows)],
      () => anchor.setAttribute("aria-expanded", "false"));
    handle.anchor = anchor;
    handle.el.classList.add("u7-chooser");
  }

  /** A backup from another body: stage it on its slot and open the review for that slot only.
      Nothing is written until the review's own Load button; Cancel takes the staging back. */
  function reviewBackup(r, n) {
    const fl = F();
    const B = fl.bag;
    if (!B || typeof B.add !== "function" || !n) { toast("The Camera bag isn't available yet."); return; }
    const sim = recipeToSim(r);
    sim.id = sim.simId = "backup:" + r.id;
    sim.name = r.name || "Slot " + n;
    sim.images = [];
    const wasEmpty = !(typeof B.items === "function" && B.items().length);
    const it = B.add(sim, n);
    if (!it) return;
    if (it.slot !== n && typeof B.move === "function") B.move(sim.id, n);
    const load = fl.components && fl.components.load;
    // Cancel takes back exactly what this staged, and closes the bag if it opened only for this.
    const undo = () => {
      try { B.remove(sim.id); } catch (_) { /* gone already */ }
      if (wasEmpty && /^#\/bag/.test(location.hash) && typeof fl.closeBag === "function") { try { fl.closeBag(); } catch (_) { /* ignore */ } }
    };
    try {
      if (load && typeof load.open === "function") load.open({ only: [n], reason: "swap", note: "From a backup made on " + (r.model ? withArticle(r.model) : "another camera") + ".", onCancel: undo });
      else if (typeof fl.openBag === "function") fl.openBag();
    } catch (_) { undo(); toast("Couldn't open the review. Open the Camera bag to load."); }
  }

  // Turn a library recipe into something the bag (and sim page) understand.
  function recipeToSim(r) {
    const images = Array.isArray(r.images) && r.images.length ? r.images : (r.image ? [{ src: r.image, thumb: r.image }] : []);
    const sim = Object.assign(clone(r), { recipe: clone(r), images, savedId: r.id });
    sim.id = r.simId || r.id;
    sim.simId = r.simId || r.id;
    return sim;
  }

  // Demo data used only in mock mode when the shell's mock layer has none.
  const base = { monoWC: 0, monoMG: 0, grainRoughness: "Off", grainSize: null, smoothSkin: "Off", kelvin: null, dRangePriority: "Off", clarity: 0, notes: "" };
  const mk = (o) => Object.assign({}, base, o);
  const DEMO_SLOTS = [
    { slot: 1, name: "Portra  800", recipe: mk({ filmSim: "Classic Neg." }) },
    { slot: 2, name: "ALPINE NEGATIVE", recipe: mk({ filmSim: "Classic Chrome" }) },
    { slot: 3, name: "Kodak ultramax 400", recipe: mk({ filmSim: "Classic Chrome" }) },
    { slot: 4, name: "Summer Chrome", recipe: mk({ filmSim: "Classic Chrome" }) },
    { slot: 5, name: "Warm Film", recipe: mk({ filmSim: "Classic Chrome" }) },
    { slot: 6, name: "Rainny Day", recipe: mk({ filmSim: "Classic Neg." }) },
    { slot: 7, name: "Night Fujifilm", recipe: mk({ filmSim: "Classic Neg." }) },
  ];
  const D = Date.now();
  const DEMO_LIBRARY = [
    mk({ id: "demo-ekta", name: "Thommy's Ektachrome", filmSim: "Classic Chrome", tags: [], source: "Fuji X Weekly", sourceUrl: "https://fujixweekly.com/demo/ektachrome", createdAt: D - 864e5, updatedAt: D - 864e5 }),
    mk({ id: "demo-bronze", name: "Vintage Bronze", filmSim: "Classic Neg.", tags: [], source: "Fuji X Weekly", sourceUrl: "https://fujixweekly.com/demo/bronze", createdAt: D - 864e5 * 2, updatedAt: D - 864e5 * 2 }),
    mk({ id: "demo-portra", name: "Portra  800", filmSim: "Classic Neg.", tags: [], source: "Camera C1", createdAt: D - 864e5 * 3, updatedAt: D - 864e5 * 3 }),
    mk({ id: "demo-kentmere", name: "Kentmere Pan 400", filmSim: "Acros+R", tags: [], source: "Fuji X Weekly", sourceUrl: "https://fujixweekly.com/demo/kentmere", createdAt: D - 864e5 * 5, updatedAt: D - 864e5 * 5 }),
    mk({ id: "demo-reala", name: "Golden Hour Reala", filmSim: "Reala Ace", tags: [], source: "Fuji X Weekly", sourceUrl: "https://fujixweekly.com/demo/reala", createdAt: D - 864e5 * 8, updatedAt: D - 864e5 * 8 }),
  ];

  // The shell reloads the library after every change anywhere (hearts, imports, backups): follow it.
  (function followRecipes() {
    const fl = window.FujiLit;
    if (fl && typeof fl.on === "function") { fl.on("recipes", (list) => { if (Array.isArray(list)) ingest(list.slice()); }); return; }
    setTimeout(followRecipes, 50);
  })();

  window.FujiLitU7 = {
    el, icon, stock, stockTab, filmBadge, rebate, photo, stockTile, isMock, toast, go, sleep, clone,
    apiGet, apiPost, lib, loadLibrary, saveRecipe, removeRecipe, isBackup, fromCamera, slotOf,
    backupList, confirmPutBack, closePop, dayLabel, ago, recipeToSim, DEMO_SLOTS, MINUS, lastSlots: null,
  };

  // ------------------------------------------------------------------
  // My Sims view
  // ------------------------------------------------------------------
  // One library (review P1-3). Everything you keep lives here; the heart is how you keep a sim, and
  // Favorites is the first filter (with the "On your camera" strip from views/favorites.js).
  // Three tabs, Favorites first and the default (review P1-2). "All" is gone: it was the same set as
  // Favorites. The page always opens on Favorites unless the address names another tab.
  const FILTERS = [
    { id: "favorites", label: "Favorites" },
    { id: "camera", label: "From my camera" },
    { id: "backups", label: "Backups" },
  ];
  const DEFAULT_FILTER = "favorites";
  const OLD_FILTER = { saved: "favorites", all: "favorites" };
  const view = { root: null, filter: DEFAULT_FILTER, q: "", error: false, loaded: false, removing: new Set() };
  try { localStorage.removeItem("fujilit.mySims.filter"); } catch (_) { /* ignore */ }
  const paramFilter = (params) => (params && (params.show || params.filter)) || null;

  function matchesQuery(r, q) {
    if (!q) return true;
    const hay = [r.name, r.filmSim, r.source, r.look, ...(r.tags || [])].filter(Boolean).join(" ").toLowerCase();
    return q.toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
  }
  function hasTag(r, tag) { return !!r && Array.isArray(r.tags) && r.tags.some((t) => String(t).toLowerCase() === tag); }
  function isFav(r) { return hasTag(r, "favorite") && !isBackup(r); }
  function fromCameraAny(r) { return fromCamera(r) || (isFav(r) && r.favKind === "camera"); }
  function inFilter(r, f) {
    if (f === "backups") return isBackup(r);
    if (isBackup(r)) return false;
    if (f === "favorites") return isFav(r);
    if (f === "camera") return fromCameraAny(r);
    return true;
  }
  function counts(items) {
    const c = { favorites: 0, camera: 0, backups: 0 };
    for (const r of items) for (const f of FILTERS) if (f.id !== "backups" && inFilter(r, f.id)) c[f.id]++;
    // Backups count sets (one per load), not the slots inside them (review round 3, P2-2).
    c.backups = groupBackups(items).length;
    return c;
  }
  const favApi = () => { const fv = F().favorites; return fv && typeof fv.add === "function" && typeof fv.remove === "function" ? fv : null; };
  const panelApi = () => { const fv = F().favorites; return fv && fv.panel && typeof fv.panel.mount === "function" ? fv.panel : null; };
  function bagHas(r) {
    const b = F().bag;
    if (!b || typeof b.items !== "function") return null;
    try {
      const id = r.simId || r.id;
      const hit = b.items().find((x) => (x.simId || x.id || (x.sim && (x.sim.simId || x.sim.id))) === id);
      return hit || null;
    } catch (_) { return null; }
  }
  function slotLabelOf(entry) { const s = entry && (entry.slot || (entry.sim && entry.sim.slot)); return s ? "C" + s : ""; }

  function addToCamera(r, btn) {
    const b = F().bag;
    if (!b || typeof b.add !== "function") { toast("The Camera bag isn't available yet."); return; }
    try {
      const res = b.add(recipeToSim(r));
      if (res && typeof res.then === "function") res.then(() => renderGrid()).catch(() => {});
      else renderGrid();
    } catch (e) { toast(friendly(e, "add it to the Camera bag")); }
    if (btn) btn.blur();
  }
  async function remove(r) {
    // A favorite goes through the Favorites store, so every heart in the app stays in step (and Undo works).
    const fv = favApi();
    if (fv && isFav(r)) { try { await fv.remove(r.id); } catch (_) { /* the store reports it */ } return; }
    view.removing.add(r.id);
    renderGrid();
    try {
      await removeRecipe(r);
      // Named, not "Removed from My Sims": the only removal words are the heart's and the bag's (round 3, P2-7).
      toast("Removed " + (r.name ? "“" + r.name + "”" : "it"));
      const fl = F();
      if (typeof fl.loadRecipes === "function") fl.loadRecipes();
    } catch (e) {
      toast(friendly(e, "remove it"));
    } finally {
      view.removing.delete(r.id);
      renderGrid();
    }
  }
  const heartBusy = new Set();
  async function toggleHeart(r) {
    const fv = favApi();
    if (!fv || heartBusy.has(r.id)) return;
    heartBusy.add(r.id);
    try {
      if (isFav(r)) await fv.remove(r.id);
      else await fv.add(r);
    } catch (_) { /* the store reports it */ }
    finally { heartBusy.delete(r.id); }
  }

  function tile(r) {
    const s = stock(r.filmSim);
    const inBag = bagHas(r);
    const n = slotOf(r);
    const fv0 = favApi();
    const fav = fv0 && typeof fv0.has === "function" && r.id ? fv0.has(r.id) : isFav(r);
    const origin = fromCameraAny(r) ? (n ? "From Slot " + n + " on your camera" : "From your camera")
      : r.source === "Screenshot" || r.favKind === "import" ? "Imported" : fav ? "Favorite" : "In My Sims";
    const open = () => go("#/sim/" + encodeURIComponent(r.simId));
    const canOpen = !!r.simId && !String(r.simId).startsWith("live:"); // catalog sims carry simId; camera saves have no product page
    const add = el("button", { class: "btn-round is-add u7-round" + (inBag ? " is-on" : ""), type: "button",
      "aria-label": inBag ? "In Camera bag" + (slotLabelOf(inBag) ? ", " + slotLabelOf(inBag) : "") : "Add " + (r.name || "sim") + " to Camera",
      title: inBag ? "In Camera bag" : "Add to Camera", disabled: inBag ? true : null }, icon(inBag ? "check" : "plus"));
    add.addEventListener("click", (e) => { e.stopPropagation(); addToCamera(r, add); });
    // The heart keeps a sim (and un-hearting a favorite removes it, with Undo). Records kept for another
    // reason (saved from the camera, imported) also get a plain remove.
    const heart = favApi() ? el("button", { class: "btn-round u7-round u7-heart fl-heart", type: "button", "aria-pressed": fav ? "true" : "false",
      "aria-label": fav ? "Remove " + (r.name || "sim") + " from Favorites" : "Add " + (r.name || "sim") + " to Favorites",
      title: fav ? "Remove from Favorites" : "Add to Favorites" }, icon("heart")) : null;
    if (heart) heart.addEventListener("click", (e) => { e.stopPropagation(); toggleHeart(r); });
    const rm = fav && heart ? null : el("button", { class: "btn-round u7-round u7-round-remove", type: "button", "aria-label": "Remove " + (r.name || "sim") + " from My Sims", title: "Remove from My Sims" }, icon("remove"));
    if (rm) rm.addEventListener("click", (e) => { e.stopPropagation(); remove(r); });
    const ph = photo({ src: r.image || (r.images && r.images[0] && (r.images[0].thumb || r.images[0].src)), filmSim: r.filmSim, name: null, width: 320, cls: "u7-photo-32", color: r.color });
    const art = el("article", { class: "u7-card" + (view.removing.has(r.id) ? " is-removing" : ""), "data-id": r.id },
      el("div", { class: "u7-card-media" },
        canOpen ? el("button", { class: "u7-card-open", type: "button", "aria-label": "Open " + (r.name || "sim"), onclick: open }, ph) : ph,
        heart ? el("div", { class: "u7-card-heart" }, heart) : null,
        el("div", { class: "u7-card-actions" }, rm, noUsb() ? null : add),
        inBag && slotLabelOf(inBag) ? el("span", { class: "u7-card-slot u7-edge", text: slotLabelOf(inBag) }) : null),
      rebate(r.filmSim),
      el("h3", { class: "u7-card-name u7-verbatim", text: r.name || "Untitled" }),
      el("p", { class: "u7-card-sub", text: r.look || origin }));
    art.style.setProperty("--tab-main", s.main);
    return art;
  }

  function skeleton(n) {
    const g = el("div", { class: "u7-grid", "aria-hidden": "true" });
    for (let i = 0; i < n; i++) {
      g.appendChild(el("div", { class: "u7-card u7-skel" }, el("div", { class: "u7-photo u7-photo-32" }), el("div", { class: "u7-rebate" }),
        el("div", { class: "u7-skel-bar" }), el("div", { class: "u7-skel-bar is-short" })));
    }
    return g;
  }

  function wholeEmpty(title, body, action) {
    // The shell's one empty state (.fl-empty, review P2-8); the local block only if it isn't there.
    const fl = F();
    if (typeof fl.emptyState === "function") {
      try { return fl.emptyState({ icon: "favorites", title, text: body || null, action: action || null }); } catch (_) { /* local below */ }
    }
    return el("div", { class: "u7-empty" }, el("span", { class: "u7-empty-icon" }, icon("stack")),
      el("p", { class: "u7-empty-title", text: title }), body ? el("p", { class: "u7-empty-body", text: body }) : null, action || null);
  }

  let gridHost = null, segHost = null, countHost = null;
  function renderGrid() {
    if (!gridHost) return;
    const items = lib.items;
    if (view.error) {
      gridHost.replaceChildren(wholeEmpty("FujiLit's service isn't running. Close FujiLit and open it again.", null,
        el("button", { class: "btn", type: "button", onclick: () => refresh(true) }, icon("refresh"), "Try again")));
      return;
    }
    if (!items) { gridHost.replaceChildren(skeleton(8)); return; }
    renderSeg(items);
    const shown = items.filter((r) => inFilter(r, view.filter) && matchesQuery(r, view.q));
    const nonBackup = items.filter((r) => !isBackup(r));
    const panel = panelApi();
    if (view.filter !== "favorites" && panel && panelShown) { panelShown = false; try { panel.hide(); } catch (_) { /* ignore */ } }
    if (view.filter === "favorites" && panel) {
      // The Favorites panel: "On your camera" strip plus the reorderable grid (views/favorites.js).
      countHost.textContent = shown.length === 1 ? "1 favorite" : shown.length + " favorites";
      const host = gridHost.querySelector(":scope > .u7-favhost") || el("div", { class: "u7-favhost" });
      if (host.parentNode !== gridHost) gridHost.replaceChildren(host);
      try { panel.setQuery(view.q); panel.mount(host); panelShown = true; } catch (e) { console.error(e); }
      return;
    }
    if (view.filter === "backups") {
      countHost.textContent = "";
      if (view.q) {
        const list = backupList(shown, { onPutBack: () => renderGrid() });
        if (!shown.length) list.replaceChildren(inlineEmpty("No backups match “" + view.q + "”."));
        gridHost.replaceChildren(list);
      } else gridHost.replaceChildren(backupList(items, { onPutBack: () => renderGrid() }));
      return;
    }
    countHost.textContent = shown.length === 1 ? "1 sim" : shown.length + " sims";
    if (!nonBackup.length) {
      gridHost.replaceChildren(wholeEmpty("Nothing in My Sims yet", "Tap the heart on any sim to keep it here.",
        el("button", { class: "btn btn-accent", type: "button", onclick: () => go("#/browse") }, "Browse Sims")));
      return;
    }
    if (!shown.length) {
      const msg = view.q ? "Nothing in My Sims matches “" + view.q + "”." :
        view.filter === "camera" ? "Nothing from your camera yet. Keep any slot from My Camera, or heart it on the Favorites strip, to see it here." :
          view.filter === "favorites" ? "No favorites yet. Tap the heart on any sim to keep it here." :
            "Nothing here yet. Tap the heart on any sim to keep it here.";
      gridHost.replaceChildren(inlineEmpty(msg),
        view.q ? el("button", { class: "btn btn-plain", type: "button", text: "Clear search", onclick: () => { view.q = ""; searchInput.value = ""; renderGrid(); } }) : null);
      return;
    }
    gridHost.replaceChildren(el("div", { class: "u7-grid" }, shown.map(tile)));
  }

  function renderSeg(items) {
    if (!segHost) return;
    const c = items ? counts(items) : null;
    segHost.replaceChildren(...FILTERS.map((f) => {
      const b = el("button", { class: "fl-seg-btn u7-seg-btn", type: "button", role: "tab", "aria-selected": String(view.filter === f.id), tabindex: view.filter === f.id ? "0" : "-1", "data-f": f.id },
        f.label, c && c[f.id] ? el("span", { class: "u7-seg-count", text: String(c[f.id]) }) : null);
      b.addEventListener("click", () => setFilter(f.id));
      return b;
    }));
  }
  function setFilter(id, fromRoute) {
    id = OLD_FILTER[id] || id;
    if (!FILTERS.some((f) => f.id === id)) return;
    const changed = view.filter !== id;
    view.filter = id;
    renderGrid();
    if (fromRoute) return;
    const b = segHost && segHost.querySelector('[data-f="' + id + '"]'); if (b) b.focus();
    // Keep the address in step, so Back, reload and links land on the same filter.
    const fl = F();
    const want = "#/my-sims" + (id === DEFAULT_FILTER ? "" : "?show=" + id);
    if (changed && fl.route && typeof fl.route.replace === "function" && /^#\/my-sims/.test(location.hash) && location.hash !== want) {
      try { fl.route.replace(want); } catch (_) { /* ignore */ }
    }
  }
  function filterFromParams(params) {
    setFilter(paramFilter(params) || DEFAULT_FILTER, true);
  }
  let panelShown = false;

  let searchInput = null;
  function build(root) {
    view.root = root;
    root.classList.add("u7-view", "u7-mysims");
    searchInput = el("input", { class: "u7-search-input", type: "search", placeholder: "Search My Sims", "aria-label": "Search My Sims", autocomplete: "off", spellcheck: "false" });
    let t = 0;
    searchInput.addEventListener("input", () => { clearTimeout(t); t = setTimeout(() => { view.q = searchInput.value.trim(); renderGrid(); }, 120); });
    searchInput.addEventListener("search", () => { if (!searchInput.value && view.q) { view.q = ""; renderGrid(); } });
    searchInput.addEventListener("keydown", (e) => { if (e.key === "Escape" && searchInput.value) { e.stopPropagation(); searchInput.value = ""; view.q = ""; renderGrid(); } });
    segHost = el("div", { class: "fl-seg u7-seg", role: "tablist", "aria-label": "Show" });
    segHost.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
      const i = FILTERS.findIndex((f) => f.id === view.filter);
      const j = (i + (e.key === "ArrowRight" ? 1 : FILTERS.length - 1)) % FILTERS.length;
      e.preventDefault(); setFilter(FILTERS[j].id);
    });
    countHost = el("span", { class: "u7-caption u7-count", "aria-live": "polite" });
    gridHost = el("div", { class: "u7-gridhost" });
    root.replaceChildren(
      el("header", { class: "u7-head" },
        el("h1", { class: "u7-title", text: "My Sims" }),
        el("div", { class: "u7-toolbar" }, segHost,
          el("label", { class: "u7-search" }, icon("search"), searchInput), countHost)),
      gridHost);
    renderSeg(null);
    renderGrid();
  }

  async function refresh(force) {
    view.error = false;
    if (force) renderGrid();
    try { await loadLibrary(force); } catch (_) { view.error = true; }
    renderGrid();
  }

  lib.listeners.add(() => { if (view.root && view.root.isConnected) renderGrid(); });

  let lastShow = 0;
  function register() {
    const fl = window.FujiLit;
    const def = {
      render(elRoot, params) {
        const sp = paramFilter(params);
        const id = sp ? (OLD_FILTER[sp] || sp) : DEFAULT_FILTER;
        view.filter = FILTERS.some((f) => f.id === id) ? id : DEFAULT_FILTER;
        build(elRoot); lastShow = Date.now(); refresh(true);
      },
      // Same page, new query (?show=favorites): switch the filter without rebuilding.
      update(elRoot, params) {
        if (!view.root || view.root !== elRoot || !elRoot.firstChild) { def.render(elRoot, params); return; }
        filterFromParams(params);
      },
      show() {
        if (view.filter === "favorites") renderGrid();
        if (Date.now() - lastShow < 500) return; lastShow = Date.now(); refresh(true);
      },
      hide() { closePop(); const p = panelApi(); if (p && panelShown) { panelShown = false; try { p.hide(); } catch (_) { /* ignore */ } } },
    };
    fl.registerView("#/my-sims", def);
    const live = () => view.root && view.root.isConnected;
    if (fl.saved && typeof fl.saved.on === "function") fl.saved.on(() => { if (live()) refresh(true); });
    if (fl.bag && typeof fl.bag.on === "function") fl.bag.on(() => { if (live() && view.filter !== "favorites") renderGrid(); });
    // Hearts change before the library reloads: repaint the tiles from the Favorites store right away.
    if (typeof fl.on === "function") fl.on("favorites", () => { if (live() && view.filter !== "favorites") renderGrid(); });
    // A different body: backups re-check where they came from, tiles drop "+" on a body with no USB slots.
    let bodySig = null;
    if (typeof fl.on === "function") fl.on("camera", () => {
      const c = camNow();
      const sig = [c.model, c.support, c.state, c.slotCount, c.known, connectedNow()].join("|");
      if (sig === bodySig) return;
      bodySig = sig;
      if (live() && view.filter !== "favorites") renderGrid();
    });
  }

  function whenReady(fn) {
    if (window.FujiLit && typeof window.FujiLit.registerView === "function") { fn(); return; }
    let tries = 0;
    const iv = setInterval(() => {
      if (window.FujiLit && typeof window.FujiLit.registerView === "function") { clearInterval(iv); fn(); }
      else if (++tries > 200) clearInterval(iv); // ~10s: no shell, stay a no-op
    }, 50);
  }
  whenReady(register);
})();
