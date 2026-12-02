// Decky TV Hub background: pop-up tabs, "go home", undoing ad redirects, ad-hiding
// styles and the per-site shield switch.

const SLD = ['co', 'com', 'org', 'net', 'gov', 'ac', 'edu', 'ltd', 'plc', 'me', 'sch', 'nhs'];
function siteOf(host) {
  host = (host || '').toLowerCase().replace(/\.$/, '');
  if (/^[\d.]+$/.test(host) || host.includes(':')) return host;
  const p = host.split('.');
  if (p.length > 2 && p[p.length - 1].length === 2 && SLD.includes(p[p.length - 2])) return p.slice(-3).join('.');
  return p.slice(-2).join('.');
}
function siteOfUrl(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'http:' || u.protocol === 'https:' ? siteOf(u.hostname) : null;
  } catch (_) { return null; }
}
// Big services: pop-up blocking only, no ad lists. Keep in step with popup-guard.js.
const TRUSTED = [
  'bbc.co.uk', 'bbc.com', 'youtube.com', 'google.com', 'google.co.uk', 'itv.com', 'itvx.com',
  'channel4.com', 'stv.tv', 'channel5.com', 'u.co.uk', 'uktvplay.co.uk', 'pluto.tv',
  'samsungtvplus.com', 'plex.tv', 'rakuten.tv', 'tubitv.com', 'sky.com', 'gbnews.com',
  'aljazeera.com', 'france24.com', 'dw.com', 'euronews.com', 'cbsnews.com', 'abcnews.go.com',
  'abcnews.com', 'nbcnews.com', 'livenowfox.com', 'nasa.gov', 'twitch.tv', 'apple.com',
  'microsoftonline.com', 'live.com',
  'xbox.com', 'xboxlive.com', 'microsoft.com', 'geforcenow.com', 'nvidia.com', 'amazon.com', 'amazon.co.uk', 'boosteroid.com', 'blacknut.com',
];
const trusted = (site) => !!site && TRUSTED.some((t) => site === t || site.endsWith('.' + t));

// ---------- per-site shield ----------
async function shieldOffList() {
  const { shieldOff } = await chrome.storage.local.get({ shieldOff: [] });
  return Array.isArray(shieldOff) ? shieldOff : [];
}
async function setShield(site, off) {
  if (!site) return shieldOffList();
  let list = await shieldOffList();
  list = list.filter((s) => s !== site);
  if (off) list.push(site);
  await chrome.storage.local.set({ shieldOff: list });
  await syncShieldRules(list);
  return list;
}
// Ad-network rules step aside for shield-off sites (dynamic rules 1000+).
// Updates run one at a time: two overlapping rewrites would clash over rule ids.
let ruleQueue = Promise.resolve();
function syncShieldRules(list) {
  ruleQueue = ruleQueue.then(() => writeShieldRules(list)).catch((e) => console.warn('shield rules:', e && e.message));
  return ruleQueue;
}
async function writeShieldRules(list) {
  if (!list) list = await shieldOffList();
  const old = (await chrome.declarativeNetRequest.getDynamicRules()).filter((r) => r.id >= 1000 && r.id < 9000);
  const addRules = [];
  list.forEach((site, i) => {
    addRules.push({
      id: 1000 + i * 2, priority: 5, action: { type: 'allowAllRequests' },
      condition: { requestDomains: [site], resourceTypes: ['main_frame', 'sub_frame'] },
    });
    addRules.push({ // let the site send the page anywhere
      id: 1001 + i * 2, priority: 5, action: { type: 'allow' },
      condition: { initiatorDomains: [site], resourceTypes: ['main_frame'] },
    });
  });
  await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: old.map((r) => r.id), addRules });
}
// Always sync from the saved list (not a list captured earlier), so start-up can't undo a change.
const resync = () => syncShieldRules(null);
chrome.runtime.onInstalled.addListener(resync);
chrome.runtime.onStartup.addListener(resync);

// ---------- pop-ups ----------
// The app is a single full-screen page with no tabs, so any new tab or window
// is a pop-up you can't get out of with the controller. Close it at once
// (even with the shield off: there's no way to see or leave a second tab).
chrome.tabs.onCreated.addListener(async (tab) => {
  const tabs = await chrome.tabs.query({});
  if (tabs.length <= 1) return; // the app's own page
  // Let the site's window.open() call finish first: closing the new tab while the
  // page is still inside that call can freeze the page.
  await new Promise((r) => setTimeout(r, 250));
  chrome.tabs.remove(tab.id).catch(() => {});
  const under = tabs.find((t) => t.id === tab.openerTabId) || tabs.find((t) => t.id !== tab.id);
  if (under) chrome.tabs.sendMessage(under.id, { type: 'deck-popup-blocked' }).catch(() => {});
});

