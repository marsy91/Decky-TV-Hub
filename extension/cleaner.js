// Floating-ad cleaner. Removes boxes pinned on top of the page (position fixed or
// sticky) that point to another site: "hot deals" bubbles, push-notification
// lures, and invisible full-screen click-jack links. Leaves alone the site's own
// menus (same-site links), anything holding the video, embedded players, and the
// Decky TV Hub highlight. Not used on the built-in services (see manifest).
// Runs in every frame, including embedded video players from other sites.
(() => {
  const inFrame = window.top !== window;

  const SLD = ['co', 'com', 'org', 'net', 'gov', 'ac', 'edu', 'ltd', 'plc', 'me', 'sch', 'nhs'];
  function siteOf(host) {
    host = host.toLowerCase();
    if (/^[\d.]+$/.test(host) || host.includes(':')) return host;
    const p = host.split('.');
    if (p.length > 2 && p[p.length - 1].length === 2 && SLD.includes(p[p.length - 2])) return p.slice(-3).join('.');
    return p.slice(-2).join('.');
  }
  const here = siteOf(location.hostname);
  const otherSite = (url) => {
    try {
      const u = new URL(url, location.href);
      return (u.protocol === 'http:' || u.protocol === 'https:') && siteOf(u.hostname) !== here;
    } catch (_) { return false; }
  };
  const isPlayerFrame = (f) => f.hasAttribute('allowfullscreen') || /fullscreen/.test(f.getAttribute('allow') || '');

  function looksLikeAd(el) {
    if (el.closest('[data-deckvideo]') || el === document.body || el === document.documentElement) return false;
    if (el.querySelector('video') || (document.fullscreenElement && el.contains(document.fullscreenElement))) return false;
    const cs = getComputedStyle(el);
    const pos = cs.position;
    // Pinned to the screen, or stacked on top of something (e.g. an ad box over the player).
    // Inside a video player frame only screen-pinned boxes count, so the player's own
    // controls and overlays are never touched.
    const stacked = !inFrame && pos === 'absolute' && (parseInt(cs.zIndex, 10) || 0) >= 10;
    const onTop = pos === 'fixed' || pos === 'sticky' || stacked;
    if (!onTop) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 20 || r.height < 20) return false;
    const links = el.matches('a[href]') ? [el] : Array.from(el.querySelectorAll('a[href]'));
    const frames = el.matches('iframe') ? [el] : Array.from(el.querySelectorAll('iframe'));
    if (frames.some(isPlayerFrame)) return false;
    // Players often nest another player frame, so frames only count on the main page.
    const adFrame = !inFrame && frames.some((f) => otherSite(f.src));
    const outLinks = links.filter((a) => otherSite(a.href)).length;
    // Mostly links to elsewhere (a site header might have one or two social links).
    const linkAd = outLinks > 0 && outLinks >= links.length / 2;
    return adFrame || linkAd;
  }

  let removed = 0;
  function sweep() {
    if (!document.body) return;
    // Ads are injected near the top of the page tree, or carry inline positioning.
    const cands = new Set([
      ...document.body.children,
      ...document.querySelectorAll('body > * > *, [style*="fixed"], [style*="sticky"], [style*="absolute"], [style*="z-index"]'),
    ]);
    for (const el of cands) {
      if (el.isConnected && looksLikeAd(el)) { el.remove(); removed++; }
    }
    document.documentElement.dataset.deckvideoAdsRemoved = String(removed);
  }

  let queued = false;
  const queue = () => {
    if (queued) return;
    queued = true;
    setTimeout(() => { queued = false; sweep(); }, 300);
  };
  // Not on pages whose shield you switched off (frames follow the page they're in).
  let pageHost = location.hostname;
  if (inFrame && location.ancestorOrigins && location.ancestorOrigins.length) {
    try { pageHost = new URL(location.ancestorOrigins[location.ancestorOrigins.length - 1]).hostname; } catch (_) {}
  }
  chrome.storage.local.get({ shieldOff: [] }).then(({ shieldOff }) => {
    if (Array.isArray(shieldOff) && shieldOff.includes(siteOf(pageHost))) return;
    sweep();
    new MutationObserver(queue).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'class'] });
    setInterval(sweep, 3000); // ads that slide in with animations
  }).catch(() => {});
})();
