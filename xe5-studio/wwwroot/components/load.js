/* FujiLit — Load onto camera (U6). Review sheet with a per-slot diff, backup first, then one write per slot
   in slot order, progress on the slot strip, the "Loaded" moment, Undo and Put back through a confirm popover,
   and every problem state from DESIGN.md section 5 B.
   Rules: every load goes through the review sheet; the red Load button is never default-focused and Enter
   never triggers it; every restore is named and confirmed by a click. Nothing writes automatically. */
(function () {
  "use strict";

  const FL = window.FujiLit || (window.FujiLit = {});
  FL.components = FL.components || {};

  const MINUS = "−";
  const K = () => (FL.components.bag && FL.components.bag.kit) || null;

  // ------------------------------------------------------------------
  // Small helpers (fallbacks in case bag.js is missing)
  // ------------------------------------------------------------------
  function h(tag, attrs, ...kids) {
    const k = K();
    if (k) return k.h(tag, attrs, ...kids);
    const el = document.createElement(tag);
    for (const [a, v] of Object.entries(attrs || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (a === "class") el.className = v; else if (a === "text") el.textContent = v;
      else if (a.startsWith("on") && typeof v === "function") el.addEventListener(a.slice(2), v);
      else el.setAttribute(a, v === true ? "" : String(v));
    }
    for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) el.appendChild(typeof kid === "string" || typeof kid === "number" ? document.createTextNode(String(kid)) : kid);
    return el;
  }
  const SVGNS = "http://www.w3.org/2000/svg";
  function s(tag, attrs, ...kids) {
    const el = document.createElementNS(SVGNS, tag);
    for (const [a, v] of Object.entries(attrs || {})) if (v !== null && v !== undefined) el.setAttribute(a, String(v));
    for (const kid of kids.flat()) if (kid) el.appendChild(kid);
    return el;
  }
  const ICONS = {
    chevron: '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="m9 6 6 6-6 6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    check: '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="m6 12.5 4 4 8-9" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    warn: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 3.5 2.5 20h19z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M12 10v4.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><circle cx="12" cy="17.2" r="1" fill="currentColor"/></svg>',
    unplug: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M9 3v4M15 3v4M7 7h10v4a5 5 0 0 1-10 0zM12 16v5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M4 4l16 16" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
  };
  function icon(name) { const t = document.createElement("template"); t.innerHTML = ICONS[name]; return t.content.firstChild; }
  function toast(msg, opts) { try { if (typeof FL.toast === "function") FL.toast(msg, opts); } catch (_) { /* HUD optional */ } }
  // replaceChildren() would print "null" for skipped parts.
  const fill = (el, ...nodes) => el.replaceChildren(...nodes.flat().filter((n) => n !== null && n !== undefined && n !== false));
  const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const demo = () => !!(FL.state && FL.state.demo);
  function listWords(nums) { return nums.length === 1 ? String(nums[0]) : nums.slice(0, -1).join(", ") + " and " + nums[nums.length - 1]; }
  function slotsWord(nums) { return nums.length === 1 ? `Slot ${nums[0]}` : `Slots ${listWords(nums)}`; }
  // "an X-S20", "an X-E5", "a GFX100S": the article follows how the model name is said, letter by letter.
  function withArticle(model) { const m = String(model || "").trim(); return (/^[AEFHILMNORSX]/i.test(m) ? "an " : "a ") + m; }
  // Put back: one button for every write FujiLit undoes (review P2-7, P2-10). "Put back both", "Put back all 3".
  function putBackWord(c) { return c <= 1 ? "Put back" : c === 2 ? "Put back both" : `Put back all ${c}`; }

  // ------------------------------------------------------------------
  // Settings: formatting, the diff rows, what can't be written
  // ------------------------------------------------------------------
  function signed(v) {
    if (v === null || v === undefined || v === "") return null;
    const n = Number(v);
    if (Number.isNaN(n)) return String(v);
    if (n === 0) return "0";
    const a = Math.abs(n);
    return (n > 0 ? "+" : MINUS) + (Number.isInteger(a) ? String(a) : a.toFixed(1));
  }
  const isMono = (sim) => !!sim && /^(Acros|Monochrome)/.test(sim);
  const grainText = (r) => (!r.grainRoughness ? null : r.grainRoughness === "Off" ? "Off" : r.grainSize ? `${r.grainRoughness}, ${r.grainSize}` : r.grainRoughness);
  const wbText = (r) => (!r.wbMode ? null : r.wbMode === "Kelvin" && r.kelvin ? `${r.kelvin}K` : r.wbMode);
  const monoText = (r) => (!isMono(r.filmSim) ? "Not used" : r.monoWC == null && r.monoMG == null ? null : `WC ${signed(r.monoWC) ?? "?"}, MG ${signed(r.monoMG) ?? "?"}`);

  // Order follows the sim page: Look, then Tone.
  const DIFF_ROWS = [
    { label: "Film simulation", fields: ["filmSim"], text: (r) => r.filmSim },
    { label: "Monochromatic color", fields: ["monoWC", "monoMG"], text: monoText, when: (a, b) => isMono(a && a.filmSim) || isMono(b && b.filmSim) },
    { label: "Grain effect", fields: ["grainRoughness", "grainSize"], text: grainText },
    { label: "Color chrome effect", fields: ["colorChrome"], text: (r) => r.colorChrome },
    { label: "Color chrome FX blue", fields: ["colorChromeFxBlue"], text: (r) => r.colorChromeFxBlue },
    { label: "Smooth skin effect", fields: ["smoothSkin"], text: (r) => r.smoothSkin },
    { label: "White balance", fields: ["wbMode", "kelvin"], text: wbText },
    { label: "White balance red", fields: ["wbRed"], scale: [-9, 9, 1] },
    { label: "White balance blue", fields: ["wbBlue"], scale: [-9, 9, 1] },
    { label: "Dynamic range", fields: ["dynamicRange"], text: (r) => r.dynamicRange },
    { label: "D range priority", fields: ["dRangePriority"], text: (r) => r.dRangePriority },
    { label: "Highlight", fields: ["highlight"], scale: [-2, 4, 0.5] },
    { label: "Shadow", fields: ["shadow"], scale: [-2, 4, 0.5] },
    { label: "Color", fields: ["color"], scale: [-4, 4, 1] },
    { label: "Sharpness", fields: ["sharpness"], scale: [-4, 4, 1] },
    { label: "High ISO NR", fields: ["highIsoNR"], scale: [-4, 4, 1] },
    { label: "Clarity", fields: ["clarity"], scale: [-5, 5, 1] },
  ];
  const FIELD_LABELS = {
    filmSim: "Film simulation", monoWC: "Monochromatic color WC", monoMG: "Monochromatic color MG", grainRoughness: "Grain effect",
    grainSize: "Grain size", colorChrome: "Color chrome effect", colorChromeFxBlue: "Color chrome FX blue", smoothSkin: "Smooth skin effect",
    wbMode: "White balance", kelvin: "Color temperature", wbRed: "White balance red", wbBlue: "White balance blue",
    dynamicRange: "Dynamic range", dRangePriority: "D range priority", highlight: "Highlight", shadow: "Shadow", color: "Color",
    sharpness: "Sharpness", highIsoNR: "High ISO NR", clarity: "Clarity", name: "Name",
  };
  const RECIPE_FIELDS = Object.keys(FIELD_LABELS).filter((f) => f !== "name");
  function fieldValue(f, v) {
    if (v === null || v === undefined) return "Unknown";
    if (f === "kelvin") return `${v}K`;
    if (typeof v === "number") return signed(v);
    return String(v);
  }
  function cell(row, r, unknown) {
    if (!r) return { text: "Not read yet", missing: true };
    if (unknown && row.fields.some((f) => unknown.includes(f))) return { text: "Unknown", missing: true };
    if (row.scale) { const v = r[row.fields[0]]; return v == null ? { text: "Unknown", missing: true } : { text: signed(v), num: Number(v) }; }
    const t = row.text(r);
    return t == null ? { text: "Unknown", missing: true } : { text: String(t) };
  }

  let codecCache = null;
  async function codec() {
    const st = FL.state && FL.state.codec;
    const model = (() => { const k = K(); const c = k && k.camera ? k.camera() : null; return (c && c.model) || null; })();
    const fits = (c) => !model || !c.model || c.model === model;
    if (st && st.writable && Object.keys(st.writable).length && fits(st)) return st;
    if (codecCache && fits(codecCache)) return codecCache;
    const api = FL.api || {};
    try {
      if (typeof api.codec === "function") codecCache = await api.codec();
      else if (typeof api.get === "function") codecCache = await api.get("/api/codec");
    } catch (_) { codecCache = null; }
    return codecCache || { writable: {} };
  }
  // Has FujiLit loaded onto this body before (review P1-2)? The service says so with `verified` (per model and
  // firmware). The demo codec has no such field, so there a body counts as tried only when its support is
  // "confirmed" (the X-E5), as on the real service. Said before the red button, in demo too.
  function unverifiedBody(cdc) {
    if (!cdc || !cdc.model) return false;
    if (cdc.verified === true) return false;
    if (cdc.verified === false) return true;
    return cdc.support !== "confirmed";
  }
  function bodyLabel(cdc) { return (cdc && (cdc.displayName || cdc.model)) || camName(); }
  // Settings FujiLit can't write yet; they are skipped and set by hand.
  function unwritable(recipe, writable) {
    if (!recipe || !writable || !Object.keys(writable).length) return [];
    const out = [];
    for (const f of RECIPE_FIELDS) {
      const v = recipe[f];
      if (v === null || v === undefined) continue;
      if (f === "kelvin" && recipe.wbMode !== "Kelvin") continue;
      if ((f === "monoWC" || f === "monoMG") && !isMono(recipe.filmSim)) continue;
      if (f === "grainSize" && recipe.grainRoughness === "Off") continue;
      const allowed = writable[f];
      if (!allowed || !allowed.some((a) => String(a) === String(v))) out.push({ field: f, value: v });
    }
    return out;
  }
  // What the connected body itself can't take (camera().capabilities). Neutral values (Off, 0) for a setting the
  // body doesn't have are dropped by the service, so they aren't listed.
  function capabilityGaps(recipe) {
    const k = K();
    const cam = k && k.camera ? k.camera() : null;
    const caps = cam && cam.capabilities;
    if (!recipe || !caps || typeof caps !== "object") return [];
    const name = (k.cameraName && k.cameraName()) || "camera";
    const out = [];
    const settings = Array.isArray(caps.settings) && caps.settings.filter((f) => RECIPE_FIELDS.includes(f)).length >= 4 ? caps.settings : null;
    for (const f of RECIPE_FIELDS) {
      const v = recipe[f];
      if (v === null || v === undefined) continue;
      if (f === "kelvin" && recipe.wbMode !== "Kelvin") continue;
      if ((f === "monoWC" || f === "monoMG") && !isMono(recipe.filmSim)) continue;
      if (f === "grainSize" && recipe.grainRoughness === "Off") continue;
      const neutral = v === 0 || v === "Off";
      if (settings && !settings.includes(f)) { if (!neutral) out.push({ field: f, value: v, reason: `Your ${name} doesn't have this setting.` }); continue; }
      if (f === "filmSim" && Array.isArray(caps.filmSims) && caps.filmSims.length && !caps.filmSims.includes(v)) out.push({ field: f, value: v, reason: `Your ${name} doesn't have this film simulation.` });
      if (f === "wbMode" && Array.isArray(caps.wbModes) && caps.wbModes.length && !caps.wbModes.includes(v)) out.push({ field: f, value: v, reason: `Your ${name} doesn't have this white balance.` });
    }
    (Array.isArray(caps.unavailable) ? caps.unavailable : []).forEach((u) => {
      if (!u || !u.field || out.some((o) => o.field === u.field)) return;
      const v = recipe[u.field];
      if (v === null || v === undefined) return;
      if (u.value != null && String(u.value) !== String(v)) return;
      if (u.value == null && (v === 0 || v === "Off")) return;
      out.push({ field: u.field, value: v, reason: u.reason || null });
    });
    return out;
  }
  function byHandFor(recipe, writable) {
    const gaps = capabilityGaps(recipe);
    const rest = unwritable(recipe, writable).filter((u) => !gaps.some((g) => g.field === u.field));
    return gaps.concat(rest);
  }

  // ------------------------------------------------------------------
  // The engraved scale in diff mode (U2's scale when it is there)
  // ------------------------------------------------------------------
  function scaleDiff(opts) {
    const S = FL.components.scale;
    const fn = typeof S === "function" ? S : S && (S.diff || S.create || S.render);
    if (typeof fn === "function") {
      try {
        const node = fn.call(S, Object.assign({ size: "review", animate: !reduced(), animateDelay: (opts.index || 0) * 30, field: opts.field }, opts));
        if (node instanceof Node) return node;
      } catch (_) { /* fall back to our own */ }
    }
    return ownScale(opts);
  }
  function ownScale({ label, from, to, min, max, step, index }) {
    const W = 160, PAD = 4, span = W - PAD * 2;
    const x = (v) => PAD + ((Math.min(max, Math.max(min, v)) - min) / (max - min)) * span;
    const ticks = [];
    const tickStep = step < 1 ? 0.5 : 1;
    for (let v = min; v <= max + 1e-9; v += tickStep) {
      const vv = Math.round(v * 10) / 10;
      const zero = vv === 0, whole = Number.isInteger(vv);
      const th = zero ? 12 : whole ? 8 : 5;
      ticks.push(s("rect", { x: (x(vv) - (zero ? 0.75 : 0.5)).toFixed(2), y: 20 - th, width: zero ? 1.5 : 1, height: th, class: "fjb-tick" }));
    }
    const parts = [s("g", null, ticks)];
    const hasFrom = typeof from === "number" && !Number.isNaN(from);
    if (hasFrom && from !== to) {
      const a = Math.min(x(from), x(to)), b = Math.max(x(from), x(to));
      parts.push(s("rect", { x: a.toFixed(2), y: 12.5, width: (b - a).toFixed(2), height: 1, class: "fjb-scale-rule" }));
    }
    if (hasFrom) parts.push(s("rect", { x: (x(from) - 1.5).toFixed(2), y: 6.5, width: 3, height: 13, rx: 1, class: "fjb-marker-was" }));
    const now = s("g", { class: "fjb-marker-new" },
      s("circle", { cx: 0, cy: 2.5, r: 2, class: "fjb-marker-dot" }),
      s("rect", { x: -1.5, y: 6, width: 3, height: 14, rx: 1, class: "fjb-marker-fill" }));
    const start = hasFrom ? x(from) : x(to);
    now.style.transform = `translateX(${x(to)}px)`;
    if (!reduced() && hasFrom && from !== to) {
      now.style.transform = `translateX(${start}px)`;
      now.dataset.to = String(x(to));
      now.dataset.delay = String((index || 0) * 30);
    }
    parts.push(now);
    const rangeTxt = `range ${signed(min)} to ${signed(max)}`;
    const aria = hasFrom ? `${label} ${signed(from)} now, ${signed(to)} after loading, ${rangeTxt}` : `${label} ${signed(to)} after loading, ${rangeTxt}`;
    return h("span", { class: "fjb-scale", role: "img", "aria-label": aria },
      s("svg", { viewBox: `0 0 ${W} 22`, width: W, height: 22, "aria-hidden": "true", class: "fjb-scale-svg" }, parts),
      h("span", { class: "fjb-scale-val", text: signed(to) }));
  }
  // Diff markers animate once, the first time a slot's diff is opened: 300ms, 30ms stagger.
  function playMarkers(container) {
    if (reduced()) return;
    const ms = [...container.querySelectorAll(".fjb-marker-new[data-to]")];
    requestAnimationFrame(() => requestAnimationFrame(() => {
      ms.forEach((m) => {
        m.style.transitionDelay = `${m.dataset.delay || 0}ms`;
        m.classList.add("go");
        m.style.transform = `translateX(${m.dataset.to}px)`;
        delete m.dataset.to;
      });
    }));
  }

  // ------------------------------------------------------------------
  // Sheet adapter: FujiLit.openSheet when present, our own dialog otherwise
  // ------------------------------------------------------------------
  let locked = false;
  let ownLayer = null;
  let root = null;
  let pop = null; // confirm popover
  function sheetOpen() { return !!(root && root.isConnected); }
  function openSheetWith(node) {
    if (typeof FL.openSheet === "function") {
      FL.openSheet(() => [node], { wide: true });
      const el = document.getElementById("sheet") || node.parentElement;
      if (el) el.classList.add("fjb-load-sheet");
    } else {
      if (!ownLayer) {
        ownLayer = h("div", { class: "fjb-sheet-layer", hidden: true },
          h("div", { class: "fjb-sheet-scrim", onclick: () => { if (!locked) closeSheet(); } }),
          h("div", { class: "fjb-sheet fjb-load-sheet", role: "dialog", "aria-modal": "true", "aria-labelledby": "sheet-title" }));
        document.body.appendChild(ownLayer);
      }
      ownLayer.lastChild.replaceChildren(node);
      ownLayer.hidden = false;
    }
  }
  function closeSheet() {
    locked = false;
    closePop();
    if (typeof FL.closeSheet === "function" && !ownLayer) FL.closeSheet();
    else if (ownLayer) { ownLayer.hidden = true; ownLayer.lastChild.replaceChildren(); }
    else if (typeof FL.closeSheet === "function") FL.closeSheet();
    root = null;
    if (session) sessionEnded();
  }
  // Locking: while writing, Esc and the scrim don't close the sheet. Enter never presses a write button.
  document.addEventListener("keydown", (e) => {
    if (pop) {
      if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); closePop(true); return; }
      if (e.key === "Tab") {
        const f = [...pop.el.querySelectorAll("button:not([disabled])")];
        const i = f.indexOf(document.activeElement);
        e.preventDefault(); e.stopImmediatePropagation();
        f[(i + (e.shiftKey ? f.length - 1 : 1)) % f.length].focus();
        return;
      }
    }
    if (e.key === "Enter" && e.target && e.target.closest && e.target.closest("[data-no-enter]")) {
      e.preventDefault(); e.stopImmediatePropagation(); return;
    }
    if (!sheetOpen()) return;
    if (e.key === "Escape" && locked) { e.preventDefault(); e.stopImmediatePropagation(); return; }
    if (e.key === "Escape" && ownLayer && !ownLayer.hidden) { e.preventDefault(); closeSheet(); return; }
    if (e.key === "Tab" && ownLayer && !ownLayer.hidden) {
      const items = [...root.querySelectorAll("button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex='-1'])")];
      if (!items.length) return;
      const first = items[0], last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  }, true);
  document.addEventListener("click", (e) => {
    if (!locked || !sheetOpen()) return;
    const t = e.target;
    if (t && t.matches && t.matches("#sheet-backdrop, .sheet-backdrop, .fjb-sheet-scrim")) { e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);

  function setRunning(on) {
    running = on;
    locked = on;
    if (FL.state) FL.state.loading = on; // the camera poll pauses while a load runs (8.1)
    try { if (typeof FL.emit === "function") FL.emit("load", { running: on }); } catch (_) { /* optional */ }
    if (root) root.setAttribute("aria-busy", on ? "true" : "false");
  }
  let running = false;

  // ------------------------------------------------------------------
  // Camera model, demo, friendly errors (bridge pieces are optional)
  // ------------------------------------------------------------------
  function slotCount() { const k = K(); try { if (k && k.slotCount) return k.slotCount(); } catch (_) { /* fall back */ } return 7; }
  function camName() { const k = K(); try { if (k && k.cameraName) return k.cameraName(); } catch (_) { /* fall back */ } return "X-E5"; }
  // "your X-T5" once a body is known; "your camera" before any camera has connected (review P2-9).
  function yourCam() { const k = K(); try { if (k && k.yourCamera) return k.yourCamera(); } catch (_) { /* fall back */ } return `your ${camName()}`; }
  function isDemo() {
    try { if (typeof FL.isDemo === "function") return !!FL.isDemo(); } catch (_) { /* fall back */ }
    return demo();
  }
  function friendly(e, what) {
    if (!e) return null;
    try { if (typeof FL.friendlyError === "function") { const t = FL.friendlyError(e, what); if (t) return String(t); } } catch (_) { /* fall back */ }
    const m = (e && (e.message || e.error)) || "";
    // A bare status line or a browser network message tells the user nothing.
    if (!m || /service returned an error|failed to fetch|networkerror|load failed/i.test(m)) return null;
    return String(m);
  }
  function demoBanner() {
    return isDemo() ? h("p", { class: "fjb-demo", role: "note" }, h("span", { class: "fjb-demo-tag", text: "Demo" }), "Nothing is written to a camera.") : null;
  }

  // ------------------------------------------------------------------
  // One review session: who opened it, what it covers, what happens on cancel
  // ------------------------------------------------------------------
  let session = null;
  let goneObserver = null;
  function watchGone() {
    if (goneObserver) goneObserver.disconnect();
    goneObserver = new MutationObserver(() => { if (session && !running && (!sheetOpen() || !sheetVisible())) { root = null; sessionEnded(); } });
    goneObserver.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden"] });
  }
  function sheetVisible() {
    if (!root || !root.isConnected) return false;
    const layer = root.closest("[hidden]");
    return !layer;
  }
  // Runs once when the sheet goes away by any route: Cancel, Esc, the scrim, or the shell closing it.
  function sessionEnded() {
    const s = session;
    session = null;
    reviewSync = null;
    resultSync = null;
    if (goneObserver) { goneObserver.disconnect(); goneObserver = null; }
    closePop();
    if (!s) return;
    if (!s.wrote && typeof s.onCancel === "function") { try { s.onCancel(); } catch (_) { /* caller */ } }
    if (s.wrote && typeof s.onDone === "function") { try { s.onDone(); } catch (_) { /* caller */ } }
    if (!s.wrote && s.fromBag && FL.components.bag && typeof FL.components.bag.open === "function") {
      // Back to the bag it came from; the bag's own focus handling takes over.
      setTimeout(() => { try { FL.components.bag.open(); } catch (_) { /* bag optional */ } }, 0);
      return;
    }
    // Focus goes back to whatever opened the sheet, or to the Bag button when that is gone.
    setTimeout(() => {
      const a = s.opener && document.contains(s.opener) && s.opener.offsetParent !== null ? s.opener : document.getElementById("bag-btn") || document.querySelector("[data-bag-button]");
      if (a && typeof a.focus === "function" && !document.querySelector(".fjb-pop")) { try { a.focus({ preventScroll: true }); } catch (_) { /* gone */ } }
    }, 0);
  }
  let reviewSync = null;
  let resultSync = null; // the result sheet's Undo and "Load Slot N" follow the camera too (review P2-11)
  try {
    if (typeof FL.on === "function") FL.on("camera", () => { if (reviewSync) reviewSync(); if (resultSync) resultSync(); });
  } catch (_) { /* events optional */ }

  // ------------------------------------------------------------------
  // Slot strip: one tile per slot on this camera; tiles turn over to the new photo
  // ------------------------------------------------------------------
  const STATE_WORDS = { target: "Changing", writing: "Loading", done: "Loaded", partial: "Differs", failed: "Unchanged", unknown: "Check", back: "As before" };
  // The tiles are components/slot.js tiles (review P2-2): the same face as My Camera and the bag's slot picker.
  function slotStrip(run) {
    const k = K();
    const count = slotCount();
    const SK = FL.components.slot || (window.FujiLitKit && window.FujiLitKit.slot) || null;
    const strip = h("div", { class: "fjb-strip", role: "img", style: `--fjb-cols:${count}` });
    const tiles = [], words = [], cells = [], faces = [];
    for (let n = 1; n <= count; n++) {
      const b = run.before.get(n);
      const item = run.items.find((i) => i.slot === n);
      const ms = k && k.matchedSim(n);
      const fs = b && b.recipe && b.recipe.filmSim;
      // What is on the slot now (its photo when FujiLit knows it, else its film's colours), and what it becomes.
      const front = ms ? { photo: null, thumb: k.thumbOf(ms), color: k.colorOf(ms), filmSim: fs || ms.filmSim, name: b ? b.name : null }
        : { photo: null, thumb: null, color: null, filmSim: fs || null, name: b ? b.name : null };
      const back = item ? { photo: null, thumb: item.thumb || null, color: item.color || null, filmSim: item.filmSim || null, name: item.name } : front;
      let tile;
      if (SK && typeof SK.tile === "function") {
        tile = SK.tile(Object.assign({ n, size: 44, label: false }, front));
      } else {
        tile = h("span", { class: "fl-slot" }, h("span", { class: "fl-slot-tile" }, h("span", { class: "fl-slot-engrave", text: `C${n}` })));
        tile.flSlot = { set() {}, flip() { return Promise.resolve(); }, setIndex() {}, setState() {} };
      }
      tile.setAttribute("aria-hidden", "true");
      if (item) tile.flSlot.setState("target");
      const word = h("span", { class: "fjb-strip-state", text: item ? STATE_WORDS.target : "" });
      const cell = h("span", { class: "fjb-strip-cell" + (item ? " is-target" : "") }, tile, h("span", { class: "fjb-strip-n", text: `Slot ${n}` }), word);
      tiles.push(tile); words.push(word); cells.push(cell);
      faces.push({ front, back, flipped: false, target: !!item, state: null });
      strip.append(cell);
    }
    const target = run.items.map((i) => i.slot);
    strip.setAttribute("aria-label", `Slots 1 to ${count}. ${target.length ? `Changing ${slotsWord(target)}.` : "Nothing changes."}`);
    const paintState = (i) => { const f = faces[i]; tiles[i].flSlot.setState(f.state || (f.target ? "target" : null)); };
    const api = {
      el: strip, tiles,
      // The red index dot sits above the slot being written (slot.js's own dot row).
      dotTo(n) { tiles.forEach((t, i) => t.flSlot.setIndex(!!n && i === n - 1)); },
      state(n, cls) {
        const i = n - 1; if (!tiles[i]) return;
        faces[i].state = cls || null;
        paintState(i);
        cells[i].classList.toggle("is-alert", cls === "partial" || cls === "unknown");
        if (words[i]) words[i].textContent = cls ? STATE_WORDS[cls] || "" : (faces[i].target ? STATE_WORDS.target : "");
      },
      word(n, text) { if (words[n - 1]) words[n - 1].textContent = text || ""; },
      // A slot that ended up unchanged loses the "changing" outline, so the tile never says Changing beside Not loaded.
      target(n, on) { const i = n - 1; if (!tiles[i]) return; faces[i].target = !!on; cells[i].classList.toggle("is-target", !!on); paintState(i); },
      // Turn the tile over to the new photo (on) or back to what was there before (off).
      flip(n, on, animate) {
        const i = n - 1; const f = faces[i]; if (!tiles[i] || f.flipped === !!on) return;
        f.flipped = !!on;
        const data = on ? f.back : f.front;
        if (animate) tiles[i].flSlot.flip(data); else tiles[i].flSlot.set(data);
      },
    };
    // The review shows which slots change; the red index dot appears only while a slot is being written.
    api.dotTo(null);
    return api;
  }

  // ------------------------------------------------------------------
  // Review sheet
  // open()                      the whole Camera bag
  // open({ slots: [3], ... })   only those slots; other bag sims are left alone ("Swap into…")
  //   note: an extra quiet line; onCancel(): called when the sheet closes without anything being written;
  //   onDone(): called when it closes after a write was attempted. opts.only is accepted as a name for opts.slots.
  // ------------------------------------------------------------------
  function normOpts(opts) {
    if (!opts || typeof opts !== "object" || Array.isArray(opts) || (typeof Event !== "undefined" && opts instanceof Event)) return {};
    return opts;
  }
  async function open(opts) {
    opts = normOpts(opts);
    if (running) return false;
    const k = K();
    if (!k) return false;
    // opts.slots (or opts.only, Favorites' name for it) limits the review to those slots.
    const want = Array.isArray(opts.slots) ? opts.slots : Array.isArray(opts.only) ? opts.only : null;
    const scope = want && want.length ? want.map(Number).filter((n) => n >= 1) : null;
    const pick = () => k.items().filter((it) => !scope || scope.includes(it.slot));
    if (!pick().length) {
      if (scope) { if (typeof opts.onCancel === "function") opts.onCancel(); }
      else if (FL.components.bag) FL.components.bag.open();
      return false;
    }
    // A new review replaces an open one; the old one counts as cancelled.
    if (session) sessionEnded();
    // Opened from the bag's Load button: Cancel goes back to the bag, not to the page under it (review P2-10).
    const fromBag = !scope && !!(k.cameFromBag && k.cameFromBag());
    session = { scope, fromBag, note: opts.note || null, onCancel: opts.onCancel || null, onDone: opts.onDone || null, opener: document.activeElement, wrote: false };

    root = h("div", { class: "fjb-load" });
    root.append(h("div", { class: "fjb-grabber", "aria-hidden": "true" }),
      h("div", { class: "fjb-load-head" }, h("h2", { class: "fjb-load-title", id: "sheet-title", text: scope && scope.length === 1 ? `Load onto Slot ${scope[0]}` : "Load onto camera" })),
      h("div", { class: "fjb-load-checking", role: "status" }, h("span", { class: "fjb-spinner", "aria-hidden": "true" }), "Checking your camera…"));
    openSheetWith(root);
    watchGone();
    await prepareReview(pick);
    return true;
  }

  // Read the camera fresh (the review must describe what is on it now), fetch any missing sim settings, render.
  async function prepareReview(pick, extra) {
    const k = K();
    const list = pick();
    const [, cdc] = await Promise.all([k.ensureSlots({ fresh: true }), codec(), ...list.filter((it) => !it.recipe).map(async (it) => {
      try {
        const sim = typeof FL.getSim === "function" ? await FL.getSim(it.simId) : (FL.api && FL.api.get ? await FL.api.get(`/api/sims/${encodeURIComponent(it.simId)}`) : null);
        if (sim) { it.recipe = k.recipeOf(sim); it.thumb = it.thumb || k.thumbOf(sim) || (sim.images && sim.images[0] && (sim.images[0].thumb || sim.images[0].src)) || null; it.filmSim = it.filmSim || sim.filmSim || (it.recipe && it.recipe.filmSim); }
      } catch (_) { /* shown as unreadable in the diff */ }
    })]);
    if (!sheetOpen()) return;
    renderReview(list, cdc, Object.assign({ fresh: k.wasFresh ? k.wasFresh() : true, pick }, extra || {}));
  }

  function snapshotBefore() {
    const k = K();
    const before = new Map();
    for (let n = 1; n <= slotCount(); n++) {
      const sl = k.slotOf(n);
      if (sl) before.set(n, { name: sl.name, recipe: sl.recipe ? JSON.parse(JSON.stringify(sl.recipe)) : null, unknown: sl.unknown || [], matchSimId: sl.matchSimId || null, uncertain: !!sl.uncertain });
    }
    return before;
  }

  function readAtText() {
    const k = K();
    const at = k && k.readAt ? k.readAt() : null;
    const d = at ? new Date(at) : null;
    if (!d || Number.isNaN(d.getTime())) return null;
    return d.toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
  }

  function renderReview(allItems, cdc, extra) {
    extra = extra || {};
    const k = K();
    const count = slotCount();
    const cam = camName();
    const items = allItems.filter((it) => it.slot >= 1 && it.slot <= count);
    const outside = allItems.filter((it) => !(it.slot >= 1 && it.slot <= count));
    const run = { items, allItems, pick: extra.pick, cdc, before: snapshotBefore(), writable: (cdc && cdc.writable) || {}, maxName: (cdc && cdc.maxNameLength) || 25 };
    const fresh = extra.fresh !== false;
    const strip = slotStrip(run);
    const rows = h("div", { class: "fjb-rv-list" });
    let firstToggle = null;
    items.forEach((it) => {
      const b = run.before.get(it.slot);
      const panelId = `fjb-rv-diff-${it.slot}`;
      const diff = diffFor(it, b);
      const panel = h("div", { class: "fjb-rv-diff", id: panelId, hidden: true }, diff.el);
      let played = false;
      const toggle = h("button", {
        class: "fjb-rv-row", type: "button", "aria-expanded": "false", "aria-controls": panelId,
        onclick: () => {
          const openNow = toggle.getAttribute("aria-expanded") !== "true";
          toggle.setAttribute("aria-expanded", String(openNow));
          panel.hidden = !openNow;
          if (openNow && !played) { played = true; playMarkers(panel); }
        },
      },
        k.photo(it.thumb, it.filmSim, 48, "fjb-ph-row", it.color),
        h("span", { class: "fjb-rv-text" },
          h("span", { class: "fjb-rv-slot", text: `Slot ${it.slot}` }),
          b ? h("span", null, ": ", h("span", { class: "fjb-verbatim", text: b.uncertain ? "unknown (may be partly changed)" : b.name || `C${it.slot}` }), " becomes ") : h("span", { text: " becomes " }),
          h("span", { class: "fjb-rv-new", text: it.name })),
        h("span", { class: "fjb-rv-count", text: diff.changes === null ? "" : diff.changes === 0 ? "No changes" : `${diff.changes} change${diff.changes === 1 ? "" : "s"}` }),
        h("span", { class: "fjb-rv-chev" }, icon("chevron")));
      if (!firstToggle) firstToggle = toggle;
      rows.append(h("div", { class: "fjb-rv-item" }, toggle, panel));
    });

    // By hand: values FujiLit can't write, and settings this body doesn't take.
    const byHand = [];
    items.forEach((it) => byHandFor(it.recipe, run.writable).forEach((u) => byHand.push(Object.assign({ slot: it.slot }, u))));
    const byHandEl = byHand.length ? byHandSection(byHand, false) : null;

    // Notes: stale read, camera changed under us, scope, sims that can't go anywhere on this body.
    const notes = [];
    if (extra.changed) notes.push(h("p", { class: "fjb-note is-alert", role: "alert", text: "Your camera changed since this review opened, so nothing was loaded. Check the slots below again before loading." }));
    if (extra.unchecked) {
      notes.push(h("p", { class: "fjb-note is-alert", role: "alert", text: `Your slots were backed up, but FujiLit couldn't check them again before loading, so nothing was loaded. Check that ${yourCam()} is connected, then check again.` }));
    } else if (!fresh) {
      const when = readAtText();
      notes.push(h("p", { class: "fjb-note is-alert", text: `FujiLit couldn't read ${yourCam()} just now${when ? `, so this shows the read from ${when}` : ""}. Check that it's connected, then check again.` }));
    }
    if (session && session.note) notes.push(h("p", { class: "fjb-note", text: session.note }));
    if (session && session.scope) {
      const waiting = K().items().filter((it) => !session.scope.includes(it.slot)).length;
      if (waiting) notes.push(h("p", { class: "fjb-note", text: `${waiting === 1 ? "1 other sim is" : `${waiting} other sims are`} waiting in your Camera bag. ${waiting === 1 ? "It isn't" : "They aren't"} loaded now.` }));
    }
    if (outside.length) notes.push(h("p", { class: "fjb-note is-alert", text: `Your ${cam} has ${count} slots, so ${outside.map((o) => `${o.name} (Slot ${o.slot})`).join(" and ")} can't be loaded. Move ${outside.length === 1 ? "it" : "them"} to another slot in your Camera bag.` }));

    const n = items.length;
    const canLoad = () => K().connected() && fresh && n > 0;
    const loadLabel = () => {
      const gate = K().loadGate ? K().loadGate() : { ok: K().connected() };
      if (gate.byHand) return gate.label || `Your ${camName()} can't load sims`;
      if (!K().connected()) return gate.label && !gate.ok ? gate.label : `Connect ${yourCam()} to load`;
      return !fresh ? "Check your camera first" : n === 0 ? "Nothing to load" : `Load ${n} sim${n === 1 ? "" : "s"}`;
    };
    const loadBtn = h("button", {
      class: "btn btn-commit btn-lg fjb-load-go", type: "button", "data-no-enter": "", disabled: !canLoad(),
      onclick: () => { if (canLoad()) commit(run); },
    }, loadLabel());
    const cancel = h("button", { class: "btn btn-lg fjb-load-cancel", type: "button", onclick: closeSheet }, "Cancel");
    const again = !fresh ? h("button", { class: "btn btn-lg", type: "button", onclick: () => { fill(root, h("div", { class: "fjb-grabber", "aria-hidden": "true" }), h("div", { class: "fjb-load-checking", role: "status" }, h("span", { class: "fjb-spinner", "aria-hidden": "true" }), "Checking your camera…")); prepareReview(run.pick); } }, "Check again") : null;
    // The Load button follows the camera: an unplug disables it while the sheet is open.
    reviewSync = () => { if (!loadBtn.isConnected) { reviewSync = null; return; } loadBtn.disabled = !canLoad(); loadBtn.textContent = loadLabel(); };

    const title = session && session.scope && session.scope.length === 1 ? `Load onto Slot ${session.scope[0]}` : "Load onto camera";
    // Right above the red button: the backup, and for a body FujiLit hasn't loaded onto before, that fact first
    // (review P1-2). One line, so "backed up first" is said once.
    const nums = items.map((it) => it.slot).sort((a, b) => a - b);
    const untried = n && unverifiedBody(cdc);
    const footLine = !n ? null : untried
      ? h("p", { class: "fjb-load-backup is-untried", role: "note" }, h("span", { class: "fjb-load-backup-icon" }, icon("warn")),
        h("span", { text: `FujiLit hasn't loaded onto ${withArticle(bodyLabel(cdc))} before. Your slots are backed up first. Check ${slotsWord(nums)} on the camera afterwards.` }))
      : h("p", { class: "fjb-load-backup", text: "Your current slots are backed up to My Sims first, so you can put them back." });
    fill(root,
      h("div", { class: "fjb-grabber", "aria-hidden": "true" }),
      h("div", { class: "fjb-load-head" }, h("h2", { class: "fjb-load-title", id: "sheet-title", tabindex: "-1", text: title })),
      h("div", { class: "fjb-load-body" }, demoBanner(), notes, strip.el, n ? rows : null, byHandEl),
      h("div", { class: "fjb-load-foot" },
        footLine,
        h("div", { class: "fjb-load-actions is-review" }, cancel, again, loadBtn)));
    run.strip = strip;
    run.byHandPlanned = byHand;
    // Focus lands on the first slot row (or the title), never on the Load button.
    setTimeout(() => { if (!sheetOpen()) return; const f = extra.changed ? root.querySelector(".fjb-load-title") : firstToggle || cancel; if (f) f.focus({ preventScroll: true }); }, 60);
  }

  function byHandSection(list, checklist) {
    const title = "Set these on your camera yourself";
    const sub = checklist
      ? `${list.length === 1 ? "This setting wasn't" : `These ${list.length} settings weren't`} loaded. Change ${list.length === 1 ? "it" : "them"} in the camera's menu for that custom slot.`
      : `${list.length === 1 ? "This setting won't" : `These ${list.length} settings won't`} be loaded. After loading, change ${list.length === 1 ? "it" : "them"} in the camera's menu for that custom slot.`;
    return h("section", { class: "fjb-byhand" },
      h("h3", { class: "fjb-sec-title", text: title }),
      h("p", { class: "fjb-byhand-sub", text: sub }),
      h("ul", { class: "fjb-byhand-list" + (checklist ? " is-check" : "") }, list.map((b, i) => {
        const what = h("span", { class: "fjb-byhand-what" },
          h("span", { text: `${FIELD_LABELS[b.field] || b.field}: ${fieldValue(b.field, b.value)}` }),
          b.reason ? h("span", { class: "fjb-byhand-why", text: b.reason }) : null);
        if (!checklist) return h("li", null, h("span", { class: "fjb-byhand-slot", text: `Slot ${b.slot}` }), what, h("span", { class: "fjb-tag", text: "Set on camera" }));
        const id = `fjb-bh-${b.slot}-${i}`;
        return h("li", null,
          h("input", { type: "checkbox", id, class: "fjb-check" }),
          h("label", { for: id }, h("span", { class: "fjb-byhand-slot", text: `Slot ${b.slot}` }), what),
          h("span", { class: "fjb-tag", text: "Set on camera" }));
      })));
  }

  function diffFor(it, b) {
    const before = b ? b.recipe : null;
    const unknown = b ? b.unknown : [];
    const after = it.recipe;
    const grid = h("div", { class: "fjb-diff", role: "table", "aria-label": `Changes to Slot ${it.slot}` },
      h("div", { class: "fjb-diff-head", role: "row" },
        h("span", { role: "columnheader", text: "Setting" }),
        h("span", { role: "columnheader", text: `Now in Slot ${it.slot}` }),
        h("span", { role: "columnheader", text: "After loading" })));
    if (!after) {
      grid.append(h("p", { class: "fjb-diff-none", text: "FujiLit couldn't read this sim's settings." }));
      return { el: grid, changes: null };
    }
    let changes = 0, same = 0, idx = 0;
    for (const row of DIFF_ROWS) {
      if (row.when && !row.when(before, after)) continue;
      const a = cell(row, before, unknown), c = cell(row, after, []);
      // A setting the sim doesn't specify isn't written, so it isn't a change.
      if (c.missing) continue;
      if (a.text === c.text) { same++; continue; }
      changes++;
      const label = h("span", { role: "rowheader", class: "fjb-diff-label", text: row.label });
      if (row.scale && !c.missing) {
        grid.append(h("div", { class: "fjb-diff-row is-scale", role: "row" }, label,
          h("span", { role: "cell", class: "fjb-diff-scale" },
            scaleDiff({ label: row.label, field: row.fields[0], from: a.missing ? null : a.num, to: c.num, min: row.scale[0], max: row.scale[1], step: row.scale[2], index: idx++ }),
            // U2's scale prints the current value itself; our fallback needs the caption.
            typeof FL.components.scale === "function" && !a.missing ? null : h("span", { class: "fjb-diff-was", text: a.missing ? a.text : `Now ${a.text}` }))));
      } else {
        grid.append(h("div", { class: "fjb-diff-row", role: "row" }, label,
          h("span", { role: "cell", class: "fjb-diff-now" + (a.missing ? " missing" : ""), text: a.text }),
          h("span", { role: "cell", class: "fjb-diff-after", text: c.text })));
      }
    }
    if (before && same) grid.append(h("p", { class: "fjb-diff-same", text: `${same} other setting${same === 1 ? "" : "s"} stay${same === 1 ? "s" : ""} the same.` }));
    if (!before) grid.append(h("p", { class: "fjb-diff-same", text: `What's on Slot ${it.slot} hasn't been read, so only the new values are shown.` }));
    return { el: grid, changes: before ? changes : null };
  }

  // ------------------------------------------------------------------
  // Commit: backup once, then one write per slot in slot order
  // ------------------------------------------------------------------
  function safetyBlock() {
    const q = new URLSearchParams(location.search);
    const cam = FL.state && FL.state.camera;
    if (q.get("mock") === "1" && FL.state && FL.state.demo === false && !(cam && cam.mock)) {
      return "This window is in demo mode but isn't using demo data, so nothing was loaded.";
    }
    return null;
  }
  // What a write (or restore) did to the slot. The rule: "unchanged" only when the service turned the request
  // down before writing anything; anything after the camera was touched is either read back or "may be partly changed".
  //   ok          everything reads back as intended
  //   problems    written, but some settings read back differently or were refused (res.written is the read-back)
  //   refused     rejected before any property was written: nothing in the slot changed
  //   disconnected / unknown   the slot may be partly changed
  const PRE_WRITE = [400, 404, 405, 409, 412, 422, 428];
  function classify(err, res) {
    if (err) {
      const st = err.status;
      if (PRE_WRITE.includes(st)) return { kind: "refused", error: err };
      if (st === 503) return { kind: "disconnected", error: err };
      return { kind: "unknown", error: err };
    }
    if (!res || typeof res !== "object") return { kind: "unknown" };
    const mismatches = Array.isArray(res.mismatches) ? res.mismatches : [];
    const failures = Array.isArray(res.failures) ? res.failures : [];
    if (res.ok === false) {
      if (res.written && typeof res.written === "object") return { kind: "problems", mismatches, failures, written: res.written, error: res.error || null };
      if (/disconnect|not connected|unplug|no camera/i.test(res.error || "")) return { kind: "disconnected", error: res };
      return { kind: "unknown", error: res };
    }
    if (mismatches.length || failures.length) return { kind: "problems", mismatches, failures, written: res.written || null, error: res.error || null };
    return { kind: "ok", written: res.written || null };
  }
  const missingEndpoint = (e) => e && ([404, 405, 501].includes(e.status) || (demo() && !e.status));
  const sameVal = (a, b) => String(a == null ? "" : a) === String(b == null ? "" : b);
  function sameSlot(a, b) {
    if (!a || !b) return true; // nothing to compare against
    if (!sameVal(a.name, b.name)) return false;
    if (!a.recipe || !b.recipe) return true;
    return RECIPE_FIELDS.every((f) => a.recipe[f] == null || b.recipe[f] == null || sameVal(a.recipe[f], b.recipe[f]));
  }

  async function backup(run) {
    const api = FL.api || {};
    if (typeof api.post === "function") {
      try {
        const r = await api.post("/api/camera/backup", {});
        if (r && (Array.isArray(r.ids) || r.setId)) {
          const byslot = {};
          (r.ids || []).forEach((id, i) => { byslot[i + 1] = id; });
          // What the backup read, from its library entries, so the review can be checked against it.
          let read = null;
          try {
            const lib = typeof api.recipes === "function" ? await api.recipes() : await api.get("/api/recipes");
            const ids = new Set((r.ids || []).map(String));
            const mine = (lib || []).filter((e) => e && (ids.has(String(e.id)) || (r.setId && e.setId === r.setId)));
            if (mine.length) {
              read = new Map();
              mine.forEach((e, i) => { const n = Number(e.slot) || (r.ids || []).map(String).indexOf(String(e.id)) + 1; if (n >= 1) read.set(n, { name: e.name, recipe: e }); });
            }
          } catch (_) { read = null; }
          return { setId: r.setId || null, byslot, endpoint: true, read };
        }
      } catch (e) { if (!missingEndpoint(e)) throw e; }
    }
    // Until the backup endpoint exists: read the slots and save them to My Sims (DESIGN.md 10, Phase 0).
    let res = null;
    if (typeof api.slots === "function") res = await api.slots();
    else if (typeof api.get === "function") res = await api.get("/api/camera/slots");
    const list = (res && res.slots) || [];
    if (!list.length) throw new Error("The camera's slots couldn't be read.");
    const now = new Date();
    const date = now.toLocaleDateString(undefined, { day: "numeric", month: "short" });
    // Stamp the body, like the service's own backup (API.md), so a backup is never put back onto a different camera blind.
    const cam = K() && K().camera ? K().camera() : null;
    const model = (res && res.model) || (cam && cam.model) || null;
    const byslot = {};
    const read = new Map();
    for (const sl of list) {
      const rec = Object.assign({}, sl.recipe || {}, {
        name: sl.name || `C${sl.slot}`, source: `Camera C${sl.slot}`, tags: ["backup"], notes: `Before loading, ${date}`, slot: sl.slot,
        model, backupAt: now.toISOString(),
      });
      delete rec.id;
      const saved = typeof api.saveRecipe === "function" ? await api.saveRecipe(rec) : await api.post("/api/recipes", rec);
      byslot[sl.slot] = saved && saved.id;
      read.set(Number(sl.slot), { name: sl.name, recipe: sl.recipe || null, unknown: sl.unknown || [], matchSimId: sl.matchSimId || null });
    }
    return { setId: null, byslot, endpoint: false, read };
  }

  function progressView(run, title, first) {
    const status = h("p", { class: "fjb-load-status", role: "status", "aria-live": "polite", text: first });
    const steps = h("ol", { class: "fjb-steps" }, run.queue.map((it) => h("li", { class: "fjb-step", "data-slot": String(it.slot) },
      h("span", { class: "fjb-step-mark", "aria-hidden": "true" }),
      h("span", { class: "fjb-step-slot", text: `Slot ${it.slot}` }),
      h("span", { class: "fjb-step-name", text: it.name }))));
    fill(root,
      h("div", { class: "fjb-grabber", "aria-hidden": "true" }),
      h("div", { class: "fjb-load-head" },
        h("h2", { class: "fjb-load-title", id: "sheet-title", tabindex: "-1", text: title }),
        h("p", { class: "fjb-load-sub", text: "Keep the camera connected and switched on." })),
      h("div", { class: "fjb-load-body" }, demoBanner(), run.strip.el, status, steps));
    root.querySelector(".fjb-load-title").focus({ preventScroll: true });
    run.view = "progress";
    run.status = status;
    run.steps = steps;
  }

  async function commit(run) {
    if (running) return;
    const blocked = safetyBlock();
    if (blocked) { toast(blocked); return; }
    const api = FL.api || {};
    if (typeof api.write !== "function" && typeof api.post !== "function") { toast("FujiLit's service isn't running. Close FujiLit and open it again."); return; }
    setRunning(true);
    reviewSync = null;
    run.queue = run.items.slice().sort((a, b) => a.slot - b.slot);
    run.results = [];     // every slot a write was attempted on, in order: { slot, item, name, outcome, ... }
    run.touched = [];     // slots that are (or may be) changed: what Undo and Put back cover
    run.problem = null;
    run.next = 0;
    run.kept = new Set(); // slots whose differences the user chose to keep
    run.back = new Map(); // slots put back: { c } differences after the put-back, or { unsure }
    progressView(run, `Loading onto ${yourCam()}`, "Backing up your slots…");
    run.strip.dotTo(null);

    // 1. Backup first. If it fails, nothing is written.
    try {
      run.backup = await backup(run);
    } catch (e) {
      setRunning(false);
      return renderBackupFailed(run, e);
    }
    // 2. The review must have shown what is on the camera now. If the backup read something else for a slot
    //    that is about to change, show the review again instead of writing. When the backup can't say what it
    //    read for a slot that changes, read the camera once more; if that fails too, nothing is written.
    let read = run.backup.read;
    if (!read || run.items.some((it) => run.before.get(it.slot) && !read.has(it.slot))) {
      if (run.status) run.status.textContent = "Checking your slots…";
      read = null;
      try {
        const list = await K().ensureSlots({ fresh: true });
        if (K().wasFresh && K().wasFresh() && Array.isArray(list)) {
          read = new Map(list.map((sl) => [Number(sl.slot), { name: sl.name, recipe: sl.recipe || null }]));
        }
      } catch (_) { read = null; }
      if (!read) {
        setRunning(false);
        renderReview(run.allItems, run.cdc, { fresh: false, unchecked: true, pick: run.pick });
        return;
      }
    }
    if (run.items.some((it) => !sameSlot(run.before.get(it.slot), read.get(it.slot)))) {
      setRunning(false);
      const k = K();
      read.forEach((v, n) => { try { k.setSlotsAfterWrite(n, v.name, recipeOnly(v.recipe)); } catch (_) { /* cache */ } });
      renderReview(run.allItems, run.cdc, { fresh: true, changed: true, pick: run.pick });
      return;
    }
    if (read) read.forEach((v, n) => { const b = run.before.get(n); if (b && !b.recipe && v.recipe) b.recipe = recipeOnly(v.recipe); });
    await writeFrom(run);
  }
  function recipeOnly(r) {
    if (!r) return null;
    const out = {};
    RECIPE_FIELDS.forEach((f) => { out[f] = r[f] === undefined ? null : r[f]; });
    return out;
  }

  // Ask the service about the camera now. The app's camera poll is paused while a load runs, so a load asks
  // for itself between slots (review P1-5). Never throws; { ok, camera }.
  async function liveCheck() {
    const api = FL.api || {};
    const req = typeof api.camera === "function" ? () => api.camera() : typeof api.get === "function" ? () => api.get("/api/camera") : null;
    if (!req) return { ok: true, camera: null };
    let cam = null;
    try {
      cam = await Promise.race([Promise.resolve(req()), sleep(6000).then(() => { throw new Error("timeout"); })]);
    } catch (_) {
      return { ok: false, camera: { connected: false, state: "absent", error: null } };
    }
    const ok = !!(cam && cam.connected && (!cam.state || cam.state === "ready" || cam.state === "busy"));
    return { ok, camera: cam };
  }
  // Demo only (review P1-3): ?mock=1&unplugAfter=N unplugs the demo camera once N slots of a load are written,
  // so the "Camera unplugged after Slot N" card, its Undo list and its disabled states can be walked. Once per
  // page, so reconnecting and loading the rest (or putting back) works afterwards.
  let demoUnplugUsed = false;
  function demoUnplug(run) {
    if (demoUnplugUsed || !run || !isDemo()) return false;
    const after = Number(new URLSearchParams(location.search).get("unplugAfter"));
    if (!(after >= 1)) return false;
    const written = (run.results || []).filter((r) => r.outcome === "ok" || r.outcome === "problems").length;
    if (written < after) return false;
    demoUnplugUsed = true;
    // The shared demo camera: the connection card and the shell see the unplug too. Ctrl+Alt+U plugs it back in.
    try { const C = FL.components.connection; if (C && typeof C.simulate === "function") C.simulate("absent"); } catch (_) { /* card optional */ }
    return true;
  }
  // Tell the rest of the app what the load just found out about the camera.
  function shareCamera(cam) {
    if (!cam) return;
    try {
      if (FL.state) FL.state.camera = Object.assign({}, FL.state.camera || {}, cam);
      if (typeof FL.emit === "function") FL.emit("camera", typeof FL.camera === "function" ? FL.camera() : FL.state.camera);
    } catch (_) { /* optional */ }
  }

  // 3. One write per slot, in slot order, from run.next. Stops at the first slot that isn't clean, and before
  //    any slot when the camera is no longer there.
  async function writeFrom(run) {
    const k = K();
    const api = FL.api || {};
    setRunning(true);
    if (session) session.wrote = true;
    if (!run.model) { const c = k.camera ? k.camera() : null; run.model = (c && c.model) || null; }
    const stepEl = (n) => run.steps && run.steps.querySelector(`.fjb-step[data-slot="${n}"]`);
    let lost = null;
    for (; run.next < run.queue.length; run.next++) {
      const it = run.queue[run.next];
      const n = it.slot;
      // Still the same camera, still plugged in? Checked before the slot is touched, so a slot never reads
      // "may be partly changed" because of an unplug that happened before its write started.
      if (run.status) run.status.textContent = `Checking your ${camName()}…`;
      const live = demoUnplug(run) ? { ok: false, camera: { connected: false, state: "absent", error: null } } : await liveCheck();
      const swapped = live.ok && run.model && live.camera && live.camera.model && live.camera.model !== run.model;
      if (!live.ok || swapped) {
        lost = live.camera;
        run.problem = { kind: "unplugged", slot: n, swapped: !!swapped, model: swapped ? (live.camera.displayName || live.camera.model) : null };
        break;
      }
      run.strip.dotTo(n);
      run.strip.state(n, "writing");
      if (run.status) run.status.textContent = `Loading Slot ${n}…`;
      const st = stepEl(n);
      if (st) st.classList.add("writing");
      const name = (it.name || `C${n}`).slice(0, run.maxName);
      const recipe = Object.assign({}, it.recipe || {}, { name });
      // Counted as touched before the request goes out; taken back only if the service refused it unwritten.
      if (!run.touched.includes(n)) run.touched.push(n);
      let res = null, err = null;
      try {
        res = typeof api.write === "function" ? await api.write(n, recipe, name) : await api.post(`/api/camera/slots/${n}/write`, { recipe, name }, true);
      } catch (e) { err = e; }
      const out = classify(err, res);
      if (st) st.classList.remove("writing");
      // Not written: `skipped` (codes FujiLit doesn't know yet) and `unsupported` (values this body can't take, each
      // with the service's reason). Both can come with ok: true, so the result lists them instead of claiming it all.
      const skipped = [].concat(
        res && Array.isArray(res.unsupported) ? res.unsupported.map((x) => ({ slot: n, field: x.field, value: recipe[x.field], reason: x.reason || null })) : [],
        res && Array.isArray(res.skipped) ? res.skipped.map((x) => ({ slot: n, field: x.field, value: recipe[x.field], reason: x.reason || null })) : run.byHandPlanned.filter((b) => b.slot === n))
        .filter((x, i, a) => x.field && a.findIndex((y) => y.field === x.field) === i);
      const r = { slot: n, item: it, name, outcome: out.kind, written: out.written || null, mismatches: out.mismatches || [], failures: out.failures || [], skipped: out.kind === "ok" || out.kind === "problems" ? skipped : [], error: out.error || null };
      run.results = run.results.filter((x) => x.slot !== n);
      run.results.push(r);
      if (out.kind === "ok") {
        k.setSlotsAfterWrite(n, name, out.written || recipe);
        if (k.recordLoaded) k.recordLoaded(n, it, name); // the slot keeps this sim's photo (review P1-4)
        if (st) st.classList.add("done");
        try { k.store().remove(it.simId); } catch (_) { /* bag */ }
        syncStrip(run);
        continue;
      }
      if (out.kind === "problems") {
        // The slot was written; the read-back is what is on the camera now.
        k.setSlotsAfterWrite(n, name, recipeOnly(out.written) || recipe);
        if (k.recordLoaded) k.recordLoaded(n, it, name);
        if (st) st.classList.add("partial");
        try { k.store().remove(it.simId); } catch (_) { /* bag */ }
      } else if (out.kind === "refused") {
        run.touched = run.touched.filter((x) => x !== n);
        if (st) st.classList.add("failed");
      } else {
        k.setSlotsAfterWrite(n, null, null, true);
        if (st) st.classList.add("failed");
      }
      syncStrip(run);
      run.problem = { kind: out.kind, slot: n, error: out.error || null };
      run.next++;
      break;
    }
    run.strip.dotTo(null);
    // After an unclear write, read the camera again so the result says what is really on it.
    if (run.problem && run.problem.kind === "unknown" && K().connected()) {
      if (run.status) run.status.textContent = `Checking Slot ${run.problem.slot}…`;
      try {
        const list = await K().ensureSlots({ fresh: true });
        if (K().wasFresh && K().wasFresh()) {
          const sl = (list || []).find((x) => Number(x.slot) === run.problem.slot);
          if (sl) run.problem.readBack = { name: sl.name, recipe: sl.recipe || null };
        }
      } catch (_) { /* stays unknown */ }
    }
    setRunning(false);
    try { if (typeof FL.loadRecipes === "function") FL.loadRecipes(); } catch (_) { /* backups show in My Sims */ }
    if (lost) shareCamera(lost);
    else if (run.problem && run.problem.kind === "disconnected") shareCamera({ connected: false });
    // The "Loaded" toast only when the whole load is clean; anything less is said by the sheet, never by a toast.
    const sum = summarize(run);
    if (sum.clean && !run.toasted) { run.toasted = true; toast(isDemo() ? "Loaded onto the demo camera" : `Loaded onto ${yourCam()}`); }
    renderResult(run, { first: true });
  }

  function renderBackupFailed(run, e) {
    const retry = h("button", { class: "btn btn-lg", type: "button", onclick: () => renderReview(run.allItems, run.cdc, { fresh: true, pick: run.pick }) }, "Back to review");
    const detail = friendly(e, "back up your slots");
    fill(root,
      h("div", { class: "fjb-grabber", "aria-hidden": "true" }),
      h("div", { class: "fjb-load-head" }, h("h2", { class: "fjb-load-title", id: "sheet-title", text: "Nothing was loaded" })),
      h("div", { class: "fjb-load-body" },
        demoBanner(),
        h("div", { class: "fjb-problem", role: "alert" }, h("span", { class: "fjb-problem-icon" }, icon("warn")),
          h("div", null,
            h("p", { class: "fjb-problem-lead", text: "FujiLit couldn't back up your slots, so it didn't load anything. Your camera is unchanged." }),
            detail ? h("p", { class: "fjb-problem-detail", text: detail }) : null))),
      h("div", { class: "fjb-load-foot" }, h("div", { class: "fjb-load-actions" }, h("button", { class: "btn btn-lg", type: "button", onclick: closeSheet }, "Close"), retry)));
    setTimeout(() => retry.focus(), 30);
  }

  // ------------------------------------------------------------------
  // Result: one honest state per slot, and everything (headline, strip, list, cards, buttons, toast) reads it
  // ------------------------------------------------------------------
  // The rows of a slot's "read back differently" table. Every count of differences comes from here.
  function diffRows(r) {
    const written = r.written || {};
    const ms = Array.isArray(r.mismatches) ? r.mismatches : [];
    const fs = Array.isArray(r.failures) ? r.failures : [];
    return ms.filter((x) => x && x.field).map((x) => ({ field: x.field, expected: x.expected, actual: x.actual }))
      .filter((x, i, a) => a.findIndex((y) => y.field === x.field) === i)
      .concat(fs.filter((f) => f && f.field && !ms.some((m) => m && m.field === f.field))
        .filter((f, i, a) => a.findIndex((y) => y.field === f.field) === i)
        .map((f) => ({ field: f.field, expected: r.item && r.item.recipe ? r.item.recipe[f.field] : null, actual: written[f.field], refused: true })));
  }
  const plural = (c, one, many) => (c === 1 ? one : many);
  // Per slot this load is about:
  //   loaded       written, reads back as the sim
  //   differs      written, some settings read back differently, not decided yet
  //   kept         differs, and "Keep it" was chosen
  //   notLoaded    not written (stopped before it, or the camera refused it): still what it was
  //   unsure       may be partly changed
  //   back         put back, reads back as before
  //   backDiffers  put back, but some settings read back differently
  function slotView(run) {
    const res = new Map(run.results.map((r) => [r.slot, r]));
    return run.queue.map((it) => {
      const n = it.slot;
      const r = res.get(n) || null;
      const b = run.before.get(n);
      const prev = (b && b.name) || `C${n}`;
      const back = run.back.get(n);
      let state, c = 0;
      if (back) { state = back.unsure ? "unsure" : back.c ? "backDiffers" : "back"; c = back.c || 0; }
      else if (!r || r.outcome === "refused") state = "notLoaded";
      else if (r.outcome === "ok") state = "loaded";
      else if (r.outcome === "problems") { c = diffRows(r).length; state = run.kept.has(n) ? "kept" : "differs"; }
      else state = "unsure";
      return { n, it, r, prev, state, c, refused: !!(r && r.outcome === "refused") };
    });
  }
  function summarize(run) {
    const v = slotView(run);
    const of = (...st) => v.filter((x) => st.includes(x.state));
    const written = of("loaded", "differs", "kept");
    const differs = of("differs");
    const unsure = of("unsure");
    const byHand = written.flatMap((x) => (x.r && x.r.skipped) || []);
    return {
      v, written, differs, kept: of("kept"), unsure, back: of("back", "backDiffers"), notLoaded: of("notLoaded"),
      diffCount: differs.reduce((t, x) => t + x.c, 0), byHand,
      clean: written.length === v.length && !differs.length && !byHand.length,
    };
  }
  const STRIP = {
    loaded: ["done", "Loaded"], differs: ["partial", "Differs"], kept: ["done", "Kept"], notLoaded: [null, "Not loaded"],
    unsure: ["unknown", "Check"], back: [null, "As before"], backDiffers: ["partial", "Differs"],
  };
  // The strip says the same thing as the list: one class and one word per slot, from slotView.
  function syncStrip(run, final) {
    const done = new Map(run.results.map((r) => [r.slot, r]));
    slotView(run).forEach((x) => {
      if (!final && !done.has(x.n) && !run.back.has(x.n)) return; // still loading and not reached yet: "Changing"
      const [cls, word] = STRIP[x.state];
      run.strip.state(x.n, x.state === "notLoaded" && x.refused ? "failed" : cls);
      run.strip.target(x.n, x.state !== "notLoaded" && x.state !== "back");
      run.strip.word(x.n, word);
    });
    // The strip is one image to a screen reader: its label says the same as the words under the tiles.
    const v = slotView(run);
    const words = v.filter((x) => final || done.has(x.n) || run.back.has(x.n)).map((x) => `Slot ${x.n} ${STRIP[x.state][1].toLowerCase()}`);
    const waiting = v.filter((x) => !final && !done.has(x.n) && !run.back.has(x.n)).map((x) => x.n);
    run.strip.el.setAttribute("aria-label", [words.join(", "), waiting.length ? `Changing ${slotsWord(waiting)}` : ""].filter(Boolean).join(". ") + ".");
  }

  function renderResult(run, opts) {
    opts = opts || {};
    if (!root) return;
    closePop();
    const k = K();
    const conn = k.connected();
    run.lastConn = conn;
    const sum = summarize(run);
    const where = isDemo() ? "the demo camera" : yourCam();
    const simsOn = (c) => `${c} sim${c === 1 ? " is" : "s are"} on ${where}.`;
    const itThem = (c) => plural(c, "it", "them");
    const head = h("div", { class: "fjb-load-head fjb-loaded-head" });
    let title, sub, check = false;
    if (!sum.written.length && !sum.unsure.length && sum.back.length) {
      const clean = sum.back.filter((x) => x.state === "back").map((x) => x.n);
      const off = sum.back.reduce((t, x) => t + (x.state === "backDiffers" ? x.c : 0), 0);
      title = off ? `Put back, with ${off} difference${off === 1 ? "" : "s"}` : "Put back";
      sub = clean.length === sum.back.length
        ? `${slotsWord(clean)} ${plural(clean.length, "is", "are")} back to how ${plural(clean.length, "it was", "they were")} before this load.`
        : "Here is what is on your camera now.";
    } else if (!sum.written.length && !sum.unsure.length) {
      title = "Nothing was loaded";
      sub = "Your camera is unchanged.";
    } else if (sum.written.length === sum.v.length && !sum.unsure.length) {
      if (sum.differs.length) {
        const d = sum.differs.length;
        title = `Loaded, with ${sum.diffCount} difference${sum.diffCount === 1 ? "" : "s"}`;
        sub = `${simsOn(sum.written.length)} ${slotsWord(sum.differs.map((x) => x.n))} read back ${plural(sum.diffCount, "1 setting", `${sum.diffCount} settings`)} differently. ${d === 1 ? "Keep it as the camera has it, or put it back." : "Keep them as the camera has them, or put back any slot below."}`;
      } else if (sum.byHand.length) {
        title = "Loaded, with settings to finish";
        sub = `${simsOn(sum.written.length)} ${plural(sum.byHand.length, "1 setting", `${sum.byHand.length} settings`)} couldn't be loaded. Set ${itThem(sum.byHand.length)} yourself below.`;
      } else {
        title = "Loaded.";
        check = true;
        const kept = sum.kept.map((x) => x.n);
        // The Loaded moment's photos name each slot (below), so one sim needs no second line.
        sub = sum.written.length === 1 && !kept.length ? "" : simsOn(sum.written.length) + (kept.length ? ` You kept ${slotsWord(kept)} as the camera read ${itThem(kept.length)}.` : "");
      }
    } else if (sum.written.length && sum.back.length && !sum.unsure.length && !sum.notLoaded.length) {
      // Some slots loaded, the rest put back afterwards: say both, never "Loaded 1 of 2" (review P2-10).
      title = `${slotsWord(sum.written.map((x) => x.n))} loaded, ${slotsWord(sum.back.map((x) => x.n))} put back`;
      sub = "Here is what is on your camera now.";
    } else if (sum.written.length) {
      title = `Loaded ${sum.written.length} of ${sum.v.length}`;
      sub = "Here is what is on your camera now.";
    } else {
      title = `${slotsWord(sum.unsure.map((x) => x.n))} may be partly changed`;
      sub = "Here is what is on your camera now.";
    }
    if (check) {
      const mark = s("svg", { viewBox: "0 0 24 24", width: 22, height: 22, class: "fjb-loaded-check" + (run.checkDrawn ? " draw" : ""), "aria-hidden": "true" },
        s("path", { d: "m5 12.5 4.5 4.5L19 7.5", fill: "none", stroke: "currentColor", "stroke-width": 2.2, "stroke-linecap": "round", "stroke-linejoin": "round", pathLength: 1 }));
      head.append(h("h2", { class: "fjb-load-title fjb-loaded-title", id: "sheet-title", tabindex: "-1" }, h("span", { text: title }), mark));
    } else {
      head.append(h("h2", { class: "fjb-load-title", id: "sheet-title", tabindex: "-1", text: title }));
    }
    if (sub) head.append(h("p", { class: "fjb-loaded-sub", text: sub }));

    syncStrip(run, true);
    const body = h("div", { class: "fjb-load-body" }, demoBanner());
    if (!run.statusEl) run.statusEl = h("p", { class: "fjb-undo-status", role: "status", "aria-live": "polite" });

    // The Loaded moment (review P2-10): the new photo, large, naming its slot. Up to three; more is the strip's job.
    const anim = !reduced() && opts.first;
    let hero = null;
    if (check && sum.written.length <= 3) {
      hero = h("div", { class: "fjb-hero" + (sum.written.length > 1 ? " is-multi" : "") + (anim ? " is-turning" : ""), style: `--fjb-hero-n:${sum.written.length}` },
        sum.written.map((x, i) => h("figure", { class: "fjb-hero-card", style: `--fjb-hero-i:${i}` },
          k.photo(x.it.thumb, x.it.filmSim, sum.written.length > 1 ? 280 : 552, "fjb-hero-ph", x.it.color),
          h("figcaption", { class: "fjb-hero-cap" }, h("span", { class: "fjb-hero-name", text: x.it.name }), ` is on Slot ${x.n}.`))));
      hero.style.setProperty("--fjb-hero-delay", `${anim ? sum.written.length * 90 + 160 : 0}ms`);
    }
    body.append(hero || run.strip.el);
    if (hero) body.append(run.strip.el);

    // A body FujiLit hadn't loaded onto before: a short reminder to look at the slots (review P1-2), in demo too.
    const firstSlot = sum.written[0] && sum.written[0].n;
    if (firstSlot && unverifiedBody(run.cdc)) {
      body.append(h("p", { class: "fjb-note is-alert", text: `Check ${slotsWord(sum.written.map((x) => x.n))} on ${yourCam()} before you shoot.` }));
    }
    const allBack = sum.back.length === sum.v.length && sum.back.every((x) => x.state === "back");
    if (!(sum.clean && !sum.kept.length) && !allBack) body.append(nowList(run, sum));
    if (run.problem && run.problem.kind !== "problems") body.append(problemCard(run, sum, conn));
    const touchedCount = run.touched.length;
    sum.differs.forEach((x) => body.append(mismatchCard(run, x, touchedCount > 1)));
    if (sum.byHand.length) body.append(byHandSection(sum.byHand, true));
    if (run.touched.length && !conn && !(run.problem && run.problem.kind === "unplugged")) body.append(h("p", { class: "fjb-note", text: `Reconnect ${yourCam()} to put ${plural(run.touched.length, "it", "them")} back.` }));
    body.append(run.statusEl);

    // Footer: at most one filled button and two plain ones (review P2-10).
    // Continue past a problem only by an explicit, named click, and only with the camera there.
    const remaining = run.queue.slice(run.next);
    const canGoOn = remaining.length && run.problem && ["problems", "refused", "unplugged"].includes(run.problem.kind);
    const goWord = canGoOn ? `Load ${slotsWord(remaining.map((r) => r.slot))}` : "";
    const goOn = canGoOn ? h("button", { class: "btn btn-lg btn-danger fjb-go-on", type: "button", "data-no-enter": "", disabled: !conn,
      onclick: () => { if (!K().connected() || running) return; run.problem = null; progressView(run, `Loading onto ${yourCam()}`, `Loading ${slotsWord(remaining.map((r) => r.slot))}…`); writeFrom(run); },
    }, goWord) : null;
    // With slots that read back differently, closing keeps them as the camera has them, so the button says so.
    const keepWord = sum.differs.length ? plural(sum.differs.length, "Keep it", "Keep them") : "Done";
    const doneBtn = h("button", { class: "btn btn-lg" + (goOn ? "" : " btn-accent"), type: "button",
      onclick: () => { sum.differs.forEach((x) => run.kept.add(x.n)); closeSheet(); } }, keepWord);
    const seeBtn = !goOn && sum.written.length && !sum.differs.length ? h("button", { class: "btn btn-lg", type: "button", onclick: () => { closeSheet(); k.goRoute("#/my-camera"); } }, "See My Camera") : null;
    const undoBtn = run.touched.length ? h("button", { class: "btn btn-lg", type: "button", "data-no-enter": "", disabled: !conn }, putBackWord(run.touched.length)) : null;
    if (undoBtn) undoBtn.addEventListener("click", () => { if (run.touched.length && K().connected()) confirmPutBack(undoBtn, run, run.touched.slice()); });

    fill(root,
      h("div", { class: "fjb-grabber", "aria-hidden": "true" }),
      head, body,
      h("div", { class: "fjb-load-foot" }, h("div", { class: "fjb-load-actions" }, undoBtn, goOn, h("span", { class: "fjb-grow" }), seeBtn, doneBtn)));
    run.undoBtn = undoBtn;
    resultSync = () => {
      if (!root || !root.isConnected || running || run.view !== "result") return;
      if (K().connected() !== run.lastConn) renderResult(run, { focus: "keep" });
    };
    run.view = "result";

    // The Loaded moment, once per tile: tiles turn over in order (90ms apart), then the check draws.
    // A slot that was put back turns back to its old face.
    run.flipped = run.flipped || new Set();
    const toFlip = sum.written.map((x) => x.n).filter((n) => !run.flipped.has(n));
    toFlip.forEach((n, i) => { run.flipped.add(n); setTimeout(() => run.strip.flip(n, true, anim), anim ? i * 90 : 0); });
    sum.v.filter((x) => run.flipped.has(x.n) && !sum.written.includes(x) && x.state !== "unsure").forEach((x) => { run.flipped.delete(x.n); run.strip.flip(x.n, false, false); });
    const ck = head.querySelector(".fjb-loaded-check");
    if (ck && !run.checkDrawn) { run.checkDrawn = true; setTimeout(() => ck.classList.add("draw"), anim ? toFlip.length * 90 + 320 : 0); }
    const focusTo = opts.focus === "keep" ? null : opts.focus === "undo" && undoBtn && !undoBtn.disabled ? undoBtn : sum.clean ? doneBtn : head.querySelector(".fjb-load-title");
    if (focusTo) setTimeout(() => { if (sheetOpen() && focusTo.isConnected) focusTo.focus({ preventScroll: true }); }, 40);
  }

  // Slot by slot, what each slot this load was about now holds. Same states and counts as the strip.
  function nowList(run, sum) {
    const rows = sum.v.map((x) => {
      const n = x.n;
      let text, cls;
      switch (x.state) {
        case "loaded": text = `${nowName(run, n)}. Loaded.`; cls = "is-ok"; break;
        case "kept": text = `${x.r.name}. Kept, with ${plural(x.c, "1 setting", `${x.c} settings`)} as the camera read ${plural(x.c, "it", "them")}.`; cls = "is-ok"; break;
        case "differs": text = `${x.r.name}, with ${plural(x.c, "1 setting", `${x.c} settings`)} different from the sim. See below.`; cls = "is-warn"; break;
        case "back": text = `${x.prev} again, as before this load.`; cls = "is-same"; break;
        case "backDiffers": text = `Put back, but ${plural(x.c, "1 setting", `${x.c} settings`)} read back differently. Check it in My Camera.`; cls = "is-warn"; break;
        case "notLoaded": text = x.refused ? `Unchanged. Still ${x.prev}.` : `Not loaded. Still ${x.prev}.`; cls = "is-same"; break;
        default:
          text = run.problem && run.problem.slot === n && run.problem.readBack
            ? `Reads as ${run.problem.readBack.name || `C${n}`} now. It may be partly changed.`
            : "May be partly changed. Reconnect to check.";
          cls = "is-warn";
      }
      return h("li", { class: cls },
        h("span", { class: "fjb-byhand-slot", text: `Slot ${n}` }),
        h("span", { class: "fjb-now-what fjb-verbatim", text }));
    });
    return h("section", { class: "fjb-now", "aria-label": "What is on your camera now" }, h("ul", { class: "fjb-now-list" }, rows));
  }
  function nowName(run, n) {
    const sl = K().slotOf(n);
    return sl && sl.name ? sl.name : `C${n}`;
  }

  function problemCard(run, sum, conn) {
    const p = run.problem;
    const done = sum.written.map((x) => x.n);
    const left = run.queue.slice(run.next).map((it) => it.slot).concat(p.kind === "refused" ? [p.slot] : []).sort((a, b) => a - b);
    const leftLine = left.length ? `${slotsWord(left)} ${plural(left.length, "wasn't", "weren't")} loaded; ${plural(left.length, "its sim is", "their sims are")} still in your Camera bag.` : null;
    let lead, detail = null, ic = "warn";
    const doneTxt = !done.length ? "" : `${slotsWord(done)} ${plural(done.length, "is", "are")} done; `;
    if (p.kind === "unplugged") {
      ic = "unplug";
      const last = done.length ? done[done.length - 1] : null;
      lead = p.swapped
        ? `A different camera${p.model ? `, ${withArticle(p.model)},` : ""} is connected now, so FujiLit stopped${last ? ` after Slot ${last}` : " before loading anything"}.`
        : last ? `Camera unplugged after Slot ${last}.` : "The camera was unplugged before anything was loaded.";
      detail = [leftLine, run.touched.length ? (conn ? "You can put back what was loaded, or load the rest." : `Reconnect ${yourCam()} to put back what was loaded, or to load the rest.`) : null, done.length ? "Your previous slots are safe in My Sims under Backups." : null].filter(Boolean).join(" ");
      return card(lead, detail);
    }
    if (p.kind === "disconnected") {
      ic = "unplug";
      lead = `The camera disconnected while loading Slot ${p.slot}. ${doneTxt}Slot ${p.slot} may be partly changed. Reconnect to check. Your previous slots are safe in My Sims under Backups.`;
    } else if (p.kind === "unknown") {
      lead = p.readBack
        ? `Something went wrong while loading Slot ${p.slot}. It now reads as “${p.readBack.name || `C${p.slot}`}”, but some settings may be partly changed. Put it back, or check it in My Camera.`
        : `FujiLit couldn't confirm what happened to Slot ${p.slot}, so it may be partly changed. ${doneTxt ? doneTxt.replace(/; $/, ". ") : ""}Reconnect to check. Your previous slots are safe in My Sims under Backups.`;
      detail = friendly(p.error, `load Slot ${p.slot}`);
    } else {
      lead = `The camera didn't accept Slot ${p.slot}. Nothing in that slot changed.`;
      detail = friendly(p.error, `load Slot ${p.slot}`);
    }
    return card(lead, [detail, leftLine].filter(Boolean).join(" "));
    function card(a, b) {
      return h("div", { class: "fjb-problem", role: "alert" },
        h("span", { class: "fjb-problem-icon" }, icon(ic)),
        h("div", null,
          h("p", { class: "fjb-problem-lead", text: a }),
          b ? h("p", { class: "fjb-problem-detail", text: b }) : null));
    }
  }

  // A written slot that read back differently. The footer's Keep and Put back cover the whole load; with more
  // than one slot changed, each card adds one quiet "Put back" for its own slot (review P2-10: no button pile).
  function mismatchCard(run, x, ownPutBack) {
    const r = x.r;
    const rows = diffRows(r);
    const c = rows.length;
    const card = h("div", { class: "fjb-problem fjb-mismatch", role: "group", "aria-label": `Slot ${r.slot} read back differently` });
    const put = ownPutBack ? h("button", { class: "btn btn-plain", type: "button", "data-no-enter": "" }, `Put back “${x.prev}”`) : null;
    if (put) put.addEventListener("click", () => { if (K().connected()) confirmPutBack(put, run, [r.slot]); });
    if (put && !K().connected()) put.disabled = true;
    card.append(
      h("span", { class: "fjb-problem-icon" }, icon("warn")),
      h("div", { class: "fjb-mm-main" },
        h("p", { class: "fjb-problem-lead", text: c
          ? `Slot ${r.slot} was loaded, but ${plural(c, "1 setting", `${c} settings`)} read back differently.`
          : `Slot ${r.slot} was loaded, but the camera reported a problem with it.` }),
        c ? h("div", { class: "fjb-mm-table", role: "table", "aria-label": `Slot ${r.slot}: expected and on the camera` },
          h("div", { class: "fjb-mm-row fjb-mm-head", role: "row" }, h("span", { role: "columnheader", text: "Setting" }), h("span", { role: "columnheader", text: "Expected" }), h("span", { role: "columnheader", text: "On the camera" })),
          rows.map((d) => h("div", { class: "fjb-mm-row", role: "row" },
            h("span", { role: "rowheader", text: FIELD_LABELS[d.field] || d.field }),
            h("span", { role: "cell", text: fieldValue(d.field, d.expected) }),
            h("span", { role: "cell", class: "fjb-mm-actual", text: d.actual === undefined ? "Refused" : fieldValue(d.field, d.actual) + (d.refused ? " (refused)" : "") })))) : null,
        r.error && !c ? h("p", { class: "fjb-problem-detail", text: friendly(r.error, `load Slot ${r.slot}`) || "" }) : null,
        put ? h("div", { class: "fjb-mm-actions" }, put) : null));
    return card;
  }

  // ------------------------------------------------------------------
  // Undo / Put back: always through a small confirm popover naming the slot
  // ------------------------------------------------------------------
  function closePop(restore) {
    if (!pop) return;
    const p = pop; pop = null;
    document.removeEventListener("pointerdown", p.outside, true);
    p.el.classList.add("closing");
    setTimeout(() => p.el.remove(), reduced() ? 0 : 120);
    if (restore && p.anchor && document.contains(p.anchor)) p.anchor.focus();
  }
  function confirmPutBack(anchor, run, nums) {
    if (running) return;
    if (pop) { closePop(); return; }
    const named = nums.map((n) => ({ n, name: (run.before.get(n) && run.before.get(n).name) || `C${n}` }));
    const question = named.length === 1
      ? `Put “${named[0].name}” back on Slot ${named[0].n}?`
      : `Put your previous sims back on ${slotsWord(nums)}?`;
    const cancel = h("button", { class: "btn", type: "button", onclick: () => closePop(true) }, "Cancel");
    const ok = h("button", { class: "btn btn-danger", type: "button", "data-no-enter": "", onclick: () => { closePop(); putBack(run, nums); } }, "Put back");
    const el = h("div", { class: "fjb-pop fl-popover fjb-confirm", role: "alertdialog", "aria-modal": "true", "aria-labelledby": "fjb-confirm-q" },
      h("p", { class: "fjb-confirm-q", id: "fjb-confirm-q", text: question }),
      named.length > 1 ? h("ul", { class: "fjb-confirm-list" }, named.map((x) => h("li", null, h("span", { class: "fjb-byhand-slot", text: `Slot ${x.n}` }), h("span", { class: "fjb-verbatim", text: x.name })))) : null,
      h("div", { class: "fjb-confirm-actions" }, cancel, ok));
    document.body.appendChild(el);
    const k = K();
    if (k && k.placePopover) k.placePopover(el, anchor);
    const outside = (e) => { if (!el.contains(e.target) && e.target !== anchor) closePop(); };
    pop = { el, anchor, outside };
    document.addEventListener("pointerdown", outside, true);
    cancel.focus();
  }

  // Restore one slot. Returns the same outcome shape as a write (classify), never throws.
  async function restoreSlot(run, n) {
    const api = FL.api || {};
    const b = run.before.get(n);
    const id = run.backup && run.backup.byslot ? run.backup.byslot[n] : null;
    const k = K();
    if (k.forgetLoaded) k.forgetLoaded(n); // put back: the slot is no longer the sim this load wrote
    if (typeof api.post === "function" && id != null && run.backup.endpoint) {
      let res = null, err = null;
      try { res = await api.post(`/api/camera/slots/${n}/restore`, { backupId: id }, true); } catch (e) { err = e; }
      if (!(err && missingEndpoint(err))) {
        const out = classify(err, res);
        if (out.kind === "ok" || out.kind === "problems") k.setSlotsAfterWrite(n, (res && res.name) || (b && b.name) || `C${n}`, recipeOnly(out.written) || (b && b.recipe));
        else if (out.kind !== "refused") k.setSlotsAfterWrite(n, null, null, true);
        return out;
      }
    }
    if (!b || !b.recipe) {
      const e = new Error(`FujiLit doesn't have the previous settings for Slot ${n}. Put it back from My Sims under Backups.`); e.status = 409;
      return { kind: "refused", error: e, missing: true };
    }
    const recipe = Object.assign({}, b.recipe, { name: b.name });
    let res = null, err = null;
    try { res = typeof api.write === "function" ? await api.write(n, recipe, b.name) : await api.post(`/api/camera/slots/${n}/write`, { recipe, name: b.name }, true); } catch (e) { err = e; }
    const out = classify(err, res);
    if (out.kind === "ok" || out.kind === "problems") k.setSlotsAfterWrite(n, b.name, recipeOnly(out.written) || b.recipe);
    else if (out.kind !== "refused") k.setSlotsAfterWrite(n, null, null, true);
    return out;
  }

  async function putBack(run, nums) {
    if (running) return;
    const blocked = safetyBlock();
    if (blocked) { run.statusEl.textContent = blocked; return; }
    setRunning(true);
    const statusEl = run.statusEl;
    statusEl.classList.remove("is-error");
    const buttons = [...root.querySelectorAll(".fjb-load-actions button, .fjb-mm-actions button")];
    buttons.forEach((b) => { b.disabled = true; });
    const back = [], differ = [];
    let fail = null;
    for (const n of nums) {
      const live = await liveCheck();
      if (!live.ok) { fail = { n, kind: "unplugged" }; shareCamera(live.camera); break; }
      run.strip.dotTo(n);
      run.strip.state(n, "writing");
      statusEl.textContent = `Putting back Slot ${n}…`;
      const out = await restoreSlot(run, n);
      if (out.kind === "ok" || out.kind === "problems") {
        const c = out.kind === "problems" ? diffRows({ mismatches: out.mismatches, failures: out.failures, written: out.written }).length || 1 : 0;
        back.push(n);
        if (c) differ.push({ n, c });
        run.back.set(n, { c });
        run.kept.delete(n);
        continue;
      }
      if (out.kind !== "refused") run.back.set(n, { unsure: true });
      fail = { n, kind: out.kind, error: out.error, missing: !!out.missing };
      break;
    }
    run.strip.dotTo(null);
    setRunning(false);
    // A slot that was put back cleanly is no longer changed; one that read back differently stays on the Undo list.
    const clean = back.filter((n) => !differ.some((d) => d.n === n));
    run.touched = run.touched.filter((n) => !clean.includes(n));
    const lines = [];
    if (clean.length) lines.push(clean.length === 1 ? `Slot ${clean[0]} is back to how it was.` : `${slotsWord(clean)} are back to how they were.`);
    differ.forEach((d) => lines.push(`Slot ${d.n} was put back, but ${plural(d.c, "1 setting", `${d.c} settings`)} read back differently. Check it in My Camera.`));
    if (fail) {
      if (fail.kind === "unplugged") lines.push(`The camera isn't connected, so Slot ${fail.n} wasn't put back. Reconnect it, then put it back again.`);
      else if (fail.kind === "disconnected") lines.push(`The camera disconnected while putting back Slot ${fail.n}. It may be partly changed. Reconnect to check. Your previous slots are safe in My Sims under Backups.`);
      else if (fail.kind === "unknown") lines.push(`FujiLit couldn't confirm Slot ${fail.n} was put back, so it may be partly changed. Your previous slots are safe in My Sims under Backups.`);
      else lines.push(fail.missing ? friendly(fail.error) : `The camera didn't accept putting back Slot ${fail.n}. Nothing in that slot changed.${friendly(fail.error, `put back Slot ${fail.n}`) ? " " + friendly(fail.error, `put back Slot ${fail.n}`) : ""}`);
    }
    renderResult(run, { focus: "undo" });
    // A clean put-back is already said by the headline, the list and the strip; the status line is for problems.
    statusEl.textContent = fail ? lines.join(" ") : "";
    statusEl.classList.toggle("is-error", !!(fail || differ.length));
    // No toast: the sheet's headline already says it, and "Put back" shouldn't be said a fourth time.
  }

  // Shell contract: loadBag() calls components.load.start(items). Every route into a load opens the review sheet.
  // open(opts) / start(items, opts): opts.slots limits the review (and the load) to those slots.
  FL.components.load = {
    open,
    start: (items, opts) => open(normOpts(opts && typeof opts === "object" ? opts : (items && !Array.isArray(items) ? items : null))),
    review: (slots, opts) => open(Object.assign({}, normOpts(opts), { slots: Array.isArray(slots) ? slots : [slots] })),
    running: () => running,
  };
})();
