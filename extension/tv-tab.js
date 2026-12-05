// TV tab: a TV-style lineup for each of your countries. Channels play straight
// in the built-in player (no websites), numbered like a real TV (1 TF1, 2 France 2…;
// 1 BBC One, 2 BBC Two…), with category filters. LB/RB in the player goes up and
// down the numbers. Optional: open the app straight onto the last channel.
window.DVTabs = window.DVTabs || [];
(() => {
  // Official channel numbers (France: TNT, UK: Freeview) for channels the free
  // lists carry. Everything else is numbered after them, grouped by category.
  const NUMBERS = {
    FR: {
      'tf1': 1, 'france 2': 2, 'france 3': 3, 'canal+': 4, 'france 5': 5, 'm6': 6, 'arte': 7, 'w9': 9, 'tmc': 10,
      'tfx': 11, 'lcp': 13, 'france 4': 14, 'bfm tv': 15, 'cnews': 16, 'c star': 17, 'cstar': 17, 'gulli': 18,
      'tf1 series films': 20, "l'equipe": 21, '6ter': 22, 'rmc story': 23, 'rmc decouverte': 24, 'cherie 25': 25,
      'lci': 26, 'franceinfo': 27,
    },
    UK: {
      'bbc one': 1, 'bbc two': 2, 'itv1': 3, 'itv': 3, 'channel 4': 4, 'channel 5': 5, 'bbc three': 7, 'bbc four': 9,
    },
  };
  // Category order for the rest of the lineup.
  const ORDER = ['General', 'Entertainment', 'News', 'Sports', 'Kids', 'Animation', 'Movies', 'Series', 'Documentary',
    'Music', 'Comedy', 'Lifestyle', 'Culture', 'Education', 'Science', 'Cooking', 'Outdoor', 'Auto', 'Business',
    'Weather', 'Legislative', 'Religious', 'Shop'];

  const norm = (s) => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/\([^)]*\)/g, ' ').replace(/\b(hd|sd|uhd)\b/g, ' ').replace(/\s+/g, ' ').trim();

  // channels (from World TV) -> [{ ...channel, num }] sorted by number.
  function lineup(code, channels) {
    const map = NUMBERS[code] || {};
    const taken = new Set();
    const out = [];
    const rest = [];
    for (const ch of channels) {
      const n = map[norm(ch.name)];
      const geo = (ch.tags || []).some((t) => /geo/i.test(t));
      if (n && !taken.has(n) && !geo) { taken.add(n); out.push({ ...ch, num: n }); } else rest.push(ch);
    }
    // A geo-blocked national channel is still better on its number than nowhere.
    for (let i = rest.length - 1; i >= 0; i--) {
      const n = map[norm(rest[i].name)];
      if (n && !taken.has(n)) { taken.add(n); out.push({ ...rest[i], num: n }); rest.splice(i, 1); }
    }
    const rank = (g) => { const i = ORDER.indexOf(g); return i < 0 ? ORDER.length : i; };
    rest.sort((a, b) => rank(a.group) - rank(b.group) || (a.group < b.group ? -1 : a.group > b.group ? 1 : 0));
    // The rest start after the whole official range (30 in France, 10 in the UK), so
    // numbers stay put when a main channel is missing from the list for a while.
    const max = Math.max(0, ...Object.values(map), ...taken);
    let next = max ? Math.ceil((max + 1) / 10) * 10 : 1;
    for (const ch of rest) out.push({ ...ch, num: next++ });
    return out.sort((a, b) => a.num - b.num);
  }

  // Your own playlists' live channels: the provider's numbers when it gives them.
  function playlistLineup(items) {
    const taken = new Set();
    const out = [];
    const rest = [];
    for (const it of items) {
      if (it.num && !taken.has(it.num)) { taken.add(it.num); out.push({ ...it }); } else rest.push(it);
    }
    let next = Math.max(0, ...taken) + 1;
    for (const it of rest) out.push({ ...it, num: next++ });
    return out.sort((a, b) => a.num - b.num);
  }

  async function loadLineup(code) {
    if (code.startsWith('pl:')) return playlistLineup((await window.DVPlaylists.load(code.slice(3))).live);
    return lineup(code, await window.WorldTV.loadCountry(code));
  }

  // ---------- tab ----------
  const ROW_MAX = 40;   // tiles per category row in "All"; the filter shows the rest
  const GRID_MAX = 500; // tiles in one category
  let countries = [];
  let playlists = [];   // your own playlists (Playlists tab)
  let mine = [];        // country codes, then 'pl:<id>'
  let code = null;      // lineup shown
  let cat = 'All';      // category filter
  const lists = {};     // code -> lineup | 'loading' | { error }
  let dead = {};
  let favs = [];        // "code|channel name"
  let checking = null;  // { done, total } while checking channels
  const byCode = (c) => {
    if (c && c.startsWith('pl:')) { const pl = playlists.find((p) => 'pl:' + p.id === c); return { code: c, name: pl ? pl.name : 'Playlist', flag: '📺' }; }
    return countries.find((x) => x.code === c) || { code: c, name: c, flag: '' };
  };
  const save = () => chrome.storage.local.set({ tvView: { code, cat } }).catch(() => {});
  const favKey = (c, ch) => `${c}|${ch.name}`;

  function load(api, c) {
    if (lists[c] && !lists[c].error) return;
    lists[c] = 'loading';
    loadLineup(c).then((l) => { lists[c] = l; }, (e) => { lists[c] = { error: e.message || 'failed' }; })
      .then(() => { if (api.currentTabId === 'tv' && code === c) api.render(); });
  }

  function pills(api, items, isOn, pick) {
    const row = document.createElement('div');
    row.className = 'row tv-pills';
    for (const it of items) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'pill' + (isOn(it) ? ' on' : '') + (it.cls ? ' ' + it.cls : '');
      b.textContent = it.label;
      b.addEventListener('click', () => pick(it));
      row.appendChild(b);
    }
    api.panel.appendChild(row);
    return row;
  }

  async function watch(api, list, ch) {
    await chrome.storage.session.set({ 'worldtv:list': { name: byCode(code).name, code, source: 'TV', tv: true, channels: list } });
    api.openUrl(chrome.runtime.getURL('player.html') + '?i=' + list.indexOf(ch));
  }

  async function toggleFav(api, c, ch) {
    const k = favKey(c, ch);
    const on = favs.includes(k);
    favs = on ? favs.filter((f) => f !== k) : [...favs, k];
    await chrome.storage.local.set({ tvFavs: favs });
    api.toast(on ? `Removed ${ch.name} from favourites` : `★ ${ch.name} added to favourites`);
    api.render();
  }

  async function checkChannels(api, l) {
    if (checking) return;
    const c = code;
    checking = { done: 0, total: l.length };
    api.render();
    const r = await window.WorldTV.checkAll(l, (done, total) => {
      checking = { done, total };
      const el = document.getElementById('tv-check');
      if (el && api.currentTabId === 'tv' && code === c) el.textContent = `Checking ${done}/${total}…`;
    });
    checking = null;
    dead = r.dead;
    api.toast(`${byCode(c).name}: ${r.ok} channels working, ${r.bad} offline (marked; surfing skips them)`);
    if (api.currentTabId === 'tv') api.render();
  }

  function render(api) {
    if (!mine.includes(code)) code = mine[0];
    const c = byCode(code);
    const head = document.createElement('div');
    head.className = 'country-head';
    head.innerHTML = `<span class="flag-big">${c.flag}</span><div><h3>TV · ${c.name}</h3><p id="tv-status"></p></div>`;
    api.panel.appendChild(head);
    const status = head.querySelector('#tv-status');
    if (mine.length > 1) {
      pills(api, mine.map((m) => ({ code: m, label: `${byCode(m).flag} ${byCode(m).name}` })), (it) => it.code === code,
        (it) => { code = it.code; cat = 'All'; save(); api.render(); });
    }
    load(api, code);
    const l = lists[code];
    if (!Array.isArray(l)) {
      status.textContent = l && l.error ? `Couldn't load the channels (${l.error}). Check the connection.` : 'Tuning…';
      const sk = document.createElement('div');
      sk.className = 'grid row';
      for (let i = 0; i < 6; i++) sk.appendChild(Object.assign(document.createElement('div'), { className: 'tile skeleton' }));
      api.panel.appendChild(sk);
      return;
    }
    const check = document.createElement('button');
    check.className = 'pill';
    check.id = 'tv-check';
    check.textContent = checking ? `Checking ${checking.done}/${checking.total}…` : '✓ Check channels';
    check.addEventListener('click', () => checkChannels(api, l));
    head.appendChild(check);

    const myFavs = l.filter((ch) => favs.includes(favKey(code, ch)));
    const cats = ['All', ...(myFavs.length ? ['★'] : []), ...new Set(l.map((ch) => ch.group))];
    if (!cats.includes(cat)) cat = 'All';
    const count = (g) => (g === '★' ? myFavs.length : l.filter((ch) => ch.group === g).length);
    pills(api, cats.map((g) => ({ g, label: g === 'All' ? `All (${l.length})` : g === '★' ? `★ Favourites (${myFavs.length})` : `${g} (${count(g)})` })),
      (it) => it.g === cat, (it) => { cat = it.g; save(); api.render(); });
    const shown = cat === 'All' ? l : cat === '★' ? myFavs : l.filter((ch) => ch.group === cat);
    const offline = l.filter((ch) => dead[ch.url]).length;
    status.textContent = `${l.length} channels${offline ? ` · ${offline} offline` : ''} · A to watch · Y for favourites · in the player LB / RB next number, X guide`;

    const tile = (ch, list) => {
      const fav = favs.includes(favKey(code, ch));
      const note = [ch.group, ch.quality].filter(Boolean).join(' · ');
      const b = api.makeTile({ name: (fav ? '★ ' : '') + ch.name, logo: ch.logo, url: window.WorldTV.channelLink(ch, c.name), note,
        badge: dead[ch.url] ? 'OFFLINE' : '' }, 'cat channel tv' + (dead[ch.url] ? ' offline' : ''));
      b.appendChild(Object.assign(document.createElement('span'), { className: 'ch-num', textContent: String(ch.num) }));
      b.dataset.num = ch.num;
      b.chData = { name: ch.name, url: ch.url, logo: ch.logo || '', country: c.name };
      b.extraOptions = () => [{ label: fav ? '☆  Remove from favourites' : '★  Add to favourites', fn: () => toggleFav(api, code, ch) }];
      b.addEventListener('click', () => watch(api, list, ch));
      return b;
    };
    const row = (title, list, all, filterTo) => {
      const g = document.createElement('div');
      g.className = 'grid row';
      list.slice(0, ROW_MAX).forEach((ch) => g.appendChild(tile(ch, all)));
      if (list.length > ROW_MAX && filterTo) {
        const more = api.makeTile({ name: `All ${list.length}`, glyph: '›', note: 'Show the whole category' }, 'cat');
        more.addEventListener('click', () => { cat = filterTo; save(); api.render(); });
        g.appendChild(more);
      }
      api.section(title, g);
    };
    if (cat === 'All') {
      // Favourites first, then the numbered lineup in rows by category, like a TV guide.
      if (myFavs.length) row(`★ Favourites (${myFavs.length})`, myFavs, myFavs, '★');
      const national = l.filter((ch) => (NUMBERS[code] || {})[norm(ch.name)] === ch.num);
      if (national.length) row(`Main channels · ${national[0].num}–${national[national.length - 1].num}`, national, l);
      const others = l.filter((ch) => !national.includes(ch));
      const groups = new Map();
      for (const ch of others) { if (!groups.has(ch.group)) groups.set(ch.group, []); groups.get(ch.group).push(ch); }
      for (const [group, list] of groups) {
        const nums = list.map((ch) => ch.num);
        row(`${group} · ${Math.min(...nums)}–${Math.max(...nums)}`, list, l, group);
      }
    } else {
      const g = document.createElement('div');
      g.className = 'grid compact';
      shown.slice(0, GRID_MAX).forEach((ch) => g.appendChild(tile(ch, shown)));
      api.section(`${cat === '★' ? '★ Favourites' : cat} (${shown.length})`, g);
      if (shown.length > GRID_MAX) {
        const p = document.createElement('p');
        p.className = 'footnote';
        p.textContent = `Showing ${GRID_MAX} of ${shown.length}. Press View to search for a channel, or X in the player for the full guide.`;
        api.panel.appendChild(p);
      }
    }
    api.restorePlace();
  }

  // Open the app straight onto the last channel (Settings ▸ TV), once per app start.
  async function startOnTv(api) {
    const { prefs, tvLast, locks, pinHash } = await chrome.storage.local.get({ prefs: {}, tvLast: null, locks: { tabs: [] }, pinHash: '' });
    if (!prefs.tvStart || !tvLast || !tvLast.code) return false;
    if (pinHash && (locks.tabs || []).includes('tv')) return false; // a locked tab asks for the PIN first
    const s = chrome.storage.session;
    if ((await s.get('tv:started'))['tv:started']) return false;
    await s.set({ 'tv:started': true });
    try {
      const l = await loadLineup(tvLast.code);
      const i = Math.max(0, l.findIndex((ch) => ch.num === tvLast.num));
      await s.set({ 'worldtv:list': { name: byCode(tvLast.code).name, code: tvLast.code, source: 'TV', tv: true, channels: l } });
      location.replace(chrome.runtime.getURL('player.html') + '?i=' + i);
      return true;
    } catch (_) { return false; }
  }

  // Back to the last channel (Home's TV tile). Falls back to the TV tab.
  async function resume(api) {
    const { tvLast } = await chrome.storage.local.get({ tvLast: null });
    if (!tvLast || !tvLast.code) { api.goToTab('tv'); return; }
    try {
      const l = await loadLineup(tvLast.code);
      const i = l.findIndex((ch) => ch.num === tvLast.num);
      if (i < 0) throw new Error('gone');
      await chrome.storage.session.set({ 'worldtv:list': { name: byCode(tvLast.code).name, code: tvLast.code, source: 'TV', tv: true, channels: l } });
      api.openUrl(chrome.runtime.getURL('player.html') + '?i=' + i);
    } catch (_) { api.goToTab('tv'); }
  }

  window.DVTV = { lineup, playlistLineup, norm, NUMBERS, resume };
  window.DVTabs.push({
    id: 'tv',
    title: 'TV',
    afterMine: true,
    async init(api) {
      if (!countries.length) countries = await fetch('data/countries.json').then((r) => r.json()).catch(() => []);
      playlists = window.DVPlaylists ? await window.DVPlaylists.list() : [];
      mine = [...await window.DVCountries.get(), ...playlists.map((p) => 'pl:' + p.id)];
      const s = await chrome.storage.local.get({ tvView: null, worldtvDead: {}, tvFavs: [] });
      dead = s.worldtvDead || {};
      favs = Array.isArray(s.tvFavs) ? s.tvFavs : [];
      if (s.tvView) { code = s.tvView.code; cat = s.tvView.cat || 'All'; }
      if (!mine.includes(code)) code = mine[0];
      await startOnTv(api);
    },
    render,
    hints: () => ['<b>A</b> watch', '<b>Y</b> ★ favourite', '<b>X</b> multiview', '<b>LT / RT</b> page', '<b>LB / RB</b> tabs'],
    searchItems() {
      const out = [];
      for (const m of mine) {
        const l = lists[m];
        if (Array.isArray(l)) l.slice(0, 5000).forEach((ch) => out.push({ name: `${ch.num} ${ch.name}`, logo: ch.logo, note: `TV · ${byCode(m).name}`, url: window.WorldTV.channelLink(ch, byCode(m).name) }));
      }
      return out;
    },
  });
})();
