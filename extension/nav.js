// Deck Nav: controller navigation for any website.
//   Left stick / D-pad : move the highlight      A : select / click
//   B                  : back (or leave fullscreen)
//   X : play / pause   Y : fullscreen video      LB / RB : seek -10s / +10s
//   LT / RT : volume   Right stick : scroll      View : search box   Menu : quick menu
//
// Pages can customise it (the launcher does):
//   window.deckNavOverrides = { <buttonIndex>: () => true }  // return true = handled
//   an element with [data-deck-nav-scope] limits the highlight to inside it (dialogs)
//   window.deckNav.focus(el) moves the highlight
(() => {
  if (window.__deckNav) return;
  window.__deckNav = true;

  const SELECTOR = [
    'a[href]', 'button', 'input:not([type="hidden"])', 'select', 'textarea', 'video',
    '[role="button"]', '[role="link"]', '[role="tab"]', '[role="menuitem"]', '[role="option"]',
    '[tabindex]:not([tabindex="-1"])',
  ].join(',');
  const DEAD = 0.5;          // stick deadzone for moving the highlight
  const SCROLL_DEAD = 0.15;  // right stick deadzone for scrolling
  const FIRST_REPEAT = 300;  // ms before a held direction repeats
  const REPEAT = 120;        // ms between repeats...
  const FAST_REPEAT = 55;    // ...speeding up after holding for a while
  const FAST_AFTER = 1200;

  let current = null;
  let pad = null;            // the controller in use (for haptics)

  // ---------- preferences + haptics ----------
  const prefs = { haptics: true };
  try {
    chrome.storage.local.get({ prefs: {} }).then(({ prefs: p }) => { if (p && p.haptics === false) prefs.haptics = false; }).catch(() => {});
    chrome.storage.onChanged.addListener((c) => { if (c.prefs) prefs.haptics = !(c.prefs.newValue && c.prefs.newValue.haptics === false); });
  } catch (_) {}
  // Short rumble through Steam Input: a light tick when the highlight moves, a firmer
  // bump on select / tab change.
  const HAPTIC = { tick: [14, 0, 0.22], select: [28, 0.15, 0.45], tab: [22, 0.1, 0.35], error: [60, 0.4, 0.2] };
  function buzz(kind = 'tick') {
    const a = prefs.haptics && pad && pad.vibrationActuator;
    if (!a || !a.playEffect) return;
    const [duration, strongMagnitude, weakMagnitude] = HAPTIC[kind] || HAPTIC.tick;
    a.playEffect('dual-rumble', { duration, strongMagnitude, weakMagnitude }).catch(() => {});
  }

  // ---------- highlight ring + help ----------
  // Neon cyan highlight with HUD-style corner brackets.
  const CYAN = '#00e5ff';
  const ring = document.createElement('div');
  ring.style.cssText = [
    'position:fixed', 'pointer-events:none', 'z-index:2147483647', 'display:none',
    `border:2px solid ${CYAN}`, 'border-radius:6px',
    `box-shadow:0 0 0 2px rgba(0,0,0,.7),0 0 16px ${CYAN},inset 0 0 14px rgba(0,229,255,.35)`,
    'transition:left .1s,top .1s,width .1s,height .1s',
  ].join(';');
  for (const [v, h] of [['top', 'left'], ['top', 'right'], ['bottom', 'left'], ['bottom', 'right']]) {
    const c = document.createElement('div');
    c.style.cssText = [
      'position:absolute', 'width:14px', 'height:14px', `${v}:-7px`, `${h}:-7px`,
      `border-${v}:4px solid ${CYAN}`, `border-${h}:4px solid ${CYAN}`,
      `filter:drop-shadow(0 0 4px ${CYAN})`,
    ].join(';');
    ring.appendChild(c);
  }

  const PANEL = [
    'position:fixed', 'left:50%', 'transform:translateX(-50%)',
    'z-index:2147483647', 'pointer-events:none', 'display:none',
    'background:rgba(4,8,16,.9)', 'color:#dff9ff',
    'font:600 15px/1.7 ui-monospace,"DejaVu Sans Mono",monospace', 'letter-spacing:.04em',
    'padding:12px 22px', 'border:1px solid rgba(0,229,255,.6)', 'text-align:center',
    `box-shadow:0 0 24px rgba(0,229,255,.25)`,
    'clip-path:polygon(12px 0,100% 0,100% calc(100% - 12px),calc(100% - 12px) 100%,0 100%,0 12px)',
  ];
  const help = document.createElement('div');
  help.style.cssText = [...PANEL, 'bottom:24px'].join(';');
  const key = (k) => `<b style="color:${CYAN}">${k}</b>`;
  help.innerHTML =
    `STICK/D-PAD move · ${key('A')} select · ${key('B')} back · ${key('X')} play/pause · ${key('Y')} fullscreen<br>` +
    `${key('LB/RB')} seek · ${key('LT/RT')} volume · R-STICK scroll · ${key('R3')} shield on/off · ${key('VIEW')} search (hold: record) · ${key('MENU')} quick menu`;
  let helpTimer = 0;
  function showHelp(ms = 5000) {
    help.style.display = 'block';
    clearTimeout(helpTimer);
    if (ms) helpTimer = setTimeout(() => (help.style.display = 'none'), ms);
  }

  // "Pop-up blocked" notice (from popup-guard.js and background.js).
  const notice = document.createElement('div');
  notice.style.cssText = [...PANEL, 'top:24px', 'color:#ff8ae6', 'border-color:rgba(255,43,214,.7)', 'box-shadow:0 0 24px rgba(255,43,214,.3)'].join(';');
  let noticeTimer = 0;
  function popupBlocked(text = '⛔ POP-UP BLOCKED', kind = 'block') {
    notice.textContent = text;
    const c = kind === 'off' ? '255,190,60' : kind === 'on' ? '0,229,255' : '255,43,214';
    notice.style.color = kind === 'off' ? '#ffd27a' : kind === 'on' ? '#9ff3ff' : '#ff8ae6';
    notice.style.borderColor = `rgba(${c},.7)`;
    notice.style.boxShadow = `0 0 24px rgba(${c},.3)`;
    notice.style.display = 'block';
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => (notice.style.display = 'none'), 2500);
  }
  // ● REC badge while a recording runs (recorder.js in any frame reports here).
  const recBadge = document.createElement('div');
  recBadge.style.cssText = [...PANEL, 'top:24px', 'left:auto', 'right:24px', 'transform:none', 'color:#ff9ab0',
    'border-color:rgba(255,60,90,.8)', 'box-shadow:0 0 24px rgba(255,60,90,.35)'].join(';');
  const mmss = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  function onRec(d) {
    if (d.on) { recBadge.textContent = `● REC ${mmss(d.secs || 0)}`; recBadge.style.display = 'block'; }
    else {
      recBadge.style.display = 'none';
      popupBlocked(d.saved ? `💾 SAVED TO DOWNLOADS/DECKY TV HUB · ${mmss(d.secs || 0)}` : '⚠ RECORDING EMPTY · NOTHING SAVED', d.saved ? 'on' : 'block');
    }
  }
  const REC_REASON = {
    none: '⚠ NO VIDEO PLAYING TO RECORD',
    protected: '⚠ THIS VIDEO IS PROTECTED AND CAN\'T BE RECORDED',
    blocked: '⚠ THIS SITE DOESN\'T ALLOW RECORDING ITS VIDEO',
  };
  function toggleRecord() {
    // World TV player (extension page): record directly. Sites: background picks the frame.
    if (location.protocol === 'chrome-extension:') {
      if (!window.deckRecorder) return;
      const r = window.deckRecorder.toggle();
      if (r && !r.ok && r.reason) popupBlocked(REC_REASON[r.reason] || REC_REASON.protected);
      return;
    }
    try {
      chrome.runtime.sendMessage({ type: 'deck-record' }, (r) => {
        if (r && !r.ok && r.reason) popupBlocked(REC_REASON[r.reason] || REC_REASON.protected);
      });
    } catch (_) {}
  }

  window.addEventListener('message', (e) => {
    if (!e.data) return;
    if (e.data.deckVideo === 'popup-blocked') popupBlocked();
    else if (e.data.deckVideo === 'redirect-blocked') popupBlocked('⛔ REDIRECT BLOCKED · STAYING ON THIS PAGE');
    else if (e.data.deckVideo === 'rec' && window.top === window) onRec(e.data);
  });
  try {
    chrome.runtime.onMessage.addListener((msg) => {
      if (!msg) return;
      if (msg.type === 'deck-popup-blocked') popupBlocked();
      else if (msg.type === 'deck-redirect-blocked') popupBlocked('⛔ REDIRECT BLOCKED · TOOK YOU BACK');
      else if (msg.type === 'deck-phone-opened') popupBlocked(`📲 SENT FROM YOUR PHONE · ${String(msg.host || '').toUpperCase()}`, 'on');
      else if (msg.type === 'deck-phone-locked') popupBlocked('🔒 YOUR PHONE SENT A LOCKED SITE · NOT OPENED');
      else if (msg.type === 'deck-sleep-warn') popupBlocked('🌙 SLEEP TIMER · CLOSING IN 1 MINUTE (CANCEL IN SETTINGS)', 'off');
      else if (msg.type === 'deck-sleep-now') {
        document.querySelectorAll('video, audio').forEach((m) => { try { m.pause(); } catch (_) {} });
        popupBlocked('🌙 GOODNIGHT · CLOSING DECKY TV HUB', 'off');
      }
    });
  } catch (_) { /* launcher page: no content-script messaging */ }
  // R3 (click the right stick): switch the shield off/on for this site. The page reloads.
  function toggleShield() {
    try {
      chrome.runtime.sendMessage({ type: 'deck-shield-toggle' }, (r) => {
        if (!r) return;
        try { if (r.off) localStorage.setItem('deckvideo-shield', 'off'); else localStorage.removeItem('deckvideo-shield'); } catch (_) {}
        popupBlocked(r.off ? `🛡 SHIELD OFF FOR ${r.site.toUpperCase()} · RELOADING` : `🛡 SHIELD ON FOR ${r.site.toUpperCase()} · RELOADING`, r.off ? 'off' : 'on');
        setTimeout(() => location.reload(), 900);
      });
    } catch (_) {}
  }
  function goHome() {
    try { chrome.runtime.sendMessage({ type: 'deck-home' }); } catch (_) { showHelp(); }
  }

  for (const el of [ring, help, notice, recBadge]) el.setAttribute('data-deckvideo', '');

  function mountUi() {
    const host = document.fullscreenElement || document.documentElement;
    if (ring.parentNode !== host) host.appendChild(ring);
    if (help.parentNode !== host) host.appendChild(help);
    if (notice.parentNode !== host) host.appendChild(notice);
    if (recBadge.parentNode !== host) host.appendChild(recBadge);
  }

  // ---------- picking elements ----------
  function isUsable(el) {
    if (el.closest && el.closest('[data-deckvideo]')) return false;
    if (el.disabled) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 6 || r.height < 6) return false;
    if (el.checkVisibility && !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
    return true;
  }

  function candidates() {
    const root = document.fullscreenElement || document.querySelector('[data-deck-nav-scope]') || document;
    return Array.from(root.querySelectorAll(SELECTOR)).filter(isUsable);
  }

  function inView(r) {
    return r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
  }

  function closestToCenter(list) {
    const cx = innerWidth / 2, cy = innerHeight / 3;
    let best = null, bestD = Infinity;
    for (const el of list) {
      const r = el.getBoundingClientRect();
      if (!inView(r)) continue;
      const d = Math.hypot(r.left + r.width / 2 - cx, r.top + r.height / 2 - cy);
      if (d < bestD) { bestD = d; best = el; }
    }
    return best;
  }

  function overlap(a1, a2, b1, b2) { return Math.min(a2, b2) - Math.max(a1, b1); }

  // What to scroll: the nearest scrollable box around the highlight (the launcher's
  // panel, a row of tiles) or else the page.
  function scroller(from, axis = 'y') {
    for (let el = from && from.parentElement; el && el !== document.body; el = el.parentElement) {
      const cs = getComputedStyle(el);
      const ov = axis === 'y' ? cs.overflowY : cs.overflowX;
      const big = axis === 'y' ? el.scrollHeight > el.clientHeight + 4 : el.scrollWidth > el.clientWidth + 4;
      if (big && /(auto|scroll)/.test(ov)) return el;
    }
    const main = document.querySelector('main');
    if (main && main.scrollHeight > main.clientHeight + 4 && /(auto|scroll)/.test(getComputedStyle(main).overflowY)) return main;
    return document.scrollingElement || document.documentElement;
  }

  // Spatial navigation: nearest element in the pressed direction,
  // preferring ones lined up with the current element.
  function findNext(from, dir, list) {
    const f = from.getBoundingClientRect();
    const fcx = f.left + f.width / 2, fcy = f.top + f.height / 2;
    let best = null, bestScore = Infinity;
    for (const el of list) {
      if (el === from || from.contains(el) || el.contains(from)) continue;
      const r = el.getBoundingClientRect();
      const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      let primary, secondary, lined;
      if (dir === 'right' || dir === 'left') {
        primary = dir === 'right' ? r.left - f.right : f.left - r.right;
        if ((dir === 'right' ? cx - fcx : fcx - cx) <= 4) continue;
        lined = overlap(f.top, f.bottom, r.top, r.bottom) > 0;
        secondary = lined ? Math.abs(r.top - f.top) : Math.abs(cy - fcy);
        // Left/right stays roughly in the same row: no jumping diagonally to another row.
        if (!lined && secondary > Math.abs(cx - fcx)) continue;
      } else {
        primary = dir === 'down' ? r.top - f.bottom : f.top - r.bottom;
        if ((dir === 'down' ? cy - fcy : fcy - cy) <= 4) continue;
        lined = overlap(f.left, f.right, r.left, r.right) > 0;
        // lined up: prefer the same left edge (a wide box above a row of buttons goes to the first one)
        secondary = lined ? Math.abs(r.left - f.left) : Math.abs(cx - fcx);
      }
      const score = Math.max(primary, 0) + (lined ? secondary * 0.3 : secondary * 2 + 200);
      if (score < bestScore) { bestScore = score; best = el; }
    }
    return best;
  }

  function setCurrent(el) {
    current = el;
    try { el.focus({ preventScroll: true }); } catch (_) {}
    const r = el.getBoundingClientRect();
    if (r.top < 60 || r.bottom > innerHeight - 60 || r.left < 0 || r.right > innerWidth) {
      el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' });
    }
  }

  function move(dir) {
    const list = candidates();
    // Follow focus changes made with the trackpad or keyboard.
    const focused = document.activeElement;
    if (focused && focused !== current && list.includes(focused)) current = focused;
    if (!current || !current.isConnected || !isUsable(current) || !list.includes(current) || !inView(current.getBoundingClientRect())) {
      const start = closestToCenter(list);
      if (start) setCurrent(start);
      return;
    }
    const next = findNext(current, dir, list);
    if (next) { setCurrent(next); buzz('tick'); }
    else if (dir === 'down' || dir === 'up') scroller(current).scrollBy({ top: (dir === 'down' ? 1 : -1) * innerHeight * 0.6, behavior: 'smooth' });
    else buzz('error');
  }

  // ---------- video helpers ----------
  function mainVideo() {
    let best = null, bestArea = 0;
    for (const v of document.querySelectorAll('video')) {
      const r = v.getBoundingClientRect();
      const area = r.width * r.height;
      if (area > bestArea) { bestArea = area; best = v; }
    }
    return best;
  }

  function togglePlay() {
    const v = mainVideo();
    if (!v) return false;
    if (v.paused) v.play().catch(() => {}); else v.pause();
    return true;
  }

  let fakeFull = null; // CSS fallback when the browser refuses real fullscreen
  function toggleFullscreen() {
    if (document.fullscreenElement) { document.exitFullscreen().catch(() => {}); return; }
    if (fakeFull) { fakeFull.style.cssText = fakeFull.dataset.deckNavCss || ''; fakeFull = null; return; }
    const v = mainVideo();
    if (!v) return;
    const target = v.closest('.html5-video-player, [class*="player" i]') || v;
    target.requestFullscreen().catch(() => {
      fakeFull = v;
      v.dataset.deckNavCss = v.style.cssText;
      v.style.cssText = 'position:fixed!important;inset:0!important;width:100vw!important;height:100vh!important;z-index:2147483646!important;background:#000!important;object-fit:contain!important';
    });
  }

  function seek(sec) { const v = mainVideo(); if (v) v.currentTime = Math.max(0, v.currentTime + sec); }
  function volume(d) { const v = mainVideo(); if (v) { v.muted = false; v.volume = Math.min(1, Math.max(0, v.volume + d)); } }

  // ---------- actions ----------
  function activate() {
    if (!current || !current.isConnected) { move('down'); return; }
    buzz('select');
    if (current.tagName === 'VIDEO') { togglePlay(); return; }
    if (current.matches('input, textarea, select')) {
      current.focus();
      current.click();
      return;
    }
    // Kiosk mode has no tabs, so open "new tab" links in the same page.
    const link = current.closest('a[target]');
    if (link && link.target !== '_self') link.target = '_self';
    // Tell popup-guard.js this link is your choice, so it may leave the site.
    const chosen = current.closest('a[href]');
    if (chosen) chosen.setAttribute('data-deckvideo-chosen', String(Date.now()));
    current.click();
  }

  function back() {
    if (document.fullscreenElement || fakeFull) { toggleFullscreen(); return; }
    history.back();
  }

  function focusSearch() {
    const s = document.querySelector('input[type="search"], input[name="search_query"], input[name="q"], input[aria-label*="search" i], input[placeholder*="search" i]');
    if (s) { setCurrent(s); s.click(); }
  }

  // ---------- quick menu (Menu on a website) ----------
  // A side panel like Steam's quick access menu. While it's open the D-pad moves in
  // the menu, A picks, B or Menu closes.
  const qHost = document.createElement('div');
  qHost.setAttribute('data-deckvideo', '');
  // A popover sits in the browser's top layer: above any site dialog or banner.
  qHost.style.cssText = 'position:fixed;inset:0 0 0 auto;width:300px;height:100vh;margin:0;padding:0;border:0;background:transparent;overflow:visible;z-index:2147483647;display:none';
  if ('popover' in HTMLElement.prototype) qHost.popover = 'manual';
  const qRoot = qHost.attachShadow({ mode: 'closed' });
  qRoot.innerHTML = `<style>
    .panel { position: fixed; top: 0; right: 0; bottom: 0; width: 300px; padding: 22px 16px; box-sizing: border-box;
      background: #050a12; border-left: 1px solid rgba(0, 229, 255, .55); box-shadow: -10px 0 40px rgba(0, 0, 0, .6);
      font: 600 15px/1.3 system-ui, sans-serif; color: #dff9ff; display: flex; flex-direction: column; gap: 6px;
      animation: in .14s ease-out; }
    @keyframes in { from { transform: translateX(40px); opacity: 0; } }
    h2 { margin: 0 0 4px; font: 800 13px/1.3 ui-monospace, monospace; letter-spacing: .2em; color: #00e5ff; }
    .site { margin: 0 0 10px; font: 500 12px/1.4 ui-monospace, monospace; color: #6f93a8; word-break: break-all; }
    .item { padding: 11px 14px; border: 1px solid transparent; display: flex; justify-content: space-between; gap: 10px; }
    .item.sel { border-color: #00e5ff; background: rgba(0, 229, 255, .14); box-shadow: 0 0 16px rgba(0, 229, 255, .25); }
    .item small { color: #6f93a8; font-weight: 500; }
    .hint { margin-top: auto; font: 500 11px/1.6 ui-monospace, monospace; color: #6f93a8; letter-spacing: .08em; }
  </style><div class="panel"><h2>QUICK MENU</h2><div class="site"></div><div class="items"></div>
    <div class="hint">D-PAD MOVE · A SELECT · B / MENU CLOSE</div></div>`;
  let qOpen = false, qSel = 0, qItems = [];
  const send = (msg) => new Promise((res) => { try { chrome.runtime.sendMessage(msg, res); } catch (_) { res(null); } });
  function qDraw() {
    const box = qRoot.querySelector('.items');
    box.innerHTML = '';
    qItems.forEach((it, i) => {
      const d = document.createElement('div');
      d.className = 'item' + (i === qSel ? ' sel' : '');
      d.innerHTML = `<span></span><small></small>`;
      d.firstChild.textContent = it.label;
      d.lastChild.textContent = it.note || '';
      box.appendChild(d);
    });
  }
  async function openQuick() {
    const st = await send({ type: 'deck-shield-get' });
    const zoom = await send({ type: 'deck-zoom', delta: 0 });
    qItems = [
      { label: '⌂  Back to launcher', run: goHome },
      { label: '▦  Add to Multiview', run: async () => {
        const r = await send({ type: 'deck-mv-add', item: { kind: 'web', name: (document.title || location.hostname).slice(0, 60), url: location.href } });
        popupBlocked(r && r.ok ? `▦ ADDED TO MULTIVIEW (${r.count}/4)` : (r && r.full ? '▦ MULTIVIEW IS FULL (4)' : '▦ ALREADY IN MULTIVIEW'), 'on');
      } },
      { label: '●  Record', note: 'or hold View', run: toggleRecord },
      { label: '🛡  Shield', note: st && st.off ? 'off · turn on' : 'on · turn off', run: toggleShield },
      { label: '－  Zoom out', note: zoom ? `${Math.round(zoom.zoom * 100)}%` : '', run: async () => { const z = await send({ type: 'deck-zoom', delta: -0.1 }); popupBlocked(`🔍 ZOOM ${Math.round(((z && z.zoom) || 1) * 100)}%`, 'on'); }, keep: true },
      { label: '＋  Zoom in', run: async () => { const z = await send({ type: 'deck-zoom', delta: 0.1 }); popupBlocked(`🔍 ZOOM ${Math.round(((z && z.zoom) || 1) * 100)}%`, 'on'); }, keep: true },
      { label: '🌙  Sleep in 30 min', run: async () => { await send({ type: 'deck-sleep-set', mins: 30 }); popupBlocked('🌙 SLEEP TIMER · 30 MINUTES', 'off'); } },
      { label: '✕  Close', run: () => {} },
    ];
    qSel = 0;
    qRoot.querySelector('.site').textContent = location.hostname;
    qDraw();
    if (qHost.parentNode !== document.documentElement) document.documentElement.appendChild(qHost);
    qHost.style.display = 'block';
    try { if (qHost.showPopover && !qHost.matches(':popover-open')) qHost.showPopover(); } catch (_) {}
    qOpen = true;
    buzz('tab');
  }
  function closeQuick() {
    qOpen = false;
    try { if (qHost.hidePopover && qHost.matches(':popover-open')) qHost.hidePopover(); } catch (_) {}
    qHost.style.display = 'none';
  }
  function quickPress(i) {
    if (i === 1 || i === 9) { closeQuick(); buzz('tick'); return; }
    if (i === 0) {
      const it = qItems[qSel];
      buzz('select');
      if (!it.keep) closeQuick();
      Promise.resolve(it.run()).then(() => { if (it.keep && qOpen) openQuick().then(() => { qSel = qItems.indexOf(qItems.find((x) => x.label === it.label)); qDraw(); }); });
    }
  }
  // Keyboard / trackpad users (and tests): arrows, Enter, Escape work in the quick menu too.
  document.addEventListener('keydown', (e) => {
    if (!qOpen) return;
    const k = { ArrowUp: 'up', ArrowDown: 'down' }[e.key];
    if (k) quickMove(k);
    else if (e.key === 'Enter') quickPress(0);
    else if (e.key === 'Escape') quickPress(1);
    else return;
    e.preventDefault(); e.stopPropagation();
  }, true);
  document.addEventListener('deckvideo-open-quick', () => { if (location.protocol.startsWith('http') && window.top === window) openQuick(); });

  function quickMove(dir) {
    if (dir !== 'up' && dir !== 'down') return;
    qSel = (qSel + (dir === 'down' ? 1 : -1) + qItems.length) % qItems.length;
    qDraw();
    buzz('tick');
  }

  // ---------- gamepad loop ----------
  // Standard mapping: 0 A, 1 B, 2 X, 3 Y, 4 LB, 5 RB, 6 LT, 7 RT, 8 View, 9 Menu, 12-15 D-pad
  const BUTTONS = {
    0: activate, 1: back, 2: togglePlay, 3: toggleFullscreen,
    4: () => seek(-10), 5: () => seek(10), 6: () => volume(-0.1), 7: () => volume(0.1),
    8: focusSearch, 9: () => (location.protocol.startsWith('http') ? openQuick() : goHome()), 11: toggleShield,
  };
  function press(i) {
    if (qOpen) { quickPress(i); return; }
    const o = window.deckNavOverrides;
    if (o && o[i] && o[i]() === true) return;
    if (BUTTONS[i]) BUTTONS[i]();
  }
  window.deckNav = { focus: (el) => el && setCurrent(el), showHelp, buzz, notice: popupBlocked, openQuick };
  const prevButtons = {};
  const held = { dir: null, since: 0, last: 0 };

  function readDirection(gp) {
    const b = (i) => gp.buttons[i] && gp.buttons[i].pressed;
    if (b(12)) return 'up';
    if (b(13)) return 'down';
    if (b(14)) return 'left';
    if (b(15)) return 'right';
    let x = gp.axes[0] || 0, y = gp.axes[1] || 0;
    if (gp.mapping !== 'standard' && gp.axes.length >= 8 && (Math.abs(gp.axes[6]) > DEAD || Math.abs(gp.axes[7]) > DEAD)) {
      x = gp.axes[6]; y = gp.axes[7]; // D-pad reported as a hat on some drivers
    }
    if (Math.max(Math.abs(x), Math.abs(y)) < DEAD) return null;
    return Math.abs(x) > Math.abs(y) ? (x > 0 ? 'right' : 'left') : (y > 0 ? 'down' : 'up');
  }

  let announced = false;
  let viewSince = 0, viewUsed = false, menuSince = 0;
  // Cloud gaming sites: hands off the controller (see GAME_HOSTS).
  const GAME_HOSTS = ['xbox.com', 'geforcenow.com', 'nvidia.com', 'luna.amazon.com', 'luna.amazon.co.uk', 'boosteroid.com', 'blacknut.com'];
  const GAME_MODE = location.protocol.startsWith('http') && GAME_HOSTS.some((h) => location.hostname === h || location.hostname.endsWith('.' + h))
    && (!location.hostname.endsWith('xbox.com') || /\/play(\/|$)/.test(location.pathname));
  function poll(now) {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const gp of pads) {
      if (!gp || !gp.connected) continue;
      pad = gp;
      if (!announced) {
        announced = true;
        if (GAME_MODE) popupBlocked('🎮 GAME MODE · CONTROLLER GOES TO THE GAME · HOLD MENU 2s FOR THE LAUNCHER', 'on');
        else if (!window.deckNavOverrides) showHelp();
      }

      // Cloud gaming: the controller belongs to the game. Only "hold Menu 2 s" (launcher) works.
      if (GAME_MODE) {
        const menu = gp.buttons[9] && gp.buttons[9].pressed;
        if (menu && !menuSince) menuSince = now;
        if (!menu) menuSince = 0;
        if (menu && menuSince && now - menuSince > 2000) { menuSince = 0; goHome(); }
        break;
      }

      gp.buttons.forEach((btn, i) => {
        const key = gp.index + ':' + i;
        if (i === 8) {
          // View: tap = search box, hold = start/stop recording.
          if (btn.pressed && !prevButtons[key]) { viewSince = now; viewUsed = false; }
          if (btn.pressed && !viewUsed && now - viewSince > 600) { viewUsed = true; toggleRecord(); }
          if (!btn.pressed && prevButtons[key] && !viewUsed) press(8);
        } else if (btn.pressed && !prevButtons[key]) press(i);
        prevButtons[key] = btn.pressed;
      });

      const dir = readDirection(gp);
      const step = (d) => (qOpen ? quickMove(d) : move(d));
      if (dir !== held.dir) {
        held.dir = dir; held.since = now; held.last = now;
        if (dir) step(dir);
      } else if (dir && now - held.since > FIRST_REPEAT && now - held.last > (now - held.since > FAST_AFTER ? FAST_REPEAT : REPEAT)) {
        held.last = now; step(dir);
      }

      const sx = gp.axes[2] || 0, sy = gp.axes[3] || 0;
      if (Math.abs(sx) > SCROLL_DEAD || Math.abs(sy) > SCROLL_DEAD) {
        const box = scroller(current || document.activeElement);
        box.scrollBy(Math.abs(sx) > SCROLL_DEAD ? sx * 22 : 0, Math.abs(sy) > SCROLL_DEAD ? sy * 22 : 0);
      }
      break; // first connected controller only
    }

    mountUi();
    if (current && current.isConnected) {
      const r = current.getBoundingClientRect();
      ring.style.display = 'block';
      ring.style.left = r.left - 4 + 'px';
      ring.style.top = r.top - 4 + 'px';
      ring.style.width = r.width + 8 + 'px';
      ring.style.height = r.height + 8 + 'px';
    } else {
      ring.style.display = 'none';
    }
    requestAnimationFrame(poll);
  }

  try {
    chrome.runtime.sendMessage({ type: 'deck-shield-get' }, (r) => {
      if (r && r.off) setTimeout(() => popupBlocked('🛡 SHIELD OFF ON THIS SITE · R3 TO TURN IT ON', 'off'), 800);
    });
  } catch (_) { /* launcher page */ }

  window.addEventListener('gamepadconnected', () => { if (!window.deckNavOverrides) showHelp(); });
  requestAnimationFrame(poll);
})();