// ---------- messages from pages ----------
const approvedAt = new Map(); // tabId -> time (also kept in storage.session in case the worker restarts)
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (!msg) return;
  const tabId = sender.tab && sender.tab.id;
  if (msg.type === 'deck-home' && tabId) {
    chrome.tabs.update(tabId, { url: chrome.runtime.getURL('launcher.html') });
  } else if (msg.type === 'deck-approve' && tabId) {
    // The page is moving to another site because you chose a link.
    approvedAt.set(tabId, Date.now());
    chrome.storage.session.set({ ['ok:' + tabId]: Date.now() });
  } else if (msg.type === 'deck-shield-toggle' && tabId) {
    // R3 on a site: flip its shield (nav.js reloads the page so it takes effect).
    const site = siteOfUrl(sender.url);
    if (!site) { reply(null); return; }
    (async () => {
      const list = await shieldOffList();
      const off = !list.includes(site);
      try { await setShield(site, off); } catch (_) {}
      reply({ site, off }); // nav.js saves the instant-read flag, then reloads the page
    })();
    return true;
  } else if (msg.type === 'deck-shield-get') {
    const site = msg.site || siteOfUrl(sender.url);
    shieldOffList().then((list) => reply({ site, off: list.includes(site), list }), () => reply(null));
    return true;
  } else if (msg.type === 'deck-shield-set') {
    setShield(msg.site, !!msg.off).then((list) => reply({ list }), () => reply({ list: [] }));
    return true;  } else if (msg.type === 'deck-shield-replace') {
    // Backup import: the whole shield-off list at once.
    const list = (Array.isArray(msg.list) ? msg.list : []).filter((x) => typeof x === 'string');
    chrome.storage.local.set({ shieldOff: list }).then(() => syncShieldRules(list)).then(() => reply({ list }), () => reply({ list }));
    return true;
  } else if (msg.type === 'deck-history') {
    addHistory({ url: msg.url, title: msg.title, note: msg.note, logo: msg.logo, key: 'tv:' + msg.title }).then(() => reply({ ok: true }));
    return true;
  } else if (msg.type === 'deck-history-clear') {
    chrome.storage.local.set({ history: [] }).then(() => reply({ ok: true }));
    return true;
  } else if (msg.type === 'deck-record' && tabId) {
    recordToggle(tabId).then(reply, () => reply({ ok: false, reason: 'none' }));
    return true;
  } else if (msg.type === 'deck-save-recording') {
    chrome.downloads.download({ url: msg.url, filename: msg.filename, conflictAction: 'uniquify', saveAs: false })
      .then(() => reply({ ok: true }), () => reply({ ok: false }));
    return true;
  } else if (msg.type === 'deck-phone' && !tabId) {
    phoneMessage(msg).then(() => reply({ ok: true }), () => reply({ ok: false }));
    return true;
  } else if (msg.type === 'deck-phone-set') {
    setPhone(msg.on, msg.newCode).then(reply, () => reply(null));
    return true;
  } else if (msg.type === 'deck-zoom' && tabId) {
    // Quick menu zoom (this page only; Settings sets the default).
    chrome.tabs.getZoom(tabId).then(async (z) => {
      const next = Math.min(2, Math.max(0.5, Math.round((z + (Number(msg.delta) || 0)) * 10) / 10));
      if (next !== z) await chrome.tabs.setZoom(tabId, next);
      reply({ zoom: next });
    }, () => reply(null));
    return true;
  } else if (msg.type === 'deck-mv-add') {
    mvAdd(msg.item).then(reply);
    return true;
  } else if (msg.type === 'deck-mv-frames' && tabId) {
    mvFrames(tabId, !!msg.on).then(() => reply({ ok: true }));
    return true;
  } else if (msg.type === 'deck-sleep-set') {
    setSleep(Number(msg.mins) || 0).then((at) => reply({ sleepAt: at }));
    return true;
  }
});

