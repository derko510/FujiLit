/* FujiLit — My Camera (U7). The camera's custom slots (C1–C4, C6 or C7 by body) as one shelf of
   what is loaded now. Read-only against the camera: GET /api/camera and GET /api/camera/slots.
   Put back goes through a slot chooser, then the shared confirm popover (mock only). Rename is
   staged: Enter moves to a named button; only a click or Space on it writes (mock only).
   Model-aware: FujiLit.camera() / cameraName() / slotCount() when the shell has them; in demo the
   connection card's simulated body (?cam=X-S20) wins. Uses window.FujiLitU7 from my-sims.js. */
(function () {
  "use strict";

  const F = () => window.FujiLit || {};
  let K = null; // kit, set in register()

  const v = {
    root: null, camera: null, slots: null, readAt: null, reading: false, step: 0, readError: null,
    serviceDown: false, selected: null, matches: new Map(), timer: 0, rename: null,
  };

  const STEPS = [
    "On the camera, open the menu and set CONNECTION SETTING > PC CONNECTION MODE to “USB RAW CONV./BACKUP RESTORE”.",
    "Turn the camera off.",
    "Connect it to this PC with a USB data cable.",
    "Turn the camera on.",
  ];

  // Settings in the order Fuji X Weekly lists them (DESIGN 7.6, Recipe details).
  function signed(n) {
    if (n === null || n === undefined || n === "") return null;
    const x = Number(n);
    if (Number.isNaN(x)) return String(n);
    if (x === 0) return "0";
    const a = Math.abs(x);
    return (x > 0 ? "+" : K.MINUS) + (Number.isInteger(a) ? String(a) : a.toFixed(1));
  }
  const LOOK = [
    ["Film simulation", (r) => r.filmSim, ["filmSim"]],
    ["Grain effect", (r) => (r.grainRoughness == null ? null : r.grainRoughness === "Off" ? "Off" : r.grainSize ? r.grainRoughness + ", " + r.grainSize : r.grainRoughness), ["grainRoughness", "grainSize"]],
    ["Color chrome effect", (r) => r.colorChrome, ["colorChrome"]],
    ["Color chrome FX blue", (r) => r.colorChromeFxBlue, ["colorChromeFxBlue"]],
    ["White balance", (r) => (r.wbMode === "Kelvin" && r.kelvin ? r.kelvin + "K" : r.wbMode), ["wbMode", "kelvin"]],
    ["White balance shift", (r) => (r.wbRed == null && r.wbBlue == null ? null : "Red " + (signed(r.wbRed) ?? "?") + ", Blue " + (signed(r.wbBlue) ?? "?")), ["wbRed", "wbBlue"]],
    ["Dynamic range", (r) => r.dynamicRange, ["dynamicRange"]],
  ];
  const TONE = [
    ["Highlight", (r) => signed(r.highlight), ["highlight"]],
    ["Shadow", (r) => signed(r.shadow), ["shadow"]],
    ["Color", (r) => signed(r.color), ["color"]],
    ["Sharpness", (r) => signed(r.sharpness), ["sharpness"]],
    ["High ISO NR", (r) => signed(r.highIsoNR), ["highIsoNR"]],
    ["Clarity", (r) => signed(r.clarity), ["clarity"]],
  ];
  const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

  // ------------------------------------------------------------------
  // Which camera
  // ------------------------------------------------------------------
  function connCam() {
    const c = (F().components || {}).connection;
    try { return c && typeof c.state === "function" ? c.state() : null; } catch (_) { return null; }
  }
  /** The camera as one object: last /api/camera, the shell's FujiLit.camera(), and in demo the card's simulated body. */
  function cam() {
    const fl = F();
    const c = Object.assign({}, v.camera || {});
    if (typeof fl.camera === "function") {
      // The shell's camera() carries fallbacks, so it only fills gaps in the fresher /api/camera answer.
      try { const x = fl.camera(); if (x && typeof x === "object") for (const [k, val] of Object.entries(x)) if (val != null && c[k] == null) c[k] = val; } catch (_) { /* fallbacks below */ }
    }
    if (K.isMock()) { const m = connCam(); if (m) Object.assign(c, m); }
    return c;
  }
  function camState(c) {
    if (!c || (!c.state && c.connected == null)) return "unknown";
    if (c.state) return c.state === "busy" ? "ready" : c.state;
    return c.connected ? "ready" : "absent";
  }
  function connected() { return camState(cam()) === "ready"; }
  function noSlots(c) { c = c || cam(); return camState(c) === "unsupported" || c.support === "unsupported" || c.slotCount === 0; }
  /** "X-T5"; "your camera" until a body is known. */
  function camName(c) {
    c = c || cam();
    if (c.displayName || c.model) return String(c.displayName || c.model);
    const fl = F();
    if (typeof fl.cameraName === "function") { try { const n = fl.cameraName(); if (n) return String(n); } catch (_) { /* below */ } }
    return "your camera";
  }
  /** 4, 6 or 7 custom slots; 7 until the body says otherwise. */
  function slotCount(c) {
    c = c || cam();
    const n = Number(c.slotCount);
    if (n > 0) return Math.min(7, n);
    const fl = F();
    if (typeof fl.slotCount === "function") { try { const s = Number(fl.slotCount()); if (s > 0) return Math.min(7, s); } catch (_) { /* below */ } }
    return 7;
  }
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

  // ------------------------------------------------------------------
  // Data
  // ------------------------------------------------------------------
  function friendly(e, what, fallback) {
    const fl = F();
    if (typeof fl.friendlyError === "function") { try { const m = fl.friendlyError(e, what); if (m) return m; } catch (_) { /* below */ } }
    const m = e && e.message;
    return m && !/^(HTTP|mock:)|\(\d{3}\)|service returned/i.test(m) ? m : fallback;
  }
  function nearIdOf(s) {
    const n = s && (s.nearestSimId || s.nearSimId || s.closeSimId || (s.nearest && (s.nearest.simId || s.nearest.id)));
    return n ? String(n) : null;
  }
  /** A read time as ms: the shell keeps ISO strings, the service may send ms or ISO. null when unknown. */
  function toMs(x) {
    if (x == null || x === "") return null;
    if (typeof x === "number") return Number.isFinite(x) ? x : null;
    const t = Date.parse(String(x));
    return Number.isNaN(t) ? null : t;
  }
  /** readAt: when the camera was actually read. A cached read keeps its own time; it is never stamped "now". */
  function setSlots(list, readAt) {
    if (!Array.isArray(list)) return;
    v.slots = list.slice().sort((a, b) => a.slot - b.slot);
    reconcileFaces(v.slots);
    v.readAt = toMs(readAt) || toMs((F().state || {}).slotsReadAt) || v.readAt || null;
    K.lastSlots = v.slots;
    v.slots.forEach((s) => { if (s.matchSimId) fetchMatch(s.matchSimId); else if (nearIdOf(s)) fetchMatch(nearIdOf(s)); });
  }
  async function fetchMatch(id) {
    if (v.matches.has(id)) return;
    v.matches.set(id, null);
    try {
      const sim = await K.apiGet("/api/sims/" + encodeURIComponent(id));
      if (sim && sim.name) { v.matches.set(id, sim); render(); }
    } catch (_) { /* the link still works without a name */ }
  }
  async function checkCamera() {
    try {
      const c = await K.apiGet("/api/camera");
      v.camera = c; v.serviceDown = false;
    } catch (e) {
      if (!K.isMock() && (!e || !e.status)) v.serviceDown = true;
      v.camera = v.camera || { connected: false, state: "absent" };
      if (e && e.status === 503) v.camera = { connected: false, state: "absent" };
    }
    render();
  }
  /** Is a load writing to the camera right now? Nothing here reads or pops up over one. */
  function loadRunning() {
    const fl = F();
    try { const L = fl.components && fl.components.load; if (L && typeof L.running === "function" && L.running()) return true; } catch (_) { /* below */ }
    return !!(fl.state && fl.state.loading);
  }
  /** Publish slots to the shell so Favorites and My Camera show the same read (and the same time). */
  function share(list, readAt) {
    const fl = F();
    if (fl.state && typeof fl.state === "object") {
      fl.state.slots = list;
      fl.state.slotsReadAt = readAt != null ? new Date(toMs(readAt) || Date.now()).toISOString() : null;
    }
    if (typeof fl.emit === "function") { try { fl.emit("slots", list); } catch (_) { /* ignore */ } }
  }
  // One source for both screens (review P2-5), in the same order Favorites uses: the shell's last read, then the
  // service's cached read (demo: the shared demo read), then, only when the camera is connected, nothing is cached
  // and no load is running, one shared read. Reading never writes to the camera.
  let ensuring = false, autoReadFor = null;
  async function ensureSlots() {
    if (v.slots || ensuring) return;
    const fl = F();
    const st = fl.state || {};
    if (Array.isArray(st.slots) && st.slots.length) { setSlots(st.slots, st.slotsReadAt); return; }
    ensuring = true;
    try {
      if (!K.isMock()) {
        try {
          const data = await K.apiGet("/api/camera/slots?cached=true");
          const cur = (F().state || {}).slots;
          if (data && Array.isArray(data.slots) && data.slots.length && !(Array.isArray(cur) && cur.length)) {
            setSlots(data.slots, data.readAt || null);
            share(v.slots, data.readAt || null);
            return;
          }
        } catch (_) { /* never read yet */ }
      }
      if (v.slots) return;
      const c = cam();
      const key = [c.model || "", c.serial || ""].join("|");
      if (connected() && !noSlots(c) && !loadRunning() && autoReadFor !== key && typeof fl.readSlots === "function") {
        autoReadFor = key; // once per body per session
        await readCamera({ quiet: true });
      }
    } finally { ensuring = false; }
  }

  async function readCamera(opts) {
    if (v.reading || !connected() || noSlots() || loadRunning()) return;
    const quietRead = !!(opts && opts.quiet);
    const total = slotCount();
    v.reading = true; v.step = 1; v.readError = null;
    render();
    const iv = setInterval(() => { if (v.step < total) { v.step++; render(); } }, 380);
    try {
      const fl = F();
      let list, readAt;
      if (typeof fl.readSlots === "function") {
        // The shell's read is shared (one request while running), fills FujiLit.state and emits 'slots'.
        list = await fl.readSlots();
        readAt = (fl.state || {}).slotsReadAt || Date.now();
      } else {
        const data = await K.apiGet("/api/camera/slots");
        list = data && Array.isArray(data.slots) ? data.slots : null;
        readAt = (data && data.readAt) || Date.now();
      }
      if (!Array.isArray(list)) throw new Error("No slots came back from the camera.");
      while (v.step < total) { v.step++; render(); await K.sleep(120); } // let the dot finish its walk
      setSlots(list, readAt);
      if (typeof fl.readSlots !== "function") share(v.slots, readAt);
      const n = Math.min(total, list.length);
      if (quietRead) return;
      K.toast(n + (n === 1 ? " slot read" : " slots read"));
    } catch (e) {
      v.readError = friendly(e, "read the camera", "Couldn't read the camera. Check the cable, then try again.");
    } finally {
      clearInterval(iv);
      v.reading = false; v.step = 0;
      render();
    }
  }

  // ------------------------------------------------------------------
  // Slot faces (review round 3, P1-4): when FujiLit loads a sim onto a slot, the slot keeps that sim's photo until the
  // camera reads back a different name there. Recorded from the Camera bag as the load starts and confirmed against the
  // next read, so it works the same in demo and on a camera. Shared on the bridge as FujiLit.components.slotFaces:
  //   get(n) -> { simId, name, thumb, color, filmSim, slotName, at } | null;  all() -> { [n]: face };  emits "slotfaces".
  // ------------------------------------------------------------------
  const nameKey = (s) => String(s || "").trim().slice(0, 25).trim().toLowerCase();
  let faces = null, facesFor = null, loadSnap = null, loadSnapAt = 0, wasLoading = false;
  function facesKey() {
    const c = cam();
    return "fujilit.slotFaces." + (K.isMock() ? "demo." : "") + String(c.model || "camera").toUpperCase().replace(/[\s_-]+/g, "");
  }
  function facesNow() {
    const k = facesKey();
    if (faces && facesFor === k) return faces;
    facesFor = k;
    try { faces = JSON.parse(localStorage.getItem(k) || "{}") || {}; } catch (_) { faces = {}; }
    return faces;
  }
  function saveFaces() {
    try { localStorage.setItem(facesFor, JSON.stringify(faces || {})); } catch (_) { /* private mode: this session only */ }
    const fl = F();
    if (typeof fl.emit === "function") { try { fl.emit("slotfaces", Object.assign({}, faces)); } catch (_) { /* ignore */ } }
  }
  function simFace(raw) {
    const sim = (raw && raw.sim) || raw || {};
    const img = Array.isArray(sim.images) && sim.images[0];
    const id = raw && raw.simId != null ? raw.simId : sim.simId != null ? sim.simId : sim.id;
    return {
      simId: id != null ? String(id) : null, slot: Number(raw && raw.slot) || null,
      name: sim.name || (raw && raw.name) || null,
      thumb: (img && (img.thumb || img.src)) || sim.thumb || sim.photo || null,
      color: (img && img.color) || sim.color || null,
      filmSim: sim.filmSim || (sim.recipe && sim.recipe.filmSim) || null,
    };
  }
  function bagNow() {
    const b = F().bag;
    try { return b && typeof b.items === "function" ? (b.items() || []) : []; } catch (_) { return []; }
  }
  /** The load event: snapshot the bag as it starts; look for the result once it ends. */
  function onLoadEvent(d) {
    const on = !!(d && (d.running || d.state === "running"));
    if (on && !wasLoading) { loadSnap = bagNow().map(simFace).filter((x) => x.slot && x.simId); loadSnapAt = Date.now(); }
    if (!on && wasLoading) setTimeout(() => reconcileFaces(((F().state || {}).slots) || v.slots), 300);
    wasLoading = on;
  }
  /** Match the last load against a fresh read, and forget faces whose slot now reads differently. */
  function reconcileFaces(list) {
    if (!Array.isArray(list) || !list.length) return;
    const f = facesNow();
    let changed = false;
    if (loadSnap && !loadRunning()) {
      let pending = 0;
      for (const it of loadSnap) {
        const s = list.find((x) => x.slot === it.slot);
        if (!s) { pending++; continue; }
        if (s.matchSimId === it.simId || nameKey(s.name) === nameKey(it.name)) {
          f[it.slot] = { simId: it.simId, name: it.name, thumb: it.thumb, color: it.color, filmSim: it.filmSim, slotName: s.name, at: Date.now() };
          changed = true;
        } else pending++;
      }
      // Keep waiting for the read-back for a minute (the list may predate the load); then let it go.
      if (!pending || Date.now() - loadSnapAt > 60000) loadSnap = null;
    }
    for (const n of Object.keys(f)) {
      const s = list.find((x) => String(x.slot) === n);
      if (s && nameKey(s.name) !== nameKey(f[n].slotName)) { delete f[n]; changed = true; }
    }
    if (changed) saveFaces();
  }
  /** Package B's record (FujiLit.components.slot.faceOf, "loaded" source) wins; this view's own record is the fallback. */
  function faceOf(n) {
    const sc = (F().components || {}).slot || (window.FujiLitKit && window.FujiLitKit.slot);
    if (sc && typeof sc.faceOf === "function") {
      try {
        const s = v.slots && v.slots.find((x) => x.slot === n);
        const f = sc.faceOf(n, s || null);
        if (f && f.source === "loaded") return { simId: f.simId, name: f.name, thumb: f.thumb || f.photo, color: f.color, filmSim: f.filmSim, slotName: s ? s.name : null };
      } catch (_) { /* own record below */ }
    }
    const f = facesNow(); return f[n] || null;
  }

  // Favorites are the one way to keep a sim (review P1-3). Without that bridge the library save is used, worded the same.
  const favApi = () => { const f = F().favorites; return f && typeof f.add === "function" ? f : null; };
  const slotRef = (s) => ({ slot: s.slot, name: s.name, recipe: s.recipe || {}, matchSimId: s.matchSimId || null });
  function isFav(s) {
    const f = favApi();
    if (f && typeof f.has === "function") { try { return !!f.has(slotRef(s)); } catch (_) { return false; } }
    return !!savedFor(s);
  }
  function savedFor(slot) {
    const items = K.lib.items || [];
    const name = slot.name, fs = slot.recipe && slot.recipe.filmSim;
    return items.find((r) => !K.isBackup(r) && r.name === name && (r.filmSim || null) === (fs || null)) || null;
  }
  async function keepSlot(slot, btn) {
    btn.disabled = true; btn.classList.add("is-busy");
    const f = favApi();
    try {
      if (f) await f.add(slotRef(slot));
      else {
        const rec = Object.assign(K.clone(slot.recipe || {}), { name: slot.name, source: "Camera C" + slot.slot, tags: [] });
        delete rec.id;
        if (slot.matchSimId) rec.simId = slot.matchSimId;
        await K.saveRecipe(rec);
        K.toast("Added to Favorites");
      }
    } catch (e) {
      btn.disabled = false; btn.classList.remove("is-busy");
      if (!f) K.toast(friendly(e, "save that", "Couldn't save that. Try again."));
      return;
    }
    render();
  }

  // ------------------------------------------------------------------
  // Pieces
  // ------------------------------------------------------------------
  const el = (...a) => K.el(...a);
  const SVGNS = "http://www.w3.org/2000/svg";
  function heartIcon(filled) {
    const s = document.createElementNS(SVGNS, "svg");
    s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("width", "16"); s.setAttribute("height", "16"); s.setAttribute("aria-hidden", "true");
    const p = document.createElementNS(SVGNS, "path");
    p.setAttribute("d", "M12 19.5s-7-4.3-7-9.4A3.9 3.9 0 0 1 12 7.8a3.9 3.9 0 0 1 7 2.3c0 5.1-7 9.4-7 9.4z");
    p.setAttribute("fill", filled ? "currentColor" : "none"); p.setAttribute("stroke", "currentColor");
    p.setAttribute("stroke-width", "1.6"); p.setAttribute("stroke-linejoin", "round");
    s.appendChild(p);
    return s;
  }

  function cameraDrawing(width) {
    const c = cam();
    const comps = F().components || {};
    const cd = comps.cameraDrawing || comps["camera-drawing"] || (window.FujiLitKit && window.FujiLitKit.cameraDrawing);
    const opts = { width: width || 168, label: cap(camName(c)), model: c.model || null, bodyStyle: c.bodyStyle || null, dot: noSlots(c) ? "none" : "red" };
    try {
      if (typeof cd === "function") { const n = cd(opts); if (n instanceof Node) return n; }
      if (cd && typeof cd.create === "function") { const n = cd.create(opts); if (n instanceof Node) return n; }
    } catch (_) { /* fall back to our own drawing */ }
    const t = document.createElement("template");
    // Constant markup: a generic rangefinder-style body, front view. No lettering, no logo.
    t.innerHTML = '<svg class="u7-camdraw" viewBox="0 0 168 96" width="168" height="96" aria-hidden="true">' +
      '<rect x="44" y="6" width="16" height="8" rx="2" class="cd-plate"/><rect x="108" y="4" width="22" height="10" rx="2" class="cd-plate"/>' +
      '<rect x="8" y="14" width="152" height="76" rx="7" class="cd-plate"/>' +
      '<path d="M8.75 40h150.5v42a7.25 7.25 0 0 1-7.25 7.25H16A7.25 7.25 0 0 1 8.75 82z" class="cd-band"/>' +
      '<rect x="8" y="14" width="152" height="76" rx="7" class="cd-line"/>' +
      '<circle cx="96" cy="58" r="25" class="cd-line cd-plate"/><circle cx="96" cy="58" r="10" class="cd-line cd-glass"/>' +
      '</svg>';
    return t.content.firstChild;
  }

  function headMeta() {
    const c = cam();
    const bits = [];
    const known = !!(c.displayName || c.model);
    if (known) bits.push(el("span", { class: "u7-cam-model", text: camName(c) }));
    if (connected() || camState(c) === "unsupported") {
      // Grey for a body with no USB slots, as on the sidebar chip: it is connected, but nothing can load (P2-8).
      bits.push(el("span", { class: "u7-cam-status is-on" }, el("span", { class: "u7-dot-on" + (noSlots(c) ? " is-grey" : ""), "aria-hidden": "true" }), "Connected"));
      if (c.firmware) bits.push(el("span", { class: "u7-caption", text: "Firmware " + c.firmware }));
      if (!noSlots(c)) bits.push(el("span", { class: "u7-caption", text: slotCount(c) + " custom slots" }));
    } else {
      bits.push(el("span", { class: "u7-cam-status", text: camState(c) === "unknown" ? "Checking…" : "Not connected" }));
    }
    if (v.reading) bits.push(el("span", { class: "u7-caption", "aria-live": "polite", text: "Reading Slot " + v.step + "…" }));
    else if (v.readAt && !noSlots(c)) bits.push(el("span", { class: "u7-caption", text: connected() ? K.ago(v.readAt) : "As of " + K.dayLabel(v.readAt) }));
    return bits;
  }

  function readButton() {
    if (noSlots()) return null;
    // A refresh, so a default button: the screen's one filled green belongs to a decision, not a re-read (review P2-13).
    // Before the first read it is the only way forward, so it stays green.
    const b = el("button", { class: "u7-read btn" + (v.slots ? "" : " btn-accent") + (v.reading ? " is-busy" : ""), type: "button",
      disabled: (!connected() || v.reading) ? true : null, "aria-busy": v.reading ? "true" : null });
    b.append(K.icon("refresh"), el("span", { text: v.slots ? "Read my camera again" : "Read my camera" }));
    if (!connected()) b.title = "Connect your camera first";
    b.addEventListener("click", readCamera);
    return b;
  }

  function disconnected() {
    const c = cam();
    const st = camState(c);
    if (v.serviceDown) {
      return el("div", { class: "u7-connect" }, el("p", { class: "u7-connect-title", text: "FujiLit's service isn't running. Close FujiLit and open it again." }));
    }
    // The camera hides its model in these states: the same name as the sidebar chip (the remembered body, else "Camera").
    let name = "Camera";
    try { const s = typeof F().camera === "function" ? F().camera() : null; if (s && s.known && typeof F().cameraName === "function") name = String(F().cameraName() || "Camera"); } catch (_) { /* "Camera" */ }
    let title = "Connect your camera to see what's on it.", steps = STEPS, note = "If it still isn't detected, try another cable or USB port.";
    if (st === "wrongMode") { title = name + " found, wrong USB mode"; steps = [STEPS[0], "Turn the camera off, plug it in, then turn it on."]; note = null; }
    if (st === "inUse") { title = "Another program is using the camera"; steps = ["Close X RAW STUDIO or the Windows Photos import.", "Unplug the camera and plug it in again."]; note = null; }
    const again = el("button", { class: "u7-again btn", type: "button" }, K.icon("refresh"), "Check again");
    again.addEventListener("click", async () => { again.classList.add("is-busy"); again.disabled = true; await checkCamera(); });
    return el("section", { class: "u7-connect" + (st === "wrongMode" ? " is-caution" : ""), "aria-label": "Connect your camera" },
      el("div", { class: "u7-connect-art" }, cameraDrawing()),
      el("div", { class: "u7-connect-body" },
        el("p", { class: "u7-connect-title", text: title }),
        el("ol", { class: "u7-steps" }, steps.map((s) => el("li", { text: s }))),
        note ? el("p", { class: "u7-caption", text: note }) : null,
        el("div", { class: "u7-connect-actions" }, again,
          el("span", { class: "u7-caption", text: "FujiLit also checks by itself every few seconds." }))));
  }

  // A body with no custom slots over USB (e.g. X-T3): say so kindly and point at what still works.
  function unsupportedState() {
    const c = cam();
    const name = camName(c);
    const browse = el("button", { class: "u7-browse btn btn-accent", type: "button", text: "Browse sims" });
    browse.addEventListener("click", () => K.go("#/browse"));
    // The service's own plain-language reason when it gives one.
    const why = c.error && !/^(HTTP|mock:)/.test(String(c.error)) ? String(c.error) : "This camera doesn't let FujiLit read or change its custom slots over USB.";
    return el("section", { class: "u7-connect u7-unsupported", "aria-label": "Custom slots aren't available" },
      el("div", { class: "u7-connect-art" }, cameraDrawing()),
      el("div", { class: "u7-connect-body" },
        el("p", { class: "u7-connect-title", text: "Your " + name + " can't edit custom slots over USB" }),
        el("p", { class: "u7-para", text: why + " Nothing is wrong with your camera or cable." }),
        el("p", { class: "u7-para", text: "You can still browse sims and keep favorites. To use one, open it and enter the settings from its Recipe details on the camera by hand." }),
        el("div", { class: "u7-connect-actions" }, browse)));
  }

  // The slot's own name, large, on the film's stock colours (the no-photo tile, DESIGN 7.3).
  function nameTile(s) {
    const st = K.stock(s.recipe && s.recipe.filmSim);
    return el("div", { class: "u7-photo u7-photo-32 u7-nametile", "--tab-main": st.main, "--tab-band": st.band, "--tab-ink": st.ink || "#fff" },
      el("span", { class: "u7-nametile-name", text: s.name || "Slot " + s.slot }));
  }

  // Wide windows (1920): the slot's settings sit beside the grid and always show one slot, the one in use by default
  // (review round 3, P1-4). Narrower: below the grid, only after a slot is chosen.
  const SIDE_MQ = "(min-width: 1600px)";
  const side = () => matchMedia(SIDE_MQ).matches;
  function selectedSlot() {
    if (v.selected && v.slots && v.slots.some((x) => x.slot === v.selected)) return v.selected;
    if (!side() || !v.slots || !v.slots.length) return null;
    const c = cam();
    const cur = connected() ? Number(c.currentSlot) : 0;
    return cur && v.slots.some((x) => x.slot === cur) ? cur : v.slots[0].slot;
  }

  function slotCard(n) {
    const s = v.slots ? v.slots.find((x) => x.slot === n) : null;
    const c = cam();
    const inUse = connected() && c.currentSlot === n;
    const readingHere = v.reading && v.step === n;
    const pending = v.reading && n > v.step - 1 && !s;
    const r = (s && s.recipe) || {};
    const exact = s && s.matchSimId ? v.matches.get(s.matchSimId) : null;
    // A sim FujiLit loaded here itself (review round 3, P1-4): its photo until the slot reads back differently.
    const face = s && !s.matchSimId ? faceOf(n) : null;
    const nearId = s && !s.matchSimId && !face ? nearIdOf(s) : null;
    // The nearest sim's photo gives every other slot a face (DESIGN §5 D): "Close to …" when nearestScore ≥ 0.5,
    // otherwise "Nearest in the catalog: …".
    const rawScore = s ? (s.nearestScore != null ? s.nearestScore : s.nearest && s.nearest.score) : null;
    const closeMatch = !!nearId && rawScore != null && Number(rawScore) >= 0.5;
    const near = nearId ? v.matches.get(nearId) : null;
    const nearName = (nearId && ((near && near.name) || (s.nearest && s.nearest.name))) || null;
    const shown = exact || near;
    const img = face && face.thumb ? { thumb: face.thumb, color: face.color } : shown && Array.isArray(shown.images) && shown.images[0];
    // The red index dot sits inside the tile's corner (review P2-13), never floating above it.
    const dot = el("span", { class: "u7-index" + (readingHere || (!v.reading && inUse) ? " is-on" : ""), "aria-hidden": "true" });

    let media;
    if (!s) {
      media = el("div", { class: "u7-photo u7-photo-32 u7-slot-empty" + (pending || v.reading ? " is-pulse" : "") },
        el("span", { class: "u7-engrave", text: "C" + n }));
    } else if (img) {
      // A catalog photo: the slot's name is still the large text, on the scrim.
      const ph = K.photo({ src: img.thumb || img.src, color: img.color, filmSim: r.filmSim, name: null, width: 320, cls: "u7-photo-32" });
      media = el("div", { class: "u7-photoname" + (near ? " is-near" : "") }, ph,
        el("span", { class: "u7-photoname-name", text: s.name || "Slot " + n }));
      // No photo after all: the name tile, never the film-label stock tile under the name.
      const im = ph.querySelector("img");
      const wrap = media;
      if (im) im.addEventListener("error", () => { if (wrap.isConnected || wrap.parentNode) wrap.replaceWith(nameTile(s)); }, { once: true });
      else media = nameTile(s);
    } else {
      media = nameTile(s);
    }
    const select = () => {
      v.selected = selectedSlot() === n && !side() ? null : n;
      render();
      const d = v.root.querySelector(".u7-detail");
      if (d && v.selected && !side()) d.focus({ preventScroll: true });
    };
    const mediaBtn = s ? el("button", { class: "u7-card-open", type: "button", "aria-expanded": String(selectedSlot() === n), "aria-controls": "u7-detail",
      "aria-label": "Slot " + n + ", " + (s.name || "no name") + ". Show settings", onclick: select }, media) : media;

    let action = null;
    if (s && !v.reading && !(v.rename && v.rename.slot === n)) {
      const parts = [];
      if (s.matchSimId) {
        const a = el("a", { class: "u7-match", href: "#/sim/" + encodeURIComponent(s.matchSimId) });
        a.textContent = exact && exact.name ? "Same as " + exact.name : "Same as a sim in the catalog";
        a.addEventListener("click", (e) => { e.preventDefault(); K.go("#/sim/" + encodeURIComponent(s.matchSimId)); });
        parts.push(a);
      } else if (face && face.simId) {
        const a = el("a", { class: "u7-match", href: "#/sim/" + encodeURIComponent(face.simId) });
        a.textContent = face.name ? "Loaded from " + face.name : "Loaded by FujiLit";
        a.addEventListener("click", (e) => { e.preventDefault(); K.go("#/sim/" + encodeURIComponent(face.simId)); });
        parts.push(a);
      } else if (nearId) {
        const a = el("a", { class: "u7-match is-near" + (closeMatch ? "" : " is-loose"), href: "#/sim/" + encodeURIComponent(nearId) });
        a.textContent = closeMatch
          ? (nearName ? "Close to " + nearName : "Close to a sim in the catalog")
          : (nearName ? "Nearest in the catalog: " + nearName : "Nearest sim in the catalog");
        a.addEventListener("click", (e) => { e.preventDefault(); K.go("#/sim/" + encodeURIComponent(nearId)); });
        parts.push(a);
      }
      const kept = isFav(s);
      const useFav = !!favApi();
      if (kept) parts.push(el("span", { class: "u7-saved" }, useFav ? heartIcon(true) : K.icon("bookmarkCheck"), "In Favorites"));
      else {
        const b = el("button", { class: "u7-keep btn btn-plain", type: "button" }, useFav ? heartIcon(false) : null, "Add to Favorites");
        b.addEventListener("click", () => keepSlot(s, b));
        parts.push(b);
      }
      action = el("div", { class: "u7-slot-action" }, parts);
    }

    const unknownCount = s && Array.isArray(s.unknown) ? s.unknown.length : 0;
    return el("li", { class: "u7-slotcard" + (inUse ? " is-inuse" : "") + (selectedSlot() === n ? " is-selected" : "") + (!connected() && s ? " is-stale" : ""), "data-slot": String(n) },
      el("div", { class: "u7-slotcard-media" }, mediaBtn, dot),
      K.rebate(s ? r.filmSim : null, "C" + n),
      el("div", { class: "u7-slot-label" },
        el("span", { class: "u7-slot-n", text: "Slot " + n }),
        inUse ? el("span", { class: "u7-inuse", text: "In use" }) : null,
        unknownCount ? el("span", { class: "u7-tag", text: "Some settings missing" }) : null),
      s && v.rename && v.rename.slot === n ? renameField(s)
        : !s ? el("p", { class: "u7-slot-name is-muted", text: v.reading ? (readingHere ? "Reading…" : "Waiting…") : "Not read yet" })
        : null,
      action);
  }

  // ------------------------------------------------------------------
  // Rename (from the slot context menu: FujiLit.emit("slot:rename", { slot })). No keypress writes:
  // Enter in the field moves focus to "Rename Slot 3 to “Snow day”"; only a click or Space on it
  // writes. Mock mode only; on the real camera the field shows but the button stays off.
  // ------------------------------------------------------------------
  const NAME_MAX = 25;
  function startRename(n) {
    const s = v.slots && v.slots.find((x) => x.slot === n);
    if (!s) { K.toast("Read your camera first to rename a slot."); return; }
    v.rename = { slot: n, draft: String(s.name || "").slice(0, NAME_MAX), saving: false, error: null, focus: "input" };
    const fl = F();
    const cur = fl.route && typeof fl.route.current === "function" ? String(fl.route.current() || "") : location.hash;
    if (!/my-camera/.test(cur)) K.go("#/my-camera");
    render();
    const card = v.root && v.root.querySelector('.u7-slotcard[data-slot="' + n + '"]');
    if (card) card.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
  function cancelRename() {
    const n = v.rename && v.rename.slot;
    v.rename = null; render();
    const b = n && v.root.querySelector('[data-slot="' + n + '"] .u7-card-open'); if (b) b.focus({ preventScroll: true });
  }
  async function commitRename() {
    const r = v.rename;
    if (!r || r.saving || !K.isMock()) return;
    const s = v.slots.find((x) => x.slot === r.slot);
    const name = r.draft;
    if (!name.trim()) { r.error = "Give the slot a name."; r.focus = "input"; render(); return; }
    if (s && name === s.name) { cancelRename(); return; }
    r.saving = true; r.error = null; render();
    try {
      const a = F().api || {};
      let res;
      if (typeof a.post === "function") res = await a.post("/api/camera/slots/" + r.slot + "/rename", { name }, true);
      else if (typeof a.rename === "function") res = await a.rename(r.slot, name);
      else { await K.sleep(600); res = { ok: true, name }; }
      if (res && res.ok === false) throw new Error(res.error || "");
      const finalName = (res && typeof res.name === "string") ? res.name : name;
      if (s) s.name = finalName;
      v.rename = null;
      const fl = F();
      if (typeof fl.emit === "function") { try { fl.emit("slots", v.slots); } catch (_) { /* ignore */ } }
      render();
      K.toast("Renamed Slot " + r.slot);
      const b = v.root.querySelector('[data-slot="' + r.slot + '"] .u7-card-open'); if (b) b.focus({ preventScroll: true });
    } catch (e) {
      r.saving = false;
      const why = friendly(e, "rename the slot", "");
      r.error = "The camera didn't accept the new name. Slot " + r.slot + " keeps its old name." + (why ? " " + why : "");
      render();
    }
  }
  function renameLabel(r) { return "Rename Slot " + r.slot + " to “" + (r.draft.trim() || "…") + "”"; }
  function renameField(s) {
    const r = v.rename;
    const live = !K.isMock();
    const input = el("input", { class: "u7-rename-input", type: "text", maxlength: String(NAME_MAX), spellcheck: "false", autocomplete: "off",
      "aria-label": "New name for Slot " + s.slot, "aria-describedby": "u7-rename-hint-" + s.slot, disabled: r.saving ? true : null });
    input.value = r.draft;
    const count = el("span", { class: "u7-rename-count", "aria-hidden": "true", text: r.draft.length + "/" + NAME_MAX });
    const label = el("span", { class: "u7-rename-go-text", text: renameLabel(r) });
    const go = el("button", { class: "u7-rename-go btn btn-accent" + (r.saving ? " is-busy" : ""), type: "button",
      disabled: (live || r.saving || !r.draft.trim()) ? true : null }, label);
    const cancel = el("button", { class: "u7-rename-cancel btn", type: "button", text: "Cancel", disabled: r.saving ? true : null });
    input.addEventListener("input", () => {
      r.draft = input.value.slice(0, NAME_MAX);
      count.textContent = r.draft.length + "/" + NAME_MAX;
      label.textContent = renameLabel(r);
      go.disabled = live || r.saving || !r.draft.trim();
      if (r.error) { r.error = null; hintEl.textContent = live ? liveHint : ""; hintEl.classList.remove("is-error"); hintEl.removeAttribute("role"); }
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        if (!r.draft.trim()) { r.error = "Give the slot a name."; hintEl.textContent = r.error; hintEl.classList.add("is-error"); hintEl.setAttribute("role", "alert"); return; }
        if (!go.disabled) go.focus({ preventScroll: true }); // a step towards the write, never the write itself
      } else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); cancelRename(); }
    });
    // Enter on the named button does nothing: only a click or Space renames on the camera.
    go.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); }
      else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); input.focus(); }
    });
    go.addEventListener("click", commitRename);
    cancel.addEventListener("click", cancelRename);
    const liveHint = "Renaming on the camera comes after the first load test.";
    const hint = live ? liveHint : (r.error || "");
    const hintEl = el("p", { class: "u7-rename-hint" + (r.error && !live ? " is-error" : ""), id: "u7-rename-hint-" + s.slot, role: r.error ? "alert" : null, text: hint });
    if (r.focus) {
      const which = r.focus; r.focus = null;
      requestAnimationFrame(() => {
        if (which === "input" && input.isConnected) { input.focus({ preventScroll: true }); input.setSelectionRange(input.value.length, input.value.length); }
      });
    }
    return el("div", { class: "u7-rename" },
      el("div", { class: "u7-rename-row" }, input, count),
      el("div", { class: "u7-rename-actions" }, go, cancel),
      hintEl);
  }

  function shelf() {
    const total = slotCount();
    // A grid, not a carousel (review P2-5): every slot is on screen at once, in camera order.
    const list = el("ol", { class: "u7-shelf u7-slotgrid", "aria-label": "Custom slots C1 to C" + total, "--u7-cols": String(total) });
    for (let n = 1; n <= total; n++) list.appendChild(slotCard(n));
    const title = v.slots && !connected() && v.readAt ? "On your camera, as of " + K.dayLabel(v.readAt) : "On your camera now";
    return el("section", { class: "u7-shelfsec" + (total <= 4 ? " is-few" : ""), "aria-label": title },
      el("div", { class: "u7-sechead" }, el("h2", { class: "u7-h2", text: title })),
      list);
  }

  function detail() {
    const sel = selectedSlot();
    const s = v.slots && v.slots.find((x) => x.slot === sel);
    if (!s) return null;
    const r = s.recipe || {};
    const unknown = new Set(s.unknown || []);
    // Tone values on the engraved scales (package B's FujiLit.components.scale) when it is there; text otherwise.
    const comps = F().components || {};
    const scaleOf = typeof comps.scale === "function" ? comps.scale : (window.FujiLitKit && typeof window.FujiLitKit.scale === "function" ? window.FujiLitKit.scale : null);
    const rows = (defs, scaled) => el("dl", { class: "u7-glist" }, defs.map(([label, fmt, fields]) => {
      const missing = fields.some((f) => unknown.has(f));
      const val = missing ? null : fmt(r);
      const raw = missing ? null : r[fields[0]];
      let dd = null;
      if (scaled && scaleOf && typeof raw === "number") {
        try { const node = scaleOf({ field: fields[0], value: raw, label }); if (node instanceof Node) dd = el("dd", { class: "u7-scale" }, node); } catch (_) { /* text below */ }
      }
      if (!dd) dd = el("dd", { class: val == null ? "is-muted" : "", text: val == null ? "Not read yet" : String(val) });
      return el("div", { class: "u7-grow" + (dd.classList.contains("u7-scale") ? " has-scale" : "") }, el("dt", { text: label }), dd);
    }));
    const close = side() ? null : el("button", { class: "u7-close btn", type: "button", text: "Close", onclick: () => { const n = v.selected; v.selected = null; render(); const b = v.root.querySelector('[data-slot="' + n + '"] .u7-card-open'); if (b) b.focus(); } });
    return el("section", { class: "u7-detail", id: "u7-detail", tabindex: "-1", "aria-label": "Settings in Slot " + s.slot },
      el("div", { class: "u7-detail-head" },
        el("div", null, el("h2", { class: "u7-h2 u7-verbatim", text: s.name || "Slot " + s.slot }),
          el("p", { class: "u7-detail-sub" }, el("span", { text: "Slot " + s.slot }), K.stockTab(r.filmSim), el("span", { class: "u7-edge u7-film-label", text: r.filmSim || "Unknown" }))),
        close),
      el("div", { class: "u7-detail-cols" },
        el("div", null, el("h3", { class: "u7-h3", text: "Look" }), rows(LOOK)),
        el("div", null, el("h3", { class: "u7-h3", text: "Tone" }), rows(TONE, true))));
  }

  // ------------------------------------------------------------------
  // Backups (review P1-4). Every set names the body it came from: "From your X-E5, 1 Dec", "From an X-S20, 1 Dec".
  // A set made on another body (another model, or another serial when both are known) is never put back directly:
  // each slot is staged with bag.swap and goes through the normal load review. Same body: the confirm popover.
  // Demo backups carry no model: they read "The camera wasn't recorded" and keep the direct put back.
  // ------------------------------------------------------------------
  const BACKUP_META = ["id", "tags", "setId", "createdAt", "updatedAt", "slot", "source", "raw", "model", "serial", "firmware", "displayName", "backupAt"];
  const modelKey = (m) => String(m || "").toUpperCase().replace(/[\s_-]+/g, "");
  // "an X-E5", "an S…", "a GFX100S": the article follows how the letter is said.
  const article = (name) => (/^[AEFHILMNORSX]/i.test(String(name || "")) ? "an " : "a ");
  const shortId = (serial) => { const s = String(serial || "").trim(); return s.length ? "··" + s.slice(-4) : ""; };
  const atOf = (r) => toMs(r.backupAt) || toMs(r.createdAt) || toMs(r.updatedAt) || 0;

  function backupSets(items) {
    const groups = new Map();
    for (const r of items.filter(K.isBackup)) {
      const at = atOf(r);
      const key = r.setId || String(Math.floor(at / 60000));
      if (!groups.has(key)) groups.set(key, { key, at, items: [], model: null, displayName: null, serial: null });
      const g = groups.get(key);
      g.items.push(r); g.at = Math.max(g.at, at);
      if (!g.model && r.model) g.model = String(r.model);
      if (!g.displayName && r.displayName) g.displayName = String(r.displayName);
      if (!g.serial && r.serial) g.serial = String(r.serial);
    }
    const out = [...groups.values()].sort((a, b) => b.at - a.at);
    out.forEach((g) => g.items.sort((a, b) => (K.slotOf(a) || 9) - (K.slotOf(b) || 9)));
    return out;
  }
  /** The body to compare with, only when it is really known (never the shell's X-E5 placeholder). */
  function knownBody() {
    const c = cam();
    if (c.model && (connected() || camState(c) === "unsupported")) return { model: String(c.model), serial: c.serial ? String(c.serial) : null };
    const fl = F();
    if (typeof fl.camera === "function") {
      try { const x = fl.camera(); if (x && x.known && x.model) return { model: String(x.model), serial: x.serial ? String(x.serial) : null }; } catch (_) { /* unknown */ }
    }
    return null;
  }
  /** "same" | "other" (another model) | "otherBody" (same model, another serial) | "unknown" (no body to compare) | "unrecorded". */
  function relation(g) {
    if (!g.model) return "unrecorded";
    const b = knownBody();
    if (!b) return "unknown";
    if (modelKey(g.model) !== modelKey(b.model)) return "other";
    if (g.serial && b.serial && g.serial !== b.serial) return "otherBody";
    return "same";
  }
  const crossBody = (rel) => rel === "other" || rel === "otherBody";
  function sourceLine(g, rel) {
    const day = K.dayLabel(g.at);
    if (rel === "unrecorded") return "Before loading, " + day;
    const name = g.displayName || g.model;
    const id = g.serial ? " " + shortId(g.serial) : "";
    return rel === "same" ? "From your " + name + id + ", " + day : "From " + article(name) + name + id + ", " + day;
  }
  /** Why Slot n can't take this backup here, shown on the row; null when it can. */
  function slotBlock(n) {
    const total = slotCount();
    const c = cam();
    if (!n) return "This backup didn't record its slot";
    if (n > total) return "Your " + camName(c) + " has " + total + " custom slots, so there's no Slot " + n;
    if (c.readOnly === true) return "FujiLit only reads this camera for now";
    if (Array.isArray(c.writeSlots) && !c.writeSlots.includes(n)) return "FujiLit can't change Slot " + n + " on this camera yet";
    return null;
  }
  // Another body's slot: stage it on Slot n and open the review of that slot only (bag.swap never writes by itself).
  function reviewFromBackup(r, n) {
    const bag = (F().components || {}).bag;
    if (!bag || typeof bag.swap !== "function") { K.toast("The Camera bag isn't ready yet. Try again in a moment."); return; }
    const recipe = K.clone(r);
    BACKUP_META.forEach((k) => delete recipe[k]);
    try {
      bag.swap({ id: "backup:" + r.id, name: r.name, filmSim: r.filmSim, recipe }, n); // its own failures toast
    } catch (e) {
      K.toast(friendly(e, "open the review for that slot", "Couldn't open the review for that slot. Try again."));
    }
  }

  let chooser = null;
  function closeChooser(refocus) {
    if (!chooser) return;
    const { node, anchor, onKey, onDown, onScroll } = chooser;
    document.removeEventListener("keydown", onKey, true);
    document.removeEventListener("pointerdown", onDown, true);
    window.removeEventListener("scroll", onScroll, true);
    window.removeEventListener("resize", onScroll);
    node.remove();
    chooser = null;
    if (anchor) anchor.setAttribute("aria-expanded", "false");
    if (refocus !== false && anchor && anchor.isConnected) anchor.focus({ preventScroll: true });
  }
  function openChooser(anchor, set) {
    if (chooser && chooser.anchor === anchor) { closeChooser(); return; }
    closeChooser(false);
    if (typeof K.closePop === "function") K.closePop();
    const when = K.dayLabel(set.at);
    const rel = relation(set);
    const cross = crossBody(rel);
    const made = set.displayName || set.model;
    const rows = set.items.map((r) => {
      const n = K.slotOf(r);
      const why = slotBlock(n);
      const b = el("button", { class: "u7-choice fl-popover-item" + (why ? " is-blocked" : ""), type: "button", role: "menuitem", disabled: why ? true : null },
        el("span", { class: "u7-choice-slot", text: n ? "Slot " + n : "Slot ?" }),
        el("span", { class: "u7-choice-main" },
          el("span", { class: "u7-choice-name u7-verbatim", text: r.name || "Untitled" }),
          why ? el("span", { class: "u7-choice-why", text: why }) : null),
        K.filmBadge(r.filmSim, { compact: true }));
      b.addEventListener("click", () => {
        closeChooser(false);
        if (cross) reviewFromBackup(r, n);
        else if (typeof K.confirmPutBack === "function") K.confirmPutBack(anchor, r, () => render());
      });
      return b;
    });
    const list = el("div", { class: "u7-choices", role: "menu", "aria-label": "Slots in this backup" }, rows);
    const msg = cross
      ? (rel === "otherBody" ? "Made on another " + made + (set.serial ? " (" + shortId(set.serial) + ")" : "") + ". Some settings may not carry over. Each slot opens the load review first."
        : "Made on " + article(made) + made + ". Some settings may not carry over. Each slot opens the load review first.")
      : "From before loading, " + when + ". You'll confirm before anything changes.";
    const node = el("div", { class: "fl-popover u7-chooser" + (cross ? " is-cross" : ""), role: "dialog", "aria-modal": "false",
      "aria-label": (cross ? "Load a slot from the backup of " : "Put back from the backup of ") + when },
      el("p", { class: "u7-pop-title", text: cross ? "Load which slot?" : "Put back which slot?" }),
      el("p", { class: "u7-pop-msg" + (cross ? " is-caution" : ""), text: msg }),
      list);
    document.body.appendChild(node);
    const rect = anchor.getBoundingClientRect();
    const w = Math.min(360, window.innerWidth - 32);
    node.style.width = w + "px";
    const left = Math.min(Math.max(16, rect.right - w), window.innerWidth - w - 16);
    let top = rect.bottom + 8;
    const ph = node.offsetHeight;
    if (top + ph > window.innerHeight - 16) top = Math.max(16, rect.top - ph - 8);
    node.style.left = left + "px"; node.style.top = top + "px";
    const items = () => [...list.querySelectorAll(".u7-choice:not(:disabled)")];
    const onKey = (e) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeChooser(); return; }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        const all = items(); const i = all.indexOf(document.activeElement);
        if (i < 0 && !node.contains(document.activeElement)) return;
        e.preventDefault();
        const nx = e.key === "ArrowDown" ? (i + 1) % all.length : (i - 1 + all.length) % all.length;
        if (all[nx]) all[nx].focus();
      } else if (e.key === "Tab" && node.contains(document.activeElement)) { closeChooser(false); }
    };
    const onDown = (e) => { if (!node.contains(e.target) && !anchor.contains(e.target)) closeChooser(false); };
    const onScroll = (e) => { if (!(e && e.target && e.target.nodeType === 1 && node.contains(e.target))) closeChooser(false); };
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("pointerdown", onDown, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onScroll);
    chooser = { node, anchor, onKey, onDown, onScroll };
    anchor.setAttribute("aria-expanded", "true");
    const first = items()[0];
    if (first) first.focus({ preventScroll: true }); else { node.setAttribute("tabindex", "-1"); node.focus({ preventScroll: true }); }
  }

  /** The shared inline empty state when the shell has it (.fl-empty), else a plain line. */
  function inlineEmpty(text) {
    const fl = F();
    if (typeof fl.emptyState === "function") { try { const n = fl.emptyState({ text, inline: true }); if (n instanceof Node) { n.classList.add("u7-empty"); return n; } } catch (_) { /* below */ } }
    return el("p", { class: "u7-inline-empty", text });
  }

  function backupsSection() {
    const items = K.lib.items;
    const head = el("div", { class: "u7-sechead" }, el("h2", { class: "u7-h2", text: "Backups" }));
    const all = el("button", { class: "u7-seeall btn btn-plain", type: "button", text: "See all in My Sims" });
    all.addEventListener("click", () => { try { localStorage.setItem("fujilit.mySims.filter", "backups"); } catch (_) { /* ignore */ } K.go("#/my-sims"); });
    head.appendChild(all);
    let body;
    if (!items) body = inlineEmpty("Loading backups…");
    else {
      const sets = backupSets(items).slice(0, 3);
      if (!sets.length) body = inlineEmpty("No backups yet. FujiLit backs up every slot before each load, so you can put them back.");
      else {
        body = el("ul", { class: "u7-bsets", role: "list" }, sets.map((g) => {
          const rel = relation(g);
          const cross = crossBody(rel);
          const time = g.at ? new Date(g.at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }) : "";
          const count = g.items.length + (g.items.length === 1 ? " slot" : " slots");
          // Putting back writes to the camera, so with none connected the button waits and says why (review P2-9).
          // Another camera's set only stages a slot in the bag, which works unplugged.
          const noCam = !cross && !connected();
          const caption = (rel === "unrecorded" ? "The camera wasn't recorded. " + count + (time ? ", " + time : "")
            : cross ? "Made on another camera. " + count + (time ? ", " + time : "")
            : count + (time ? ", " + time : "")) + (noCam ? ". Connect your camera to put these back." : "");
          const put = el("button", { class: "u7-put btn", type: "button", "aria-haspopup": "dialog", "aria-expanded": "false",
            disabled: noCam ? true : null, title: noCam ? "Connect your camera first" : null },
            K.icon("undo"), cross ? "Load a slot…" : "Put back…");
          if (!noCam) put.addEventListener("click", () => openChooser(put, g));
          const films = el("span", { class: "u7-bset-films", "aria-hidden": "true" }, g.items.slice(0, 7).map((r) => K.stockTab(r.filmSim)));
          return el("li", { class: "u7-bset" + (cross ? " is-cross" : "") },
            el("span", { class: "u7-bset-text" },
              el("span", { class: "u7-bset-title", text: sourceLine(g, rel) }),
              el("span", { class: "u7-caption", text: caption })),
            films, put);
        }));
      }
    }
    return el("section", { class: "u7-backsec", "aria-label": "Backups" }, head, body);
  }

  // ------------------------------------------------------------------
  // Render
  // ------------------------------------------------------------------
  function render() {
    if (!v.root || !K) return;
    const keepScroll = v.root.querySelector(".u7-shelf");
    const sl = keepScroll ? keepScroll.scrollLeft : 0;
    const active = document.activeElement;
    const activeKey = active && v.root.contains(active) ? (active.closest("[data-slot]") ? active.closest("[data-slot]").dataset.slot + "|" + active.className : active.className) : null;
    const caret = active && active.classList && active.classList.contains("u7-rename-input") ? [active.selectionStart, active.selectionEnd] : null;
    closeChooser(false); // its button is about to be replaced
    subscribeFavorites();

    const c = cam();
    const unsupported = noSlots(c) && camState(c) !== "absent" && camState(c) !== "unknown";
    const head = el("header", { class: "u7-head u7-camhead" },
      el("h1", { class: "u7-title", text: "My Camera" }),
      el("div", { class: "u7-camrow" }, el("div", { class: "u7-cammeta" }, headMeta()), readButton()));
    const parts = [head];
    // One line for every body FujiLit hasn't loaded onto before (`verified` false), whatever its `support` (P1-2).
    if (!unsupported && c.verified === false && connected()) {
      const nm = camName(c);
      parts.push(el("p", { class: "u7-note", role: "note" },
        "FujiLit hasn't loaded onto " + article(nm) + nm + " before. Reading is safe, and every load backs up your slots first, so check them on the camera after a load."));
    }
    if (v.readError) parts.push(el("p", { class: "u7-error", role: "alert", text: v.readError }));
    if (unsupported) parts.push(unsupportedState());
    else {
      if (!connected() && camState(c) !== "unknown") parts.push(disconnected());
      if (v.slots || v.reading || connected()) {
        const d = detail();
        const layout = el("div", { class: "u7-camlayout" + (d && side() ? " is-side" : "") }, shelf(), d);
        parts.push(layout);
        if (!v.slots && !v.reading) parts.push(inlineEmpty("Read your camera to see the " + slotCount(c) + " sims on it. Nothing on the camera changes."));
      }
    }
    if (!unsupported) parts.push(backupsSection()); // nothing can be put back on a body without slots
    v.root.replaceChildren(...parts);

    const ns = v.root.querySelector(".u7-shelf");
    if (ns) ns.scrollLeft = sl;
    if (activeKey) {
      const [slot, cls] = activeKey.includes("|") ? activeKey.split("|") : [null, activeKey];
      const scope = slot ? v.root.querySelector('[data-slot="' + slot + '"]') : v.root;
      const target = scope && cls ? scope.querySelector("." + cls.trim().split(/\s+/)[0]) : null;
      if (target && !target.disabled) {
        target.focus({ preventScroll: true });
        if (caret && target.setSelectionRange) target.setSelectionRange(caret[0], caret[1]);
      }
    }
  }

  let lastShow = 0;
  function onShow() {
    if (Date.now() - lastShow < 500) return; // the shell calls show() right after the first render
    lastShow = Date.now();
    checkCamera().then(() => ensureSlots()).then(render, render);
    K.loadLibrary(true).then(render, render);
    clearInterval(v.timer);
    v.timer = setInterval(() => {
      if (document.hidden || v.reading) return;
      if (!connected()) checkCamera(); else if (quiet()) render(); // keeps "read 2 min ago" fresh
    }, 10000);
  }
  // Background updates wait while the person is renaming or choosing a backup slot.
  const quiet = () => !v.rename && !chooser;
  let favSub = false;
  function subscribeFavorites() {
    if (favSub) return;
    const f = F().favorites;
    if (!f || typeof f.on !== "function") return;
    favSub = true;
    try { f.on(() => { if (v.root && v.root.isConnected && quiet()) render(); }); } catch (_) { /* ignore */ }
  }

  function register() {
    K = window.FujiLitU7;
    const fl = window.FujiLit;
    fl.registerView("#/my-camera", {
      render(root) {
        v.root = root;
        root.classList.add("u7-view", "u7-mycam");
        if (fl.state && fl.state.camera) v.camera = fl.state.camera;
        render();
        onShow();
      },
      show() { onShow(); },
      hide() { clearInterval(v.timer); closeChooser(false); K.closePop(); },
    });
    const live = () => v.root && v.root.isConnected;
    if (typeof fl.on === "function") {
      fl.on("camera", (c) => { if (c) { v.camera = c; v.serviceDown = false; if (live() && quiet()) render(); } });
      // The connection card's view of the camera (the simulated body in demo): unplug, replug, model.
      let lastKey = "";
      fl.on("connection", (c) => {
        const key = c ? [c.state, c.model, c.slotCount, c.support, c.currentSlot].join("|") : "";
        if (key === lastKey) return;
        lastKey = key;
        // A read that failed while the camera was away is old news once it is back.
        if (c && (c.state === "ready" || c.state === "busy")) v.readError = null;
        if (live() && quiet()) render();
      });
      fl.on("load", onLoadEvent);
      fl.on("slot:rename", (d) => { const n = Number(d && (d.slot || d.n)); if (n >= 1 && n <= slotCount()) startRename(n); });
      // The payload is the array; its read time is FujiLit.state.slotsReadAt (an object payload may carry its own).
      fl.on("slots", (s) => {
        const list = Array.isArray(s) ? s : s && s.slots;
        if (!list) return;
        setSlots(list, (!Array.isArray(s) && s && s.readAt) || (fl.state || {}).slotsReadAt || null);
        if (live() && quiet()) render();
      });
      // Read once when a camera connects while My Camera is open (never over a running load).
      fl.on("camera", () => { if (live() && !v.slots && connected()) ensureSlots().then(() => { if (live() && quiet()) render(); }); });
    }
    subscribeFavorites();
    K.lib.listeners.add(() => { if (live() && quiet()) render(); });
    // The detail moves beside or below the grid as the window crosses 1600px.
    try { matchMedia(SIDE_MQ).addEventListener("change", () => { if (live() && quiet()) render(); }); } catch (_) { /* old engines */ }
    // Slot faces for the other screens (bag "replaces", review, My Sims strip): read-only.
    fl.components = fl.components || {};
    fl.components.slotFaces = {
      get(n) { const f = faceOf(Number(n)); return f ? Object.assign({}, f) : null; },
      all() { return Object.assign({}, facesNow()); },
    };
  }

  let tries = 0;
  const iv = setInterval(() => {
    if (window.FujiLit && typeof window.FujiLit.registerView === "function" && window.FujiLitU7) { clearInterval(iv); register(); }
    else if (++tries > 200) clearInterval(iv); // ~10s: no shell, stay a no-op
  }, 25);
})();
