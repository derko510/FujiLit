/* FujiLit — HUD toasts (U8). DESIGN.md 8.2 "HUD".
   Progressive enhancement: registers FujiLit.components.hud, which the shell's toast() hands off to.
   Removing this file leaves the shell's own toast working.

   FujiLit.toast(message)                                   plain HUD, 2.5 s
   FujiLit.toast(message, { action: "Undo", onAction: fn })  HUD with an action, 5 s
   FujiLit.toast(message, { action: { label, run } })        same
   FujiLit.toast(message, { undo: fn })                      shorthand for an Undo action
   FujiLit.toast(message, 4000)                              custom hold
   A new HUD replaces the old one. All text goes through textContent. */
(function () {
  "use strict";

  const HOLD = 2500, HOLD_ACTION = 5000, OUT_MS = 160;
  let el = null, label = null, holdTimer = null, outTimer = null, holdMs = HOLD, paused = false;

  function ensure() {
    if (el && document.body.contains(el)) return el;
    el = document.createElement("div");
    el.className = "fl-hud";
    el.setAttribute("role", "status");
    el.setAttribute("aria-live", "polite");
    el.hidden = true;
    label = document.createElement("span");
    label.className = "fl-hud-text";
    el.appendChild(label);
    // Hovering or focusing a HUD with an action holds it open, so the action stays reachable.
    el.addEventListener("pointerenter", () => { paused = true; clearTimeout(holdTimer); });
    el.addEventListener("pointerleave", () => { paused = false; arm(); });
    el.addEventListener("focusin", () => { paused = true; clearTimeout(holdTimer); });
    el.addEventListener("focusout", () => { paused = false; arm(); });
    document.body.appendChild(el);
    return el;
  }

  function normalize(opts) {
    if (opts == null) return {};
    if (typeof opts === "number") return { duration: opts };
    const out = { duration: opts.duration };
    let a = opts.action;
    if (typeof opts.undo === "function") a = { label: "Undo", run: opts.undo };
    if (typeof a === "string") a = { label: a, run: opts.onAction || opts.onClick || opts.run };
    if (a && typeof a === "object" && a.label) {
      out.action = { label: String(a.label), run: a.run || a.onClick || a.fn || a.onAction || null };
    }
    return out;
  }

  function arm() {
    clearTimeout(holdTimer);
    if (paused || !el || el.hidden) return;
    holdTimer = setTimeout(hide, holdMs);
  }

  function show(message, opts) {
    if (message == null || message === "") return;
    const o = normalize(opts);
    const e = ensure();
    clearTimeout(holdTimer); clearTimeout(outTimer);
    label.textContent = String(message);
    const old = e.querySelector(".fl-hud-action");
    if (old) old.remove();
    if (o.action) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "fl-hud-action";
      b.textContent = o.action.label;
      b.addEventListener("click", () => {
        hide();
        try { if (typeof o.action.run === "function") o.action.run(); } catch (err) { console.error(err); }
      });
      e.appendChild(b);
    }
    holdMs = o.duration || (o.action ? HOLD_ACTION : HOLD);
    paused = e.matches(":hover");
    const wasShown = !e.hidden && e.classList.contains("in");
    e.hidden = false;
    e.classList.remove("out");
    if (wasShown) {
      // Replace in place: a quick pulse instead of a second entrance.
      e.classList.remove("swap"); void e.offsetWidth; e.classList.add("swap");
    } else {
      e.classList.remove("in"); void e.offsetWidth; e.classList.add("in");
    }
    arm();
  }

  function hide() {
    if (!el || el.hidden) return;
    clearTimeout(holdTimer);
    paused = false;
    el.classList.remove("in", "swap");
    el.classList.add("out");
    clearTimeout(outTimer);
    outTimer = setTimeout(() => { if (el.classList.contains("out")) { el.hidden = true; el.classList.remove("out"); } }, OUT_MS);
  }

  // Mirror the shell's legacy #toast element (internal toast() calls inside app.js), carrying over
  // any button it contains as the HUD action.
  function mirrorLegacy() {
    const t = document.getElementById("toast");
    if (!t) return;
    document.documentElement.classList.add("fl-hud-on");
    let last = "";
    const sync = () => {
      const btn = t.querySelector("button");
      let text = (t.textContent || "").trim();
      if (btn) text = text.replace((btn.textContent || "").trim(), "").trim();
      const visible = t.classList.contains("show") || t.classList.contains("visible") || t.classList.contains("in");
      if (!visible || !text) { last = ""; return; }
      const key = text + "|" + (btn ? btn.textContent : "");
      if (key === last) return;
      last = key;
      show(text, btn ? { action: { label: btn.textContent.trim(), run: () => btn.click() } } : undefined);
    };
    new MutationObserver(sync).observe(t, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ["class", "hidden"] });
  }

  function attach(FL) {
    const api = { show, hide };
    // The shell's toast() hands off to components.hud.show when it is registered.
    if (FL) {
      FL.components = FL.components || {};
      FL.components.hud = api;
      if (typeof FL.toast !== "function") FL.toast = show;
    }
    window.FujiLitHud = api;
    mirrorLegacy();
  }

  let tries = 0;
  (function wait() {
    if (window.FujiLit) return attach(window.FujiLit);
    if (++tries > 200) return attach(null);
    setTimeout(wait, 25);
  })();
})();
