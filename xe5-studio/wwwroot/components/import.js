/* FujiLit screenshot import. Plain JS; all dynamic text via textContent.
 *
 * Three ways in: drop image files anywhere on the window, paste an image (Ctrl+V, e.g. after Win+Shift+S),
 * or the file picker (components.import.open(), Ctrl+O, or the title bar button this file mounts).
 * Images go to POST /api/import/image (multipart, field "files", one part per image), which answers
 *   { recipes: [{ recipe, lowConfidence: [field], rawText, name, imageIndex }], errors: [string | { imageIndex, message }] }.
 * Demo (?mock=1): mock/import.json stands in. Then a review sheet: the screenshot beside an editable recipe form.
 *
 * Bridge: FujiLit.components.import = { open(), importFiles(files), button() }.
 */
(function () {
  "use strict";
  const FL = window.FujiLit;
  if (!FL) return;
  const { h, api, toast, openSheet, closeSheet } = FL;

  // ------------------------------------------------------------------ domain (API.md "Recipe")
  const FILM_SIMS = ["Provia/Standard", "Velvia/Vivid", "Astia/Soft", "Classic Chrome", "Reala Ace", "Pro Neg. Hi", "Pro Neg. Std",
    "Classic Neg.", "Nostalgic Neg.", "Eterna/Cinema", "Eterna Bleach Bypass", "Acros", "Acros+Ye", "Acros+R", "Acros+G",
    "Monochrome", "Monochrome+Ye", "Monochrome+R", "Monochrome+G", "Sepia"];
  const OWS = ["Off", "Weak", "Strong"];
  const WB_MODES = ["Auto", "Auto White Priority", "Auto Ambience Priority", "Kelvin", "Daylight", "Shade",
    "Fluorescent 1", "Fluorescent 2", "Fluorescent 3", "Incandescent", "Underwater"];
  const DR = ["DR-Auto", "DR100", "DR200", "DR400"];
  const DR_LABELS = { "DR-Auto": "Auto", DR100: "100", DR200: "200", DR400: "400" };
  const RECIPE_FIELDS = ["filmSim", "monoWC", "monoMG", "grainRoughness", "grainSize", "colorChrome", "colorChromeFxBlue",
    "smoothSkin", "wbMode", "kelvin", "wbRed", "wbBlue", "dynamicRange", "dRangePriority", "highlight", "shadow",
    "color", "sharpness", "highIsoNR", "clarity"];
  const isMono = (s) => !!s && /^(Acros|Monochrome)/.test(s);
  const range = (min, max, step) => ({ min, max, step: step || 1 });

  // Form rows in the order the posts list settings. `when` hides rows that don't apply.
  const GROUPS = [
    { title: "Look", rows: [
      { key: "filmSim", label: "Film simulation", type: "select", options: FILM_SIMS },
      { key: "monoWC", label: "Monochromatic color, warm–cool", type: "step", ...range(-9, 9), when: (f) => isMono(f.filmSim) },
      { key: "monoMG", label: "Monochromatic color, magenta–green", type: "step", ...range(-9, 9), when: (f) => isMono(f.filmSim) },
      { key: "grainRoughness", label: "Grain effect", type: "seg", options: OWS },
      { key: "grainSize", label: "Grain size", type: "seg", options: ["Small", "Large"], when: (f) => f.grainRoughness && f.grainRoughness !== "Off" },
      { key: "colorChrome", label: "Color chrome effect", type: "seg", options: OWS },
      { key: "colorChromeFxBlue", label: "Color chrome FX blue", type: "seg", options: OWS },
      { key: "wbMode", label: "White balance", type: "select", options: WB_MODES },
      { key: "kelvin", label: "Color temperature", type: "step", ...range(2500, 10000, 100), when: (f) => f.wbMode === "Kelvin" },
      { key: "wbRed", label: "White balance shift, red", type: "step", ...range(-9, 9) },
      { key: "wbBlue", label: "White balance shift, blue", type: "step", ...range(-9, 9) },
      { key: "dynamicRange", label: "Dynamic range", type: "seg", options: DR, labels: DR_LABELS },
    ] },
    { title: "Tone", rows: [
      { key: "highlight", label: "Highlight", type: "step", ...range(-2, 4, 0.5) },
      { key: "shadow", label: "Shadow", type: "step", ...range(-2, 4, 0.5) },
      { key: "color", label: "Color", type: "step", ...range(-4, 4) },
      { key: "sharpness", label: "Sharpness", type: "step", ...range(-4, 4) },
      { key: "highIsoNR", label: "High ISO NR", type: "step", ...range(-4, 4) },
      { key: "clarity", label: "Clarity", type: "step", ...range(-5, 5) },
    ] },
  ];

  const MAX_FILES = 10;
  const IMAGE_TYPES = /^image\/(png|jpe?g|webp|bmp|gif)$/i;
  const reduceMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const uid = () => Math.random().toString(36).slice(2, 10);

  // ------------------------------------------------------------------ icons (24-unit grid, 1.6 stroke)
  const SVG_NS = "http://www.w3.org/2000/svg";
  function svg(body, size) {
    const t = document.createElement("template");
    const s = size || 18;
    // Constant markup only; never data.
    t.innerHTML = `<svg viewBox="0 0 24 24" width="${s}" height="${s}" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
    return t.content.firstChild;
  }
  const ICONS = {
    // A photo frame with an arrow rising out of it: "bring a picture in".
    importShot: '<path d="M14 4.5H6A1.5 1.5 0 0 0 4.5 6v12A1.5 1.5 0 0 0 6 19.5h12a1.5 1.5 0 0 0 1.5-1.5v-6"/><path d="m4.8 16.5 4.2-4.2 3 3 2-2 5.2 5.2"/><path d="M18.5 3.5v6M15.8 6.2l2.7-2.7 2.7 2.7"/>',
    minus: '<path d="M6 12h12"/>',
    plus: '<path d="M12 6v12M6 12h12"/>',
    check: '<path d="m5.5 12.5 4 4 9-9.5"/>',
    chevronLeft: '<path d="M14.5 5.5 8 12l6.5 6.5"/>',
    chevronRight: '<path d="M9.5 5.5 16 12l-6.5 6.5"/>',
    chevronDown: '<path d="M6 9.5 12 15.5l6-6"/>',
    textScan: '<path d="M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16"/><path d="M8 9.5h8M8 12.5h8M8 15.5h5"/>',
    pencil: '<path d="M14.5 5.5l4 4L9 19H5v-4z"/><path d="m12.5 7.5 4 4"/>',
  };
  const icon = (n, s) => svg(ICONS[n] || "", s);
  void SVG_NS;

  // ------------------------------------------------------------------ session state
  let session = null;          // { id, files, urls, entries, index, abort }
  let pickerInput = null;

  function sheetEl() { return document.getElementById("sheet"); }
  function sheetLayer() { return document.getElementById("sheet-layer"); }
  function ourSheetOpen() { const l = sheetLayer(), s = sheetEl(); return !!(l && !l.hidden && s && s.querySelector(".fl-imp")); }
  function otherSheetOpen() { const l = sheetLayer(); return !!(l && !l.hidden) && !ourSheetOpen(); }

  function endSession() {
    if (!session) return;
    try { session.abort && session.abort.abort(); } catch (_) { /* ignore */ }
    session.urls.forEach((u) => URL.revokeObjectURL(u));
    session = null;
  }

  // ------------------------------------------------------------------ intake
  function imageFilesFrom(list) {
    const all = [...(list || [])].filter((f) => f && f.kind !== "string");
    const files = all.map((f) => (typeof f.getAsFile === "function" ? f.getAsFile() : f)).filter(Boolean);
    return { images: files.filter((f) => IMAGE_TYPES.test(f.type || "")), others: files.filter((f) => !IMAGE_TYPES.test(f.type || "")) };
  }

  /** importFiles(FileList | File[]) — the one door every path goes through. */
  function importFiles(list) {
    const { images, others } = imageFilesFrom(list);
    if (!images.length) {
      toast(others.length ? "FujiLit can't read that file. Try a PNG or JPG screenshot." : "There's no picture to read.");
      return;
    }
    if (otherSheetOpen()) { toast("Finish what's open first, then try again."); return; }
    let files = images;
    if (files.length > MAX_FILES) { files = files.slice(0, MAX_FILES); toast(`FujiLit reads ${MAX_FILES} pictures at a time. Reading the first ${MAX_FILES}.`); }
    else if (others.length) toast("Skipped files that aren't pictures.");
    endSession();
    const s = { id: uid(), files, urls: files.map((f) => URL.createObjectURL(f)), entries: [], index: 0, abort: new AbortController() };
    session = s;
    showReading(s);
    read(s).then(async (data) => {
      if (session !== s || !ourSheetOpen()) return;
      s.crops = await Promise.all(s.urls.map((u, i) => regionFromResult(data, i) || findPhoto(u).catch(() => null)));
      if (session !== s || !ourSheetOpen()) return;
      s.entries = buildEntries(s, data);
      s.index = 0;
      showReview(s);
    });
  }

  function ensurePicker() {
    if (!pickerInput) {
      pickerInput = h("input", { type: "file", accept: "image/png,image/jpeg,image/webp,image/bmp,image/gif", multiple: true, hidden: true, "aria-hidden": "true", tabindex: "-1" });
      pickerInput.addEventListener("change", () => { const f = [...pickerInput.files]; pickerInput.value = ""; if (f.length) { closeChooser({ importing: true }); importFiles(f); } });
      document.body.appendChild(pickerInput);
    }
    return pickerInput;
  }
  function pickFiles() { ensurePicker().click(); }

  // Instagram-style chooser: a big drop box you can drag onto or click to browse.
  // File drags while it is open are handled by the window listeners below (one drop path, no overlay on top).
  let chooser = null, chooserReturn = null;
  const chooserZone = () => (chooser ? chooser.querySelector(".fl-imp-zone") : null);
  function closeChooser(opts) {
    if (!chooser) return;
    const c = chooser; chooser = null;
    document.removeEventListener("keydown", chooserKeys, true);
    c.classList.remove("is-open");
    c.classList.add("is-closing");
    c.setAttribute("aria-hidden", "true");
    setTimeout(() => c.remove(), reduceMotion() ? 0 : 200);
    const back = chooserReturn; chooserReturn = null;
    // When an import starts, the reading sheet takes focus instead.
    if (!(opts && opts.importing) && back && back.isConnected && typeof back.focus === "function") back.focus({ preventScroll: true });
  }
  function chooserKeys(e) {
    if (!chooser) return;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeChooser(); return; }
    if (e.key === "Tab") { // keep focus inside the card
      const f = [...chooser.querySelectorAll(".fl-imp-chooser-card button")];
      if (!f.length) return;
      const i = f.indexOf(document.activeElement);
      const n = e.shiftKey ? (i <= 0 ? f.length - 1 : i - 1) : (i < 0 || i === f.length - 1 ? 0 : i + 1);
      e.preventDefault(); f[n].focus();
    }
  }
  function open() {
    if (otherSheetOpen()) { toast("Finish what's open first, then try again."); return; }
    if (chooser) { const z = chooserZone(); if (z) z.focus(); return; }
    chooserReturn = document.activeElement;
    const zone = h("button", { class: "fl-imp-zone", type: "button", "aria-describedby": "fl-imp-zone-sub" },
      h("span", { class: "fl-imp-zone-icon" }, icon("importShot", 56)),
      h("span", { class: "fl-imp-zone-title", text: "Drag screenshots here" }),
      h("span", { class: "fl-imp-zone-sub", id: "fl-imp-zone-sub", text: "Settings cards from TikTok, Instagram or Fuji X Weekly. Several at once is fine." }),
      h("span", { class: "fl-imp-zone-cta btn btn-accent btn-lg", text: "Select from computer" }));
    zone.addEventListener("click", () => pickFiles());
    const card = h("div", { class: "fl-imp-chooser-card", role: "dialog", "aria-modal": "true", "aria-labelledby": "fl-imp-chooser-title" },
      h("div", { class: "fl-imp-chooser-head" },
        h("h2", { id: "fl-imp-chooser-title", class: "fl-imp-chooser-title", text: "Import a sim from a screenshot" }),
        h("button", { class: "fl-imp-chooser-x", type: "button", "aria-label": "Close", onclick: () => closeChooser() },
          svg('<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>', 18))),
      zone,
      h("p", { class: "fl-imp-chooser-foot", text: "Or copy a screenshot with Win+Shift+S and press Ctrl+V anywhere in FujiLit." }));
    chooser = h("div", { class: "fl-imp-chooser" }, h("div", { class: "fl-imp-chooser-scrim", onclick: () => closeChooser() }), card);
    document.body.appendChild(chooser);
    document.addEventListener("keydown", chooserKeys, true);
    zone.focus({ preventScroll: true });
    // Commit the closed state with a forced style flush, then open (no rAF: it can stall in a hidden WebView).
    void chooser.offsetWidth;
    chooser.classList.add("is-open");
  }

  // ------------------------------------------------------------------ reading
  async function read(s) {
    const signal = s.abort.signal;
    try {
      if (FL.demo) {
        const res = await fetch("mock/import.json", { cache: "no-store", signal });
        const data = await res.json();
        await new Promise((r) => setTimeout(r, 900 + 350 * Math.min(s.files.length - 1, 3)));
        // Demo: the sample result belongs to the first picture; any others show the "couldn't read" path.
        const extra = data._mockUnreadRawText || "";
        data.recipes = (data.recipes || []).filter((r) => (r.imageIndex | 0) === 0);
        for (let i = 1; i < s.files.length; i++) data.recipes.push({ imageIndex: i, recipe: null, lowConfidence: [], rawText: extra, name: null });
        return data;
      }
      const form = new FormData();
      s.files.forEach((f, i) => form.append("files", f, f.name || `screenshot-${i + 1}.png`));
      const res = await fetch("/api/import/image", { method: "POST", body: form, signal, headers: { Accept: "application/json" } });
      let data = null;
      try { data = await res.json(); } catch (_) { /* empty body */ }
      // Never a status code or a raw service message (review P2-11): the shell's friendlyError, else a plain line.
      if (!res.ok) {
        const err = { status: res.status, data, message: (data && typeof data.error === "string") ? data.error : "" };
        return { recipes: [], errors: [friendly(err, "read the screenshot", "Couldn't read the screenshot. Try again.")] };
      }
      return data || { recipes: [], errors: [] };
    } catch (e) {
      if (e && e.name === "AbortError") return { recipes: [], errors: [] };
      return { recipes: [], errors: ["FujiLit's reader isn't answering. Make sure FujiLit is running, then try again."] };
    }
  }

  function hasSettings(recipe) { return !!recipe && RECIPE_FIELDS.some((k) => recipe[k] !== null && recipe[k] !== undefined && recipe[k] !== ""); }

  function blankRecipe() { const r = {}; RECIPE_FIELDS.forEach((k) => (r[k] = null)); return r; }

  function buildEntries(s, data) {
    const n = s.files.length;
    const recipes = Array.isArray(data && data.recipes) ? data.recipes : [];
    const errors = Array.isArray(data && data.errors) ? data.errors : [];
    const errFor = (i) => errors.map((e) => (typeof e === "string" ? (n === 1 || e ? { imageIndex: null, message: e } : null) : e))
      .filter((e) => e && (e.imageIndex == null || Number(e.imageIndex) === i)).map((e) => e.message || e.error || String(e))[0] || null;
    const entries = [];
    for (let i = 0; i < n; i++) {
      const mine = recipes.filter((r) => Math.min(Math.max(Number(r.imageIndex) || 0, 0), n - 1) === i);
      const make = (r) => {
        const ok = hasSettings(r && r.recipe);
        const form = Object.assign(blankRecipe(), ok ? clone(r.recipe) : {});
        const notes = (r && (r.notes || (r.recipe && r.recipe.notes))) || "";
        delete form.notes; delete form.name; delete form.id;
        return {
          uid: uid(), imageIndex: i, readOk: ok, manual: false, notes: String(notes),
          useCrop: !!(s.crops && s.crops[i]),
          name: (r && (r.name || (r.recipe && r.recipe.name))) || "",
          form, low: new Set(ok && Array.isArray(r.lowConfidence) ? r.lowConfidence : []),
          rawText: (r && r.rawText) || "", error: errFor(i),
          savedId: null, savedSnap: null, inBag: false, nameError: false,
        };
      };
      if (mine.length) mine.forEach((r) => entries.push(make(r)));
      else entries.push(make(null));
    }
    return entries;
  }

  // ------------------------------------------------------------------ image helpers (data URLs survive restarts; blob URLs don't)
  function loadImg(src) {
    return new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = src; });
  }
  /** crop: { x, y, w, h } as fractions of the image (0..1), or null for the whole picture. */
  async function downscale(src, max, q, crop) {
    const im = await loadImg(src);
    const W = im.naturalWidth, H = im.naturalHeight;
    const sx = crop ? crop.x * W : 0, sy = crop ? crop.y * H : 0, sw = crop ? crop.w * W : W, sh = crop ? crop.h * H : H;
    const k = Math.min(1, max / Math.max(sw, sh));
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(sw * k));
    c.height = Math.max(1, Math.round(sh * k));
    const g = c.getContext("2d");
    g.fillStyle = "#0b0b0a"; g.fillRect(0, 0, c.width, c.height);
    g.drawImage(im, sx, sy, sw, sh, 0, 0, c.width, c.height);
    return c.toDataURL("image/jpeg", q);
  }
  const cropOf = (s, e) => (e.useCrop && s.crops ? s.crops[e.imageIndex] : null);
  async function photoFor(s, e) {
    const key = e.useCrop ? "c" : "w";
    if (e.photoKey !== key) { e.photo = await downscale(s.urls[e.imageIndex], 1600, 0.85, cropOf(s, e)); e.photoKey = key; }
    return e.photo;
  }
  async function thumbFor(s, e) {
    const key = e.useCrop ? "c" : "w";
    if (e.thumbKey !== key) { e.thumb = await downscale(s.urls[e.imageIndex], 320, 0.8, cropOf(s, e)); e.thumbKey = key; }
    return e.thumb;
  }

  /** The reader may say where the sample photo is: photoRegion {x,y,w,h} as fractions, or pixels with the image size. */
  function regionFromResult(data, i) {
    const r = ((data && data.recipes) || []).find((x) => (Number(x.imageIndex) || 0) === i && x.photoRegion);
    const p = r && r.photoRegion;
    if (!p || !(p.w > 0 && p.h > 0)) return null;
    if (p.w <= 1 && p.h <= 1) return { x: p.x || 0, y: p.y || 0, w: p.w, h: p.h };
    if (p.imageWidth && p.imageHeight) return { x: p.x / p.imageWidth, y: p.y / p.imageHeight, w: p.w / p.imageWidth, h: p.h / p.imageHeight };
    return null;
  }

  /**
   * Find the sample photo inside a recipe card: the background is read from the corners, text is thin and sparse,
   * a photo is a dense block. Returns the densest block as fractions, or null when the picture is the photo itself.
   */
  async function findPhoto(src) {
    const im = await loadImg(src);
    const S = 160;
    const k = S / Math.max(im.naturalWidth, im.naturalHeight);
    const w = Math.max(8, Math.round(im.naturalWidth * k)), hgt = Math.max(8, Math.round(im.naturalHeight * k));
    const c = document.createElement("canvas"); c.width = w; c.height = hgt;
    const g = c.getContext("2d", { willReadFrequently: true });
    g.drawImage(im, 0, 0, w, hgt);
    const px = g.getImageData(0, 0, w, hgt).data;
    const at = (x, y) => { const o = (y * w + x) * 4; return [px[o], px[o + 1], px[o + 2]]; };
    const corners = [at(1, 1), at(w - 2, 1), at(1, hgt - 2), at(w - 2, hgt - 2)];
    const bg = [0, 1, 2].map((ch) => corners.map((p) => p[ch]).sort((a, b) => a - b)[1]);
    const spread = Math.max(...corners.map((p) => Math.abs(p[0] - bg[0]) + Math.abs(p[1] - bg[1]) + Math.abs(p[2] - bg[2])));
    if (spread > 60) return null; // no plain card ground: treat the whole picture as the photo
    const mask = new Uint8Array(w * hgt);
    for (let y = 0; y < hgt; y++) for (let x = 0; x < w; x++) {
      const p = at(x, y);
      mask[y * w + x] = Math.abs(p[0] - bg[0]) + Math.abs(p[1] - bg[1]) + Math.abs(p[2] - bg[2]) > 70 ? 1 : 0;
    }
    const run = (dens, thr) => { // longest run of indices whose density passes thr
      let best = [0, -1], s0 = -1;
      for (let i = 0; i <= dens.length; i++) {
        if (i < dens.length && dens[i] >= thr) { if (s0 < 0) s0 = i; }
        else if (s0 >= 0) { if (i - 1 - s0 > best[1] - best[0]) best = [s0, i - 1]; s0 = -1; }
      }
      return best;
    };
    const colD = []; for (let x = 0; x < w; x++) { let n = 0; for (let y = 0; y < hgt; y++) n += mask[y * w + x]; colD.push(n / hgt); }
    const [x0, x1] = run(colD, 0.3);
    if (x1 < x0) return null;
    const rowD = []; for (let y = 0; y < hgt; y++) { let n = 0; for (let x = x0; x <= x1; x++) n += mask[y * w + x]; rowD.push(n / (x1 - x0 + 1)); }
    const [y0, y1] = run(rowD, 0.75);
    if (y1 < y0) return null;
    const box = { x: x0 / w, y: y0 / hgt, w: (x1 - x0 + 1) / w, h: (y1 - y0 + 1) / hgt };
    const area = box.w * box.h;
    if (area < 0.1 || area > 0.85 || box.w / box.h > 4 || box.h / box.w > 4) return null;
    return box;
  }

  // ------------------------------------------------------------------ the reading sheet
  function showReading(s) {
    const shown = s.urls.slice(0, 3);
    const many = s.files.length > 1;
    openSheet(() => [
      h("div", { class: "fl-imp fl-imp-reading" },
        h("div", { class: "sheet-head" },
          h("h2", { class: "sheet-title", id: "sheet-title", text: many ? `Reading ${s.files.length} screenshots` : "Reading your screenshot" }),
          h("p", { class: "sheet-sub", text: "Looking for the settings. This takes a few seconds and stays on your computer." })),
        h("div", { class: "fl-imp-scan-row", role: "status", "aria-label": "Reading" },
          shown.map((u, i) => h("figure", { class: "fl-imp-scan", style: { animationDelay: `${i * 120}ms` } },
            h("div", { class: "fl-imp-scan-frame" },
              h("img", { src: u, alt: "" }),
              h("span", { class: "fl-imp-scan-line", style: { animationDelay: `${i * 220}ms` } })),
            h("figcaption", { class: "fl-imp-strip" },
              h("span", { class: "edge fl-imp-edge", text: "READING" }),
              h("span", { class: "edge fl-imp-edge fl-imp-edge-end", text: many ? `${i + 1} OF ${s.files.length}` : "" })))),
          s.files.length > 3 ? h("span", { class: "caption fl-imp-more", text: `and ${s.files.length - 3} more` }) : null),
        h("div", { class: "sheet-foot" },
          h("span", { class: "grow" }),
          h("button", { class: "btn", type: "button", autofocus: true, onclick: () => { endSession(); closeSheet(); } }, "Cancel"))),
    ], { wide: true });
    tagSheet("fl-imp-sheet-reading");
  }

  function tagSheet(cls) {
    const el = sheetEl();
    if (!el) return;
    el.classList.remove("fl-imp-sheet-reading", "fl-imp-sheet-review");
    el.classList.add(cls);
  }

  // ------------------------------------------------------------------ the review sheet
  function showReview(s, focusKey) {
    const e = s.entries[s.index];
    openSheet(() => [buildReview(s, e)], { wide: true });
    tagSheet("fl-imp-sheet-review");
    if (focusKey) restoreFocus(focusKey);
  }

  function restoreFocus(key) {
    const el = sheetEl() && sheetEl().querySelector(`[data-fkey="${CSS.escape(key)}"]`);
    if (el) setTimeout(() => el.focus({ preventScroll: true }), 35);
  }

  /** Re-render only the form column (keeps the screenshot and scroll position). */
  function refresh(s, focusKey) {
    const root = sheetEl() && sheetEl().querySelector(".fl-imp-review");
    if (!root) return;
    const e = s.entries[s.index];
    const formCol = root.querySelector(".fl-imp-formcol");
    const top = formCol ? formCol.scrollTop : 0;
    const fresh = buildReview(s, e);
    root.replaceWith(fresh);
    const nf = fresh.querySelector(".fl-imp-formcol");
    if (nf) nf.scrollTop = top;
    if (focusKey) { const el = fresh.querySelector(`[data-fkey="${CSS.escape(focusKey)}"]`); if (el) el.focus({ preventScroll: true }); }
  }

  function buildReview(s, e) {
    const many = s.entries.length > 1;
    const showForm = e.readOk || e.manual;
    const title = !showForm ? "FujiLit couldn't read the settings in this image" : e.manual ? "Enter the settings" : "Check the settings";
    const unreadLine = "The text may be too small, blurry or covered. Here's what FujiLit could make out.";
    const sub = !showForm ? (e.error ? friendly({ message: String(e.error) }, "read this image", unreadLine) || unreadLine : unreadLine)
      : e.manual ? "Type the settings from the screenshot. Leave anything you can't see as it is."
      : e.low.size ? `FujiLit read this from your screenshot. ${e.low.size === 1 ? "One setting needs" : `${e.low.size} settings need`} a second look.`
      : "FujiLit read this from your screenshot. Fix anything that looks off.";

    const head = h("div", { class: "sheet-head fl-imp-head" },
      h("div", { class: "fl-imp-head-text" },
        h("h2", { class: "sheet-title", id: "sheet-title", text: title }),
        h("p", { class: "sheet-sub", text: sub })),
      many ? pager(s) : null);

    const main = h("div", { class: "fl-imp-main" + (showForm ? "" : " is-unread") },
      shotColumn(s, e),
      h("div", { class: "fl-imp-formcol" }, showForm ? recipeForm(s, e) : unreadPanel(s, e), rawDisclosure(e)));

    return h("div", { class: "fl-imp fl-imp-review" }, head, main, footer(s, e, showForm));
  }

  function pager(s) {
    const go = (d) => { const n = s.entries.length; s.index = (s.index + d + n) % n; refresh(s, d < 0 ? "pager:prev" : "pager:next"); };
    return h("div", { class: "fl-imp-pager", role: "group", "aria-label": "Sims found" },
      h("button", { class: "icon-btn", type: "button", "aria-label": "Previous sim", "data-fkey": "pager:prev", onclick: () => go(-1) }, icon("chevronLeft")),
      h("span", { class: "fl-imp-pager-text", "aria-live": "polite", text: `${s.index + 1} of ${s.entries.length}` }),
      h("button", { class: "icon-btn", type: "button", "aria-label": "Next sim", "data-fkey": "pager:next", onclick: () => go(1) }, icon("chevronRight")));
  }

  function shotColumn(s, e) {
    const filmSim = e.form.filmSim;
    const tab = FL.components.stock && typeof FL.components.stock.tab === "function" ? safeEl(() => FL.components.stock.tab(filmSim)) : null;
    return h("div", { class: "fl-imp-shotcol" },
      h("div", { class: "fl-imp-shot" }, h("img", { src: s.urls[e.imageIndex], alt: `Screenshot ${e.imageIndex + 1}` })),
      h("div", { class: "fl-imp-strip" },
        filmSim ? (tab || FL.stockTab(filmSim)) : null,
        h("span", { class: "edge fl-imp-edge", text: filmSim ? filmSim.toUpperCase() : "SCREENSHOT" }),
        h("span", { class: "edge fl-imp-edge fl-imp-edge-end", text: s.files.length > 1 ? `${e.imageIndex + 1} OF ${s.files.length}` : "" })),
      photoChoice(s, e));
  }

  /** When a sample photo was found in the card, show it and let the person use the whole screenshot instead. */
  function photoChoice(s, e) {
    const crop = s.crops && s.crops[e.imageIndex];
    if (!crop) return null;
    const thumb = h("span", { class: "fl-imp-pick-thumb" });
    const img = h("img", { alt: "" });
    thumb.append(img);
    if (e.useCrop) {
      // Show the crop by positioning the full image inside a small window.
      img.src = s.urls[e.imageIndex];
      img.style.width = `${100 / crop.w}%`;
      img.style.height = `${100 / crop.h}%`;
      img.style.left = `${-crop.x / crop.w * 100}%`;
      img.style.top = `${-crop.y / crop.h * 100}%`;
      thumb.style.aspectRatio = String(Math.max(0.5, Math.min(2, crop.w / crop.h * (e.aspect || 1))));
    } else { img.src = s.urls[e.imageIndex]; img.classList.add("is-whole"); }
    if (!e.aspect) loadImg(s.urls[e.imageIndex]).then((im) => { e.aspect = im.naturalWidth / im.naturalHeight; thumb.style.aspectRatio = e.useCrop ? String(Math.max(0.5, Math.min(2, crop.w / crop.h * e.aspect))) : ""; }).catch(() => {});
    return h("div", { class: "fl-imp-pick" },
      thumb,
      h("div", { class: "fl-imp-pick-text" },
        h("span", { class: "fl-imp-pick-title", text: "Sim photo" }),
        h("span", { class: "caption", text: e.useCrop ? "The photo from the screenshot" : "The whole screenshot" })),
      h("button", { class: "btn btn-plain fl-imp-pick-btn", type: "button", "data-fkey": "photo",
        onclick: () => { e.useCrop = !e.useCrop; refreshShot(s, e); } }, e.useCrop ? "Use whole screenshot" : "Use just the photo"));
  }
  function refreshShot(s, e) {
    const col = sheetEl() && sheetEl().querySelector(".fl-imp-shotcol");
    if (!col) return;
    const fresh = shotColumn(s, e);
    col.replaceWith(fresh);
    const b = fresh.querySelector('[data-fkey="photo"]'); if (b) b.focus({ preventScroll: true });
    syncFooter(s, e);
  }
  function safeEl(fn) { try { const el = fn(); return el instanceof Node ? el : null; } catch (_) { return null; } }

  function unreadPanel(s, e) {
    return h("div", { class: "fl-imp-unread" },
      h("span", { class: "fl-imp-unread-icon" }, icon("textScan", 28)),
      h("p", { class: "fl-imp-unread-text", text: "Recipe posts usually list each setting on its own line. A sharper screenshot of the caption or the settings card often works better." }),
      h("button", { class: "btn btn-accent", type: "button", autofocus: true, "data-fkey": "manual", onclick: () => { e.manual = true; refresh(s, "name"); } },
        icon("pencil", 16), "Enter it yourself"));
  }

  function rawDisclosure(e) {
    const d = h("details", { class: "fl-imp-raw" },
      h("summary", { class: "fl-imp-raw-sum" }, h("span", { text: "What FujiLit read" }), icon("chevronDown", 16)),
      e.rawText ? h("p", { class: "fl-imp-raw-text", text: e.rawText }) : h("p", { class: "caption", text: "FujiLit didn't find any text in this image." }));
    if (!e.readOk && !e.manual) d.open = true;
    return d;
  }

  // ---------------------------------------------------------------- form
  function recipeForm(s, e) {
    const set = (key, v, fkey) => {
      e.form[key] = v;
      e.low.delete(key);
      if (key === "grainRoughness" && v === "Off") e.form.grainSize = null;
      if (key === "wbMode" && v !== "Kelvin") e.form.kelvin = null;
      if (key === "wbMode" && v === "Kelvin" && e.form.kelvin == null) e.form.kelvin = 5500;
      if (key === "filmSim" && !isMono(v)) { e.form.monoWC = null; e.form.monoMG = null; }
      refresh(s, fkey || key);
    };

    const nameInput = h("input", { class: "text-input fl-imp-name", id: "fl-imp-name", type: "text", value: e.name, maxlength: "60",
      autocomplete: "off", spellcheck: "false", "data-fkey": "name", autofocus: true,
      "aria-invalid": e.nameError ? "true" : null, "aria-describedby": e.nameError ? "fl-imp-name-err" : null,
      placeholder: "Give it a name" });
    nameInput.addEventListener("input", () => {
      e.name = nameInput.value;
      e.low.delete("name");
      if (e.nameError && e.name.trim()) { e.nameError = false; const er = document.getElementById("fl-imp-name-err"); if (er) er.remove(); nameInput.removeAttribute("aria-invalid"); }
      const tag = nameInput.closest(".fl-imp-namefield").querySelector(".tag-caution"); if (tag) tag.remove();
      syncFooter(s, e);
    });
    const nameField = h("div", { class: "field fl-imp-namefield" },
      h("div", { class: "fl-imp-label-row" }, h("label", { for: "fl-imp-name", text: "Name" }), e.low.has("name") ? checkTag() : null),
      nameInput,
      e.nameError ? h("p", { class: "caption inline-error", id: "fl-imp-name-err", text: "Give it a name so you can find it later." }) : null);

    const groups = GROUPS.map((g) => h("section", { class: "fl-imp-group", "aria-label": g.title },
      h("h3", { class: "fl-imp-group-title", text: g.title }),
      h("div", { class: "fl-imp-list" },
        g.rows.filter((r) => !r.when || r.when(e.form)).map((r) => formRow(e, r, set)))));

    const notesInput = h("textarea", { class: "text-input fl-imp-notes", id: "fl-imp-notes", rows: "2", maxlength: "500", "data-fkey": "notes",
      placeholder: "Filters, lens, anything the post says to do by hand" });
    notesInput.value = e.notes;
    const fit = () => { notesInput.style.height = "auto"; notesInput.style.height = Math.min(160, notesInput.scrollHeight + 2) + "px"; };
    notesInput.addEventListener("input", () => { e.notes = notesInput.value; fit(); syncFooter(s, e); });
    requestAnimationFrame(fit);
    const notesField = h("div", { class: "field fl-imp-notesfield" },
      h("label", { for: "fl-imp-notes", text: "Notes" }), notesInput);

    return h("div", { class: "fl-imp-form" }, nameField, notesField, groups);
  }

  function checkTag() { return h("span", { class: "tag tag-caution", text: "Check this" }); }

  function formRow(e, r, set) {
    const id = "fl-imp-f-" + r.key;
    const low = e.low.has(r.key);
    const control = r.type === "select" ? selectControl(e, r, set, id) : r.type === "seg" ? segControl(e, r, set, id) : stepControl(e, r, set, id);
    return h("div", { class: "fl-imp-row" + (low ? " is-low" : "") + (e.form[r.key] == null ? " is-empty" : "") },
      h("div", { class: "fl-imp-row-label" },
        h("span", { class: "fl-imp-label", id: id + "-l", text: r.label }),
        low ? checkTag() : null),
      control);
  }

  function selectControl(e, r, set, id) {
    const sel = h("select", { class: "fl-imp-select", id, "aria-labelledby": id + "-l", "data-fkey": r.key });
    if (e.form[r.key] == null) sel.append(h("option", { value: "", text: "Not read, choose one" }));
    const opts = r.options.slice();
    if (e.form[r.key] != null && !opts.includes(e.form[r.key])) opts.unshift(e.form[r.key]);
    for (const o of opts) sel.append(h("option", { value: o, text: o }));
    sel.value = e.form[r.key] == null ? "" : e.form[r.key];
    sel.addEventListener("change", () => set(r.key, sel.value || null));
    return h("div", { class: "fl-imp-select-wrap" }, sel, icon("chevronDown", 14));
  }

  function segControl(e, r, set, id) {
    const cur = e.form[r.key];
    const opts = r.options;
    const focusIdx = Math.max(0, opts.indexOf(cur));
    const group = h("div", { class: "fl-seg fl-imp-seg", role: "radiogroup", "aria-labelledby": id + "-l" });
    opts.forEach((o, i) => {
      const b = h("button", { type: "button", class: "fl-seg-btn", role: "radio", "aria-checked": String(cur === o),
        tabindex: i === focusIdx ? "0" : "-1", "data-fkey": `${r.key}:${o}`, text: (r.labels && r.labels[o]) || o,
        "aria-label": r.labels ? o : null,
        onclick: () => { if (cur !== o) set(r.key, o, `${r.key}:${o}`); } });
      b.addEventListener("keydown", (ev) => {
        const d = ev.key === "ArrowRight" || ev.key === "ArrowDown" ? 1 : ev.key === "ArrowLeft" || ev.key === "ArrowUp" ? -1 : 0;
        if (!d) return;
        ev.preventDefault();
        const n = opts[(i + d + opts.length) % opts.length];
        set(r.key, n, `${r.key}:${n}`);
      });
      group.append(b);
    });
    return group;
  }

  function stepControl(e, r, set, id) {
    const v = e.form[r.key];
    const fmt = (x) => (x == null ? "Not read" : r.key === "kelvin" ? `${x}K` : FL.signed(x));
    const clamp = (x) => Math.min(r.max, Math.max(r.min, Math.round(x / r.step) * r.step));
    const start = r.key === "kelvin" ? 5500 : Math.min(r.max, Math.max(r.min, 0));
    const bump = (d) => set(r.key, v == null ? start : clamp(v + d * r.step), r.key);
    const rangeText = `range ${fmt(r.min)} to ${fmt(r.max)}`;
    const box = h("div", { class: "fl-imp-step-val", role: "spinbutton", tabindex: "0", id, "data-fkey": r.key,
      "aria-labelledby": id + "-l", "aria-valuemin": String(r.min), "aria-valuemax": String(r.max),
      "aria-valuenow": v == null ? null : String(v), "aria-valuetext": v == null ? `Not read, ${rangeText}` : `${fmt(v)}, ${rangeText}`,
      text: fmt(v) });
    box.addEventListener("keydown", (ev) => {
      const k = ev.key;
      if (k === "ArrowUp" || k === "ArrowRight") { ev.preventDefault(); bump(1); }
      else if (k === "ArrowDown" || k === "ArrowLeft") { ev.preventDefault(); bump(-1); }
      else if (k === "PageUp") { ev.preventDefault(); set(r.key, clamp((v == null ? start : v) + r.step * 4), r.key); }
      else if (k === "PageDown") { ev.preventDefault(); set(r.key, clamp((v == null ? start : v) - r.step * 4), r.key); }
      else if (k === "Home") { ev.preventDefault(); set(r.key, r.min, r.key); }
      else if (k === "End") { ev.preventDefault(); set(r.key, r.max, r.key); }
      else if (k === "Delete" || k === "Backspace") { ev.preventDefault(); if (v != null) set(r.key, null, r.key); }
    });
    return h("div", { class: "fl-imp-step" },
      h("button", { type: "button", class: "fl-imp-step-btn", tabindex: "-1", "aria-label": "Lower", disabled: v != null && v <= r.min, onclick: () => bump(-1) }, icon("minus", 16)),
      box,
      h("button", { type: "button", class: "fl-imp-step-btn", tabindex: "-1", "aria-label": "Raise", disabled: v != null && v >= r.max, onclick: () => bump(1) }, icon("plus", 16)));
  }

  // ---------------------------------------------------------------- footer and actions
  const snap = (e) => JSON.stringify([e.name.trim(), e.notes.trim(), e.useCrop, e.form]);

  function footer(s, e, showForm) {
    const foot = h("div", { class: "sheet-foot fl-imp-foot" });
    const cancel = h("button", { class: "btn", type: "button", onclick: () => { endSession(); closeSheet(); } }, showForm ? "Cancel" : "Close");
    const another = h("button", { class: "btn btn-plain", type: "button", onclick: () => open() }, "Try another screenshot");
    if (!showForm) { foot.append(another, h("span", { class: "grow" }), cancel); return foot; }
    // Two actions (review P1-3): keep it (the heart; Favorites is the one way to keep a sim) or add it
    // to the Camera bag. Without the Favorites bridge the keep action falls back to the library save, worded the same ("Add to Favorites").
    const add = h("button", { class: "btn btn-accent fl-imp-add", type: "button", "data-fkey": "add", onclick: () => doAdd(s, e, add) });
    let keep;
    if (favoritesApi()) {
      keep = h("button", { class: "btn fl-imp-fav", type: "button", "data-fkey": "fav", onclick: () => doFavorite(s, e, keep) });
      paintFav(e, keep);
    } else {
      keep = h("button", { class: "btn fl-imp-save", type: "button", "data-fkey": "save", onclick: () => doSave(s, e, keep) });
    }
    foot.append(cancel, h("span", { class: "grow" }), keep, add);
    paintActions(e, keep.classList.contains("fl-imp-save") ? keep : null, add);
    return foot;
  }

  // Favorites (another package): used only when FujiLit.favorites exposes add() or toggle().
  function favoritesApi() {
    const f = FL.favorites;
    return f && (typeof f.add === "function" || typeof f.toggle === "function") ? f : null;
  }
  function paintFav(e, btn) {
    const heart = svg('<path d="M12 19.5s-7-4.3-7-9.4A3.9 3.9 0 0 1 12 7.8a3.9 3.9 0 0 1 7 2.3c0 5.1-7 9.4-7 9.4z"/>', 16);
    if (e.faved) heart.classList.add("is-on");
    btn.replaceChildren(heart, document.createTextNode(e.faved ? "In Favorites" : "Add to Favorites"));
    btn.classList.toggle("is-faved", !!e.faved);
    btn.disabled = !!e.faved;
  }
  function friendly(err, what, fallback) {
    try { if (typeof FL.friendlyError === "function") { const m = FL.friendlyError(err, what); if (m) return m; } } catch (_) { /* below */ }
    const m = err && err.message;
    return m && !/^(HTTP|mock:)|\(\d{3}\)|service returned/i.test(m) ? m : fallback;
  }
  async function simFor(s, e, big) {
    let photo = null;
    try { photo = big ? await photoFor(s, e) : await thumbFor(s, e); } catch (_) { /* stock tile */ }
    let thumb = photo;
    if (big) { try { thumb = await thumbFor(s, e); } catch (_) { /* same */ } }
    return { id: "import:" + (e.savedId && e.savedId !== "saved" ? e.savedId : e.uid), name: e.name.trim(), filmSim: e.form.filmSim,
      recipe: recipeOut(e), images: photo ? [{ src: photo, thumb: thumb || photo }] : [], author: null, source: "Screenshot", notes: e.notes.trim() };
  }
  async function doFavorite(s, e, btn) {
    const f = favoritesApi();
    if (!f || !requireName(s, e)) return;
    busy(btn, true);
    try {
      const sim = await simFor(s, e, true);
      await (typeof f.add === "function" ? f.add(sim) : f.toggle(sim));
      e.faved = true;
    } catch (err) { toast(friendly(err, "add this to Favorites", "Couldn't add this to Favorites. Try again.")); }
    finally { if (session === s && ourSheetOpen()) { busy(btn, false); paintFav(e, btn); } }
  }

  function paintActions(e, save, add) {
    if (save) {
      const savedClean = e.savedId && e.savedSnap === snap(e);
      save.replaceChildren(...(savedClean ? [icon("check", 16), document.createTextNode("In Favorites")] : [document.createTextNode(e.savedId ? "Save changes" : "Add to Favorites")]));
      save.disabled = !!savedClean;
    }
    add.replaceChildren(...(e.inBag ? [icon("check", 16), document.createTextNode("In Camera bag")] : [document.createTextNode("Add to Camera")]));
    add.classList.toggle("is-in-bag", !!e.inBag);
    add.disabled = !!e.inBag;
  }
  function syncFooter(s, e) {
    const root = sheetEl(); if (!root) return;
    const save = root.querySelector(".fl-imp-save"), add = root.querySelector(".fl-imp-add");
    if (add) paintActions(e, save, add);
  }

  function requireName(s, e) {
    if (e.name.trim()) return true;
    e.nameError = true;
    refresh(s, "name");
    return false;
  }

  function busy(btn, on) {
    if (on) { btn.dataset.w = btn.offsetWidth; btn.style.width = btn.offsetWidth + "px"; btn.replaceChildren(h("span", { class: "spinner fl-imp-spin" })); btn.disabled = true; btn.setAttribute("aria-busy", "true"); }
    else { btn.style.width = ""; btn.removeAttribute("aria-busy"); btn.disabled = false; }
  }

  function recipeOut(e) {
    const r = clone(e.form);
    r.name = e.name.trim();
    r.notes = e.notes.trim();
    return r;
  }

  async function doSave(s, e, btn) {
    if (!requireName(s, e)) return;
    busy(btn, true);
    try {
      const image = await photoFor(s, e);
      const rec = Object.assign(recipeOut(e), { source: "Screenshot", image, tags: ["imported"] });
      if (e.savedId) rec.id = e.savedId;
      const out = await api.saveRecipe(rec);
      e.savedId = (out && out.id) || e.savedId || "saved";
      e.savedSnap = snap(e);
      if (typeof FL.loadRecipes === "function") FL.loadRecipes();
      toast("Added to Favorites", typeof FL.route === "object" || typeof FL.route === "function" ? { action: "View", onAction: () => { endSession(); closeSheet(); goMySims(); } } : undefined);
    } catch (err) {
      toast(friendly(err, "save this sim", "Couldn't save this sim. Try again."));
    } finally {
      if (session === s && ourSheetOpen()) { busy(btn, false); syncFooter(s, e); }
    }
  }
  function goMySims() {
    const r = FL.route;
    if (r && typeof r.go === "function") r.go("#/my-sims"); else location.hash = "#/my-sims";
  }

  async function doAdd(s, e, btn) {
    if (!requireName(s, e)) return;
    busy(btn, true);
    let thumb = null;
    try { thumb = await thumbFor(s, e); } catch (_) { /* the bag shows a stock tile */ }
    const sim = { id: "import:" + (e.savedId && e.savedId !== "saved" ? e.savedId : e.uid), name: e.name.trim(),
      filmSim: e.form.filmSim, recipe: recipeOut(e), images: thumb ? [{ src: thumb, thumb }] : [], author: null };
    const next = s.entries.findIndex((x, i) => i !== s.index && !x.inBag && (x.readOk || x.manual));
    const last = next < 0;
    if (last) { endSession(); closeSheet(); }
    const it = FL.addToBag ? FL.addToBag(sim) : FL.bag.add(sim);
    if (last) return;
    if (session !== s) return;
    busy(btn, false);
    if (it) { e.inBag = true; s.index = next; showReview(s); }
    else syncFooter(s, e);
  }

  // ------------------------------------------------------------------ drag and drop, paste, shortcut
  let overlay = null;
  let dragDepth = 0;
  const hasFiles = (ev) => !!ev.dataTransfer && [...(ev.dataTransfer.types || [])].includes("Files");

  function buildOverlay() {
    overlay = h("div", { class: "fl-imp-drop", "aria-hidden": "true", hidden: true },
      h("div", { class: "fl-imp-drop-card" },
        h("div", { class: "fl-imp-drop-frame" },
          h("span", { class: "fl-imp-drop-icon" }, icon("importShot", 40)),
          h("p", { class: "fl-imp-drop-title", text: "Drop screenshots to import a sim" }),
          h("p", { class: "fl-imp-drop-sub", text: "PNG or JPG. Drop a whole carousel at once." })),
        h("div", { class: "fl-imp-strip fl-imp-drop-strip" },
          h("span", { class: "edge fl-imp-edge", text: "IMPORT" }),
          h("span", { class: "edge fl-imp-edge fl-imp-edge-end", text: "FUJILIT" }))));
    (document.getElementById("overlay-root") || document.body).appendChild(overlay);
  }
  function showOverlay(on) {
    if (!overlay) buildOverlay();
    if (on) { overlay.hidden = false; requestAnimationFrame(() => overlay.classList.add("is-on")); }
    else {
      overlay.classList.remove("is-on");
      setTimeout(() => { if (!overlay.classList.contains("is-on")) overlay.hidden = true; }, reduceMotion() ? 0 : 160);
    }
  }

  // While the chooser is open its drop box is the target: no window overlay, the box lights up instead.
  const setZoneOver = (on) => { const z = chooserZone(); if (z) z.classList.toggle("is-over", on); };
  window.addEventListener("dragenter", (ev) => {
    if (!hasFiles(ev)) return;
    ev.preventDefault();
    if (dragDepth++ !== 0) return;
    if (chooser) setZoneOver(true);
    else if (!otherSheetOpen()) showOverlay(true);
  });
  window.addEventListener("dragover", (ev) => {
    if (!hasFiles(ev)) return;
    ev.preventDefault(); // otherwise WebView2 navigates to the dropped file
    ev.dataTransfer.dropEffect = !chooser && otherSheetOpen() ? "none" : "copy";
  });
  window.addEventListener("dragleave", (ev) => {
    if (!hasFiles(ev)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth) return;
    setZoneOver(false);
    showOverlay(false);
  });
  window.addEventListener("drop", (ev) => {
    if (!hasFiles(ev)) return;
    ev.preventDefault();
    dragDepth = 0;
    setZoneOver(false);
    if (overlay && !overlay.hidden) showOverlay(false);
    const files = ev.dataTransfer.files;
    if (chooser) {
      if (!imageFilesFrom(files).images.length) { toast("FujiLit can't read that file. Try a PNG or JPG screenshot."); return; }
      closeChooser({ importing: true });
      importFiles(files);
      return;
    }
    if (otherSheetOpen()) return;
    importFiles(files);
  });
  window.addEventListener("keydown", (ev) => { if (ev.key === "Escape" && overlay && !overlay.hidden) { dragDepth = 0; showOverlay(false); } }, true);

  document.addEventListener("paste", (ev) => {
    const cd = ev.clipboardData;
    if (!cd) return;
    const items = [...(cd.items || [])].filter((i) => i.kind === "file" && IMAGE_TYPES.test(i.type));
    const files = items.length ? items.map((i) => i.getAsFile()).filter(Boolean) : [...(cd.files || [])].filter((f) => IMAGE_TYPES.test(f.type));
    if (!files.length) return; // plain text pastes go where they were going
    if (otherSheetOpen()) return;
    ev.preventDefault();
    closeChooser({ importing: true });
    importFiles(files);
  });

  document.addEventListener("keydown", (ev) => {
    if ((ev.ctrlKey || ev.metaKey) && !ev.shiftKey && !ev.altKey && (ev.key === "o" || ev.key === "O")) {
      const l = sheetLayer();
      if (l && !l.hidden) return;
      ev.preventDefault();
      open();
    }
  });

  // ------------------------------------------------------------------ entry point button
  /** button() -> a title-bar style button that opens the picker. */
  function button(opts) {
    const b = h("button", { class: "icon-btn fl-imp-btn" + (opts && opts.className ? " " + opts.className : ""), type: "button", "data-import-button": true,
      "aria-label": "Import screenshot", title: "Import screenshot (Ctrl+O). You can also paste or drop one.", onclick: () => open() },
    icon("importShot", 18), h("span", { class: "fl-imp-btn-label", text: "Import" }));
    return b;
  }
  function mountButton() {
    if (document.querySelector("[data-import-button]")) return;
    const end = document.querySelector(".titlebar-end");
    const bagBtn = document.getElementById("bag-btn");
    if (!end) return;
    end.insertBefore(button(), bagBtn && bagBtn.parentNode === end ? bagBtn : end.firstChild);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mountButton, { once: true }); else mountButton();

  // ------------------------------------------------------------------ bridge
  FL.components.import = { open, importFiles, button, close: () => { endSession(); if (ourSheetOpen()) closeSheet(); } };
})();
