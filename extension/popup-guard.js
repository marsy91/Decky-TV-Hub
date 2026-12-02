// Pop-up and redirect guard. Runs inside every site before its own scripts
// (page world, document_start).
//
//  1. Pop-ups: window.open does nothing; "new tab" links and forms open in the same
//     page; alert/confirm/prompt, "Leave site?" and "Allow notifications?" never show.
//  2. Redirects: the page may only move to a different site when YOU chose it -
//     a real click/trackpad tap on a link, or A on the controller (nav.js tells us
//     which link). A script that tries to send the page elsewhere is cancelled.
//  Frames are never sandboxed or restricted (players detect that and refuse to play).
//
//  Per-site shield: shield.js fires 'deckvideo-shield-off' when you've switched the
//  shield off for this site (R3 on the controller); everything here then steps aside.
(() => {
  // Big, trusted services: pop-up blocking only. Keep in step with background.js
  // and ALLOW_SITES in tools/build_rules.py.
  const TRUSTED = [
    'bbc.co.uk', 'bbc.com', 'youtube.com', 'google.com', 'google.co.uk', 'itv.com', 'itvx.com',
    'channel4.com', 'stv.tv', 'channel5.com', 'u.co.uk', 'uktvplay.co.uk', 'pluto.tv',
    'samsungtvplus.com', 'plex.tv', 'rakuten.tv', 'tubitv.com', 'sky.com', 'gbnews.com',
    'aljazeera.com', 'france24.com', 'dw.com', 'euronews.com', 'cbsnews.com', 'abcnews.go.com',
    'abcnews.com', 'nbcnews.com', 'livenowfox.com', 'nasa.gov', 'twitch.tv', 'apple.com',
    'microsoftonline.com', 'live.com',
    'xbox.com', 'xboxlive.com', 'microsoft.com', 'geforcenow.com', 'nvidia.com', 'amazon.com', 'amazon.co.uk', 'boosteroid.com', 'blacknut.com',
  ];

  // Shield off for this site? shield.js keeps this flag in the site's own storage so it
  // can be read instantly, before any of the site's scripts run.
  try { if (localStorage.getItem('deckvideo-shield') === 'off') return; } catch (_) {}

  let armed = true;
  const notify = (kind) => { if (armed) window.top.postMessage({ deckVideo: kind + '-blocked' }, '*'); };

  // Replace a property, remembering the original so the shield can be switched off.
  const restorers = [];
  function replace(obj, name, value) {
    try {
      const orig = Object.getOwnPropertyDescriptor(obj, name);
      Object.defineProperty(obj, name, { value, writable: true, configurable: true });
      restorers.push(() => {
        if (orig) Object.defineProperty(obj, name, orig); else delete obj[name];
      });
    } catch (_) {}
  }

  // ---------- 1. pop-ups and dialog boxes ----------
  replace(window, 'open', () => { notify('popup'); return null; });
  const sameTab = (el) => {
    if (armed && el && el.target && !['_self', '_top', '_parent', ''].includes(el.target)) el.target = '_self';
  };
  document.addEventListener('click', (e) => sameTab(e.target && e.target.closest && e.target.closest('a[target]')), true);
  document.addEventListener('submit', (e) => sameTab(e.target), true);
  document.addEventListener('auxclick', (e) => { if (armed && e.button === 1) e.preventDefault(); }, true);

  let dialogNotified = 0;
  const dialog = (ret) => () => {
    if (Date.now() - dialogNotified > 3000) { dialogNotified = Date.now(); notify('popup'); }
    return ret;
  };
  replace(window, 'alert', dialog(undefined));
  replace(window, 'confirm', dialog(false));
  replace(window, 'prompt', dialog(null));
  replace(window, 'print', dialog(undefined));

  // "Leave site?" boxes: ignore beforeunload handlers.
  try {
    const orig = Object.getOwnPropertyDescriptor(window, 'onbeforeunload');
    Object.defineProperty(window, 'onbeforeunload', { get: () => null, set: () => {}, configurable: true });
    restorers.push(() => { if (orig) Object.defineProperty(window, 'onbeforeunload', orig); });
  } catch (_) {}
  const addListener = EventTarget.prototype.addEventListener;
  EventTarget.prototype.addEventListener = function (type, fn, opts) {
    if (armed && this === window && String(type).toLowerCase() === 'beforeunload') return undefined;
    return addListener.call(this, type, fn, opts);
  };

  // "Show notifications?" prompts (a favourite of ad sites): always "denied".
  if (window.Notification) {
    replace(window.Notification, 'requestPermission', () => Promise.resolve('denied'));
    try {
      const orig = Object.getOwnPropertyDescriptor(window.Notification, 'permission');
      Object.defineProperty(window.Notification, 'permission', { get: () => 'denied', configurable: true });
      restorers.push(() => { if (orig) Object.defineProperty(window.Notification, 'permission', orig); else delete window.Notification.permission; });
    } catch (_) {}
  }
  if (window.PushManager) {
    replace(window.PushManager.prototype, 'subscribe', () => Promise.reject(new DOMException('Blocked by Decky TV Hub', 'NotAllowedError')));
  }

  // ---------- shield switched off for this site ----------
  addListener.call(document, 'deckvideo-shield-off', () => {
    if (!armed) return;
    armed = false;
    restorers.forEach((r) => r());
  });

  // ---------- 2. redirects ----------
  const SLD = ['co', 'com', 'org', 'net', 'gov', 'ac', 'edu', 'ltd', 'plc', 'me', 'sch', 'nhs'];
  function siteOf(host) {
    host = host.toLowerCase().replace(/\.$/, '');
    if (/^[\d.]+$/.test(host) || host.includes(':')) return host; // IP address
    const p = host.split('.');
    if (p.length > 2 && p[p.length - 1].length === 2 && SLD.includes(p[p.length - 2])) return p.slice(-3).join('.');
    return p.slice(-2).join('.');
  }
  const isTrusted = (host) => TRUSTED.some((t) => host === t || host.endsWith('.' + t));
  const strip = (u) => { try { const x = new URL(u, location.href); x.hash = ''; return x.href; } catch (_) { return ''; } };
  if (isTrusted(location.hostname)) return; // big services: pop-up blocking only

  // Redirects of the whole page (top frame only). Frames, including video players,
  // are left alone; if one drags the whole page away, background.js sends it back.
  if (window.top !== window || !window.navigation) return;

  // What you chose: a real click on a link, or A on the controller (from nav.js).
  let chosen = { url: '', t: 0 };
  document.addEventListener('click', (e) => {
    if (!e.isTrusted) return;
    const a = e.target && e.target.closest && e.target.closest('a[href]');
    if (a) chosen = { url: strip(a.href), t: Date.now() };
  }, true);
  // nav.js marks the link you pressed A on (the page DOM is shared between the two scripts).
  function pickedWithController(url) {
    for (const a of document.querySelectorAll('a[data-deckvideo-chosen]')) {
      if (Date.now() - Number(a.getAttribute('data-deckvideo-chosen')) < 3000 && strip(a.href) === url) return true;
    }
    return false;
  }
  // Tell background.js this move to another site was yours (via shield.js).
  const approve = () => window.postMessage({ deckVideo: 'approve' }, location.origin);

  navigation.addEventListener('navigate', (e) => {
    if (!armed) return;
    if (e.navigationType === 'traverse' || e.navigationType === 'reload') return; // back/forward/reload
    let dest;
    try { dest = new URL(e.destination.url); } catch (_) { return; }
    if (dest.protocol !== 'http:' && dest.protocol !== 'https:') return;
    if (siteOf(dest.hostname) === siteOf(location.hostname)) return;   // moving around the same site
    const url = strip(dest.href);
    if (e.userInitiated                                                // you clicked a link / submitted a form
        || (Date.now() - chosen.t < 3000 && chosen.url === url)         // the link you clicked
        || pickedWithController(url)) {                                // the link you pressed A on
      approve();
      return;
    }
    if (!e.cancelable) return; // background.js handles moves the page can't cancel
    e.preventDefault();
    notify('redirect');
  });
})();
