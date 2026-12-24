/* FujiLit — app-drawn context menus (U8). DESIGN.md 4.3 (no browser context menu), 8.2.
   Right-click, the Menu key / Shift+F10, or a long-press on touch.
   Targets (nearest ancestor wins):
     sim tile or card   [data-sim-id] or a[href^="#/sim/"]   Add to Camera (A), Add to Favorites (F), View original (O), Copy settings
     bag row            [class*=bag-row] / [data-bag-row]    Change slot…, Remove from Camera bag
     camera slot        [data-slot]                          Add to Favorites, Rename…
   The heart (FujiLit.favorites) is the one way to keep a sim; there is no separate Save.
   Other packages can add their own: FujiLit.components.menu.register(selector, (el, event) => items)
   items: [{ label, kbd?, run, disabled?, danger? } | { separator: true }]
   Nothing here writes to the camera: Rename… hands off to My Camera (event "slot:rename").
   Removing this file only brings back the browser's own menu. */
(function () {
  "use strict";

  const LONG_PRESS = 500;
  let FL = null;
  const registry = []; // { selector, build, order }

  // ---------------------------------------------------------------- helpers
  function el(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    if (attrs) for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === "class") e.className = v;
      else if (k === "text") e.textContent = v;
      else if (k.startsWith("on") && typeof v === "function") e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? "" : String(v));
    }
    for (const k of kids.flat()) if (k != null && k !== false) e.append(typeof k === "string" ? document.createTextNode(k) : k);
    return e;
  }
  const toast = (m, o) => { if (FL && typeof FL.toast === "function") FL.toast(m, o); else if (window.FujiLitHud) window.FujiLitHud.show(m, o); };
  const go = (hash) => { if (FL && FL.route && typeof FL.route.go === "function") FL.route.go(hash); else location.hash = hash; };
  const emit = (ev, d) => { try { FL && typeof FL.emit === "function" && FL.emit(ev, d); } catch (e) { console.error(e); } };
  const isEditable = (t) => !!(t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)));

  function simIdOf(node) {
    if (!node) return null;
    const d = node.dataset || {};
    if (d.simId) return d.simId;
    const href = node.getAttribute && node.getAttribute("href");
    const m = href && href.match(/^#\/sim\/(.+)$/);
    return m ? decodeURIComponent(m[1]) : null;
  }

  const simCache = new Map();
  async function getSim(id, node) {
    if (simCache.has(id)) return simCache.get(id);
    let sim = null;
    try {
      if (FL && typeof FL.getSim === "function") sim = await FL.getSim(id);
      else if (FL && FL.api && typeof FL.api.get === "function") sim = await FL.api.get("/api/sims/" + encodeURIComponent(id));
    } catch (_) { sim = null; }
    if (!sim || typeof sim !== "object") {
      const d = (node && node.dataset) || {};
      sim = { id, simId: id, name: d.simName || (node && node.getAttribute("aria-label")) || "Sim", filmSim: d.filmSim || null, url: d.simUrl || null };
    }
    if (!sim.id) sim.id = id;
    simCache.set(id, sim);
    return sim;
  }

  // Settings as plain text, in the order Fuji X Weekly lists them.
  function settingsText(sim) {
    const r = Object.assign({}, sim.recipe || {}, sim.settings || {}, sim);
    const sign = (v) => (v == null || v === "" ? null : (typeof v === "number" ? (v > 0 ? "+" + v : v < 0 ? "−" + Math.abs(v) : "0") : String(v)));
    const grain = r.grainRoughness ? (r.grainRoughness === "Off" ? "Off" : [r.grainRoughness, r.grainSize].filter(Boolean).join(", ")) : null;
    const wb = r.wbMode ? [r.wbMode === "Kelvin" && r.kelvin ? r.kelvin + "K" : r.wbMode, r.wbRed != null || r.wbBlue != null ? `${sign(r.wbRed) || "0"} Red & ${sign(r.wbBlue) || "0"} Blue` : null].filter(Boolean).join(", ") : null;
    const lines = [
      ["Film Simulation", r.filmSim], ["Grain Effect", grain], ["Color Chrome Effect", r.colorChrome],
      ["Color Chrome FX Blue", r.colorChromeFxBlue], ["White Balance", wb], ["Dynamic Range", r.dynamicRange],
      ["Highlight", sign(r.highlight)], ["Shadow", sign(r.shadow)], ["Color", sign(r.color)],
      ["Sharpness", sign(r.sharpness)], ["High ISO NR", sign(r.highIsoNR)], ["Clarity", sign(r.clarity)],
      ["ISO", r.iso], ["Exposure Compensation", r.exposureCompensation],
    ].filter(([, v]) => v != null && v !== "");
    return [sim.name || "", ...lines.map(([k, v]) => `${k}: ${v}`)].filter(Boolean).join("\n");
  }
  async function copy(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch (_) {
      const ta = el("textarea", { style: "position:fixed;opacity:0" }); ta.value = text; document.body.append(ta); ta.select();
      let ok = false; try { ok = document.execCommand("copy"); } catch (_e) { ok = false; }
      ta.remove(); return ok;
    }
  }
  const sourceUrl = (sim) => sim.url || sim.sourceUrl || (sim.recipe && sim.recipe.sourceUrl) || null;

  // Slots on the connected body (Package A's FujiLit.slotCount(); seven on the X-E5).
  function slotCount() {
    try { const n = FL && typeof FL.slotCount === "function" ? Number(FL.slotCount()) : NaN; if (n >= 1 && n <= 12) return Math.floor(n); } catch (_) { /* fallback */ }
    return 7;
  }
  function friendly(e, what) {
    try { if (FL && typeof FL.friendlyError === "function") { const m = FL.friendlyError(e, what); if (m) return String(m); } } catch (_) { /* fallback */ }
    return "Couldn't " + what + ". Try again.";
  }
  // A body with no custom slots over USB (review P1-1): the bag would be a dead end, so Add to Camera is off.
  function noUsbSlots() {
    try {
      // Package A's takesLoads(): false only for a known body with no USB slots (never just because it's unplugged).
      if (FL && typeof FL.takesLoads === "function") return FL.takesLoads() === false;
      const c = FL && typeof FL.camera === "function" ? FL.camera() : null;
      return !!(c && (c.support === "unsupported" || c.state === "unsupported"));
    } catch (_) { return false; }
  }
  function camName() { try { return (FL && typeof FL.cameraName === "function" && FL.cameraName()) || "camera"; } catch (_) { return "camera"; } }
  // The heart is the one way to keep a sim (review P1-3); FujiLit.favorites is the store.
  const favs = () => { const f = FL && FL.favorites; return f && typeof f.has === "function" && typeof f.add === "function" ? f : null; };
  function favItem(id, getIt) {
    const fv = favs();
    const on = !!(fv && id && fv.has(id));
    return { label: on ? "Remove from Favorites" : "Add to Favorites", kbd: "F", disabled: !fv, run: async () => {
      const f = favs(); if (!f) return;
      const sim = await getIt();
      try { if (f.has(id) || f.has(sim)) await f.remove(f.has(id) ? id : sim); else await f.add(sim); } catch (_) { /* the store shows its own HUD */ }
    } };
  }

  // ---------------------------------------------------------------- default targets
  function tileItems(node) {
    const id = simIdOf(node);
    const bag = FL && FL.bag;
    const byHand = noUsbSlots();
    return [
      byHand ? { label: `Copy settings to set on your ${camName()}`, run: async () => {
        const sim = await getSim(id, node);
        toast((await copy(settingsText(sim))) ? "Settings copied" : "Couldn't copy the settings");
      } } : { label: "Add to Camera", kbd: "A", disabled: !(bag && typeof bag.add === "function"), run: async () => {
        const sim = await getSim(id, node);
        const before = (bag.items && bag.items()) || [];
        if (before.some((x) => (x.simId || x.id || (x.sim && x.sim.id)) === id)) { toast("Already in your Camera bag"); return; }
        if (before.length >= slotCount()) { toast("Your Camera bag is full. Remove a sim to add another."); return; }
        try {
          if (typeof FL.addToBag === "function") FL.addToBag(sim); // adds and shows the HUD with Undo
          else if (bag.add(sim)) toast("Added to Camera bag", { undo: () => bag.remove(id) });
        } catch (e) { toast(friendly(e, "add it to the Camera bag")); }
      } },
      favItem(id, () => getSim(id, node)),
      { label: "View original", kbd: "O", run: async () => {
        const sim = await getSim(id, node);
        const url = sourceUrl(sim);
        if (url && /^https:\/\//.test(url)) window.open(url, "_blank", "noopener");
        else toast("No original post for this sim");
      } },
      byHand ? null : { separator: true },
      byHand ? null : { label: "Copy settings", run: async () => {
        const sim = await getSim(id, node);
        toast((await copy(settingsText(sim))) ? "Settings copied" : "Couldn't copy the settings");
      } },
    ].filter(Boolean);
  }

  function fakeNode(id) { const n = document.createElement("a"); n.dataset.simId = id; return n; }

  function bagRowItems(node) {
    const bag = FL && FL.bag;
    let id = node.dataset.bagSimId || node.dataset.sim || node.dataset.simId || simIdOf(node.querySelector("[data-sim-id], a[href^='#/sim/']"));
    if (!id && bag && typeof bag.items === "function") {
      // A row without data attributes: find its item by the sim name it shows.
      const text = node.textContent || "";
      const hit = bag.items().filter((x) => x.name && text.includes(x.name)).sort((a, b) => b.name.length - a.name.length)[0];
      if (hit) id = hit.simId;
    }
    return [
      { label: "Change slot…", run: () => {
        const b = node.querySelector("[data-part='slot'], [data-slot-picker], [class*='slot-label'], button[aria-haspopup]");
        // No picker on this row: the bag is the one place to choose a slot, so open it (review P2-11).
        if (b) b.click();
        else if (FL && typeof FL.openBag === "function") FL.openBag();
        else go("#/bag");
      } },
      { separator: true },
      { label: "Remove from Camera bag", danger: true, disabled: !(bag && typeof bag.remove === "function" && id), run: () => {
        const prev = ((bag.items && bag.items()) || []).find((x) => (x.simId || x.id || (x.sim && x.sim.id)) === id);
        bag.remove(id);
        toast("Removed from Camera bag", prev ? { undo: () => bag.add(Object.assign({ id: prev.simId }, prev.sim || prev), prev.slot) } : undefined);
      } },
    ];
  }

  function slotItems(node) {
    const n = Number(node.dataset.slot);
    const slots = (FL && FL.state && FL.state.slots) || [];
    const s = Array.isArray(slots) ? slots.find((x) => x && x.slot === n) : null;
    const fv = favs();
    const kept = !!(fv && s && s.recipe && fv.has(Object.assign({}, s)));
    // Keep a slot's look with the heart, like everything else. Nothing here writes to the camera.
    return [
      { label: kept ? "In Favorites" : "Add to Favorites", disabled: !(fv && s && s.recipe) || kept, run: async () => {
        try { await favs().add(Object.assign({}, s)); } catch (_) { /* the store shows its own HUD */ }
      } },
      { label: "Rename…", disabled: !n, run: () => { emit("slot:rename", { slot: n }); if (!/^#\/my-camera/.test(location.hash)) go("#/my-camera"); } },
    ];
  }

  function register(selector, build, order) {
    registry.push({ selector, build, order: order == null ? 10 : order });
    registry.sort((a, b) => a.order - b.order);
  }
  register("[class*='bag-row'], [data-bag-row], [data-bag-sim-id]", bagRowItems, 100);
  register("[data-slot]", slotItems, 110);
  register("[data-sim-id], a[href^='#/sim/']", tileItems, 120);

  // Nearest matching ancestor wins; ties go to the lower order (registered components first).
  function resolve(target) {
    let best = null;
    for (const r of registry) {
      let node = null;
      try { node = target.closest(r.selector); } catch (_) { node = null; }
      if (!node) continue;
      if (!best || best.node.contains(node) && best.node !== node || (best.node === node && r.order < best.reg.order)) best = { node, reg: r };
    }
    return best;
  }

  // ---------------------------------------------------------------- the menu
  let menu = null, items = [], activeIdx = -1, returnFocus = null, targetNode = null, openedAt = 0;

  function close(restore) {
    if (!menu) return;
    const m = menu; menu = null;
    m.remove();
    if (targetNode) targetNode.classList.remove("fl-menu-target");
    targetNode = null;
    if (restore !== false && returnFocus && document.contains(returnFocus)) returnFocus.focus({ preventScroll: true });
    returnFocus = null;
  }

  function open(x, y, list, opts) {
    close(false);
    items = (list || []).filter(Boolean);
    if (!items.length) return null;
    returnFocus = (opts && opts.returnFocus) || document.activeElement;
    targetNode = (opts && opts.target) || null;
    if (targetNode) targetNode.classList.add("fl-menu-target");
    menu = el("div", { class: "fl-menu", role: "menu", tabindex: "-1", "aria-label": (opts && opts.label) || "Actions" });
    items.forEach((it, i) => {
      if (it.separator) { menu.append(el("div", { class: "fl-menu-sep", role: "separator" })); return; }
      const row = el("button", {
        type: "button", role: "menuitem", class: "fl-menu-item" + (it.danger ? " is-danger" : ""), tabindex: "-1",
        disabled: !!it.disabled, "aria-disabled": it.disabled ? "true" : null, "data-idx": String(i),
        onclick: () => choose(i), onpointermove: () => { if (!it.disabled) setActive(i); },
      }, el("span", { class: "fl-menu-label", text: it.label }), it.kbd ? el("kbd", { class: "fl-menu-kbd", text: it.kbd }) : null);
      menu.append(row);
    });
    document.body.append(menu);
    // Position at the pointer, kept inside the window.
    const vw = document.documentElement.clientWidth, vh = window.innerHeight;
    const r = menu.getBoundingClientRect();
    let left = x, top = y, ox = "left", oy = "top";
    if (left + r.width > vw - 8) { left = Math.max(8, x - r.width); ox = "right"; }
    if (top + r.height > vh - 8) { top = Math.max(8, y - r.height); oy = "bottom"; }
    menu.style.left = left + "px";
    menu.style.top = top + "px";
    menu.style.transformOrigin = `${oy} ${ox}`;
    menu.classList.add("is-in");
    openedAt = performance.now();
    activeIdx = -1;
    menu.focus({ preventScroll: true });
    if (opts && opts.keyboard) move(1);
    return menu;
  }

  function enabledIdx() { return items.map((it, i) => (!it.separator && !it.disabled ? i : -1)).filter((i) => i >= 0); }
  function setActive(i) {
    activeIdx = i;
    if (!menu) return;
    for (const b of menu.querySelectorAll(".fl-menu-item")) {
      const on = Number(b.dataset.idx) === i;
      b.classList.toggle("is-active", on);
      if (on) b.focus({ preventScroll: true });
    }
  }
  function move(d) {
    const e = enabledIdx();
    if (!e.length) return;
    const pos = e.indexOf(activeIdx);
    const next = pos < 0 ? (d > 0 ? e[0] : e[e.length - 1]) : e[(pos + d + e.length) % e.length];
    setActive(next);
  }
  function choose(i) {
    const it = items[i];
    if (!it || it.disabled || it.separator) return;
    close();
    try { const p = it.run && it.run(); if (p && p.catch) p.catch((err) => { console.error(err); toast("Something went wrong"); }); } catch (err) { console.error(err); }
  }

  function onMenuKey(e) {
    if (!menu) return false;
    const k = e.key;
    if (k === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); close(); return true; }
    if (k === "ArrowDown") { e.preventDefault(); move(1); return true; }
    if (k === "ArrowUp") { e.preventDefault(); move(-1); return true; }
    if (k === "Home") { e.preventDefault(); setActive(enabledIdx()[0]); return true; }
    if (k === "End") { e.preventDefault(); const en = enabledIdx(); setActive(en[en.length - 1]); return true; }
    if (k === "Enter" || k === " ") { e.preventDefault(); e.stopImmediatePropagation(); if (activeIdx >= 0) choose(activeIdx); return true; }
    if (k === "Tab") { e.preventDefault(); close(); return true; }
    // Shortcut letters while the menu is open
    if (k.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const i = items.findIndex((it) => it.kbd && it.kbd.toLowerCase() === k.toLowerCase() && !it.disabled);
      if (i >= 0) { e.preventDefault(); e.stopImmediatePropagation(); choose(i); return true; }
    }
    return false;
  }

  function openFor(target, x, y, keyboard) {
    const hit = resolve(target);
    if (!hit) return false;
    let list = null;
    try { list = hit.reg.build(hit.node); } catch (err) { console.error(err); list = null; }
    if (!list || !list.length) return false;
    open(x, y, list, { target: hit.node, keyboard, returnFocus: keyboard ? document.activeElement : hit.node.matches("a,button,[tabindex]") ? hit.node : document.activeElement });
    return true;
  }

  // ---------------------------------------------------------------- wiring
  function attach(bridge) {
    FL = bridge;
    const api = { open, close, register };
    if (FL) { FL.components = FL.components || {}; FL.components.menu = api; }
    else window.FujiLitMenu = api;

    // The feed reports right-click and long-press on its tiles itself (U4): build the tile menu from it.
    if (FL && typeof FL.on === "function") {
      try {
        FL.on("feed:contextmenu", (d) => {
          if (!d || !d.item) return;
          const it = d.item, id = it.simId || it.id;
          const tileEl = document.activeElement && document.activeElement.closest && document.activeElement.closest(".fl-tile");
          const byHand = noUsbSlots();
          open(d.x, d.y, [
            byHand
              ? { label: `Copy settings to set on your ${camName()}`, run: async () => { const sim = it.recipe ? it : await getSim(id, null); toast((await copy(settingsText(sim))) ? "Settings copied" : "Couldn't copy the settings"); } }
              : { label: "Add to Camera", kbd: "A", run: () => (typeof d.add === "function" ? d.add() : tileItems(fakeNode(id))[0].run()) },
            d.favoriteItem && typeof d.favoriteItem.run === "function"
              ? { label: d.favoriteItem.label || (d.favorited ? "Remove from Favorites" : "Add to Favorites"), kbd: d.favoriteItem.kbd || "F", run: () => d.favoriteItem.run() }
              : favItem(id, async () => (it.recipe ? it : getSim(id, null))),
            { label: "View original", kbd: "O", run: async () => {
              const sim = it.url ? it : await getSim(id, null);
              const url = sourceUrl(sim);
              if (url && /^https:\/\//.test(url)) window.open(url, "_blank", "noopener"); else toast("No original post for this sim");
            } },
            byHand ? null : { separator: true },
            byHand ? null : { label: "Copy settings", run: async () => { const sim = await getSim(id, null); toast((await copy(settingsText(sim))) ? "Settings copied" : "Couldn't copy the settings"); } },
          ].filter(Boolean), { label: it.name || "Sim", returnFocus: tileEl || document.activeElement });
        });
      } catch (err) { console.error(err); }
    }
    const feedOwns = (t) => !!(FL && FL.on && t.closest && t.closest(".fl-feed .fl-tile"));

    document.addEventListener("contextmenu", (e) => {
      if (isEditable(e.target)) return; // keep cut, copy and paste in fields
      e.preventDefault();
      if (menu && menu.contains(e.target)) return;
      if (feedOwns(e.target)) return;
      if (e.button === -1 || (e.clientX === 0 && e.clientY === 0 && document.activeElement !== document.body)) {
        const a = document.activeElement, r = a.getBoundingClientRect();
        if (!openFor(a, r.left + 8, r.bottom + 4, true)) close();
        return;
      }
      if (!openFor(e.target, e.clientX, e.clientY, false)) close();
    });

    document.addEventListener("keydown", (e) => {
      if (onMenuKey(e)) return;
      if ((e.key === "F10" && e.shiftKey) || e.key === "ContextMenu") {
        const a = document.activeElement;
        if (!a || a === document.body || isEditable(a)) return;
        const r = a.getBoundingClientRect();
        if (openFor(a, r.left + 8, r.bottom + 4, true)) e.preventDefault();
      }
    }, true);

    document.addEventListener("pointerdown", (e) => { if (menu && !menu.contains(e.target)) close(false); }, true);
    window.addEventListener("blur", () => close(false));
    window.addEventListener("resize", () => close(false));
    // Scrolling closes the menu, except the layout settling right after it opened.
    document.addEventListener("scroll", () => { if (menu && performance.now() - openedAt > 300) close(false); }, true);

    // Long-press on touch
    let lp = null;
    document.addEventListener("pointerdown", (e) => {
      if (e.pointerType !== "touch" || isEditable(e.target) || feedOwns(e.target)) return;
      const sx = e.clientX, sy = e.clientY, target = e.target;
      clearTimeout(lp && lp.t);
      lp = { sx, sy, t: setTimeout(() => {
        if (openFor(target, sx, sy, false)) {
          lp.fired = true;
          if (navigator.vibrate) { try { navigator.vibrate(8); } catch (_) { /* ignore */ } }
        }
      }, LONG_PRESS), fired: false };
    }, { passive: true });
    document.addEventListener("pointermove", (e) => { if (lp && Math.hypot(e.clientX - lp.sx, e.clientY - lp.sy) > 8) clearTimeout(lp.t); }, { passive: true });
    document.addEventListener("pointerup", () => { if (lp) clearTimeout(lp.t); }, { passive: true });
    document.addEventListener("pointercancel", () => { if (lp) clearTimeout(lp.t); }, { passive: true });
    document.addEventListener("click", (e) => { if (lp && lp.fired) { e.preventDefault(); e.stopPropagation(); lp = null; } }, true);
  }

  let tries = 0;
  (function wait() {
    if (window.FujiLit) return attach(window.FujiLit);
    if (++tries > 200) return attach(null);
    setTimeout(wait, 25);
  })();
})();
