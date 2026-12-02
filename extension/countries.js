// "Your countries": chosen in Settings, or Automatic: the country the Deck is in
// (from its internet connection), falling back to its time zone and language. World TV favourites, the Local TV tab, Home headlines and the weather
// city follow them. Codes are iptv-org's (the UK is "UK").
(() => {
  const TZ = {
    'Europe/London': 'UK', 'Europe/Belfast': 'UK', 'Europe/Dublin': 'IE', 'Europe/Paris': 'FR', 'Europe/Berlin': 'DE',
    'Europe/Madrid': 'ES', 'Europe/Rome': 'IT', 'Europe/Amsterdam': 'NL', 'Europe/Brussels': 'BE', 'Europe/Lisbon': 'PT',
    'Europe/Zurich': 'CH', 'Europe/Vienna': 'AT', 'Europe/Stockholm': 'SE', 'Europe/Oslo': 'NO', 'Europe/Copenhagen': 'DK',
    'Europe/Warsaw': 'PL', 'Europe/Athens': 'GR', 'Europe/Istanbul': 'TR', 'Africa/Dakar': 'SN', 'Africa/Lagos': 'NG',
    'Africa/Johannesburg': 'ZA', 'Africa/Nairobi': 'KE', 'Africa/Cairo': 'EG', 'Africa/Casablanca': 'MA', 'Africa/Abidjan': 'CI',
    'Asia/Kolkata': 'IN', 'Asia/Tokyo': 'JP', 'Asia/Seoul': 'KR', 'Asia/Shanghai': 'CN', 'Asia/Singapore': 'SG',
    'Asia/Dubai': 'AE', 'Asia/Manila': 'PH', 'Australia/Sydney': 'AU', 'Australia/Melbourne': 'AU', 'Australia/Brisbane': 'AU',
    'Australia/Perth': 'AU', 'Pacific/Auckland': 'NZ', 'America/Toronto': 'CA', 'America/Vancouver': 'CA', 'America/Montreal': 'CA',
    'America/Mexico_City': 'MX', 'America/Sao_Paulo': 'BR', 'America/Argentina/Buenos_Aires': 'AR',
  };
  const toIptv = (cc) => (cc === 'GB' ? 'UK' : cc);
  const MAX = 5;

  function guess() {
    const tz = (Intl.DateTimeFormat().resolvedOptions().timeZone || '');
    if (TZ[tz]) return [TZ[tz]];
    if (tz.startsWith('America/')) return ['US'];
    const region = (navigator.language || '').split('-')[1];
    if (region && region.length === 2) return [toIptv(region.toUpperCase())];
    return ['UK'];
  }

  // Where the Deck is: approximate city and country of its internet connection (the Deck
  // has no GPS, and this Chromium has no Google location service). Checked when the app
  // starts and every 3 hours, so it follows you when you travel. Shared by weather and
  // Local TV.
  async function where() {
    const store = chrome.storage.session;
    const hit = store && (await store.get('dv:where'))['dv:where'];
    if (hit && Date.now() - hit.t < 3 * 3600e3) return hit.v;
    const services = [
      ['https://ipwho.is/', (d) => d.success !== false && d.country_code && { city: d.city, lat: +d.latitude, lon: +d.longitude, country: d.country_code }],
      ['https://get.geojs.io/v1/ip/geo.json', (d) => d.country_code && { city: d.city, lat: +d.latitude, lon: +d.longitude, country: d.country_code }],
    ];
    for (const [url, read] of services) {
      try {
        const w = read(await fetch(url, { cache: 'no-store' }).then((r) => r.json()));
        if (w) {
          w.country = toIptv(String(w.country).toUpperCase());
          if (store) await store.set({ 'dv:where': { t: Date.now(), v: w } }).catch(() => {});
          return w;
        }
      } catch (_) { /* try the next one */ }
    }
    return null;
  }

  let config = null;
  async function loadConfig() {
    if (!config) config = await fetch(chrome.runtime.getURL('config.json')).then((r) => r.json()).catch(() => ({}));
    return config;
  }

  // Automatic until you choose countries yourself (an empty choice = Automatic).
  async function isAuto() {
    const { myCountries } = await chrome.storage.local.get({ myCountries: null });
    if (Array.isArray(myCountries) && myCountries.length) return false;
    const cfg = await loadConfig();
    return !(Array.isArray(cfg.defaultCountries) && cfg.defaultCountries.length && myCountries === null);
  }
  async function get() {
    const { myCountries } = await chrome.storage.local.get({ myCountries: null });
    if (Array.isArray(myCountries) && myCountries.length) return myCountries;
    const cfg = await loadConfig();
    // A build's own defaults apply until you change anything.
    if (myCountries === null && Array.isArray(cfg.defaultCountries) && cfg.defaultCountries.length) return cfg.defaultCountries;
    const w = await where();
    return w && /^[A-Z]{2}$/.test(w.country) ? [w.country] : guess();
  }
  async function set(list) {
    const clean = [...new Set((list || []).filter((c) => /^[A-Z]{2}$/.test(c)))].slice(0, MAX);
    await chrome.storage.local.set({ myCountries: clean });
    return clean;
  }

  // Picker: a full-screen grid of countries; A toggles, Done saves (max 5).
  async function openPicker(api, onDone) {
    const all = await fetch(chrome.runtime.getURL('data/countries.json')).then((r) => r.json()).catch(() => []);
    let chosen = await get();
    const box = document.createElement('div');
    box.className = 'overlay';
    box.setAttribute('data-deck-nav-scope', '');
    box.innerHTML = `<div class="card wide picker">
      <h2>Your countries</h2>
      <p class="opt-sub">Pick up to ${MAX}. World TV favourites, Local TV, headlines and the weather follow them.</p>
      <div class="row"><button type="button" class="pill primary" data-act="done">Done</button>
        <button type="button" class="pill" data-act="auto">📍 Automatic (where I am)</button>
        <button type="button" class="pill" data-act="cancel">Cancel</button></div>
      <div class="grid compact picker-grid"></div></div>`;
    const grid = box.querySelector('.picker-grid');
    const draw = () => {
      grid.textContent = '';
      // Chosen first, then the rest A–Z.
      const order = [...chosen.map((c) => all.find((x) => x.code === c)).filter(Boolean), ...all.filter((x) => !chosen.includes(x.code))];
      for (const c of order) {
        const on = chosen.includes(c.code);
        const b = api.makeTile({ name: c.name, glyph: c.flag, note: on ? '✓ chosen' : 'tap to add' }, 'cat country' + (on ? ' chosen' : ''));
        b.querySelector('.icon').classList.add('flag');
        b.dataset.code = c.code;
        b.addEventListener('click', () => {
          if (on) chosen = chosen.filter((x) => x !== c.code);
          else if (chosen.length >= MAX) { api.toast(`Up to ${MAX} countries`); return; }
          else chosen = [...chosen, c.code];
          draw();
          const again = grid.querySelector(`[data-code="${c.code}"]`);
          if (again) api.focusEl(again);
        });
        grid.appendChild(b);
      }
    };
    const close = async (save, automatic) => {
      box.remove();
      if (save) {
        await set(automatic ? [] : chosen);
        const list = await get();
        const flags = list.map((c) => (all.find((x) => x.code === c) || { flag: c }).flag).join(' ');
        api.toast(automatic || !chosen.length ? `Automatic: where you are ${flags}` : `Your countries: ${flags}`);
        if (onDone) onDone(list);
      }
    };
    box.onclose = () => close(false);
    box.querySelector('[data-act="done"]').addEventListener('click', () => close(true));
    box.querySelector('[data-act="cancel"]').addEventListener('click', () => close(false));
    box.querySelector('[data-act="auto"]').addEventListener('click', () => close(true, true));
    draw();
    document.body.appendChild(box);
    api.focusEl(box.querySelector('[data-act="done"]'));
  }

  window.DVCountries = { get, set, guess, where, isAuto, openPicker, loadConfig, MAX };
})();
