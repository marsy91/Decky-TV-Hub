// Multiview website boxes: "video only" view and sound control.
// Runs in every frame, but only does anything inside Decky TV Hub's Multiview page:
//  * finds the site's video (or its video player frame) and makes it fill the box,
//    hiding menus, ads and text around it;
//  * mutes / unmutes on request, so sound follows the highlighted box (also inside
//    players nested in the site).
(() => {
  if (window.top === window) return;
  const extOrigin = new URL(chrome.runtime.getURL('')).origin;
  const anc = Array.from(location.ancestorOrigins || []);
  if (!anc.includes(extOrigin)) return;          // not inside Multiview
  const direct = anc[0] === extOrigin;            // this frame is a box's own page

  let videoOnly = true;
  let muted = true;
  let volume = 1;
  let filled = null;

  const style = document.createElement('style');
  style.textContent = `
    [data-dv-fill] { position: fixed !important; inset: 0 !important; width: 100vw !important; height: 100vh !important;
      max-width: none !important; max-height: none !important; margin: 0 !important; z-index: 2147483646 !important;
      background: #000 !important; object-fit: contain !important; transform: none !important; border: 0 !important; }
    [data-dv-chain] { transform: none !important; filter: none !important; contain: none !important;
      will-change: auto !important; perspective: none !important; clip-path: none !important; }
    html.dv-tile, html.dv-tile body { overflow: hidden !important; }`;
  (document.head || document.documentElement).appendChild(style);

  function visibleArea(el) {
    const r = el.getBoundingClientRect();
    if (r.width < 120 || r.height < 70) return 0;
    if (el.checkVisibility && !el.checkVisibility({ checkVisibilityCSS: true })) return 0;
    return r.width * r.height;
  }
  // The main picture: the biggest video, or the biggest frame if the player lives in one.
  function pick() {
    let best = null, bestArea = 0;
    for (const v of document.querySelectorAll('video')) {
      const a = visibleArea(v) * 1.6; // prefer a real video over a frame of similar size
      if (a > bestArea) { bestArea = a; best = v; }
    }
    for (const f of document.querySelectorAll('iframe')) {
      const a = visibleArea(f);
      if (a > bestArea) { bestArea = a; best = f; }
    }
    return best;
  }
  function clear() {
    document.querySelectorAll('[data-dv-fill]').forEach((e) => e.removeAttribute('data-dv-fill'));
    document.querySelectorAll('[data-dv-chain]').forEach((e) => e.removeAttribute('data-dv-chain'));
    document.documentElement.classList.remove('dv-tile');
    filled = null;
  }
  function apply() {
    if (!videoOnly) { if (filled) clear(); return; }
    const el = (filled && filled.isConnected) ? filled : pick();
    if (!el) return;
    if (el !== filled) {
      clear();
      el.setAttribute('data-dv-fill', '');
      for (let p = el.parentElement; p && p !== document.documentElement; p = p.parentElement) p.setAttribute('data-dv-chain', '');
      filled = el;
    }
    document.documentElement.classList.add('dv-tile');
  }
  function audio() {
    for (const v of document.querySelectorAll('video, audio')) {
      if (v.muted !== muted) v.muted = muted;
      if (!muted && Math.abs(v.volume - volume) > 0.01) v.volume = volume;
      // Live players often wait for a click: muted autoplay is always allowed.
      if (v.paused && !v.ended && v.readyState >= 2 && !v.dataset.dvTried) { v.dataset.dvTried = '1'; v.play().catch(() => {}); }
    }
    for (const f of document.querySelectorAll('iframe')) {
      try { f.contentWindow.postMessage({ deckVideo: 'tile-audio', muted, volume, videoOnly }, '*'); } catch (_) {}
    }
  }

  window.addEventListener('message', (e) => {
    if (e.source !== window.parent || !e.data || typeof e.data.deckVideo !== 'string') return;
    const d = e.data;
    if (d.deckVideo === 'tile-audio' || d.deckVideo === 'tile-mode') {
      if (typeof d.muted === 'boolean') muted = d.muted;
      if (typeof d.volume === 'number') volume = d.volume;
      if (typeof d.videoOnly === 'boolean') videoOnly = d.videoOnly;
      apply();
      audio();
    }
  });
  document.addEventListener('play', audio, true);
  apply();
  audio();
  setInterval(() => { apply(); audio(); }, 1000);
  if (direct) window.parent.postMessage({ deckVideo: 'tile-ready' }, extOrigin);
})();
