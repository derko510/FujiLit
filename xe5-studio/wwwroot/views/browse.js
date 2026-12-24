/* FujiLit · Browse Sims (U3: Store). DESIGN.md 4.1, 4.4, 5, 6.1, 6.3.
   Views: #/browse (Store, and search results for ?q=), #/feed (Feed mode), #/shelf/<id> (See all).
   Plain JS. All dynamic text via textContent. Uses FujiLit.components (stock, photo, card, feed)
   when present and falls back to its own plain pieces when they are missing. */
(function () {
  "use strict";

  // Route patterns handed to FujiLit.registerView. Kept in one place so they are easy to align with the shell.
  const PATTERNS = { browse: "/browse", feed: "/feed", shelf: "/shelf/:id" };

  const F = () => window.FujiLit || {};
  const comps = () => (F().components || {});
  const qs = new URLSearchParams(location.search);
  const MOCK_STATE = qs.get("mockstate"); // demo-only: building | offline | noservice
  const isDemo = () => !!((F().state && F().state.demo) || qs.get("mock") === "1");
  const reducedMotion = () => window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;

  // ---------------------------------------------------------------- tiny DOM helpers
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function btn(cls, text, onClick, type) {
    const b = el("button", cls, text);
    b.type = type || "button";
    if (onClick) b.addEventListener("click", onClick);
    return b;
  }
  const SVG_NS = "http://www.w3.org/2000/svg";
  const ICONS = {
    chevL: "M14.5 5.5 8 12l6.5 6.5",
    chevR: "M9.5 5.5 16 12l-6.5 6.5",
    plus: "M12 5.5v13M5.5 12h13",
    check: "m5.5 12.5 4.2 4.2 8.8-9.4",
    bookmark: "M7 4.5h10v15l-5-3.6-5 3.6z",
    bookmarkCheck: "M7 4.5h10v15l-5-3.6-5 3.6zM9.4 10.4l1.9 1.9 3.4-3.6",
    search: "M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM15.3 15.3 20 20",
    shuffle: "M4 7h3.5c4 0 5 10 9 10H20M4 17h3.5c1.6 0 2.7-1.6 3.6-3.6M13 10.4c.9-1.9 2-3.4 3.5-3.4H20M17.5 4.5 20 7l-2.5 2.5M17.5 14.5 20 17l-2.5 2.5",
    up: "M12 19V5.5M6 11.5l6-6 6 6",
    heart: "M12 19.3 5 12.5a4.2 4.2 0 0 1 6-6l1 1 1-1a4.2 4.2 0 0 1 6 6z",
    heartFill: "M12 19.3 5 12.5a4.2 4.2 0 0 1 6-6l1 1 1-1a4.2 4.2 0 0 1 6 6z",
  };
  function icon(name, size) {
    const s = document.createElementNS(SVG_NS, "svg");
    s.setAttribute("viewBox", "0 0 24 24");
    s.setAttribute("width", String(size || 18));
    s.setAttribute("height", String(size || 18));
    s.setAttribute("aria-hidden", "true");
    s.setAttribute("focusable", "false");
    const p = document.createElementNS(SVG_NS, "path");
    p.setAttribute("d", ICONS[name]);
    p.setAttribute("fill", name === "heartFill" ? "currentColor" : "none");
    p.setAttribute("stroke", "currentColor");
    p.setAttribute("stroke-width", "1.6");
    p.setAttribute("stroke-linecap", "round");
    p.setAttribute("stroke-linejoin", "round");
    s.appendChild(p);
    return s;
  }
  function iconBtn(cls, iconName, label, onClick, size) {
    const b = btn(cls, null, onClick);
    b.setAttribute("aria-label", label);
    b.title = label;
    b.appendChild(icon(iconName, size));
    return b;
  }

  // ---------------------------------------------------------------- data access
  class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }

  function mockPath(path) {
    // Same mapping the shell uses in demo mode: /api/shelves -> mock/shelves.json
    const p = path.split("?")[0].replace(/^\/?api\//, "").replace(/\//g, "-");
    return "mock/" + p + ".json";
  }
  async function getJSON(path, opts) {
    opts = opts || {};
    let signal = opts.signal;
    if (signal && typeof AbortSignal !== "undefined" && !(signal instanceof AbortSignal)) signal = signal.signal; // feed passes { seed, signal }
    const api = F().api;
    if (api && typeof api.get === "function") return api.get(path, { signal });
    const url = isDemo() ? mockPath(path) : path;
    const r = await fetch(url, { signal, headers: { Accept: "application/json" } });
    if (!r.ok) {
      let msg = "";
      try { msg = (await r.json()).error || ""; } catch (_) { /* not json */ }
      throw new HttpError(r.status, msg || "HTTP " + r.status);
    }
    return r.json();
  }
  const isAbort = (e) => e && (e.name === "AbortError");

  // One request per query (review round 3, P2-11): the dropdown and the results grid ask for the same first page,
  // so it is fetched once and shared for a few seconds. Nobody's abort cancels the shared fetch; an aborted caller
  // just stops waiting for it.
  const FIRST_PAGE_TTL = 8000;
  const firstPages = new Map(); // path -> { t, p }
  function firstPagePath(filter, sort) {
    return "/api/feed?cursor=&seed=&filter=" + encodeURIComponent(filter) + (sort === "newest" ? "&sort=newest" : "");
  }
  function sharedFirstPage(path, signal) {
    const now = Date.now();
    firstPages.forEach((v, k) => { if (now - v.t > FIRST_PAGE_TTL) firstPages.delete(k); });
    let hit = firstPages.get(path);
    if (!hit) {
      hit = { t: now, p: getJSON(path) };
      hit.p.catch(() => firstPages.delete(path));
      firstPages.set(path, hit);
    }
    if (!signal) return hit.p;
    return new Promise((resolve, reject) => {
      if (signal.aborted) { reject(new DOMException("aborted", "AbortError")); return; }
      signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true });
      hit.p.then(resolve, reject);
    });
  }
  const isServiceDown = (e) => e && !(e instanceof HttpError) && (e.name === "TypeError" || /fetch|network/i.test(e.message || ""));

  function imgUrl(src, w) {
    if (!src) return null;
    const px = Math.round(Math.min(2000, w * Math.min(2, window.devicePixelRatio || 1)));
    if (isDemo()) {
      // No /api/img on a static server: ask wp.com for a sized copy directly.
      if (/^https:\/\/i\d\.wp\.com\//.test(src)) return src.split("?")[0] + "?w=" + px + "&ssl=1";
      return src;
    }
    return "/api/img?u=" + encodeURIComponent(src) + "&w=" + px;
  }

  // ---------------------------------------------------------------- world kit (U2) with fallbacks
  const FALLBACK_STOCK = {
    "Provia/Standard": ["STD"], "Velvia/Vivid": ["V"], "Astia/Soft": ["S"], "Classic Chrome": ["CC"], "Reala Ace": ["RA"],
    "Pro Neg. Hi": ["NH"], "Pro Neg. Std": ["NS"], "Classic Neg.": ["NC"], "Nostalgic Neg.": ["NN"], "Eterna/Cinema": ["E"],
    "Eterna Bleach Bypass": ["EB"], Sepia: ["SP"],
  };
  function stockKit() { return comps().stock || (window.FujiLitKit && window.FujiLitKit.stock) || null; }
  function stockCode(filmSim) {
    if (typeof F().stock === "function") { try { return F().stock(filmSim).code; } catch (_) { /* fall through */ } }
    if (!filmSim) return "?";
    if (FALLBACK_STOCK[filmSim]) return FALLBACK_STOCK[filmSim][0];
    if (/^acros/i.test(filmSim)) return "A";
    if (/^mono/i.test(filmSim)) return "M";
    return "?";
  }
  function stockData(filmSim) {
    const k = stockKit();
    if (k && k.data) return k.data(filmSim);
    if (typeof F().stock === "function") return F().stock(filmSim);
    return { code: stockCode(filmSim), main: null, band: null, ink: null, name: filmSim || "" };
  }
  function stockTab(filmSim) {
    const k = stockKit();
    if (k && k.tab) return k.tab(filmSim);
    const d = stockData(filmSim);
    const t = el("span", "fl-b-tab");
    if (d.main) { t.style.setProperty("--tab-main", d.main); t.style.setProperty("--tab-band", d.band); t.style.setProperty("--tab-ink", d.ink); }
    t.setAttribute("role", "img");
    t.setAttribute("aria-label", filmSim || "Film simulation unknown");
    t.appendChild(el("span", "fl-b-tab-code", d.code)).setAttribute("aria-hidden", "true");
    return t;
  }
  /** Film badge: slim pill with the film's swatch and short name (stock.badge), or a plain equivalent. */
  function filmBadge(filmSim, opts) {
    opts = opts || {};
    const k = stockKit();
    if (k && k.badge) return k.badge(filmSim, opts);
    const d = stockData(filmSim);
    const b = el("span", "fl-film" + (opts.overlay ? " is-overlay" : ""));
    if (d.main) { b.style.setProperty("--stock-main", d.main); b.style.setProperty("--stock-band", d.band); }
    b.appendChild(el("span", "fl-film-swatch")).setAttribute("aria-hidden", "true");
    b.appendChild(el("span", "fl-film-name", d.label || d.name || filmSim || "Unknown film"));
    if (opts.count != null) b.appendChild(el("span", "fl-film-count", String(opts.count)));
    return b;
  }
  function stockTile(filmSim, name) {
    const k = stockKit();
    if (k && k.tile) return k.tile(filmSim, name);
    const d = stockData(filmSim);
    const t = el("div", "fl-b-stocktile");
    if (d.main) { t.style.setProperty("--tab-main", d.main); t.style.setProperty("--tab-band", d.band); t.style.setProperty("--tab-ink", d.ink); }
    t.setAttribute("role", "img");
    t.setAttribute("aria-label", [name, filmSim].filter(Boolean).join(", ") || "No photo");
    t.appendChild(el("span", "fl-b-stocktile-code", d.code));
    if (name) t.appendChild(el("span", "fl-b-stocktile-name", name));
    return t;
  }
  function rebate(filmSim, opts) {
    const k = stockKit();
    if (k && k.rebate) return k.rebate(filmSim, opts || {});
    const r = el("div", "fl-b-rebate");
    if (opts && opts.skeleton) { r.classList.add("is-blank"); return r; }
    r.appendChild(stockTab(filmSim));
    r.appendChild(el("span", "fl-b-rebate-name fl-b-edge", (stockData(filmSim).name || filmSim || "Unknown")));
    return r;
  }

  /** Photo in a fixed aspect box: paints `color` at once, fades the image in, stock tile on failure. */
  /** For U2 pieces that always proxy http(s) URLs through /api/img: in demo mode (static server, no /api/img)
      hand them a protocol-relative, already-sized URL, which they pass through untouched. */
  function kitSrc(src, w) {
    if (!src) return null;
    if (!isDemo()) return src;
    return (imgUrl(src, w) || src).replace(/^https?:/, "");
  }

  function photoBox(item, opts) {
    opts = opts || {};
    const P = comps().photo;
    if (P) {
      try {
        const make = typeof P === "function" ? P : (P.create || P.photo);
        if (typeof make === "function") {
          const node = make.call(P, {
            src: kitSrc(opts.full || opts.width > 700 ? (item.photo || item.thumb) : (item.thumb || item.photo), opts.width || 640),
            w: item.w, h: item.h, color: item.color, filmSim: item.filmSim, name: item.name,
            ratio: opts.ratio, width: opts.width || 640, alt: "", eager: !!opts.eager,
          });
          const out = node && (node instanceof Element ? node : node.el);
          if (out instanceof Element) { out.classList.add("fl-b-photo-ext"); return out; }
        }
      } catch (e) { console.warn("[browse] photo component failed, using plain photo", e); }
    }
    const box = el("div", "fl-b-photo");
    const ratio = opts.ratio || (item.w && item.h ? item.w / item.h : 1.5);
    box.style.aspectRatio = String(ratio);
    if (item.color) box.style.backgroundColor = item.color;
    const src = imgUrl(item.photo || item.thumb, opts.width || 640);
    if (!src) { box.appendChild(stockTile(item.filmSim, item.name)); box.classList.add("is-nophoto"); return box; }
    const img = el("img");
    img.alt = "";
    img.decoding = "async";
    img.loading = opts.eager ? "eager" : "lazy";
    img.draggable = false;
    img.addEventListener("load", () => box.classList.add("is-loaded"), { once: true });
    img.addEventListener("error", () => {
      img.remove();
      box.classList.add("is-nophoto");
      box.appendChild(stockTile(item.filmSim, item.name));
    }, { once: true });
    img.src = src;
    box.appendChild(img);
    return box;
  }

  // ---------------------------------------------------------------- bag, saved, open
  function simOf(card) {
    return {
      id: card.simId, simId: card.simId, name: card.name, filmSim: card.filmSim, look: card.look,
      photo: card.photo, thumb: card.thumb, image: card.photo, w: card.w, h: card.h, color: card.color,
      url: card.url || null, sourceUrl: card.url || null,
    };
  }
  function bagSlot(simId) {
    const b = F().bag;
    if (!b || typeof b.items !== "function") return null;
    try {
      const it = (b.items() || []).find((x) => x && (x.simId === simId || x.id === simId || (x.sim && (x.sim.simId === simId || x.sim.id === simId))));
      return it ? (it.slot || true) : null;
    } catch (_) { return null; }
  }
  // The heart is the one "keep" action (review P1-3): FujiLit.favorites, owned by views/favorites.js.
  const favPending = new Map(); // simId -> wanted state while a toggle is in flight
  function favApi() { const f = F().favorites; return f && typeof f.has === "function" && typeof f.toggle === "function" ? f : null; }
  function isSaved(card) {
    if (favPending.has(card.simId)) return favPending.get(card.simId);
    const fv = favApi();
    if (!fv) return false;
    try { return !!(fv.has(card.simId) || (card.url && fv.has(card.url))); } catch (_) { return false; }
  }
  function toast(msg, opts) { if (typeof F().toast === "function") F().toast(msg, opts); }
  /** Errors never reach the user raw (review P1-9): the shell's friendlyError, else a fixed line. */
  function friendly(e, what, fallback) {
    const fn = F().friendlyError;
    if (typeof fn === "function") { try { const m = fn(e, what); if (typeof m === "string" && m) return m; } catch (_) { /* fall through */ } }
    return fallback;
  }
  // ---- Camera fit (review P1-1): every "works on" and "made for" claim comes from the shell's body knowledge.
  /** The shell's camera() record, or {} when there is none. */
  function cam() { try { const fn = F().camera; const c = typeof fn === "function" ? fn() : null; return c || {}; } catch (_) { return {}; } }
  /** A body has connected at least once (before that, copy says "your camera" and makes no claim). */
  function camKnown() { return !!cam().known; }
  /** The connected camera's name ("X-E5", "X-T5"…), or "camera" when none has been seen. */
  function camName() {
    if (!camKnown()) return "camera";
    try {
      const fn = F().cameraName;
      const n = typeof fn === "function" ? fn() : null;
      if (typeof n === "string" && n.trim()) return n.trim().replace(/^fujifilm\s+/i, "");
    } catch (_) { /* fall through */ }
    return "camera";
  }
  /** False only for a known body with no custom slots over USB (X-T3 and older): no "+", no Add to Camera. */
  function takesLoads() { try { const fn = F().takesLoads; return typeof fn !== "function" || fn() !== false; } catch (_) { return true; } }
  /** fit(sim).status: "loads" | "partly" | "byHand" | "unknown". */
  function fitOf(card) { try { const fn = F().fit; const r = typeof fn === "function" ? fn(card) : null; return r || { status: "unknown" }; } catch (_) { return { status: "unknown" }; } }
  /** The x-e5 collection holds X-Trans V recipes; only an X-Trans V body that takes loads may call it "made for" itself. */
  function madeForThisBody() { const c = cam(); return c.known && takesLoads() && /x-trans v$/i.test(String(c.generation || "").trim()); }
  /** The recipe sensors the "Works on my camera" filter keeps on the server (X-Trans IV and V). They only describe
      the look on an X-Trans IV/V body, or before any body is known; a GFX takes the same settings from any era. */
  function sensorFilterFits() { const c = cam(); return !c.known || /x-trans (iv|v)$/i.test(String(c.generation || "").trim()); }
  /** Does this sim work on the body? Lets "unknown" through; drops a body that can't load it or lacks its film. */
  function worksHere(card) {
    const f = fitOf(card);
    if (f.status === "byHand") return false;
    if (f.status === "partly" && (f.missing || []).some((m) => m && m.field === "filmSim")) return false;
    return true;
  }
  /** One line that changes whenever the answers above may change; views repaint when it does. */
  function camSig() { const c = cam(); return [camName(), takesLoads(), c.generation || "", c.known ? 1 : 0, c.slotCount || ""].join("|"); }
  /** Shelf copy composed in the UI: the x-e5 collection speaks to the camera in front of the user only when it fits. */
  function shelfCopy(shelf) {
    if (!shelf || shelf.id !== "x-e5") return shelf;
    return madeForThisBody()
      ? Object.assign({}, shelf, { title: "Made for your " + camName(), subtitle: "Written for cameras like yours, newest first" })
      : Object.assign({}, shelf, { title: "Newest sims", subtitle: "Written for the newest Fujifilm bodies, newest first" });
  }
  /** The shell's one empty/error block (review P2-8), or a plain one before the shell is there. */
  function emptyBlock(o) {
    const fn = F().emptyState;
    if (typeof fn === "function") { try { const n = fn(o); if (n instanceof Element) return n; } catch (_) { /* below */ } }
    const box = el("div", "fl-empty" + (o.inline ? " is-inline" : ""));
    if (o.title) box.appendChild(el("p", "fl-empty-title", o.title));
    if (o.text) box.appendChild(el("p", "fl-empty-text", o.text));
    if (o.action) { const a = el("div", "fl-empty-actions"); a.appendChild(o.action); box.appendChild(a); }
    return box;
  }
  function addToBag(card, sourceEl) {
    if (!takesLoads()) { const c = typeof F().canLoad === "function" ? F().canLoad() : null; toast((c && c.reason) || "This camera can't load sims over USB. Open the sim to set it by hand."); return; }
    const f = F();
    try {
      if (typeof f.addToBag === "function") { f.addToBag(simOf(card), { from: sourceEl || null }); return; } // bag.add + HUD with Undo
      if (f.bag && typeof f.bag.add === "function") { f.bag.add(simOf(card)); return; }
    } catch (e) { console.warn("[browse] add to bag failed", e); toast(friendly(e, "add that sim to the Camera bag", "Couldn't add that sim to the Camera bag. Try again.")); return; }
    toast("The Camera bag isn't available right now.");
  }
  function toggleSave(card) {
    const fv = favApi();
    if (!fv) { toast("Favorites aren't available right now."); return; }
    if (favPending.has(card.simId)) return;
    const was = isSaved(card);
    favPending.set(card.simId, !was);
    refreshLive();
    const settle = () => { favPending.delete(card.simId); refreshLive(); };
    try {
      const p = fv.toggle(simOf(card));
      // The store toasts "Added to Favorites" / "Removed … Undo" and reports its own failures.
      if (p && typeof p.then === "function") p.then(settle, settle); else settle();
    } catch (e) { settle(); toast(friendly(e, "change your Favorites", "Couldn't change your Favorites. Try again.")); }
  }
  function go(hash) {
    const r = F().route;
    if (r && typeof r.go === "function") r.go(hash); else location.hash = hash;
  }
  function openSim(card, fromEl) {
    if (typeof F().emit === "function") {
      try { F().emit("open-sim", { simId: card.simId, from: fromEl || null, rect: fromEl ? fromEl.getBoundingClientRect() : null }); } catch (_) { /* optional */ }
    }
    go("#/sim/" + encodeURIComponent(card.simId));
  }

  // Keep every mounted card's saved / in-bag state live.
  const liveCards = new Set();
  function refreshLive() { liveCards.forEach((fn) => { try { fn(); } catch (_) { /* card gone */ } }); }
  let liveWired = false;
  function wireLive() {
    if (liveWired) return;
    const f = F();
    let any = false;
    if (f.bag && typeof f.bag.on === "function") { f.bag.on(refreshLive); any = true; }
    if (typeof f.on === "function") { try { f.on("recipes", refreshLive); f.on("favorites", refreshLive); any = true; } catch (_) { /* optional */ } }
    liveWired = any;
  }

  // ---------------------------------------------------------------- shelf card (U2 card or plain)
  function shelfCard(card) {
    const C = comps().card;
    if (C) {
      try {
        const make = typeof C === "function" ? C : (C.create || C.card);
        if (typeof make === "function") {
          const width = window.innerWidth < 720 ? 160 : 220;
          const kitSim = Object.assign({}, card, { thumb: kitSrc(card.thumb || card.photo, width), photo: kitSrc(card.photo, width) });
          const slot0 = bagSlot(card.simId);
          const out = make.call(C, {
            sim: kitSim, width, favorite: isSaved(card), saved: isSaved(card), noAdd: !takesLoads(), inBag: typeof slot0 === "number" ? { slot: slot0 } : null,
            onOpen: (s, ev) => openSim(card, out && out.querySelector(".fl-card-photo")),
            onAdd: () => { if (!bagSlot(card.simId)) addToBag(card, out && out.querySelector(".fl-card-photo")); },
            onFavorite: () => toggleSave(card),
          });
          if (out instanceof Element) {
            out.classList.add("fl-b-card-ext");
            out.setAttribute("role", "listitem");
            const sync = () => {
              if (!out.isConnected && out.dataset.mounted) { liveCards.delete(sync); return; }
              const slot = bagSlot(card.simId);
              if (out.flCard && out.flCard.update) out.flCard.update({ favorite: isSaved(card), saved: isSaved(card), noAdd: !takesLoads(), inBag: slot ? { slot: typeof slot === "number" ? slot : "?" } : null });
            };
            out.dataset.mounted = "1";
            liveCards.add(sync);
            return out;
          }
        }
      } catch (e) { console.warn("[browse] card component failed, using plain card", e); }
    }

    const root = el("div", "fl-b-card");
    root.setAttribute("role", "listitem");
    const link = el("a", "fl-b-card-link");
    link.href = "#/sim/" + encodeURIComponent(card.simId);
    link.setAttribute("aria-label", [card.name, card.filmSim].filter(Boolean).join(", "));
    link.addEventListener("click", (ev) => {
      if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.button !== 0) return;
      ev.preventDefault();
      openSim(card, photo);
    });
    const frame = el("div", "fl-b-card-frame");
    const photo = photoBox(card, { ratio: 1.5, width: 440 });
    frame.appendChild(photo);
    frame.appendChild(rebate(card.filmSim, { height: 22, round: "bottom" }));
    link.appendChild(frame);
    link.appendChild(el("span", "fl-b-card-name", card.name || "Untitled sim"));
    if (card.look) link.appendChild(el("span", "fl-b-card-look", card.look));
    root.appendChild(link);

    const savedMark = el("span", "fl-b-card-saved");
    savedMark.appendChild(icon("heartFill", 12));
    savedMark.setAttribute("aria-hidden", "true");
    root.appendChild(savedMark);

    const actions = el("div", "fl-b-card-actions");
    const saveB = iconBtn("fl-b-round fl-b-round-fav", "heart", "Add " + (card.name || "sim") + " to Favorites", (ev) => { ev.stopPropagation(); toggleSave(card); }, 16);
    const addB = iconBtn("fl-b-round fl-b-round-add", "plus", "Add " + (card.name || "sim") + " to Camera", (ev) => { ev.stopPropagation(); if (!bagSlot(card.simId)) addToBag(card, photo); }, 16);
    const slotCode = el("span", "fl-b-card-slot fl-b-edge");
    actions.appendChild(saveB);
    actions.appendChild(addB);
    actions.appendChild(slotCode);
    root.appendChild(actions);

    function sync() {
      if (!root.isConnected && root.dataset.mounted) { liveCards.delete(sync); return; }
      const saved = isSaved(card);
      root.classList.toggle("is-saved", saved);
      saveB.replaceChildren(icon(saved ? "heartFill" : "heart", 16));
      saveB.setAttribute("aria-label", saved ? "Remove " + (card.name || "sim") + " from Favorites" : "Add " + (card.name || "sim") + " to Favorites");
      saveB.title = saved ? "Remove from Favorites" : "Add to Favorites";
      saveB.setAttribute("aria-pressed", saved ? "true" : "false");
      const slot = bagSlot(card.simId);
      root.classList.toggle("is-inbag", !!slot);
      addB.replaceChildren(icon(slot ? "check" : "plus", 16));
      addB.setAttribute("aria-label", slot ? (card.name || "Sim") + " is in the Camera bag" : "Add " + (card.name || "sim") + " to Camera");
      slotCode.textContent = typeof slot === "number" ? "C" + slot : "";
      addB.hidden = !takesLoads();
    }
    sync();
    root.dataset.mounted = "1";
    liveCards.add(sync);
    return root;
  }

  function skeletonCard() {
    const root = el("div", "fl-b-card is-skeleton");
    root.setAttribute("aria-hidden", "true");
    const frame = el("div", "fl-b-card-frame");
    const ph = el("div", "fl-b-photo fl-b-skel");
    ph.style.aspectRatio = "1.5";
    frame.appendChild(ph);
    frame.appendChild(rebate(null, { skeleton: true, height: 22, round: "bottom" }));
    root.appendChild(frame);
    root.appendChild(el("span", "fl-b-bar fl-b-skel"));
    root.appendChild(el("span", "fl-b-bar is-short fl-b-skel"));
    return root;
  }

  // ---------------------------------------------------------------- shelf paging (320ms --spring)
  function springEase(t) { return 1 - Math.pow(1 - t, 4); } // fast start, long soft settle, no overshoot
  function pageShelf(track, dir) {
    const start = track.scrollLeft;
    const max = track.scrollWidth - track.clientWidth;
    // Snap to card edges: land on the first card that starts after one visible width.
    const cards = Array.from(track.children);
    const gap = cards.length > 1 ? cards[1].offsetLeft - cards[0].offsetLeft - cards[0].offsetWidth : 0;
    let target = start + dir * (track.clientWidth + gap);
    const lefts = cards.map((c) => c.offsetLeft - track.firstElementChild.offsetLeft);
    if (lefts.length) {
      target = dir > 0 ? (lefts.filter((l) => l <= target).pop() || target) : (lefts.find((l) => l >= target) ?? 0);
      if (dir > 0 && target <= start) target = lefts.find((l) => l > start) ?? max;
    }
    target = Math.max(0, Math.min(max, target));
    if (reducedMotion()) { track.scrollLeft = target; return; }
    const t0 = performance.now();
    track.classList.add("is-paging");
    if (track._anim) cancelAnimationFrame(track._anim);
    const step = (now) => {
      const t = Math.min(1, (now - t0) / 320);
      track.scrollLeft = start + (target - start) * springEase(t);
      if (t < 1) track._anim = requestAnimationFrame(step);
      else { track._anim = 0; track.classList.remove("is-paging"); }
    };
    track._anim = requestAnimationFrame(step);
  }

  function shelfSection(shelf, opts) {
    opts = opts || {};
    shelf = shelfCopy(shelf);
    const sec = el("section", "fl-b-shelf");
    const titleId = "fl-b-shelf-" + (shelf.id || Math.random().toString(36).slice(2));
    sec.setAttribute("aria-labelledby", titleId);
    const head = el("div", "fl-b-shelf-head");
    const titles = el("div", "fl-b-shelf-titles");
    const h = el("h2", "fl-b-shelf-title", shelf.title);
    h.id = titleId;
    if (shelf.id === "x-e5") h.dataset.camTitle = "1";
    titles.appendChild(h);
    if (shelf.subtitle) { const sub = el("p", "fl-b-shelf-sub", shelf.subtitle); if (shelf.id === "x-e5") sub.dataset.camSub = "1"; titles.appendChild(sub); }
    head.appendChild(titles);

    const tools = el("div", "fl-b-shelf-tools");
    if (!opts.noSeeAll && shelf.id) {
      const see = el("a", "fl-b-plain", "See all");
      see.href = "#/shelf/" + encodeURIComponent(shelf.id);
      see.setAttribute("aria-label", "See all " + shelf.title + (shelf.total ? ", " + shelf.total + " sims" : ""));
      see.addEventListener("click", (ev) => { ev.preventDefault(); go("#/shelf/" + encodeURIComponent(shelf.id)); });
      tools.appendChild(see);
    }
    const prev = iconBtn("fl-b-chev", "chevL", "Previous", () => pageShelf(track, -1));
    const next = iconBtn("fl-b-chev", "chevR", "Next", () => pageShelf(track, 1));
    prev.setAttribute("aria-label", "Previous " + shelf.title);
    next.setAttribute("aria-label", "Next " + shelf.title);
    tools.appendChild(prev);
    tools.appendChild(next);
    head.appendChild(tools);
    sec.appendChild(head);

    const track = el("div", "fl-b-track");
    track.setAttribute("role", "list");
    track.setAttribute("aria-label", shelf.title);
    (shelf.sims || []).forEach((c) => track.appendChild(shelfCard(c)));
    sec.appendChild(track);

    const updateChevrons = () => {
      const max = track.scrollWidth - track.clientWidth - 1;
      prev.disabled = track.scrollLeft <= 1;
      next.disabled = track.scrollLeft >= max;
      tools.classList.toggle("is-static", max <= 0);
    };
    track.addEventListener("scroll", updateChevrons, { passive: true });
    if ("ResizeObserver" in window) new ResizeObserver(updateChevrons).observe(track);
    requestAnimationFrame(updateChevrons);

    // Arrow keys move between cards inside a shelf.
    track.addEventListener("keydown", (ev) => {
      if (ev.key !== "ArrowRight" && ev.key !== "ArrowLeft") return;
      const links = Array.from(track.querySelectorAll(".fl-b-card-link, .fl-b-card-ext a, .fl-b-card-ext[tabindex]"));
      const i = links.indexOf(document.activeElement);
      if (i < 0) return;
      const n = links[i + (ev.key === "ArrowRight" ? 1 : -1)];
      if (n) { ev.preventDefault(); n.focus({ preventScroll: false }); n.scrollIntoView({ block: "nearest", inline: "nearest", behavior: reducedMotion() ? "auto" : "smooth" }); }
    });
    return sec;
  }

  function skeletonShelf() {
    const sec = el("section", "fl-b-shelf is-skeleton");
    sec.setAttribute("aria-hidden", "true");
    const head = el("div", "fl-b-shelf-head");
    const t = el("div", "fl-b-shelf-titles");
    t.appendChild(el("span", "fl-b-bar is-title fl-b-skel"));
    head.appendChild(t);
    sec.appendChild(head);
    const track = el("div", "fl-b-track");
    for (let i = 0; i < 7; i++) track.appendChild(skeletonCard());
    sec.appendChild(track);
    return sec;
  }

  // ---------------------------------------------------------------- featured sim (review P1-5)
  // The hero never draws its photo wider or taller than the source file. A photo wide enough for the
  // content column runs full width at most 420px tall (centred on the black rebate when a few px short).
  // A smaller one sits at its natural size, at most 420px tall, beside the name and actions.
  const HERO_MAX_H = 420;
  /** The widest landscape photo on offer for the hero, from any photo list the data carries. */
  function heroPhoto(card, more) {
    const pool = [card].concat(card.photos || [], card.images || [], more || []).map((p) => p && {
      photo: p.photo || p.src || p.image, thumb: p.thumb, w: p.w || p.width, h: p.h || p.height, color: p.color,
    }).filter((p) => p && p.photo && p.w > 0 && p.h > 0);
    const land = pool.filter((p) => p.w >= p.h);
    const best = (land.length ? land : pool).sort((a, b) => b.w - a.w)[0];
    if (!best || (card.w && best.w <= card.w)) return card;
    return Object.assign({}, card, { photo: best.photo, thumb: best.thumb || card.thumb, w: best.w, h: best.h, color: best.color || card.color });
  }
  function featured(f) {
    // A seasonal hero's photo was chosen for its subject (snow under "Snow & Mountains"): keep it.
    const card = f.scenePhoto ? (f.sim || {}) : heroPhoto(f.sim || {}, f.photos);
    const collectionTitle = typeof f.collection === "string" ? f.collection : (f.collection && (f.collection.title || f.collection.name)) || "";
    const sec = el("section", "fl-b-featured");
    sec.setAttribute("aria-label", "Featured sim: " + (card.name || ""));
    const srcW = card.w > 0 ? card.w : 0, srcH = card.h > 0 ? card.h : 0;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    // Ask for the source's own width and no more: anything larger is the same pixels, scaled up.
    // On a phone the hero is the window's width, so a phone never downloads the desktop file.
    const reqWidth = srcW ? Math.min(srcW, 2000, window.innerWidth < 720 ? window.innerWidth * dpr : Infinity) / dpr : 1400;
    const link = el("a", "fl-b-featured-link");
    link.href = "#/sim/" + encodeURIComponent(card.simId);
    link.setAttribute("aria-label", "Open " + (card.name || "featured sim"));
    const photo = photoBox(card, { ratio: srcW && srcH ? srcW / srcH : 21 / 9, width: reqWidth, full: true, eager: true });
    try { const im = photo.querySelector("img"); if (im) im.fetchPriority = "high"; } catch (_) { /* older engines */ }
    link.appendChild(photo);
    link.addEventListener("click", (ev) => {
      if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.button !== 0) return;
      ev.preventDefault();
      openSim(card, photo);
    });
    sec.appendChild(link);

    const over = el("div", "fl-b-featured-over");
    const text = el("div", "fl-b-featured-text");
    if (collectionTitle) text.appendChild(el("span", "fl-b-featured-collection", collectionTitle));
    text.appendChild(el("h2", "fl-b-featured-name", card.name || ""));
    // The hero gets the full sentence (lookSummary); shelf cards keep the short 3–4 word look.
    const heroLook = card.lookSummary || card.look;
    if (heroLook) text.appendChild(el("p", "fl-b-featured-look", heroLook));
    const tabRow = el("span", "fl-b-featured-stock");
    tabRow.appendChild(filmBadge(card.filmSim, { overlay: true }));
    text.appendChild(tabRow);
    over.appendChild(text);

    const actions = el("div", "fl-b-featured-actions");
    const add = btn("btn btn-accent", "Add to Camera", () => { if (!bagSlot(card.simId)) addToBag(card, photo); });
    // A body with no USB slots can't take the sim: the hero sends you to its settings to set by hand instead.
    const byHand = btn("btn btn-accent", "Set it by hand", () => openSim(card, photo));
    byHand.setAttribute("aria-label", "Open " + (card.name || "this sim") + " to set it by hand");
    const save = btn("btn fl-b-btn-glass fl-b-btn-fav", null, () => toggleSave(card));
    actions.appendChild(add);
    actions.appendChild(byHand);
    actions.appendChild(save);
    over.appendChild(actions);
    sec.appendChild(over);

    // Split hero on a wide window: more frames of the same sim fill the black panel, like a contact sheet.
    const extras = (f.photos || card.photos || []).map((p) => p && { photo: p.photo || p.src, thumb: p.thumb, w: p.w || p.width, h: p.h || p.height, color: p.color })
      .filter((p) => p && p.photo && p.photo !== card.photo && p.w > 0 && p.h > 0).slice(0, 4);
    let strip = null;
    if (extras.length >= 2) {
      strip = el("div", "fl-b-featured-strip");
      strip.setAttribute("aria-hidden", "true");
      extras.forEach((p) => {
        const fr = photoBox(Object.assign({ filmSim: card.filmSim, name: card.name }, p), { ratio: 3 / 2, width: 280 });
        fr.addEventListener("click", () => openSim(card, photo));
        strip.appendChild(fr);
      });
      sec.appendChild(strip);
    }

    // Size the hero from the source's pixel size and the space it has.
    let lastW = -1;
    function layout() {
      const C = sec.clientWidth;
      if (!C || C === lastW) return;
      lastW = C;
      const phone = window.innerWidth < 720;
      let mode, w, h;
      if (!srcW || !srcH) { mode = phone ? "phone" : "wide"; w = C; h = Math.min(HERO_MAX_H, Math.round(C * (phone ? 3 / 4 : 9 / 21))); }
      else if (phone) { mode = "phone"; w = Math.min(C, srcW); h = Math.min(srcH, Math.round(w * 3 / 4)); }
      else if (srcW >= srcH && srcW >= C * 0.85) { mode = "wide"; w = Math.min(C, srcW); h = Math.min(HERO_MAX_H, srcH, Math.round(w * srcH / srcW)); }
      else {
        mode = "split";
        h = Math.min(HERO_MAX_H, srcH);
        w = Math.round(h * srcW / srcH);
        const maxW = Math.round(C * 0.6);
        if (w > maxW) { w = maxW; h = Math.round(w * srcH / srcW); }
      }
      sec.classList.toggle("is-wide", mode === "wide");
      sec.classList.toggle("is-split", mode === "split");
      sec.classList.toggle("is-phone", mode === "phone");
      sec.style.setProperty("--hero-w", w + "px");
      sec.style.setProperty("--hero-h", h + "px");
      // Frames only where the panel would otherwise be empty: room for the text (440) and two 3:2 columns.
      if (strip) {
        const room = C - w - 440 - 32;
        const fit = mode === "split" && room >= 300 && extras.every((p) => p.w >= 280);
        strip.hidden = !fit;
        if (fit) {
          const colW = Math.min(280, Math.floor((room - 12) / 2));
          strip.style.setProperty("--strip-w", (colW * 2 + 12) + "px");
          // two rows of 3:2 frames must fit the hero's height; drop to one row when they don't
          strip.classList.toggle("is-one-row", (colW / 1.5) * 2 + 12 > h);
        }
      }
    }
    if ("ResizeObserver" in window) new ResizeObserver(() => layout()).observe(sec);
    requestAnimationFrame(layout);
    sec._layout = layout; // run by paintStore as soon as the section is in the page

    function sync() {
      if (!sec.isConnected && sec.dataset.mounted) { liveCards.delete(sync); return; }
      layout();
      const saved = isSaved(card);
      save.replaceChildren(icon(saved ? "heartFill" : "heart", 16), document.createTextNode(saved ? "In Favorites" : "Favorite"));
      save.setAttribute("aria-pressed", saved ? "true" : "false");
      save.setAttribute("aria-label", saved ? "Remove " + (card.name || "this sim") + " from Favorites" : "Add " + (card.name || "this sim") + " to Favorites");
      save.hidden = !favApi();
      const slot = bagSlot(card.simId);
      add.textContent = slot ? (typeof slot === "number" ? "In Camera bag, Slot " + slot : "In Camera bag") : "Add to Camera";
      add.classList.toggle("is-done", !!slot);
      const takes = takesLoads();
      add.hidden = !takes;
      byHand.hidden = takes;
    }
    sync();
    sec.dataset.mounted = "1";
    liveCards.add(sync);
    return sec;
  }
  function featuredSkeleton() {
    const sec = el("section", "fl-b-featured is-skeleton");
    sec.setAttribute("aria-hidden", "true");
    const ph = el("div", "fl-b-photo fl-b-skel");
    ph.style.height = HERO_MAX_H + "px";
    sec.appendChild(ph);
    return sec;
  }
  /** Demo only: the mock pool knows every photo of the featured sim; offer them to heroPhoto. */
  async function demoHeroPhotos(data) {
    try {
      if (!isDemo() || !data || !data.featured || !data.featured.sim) return;
      const pool = await mockPool();
      const list = pool.sims.get(data.featured.sim.simId);
      if (list && list.length) data.featured.photos = list;
    } catch (_) { /* keep the one photo */ }
  }

  // ---------------------------------------------------------------- Store / Feed segmented control
  function modeSwitch(current) {
    const g = el("div", "fl-b-seg");
    g.setAttribute("role", "radiogroup");
    g.setAttribute("aria-label", "Browse mode");
    const opts = [["store", "Store", "#/browse"], ["feed", "Feed", "#/feed"]];
    const buttons = opts.map(([k, label, hash]) => {
      const b = btn("fl-b-seg-btn fl-seg-btn", label, () => { if (k !== current) go(hash); });
      b.setAttribute("role", "radio");
      b.setAttribute("aria-checked", k === current ? "true" : "false");
      b.tabIndex = k === current ? 0 : -1;
      g.appendChild(b);
      return b;
    });
    g.addEventListener("keydown", (ev) => {
      if (ev.key !== "ArrowLeft" && ev.key !== "ArrowRight") return;
      ev.preventDefault();
      const other = current === "store" ? 1 : 0;
      buttons[other].focus();
      buttons[other].click();
    });
    return g;
  }

  /** Phone header (under 720px): large title and the search field under it. */
  function phoneHead(title, initialQuery) {
    const head = el("div", "fl-b-phonehead");
    head.appendChild(el("h1", "fl-b-largetitle", title));
    const form = el("form", "fl-b-phonesearch");
    form.setAttribute("role", "search");
    const ic = icon("search", 16);
    ic.classList.add("fl-b-phonesearch-icon");
    form.appendChild(ic);
    const input = el("input", "fl-b-phonesearch-input");
    input.type = "search";
    input.placeholder = "Search sims: try “snowboarding”";
    input.setAttribute("aria-label", "Search sims");
    input.autocomplete = "off";
    input.enterKeyHint = "search";
    if (initialQuery) input.value = initialQuery;
    form.appendChild(input);
    input.setAttribute("data-search-field", "");
    let t = 0;
    const submit = (now) => {
      clearTimeout(t);
      if (comps().search) return; // U8 binds this field (debounce, dropdown, Enter, Esc) and routes itself
      const run = () => {
        const v = input.value.trim();
        if (v.length >= 2) go("#/browse?q=" + encodeURIComponent(v).replace(/%20/g, "+"));
        else if (!v) go("#/browse");
      };
      if (now) run(); else t = setTimeout(run, 250);
    };
    input.addEventListener("input", () => submit(false));
    input.addEventListener("keydown", (ev) => { if (ev.key === "Escape") { input.value = ""; submit(true); } });
    form.addEventListener("submit", (ev) => { ev.preventDefault(); submit(true); });
    head.appendChild(form);
    head._input = input;
    return head;
  }

  // ---------------------------------------------------------------- feed adapter (U4 component or plain grid)
  /**
   * mountFeed(host, opts) -> { destroy?(), refresh?() }
   * opts: { filter, seed, kind: "photo" | "sim", source?: next(cursor) -> Promise<{ items, nextCursor, total? }>,
   *         hints: boolean, endLine: boolean }
   */
  function mountFeed(host, opts) {
    // U4: FujiLit.components.feed({ source, mode, seed, key, endText, onPage }) -> { el, destroy(), shuffle(), ... }
    const C = comps().feed;
    if (typeof C === "function") {
      try {
        const f = opts.filter || "";
        const source = opts.source || (f === "" ? "feed" : f);
        const o = { source, mode: opts.kind === "sim" ? "sim" : "photo", key: opts.key };
        if (opts.seed) o.seed = opts.seed;
        if (opts.onPage) o.onPage = opts.onPage;
        if (opts.onLive) o.onLive = opts.onLive;
        const r = C(o);
        const node = r instanceof Element ? r : (r && r.el instanceof Element ? r.el : null);
        if (node) {
          if (!host.contains(node)) host.appendChild(node);
          return r instanceof Element ? {} : r;
        }
      } catch (e) { console.warn("[browse] feed component failed, using the plain grid", e); host.replaceChildren(); }
    }
    return plainFeed(host, opts);
  }

  function defaultSource(filter, seed) {
    return async (cursor, signal) => {
      if (isDemo()) return mockFeedPage(filter, seed, cursor);
      const q = "/api/feed?cursor=" + encodeURIComponent(cursor || "") + "&seed=" + encodeURIComponent(seed || "") + "&filter=" + encodeURIComponent(filter || "");
      return getJSON(q, { signal });
    };
  }

  function plainFeed(host, opts) {
    let seed = opts.seed || newSeed();
    let source = opts.source || defaultSource(opts.filter || "", seed);
    const wrap = el("div", "fl-b-grid-wrap");
    const grid = el("div", "fl-b-grid");
    grid.setAttribute("role", "list");
    const foot = el("div", "fl-b-grid-foot");
    const sentinel = el("div", "fl-b-grid-sentinel");
    wrap.appendChild(grid);
    wrap.appendChild(foot);
    wrap.appendChild(sentinel);
    host.appendChild(wrap);

    let cols = [], heights = [], items = [], cursor = "", done = false, loading = false, total = null, dead = false;
    let ctrl = null;

    function colCount() {
      const w = grid.clientWidth || host.clientWidth || 960;
      const phone = window.innerWidth < 720;
      if (phone) return 2;
      const gap = 12;
      return Math.max(2, Math.floor((w + gap) / (240 + gap)));
    }
    function layout() {
      const n = colCount();
      if (n === cols.length) return;
      grid.replaceChildren();
      cols = []; heights = [];
      for (let i = 0; i < n; i++) { const c = el("div", "fl-b-col"); grid.appendChild(c); cols.push(c); heights.push(0); }
      items.forEach(place);
    }
    function place(it) {
      let k = 0;
      for (let i = 1; i < heights.length; i++) if (heights[i] < heights[k] - 0.01) k = i;
      const ratio = it.w && it.h ? it.h / it.w : 2 / 3;
      heights[k] += ratio + 0.05;
      cols[k].appendChild(it._node || (it._node = tile(it)));
    }
    function tile(it) {
      const t = el("div", "fl-b-tile");
      t.setAttribute("role", "listitem");
      const a = el("a", "fl-b-tile-link");
      a.href = "#/sim/" + encodeURIComponent(it.simId);
      a.setAttribute("aria-label", [it.name, it.filmSim].filter(Boolean).join(", "));
      const ph = photoBox(it, { width: 360 });
      a.appendChild(ph);
      a.addEventListener("click", (ev) => {
        if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.button !== 0) return;
        ev.preventDefault();
        openSim(it, ph);
      });
      const scrim = el("div", "fl-b-tile-scrim");
      const meta = el("div", "fl-b-tile-meta");
      const row = el("div", "fl-b-tile-row");
      if (it.filmSim) row.appendChild(filmBadge(it.filmSim, { overlay: true }));
      row.appendChild(el("span", "fl-b-tile-name", it.name || ""));
      meta.appendChild(row);
      if (opts.hints) {
        const hints = hintsFor(it.matchedOn);
        if (hints.length) meta.appendChild(el("span", "fl-b-tile-hint", hints.join(", ")));
      }
      scrim.appendChild(meta);
      a.appendChild(scrim);
      if (opts.hints) t.classList.add("has-hints");
      t.appendChild(a);
      const acts = el("div", "fl-b-tile-actions");
      if (favApi()) acts.appendChild(iconBtn("fl-b-round fl-b-round-fav", isSaved(it) ? "heartFill" : "heart", (isSaved(it) ? "Remove " : "Add ") + (it.name || "sim") + (isSaved(it) ? " from Favorites" : " to Favorites"), () => toggleSave(it), 16));
      if (takesLoads()) acts.appendChild(iconBtn("fl-b-round fl-b-round-add", "plus", "Add " + (it.name || "sim") + " to Camera", () => { if (!bagSlot(it.simId)) addToBag(it, ph); }, 16));
      t.appendChild(acts);
      if (isSaved(it)) t.classList.add("is-saved");
      return t;
    }
    function skeletons(on) {
      grid.querySelectorAll(".fl-b-tile.is-skeleton").forEach((s) => s.remove());
      if (!on) return;
      const hs = [1.33, 0.75, 1, 1.5, 0.8, 1.25, 0.67, 1.1];
      hs.forEach((r, i) => {
        const s = el("div", "fl-b-tile is-skeleton");
        s.setAttribute("aria-hidden", "true");
        const p = el("div", "fl-b-photo fl-b-skel");
        p.style.aspectRatio = String(1 / r);
        s.appendChild(p);
        cols[i % cols.length].appendChild(s);
      });
    }
    async function more() {
      if (loading || done || dead) return;
      loading = true;
      foot.replaceChildren();
      skeletons(true);
      ctrl = new AbortController();
      try {
        const page = await source(cursor, ctrl.signal);
        if (dead) return;
        skeletons(false);
        if (page.total != null && total == null) total = page.total;
        const fresh = (page.items || []).map((x) => Object.assign({}, x));
        fresh.forEach((it) => { items.push(it); place(it); });
        cursor = page.nextCursor;
        if (cursor == null) { done = true; end(); }
        if (opts.onPage) opts.onPage(page);
      } catch (e) {
        skeletons(false);
        if (isAbort(e) || dead) return;
        const row = el("div", "fl-b-grid-error");
        row.appendChild(el("span", null, "Couldn't load more."));
        row.appendChild(btn("btn btn-plain", "Try again", () => more()));
        foot.replaceChildren(row);
      } finally {
        loading = false;
      }
      if (!done && !dead) requestAnimationFrame(check);
    }
    function end() {
      if (!opts.endLine) return;
      const n = total != null ? total : new Set(items.map((i) => i.simId)).size;
      const box = el("div", "fl-b-end");
      box.appendChild(el("p", "fl-b-end-line", "That's the whole catalog: " + n + " sims."));
      const row = el("div", "fl-b-end-actions");
      const top = btn("btn", "Back to top", () => {
        const sc = scrollParent(host);
        if (sc === window) window.scrollTo({ top: 0, behavior: reducedMotion() ? "auto" : "smooth" });
        else sc.scrollTo({ top: 0, behavior: reducedMotion() ? "auto" : "smooth" });
      });
      const shuf = btn("btn", "Shuffle", () => reset(newSeed()));
      shuf.prepend(icon("shuffle", 16));
      row.appendChild(top);
      row.appendChild(shuf);
      box.appendChild(row);
      foot.replaceChildren(box);
    }
    function reset(s) {
      seed = s;
      if (!opts.source) source = defaultSource(opts.filter || "", seed);
      if (ctrl) ctrl.abort();
      items = []; cursor = ""; done = false; total = null; loading = false;
      cols = []; foot.replaceChildren();
      layout();
      more();
    }
    function check() {
      if (done || loading || dead) return;
      const r = sentinel.getBoundingClientRect();
      if (r.top < window.innerHeight * 2.5 && host.offsetParent !== null) more();
    }
    const io = "IntersectionObserver" in window ? new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) more(); }, { rootMargin: "150% 0px" }) : null;
    if (io) io.observe(sentinel);
    let rt = 0;
    const onResize = () => { clearTimeout(rt); rt = setTimeout(layout, 120); };
    window.addEventListener("resize", onResize);
    layout();
    more();
    return {
      destroy() { dead = true; if (ctrl) ctrl.abort(); if (io) io.disconnect(); window.removeEventListener("resize", onResize); wrap.remove(); },
      refresh() { reset(seed); },
      shuffle() { reset(newSeed()); },
    };
  }

  function scrollParent(node) {
    for (let n = node; n; n = n.parentElement) {
      if (n.classList && n.classList.contains("view")) return n; // the shell gives each view its own scroller
      const s = getComputedStyle(n);
      if (/(auto|scroll)/.test(s.overflowY) && n.scrollHeight > n.clientHeight) return n;
    }
    return window;
  }
  function getScroll(node) { const s = scrollParent(node); return s === window ? window.scrollY : s.scrollTop; }
  function setScroll(node, y) { const s = scrollParent(node); if (s === window) window.scrollTo(0, y); else s.scrollTop = y; }
  function newSeed() { return Math.floor(Math.random() * 1e9).toString(36); }

  // ---------------------------------------------------------------- "why it matched" (6.3)
  function hintsFor(matchedOn) {
    const out = [];
    // The name is printed on the tile already: a name match needs no reason line (review P2-1).
    if ((matchedOn || []).some((m) => m === "name" || m === "name:partial")) return out;
    (matchedOn || []).forEach((m) => {
      if (out.length >= 1 || typeof m !== "string") return; // one reason, so it never truncates (P2-6)
      let t = null;
      const i = m.indexOf(":");
      const kind = i < 0 ? m : m.slice(0, i);
      const val = i < 0 ? "" : m.slice(i + 1);
      if (kind === "word") t = "Mentions “" + val + "”";
      else if (kind === "caption") t = "Photo caption mentions “" + val + "”";
      else if (kind === "filmSim") t = val + " look";
      else if (kind === "setting") t = "Uses " + val;
      else if (kind === "synonym") t = "Related to “" + val + "”";
      else if (kind === "fuzzy") { const p = val.split(/→|->/); if (p.length === 2) t = "Read “" + p[0] + "” as “" + p[1] + "”"; }
      else if (kind === "closest") t = "Closest match";
      else if (/^(DR\d{3}|DR-Auto)$/i.test(m)) t = "Uses " + m.toUpperCase().replace("DR-AUTO", "DR-Auto");
      if (t && out.indexOf(t) < 0) out.push(t);
    });
    return out;
  }
  function correctedQuery(q, corrections) {
    if (!corrections) return null;
    let pairs = [];
    if (Array.isArray(corrections)) {
      corrections.forEach((c) => {
        if (Array.isArray(c) && c.length >= 2) pairs.push([c[0], c[1]]);
        else if (c && typeof c === "object") pairs.push([c.from || c.term || c.original || c.input, c.to || c.corrected || c.suggestion || c.output]);
        else if (typeof c === "string") { const p = c.split(/→|->/); if (p.length === 2) pairs.push([p[0].trim(), p[1].trim()]); }
      });
    } else if (typeof corrections === "object") pairs = Object.entries(corrections);
    pairs = pairs.filter((p) => p[0] && p[1]);
    if (!pairs.length) return null;
    let out = q;
    pairs.forEach(([a, b]) => { out = out.replace(new RegExp(a.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "ig"), b); });
    return out === q ? pairs.map((p) => p[1]).join(" ") : out;
  }

  // ---------------------------------------------------------------- demo-mode data (static server only)
  // The real backend does all of this; on ?mock=1 the pool in mock/feed.json stands in.
  let poolPromise = null;
  function mockPool() {
    if (!poolPromise) {
      poolPromise = fetch("mock/feed.json").then((r) => { if (!r.ok) throw new HttpError(r.status, "No mock feed"); return r.json(); })
        .then((d) => {
          const items = d.items || [];
          const sims = new Map();
          items.forEach((it) => { if (!sims.has(it.simId)) sims.set(it.simId, []); sims.get(it.simId).push(it); });
          return { items, sims, total: d.total || sims.size };
        });
      poolPromise.catch(() => { poolPromise = null; });
    }
    return poolPromise;
  }
  function rng(seed) {
    let h = 2166136261;
    for (const ch of String(seed)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
    return () => { h += 0x6d2b79f5; let t = h; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  const MOCK_RULES = {
    "snow-mountains": { any: ["snow", "winter", "ski", "snowboard"] }, "night-neon": { any: ["night"] },
    "warm-kodak": { all: ["kodak", "warm"] }, "black-white": { any: ["b&w"] }, "summer-beach": { any: ["summer", "beach"] },
    "moody-cinematic": { any: ["cinematic"] }, "vintage-faded": { any: ["vintage", "faded"] }, portraits: { any: ["portrait"] },
    "x-e5": { any: ["x-trans v"], sort: "date" }, new: { sort: "date" },
  };
  const SYNONYMS = {
    snowboarding: ["snow", "winter", "ski", "mountain"], snowboard: ["snow", "winter", "ski", "mountain"], skiing: ["snow", "winter", "ski", "mountain"],
    ski: ["snow", "winter", "mountain"], snow: ["winter"], winter: ["snow"], beach: ["summer", "sun"], summer: ["beach", "sun"],
    night: ["neon"], neon: ["night"], portrait: ["portraits", "people", "skin"], people: ["portrait"], bw: ["b&w", "monochrome", "acros"],
    "b&w": ["monochrome", "acros"], monochrome: ["b&w", "acros"], moody: ["cinematic", "dark"], forest: ["green", "nature", "landscape"],
    warm: ["golden"], gold: ["kodak", "warm"], vintage: ["faded", "retro"], retro: ["vintage", "faded"],
  };
  function lev(a, b) {
    const m = a.length, n = b.length;
    if (Math.abs(m - n) > 2) return 9;
    const d = Array.from({ length: m + 1 }, (_, i) => [i]);
    for (let j = 1; j <= n; j++) d[0][j] = j;
    for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    return d[m][n];
  }
  const SUMMERY = /\b(summer|beach|sun|sunny|tropical|seaside)\b/i, WINTRY = /\b(winter|snow|snowy|ski|skiing|alpine|frost)\b/i;
  const SEASON_OPPOSITE = { winter: SUMMERY, snow: SUMMERY, ski: SUMMERY, snowboarding: SUMMERY, summer: WINTRY, beach: WINTRY };
  function mockSearch(pool, q, opts) {
    const words = q.toLowerCase().replace(/black\s*(and|&)\s*white/g, "b&w").split(/[^a-z0-9&.+-]+/).filter((w) => w.length > 1);
    const vocab = new Set();
    pool.sims.forEach((ph) => {
      const s = ph[0];
      (s.tags || []).forEach((t) => t.split(/\s+/).forEach((w) => vocab.add(w)));
      (s.name || "").toLowerCase().split(/[^a-z0-9]+/).forEach((w) => w.length > 2 && vocab.add(w));
    });
    Object.keys(SYNONYMS).forEach((w) => vocab.add(w));
    const corrections = [];
    const terms = words.map((w) => {
      if (vocab.has(w) || w.length < 5) return w;
      let best = null, bd = 3;
      vocab.forEach((v) => { if (v.length >= 4) { const dd = lev(w, v); if (dd < bd) { bd = dd; best = v; } } });
      if (best && bd <= 2) { corrections.push({ from: w, to: best }); return best; }
      return w;
    });
    const scored = [];
    pool.sims.forEach((ph, simId) => {
      const s = ph[0];
      const name = (s.name || "").toLowerCase(), look = (s.look || "").toLowerCase(), film = (s.filmSim || "").toLowerCase();
      const tags = (s.tags || []).map((t) => t.toLowerCase());
      let score = 0, hit = 0;
      const matchedOn = [];
      terms.forEach((t, i) => {
        let got = false;
        // (A correction is announced once in the results line, not on every tile.)
        if (name.includes(t)) { score += 6; got = true; matchedOn.push("name"); }
        if (tags.includes(t)) { score += 3; got = true; matchedOn.push("word:" + t); }
        if (film.includes(t)) { score += 3; got = true; matchedOn.push("filmSim:" + s.filmSim); }
        if (!got && look.includes(t)) { score += 1; got = true; matchedOn.push("word:" + t); }
        // Like the service (review P2-2): a related word never pulls in a sim whose own name or look is about the
        // opposite season ("snowboarding" must not find "Summer Sun" through a date-made "winter" tag).
        const opp = SEASON_OPPOSITE[t] || (SYNONYMS[t] || []).map((x) => SEASON_OPPOSITE[x]).find(Boolean);
        if (!got && opp && opp.test(name + " " + look)) return;
        // Like the service: a related word in the sim's own name ("Winter Slide" for "snow") is strong evidence; one in
        // its tags is weak, and weaker still when the tags also carry the opposite season (a beach recipe dated January).
        const oppTag = !!(opp && opp.test(tags.join(" ")));
        if (got && (SYNONYMS[t] || []).some((syn) => name.includes(syn))) score += 2; // "snow" tag and "Winter" in the name
        if (!got) (SYNONYMS[t] || []).forEach((syn, k) => {
          // Earlier synonyms are closer in meaning: snow beats mountain for "snowboarding".
          const inName = name.includes(syn), inTags = tags.includes(syn);
          if (!inName && !inTags) return;
          score += inName ? Math.max(1, 4 - k) : Math.max(0.25, (oppTag ? 0.5 : 1.5) - 0.5 * k);
          got = true;
          if (!matchedOn.some((m) => m.startsWith("synonym:"))) matchedOn.push("synonym:" + syn);
        });
        if (got) hit++;
        void i;
      });
      if (hit) scored.push({ simId, ph, score: score + (hit === terms.length ? 100 : 0), all: hit === terms.length, matchedOn });
    });
    let exact = scored.filter((x) => x.all);
    let closest = false;
    if (!exact.length && scored.length) { exact = scored.sort((a, b) => b.score - a.score).slice(0, 24); closest = true; }
    if (opts.xe5) exact = exact.filter((x) => x.ph[0].worksOnXe5 !== false);
    if (opts.sort === "newest") exact.sort((a, b) => String(b.ph[0].date).localeCompare(String(a.ph[0].date)));
    else exact.sort((a, b) => b.score - a.score || String(b.ph[0].date).localeCompare(String(a.ph[0].date)));
    const items = exact.map((x) => Object.assign({}, x.ph[0], { matchedOn: closest ? ["closest:" + q].concat(x.matchedOn) : x.matchedOn }));
    return { items, closestMatches: closest && items.length > 0, corrections, terms };
  }
  async function mockFeedPage(filter, seed, cursor) {
    const pool = await mockPool();
    const parts = String(filter || "").split(",").map((s) => s.trim()).filter(Boolean);
    const xe5 = parts.includes("xe5");
    let list;
    const main = parts.find((p) => p !== "xe5") || "";
    if (main.startsWith("shelf:")) {
      const rule = MOCK_RULES[main.slice(6)] || {};
      list = Array.from(pool.sims.values()).map((ph) => ph[0]).filter((s) => {
        const tags = s.tags || [];
        if (rule.any && !rule.any.some((t) => tags.includes(t))) return false;
        if (rule.all && !rule.all.every((t) => tags.includes(t))) return false;
        return true;
      });
      list.sort((a, b) => String(b.date).localeCompare(String(a.date)));
    } else if (main.startsWith("q:")) {
      list = mockSearch(pool, main.slice(2), { xe5 }).items;
    } else {
      // Per-photo, interleaved: round-robin across sims in a seeded order, so no sim repeats within a page.
      const r = rng(seed || "fujilit");
      const sims = Array.from(pool.sims.values()).filter((ph) => !xe5 || ph[0].worksOnXe5 !== false);
      for (let i = sims.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [sims[i], sims[j]] = [sims[j], sims[i]]; }
      list = [];
      const deepest = Math.max(...sims.map((s) => s.length));
      for (let k = 0; k < deepest; k++) sims.forEach((ph) => { if (ph[k]) list.push(ph[k]); });
    }
    if (xe5 && !main.startsWith("q:")) list = list.filter((s) => s.worksOnXe5 !== false);
    const start = Number(cursor || 0);
    const items = list.slice(start, start + 30);
    const next = start + 30 < list.length ? String(start + 30) : null;
    const page = { items, nextCursor: next };
    if (!cursor) page.total = main.startsWith("q:") || main.startsWith("shelf:") ? list.length : pool.total;
    return page;
  }

  // ================================================================= Store view (#/browse and ?q=)
  const SEARCH_EXAMPLES = ["Portra", "night", "snowboarding", "beach", "b&w", "kodak gold"];

  function createBrowseView() {
    let root = null, storeEl = null, resultsEl = null, phone = null;
    let shelvesData = null, storeBuilt = false, storeFeed = null, pollT = 0;
    let storeScroll = 0, query = "", searchCtrl = null, searchFeed = null, dimT = 0;
    const filters = { xe5: true, madeFor: false, film: null, sort: "best" };
    // "Works on my camera" (review round 3, P1-1) means exactly what the sim page says: it hides only what fit()
    // says this body can't load or lacks the film for. It never asks the server for a sensor, so the best
    // matches (Winter Slide for "snowboarding") stay in the grid when they load fine.
    const worksOn = () => filters.xe5 && takesLoads();
    // "Made for my camera" is the separate, off-by-default narrowing to recipes written for this sensor
    // generation (X-Trans IV/V on the server); offered only where that describes the look.
    const madeForOffered = () => takesLoads() && sensorFilterFits();
    const serverSensor = () => filters.madeFor && madeForOffered();
    const unnarrowed = new Map(); // query|sort -> total without "Made for", for the "N more" line
    let lastSearch = { key: null, q: "", filter: "", first: null };
    const searchKey = () => [query, serverSensor(), filters.sort].join("|");
    const keepItem = (it) => (!filters.film || filmFamily(it.filmSim) === filters.film) && (!worksOn() || worksHere(it));

    function render(el, params) {
      root = el;
      root.classList.add("fl-browse");
      root.replaceChildren();
      phone = phoneHead("Browse Sims", "");
      root.appendChild(phone);
      const bar = el_("div", "fl-b-topbar");
      bar.appendChild(el_("div", "fl-b-topbar-lead"));
      bar.appendChild(modeSwitch("store"));
      root.appendChild(bar);
      storeEl = el_("div", "fl-b-store");
      resultsEl = el_("div", "fl-b-results");
      resultsEl.hidden = true;
      root.appendChild(storeEl);
      root.appendChild(resultsEl);
      wireLive();
      buildStore();
      sync(params);
    }
    const el_ = el;

    // ---- store
    async function buildStore() {
      storeEl.replaceChildren(featuredSkeleton(), skeletonShelf(), skeletonShelf());
      storeEl.setAttribute("aria-busy", "true");
      try {
        let data;
        if (isDemo() && MOCK_STATE === "noservice") throw new TypeError("Failed to fetch");
        if (isDemo() && MOCK_STATE === "offline") throw new HttpError(502, "Can't reach Fuji X Weekly");
        data = await getJSON("/api/shelves");
        if (isDemo() && MOCK_STATE === "building") data = fakeBuilding(data);
        shelvesData = data;
        paintStore(data);
        storeBuilt = true;
        // Demo: if the pool holds a wider photo of the featured sim than the shelf data named, use it.
        demoHeroPhotos(data).then(() => {
          const f = data.featured;
          if (!f || !f.photos || f.photos.length < 2 || shelvesData !== data) return;
          // Swap just the hero; the shelves and the feed stay as they are. The photo is already cached.
          const old = storeEl.querySelector(".fl-b-featured:not(.is-skeleton)");
          if (!old) return;
          const nu = featured(f);
          old.replaceWith(nu);
          if (typeof nu._layout === "function") nu._layout();
        });
      } catch (e) {
        storeEl.removeAttribute("aria-busy");
        storeEl.replaceChildren(storeError(e));
      }
    }
    function fakeBuilding(d) {
      const c = JSON.parse(JSON.stringify(d));
      c.catalog = { ready: false, count: 120, building: { done: 640, total: 1961 } };
      c.shelves = c.shelves.map((s, i) => (i < 3 ? s : Object.assign(s, { sims: s.sims.slice(0, i % 2 ? 2 : 6) })));
      return c;
    }
    function storeError(e) {
      if (isServiceDown(e)) return emptyBlock({ icon: "camera", title: "FujiLit's service isn't running", text: "Close FujiLit and open it again." });
      return emptyBlock({ icon: "browse", title: "Can't reach Fuji X Weekly", text: "Check your internet connection, then try again.", action: btn("btn", "Try again", () => buildStore()) });
    }
    function paintStore(data) {
      const frag = document.createDocumentFragment();
      const cat = data.catalog || {};
      const lead = root.querySelector(".fl-b-topbar-lead");
      lead.replaceChildren();
      if (cat.ready === false) lead.appendChild(buildingLine(cat));

      if (data.featured && data.featured.sim) frag.appendChild(featured(data.featured));
      const onCam = onCameraShelf(data);
      if (onCam) frag.appendChild(shelfSection(onCam, { noSeeAll: true }));
      (data.shelves || []).forEach((s) => { if ((s.sims || []).length >= 4) frag.appendChild(shelfSection(s)); });

      const kb = el("section", "fl-b-keep");
      kb.setAttribute("aria-labelledby", "fl-b-keep-title");
      const h = el("h2", "fl-b-shelf-title fl-b-keep-title", "Keep browsing");
      h.id = "fl-b-keep-title";
      kb.appendChild(h);
      const feedHost = el("div", "fl-b-feedhost");
      kb.appendChild(feedHost);
      frag.appendChild(kb);

      if (storeFeed && storeFeed.destroy) storeFeed.destroy();
      storeEl.replaceChildren(frag);
      storeEl.querySelectorAll(".fl-b-featured").forEach((s) => { if (typeof s._layout === "function") s._layout(); });
      storeEl.removeAttribute("aria-busy");
      storeFeed = mountFeed(feedHost, { filter: "", seed: sessionSeed(), kind: "photo", endLine: true, key: "browse-keep" });

      clearTimeout(pollT);
      if (cat.ready === false) pollT = setTimeout(refreshWhileBuilding, 4000);
    }
    function buildingLine(cat) {
      const b = cat.building || {};
      const wrap = el("div", "fl-b-building");
      wrap.setAttribute("role", "status");
      wrap.appendChild(el("span", "fl-b-building-text", "Stocking the shelves… " + (cat.count || 0) + " sims so far"));
      const bar = el("span", "fl-b-building-bar");
      const fill = el("span", "fl-b-building-fill");
      const pct = b.total ? Math.max(2, Math.min(100, (b.done / b.total) * 100)) : 8;
      fill.style.setProperty("--b-pct", (pct / 100).toFixed(3));
      bar.appendChild(fill);
      bar.setAttribute("aria-hidden", "true");
      wrap.appendChild(bar);
      return wrap;
    }
    async function refreshWhileBuilding() {
      if (isDemo() && MOCK_STATE === "building") return; // demo stays in the building state
      try {
        const data = await getJSON("/api/shelves");
        shelvesData = data;
        if (!query) { const y = getScroll(root); paintStore(data); setScroll(root, y); }
      } catch (_) { pollT = setTimeout(refreshWhileBuilding, 8000); }
    }
    function onCameraShelf(data) {
      const st = F().state || {};
      const slots = (st.slots && (st.slots.slots || st.slots)) || null;
      if (!Array.isArray(slots) || !slots.length) return null;
      const byId = new Map();
      (data.shelves || []).forEach((s) => (s.sims || []).forEach((c) => byId.set(c.simId, c)));
      if (data.featured && data.featured.sim) byId.set(data.featured.sim.simId, data.featured.sim);
      const sims = slots.map((s) => s && s.matchSimId && byId.get(s.matchSimId)).filter(Boolean);
      if (sims.length < 4) return null;
      return { id: null, title: "On your camera now", subtitle: null, sims };
    }

    // ---- search
    function sync(params) {
      const q = ((params && params.q) || hashQuery() || "").trim();
      if (phone && phone._input && document.activeElement !== phone._input) phone._input.value = q;
      if (q === query && (q ? !resultsEl.hidden : resultsEl.hidden)) return;
      if (!q) { leaveSearch(); return; }
      if (!query) storeScroll = getScroll(root);
      query = q;
      runSearch();
    }
    function leaveSearch() {
      query = "";
      if (searchCtrl) searchCtrl.abort();
      clearTimeout(dimT);
      if (searchFeed && searchFeed.destroy) searchFeed.destroy();
      searchFeed = null;
      resultsEl.hidden = true;
      resultsEl.replaceChildren();
      storeEl.hidden = false;
      root.querySelector(".fl-b-topbar").hidden = false;
      if (!storeBuilt && !storeEl.childElementCount) buildStore();
      const y = storeScroll;
      setScroll(root, y);
      requestAnimationFrame(() => setScroll(root, y)); // again after the feed underneath re-measures
    }
    async function runSearch() {
      const q = query;
      if (searchCtrl) searchCtrl.abort();
      const ctrl = (searchCtrl = new AbortController());
      storeEl.hidden = true;
      root.querySelector(".fl-b-topbar").hidden = true;
      const hadResults = resultsEl.childElementCount > 0 && !resultsEl.hidden;
      resultsEl.hidden = false;
      clearTimeout(dimT);
      if (hadResults) dimT = setTimeout(() => resultsEl.classList.add("is-stale"), 150);
      else { resultsEl.replaceChildren(searchingState()); setScroll(root, 0); }

      const filter = "q:" + q + (serverSensor() ? ",xe5" : "");
      lastSearch = { key: searchKey(), q, filter, first: null };
      let first;
      try {
        if (isDemo()) {
          if (MOCK_STATE === "offline" || MOCK_STATE === "noservice") { await sleep(400); throw MOCK_STATE === "noservice" ? new TypeError("Failed to fetch") : new HttpError(502, "unreachable"); }
          const pool = await mockPool();
          await sleep(220);
          const res = mockSearch(pool, q, { xe5: serverSensor(), sort: filters.sort === "newest" ? "newest" : "best" });
          first = { all: res.items, items: res.items.slice(0, 30), nextCursor: res.items.length > 30 ? "30" : null, total: res.items.length, closestMatches: res.closestMatches, corrections: res.corrections, terms: res.terms };
        } else {
          first = await sharedFirstPage(firstPagePath(filter, filters.sort), ctrl.signal);
        }
      } catch (e) {
        if (isAbort(e) || ctrl !== searchCtrl) return;
        clearTimeout(dimT);
        resultsEl.classList.remove("is-stale");
        resultsEl.replaceChildren(searchError(e));
        return;
      }
      if (ctrl !== searchCtrl) return;
      clearTimeout(dimT);
      resultsEl.classList.remove("is-stale");
      lastSearch.first = first;
      if (!serverSensor() && first && first.total != null) unnarrowed.set(q + "|" + filters.sort, first.total);
      paintResults(q, first, filter);
    }
    function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
    function searchingState() {
      const box = el("div", "fl-b-results-inner");
      const head = el("div", "fl-b-results-head");
      const p = el("p", "fl-b-results-line", "Searching Fuji X Weekly…");
      p.setAttribute("role", "status");
      head.appendChild(p);
      box.appendChild(head);
      const grid = el("div", "fl-b-skelgrid");
      grid.setAttribute("aria-hidden", "true");
      [1.5, 0.75, 1.33, 1, 0.8, 1.5, 1.25, 0.67].forEach((r) => {
        const t = el("div", "fl-b-photo fl-b-skel");
        t.style.aspectRatio = String(r);
        grid.appendChild(t);
      });
      box.appendChild(grid);
      return box;
    }
    function searchError(e) {
      const box = el("div", "fl-b-results-inner");
      box.appendChild(isServiceDown(e)
        ? emptyBlock({ inline: true, title: "FujiLit's service isn't running", text: "Close FujiLit and open it again." })
        : emptyBlock({ inline: true, title: "Can't reach Fuji X Weekly", text: "Check your internet connection, then try again.", action: btn("btn", "Try again", () => runSearch()) }));
      return box;
    }
    function paintResults(q, first, filter) {
      if (searchFeed && searchFeed.destroy) searchFeed.destroy();
      searchFeed = null;
      const box = el("div", "fl-b-results-inner");
      const head = el("div", "fl-b-results-head");
      const items = first.items || [];
      const fixed = correctedQuery(q, first.corrections);
      const visibleAll = (first.all || items).filter(keepItem);
      // Did the client-side fit drop anything from what the server counted? Then the server's total is no longer it.
      const fitDropped = worksOn() && (first.all || items).some((it) => !worksHere(it));

      if (!items.length) {
        // Nothing at all: never a dead end.
        const st = el("div", "fl-b-nothing");
        st.appendChild(el("p", "fl-b-results-line", "Nothing came back for “" + q + "”. Try a film name like “Portra”, or a scene like “night”."));
        const chips = el("div", "fl-b-chips");
        SEARCH_EXAMPLES.forEach((x) => chips.appendChild(btn("fl-b-chip chip", x, () => go("#/browse?q=" + encodeURIComponent(x).replace(/%20/g, "+")))));
        st.appendChild(chips);
        head.appendChild(st);
        box.appendChild(head);
        const kb = el("section", "fl-b-keep");
        kb.appendChild(el("h2", "fl-b-shelf-title fl-b-keep-title", "Keep browsing"));
        const host = el("div", "fl-b-feedhost");
        kb.appendChild(host);
        box.appendChild(kb);
        resultsEl.replaceChildren(box);
        searchFeed = mountFeed(host, { filter: "", seed: sessionSeed(), kind: "photo", endLine: true, key: "browse-nothing" });
        return;
      }

      let line;
      if (first.closestMatches) line = "No exact match for “" + q + "”. Here are the closest sims.";
      else if (fixed) line = "Showing sims for " + fixed + ".";
      if (line) head.appendChild(el("p", "fl-b-results-line", line));
      head.appendChild(filterRow(first, visibleAll.length, fitDropped));
      // "Made for my camera" is on: say what it is holding back, and offer them in one click.
      const wide = serverSensor() ? unnarrowed.get(q + "|" + filters.sort) : null;
      const more = wide != null && first.total != null ? wide - first.total : 0;
      if (more > 0) {
        const p = el("p", "fl-b-results-more");
        p.appendChild(document.createTextNode(more + (more === 1 ? " more sim was" : " more sims were") + " made for older cameras. "));
        p.appendChild(btn("fl-b-plain", "Show them too", () => { filters.madeFor = false; runSearch(); }));
        head.appendChild(p);
      }
      // Live Fuji X Weekly posts still on their way (livePending): the feed re-asks and appends them. The line keeps
      // its space when it fades, so nothing below it moves.
      const liveLine = el("p", "fl-b-results-live", "Checking Fuji X Weekly for newer posts…");
      liveLine.setAttribute("role", "status");
      const onLive = (on) => { liveLine.classList.toggle("is-done", !on); };
      if (first.livePending) { head.appendChild(liveLine); setTimeout(() => onLive(false), 12000); } // a feed restored from cache doesn't re-ask
      box.appendChild(head);
      const host = el("div", "fl-b-feedhost");
      box.appendChild(host);
      resultsEl.replaceChildren(box);

      // Source: page one is already here; later pages come from the API (or the demo pool).
      let firstUsed = false;
      const all = first.all || null;
      const keep = (list) => list.filter(keepItem);
      const source = async (cursor, signal) => {
        if (!firstUsed && !cursor) { firstUsed = true; return { items: keep(all || items).slice(0, all ? 30 : undefined), nextCursor: all ? (keep(all).length > 30 ? "30" : null) : first.nextCursor, total: first.total, livePending: !!first.livePending }; }
        if (all) { const s = Number(cursor || 0); const k = keep(all); return { items: k.slice(s, s + 30), nextCursor: s + 30 < k.length ? String(s + 30) : null }; }
        const path = "/api/feed?cursor=" + encodeURIComponent(cursor || "") + "&seed=&filter=" + encodeURIComponent(filter) + (filters.sort === "newest" ? "&sort=newest" : "");
        const page = await getJSON(path, { signal });
        return Object.assign({}, page, { items: keep(page.items || []) });
      };
      searchFeed = mountFeed(host, { filter, kind: "sim", source, hints: true, endLine: false, onLive, key: "browse-q:" + filter + "|" + (filters.film || "") + "|" + filters.sort });
    }
    function filterRow(first, shownCount, fitDropped) {
      const row = el("div", "fl-b-filters");
      row.setAttribute("role", "toolbar");
      row.setAttribute("aria-label", "Filter results");
      // A body that can't take sims over USB gets no "works on" claim at all: every sim is set by hand there.
      if (takesLoads()) {
        const xe5 = btn("fl-b-chip chip fl-b-toggle" + (filters.xe5 ? " is-on" : ""), null, () => { filters.xe5 = !filters.xe5; runSearch(); });
        xe5.setAttribute("aria-pressed", filters.xe5 ? "true" : "false");
        if (filters.xe5) xe5.appendChild(icon("check", 14));
        xe5.appendChild(el("span", "fl-b-camline", "Works on my " + camName()));
        xe5.title = "Hides only sims this camera can't load";
        row.appendChild(xe5);
      }
      if (madeForOffered()) {
        const mf = btn("fl-b-chip chip fl-b-toggle" + (filters.madeFor ? " is-on" : ""), null, () => { filters.madeFor = !filters.madeFor; runSearch(); });
        mf.setAttribute("aria-pressed", filters.madeFor ? "true" : "false");
        if (filters.madeFor) mf.appendChild(icon("check", 14));
        mf.appendChild(el("span", "fl-b-camline", camKnown() ? "Made for my " + camName() : "Made for newer cameras"));
        mf.title = "Only recipes written for this camera's sensor";
        row.appendChild(mf);
      }

      const counts = new Map();
      (first.all || first.items || []).forEach((it) => { const fam = filmFamily(it.filmSim); if (fam) counts.set(fam, (counts.get(fam) || 0) + 1); });
      if (counts.size > 1 || filters.film) {
        const films = el("div", "fl-b-filmchips");
        Array.from(counts.entries()).sort((a, b) => b[1] - a[1]).filter(([film], i) => i < 8 || film === filters.film).forEach(([film, n]) => {
          const on = filters.film === film;
          const c = btn("fl-b-chip chip fl-b-filmchip" + (on ? " is-on" : ""), null, () => { filters.film = on ? null : film; runSearch(); });
          c.setAttribute("aria-pressed", on ? "true" : "false");
          c.setAttribute("aria-label", (stockData(film).name || film) + ", " + n + (n === 1 ? " sim" : " sims"));
          c.title = stockData(film).name || film;
          const bd = filmBadge(film, { count: n, noTitle: true });
          bd.setAttribute("aria-hidden", "true");
          c.appendChild(bd);
          films.appendChild(c);
        });
        row.appendChild(films);
      }
      const spacer = el("span", "fl-b-filters-spacer");
      row.appendChild(spacer);
      // With the film chip or the fit filter narrowing page one, the server's total would overstate; when more pages
      // are still to come the true count isn't known, so none is shown.
      const narrowed = !!filters.film || !!fitDropped;
      const count = first.total == null ? null : !narrowed ? first.total : (first.all || first.nextCursor == null) ? shownCount : null;
      if (count != null) row.appendChild(el("span", "fl-b-count", count + (count === 1 ? " sim" : " sims")));
      const sort = el("div", "fl-b-seg is-small");
      sort.setAttribute("role", "radiogroup");
      sort.setAttribute("aria-label", "Sort");
      [["best", "Best match"], ["newest", "Newest"]].forEach(([k, label]) => {
        const b = btn("fl-b-seg-btn fl-seg-btn", label, () => { if (filters.sort !== k) { filters.sort = k; runSearch(); } });
        b.setAttribute("role", "radio");
        b.setAttribute("aria-checked", filters.sort === k ? "true" : "false");
        sort.appendChild(b);
      });
      row.appendChild(sort);
      return row;
    }

    return {
      render,
      show(_el, params) { sync(params); refreshLive(); },
      hide() { /* keep mounted: scroll and feed stay as they are */ },
      update(_el, params) { sync(params); },
      _sync: sync,
      /** Repaint the store in place (e.g. after a camera read, for "On your camera now"). */
      repaint() { if (!root || !shelvesData) return; const y = getScroll(root); paintStore(shelvesData); if (!query) setScroll(root, y); },
      /** The body's answers changed: open results re-run under the new filter. (Shelf titles are renamed in place.) */
      camChanged() {
        if (!root || !query || resultsEl.hidden) return;
        // Ask the server again only when the request itself changes (one request per search, review P2-2);
        // otherwise repaint what is here under the new fit answers.
        if (searchKey() !== lastSearch.key) runSearch();
        else if (lastSearch.first) paintResults(lastSearch.q, lastSearch.first, lastSearch.filter);
      },
    };
  }

  /** Film family for filter chips: Acros+R, Acros+G … all count as Acros. */
  function filmFamily(f) { return f ? String(f).replace(/\s*\+\s*(Ye|R|G)$/i, "") : null; }

  function hashQuery() {
    const h = location.hash || "";
    const i = h.indexOf("?");
    if (i < 0 || !/^#\/browse/.test(h)) return "";
    return (new URLSearchParams(h.slice(i + 1)).get("q") || "");
  }
  let _seed = null;
  function sessionSeed() {
    if (_seed) return _seed;
    try { _seed = sessionStorage.getItem("fl-browse-seed"); } catch (_) { /* storage off */ }
    if (!_seed) { _seed = newSeed(); try { sessionStorage.setItem("fl-browse-seed", _seed); } catch (_) { /* storage off */ } }
    return _seed;
  }

  // ================================================================= Feed mode (#/feed)
  function createFeedView() {
    let root = null, feed = null;
    return {
      render(el_) {
        root = el_;
        root.classList.add("fl-browse", "fl-browse-feedmode");
        root.replaceChildren();
        root.appendChild(phoneHead("Browse Sims", ""));
        const bar = el("div", "fl-b-topbar");
        bar.appendChild(el("div", "fl-b-topbar-lead"));
        bar.appendChild(modeSwitch("feed"));
        root.appendChild(bar);
        const host = el("div", "fl-b-feedhost");
        root.appendChild(host);
        wireLive();
        feed = mountFeed(host, { filter: "", seed: sessionSeed(), kind: "photo", endLine: true, key: "feed-mode" });
      },
      show() { refreshLive(); },
      hide() {},
      _feed: () => feed,
    };
  }

  // ================================================================= See all (#/shelf/<id>)
  function createShelfView() {
    let root = null, feed = null, currentId = null;
    async function paint(id) {
      if (!root || id === currentId) return;
      currentId = id;
      if (feed && feed.destroy) feed.destroy();
      root.replaceChildren();
      const head = el("div", "fl-b-seeall-head");
      const back = btn("fl-b-back back-btn", null, () => { const r = F().route; if (r && typeof r.back === "function") r.back(); else history.back(); });
      back.appendChild(icon("chevL", 18));
      back.appendChild(document.createTextNode("Back"));
      head.appendChild(back);
      const title = el("h1", "fl-b-largetitle", "");
      const sub = el("p", "fl-b-seeall-sub", "");
      head.appendChild(title);
      head.appendChild(sub);
      root.appendChild(head);
      const host = el("div", "fl-b-feedhost");
      root.appendChild(host);
      let shelf = null;
      try {
        const data = await getJSON("/api/shelves");
        shelf = shelfCopy((data.shelves || []).find((s) => s.id === id) || null);
      } catch (_) { /* title falls back to the id */ }
      if (currentId !== id) return;
      title.textContent = shelf ? shelf.title : id.replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase());
      if (shelf && shelf.id === "x-e5") title.dataset.camTitle = "1";
      const bits = [];
      if (shelf && shelf.subtitle) bits.push(shelf.subtitle);
      sub.textContent = bits.join("");
      if (shelf && shelf.id === "x-e5") sub.dataset.camSub = "1";
      if (shelf && shelf.total) {
        const n = el("span", "fl-b-count", shelf.total + (shelf.total === 1 ? " sim" : " sims"));
        head.appendChild(n);
      }
      document.title = (shelf ? shelf.title : "Shelf") + " – FujiLit";
      feed = mountFeed(host, { filter: (shelf && shelf.filter) || "shelf:" + id, kind: "sim", endLine: false, key: "shelf:" + id });
    }
    function idFrom(params) {
      if (params && params.id) return decodeURIComponent(params.id);
      const m = (location.hash || "").match(/^#\/shelf\/([^?]+)/);
      return m ? decodeURIComponent(m[1]) : null;
    }
    return {
      render(el_, params) { root = el_; root.classList.add("fl-browse", "fl-browse-seeall"); currentId = null; wireLive(); const id = idFrom(params); if (id) paint(id); },
      update(_el, params) { const id = idFrom(params); if (id) paint(id); },
      show(_el, params) { const id = idFrom(params); if (id) paint(id); refreshLive(); },
      hide() {},
    };
  }

  // ================================================================= registration
  const views = { browse: createBrowseView(), feed: createFeedView(), shelf: createShelfView() };
  let registered = false;
  function register() {
    if (registered) return true;
    const f = window.FujiLit;
    if (!f || typeof f.registerView !== "function") return false;
    f.registerView(PATTERNS.browse, views.browse);
    f.registerView(PATTERNS.feed, views.feed);
    f.registerView(PATTERNS.shelf, views.shelf);
    f.components = f.components || {};
    f.components.browse = { hintsFor, views };
    registered = true;
    // Query changes inside #/browse don't always remount the view; follow them directly.
    if (typeof f.on === "function") {
      try { f.on("slots", () => views.browse.repaint()); } catch (_) { /* optional */ }
      // A body seen, changed or found unsupported: every camera claim is redrawn (review P1-1). Cards and the hero
      // swap their Add to Camera at once; the shelf title, the search filter and See all repaint when the answer moved.
      let lastSig = camSig();
      const onCam = () => {
        refreshLive();
        const sig = camSig();
        if (sig === lastSig) return;
        lastSig = sig;
        const sc = shelfCopy({ id: "x-e5" });
        document.querySelectorAll(".fl-browse [data-cam-title]").forEach((h) => { h.textContent = sc.title; });
        document.querySelectorAll(".fl-browse [data-cam-sub]").forEach((p) => { p.textContent = sc.subtitle; });
        views.browse.camChanged();
      };
      for (const ev of ["camera", "fit", "model"]) { try { f.on(ev, onCam); } catch (_) { /* optional */ } }
    }
    return true;
  }
  if (!register()) {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", register, { once: true });
    window.addEventListener("fujilit:ready", register, { once: true });
  }
  /** Demo only: the same ranker the results grid uses, so the dropdown and the grid agree (review round 3, P2-11). */
  async function demoSearch(q) {
    const res = mockSearch(await mockPool(), String(q || ""), {});
    return { items: res.items, total: res.items.length, closestMatches: res.closestMatches, corrections: res.corrections };
  }
  /** The grid's own first page for a plain query ("q:<q>", best match), shared with the dropdown. */
  function searchFirstPage(q, signal) { return sharedFirstPage(firstPagePath("q:" + String(q || ""), "best"), signal); }
  window.FujiLitBrowse = { views, register, hintsFor, mountFeed, demoSearch, searchFirstPage };
})();
