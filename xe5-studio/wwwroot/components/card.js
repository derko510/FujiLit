/* FujiLit world kit: shelf card, the product card (DESIGN.md 7.6 "Shelf card").
   220px; photo 3:2 (radius 2, top); 22px rebate strip with stock tab and film-simulation
   name in edge print; then the sim name and look line. Hover/focus shows the heart and "+";
   on touch the heart stays at the photo's top right with a 44px target.
   States: default, hover, focus, active, saved, in bag (slot code), no photo, failed photo,
   skeleton, disabled. Registers FujiLit.components.card; also window.FujiLitKit.card. */
(function () {
  "use strict";

  function kit(name) {
    const F = window.FujiLit;
    return (F && F.components && F.components[name]) || (window.FujiLitKit && window.FujiLitKit[name]) || null;
  }
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  const HEART = "M12 19.3 5 12.5a4.2 4.2 0 0 1 6-6l1 1 1-1a4.2 4.2 0 0 1 6 6z";
  function heartIcon(filled, size) {
    const NS = "http://www.w3.org/2000/svg";
    const s = document.createElementNS(NS, "svg");
    s.setAttribute("viewBox", "0 0 24 24");
    s.setAttribute("width", String(size || 16));
    s.setAttribute("height", String(size || 16));
    s.setAttribute("aria-hidden", "true");
    s.setAttribute("focusable", "false");
    const p = document.createElementNS(NS, "path");
    p.setAttribute("d", HEART);
    p.setAttribute("fill", filled ? "currentColor" : "none");
    p.setAttribute("stroke", "currentColor");
    p.setAttribute("stroke-width", "1.6");
    p.setAttribute("stroke-linejoin", "round");
    s.appendChild(p);
    return s;
  }
  function icon(name, size) {
    if (name === "heart" || name === "heart-filled") return heartIcon(name === "heart-filled", size);
    const icons = kit("icons");
    const svg = icons ? icons(name, size) : null;
    if (svg) return svg;
    const span = el("span", "fl-card-glyph");
    span.setAttribute("aria-hidden", "true");
    return span;
  }

  /**
   * card(opts) -> HTMLElement (with el.flCard = { update(state), sim })
   *  sim: { simId, name, look, filmSim, photo, thumb, w, h, color, url? }
   *  favorite: bool (alias: saved)   inBag: { slot: 3 } | null     disabled: bool
   *  skeleton: bool       width: px (default 220)
   *  onOpen(sim, ev), onFavorite(sim, ev) (alias: onSave), onAdd(sim, ev)
   * The heart is the one "keep" action (review P1-3). Without callbacks it falls back to the
   * bridge: route.go("#/sim/<id>"), favorites.toggle(sim), bag.add(sim). Always dispatches
   * bubbling "fl-open", "fl-favorite" (and "fl-save" for older listeners), "fl-add" with { sim }.
   */
  function card(opts) {
    const o = opts || {};
    const width = o.width || 220;
    const root = el("article", "fl-card");
    root.style.width = width + "px";

    if (o.skeleton) {
      root.classList.add("is-skeleton");
      root.setAttribute("aria-hidden", "true");
      const media = el("div", "fl-card-media");
      const ph = kit("photo");
      media.appendChild(ph ? ph({ skeleton: true, ratio: 1.5, radius: 0 }) : el("div", "fl-card-skel-photo"));
      const stock = kit("stock");
      media.appendChild(stock ? stock.rebate(null, { skeleton: true }) : el("div", "fl-rebate is-blank"));
      root.appendChild(media);
      const t = el("div", "fl-card-text");
      t.appendChild(el("div", "fl-card-bar is-name"));
      t.appendChild(el("div", "fl-card-bar is-look"));
      root.appendChild(t);
      root.flCard = { update() {}, sim: null };
      return root;
    }

    const sim = o.sim || {};
    const state = { saved: !!(o.favorite != null ? o.favorite : o.saved), inBag: o.inBag || null, disabled: !!o.disabled, noAdd: !!o.noAdd };
    const F = window.FujiLit;

    const media = el("div", "fl-card-media");
    const open = el("a", "fl-card-open");
    const id = sim.simId || sim.id;
    if (id != null) open.href = "#/sim/" + encodeURIComponent(id);
    open.draggable = false;
    open.setAttribute("aria-label", [sim.name || "Untitled sim", sim.filmSim].filter(Boolean).join(", "));

    const ph = kit("photo");
    const photoEl = ph
      ? ph({ src: sim.photo, thumb: sim.thumb, w: sim.w, h: sim.h, ratio: 1.5, color: sim.color, filmSim: sim.filmSim, name: sim.name, width, alt: "", radius: 0 })
      : el("div", "fl-card-skel-photo");
    photoEl.classList.add("fl-card-photo");
    open.appendChild(photoEl);
    const stock = kit("stock");
    if (stock) open.appendChild(stock.rebate(sim.filmSim));
    media.appendChild(open);

    // Persistent marks
    const savedMark = el("span", "fl-card-saved");
    savedMark.appendChild(icon("heart-filled", 12));
    savedMark.setAttribute("role", "img");
    savedMark.setAttribute("aria-label", "In Favorites");
    media.appendChild(savedMark);

    // Actions over the photo's bottom right
    const actions = el("div", "fl-card-actions");
    const saveBtn = el("button", "fl-round fl-card-save fl-card-fav fl-heart");
    saveBtn.type = "button";
    const addBtn = el("button", "fl-round fl-card-add");
    addBtn.type = "button";
    const addCode = el("span", "fl-card-slot fl-edge");
    actions.appendChild(saveBtn);
    actions.appendChild(addBtn);
    media.appendChild(actions);
    root.appendChild(media);

    const text = el("div", "fl-card-text");
    const name = el("div", "fl-card-name", sim.name || "Untitled sim");
    name.title = sim.name || "";
    text.appendChild(name);
    if (sim.look) text.appendChild(el("div", "fl-card-look", sim.look));
    root.appendChild(text);

    function render() {
      root.classList.toggle("is-saved", state.saved);
      root.classList.toggle("is-in-bag", !!state.inBag);
      root.classList.toggle("is-disabled", state.disabled);
      saveBtn.textContent = "";
      saveBtn.appendChild(icon(state.saved ? "heart-filled" : "heart", 16));
      saveBtn.setAttribute("aria-label", (state.saved ? "Remove " : "Add ") + (sim.name || "this sim") + (state.saved ? " from Favorites" : " to Favorites"));
      saveBtn.setAttribute("aria-pressed", state.saved ? "true" : "false");
      saveBtn.title = state.saved ? "Remove from Favorites" : "Add to Favorites";
      addBtn.textContent = "";
      if (state.inBag) {
        addBtn.appendChild(icon("check", 14));
        addCode.textContent = "C" + state.inBag.slot;
        addBtn.appendChild(addCode);
        addBtn.setAttribute("aria-label", "In Camera bag, Slot " + state.inBag.slot);
        addBtn.title = "In Camera bag, Slot " + state.inBag.slot;
      } else {
        addBtn.appendChild(icon("plus", 16));
        addBtn.setAttribute("aria-label", "Add to Camera");
        addBtn.title = "Add to Camera";
      }
      // noAdd: a body with no USB slots can't take sims, so the "+" goes and the heart stays (review P1-1).
      addBtn.hidden = !!state.noAdd;
      [saveBtn, addBtn].forEach((b) => { b.disabled = state.disabled; });
      if (state.disabled) open.setAttribute("aria-disabled", "true"); else open.removeAttribute("aria-disabled");
    }
    render();

    function fire(type, ev) {
      root.dispatchEvent(new CustomEvent(type, { bubbles: true, detail: { sim } }));
      if (ev) ev.stopPropagation();
    }
    open.addEventListener("click", (ev) => {
      if (state.disabled) { ev.preventDefault(); return; }
      if (ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.button !== 0) return;
      ev.preventDefault();
      fire("fl-open");
      if (o.onOpen) o.onOpen(sim, ev);
      else if (F && F.route && F.route.go && id != null) F.route.go("#/sim/" + encodeURIComponent(id));
      else if (id != null) location.hash = "#/sim/" + encodeURIComponent(id);
    });
    saveBtn.addEventListener("click", (ev) => {
      fire("fl-favorite", ev);
      fire("fl-save");
      if (!state.saved) { saveBtn.classList.remove("is-pop"); void saveBtn.offsetWidth; saveBtn.classList.add("is-pop"); }
      const cb = o.onFavorite || o.onSave;
      if (cb) { cb(sim, ev); return; }
      const fv = window.FujiLit && window.FujiLit.favorites;
      if (fv && typeof fv.toggle === "function") {
        update({ saved: !state.saved }); // optimistic; the store's event settles it
        Promise.resolve(fv.toggle(sim)).then((on) => update({ saved: !!on }), () => update({ saved: !!(fv.has && fv.has(id)) }));
      }
    });
    addBtn.addEventListener("click", (ev) => {
      fire("fl-add", ev);
      if (o.onAdd) o.onAdd(sim, ev);
      else if (!state.inBag && F && F.bag && F.bag.add) F.bag.add(sim);
    });

    function update(next) {
      if (!next) return;
      if ("favorite" in next) state.saved = !!next.favorite;
      else if ("saved" in next) state.saved = !!next.saved;
      if ("inBag" in next) state.inBag = next.inBag || null;
      if ("disabled" in next) state.disabled = !!next.disabled;
      if ("noAdd" in next) state.noAdd = !!next.noAdd;
      render();
    }
    root.flCard = { update, sim, open, saveBtn, addBtn };
    return root;
  }

  const api = Object.assign(function (opts) { return card(opts); }, { card, create: card });
  window.FujiLitKit = window.FujiLitKit || {};
  window.FujiLitKit.card = api;
  function register() {
    const F = window.FujiLit;
    if (!F) return;
    F.components = F.components || {};
    F.components.card = api;
  }
  register();
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", register);
})();
