/* FujiLit — camera connection card (U8). DESIGN.md 8.1.
   Polls GET /api/camera (2 s while absent, 10 s while connected, paused while hidden or loading,
   once on focus). A failed call counts as an unplug. Only ever READS the camera (GET /api/camera,
   GET /api/camera/slots); it never writes.

   Mock (?mock=1): the camera is simulated. With the shell's FujiLit.demoCamera (review round 3, P1-3) the card reads
   and sets that one demo camera, so simulate(), Ctrl+Alt+U and ?unplugAfter=N reach a running load too. Without it
   (old shells) the card keeps its own copy, which starts unplugged and plugs in after 1.5 s.
     ?cam=wrongMode | inUse | ready | absent | unsupported   state used when it plugs in (default ready)
     ?cam=X-S20 (or &body=X-S20)               which demo body plugs in: X-E5 (default), X-T5, X-S20 (4 slots),
                                               X-T50, X100VI, GFX100S (6), X-T30 II, X-Pro3 and X-T7 (experimental),
                                               X-T3 (no custom slots over USB)
     Ctrl+Alt+U                                plug / unplug
     FujiLit.components.connection.simulate("ready" | "absent" | "wrongMode" | "inUse" | "unsupported" | "<model>")
   Emits "connection" with the normalized camera on every poll (My Camera follows it in demo).
   Removing this file leaves the gate working. */
