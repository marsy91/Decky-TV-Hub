// "Your countries": chosen in Settings (or guessed from the Deck's time zone and
// language). World TV favourites, the Local TV tab, Home headlines and the weather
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

  let config = null;
  async function loadConfig() {
    if (!config) config = await fetch(chrome.runtime.getURL('config.json')).then((r) => r.json()).catch(() => ({}));
    return config;
  }

  async function get() {
    const { myCountries } = await chrome.storage.local.get({ myCountries: null });
    if (Array.isArray(myCountries) && myCountries.length) return myCountries;
    const cfg = await loadConfig();
    return Array.isArray(cfg.defaultCountries) && cfg.defaultCountries.length ? cfg.defaultCountries : guess();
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
        <button type="button" class="pill" data-act="guess">Use my time zone</button>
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
    const close = async (save) => {
      box.remove();
      if (save) {
        const list = await set(chosen.length ? chosen : guess());
        api.toast('Your countries: ' + list.map((c) => (all.find((x) => x.code === c) || { flag: c }).flag).join(' '));
        if (onDone) onDone(list);
      }
    };
    box.onclose = () => close(false);
    box.querySelector('[data-act="done"]').addEventListener('click', () => close(true));
    box.querySelector('[data-act="cancel"]').addEventListener('click', () => close(false));
    box.querySelector('[data-act="guess"]').addEventListener('click', () => { chosen = guess(); draw(); });
    draw();
    document.body.appendChild(box);
    api.focusEl(box.querySelector('[data-act="done"]'));
  }

  window.DVCountries = { get, set, guess, openPicker, loadConfig, MAX };
})();
