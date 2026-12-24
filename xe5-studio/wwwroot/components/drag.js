/* FujiLit — drag a sim onto the Camera bag or a slot (U8). DESIGN.md 8.2 "Drag a sim".
   Mouse or pen drag on any sim tile or card ([data-sim-id] or a[href^="#/sim/"]).
   Preview: 96px mini photo on a rebate strip with a knurled edge, 4° tilt, --shadow-float.
   After 150 ms the Bag button grows into a drop zone showing the slot strip; the slot under the
   pointer takes the hollow dot. Dropping adds the sim to the bag (FujiLit.bag.add(sim, slot)); it
   never writes to the camera. Esc or dropping elsewhere returns the preview in 200 ms.
   Other drop targets: [data-drop-slot="3"] (a slot) and [data-drop="bag"] (the bag, any slot).
   Touch is left to scrolling and the long-press menu. Removing this file changes nothing else. */
(function () {
  "use strict";

  const THRESHOLD = 6, ZONE_DELAY = 150;
  const SIM_SEL = "[data-sim-id], a[href^='#/sim/']";
  const BAG_SEL = "[data-bag-button], #bag-button, .bag-button, .bag-btn, .titlebar-bag, [aria-label^='Camera bag']";
  let FL = null;

  function el(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    if (attrs) for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === "class") e.className = v;
      else if (k === "text") e.textContent = v;
      else e.setAttribute(k, v === true ? "" : String(v));
    }
    for (const k of kids.flat()) if (k != null && k !== false) e.append(typeof k === "string" ? document.createTextNode(k) : k);
    return e;
  }
  const toast = (m, o) => { if (FL && typeof FL.toast === "function") FL.toast(m, o); else if (window.FujiLitHud) window.FujiLitHud.show(m, o); };
  const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  // Slots on the connected body (Package A's FujiLit.slotCount(); seven on the X-E5).
  function slotCount() {
    try { const n = FL && typeof FL.slotCount === "function" ? Number(FL.slotCount()) : NaN; if (n >= 1 && n <= 12) return Math.floor(n); } catch (_) { /* fallback */ }
    return 7;
  }
  function friendly(e, what) {
    try { if (FL && typeof FL.friendlyError === "function") { const m = FL.friendlyError(e, what); if (m) return String(m); } } catch (_) { /* fallback */ }
    return "Couldn't " + what + ". Try again.";
  }

  function noUsbSlots() {
    try {
      if (FL && typeof FL.takesLoads === "function") return FL.takesLoads() === false;
      const c = FL && typeof FL.camera === "function" ? FL.camera() : null;
      return !!(c && (c.support === "unsupported" || c.state === "unsupported"));
    } catch (_) { return false; }
  }

  function simIdOf(node) {
    const d = node.dataset || {};
    if (d.simId) return d.simId;
    const m = (node.getAttribute("href") || "").match(/^#\/sim\/(.+)$/);
    return m ? decodeURIComponent(m[1]) : null;
  }
  function infoOf(node) {
    const d = node.dataset || {};
    const img = node.querySelector("img");
    const scope = node.closest(".fl-tile, .fl-card, [class*='card']") || node;
    const nameEl = scope.querySelector("[data-sim-name], .fl-tile__name, [class*='__name'], .sim-name, .card-name, .name");
    const tabEl = scope.querySelector("[data-film-sim], .fl-tab[title], .stock-tab[title], [class*='tab'][title]");
    const tile = node.closest(".fl-tile");
    return {
      id: simIdOf(node),
      src: img && (img.currentSrc || img.src) ? (img.currentSrc || img.src) : null,
      color: d.color || (tile && tile.style.backgroundColor) || null,
      name: d.simName || (nameEl && nameEl.textContent.trim()) || node.getAttribute("aria-label") || (img && img.alt) || "Sim",
      filmSim: d.filmSim || (tabEl && (tabEl.dataset.filmSim || tabEl.title)) || null,
    };
  }
  async function getSim(info) {
    let sim = null;
    try {
      if (FL && typeof FL.getSim === "function") sim = await FL.getSim(info.id);
      else if (FL && FL.api && typeof FL.api.get === "function") sim = await FL.api.get("/api/sims/" + encodeURIComponent(info.id));
    } catch (_) { sim = null; }
    if (!sim || typeof sim !== "object") sim = { id: info.id, simId: info.id, name: info.name, filmSim: info.filmSim };
    if (!sim.id) sim.id = info.id;
    return sim;
  }
  const bagItems = () => { try { return (FL && FL.bag && FL.bag.items && FL.bag.items()) || []; } catch (_) { return []; } };
  const itemId = (x) => x && (x.simId || x.id || (x.sim && (x.sim.id || x.sim.simId)));
  const bagButton = () => { for (const b of document.querySelectorAll(BAG_SEL)) if (b.offsetParent !== null) return b; return null; };

  function stockTab(filmSim) {
    try { if (FL && typeof FL.filmBadge === "function" && filmSim) { const b = FL.filmBadge(filmSim, { compact: true }); if (b) return b; } } catch (_) { /* fall back below */ }
    let s = null;
    try { s = FL && typeof FL.stock === "function" && filmSim ? FL.stock(filmSim) : null; } catch (_) { s = null; }
    if (!s || !s.code) return null;
    const t = el("span", { class: "fl-drag-tab", "aria-hidden": "true" }); // swatch only: codes are never printed (7.3)
    t.style.setProperty("--tab-main", s.main);
    t.style.setProperty("--tab-band", s.band);
    if (s.ink) t.style.setProperty("--tab-ink", s.ink);
    return t;
  }

  // ---------------------------------------------------------------- drag session
  let press = null;   // { x, y, node, pointerId }
  let drag = null;    // { info, preview, origin, zone, zoneTimer, slot, overBag }

  function onDown(e) {
    if (e.button !== 0 || e.pointerType === "touch" || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    const node = e.target.closest && e.target.closest(SIM_SEL);
    if (!node || !FL || !FL.bag || typeof FL.bag.add !== "function") return;
    if (noUsbSlots()) return; // no custom slots over USB: nothing to drop onto (review P1-1)
    const ctl = e.target.closest("button, input, select, textarea, a[href]");
    if (ctl && ctl !== node && node.contains(ctl)) return; // the hover Save and + buttons stay clicks
    if (node.closest(".fl-menu, .fl-sd, .fl-conn")) return;
    press = { x: e.clientX, y: e.clientY, node, pointerId: e.pointerId };
  }

  function onMove(e) {
    if (drag) { e.preventDefault(); follow(e.clientX, e.clientY); return; }
    if (!press || e.pointerId !== press.pointerId) return;
    if (Math.hypot(e.clientX - press.x, e.clientY - press.y) < THRESHOLD) return;
    start(press.node, e.clientX, e.clientY);
    press = null;
  }

  function start(node, x, y) {
    const info = infoOf(node);
    if (!info.id) return;
    const origin = node.getBoundingClientRect();
    const photo = el("span", { class: "fl-drag-photo" });
    if (info.color) photo.style.backgroundColor = info.color;
    if (info.src) photo.append(el("img", { src: info.src, alt: "", draggable: "false" }));
    // Rebate strip: stock tab and the film-simulation name in edge print (7.6 shelf card).
    const strip = el("span", { class: "fl-drag-strip" }, stockTab(info.filmSim), info.filmSim ? el("span", { class: "fl-drag-name", text: info.filmSim }) : null);
    const preview = el("div", { class: "fl-drag", "aria-hidden": "true" }, el("span", { class: "fl-drag-knurl" }), el("span", { class: "fl-drag-body" }, photo, strip));
    document.body.append(preview);
    document.documentElement.classList.add("fl-dragging");
    node.classList.add("fl-drag-source");
    drag = { info, node, preview, origin, zone: null, slot: null, overBag: false, zoneTimer: setTimeout(showZone, ZONE_DELAY) };
    follow(x, y);
    requestAnimationFrame(() => preview.classList.add("is-lifted"));
    announce(`Dragging ${info.name}. Drop on the Camera bag or a slot. Escape cancels.`);
  }

  function follow(x, y) {
    drag.x = x; drag.y = y;
    // Sits just below-right of the pointer so the slot strip stays visible under it.
    drag.preview.style.setProperty("--x", (x + 14) + "px");
    drag.preview.style.setProperty("--y", (y + 14) + "px");
    hitTest(x, y);
  }

  // ---------------------------------------------------------------- drop zone (Bag button grows into a slot strip)
  function showZone() {
    if (!drag) return;
    const btn = bagButton();
    const items = bagItems();
    const bySlot = new Map(items.map((it) => [Number(it.slot), it]));
    const inUse = FL && FL.state && FL.state.camera && FL.state.camera.currentSlot;
    const slots = el("div", { class: "fl-dz-strip" });
    for (let n = 1, N = slotCount(); n <= N; n++) {
      const it = bySlot.get(n);
      const tile = el("span", { class: "fl-dz-tile" });
      const thumb = it && (it.thumb || it.photo || (it.sim && (it.sim.thumb || (it.sim.images && it.sim.images[0] && (it.sim.images[0].thumb || it.sim.images[0].src)))));
      if (thumb) tile.append(el("img", { src: typeof FL.imgUrl === "function" ? FL.imgUrl(thumb, 96) : thumb, alt: "", draggable: "false" }));
      else tile.append(el("span", { class: "fl-dz-code", text: "C" + n }));
      slots.append(el("span", { class: "fl-dz-slot" + (it ? " is-taken" : "") + (n === inUse ? " is-in-use" : ""), "data-zone-slot": String(n) },
        el("span", { class: "fl-dz-dot", "aria-hidden": "true" }),
        tile,
        el("span", { class: "fl-dz-label", text: "Slot " + n }),
        el("span", { class: "fl-dz-sub", text: "C" + n })));
    }
    const zone = el("div", { class: "fl-dz" }, el("p", { class: "fl-dz-title", text: "Add to Camera" }), slots, el("p", { class: "fl-dz-hint", text: "Drop on a slot, or anywhere here for the next free one." }));
    document.body.append(zone);
    const vw = document.documentElement.clientWidth;
    const w = zone.offsetWidth;
    if (btn) {
      const r = btn.getBoundingClientRect();
      zone.style.top = (r.bottom + 8) + "px";
      zone.style.left = Math.max(8, Math.min(r.right - w, vw - w - 8)) + "px";
      zone.style.transformOrigin = `${Math.max(0, r.left + r.width / 2 - Math.max(8, Math.min(r.right - w, vw - w - 8)))}px top`;
      btn.classList.add("fl-dz-button");
    } else {
      zone.style.top = "56px";
      zone.style.left = Math.max(8, vw - w - 16) + "px";
    }
    void zone.offsetWidth;
    zone.classList.add("is-in");
    drag.zone = zone;
    drag.btn = btn;
    hitTest(drag.x, drag.y);
  }

  function hitTest(x, y) {
    let slot = null, overBag = false, external = null;
    const t = document.elementFromPoint(x, y);
    if (t) {
      const zs = t.closest("[data-zone-slot]");
      const ext = t.closest("[data-drop-slot]");
      if (zs) { slot = Number(zs.dataset.zoneSlot); overBag = true; }
      else if (ext) { slot = Number(ext.dataset.dropSlot); overBag = true; external = ext; }
      else if (t.closest(".fl-dz, [data-drop='bag']") || (drag.btn && drag.btn.contains(t))) overBag = true;
    }
    if (drag.slot !== slot && drag.zone) {
      for (const s of drag.zone.querySelectorAll("[data-zone-slot]")) s.classList.toggle("is-hover", Number(s.dataset.zoneSlot) === slot);
    }
    if (drag.external !== external) {
      if (drag.external) drag.external.classList.remove("fl-drop-hover");
      if (external) external.classList.add("fl-drop-hover");
      drag.external = external;
    }
    drag.slot = slot;
    drag.overBag = overBag;
    drag.preview.classList.toggle("is-over", overBag);
    if (drag.zone) drag.zone.classList.toggle("is-over", overBag);
  }

  function teardownZone() {
    if (!drag) return;
    clearTimeout(drag.zoneTimer);
    if (drag.external) drag.external.classList.remove("fl-drop-hover");
    if (drag.btn) drag.btn.classList.remove("fl-dz-button");
    const z = drag.zone;
    if (z) { z.classList.remove("is-in"); z.classList.add("is-out"); setTimeout(() => z.remove(), 200); }
  }

  function end(commit) {
    if (!drag) return;
    const d = drag;
    teardownZone();
    drag = null;
    document.documentElement.classList.remove("fl-dragging");
    d.node.classList.remove("fl-drag-source");
    // A drag is not a click on the tile.
    const swallow = (ev) => { ev.preventDefault(); ev.stopPropagation(); };
    window.addEventListener("click", swallow, true);
    setTimeout(() => window.removeEventListener("click", swallow, true), 0);

    if (commit && d.overBag) {
      const dest = d.btn ? d.btn.getBoundingClientRect() : null;
      fly(d.preview, dest);
      add(d.info, d.slot);
    } else {
      returnHome(d.preview, d.origin);
      announce("Drag cancelled");
    }
  }

  async function add(info, slot) {
    const items = bagItems();
    if (items.some((x) => itemId(x) === info.id)) {
      if (slot && FL.bag.move) { FL.bag.move(info.id, slot); toast(`Moved to Slot ${slot}`); }
      else toast("Already in your Camera bag");
      return;
    }
    if (items.length >= slotCount()) { toast("Your Camera bag is full. Remove a sim to add another."); return; }
    const sim = await getSim(info);
    try {
      if (slot) FL.bag.add(sim, slot); else FL.bag.add(sim);
      toast(slot ? `Added to Camera bag, Slot ${slot}` : "Added to Camera bag", { undo: () => FL.bag.remove(info.id) });
      announce(slot ? `Added ${info.name} to Slot ${slot}` : `Added ${info.name} to the Camera bag`);
    } catch (e) { toast(friendly(e, "add it to the Camera bag")); }
  }

  function fly(preview, rect) {
    if (!rect || reduced()) { preview.remove(); return; }
    preview.classList.add("is-flying");
    preview.style.setProperty("--x", (rect.left + rect.width / 2 - 48) + "px");
    preview.style.setProperty("--y", (rect.top + rect.height / 2 - 40) + "px");
    setTimeout(() => preview.remove(), 240);
  }
  function returnHome(preview, rect) {
    if (reduced()) { preview.remove(); return; }
    preview.classList.add("is-returning");
    preview.classList.remove("is-lifted", "is-over");
    preview.style.setProperty("--x", (rect.left + rect.width / 2 - 48) + "px");
    preview.style.setProperty("--y", (rect.top + rect.height / 2 - 40) + "px");
    setTimeout(() => preview.remove(), 210);
  }

  let live = null;
  function announce(text) {
    if (!live) { live = el("div", { class: "fl-drag-sr", role: "status", "aria-live": "polite" }); document.body.append(live); }
    live.textContent = text;
  }

  function attach(bridge) {
    FL = bridge;
    if (FL) { FL.components = FL.components || {}; FL.components.drag = { active: () => !!drag }; }
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("pointermove", onMove, { capture: true, passive: false });
    document.addEventListener("pointerup", (e) => { press = null; if (drag) { e.preventDefault(); end(true); } }, true);
    document.addEventListener("pointercancel", () => { press = null; if (drag) end(false); }, true);
    document.addEventListener("keydown", (e) => { if (drag && e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); end(false); } }, true);
    window.addEventListener("blur", () => { if (drag) end(false); });
    // Images and sim links never start the browser's own drag.
    document.addEventListener("dragstart", (e) => { if (e.target.closest && e.target.closest(SIM_SEL)) e.preventDefault(); }, true);
  }

  let tries = 0;
  (function wait() {
    if (window.FujiLit) return attach(window.FujiLit);
    if (++tries > 200) return; // no bridge, no bag: nothing to drag to
    setTimeout(wait, 25);
  })();
})();
