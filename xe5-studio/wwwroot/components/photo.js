/* FujiLit world kit: photo box (DESIGN.md 6.2 placeholders, 7.6 photos).
   Fixed aspect box from w/h, colour placeholder, optional blurred 32px copy, lazy
   load through /api/img, 200ms fade-in, no-photo and failed-image tiles (stock colour).
   Registers FujiLit.components.photo; also window.FujiLitKit.photo. */
(function () {
  "use strict";

  const DEFAULT_RATIO = 3 / 2;

  function kit(name) {
    const F = window.FujiLit;
    return (F && F.components && F.components[name]) || (window.FujiLitKit && window.FujiLitKit[name]) || null;
  }

  function parseRatio(r) {
    if (r == null) return null;
    if (typeof r === "number" && r > 0) return r;
    const m = String(r).match(/^\s*(\d+(?:\.\d+)?)\s*[:/x]\s*(\d+(?:\.\d+)?)\s*$/);
    return m ? Number(m[1]) / Number(m[2]) : null;
  }

  /** Resolve the URL actually requested. Absolute http(s) photo URLs go through the
      /api/img proxy at the requested pixel width; relative, data: and blob: URLs and
      URLs already pointing at /api/img are used as given. proxy:false uses the URL as is. */
  function imgUrl(url, px, proxy) {
    if (!url) return null;
    const u = String(url);
    if (proxy === false) return u;
    if (/^(data:|blob:)/i.test(u) || /\/api\/img\?/.test(u)) return u;
    if (!/^https?:\/\//i.test(u)) return u;
    let q = "/api/img?u=" + encodeURIComponent(u);
    if (px) q += "&w=" + Math.round(px);
    return q;
  }

  function noPhotoTile(o) {
    const stock = kit("stock");
    if (stock) return stock.tile(o.filmSim, o.name, { compact: !!o.compact });
    const d = document.createElement("div");
    d.className = "fl-photo-fallback";
    d.setAttribute("role", "img");
    d.setAttribute("aria-label", o.name || "No photo");
    return d;
  }

  /**
   * photo(opts) -> HTMLElement
   *  src, thumb      photo URL (thumb preferred when both are given)
   *  w, h            intrinsic size; sets the box ratio (3:2 when absent)
   *  ratio           force a box ratio (number or "3:2"); the image is cropped (fit)
   *  fit             "cover" (default) or "contain" (on the rebate black field)
   *  color           average colour, painted at once
   *  width           CSS px the photo is drawn at; x devicePixelRatio for /api/img (default 640)
   *  proxy           false to skip /api/img
   *  blur            true: a 32px copy blurred 12px sits under the thumb
   *  defer           true: nothing loads until el.flPhoto.load()
   *  eager           true: loading="eager"
   *  skeleton        true: grey loading box only
   *  alt, filmSim, name, compact (small no-photo tile), radius (px, default 2)
   */
  function photo(opts) {
    const o = opts || {};
    const box = document.createElement("div");
    box.className = "fl-photo" + (o.fit === "contain" ? " is-contain" : "");
    const ratio = parseRatio(o.ratio) || (o.w > 0 && o.h > 0 ? o.w / o.h : DEFAULT_RATIO);
    box.style.aspectRatio = String(ratio);
    if (o.radius != null) box.style.borderRadius = o.radius + "px";
    if (o.color && o.fit !== "contain") box.style.backgroundColor = o.color;

    let state = "loading";
    const setState = (s) => { state = s; box.dataset.state = s; };

    const ctl = { load: () => {}, state: () => state, element: box };
    box.flPhoto = ctl;

    if (o.skeleton) {
      box.classList.add("is-skeleton");
      box.setAttribute("aria-hidden", "true");
      setState("skeleton");
      return box;
    }

    const showTile = (s) => {
      box.textContent = "";
      box.classList.add("is-empty");
      box.style.backgroundColor = "";
      box.appendChild(noPhotoTile(o));
      setState(s);
    };

    const source = o.thumb || o.src;
    if (!source) { showTile("empty"); return box; }

    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const px = (o.width || 640) * dpr;
    const url = imgUrl(source, px, o.proxy);

    let tiny = null;
    if (o.blur && o.proxy !== false && /^https?:\/\//i.test(String(source))) {
      tiny = document.createElement("img");
      tiny.className = "fl-photo-tiny";
      tiny.alt = "";
      tiny.setAttribute("aria-hidden", "true");
      tiny.decoding = "async";
      tiny.draggable = false;
    }

    const img = document.createElement("img");
    img.className = "fl-photo-img";
    img.alt = o.alt || o.name || "";
    img.decoding = "async";
    img.loading = o.eager ? "eager" : "lazy";
    img.draggable = false;

    img.addEventListener("load", () => {
      if (state === "failed") return;
      if (tiny && !tiny.complete) { tiny.remove(); tiny = null; }
      box.classList.add("is-loaded");
      setState("loaded");
      if (tiny) setTimeout(() => { if (tiny) { tiny.remove(); tiny = null; } }, 260);
    });
    img.addEventListener("error", () => showTile("failed"));
    if (tiny) {
      tiny.addEventListener("load", () => { if (tiny && state !== "loaded") tiny.classList.add("is-in"); });
      tiny.addEventListener("error", () => { if (tiny) { tiny.remove(); tiny = null; } });
      box.appendChild(tiny);
    }
    box.appendChild(img);
    setState("loading");

    let started = false;
    ctl.load = () => {
      if (started) return;
      started = true;
      if (tiny) tiny.src = imgUrl(source, 32, o.proxy);
      img.src = url;
      // Already in cache: show at once without the fade.
      if (img.complete && img.naturalWidth > 0) {
        box.classList.add("is-instant", "is-loaded");
        setState("loaded");
        if (tiny) { tiny.remove(); tiny = null; }
      }
    };
    if (!o.defer) ctl.load();
    return box;
  }

  const api = { photo, create: photo, imgUrl, noPhotoTile };
  // Allow FujiLit.components.photo(opts) as well as .photo(opts)
  const callable = Object.assign(function (opts) { return photo(opts); }, api);

  window.FujiLitKit = window.FujiLitKit || {};
  window.FujiLitKit.photo = callable;
  function register() {
    const F = window.FujiLit;
    if (!F) return;
    F.components = F.components || {};
    F.components.photo = callable;
  }
  register();
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", register);
})();