(function () {
  "use strict";

  const POLL_ABSENT = 2000, POLL_PRESENT = 10000, IDLE_DISMISS = 12000, DONE_LEAVE = 4000;
  const RECONNECT_QUIET = 10 * 60 * 1000;
  const LS = { reads: "fujilit.cam.readCount", auto: "fujilit.cam.autoRead", seen: "fujilit.cam.cardSeen" };
  const SVG_NS = "http://www.w3.org/2000/svg";

  let FL = null;
  const params = new URLSearchParams(location.search);
  let mock = params.get("mock") === "1";

  // ---------------------------------------------------------------- storage
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (_) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) { /* private mode */ } },
  };

  // ---------------------------------------------------------------- tiny DOM helper (textContent only)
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
  function svg(tag, attrs) {
    const e = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs || {})) e.setAttribute(k, String(v));
    return e;
  }

  // ---------------------------------------------------------------- bridge helpers (all optional)
  const toast = (msg, opts) => {
    if (FL && typeof FL.toast === "function") FL.toast(msg, opts);
    else if (window.FujiLitHud) window.FujiLitHud.show(msg, opts);
  };
  const emit = (ev, data) => { try { FL && typeof FL.emit === "function" && FL.emit(ev, data); } catch (e) { console.error(e); } };
  const go = (hash) => {
    if (FL && FL.route && typeof FL.route.go === "function") FL.route.go(hash);
    else location.hash = hash;
  };
  const bagItems = () => { try { return FL && FL.bag && typeof FL.bag.items === "function" ? (FL.bag.items() || []) : []; } catch (_) { return []; } };
  const bagCount = () => bagItems().length;
  // Sized thumbs through the image proxy, as the bag drawer does.
  function photoUrl(src, w) {
    if (!src) return null;
    const px = Math.round(w * (window.devicePixelRatio || 1));
    if (/^(data:|blob:|\/|\.)/.test(src) && !/^\/\//.test(src)) return src;
    if (FL && typeof FL.imgUrl === "function") { try { return FL.imgUrl(src, px); } catch (_) { /* fall back */ } }
    return `/api/img?u=${encodeURIComponent(src)}&w=${px}`;
  }
  function stockMain(filmSim) {
    try { if (filmSim && FL && typeof FL.stock === "function") { const r = FL.stock(filmSim); if (r && r.main) return r.main; } } catch (_) { /* none */ }
    return null;
  }
  let loadRunning = false;
  function isLoading() {
    const s = FL && FL.state;
    try { const L = FL && FL.components && FL.components.load; if (L && typeof L.running === "function" && L.running()) return true; } catch (_) { /* below */ }
    return loadRunning || !!(s && (s.loading === true || (s.load && s.load.running) || s.writing === true)) ||
      document.documentElement.hasAttribute("data-loading");
  }
  function sheetOpen() {
    const layer = document.getElementById("sheet-layer");
    if (layer && !layer.hidden) return true;
    for (const d of document.querySelectorAll('[role="dialog"][aria-modal="true"], dialog[open]')) {
      if (d.closest(".fl-conn")) continue;
      if (d.offsetParent !== null || getComputedStyle(d).position === "fixed") {
        if (getComputedStyle(d).visibility !== "hidden" && !d.closest("[hidden]")) return true;
      }
    }
    return false;
  }
  const STATUS_SEL = "[data-camera-status], .camera-status, #camera-status, #mini-status, .sidebar-foot .mini-status";
  const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  const isEditable = (t) => t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

  // ---------------------------------------------------------------- camera source
  // Demo bodies (API.md "Model awareness"): ?cam=<state> picks the state, ?cam=<model> (or &body= / &camera=) the body.
  // The shell doesn't expose its table, so this is an exact copy of app.js MOCK_BODIES (same five keys and values,
  // review P2-13): the card and the rest of the app always describe the same body. Keep the two in step.
  // `verified` (review round 3, P1-2) mirrors the service's CameraModels.LoadedOn: FujiLit has loaded onto an X-E5 on
  // fw 1.12 and nothing else yet. It is this card's own addition to the copied table.
  const MOCK_BODIES = {
    "X-E5": { generation: "X-Trans V", slotCount: 7, bodyStyle: "rangefinder", firmware: "1.12", support: "confirmed", filmSimDial: true, verified: true },
    "X-T5": { generation: "X-Trans V", slotCount: 7, bodyStyle: "slr", firmware: "4.20", support: "likely", verified: false },
    "X-S20": { generation: "X-Trans V", slotCount: 4, bodyStyle: "slr", firmware: "2.10", support: "likely", noSettings: ["smoothSkin"], noSims: ["Reala Ace"], verified: false },
    "GFX100S": { generation: "GFX", slotCount: 6, bodyStyle: "slr", firmware: "3.10", support: "likely", verified: false },
    "X-T3": { generation: "X-Trans IV", slotCount: 0, bodyStyle: "slr", firmware: "4.10", support: "unsupported", state: "unsupported", verified: false },
  };
  const NO_SLOTS_ERROR = "This camera doesn't support custom slots over USB.";
  const keyOf = (m) => String(m || "").toUpperCase().replace(/[\s_-]+/g, "");
  const bodyKey = (m) => Object.keys(MOCK_BODIES).find((k) => keyOf(k) === keyOf(m)) || null;
  const MOCK_STATES = ["ready", "wrongMode", "inUse", "absent", "busy", "unsupported"];
  let mockBody = bodyKey(params.get("body")) || bodyKey(params.get("cam")) || bodyKey(params.get("camera")) || (params.get("cam") === "unsupported" ? "X-T3" : "X-E5");
  let mockState = "absent";
  let mockPlugAs = MOCK_STATES.find((x) => x.toLowerCase() === String(params.get("cam") || "").toLowerCase()) || ((MOCK_BODIES[mockBody] || {}).state || "ready");

  // One demo camera (review round 3, P1-3): when the shell has FujiLit.demoCamera, the card reads and sets that one
  // state, so a simulated unplug is seen by the shell and by a running load's check between slots. Without it the
  // card keeps its own copy (old shells).
  const demoCam = () => (mock && FL && FL.demoCamera && typeof FL.demoCamera.get === "function" && typeof FL.demoCamera.set === "function") ? FL.demoCamera : null;
  function syncFromDemo() {
    const d = demoCam();
    if (!d) return;
    let x = null;
    try { x = d.get(); } catch (_) { return; }
    if (!x) return;
    const b = bodyKey(x.model);
    if (b) mockBody = b;
    mockState = MOCK_STATES.includes(x.state) ? x.state : "absent";
    if (mockState !== "absent") mockPlugAs = mockState;
  }

  async function getCamera() {
    if (mock) {
      await new Promise((r) => setTimeout(r, 120));
      syncFromDemo();
      if (mockState === "absent") return { connected: false, state: "absent" };
      const b = MOCK_BODIES[mockBody] || MOCK_BODIES["X-E5"];
      return Object.assign({ connected: mockState === "ready" || mockState === "busy", model: mockBody, displayName: mockBody,
        currentSlot: b.slotCount ? 1 : null, mock: true, capabilities: null }, b,
        { state: mockState, error: mockState === "unsupported" ? NO_SLOTS_ERROR : null });
    }
    const res = await fetch("/api/camera", { cache: "no-store", headers: { Accept: "application/json" } });
    let data = null;
    try { data = await res.json(); } catch (_) { /* no body */ }
    if (!data) throw new Error("No camera response");
    return data;
  }

  function normalize(r) {
    if (!r) return { state: "absent" };
    let s = r.state;
    if (!s) s = r.connected ? "ready" : "absent";
    // Missing values are left out, never shown as "null" or "undefined".
    const real = (v) => v != null && v !== "" && v !== "null" && v !== "undefined";
    const out = { state: s, model: real(r.model) ? String(r.model) : null, connected: s === "ready" || s === "busy" };
    out.displayName = real(r.displayName) ? String(r.displayName) : out.model;
    if (real(r.firmware)) out.firmware = String(r.firmware);
    if (real(r.currentSlot)) out.currentSlot = r.currentSlot;
    if (real(r.error)) out.error = String(r.error);
    if (Number.isFinite(Number(r.slotCount)) && r.slotCount !== null) out.slotCount = Number(r.slotCount);
    if (real(r.support)) out.support = String(r.support);
    if (typeof r.verified === "boolean") out.verified = r.verified;
    if (real(r.bodyStyle)) out.bodyStyle = String(r.bodyStyle);
    if (real(r.generation)) out.generation = String(r.generation);
    if (r.capabilities) out.capabilities = r.capabilities;
    if (real(r.serial)) out.serial = String(r.serial);
    if (typeof r.readOnly === "boolean") out.readOnly = r.readOnly;
    if (Array.isArray(r.writeSlots)) out.writeSlots = r.writeSlots.slice();
    if (r.mock) out.mock = true;
    return out;
  }
  // "X-T5", or "Camera" when the body isn't known yet.
  const camName = (c) => (c && (c.displayName || c.model)) || "Camera";
  // Wrong mode and in use: the camera hides its model, so the card uses the same name as the sidebar chip (the
  // remembered body, else "Camera") instead of the demo's own guess (review round 3, P2-14).
  function chipName(c) {
    try {
      if (FL && typeof FL.camera === "function") {
        const s = FL.camera();
        if (s && s.known && typeof FL.cameraName === "function") { const n = FL.cameraName(); if (n) return String(n); }
        return "Camera";
      }
    } catch (_) { /* below */ }
    return camName(c);
  }
  // "an X-S20", "a GFX100S": the article follows how the first letter is said.
  const article = (name) => (/^[AEFHILMNORSX]/i.test(String(name || "")) ? "an " : "a ");
  // One line for every body FujiLit hasn't loaded onto before (verified false), whatever its `support` says.
  const notVerified = (c) => !!c && c.verified === false && !noSlots(c);
  const slotsOf = (c) => (c && c.slotCount > 0 ? Math.min(7, c.slotCount) : 7);
  const noSlots = (c) => !!c && (c.state === "unsupported" || c.support === "unsupported" || c.slotCount === 0);
  function friendly(e, what) {
    try { if (FL && typeof FL.friendlyError === "function") { const m = FL.friendlyError(e, what); if (m) return m; } } catch (_) { /* plain below */ }
    const m = e && e.message;
    return m && !/^(HTTP|mock:)|\(\d{3}\)|service returned/i.test(m) ? m : null;
  }

  async function getSlots() {
    if (FL && FL.api && typeof FL.api.get === "function") {
      try { return await FL.api.get("/api/camera/slots"); } catch (e) { if (!mock) throw e; }
    }
    if (FL && FL.api && typeof FL.api.slots === "function") return FL.api.slots();
    if (mock) return null;
    const res = await fetch("/api/camera/slots", { cache: "no-store" });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error((data && data.error) || "Couldn't read the camera.");
    return data;
  }

  // ---------------------------------------------------------------- connection state
  let cam = null;            // last normalized camera
  let conn = null;           // { dismissed, cardShown } for the current plug-in
  let pending = null;        // card kind waiting for a sheet to close
  let pollTimer = null, inflight = false, firstPoll = true, lastSeenAt = 0, shellStep = 0;

  function schedule(ms) { clearTimeout(pollTimer); pollTimer = setTimeout(poll, ms); }

  // Live, with the shell present: the shell already polls /api/camera on the 8.1 schedule and emits
  // "camera"; this card listens instead of polling twice, and asks for one check on focus.
  let followShell = false;

  async function poll() {
    if (followShell) {
      if (document.hidden || isLoading()) return;
      try { await FL.checkCamera(); } catch (_) { apply({ state: "absent" }); }
      return;
    }
    if (inflight) return;
    if (document.hidden || isLoading()) { schedule(cam && cam.state !== "absent" ? POLL_PRESENT : POLL_ABSENT); return; }
    inflight = true;
    let r;
    try { r = normalize(await getCamera()); } catch (e) { r = { state: "absent", error: null }; }
    inflight = false;
    apply(r);
    schedule(r.state !== "absent" ? POLL_PRESENT : POLL_ABSENT);
  }

  function apply(next) {
    const prev = cam;
    const wasPresent = !!(prev && prev.state !== "absent");
    const isPresent = next.state !== "absent";
    cam = next;
    emit("connection", cam);
    if (isPresent && !wasPresent) onPlug(firstPoll);
    else if (!isPresent && wasPresent) onUnplug();
    else if (isPresent && prev && prev.state !== next.state) onStateChange();
    if (isPresent) lastSeenAt = Date.now();
    firstPoll = false;
  }

  function onPlug() {
    // "Reconnect" means a plug-in after an unplug in this session; at launch the card always rises.
    const lastSeen = lastSeenAt;
    conn = { dismissed: false, cardShown: false };
    if (cam.state === "busy") return; // a load or another read is running; stay quiet
    if (cam.state === "ready") {
      if (store.get(LS.auto, false)) {
        toast(`${camName(cam)} connected. Reading…`);
        read({ silent: true });
        return;
      }
      // Seen the card once (any launch), or a quick replug: only the one-line HUD from now on (review P2-6).
      if (cardRemembered("ready") || (lastSeen && Date.now() - lastSeen < RECONNECT_QUIET)) { if (!isLoading()) toast(`${camName(cam)} connected`); return; }
    }
    if (cam.state === "unsupported" && cardRemembered("unsupported")) return;
    requestCard(cam.state);
  }

  function onUnplug() {
    conn = null; pending = null;
    if (card) leave("plain");
    // A load's own unplugged card says it; the HUD would repeat it under the result sheet.
    if (!isLoading() && !sheetOpen()) toast("Camera disconnected", 2500);
  }

  // My Camera shows the same help inline for these states, so the floating card would say it twice (review P2-9).
  const INLINE_ON_MY_CAMERA = new Set(["absent", "wrongMode", "inUse", "unsupported", "readError"]);
  // The hash is read first: during "hashchange" the shell's route may still name the page being left.
  function onMyCamera() {
    if (location.hash) return /^#\/my-camera/.test(location.hash);
    try { if (FL && FL.route && typeof FL.route.current === "function") return /my-camera/.test(String(FL.route.current() || "")); } catch (_) { /* hash */ }
    return false;
  }
  const shownInline = (kind) => INLINE_ON_MY_CAMERA.has(kind) && onMyCamera();

  function onStateChange() {
    if (!conn) return;
    if (card && !reading) { render(cam.state); if (cam.state === "ready") flash(); return; }
    if (conn.dismissed) { if (cam.state === "ready" && !isLoading()) toast(`${camName(cam)} connected`); return; }
    if (!card) requestCard(cam.state);
  }

  // The card is shown in full once; after that a connect is a HUD line. Uses the shell's dismissal memory
  // (FujiLit.dismissed, package A; kept apart for demo) when present, else this component's own key. Wrong mode and
  // in use always show: they need the person to act. The sidebar status always reopens the card (open()).
  const memoKey = (kind) => (kind === "unsupported" ? "connection.unsupported." + keyOf(cam && cam.model) : "connection.card");
  function cardRemembered(kind) {
    const k = memoKey(kind);
    try { if (FL && FL.dismissed && typeof FL.dismissed.has === "function") return !!FL.dismissed.has(k); } catch (_) { /* own key */ }
    const m = store.get(LS.seen, {});
    return !!(m && m[k]);
  }
  function rememberCard(kind) {
    const k = memoKey(kind);
    try { if (FL && FL.dismissed && typeof FL.dismissed.set === "function") { FL.dismissed.set(k); return; } } catch (_) { /* own key */ }
    const m = store.get(LS.seen, {}) || {};
    m[k] = true; store.set(LS.seen, m);
  }
  const REMEMBERED_KINDS = new Set(["ready", "connected", "busy", "reading", "read", "unsupported"]);

  function requestCard(kind) {
    if (isLoading()) return;
    if (conn && conn.dismissed) return;
    if (shownInline(kind)) return;
    if (sheetOpen()) { pending = kind; waitForSheet(); return; }
    show(kind);
  }
  let sheetWait = null;
  function waitForSheet() {
    if (sheetWait) return;
    sheetWait = setInterval(() => {
      if (!pending) { clearInterval(sheetWait); sheetWait = null; return; }
      if (sheetOpen() || isLoading()) return;
      clearInterval(sheetWait); sheetWait = null;
      const k = pending; pending = null;
      if (cam && cam.state !== "absent" && conn && !conn.dismissed) show(cam.state === k ? k : cam.state);
    }, 400);
  }

  // ---------------------------------------------------------------- the card
  let card = null, idleTimer = null, leaveTimer = null, returnFocus = null, reading = false, kindShown = null, drawDot = "red";
  let stage = null, bodyEl = null, artDot = null;

  // U2's drawing (components.cameraDrawing(opts) -> SVGElement); the wrong-mode card gets the amber index mark.
  function drawing() {
    const c = (FL && FL.components && (FL.components.cameraDrawing || FL.components["camera-drawing"])) ||
      (window.FujiLitKit && window.FujiLitKit.cameraDrawing);
    try {
      const opts = { width: 200, label: camName(cam), dot: drawDot, variant: "front", model: cam && cam.model, bodyStyle: cam && cam.bodyStyle };
      let node = null;
      if (typeof c === "function") node = c(opts);
      else if (c && typeof c.create === "function") node = c.create(opts);
      if (node instanceof Node) { node.setAttribute("aria-hidden", "true"); return node; }
    } catch (e) { console.error(e); }
    const f = fallbackDrawing();
    if (drawDot === "amber") f.classList.add("is-amber");
    return f;
  }

  // An authored line drawing of a generic rangefinder-style body (DESIGN.md 7.7), used until
  // U2's camera-drawing.js is available. No lettering, no logo.
  function fallbackDrawing() {
    const s = svg("svg", { viewBox: "0 0 168 96", width: 168, height: 96, class: "fl-cam-art", "aria-hidden": "true", focusable: "false" });
    // top plate parts
    s.append(svg("rect", { x: 30, y: 15.5, width: 15, height: 6, rx: 1.5, class: "p" }));        // hot-shoe base
    s.append(svg("rect", { x: 98, y: 9.5, width: 26, height: 12, rx: 2.5, class: "p" }));        // shutter-speed dial
    for (let i = 0; i < 6; i++) s.append(svg("line", { x1: 102 + i * 3.6, y1: 11.5, x2: 102 + i * 3.6, y2: 19.5, class: "k" }));
    s.append(svg("rect", { x: 130, y: 12.5, width: 18, height: 9, rx: 2, class: "p" }));         // exposure dial
    s.append(svg("rect", { x: 82, y: 14.5, width: 10, height: 7, rx: 3, class: "p" }));          // shutter button
    // body
    s.append(svg("rect", { x: 8.75, y: 21.75, width: 150.5, height: 64.5, rx: 7, class: "p" }));
    s.append(svg("rect", { x: 9.5, y: 42, width: 149, height: 34, class: "b" }));                // body band, one step darker
    s.append(svg("rect", { x: 8.75, y: 21.75, width: 150.5, height: 64.5, rx: 7, class: "o" }));
    s.append(svg("line", { x1: 9.5, y1: 42, x2: 158.5, y2: 42, class: "o" }));
    s.append(svg("line", { x1: 9.5, y1: 76, x2: 158.5, y2: 76, class: "o" }));
    // viewfinder window, top left
    s.append(svg("rect", { x: 18.75, y: 27.75, width: 24.5, height: 11.5, rx: 2, class: "w" }));
    // front command dial with the red index dot
    s.append(svg("circle", { cx: 142, cy: 32, r: 5.25, class: "p" }));
    s.append(svg("circle", { cx: 142, cy: 32, r: 1.9, class: "dot" }));
    // lens
    s.append(svg("circle", { cx: 84, cy: 57, r: 27.25, class: "p" }));
    s.append(svg("circle", { cx: 84, cy: 57, r: 21, class: "o" }));
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2, r1 = 23, r2 = 26;
      s.append(svg("line", { x1: (84 + Math.cos(a) * r1).toFixed(2), y1: (57 + Math.sin(a) * r1).toFixed(2), x2: (84 + Math.cos(a) * r2).toFixed(2), y2: (57 + Math.sin(a) * r2).toFixed(2), class: "k" }));
    }
    s.append(svg("circle", { cx: 84, cy: 57, r: 12.5, class: "g" }));
    s.append(svg("circle", { cx: 79.5, cy: 52.5, r: 3, class: "hl" }));
    return s;
  }

  function strip(step, count) {
    const total = count || slotsOf(cam);
    const wrap = el("div", { class: "fl-conn-strip", role: "progressbar", "aria-label": "Reading slots", "aria-valuemin": "0", "aria-valuemax": String(total), "aria-valuenow": String(Math.min(step || 0, total)) });
    for (let n = 1; n <= total; n++) {
      wrap.append(el("div", { class: "fl-conn-slot" + (n === step ? " is-current" : "") + (step && n < step ? " is-done" : ""), "data-slot": String(n) },
        el("span", { class: "fl-conn-slot-dot", "aria-hidden": "true" }),
        el("span", { class: "fl-conn-slot-tile" }, el("span", { class: "fl-conn-slot-code", text: "C" + n }))));
    }
    return wrap;
  }

  // The shared buttons (.btn, review P2-8): primary is the filled green, the rest are plain text buttons.
  const BTN = { primary: " btn-accent btn-lg", plain: " btn-plain" };
  function btn(text, cls, onclick) {
    return el("button", { type: "button", class: "fl-conn-btn btn btn-block" + (cls ? " " + cls + (BTN[cls] || "") : ""), onclick }, text);
  }

  // Inline SVG glyph (constant geometry only).
  function glyph(cls, paths, vb) {
    const g = svg("svg", { viewBox: vb || "0 0 24 24", class: "fl-conn-glyph " + cls, "aria-hidden": "true", focusable: "false" });
    for (const d of paths) g.append(svg("path", { d }));
    return g;
  }

  // The status badge on the camera: every state's glyph is built once; CSS shows one by data-state.
  function badge() {
    const b = el("span", { class: "fl-conn-badge", "aria-hidden": "true" });
    b.append(
      glyph("is-ok", ["M6.5 12.5l3.6 3.6L17.5 8.5"]),
      glyph("is-warn", ["M12 6.8v6.4", "M12 16.9v.3"]),
      glyph("is-idle", ["M7.5 12h9"]),
      glyph("is-error", ["M8 8l8 8", "M16 8l-8 8"]),
      el("span", { class: "fl-conn-spin" }),
    );
    return b;
  }

  const BADGE = { ready: "ok", connected: "ok", busy: "ok", read: "ok", reading: "reading", wrongMode: "warn", inUse: "idle", absent: "idle", readError: "error", unsupported: "idle" };
  const artKeyNow = () => drawDot + "|" + ((cam && cam.model) || "") + "|" + ((cam && cam.bodyStyle) || "");

  function buildStage() {
    artDot = artKeyNow();
    return el("div", { class: "fl-conn-stage" },
      el("span", { class: "fl-conn-spot", "aria-hidden": "true" }),
      el("div", { class: "fl-conn-art" }, drawing(), badge()),
      el("span", { class: "fl-conn-flash", "aria-hidden": "true" }));
  }

  // "1 sim in your Camera bag" as a row with the sim's photo and name.
  function thumb(item) {
    const tile = el("span", { class: "fl-conn-thumb" });
    const main = stockMain(item && item.filmSim);
    if (main) tile.style.setProperty("--fl-thumb", main);
    const src = item && photoUrl(item.thumb, 44);
    if (src) {
      const img = el("img", { alt: "", src, loading: "lazy", decoding: "async", draggable: "false" });
      img.addEventListener("error", () => img.remove(), { once: true });
      tile.append(img);
    }
    return tile;
  }
  function bagRow(items) {
    const n = items.length;
    const thumbs = el("span", { class: "fl-conn-thumbs" + (n > 1 ? " is-stack" : "") }, items.slice(0, 3).map(thumb));
    let name, sub;
    if (n === 1) {
      name = items[0].name || "1 sim";
      sub = items[0].slot ? `In your Camera bag for Slot ${items[0].slot}` : "In your Camera bag";
    } else {
      name = `${n} sims in your Camera bag`;
      const names = items.map((i) => i.name).filter(Boolean);
      sub = names.length <= 2 ? names.join(" and ") : `${names.slice(0, 2).join(", ")} and ${names.length - 2} more`;
    }
    return el("div", { class: "fl-conn-bag" }, thumbs,
      el("span", { class: "fl-conn-bag-text" },
        el("span", { class: "fl-conn-bag-name", text: name }),
        sub ? el("span", { class: "fl-conn-bag-sub", text: sub }) : null));
  }

  // The wrong-mode menu path as steps the person follows on the camera.
  const MENU_PATH = ["CONNECTION SETTING", "PC CONNECTION MODE", "USB RAW CONV./BACKUP RESTORE"];
  function menuPath() {
    const ol = el("ol", { class: "fl-conn-path", "aria-label": "Camera menu path" });
    MENU_PATH.forEach((t, i) => {
      const li = el("li", null, el("span", { text: t }));
      if (i < MENU_PATH.length - 1) li.append(glyph("fl-conn-chev", ["M9.5 6l6 6-6 6"]));
      ol.append(li);
    });
    return ol;
  }

  function content(kind, extra) {
    const model = camName(cam);
    const parts = { title: "", lines: [], body: null, actions: [], check: false, primary: null, quiet: null };
    if (kind === "unsupported") {
      parts.title = `${model} connected`;
      if (cam && cam.firmware) parts.quiet = `Firmware ${cam.firmware}`;
      parts.lines.push(`This camera can't edit its custom slots over USB, so FujiLit can't read or load them. Browsing and Favorites still work.`);
      parts.primary = btn("Got it", "primary", () => dismiss());
      parts.actions = [parts.primary, btn("What I can do", "plain", () => { leave("plain"); go("#/my-camera"); })];
    } else if (kind === "ready" || kind === "connected" || kind === "busy") {
      parts.title = `${model} connected`;
      if (cam && cam.firmware) parts.quiet = `Firmware ${cam.firmware}`;
      if (notVerified(cam)) parts.note = `FujiLit hasn't loaded onto ${article(model)}${model} before. Your slots are backed up first, so check them on the camera after a load.`;
      const items = bagItems();
      if (items.length > 0) {
        parts.body = bagRow(items);
        parts.primary = btn("Open Camera bag", "primary", () => { leave("plain"); openBag(); });
      } else {
        parts.primary = btn("Read my camera", "primary", () => read());
      }
      parts.actions = [parts.primary, btn("Not now", "plain", () => dismiss())];
    } else if (kind === "wrongMode") {
      parts.title = `${chipName(cam)} found, wrong USB mode`;
      parts.lines.push("On the camera, set this menu:");
      parts.body = menuPath();
      parts.after = "Turn the camera off, plug it in, then turn it on.";
      parts.primary = btn("Check again", "primary", () => checkAgain());
      parts.actions = [parts.primary, btn("Not now", "plain", () => dismiss())];
    } else if (kind === "inUse") {
      parts.title = "Another program is using the camera";
      parts.lines.push("Close X RAW STUDIO or the Windows Photos import, then unplug and plug in again.");
      parts.primary = btn("Check again", "primary", () => checkAgain());
      parts.actions = [parts.primary, btn("Not now", "plain", () => dismiss())];
    } else if (kind === "absent") {
      parts.title = "No camera connected";
      parts.lines.push("Plug your camera into this PC with a USB cable and turn it on.");
      parts.primary = btn("Check again", "primary", () => checkAgain());
      parts.actions = [parts.primary, btn("Not now", "plain", () => dismiss())];
    } else if (kind === "reading") {
      parts.title = `${model} connected`;
      parts.lines.push(extra && extra.step ? `Reading Slot ${extra.step}…` : "Reading your camera…");
      parts.body = strip(extra && extra.step);
    } else if (kind === "read") {
      const count = (extra && extra.count) || slotsOf(cam);
      parts.title = `${count} slot${count === 1 ? "" : "s"} read`;
      parts.lines.push(`Your ${model}'s slots are in My Camera.`);
      parts.body = strip(count + 1, count);
      parts.check = store.get(LS.reads, 0) >= 2;
      parts.primary = btn("See My Camera", "primary", () => { leave("plain"); go("#/my-camera"); });
      parts.actions = [parts.primary];
    } else if (kind === "readError") {
      parts.title = "Couldn't read the camera";
      parts.lines.push((extra && extra.message) || "Keep the camera connected and switched on, then try again.");
      parts.primary = btn("Try again", "primary", () => read());
      parts.actions = [parts.primary, btn("Not now", "plain", () => dismiss())];
    }
    return parts;
  }

  function build(kind, extra) {
    const p = content(kind, extra);
    const title = el("h2", { class: "fl-conn-title", id: "fl-conn-title", text: p.title });
    const quiet = p.quiet ? el("p", { class: "fl-conn-quiet", text: p.quiet }) : null;
    const lines = p.lines.map((t) => el("p", { class: "fl-conn-line", text: t }));
    if (p.note) lines.push(el("p", { class: "fl-conn-note", text: p.note }));
    const after = p.after ? el("p", { class: "fl-conn-line is-after", text: p.after }) : null;
    let check = null;
    if (p.check) {
      const box = el("input", { type: "checkbox", id: "fl-conn-auto" });
      box.checked = !!store.get(LS.auto, false);
      box.addEventListener("change", () => store.set(LS.auto, box.checked));
      check = el("label", { class: "fl-conn-check", for: "fl-conn-auto" }, box, el("span", { text: "Read my camera every time it connects" }));
    }
    return {
      nodes: [
        title,
        quiet,
        ...lines,
        p.body,
        after,
        check,
        p.actions.length ? el("div", { class: "fl-conn-actions" }, p.actions) : null,
      ],
      primary: p.primary,
    };
  }

  function render(kind, extra) {
    if (!card) return;
    const keepFocus = card.contains(document.activeElement) && document.activeElement !== card;
    drawDot = kind === "wrongMode" ? "amber" : "red";
    // The stage (camera, spotlight, badge) is built once per card so its animations never restart;
    // only the drawing's index mark is swapped when the colour changes.
    if (!stage) { stage = buildStage(); card.prepend(stage); }
    else if (artDot !== artKeyNow()) {
      const art = stage.querySelector(".fl-conn-art");
      const old = art && art.firstElementChild;
      if (old && old.tagName.toLowerCase() === "svg") { old.replaceWith(drawing()); artDot = artKeyNow(); }
    }
    stage.dataset.state = BADGE[kind] || "idle";
    const b = build(kind, extra);
    card.dataset.kind = kind;
    bodyEl.replaceChildren(...b.nodes.filter(Boolean));
    kindShown = kind;
    if (keepFocus) (b.primary || card).focus({ preventScroll: true });
    lift();
  }

  // A quick shutter flash over the camera, once per connection.
  function flash() {
    if (!stage || reduced()) return;
    const f = stage.querySelector(".fl-conn-flash");
    if (!f) return;
    f.classList.remove("is-on");
    void f.offsetWidth;
    f.classList.add("is-on");
    stage.classList.add("is-snap");
    setTimeout(() => stage && stage.classList.remove("is-snap"), 420);
  }

  function show(kind, extra) {
    clearTimeout(leaveTimer);
    if (leavingEl) { leavingEl.remove(); leavingEl = null; }
    if (!card) {
      returnFocus = document.activeElement;
      stage = null;
      card = el("section", { class: "fl-conn", role: "dialog", "aria-modal": "false", "aria-labelledby": "fl-conn-title", tabindex: "-1" });
      bodyEl = el("div", { class: "fl-conn-body" });
      card.append(bodyEl);
      card.addEventListener("pointerenter", () => { hovering = true; stopIdle(); });
      card.addEventListener("pointerleave", () => { hovering = false; armIdle(); });
      card.addEventListener("focusin", stopIdle);
      card.addEventListener("focusout", () => setTimeout(armIdle, 0));
      document.body.appendChild(card);
      if (conn) conn.cardShown = true;
      if (REMEMBERED_KINDS.has(kind)) rememberCard(kind);
      render(kind, extra);
      void card.offsetWidth;
      card.classList.add("is-in");
      if (BADGE[kind] === "ok" && kind !== "read") setTimeout(flash, 260);
    } else {
      card.classList.remove("is-leaving");
      card.classList.add("is-in");
      render(kind, extra);
    }
    // Default focus on the primary button, unless the person is typing somewhere.
    if (!isEditable(document.activeElement)) {
      const p = card.querySelector(".fl-conn-btn.primary") || card.querySelector(".fl-conn-btn");
      if (p) setTimeout(() => p.focus({ preventScroll: true }), 60);
    }
    armIdle();
  }

  let hovering = false;
  function stopIdle() { clearTimeout(idleTimer); idleTimer = null; }
  function armIdle() {
    stopIdle();
    if (!card || reading || hovering) return;
    if (kindShown === "read") { idleTimer = setTimeout(() => leave("plain"), DONE_LEAVE); return; }
    if (card.contains(document.activeElement) && document.activeElement !== card) return;
    idleTimer = setTimeout(() => dismiss(), IDLE_DISMISS);
  }

  function lift() {
    if (!card) { document.documentElement.style.removeProperty("--fl-hud-lift"); return; }
    // The HUD sits bottom centre; it only needs to rise when the card is under it (narrow windows).
    const hudHalf = 220, left = window.innerWidth - 24 - card.offsetWidth;
    if (window.innerWidth >= 720 && left > window.innerWidth / 2 + hudHalf) { document.documentElement.style.removeProperty("--fl-hud-lift"); return; }
    document.documentElement.style.setProperty("--fl-hud-lift", (card.offsetHeight + 12) + "px");
  }

  function dismiss() {
    if (conn) conn.dismissed = true;
    pending = null;
    leave("shrink");
  }

  // Every exit slides the card down and away (260 ms); reduced motion fades it.
  let leavingEl = null;
  function leave() {
    if (!card) return;
    stopIdle();
    const c = card;
    card = null; kindShown = null; hovering = false; stage = null; bodyEl = null;
    const hadFocus = c.contains(document.activeElement);
    c.classList.add("is-leaving");
    c.classList.remove("is-in");
    if (leavingEl && leavingEl !== c) leavingEl.remove();
    leavingEl = c;
    leaveTimer = setTimeout(() => { c.remove(); if (leavingEl === c) leavingEl = null; }, reduced() ? 170 : 280);
    lift();
    if (hadFocus) {
      if (returnFocus && document.contains(returnFocus) && returnFocus !== document.body) returnFocus.focus({ preventScroll: true });
      else if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    }
    returnFocus = null;
  }

  function openBag() {
    if (FL && typeof FL.openBag === "function") { FL.openBag(); return; }
    const b = document.querySelector("[data-bag-button], #bag-button, .bag-button, .bag-btn");
    if (FL && FL.route && typeof FL.route.go === "function") FL.route.go("#/bag");
    else if (b) b.click();
    else location.hash = "#/bag";
  }

  async function checkAgain() {
    if (card) {
      const b = card.querySelector(".fl-conn-btn");
      if (b) { b.disabled = true; b.classList.add("is-busy"); }
    }
    stopIdle();
    await poll();
    if (card && cam && cam.state !== "absent" && kindShown === cam.state) {
      // Nothing changed: re-enable and say so in place.
      render(cam.state);
      const line = card.querySelector(".fl-conn-line");
      if (line && cam.state === "wrongMode") line.textContent = "Still in the wrong USB mode. " + line.textContent;
    } else if (card && cam && cam.state === "absent" && kindShown === "absent") {
      render("absent");
    }
    armIdle();
  }

  // ---------------------------------------------------------------- reading
  async function read(opts) {
    if (reading) return;
    const silent = !!(opts && opts.silent);
    if (!cam || cam.state !== "ready") { if (!silent) show(cam && cam.state !== "absent" ? cam.state : "absent"); return; }
    reading = true;
    shellStep = 0;
    stopIdle();
    let step = 1;
    if (!silent) show("reading", { step });
    // The shell reports real progress ("slots:reading"); live reads don't, so the dot steps on its own.
    const tick = setInterval(() => {
      if (shellStep) return;
      step = step >= slotsOf(cam) ? 1 : step + 1;
      if (card && kindShown === "reading") render("reading", { step });
    }, 380);
    const minTime = new Promise((r) => setTimeout(r, 380 * slotsOf(cam)));
    let data = null, err = null;
    try {
      if (FL && typeof FL.readSlots === "function") data = { slots: await FL.readSlots() }; // shared read; emits "slots"
      else {
        data = await getSlots();
        if (data && Array.isArray(data.slots) && FL && FL.state) FL.state.slots = data.slots;
        if (data) emit("slots", data.slots || data);
      }
    } catch (e) { err = e; }
    await minTime;
    clearInterval(tick);
    reading = false;
    if (err) {
      if (!silent) show("readError", { message: friendly(err, "read the camera") });
      else toast("Couldn't read the camera");
      return;
    }
    const slots = data && Array.isArray(data.slots) ? data.slots : null;
    store.set(LS.reads, store.get(LS.reads, 0) + 1);
    const count = slots ? Math.min(slots.length, slotsOf(cam)) : slotsOf(cam);
    if (silent) { toast(`${count} slots read`); return; }
    if (card) show("read", { count });
  }

  // ---------------------------------------------------------------- public: reopen from the sidebar status
  function open() {
    if (!cam || cam.state === "absent") { show("absent"); return; }
    if (conn) conn.dismissed = false;
    show(cam.state === "busy" ? "ready" : cam.state);
  }

  function simulate(state) {
    mock = true;
    // A model name plugs that demo body in: simulate("X-S20").
    const body = bodyKey(state);
    const d = demoCam();
    if (d) {
      // Set the shared demo camera first and synchronously: a running load's next check reads it at once, even
      // though this card's own poll waits until the load is over.
      try { d.set(body || (MOCK_STATES.includes(state) ? state : "absent")); } catch (e) { console.error(e); }
      syncFromDemo();
      poll();
      return;
    }
    if (body) { mockBody = body; mockPlugAs = MOCK_BODIES[body].state || "ready"; state = mockPlugAs; }
    mockState = MOCK_STATES.includes(state) ? state : "absent";
    poll();
  }
  // Ctrl+Alt+U: unplug, or plug back in as the same body and state it had.
  function togglePlug() {
    if (mockState !== "absent") { simulate("absent"); return; }
    const d = demoCam();
    if (d) {
      try { d.set(mockBody); if (mockPlugAs !== (MOCK_BODIES[mockBody].state || "ready")) d.set(mockPlugAs); } catch (e) { console.error(e); }
      syncFromDemo();
      poll();
      return;
    }
    simulate(mockPlugAs);
  }

  // ---------------------------------------------------------------- wiring
  function attach(bridge) {
    FL = bridge;
    if (FL && FL.state && FL.state.demo) mock = true;
    const api = { open, read, simulate, state: () => cam, dismiss };
    if (FL) {
      FL.components = FL.components || {};
      FL.components.connection = api;
    } else {
      window.FujiLitConnection = api;
    }
    const canListen = !!(FL && typeof FL.on === "function");
    if (canListen) {
      try {
        FL.on("load", (d) => {
          const was = loadRunning;
          loadRunning = !!(d && (d.running || d.state === "running"));
          // Polling pauses during a load; look once as soon as it ends (an unplug mid-load is then caught up).
          if (was && !loadRunning) setTimeout(poll, 0);
        });
        FL.on("slots:reading", (i) => {
          if (!reading || !i) return;
          shellStep = Number(i);
          if (card && kindShown === "reading") render("reading", { step: shellStep });
        });
        // The sidebar camera status asks for the card.
        FL.on("camera:card", () => open());
        // Slots were read somewhere else (My Camera's own button): the "Read my camera" prompt is done.
        FL.on("slots", () => {
          if (card && !reading && kindShown === "ready" && !card.querySelector(".fl-conn-bag")) leave("plain");
        });
      } catch (e) { console.error(e); }
    } else {
      document.addEventListener("click", (e) => {
        const s = e.target.closest && e.target.closest(STATUS_SEL);
        if (s && !e.defaultPrevented) open();
      });
    }
    if (!mock && canListen && typeof FL.checkCamera === "function") {
      followShell = true;
      FL.on("camera", (c) => { if (!mock) apply(normalize(c)); });
    }
    document.addEventListener("keydown", (e) => {
      if (mock && e.ctrlKey && e.altKey && (e.key === "u" || e.key === "U")) {
        e.preventDefault();
        togglePlug();
        return;
      }
      if (e.key === "Escape" && card && !sheetOpen()) {
        const a = document.activeElement;
        if (card.contains(a) || !a || a === document.body) { e.preventDefault(); e.stopPropagation(); if (!reading) dismiss(); }
      }
    }, true);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) poll(); });
    window.addEventListener("focus", () => poll());
    window.addEventListener("resize", lift);
    // Going to My Camera while the card shows help that page already shows inline: the page wins.
    window.addEventListener("hashchange", () => { if (card && !reading && shownInline(kindShown)) leave("plain"); });

    if (mock && demoCam()) {
      // The shared demo camera: whatever changes it (this card, the shell, ?unplugAfter=N during a load) is followed.
      try { demoCam().on(() => { syncFromDemo(); poll(); }); } catch (e) { console.error(e); }
      syncFromDemo();
      poll();
    } else if (mock) {
      mockState = "absent";
      poll();
      setTimeout(() => { if (mockState === "absent") simulate(mockPlugAs); }, 1500);
    } else if (!followShell) {
      poll();
    } // following the shell: its boot check emits the first "camera" event
  }

  let tries = 0;
  (function wait() {
    if (window.FujiLit) return attach(window.FujiLit);
    if (++tries > 200) return attach(null);
    setTimeout(wait, 25);
  })();
})();
