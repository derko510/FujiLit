/* FujiLit world kit: the engraved scale (DESIGN.md 7.6 "The engraved scale").
   Track 132px (160 in the review), 16px tall. Ticks 1px --engrave: whole steps 8px,
   half steps 5px, zero 12px x 1.5px. Marker 3x14 --label, radius 1. Value at right in a
   36px column with explicit sign and true minus.
   Diff mode: hollow marker at the current value, filled red marker at the new value with
   a 4px red dot above it, a 1px red rule at 40% between. The red dot appears only there.
   States: empty ("Not read yet"), unverified (dashed outline + tag), unwritable
   (hollow amber marker + "Set on camera").
   Registers FujiLit.components.scale; also window.FujiLitKit.scale. */
(function () {
  "use strict";
  const NS = "http://www.w3.org/2000/svg";
  const MINUS = "−";
  const TOP = 6;      // room above the track for the red dot
  const TRACK_H = 16;
  const PAD = 3;      // keeps end markers inside the box

  const RANGES = {
    highlight: { min: -2, max: 4, step: 0.5, label: "Highlight" },
    shadow: { min: -2, max: 4, step: 0.5, label: "Shadow" },
    color: { min: -4, max: 4, step: 1, label: "Color" },
    sharpness: { min: -4, max: 4, step: 1, label: "Sharpness" },
    highIsoNR: { min: -4, max: 4, step: 1, label: "High ISO NR" },
    clarity: { min: -5, max: 5, step: 1, label: "Clarity" },
    wbRed: { min: -9, max: 9, step: 1, label: "Red shift" },
    wbBlue: { min: -9, max: 9, step: 1, label: "Blue shift" },
    monoWC: { min: -9, max: 9, step: 1, label: "Warm / cool" },
    monoMG: { min: -9, max: 9, step: 1, label: "Magenta / green" },
    colorChrome: { options: ["Off", "Weak", "Strong"], label: "Color chrome effect" },
    colorChromeFxBlue: { options: ["Off", "Weak", "Strong"], label: "Color chrome FX blue" },
    grainRoughness: { options: ["Off", "Weak", "Strong"], label: "Grain effect" },
  };

  function fmt(v) {
    if (v === null || v === undefined || v === "") return "";
    const n = Number(v);
    if (Number.isNaN(n)) return String(v);
    if (n === 0) return "0";
    const a = Math.abs(n);
    return (n > 0 ? "+" : MINUS) + (Number.isInteger(a) ? String(a) : a.toFixed(1));
  }
  function svgEl(tag, attrs, parent) {
    const e = document.createElementNS(NS, tag);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  const isNone = (v) => v === null || v === undefined || v === "" || (typeof v === "number" && Number.isNaN(v));

  /**
   * scale(opts) -> HTMLElement (el.flScale = { set(value), setDiff(from, to) })
   *  value            the value (number, or option text for Off/Weak/Strong)
   *  from, to         diff mode: current (hollow) and new (red) values
   *  field            a RANGES key ("highlight", "wbRed", "colorChrome", ...) to take the range from
   *  min, max, step   numeric range (step 1 or 0.5)
   *  options          categorical stops, e.g. ["Off","Weak","Strong"]
   *  label            name for the accessible label (and visible when showLabel)
   *  showLabel        render the label at left
   *  size             "detail" (132px, default) or "review" (160px)
   *  state            "unverified" | "unwritable"; empty is automatic when there is no value
   *  animate          diff marker travels from current to new once (300ms); delay ms via animateDelay
   */
  function scale(opts) {
    const o = Object.assign({}, opts || {});
    const preset = o.field && RANGES[o.field] ? RANGES[o.field] : null;
    if (preset) {
      for (const k in preset) if (o[k] === undefined) o[k] = preset[k];
    }
    const options = o.options || null;
    const min = options ? 0 : (o.min != null ? o.min : -4);
    const max = options ? options.length - 1 : (o.max != null ? o.max : 4);
    const step = options ? 1 : (o.step || 1);
    const W = o.size === "review" ? 160 : 132;
    const label = o.label || "";

    const root = el("div", "fl-scale" + (o.size === "review" ? " is-review" : ""));
    if (o.showLabel && label) root.appendChild(el("span", "fl-scale-label", label));
    const box = el("span", "fl-scale-track");
    root.appendChild(box);
    const fromCol = el("span", "fl-scale-from");
    const valCol = el("span", "fl-scale-value");
    const tags = el("span", "fl-scale-tags");

    const toPos = (v) => {
      if (isNone(v)) return null;
      let n;
      if (options) {
        n = options.findIndex((x) => String(x).toLowerCase() === String(v).toLowerCase());
        if (n < 0) return null;
      } else {
        n = Number(v);
        if (Number.isNaN(n)) return null;
      }
      n = Math.max(min, Math.min(max, n));
      return PAD + ((n - min) / (max - min)) * (W - PAD * 2);
    };
    const show = (v) => (options ? String(v) : fmt(v));
    const rangeText = options ? options.join(", ") : fmt(min) + " to " + fmt(max);

    function draw(diff, value, from, to) {
      box.textContent = "";
      const svg = svgEl("svg", { width: W, height: TOP + TRACK_H, viewBox: "0 0 " + W + " " + (TOP + TRACK_H), "aria-hidden": "true", focusable: "false" }, box);
      // Ticks
      const ticks = [];
      const count = Math.round((max - min) / step);
      for (let i = 0; i <= count; i++) {
        const v = min + i * step;
        const x = PAD + (i / count) * (W - PAD * 2);
        const zero = options ? i === 0 : Math.abs(v) < 1e-9;
        const whole = options ? true : Math.abs(v - Math.round(v)) < 1e-9;
        const hgt = zero ? 12 : whole ? 8 : 5;
        const wid = zero ? 1.5 : 1;
        ticks.push({ x, hgt, wid });
      }
      ticks.forEach((t) => {
        // crisp 1px ticks: snap to half pixels
        const x = t.wid === 1 ? Math.round(t.x) + 0.5 : t.x;
        svgEl("line", { x1: x, x2: x, y1: TOP + TRACK_H - t.hgt, y2: TOP + TRACK_H, stroke: "var(--engrave)", "stroke-width": t.wid, class: "fl-scale-tick" }, svg);
      });

      const markY = TOP + 1;
      const marker = (x, cls) => svgEl("rect", { x: x - 1.5, y: markY, width: 3, height: 14, rx: 1, class: cls }, svg);

      if (diff) {
        const xf = toPos(from), xt = toPos(to);
        if (xf != null && xt != null && Math.abs(xf - xt) > 0.5) {
          svgEl("line", { x1: xf, x2: xt, y1: TOP + 8, y2: TOP + 8, class: "fl-scale-rule" }, svg);
        }
        if (xf != null) marker(xf, "fl-scale-marker is-hollow");
        if (xt != null) {
          const g = svgEl("g", { class: "fl-scale-new" }, svg);
          svgEl("rect", { x: xt - 1.5, y: markY, width: 3, height: 14, rx: 1, class: "fl-scale-marker is-new" }, g);
          svgEl("circle", { cx: xt, cy: TOP - 3, r: 2, class: "fl-scale-dot" }, g);
          if (o.animate && xf != null && xf !== xt && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
            g.style.transform = "translateX(" + (xf - xt) + "px)";
            const delay = o.animateDelay || 0;
            requestAnimationFrame(() => requestAnimationFrame(() => {
              g.style.transition = "transform 300ms var(--spring, cubic-bezier(.16,1,.3,1)) " + delay + "ms";
              g.style.transform = "translateX(0)";
            }));
          }
        }
      } else {
        const x = toPos(value);
        if (x != null) marker(x, "fl-scale-marker" + (o.state === "unwritable" ? " is-amber" : ""));
      }
    }

    function render(mode) {
      root.classList.remove("is-empty", "is-diff", "is-unverified", "is-unwritable");
      tags.textContent = "";
      let aria;
      if (mode.diff) {
        root.classList.add("is-diff");
        draw(true, null, mode.from, mode.to);
        fromCol.textContent = isNone(mode.from) ? "" : show(mode.from);
        valCol.textContent = isNone(mode.to) ? "" : show(mode.to);
        const same = String(mode.from) === String(mode.to);
        aria = label + (same ? " stays " + show(mode.to) : " from " + (isNone(mode.from) ? "unknown" : show(mode.from)) + " to " + show(mode.to)) + ", range " + rangeText;
      } else if (isNone(mode.value) || toPos(mode.value) == null) {
        root.classList.add("is-empty");
        draw(false, null);
        fromCol.textContent = "";
        valCol.textContent = isNone(mode.value) ? "Not read yet" : String(mode.value);
        aria = label + (isNone(mode.value) ? ", not read yet" : " " + mode.value) + ", range " + rangeText;
      } else {
        draw(false, mode.value);
        fromCol.textContent = "";
        valCol.textContent = show(mode.value);
        aria = label + " " + show(mode.value) + ", range " + rangeText;
      }
      if (o.state === "unverified") {
        root.classList.add("is-unverified");
        tags.appendChild(el("span", "fl-tag", "Unverified"));
        aria += ", unverified";
      } else if (o.state === "unwritable") {
        root.classList.add("is-unwritable");
        tags.appendChild(el("span", "fl-tag", "Set on camera"));
        aria += ", set on camera";
      }
      box.setAttribute("role", "img");
      box.setAttribute("aria-label", aria.trim());
    }

    if (o.from !== undefined || o.to !== undefined) root.appendChild(fromCol);
    root.appendChild(valCol);
    root.appendChild(tags);

    const isDiff = o.from !== undefined || o.to !== undefined;
    render(isDiff ? { diff: true, from: o.from, to: o.to } : { value: o.value });

    root.flScale = {
      set(value) { o.value = value; render({ value }); },
      setDiff(from, to) { if (!fromCol.parentNode) root.insertBefore(fromCol, valCol); render({ diff: true, from, to }); },
    };
    return root;
  }

  const api = Object.assign(function (opts) { return scale(opts); }, { scale, create: scale, ranges: RANGES, format: fmt });
  window.FujiLitKit = window.FujiLitKit || {};
  window.FujiLitKit.scale = api;
  function register() {
    const F = window.FujiLit;
    if (!F) return;
    F.components = F.components || {};
    F.components.scale = api;
  }
  register();
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", register);
})();