// ---------- ad-hiding styles (EasyList element rules) ----------
// Added to each page and frame unless the page is a built-in service or has its shield off.
chrome.webNavigation.onCommitted.addListener(async (d) => {
  const frameSite = siteOfUrl(d.url);
  if (!frameSite) return;
  let pageSite = frameSite;
  if (d.frameId !== 0) {
    try {
      const tab = await chrome.tabs.get(d.tabId);
      pageSite = siteOfUrl(tab.url);
    } catch (_) { return; }
  }
  if (!pageSite || trusted(pageSite)) return;
  if ((await shieldOffList()).includes(pageSite)) return;
  chrome.scripting.insertCSS({ target: { tabId: d.tabId, frameIds: [d.frameId] }, files: ['rules/cosmetic.css'], origin: 'USER' }).catch(() => {});
});

// ---------- undo moves to another site you didn't choose ----------
// popup-guard.js cancels script redirects the page itself starts. A move started
// from inside a frame (an ad in a video player, say) can't be cancelled from the
// page, so it's undone here as soon as it lands. Video players load untouched.
const YOURS = ['typed', 'auto_bookmark', 'reload', 'start_page', 'generated', 'keyword', 'keyword_generated'];

chrome.webNavigation.onCommitted.addListener(async (d) => {
  if (d.frameId !== 0) return;
  const key = 'site:' + d.tabId;
  // Multiview counts as a "site" too, so an ad in one of its boxes can't drag the app away.
  const site = siteOfUrl(d.url) || (d.url.startsWith(chrome.runtime.getURL('multiview.html')) ? '__multiview' : null);
  const store = await chrome.storage.session.get(key);
  const prev = store[key];
  await chrome.storage.session.set({ [key]: site });

  if (!site || !prev || prev === site) return;                      // from the launcher, or same site
  if (YOURS.includes(d.transitionType)) return;
  if ((d.transitionQualifiers || []).includes('forward_back')) return;
  if (trusted(prev)) return;
  if ((await shieldOffList()).includes(prev)) return;              // shield off on that site
  // Did you choose it? The "yes" message can arrive just after the page lands, so wait a moment.
  const chose = async () => {
    const s = await chrome.storage.session.get('ok:' + d.tabId);
    const t = Math.max(approvedAt.get(d.tabId) || 0, s['ok:' + d.tabId] || 0);
    return Date.now() - t < 10000;
  };
  if (await chose()) return;
  await new Promise((r) => setTimeout(r, 600));
  if (await chose()) return;

  // Not your choice: go back to where you were.
  await chrome.storage.session.set({ [key]: prev });
  chrome.tabs.goBack(d.tabId).catch(() => {});
  for (const ms of [1500, 3500]) {
    setTimeout(() => chrome.tabs.sendMessage(d.tabId, { type: 'deck-redirect-blocked' }).catch(() => {}), ms);
  }
});

chrome.tabs.onRemoved.addListener((tabId) => chrome.storage.session.remove(['site:' + tabId, 'ok:' + tabId]));


// ---------- Continue watching ----------
// The last page you watched on each site (and World TV channels), newest first.
async function addHistory(entry) {
  if (!entry || !entry.url) return;
  const { history } = await chrome.storage.local.get({ history: [] });
  const key = entry.key || siteOfUrl(entry.url) || entry.url;
  const list = (Array.isArray(history) ? history : []).filter((h) => h.key !== key);
  list.unshift({ url: entry.url, title: String(entry.title || '').slice(0, 80), note: entry.note || '', logo: entry.logo || '', key, t: Date.now() });
  await chrome.storage.local.set({ history: list.slice(0, 12) });
}
chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
  if (info.status !== 'complete' || !/^https?:/.test((tab && tab.url) || '')) return;
  const url = tab.url;
  // Only pages you stay on for a few seconds (not ads that got bounced back).
  setTimeout(async () => {
    try {
      const t = await chrome.tabs.get(tabId);
      if (t.url !== url) return;
      const site = siteOfUrl(url);
      await addHistory({ url, title: t.title || site, note: site, logo: t.favIconUrl || '', key: site });
    } catch (_) {}
  }, 5000);
});

