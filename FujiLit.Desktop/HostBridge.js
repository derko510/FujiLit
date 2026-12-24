// FujiLit Windows host bridge. Injected by FujiLit.Desktop into every page before the page's own scripts
// (AddScriptToExecuteOnDocumentCreatedAsync). It only exists inside the desktop window.
//
// Page contract (the page draws the 40px title bar, see DESIGN.md 4.3):
//   - Drag:   give the bar `app-region: drag` (and `-webkit-app-region: drag`), and `no-drag` on the search field and
//             buttons. Double-click on a drag region maximises; right-click shows the system menu.
//   - Window buttons: mark them with data-window-control="minimize" | "maximize" | "close". Clicks are handled here.
//             The host cuts the maximise button's rectangle out of the web view and draws that one button natively
//             (same 46x40 box, 10px glyph, 1px strokes, --fill hover) so Windows shows Snap Layouts on hover
//             (HTMAXBUTTON). Colours come from the page's --plate / --label / --label-3 / --fill tokens.
//   - State:  <html data-host="windows" data-window-active="true|false" data-window-maximized="true|false">.
//             Style inactive bars with  html[data-window-active="false"] .titlebar { color: var(--label-3) }.
//             Or listen:  window.FujiLitHost.on(state => ...)  /  window.addEventListener('fujilit-host', e => e.detail)
//   - API:    window.FujiLitHost.{ minimize(), toggleMaximize(), close(), startDrag(), openExternal(url), refresh(),
//             state: { active, maximized } }.
//   - Fallback drag (only if app-region ever fails): mousedown on an element with data-window-drag calls startDrag().
//   - Plain browser: window.chrome.webview and window.FujiLitHost are absent; hide the window buttons there.
(() => {
  'use strict';
  const wv = window.chrome && window.chrome.webview;
  if (!wv || window.FujiLitHost) return;

  // U1's shell marks its buttons #win-min / #win-max / #win-close inside #titlebar; data-window-control also works.
  const MAX_SEL = '[data-window-control="maximize"], #win-max';
  const listeners = new Set();
  const state = { active: true, maximized: false };
  const post = (msg) => { try { wv.postMessage(msg); } catch (_) { /* host gone */ } };

  function applyState() {
    const root = document.documentElement;
    if (!root) return;
    root.dataset.host = 'windows';
    root.dataset.windowActive = String(state.active);
    root.dataset.windowMaximized = String(state.maximized);
    for (const btn of document.querySelectorAll(MAX_SEL)) {
      btn.setAttribute('aria-label', state.maximized ? 'Restore' : 'Maximize');
    }
  }

  // ---- maximise-button rectangle and colours for the natively drawn button ----
  let lastRect = '', lastColors = '';
  function reportMaxRect() {
    const el = document.querySelector(MAX_SEL);
    let rect = null;
    if (el) {
      const r = el.getBoundingClientRect();
      const visible = r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
      if (visible) rect = { x: r.left, y: r.top, width: r.width, height: r.height };
    }
    const key = JSON.stringify(rect);
    if (key !== lastRect) { lastRect = key; post({ type: 'max-rect', rect }); }
  }

  let probe = null;
  function resolve(token, fallback) {
    if (!document.body) return fallback;
    if (!probe) {
      probe = document.createElement('i');
      probe.setAttribute('aria-hidden', 'true');
      probe.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden;pointer-events:none;';
    }
    if (!probe.isConnected) document.body.appendChild(probe);
    probe.style.color = fallback;
    probe.style.color = `var(${token}, ${fallback})`;
    return getComputedStyle(probe).color;
  }
  function reportColors() {
    if (!document.body) return;
    // Background behind the button: the title bar element if the page marks one, else --plate.
    const bar = document.querySelector('[data-window-titlebar], #titlebar') ||
                (document.querySelector(MAX_SEL) || {}).parentElement;
    let bg = bar ? getComputedStyle(bar).backgroundColor : '';
    if (!bg || bg === 'transparent' || bg === 'rgba(0, 0, 0, 0)') bg = resolve('--plate', 'rgb(35, 37, 36)');
    const colors = {
      bg,
      fg: resolve('--label', 'rgb(236, 236, 232)'),
      fgInactive: resolve('--label-3', 'rgb(127, 130, 125)'),
      hover: resolve('--fill', 'rgba(255, 255, 255, 0.07)'),
      pressed: resolve('--fill-2', 'rgba(255, 255, 255, 0.12)'),
      edge: resolve('--plate-edge', 'rgba(255, 255, 255, 0.08)'),
    };
    const key = JSON.stringify(colors);
    if (key !== lastColors) { lastColors = key; post({ type: 'colors', colors }); }
  }

  let scheduled = false;
  function refresh() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => { scheduled = false; applyState(); reportMaxRect(); reportColors(); });
  }

  // ---- clicks on window buttons, fallback drag ----
  document.addEventListener('click', (e) => {
    const el = e.target instanceof Element && e.target.closest('[data-window-control]');
    if (!el) return;
    const cmd = el.getAttribute('data-window-control');
    if (cmd === 'minimize' || cmd === 'maximize' || cmd === 'close') {
      e.preventDefault();
      post({ type: 'command', command: cmd === 'maximize' ? 'toggle-maximize' : cmd });
    }
  }, true);
  document.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    const t = e.target instanceof Element ? e.target : null;
    if (!t || !t.closest('[data-window-drag]') || t.closest('input,textarea,select,button,a,[data-window-control],[data-no-drag]')) return;
    e.preventDefault();
    post({ type: 'command', command: e.detail === 2 ? 'toggle-maximize' : 'drag' });
  }, true);

  // ---- messages from the host ----
  // ---- closing during a load (review round 2 P1-5) ----
  // The host holds Alt+F4 / taskbar / system-menu closes while a load runs and sends 'close-held'. The shell's own
  // close button already knows how to hold a close (HUD "A load is running…", then "Close FujiLit" when it ends), so
  // route through it. Without that button, show a plain notice. A second close asks natively in the host.
  function closeHeld() {
    const btn = document.getElementById('win-close');
    if (btn) { btn.click(); return; }
    const F = window.FujiLit;
    if (F && typeof F.toast === 'function') { F.toast('A load is running. Wait for it to finish before closing FujiLit.'); return; }
    let n = document.getElementById('fl-close-held');
    if (!n) {
      n = document.createElement('div');
      n.id = 'fl-close-held';
      n.setAttribute('role', 'status');
      n.style.cssText = 'position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:2147483647;padding:8px 14px;' +
        'border-radius:6px;background:#0b0b0a;color:#fff;font:500 13px/1.3 system-ui,sans-serif';
      document.body.appendChild(n);
    }
    n.textContent = 'A load is running. Wait for it to finish before closing FujiLit.';
    setTimeout(() => n.remove(), 4000);
  }
  // Tell the host when a load starts and ends, so a second close only asks during the same load.
  function relayLoading() {
    const F = window.FujiLit;
    if (F && typeof F.on === 'function') { try { F.on('loading', (busy) => post({ type: 'loading', busy: !!busy })); } catch (_) { /* optional */ } return true; }
    return false;
  }
  if (!relayLoading()) addEventListener('load', relayLoading, { once: true });

  wv.addEventListener('message', (e) => {
    const m = e.data;
    if (m && m.type === 'close-held') { closeHeld(); return; }
    if (!m || m.type !== 'window-state') return; // (U1's {type:'window'} copy of this message is handled by app.js)
    state.active = !!m.active;
    state.maximized = !!m.maximized;
    applyState();
    refresh();
    const snapshot = { active: state.active, maximized: state.maximized };
    for (const fn of listeners) { try { fn(snapshot); } catch (err) { console.error(err); } }
    window.dispatchEvent(new CustomEvent('fujilit-host', { detail: snapshot }));
  });

  window.FujiLitHost = Object.freeze({
    isWindows: true,
    get state() { return { active: state.active, maximized: state.maximized }; },
    minimize: () => post({ type: 'command', command: 'minimize' }),
    toggleMaximize: () => post({ type: 'command', command: 'toggle-maximize' }),
    close: () => post({ type: 'command', command: 'close' }),
    startDrag: () => post({ type: 'command', command: 'drag' }),
    openExternal: (url) => post({ type: 'open-external', url: String(url) }),
    refresh,
    on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  });

  // ---- keep rect/colours current ----
  const start = () => {
    applyState();
    refresh();
    new MutationObserver(refresh).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'style', 'data-theme', 'hidden'] });
    window.addEventListener('resize', refresh);
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', refresh);
    post({ type: 'ready' });
    if (window.__fujilitTestBar) installTestBar();
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
  if (document.documentElement) applyState();

  // ---- verification-only demo bar (FUJILIT_TESTBAR=1), used when the page has no title bar of its own ----
  function installTestBar() {
    if (document.querySelector('[data-window-control], #win-controls')) return;
    const css = document.createElement('style');
    css.textContent = `
      .fl-testbar{position:fixed;inset:0 0 auto 0;height:40px;z-index:2147483647;display:flex;align-items:center;
        background:#232524;color:#ecece8;border-top:1px solid rgba(255,255,255,.08);border-bottom:1px solid rgba(255,255,255,.10);
        font:600 12px/1 system-ui,sans-serif;letter-spacing:.12em;app-region:drag;-webkit-app-region:drag;box-sizing:border-box;user-select:none}
      html[data-window-active="false"] .fl-testbar{color:#7f827d}
      .fl-testbar .t{padding-left:16px;flex:1}
      .fl-testbar input{app-region:no-drag;-webkit-app-region:no-drag;width:420px;height:28px;margin-right:auto;border:0;border-radius:6px;
        background:rgba(255,255,255,.07);color:inherit;padding:0 10px}
      .fl-testbar button{app-region:no-drag;-webkit-app-region:no-drag;width:46px;height:39px;border:0;background:transparent;color:inherit;display:grid;place-items:center}
      .fl-testbar button:hover{background:rgba(255,255,255,.07)}
      .fl-testbar button[data-window-control="close"]:hover{background:#c42b1c;color:#fff}
      body{padding-top:40px}`;
    const bar = document.createElement('div');
    bar.className = 'fl-testbar';
    bar.setAttribute('data-window-titlebar', '');
    const svg = (d) => `<svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1">${d}</svg>`;
    bar.innerHTML = `<span class="t">FUJILIT</span><input placeholder="Search sims (host test bar)">
      <button data-window-control="minimize" aria-label="Minimize">${svg('<path d="M0 5.5h10"/>')}</button>
      <button data-window-control="maximize" aria-label="Maximize">${svg('<rect x=".5" y=".5" width="9" height="9"/>')}</button>
      <button data-window-control="close" aria-label="Close">${svg('<path d="M.5.5l9 9M9.5.5l-9 9"/>')}</button>`;
    document.head.appendChild(css);
    document.body.prepend(bar);
    refresh();
  }
})();
