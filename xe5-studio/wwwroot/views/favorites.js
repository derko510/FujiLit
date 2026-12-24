/* FujiLit — Favorites: the store behind the heart, and the Favorites panel inside My Sims.
 *
 * One idea (review P1-3): the heart is the only way to keep a sim. Everything kept lives in My Sims;
 * Favorites is its first filter (#/my-sims?show=favorites). #/favorites still works and redirects there.
 *
 * Owns: FujiLit.favorites (the store) and FujiLit.favorites.panel (the "On your camera" strip plus the
 *   reorderable grid, mounted by views/my-sims.js).
 *   Store: library records tagged "favorite" with an `order` field, through POST /api/recipes (upsert by id)
 *   and DELETE /api/recipes/{id}. The post link is kept in `url`.
 *   Hearting a record that is already in the library (a slot saved from the camera, an import) tags it in
 *   place (`favAdded: true`), so un-hearting only drops the tag. Hearting anything else makes a record, and
 *   un-hearting deletes it (with Undo).
 *   Migration: records from the old Save button (tag "saved", or a sourceUrl) become favorites in place,
 *   appended after the existing ones. A save whose sim is already a favorite is a duplicate and is deleted.
 *   Idempotent; safe beside any shell-side migration.
 *   Swapping only ever stages sims in the Camera bag and opens the review sheet for that one slot.
 *   Cancel takes back what the swap staged. Nothing here writes to the camera.
 * Plain JS; all dynamic text through textContent.
 */