// ---------- recording (hold View) ----------
// Ask every frame what video it has, then start/stop the one with the biggest playing video.
async function recordToggle(tabId) {
  const frames = await chrome.webNavigation.getAllFrames({ tabId });
  const ask = (frameId, action) => chrome.tabs.sendMessage(tabId, { type: 'deck-record', action }, { frameId });
  const states = (await Promise.all((frames || []).map((f) => ask(f.frameId, 'status').then((r) => ({ id: f.frameId, r }), () => null))))
    .filter((x) => x && x.r);
  const running = states.find((x) => x.r.recording);
  if (running) return ask(running.id, 'stop');
  const best = states.filter((x) => x.r.area > 0).sort((a, b) => (b.r.playing - a.r.playing) || (b.r.area - a.r.area))[0];
  if (!best) return { ok: false, reason: 'none' };
  return ask(best.id, 'start');
}

// ---------- sleep timer ----------
async function setSleep(mins) {
  await chrome.alarms.clear('sleep');
  await chrome.alarms.clear('sleep-warn');
  const at = mins > 0 ? Date.now() + mins * 60000 : 0;
  if (at) {
    chrome.alarms.create('sleep', { when: at });
    if (mins > 1) chrome.alarms.create('sleep-warn', { when: at - 60000 });
  }
  await chrome.storage.local.set({ sleepAt: at });
  return at;
}
async function tellAllTabs(msg) {
  for (const t of await chrome.tabs.query({})) chrome.tabs.sendMessage(t.id, msg).catch(() => {});
}
chrome.alarms.onAlarm.addListener(async (a) => {
  if (a.name === 'sleep-warn') tellAllTabs({ type: 'deck-sleep-warn' });
  if (a.name === 'sleep') {
    await chrome.storage.local.set({ sleepAt: 0 });
    tellAllTabs({ type: 'deck-sleep-now' });
    setTimeout(async () => {
      for (const w of await chrome.windows.getAll()) chrome.windows.remove(w.id).catch(() => {});
    }, 8000);
  }
});

// ---------- page zoom (Settings) ----------
chrome.webNavigation.onCommitted.addListener(async (d) => {
  if (d.frameId !== 0 || !siteOfUrl(d.url)) return;
  const { prefs } = await chrome.storage.local.get({ prefs: {} });
  const z = Number(prefs && prefs.zoom) || 100;
  chrome.tabs.setZoom(d.tabId, z / 100).catch(() => {});
});

