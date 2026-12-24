/* FujiLit feed: the endless masonry photo grid (DESIGN.md 6.2).
 *
 *   const feed = FujiLit.components.feed({ source, mode, onOpen, key, seed, endText, onPage, onContextMenu });
 *   parent.append(feed.el);
 *
 * source: "feed" | "search:<text>" | "collection:<id>" | "shelf:<id>" | "similar:<simId>" | "film:<film simulation>"
 *         | a raw API filter ("q:..", "like:..") | a function next(cursor) -> Promise<{ items, nextCursor, total? }>
 *         | an object { next(cursor) }.
 * mode:   "photo" (many photos, interleaved) or "sim" (one tile per sim). Default: photo for feed/similar, sim otherwise.
 * onOpen(item, handoff): replaces the default navigation (FujiLit.route.go("#/sim/<id>")).
 * onLive(pending): a first page with livePending: true is re-asked every ~1.5 s (≤6 times) and new sims are appended;
 *         onLive(true) while that runs, onLive(false) when it stops.
 *
 * Returns { el, setSource(source, mode), refresh(), shuffle(), focus(), scrollToTop(), items(), destroy() }.
 * Only the DOM is virtualised; metadata for everything loaded stays in memory.
 */
(function () {
  "use strict";

  const PAGE = 30;
  const MIN_COL = 240, MIN_COL_PHONE = 160, PHONE_BELOW = 720;
  const KEEP_SCREENS = 2;       // tiles within 2 screens of the viewport stay in the DOM
  const PREFETCH_SCREENS = 1.5; // next page when within 1.5 screens of the end
  const SKELETON_RATIOS = [1.5, 0.75, 1.25, 0.67, 1.33, 0.8, 1.5, 1];
  const THUMB_STEPS = [240, 320, 400, 480, 640, 800, 960, 1200, 1600];
  const SPRING = "cubic-bezier(.16,1,.3,1)";

  const FL = () => window.FujiLit || {};
  const reducedMotion = () => window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  const isDemo = () => {
    const st = FL().state;
    if (st && st.demo) return true;
    return /[?&]mock=1\b/.test(location.search) || /[?&]mock=1\b/.test(location.hash);
  };

  /* ---------- stock tabs (DESIGN 7.3; the bridge's stock() wins when present) ---------- */
  const STOCK = [
    [/^provia|^standard/i, "STD", "#1f5fae", "#d9dde2"],
    [/^velvia|^vivid/i, "V", "#7a1f6b", "#1d8f4e"],
    [/^astia|^soft/i, "S", "#b9677b", "#9fb7c9"],
    [/^classic chrome/i, "CC", "#56666d", "#b89a6a"],
    [/^reala/i, "RA", "#1f7f86", "#e3c36b"],
    [/^pro neg\.? ?hi/i, "NH", "#9b5a3c", "#3f5f73"],
    [/^pro neg\.? ?std/i, "NS", "#8f7a6b", "#55707d"],
    [/^classic neg/i, "NC", "#1f5c4f", "#d9722e"],
    [/^nostalgic/i, "NN", "#b87a1f", "#5f3f2c"],
    [/^eterna bleach/i, "EB", "#6f7d7f", "#c6c0b0"],
    [/^eterna|^cinema/i, "E", "#3f5f66", "#a79b7f"],
    [/^acros/i, "A", "#1c1c1c", "#d0d0cc"],
    [/^monochrome/i, "M", "#3a3a3a", "#bdbdb8"],
    [/^sepia/i, "SP", "#8a623c", "#e0c79c"],
  ];
  const FILTER_BAND = { ye: "#d8c24a", r: "#b8463c", g: "#4f8a50" };
  function lum(hex) {
    const c = [1, 3, 5].map((i) => parseInt(hex.substr(i, 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  }
  function inkFor(hex) { const L = lum(hex); return (1.05 / (L + 0.05)) >= 4.5 ? "#ffffff" : "#0b0b0a"; }
  function stockOf(filmSim) {
    const b = FL().stock;
    if (typeof b === "function") { try { const s = b(filmSim); if (s && s.main) return s; } catch (_) { /* fall through */ } }
    const f = filmSim || "";
    for (const [re, code, main, band] of STOCK) {
      if (re.test(f)) {
        const m = /\+(ye|r|g)\b/i.exec(f);
        return { code, main, band: m ? FILTER_BAND[m[1].toLowerCase()] : band, ink: inkFor(main) };
      }
    }
    return { code: "STD", main: "#1f5fae", band: "#d9dde2", ink: "#ffffff" };
  }
  /** Short film name as printed on the badge ("Velvia", "Classic Neg."). */
  function filmLabel(filmSim) {
    const st = stockOf(filmSim);
    return (st && (st.label || st.name)) || filmSim || "";
  }
  /** Film badge over a photo (DESIGN 7.3): the shell's filmBadge, else stock.badge, else the short name as text. */
  function filmBadge(filmSim) {
    if (!filmSim) { const e = document.createElement("span"); e.hidden = true; return e; }
    const F = FL();
    let b = null;
    try {
      if (typeof F.filmBadge === "function") b = F.filmBadge(filmSim, { overlay: true });
      else {
        const k = (F.components && F.components.stock) || (window.FujiLitKit && window.FujiLitKit.stock);
        if (k && typeof k.badge === "function") b = k.badge(filmSim, { overlay: true });
      }
    } catch (_) { b = null; }
    if (!b) {
      b = document.createElement("span");
      b.className = "fl-tile__filmtext";
      b.textContent = filmLabel(filmSim);
      b.title = filmSim;
      b.dataset.filmSim = filmSim;
    }
    b.setAttribute("aria-hidden", "true");
    return b;
  }

  /* ---------- static icons (constant markup, never data) ---------- */
  const SVG = {
    plus: '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M12 5.5v13M5.5 12h13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
    heart: '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M12 19.3 5 12.5a4.2 4.2 0 0 1 6-6l1 1 1-1a4.2 4.2 0 0 1 6 6z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>',
    hearted: '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M12 19.3 5 12.5a4.2 4.2 0 0 1 6-6l1 1 1-1a4.2 4.2 0 0 1 6 6z" fill="currentColor" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>',
    heartMark: '<svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true"><path d="M12 19.3 5 12.5a4.2 4.2 0 0 1 6-6l1 1 1-1a4.2 4.2 0 0 1 6 6z" fill="currentColor"/></svg>',
  };
  /** Errors never reach the user raw (review P1-9): the shell's friendlyError, else a fixed line. */
  function friendly(e, what, fallback) {
    const f = FL().friendlyError;
    if (typeof f === "function") { try { const m = f(e, what); if (typeof m === "string" && m) return m; } catch (_) { /* fall through */ } }
    return fallback;
  }
  function svgNode(name) { const t = document.createElement("template"); t.innerHTML = SVG[name]; return t.content.firstChild; }

  /* ---------- helpers ---------- */
  function hashStr(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
  function rng(seed) { let a = (typeof seed === "number" ? seed : hashStr(String(seed))) >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  function shuffle(arr, rand) { for (let i = arr.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); const t = arr[i]; arr[i] = arr[j]; arr[j] = t; } return arr; }
  const itemKey = (it) => it.id || (it.simId + "|" + (it.photo || ""));
  const filmFamily = (f) => String(f || "").replace(/\+.*$/, "").trim().toLowerCase();

  function sessionSeed() {
    try { let s = sessionStorage.getItem("fl.feed.seed"); if (!s) { s = String(Math.floor(Math.random() * 1e9)); sessionStorage.setItem("fl.feed.seed", s); } return s; }
    catch (_) { return "fujilit"; }
  }

  function imgUrl(item, w) {
    const src = item.photo || item.thumb;
    if (!src) return null;
    if (!isDemo()) return "/api/img?u=" + encodeURIComponent(src) + "&w=" + w;
    if (/^https:\/\/i\d\.wp\.com\//.test(src)) return src.split("?")[0] + "?w=" + w + "&ssl=1";
    return item.thumb || src;
  }
  function thumbWidth(colW) { const want = Math.ceil(colW * Math.min(window.devicePixelRatio || 1, 2)); for (const s of THUMB_STEPS) if (s >= want) return s; return THUMB_STEPS[THUMB_STEPS.length - 1]; }

  /* ---------- sources ---------- */
  function parseSource(source, mode) {
    if (typeof source === "function") return { kind: "fn", next: source, mode: mode || "photo", key: null, isCatalog: false };
    if (source && typeof source.next === "function") return { kind: "fn", next: source.next.bind(source), mode: mode || "photo", key: null, isCatalog: false };
    const s = String(source || "feed");
    let filter = "", defMode = "sim", isCatalog = false;
    const [head, ...rest] = s.split(":");
    const arg = rest.join(":");
    switch (head) {
      case "feed": case "": filter = ""; defMode = "photo"; isCatalog = true; break;
      case "search": case "q": filter = "q:" + arg; break;
      case "collection": case "shelf": filter = "shelf:" + arg; break;
      case "similar": case "like": filter = "like:" + arg; defMode = "photo"; break;
      case "film": case "sim": filter = "sim:" + arg; break;
      case "xe5": filter = "xe5"; defMode = "photo"; isCatalog = true; break;
      default: filter = s;
    }
    return { kind: "api", filter, mode: mode || defMode, key: s + "|" + (mode || defMode), isCatalog };
  }

  // Mock pool: mock/feed.json carries the whole catalog; paging, filters and interleaving happen here.
  let mockPoolPromise = null;
  let poolOverride = false; // set when a real backend answers with the whole pool in one response
  function mockPool() {
    if (!mockPoolPromise) {
      mockPoolPromise = fetch("mock/feed.json", { cache: "force-cache" })
        .then((r) => { if (!r.ok) throw new Error("mock feed " + r.status); return r.json(); })
        .then((j) => { j.items = j.items || []; return j; })
        .catch((e) => { mockPoolPromise = null; throw e; });
    }
    return mockPoolPromise;
  }

  // Per-photo order: no sim repeats within a round (a round is every active sim), neighbours differ in film simulation.
  function interleave(items, seed) {
    const rand = rng("il|" + seed);
    const bySim = new Map();
    for (const it of items) { let a = bySim.get(it.simId); if (!a) bySim.set(it.simId, (a = [])); a.push(it); }
    const sims = shuffle([...bySim.keys()], rand);
    const order = [];
    const left = sims.slice();
    let prevFam = null;
    while (left.length) {
      let k = left.findIndex((id) => filmFamily(bySim.get(id)[0].filmSim) !== prevFam);
      if (k < 0) k = 0;
      const id = left.splice(k, 1)[0];
      order.push(id);
      prevFam = filmFamily(bySim.get(id)[0].filmSim);
    }
    for (const id of order) shuffle(bySim.get(id), rand);
    const out = [];
    for (let round = 0; ; round++) {
      let any = false;
      for (const id of order) { const a = bySim.get(id); if (round < a.length) { out.push(a[round]); any = true; } }
      if (!any) break;
    }
    return out;
  }

  function perSim(items, keepOrder) {
    const seen = new Set(), out = [];
    for (const it of items) if (!seen.has(it.simId)) { seen.add(it.simId); out.push(keepOrder ? it : it); }
    return out;
  }

  const mockLists = new Map();
  function buildMockList(pool, filter, seed) {
    const ck = filter + "|" + seed;
    if (mockLists.has(ck)) return mockLists.get(ck);
    const parts = filter.split(",").map((x) => x.trim()).filter(Boolean);
    const xe5 = parts.includes("xe5");
    const main = parts.find((p) => p !== "xe5") || "";
    let items = pool.items;
    if (xe5) items = items.filter((it) => it.worksOnXe5 !== false);
    let list, extra = {};
    if (!main) {
      list = interleave(items, seed);
    } else if (main.startsWith("like:")) {
      const id = main.slice(5);
      const base = pool.items.find((it) => it.simId === id);
      const fam = base ? filmFamily(base.filmSim) : null;
      const tags = new Set((base && base.tags) || []);
      // Like the service (review round 3, P2-11): first the sims that share a mood shelf with this one (Winter
      // Slide's neighbours are snow, not palms), then same film and several shared words to fill the grid.
      // "x-e5" and "new" are not moods, so they don't count.
      const shelfMates = new Set();
      for (const [cid, c] of Object.entries(pool.collections || {})) {
        if (cid === "x-e5" || cid === "new" || !c || !Array.isArray(c.ids) || !c.ids.includes(id)) continue;
        c.ids.forEach((x) => { if (x !== id) shelfMates.add(x); });
      }
      const near = items.filter((it) => shelfMates.has(it.simId));
      const shared = (it) => (it.tags || []).filter((t) => tags.has(t)).length;
      const rest = items.filter((it) => it.simId !== id && !shelfMates.has(it.simId)
        && (near.length ? filmFamily(it.filmSim) === fam && shared(it) >= 3 : filmFamily(it.filmSim) === fam || shared(it) >= 3));
      list = interleave(near, seed).concat(interleave(rest, seed));
    } else if (main.startsWith("shelf:")) {
      const c = pool.collections && pool.collections[main.slice(6)];
      const firsts = new Map();
      for (const it of items) if (!firsts.has(it.simId)) firsts.set(it.simId, it);
      list = c ? c.ids.map((id) => firsts.get(id)).filter(Boolean) : [];
    } else if (main.startsWith("sim:")) {
      const f = main.slice(4).toLowerCase();
      list = perSim(items.filter((it) => String(it.filmSim || "").toLowerCase() === f));
    } else if (main.startsWith("q:")) {
      const q = main.slice(2).toLowerCase().trim();
      const terms = q.split(/[^a-z0-9&+.]+/).filter((t) => t.length > 1);
      const scored = [];
      for (const it of perSim(items)) {
        const name = String(it.name || "").toLowerCase(), film = String(it.filmSim || "").toLowerCase();
        const tags = (it.tags || []).map((t) => t.toLowerCase());
        let score = 0; const hints = [];
        if (q && name.includes(q)) { score += 10; hints.push("name"); }
        for (const t of terms) {
          if (name.split(/\s+/).some((w) => w.startsWith(t))) { score += 3; if (!hints.includes("name") && !hints.includes("name:partial")) hints.push("name:partial"); }
          if (film.includes(t)) { score += 2; if (!hints.some((h) => h.startsWith("filmSim:"))) hints.push("filmSim:" + it.filmSim); }
          if (tags.includes(t)) { score += 1; hints.push("word:" + t); }
        }
        if (score > 0) scored.push({ it: Object.assign({}, it, { matchedOn: hints.slice(0, 2) }), score });
      }
      scored.sort((a, b) => b.score - a.score);
      list = scored.map((x) => x.it);
      extra = { closestMatches: false, corrections: [], terms };
      if (!list.length) {
        list = shuffle(perSim(items), rng("q|" + seed)).slice(0, 24).map((it) => Object.assign({}, it, { matchedOn: ["closest:" + q] }));
        extra.closestMatches = true;
      }
    } else {
      list = interleave(items, seed);
    }
    const sims = new Set(list.map((it) => it.simId)).size;
    const res = { list, total: main ? sims : pool.total || sims, extra };
    mockLists.set(ck, res);
    return res;
  }

  async function fetchPage(src, cursor, seed, signal) {
    if (src.kind === "fn") return await src.next(cursor, { seed, signal });
    if (isDemo() || poolOverride) {
      const pool = await mockPool();
      if (signal && signal.aborted) throw new DOMException("aborted", "AbortError");
      const { list, total, extra } = buildMockList(pool, src.filter, seed);
      const off = cursor ? parseInt(cursor, 10) || 0 : 0;
      const items = list.slice(off, off + PAGE);
      const next = off + PAGE < list.length ? String(off + PAGE) : null;
      await new Promise((r) => setTimeout(r, off ? 160 : 60)); // a little latency so skeletons are honest
      return Object.assign({ items, nextCursor: next }, off ? {} : Object.assign({ total }, extra));
    }
    const qs = "/api/feed?cursor=" + encodeURIComponent(cursor || "") + "&seed=" + encodeURIComponent(seed) + "&filter=" + encodeURIComponent(src.filter);
    const api = FL().api;
    if (api && typeof api.get === "function") return await api.get(qs, { signal });
    const r = await fetch(qs, { signal });
    if (!r.ok) throw new Error("feed " + r.status);
    return await r.json();
  }

  /* ---------- instance cache: going back to a feed restores items, order and scroll ---------- */
  const cache = new Map();

  /* ---------- the component ---------- */
  function createFeed(opts) {
    opts = opts || {};
    const onOpen = opts.onOpen;
    let src = parseSource(opts.source, opts.mode);
    let seed = opts.seed != null ? String(opts.seed) : sessionSeed();
    const cacheKey = () => opts.key || src.key;

    const el = document.createElement("section");
    el.className = "fl-feed";
    el.setAttribute("aria-label", opts.label || "Photos");
    // Per-photo grids (the doomscroll) keep tiles quiet on phone; per-sim grids keep the film badge.
    const markMode = () => { el.classList.toggle("fl-feed--sim", src.mode === "sim"); el.classList.toggle("fl-feed--photo", src.mode !== "sim"); };
    markMode();
    const grid = document.createElement("div");
    grid.className = "fl-feed__grid";
    grid.setAttribute("role", "list");
    const foot = document.createElement("div");
    foot.className = "fl-feed__foot";
    const live = document.createElement("p");
    live.className = "fl-feed__sr";
    live.setAttribute("role", "status");
    live.setAttribute("aria-live", "polite");
    el.append(grid, foot, live);

    // data
    let items = [], seen = new Set(), cursor = null, done = false, loading = false, failed = false, total = null;
    let ctrl = null, gen = 0, pendingTimer = 0, replacing = false;
    let pages = 0, mergedCursor = null, liveTimer = 0, liveOn = false; // search re-ask while livePending (API.md "Speed")
    // layout
    let cols = 0, colW = 0, gap = 12, width = 0, thumbW = 480;
    let pos = [];           // [{x,y,w,h,col}]
    let colH = [];          // column heights
    let colItems = [];      // per column: indices, increasing y
    let skel = [];          // skeleton rects
    let height = 0;
    // DOM
    const rendered = new Map(); // index -> tile
    const free = [];
    const skelEls = [];
    let scroller = null, raf = 0, visibleBefore = false, destroyed = false;
    let activeIndex = 0;   // roving tabindex
    let restore = null;    // { top, index } recorded when a tile opens
    let unsub = [];

    /* ----- layout ----- */
    function measure() {
      const w = el.clientWidth;
      if (!w) return false;
      const phone = window.innerWidth < PHONE_BELOW;
      const g = phone ? 8 : 12;
      const min = phone ? MIN_COL_PHONE : MIN_COL;
      const c = phone ? 2 : Math.max(1, Math.floor((w + g) / (min + g)));
      if (w === width && c === cols && g === gap) return false;
      width = w; gap = g; cols = c;
      colW = (w - g * (c - 1)) / c;
      thumbW = thumbWidth(colW);
      el.classList.toggle("fl-feed--phone", phone);
      return true;
    }
    function tileHeight(it) {
      const r = it.w && it.h ? it.h / it.w : 2 / 3;
      return Math.round(colW * Math.min(Math.max(r, 0.4), 2.2));
    }
    function shortestCol() { let m = 0; for (let i = 1; i < cols; i++) if (colH[i] < colH[m] - 0.5) m = i; return m; }
    function place(from) {
      for (let i = from; i < items.length; i++) {
        const c = shortestCol();
        const h = tileHeight(items[i]);
        pos[i] = { x: Math.round(c * (colW + gap)), y: colH[c], w: Math.round(colW), h, col: c };
        colItems[c].push(i);
        colH[c] += h + gap;
      }
      layoutSkeletons();
    }
    function relayout() {
      pos = []; colH = new Array(cols).fill(0); colItems = Array.from({ length: cols }, () => []);
      place(0);
      for (const [i, t] of rendered) positionTile(t, i);
    }
    function layoutSkeletons() {
      const h0 = colH.slice();
      skel = [];
      if (loading) {
        const n = 8;
        for (let k = 0; k < n; k++) {
          let c = 0; for (let i = 1; i < cols; i++) if (h0[i] < h0[c]) c = i;
          const h = Math.round(colW * SKELETON_RATIOS[k % SKELETON_RATIOS.length]);
          skel.push({ x: Math.round(c * (colW + gap)), y: h0[c], w: Math.round(colW), h });
          h0[c] += h + gap;
        }
      }
      const maxItems = Math.max(0, ...colH) - (items.length ? gap : 0);
      const maxSkel = Math.max(0, ...h0) - (skel.length ? gap : 0);
      height = Math.max(maxItems, maxSkel, 0);
      grid.style.height = height + "px";
      renderSkeletons();
    }
    function renderSkeletons() {
      while (skelEls.length < skel.length) {
        const s = document.createElement("div");
        s.className = "fl-feed__skel";
        s.setAttribute("aria-hidden", "true");
        skelEls.push(s);
      }
      skelEls.forEach((s, k) => {
        const r = skel[k];
        if (!r) { if (s.parentNode) s.remove(); return; }
        s.style.cssText = "width:" + r.w + "px;height:" + r.h + "px;transform:translate3d(" + r.x + "px," + r.y + "px,0)";
        if (!s.parentNode) grid.appendChild(s);
      });
    }

    /* ----- tiles ----- */
    function makeTile() {
      const t = document.createElement("div");
      t.className = "fl-tile";
      t.setAttribute("role", "listitem");
      const a = document.createElement("a");
      a.className = "fl-tile__link";
      a.draggable = false;
      const tiny = document.createElement("img");
      tiny.className = "fl-tile__tiny"; tiny.alt = ""; tiny.decoding = "async"; tiny.draggable = false;
      tiny.setAttribute("aria-hidden", "true");
      const img = document.createElement("img");
      img.className = "fl-tile__img"; img.alt = ""; img.decoding = "async"; img.loading = "lazy"; img.draggable = false;
      const scrim = document.createElement("div");
      scrim.className = "fl-tile__scrim";
      const meta = document.createElement("div");
      meta.className = "fl-tile__meta";
      const tab = filmBadge(null); // placeholder; fillTile swaps in the film badge
      const name = document.createElement("span");
      name.className = "fl-tile__name";
      const hint = document.createElement("span");
      hint.className = "fl-tile__hint";
      const nameRow = document.createElement("span");
      nameRow.className = "fl-tile__namerow";
      nameRow.append(tab, name);
      meta.append(nameRow, hint);
      scrim.append(meta);
      a.append(tiny, img, scrim);
      const actions = document.createElement("div");
      actions.className = "fl-tile__actions";
      const add = document.createElement("button");
      add.type = "button"; add.className = "fl-round fl-round--add"; add.tabIndex = -1; add.dataset.act = "add";
      add.setAttribute("aria-label", "Add to Camera"); add.title = "Add to Camera (A)";
      add.appendChild(svgNode("plus"));
      // The heart is the one "keep" action (review P1-3). Shown once a keep store is there (checked on every
      // paint, so a store that registers late still shows it). On touch it is the tile's only button.
      const fav = document.createElement("button");
      fav.type = "button"; fav.className = "fl-round fl-round--fav fl-heart"; fav.tabIndex = -1; fav.dataset.act = "fav";
      fav.hidden = true;
      actions.append(fav, add);
      const badge = document.createElement("span");
      badge.className = "fl-tile__saved";
      badge.setAttribute("aria-hidden", "true");
      badge.appendChild(svgNode("heartMark"));
      t.append(a, actions, badge);
      t._p = { a, tiny, img, tab, name, hint, add, fav, badge, nophoto: null };
      img.addEventListener("load", () => { if (img.dataset.k === t.dataset.k) { t.classList.add("is-loaded"); tiny.removeAttribute("src"); } });
      img.addEventListener("error", () => { if (img.dataset.k === t.dataset.k && img.getAttribute("src")) showNoPhoto(t); });
      tiny.addEventListener("load", () => { if (tiny.dataset.k === t.dataset.k && !t.classList.contains("is-loaded")) t.classList.add("has-tiny"); });
      return t;
    }
    function showNoPhoto(t) {
      const p = t._p, it = items[+t.dataset.i];
      if (!it) return;
      t.classList.add("is-nophoto");
      p.img.removeAttribute("src"); p.tiny.removeAttribute("src");
      if (!p.nophoto) {
        const np = document.createElement("span");
        np.className = "fl-tile__nophoto";
        np.setAttribute("aria-hidden", "true");
        const code = document.createElement("span"); code.className = "fl-tile__npcode";
        const nm = document.createElement("span"); nm.className = "fl-tile__npname";
        np.append(code, nm);
        p.a.insertBefore(np, p.scrim || p.a.lastChild);
        p.nophoto = np;
      }
      const st = stockOf(it.filmSim);
      p.nophoto.style.setProperty("--np-main", st.main);
      p.nophoto.style.setProperty("--np-band", st.band);
      p.nophoto.style.color = st.ink;
      p.nophoto.firstChild.textContent = filmLabel(it.filmSim);
      p.nophoto.lastChild.textContent = it.name || "";
    }
    function positionTile(t, i) {
      const r = pos[i];
      t.style.width = r.w + "px";
      t.style.height = r.h + "px";
      t.style.transform = "translate3d(" + r.x + "px," + r.y + "px,0)";
      t._p.img.width = r.w; t._p.img.height = r.h;
    }
    /* ----- the heart: FujiLit.favorites (owned by views/favorites.js), the one "keep" action ----- */
    const favPending = new Map(); // simId -> wanted state while a toggle is in flight
    function favApi() { const f = FL().favorites; return f && typeof f.has === "function" && (typeof f.toggle === "function" || typeof f.add === "function") ? f : null; }
    function favHas(it) {
      if (!it) return false;
      if (favPending.has(it.simId)) return favPending.get(it.simId);
      const fv = favApi(); if (!fv) return false;
      try { return !!(fv.has(it.simId) || (it.url && fv.has(it.url))); } catch (_) { return false; }
    }
    function paintFav(t, it) {
      const b = t._p.fav; if (!b) return;
      const fv = favApi();
      b.hidden = !fv;
      const on = !!fv && favHas(it);
      t.classList.toggle("is-saved", on);
      if (!fv) return;
      if (b.getAttribute("aria-pressed") === (on ? "true" : "false") && b.firstChild) return;
      b.replaceChildren(svgNode(on ? "hearted" : "heart"));
      b.setAttribute("aria-pressed", on ? "true" : "false");
      b.setAttribute("aria-label", on ? "Remove from Favorites" : "Add to Favorites");
      b.title = on ? "Remove from Favorites (F)" : "Add to Favorites (F)";
    }
    /* A known body with no USB slots (X-T3 and older) can't take sims: the "+" goes, the heart stays (review P1-1). */
    function takesLoads() { const f = FL().takesLoads; try { return typeof f !== "function" || f() !== false; } catch (_) { return true; } }
    function paintAdd(t) { const b = t._p.add; if (b) b.hidden = !takesLoads(); }
    const paintSaved = (t, it) => { paintFav(t, it); paintAdd(t); };
    function repaintFavs() { for (const [i, t] of rendered) paintSaved(t, items[i]); }
    async function toggleFav(i) {
      const it = items[i]; if (!it) return;
      const fv = favApi();
      if (!fv) { toast("Favorites aren't available right now."); return; }
      if (favPending.has(it.simId)) return;
      const was = favHas(it), sim = simLike(it);
      favPending.set(it.simId, !was);
      const t0 = tileFor(i);
      if (t0) { paintFav(t0, it); if (!was) { t0._p.fav.classList.remove("is-pop"); void t0._p.fav.offsetWidth; t0._p.fav.classList.add("is-pop"); } }
      try {
        if (was) {
          // remove() shows "Removed from Favorites" with Undo itself
          if (typeof fv.remove === "function") await fv.remove(fv.has(it.simId) ? it.simId : (it.url || sim));
          else await fv.toggle(sim);
        } else if (typeof fv.add === "function") {
          await fv.add(sim, { quiet: true });
          toast("Added to Favorites", { action: "Undo", onAction: () => { try { const r = fv.remove ? fv.remove(it.simId, { quiet: true }) : fv.toggle(sim); if (r && r.then) r.then(null, () => {}); } catch (_) { /* ignore */ } } });
        } else {
          await fv.toggle(sim);
        }
      } catch (_) { /* the store reports its own failure */ }
      finally {
        favPending.delete(it.simId);
        repaintFavs();
      }
    }
    // The name is already printed on the tile, so a name match needs no reason line (review P2-1).
    const NAME_HIT = (m) => m === "name" || m === "name:partial";
    const HINTS = (m) => {
      if (!m || NAME_HIT(m)) return null;
      let x;
      if ((x = /^word:(.+)$/.exec(m))) return "Mentions “" + x[1] + "”";
      if ((x = /^caption:(.+)$/.exec(m))) return "Photo caption mentions “" + x[1] + "”";
      if ((x = /^filmSim:(.+)$/.exec(m))) return x[1] + " look";
      if ((x = /^synonym:(.+)$/.exec(m))) return "Related to “" + x[1] + "”";
      if ((x = /^fuzzy:(.+)→(.+)$/.exec(m)) || (x = /^fuzzy:(.+)->(.+)$/.exec(m))) return "Read “" + x[1] + "” as “" + x[2] + "”";
      if (/^closest:/.test(m)) return "Closest match";
      if ((x = /^setting:(.+)$/.exec(m))) return "Uses " + x[1];
      return null;
    };
    function fillTile(t, i) {
      const it = items[i], p = t._p, k = itemKey(it);
      t.dataset.i = i;
      positionTile(t, i);
      p.a.tabIndex = i === activeIndex ? 0 : -1;
      if (t.dataset.k === k) { paintSaved(t, it); return; }
      t.dataset.k = k; p.img.dataset.k = k; p.tiny.dataset.k = k;
      t.classList.remove("is-loaded", "has-tiny", "is-nophoto");
      t.style.backgroundColor = it.color || "";
      p.a.href = "#/sim/" + encodeURIComponent(it.simId);
      p.a.setAttribute("aria-label", it.name || "Sim");
      p.name.textContent = it.name || "";
      const badge = filmBadge(it.filmSim);
      p.tab.replaceWith(badge);
      p.tab = badge;
      // One hint, so the reason never truncates mid-list (review P2-6).
      // Search results carry a short name-only scrim, plus one reason only when the match isn't the name.
      const mo = Array.isArray(it.matchedOn) ? it.matchedOn : null;
      const hints = mo && !mo.some(NAME_HIT) ? mo.map(HINTS).filter(Boolean).slice(0, 1) : [];
      p.hint.textContent = hints.join(", ");
      t.classList.toggle("has-hint", hints.length > 0);
      t.classList.toggle("is-matched", !!(mo && mo.length));
      paintSaved(t, it);
      const full = imgUrl(it, thumbW);
      if (!full) { showNoPhoto(t); return; }
      if (p.nophoto) p.nophoto.style.color = "";
      // Don't request yet: update() starts the photos in view first, then the next screen. Asking for every
      // recycled tile at once (two screens either side, a tiny copy and a thumb each) queued ~90 requests
      // behind the 6 the browser and the proxy run at a time, so the tiles on screen waited for the ones off it.
      p.img.removeAttribute("src"); p.tiny.removeAttribute("src");
      const tinyUrl = imgUrl(it, 32);
      p.want = { full, tiny: tinyUrl && tinyUrl !== full ? tinyUrl : null };
    }
    function startPhoto(t, now) {
      const p = t._p, w = p.want;
      if (!w) return;
      p.want = null;
      try { p.img.fetchPriority = now ? "high" : "low"; } catch (_) { /* older engines */ }
      p.img.loading = "eager";
      p.img.src = w.full;
      if (p.img.complete && p.img.naturalWidth) { t.classList.add("is-loaded"); return; }
      // The blurred 32px copy only helps where the eye is; off-screen tiles skip it.
      if (w.tiny && now) p.tiny.src = w.tiny;
    }

    /* ----- virtualised render ----- */
    function visibleNow() { return el.isConnected && el.getClientRects().length > 0 && el.clientWidth > 0; }
    function findScroller() {
      let n = el.parentElement;
      while (n && n !== document.body && n !== document.documentElement) {
        const oy = getComputedStyle(n).overflowY;
        if ((oy === "auto" || oy === "scroll" || oy === "overlay") && n.scrollHeight > n.clientHeight + 1) return n;
        if (oy === "auto" || oy === "scroll" || oy === "overlay") return n;
        n = n.parentElement;
      }
      return window;
    }
    function bindScroller() {
      const s = findScroller();
      if (s === scroller) return;
      if (scroller) scroller.removeEventListener("scroll", schedule);
      scroller = s;
      scroller.addEventListener("scroll", schedule, { passive: true });
    }
    function viewport() {
      // feed-relative top and bottom of the visible area
      const r = el.getBoundingClientRect();
      let top = 0, bottom = window.innerHeight;
      if (scroller && scroller !== window) { const sr = scroller.getBoundingClientRect(); top = Math.max(0, sr.top); bottom = Math.min(window.innerHeight, sr.bottom); }
      return { top: top - r.top, bottom: bottom - r.top, vh: Math.max(1, bottom - top) };
    }
    function scrollTop() { return scroller === window ? window.scrollY : scroller ? scroller.scrollTop : 0; }
    function setScrollTop(v, smooth) {
      const behavior = smooth && !reducedMotion() ? "smooth" : "auto";
      if (scroller === window) window.scrollTo({ top: v, behavior }); else if (scroller) scroller.scrollTo({ top: v, behavior });
    }
    function schedule() { if (!raf && !destroyed) raf = requestAnimationFrame(update); }
    function firstInCol(c, y) {
      const a = colItems[c]; let lo = 0, hi = a.length;
      while (lo < hi) { const m = (lo + hi) >> 1; const p = pos[a[m]]; if (p.y + p.h < y) lo = m + 1; else hi = m; }
      return lo;
    }
    function update() {
      raf = 0;
      if (destroyed) return;
      const vis = visibleNow();
      if (!vis) { visibleBefore = false; return; }
      if (!visibleBefore) { visibleBefore = true; bindScroller(); if (measure()) relayout(); onShown(); }
      const v = viewport();
      const lo = v.top - KEEP_SCREENS * v.vh, hi = v.bottom + KEEP_SCREENS * v.vh;
      const want = new Set();
      for (let c = 0; c < cols; c++) {
        const a = colItems[c];
        for (let k = firstInCol(c, lo); k < a.length; k++) { const i = a[k]; if (pos[i].y > hi) break; want.add(i); }
      }
      if (want.size === 0 && items.length && v.bottom > 0 && v.top < height) { /* nothing in range: fine */ }
      for (const [i, t] of rendered) if (!want.has(i)) {
        if (t.contains(document.activeElement)) continue; // keep the focused tile alive
        rendered.delete(i); t.classList.add("is-parked"); free.push(t);
      }
      for (const i of want) {
        if (rendered.has(i)) continue;
        let t = free.pop();
        if (!t) { t = makeTile(); grid.appendChild(t); }
        t.classList.remove("is-parked");
        fillTile(t, i);
        rendered.set(i, t);
      }
      // Photos: what is on screen now (high priority), then up to one screen ahead (low).
      const ahead = [];
      for (const [i, t] of rendered) {
        if (!t._p.want) continue;
        const r = pos[i];
        if (r.y + r.h > v.top && r.y < v.bottom) startPhoto(t, true);
        else if (r.y + r.h > v.top - 0.5 * v.vh && r.y < v.bottom + v.vh) ahead.push(t);
      }
      ahead.forEach((t) => startPhoto(t, false));
      if (!loading && !done && !failed && height - v.bottom < PREFETCH_SCREENS * v.vh) loadMore();
    }

    /* ----- data ----- */
    function accept(list) {
      const out = [];
      for (const it of list || []) {
        if (!it || !it.simId) continue;
        const k = src.mode === "sim" ? "s|" + it.simId : itemKey(it);
        if (seen.has(k)) continue;
        seen.add(k); out.push(it);
      }
      return out;
    }
    function setPending(on) { el.classList.toggle("is-pending", on); }

    /* ----- live re-ask: a q: answer with livePending: true is the catalog part only. Ask for page one again every
       ~1.5 s (at most 6 times) and append what's new, so tiles already on screen and the scroll position stay put. */
    const LIVE_EVERY = 1500, LIVE_TRIES = 6;
    function setLive(on) {
      if (on === liveOn) return;
      liveOn = on;
      if (typeof opts.onLive === "function") try { opts.onLive(on); } catch (_) { /* caller's problem */ }
    }
    function stopLivePoll() { clearTimeout(liveTimer); liveTimer = 0; setLive(false); }
    function startLivePoll(res, myGen) {
      clearTimeout(liveTimer); liveTimer = 0; mergedCursor = null;
      if (!res || res.livePending !== true) { setLive(false); return; }
      setLive(true);
      let tries = 0;
      const tick = async () => {
        liveTimer = 0;
        if (myGen !== gen || destroyed) return;
        tries++;
        let r = null;
        try { r = await fetchPage(src, null, seed, new AbortController().signal); } catch (_) { r = null; }
        if (myGen !== gen || destroyed) return;
        if (r) mergeLive(r);
        if (r && r.livePending === true && tries < LIVE_TRIES) liveTimer = setTimeout(tick, LIVE_EVERY);
        else if (!r && tries < LIVE_TRIES) liveTimer = setTimeout(tick, LIVE_EVERY);
        else setLive(false);
      };
      liveTimer = setTimeout(tick, LIVE_EVERY);
    }
    function mergeLive(r) {
      const fresh = accept(r.items || []);
      if (r.total != null) total = Math.max(total || 0, r.total);
      // Only page one shown so far: continue on the merged list. Further along: finish the old list first.
      const next = r.nextCursor == null ? null : r.nextCursor;
      if (!loading && pages <= 1) { cursor = next; done = cursor == null; }
      else mergedCursor = next;
      if (done && mergedCursor != null && !loading) { cursor = mergedCursor; mergedCursor = null; done = false; }
      if (!fresh.length) { saveCache(); renderFoot(); schedule(); return; }
      const from = items.length;
      items.push(...fresh);
      if (cols) place(from);
      el.classList.remove("is-empty");
      live.textContent = fresh.length + " newer sim" + (fresh.length === 1 ? "" : "s") + " from Fuji X Weekly added at the end.";
      saveCache();
      renderFoot();
      schedule();
    }
    async function loadMore() {
      if (loading || done || destroyed) return;
      loading = true; failed = false;
      const myGen = gen;
      ctrl = new AbortController();
      if (cols) layoutSkeletons();
      renderFoot();
      try {
        let res = await fetchPage(src, cursor, seed, ctrl.signal);
        if (myGen !== gen) return;
        res = res || {};
        // a backend or mock that returns the whole pool in one response is paged locally
        let list = res.items || [];
        if (src.kind === "api" && list.length > PAGE && res.nextCursor == null && !cursor) {
          poolOverride = true;
          mockPoolPromise = Promise.resolve({ items: list, total: res.total, collections: res.collections });
          loading = false;
          return void loadMore();
        }
        if (replacing) {
          replacing = false;
          clearTimeout(pendingTimer);
          items = []; seen = new Set(); activeIndex = 0;
          for (const [, t] of rendered) { t.classList.add("is-parked"); t.dataset.k = ""; free.push(t); }
          rendered.clear();
          if (cols) relayout();
        }
        const firstPage = !cursor;
        if (firstPage) { pages = 0; if (res.total != null) total = res.total; if (typeof opts.onPage === "function") try { opts.onPage(res, { first: true }); } catch (_) { /* caller's problem */ } }
        pages++;
        if (firstPage) startLivePoll(res, myGen);
        const fresh = accept(list);
        const from = items.length;
        items.push(...fresh);
        cursor = res.nextCursor == null ? null : res.nextCursor;
        done = cursor == null;
        // The catalog-only list ran out but a merged (catalog + live) list arrived meanwhile: carry on with that one.
        if (done && mergedCursor != null) { cursor = mergedCursor; mergedCursor = null; done = false; }
        loading = false;
        setPending(false);
        if (cols) place(from);
        if (from === 0 && fresh.length === 0) el.classList.add("is-empty"); else el.classList.remove("is-empty");
        live.textContent = done ? endText() : "";
        saveCache();
        renderFoot();
        schedule();
      } catch (e) {
        if (myGen !== gen) return;
        loading = false;
        setPending(false);
        if (e && e.name === "AbortError") return;
        failed = true;
        if (cols) layoutSkeletons();
        renderFoot();
      }
    }

    function endText() {
      if (typeof opts.endText === "function") return opts.endText({ total, count: items.length });
      if (typeof opts.endText === "string") return opts.endText;
      // at the end every item is in memory, so count what was actually shown; `total` covers a partial list
      const shown = new Set(items.map((x) => x.simId)).size;
      const n = done || total == null ? shown : total;
      if (src.isCatalog) return "That's the whole catalog: " + n + " sim" + (n === 1 ? "" : "s") + ".";
      return "That's all " + n + " sim" + (n === 1 ? "" : "s") + ".";
    }
    function button(label, cls, fn) { const b = document.createElement("button"); b.type = "button"; b.className = "btn " + (cls || ""); b.textContent = label; b.addEventListener("click", fn); return b; }
    function renderFoot() {
      foot.replaceChildren();
      foot.className = "fl-feed__foot";
      if (failed) {
        foot.classList.add("is-error");
        const p = document.createElement("p"); p.textContent = "Couldn't load more.";
        foot.append(p, button("Try again", "btn-plain", () => { failed = false; loadMore(); }));
      } else if (done && items.length) {
        foot.classList.add("is-end");
        const p = document.createElement("p"); p.textContent = endText();
        const row = document.createElement("div"); row.className = "fl-feed__endrow";
        row.append(button("Back to top", "", () => api.scrollToTop(true)));
        if (src.kind === "api" && src.mode === "photo") row.append(button("Shuffle", "", () => api.shuffle()));
        foot.append(p, row);
      } else if (done && !items.length && opts.emptyText) {
        foot.classList.add("is-end");
        const p = document.createElement("p"); p.textContent = opts.emptyText; foot.append(p);
      }
    }

    function resetData() {
      gen++;
      stopLivePoll(); pages = 0; mergedCursor = null;
      if (ctrl) try { ctrl.abort(); } catch (_) { /* ignore */ }
      items = []; seen = new Set(); cursor = null; done = false; loading = false; failed = false; total = null;
      activeIndex = 0; restore = null;
      for (const [, t] of rendered) { t.classList.add("is-parked"); t.dataset.k = ""; free.push(t); }
      rendered.clear();
      if (cols) relayout(); else grid.style.height = "0px";
    }

    function saveCache() {
      const k = cacheKey(); if (!k) return;
      cache.set(k, { items, seen, cursor, done, total, seed, srcKey: src.key, top: null });
    }
    function loadCache() {
      const k = cacheKey(); const c = k && cache.get(k);
      if (!c || c.srcKey !== src.key || (opts.seed != null && String(opts.seed) !== c.seed)) return false;
      items = c.items.slice(); seen = new Set(c.seen); cursor = c.cursor; done = c.done; total = c.total; seed = c.seed;
      restore = c.top != null ? { top: c.top, index: c.index || 0 } : null;
      return true;
    }

    /* ----- open, add, save ----- */
    function simLike(it) {
      return { id: it.simId, simId: it.simId, name: it.name, filmSim: it.filmSim, look: it.look, image: it.photo, photo: it.photo, thumb: it.thumb, color: it.color, w: it.w, h: it.h, url: it.url, sourceUrl: it.url, worksOnXe5: it.worksOnXe5 };
    }
    function toast(msg, action) { const f = FL().toast; if (typeof f === "function") try { f(msg, action); } catch (_) { /* ignore */ } }
    function tileFor(i) { return rendered.get(i) || null; }

    function open(i) {
      const it = items[i]; if (!it) return;
      const t = tileFor(i);
      const img = t && t._p.img;
      const rect = t ? t.getBoundingClientRect() : null;
      restore = { top: scrollTop(), index: i };
      const c = cache.get(cacheKey()); if (c) { c.top = restore.top; c.index = i; }
      activeIndex = i;
      const handoff = {
        simId: it.simId, item: it, sim: simLike(it),
        rect: rect && { x: rect.left, y: rect.top, width: rect.width, height: rect.height },
        src: img && img.currentSrc ? img.currentSrc : null, color: it.color || null,
        viewTransitionName: "sim-hero",
      };
      const F = FL();
      F.feedHandoff = handoff;
      if (typeof F.emit === "function") try { F.emit("feed:open", handoff); } catch (_) { /* ignore */ }
      const nav = () => {
        if (typeof onOpen === "function") return onOpen(it, handoff);
        if (F.route && typeof F.route.go === "function") return F.route.go("#/sim/" + encodeURIComponent(it.simId));
        location.hash = "#/sim/" + encodeURIComponent(it.simId);
      };
      if (!t || reducedMotion()) return void nav();
      if (typeof document.startViewTransition === "function") {
        const target = t.classList.contains("is-loaded") ? img : t;
        target.style.viewTransitionName = "sim-hero";
        let vt, went = false;
        const go = () => { if (went) return; went = true; target.style.viewTransitionName = ""; return nav(); };
        try { vt = document.startViewTransition(go); } catch (_) { return void go(); }
        // never let a stalled transition (hidden window, busy frame) hold up navigation
        setTimeout(() => { if (!went) { try { vt.skipTransition(); } catch (_) { /* ignore */ } go(); } }, 400);
        if (vt && vt.finished) vt.finished.catch(() => {}).then(() => { target.style.viewTransitionName = ""; });
        return;
      }
      zoomFallback(t, rect, img, it);
      nav();
    }
    function zoomFallback(t, rect, img, it) {
      const host = scroller && scroller !== window ? scroller.getBoundingClientRect() : { left: 0, top: 0, width: innerWidth, height: innerHeight };
      const ghost = document.createElement("div");
      ghost.className = "fl-zoom-ghost";
      ghost.style.cssText = "left:" + rect.left + "px;top:" + rect.top + "px;width:" + rect.width + "px;height:" + rect.height + "px;background-color:" + (it.color || "#222");
      if (img && img.currentSrc && t.classList.contains("is-loaded")) { const g = document.createElement("img"); g.src = img.currentSrc; g.alt = ""; ghost.appendChild(g); }
      document.body.appendChild(ghost);
      const sx = host.width / rect.width, sy = host.height / rect.height;
      const dx = host.left - rect.left, dy = host.top - rect.top;
      const a = ghost.animate([
        { transform: "translate(0,0) scale(1,1)", opacity: 1 },
        { transform: "translate(" + dx + "px," + dy + "px) scale(" + sx + "," + sy + ")", opacity: 1, offset: 0.8 },
        { transform: "translate(" + dx + "px," + dy + "px) scale(" + sx + "," + sy + ")", opacity: 0 },
      ], { duration: 340, easing: SPRING });
      a.onfinish = a.oncancel = () => ghost.remove();
      setTimeout(() => ghost.remove(), 800);
    }

    function findBagButton() {
      return document.querySelector("[data-bag-button], #bag-button, .bag-button, .titlebar-bag, .tb-bag, [data-action='open-bag'], button[aria-label^='Camera bag'], button[aria-label^='Bag']");
    }
    function flyToBag(t, it) {
      if (reducedMotion() || !t) return;
      const target = findBagButton();
      if (!target) return;
      const from = t.getBoundingClientRect(), to = target.getBoundingClientRect();
      if (!to.width) return;
      const size = 24;
      const fly = document.createElement("div");
      fly.className = "fl-fly";
      fly.style.backgroundColor = it.color || "#333";
      const img = t._p.img;
      if (img.currentSrc && t.classList.contains("is-loaded")) { const g = document.createElement("img"); g.src = img.currentSrc; g.alt = ""; fly.appendChild(g); }
      const x0 = from.left + from.width / 2 - size / 2, y0 = from.top + from.height / 2 - size / 2;
      const x1 = to.left + to.width / 2 - size / 2, y1 = to.top + to.height / 2 - size / 2;
      fly.style.left = x0 + "px"; fly.style.top = y0 + "px";
      document.body.appendChild(fly);
      const dx = x1 - x0, dy = y1 - y0;
      const lift = Math.min(160, Math.max(60, Math.abs(dx) * 0.25));
      const frames = [];
      for (let k = 0; k <= 10; k++) {
        const s = k / 10;
        const x = dx * s, y = dy * s - Math.sin(Math.PI * s) * lift;
        frames.push({ transform: "translate(" + x + "px," + y + "px) scale(" + (1 - 0.35 * s) + ")", opacity: s > 0.9 ? 1 - (s - 0.9) * 10 : 1, offset: s });
      }
      const a = fly.animate(frames, { duration: 420, easing: SPRING });
      a.onfinish = a.oncancel = () => fly.remove();
      setTimeout(() => fly.remove(), 900);
    }
    function addToBag(i) {
      const it = items[i]; if (!it) return;
      if (!takesLoads()) {
        const c = typeof FL().canLoad === "function" ? FL().canLoad() : null;
        toast((c && c.reason) || "This camera can't load sims over USB. Open the sim to set it by hand.");
        return;
      }
      const bag = FL().bag;
      if (!bag || typeof bag.add !== "function") { toast("Camera bag isn't ready yet."); return; }
      let res;
      try { res = bag.add(simLike(it)); } catch (e) { toast(friendly(e, "add that sim to the Camera bag", "Couldn't add that sim to the Camera bag. Try again.")); return; }
      const finish = (r) => {
        if (r === false || (r && r.ok === false)) return; // the bag explains itself (full, missing settings)
        flyToBag(tileFor(i), it);
        toast("Added to Camera bag");
      };
      if (res && typeof res.then === "function") res.then(finish, () => {}); else finish(res);
    }
    // "Save" is folded into the heart (review P1-3); S stays as a shortcut for it.
    const toggleSave = (i) => toggleFav(i);

    /* ----- keyboard ----- */
    function focusIndex(i, opt) {
      if (i < 0 || i >= items.length) return;
      const prev = rendered.get(activeIndex); if (prev) prev._p.a.tabIndex = -1;
      activeIndex = i;
      const r = pos[i];
      if (r) {
        const v = viewport();
        if (r.y < v.top + 8) setScrollTop(scrollTop() + (r.y - v.top) - 16);
        else if (r.y + r.h > v.bottom - 8) setScrollTop(scrollTop() + (r.y + r.h - v.bottom) + 16);
      }
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
      update();
      const t = rendered.get(i);
      if (t) { t._p.a.tabIndex = 0; t._p.a.focus({ preventScroll: !(opt && opt.scroll) }); }
    }
    function neighbour(i, key) {
      const p = pos[i]; if (!p) return i;
      const a = colItems[p.col], k = a.indexOf(i);
      if (key === "ArrowDown") return k + 1 < a.length ? a[k + 1] : i;
      if (key === "ArrowUp") return k > 0 ? a[k - 1] : i;
      const c = p.col + (key === "ArrowRight" ? 1 : -1);
      if (c < 0 || c >= cols) return key === "ArrowRight" ? Math.min(i + 1, items.length - 1) : Math.max(i - 1, 0);
      const mid = p.y + p.h / 2, b = colItems[c];
      if (!b.length) return i;
      let best = b[0], bd = Infinity;
      for (let m = firstInCol(c, p.y - 600); m < b.length; m++) {
        const q = pos[b[m]]; const d = Math.abs(q.y + q.h / 2 - mid);
        if (d < bd) { bd = d; best = b[m]; }
        if (q.y > mid + 600) break;
      }
      return best;
    }
    function tileIndexFromEvent(e) { const t = e.target.closest && e.target.closest(".fl-tile"); return t && grid.contains(t) ? +t.dataset.i : -1; }

    grid.addEventListener("click", (e) => {
      const i = tileIndexFromEvent(e); if (i < 0) return;
      const btn = e.target.closest("button[data-act]");
      if (btn) {
        e.preventDefault(); e.stopPropagation();
        if (btn.dataset.act === "add") addToBag(i); else if (btn.dataset.act === "fav") toggleFav(i); else toggleSave(i);
        return;
      }
      if (e.target.closest(".fl-tile__link")) {
        if (e.ctrlKey || e.metaKey || e.shiftKey || e.button === 1) { e.preventDefault(); return; }
        e.preventDefault(); open(i);
      }
    });
    grid.addEventListener("keydown", (e) => {
      const i = tileIndexFromEvent(e); if (i < 0) return;
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key.startsWith("Arrow")) { e.preventDefault(); focusIndex(neighbour(i, e.key)); return; }
      if (e.key === "Home") { e.preventDefault(); focusIndex(0); return; }
      if (e.key === "End") { e.preventDefault(); focusIndex(items.length - 1); return; }
      const k = e.key.toLowerCase();
      if (k === "a") { e.preventDefault(); e.stopPropagation(); addToBag(i); }
      else if ((k === "f" || k === "s") && favApi()) { e.preventDefault(); e.stopPropagation(); toggleFav(i); }
      else if (k === "o") { const it = items[i]; if (it && it.url) { e.preventDefault(); e.stopPropagation(); window.open(it.url, "_blank", "noopener"); } }
    });
    grid.addEventListener("focusin", (e) => {
      const i = tileIndexFromEvent(e); if (i < 0 || i === activeIndex) return;
      const prev = rendered.get(activeIndex); if (prev) prev._p.a.tabIndex = -1;
      activeIndex = i; const t = rendered.get(i); if (t) t._p.a.tabIndex = 0;
    });
    function emitMenu(i, x, y) {
      const it = items[i]; if (!it) return false;
      const detail = { item: it, sim: simLike(it), x, y, add: () => addToBag(i), save: () => toggleSave(i), open: () => open(i) };
      // Favorites: consumers add `detail.favoriteItem` to their menu (or build their own from favorite/favorited/favoriteLabel).
      if (favApi()) {
        const on = favHas(it);
        detail.favorited = on;
        detail.favoriteLabel = on ? "Remove from Favorites" : "Add to Favorites";
        detail.favorite = () => toggleFav(i);
        detail.favoriteItem = { label: detail.favoriteLabel, kbd: "F", run: detail.favorite };
        detail.extraItems = [detail.favoriteItem];
      }
      if (typeof opts.onContextMenu === "function") { opts.onContextMenu(detail); return true; }
      const F = FL();
      if (typeof F.emit === "function") { try { F.emit("feed:contextmenu", detail); } catch (_) { /* ignore */ } return true; }
      return false;
    }
    grid.addEventListener("contextmenu", (e) => { const i = tileIndexFromEvent(e); if (i < 0) return; if (emitMenu(i, e.clientX, e.clientY)) e.preventDefault(); });
    let pressTimer = 0;
    grid.addEventListener("touchstart", (e) => {
      const i = tileIndexFromEvent(e); if (i < 0) return;
      const tp = e.touches[0];
      clearTimeout(pressTimer);
      pressTimer = setTimeout(() => emitMenu(i, tp.clientX, tp.clientY), 520);
    }, { passive: true });
    ["touchend", "touchmove", "touchcancel"].forEach((n) => grid.addEventListener(n, () => clearTimeout(pressTimer), { passive: true }));

    /* ----- visibility, resize, route ----- */
    function onShown() {
      if (!restore) return;
      const r = restore; restore = null;
      if (Math.abs(scrollTop() - r.top) > 2) setScrollTop(r.top);
      requestAnimationFrame(() => {
        if (destroyed) return;
        update();
        const t = rendered.get(r.index);
        if (t) { activeIndex = r.index; t._p.a.tabIndex = 0; t._p.a.focus({ preventScroll: true }); }
      });
    }
    function onResize() {
      if (!visibleNow()) { visibleBefore = false; return; }
      if (!scroller) bindScroller();
      // keep the first visible tile at the same offset when the columns change
      let anchor = null;
      if (items.length && cols && visibleBefore) {
        const v = viewport();
        for (const [i] of rendered) { const p = pos[i]; if (p && p.y + p.h > v.top && (!anchor || p.y < pos[anchor.i].y)) anchor = { i, off: p.y - v.top }; }
      }
      if (measure()) {
        relayout();
        if (anchor && pos[anchor.i]) { const v = viewport(); setScrollTop(scrollTop() + (pos[anchor.i].y - v.top) - anchor.off); }
      }
      schedule();
    }
    const ro = new ResizeObserver(onResize);
    ro.observe(el);
    const onWinResize = onResize;
    window.addEventListener("resize", onWinResize, { passive: true });
    if (scroller !== window) window.addEventListener("scroll", schedule, { passive: true });
    const onRoute = () => { requestAnimationFrame(() => requestAnimationFrame(schedule)); };
    window.addEventListener("hashchange", onRoute);
    const F0 = FL();
    if (F0.route && typeof F0.route.on === "function") { try { const u = F0.route.on(onRoute); if (typeof u === "function") unsub.push(u); } catch (_) { /* ignore */ } }
    // Favorites may register after the feed mounts, so listen on the shell's event bus.
    if (typeof F0.on === "function") {
      for (const ev of ["favorites", "camera", "fit"]) { try { const u = F0.on(ev, repaintFavs); if (typeof u === "function") unsub.push(u); } catch (_) { /* ignore */ } }
    }

    /* ----- public API ----- */
    const api = {
      el,
      setSource(source, mode) {
        const next = parseSource(source, mode);
        if (next.key && next.key === src.key && next.kind === "api") return;
        const hadItems = items.length > 0;
        src = next;
        markMode();
        if (hadItems && !(cacheKey() && cache.has(cacheKey()))) {
          // keep the old grid up; dim it if the new request is slow, then swap in one go
          gen++;
          if (ctrl) try { ctrl.abort(); } catch (_) { /* ignore */ }
          cursor = null; done = false; loading = false; failed = false; total = null; restore = null;
          replacing = true;
          clearTimeout(pendingTimer);
          pendingTimer = setTimeout(() => { if (replacing) setPending(true); }, 150);
          loadMore();
          return;
        }
        replacing = false;
        resetData();
        if (!loadCache()) loadMore(); else { if (cols) relayout(); renderFoot(); schedule(); }
      },
      refresh() { cache.delete(cacheKey()); mockLists.clear(); resetData(); loadMore(); },
      shuffle() {
        seed = String(Math.floor(Math.random() * 1e9));
        try { if (opts.seed == null) sessionStorage.setItem("fl.feed.seed", seed); } catch (_) { /* ignore */ }
        cache.delete(cacheKey()); resetData(); api.scrollToTop(false); loadMore();
      },
      scrollToTop(smooth) {
        const r = el.getBoundingClientRect();
        let top = 0;
        if (scroller && scroller !== window) top = scroller.getBoundingClientRect().top;
        const target = scrollTop() + (r.top - top) - (opts.topOffset || 16);
        setScrollTop(Math.max(0, Math.min(target, scrollTop())), smooth);
        activeIndex = 0;
      },
      focus() {
        const v = visibleNow() ? viewport() : null;
        let best = -1;
        if (v) for (const [i] of rendered) { const p = pos[i]; if (p.y + p.h > v.top && p.y < v.bottom && (best < 0 || p.y < pos[best].y || (p.y === pos[best].y && p.x < pos[best].x))) best = i; }
        focusIndex(best >= 0 ? best : 0);
      },
      items() { return items.slice(); },
      destroy() {
        destroyed = true; gen++;
        clearTimeout(liveTimer);
        if (ctrl) try { ctrl.abort(); } catch (_) { /* ignore */ }
        ro.disconnect();
        window.removeEventListener("resize", onWinResize);
        window.removeEventListener("hashchange", onRoute);
        window.removeEventListener("scroll", schedule);
        if (scroller && scroller !== window) scroller.removeEventListener("scroll", schedule);
        unsub.forEach((u) => { try { u(); } catch (_) { /* ignore */ } });
        if (raf) cancelAnimationFrame(raf);
        el.remove();
      },
    };

    // keep the scroll position in the cache so a re-created feed (same key) comes back where it was
    const onLeave = () => { const c = cache.get(cacheKey()); if (c && visibleNow()) { c.top = scrollTop(); c.index = activeIndex; } };
    window.addEventListener("hashchange", onLeave, { capture: true });
    unsub.push(() => window.removeEventListener("hashchange", onLeave, { capture: true }));

    // Others (search's Arrow Down) reach the grid through its element.
    el.flFeed = api;
    if (loadCache()) { renderFoot(); schedule(); } else loadMore();
    return api;
  }

  function register() {
    const F = (window.FujiLit = window.FujiLit || {});
    F.components = F.components || {};
    if (F.components.feed !== createFeed) F.components.feed = createFeed;
  }
  register();
  window.FujiLitFeed = createFeed;
  // app.js may replace window.FujiLit after this script runs; register again once the page is ready
  document.addEventListener("DOMContentLoaded", register);
  window.addEventListener("load", register);
})();
