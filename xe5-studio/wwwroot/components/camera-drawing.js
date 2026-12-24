/* FujiLit world kit: the camera drawing and the kit icon set (DESIGN.md 7.7).
   Camera: an original straight-on front view of the X-E5 (about 2:1): brushed silver top
   plate stepping up right of the dials, three knurled controls at top left, front command
   wheel and a round button on the plate, an amber-glass viewfinder window at top right,
   pebbled leatherette, a thin silver bottom band, strap lugs, and a large black pancake lens
   (about 45% of the width) with a release tab. Proportions follow a reference photo; drawn
   from scratch, no lettering, no logo, not a tracing.
   Other bodies (opts.bodyStyle, else opts.model) get one of two simplified originals on the same
   artboard: an SLR-style body with a centre viewfinder hump (X-T, X-H, X-S, GFX) or a flat-top
   rangefinder style (X100, X-E, X-Pro, X-M, X-T50). No model keeps the X-E5.
   Two forms:
     "front" (default): detailed, 280x160 artboard drawn at 168x96 by default.
     "small": a simplified 48x28 mark for status rows and tight empty states
              (picked automatically when width <= 72).
   Icons: inline SVG, 24 viewBox drawn at 18px, 1.6 stroke, round joins, currentColor.
   Registers FujiLit.components.cameraDrawing and FujiLit.components.icons. */
