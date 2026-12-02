// Local TV tab: live TV for the countries you chose (Settings ▸ Your countries).
// Official channel lists where we have them (data/local-presets.json), then that
// country's free channels from World TV. Shown only in builds with config.localTab.
window.DVTabs = window.DVTabs || [];
(() => {
  let countries = [];   // all countries (code, name, flag)
  let mine = [];        // your countries
  let presets = {};
  let lists = {};       // code -> World TV channels (or 'loading' / 'error')
  let auto = false;     // following where the Deck is
  const byCode = (c) => countries.find((x) => x.code === c) || { code: c, name: c, flag: '' };

  function load(api, code) {
    if (lists[code]) return;
    lists[code] = 'loading';
    window.WorldTV.loadCountry(code).then((l) => { lists[code] = l; }, () => { lists[code] = 'error'; })
      .then(() => { if (api.currentTabId === 'local') api.render(); });
  }

  function render(api) {
    const head = document.createElement('div');
    head.className = 'country-head';
    head.innerHTML = `<span class="flag-big">${mine.map((c) => byCode(c).flag).join(' ')}</span>
      <div><h3>Local TV</h3><p>${auto ? '📍 Automatic: where you are · ' : ''}${mine.map((c) => byCode(c).name).join(' · ')}</p></div>`;
    const change = document.createElement('button');
    change.className = 'pill';
    change.textContent = '⚙ Choose countries';
    change.addEventListener('click', () => window.DVCountries.openPicker(api, async (l) => { mine = l; auto = await window.DVCountries.isAuto(); lists = {}; api.render(); }));
    head.appendChild(change);
    api.panel.appendChild(head);

    for (const code of mine) {
      const c = byCode(code);
      const preset = presets[code];
      if (preset) {
        const g = document.createElement('div');
        g.className = 'grid row';
        preset.items.forEach((it) => {
          const b = api.makeTile(it, 'cat');
          b.addEventListener('click', () => api.openUrl(it.url));
          g.appendChild(b);
        });
        api.section(`${c.flag} ${preset.title}`, g);
      }
      load(api, code);
      const list = lists[code];
      const g = document.createElement('div');
      g.className = 'grid row';
      if (list === 'loading' || !list) {
        for (let i = 0; i < 5; i++) g.appendChild(Object.assign(document.createElement('div'), { className: 'tile skeleton' }));
      } else if (list === 'error' || !list.length) {
        g.appendChild(Object.assign(document.createElement('p'), { className: 'empty', textContent: list === 'error' ? "Couldn't load channels (offline?)" : 'No free channels listed yet.' }));
      } else {
        list.slice(0, 40).forEach((ch) => {
          const note = [ch.quality, ...(ch.tags || [])].filter(Boolean).join(' · ') || ch.group;
          const b = api.makeTile({ name: ch.name, logo: ch.logo, url: window.WorldTV.channelLink(ch, c.name), note }, 'cat channel');
          b.chData = { name: ch.name, url: ch.url, logo: ch.logo || '', country: c.name };
          b.addEventListener('click', async () => {
            await chrome.storage.session.set({ 'worldtv:list': { name: c.name, code, channels: list } });
            api.openUrl(chrome.runtime.getURL('player.html') + '?i=' + list.indexOf(ch));
          });
          g.appendChild(b);
        });
      }
      api.section(`${c.flag} ${c.name} · free live channels${Array.isArray(list) ? ` (${list.length})` : ''}`, g);
    }
    const p = document.createElement('p');
    p.className = 'footnote';
    p.textContent = 'Free channels come from iptv-org, a public directory of live streams; they come and go and not every listing is official. '
      + 'Official channel lists are region-locked to their country.';
    api.panel.appendChild(p);
    api.restorePlace();
  }

  window.DVTabs.push({
    id: 'local',
    title: 'Local TV',
    afterMine: true,
    hidden: true,
    async init(api) {
      const cfg = await window.DVCountries.loadConfig();
      this.hidden = !cfg.localTab;
      if (this.hidden) return;
      if (!countries.length) countries = await fetch('data/countries.json').then((r) => r.json()).catch(() => []);
      presets = await fetch('data/local-presets.json').then((r) => r.json()).catch(() => ({}));
      mine = await window.DVCountries.get();
      auto = await window.DVCountries.isAuto();
    },
    render,
    hints: () => ['<b>A</b> watch', '<b>X</b> multiview', '<b>Y</b> options', '<b>LT / RT</b> page', '<b>LB / RB</b> tabs'],
    searchItems() {
      return mine.flatMap((code) => ((presets[code] || {}).items || []).map((it) => ({ ...it, note: `Local TV · ${it.note || ''}` })));
    },
  });
})();
