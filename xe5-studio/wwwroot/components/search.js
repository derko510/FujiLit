/* FujiLit — search dropdown and command palette (U8). DESIGN.md 6.3, 6.4, 8.2.
   Progressive enhancement over U1's plain search: U1 owns the title-bar field, Enter and the
   #/browse?q= route; this file adds the Spotlight-style dropdown, as-you-type (250 ms debounce,
   2+ characters), grouped suggestions, recent searches, "why it matched" hints, never-blank
   closest matches, Ctrl+K and "/". With no visible field (phone, or no shell field) Ctrl+K opens
   a centred overlay with its own input. Removing this file leaves search on Enter working.

   Exported for other packages: FujiLit.components.search.hints(matchedOn) -> ["Mentions “kodak”", ...] */
(function () {
  "use strict";

  const DEBOUNCE = 250, MIN = 2, SLOW = 150, RECENT_KEY = "fujilit.recentSearches", RECENT_MAX = 8;
  const TRY = ["snowboarding", "night", "beach", "portrait", "b&w", "warm", "kodak gold", "moody forest"];
  const FIELD_SEL = "[data-search-field], #search, #search-input, #title-search, #titlebar-search, .titlebar input[type='search'], .title-bar input[type='search'], .titlebar-search input, [role='search'] input, .fl-spot-input";
  const SVG_NS = "http://www.w3.org/2000/svg";

  let FL = null;
  const params = new URLSearchParams(location.search);
  const isMock = () => params.get("mock") === "1" || !!(FL && FL.state && FL.state.demo);

  // ---------------------------------------------------------------- "why it matched"
  const q2 = (s) => `“${s}”`;
  function hintFor(m) {
    if (m == null) return null;
    const s = String(m).trim();
    const i = s.indexOf(":");
    const k = i < 0 ? s : s.slice(0, i);
    const v = i < 0 ? "" : s.slice(i + 1).trim();
    switch (k) {
      case "name": return "Name matches";
      case "word": return v ? `Mentions ${q2(v)}` : null;
      case "caption": return v ? `Photo caption mentions ${q2(v)}` : null;
      case "filmSim": return v ? `${v} look` : null;
      case "synonym": return v ? `Related to ${q2(v)}` : null;
      case "fuzzy": {
        const p = v.split(/\s*(?:→|->)\s*/);
        return p.length === 2 && p[0] && p[1] ? `Read ${q2(p[0])} as ${q2(p[1])}` : null;
      }
      case "closest": return "Closest match";
      case "setting": return v ? `Uses ${settingLabel(v)}` : null;
      case "dr": case "dynamicRange": return v ? `Uses ${settingLabel(v.toUpperCase().startsWith("DR") ? v : "DR" + v)}` : null;
      default: break;
    }
    // A recognised setting given bare, e.g. "DR400" or "dynamicRange=DR400"
    const dr = s.match(/\bDR[- ]?(100|200|400|AUTO)\b/i);
    if (dr) return `Uses ${settingLabel("DR" + dr[1])}`;
    return null;
  }
  function settingLabel(v) {
    const dr = String(v).match(/^DR[- ]?(100|200|400|auto)$/i);
    if (dr) return dr[1].toLowerCase() === "auto" ? "DR-Auto" : "DR" + dr[1];
    return String(v);
  }
  function hints(matchedOn, max) {
    const list = Array.isArray(matchedOn) ? matchedOn : matchedOn ? [matchedOn] : [];
    const out = [];
    for (const m of list) {
      const t = hintFor(m);
      if (t && !out.includes(t)) out.push(t);
      if (out.length >= (max || 2)) break;
    }
    return out;
  }

  // ---------------------------------------------------------------- storage
  function recentList() {
    try { const v = JSON.parse(localStorage.getItem(RECENT_KEY) || "[]"); return Array.isArray(v) ? v.filter((x) => typeof x === "string") : []; } catch (_) { return []; }
  }
  function saveRecent(list) { try { localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, RECENT_MAX))); } catch (_) { /* private mode */ } }
  function addRecent(q) {
    q = String(q || "").trim();
    if (q.length < MIN) return;
    const list = recentList().filter((x) => x.toLowerCase() !== q.toLowerCase());
    list.unshift(q);
    saveRecent(list);
  }
  function removeRecent(q) { saveRecent(recentList().filter((x) => x !== q)); }

  // ---------------------------------------------------------------- DOM helpers (textContent only)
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
  const ICON_PATHS = {
    search: [["circle", { cx: 11, cy: 11, r: 6 }], ["path", { d: "m16 16 4 4" }]],
    clock: [["circle", { cx: 12, cy: 12, r: 8 }], ["path", { d: "M12 8v4.2l2.8 1.8" }]],
    bookmark: [["path", { d: "M7 4.5h10v15l-5-3.6-5 3.6z" }]],
    heart: [["path", { d: "M12 19.3 5 12.5a4.2 4.2 0 0 1 6-6l1 1 1-1a4.2 4.2 0 0 1 6 6z" }]],
    keyboard: [["path", { d: "M4.5 7h15a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1z" }], ["path", { d: "M7 10.5h.01M10 10.5h.01M13 10.5h.01M16 10.5h.01M8.5 14h7" }]],
    bag: [["path", { d: "M5.5 8.5h13l-1 11h-11z" }], ["path", { d: "M9 8.5V7a3 3 0 0 1 6 0v1.5" }]],
    camera: [["path", { d: "M4 8.5A2.5 2.5 0 0 1 6.5 6h1.7l1.3-2h5l1.3 2h1.7A2.5 2.5 0 0 1 20 8.5v8a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 16.5z" }], ["circle", { cx: 12, cy: 12.4, r: 3.3 }]],
    spark: [["path", { d: "M12 4v4M12 16v4M4 12h4M16 12h4M6.6 6.6l2.2 2.2M15.2 15.2l2.2 2.2M6.6 17.4l2.2-2.2M15.2 8.8l2.2-2.2" }]],
    close: [["path", { d: "M7 7l10 10M17 7 7 17" }]],
    import: [["path", { d: "M13 5H6.5A1.5 1.5 0 0 0 5 6.5v11A1.5 1.5 0 0 0 6.5 19h11a1.5 1.5 0 0 0 1.5-1.5V12" }], ["path", { d: "m5.5 16.5 4-4 3 3 2-2 4 4" }], ["path", { d: "M17 3.5V9M14.5 6 17 3.5 19.5 6" }]],
  };
  function icon(name, size) {
    const s = document.createElementNS(SVG_NS, "svg");
    s.setAttribute("viewBox", "0 0 24 24");
    s.setAttribute("width", String(size || 16));
    s.setAttribute("height", String(size || 16));
    s.setAttribute("aria-hidden", "true");
    s.setAttribute("focusable", "false");
    s.setAttribute("class", "fl-sd-icon");
    for (const [tag, attrs] of ICON_PATHS[name] || []) {
      const p = document.createElementNS(SVG_NS, tag);
      for (const [k, v] of Object.entries(attrs)) p.setAttribute(k, String(v));
      s.appendChild(p);
    }
    return s;
  }

  // ---------------------------------------------------------------- bridge helpers
  const go = (hash, replace) => {
    if (replace) {
      if (FL && FL.route && typeof FL.route.replace === "function") FL.route.replace(hash);
      else location.replace(location.pathname + location.search + hash);
      return;
    }
    if (FL && FL.route && typeof FL.route.go === "function") FL.route.go(hash);
    else location.hash = hash;
  };
  const currentHash = () => location.hash || "";
  function qFromHash(hash) {
    const m = String(hash || "").match(/[?&]q=([^&]*)/);
    if (!m) return "";
    try { return decodeURIComponent(m[1].replace(/\+/g, " ")); } catch (_) { return m[1]; }
  }
  const qHash = (q) => "#/browse?q=" + encodeURIComponent(q).replace(/%20/g, "+");

  async function apiGet(path, signal) {
    if (FL && FL.api && typeof FL.api.get === "function") return FL.api.get(path, { signal });
    const res = await fetch(path, { signal, headers: { Accept: "application/json" } });
    if (!res.ok) throw new Error("Search failed");
    return res.json();
  }

  // ---------------------------------------------------------------- state
  let field = null;          // the active input (title-bar field or overlay input)
  let overlay = null;        // spotlight layer when no field is visible
  let panel = null, list = null, liveEl = null;
  let rows = [];             // [{ id, run, remove?, el }]
  let active = -1;
  let query = "";
  let debounceT = null, slowT = null, ctrl = null;
  let sims = { q: "", items: [], closest: false, corrected: null, loading: false, error: false };
  let showKeys = false;      // the "Keyboard shortcuts" panel is showing in the dropdown
  // Only keys that work today (feed tiles, sim page and shell). Letters work when not typing in a field.
  const KEYS = [
    [["Ctrl", "K"], "Search"],
    [["/"], "Search, when not typing"],
    [["↓"], "From search, go to the results"],
    [["←", "→", "↑", "↓"], "Move through photos"],
    [["Enter"], "Open the sim"],
    [["A"], "Add to Camera"],
    [["F"], "Add to Favorites"],
    [["B"], "Open Camera bag"],
    [["O"], "View the original post"],
    [["Esc"], "Back"],
  ];

  /** False only for a known body with no USB slots: no bag there, so no bag action or bag keys (review P1-1). */
  function takesLoads() { const f = window.FujiLit && window.FujiLit.takesLoads; try { return typeof f !== "function" || f() !== false; } catch (_) { return true; } }

  // ---------------------------------------------------------------- panel
  function ensurePanel() {
    if (panel && document.body.contains(panel)) return panel;
    panel = el("div", { class: "fl-sd", id: "fl-sd", hidden: true });
    list = el("div", { class: "fl-sd-list", id: "fl-sd-list", role: "listbox", "aria-label": "Search suggestions" });
    liveEl = el("div", { class: "fl-sd-sr", "aria-live": "polite", role: "status" });
    panel.append(list, liveEl);
    // Keep focus in the field while clicking rows.
    panel.addEventListener("mousedown", (e) => { if (!e.target.closest("input")) e.preventDefault(); });
    document.body.appendChild(panel);
    return panel;
  }

  function position() {
    if (!panel || panel.hidden) return;
    if (overlay) {
      panel.classList.add("is-spot");
      panel.style.removeProperty("left"); panel.style.removeProperty("top"); panel.style.removeProperty("width");
      return;
    }
    panel.classList.remove("is-spot");
    const r = field.getBoundingClientRect();
    const vw = document.documentElement.clientWidth;
    const width = Math.min(Math.max(r.width, 420), vw - 16);
    let left = r.left + r.width / 2 - width / 2;
    left = Math.max(8, Math.min(left, vw - width - 8));
    panel.style.left = left + "px";
    panel.style.top = (r.bottom + 6) + "px";
    panel.style.width = width + "px";
    panel.style.maxHeight = Math.max(200, window.innerHeight - r.bottom - 24) + "px";
  }

  function open() {
    ensurePanel();
    if (panel.hidden) {
      panel.hidden = false;
      panel.classList.remove("is-in"); void panel.offsetWidth; panel.classList.add("is-in");
    }
    if (field) field.setAttribute("aria-expanded", "true");
    render();
    position();
    // The field widens on focus (200 ms); follow it.
    const t0 = performance.now();
    (function follow() { position(); if (performance.now() - t0 < 420 && panel && !panel.hidden) requestAnimationFrame(follow); })();
  }

  function close() {
    showKeys = false;
    if (panel) panel.hidden = true;
    if (field) { field.setAttribute("aria-expanded", "false"); field.removeAttribute("aria-activedescendant"); }
    active = -1;
    if (ctrl) { ctrl.abort(); ctrl = null; }
    if (overlay) closeOverlay();
  }
  const isOpen = () => !!(panel && !panel.hidden);

  // ---------------------------------------------------------------- rows
  function caption(text, action) {
    return el("div", { class: "fl-sd-cap", role: "presentation" }, el("span", { text }), action || null);
  }
  function addRow(container, spec) {
    const idx = rows.length;
    const id = "fl-sd-opt-" + idx;
    const node = el(spec.chip ? "span" : "div", {
      class: (spec.chip ? "fl-sd-chip" : "fl-sd-row") + (spec.cls ? " " + spec.cls : ""),
      role: "option", id, "aria-selected": "false",
      onmousemove: () => { if (active !== idx) setActive(idx, false); },
      onclick: (e) => { if (!e.target.closest(".fl-sd-x")) runRow(idx); },
    });
    if (spec.chip) node.textContent = spec.label;
    else {
      if (spec.lead) node.append(el("span", { class: "fl-sd-lead" }, spec.lead));
      const text = el("span", { class: "fl-sd-text" }, el("span", { class: "fl-sd-label", text: spec.label }));
      if (spec.sub) text.append(el("span", { class: "fl-sd-sub", text: spec.sub }));
      node.append(text);
      if (spec.hint) node.append(el("span", { class: "fl-sd-hint", text: spec.hint }));
      if (spec.kbd) node.append(el("kbd", { class: "fl-sd-kbd", text: spec.kbd }));
      if (spec.remove) {
        node.append(el("button", { type: "button", class: "fl-sd-x", tabindex: "-1", "aria-label": `Remove ${spec.label} from recent searches`, onclick: (e) => { e.stopPropagation(); spec.remove(); } }, icon("close", 12)));
      }
    }
    container.append(node);
    rows.push({ id, run: spec.run, remove: spec.remove, el: node, passthrough: !!spec.passthrough });
    return node;
  }

  // Film badge (DESIGN 7.3), compact for 34px rows: the shell's filmBadge, else stock.badge, else the short name as text.
  const BADGE_COMPACT = { height: "18px", minHeight: "18px", padding: "0 7px 0 4px", gap: "5px" };
  function filmBadge(filmSim) {
    if (!filmSim) return null;
    let b = null;
    try {
      if (FL && typeof FL.filmBadge === "function") b = FL.filmBadge(filmSim, { compact: true });
      else {
        const k = (FL && FL.components && FL.components.stock) || (window.FujiLitKit && window.FujiLitKit.stock);
        if (k && typeof k.badge === "function") { b = k.badge(filmSim); Object.assign(b.style, BADGE_COMPACT); }
      }
    } catch (_) { b = null; }
    if (!b) {
      let s = null;
      try { s = FL && typeof FL.stock === "function" ? FL.stock(filmSim) : null; } catch (_) { s = null; }
      b = el("span", { class: "fl-sd-sub fl-film-plain", text: (s && (s.label || s.name)) || filmSim, title: filmSim });
    }
    b.setAttribute("aria-hidden", "true");
    return b;
  }
  function thumb(item) {
    const box = el("span", { class: "fl-sd-thumb" });
    if (item.color) box.style.backgroundColor = item.color;
    const src = item.thumb || item.photo;
    if (src) {
      const url = FL && typeof FL.imgUrl === "function" ? FL.imgUrl(src, 96)
        : /^https?:/.test(src) && !/\/api\/img/.test(src) ? "/api/img?u=" + encodeURIComponent(src) + "&w=96" : src;
      const img = el("img", { alt: "", loading: "lazy", decoding: "async", src: url, draggable: "false" });
      img.addEventListener("error", () => img.remove());
      box.append(img);
    }
    return box;
  }

  function matchesWords(text, q) {
    const t = String(text || "").toLowerCase();
    return q.toLowerCase().split(/\s+/).filter(Boolean).every((w) => t.includes(w));
  }

  function render() {
    if (!list) return;
    rows = [];
    list.replaceChildren();
    const q = query.trim();
    const frag = document.createDocumentFragment();

    if (showKeys) {
      // Keyboard shortcuts (review P2-16): the fast path, in one place. Esc or Done goes back.
      const back = el("button", { type: "button", class: "fl-sd-clear", tabindex: "-1", onclick: () => { showKeys = false; render(); refocus(); } }, "Done");
      const g = el("div", { class: "fl-sd-group fl-sd-keys", role: "group", "aria-label": "Keyboard shortcuts" }, caption("Keyboard shortcuts", back));
      for (const [k, label] of KEYS.filter(([k0]) => takesLoads() || (k0[0] !== "A" && k0[0] !== "B"))) {
        g.append(el("div", { class: "fl-sd-keyrow" }, el("span", { class: "fl-sd-keylabel", text: label }), el("span", { class: "fl-sd-keys-k" }, k.map((x) => el("kbd", { class: "fl-sd-kbd", text: x })))));
      }
      list.append(g);
      setActive(-1, false);
      position();
      return;
    }

    if (q) {
      // First row is always the search itself.
      addRow(frag, { lead: icon("search"), label: `Search sims for ${q2(q)}`, run: () => submit(q), passthrough: true, cls: "is-first" });

      // Sims, with "why it matched"
      if (q.length >= MIN) {
        const g = el("div", { class: "fl-sd-group", role: "group" });
        if (sims.q === q && sims.items.length) {
          let cap = "Sims";
          if (sims.corrected) cap = `Showing sims for ${sims.corrected}.`;
          else if (sims.closest) cap = `No exact match for ${q2(q)}. Here are the closest sims.`;
          g.append(caption(cap));
          for (const it of sims.items.slice(0, 5)) {
            const hs = hints(it.matchedOn, 1);
            addRow(g, {
              lead: thumb(it), label: it.name || "Untitled sim",
              sub: null, hint: hs[0] || null, cls: "is-sim",
              run: () => openSim(it.simId || it.id, q),
            });
            const badge = filmBadge(it.filmSim);
            const label = badge && g.lastChild.querySelector(".fl-sd-label");
            if (label) label.after(badge);
          }
          if (sims.pending) g.append(el("p", { class: "fl-sd-live", role: "status", text: "Checking Fuji X Weekly for newer posts…" }));
        } else if (sims.loading) {
          g.append(caption("Sims"));
          for (let i = 0; i < 3; i++) g.append(el("div", { class: "fl-sd-skel", "aria-hidden": "true" }, el("i"), el("b")));
        } else if (sims.q === q && !sims.loading) {
          g.append(el("p", { class: "fl-sd-empty", text: `Nothing came back for ${q2(q)}. Try a film name like “Portra”, or a scene like “night”.` }));
        }
        if (g.childNodes.length) frag.append(g);
      }

      // My Sims: one library, the heart marks favorites (review P1-3); backups stay in My Sims.
      const saved = savedMatches(q);
      if (saved.length) {
        const g = el("div", { class: "fl-sd-group", role: "group" }, caption("My Sims"));
        for (const r of saved) {
          const kind = isFavRecord(r) ? "heart" : /camera/i.test(r.source || "") ? "camera" : "import";
          addRow(g, { lead: icon(kind), label: r.name || "Untitled", sub: null, cls: "is-mine" + (kind === "heart" ? " is-fav" : ""), run: () => openSaved(r, q) });
          const badge = filmBadge(r.filmSim);
          const label = badge && g.lastChild.querySelector(".fl-sd-label");
          if (label) label.after(badge);
        }
        frag.append(g);
      }

      // Camera slots
      const slots = slotMatches(q);
      if (slots.length) {
        const g = el("div", { class: "fl-sd-group", role: "group" }, caption("On your camera"));
        for (const s of slots) addRow(g, { lead: el("span", { class: "fl-sd-code", text: "C" + s.slot }), label: s.name || `Slot ${s.slot}`, sub: `Slot ${s.slot}`, cls: "is-slot", run: () => { close(); go("#/my-camera"); } });
        frag.append(g);
      }
    } else {
      // Recent searches
      const recent = recentList();
      if (recent.length) {
        const clear = el("button", { type: "button", class: "fl-sd-clear", tabindex: "-1", onclick: () => { saveRecent([]); render(); } }, "Clear");
        const g = el("div", { class: "fl-sd-group", role: "group" }, caption("Recent searches", clear));
        for (const r of recent) addRow(g, { lead: icon("clock"), label: r, run: () => submit(r, true), remove: () => { removeRecent(r); render(); refocus(); } });
        frag.append(g);
      }
    }

    // Try
    const tries = q ? TRY.filter((t) => t.toLowerCase() !== q.toLowerCase() && (t.includes(q.toLowerCase()) || (sims.q === q && !sims.items.length && !sims.loading))) : TRY;
    if (tries.length) {
      const g = el("div", { class: "fl-sd-group", role: "group" }, caption("Try"));
      const chips = el("div", { class: "fl-sd-chips" });
      for (const t of tries) addRow(chips, { chip: true, label: t, run: () => submit(t, true) });
      g.append(chips);
      frag.append(g);
    }

    // Actions
    const actions = [
      { label: "Open Camera bag", kbd: "B", words: "open camera bag cart load", icon: "bag", run: () => { close(); openBag(); } },
      { label: "Read my camera", words: "read my camera slots x-e5 xe5 connect", icon: "camera", run: () => { close(); readCamera(); } },
      { label: "Import from screenshot", words: "import screenshot photo picture tiktok instagram paste", icon: "import", run: () => { close(); const imp = window.FujiLit && window.FujiLit.components && window.FujiLit.components.import; if (imp && imp.open) imp.open(); } },
      { label: "Keyboard shortcuts", words: "keyboard shortcuts keys help hotkeys", icon: "keyboard", run: () => { showKeys = true; render(); refocus(); } },
    ].filter((a) => (a.icon !== "bag" || takesLoads()) && (!q || q.toLowerCase().split(/\s+/).every((w) => a.words.includes(w))));
    if (actions.length) {
      const g = el("div", { class: "fl-sd-group", role: "group" }, caption("Actions"));
      for (const a of actions) addRow(g, { lead: icon(a.icon), label: a.label, kbd: a.kbd, run: a.run });
      frag.append(g);
    }

    list.append(frag);
    if (active >= rows.length) active = rows.length - 1;
    if (active < 0 && q && rows.length) active = 0;
    setActive(active, false);
    position();
  }

  function setActive(i, scroll) {
    rows.forEach((r, j) => r.el.setAttribute("aria-selected", String(j === i)));
    active = i;
    if (field) {
      if (i >= 0 && rows[i]) field.setAttribute("aria-activedescendant", rows[i].id);
      else field.removeAttribute("aria-activedescendant");
    }
    if (scroll !== false && rows[i]) rows[i].el.scrollIntoView({ block: "nearest" });
  }
  function runRow(i) { const r = rows[i]; if (r && typeof r.run === "function") r.run(); }
  function refocus() { if (field) field.focus({ preventScroll: true }); }

  // ---------------------------------------------------------------- data sources
  const isFavRecord = (r) => !!r && ((r.tags || []).includes("favorite") || (r.tags || []).includes("saved"));
  function savedMatches(q) {
    const s = (FL && FL.state) || {};
    const pool = s.recipes || s.library || s.saved || [];
    if (!Array.isArray(pool)) return [];
    const seen = new Set();
    return pool
      .filter((r) => r && !(r.tags || []).includes("backup"))
      .filter((r) => matchesWords([r.name, r.filmSim].join(" "), q))
      // favorites first; one row per sim even when the library holds it twice (saved + favorite)
      .sort((a, b) => Number(isFavRecord(b)) - Number(isFavRecord(a)))
      .filter((r) => { const k = r.simId || r.id || r.name; if (seen.has(k)) return false; seen.add(k); return true; })
      .slice(0, 3);
  }
  function slotMatches(q) {
    const slots = (FL && FL.state && FL.state.slots) || [];
    if (!Array.isArray(slots)) return [];
    const ql = q.toLowerCase();
    return slots.filter((s) => s && (matchesWords(s.name, q) || ql === "c" + s.slot || ql === "slot " + s.slot)).slice(0, 3);
  }

  function correctedText(res, q) {
    const c = res && res.corrections;
    if (!c) return null;
    let out = q;
    const pairs = [];
    if (Array.isArray(c)) {
      for (const x of c) {
        if (typeof x === "string") { const p = x.split(/\s*(?:→|->)\s*/); if (p.length === 2) pairs.push(p); }
        else if (x && (x.from || x.original) && (x.to || x.corrected)) pairs.push([x.from || x.original, x.to || x.corrected]);
      }
    } else if (typeof c === "object") {
      for (const [a, b] of Object.entries(c)) if (typeof b === "string") pairs.push([a, b]);
    } else if (typeof c === "string") return c;
    if (!pairs.length) return null;
    for (const [a, b] of pairs) out = out.replace(new RegExp(a.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"), b);
    return out === q ? null : out;
  }

  // Re-ask while the service says live Fuji X Weekly results are still coming (livePending): every ~1.5 s, ≤6 times.
  const LIVE_EVERY = 1500, LIVE_TRIES = 6;
  let liveT = 0;
  async function fetchSims(q, again) {
    clearTimeout(liveT);
    if (ctrl) ctrl.abort();
    ctrl = new AbortController();
    const signal = ctrl.signal;
    const prev = again && sims.q === q ? sims : null;
    if (!prev) {
      sims = { q, items: [], closest: false, corrected: null, loading: true, error: false, pending: false };
      clearTimeout(slowT);
      slowT = setTimeout(() => { if (sims.q === q && sims.loading && isOpen()) render(); }, SLOW);
    }
    let res = null;
    try {
      // The shell's searchSims: catalog first, live Fuji X Weekly second, one item per sim.
      // Demo: the results grid's own ranker, so the dropdown and the grid list the same sims first.
      // Live: the first page the results grid asks for, fetched once and shared (one request per query). Re-asks for
      // newer Fuji X Weekly posts go to the service again.
      const B = window.FujiLitBrowse;
      const demo = isMock() && B && typeof B.demoSearch === "function";
      if (demo) res = await B.demoSearch(q);
      else if (!again && B && typeof B.searchFirstPage === "function") res = await B.searchFirstPage(q, signal);
      // Nothing in the catalog: the shell's search also asks Fuji X Weekly directly.
      if (!demo && !(res && res.items && res.items.length)) {
        if (FL && typeof FL.searchSims === "function") res = await FL.searchSims(q, signal);
        else res = await apiGet("/api/feed?filter=" + encodeURIComponent("q:" + q), signal);
      }
    } catch (e) {
      if (e && e.name === "AbortError") return;
      res = null;
    }
    if (signal.aborted || query.trim() !== q) return;
    let items = (res && Array.isArray(res.items)) ? res.items : [];
    let closest = !!(res && res.closestMatches);
    const ranked = items.some((it) => Array.isArray(it.matchedOn) && it.matchedOn.length);
    if (ranked && !(res && res.closestMatches)) closest = items.every((it) => (it.matchedOn || []).some((m) => /^closest:/.test(m)));
    if (isMock() && items.length && !ranked) {
      // The mock feed ignores the query; rank it on the client so the dropdown behaves.
      const words = q.toLowerCase().split(/\s+/).filter(Boolean);
      const scored = items.map((it) => {
        const hay = [it.name, it.filmSim, it.look].join(" ").toLowerCase();
        const hits = words.filter((w) => hay.includes(w));
        const mo = it.matchedOn && it.matchedOn.length ? it.matchedOn
          : hits.length ? (String(it.name || "").toLowerCase().includes(hits[0]) ? ["name:partial"] : [`filmSim:${it.filmSim}`]) : ["closest:mock"];
        return { it: Object.assign({}, it, { matchedOn: mo }), score: hits.length };
      });
      const hit = scored.filter((x) => x.score > 0);
      closest = !hit.length;
      items = (hit.length ? hit : scored).map((x) => x.it);
    }
    // One row per sim.
    const seen = new Set();
    items = items.filter((it) => { const id = it.simId || it.id; if (!id || seen.has(id)) return false; seen.add(id); return true; });
    const pending = !!(res && res.livePending) && (again || 0) < LIVE_TRIES;
    if (prev) {
      // Keep the rows already shown where they are; newer posts go after them.
      if (!res) { sims.pending = false; if (isOpen()) render(); return; }
      const have = new Set(prev.items.map((it) => it.simId || it.id));
      const added = items.filter((it) => !have.has(it.simId || it.id));
      sims = Object.assign({}, prev, { items: prev.items.concat(added), pending });
      if (!prev.items.length && added.length) sims.closest = closest;
    } else sims = { q, items, closest, corrected: correctedText(res, q), loading: false, error: !res, pending };
    if (pending) liveT = setTimeout(() => { if (sims.q === q && query.trim() === q && isOpen()) fetchSims(q, (again || 0) + 1); }, LIVE_EVERY);
    if (prev) { if (isOpen()) render(); return; }
    if (liveEl) liveEl.textContent = items.length ? `${Math.min(items.length, 5)} sims suggested` : "No sims suggested";
    if (isOpen()) render();
  }

  // ---------------------------------------------------------------- actions
  function submit(q, fill) {
    q = String(q || "").trim();
    if (!q) return;
    if (fill && field) { field.value = q; query = q; field.dispatchEvent(new Event("input", { bubbles: true })); }
    close();
    const onQ = /^#\/browse\?/.test(currentHash()) && qFromHash(currentHash());
    if (qFromHash(currentHash()) !== q) go(qHash(q), !!onQ);
    if (overlay) closeOverlay();
  }
  function openSim(id, q) {
    if (!id) return;
    addRecent(q);
    close();
    go("#/sim/" + encodeURIComponent(id));
  }
  function openSaved(r, q) {
    addRecent(q);
    close();
    const id = r.simId || r.catalogId;
    go(id ? "#/sim/" + encodeURIComponent(id) : "#/my-sims");
  }
  function openBag() {
    if (FL && typeof FL.openBag === "function") { FL.openBag(); return; }
    if (FL && FL.route && typeof FL.route.go === "function") FL.route.go("#/bag");
    else {
      const b = document.querySelector("[data-bag-button], #bag-button, .bag-button, .bag-btn");
      if (b) b.click(); else location.hash = "#/bag";
    }
  }
  function readCamera() {
    const c = FL && FL.components && FL.components.connection;
    const st = c && typeof c.state === "function" ? c.state() : null;
    if (c && st && st.state === "ready") c.read();
    else if (c && typeof c.open === "function") c.open();
    else go("#/my-camera");
  }

  // As you type: replace the store with results after 250 ms (2+ characters); clearing brings it back.
  function onInput() {
    showKeys = false;
    query = field.value;
    const q = query.trim();
    clearTimeout(debounceT);
    if (!isOpen()) open(); else render();
    debounceT = setTimeout(() => {
      const hash = currentHash();
      const onQ = /^#\/browse\?/.test(hash) && !!qFromHash(hash);
      if (q.length >= MIN) {
        fetchSims(q);
        if (qFromHash(hash) !== q && !overlay) go(qHash(q), onQ);
      } else if (!q && onQ && !overlay) {
        go("#/browse", true);
      }
    }, DEBOUNCE);
  }

  // ---------------------------------------------------------------- field wiring (delegated, survives re-renders)
  const isField = (t) => !!(t && t.matches && t.tagName === "INPUT" && t.matches(FIELD_SEL));
  // A field hidden by the layout (the title-bar field on phone) never gets a dropdown.
  const isShown = (t) => { const r = t.getBoundingClientRect(); return r.width > 40 && r.height > 0 && getComputedStyle(t).visibility !== "hidden"; };

  function bind(f) {
    field = f;
    f.setAttribute("role", "combobox");
    f.setAttribute("aria-autocomplete", "list");
    f.setAttribute("aria-controls", "fl-sd-list");
    f.setAttribute("aria-expanded", isOpen() ? "true" : "false");
    f.setAttribute("autocomplete", "off");
    query = f.value;
  }

  function onKey(e) {
    if (!isField(e.target)) return;
    if (e.target !== field) bind(e.target);
    const open_ = isOpen();
    switch (e.key) {
      case "ArrowDown":
        // DESIGN 6.4: Down from search moves into the results grid. With the dropdown closed (after Enter,
        // say) it goes straight there; with it open, past the last row.
        if (!open_) {
          e.preventDefault(); e.stopImmediatePropagation();
          if (!(field.value.trim() && focusResults())) open();
          return;
        }
        if (active >= rows.length - 1) {
          e.preventDefault(); e.stopImmediatePropagation();
          if (field.value.trim() && focusResults()) close();
          return;
        }
        e.preventDefault(); e.stopImmediatePropagation();
        setActive(active + 1);
        return;
      case "ArrowUp":
        if (!open_) return;
        e.preventDefault(); e.stopImmediatePropagation();
        setActive(Math.max(active - 1, 0));
        return;
      case "Enter": {
        if (!open_ || active < 0 || !rows[active]) { close(); return; }
        const r = rows[active];
        if (r.passthrough) { close(); if (overlay || !hasShellEnter()) submit(field.value); return; } // U1 owns Enter
        e.preventDefault(); e.stopImmediatePropagation();
        runRow(active);
        return;
      }
      case "Delete":
        if (open_ && rows[active] && rows[active].remove && !field.value) { e.preventDefault(); rows[active].remove(); }
        return;
      case "Escape":
        if (open_ && showKeys) { showKeys = false; render(); e.preventDefault(); e.stopImmediatePropagation(); return; }
        if (open_) { close(); if (overlay) { e.preventDefault(); e.stopImmediatePropagation(); } }
        // Let the shell clear the field and return to the store.
        return;
      case "Tab":
        close();
        return;
      default: break;
    }
  }
  // Enter on the "Search sims" row is U1's. In the overlay (or with no shell handler) we submit ourselves.
  function hasShellEnter() { return !!(FL && FL.route); }

  /** Focus the first result tile of the grid on screen. Returns false when there is none yet. */
  function focusResults() {
    if (!/^#\/browse\?/.test(currentHash()) || !qFromHash(currentHash())) return false;
    const shown = (n) => n && n.getClientRects().length > 0 && n.offsetParent !== null;
    for (const f of document.querySelectorAll(".fl-feed")) {
      if (!shown(f) || !f.flFeed || typeof f.flFeed.focus !== "function") continue;
      if (typeof f.flFeed.items === "function" && !f.flFeed.items().length) continue;
      if (overlay) closeOverlay();
      f.flFeed.focus();
      return true;
    }
    const plain = Array.from(document.querySelectorAll(".fl-b-results .fl-b-tile-link")).find(shown);
    if (plain) { plain.focus(); return true; }
    return false;
  }

  // ---------------------------------------------------------------- spotlight overlay (no visible field)
  function openOverlay(initial) {
    if (overlay) { field.focus(); return; }
    const input = el("input", { type: "search", class: "fl-spot-input", placeholder: "Search sims: try “snowboarding”", "aria-label": "Search sims", spellcheck: "false" });
    input.value = initial || "";
    overlay = el("div", { class: "fl-spot", role: "dialog", "aria-modal": "true", "aria-label": "Search" },
      el("div", { class: "fl-spot-box" }, el("label", { class: "fl-spot-field" }, icon("search", 18), input)));
    overlay.addEventListener("mousedown", (e) => { if (e.target === overlay) { e.preventDefault(); close(); } });
    document.body.appendChild(overlay);
    ensurePanel();
    overlay.querySelector(".fl-spot-box").appendChild(panel);
    bind(input);
    input.focus();
    open();
  }
  function closeOverlay() {
    if (!overlay) return;
    const o = overlay;
    overlay = null;
    if (panel) { panel.hidden = true; document.body.appendChild(panel); }
    o.remove();
    field = null;
  }

  function visibleShellField() {
    for (const f of document.querySelectorAll(FIELD_SEL)) {
      if (f.classList.contains("fl-spot-input")) continue;
      const r = f.getBoundingClientRect();
      if (r.width > 40 && r.height > 0 && getComputedStyle(f).visibility !== "hidden") return f;
    }
    return null;
  }
  /** The field shows a query only on #/browse?q= (review P1-8); everywhere else it is empty, so it never
      looks like a filter on a page it isn't filtering. Idempotent, and it never fires an input event. */
  function syncFieldsToRoute() {
    const h = currentHash();
    const q = /^#\/browse(\?|$)/.test(h) ? qFromHash(h) : "";
    for (const f of document.querySelectorAll(FIELD_SEL)) {
      if (f.classList.contains("fl-spot-input")) continue;
      if (q && document.activeElement === f) continue; // the user is typing this query
      if (f.value !== q) f.value = q;
    }
    if (!q) clearTimeout(debounceT); // a pending keystroke must not pull the user back to results
    if (field && !overlay && document.activeElement !== field) query = field.value;
  }
  function focusSearch() {
    const f = visibleShellField();
    if (f) { bind(f); f.focus(); f.select(); open(); }
    else openOverlay("");
  }

  // ---------------------------------------------------------------- attach
  function attach(bridge) {
    FL = bridge;
    const api = { hints, hintFor, focus: focusSearch, open: focusSearch, close, addRecent, recent: recentList };
    if (FL) { FL.components = FL.components || {}; FL.components.search = api; }
    else window.FujiLitSearch = api;

    document.addEventListener("focusin", (e) => {
      if (isField(e.target) && isShown(e.target)) { bind(e.target); open(); }
    });
    document.addEventListener("input", (e) => { if (isField(e.target) && isShown(e.target)) { if (e.target !== field) bind(e.target); onInput(); } });
    window.addEventListener("keydown", onKey, true);
    document.addEventListener("focusout", (e) => {
      if (!isField(e.target)) return;
      setTimeout(() => {
        const a = document.activeElement;
        if (panel && panel.contains(a)) return;
        if (overlay && overlay.contains(a)) return;
        if (a && isField(a)) return;
        close();
      }, 120);
    });
    document.addEventListener("mousedown", (e) => {
      if (!isOpen() || overlay) return;
      if (panel.contains(e.target) || isField(e.target)) return;
      close();
    }, true);

    // Ctrl+K anywhere, "/" when not typing.
    window.addEventListener("keydown", (e) => {
      const k = e.key;
      const typing = e.target && (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName));
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (k === "k" || k === "K")) {
        e.preventDefault(); e.stopImmediatePropagation();
        if (overlay) { close(); return; }
        focusSearch();
      } else if (k === "/" && !typing && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault(); e.stopImmediatePropagation();
        focusSearch();
      }
    }, true);

    // Recent searches are the ones that led to an opened or favorited sim.
    window.addEventListener("hashchange", (e) => {
      const to = new URL(e.newURL).hash, from = new URL(e.oldURL).hash;
      if (/^#\/sim\//.test(to)) { const q = qFromHash(from); if (q) addRecent(q); }
      syncFieldsToRoute();
    });
    if (FL && typeof FL.on === "function") {
      try { FL.on("favorites", () => { const q = qFromHash(currentHash()); if (q) addRecent(q); }); } catch (_) { /* optional */ }
    }
    syncFieldsToRoute();
    window.addEventListener("resize", () => position());
    window.addEventListener("scroll", () => position(), true);
  }

  let tries = 0;
  (function wait() {
    if (window.FujiLit) return attach(window.FujiLit);
    if (++tries > 200) return attach(null);
    setTimeout(wait, 25);
  })();
})();
