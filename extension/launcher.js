// Decky TV Hub launcher.
// Tabs: "My sites" (your list + Continue watching), the built-in tabs from
// catalog.json, and plug-in tabs registered in window.DVTabs (World TV, Settings).
// Also: per-site shield, parental PIN locks, and search across everything.
(() => {
  const $ = (id) => document.getElementById(id);
  const panel = $('panel');
  const tabsEl = $('tabs');
  const editor = $('editor');
  const form = $('form');
  const fName = $('f-name');
  const fUrl = $('f-url');
  const fError = $('f-error');
  const fDelete = $('f-delete');
  const fShield = $('f-shield');
  const fLock = $('f-lock');
  const searchBox = $('search');
  const pinpad = $('pinpad');
  const phoneBox = $('phone');
  const optBox = $('options');
  const details = $('details');

  const MINE = { id: 'mine', title: 'My sites' };
  const PLUGINS = window.DVTabs || [];
  let catalog = { tabs: [] };
  let sites = [];
  let history = [];      // Continue watching (kept by background.js)
  let lastIndex = 0;
  let tabId = 'mine';
  let editing = -1;      // index being edited, -1 = new site
  let shieldOff = [];    // sites whose shield you switched off
  let locks = { tabs: [], sites: [] };
  let pinHash = '';
  let mvList = [];       // Multiview picks (any tab)
  let prefs = {};

  const hasChrome = typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local;

  // ---------- helpers ----------
  const SLD = ['co', 'com', 'org', 'net', 'gov', 'ac', 'edu', 'ltd', 'plc', 'me', 'sch', 'nhs'];
  function siteOf(url) {
    let host;
    try { host = new URL(url).hostname.toLowerCase(); } catch (_) { return ''; }
    if (!host) return '';
    if (/^[\d.]+$/.test(host) || host.includes(':')) return host;
    const p = host.split('.');
    if (p.length > 2 && p[p.length - 1].length === 2 && SLD.includes(p[p.length - 2])) return p.slice(-3).join('.');
    return p.slice(-2).join('.');
  }
  function normaliseUrl(raw) {
    let s = raw.trim();
    if (!s) throw new Error('Type the site address.');
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = 'https://' + s;
    let u;
    try { u = new URL(s); } catch (_) { throw new Error('That address doesn\'t look right.'); }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('Only http and https addresses work.');
    if (!u.hostname.includes('.') && u.hostname !== 'localhost') throw new Error('That address doesn\'t look right.');
    return u.href;
  }
  function hostOf(url) { try { return new URL(url).hostname.replace(/^www\./, ''); } catch (_) { return url; } }
  function colourFor(text) {
    let h = 0;
    for (const c of String(text)) h = (h * 31 + c.charCodeAt(0)) % 360;
    return `hsl(${h} 55% 42%)`;
  }
  const isOff = (url) => shieldOff.includes(siteOf(url));
  const isWeb = (url) => /^https?:/i.test(url || '');

  let toastTimer = 0;
  function toast(msg) {
    const t = $('toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (t.hidden = true), 2200);
  }
  function focusEl(el) {
    if (!el) return;
    if (window.deckNav) window.deckNav.focus(el); else el.focus();
  }

  // ---------- storage ----------
  const DEFAULTS = { sites: [], last: 0, tab: 'home', shieldOff: [], history: [], locks: { tabs: [], sites: [] }, pinHash: '', multiview: [], prefs: {} };
  function load() {
    if (hasChrome) return chrome.storage.local.get(DEFAULTS);
    try { return Promise.resolve({ ...DEFAULTS, ...JSON.parse(localStorage.getItem('decky-tv-hub') || '{}') }); }
    catch (_) { return Promise.resolve({ ...DEFAULTS }); }
  }
  function save() {
    const data = { sites, last: lastIndex, tab: tabId };
    if (hasChrome) return chrome.storage.local.set(data);
    try { localStorage.setItem('decky-tv-hub', JSON.stringify(data)); } catch (_) {}
    return Promise.resolve();
  }
  function saveLocks() {
    return hasChrome ? chrome.storage.local.set({ locks, pinHash }) : Promise.resolve();
  }

  // ---------- shield ----------
  function setShield(url, off) {
    const site = siteOf(url);
    if (!site) return Promise.resolve();
    if (!hasChrome) { shieldOff = shieldOff.filter((s) => s !== site).concat(off ? [site] : []); return Promise.resolve(); }
    return chrome.runtime.sendMessage({ type: 'deck-shield-set', site, off }).then((r) => { if (r) shieldOff = r.list; });
  }
  // ---------- Multiview from any tile ----------
  const inMv = (url) => mvList.some((m) => m.url === url);
  function mvItemFor(el) {
    const url = el && el.dataset && el.dataset.url;
    if (!url) return null;
    if (el.chData) return { kind: 'stream', ...el.chData };
    // A saved World TV channel (player link) plays as a stream; anything else as a website.
    try {
      const u = new URL(url);
      if (u.protocol === 'chrome-extension:' && u.pathname.endsWith('/player.html') && u.searchParams.get('u')) {
        return { kind: 'stream', name: u.searchParams.get('n') || el.dataset.name, url: u.searchParams.get('u'), logo: u.searchParams.get('l') || '', country: u.searchParams.get('c') || '' };
      }
      if (!/^https?:$/.test(u.protocol)) return null;
    } catch (_) { return null; }
    return { kind: 'web', name: el.dataset.name || hostOf(url), url };
  }
  async function mvToggle(el) {
    const item = mvItemFor(el);
    if (!item) { toast("This can't go in Multiview"); return; }
    if (inMv(item.url)) {
      mvList = mvList.filter((m) => m.url !== item.url);
      if (hasChrome) await chrome.storage.local.set({ multiview: mvList });
      toast(`${item.name} removed from Multiview`);
    } else {
      const r = hasChrome ? await chrome.runtime.sendMessage({ type: 'deck-mv-add', item }) : { ok: true, count: mvList.length + 1 };
      if (r && r.full) { toast('Multiview is full (4) · press X on one to remove it'); return; }
      mvList.push(item);
      toast(`${item.name} added to Multiview (${mvList.length}/4) · open it from Home`);
    }
    const tiles = Array.from(panel.querySelectorAll('.tile, .pill, .headline'));
    render(tiles.indexOf(el));
  }

  function renderShieldStat() {
    const el = $('shield');
    if (el) el.textContent = shieldOff.length ? `On · ${shieldOff.length} off` : 'On';
  }

  // ---------- parental PIN ----------
  async function hashPin(pin) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('deckvideo:' + pin));
    return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  async function isUnlocked() {
    if (!pinHash) return true;
    if (!hasChrome || !chrome.storage.session) return false;
    const { pinUnlocked } = await chrome.storage.session.get('pinUnlocked');
    return !!pinUnlocked;
  }
  // Shows the PIN pad. mode 'check' resolves true for the right PIN; mode 'new'
  // asks twice and resolves with the new PIN (or null if cancelled).
  function pinPrompt(mode = 'check', title = 'Enter PIN') {
    return new Promise((resolve) => {
      let entry = '';
      let first = null;
      const dots = $('pin-dots');
      const msg = $('pin-msg');
      $('pin-title').textContent = title;
      msg.textContent = mode === 'new' ? 'Choose 4 digits' : '';
      const draw = () => { dots.innerHTML = [0, 1, 2, 3].map((i) => `<span class="${i < entry.length ? 'on' : ''}"></span>`).join(''); };
      const keys = $('pin-keys');
      keys.textContent = '';
      const done = (v) => {
        pinpad.hidden = true;
        pinpad.removeAttribute('data-deck-nav-scope');
        pinpad.onclose = null;
        resolve(v);
      };
      const press = async (k) => {
        if (k === '⌫') entry = entry.slice(0, -1);
        else if (k === '✕') return done(mode === 'new' ? null : false);
        else if (entry.length < 4) entry += k;
        draw();
        if (entry.length < 4) return;
        if (mode === 'check') {
          if ((await hashPin(entry)) === pinHash) {
            if (hasChrome && chrome.storage.session) await chrome.storage.session.set({ pinUnlocked: true });
            return done(true);
          }
          msg.textContent = 'Wrong PIN';
        } else if (first === null) {
          first = entry; msg.textContent = 'Enter it again';
        } else if (first === entry) {
          return done(entry);
        } else {
          first = null; msg.textContent = "Didn't match. Choose 4 digits";
        }
        entry = '';
        setTimeout(draw, 250);
      };
      for (const k of ['1', '2', '3', '4', '5', '6', '7', '8', '9', '⌫', '0', '✕']) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'pill key';
        b.textContent = k;
        b.addEventListener('click', () => press(k));
        keys.appendChild(b);
      }
      pinpad.onclose = () => done(mode === 'new' ? null : false);
      draw();
      pinpad.hidden = false;
      pinpad.setAttribute('data-deck-nav-scope', '');
      focusEl(keys.children[0]);
    });
  }
  async function requireUnlock() {
    if (await isUnlocked()) return true;
    return pinPrompt('check', 'Locked · enter PIN');
  }
  const tabLocked = (id) => !!pinHash && (id === 'settings' || locks.tabs.includes(id));
  const siteLocked = (url) => !!pinHash && locks.sites.includes(siteOf(url));

  // ---------- tiles ----------
  function makeTile(item, extraClass) {
    const b = document.createElement('button');
    b.className = 'tile' + (extraClass ? ' ' + extraClass : '');
    const icon = document.createElement('div');
    icon.className = 'icon';
    icon.style.background = colourFor(item.name);
    icon.textContent = item.glyph || (String(item.name).trim()[0] || '?').toUpperCase();
    const logo = item.logo || (isWeb(item.url) ? new URL('/favicon.ico', item.url).href : '');
    if (logo) {
      const img = new Image();
      img.alt = '';
      img.referrerPolicy = 'no-referrer';
      // Coloured backing (not white) so white-on-transparent logos stay visible.
      img.onload = () => { if (img.naturalWidth > 1) { icon.textContent = ''; icon.appendChild(img); } };
      img.src = logo;
    }
    const name = document.createElement('div');
    name.className = 'name';
    name.textContent = item.name;
    const note = document.createElement('div');
    note.className = 'host';
    note.textContent = item.note || (isWeb(item.url) ? hostOf(item.url) : '');
    b.append(icon, name, note);
    if (item.url) { b.dataset.url = item.url; b.dataset.name = item.name; }
    if (isWeb(item.url) && isOff(item.url)) b.appendChild(Object.assign(document.createElement('span'), { className: 'shield-badge', textContent: 'SHIELD OFF' }));
    if (item.url && siteLocked(item.url)) b.appendChild(Object.assign(document.createElement('span'), { className: 'lock-badge', textContent: '🔒' }));
    if (item.live) b.appendChild(Object.assign(document.createElement('span'), { className: 'badge', textContent: 'LIVE' }));
    if (item.badge) b.appendChild(Object.assign(document.createElement('span'), { className: 'badge warn', textContent: item.badge }));
    else if (item.url && (inMv(item.url) || (item.mvUrl && inMv(item.mvUrl)))) b.appendChild(Object.assign(document.createElement('span'), { className: 'badge mv', textContent: '▦ MULTIVIEW' }));
    b.dataset.note = note.textContent;
    return b;
  }

  // ---------- tabs ----------
  function allTabs() {
    const shown = PLUGINS.filter((p) => !p.hidden);
    return [...shown.filter((p) => p.first), MINE, ...shown.filter((p) => p.afterMine), ...catalog.tabs,
      ...shown.filter((p) => !p.first && !p.afterMine)];
  }
  function currentTab() { return allTabs().find((t) => t.id === tabId) || MINE; }

  function renderTabs() {
    tabsEl.textContent = '';
    for (const t of allTabs()) {
      const b = document.createElement('button');
      b.className = 'tab';
      b.role = 'tab';
      b.dataset.tab = t.id;
      b.textContent = (tabLocked(t.id) ? '🔒 ' : '') + t.title;
      if (t.label) b.setAttribute('aria-label', t.label);
      b.setAttribute('aria-selected', String(t.id === tabId));
      b.addEventListener('click', () => switchTab(t.id));
      tabsEl.appendChild(b);
    }
    const sel = tabsEl.querySelector('[aria-selected="true"]');
    if (sel && sel.scrollIntoView) sel.scrollIntoView({ inline: 'center', block: 'nearest' });
  }

  function renderHints() {
    const tab = currentTab();
    let parts;
    if (tab.id === 'mine') parts = ['<b>A</b> open', '<b>X</b> multiview', '<b>Y</b> options', '<b>LT / RT</b> move tile', '<b>LB / RB</b> tabs'];
    else if (tab.hints) parts = tab.hints(api);
    else parts = ['<b>A</b> watch', '<b>X</b> multiview', '<b>Y</b> options', '<b>LT / RT</b> page', '<b>LB / RB</b> tabs'];
    parts.push('<b>View</b> search');
    // Face buttons drawn as round Deck-style glyphs.
    $('hints').innerHTML = parts.map((p) => `<span>${p.replace(/<b>([ABXY])<\/b>/g, '<b class="g g-$1">$1</b>')}</span>`).join('');
  }

  function render(focusIndex) {
    renderShieldStat();
    renderTabs();
    renderHints();
    panel.textContent = '';
    const tab = currentTab();
    if (tab.id === 'mine') renderMine();
    else if (tab.render) tab.render(api);
    else renderCatalogTab(tab);
    const tiles = panel.querySelectorAll('.tile');
    tiles.forEach((t, i) => t.style.setProperty('--i', String(Math.min(i, 20)))); // staggered power-on
    let target;
    if (tab.id === 'mine') target = panel.querySelector(`.tile[data-i="${focusIndex}"]`) || $('add');
    else target = panel.querySelectorAll('.tile, .pill')[Math.max(focusIndex || 0, 0)];
    focusEl(target || tiles[0]);
    panel.scrollTop = 0;
  }

  function section(title, grid) {
    const h = document.createElement('h2');
    h.textContent = title;
    panel.append(h, grid);
  }

  function renderMine() {
    const cont = history.filter((h) => h && h.url).slice(0, 8);
    if (cont.length) {
      const g = document.createElement('div');
      g.className = 'grid row';
      g.id = 'continue-grid';
      for (const h of cont) {
        const b = makeTile({ name: h.title || hostOf(h.url), url: h.url, note: h.note || hostOf(h.url), logo: h.logo }, 'cat cont');
        b.addEventListener('click', () => openUrl(h.url));
        g.appendChild(b);
      }
      section('Continue watching', g);
    }
    const grid = document.createElement('div');
    grid.className = 'grid';
    grid.id = 'mine-grid';
    sites.forEach((site, i) => {
      const b = makeTile(site);
      b.dataset.i = String(i);
      b.addEventListener('click', () => { lastIndex = i; openUrl(site.url); });
      b.addEventListener('contextmenu', (e) => { e.preventDefault(); openEditor(i); });
      grid.appendChild(b);
    });
    const add = document.createElement('button');
    add.className = 'tile add';
    add.id = 'add';
    add.innerHTML = '<div class="icon">+</div><div class="name">Add site</div>';
    add.addEventListener('click', () => openEditor(-1));
    grid.appendChild(add);
    if (cont.length) section('My sites', grid); else panel.appendChild(grid);
    if (!sites.length) {
      const p = document.createElement('p');
      p.className = 'empty';
      p.innerHTML = 'Add your own sites with <b>+ Add site</b>, or press <b>RB</b> for BBC iPlayer, YouTube, live TV from any country and more.';
      panel.appendChild(p);
    }
  }

  function renderCatalogTab(tab) {
    tab.sections.forEach((sec) => {
      const grid = document.createElement('div');
      grid.className = 'grid row';
      sec.items.forEach((item) => {
        const b = makeTile(item, 'cat');
        b.addEventListener('click', () => openUrl(item.url));
        b.addEventListener('contextmenu', (e) => { e.preventDefault(); pin(b); });
        grid.appendChild(b);
      });
      section(sec.title, grid);
    });
    const foot = document.createElement('p');
    foot.className = 'footnote';
    foot.textContent = [tab.footnote, catalog.checked && `Links checked ${catalog.checked}.`].filter(Boolean).join(' ');
    panel.appendChild(foot);
  }

  // ---------- actions ----------
  async function openUrl(url) {
    if (siteLocked(url) && !(await requireUnlock())) return;
    // Remember the tile, so coming back lands on it again.
    const a = document.activeElement;
    const key = (a && a.dataset && a.dataset.url) || url;
    if (hasChrome && chrome.storage.session) await chrome.storage.session.set({ lastFocus: { tab: tabId, key } }).catch(() => {});
    await save();
    location.href = url;
  }
  async function restorePlace() {
    if (!hasChrome || !chrome.storage.session) return false;
    const { lastFocus } = await chrome.storage.session.get('lastFocus');
    if (!lastFocus || lastFocus.tab !== tabId) return false;
    const el = Array.from(panel.querySelectorAll('[data-url]')).find((t) => t.dataset.url === lastFocus.key);
    if (!el) return false;
    focusEl(el);
    el.scrollIntoView({ block: 'center', inline: 'center' });
    chrome.storage.session.remove('lastFocus').catch(() => {});
    return true;
  }

  async function switchTab(id) {
    if (!editor.hidden || !pinpad.hidden) return;
    if (tabLocked(id) && !(await requireUnlock())) return;
    tabId = id;
    save();
    render(tabId === 'mine' ? lastIndex : 0);
    if (window.deckNav && window.deckNav.buzz) window.deckNav.buzz('tab');
  }
  function stepTab(delta) {
    const tabs = allTabs();
    const i = tabs.findIndex((t) => t.id === tabId);
    switchTab(tabs[(i + delta + tabs.length) % tabs.length].id);
  }

  function pinItem(name, url) {
    if (!url) return;
    if (sites.some((s) => s.url === url)) { toast(`${name} is already in My sites`); return; }
    sites.push({ name, url });
    save().then(() => toast(`Added ${name} to My sites`));
  }
  function pin(el) { if (el && el.dataset && el.dataset.url) pinItem(el.dataset.name, el.dataset.url); }

  // ---------- add / edit ----------
  function openEditor(i) {
    editing = i;
    const site = sites[i];
    $('editor-title').textContent = site ? 'Edit site' : 'Add site';
    fName.value = site ? site.name : '';
    fUrl.value = site ? site.url : '';
    fError.textContent = '';
    fDelete.hidden = !site;
    fShield.hidden = !site || !isWeb(site.url);
    if (site) fShield.textContent = isOff(site.url) ? 'Shield: Off' : 'Shield: On';
    fLock.hidden = !site || !pinHash;
    if (site) fLock.textContent = siteLocked(site.url) ? 'Lock: On' : 'Lock: Off';
    editor.hidden = false;
    editor.setAttribute('data-deck-nav-scope', '');
    focusEl(site ? fName : fUrl);
  }
  function closeEditor(focusIndex) {
    editor.hidden = true;
    editor.removeAttribute('data-deck-nav-scope');
    const idx = focusIndex ?? (editing >= 0 ? editing : sites.length);
    editing = -1;
    render(idx);
  }
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    let url;
    const raw = fUrl.value.trim();
    if (editing >= 0 && raw === sites[editing].url && !isWeb(raw)) url = raw; // keep World TV channel links
    else {
      try { url = normaliseUrl(raw); } catch (err) { fError.textContent = err.message; focusEl(fUrl); return; }
    }
    const name = fName.value.trim() || hostOf(url);
    let idx;
    if (editing >= 0) { sites[editing] = { name, url }; idx = editing; }
    else { sites.push({ name, url }); idx = sites.length - 1; }
    save().then(() => closeEditor(idx));
  });
  fDelete.addEventListener('click', () => {
    if (editing < 0) return;
    const idx = editing;
    sites.splice(idx, 1);
    save().then(() => closeEditor(Math.min(idx, sites.length)));
  });
  $('f-cancel').addEventListener('click', () => closeEditor());
  fShield.addEventListener('click', () => {
    if (editing < 0) return;
    const url = sites[editing].url;
    setShield(url, !isOff(url)).then(() => {
      fShield.textContent = isOff(url) ? 'Shield: Off' : 'Shield: On';
      toast(isOff(url) ? `Shield off for ${siteOf(url)}` : `Shield on for ${siteOf(url)}`);
    });
  });
  fLock.addEventListener('click', async () => {
    if (editing < 0 || !(await requireUnlock())) return;
    const site = siteOf(sites[editing].url);
    if (!site) return;
    locks.sites = locks.sites.includes(site) ? locks.sites.filter((s) => s !== site) : locks.sites.concat(site);
    await saveLocks();
    fLock.textContent = siteLocked(sites[editing].url) ? 'Lock: On' : 'Lock: Off';
    toast(siteLocked(sites[editing].url) ? `${site} locked` : `${site} unlocked`);
  });

  function focusedIndex() {
    const el = document.activeElement;
    return el && el.dataset && el.dataset.i !== undefined ? Number(el.dataset.i) : -1;
  }
  // LT / RT outside My sites: jump a page up / down the list.
  function pageJump(delta) {
    panel.scrollBy({ top: delta * panel.clientHeight * 0.8, behavior: 'smooth' });
    setTimeout(() => {
      const top = panel.getBoundingClientRect().top;
      const first = Array.from(panel.querySelectorAll('.tile, .pill, .headline')).find((t) => t.getBoundingClientRect().top >= top - 4);
      if (first) focusEl(first);
    }, 350);
    if (window.deckNav && window.deckNav.buzz) window.deckNav.buzz('tick');
  }

  function moveTile(delta) {
    const i = focusedIndex();
    const j = i + delta;
    if (i < 0 || j < 0 || j >= sites.length) return;
    [sites[i], sites[j]] = [sites[j], sites[i]];
    lastIndex = j;
    save().then(() => render(j));
  }

  // ---------- search ----------
  function searchIndex() {
    const out = [];
    sites.forEach((s) => out.push({ name: s.name, url: s.url, note: 'My sites' }));
    history.forEach((h) => out.push({ name: h.title || hostOf(h.url), url: h.url, note: 'Continue watching', logo: h.logo }));
    catalog.tabs.forEach((t) => t.sections.forEach((sec) => sec.items.forEach((it) => out.push({ ...it, note: `${t.title} · ${it.note || ''}`, tab: t.id }))));
    PLUGINS.forEach((p) => { if (p.searchItems) p.searchItems(api).forEach((it) => out.push({ ...it, tab: p.id })); });
    return out;
  }
  function openSearch() {
    if (!editor.hidden || !pinpad.hidden) return;
    searchBox.hidden = false;
    searchBox.setAttribute('data-deck-nav-scope', '');
    $('s-input').value = '';
    runSearch();
    focusEl($('s-input'));
    $('s-input').click();
  }
  function closeSearch() {
    searchBox.hidden = true;
    searchBox.removeAttribute('data-deck-nav-scope');
    render(tabId === 'mine' ? lastIndex : 0);
  }
  function runSearch() {
    const q = $('s-input').value.trim().toLowerCase();
    const res = $('s-results');
    res.textContent = '';
    const words = q.split(/\s+/).filter(Boolean);
    const seen = new Set();
    const hits = !words.length ? [] : searchIndex().filter((it) => {
      const hay = `${it.name} ${it.note || ''} ${it.url || ''}`.toLowerCase();
      const key = (it.url || '') + '|' + (it.action ? it.name : '');
      if (seen.has(key) || !words.every((w) => hay.includes(w))) return false;
      seen.add(key);
      return true;
    }).slice(0, 30);
    for (const it of hits) {
      const b = makeTile(it, 'cat');
      b.addEventListener('click', async () => {
        if (it.tab && tabLocked(it.tab) && !(await requireUnlock())) return;
        if (it.action) { searchBox.hidden = true; searchBox.removeAttribute('data-deck-nav-scope'); it.action(); }
        else openUrl(it.url);
      });
      res.appendChild(b);
    }
    $('s-empty').hidden = !words.length || hits.length > 0;
  }
  $('s-input').addEventListener('input', runSearch);
  $('search-btn').addEventListener('click', openSearch);

  // ---------- Y: options for the highlighted tile ----------
  function openOptions(el) {
    if (overlayOpen()) return;
    el = el && el.closest ? el.closest('.tile, .headline') : null;
    if (!el || el.id === 'add') return;
    const url = el.dataset.url;
    const name = el.dataset.name || (el.querySelector('.name') || {}).textContent || 'Options';
    const i = el.dataset.i !== undefined ? Number(el.dataset.i) : -1;
    const items = [];
    const add = (label, fn, cls) => items.push({ label, fn, cls });
    add('▶  Open', () => el.click(), 'primary');
    // Tabs can add their own entries (e.g. TV favourites): el.extraOptions() -> [{ label, fn }].
    if (typeof el.extraOptions === 'function') el.extraOptions().forEach((o) => add(o.label, o.fn, o.cls));
    if (url && mvItemFor(el)) add(inMv((mvItemFor(el) || {}).url) ? '▦  Remove from Multiview' : '▦  Add to Multiview', () => mvToggle(el));
    if (mvList.length) add(`▦  Open Multiview (${mvList.length})`, () => openUrl(chrome.runtime.getURL('multiview.html')));
    if (i < 0 && url && !sites.some((s) => s.url === url)) add('＋  Add to My sites', () => pinItem(name, url));
    if (i >= 0) {
      add('✎  Edit', () => openEditor(i));
      if (i > 0) add('←  Move left', () => { focusEl(el); moveTile(-1); });
      if (i < sites.length - 1) add('→  Move right', () => { focusEl(el); moveTile(1); });
    }
    if (url && isWeb(url)) add(isOff(url) ? '🛡  Shield on for this site' : '🛡  Shield off for this site',
      () => setShield(url, !isOff(url)).then(() => { toast(isOff(url) ? `Shield off for ${siteOf(url)}` : `Shield on for ${siteOf(url)}`); render(); }));
    if (url && pinHash && siteOf(url)) add(siteLocked(url) ? '🔓  Unlock site' : '🔒  Lock site', async () => {
      if (!(await requireUnlock())) return;
      const site = siteOf(url);
      locks.sites = locks.sites.includes(site) ? locks.sites.filter((x) => x !== site) : locks.sites.concat(site);
      await saveLocks(); render();
    });
    if (i >= 0) add('✕  Delete', () => { sites.splice(i, 1); save().then(() => render(Math.min(i, sites.length - 1))); }, 'danger');
    add('←  Close', () => {});
    $('opt-title').textContent = name;
    $('opt-sub').textContent = el.dataset.note || (url && isWeb(url) ? hostOf(url) : '');
    const box = $('opt-items');
    box.textContent = '';
    for (const it of items) {
      const b = Object.assign(document.createElement('button'), { type: 'button', className: 'pill opt ' + (it.cls || ''), textContent: it.label });
      b.addEventListener('click', () => { closeOptions(true); it.fn(); });
      box.appendChild(b);
    }
    optBox.hidden = false;
    optBox.setAttribute('data-deck-nav-scope', '');
    optBox.returnTo = el;
    focusEl(box.firstChild);
    if (window.deckNav && window.deckNav.buzz) window.deckNav.buzz('tab');
  }
  function closeOptions(picked) {
    optBox.hidden = true;
    optBox.removeAttribute('data-deck-nav-scope');
    if (!picked && optBox.returnTo && optBox.returnTo.isConnected) focusEl(optBox.returnTo);
  }

  // ---------- Send to Deck (phone) ----------
  async function openPhone() {
    if (overlayOpen()) return;
    phoneBox.hidden = false;
    phoneBox.setAttribute('data-deck-nav-scope', '');
    await drawPhone();
  }
  function closePhone() {
    phoneBox.hidden = true;
    phoneBox.removeAttribute('data-deck-nav-scope');
    render(tabId === 'mine' ? lastIndex : 0);
  }
  async function drawPhone() {
    const { phone } = hasChrome ? await chrome.storage.local.get({ phone: { on: false, topic: '' } }) : { phone: { on: false } };
    const body = $('phone-body');
    body.textContent = '';
    const btn = (label, cls, fn) => {
      const b = Object.assign(document.createElement('button'), { type: 'button', className: 'pill ' + (cls || ''), textContent: label });
      b.addEventListener('click', fn);
      return b;
    };
    const row = document.createElement('div');
    row.className = 'row';
    if (!phone.on) {
      body.insertAdjacentHTML('beforeend', `<p class="phone-text">Send links and videos from your phone straight to the Deck. Scan a QR code once,
        then share or paste any link on your phone and it opens here.</p>
        <p class="phone-note">Uses the free ntfy.sh relay with a private random code. The relay sees the links you send. Off until you switch it on.</p>`);
      row.append(btn('Turn on', 'primary', async () => { await chrome.runtime.sendMessage({ type: 'deck-phone-set', on: true }); drawPhone(); }),
        btn('Close', '', closePhone));
    } else {
      const link = `https://ntfy.sh/${phone.topic}`;
      const qr = qrcode(0, 'M');
      qr.addData(link);
      qr.make();
      const wrap = document.createElement('div');
      wrap.className = 'phone-qr';
      wrap.innerHTML = qr.createSvgTag({ cellSize: 6, margin: 3, scalable: true });
      body.appendChild(wrap);
      body.insertAdjacentHTML('beforeend', `<ol class="phone-steps">
        <li>Scan this with your phone's camera.</li>
        <li>On the page that opens, type or paste a link (YouTube, a channel, any site) and send it.</li>
        <li>It opens on the Deck. Words without a link open the search.</li></ol>
        <p class="phone-note">Tip: the free <b>ntfy</b> app lets you use your phone's Share button. Subscribe to this code: <code>${phone.topic}</code></p>`);
      row.append(btn('Close', 'primary', closePhone),
        btn('New code', '', async () => { await chrome.runtime.sendMessage({ type: 'deck-phone-set', on: true, newCode: true }); toast('New code: scan the QR again'); drawPhone(); }),
        btn('Turn off', 'danger', async () => { await chrome.runtime.sendMessage({ type: 'deck-phone-set', on: false }); drawPhone(); }));
    }
    body.appendChild(row);
    focusEl(row.querySelector('.pill'));
  }
  $('phone-btn').addEventListener('click', openPhone);

  // ---------- misc controls ----------
  $('quit').addEventListener('click', () => {
    if (hasChrome && chrome.windows) chrome.windows.getCurrent((w) => chrome.windows.remove(w.id));
    else window.close();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { if (!pinpad.hidden) pinpad.onclose && pinpad.onclose(); else if (dynOverlay()) dynOverlay().onclose(); else if (!optBox.hidden) closeOptions(); else if (!phoneBox.hidden) closePhone(); else if (!searchBox.hidden) closeSearch(); else if (!editor.hidden) closeEditor(); return; }
    if (e.target.matches && e.target.matches('input')) return;
    if (overlayOpen()) return;
    if (e.key === '[') stepTab(-1);
    else if (e.key === ']') stepTab(1);
    else if (e.key === '/') { e.preventDefault(); openSearch(); }
    else if (e.key.toLowerCase() === 'e' && focusedIndex() >= 0) openEditor(focusedIndex());
    else if (e.key.toLowerCase() === 'p') pin(document.activeElement);
    else if (e.key.toLowerCase() === 'y') openOptions(document.activeElement);
    else if (e.key.toLowerCase() === 'x') window.deckNavOverrides[2]();
  });
  // Details bar: what the highlighted tile is.
  panel.addEventListener('focusin', (e) => {
    const t = e.target.closest && e.target.closest('.tile, .headline');
    if (!t) { details.classList.remove('on'); return; }
    const name = t.dataset.name || (t.querySelector('.name') || {}).textContent || t.textContent || '';
    const bits = [t.dataset.note];
    if (t.querySelector('.badge')) bits.push(t.querySelector('.badge').textContent);
    if (t.querySelector('.shield-badge')) bits.push('Shield off');
    if (t.dataset.url && isWeb(t.dataset.url)) bits.push(hostOf(t.dataset.url));
    details.innerHTML = '<b></b><span></span>';
    details.firstChild.textContent = name.trim();
    details.lastChild.textContent = [...new Set(bits.filter(Boolean))].join('  ·  ');
    details.classList.add('on');
    sound('move');
  });
  panel.addEventListener('click', (e) => { if (e.target.closest && e.target.closest('.tile, .pill, .headline')) sound('select'); }, true);
  // Optional soft UI sounds (Settings ▸ Controls).
  let ac = null;
  function sound(kind) {
    if (!prefs.sounds) return;
    try {
      ac = ac || new AudioContext();
      const o = ac.createOscillator(), g = ac.createGain();
      o.type = 'sine';
      o.frequency.value = kind === 'select' ? 880 : 1320;
      g.gain.setValueAtTime(kind === 'select' ? 0.05 : 0.025, ac.currentTime);
      g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + (kind === 'select' ? 0.09 : 0.04));
      o.connect(g).connect(ac.destination);
      o.start(); o.stop(ac.currentTime + 0.1);
    } catch (_) {}
  }
  function applyLook() {
    document.body.classList.toggle('clean', prefs.look === 'clean');
    document.body.classList.toggle('compact', prefs.density === 'compact');
  }

  // Moving up into the tab bar lands on the selected tab, not whichever tab is closest.
  tabsEl.addEventListener('focusin', (e) => {
    if (e.relatedTarget && tabsEl.contains(e.relatedTarget)) return;
    const sel = tabsEl.querySelector('[aria-selected="true"]');
    if (sel && e.target !== sel) focusEl(sel);
  });

  // ---------- controller buttons on this page ----------
  // Any dialog open (built-in ones, or ones made on the fly like the country picker).
  const overlayOpen = () => !!document.querySelector('.overlay:not([hidden])');
  const dynOverlay = () => Array.from(document.querySelectorAll('.overlay:not([hidden])')).find((o) => o.onclose && ![editor, searchBox, pinpad, phoneBox, optBox].includes(o));
  window.deckNavOverrides = {
    1: () => {                                                                                          // B
      if (!pinpad.hidden) pinpad.onclose && pinpad.onclose();
      else if (dynOverlay()) dynOverlay().onclose();
      else if (!optBox.hidden) closeOptions();
      else if (!phoneBox.hidden) closePhone();
      else if (!searchBox.hidden) closeSearch();
      else if (!editor.hidden) closeEditor();
      else { const t = currentTab(); if (t.onBack) t.onBack(api); }
      return true;
    },
    2: () => {                                                                                         // X
      if (overlayOpen()) return true;
      const el = document.activeElement && document.activeElement.closest && document.activeElement.closest('.tile, .headline');
      if (el && el.dataset.url) mvToggle(el);
      return true;
    },
    3: () => { if (!optBox.hidden) closeOptions(); else if (!overlayOpen()) openOptions(document.activeElement); return true; }, // Y
    4: () => { stepTab(-1); return true; },                                                            // LB
    5: () => { stepTab(1); return true; },                                                             // RB
    6: () => { if (!overlayOpen()) { if (focusedIndex() >= 0) moveTile(-1); else pageJump(-1); } return true; }, // LT
    7: () => { if (!overlayOpen()) { if (focusedIndex() >= 0) moveTile(1); else pageJump(1); } return true; },   // RT
    8: () => { if (searchBox.hidden) openSearch(); else closeSearch(); return true; },                 // View
    9: () => true, 11: () => true,
  };

  // ---------- what plug-in tabs can use ----------
  const api = {
    panel, makeTile, focusEl, toast, openUrl, section, siteOf, hostOf, pinItem, requireUnlock, pinPrompt, hashPin,
    render: (i) => render(i),
    goToTab: (id) => switchTab(id),
    get currentTabId() { return tabId; },
    get history() { return history; },
    get mvList() { return mvList; },
    mvToggle: (el) => mvToggle(el),
    restorePlace: () => restorePlace(),
    async setPrefs(p) {
      const saved = hasChrome ? (await chrome.storage.local.get({ prefs: {} })).prefs : prefs;
      prefs = { ...saved, ...p };
      if (hasChrome) await chrome.storage.local.set({ prefs });
      applyLook();
    },
    openPhone: () => openPhone(),
    openSearch: () => openSearch(),
    get sites() { return sites; },
    get locks() { return locks; },
    get pinHash() { return pinHash; },
    get shieldOff() { return shieldOff; },
    get tabs() { return allTabs(); },
    async setPin(hash) { pinHash = hash; if (!hash) locks = { tabs: [], sites: [] }; await saveLocks(); render(); },
    async toggleTabLock(id) { locks.tabs = locks.tabs.includes(id) ? locks.tabs.filter((t) => t !== id) : locks.tabs.concat(id); await saveLocks(); },
    async reloadAll() { await boot(); },
  };

  // ---------- clock, sleep and battery ----------
  function tick() {
    const now = new Date();
    $('clock').textContent = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    $('date').textContent = now.toLocaleDateString([], { day: '2-digit', month: 'short' });
    const net = $('net');
    net.textContent = navigator.onLine ? 'Online' : 'Offline';
    net.className = navigator.onLine ? 'ok' : 'bad';
    if (hasChrome) chrome.storage.local.get({ sleepAt: 0 }).then(({ sleepAt }) => {
      const mins = Math.ceil((sleepAt - Date.now()) / 60000);
      $('sleep-wrap').hidden = !(sleepAt && mins > 0);
      if (mins > 0) $('sleep').textContent = `${mins} min`;
    }).catch(() => {});
  }
  tick();
  setInterval(tick, 10000);
  window.addEventListener('online', tick);
  window.addEventListener('offline', tick);
  if (navigator.getBattery) {
    navigator.getBattery().then((b) => {
      const show = () => {
        $('batt-wrap').hidden = false;
        const pct = Math.round(b.level * 100);
        $('batt').textContent = pct + '%' + (b.charging ? ' ⚡' : '');
        $('batt').className = pct <= 15 && !b.charging ? 'bad' : (b.charging ? 'ok' : '');
      };
      show();
      b.addEventListener('levelchange', show);
      b.addEventListener('chargingchange', show);
    }).catch(() => {});
  }

  // ---------- start ----------
  async function boot() {
    const [data, cat] = await Promise.all([load(), fetch('catalog.json').then((r) => r.json()).catch(() => ({ tabs: [] }))]);
    catalog = cat && Array.isArray(cat.tabs) ? cat : { tabs: [] };
    sites = Array.isArray(data.sites) ? data.sites.filter((s) => s && s.url && s.name) : [];
    history = Array.isArray(data.history) ? data.history : [];
    shieldOff = Array.isArray(data.shieldOff) ? data.shieldOff : [];
    locks = { tabs: [], sites: [], ...(data.locks || {}) };
    pinHash = data.pinHash || '';
    mvList = Array.isArray(data.multiview) ? data.multiview : [];
    prefs = data.prefs || {};
    applyLook();
    lastIndex = Number(data.last) || 0;
    for (const p of PLUGINS) if (p.init) await p.init(api); // before choosing the tab: some tabs hide themselves
    tabId = allTabs().some((t) => t.id === data.tab) ? data.tab : 'mine';
    if (tabLocked(tabId) && !(await isUnlocked())) tabId = 'mine';
    render(tabId === 'mine' ? lastIndex : 0);
    restorePlace();
    const q = new URLSearchParams(location.search).get('q');
    if (q) {
      window.history.replaceState(null, '', location.pathname); // clear ?q= so a reload doesn't search again
      openSearch();
      $('s-input').value = q;
      runSearch();
    }
  }
  boot();
})();
