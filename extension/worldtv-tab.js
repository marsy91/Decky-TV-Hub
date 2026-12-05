// World TV tab: pick a country, then a channel; it plays in player.html.
window.DVTabs = window.DVTabs || [];
(() => {
  let FAVOURITES = ['UK']; // your countries (Settings ▸ Your countries)
  let countries = [];
  let country = null;   // code of the country being shown, or null for the picker
  let recent = [];
  let dead = {};        // stream url -> time it was found offline
  let channels = null;  // channels of `country` once loaded
  let error = '';
  let mv = [];          // channels picked for Multiview (max 4)
  const MV_MAX = 4;
  let apiRef = null;
  const inMv = (url) => (apiRef ? apiRef.mvList : mv).some((m) => m.url === url);
  const saveMv = () => hasChrome && chrome.storage.local.set({ multiview: mv });
  function mvButton(api) {
    const b = document.createElement('button');
    const n = api.mvList.length;
    b.className = 'pill' + (n ? ' on' : '');
    b.id = 'mv-open';
    b.textContent = `▦ Multiview (${n})`;
    b.addEventListener('click', () => {
      if (!n) { api.toast('Press X on channels to add them to Multiview'); return; }
      api.openUrl(chrome.runtime.getURL('multiview.html'));
    });
    return b;
  }

  const hasChrome = typeof chrome !== 'undefined' && chrome.storage;
  const byCode = (code) => countries.find((c) => c.code === code);
  const save = () => hasChrome && chrome.storage.local.set({ worldtv: { recent, country } });

  function openCountry(api, code) {
    country = code;
    recent = [code, ...recent.filter((c) => c !== code)].slice(0, 6);
    channels = null;
    error = '';
    save();
    if (api.currentTabId !== 'world') api.goToTab('world'); else api.render();
    window.WorldTV.loadCountry(code).then((list) => { channels = list; }, (e) => { error = e.message || 'failed'; })
      .then(() => { if (country === code) api.render(); });
  }

  function countryTile(api, c) {
    const b = api.makeTile({ name: c.name, glyph: c.flag, note: 'Live channels' }, 'cat country');
    b.querySelector('.icon').classList.add('flag');
    b.dataset.country = c.code;
    b.addEventListener('click', () => openCountry(api, c.code));
    return b;
  }

  function renderPicker(api) {
    if (api.mvList.length) {
      const bar = document.createElement('div');
      bar.className = 'country-head';
      bar.innerHTML = '<div><h3>World TV</h3><p>Pick a country. Press X on channels to watch up to 4 at once.</p></div>';
      bar.appendChild(mvButton(api));
      api.panel.appendChild(bar);
    }
    const fav = [...new Set([...FAVOURITES, ...recent])].map(byCode).filter(Boolean);
    const g1 = document.createElement('div');
    g1.className = 'grid';
    fav.forEach((c) => g1.appendChild(countryTile(api, c)));
    const pick = document.createElement('button');
    pick.className = 'tile cat add';
    pick.innerHTML = '<div class="icon">⚙</div><div class="name">Your countries</div><div class="host">Choose favourites</div>';
    pick.addEventListener('click', () => window.DVCountries.openPicker(api, (l) => { FAVOURITES = l; api.render(); }));
    g1.appendChild(pick);
    g1.className = 'grid row';
    api.section('Your countries & recent', g1);
    const g2 = document.createElement('div');
    g2.className = 'grid compact';
    countries.forEach((c) => g2.appendChild(countryTile(api, c)));
    api.section(`All countries (${countries.length})`, g2);
    const p = document.createElement('p');
    p.className = 'footnote';
    p.textContent = 'Channels come from iptv-org, a public directory of free live streams. Streams come and go, '
      + 'and some listings may not be official. Re-streams on bare IP addresses or needing faked headers are left out.';
    api.panel.appendChild(p);
  }

  function renderCountry(api) {
    const c = byCode(country) || { name: country, flag: '' };
    const head = document.createElement('div');
    head.className = 'country-head';
    head.innerHTML = `<span class="flag-big">${c.flag}</span><div><h3>${c.name}</h3><p id="wt-status"></p></div>`;
    const back = document.createElement('button');
    back.className = 'pill';
    back.textContent = '← All countries';
    back.addEventListener('click', () => { country = null; save(); api.render(); });
    head.appendChild(mvButton(api));
    if (Array.isArray(channels) && channels.length) {
      // Test every stream now; offline ones move to "Recently offline".
      const check = document.createElement('button');
      check.className = 'pill';
      check.id = 'wt-check';
      check.textContent = '✓ Check channels';
      check.addEventListener('click', async () => {
        if (check.disabled) return;
        check.disabled = true;
        const code = country;
        const r = await window.WorldTV.checkAll(channels, (d, t) => { check.textContent = `Checking ${d}/${t}…`; });
        dead = r.dead;
        api.toast(`${r.ok} channels working, ${r.bad} offline`);
        if (api.currentTabId === 'world' && country === code) api.render();
      });
      head.appendChild(check);
    }
    head.appendChild(back);
    api.panel.appendChild(head);
    const status = head.querySelector('#wt-status');

    if (error) { status.textContent = `Couldn't load the channel list (${error}). Check the connection and try again.`; return; }
    if (!channels) {
      status.textContent = 'Loading channels…';
      const sk = document.createElement('div');
      sk.className = 'grid row';
      for (let i = 0; i < 6; i++) sk.appendChild(Object.assign(document.createElement('div'), { className: 'tile skeleton' }));
      api.panel.appendChild(sk);
      return;
    }
    if (!channels.length) { status.textContent = 'No free channels listed for this country yet.'; return; }
    const live = channels.filter((ch) => !dead[ch.url]);
    const off = channels.filter((ch) => dead[ch.url]);
    status.textContent = `${channels.length} channels · A to watch · X to add to Multiview`;

    // Order used by the player for next/previous: grouped like the screen.
    const groups = {};
    live.forEach((ch) => (groups[ch.group] = groups[ch.group] || []).push(ch));
    const ordered = Object.entries(groups).sort((a, b) => b[1].length - a[1].length);
    const playlist = [...ordered.flatMap(([, list]) => list), ...off];

    const tile = (ch) => {
      const note = [ch.quality, ...ch.tags].filter(Boolean).join(' · ') || ch.group;
      const b = api.makeTile({ name: ch.name, logo: ch.logo, url: window.WorldTV.channelLink(ch, c.name), note,
        badge: dead[ch.url] ? 'OFFLINE' : (inMv(ch.url) ? '▦ MULTIVIEW' : '') }, 'cat channel');
      b.chData = { name: ch.name, url: ch.url, logo: ch.logo || '', country: c.name };
      b.addEventListener('click', async () => {
        await chrome.storage.session.set({ 'worldtv:list': { name: c.name, code: country, channels: playlist } });
        api.openUrl(chrome.runtime.getURL('player.html') + '?i=' + playlist.indexOf(ch));
      });
      return b;
    };
    for (const [group, list] of ordered) {
      const g = document.createElement('div');
      g.className = 'grid row';
      list.forEach((ch) => g.appendChild(tile(ch)));
      api.section(`${group} (${list.length})`, g);
    }
    if (off.length) {
      const g = document.createElement('div');
      g.className = 'grid row';
      off.forEach((ch) => g.appendChild(tile(ch)));
      api.section(`Recently offline (${off.length})`, g);
    }
    api.restorePlace();
  }

  window.DVTabs.push({
    id: 'world',
    title: 'World TV',
    async init(api) {
      if (!countries.length) countries = await fetch('data/countries.json').then((r) => r.json()).catch(() => []);
      if (window.DVCountries) FAVOURITES = await window.DVCountries.get();
      if (hasChrome) {
        const s = await chrome.storage.local.get({ worldtv: { recent: [], country: null }, worldtvDead: {}, multiview: [] });
        mv = Array.isArray(s.multiview) ? s.multiview.slice(0, MV_MAX) : [];
        recent = s.worldtv.recent || [];
        dead = s.worldtvDead || {};
        if (s.worldtv.country && s.worldtv.country !== country) {
          country = s.worldtv.country;
          channels = null;
          window.WorldTV.loadCountry(country).then((l) => { channels = l; }, (e) => { error = e.message; })
            .then(() => { if (api.currentTabId === 'world') api.render(); });
        }
      }
    },
    render(api) { apiRef = api; if (country) renderCountry(api); else renderPicker(api); },
    onBack(api) { if (country) { country = null; save(); api.render(); } },
    hints() {
      return country
        ? ['<b>A</b> watch', '<b>X</b> multiview', '<b>Y</b> options', '<b>B</b> all countries', '<b>LT / RT</b> page']
        : ['<b>A</b> open country', '<b>LT / RT</b> page', '<b>LB / RB</b> tabs'];
    },
    searchItems(api) {
      return countries.map((c) => ({ name: c.name, glyph: c.flag, note: 'World TV · country', action: () => openCountry(api, c.code) }));
    },
  });
})();