(function () {
  "use strict";

  const F = window.FujiLit;
  if (!F) return;

  // ==================================================================
  // Helpers
  // ==================================================================
  const RECIPE_FIELDS = ["filmSim", "monoWC", "monoMG", "grainRoughness", "grainSize", "colorChrome", "colorChromeFxBlue",
    "smoothSkin", "wbMode", "kelvin", "wbRed", "wbBlue", "dynamicRange", "dRangePriority", "highlight", "shadow",
    "color", "sharpness", "highIsoNR", "clarity"];
  const EXTRA_FIELDS = ["iso", "exposureCompensation", "toning", "sensor"];
  const clone = (o) => (o == null ? o : JSON.parse(JSON.stringify(o)));
  const h = F.h;
  const kit = (name) => (F.components && F.components[name]) || (window.FujiLitKit && window.FujiLitKit[name]) || null;
  const toast = (m, o) => { try { F.toast(m, o); } catch (e) { console.error(e); } };
  const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  const normId = (x) => (x == null ? "" : String(x).replace(/^fxw-/, ""));
  const hasTag = (r, t) => !!r && Array.isArray(r.tags) && r.tags.some((x) => String(x).toLowerCase() === t);
  const isFavRec = (r) => hasTag(r, "favorite");
  const isBackupRec = (r) => hasTag(r, "backup");
  const uniq = (a) => [...new Set(a)];
  const byOrder = (a, b) => (Number(a.order) || 0) - (Number(b.order) || 0) || (b.createdAt || 0) - (a.createdAt || 0);
  const slotsList = () => (Array.isArray(F.state.slots) ? F.state.slots : null);

  // The connected body (the shell's bridge; "camera" and seven slots until one is known).
  function camName() {
    try { const n = typeof F.cameraName === "function" ? F.cameraName() : null; if (n) return String(n); } catch (_) { /* fallback */ }
    return "camera";
  }
  function slotN() {
    try { const n = typeof F.slotCount === "function" ? Number(F.slotCount()) : NaN; if (n >= 1 && n <= 12) return Math.floor(n); } catch (_) { /* fallback */ }
    return 7;
  }
  /** True once a body has connected, so a slot count is a fact and not the X-E5 default (review round 3, P2-14). */
  function bodyKnown() {
    try { const c = typeof F.camera === "function" ? F.camera() : null; return !!(c && c.known); } catch (_) { return false; }
  }
  /** Touch or phone width: favorites can't be dragged there (touch drag is off), so never suggest it. */
  const noDrag = () => matchMedia("(pointer: coarse), (max-width: 719px)").matches;
  /** A body with no custom slots over USB (review P1-1): nothing can be swapped in, only set by hand. */
  function noUsb() {
    try { if (typeof F.takesLoads === "function") return F.takesLoads() === false; } catch (_) { /* below */ }
    try { const c = typeof F.camera === "function" ? F.camera() : F.state.camera; return !!(c && (c.support === "unsupported" || c.state === "unsupported")); } catch (_) { return false; }
  }
  /** Copy a favorite's settings as plain text (for setting them by hand). */
  async function copyFav(f) {
    const r = recipeOf(f);
    const rows = Array.isArray(F.settingsRows) ? F.settingsRows : [];
    const lines = [f.name || "Sim"];
    for (const row of rows) {
      let v = null;
      try { v = row.fmt(r); } catch (_) { v = null; }
      if (v == null || v === "" || (row.muted && row.muted(r))) continue;
      lines.push(row.label + ": " + String(v).replace(/−/g, "-"));
    }
    if (f.url) lines.push(f.url);
    const text = lines.join("\n");
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch (_) {
      try { const ta = h("textarea", { "aria-hidden": "true" }); ta.style.cssText = "position:fixed;left:-9999px;opacity:0"; ta.value = text; document.body.append(ta); ta.select(); ok = document.execCommand("copy"); ta.remove(); } catch (_e) { ok = false; }
    }
    toast(ok ? "Settings copied" : "Couldn't copy the settings. Open the sim to read them.");
  }
  // Errors in plain words; never the service's own message.
  function friendly(e, what) {
    try { if (typeof F.friendlyError === "function") { const m = F.friendlyError(e, what); if (m) return String(m); } } catch (_) { /* fallback */ }
    return "Couldn't " + what + ". Try again.";
  }

  // Film badge (DESIGN 7.3): the shell's filmBadge, else stock.badge, else the short film name in the edge voice.
  const BADGE_COMPACT = { height: "18px", minHeight: "18px", padding: "0 7px 0 4px", gap: "5px" };
  function filmBadge(filmSim, opts) {
    opts = opts || {};
    let b = null;
    try {
      if (typeof F.filmBadge === "function") b = F.filmBadge(filmSim, opts);
      else { const k = kit("stock"); if (k && typeof k.badge === "function") { b = k.badge(filmSim, opts); if (opts.compact) Object.assign(b.style, BADGE_COMPACT); } }
    } catch (_) { b = null; }
    if (b) return b;
    let s = null;
    try { s = F.stock(filmSim); } catch (_) { s = null; }
    return h("span", { class: "fv-edge", text: (s && (s.label || s.name)) || filmSim || "Unknown film", title: filmSim || null });
  }

  function pickRecipe(src) {
    const r = {};
    if (!src) return r;
    for (const k of RECIPE_FIELDS.concat(EXTRA_FIELDS)) if (src[k] !== undefined) r[k] = src[k];
    if (src.exposureComp !== undefined && r.exposureCompensation === undefined) r.exposureCompensation = src.exposureComp;
    return r;
  }
  /** Two recipes are the same look when every setting both of them know agrees (at least 8, film sim included). */
  function sameLook(a, b) {
    if (!a || !b || !a.filmSim || !b.filmSim || String(a.filmSim).toLowerCase() !== String(b.filmSim).toLowerCase()) return false;
    let n = 0;
    for (const k of RECIPE_FIELDS) {
      const x = a[k], y = b[k];
      if (x == null || y == null) continue;
      if (typeof x === "number" || typeof y === "number" ? Number(x) !== Number(y) : String(x).toLowerCase() !== String(y).toLowerCase()) return false;
      n++;
    }
    return n >= 8;
  }
  function icon(name, size, cls) {
    const s = F.icon(name, size);
    if (cls) s.classList.add(cls);
    return s;
  }
  function ago(iso) {
    if (!iso) return "";
    const t = new Date(iso).getTime();
    if (!t) return "";
    const m = Math.round((Date.now() - t) / 60000);
    if (m < 1) return "Read just now";
    if (m < 60) return `Read ${m} min ago`;
    const hr = Math.round(m / 60);
    if (hr < 24) return `Read ${hr} h ago`;
    return "As of " + new Date(t).toLocaleDateString(undefined, { day: "numeric", month: "short" });
  }
  function goFavorites() { F.route.go("#/my-sims?show=favorites"); }

  // ==================================================================
  // Store: FujiLit.favorites
  // ==================================================================
  let favs = [];
  const listeners = new Set();
  function notify() {
    const l = list();
    for (const fn of [...listeners]) { try { fn(l); } catch (e) { console.error(e); } }
    F.emit("favorites", l);
  }
  function list() { return clone(favs); }
  function syncFrom(recipes) {
    const next = (recipes || []).filter((r) => isFavRec(r) && !isBackupRec(r)).sort(byOrder);
    if (JSON.stringify(next) !== JSON.stringify(favs)) { favs = next; notify(); }
    migrate(recipes);
  }
  F.on("recipes", syncFrom);

  /** A record that is already in the library (not a backup), when x is one. */
  function libRecord(x) {
    if (!x || typeof x !== "object" || !x.id || x.recipe) return null;
    const all = Array.isArray(F.state.recipes) ? F.state.recipes : [];
    const r = all.find((y) => y.id === x.id);
    return r && !isBackupRec(r) ? r : null;
  }

  /** find(x): a favorite by library id, sim id (fxw- or bare), post URL, sim object, library record or camera slot. */
  function find(x) {
    if (x == null) return null;
    if (typeof x === "string" || typeof x === "number") {
      const s = String(x);
      return favs.find((f) => f.id === s || (f.simId && normId(f.simId) === normId(s)) || (f.url && f.url === s)) || null;
    }
    if (typeof x === "object") {
      if (x.id && favs.some((f) => f.id === x.id)) return favs.find((f) => f.id === x.id);
      if (libRecord(x)) return null; // a library record is a favorite only by its own id
      const sid = x.simId != null ? x.simId : (x.slot == null && !x.createdAt ? x.id : null);
      const url = x.url || x.sourceUrl || null;
      const hit = favs.find((f) => (sid && f.simId && normId(f.simId) === normId(sid)) || (url && f.url && f.url === url));
      if (hit) return hit;
      const rec = x.recipe || (x.filmSim && x.createdAt ? x : null);
      if (rec && !url && !sid) return favs.find((f) => !f.simId && sameLook(f, rec)) || null;
    }
    return null;
  }
  function has(x) { return !!find(x); }

  /** Build the library record for anything that can be favorited. */
  async function recordOf(sim) {
    if (!sim) throw new Error("Nothing to add.");
    const base = { tags: ["favorite"], notes: "" };
    // Already in the library (saved from the camera, imported): tag it where it is.
    const lr = libRecord(sim);
    if (lr) {
      const kind = lr.favKind || (lr.sourceUrl ? "catalog" : /camera/i.test(lr.source || "") ? "camera" : "import");
      return Object.assign(clone(lr), {
        tags: uniq((lr.tags || []).filter((t) => String(t).toLowerCase() !== "saved").concat("favorite")),
        favAdded: !hasTag(lr, "saved"), favKind: kind, url: lr.url || lr.sourceUrl || null,
      });
    }
    // A slot read from the camera: { slot, name, recipe }
    if (sim.slot >= 1 && sim.slot <= 12 && sim.recipe && !sim.url && !sim.sourceUrl) {
      return Object.assign(pickRecipe(sim.recipe), base, {
        name: sim.name || `C${sim.slot}`, favKind: "camera", source: `Camera C${sim.slot}`,
        simId: sim.matchSimId || null, url: null, image: null, thumb: null,
      });
    }
    // A catalog sim, feed item, card or imported screenshot sim.
    let n = F.normSim(sim);
    if (n && !n.recipe && n.id && !/^(fav|import|shot):/.test(n.id)) { try { n = await F.getSim(n.id); } catch (_) { /* keep partial */ } }
    if (!n || !n.recipe) throw new Error("FujiLit couldn't read this sim's settings, so it can't be a favorite yet.");
    const im = n.images[0] || {};
    const imported = /^(import|shot):/.test(n.id) || sim.source === "Screenshot" || sim.imported;
    return Object.assign(pickRecipe(n.recipe), base, {
      name: n.name, favKind: imported ? "import" : "catalog", source: imported ? "Imported" : "Fuji X Weekly",
      simId: imported ? null : n.id, url: n.url || null, image: im.src || null, thumb: im.thumb || null,
      imageW: im.w || null, imageH: im.h || null, look: n.look || null,
    });
  }

  let pending = Promise.resolve();
  const queue = (fn) => (pending = pending.then(fn, fn));
  function refreshLibrary() { if (typeof F.loadRecipes === "function") return F.loadRecipes(); return null; }
  const frontOrder = () => (favs.length ? Math.min(...favs.map((f) => Number(f.order) || 0)) - 1 : 0);

  /** add(sim) -> Promise<favorite>. New favorites go to the front. Re-adding returns the existing one. */
  async function add(sim, opts) {
    const existing = find(sim);
    if (existing) return clone(existing);
    let rec;
    try { rec = await recordOf(sim); } catch (e) { toast(e && /settings/.test(e.message || "") ? e.message : friendly(e, "add it to Favorites")); throw e; }
    rec.order = opts && opts.order != null ? opts.order : frontOrder();
    const temp = Object.assign({ id: "pending-" + Math.random().toString(36).slice(2, 8), createdAt: Date.now() }, rec);
    favs = favs.concat([temp]).sort(byOrder);
    notify();
    try {
      const out = await queue(() => F.api.post("/api/recipes", rec));
      favs = favs.map((f) => (f.id === temp.id ? Object.assign({}, temp, out) : f));
      notify();
      queue(refreshLibrary);
      if (!(opts && opts.quiet)) {
        const added = favs.find((f) => f.id === out.id) || out;
        toast("Added to Favorites", { action: "Undo", onAction: () => { remove(added.id, { quiet: true }).catch(() => {}); } });
      }
      return clone(out);
    } catch (e) {
      favs = favs.filter((f) => f.id !== temp.id);
      notify();
      toast(friendly(e, "add it to Favorites"));
      throw e;
    }
  }
  /** Drop the "favorite" tag from a record that was in the library before it was hearted. */
  function untagged(f) {
    const rec = clone(f);
    rec.tags = (rec.tags || []).filter((t) => String(t).toLowerCase() !== "favorite");
    delete rec.order; delete rec.favAdded;
    return rec;
  }
  /** remove(id) -> Promise<boolean>. HUD with Undo. */
  async function remove(idOrSim, opts) {
    const f = find(idOrSim);
    if (!f) return false;
    // Only a slot saved from the camera keeps its record (it still has a tab, From my camera). Anything else
    // un-hearted has no tab to live in now "All" is gone, and the migration would re-tag it, so it is deleted (Undo restores it).
    const keepRecord = !!f.favAdded && !/^pending-/.test(f.id) && /camera/i.test(f.source || "");
    favs = favs.filter((x) => x.id !== f.id);
    notify();
    try {
      if (keepRecord) await queue(() => F.api.post("/api/recipes", untagged(f)));
      else if (!/^pending-/.test(f.id)) await queue(() => F.api.deleteRecipe(f.id));
      queue(refreshLibrary);
    } catch (e) {
      favs = favs.concat([f]).sort(byOrder);
      notify();
      toast(friendly(e, "remove it"));
      return false;
    }
    if (!(opts && opts.quiet)) {
      // One wording for the heart everywhere (review P1-2): "Added to Favorites" / "Removed from Favorites".
      toast("Removed from Favorites", {
        action: "Undo", onAction: () => {
          const rec = clone(f);
          if (!keepRecord) ["id", "createdAt", "updatedAt"].forEach((k) => delete rec[k]);
          queue(() => F.api.post("/api/recipes", rec)).then(() => queue(refreshLibrary)).catch((e) => toast(friendly(e, "put it back")));
          favs = favs.concat([Object.assign({}, f, keepRecord ? {} : { id: "pending-" + Math.random().toString(36).slice(2, 8) })]).sort(byOrder);
          notify();
        },
      });
    }
    return true;
  }
  /** toggle(sim) -> Promise<boolean> (true when it is now a favorite). */
  async function toggle(sim) {
    const f = find(sim);
    if (f) { await remove(f.id); return false; }
    await add(sim);
    return true;
  }
  /** reorder(ids): ids in the new order (library ids). Favorites not listed keep their place after them. */
  function reorder(ids) {
    const want = (ids || []).map(String);
    const rest = favs.filter((f) => !want.includes(f.id));
    const ordered = want.map((id) => favs.find((f) => f.id === id)).filter(Boolean).concat(rest);
    const changed = [];
    ordered.forEach((f, i) => { if (Number(f.order) !== i) { f.order = i; changed.push(f); } });
    favs = ordered;
    notify();
    if (!changed.length) return Promise.resolve();
    return queue(async () => {
      for (const f of changed) if (!/^pending-/.test(f.id)) await F.api.post("/api/recipes", f);
    }).then(() => queue(refreshLibrary)).catch((e) => toast(friendly(e, "save the new order")));
  }
  function on(fn) { listeners.add(fn); return () => listeners.delete(fn); }

  // ---- migration: the old Save button's records become favorites (review P1-3) ----
  const migrated = new Set();
  let migrating = false;
  function isLegacySave(r) {
    if (!r || !r.id || isBackupRec(r) || isFavRec(r) || migrated.has(r.id)) return false;
    if (hasTag(r, "saved")) return true;
    // With "All" gone from My Sims (review P1-2) every kept record must land in a tab: anything that isn't a
    // backup or a slot saved from the camera (old saves, imports kept with the old Save button) is a favorite.
    return !/camera/i.test(r.source || "");
  }
  async function migrate(recipes) {
    if (migrating) return;
    const legacy = (recipes || []).filter(isLegacySave);
    if (!legacy.length) return;
    migrating = true;
    let changed = false;
    try {
      let order = favs.length ? Math.max(...favs.map((f) => Number(f.order) || 0)) + 1 : 0;
      for (const r of legacy) {
        migrated.add(r.id);
        const dup = favs.find((f) => (r.simId && f.simId && normId(f.simId) === normId(r.simId)) || (r.sourceUrl && f.url && f.url === r.sourceUrl));
        if (dup) { await queue(() => F.api.deleteRecipe(r.id)); changed = true; continue; }
        const rec = Object.assign(clone(r), {
          tags: uniq((r.tags || []).filter((t) => String(t).toLowerCase() !== "saved").concat("favorite")),
          order: order++, favKind: r.favKind || (r.source === "Screenshot" || hasTag(r, "imported") ? "import" : "catalog"), url: r.url || r.sourceUrl || null, thumb: r.thumb || r.image || null,
        });
        await queue(() => F.api.post("/api/recipes", rec));
        changed = true;
      }
    } catch (e) { console.error("FujiLit: moving saved sims into Favorites stopped", e); }
    finally { migrating = false; }
    if (changed) queue(refreshLibrary);
  }

  /** The recipe to load for a favorite (settings only, name = the favorite's name). */
  function recipeOf(f) { return Object.assign(pickRecipe(f), { name: f.name }); }
  /** The id a favorite uses in the Camera bag: its catalog id, else "fav:<library id>". */
  const bagIdOf = (f) => (f.simId ? String(f.simId) : "fav:" + f.id);
  /** The sim shape the Camera bag takes. The recipe is embedded, so nothing has to be fetched. */
  function bagSimOf(f) {
    return { id: bagIdOf(f), name: f.name, filmSim: f.filmSim, url: f.url || null, recipe: recipeOf(f),
      images: f.image || f.thumb ? [{ src: f.image || f.thumb, thumb: f.thumb || f.image, width: f.imageW, height: f.imageH }] : [] };
  }
  /** A bag item back into the shape bag.add takes. */
  function bagItemSim(it) {
    return { id: it.simId, name: it.name, filmSim: it.filmSim, url: it.url || null, recipe: it.recipe || null,
      images: it.thumb ? [{ src: it.thumb, thumb: it.thumb }] : [] };
  }

  /**
   * Stage a favorite in the Camera bag against slot n. Never writes.
   * Returns { item, revert() } or null when refused. revert() takes back exactly what this did.
   */
  function stage(f, n) {
    const B = F.bag;
    const id = bagIdOf(f);
    const before = B.items();
    const wasEmpty = before.length === 0;
    const mine = before.find((x) => x.simId === id) || null;
    const occupant = before.find((x) => x.slot === n && x.simId !== id) || null;
    let dropped = null;
    if (mine) B.move(id, n);
    else {
      if (before.length >= slotN()) {
        if (!occupant) { toast("Your Camera bag is full. Remove a sim to add another."); return null; }
        B.remove(occupant.simId);
        dropped = occupant;
      }
      const it = B.add(bagSimOf(f), n);
      if (!it) { if (dropped) B.add(bagItemSim(dropped), dropped.slot); return null; }
      if (it.slot !== n) B.move(id, n);
    }
    const moved = occupant && !dropped ? B.items().find((x) => x.simId === occupant.simId) : null;
    let reverted = false;
    const revert = () => {
      if (reverted) return;
      reverted = true;
      if (mine) B.move(id, mine.slot); // the move swapped the occupant; this swaps it back
      else {
        B.remove(id);
        if (dropped) B.add(bagItemSim(dropped), dropped.slot);
        else if (moved && moved.slot !== occupant.slot) B.move(occupant.simId, occupant.slot);
      }
      if (wasEmpty && /^#\/bag/.test(location.hash) && typeof F.closeBag === "function") F.closeBag();
    };
    if (dropped) {
      toast(`Replaced ${dropped.name || "a sim"} on Slot ${n} in your Camera bag`, { action: "Undo", onAction: revert });
    }
    return { item: B.items().find((x) => x.simId === id) || null, revert };
  }

  /** swap(favoriteId, slot): stage it on that slot and review only that slot. Cancel takes it back. */
  function swap(idOrFav, n) {
    const f = typeof idOrFav === "object" && idOrFav && idOrFav.tags ? idOrFav : find(idOrFav);
    if (!f || !(n >= 1 && n <= slotN())) return false;
    if (noUsb()) { toast(`Your ${camName()} can't load sims over USB. Copy the settings and set them by hand.`); return false; }
    const st = stage(f, n);
    if (!st) return false;
    review([n], st.revert);
    return true;
  }
  /** swapMany([{ id, slot }]): stage a set, then review those slots once. */
  function swapMany(pairs) {
    const reverts = [], slots = [];
    for (const p of pairs || []) {
      const f = find(p.id), n = Number(p.slot);
      const st = f && n >= 1 && n <= slotN() ? stage(f, n) : null;
      if (st) { reverts.push(st.revert); slots.push(n); }
    }
    if (slots.length) review(slots, () => reverts.reverse().forEach((r) => r()));
    return slots.length;
  }

  /**
   * Open the review sheet for just these slots (Package B's load.open({ only })). When the sheet closes
   * without a load having run, the staging is taken back.
   */
  function review(slots, revert) {
    // The bag opens itself when it was empty; let that route settle, then open the review sheet over it.
    setTimeout(() => {
      let settled = false, ran = false;
      const cancel = () => { if (settled) return; settled = true; try { revert(); } catch (e) { console.error(e); } };
      const done = () => { settled = true; };
      let off = null;
      try { off = F.on("load", (d) => { if (d && d.running) ran = true; }); } catch (_) { off = null; }
      const load = kit("load");
      try {
        if (load && typeof load.open === "function") load.open({ only: slots.slice(), reason: "swap", onCancel: cancel, onDone: done });
        else F.loadBag();
      } catch (e) {
        console.error(e);
        cancel();
        toast("Couldn't open the review. Open the Camera bag to load.");
        return;
      }
      watchSheet((closed) => {
        if (typeof off === "function") { try { off(); } catch (_) { /* ignore */ } }
        if (!closed) return; // never saw a sheet: leave the bag as it is
        if (ran) done(); else cancel();
      });
    }, 120);
  }
  function sheetVisible() {
    return !!document.querySelector("#sheet-layer:not([hidden]), .fjb-sheet-layer:not([hidden])");
  }
  /** cb(true) once a review sheet has opened and closed again; cb(false) if none opened within 4s. */
  function watchSheet(cb) {
    let seen = false;
    const t0 = Date.now();
    const iv = setInterval(() => {
      const vis = sheetVisible();
      if (vis) seen = true;
      else if (seen) { clearInterval(iv); cb(true); }
      else if (Date.now() - t0 > 4000) { clearInterval(iv); cb(false); }
    }, 150);
  }

  F.favorites = { list, has, toggle, add, remove, reorder, on,
    // extra (stable)
    find, swap, swapMany, recipeOf, bagSimOf, sameLook, migrate };

  // ---- demo seed: mock/favorites.json goes into the in-memory demo library once per page load ----
  let seeded = false;
  async function seedDemo() {
    if (seeded || !F.demo) return;
    seeded = true;
    try {
      const res = await fetch("mock/favorites.json", { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      const rows = Array.isArray(data) ? data : data.favorites || [];
      for (const r of rows) {
        const rec = clone(r);
        delete rec.id; delete rec.sourceUrl;
        await F.api.post("/api/recipes", rec);
      }
      await refreshLibrary();
    } catch (e) { console.error(e); }
  }
  F.on("demo", (on) => { if (on) setTimeout(seedDemo, 0); });
  if (F.demo) setTimeout(seedDemo, 0);

  // ==================================================================
  // Panel (mounted by My Sims under its Favorites filter)
  // ==================================================================
  const v = {
    root: null, scroller: null, dock: null, slotsEl: null, grid: null, empty: null, none: null,
    slotState: "idle",   // idle | reading | none | error
    cards: new Map(),    // fav id -> card element
    pop: null,
    drag: null,
    matchPhotos: new Map(),
    visible: false,
    q: "",
  };

  function cameraConnected() { const c = F.state.camera; return !!(c && c.connected); }
  function slotOf(n) { const s = slotsList(); return s ? s.find((x) => x.slot === n) || null : null; }
  function favOnSlot(n) { const s = slotOf(n); return s && s.recipe ? favs.find((f) => sameLook(f, s.recipe)) || null : null; }
  function slotsShowing(f) {
    const s = slotsList();
    return s ? s.filter((x) => x.recipe && sameLook(f, x.recipe)).map((x) => x.slot) : [];
  }
  // ---- a face for every slot (review round 3, P1-4) ----
  // Order: a favorite with that look; then components/slot.js faceOf(): the sim FujiLit loaded there (kept until the
  // slot reads back as something else), the exact catalog match, the nearest close catalog sim (said as "Close to …").
  // When faceOf has no photo for a match or a near sim, it is fetched from the catalog by id. Only then the film's
  // stock colours, and the engraved code while the slot is unread.
  F.on("load", (d) => { if (d && !d.running && v.root) renderDock(); });
  function kitFace(n, s) {
    const k = kit("slot");
    if (!k || typeof k.faceOf !== "function") return null;
    try { return k.faceOf(n, s || null); } catch (_) { return null; }
  }
  function photoFor(id) {
    if (!id) return null;
    const m = v.matchPhotos.get(id);
    if (m) return m;
    if (!v.matchPhotos.has(id) && typeof F.getSim === "function") {
      v.matchPhotos.set(id, null);
      F.getSim(id).then((sim) => {
        const im = sim && sim.images && sim.images[0];
        if (im) { v.matchPhotos.set(id, { photo: im.src, thumb: im.thumb || im.src, filmSim: (sim.recipe && sim.recipe.filmSim) || sim.filmSim, name: sim.name }); renderDock(); }
      }).catch(() => {});
    }
    return null;
  }
  function nearOf(s) {
    const nr = s && s.nearest;
    const id = s && (s.nearestSimId || (nr && (nr.simId || nr.id)));
    return id || (nr && (nr.photo || nr.thumb)) ? { id: id || null, name: (nr && nr.name) || null, photo: nr && (nr.photo || nr.thumb), thumb: nr && (nr.thumb || nr.photo), filmSim: nr && nr.filmSim } : null;
  }
  function slotPhoto(n) {
    const s = slotOf(n);
    const film = s && s.recipe ? s.recipe.filmSim : null;
    const f = favOnSlot(n);
    if (f && (f.thumb || f.image)) return { photo: f.image, thumb: f.thumb || f.image, filmSim: f.filmSim };
    const kf = kitFace(n, s);
    if (kf && (kf.photo || kf.thumb)) return { photo: kf.photo, thumb: kf.thumb, filmSim: film || kf.filmSim, near: kf.source === "nearest" ? kf.name || null : null };
    if (s && s.matchSimId) { const p = photoFor(s.matchSimId); if (p) return Object.assign({}, p, { filmSim: film || p.filmSim, name: undefined }); }
    const near = nearOf(s);
    const score = s ? Number(s.nearestScore != null ? s.nearestScore : s.nearest && s.nearest.score) : NaN;
    if (near && near.id && !(score < 0.5)) {
      const p = photoFor(near.id);
      if (p && (p.photo || p.thumb)) return { photo: p.photo, thumb: p.thumb, filmSim: film || p.filmSim, near: near.name || p.name || null };
    }
    return { photo: null, thumb: null, filmSim: film };
  }
  async function ensureSlots() {
    if (slotsList() || v.slotState === "reading") return;
    if (F.demo) {
      v.slotState = "reading"; renderDock();
      try { await F.readSlots(); v.slotState = "idle"; } catch (_) { v.slotState = "error"; }
      renderDock(); renderGrid();
      return;
    }
    try {
      const r = await F.api.get("/api/camera/slots?cached=true");
      if (r && Array.isArray(r.slots) && !slotsList()) {
        F.state.slots = r.slots;
        F.state.slotsReadAt = r.readAt || null;
        F.emit("slots", r.slots);
      }
      v.slotState = "idle";
    } catch (_) { v.slotState = "none"; }
    renderDock(); renderGrid();
  }
  function readNow(btn) {
    if (btn) btn.classList.add("is-busy");
    v.slotState = "reading"; renderDock();
    F.readSlots().then(() => { v.slotState = "idle"; }, (e) => { v.slotState = "error"; toast(friendly(e, "read your camera")); })
      .finally(() => { renderDock(); renderGrid(); });
  }
  function planAll() {
    const bagKit = kit("bag");
    try {
      if (bagKit && typeof bagKit.open === "function") { bagKit.open({ plan: true }); return; }
    } catch (e) { console.error(e); }
    if (typeof F.openBag === "function") F.openBag(); else F.route.go("#/bag");
  }

  // ---------------------------------------------------------------- frame
  function build() {
    const root = h("div", { class: "fv fv-panel" });
    v.root = root;
    v.dockMeta = h("span", { class: "fv-dock-meta" });
    v.dockActions = h("div", { class: "fv-dock-actions" });
    v.slotsEl = h("ol", { class: "fv-slots", "aria-label": "On your camera" });
    v.chip = h("div", { class: "fv-chip", "aria-hidden": "true", hidden: true });
    v.dock = h("section", { class: "fv-dock", "aria-labelledby": "fv-dock-title" },
      h("div", { class: "fv-dock-head" }, h("h2", { class: "fv-h2", id: "fv-dock-title", text: "On your camera" }), v.dockMeta, v.dockActions),
      h("div", { class: "fv-slots-wrap" }, v.slotsEl, v.chip));
    v.lede = h("p", { class: "fv-lede" });
    v.grid = h("ol", { class: "fv-grid", "aria-label": "Your favorites" });
    v.empty = h("div", { class: "fv-emptyhost", hidden: true });
    v.none = h("p", { class: "fv-none", hidden: true });
    v.live = h("div", { class: "fv-sr", role: "status", "aria-live": "polite" });
    root.append(v.dock, v.lede, v.grid, v.none, v.empty, v.live);
    root.addEventListener("pointerdown", onPointerDown);
    root.addEventListener("keydown", onKey);
    return root;
  }
  function onScroll() {
    if (!v.dock || !v.scroller) return;
    const top = v.scroller.getBoundingClientRect ? v.scroller.getBoundingClientRect().top : 0;
    v.dock.classList.toggle("is-stuck", v.dock.getBoundingClientRect().top <= top + 1 && v.scroller.scrollTop > 0);
  }
  /** mount(host): put the panel in host (built once; nodes and focus survive). */
  function mount(host) {
    if (!v.root) build();
    if (v.root.parentNode !== host) host.replaceChildren(v.root);
    const sc = host.closest(".view") || document.scrollingElement;
    if (sc !== v.scroller) {
      if (v.scroller) v.scroller.removeEventListener("scroll", onScroll);
      v.scroller = sc;
      sc.addEventListener("scroll", onScroll, { passive: true });
    }
    show();
    return v.root;
  }
  function show() { v.visible = true; registerMenus(); ensureSlots(); renderAll(); }
  function hide() { v.visible = false; closePop(); if (v.drag) cancelDrag(); }
  function setQuery(q) { v.q = String(q || "").trim().toLowerCase(); if (v.root) renderGrid(); }
  function renderAll() { renderDock(); renderGrid(); }
  function announce(t) { if (v.live) v.live.textContent = t; }

  // ---------------------------------------------------------------- the dock (On your camera)
  function renderDock() {
    if (!v.root) return;
    const N = slotN();
    const slots = slotsList();
    const connected = cameraConnected();
    const reading = v.slotState === "reading" || F.state.reading;
    // No custom slots over USB: there is no slot strip to show or plan, only an honest line (review P1-1).
    v.dock.classList.toggle("is-byhand", noUsb());
    if (noUsb()) {
      v.dockMeta.textContent = "";
      v.dockActions.replaceChildren();
      v.slotsEl.replaceChildren(h("li", { class: "fv-byhand" },
        h("strong", { text: `Your ${camName()} can't load sims over USB.` }),
        h("span", { text: " Keep favorites here, then copy a sim's settings and set them on the camera by hand." })));
      v.slotsEl.style.removeProperty("--fv-slots");
      return;
    }
    v.dockMeta.textContent = reading ? "Reading your camera…" : slots ? ago(F.state.slotsReadAt) : connected ? "Not read yet" : "No camera connected";

    v.dockActions.replaceChildren();
    if (!slots && !reading && connected) {
      v.dockActions.append(h("button", { class: "btn", type: "button", onclick: (e) => readNow(e.currentTarget) }, "Read my camera"));
    }
    // No slot count until a body has said how many it has (review round 3, P2-14).
    const plan = h("button", { class: "btn", type: "button", onclick: planAll }, icon("bag", 16), bodyKnown() ? `Plan all ${N} slots` : "Plan your slots");
    plan.title = `Open your Camera bag to choose a sim for each slot on your ${camName()}`;
    v.dockActions.append(plan);

    const slotKit = kit("slot");
    const stock = kit("stock");
    const inUse = F.state.camera && F.state.camera.currentSlot;
    v.slotsEl.style.setProperty("--fv-slots", String(N));
    v.slotsEl.replaceChildren();
    for (let n = 1; n <= N; n++) {
      const s = slotOf(n);
      const pic = slotPhoto(n);
      const name = s ? (s.name == null || s.name === "" ? "Unnamed" : s.name) : null;
      const film = pic.filmSim || (s && s.recipe ? s.recipe.filmSim : null);
      const li = h("li", { class: "fv-slot" + (n === inUse ? " is-in-use" : "")
        + (!slots && !reading && !connected ? " is-disabled" : ""), "data-slot": String(n), "data-fav-drop": String(n) });
      // The slot's face is the one slot tile (components/slot.js, review round 3, P2-2): its photo when one is known,
      // else the film's colours, else the engraved code. The tile carries the red index dot for the slot in use.
      const label = ["Slot " + n, "C" + n, name || (reading ? "reading" : "not read yet"), pic.near ? "photo of the closest sim, " + pic.near : null, n === inUse ? "in use" : null].filter(Boolean).join(", ");
      let tile = null;
      if (slotKit && typeof slotKit.tile === "function") {
        try {
          tile = slotKit.tile({ n, name: name || "", photo: pic.photo, thumb: pic.thumb, filmSim: s ? film : null, label: false, inUse: n === inUse });
          tile.classList.add("fv-slot-media");
          const face = tile.flSlot && tile.flSlot.face;
          if (face) { face.setAttribute("aria-label", label); face.title = pic.near ? `${name}, close to ${pic.near}` : (name || ""); }
        } catch (e) { console.error(e); tile = null; }
      }
      if (!tile) {
        tile = h("div", { class: "fv-slot-media fv-tile-fallback", role: "img", "aria-label": label }, h("span", { class: "fv-edge", text: "C" + n }));
      }
      if (reading && !s) tile.classList.add("is-reading");
      if (pic.near) tile.classList.add("is-near");
      if (stock) li.append(Object.assign(stock.rebate(s ? film : null, { skeleton: !s }), { className: "fl-rebate fv-slot-rebate" + (s ? "" : " is-blank") }));
      const meta = h("div", { class: "fv-slot-meta" }, h("span", { class: "fv-slot-label", text: "Slot " + n }),
        h("span", { class: "fv-slot-code fv-edge", text: "C" + n }),
        n === inUse ? h("span", { class: "fv-slot-tag", text: "In use" }) : null);
      const nm = h("span", { class: "fv-slot-name fv-verbatim" + (name ? "" : " is-unknown"), text: name || (reading ? "Reading…" : "Not read yet") });
      if (name) nm.title = name;
      li.append(tile, meta, h("div", { class: "fv-slot-text" }, nm,
        pic.near ? h("span", { class: "fv-slot-near", text: "Close to " + pic.near, title: "Close to " + pic.near }) : null));
      if (s && s.recipe) {
        const fav = favOnSlot(n);
        const b = h("button", { class: "fv-slot-act fv-heart-mini" + (fav ? " is-on" : ""), type: "button", "aria-pressed": fav ? "true" : "false",
          "aria-label": fav ? `${name} is in Favorites. Remove it` : `Add ${name} (Slot ${n}) to Favorites`,
          title: fav ? "In Favorites" : "Add to Favorites",
          onclick: () => { if (fav) remove(fav.id); else add(Object.assign({}, s), {}).catch(() => {}); } }, icon("favorites", 16));
        li.append(b);
      }
      v.slotsEl.append(li);
    }
  }

  /** The one place a favorite meets a slot: stage it and review that slot. */
  function putOnSlot(f, n) { if (f) swap(f, n); }

  // ---------------------------------------------------------------- the grid
  function matches(f) {
    if (!v.q) return true;
    const hay = [f.name, f.filmSim, f.source, f.look].filter(Boolean).join(" ").toLowerCase();
    return v.q.split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
  }
  function renderGrid() {
    if (!v.root) return;
    v.empty.hidden = favs.length > 0;
    v.grid.hidden = favs.length === 0;
    v.lede.hidden = favs.length === 0;
    // Touch drag is off, so phones and touch screens get the button route only (review round 3, P2-7).
    v.lede.textContent = noUsb()
      ? (noDrag() ? "Copy settings gives you the list to set by hand." : "Drag between favorites to reorder. Copy settings gives you the list to set by hand.")
      : noDrag() ? `Use Swap into to put a favorite on a slot of your ${camName()}.`
        : `Drag a favorite onto a slot, or use Swap into, to put it on your ${camName()}. Drag between favorites to reorder.`;
    if (!favs.length) { v.none.hidden = true; renderEmpty(); v.cards.clear(); v.grid.replaceChildren(); return; }
    const seen = new Set();
    const nodes = favs.map((f) => { seen.add(f.id); const c = cardFor(f); c.hidden = !matches(f); return c; });
    for (const [id, node] of v.cards) if (!seen.has(id)) { node.remove(); v.cards.delete(id); }
    const shown = nodes.filter((n) => !n.hidden).length;
    v.none.hidden = shown > 0;
    if (!shown) v.none.textContent = `No favorites match “${v.q}”.`;
    // Keep existing nodes (focus survives), only re-append when order differs.
    const same = nodes.length === v.grid.children.length && nodes.every((n, i) => v.grid.children[i] === n);
    if (!same) flip(() => v.grid.replaceChildren(...nodes));
  }

  function cardFor(f) {
    const key = JSON.stringify([f.name, f.image, f.thumb, f.filmSim, f.look, f.source, f.favKind, slotsShowing(f), f.simId, noUsb()]);
    const old = v.cards.get(f.id);
    if (old && old.dataset.key === key) return old;
    const card = buildCard(f);
    card.dataset.key = key;
    if (old) {
      const hadFocus = old.contains(document.activeElement) ? document.activeElement.dataset.part : null;
      old.replaceWith(card);
      if (hadFocus) { const t = card.querySelector(`[data-part="${hadFocus}"]`); if (t) t.focus(); }
    }
    v.cards.set(f.id, card);
    return card;
  }

  function buildCard(f) {
    const on = slotsShowing(f);
    const li = h("li", { class: "fv-card", "data-fav-id": f.id });
    const media = h("div", { class: "fv-media" });
    const openable = !!f.simId;
    const open = h("button", { class: "fv-open", type: "button", "data-part": "open",
      "aria-label": `${f.name}${f.filmSim ? ", " + f.filmSim : ""}${on.length ? ", on Slot " + on.join(" and ") : ""}. ${openable ? "Open" : noUsb() ? "Copy settings" : "Swap into a slot"}` });
    const ph = kit("photo");
    const photo = ph
      ? ph({ src: f.image, thumb: f.thumb || f.image, w: f.imageW, h: f.imageH, ratio: 1.5, filmSim: f.filmSim, name: f.name, width: 300, alt: "", radius: 0, proxy: F.demo ? false : undefined })
      : h("div", { class: "fv-photo-fallback" });
    photo.classList.add("fv-photo");
    open.append(photo);
    const stock = kit("stock");
    const right = on.length ? "ON C" + on.join(" C") : "";
    open.append(stock ? stock.rebate(f.filmSim, { right }) : filmBadge(f.filmSim));
    open.addEventListener("click", (e) => {
      if (v.suppressClick) { e.preventDefault(); return; }
      if (openable) F.route.go("#/sim/" + encodeURIComponent(f.simId));
      else if (noUsb()) copyFav(f);
      else openPop(f, li.querySelector(".fv-swap"));
    });
    media.append(open);
    media.append(h("span", { class: "fv-knurl", "aria-hidden": "true" }));
    const heart = h("button", { class: "btn-round fv-round fv-heart fl-heart", type: "button", "data-part": "heart", "aria-pressed": "true",
      "aria-label": `Remove ${f.name} from Favorites`, title: "Remove from Favorites", onclick: (e) => { e.stopPropagation(); remove(f.id); } },
    icon("favorites", 16));
    media.append(heart);
    li.append(media);

    const sub = f.favKind === "camera" ? (f.source ? `From your camera, ${f.source.replace(/^Camera\s*/i, "")}` : "From your camera")
      : f.favKind === "import" ? "Imported" : f.look || f.source || "";
    const swapBtn = noUsb()
      ? h("button", { class: "btn fv-swap", type: "button", "data-part": "swap", onclick: () => copyFav(f) }, h("span", { text: "Copy settings" }))
      : h("button", { class: "btn fv-swap", type: "button", "data-part": "swap", "aria-haspopup": "dialog",
        onclick: (e) => openPop(f, e.currentTarget) }, h("span", { text: "Swap into…" }), icon("chevronDown", 14));
    li.append(h("div", { class: "fv-text" },
      h("div", { class: "fv-name", text: f.name, title: f.name }),
      sub ? h("div", { class: "fv-sub", text: sub, title: sub }) : null,
      swapBtn));
    return li;
  }

  function renderEmpty() {
    if (typeof F.emptyState === "function") {
      v.empty.replaceChildren(F.emptyState({ icon: "favorites", title: "No favorites yet",
        text: "Tap the heart on any sim to keep it here. To keep a look that's already on your camera, use the heart beside its slot above.",
        action: h("button", { class: "btn", type: "button", onclick: () => F.route.go("#/browse") }, "Browse Sims") }));
      return;
    }
    v.empty.replaceChildren(h("div", { class: "fl-empty" },
      h("span", { class: "fl-empty-icon", "aria-hidden": "true" }, icon("favorites", 48)),
      h("h2", { class: "fl-empty-title", text: "No favorites yet" }),
      h("p", { class: "fl-empty-text", text: "Tap the heart on any sim to keep it here. To keep a look that's already on your camera, use the heart beside its slot above." }),
      h("div", { class: "fl-empty-actions" }, h("button", { class: "btn", type: "button", onclick: () => F.route.go("#/browse") }, "Browse Sims"))));
  }

  // FLIP for reorders and removals (220ms --ease; skipped with reduced motion or many items).
  function flip(mutate) {
    const items = [...v.grid.children];
    if (reduced() || items.length > 60 || !v.visible) { mutate(); return; }
    const before = new Map(items.map((n) => [n, n.getBoundingClientRect()]));
    mutate();
    for (const n of v.grid.children) {
      if (n.hidden) continue;
      const b = before.get(n);
      if (!b) { n.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: "cubic-bezier(.2,.8,.2,1)" }); continue; }
      if (n.classList.contains("is-dragging")) continue;
      const a = n.getBoundingClientRect();
      const dx = b.left - a.left, dy = b.top - a.top;
      if (dx || dy) n.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }], { duration: 220, easing: "cubic-bezier(.2,.8,.2,1)" });
    }
  }

  // ---------------------------------------------------------------- Swap into… popover
  function openPop(f, anchor) {
    closePop();
    if (noUsb()) { copyFav(f); return; }
    const N = slotN();
    const slotKit = kit("slot");
    const slots = slotsList();
    const inUse = F.state.camera && F.state.camera.currentSlot;
    const hint = h("p", { class: "fv-pop-hint" });
    const setHint = (n) => {
      hint.replaceChildren();
      if (!n) { hint.textContent = `Press 1 to ${N}, or click a slot.`; return; }
      const s = slotOf(n);
      hint.append(h("span", { class: "fv-pop-slot", text: `Slot ${n} ` }));
      if (s) hint.append(h("span", { text: "replaces " }), h("span", { class: "fv-verbatim fv-pop-name", text: s.name || "Unnamed" }));
      else hint.append(h("span", { text: "hasn't been read yet" }));
    };
    setHint(null);
    const pick = (n) => { closePop(true); putOnSlot(find(f.id) || f, n); };
    let strip = null;
    if (slotKit) {
      try {
        strip = slotKit.strip({ interactive: true, size: 44, label: "Which slot?", inUse,
          slots: Array.from({ length: N }, (_, i) => { const n = i + 1; const s = slotOf(n); const p = slotPhoto(n); return { n, name: s ? s.name : "", photo: p.photo, thumb: p.thumb, filmSim: p.filmSim }; }),
          onPick: pick });
        for (let n = 1; n <= N; n++) {
          const t = strip.flStrip && strip.flStrip.tile(n);
          const face = t && t.flSlot && t.flSlot.face;
          if (!face) continue;
          face.addEventListener("mouseenter", () => setHint(n));
          face.addEventListener("focus", () => setHint(n));
        }
        strip.addEventListener("mouseleave", () => { const a = document.activeElement && document.activeElement.closest && document.activeElement.closest(".fl-slot"); setHint(strip.contains(document.activeElement) && a ? Number(a.dataset.slot) : null); });
      } catch (e) { console.error(e); strip = null; }
    }
    if (!strip) {
      strip = h("div", { class: "fv-pop-plain", role: "group", "aria-label": "Which slot?" },
        Array.from({ length: N }, (_, i) => h("button", { class: "btn", type: "button", onclick: () => pick(i + 1) }, "C" + (i + 1))));
    }
    const content = [
      h("div", { class: "fv-pop-head" }, h("p", { class: "fv-pop-title", text: "Which slot?" }), h("p", { class: "fv-pop-for", text: f.name })),
      strip, hint,
      !slots ? h("p", { class: "fv-pop-note", text: "FujiLit hasn't read your camera yet, so it can't show what each slot holds. The review will check before anything changes." }) : null,
    ];
    const label = `Swap ${f.name} into which slot?`;
    const focusStrip = () => {
      if (strip.flStrip) strip.flStrip.focus((slotsShowing(f)[0]) || 1);
      else { const b = strip.querySelector("button"); if (b) b.focus(); }
    };
    // The one shared popover (review round 3, P2-3): Esc, a click outside or scrolling closes it; focus goes back.
    if (typeof F.popover === "function") {
      const handle = F.popover(anchor, () => content, { label, role: "dialog", onClose: () => {
        if (anchor) anchor.setAttribute("aria-expanded", "false");
        if (v.pop === handle) v.pop = null;
      } });
      handle.el.classList.add("fv-pop");
      v.pop = handle;
      if (anchor) anchor.setAttribute("aria-expanded", "true");
      setTimeout(focusStrip, 0);
      return;
    }
    // Shell without the shared popover: the same box, placed under the anchor, closed by Esc or a click outside.
    const pop = h("div", { class: "fl-popover fv-pop", role: "dialog", "aria-label": label }, ...content.filter(Boolean));
    pop.style.position = "fixed";
    document.body.append(pop);
    const r = anchor ? anchor.getBoundingClientRect() : { left: innerWidth / 2, bottom: innerHeight / 3, top: innerHeight / 3 };
    pop.style.left = Math.min(Math.max(8, r.left), innerWidth - pop.offsetWidth - 8) + "px";
    pop.style.top = (r.bottom + 6 + pop.offsetHeight > innerHeight - 8 ? Math.max(8, r.top - pop.offsetHeight - 6) : r.bottom + 6) + "px";
    const onDoc = (e) => { if (!pop.contains(e.target) && !(anchor && anchor.contains(e.target))) closePop(); };
    const onKeyPop = (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closePop(); } };
    setTimeout(() => document.addEventListener("pointerdown", onDoc, true), 0);
    pop.addEventListener("keydown", onKeyPop);
    const close = (refocus) => {
      document.removeEventListener("pointerdown", onDoc, true);
      pop.remove();
      if (anchor) anchor.setAttribute("aria-expanded", "false");
      if (refocus !== false && anchor && document.contains(anchor)) anchor.focus();
    };
    v.pop = { el: pop, close };
    if (anchor) anchor.setAttribute("aria-expanded", "true");
    focusStrip();
  }
  /** closePop(picked): picked (or a hidden view) closes without sending focus back to the button. */
  function closePop(picked) {
    const p = v.pop;
    if (!p) return;
    v.pop = null;
    try { p.close(picked === true || !v.visible ? false : undefined); } catch (_) { /* gone already */ }
  }

  // ---------------------------------------------------------------- drag: reorder, or drop on a slot
  function onPointerDown(e) {
    if (e.button !== 0 || e.pointerType === "touch") return;
    const media = e.target.closest(".fv-media");
    if (!media || e.target.closest(".fv-round")) return;
    const card = media.closest(".fv-card");
    const f = card && find(card.dataset.favId);
    if (!f) return;
    v.press = { x: e.clientX, y: e.clientY, id: e.pointerId, card, f };
    document.addEventListener("pointermove", onPointerMove, { passive: false });
    document.addEventListener("pointerup", onPointerUp);
    document.addEventListener("pointercancel", cancelDrag);
  }
  function onPointerMove(e) {
    if (v.drag) { e.preventDefault(); followDrag(e.clientX, e.clientY); return; }
    const p = v.press;
    if (!p || e.pointerId !== p.id) return;
    if (Math.hypot(e.clientX - p.x, e.clientY - p.y) < 6) return;
    startDrag(p, e.clientX, e.clientY);
  }
  function startDrag(p, x, y) {
    closePop();
    const f = p.f;
    const thumb = f.thumb || f.image;
    const photoBox = h("span", { class: "fv-drag-photo" });
    if (thumb) photoBox.append(h("img", { src: F.imgUrl(thumb, 192), alt: "", draggable: "false" }));
    else { const st = F.stock(f.filmSim); photoBox.style.background = `linear-gradient(to left, ${st.band} 12%, ${st.main} 12%)`; }
    const stock = kit("stock");
    const preview = h("div", { class: "fv-drag", "aria-hidden": "true" }, h("span", { class: "fv-knurl is-drag" }),
      h("span", { class: "fv-drag-body" }, photoBox, stock ? stock.rebate(f.filmSim, { height: 18 }) : filmBadge(f.filmSim, { compact: true })));
    document.body.append(preview);
    document.documentElement.classList.add("fv-dragging");
    p.card.classList.add("is-dragging");
    v.drag = { f, card: p.card, preview, startOrder: favs.map((x) => x.id), slot: null, x, y };
    v.press = null;
    followDrag(x, y);
    requestAnimationFrame(() => preview.classList.add("is-lifted"));
    v.dock.classList.add("is-target");
    announce(`Dragging ${f.name}. Drop on a slot to swap it in, or between favorites to reorder. Escape cancels.`);
    document.addEventListener("keydown", dragKey, true);
  }
  function dragKey(e) { if (e.key === "Escape" && v.drag) { e.preventDefault(); e.stopPropagation(); cancelDrag(); } }
  function followDrag(x, y) {
    const d = v.drag;
    d.x = x; d.y = y;
    d.preview.style.setProperty("--x", x + 12 + "px");
    d.preview.style.setProperty("--y", y + 12 + "px");
    const t = document.elementFromPoint(x, y);
    const slotEl = t && t.closest(".fv-slot");
    const n = slotEl ? Number(slotEl.dataset.favDrop) : null;
    if (d.slot !== n) {
      d.slot = n;
      for (const li of v.slotsEl.children) li.classList.toggle("is-hover", Number(li.dataset.favDrop) === n);
      showChip(n ? slotEl : null, n);
      d.preview.classList.toggle("is-over", !!n);
    }
    if (n) return;
    // Reorder: move the dragged card before/after the card under the pointer (only with no search active).
    const over = t && t.closest(".fv-card");
    if (!v.q && over && over !== d.card && v.grid.contains(over)) {
      const r = over.getBoundingClientRect();
      const after = x > r.left + r.width / 2;
      const ref = after ? over.nextSibling : over;
      if (ref !== d.card && d.card.nextSibling !== ref) flip(() => v.grid.insertBefore(d.card, ref));
    }
    // Keep the view scrolling when dragging near its edges.
    const sc = v.scroller;
    if (sc && sc.getBoundingClientRect) {
      const vr = sc.getBoundingClientRect();
      if (y < vr.top + 40) sc.scrollTop -= 12; else if (y > vr.bottom - 40) sc.scrollTop += 12;
    }
  }
  function showChip(li, n) {
    if (!li) { v.chip.hidden = true; return; }
    const s = slotOf(n);
    v.chip.replaceChildren(s ? h("span", { text: "replaces " }) : h("span", { text: `Slot ${n}` }), s ? h("span", { class: "fv-verbatim fv-chip-name", text: s.name || "Unnamed" }) : null);
    v.chip.hidden = false;
    const wrap = v.chip.parentElement.getBoundingClientRect();
    const tile = (li.querySelector(".fv-slot-media") || li).getBoundingClientRect();
    const cw = v.chip.offsetWidth;
    v.chip.style.left = Math.max(0, Math.min(tile.left - wrap.left + tile.width / 2 - cw / 2, wrap.width - cw)) + "px";
    v.chip.style.top = tile.top - wrap.top - v.chip.offsetHeight - 6 + "px";
  }
  function endDragUi() {
    const d = v.drag;
    document.removeEventListener("pointermove", onPointerMove);
    document.removeEventListener("pointerup", onPointerUp);
    document.removeEventListener("pointercancel", cancelDrag);
    document.removeEventListener("keydown", dragKey, true);
    v.press = null;
    if (!d) return null;
    v.drag = null;
    document.documentElement.classList.remove("fv-dragging");
    d.card.classList.remove("is-dragging");
    v.dock.classList.remove("is-target");
    for (const li of v.slotsEl.children) li.classList.remove("is-hover");
    v.chip.hidden = true;
    v.suppressClick = true;
    setTimeout(() => { v.suppressClick = false; }, 0);
    return d;
  }
  function onPointerUp() {
    const d = endDragUi();
    if (!d) return;
    if (d.slot) {
      dropPreview(d.preview, v.slotsEl.children[d.slot - 1]);
      putOnSlot(d.f, d.slot);
      return;
    }
    dropPreview(d.preview, d.card);
    const ids = [...v.grid.children].map((n) => n.dataset.favId);
    if (ids.join() !== d.startOrder.join()) { reorder(ids); announce(`Moved ${d.f.name} to position ${ids.indexOf(d.f.id) + 1}.`); }
  }
  function cancelDrag() {
    const d = endDragUi();
    if (!d) return;
    dropPreview(d.preview, d.card);
    const byId = new Map([...v.grid.children].map((n) => [n.dataset.favId, n]));
    flip(() => v.grid.replaceChildren(...d.startOrder.map((id) => byId.get(id)).filter(Boolean)));
    announce("Drag cancelled");
  }
  function dropPreview(preview, target) {
    if (reduced() || !target) { preview.remove(); return; }
    const r = target.getBoundingClientRect();
    preview.classList.add("is-returning");
    preview.classList.remove("is-lifted", "is-over");
    preview.style.setProperty("--x", r.left + r.width / 2 - 48 + "px");
    preview.style.setProperty("--y", r.top + Math.min(r.height / 2, 40) - 36 + "px");
    setTimeout(() => preview.remove(), 210);
  }

  // ---------------------------------------------------------------- keyboard on cards
  function onKey(e) {
    const card = e.target.closest && e.target.closest(".fv-card");
    if (!card || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
    const f = find(card.dataset.favId);
    if (!f) return;
    if (!noUsb() && /^[1-9]$/.test(e.key) && Number(e.key) <= slotN() && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); putOnSlot(f, Number(e.key)); return; }
    if (e.altKey && !v.q && (e.key === "ArrowLeft" || e.key === "ArrowRight" || e.key === "ArrowUp" || e.key === "ArrowDown")) {
      e.preventDefault();
      const ids = favs.map((x) => x.id);
      const i = ids.indexOf(f.id);
      const j = e.key === "ArrowLeft" || e.key === "ArrowUp" ? i - 1 : i + 1;
      if (j < 0 || j >= ids.length) return;
      ids.splice(i, 1); ids.splice(j, 0, f.id);
      const part = e.target.dataset.part;
      reorder(ids);
      requestAnimationFrame(() => { const c = v.cards.get(f.id); const t = c && c.querySelector(`[data-part="${part}"]`); if (t) t.focus(); });
      announce(`Moved ${f.name} to position ${j + 1}.`);
    }
  }

  // ---------------------------------------------------------------- context menus (U8's menu)
  function registerMenus() {
    const menu = kit("menu");
    if (!menu || typeof menu.register !== "function" || registerMenus.done) return;
    registerMenus.done = true;
    menu.register(".fv-card[data-fav-id]", (node) => {
      const f = find(node.dataset.favId);
      if (!f) return [];
      const ids = favs.map((x) => x.id);
      return [
        noUsb() ? { label: "Copy settings", run: () => copyFav(f) } : { label: "Swap into…", run: () => openPop(f, node.querySelector(".fv-swap")) },
        { label: "Open", disabled: !f.simId, run: () => F.route.go("#/sim/" + encodeURIComponent(f.simId)) },
        { label: "Move to front", disabled: ids[0] === f.id, run: () => reorder([f.id].concat(ids.filter((x) => x !== f.id))) },
        { separator: true },
        { label: "Remove from Favorites", danger: true, run: () => remove(f.id) },
      ];
    }, 5);
    menu.register(".fv-slots [data-slot]", (node) => {
      const n = Number(node.dataset.slot);
      const s = slotOf(n);
      const fav = favOnSlot(n);
      return [
        { label: fav ? "In Favorites" : "Add to Favorites", disabled: !(s && s.recipe) || !!fav, run: () => add(Object.assign({}, s)).catch(() => {}) },
        { label: "Remove from Favorites", disabled: !fav, danger: true, run: () => remove(fav.id) },
        { separator: true },
        { label: "Open My Camera", run: () => F.route.go("#/my-camera") },
      ];
    }, 5);
  }

  F.favorites.panel = { mount, show, hide, setQuery, count: () => favs.length };

  // ---------------------------------------------------------------- wiring
  // The old page address opens My Sims on its Favorites filter (deferred: replacing the hash inside a
  // render would re-enter the router while it is still showing this view).
  F.registerView("/favorites", {
    render() { setTimeout(() => F.route.replace("#/my-sims?show=favorites"), 0); },
    show() { setTimeout(() => { if (/^#\/favorites/.test(location.hash)) F.route.replace("#/my-sims?show=favorites"); }, 0); },
  });
  on(() => { if (v.root) renderAll(); });
  F.on("slots", () => { if (v.root) { v.slotState = "idle"; renderAll(); } });
  F.on("slots:reading", () => { if (v.root && v.visible) renderDock(); });
  let lastNoUsb = null;
  F.on("fit", () => { if (!v.root) return; const nu = noUsb(); if (nu !== lastNoUsb) { lastNoUsb = nu; renderAll(); } });
  F.on("camera", () => {
    if (!v.root) return;
    const nu = noUsb();
    if (nu !== lastNoUsb) { lastNoUsb = nu; renderAll(); } else renderDock();
  });
  F.on("component", (name) => { if (name === "menu") registerMenus(); if (v.root && (name === "slot" || name === "photo" || name === "stock")) renderAll(); });
  setTimeout(registerMenus, 0);
  // The library may already be loaded (and hold old saves) before this file ran.
  if (Array.isArray(F.state.recipes) && F.state.recipes.length) setTimeout(() => syncFrom(F.state.recipes), 0);
})();
