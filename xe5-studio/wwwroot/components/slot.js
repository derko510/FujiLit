/* FujiLit world kit: slot tile and slot strip (DESIGN.md 7.6 "Slot tile and slot strip").
   Tile: 44x44 (40 in rows), radius 5, --plate with --plate-edge; the slot's photo when
   known, else the slot code engraved. Label: "Slot 3" (UI 12/600) and "C3" (edge).
   Strip: one tile per slot on the camera (4, 6 or 7), gap 8; the red index dot above the tile in use (or being loaded);
   hovering or arrowing moves a second, hollow dot. Disabled at 45% with no camera.
   Slot names are shown verbatim (white-space: pre).
   Registers FujiLit.components.slot; also window.FujiLitKit.slot. */
(function () {
  "use strict";

  function kit(name) {
    const F = window.FujiLit;
    return (F && F.components && F.components[name]) || (window.FujiLitKit && window.FujiLitKit[name]) || null;
  }
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  const reduced = () => window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  // The connected body's slot count (4, 6 or 7); 7 (X-E5) when the bridge doesn't know yet.
  function bodySlots() {
    const F = window.FujiLit;
    let n = null;
    try { if (F && typeof F.slotCount === "function") n = Number(F.slotCount()); } catch (_) { n = null; }
    if (!(n >= 1 && n <= 7)) { const c = F && F.state && F.state.camera; n = c && Number(c.slotCount); }
    return n >= 1 && n <= 7 ? n : 7;
  }

  // ------------------------------------------------------------------
  // A face for every slot (review P1-4). What FujiLit itself loaded onto a slot is remembered here, per body, so
  // the slot keeps that sim's photo until the camera reads back a different name. Demo loads are kept apart.
  //   loaded.set(n, { simId, simName, name, thumb, photo, color, filmSim })   after a load (name = what was written)
  //   loaded.get(n, slot?)   the record, or null; with the slot as last read, a record whose name no longer
  //                          matches is dropped (the slot was changed on the camera)
  //   loaded.forget(n)       after a put back or an unclear write
  // faceOf(n, slot) -> { simId, name, thumb, photo, color, filmSim, source: "loaded" | "match" | "nearest" } | null
  //   slot is an item of /api/camera/slots. Uses, in order: what FujiLit loaded, the slot's exact catalog match
  //   (when its card fields came with it), the nearest catalog sim when it is close (nearestScore >= 0.5).
  // ------------------------------------------------------------------
  function demoMode() {
    const F = window.FujiLit;
    try { if (F && typeof F.isDemo === "function") return !!F.isDemo(); } catch (_) { /* fall back */ }
    if (F && F.state && typeof F.state.demo === "boolean") return F.state.demo;
    return new URLSearchParams(location.search).get("mock") === "1";
  }
  function bodyModel() {
    const F = window.FujiLit;
    let c = null;
    try { if (F && typeof F.camera === "function") c = F.camera(); } catch (_) { c = null; }
    if (!c || typeof c !== "object" || c instanceof Promise) c = F && F.state && F.state.camera;
    return (c && c.model) || null;
  }
  const LOADED_KEY = () => "fujilit.slotSims.v1" + (demoMode() ? ".mock" : "");
  function readLoaded() {
    try { const v = JSON.parse(localStorage.getItem(LOADED_KEY()) || "{}"); return v && typeof v === "object" ? v : {}; } catch (_) { return {}; }
  }
  function writeLoaded(v) { try { localStorage.setItem(LOADED_KEY(), JSON.stringify(v)); } catch (_) { /* private mode */ } }
  function changed() {
    const F = window.FujiLit;
    try { if (F && typeof F.emit === "function") F.emit("slot-faces", null); } catch (_) { /* events optional */ }
  }
  const loaded = {
    set(n, rec) {
      if (!(n >= 1 && n <= 7) || !rec || rec.simId == null) return;
      const all = readLoaded();
      const model = bodyModel() || "_";
      all[model] = all[model] || {};
      all[model][n] = {
        simId: String(rec.simId), simName: rec.simName || rec.name || null, name: rec.name == null ? null : String(rec.name),
        thumb: rec.thumb || null, photo: rec.photo || null, color: rec.color || null, filmSim: rec.filmSim || null, at: Date.now(),
      };
      writeLoaded(all);
      changed();
    },
    get(n, slot) {
      const all = readLoaded();
      const model = bodyModel() || "_";
      const rec = all[model] && all[model][n];
      if (!rec) return null;
      if (slot && (slot.uncertain || (slot.name != null && rec.name != null && String(slot.name) !== rec.name))) {
        delete all[model][n];
        writeLoaded(all);
        return null;
      }
      return rec;
    },
    forget(n) {
      const all = readLoaded();
      const model = bodyModel() || "_";
      if (all[model] && all[model][n]) { delete all[model][n]; writeLoaded(all); changed(); }
    },
  };
  function faceOf(n, slot) {
    const rec = loaded.get(n, slot || null);
    if (rec) return { simId: rec.simId, name: rec.simName, thumb: rec.thumb, photo: rec.photo, color: rec.color, filmSim: rec.filmSim, source: "loaded" };
    if (!slot) return null;
    const m = slot.match && typeof slot.match === "object" ? slot.match : null;
    if (m && (m.thumb || m.photo)) return { simId: m.simId || slot.matchSimId, name: m.name, thumb: m.thumb, photo: m.photo, color: m.color, filmSim: m.filmSim, source: "match" };
    const near = slot.nearest && typeof slot.nearest === "object" ? slot.nearest : null;
    if (near && (near.thumb || near.photo) && Number(slot.nearestScore != null ? slot.nearestScore : near.score) >= 0.5) {
      return { simId: near.simId || slot.nearestSimId, name: near.name, thumb: near.thumb, photo: near.photo, color: near.color, filmSim: near.filmSim, source: "nearest" };
    }
    return null;
  }

  /**
   * tile(opts) -> HTMLElement (el.flSlot = { set(data), flip(data), setIndex(bool), setPointer(bool), setDisabled(bool),
   *                                          setState(state) })
   *  n (1..7), name (verbatim), photo/thumb/color/w/h, filmSim
   *  slot: the slot as read (/api/camera/slots item); with no photo given, the tile finds its own face (faceOf)
   *  size: 44 (default) or 40        label: true (show "Slot 3" + "C3")
   *  showName: render the verbatim name under the label
   *  inUse: red index dot             disabled: 45%
   *  interactive: render as a button (used by the strip)
   *  setState("target" | "writing" | "done" | "failed" | "partial" | "unknown" | null): the load's ring on the tile
   */
  function tile(opts) {
    const o = Object.assign({ size: 44, label: true }, opts || {});
    const n = o.n;
    if (!o.photo && !o.thumb && o.slot) {
      const f = faceOf(n, o.slot);
      if (f) Object.assign(o, { photo: f.photo, thumb: f.thumb, color: f.color, filmSim: o.filmSim || f.filmSim });
    }
    if (!o.filmSim && o.slot && o.slot.recipe) o.filmSim = o.slot.recipe.filmSim || null;
    if (o.name == null && o.slot) o.name = o.slot.name;
    const root = el("div", "fl-slot" + (o.size === 40 ? " is-row" : ""));
    root.dataset.slot = n;
    const dots = el("span", "fl-slot-dots");
    dots.setAttribute("aria-hidden", "true");
    dots.appendChild(el("span", "fl-slot-dot is-index"));
    dots.appendChild(el("span", "fl-slot-dot is-pointer"));
    root.appendChild(dots);

    const face = el(o.interactive ? "button" : "span", "fl-slot-tile");
    if (o.interactive) face.type = "button";
    root.appendChild(face);

    // The code is printed once (review P2-4): engraved on the face when there is no photo, else beside "Slot 3".
    const labelBox = el("span", "fl-slot-label");
    const codeEl = el("span", "fl-slot-label-code fl-edge", "C" + n);
    if (o.label) {
      labelBox.appendChild(el("span", "fl-slot-label-name", "Slot " + n));
      labelBox.appendChild(codeEl);
      root.appendChild(labelBox);
    }
    const nameEl = el("span", "fl-slot-name");
    if (o.showName) root.appendChild(nameEl);

    const data = { name: o.name, photo: o.photo, thumb: o.thumb, color: o.color, w: o.w, h: o.h, filmSim: o.filmSim };
    const STATES = ["target", "writing", "done", "failed", "partial", "unknown"];
    const flags = { inUse: !!o.inUse, pointer: false, disabled: !!o.disabled };

    function paintFace() {
      face.textContent = "";
      const ph = kit("photo");
      if ((data.photo || data.thumb) && ph) {
        face.classList.add("has-photo");
        face.appendChild(ph({ src: data.photo, thumb: data.thumb, color: data.color, ratio: 1, width: o.size, alt: "", filmSim: data.filmSim, compact: true, radius: 0 }));
      } else {
        face.classList.remove("has-photo");
        face.appendChild(el("span", "fl-slot-engrave fl-edge", "C" + n));
      }
      codeEl.hidden = !face.classList.contains("has-photo");
      // No photo: the slot's film colours (the stock tab's pair), so the tile still says which film is on it.
      const sk = kit("stock");
      const st = !face.classList.contains("has-photo") && data.filmSim && sk && typeof sk.data === "function" ? sk.data(data.filmSim) : null;
      face.classList.toggle("is-stock", !!(st && st.known));
      if (st && st.known) {
        face.style.setProperty("--stock-main", st.main);
        face.style.setProperty("--stock-band", st.band);
        face.style.setProperty("--stock-ink", st.ink);
      } else { face.style.removeProperty("--stock-main"); face.style.removeProperty("--stock-band"); face.style.removeProperty("--stock-ink"); }
      const nm = data.name == null || data.name === "" ? "Unnamed" : data.name;
      nameEl.textContent = nm;
      nameEl.title = nm;
      const parts = ["Slot " + n, "C" + n, nm];
      if (flags.inUse) parts.push("in use");
      face.setAttribute("aria-label", parts.join(", "));
      if (!o.interactive) face.setAttribute("role", "img");
      face.title = nm;
    }
    function paintFlags() {
      root.classList.toggle("is-in-use", flags.inUse);
      root.classList.toggle("is-pointer", flags.pointer && !flags.inUse);
      root.classList.toggle("is-disabled", flags.disabled);
      if (o.interactive) face.disabled = flags.disabled;
    }
    paintFace();
    paintFlags();

    root.flSlot = {
      n, face,
      set(next) { Object.assign(data, next || {}); paintFace(); },
      setIndex(on) { flags.inUse = !!on; paintFlags(); paintFace(); },
      setPointer(on) { flags.pointer = !!on; paintFlags(); },
      setDisabled(on) { flags.disabled = !!on; paintFlags(); },
      setState(state) {
        STATES.forEach((s) => root.classList.remove("is-" + s));
        if (state && STATES.includes(state)) root.classList.add("is-" + state);
      },
      /** Turn the tile over on its vertical axis to show new contents (Loaded moment). 320ms in two halves. */
      flip(next, delay) {
        return new Promise((resolve) => {
          if (reduced() || !face.animate) { this.set(next); resolve(); return; }
          // The new face is applied at the half-turn, and by a timer as well, so a paused or throttled page
          // (hidden window) never leaves the old face showing.
          let applied = false;
          const apply = () => { if (!applied) { applied = true; this.set(next); } };
          const half = { duration: 160, easing: "cubic-bezier(.2,.8,.2,1)", fill: "forwards", delay: delay || 0 };
          const out = face.animate([{ transform: "perspective(200px) rotateY(0deg)" }, { transform: "perspective(200px) rotateY(90deg)" }], half);
          const guard = setTimeout(() => { apply(); try { out.cancel(); face.style.transform = ""; } catch (_) { /* done */ } resolve(); }, (delay || 0) + 600);
          out.finished.then(() => {
            apply();
            const back = face.animate([{ transform: "perspective(200px) rotateY(-90deg)" }, { transform: "perspective(200px) rotateY(0deg)" }],
              { duration: 160, easing: "cubic-bezier(.16,1,.3,1)" });
            out.cancel();
            return back.finished;
          }).then(() => { clearTimeout(guard); resolve(); }, () => { apply(); });
        });
      },
    };
    return root;
  }

  /**
   * strip(opts) -> HTMLElement (el.flStrip = { setIndex(n|null), setPointer(n|null), setSlot(n, data), setDisabled(bool), tile(n) })
   *  slots: [{ n, name, photo, thumb, color, filmSim }] (missing slots render engraved)
   *  inUse: n                 red index dot
   *  interactive: true        tiles are buttons; arrows / Home / End / 1-7; Enter or click picks
   *  onPick(n)                also dispatches bubbling "fl-slot-pick" { n }
   *  selected: n              (interactive) the checked slot
   *  disabled: true           45%, not interactive
   *  size: 44 | 40, showName, label (aria label, default "Camera slots")
   *  count: how many slots (default: the connected camera's, else 7)
   */
  function strip(opts) {
    const o = Object.assign({ size: 44 }, opts || {});
    const count = o.count >= 1 && o.count <= 7 ? Number(o.count) : bodySlots();
    const root = el("div", "fl-slotstrip" + (o.showName ? " has-names" : ""));
    root.style.setProperty("--fl-slots", String(count));
    root.setAttribute("role", o.interactive ? "radiogroup" : "group");
    root.setAttribute("aria-label", o.label || (o.interactive ? "Which slot?" : "Camera slots"));
    const byN = {};
    // Items are { n, name, photo… } or raw /api/camera/slots items ({ slot: 3, name, recipe… }), which find their own face.
    (o.slots || []).forEach((s) => {
      if (!s) return;
      const n = Number(s.n || (typeof s.slot === "number" ? s.slot : 0));
      if (!n) return;
      const raw = s.slot && typeof s.slot === "object" ? s.slot : ("recipe" in s || "matchSimId" in s || "nearest" in s ? s : null);
      byN[n] = Object.assign({}, s, { n, slot: raw });
    });
    const tiles = [];
    let indexN = o.inUse || null;
    let pointerN = null;
    let selected = o.selected || null;
    let disabled = !!o.disabled;

    for (let n = 1; n <= count; n++) {
      const s = byN[n] || {};
      const t = tile(Object.assign({}, s, { n, size: o.size, interactive: !!o.interactive, inUse: indexN === n, showName: o.showName, disabled }));
      tiles.push(t);
      root.appendChild(t);
      if (o.interactive) {
        const f = t.flSlot.face;
        f.setAttribute("role", "radio");
        f.addEventListener("mouseenter", () => setPointer(n));
        f.addEventListener("mouseleave", () => setPointer(null));
        f.addEventListener("focus", () => setPointer(n));
        f.addEventListener("blur", () => { if (!root.contains(document.activeElement)) setPointer(null); });
        f.addEventListener("click", () => pick(n));
      }
    }

    function syncRadios() {
      if (!o.interactive) return;
      const focusN = selected || 1;
      tiles.forEach((t, i) => {
        const f = t.flSlot.face;
        f.setAttribute("aria-checked", selected === i + 1 ? "true" : "false");
        f.tabIndex = disabled ? -1 : (i + 1 === focusN ? 0 : -1);
      });
    }
    function setIndex(n) { indexN = n || null; tiles.forEach((t, i) => t.flSlot.setIndex(indexN === i + 1)); }
    function setPointer(n) { pointerN = n || null; tiles.forEach((t, i) => t.flSlot.setPointer(pointerN === i + 1)); }
    function setDisabled(on) {
      disabled = !!on;
      root.classList.toggle("is-disabled", disabled);
      root.setAttribute("aria-disabled", disabled ? "true" : "false");
      tiles.forEach((t) => t.flSlot.setDisabled(disabled));
      syncRadios();
    }
    function pick(n) {
      if (disabled) return;
      selected = n;
      syncRadios();
      root.dispatchEvent(new CustomEvent("fl-slot-pick", { bubbles: true, detail: { n } }));
      if (o.onPick) o.onPick(n);
    }
    function focusTile(n) {
      n = Math.max(1, Math.min(count, n));
      tiles.forEach((t, i) => { t.flSlot.face.tabIndex = i + 1 === n ? 0 : -1; });
      tiles[n - 1].flSlot.face.focus();
    }

    if (o.interactive) {
      root.addEventListener("keydown", (ev) => {
        if (disabled) return;
        const cur = Number((ev.target.closest(".fl-slot") || {}).dataset ? ev.target.closest(".fl-slot").dataset.slot : 1) || 1;
        let handled = true;
        if (ev.key === "ArrowRight" || ev.key === "ArrowDown") focusTile(cur + 1);
        else if (ev.key === "ArrowLeft" || ev.key === "ArrowUp") focusTile(cur - 1);
        else if (ev.key === "Home") focusTile(1);
        else if (ev.key === "End") focusTile(count);
        else if (/^[1-9]$/.test(ev.key) && Number(ev.key) <= count) { focusTile(Number(ev.key)); pick(Number(ev.key)); }
        else handled = false;
        if (handled) ev.preventDefault();
      });
    }

    setDisabled(disabled);
    root.flStrip = {
      setIndex, setPointer, setDisabled, pick,
      setSlot(n, data) { if (tiles[n - 1]) tiles[n - 1].flSlot.set(data); },
      tile(n) { return tiles[n - 1] || null; },
      focus(n) { focusTile(n || selected || 1); },
      index() { return indexN; },
    };
    return root;
  }

  const api = { tile, strip, faceOf, loaded };
  window.FujiLitKit = window.FujiLitKit || {};
  window.FujiLitKit.slot = api;
  function register() {
    const F = window.FujiLit;
    if (!F) return;
    F.components = F.components || {};
    F.components.slot = api;
  }
  register();
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", register);
})();
