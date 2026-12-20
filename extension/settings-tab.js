// Settings tab: sleep timer, zoom, subtitles, parental lock, backup, history.
window.DVTabs = window.DVTabs || [];
(() => {
  const hasChrome = typeof chrome !== 'undefined' && chrome.storage;
  let prefs = { zoom: 100, subs: 'normal' };
  let sleepAt = 0;
  let myCities = [];
  let myCountryNames = '';

  const getPrefs = async () => {
    if (!hasChrome) return;
    const s = await chrome.storage.local.get({ prefs: {}, sleepAt: 0 });
    prefs = { zoom: 100, subs: 'normal', ...(s.prefs || {}) };
    sleepAt = s.sleepAt || 0;
    const home = (window.DVTabs || []).find((t) => t.id === 'home');
    if (home && home.myCities) myCities = await home.myCities();
    if (window.DVCountries) {
      const all = await fetch('data/countries.json').then((r) => r.json()).catch(() => []);
      myCountryNames = (await window.DVCountries.get()).map((c) => { const x = all.find((y) => y.code === c); return x ? `${x.flag} ${x.name}` : c; }).join(' · ');
    }
  };
  let apiRef = null;
  // Re-draw but keep the highlight on the button you just pressed.
  const rerender = (api) => api.render(Math.max(0, Array.from(api.panel.querySelectorAll('.tile, .pill')).indexOf(document.activeElement)));
  // Always merge with what's saved (the launcher writes preferences too).
  const setPrefs = async (p) => {
    if (apiRef) { await apiRef.setPrefs(p); prefs = { ...prefs, ...p }; return; }
    const saved = hasChrome ? (await chrome.storage.local.get({ prefs: {} })).prefs : {};
    prefs = { zoom: 100, subs: 'normal', ...saved, ...p };
    if (hasChrome) await chrome.storage.local.set({ prefs });
  };

  function row(api, title, desc, buttons) {
    const box = document.createElement('div');
    box.className = 'setting';
    box.innerHTML = `<div class="setting-text"><h3>${title}</h3>${desc ? `<p>${desc}</p>` : ''}</div>`;
    const pills = document.createElement('div');
    pills.className = 'setting-pills';
    for (const b of buttons) {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'pill' + (b.on ? ' on' : '') + (b.danger ? ' danger' : '');
      el.textContent = b.label;
      if (b.id) el.id = b.id;
      el.addEventListener('click', () => b.click(el));
      pills.appendChild(el);
    }
    box.appendChild(pills);
    api.panel.appendChild(box);
    return box;
  }

  // Sound test: a 1-second two-note tone through the normal audio path.
  let toneCtx = null;
  function testTone() {
    try {
      toneCtx = toneCtx || new AudioContext();
      toneCtx.resume();
      const t = toneCtx.currentTime;
      [[523, 0], [784, 0.45]].forEach(([f, at]) => {
        const o = toneCtx.createOscillator(), g = toneCtx.createGain();
        o.frequency.value = f;
        g.gain.setValueAtTime(0.0001, t + at);
        g.gain.exponentialRampToValueAtTime(0.2, t + at + 0.03);
        g.gain.exponentialRampToValueAtTime(0.0001, t + at + 0.45);
        o.connect(g).connect(toneCtx.destination);
        o.start(t + at); o.stop(t + at + 0.5);
      });
      return true;
    } catch (_) { return false; }
  }

  function heading(api, text) {
    const h = document.createElement('h2');
    h.textContent = text;
    api.panel.appendChild(h);
  }

  async function exportBackup(api) {
    const data = await chrome.storage.local.get({ sites: [], shieldOff: [], prefs: {}, locks: { tabs: [], sites: [] }, worldtv: { recent: [] }, myCountries: [] });
    const backup = { app: 'decky-tv-hub', version: chrome.runtime.getManifest().version, saved: new Date().toISOString(), ...data };
    const url = URL.createObjectURL(new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' }));
    const name = `decky-tv-hub-backup-${new Date().toISOString().slice(0, 10)}.json`;
    chrome.downloads.download({ url, filename: `Decky TV Hub/${name}`, saveAs: false, conflictAction: 'uniquify' })
      .then(() => api.toast('Backup saved to Downloads/Decky TV Hub'), () => api.toast("Couldn't save the backup"));
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  function importBackup(api) {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.addEventListener('change', async () => {
      const file = input.files && input.files[0];
      if (!file) return;
      try {
        const b = JSON.parse(await file.text());
        if (b.app !== 'decky-tv-hub' || !Array.isArray(b.sites)) throw new Error('not a Decky TV Hub backup');
        const sites = b.sites.filter((s) => s && typeof s.name === 'string' && typeof s.url === 'string');
        await chrome.storage.local.set({
          sites,
          prefs: b.prefs || {},
          locks: { tabs: [], sites: [], ...(b.locks || {}) },
          worldtv: { recent: (b.worldtv && b.worldtv.recent) || [], country: null },
          myCountries: Array.isArray(b.myCountries) ? b.myCountries : [],
        });
        await chrome.runtime.sendMessage({ type: 'deck-shield-replace', list: b.shieldOff || [] });
        api.toast(`Backup restored: ${sites.length} sites`);
        await api.reloadAll();
      } catch (e) {
        api.toast("That file isn't a Decky TV Hub backup");
      }
    });
    input.click();
  }

  let countriesAuto = false;
  const refreshAuto = async () => { countriesAuto = !!(window.DVCountries && await window.DVCountries.isAuto()); };

  function render(api) {
    const mins = sleepAt ? Math.ceil((sleepAt - Date.now()) / 60000) : 0;

    heading(api, 'Sleep timer');
    const sleepOpts = [0, 30, 60, 90, 120];
    row(api, 'Close Decky TV Hub after…', mins > 0 ? `On: closing in ${mins} min. Videos pause and the app closes.` : 'Videos pause and the app closes when the time is up.',
      sleepOpts.map((m) => ({
        label: m ? `${m} min` : 'Off',
        on: m === 0 && !(mins > 0), // the running choice is highlighted just below
        click: async () => {
          const r = await chrome.runtime.sendMessage({ type: 'deck-sleep-set', mins: m });
          sleepAt = (r && r.sleepAt) || 0;
          api.toast(m ? `Sleep timer: ${m} minutes` : 'Sleep timer off');
          rerender(api);
        },
      })));
    if (mins > 0) {
      const pills = api.panel.querySelectorAll('.setting:last-child .pill');
      // Highlight the closest running choice.
      let best = 1; let diff = Infinity;
      sleepOpts.forEach((m, i) => { if (m && m >= mins && m - mins < diff) { diff = m - mins; best = i; } });
      pills.forEach((p, i) => p.classList.toggle('on', i === best));
    }

    heading(api, 'Controls & look');
    row(api, 'Haptics', 'A light tick in your hands when the highlight moves, a firmer one when you select.', [
      { label: 'On', on: prefs.haptics !== false, click: async () => { await setPrefs({ haptics: true }); api.toast('Haptics on'); rerender(api); } },
      { label: 'Off', on: prefs.haptics === false, click: async () => { await setPrefs({ haptics: false }); api.toast('Haptics off'); rerender(api); } },
    ]);
    row(api, 'UI sounds', 'Soft clicks when you move and select in the launcher.', [
      { label: 'On', on: !!prefs.sounds, click: async () => { await setPrefs({ sounds: true }); api.toast('UI sounds on'); rerender(api); } },
      { label: 'Off', on: !prefs.sounds, click: async () => { await setPrefs({ sounds: false }); api.toast('UI sounds off'); rerender(api); } },
    ]);
    row(api, 'Sound test', 'Plays a short tone. Silent? In Desktop Mode, play something here and run: python3 ~/Applications/decky-tv-hub/sound.py check', [
      { label: '🔊 Play tone', click: () => { api.toast(testTone() ? 'Playing a tone…' : 'Couldn\'t play sound'); } },
    ]);
    row(api, 'Look', 'Neon: grid, scanlines and glow. Clean: calmer, flat and quieter.', [
      { label: 'Neon', on: prefs.look !== 'clean', click: async () => { await setPrefs({ look: 'neon' }); rerender(api); } },
      { label: 'Clean', on: prefs.look === 'clean', click: async () => { await setPrefs({ look: 'clean' }); rerender(api); } },
    ]);
    row(api, 'Tile size', 'Comfortable is easier to read from the sofa; compact fits more on screen.', [
      { label: 'Comfortable', on: prefs.density !== 'compact', click: async () => { await setPrefs({ density: 'comfortable' }); rerender(api); } },
      { label: 'Compact', on: prefs.density === 'compact', click: async () => { await setPrefs({ density: 'compact' }); rerender(api); } },
    ]);

    heading(api, 'Screen');
    row(api, 'Page zoom', 'Makes websites bigger or smaller. Applies when a page loads.',
      [90, 100, 110, 125, 150].map((z) => ({
        label: `${z}%`, on: prefs.zoom === z,
        click: async () => { await setPrefs({ zoom: z }); api.toast(`Page zoom ${z}%`); rerender(api); },
      })));
    row(api, 'Subtitle size', 'Bigger subtitles on most sites and players (YouTube has its own setting too).',
      [['normal', 'Normal'], ['large', 'Large'], ['xl', 'Extra large']].map(([k, label]) => ({
        label, on: prefs.subs === k,
        click: async () => { await setPrefs({ subs: k }); api.toast(`Subtitles: ${label}`); rerender(api); },
      })));

    heading(api, 'TV');
    row(api, 'When the app starts', prefs.tvStart
      ? 'Opens straight onto the last channel you watched in the TV tab, like switching on a TV. B takes you to the launcher.'
      : 'Opens the launcher. Choose "Last TV channel" to switch on straight onto the channel you watched last in the TV tab.', [
      { label: 'Launcher', on: !prefs.tvStart, click: async () => { await setPrefs({ tvStart: false }); api.toast('The app opens on the launcher'); rerender(api); } },
      { label: '📺 Last TV channel', on: !!prefs.tvStart, click: async () => { await setPrefs({ tvStart: true }); api.toast('The app opens on your last TV channel'); rerender(api); } },
    ]);

    heading(api, 'Home & phone');
    row(api, 'Your countries', `${countriesAuto ? '📍 Automatic (where you are): ' : ''}${myCountryNames || '—'}. The TV tab, World TV favourites, Local TV and headlines follow these.`, [{
      label: '⚙ Choose countries', id: 'choose-countries',
      click: () => window.DVCountries.openPicker(api, async () => { await getPrefs(); rerender(api); }),
    }]);
    const cities = myCities;
    const cur = prefs.city && prefs.city.name;
    const auto = !cur && prefs.weatherAuto !== false;
    const cityRow = row(api, 'Weather city', auto ? 'Automatic: follows where the Deck is (approximate city from your internet connection, via ipwho.is).'
      : (cur ? `Showing ${cur} on Home.` : 'Showing the capital of your first country.'),
      [{ label: '📍 Automatic', on: auto, id: 'city-auto',
        click: async () => { await setPrefs({ city: null, weatherAuto: true }); api.toast('Weather: automatic (where you are)'); rerender(api); } },
      ...cities.map((c) => ({
        label: c.name, on: cur === c.name,
        click: async () => { await setPrefs({ city: c }); api.toast(`Weather: ${c.name}`); rerender(api); },
      })), { label: 'Other city…', id: 'city-other', click: () => {
        const box = cityRow.querySelector('.city-search');
        box.hidden = false;
        api.focusEl(box.querySelector('input'));
        box.querySelector('input').click();
      } }]);
    const search = document.createElement('div');
    search.className = 'city-search';
    search.hidden = true;
    search.innerHTML = '<input type="text" placeholder="City name (Steam + X for the keyboard)" spellcheck="false"><button type="button" class="pill primary">Find</button>';
    const find = async () => {
      const name = search.querySelector('input').value.trim();
      if (!name) return;
      try {
        const r = await fetch('https://geocoding-api.open-meteo.com/v1/search?count=1&name=' + encodeURIComponent(name)).then((x) => x.json());
        const g = r.results && r.results[0];
        if (!g) { api.toast(`Couldn't find ${name}`); return; }
        const city = { name: g.name + (g.country_code ? ', ' + g.country_code : ''), lat: g.latitude, lon: g.longitude };
        await setPrefs({ city });
        api.toast(`Weather: ${city.name}`);
        rerender(api);
      } catch (_) { api.toast('No connection to look up the city'); }
    };
    search.querySelector('button').addEventListener('click', find);
    search.querySelector('input').addEventListener('keydown', (e) => { if (e.key === 'Enter') find(); });
    cityRow.appendChild(search);
    row(api, 'Send to Deck', 'Send links from your phone to the Deck with a QR code (uses the ntfy.sh relay; off until you switch it on).',
      [{ label: '📲 Set up / show QR', click: () => api.openPhone() }]);

    heading(api, 'Parental lock');
    if (!api.pinHash) {
      row(api, 'PIN lock', 'Set a 4-digit PIN to lock tabs, sites and these settings. Locks stay open until the app closes.', [{
        label: 'Set PIN', id: 'set-pin',
        click: async () => {
          const pin = await api.pinPrompt('new', 'Choose a PIN');
          if (!pin) return;
          await api.setPin(await api.hashPin(pin));
          if (hasChrome && chrome.storage.session) await chrome.storage.session.set({ pinUnlocked: true });
          api.toast('PIN set · Settings are now locked');
        },
      }]);
    } else {
      row(api, 'PIN lock is on', 'Settings are always locked. Lock a site from its edit box (X) in My sites.', [
        { label: 'Change PIN', click: async () => {
          if (!(await api.requireUnlock())) return;
          const pin = await api.pinPrompt('new', 'New PIN');
          if (pin) { await api.setPin(await api.hashPin(pin)); api.toast('PIN changed'); }
        } },
        { label: 'Remove PIN', danger: true, click: async () => {
          if (!(await api.requireUnlock())) return;
          await api.setPin('');
          api.toast('PIN removed · all locks off');
        } },
      ]);
      const lockable = api.tabs.filter((t) => t.id !== 'settings');
      row(api, 'Lock tabs', 'Locked tabs ask for the PIN.', lockable.map((t) => ({
        label: (api.locks.tabs.includes(t.id) ? '🔒 ' : '') + t.title, on: api.locks.tabs.includes(t.id),
        click: async () => { await api.toggleTabLock(t.id); rerender(api); },
      })));
    }

    heading(api, 'Recording');
    row(api, 'Record what you watch', 'Hold <b>View</b> while a video plays to start, hold it again to stop. Files go to <b>Downloads/Decky TV Hub</b>. '
      + "Protected streams (most of iPlayer, ITVX and paid services) can't be recorded and say so. Keep recordings for your own viewing. "
      + "Steam's own Game Recording (Steam ▸ Settings ▸ Game Recording) also works with Decky TV Hub.", []);

    heading(api, 'Your data');
    row(api, 'Backup', 'Saves your sites, shield and screen settings to Downloads, or restores them (use the trackpad to pick the file).', [
      { label: 'Export backup', click: () => exportBackup(api) },
      { label: 'Import backup', click: () => importBackup(api) },
    ]);
    row(api, 'Continue watching', 'The row of recent pages at the top of My sites.', [
      { label: 'Clear history', danger: true, click: async () => {
        await chrome.runtime.sendMessage({ type: 'deck-history-clear' });
        api.toast('History cleared');
        await api.reloadAll();
      } },
    ]);

    const p = document.createElement('p');
    p.className = 'footnote';
    p.textContent = `Decky TV Hub ${hasChrome ? chrome.runtime.getManifest().version : ''} · Game mode: on cloud gaming sites the controller goes to the game; hold Menu for 2 seconds to come back.`;
    api.panel.appendChild(p);
  }

  window.DVTabs.push({
    id: 'settings',
    title: '⚙ Settings',
    label: 'Settings',
    async init() { await getPrefs(); await refreshAuto(); },
    render(api) {
      apiRef = api; render(api); getPrefs();
      const was = countriesAuto;
      refreshAuto().then(() => { if (countriesAuto !== was && api.currentTabId === 'settings') api.render(); });
    },
    hints: () => ['<b>A</b> choose', '<b>LB / RB</b> tabs', '<b>View</b> search'],
  });
})();