// ---------- cloud gaming: look like Edge on Windows (see cloud.js) ----------
const CLOUD = ['xbox.com', 'xboxlive.com', 'geforcenow.com', 'play.geforcenow.com', 'luna.amazon.com', 'luna.amazon.co.uk', 'boosteroid.com', 'blacknut.com'];
async function cloudRule() {
  const major = (navigator.userAgent.match(/Chrome\/(\d+)/) || [])[1] || '131';
  const ua = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36 Edg/${major}.0.0.0`;
  const set = (header, value) => ({ header, operation: 'set', value });
  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: [9500],
    addRules: [{
      id: 9500, priority: 1,
      action: { type: 'modifyHeaders', requestHeaders: [
        set('user-agent', ua),
        set('sec-ch-ua-platform', '"Windows"'),
        set('sec-ch-ua', `"Microsoft Edge";v="${major}", "Chromium";v="${major}", "Not_A Brand";v="24"`),
      ] },
      condition: { requestDomains: CLOUD },
    }],
  }).catch((e) => console.warn('cloud rule:', e && e.message));
}
chrome.runtime.onInstalled.addListener(cloudRule);
chrome.runtime.onStartup.addListener(cloudRule);


// ---------- Send to Deck (phone -> ntfy.sh -> here) ----------
// Off until you switch it on. Your private topic is a random code; anything sent to
// it opens on the Deck. The relay (ntfy.sh) sees the links you send.
function newTopic() {
  const abc = 'abcdefghijklmnopqrstuvwxyz234567';
  return 'dv-' + Array.from(crypto.getRandomValues(new Uint8Array(22)), (b) => abc[b % 32]).join('');
}
async function setPhone(on, newCode) {
  const { phone } = await chrome.storage.local.get({ phone: { on: false, topic: '' } });
  const next = { on: !!on, topic: (!phone.topic || newCode) ? newTopic() : phone.topic };
  await chrome.storage.local.set({ phone: next });
  await ensurePhone(true);
  return next;
}
async function ensurePhone(restart) {
  const { phone } = await chrome.storage.local.get({ phone: { on: false, topic: '' } });
  const has = await chrome.offscreen.hasDocument().catch(() => false);
  if (has && (restart || !phone.on)) await chrome.offscreen.closeDocument().catch(() => {});
  if (phone.on && phone.topic && (restart || !has)) {
    await chrome.offscreen.createDocument({
      url: 'offscreen.html?t=' + encodeURIComponent(phone.topic),
      reasons: ['WORKERS'],
      justification: 'Listen for links you send from your phone (Send to Deck).',
    }).catch(() => {});
  }
}
async function phoneMessage(msg) {
  const seen = (await chrome.storage.session.get('phoneSeen')).phoneSeen || [];
  if (msg.id && seen.includes(msg.id)) return;
  await chrome.storage.session.set({ phoneSeen: [msg.id, ...seen].slice(0, 50) });
  const text = String(msg.text || '').trim();
  if (!text) return;
  const url = (text.match(/https?:\/\/[^\s<>"']+/i) || [])[0];
  const [tab] = await chrome.tabs.query({});
  const launcher = chrome.runtime.getURL('launcher.html');
  if (!url) {
    // Plain words: search for them in the launcher.
    const target = launcher + '?q=' + encodeURIComponent(text.slice(0, 80));
    if (tab) await chrome.tabs.update(tab.id, { url: target }); else await chrome.tabs.create({ url: target });
    return;
  }
  const { pinHash, locks } = await chrome.storage.local.get({ pinHash: '', locks: { sites: [] } });
  if (pinHash && (locks.sites || []).includes(siteOfUrl(url))) {
    if (tab) chrome.tabs.sendMessage(tab.id, { type: 'deck-phone-locked' }).catch(() => {});
    return;
  }
  if (tab) await chrome.tabs.update(tab.id, { url }); else await chrome.tabs.create({ url });
  const host = (() => { try { return new URL(url).hostname; } catch (_) { return ''; } })();
  for (const ms of [2500, 5000]) setTimeout(() => tab && chrome.tabs.sendMessage(tab.id, { type: 'deck-phone-opened', host }).catch(() => {}), ms);
}
chrome.runtime.onInstalled.addListener(() => { ensurePhone(); chrome.alarms.create('phone-keepalive', { periodInMinutes: 5 }); });
chrome.runtime.onStartup.addListener(() => { ensurePhone(); chrome.alarms.create('phone-keepalive', { periodInMinutes: 5 }); });
chrome.alarms.onAlarm.addListener((a) => { if (a.name === 'phone-keepalive') ensurePhone(); });


// ---------- Multiview (any tab) ----------
// Entries: { kind: 'stream' | 'web', name, url, logo, country }. Max 4.
async function mvAdd(item) {
  if (!item || !/^(https?|chrome-extension):/.test(item.url || '')) return { ok: false };
  const { multiview } = await chrome.storage.local.get({ multiview: [] });
  const list = Array.isArray(multiview) ? multiview : [];
  if (list.some((m) => m.url === item.url)) return { ok: false, already: true, count: list.length };
  if (list.length >= 4) return { ok: false, full: true, count: list.length };
  list.push({ kind: item.kind || 'web', name: String(item.name || '').slice(0, 60), url: item.url, logo: item.logo || '', country: item.country || '' });
  await chrome.storage.local.set({ multiview: list });
  return { ok: true, count: list.length };
}
// Many sites refuse to be shown inside another page (X-Frame-Options / CSP
// frame-ancestors). Only inside the Multiview page's tab, and only while it's open,
// those headers are dropped for frames so each box can show its site.
const MV_RULE = 8800;
async function mvFrames(tabId, on) {
  await chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds: [MV_RULE],
    addRules: on ? [{
      id: MV_RULE, priority: 1,
      action: { type: 'modifyHeaders', responseHeaders: [
        { header: 'x-frame-options', operation: 'remove' },
        { header: 'content-security-policy', operation: 'remove' },
      ] },
      condition: { tabIds: [tabId], resourceTypes: ['sub_frame'] },
    }] : [],
  }).catch((e) => console.warn('multiview frames:', e && e.message));
}
// Leaving Multiview: switch that off again.
chrome.webNavigation.onCommitted.addListener((d) => {
  if (d.frameId === 0 && !d.url.startsWith(chrome.runtime.getURL('multiview.html'))) {
    chrome.declarativeNetRequest.getSessionRules().then((r) => {
      const mine = r.find((x) => x.id === MV_RULE);
      if (mine && mine.condition.tabIds.includes(d.tabId)) mvFrames(d.tabId, false);
    }).catch(() => {});
  }
});