(function () {
  "use strict";
  const NS = "http://www.w3.org/2000/svg";
  let uid = 0;

  function s(tag, attrs, parent) {
    const e = document.createElementNS(NS, tag);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }
  function grad(defs, id, kind, attrs, stops) {
    const g = s(kind, Object.assign({ id }, attrs), defs);
    stops.forEach(([o, c, a]) => s("stop", { offset: o, "stop-color": c, "stop-opacity": a == null ? 1 : a }, g));
    return g;
  }
  const url = (id) => "url(#" + id + ")";

  // Camera colours are the object's own materials, so they are fixed in both themes.
  const RED = "#d93a34";
  const markColor = (dot) => (dot === "amber" ? "var(--orange, #f2b33d)" : RED);

  /**
   * cameraDrawing(opts) -> SVGElement
   *  width (default 168; 32 for the small form), label (accessible name, default "Camera"),
   *  dot: "red" (default) | "amber" (wrong USB mode) | "none"   (colours the red "A" index mark)
   *  variant: "front" (default) | "small"
   *  model: the camera's Model string ("X-T5"); bodyStyle: "slr" | "rangefinder" | "fixed-lens"
   */
  function cameraDrawing(opts) {
    const o = opts || {};
    const small = o.variant === "small" || (o.variant !== "front" && o.width && o.width <= 72);
    if (small) return smallCamera(o);
    const style = styleFor(o);
    if (style === "slr") return slrCamera(o);
    if (style === "rangefinder") return rangefinderCamera(o);
    return frontCamera(o);
  }

  /**
   * Which drawing a body gets. An X-E5 always keeps its detailed drawing. Otherwise the service's
   * opts.bodyStyle ("slr" | "rangefinder" | "fixed-lens", API.md) decides; only when it is null
   * (an unknown body) is the Model string read. Nothing at all keeps the X-E5 drawing.
   *   "xe5":         the detailed X-E5.
   *   "slr":         centre viewfinder hump: X-T, X-H, X-S and the GFX bodies with a hump.
   *   "rangefinder": flat top: X100, X-E, X-Pro, X-M, GFX 50R, GFX100RF, X70 (fixed-lens bodies too).
   */
  function styleFor(o) {
    const m = String(o.model || "").toUpperCase().replace(/[\s_-]+/g, "");
    if (/^XE5$/.test(m.replace(/^FUJIFILM/, ""))) return "xe5";
    if (o.bodyStyle === "slr") return "slr";
    if (o.bodyStyle === "rangefinder" || o.bodyStyle === "fixed-lens") return "rangefinder";
    if (!m) return "xe5";
    const b = m.replace(/^FUJIFILM/, "");
    if (/^XT50/.test(b) || /^GFX50R/.test(b) || /^GFX100RF/.test(b)) return "rangefinder";
    if (/^(X100|XE|XPRO|XM|X70|XA|XQ)/.test(b)) return "rangefinder";
    if (/^(XT|XH|XS|GFX)/.test(b)) return "slr";
    if (o.bodyStyle === "slr") return "slr";
    return "rangefinder";
  }

  // ---------------------------------------------------------------- simplified bodies (other models)
  // Original, generic illustrations on the same 280x160 artboard and in the same materials as the X-E5
  // drawing (silver plate, black leatherette, black lens), with far less detail. No lettering, no logo.
  function materials(defs, id) {
    grad(defs, id + "silver", "linearGradient", { x1: 0, y1: 0, x2: 0, y2: 1 },
      [[0, "#f4f5f4"], [0.25, "#dcdedc"], [0.7, "#c2c5c3"], [1, "#a3a7a5"]]);
    grad(defs, id + "silverH", "linearGradient", { x1: 0, y1: 0, x2: 1, y2: 0 },
      [[0, "#000", 0.10], [0.15, "#000", 0], [0.5, "#fff", 0.10], [0.85, "#000", 0], [1, "#000", 0.12]]);
    grad(defs, id + "dial", "linearGradient", { x1: 0, y1: 0, x2: 0, y2: 1 },
      [[0, "#f6f7f6"], [0.45, "#c9ccca"], [1, "#8f9391"]]);
    grad(defs, id + "leather", "linearGradient", { x1: 0, y1: 0, x2: 0, y2: 1 },
      [[0, "#262827"], [0.15, "#1b1c1c"], [0.85, "#171818"], [1, "#0f1010"]]);
    grad(defs, id + "barrel", "radialGradient", { cx: 0.45, cy: 0.35, r: 0.75 },
      [[0, "#2c2e2e"], [0.7, "#151616"], [1, "#0a0b0b"]]);
    grad(defs, id + "ring", "linearGradient", { x1: 0, y1: 0, x2: 1, y2: 1 },
      [[0, "#f2f3f2"], [0.45, "#a6aaa8"], [0.6, "#7d8280"], [1, "#d3d6d4"]]);
    grad(defs, id + "glass", "radialGradient", { cx: 0.42, cy: 0.38, r: 0.7 },
      [[0, "#3c4a66"], [0.35, "#1a2233"], [0.75, "#090c12"], [1, "#030405"]]);
    grad(defs, id + "hl", "radialGradient", { cx: 0.5, cy: 0.5, r: 0.5 },
      [[0, "#fff", 0.85], [0.6, "#fff", 0.18], [1, "#fff", 0]]);
    grad(defs, id + "floor", "radialGradient", { cx: 0.5, cy: 0.5, r: 0.5 },
      [[0, "#000", 0.32], [1, "#000", 0]]);
    grad(defs, id + "sheen", "linearGradient", { x1: 0, y1: 0, x2: 1, y2: 0 },
      [[0, "#fff", 0], [0.5, "#fff", 0.55], [1, "#fff", 0]]);
    grad(defs, id + "vf", "radialGradient", { cx: 0.45, cy: 0.42, r: 0.62 },
      [[0, "#5a6680"], [0.5, "#1d2433"], [1, "#07090d"]]);
  }
  function baseSvg(o, cls) {
    const w = o.width || 168;
    return s("svg", {
      viewBox: "0 0 280 160", width: w, height: Math.round(w * 160 / 280),
      class: "fl-camera fl-camera-front " + cls, role: "img", "aria-label": o.label || "Camera", fill: "none",
    });
  }
  // A plain dial seen edge-on: a silver drum with a few grip lines.
  function drum(svg, id, x, y, w, h) {
    s("rect", { x, y, width: w, height: h, rx: 1.6, fill: url(id + "dial"), stroke: "#6e7270", "stroke-width": 0.5 }, svg);
    const d = [];
    for (let gx = x + 2.5; gx < x + w - 1.5; gx += 3) d.push(`M${gx.toFixed(1)} ${y + 1.6}v${(h - 3.2).toFixed(1)}`);
    s("path", { d: d.join(""), stroke: "#000", "stroke-opacity": 0.18, "stroke-width": 0.6 }, svg);
    s("rect", { x: x + 0.6, y: y + 0.4, width: w - 1.2, height: 0.9, rx: 0.45, fill: "#fff", "fill-opacity": 0.75 }, svg);
  }
  // Lens: silver outer ring, ribbed barrel, glass with a highlight and the reading sheen.
  function lens(svg, defs, id, cx, cy, r) {
    const L = { cx, cy };
    const clip = s("clipPath", { id: id + "lensclip" }, defs);
    s("circle", { cx, cy, r: r * 0.3 }, clip);
    s("circle", Object.assign({ r: r + 1, fill: "#000", "fill-opacity": 0.4 }, L), svg);
    s("circle", Object.assign({ r, fill: url(id + "ring") }, L), svg);
    s("circle", Object.assign({ r: r * 0.95, fill: url(id + "barrel") }, L), svg);
    const d = [], n = 72;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2, c = Math.cos(a), sn = Math.sin(a);
      d.push("M" + (cx + c * r * 0.8).toFixed(2) + " " + (cy + sn * r * 0.8).toFixed(2) + "L" + (cx + c * r * 0.93).toFixed(2) + " " + (cy + sn * r * 0.93).toFixed(2));
    }
    s("path", { d: d.join(""), stroke: "#2e3130", "stroke-width": 0.8 }, svg);
    s("circle", Object.assign({ r: r * 0.74, fill: "#111212", stroke: "#323534", "stroke-width": 0.8 }, L), svg);
    s("circle", Object.assign({ r: r * 0.52, fill: "#0a0b0b", stroke: "#2e3130", "stroke-width": 0.7 }, L), svg);
    s("circle", Object.assign({ r: r * 0.3, fill: url(id + "glass") }, L), svg);
    const g = s("g", { "clip-path": url(id + "lensclip") }, svg);
    const sg = s("g", { transform: `rotate(25 ${cx} ${cy})` }, g);
    s("rect", { x: cx - r * 0.55, y: cy - r * 0.5, width: r * 0.25, height: r, fill: url(id + "sheen"), class: "fl-camera-sheen", opacity: 0 }, sg);
    s("ellipse", { cx: cx - r * 0.1, cy: cy - r * 0.11, rx: r * 0.11, ry: r * 0.066, fill: url(id + "hl"), transform: `rotate(-35 ${cx - r * 0.1} ${cy - r * 0.11})` }, svg);
    s("path", { d: `M${cx - r * 0.82} ${cy - r * 0.2} a${r * 0.84} ${r * 0.84} 0 0 1 ${r * 0.6} ${-r * 0.6}`, stroke: "#fff", "stroke-opacity": 0.14, "stroke-width": 1.4, "stroke-linecap": "round" }, svg);
  }

  // SLR-style body: shoulders with a dial on each side and a centre viewfinder hump over the lens.
  function slrCamera(o) {
    const svg = baseSvg(o, "fl-camera-slr");
    const id = "flcam" + (++uid) + "-";
    const defs = s("defs", {}, svg);
    materials(defs, id);
    const X0 = 30, X1 = 250, SH = 50, BOT = 152, R = 6, HL = 106, HR = 174, HT = 16;
    const outline = `M${X0 + R} ${SH} H${HL} L${HL + 12} ${HT + 4} Q${HL + 13.5} ${HT} ${HL + 18} ${HT} H${HR - 18} Q${HR - 13.5} ${HT} ${HR - 12} ${HT + 4} L${HR} ${SH}` +
      ` H${X1 - R} Q${X1} ${SH} ${X1} ${SH + R} V${BOT - R} Q${X1} ${BOT} ${X1 - R} ${BOT} H${X0 + R} Q${X0} ${BOT} ${X0} ${BOT - R} V${SH + R} Q${X0} ${SH} ${X0 + R} ${SH} Z`;
    const clip = s("clipPath", { id: id + "body" }, defs);
    s("path", { d: outline }, clip);

    s("ellipse", { cx: 140, cy: 154, rx: 118, ry: 4.5, fill: url(id + "floor") }, svg);
    // Shoulder dials (left: a tall drum; right: the shutter dial with its button) and the hot shoe.
    drum(svg, id, 46, 38, 44, 12);
    drum(svg, id, 190, 38, 44, 12);
    s("rect", { x: 222, y: 32.5, width: 9, height: 5.5, rx: 2, fill: url(id + "dial"), stroke: "#6e7270", "stroke-width": 0.5 }, svg);
    s("rect", { x: 124, y: 11.5, width: 32, height: 4.5, rx: 0.8, fill: "#4a4e4c" }, svg);
    if (o.dot !== "none") s("circle", { cx: 212, cy: 43.5, r: 1.5, fill: markColor(o.dot), class: "fl-camera-dot" }, svg);

    const g = s("g", { "clip-path": url(id + "body") }, svg);
    s("rect", { x: X0, y: HT, width: X1 - X0, height: BOT - HT, fill: url(id + "silver") }, g);
    s("rect", { x: X0, y: HT, width: X1 - X0, height: BOT - HT, fill: url(id + "silverH") }, g);
    s("rect", { x: X0, y: 64, width: X1 - X0, height: 80, fill: url(id + "leather") }, g);
    // Front grip at the viewer's left, a little proud of the body.
    s("rect", { x: X0, y: 60, width: 30, height: 88, rx: 8, fill: "#202221", stroke: "#000", "stroke-opacity": 0.5, "stroke-width": 0.8 }, g);
    s("path", { d: `M${X0 + 3} 66 q4 -3 22 -2`, stroke: "#fff", "stroke-opacity": 0.12, "stroke-width": 1.2, "stroke-linecap": "round" }, g);
    s("path", { d: `M${X0} 64.3H${X1}`, stroke: "#000", "stroke-opacity": 0.5, "stroke-width": 0.8 }, g);
    s("path", { d: `M${X0} 63.4H${X1}`, stroke: "#fff", "stroke-opacity": 0.45, "stroke-width": 0.6 }, g);
    s("path", { d: `M${X0} 143.8H${X1}`, stroke: "#000", "stroke-opacity": 0.5, "stroke-width": 0.8 }, g);
    s("path", { d: `M${HL + 13} ${HT + 1}H${HR - 13}`, stroke: "#fff", "stroke-opacity": 0.85, "stroke-width": 1 }, g);
    s("path", { d: outline, stroke: "#4c504e", "stroke-opacity": 0.75, "stroke-width": 0.8 }, svg);
    // Front of the hump: a dark sensor window and a small AF-assist lamp.
    s("rect", { x: 132, y: 27, width: 16, height: 7, rx: 2, fill: "#2a2d2c", stroke: "#6e7270", "stroke-width": 0.5 }, svg);
    s("circle", { cx: 72, cy: 57, r: 2.2, fill: "#3a3d3c", stroke: "#8a8e8c", "stroke-width": 0.5 }, svg);
    lens(svg, defs, id, 140, 102, 44);
    return svg;
  }

  // Rangefinder-style body: a flat top, dials at the top left, a finder window at the top right.
  function rangefinderCamera(o) {
    const svg = baseSvg(o, "fl-camera-rf");
    const id = "flcam" + (++uid) + "-";
    const defs = s("defs", {}, svg);
    materials(defs, id);
    const X0 = 26, X1 = 254, TOP = 34, BOT = 150, R = 6, PLATE = 60, BAND = 144;
    const clip = s("clipPath", { id: id + "body" }, defs);
    s("rect", { x: X0, y: TOP, width: X1 - X0, height: BOT - TOP, rx: R }, clip);

    s("ellipse", { cx: 140, cy: 152, rx: 120, ry: 4.5, fill: url(id + "floor") }, svg);
    drum(svg, id, 34, 28, 26, 6);
    s("rect", { x: 66, y: 25, width: 9, height: 4.5, rx: 1.8, fill: url(id + "dial"), stroke: "#6e7270", "stroke-width": 0.5 }, svg);
    s("rect", { x: 64, y: 29, width: 13, height: 5, rx: 1, fill: url(id + "dial"), stroke: "#6e7270", "stroke-width": 0.5 }, svg);
    drum(svg, id, 84, 24, 38, 10);
    if (o.dot !== "none") s("circle", { cx: 103, cy: 29, r: 1.4, fill: markColor(o.dot), class: "fl-camera-dot" }, svg);
    s("rect", { x: 150, y: 30, width: 30, height: 4, rx: 0.8, fill: "#4a4e4c" }, svg);

    const g = s("g", { "clip-path": url(id + "body") }, svg);
    s("rect", { x: X0, y: TOP, width: X1 - X0, height: BOT - TOP, fill: url(id + "silver") }, g);
    s("rect", { x: X0, y: TOP, width: X1 - X0, height: BOT - TOP, fill: url(id + "silverH") }, g);
    s("rect", { x: X0, y: PLATE, width: X1 - X0, height: BAND - PLATE, fill: url(id + "leather") }, g);
    s("path", { d: `M${X0} ${PLATE + 0.3}H${X1}`, stroke: "#000", "stroke-opacity": 0.5, "stroke-width": 0.8 }, g);
    s("path", { d: `M${X0} ${PLATE - 0.6}H${X1}`, stroke: "#fff", "stroke-opacity": 0.45, "stroke-width": 0.6 }, g);
    s("path", { d: `M${X0} ${BAND - 0.3}H${X1}`, stroke: "#000", "stroke-opacity": 0.5, "stroke-width": 0.8 }, g);
    s("path", { d: `M${X0} ${TOP + 0.7}H${X1}`, stroke: "#fff", "stroke-opacity": 0.9, "stroke-width": 1 }, g);
    s("rect", { x: X0, y: TOP, width: X1 - X0, height: BOT - TOP, rx: R, stroke: "#4c504e", "stroke-opacity": 0.75, "stroke-width": 0.8 }, svg);
    // Finder window, top right, and a small front lever beside it.
    s("rect", { x: 206, y: 39, width: 26, height: 15, rx: 1.6, fill: "#5f6362" }, svg);
    s("rect", { x: 208, y: 41, width: 22, height: 11, rx: 1, fill: url(id + "vf") }, svg);
    s("path", { d: "M209.5 42.5h6l-6 4z", fill: "#fff", "fill-opacity": 0.22 }, svg);
    s("rect", { x: 238, y: 42, width: 4, height: 11, rx: 1.4, fill: url(id + "dial"), stroke: "#6e7270", "stroke-width": 0.4 }, svg);
    lens(svg, defs, id, 132, 100, 40);
    return svg;
  }

  // ---------------------------------------------------------------- front view
  function frontCamera(o) {
    const w = o.width || 168;
    const id = "flcam" + (++uid) + "-";
    const svg = s("svg", {
      viewBox: "0 0 280 160", width: w, height: Math.round(w * 160 / 280),
      class: "fl-camera fl-camera-front", role: "img", "aria-label": o.label || "Camera", fill: "none",
    });
    const defs = s("defs", {}, svg);

    // Brushed silver: a soft vertical falloff with fine horizontal grain over it.
    grad(defs, id + "silver", "linearGradient", { x1: 0, y1: 0, x2: 0, y2: 1 },
      [[0, "#f6f7f6"], [0.12, "#e2e4e2"], [0.5, "#c9ccca"], [0.85, "#b3b7b5"], [1, "#9a9e9c"]]);
    grad(defs, id + "silverH", "linearGradient", { x1: 0, y1: 0, x2: 1, y2: 0 },
      [[0, "#000", 0.10], [0.12, "#000", 0], [0.5, "#fff", 0.10], [0.88, "#000", 0], [1, "#000", 0.12]]);
    grad(defs, id + "base", "linearGradient", { x1: 0, y1: 0, x2: 0, y2: 1 },
      [[0, "#9a9e9c"], [0.3, "#d9dbd9"], [0.7, "#c3c6c4"], [1, "#8e9290"]]);
    grad(defs, id + "dial", "linearGradient", { x1: 0, y1: 0, x2: 0, y2: 1 },
      [[0, "#f6f7f6"], [0.45, "#c9ccca"], [1, "#8f9391"]]);
    grad(defs, id + "dialH", "linearGradient", { x1: 0, y1: 0, x2: 1, y2: 0 },
      [[0, "#000", 0.35], [0.22, "#000", 0], [0.5, "#fff", 0.25], [0.78, "#000", 0], [1, "#000", 0.38]]);
    grad(defs, id + "shade", "linearGradient", { x1: 0, y1: 0, x2: 0, y2: 1 },
      [[0, "#000", 0.45], [0.12, "#000", 0], [0.8, "#000", 0], [1, "#000", 0.35]]);
    grad(defs, id + "leatherLight", "linearGradient", { x1: 0, y1: 0, x2: 1, y2: 1 },
      [[0, "#fff", 0.07], [0.5, "#fff", 0], [1, "#000", 0.3]]);
    grad(defs, id + "glass", "radialGradient", { cx: 0.42, cy: 0.38, r: 0.7 },
      [[0, "#3c4a66"], [0.35, "#1a2233"], [0.75, "#090c12"], [1, "#030405"]]);
    grad(defs, id + "coat", "linearGradient", { x1: 0, y1: 0, x2: 1, y2: 1 },
      [[0, "#7a5cc4", 0.7], [0.5, "#2f8f7a", 0.45], [1, "#c58a3a", 0.5]]);
    grad(defs, id + "hl", "radialGradient", { cx: 0.5, cy: 0.5, r: 0.5 },
      [[0, "#fff", 0.85], [0.6, "#fff", 0.18], [1, "#fff", 0]]);
    grad(defs, id + "barrel", "radialGradient", { cx: 0.45, cy: 0.35, r: 0.75 },
      [[0, "#2c2e2e"], [0.7, "#151616"], [1, "#0a0b0b"]]);
    grad(defs, id + "ringSilver", "linearGradient", { x1: 0, y1: 0, x2: 1, y2: 1 },
      [[0, "#f2f3f2"], [0.45, "#a6aaa8"], [0.6, "#7d8280"], [1, "#d3d6d4"]]);
    grad(defs, id + "vf", "linearGradient", { x1: 0, y1: 0, x2: 1, y2: 1 },
      [[0, "#3a4558"], [0.5, "#10141b"], [1, "#050607"]]);
    grad(defs, id + "floor", "radialGradient", { cx: 0.5, cy: 0.5, r: 0.5 },
      [[0, "#000", 0.32], [1, "#000", 0]]);
    grad(defs, id + "sheen", "linearGradient", { x1: 0, y1: 0, x2: 1, y2: 0 },
      [[0, "#fff", 0], [0.5, "#fff", 0.55], [1, "#fff", 0]]);

    // Fine horizontal brushing.
    const brush = s("pattern", { id: id + "brush", width: 7, height: 1.6, patternUnits: "userSpaceOnUse" }, defs);
    s("rect", { x: 0, y: 0, width: 7, height: 0.5, fill: "#fff", "fill-opacity": 0.28 }, brush);
    s("rect", { x: 2, y: 1, width: 5, height: 0.35, fill: "#000", "fill-opacity": 0.06 }, brush);
    // Pebbled leatherette: irregular grains on near-black.
    const lth = s("pattern", { id: id + "leather", width: 6, height: 6, patternUnits: "userSpaceOnUse" }, defs);
    s("rect", { width: 6, height: 6, fill: "#171818" }, lth);
    [[0.8, 1.1, 0.75, "#2b2d2c"], [3.6, 0.7, 0.6, "#262827"], [2.2, 3.1, 0.8, "#292b2a"], [5.1, 3.4, 0.55, "#242625"],
      [1.0, 4.9, 0.6, "#272928"], [4.2, 5.4, 0.7, "#2a2c2b"], [2.9, 1.9, 0.35, "#0b0c0c"], [0.2, 2.9, 0.4, "#0c0d0d"],
      [4.6, 2.2, 0.35, "#0d0e0e"], [3.2, 4.4, 0.35, "#0b0c0c"]]
      .forEach(([cx, cy, r, f]) => s("circle", { cx, cy, r, fill: f }, lth));
    const lth2 = s("pattern", { id: id + "leather2", width: 7.3, height: 8.1, patternUnits: "userSpaceOnUse", patternTransform: "rotate(17)" }, defs);
    [[1.3, 2.2, 0.7, "#2d2f2e"], [5.2, 1.1, 0.5, "#0a0b0b"], [3.6, 5.6, 0.65, "#2a2c2b"], [6.4, 6.9, 0.45, "#090a0a"], [0.6, 7.2, 0.4, "#262827"]]
      .forEach(([cx, cy, r, f]) => s("circle", { cx, cy, r, fill: f }, lth2));
    // Diamond knurling for the dials and wheel.
    const knurl = s("pattern", { id: id + "knurl", width: 2.4, height: 2.4, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" }, defs);
    s("rect", { width: 2.4, height: 2.4, fill: "#000", "fill-opacity": 0 }, knurl);
    s("path", { d: "M0 0V2.4M0 0H2.4", stroke: "#000", "stroke-opacity": 0.32, "stroke-width": 0.6 }, knurl);
    s("path", { d: "M1.2 0V2.4", stroke: "#fff", "stroke-opacity": 0.35, "stroke-width": 0.4 }, knurl);

    // Viewfinder glass: warm amber, brighter at its centre.
    grad(defs, id + "vfAmber", "radialGradient", { cx: 0.45, cy: 0.42, r: 0.62 },
      [[0, "#f3dc8a"], [0.35, "#c99a3e"], [0.75, "#6e4f1c"], [1, "#2a1f0c"]]);
    grad(defs, id + "bevel", "linearGradient", { x1: 0, y1: 0, x2: 1, y2: 1 },
      [[0, "#fbfbfa"], [0.5, "#a9adab"], [1, "#6f7371"]]);
    grad(defs, id + "tab", "radialGradient", { cx: 0.4, cy: 0.35, r: 0.7 },
      [[0, "#3a3c3c"], [1, "#0d0e0e"]]);

    // Geometry follows a straight-on front view, about 2:1. The top plate's upper edge sits lower under the
    // dials at the left and steps up to the right of the shutter-speed dial.
    const X0 = 27, X1 = 253, TOP_L = 33, TOP_R = 26, BOT = 154, STEP = 118, R = 4;
    const PLATE_BOT = 58, BAND = 149;
    const outline = `M${X0 + R} ${TOP_L} H${STEP - 2} L${STEP + 1.5} ${TOP_R} H${X1 - R} Q${X1} ${TOP_R} ${X1} ${TOP_R + R}` +
      ` V${BOT - R} Q${X1} ${BOT} ${X1 - R} ${BOT} H${X0 + R} Q${X0} ${BOT} ${X0} ${BOT - R} V${TOP_L + R} Q${X0} ${TOP_L} ${X0 + R} ${TOP_L} Z`;
    const body = s("clipPath", { id: id + "body" }, defs);
    s("path", { d: outline }, body);
    const L = { cx: 150.5, cy: 98 };
    const lensClip = s("clipPath", { id: id + "lens" }, defs);
    s("circle", { cx: L.cx, cy: L.cy, r: 12.4 }, lensClip);

    // Floor shadow
    s("ellipse", { cx: 140, cy: 155.5, rx: 120, ry: 4.5, fill: url(id + "floor") }, svg);

    // Strap lugs at top-plate level, behind the body
    const lug = (flip) => {
      const g = s("g", { transform: flip ? "translate(280 0) scale(-1 1)" : "" }, svg);
      s("path", { d: `M${X0 + 1} 41.5 L21 43.4 a3.6 3.6 0 0 0 0 7.2 L${X0 + 1} 52.5 Z`, fill: url(id + "dial"), stroke: "#6e7270", "stroke-width": 0.5 }, g);
      s("circle", { cx: 21.2, cy: 47, r: 1.35, fill: "#2f3231" }, g);
      return g;
    };
    lug(false); lug(true);

    // Top-left controls, stepping up in size: a small dial at far left, the shutter release, the shutter-speed dial.
    const knurled = (x, y, w, h, rx) => {
      s("rect", { x, y, width: w, height: h, rx, fill: url(id + "dial") }, svg);
      s("rect", { x, y, width: w, height: h, rx, fill: url(id + "knurl") }, svg);
      s("rect", { x, y, width: w, height: h, rx, fill: url(id + "dialH"), stroke: "#6e7270", "stroke-width": 0.45 }, svg);
      s("rect", { x: x + 0.5, y: y + 0.3, width: w - 1, height: 0.9, rx: 0.45, fill: "#fff", "fill-opacity": 0.75 }, svg);
    };
    knurled(29.5, 28, 24.5, 5.2, 1.2);
    // Shutter release: a threaded collar with the button on top
    s("rect", { x: 55, y: 27.2, width: 15, height: 6, rx: 1, fill: url(id + "dial"), stroke: "#6e7270", "stroke-width": 0.45 }, svg);
    s("path", { d: "M56 29.2h13M56 31.2h13", stroke: "#000", "stroke-opacity": 0.2, "stroke-width": 0.45 }, svg);
    s("rect", { x: 58.2, y: 23.4, width: 8.6, height: 4.2, rx: 1.6, fill: url(id + "dial"), stroke: "#6e7270", "stroke-width": 0.45 }, svg);
    s("rect", { x: 59, y: 23.8, width: 7, height: 0.8, rx: 0.4, fill: "#fff", "fill-opacity": 0.85 }, svg);
    knurled(77, 23.6, 40, 9.6, 1.6);
    if (o.dot !== "none") {
      s("circle", { cx: 97, cy: 28.6, r: 1.25, fill: markColor(o.dot), class: "fl-camera-dot" }, svg);
    }

    // Body: brushed silver, leatherette from the plate down, a thin silver band along the bottom
    const bodyG = s("g", { "clip-path": url(id + "body") }, svg);
    s("rect", { x: X0, y: TOP_R, width: X1 - X0, height: BOT - TOP_R, fill: url(id + "silver") }, bodyG);
    s("rect", { x: X0, y: TOP_R, width: X1 - X0, height: PLATE_BOT - TOP_R, fill: url(id + "brush") }, bodyG);
    s("rect", { x: X0, y: TOP_R, width: X1 - X0, height: BOT - TOP_R, fill: url(id + "silverH") }, bodyG);
    s("path", { d: `M${X0} ${TOP_L + 0.6}H${STEP - 1.6}L${STEP + 1.9} ${TOP_R + 0.6}H${X1}`, stroke: "#fff", "stroke-opacity": 0.9, "stroke-width": 1 }, bodyG);
    s("rect", { x: X0, y: BAND, width: X1 - X0, height: BOT - BAND, fill: url(id + "base") }, bodyG);
    s("rect", { x: X0, y: BAND, width: X1 - X0, height: BOT - BAND, fill: url(id + "brush") }, bodyG);
    const LH = BAND - PLATE_BOT;
    s("rect", { x: X0, y: PLATE_BOT, width: X1 - X0, height: LH, fill: url(id + "leather") }, bodyG);
    s("rect", { x: X0, y: PLATE_BOT, width: X1 - X0, height: LH, fill: url(id + "leather2") }, bodyG);
    s("rect", { x: X0, y: PLATE_BOT, width: X1 - X0, height: LH, fill: url(id + "leatherLight") }, bodyG);
    s("rect", { x: X0, y: PLATE_BOT, width: X1 - X0, height: LH, fill: url(id + "shade") }, bodyG);
    s("path", { d: `M${X0} ${PLATE_BOT + 0.3}H${X1}`, stroke: "#000", "stroke-opacity": 0.55, "stroke-width": 0.8 }, bodyG);
    s("path", { d: `M${X0} ${PLATE_BOT - 0.6}H${X1}`, stroke: "#fff", "stroke-opacity": 0.5, "stroke-width": 0.6 }, bodyG);
    s("path", { d: `M${X0} ${BAND - 0.3}H${X1}`, stroke: "#000", "stroke-opacity": 0.5, "stroke-width": 0.8 }, bodyG);
    s("path", { d: `M${X0} ${BAND + 0.6}H${X1}`, stroke: "#fff", "stroke-opacity": 0.45, "stroke-width": 0.5 }, bodyG);
    s("path", { d: outline, stroke: "#4c504e", "stroke-opacity": 0.75, "stroke-width": 0.8 }, svg);

    // Plate face, under the dials: the horizontal front command wheel and a round button with its lever above
    s("rect", { x: 56.5, y: 42.6, width: 23, height: 8.4, rx: 2.4, fill: "#7a7e7c" }, svg);
    s("rect", { x: 57.7, y: 43.6, width: 20.6, height: 6.4, rx: 3.2, fill: url(id + "dial") }, svg);
    s("rect", { x: 57.7, y: 43.6, width: 20.6, height: 6.4, rx: 3.2, fill: url(id + "knurl") }, svg);
    s("rect", { x: 57.7, y: 43.6, width: 20.6, height: 6.4, rx: 3.2, fill: url(id + "dialH") }, svg);
    s("path", { d: "M97 33.6 v5.6", stroke: url(id + "bevel"), "stroke-width": 3.2, "stroke-linecap": "round" }, svg);
    s("circle", { cx: 98.5, cy: 45.6, r: 7.4, fill: "#767a78" }, svg);
    s("circle", { cx: 98.5, cy: 45.6, r: 6.5, fill: url(id + "dial") }, svg);
    s("circle", { cx: 98.5, cy: 45.6, r: 4.8, fill: url(id + "silver"), stroke: "#8a8e8c", "stroke-width": 0.5 }, svg);
    s("path", { d: "M95 43.2a4.8 4.8 0 0 1 4.8-2.3", stroke: "#fff", "stroke-opacity": 0.85, "stroke-width": 0.7, "stroke-linecap": "round" }, svg);

    // Viewfinder window, top right: bevelled frame, warm amber glass
    s("rect", { x: 214.5, y: 33.5, width: 14, height: 15, rx: 1.4, fill: "#5f6362" }, svg);
    s("rect", { x: 215.2, y: 34.2, width: 12.6, height: 13.6, rx: 1.1, fill: url(id + "bevel") }, svg);
    s("rect", { x: 217.2, y: 36.4, width: 8.6, height: 9.2, rx: 0.7, fill: "#1c1a14" }, svg);
    s("rect", { x: 217.8, y: 37, width: 7.4, height: 8, rx: 0.5, fill: url(id + "vfAmber") }, svg);
    s("circle", { cx: 221.5, cy: 41, r: 2, stroke: "#fff3c8", "stroke-opacity": 0.5, "stroke-width": 0.5 }, svg);
    s("path", { d: "M218.4 37.6h2.8l-2.8 2.4z", fill: "#fff", "fill-opacity": 0.3 }, svg);

    // Lens: about 45% of the body's width, from the plate down to the band. Thin silver outer ring, ribbed
    // rings stepping in, a small glass element with a teal and violet coating.
    s("circle", Object.assign({ r: 52.4, fill: "#000", "fill-opacity": 0.4 }, L), svg);
    s("circle", Object.assign({ r: 51.4, fill: url(id + "ringSilver") }, L), svg);
    s("circle", Object.assign({ r: 49.6, fill: url(id + "barrel") }, L), svg);
    const ribs = (r0, r1, n, col, w) => {
      const d = [];
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2, c = Math.cos(a), sn = Math.sin(a);
        d.push("M" + (L.cx + c * r0).toFixed(2) + " " + (L.cy + sn * r0).toFixed(2) + "L" + (L.cx + c * r1).toFixed(2) + " " + (L.cy + sn * r1).toFixed(2));
      }
      s("path", { d: d.join(""), stroke: col, "stroke-width": w }, svg);
    };
    ribs(42, 48.6, 120, "#2e3130", 0.8);
    s("circle", Object.assign({ r: 45.3, stroke: "#000", "stroke-opacity": 0.3, "stroke-width": 6.6 }, L), svg);
    s("circle", Object.assign({ r: 48.8, stroke: "#fff", "stroke-opacity": 0.08, "stroke-width": 0.6 }, L), svg);
    s("circle", Object.assign({ r: 41.6, fill: "#131414", stroke: "#323534", "stroke-width": 0.8 }, L), svg);
    s("circle", Object.assign({ r: 35.5, fill: "#0f1010", stroke: "#2b2e2d", "stroke-width": 0.7 }, L), svg);
    ribs(29.4, 35, 96, "#1f2121", 0.6);
    s("circle", Object.assign({ r: 29, fill: "#0c0d0d", stroke: "#363938", "stroke-width": 0.7 }, L), svg);
    s("circle", Object.assign({ r: 22.4, fill: "#090a0a", stroke: "#2e3130", "stroke-width": 0.7 }, L), svg);
    s("circle", Object.assign({ r: 16.6, stroke: "#252827", "stroke-width": 0.6 }, L), svg);
    // soft rim light on the barrel's upper left
    s("path", { d: `M${L.cx - 42} ${L.cy - 10} a43 43 0 0 1 30 -30`, stroke: "#fff", "stroke-opacity": 0.14, "stroke-width": 1.6, "stroke-linecap": "round" }, svg);
    // glass
    s("circle", Object.assign({ r: 12.4, fill: url(id + "glass") }, L), svg);
    s("circle", Object.assign({ r: 11.3, stroke: url(id + "coat"), "stroke-width": 1.2 }, L), svg);
    s("circle", Object.assign({ r: 6.4, stroke: "#2f8f7a", "stroke-opacity": 0.35, "stroke-width": 0.7 }, L), svg);
    const glassG = s("g", { "clip-path": url(id + "lens") }, svg);
    const sheenG = s("g", { transform: `rotate(25 ${L.cx} ${L.cy})` }, glassG);
    s("rect", { x: L.cx - 22, y: L.cy - 20, width: 10, height: 40, fill: url(id + "sheen"), class: "fl-camera-sheen", opacity: 0 }, sheenG);
    s("ellipse", { cx: L.cx - 4.4, cy: L.cy - 4.6, rx: 4.6, ry: 2.8, fill: url(id + "hl"), transform: `rotate(-35 ${L.cx - 4.4} ${L.cy - 4.6})` }, svg);
    s("circle", { cx: L.cx + 5.2, cy: L.cy + 4.8, r: 1, fill: "#fff", "fill-opacity": 0.35 }, svg);

    // Lens release tab, lower left of the lens; the silver lens catch at its right
    s("path", { d: `M${L.cx - 34} ${L.cy + 30} a7.2 7.2 0 1 0 9.4 9.6 L${L.cx - 22} ${L.cy + 33} Z`, fill: url(id + "tab"), stroke: "#000", "stroke-opacity": 0.6, "stroke-width": 0.5 }, svg);
    s("path", { d: `M${L.cx - 38.6} ${L.cy + 33.4} a5 5 0 0 1 4 -2.4`, stroke: "#fff", "stroke-opacity": 0.22, "stroke-width": 0.7, "stroke-linecap": "round" }, svg);
    s("rect", { x: L.cx + 50.6, y: L.cy - 13, width: 3.4, height: 14, rx: 1, fill: url(id + "bevel"), stroke: "#6e7270", "stroke-width": 0.4 }, svg);

    return svg;
  }

  // ---------------------------------------------------------------- small mark
  function smallCamera(o) {
    const w = o.width || 32;
    const svg = s("svg", {
      viewBox: "0 0 48 28", width: w, height: Math.round(w * 28 / 48),
      class: "fl-camera fl-camera-small", role: "img", "aria-label": o.label || "Camera", fill: "none",
    });
    // Same layout as the front view: dials at top left, a wide 2:1 body, amber finder at top right, a big lens.
    s("rect", { x: 3.6, y: 3.4, width: 5.4, height: 2, rx: 0.5, fill: "#b9bcba" }, svg);
    s("rect", { x: 10.4, y: 2.4, width: 3, height: 3, rx: 0.5, fill: "#c6c9c7" }, svg);
    s("rect", { x: 14.6, y: 1.6, width: 9.2, height: 3.8, rx: 0.6, fill: "#c6c9c7" }, svg);
    if (o.dot !== "none") s("circle", { cx: 19.2, cy: 3.5, r: 0.8, fill: markColor(o.dot), class: "fl-camera-dot" }, svg);
    s("path", { d: "M3 5.2H23.6L24.4 4H44.2a1.3 1.3 0 0 1 1.3 1.3V25.2a1.3 1.3 0 0 1-1.3 1.3H3.8a1.3 1.3 0 0 1-1.3-1.3V6A.8.8 0 0 1 3 5.2Z", fill: "#d6d8d6", stroke: "#5b5f5d", "stroke-width": 0.6 }, svg);
    s("rect", { x: 2.8, y: 10, width: 42.4, height: 15.2, fill: "#1b1c1c" }, svg);
    s("rect", { x: 39, y: 5.6, width: 3.2, height: 3.4, rx: 0.4, fill: "#c99a3e", stroke: "#7d817f", "stroke-width": 0.4 }, svg);
    s("rect", { x: 9, y: 6.6, width: 4.6, height: 1.6, rx: 0.8, fill: "#8d918f" }, svg);
    s("circle", { cx: 26.4, cy: 16.4, r: 10, fill: "#a3a7a5" }, svg);
    s("circle", { cx: 26.4, cy: 16.4, r: 9.3, fill: "#111212" }, svg);
    s("circle", { cx: 26.4, cy: 16.4, r: 5.6, fill: "#0a0b0b", stroke: "#343736", "stroke-width": 0.5 }, svg);
    s("circle", { cx: 26.4, cy: 16.4, r: 2.6, fill: "#25304a" }, svg);
    s("circle", { cx: 25.5, cy: 15.5, r: 0.9, fill: "#fff", "fill-opacity": 0.7 }, svg);
    return svg;
  }

  // ---- Icons ----
  const P = {
    browse: ["M4 6.5A1.5 1.5 0 0 1 5.5 5h13A1.5 1.5 0 0 1 20 6.5v7", "M4 6.5v11A1.5 1.5 0 0 0 5.5 19h7", "M15.5 14a3 3 0 1 0 0 6 3 3 0 0 0 0-6z", "M17.7 19.2L20 21.5"],
    bag: ["M5 8h14l-1 11.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 6 19.5L5 8z", "M9 8V6.5a3 3 0 0 1 6 0V8"],
    plus: ["M12 5v14", "M5 12h14"],
    check: ["M5 12.5l4.5 4.5L19 7.5"],
    x: ["M6 6l12 12", "M18 6L6 18"],
    bookmark: ["M7 4.5h10a1 1 0 0 1 1 1V20l-6-4-6 4V5.5a1 1 0 0 1 1-1z"],
    "bookmark-check": ["M7 4.5h10a1 1 0 0 1 1 1V20l-6-4-6 4V5.5a1 1 0 0 1 1-1z", "M9 10l2.2 2.2L15.2 8"],
    "external-link": ["M14 4h6v6", "M20 4l-9 9", "M18 14v4.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 4 18.5v-11A1.5 1.5 0 0 1 5.5 6H10"],
    shuffle: ["M4 7h3.5c4.5 0 4.5 10 9 10H20", "M4 17h3.5c1.5 0 2.5-1.1 3.2-2.5", "M13.3 9.5C14 8.1 15 7 16.5 7H20", "M17.5 4.5L20 7l-2.5 2.5", "M17.5 14.5L20 17l-2.5 2.5"],
    "chevron-left": ["M14.5 6l-6 6 6 6"],
    "chevron-right": ["M9.5 6l6 6-6 6"],
    "chevron-down": ["M6 9.5l6 6 6-6"],
    camera: ["M4 8.5A1.5 1.5 0 0 1 5.5 7H8l1.5-2h5L16 7h2.5A1.5 1.5 0 0 1 20 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5v-9z", "M12 9.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z"],
  };
  // Window glyphs: 10px at 1px strokes (DESIGN.md 4.3), drawn on a 10 viewBox.
  const WIN = {
    minimize: ["M0 5.5h10"],
    maximize: ["M.5 .5h9v9h-9z"],
    restore: ["M2.5 2.5h7v7h-7z", "M2.5 2.5V.5h7v7h-2"],
    close: ["M.5 .5l9 9", "M9.5 .5l-9 9"],
  };

  /** icon(name, size?) -> SVGElement, aria-hidden. */
  function icon(name, size) {
    const win = WIN[name];
    const paths = win || P[name];
    if (!paths) return null;
    const px = size || (win ? 10 : 18);
    const svg = s("svg", {
      viewBox: win ? "0 0 10 10" : "0 0 24 24", width: px, height: px, fill: "none",
      stroke: "currentColor", "stroke-width": win ? 1 : 1.6, "stroke-linecap": "round", "stroke-linejoin": "round",
      "aria-hidden": "true", focusable: "false", class: "fl-icon fl-icon-" + name,
    });
    if (win) svg.setAttribute("shape-rendering", "crispEdges");
    paths.forEach((d) => s("path", { d }, svg));
    return svg;
  }

  const drawingApi = Object.assign(function (opts) { return cameraDrawing(opts); }, {
    create: cameraDrawing,
    cameraDrawing,
    styleFor,
    front: (opts) => cameraDrawing(Object.assign({}, opts, { variant: "front" })),
    small: (opts) => cameraDrawing(Object.assign({}, opts, { variant: "small" })),
  });
  const iconsApi = Object.assign(function (name, size) { return icon(name, size); }, { icon, get: icon, names: Object.keys(P).concat(Object.keys(WIN)) });

  window.FujiLitKit = window.FujiLitKit || {};
  window.FujiLitKit.cameraDrawing = drawingApi;
  window.FujiLitKit.icons = iconsApi;
  function register() {
    const F = window.FujiLit;
    if (!F) return;
    F.components = F.components || {};
    F.components.cameraDrawing = drawingApi;
    F.components.icons = iconsApi;
  }
  register();
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", register);
})();
