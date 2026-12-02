// Per-site shield + approval relay (extension world, document_start, every frame).
//  * If you switched the shield off for the site you're on (R3 on the controller),
//    tell popup-guard.js to step aside. Frames follow the page they're in, so a
//    video player inside a shield-off site is left completely alone too.
//  * Passes "this move to another site was your choice" from popup-guard.js to
//    background.js, which otherwise sends the page straight back.
(() => {
  const SLD = ['co', 'com', 'org', 'net', 'gov', 'ac', 'edu', 'ltd', 'plc', 'me', 'sch', 'nhs'];
  function siteOf(host) {
    host = (host || '').toLowerCase().replace(/\.$/, '');
    if (/^[\d.]+$/.test(host) || host.includes(':')) return host;
    const p = host.split('.');
    if (p.length > 2 && p[p.length - 1].length === 2 && SLD.includes(p[p.length - 2])) return p.slice(-3).join('.');
    return p.slice(-2).join('.');
  }
  // The site whose shield applies: the page in the address bar, even from inside a frame.
  // Blank pages (about:blank pop-ups and frames) have no address of their own but share
  // the storage of the site that made them, so use that site's origin.
  const ownHost = () => location.hostname || (() => { try { return new URL(self.origin).hostname; } catch (_) { return ''; } })();
  function pageHost() {
    if (window.top === window) return ownHost();
    const anc = location.ancestorOrigins;
    if (anc && anc.length) { try { return new URL(anc[anc.length - 1]).hostname; } catch (_) {} }
    return ownHost();
  }
  const site = siteOf(pageHost());
  if (!site) return; // opaque/sandboxed page: nothing to look up

  // The flag popup-guard.js reads instantly on the next load (frames' storage is kept
  // per page by Chrome, so a player's flag only applies inside this site).
  const KEY = 'deckvideo-shield';
  chrome.storage.local.get({ shieldOff: [] }).then(({ shieldOff }) => {
    const off = Array.isArray(shieldOff) && shieldOff.includes(site);
    let flagged = false;
    try { flagged = localStorage.getItem(KEY) === 'off'; } catch (_) {}
    if (off) {
      try { localStorage.setItem(KEY, 'off'); } catch (_) {}
      document.dispatchEvent(new Event('deckvideo-shield-off')); // this load, if the flag wasn't set yet
    } else if (flagged) {
      // Shield was switched back on: this load started unprotected, so clear the flag and reload once.
      try { localStorage.removeItem(KEY); } catch (_) {}
      location.reload();
    }
  }).catch(() => {});

  if (window.top === window) {
    window.addEventListener('message', (e) => {
      if (e.source !== window || !e.data || e.data.deckVideo !== 'approve') return;
      try { chrome.runtime.sendMessage({ type: 'deck-approve' }); } catch (_) {}
    });
  }
})();
