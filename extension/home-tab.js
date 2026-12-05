// Home tab: clock, weather (Open-Meteo, no account), quick launch, Continue watching
// and headlines from your countries.
window.DVTabs = window.DVTabs || [];
(() => {
  const hasChrome = typeof chrome !== 'undefined' && chrome.storage;
  // Capitals for the weather (any other city can be picked by name in Settings).
  const CITIES = {
    UK: { name: 'London', lat: 51.5072, lon: -0.1276 }, FR: { name: 'Paris', lat: 48.8566, lon: 2.3522 },
    SN: { name: 'Dakar', lat: 14.7167, lon: -17.4677 }, US: { name: 'New York', lat: 40.7128, lon: -74.006 },
    DE: { name: 'Berlin', lat: 52.52, lon: 13.405 }, ES: { name: 'Madrid', lat: 40.4168, lon: -3.7038 },
    IT: { name: 'Rome', lat: 41.9028, lon: 12.4964 }, IE: { name: 'Dublin', lat: 53.3498, lon: -6.2603 },
    NL: { name: 'Amsterdam', lat: 52.3676, lon: 4.9041 }, CA: { name: 'Toronto', lat: 43.6532, lon: -79.3832 },
    AU: { name: 'Sydney', lat: -33.8688, lon: 151.2093 }, IN: { name: 'New Delhi', lat: 28.6139, lon: 77.209 },
    NG: { name: 'Lagos', lat: 6.5244, lon: 3.3792 }, BR: { name: 'São Paulo', lat: -23.5505, lon: -46.6333 },
  };
  // News per country (the first source that answers is used).
  const FEEDS = {
    UK: { title: 'UK', sources: [['BBC News', 'https://feeds.bbci.co.uk/news/rss.xml']] },
    FR: { title: 'France', sources: [['France 24', 'https://www.france24.com/fr/rss'], ['franceinfo', 'https://www.francetvinfo.fr/titres.rss']] },
    SN: { title: 'Sénégal', sources: [['Dakaractu', 'https://www.dakaractu.com/xml/syndication.rss'], ['SeneNews', 'https://www.senenews.com/feed']] },
    US: { title: 'US', sources: [['NPR', 'https://feeds.npr.org/1001/rss.xml'], ['CBS News', 'https://www.cbsnews.com/latest/rss/main']] },
    DE: { title: 'Deutschland', sources: [['tagesschau', 'https://www.tagesschau.de/index~rss2.xml'], ['DW', 'https://rss.dw.com/rdf/rss-de-all']] },
    ES: { title: 'España', sources: [['El País', 'https://feeds.elpais.com/mrss-s/pages/ep/site/elpais.com/portada']] },
    IT: { title: 'Italia', sources: [['ANSA', 'https://www.ansa.it/sito/notizie/topnews/topnews_rss.xml']] },
    IE: { title: 'Ireland', sources: [['RTÉ', 'https://www.rte.ie/feeds/rss/?index=/news/']] },
    NL: { title: 'Nederland', sources: [['NOS', 'https://feeds.nos.nl/nosnieuwsalgemeen']] },
    CA: { title: 'Canada', sources: [['CBC', 'https://www.cbc.ca/webfeed/rss/rss-topstories']] },
    AU: { title: 'Australia', sources: [['ABC', 'https://www.abc.net.au/news/feed/51120/rss.xml']] },
    IN: { title: 'India', sources: [['The Hindu', 'https://www.thehindu.com/news/national/feeder/default.rss']] },
    NG: { title: 'Nigeria', sources: [['Premium Times', 'https://www.premiumtimesng.com/feed']] },
    BR: { title: 'Brasil', sources: [['g1', 'https://g1.globo.com/rss/g1/']] },
    WORLD: { title: 'World', sources: [['BBC World', 'https://feeds.bbci.co.uk/news/world/rss.xml'], ['Al Jazeera', 'https://www.aljazeera.com/xml/rss/all.xml']] },
  };
  async function myColumns() {
    const mine = window.DVCountries ? await window.DVCountries.get() : ['UK'];
    const cols = mine.filter((c) => FEEDS[c]).slice(0, 3).map((c) => FEEDS[c]);
    if (cols.length < 3) cols.push(FEEDS.WORLD);
    return cols;
  }
  // WMO weather codes -> icon + words
  const WMO = [
    [[0], '☀️', 'Clear'], [[1], '🌤️', 'Mostly clear'], [[2], '⛅', 'Partly cloudy'], [[3], '☁️', 'Cloudy'],
    [[45, 48], '🌫️', 'Fog'], [[51, 53, 55, 56, 57], '🌦️', 'Drizzle'], [[61, 63, 65, 66, 67, 80, 81, 82], '🌧️', 'Rain'],
    [[71, 73, 75, 77, 85, 86], '🌨️', 'Snow'], [[95, 96, 99], '⛈️', 'Thunderstorms'],
  ];
  const wmo = (code) => (WMO.find(([codes]) => codes.includes(code)) || [[], '🌡️', ''])
    .slice(1);

  // Where the Deck is: the approximate city of its internet connection (the Deck has no
  // GPS, and this Chromium has no Google location service). Re-checked each time the
  // app starts and every 3 hours, so it follows you when you travel.
  async function autoCity() {
    const w = window.DVCountries ? await window.DVCountries.where() : null;
    return w && w.city && isFinite(w.lat) && isFinite(w.lon) ? { name: w.city, lat: w.lat, lon: w.lon, auto: true } : null;
  }
  async function weatherCity(prefs) {
    if (prefs && prefs.city) return prefs.city;                         // picked in Settings
    if (!prefs || prefs.weatherAuto !== false) { const c = await autoCity(); if (c) return c; }
    return defaultCity();                                               // your country's capital
  }

  async function defaultCity() {
    const mine = window.DVCountries ? await window.DVCountries.get() : ['UK'];
    return CITIES[mine.find((c) => CITIES[c])] || CITIES.UK;
  }

  async function cached(key, maxAgeMs, load) {
    const store = hasChrome && chrome.storage.session;
    if (store) {
      const hit = (await store.get(key))[key];
      if (hit && Date.now() - hit.t < maxAgeMs) return hit.v;
    }
    const v = await load();
    if (store) await store.set({ [key]: { t: Date.now(), v } }).catch(() => {});
    return v;
  }

  async function weather(city) {
    return cached(`home:wx:${city.lat},${city.lon}`, 30 * 60e3, async () => {
      const q = new URLSearchParams({
        latitude: city.lat, longitude: city.lon, timezone: 'auto', forecast_days: '4',
        current: 'temperature_2m,weather_code,wind_speed_10m', daily: 'weather_code,temperature_2m_max,temperature_2m_min',
      });
      try {
        const r = await fetch('https://api.open-meteo.com/v1/forecast?' + q);
        if (!r.ok) throw new Error('weather ' + r.status);
        return await r.json();
      } catch (e) {
        return wttr(city); // second source if Open-Meteo is down or busy
      }
    });
  }

  // wttr.in (no account) in Open-Meteo's shape. Its codes are WWO's; map them to WMO.
  const WWO = { 113: 0, 116: 2, 119: 3, 122: 3, 143: 45, 248: 45, 260: 48, 176: 61, 263: 51, 266: 53, 281: 56, 284: 57,
    293: 61, 296: 61, 299: 63, 302: 63, 305: 65, 308: 65, 311: 66, 314: 67, 317: 66, 320: 67, 179: 71, 182: 66, 185: 56,
    227: 75, 230: 75, 323: 71, 326: 71, 329: 73, 332: 73, 335: 75, 338: 75, 350: 77, 353: 80, 356: 81, 359: 82, 362: 85,
    365: 86, 368: 85, 371: 86, 374: 77, 377: 77, 200: 95, 386: 95, 389: 95, 392: 96, 395: 99 };
  async function wttr(city) {
    const r = await fetch(`https://wttr.in/${city.lat},${city.lon}?format=j1`);
    if (!r.ok) throw new Error('weather ' + r.status);
    const d = await r.json();
    const cur = d.current_condition[0];
    const code = (c) => WWO[Number(c)] ?? 3;
    const days = d.weather || [];
    return {
      current: { temperature_2m: Number(cur.temp_C), weather_code: code(cur.weatherCode), wind_speed_10m: Number(cur.windspeedKmph) },
      daily: {
        time: days.map((x) => x.date),
        weather_code: days.map((x) => code(((x.hourly || [])[4] || (x.hourly || [])[0] || {}).weatherCode)),
        temperature_2m_max: days.map((x) => Number(x.maxtempC)),
        temperature_2m_min: days.map((x) => Number(x.mintempC)),
      },
    };
  }

  async function headlines(col) {
    for (const [name, url] of col.sources) {
      try {
        const items = await cached('home:rss:' + url, 15 * 60e3, async () => {
          const r = await fetch(url);
          if (!r.ok) throw new Error(String(r.status));
          const xml = new DOMParser().parseFromString(await r.text(), 'text/xml');
          return Array.from(xml.querySelectorAll('item')).slice(0, 6).map((it) => ({
            title: (it.querySelector('title') || {}).textContent || '',
            link: ((it.querySelector('link') || {}).textContent || '').trim(),
          })).filter((x) => x.title && /^https?:/.test(x.link));
        });
        if (items.length) return { name, items };
      } catch (_) { /* try the next source */ }
    }
    return { name: col.sources[0][0], items: [] };
  }

  function greeting() {
    const h = new Date().getHours();
    return h < 5 ? 'Good night' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
  }

  let gen = 0;
  async function render(api) {
    const mine = ++gen;
    const { prefs, multiview, phone } = hasChrome
      ? await chrome.storage.local.get({ prefs: {}, multiview: [], phone: { on: false } })
      : { prefs: {}, multiview: [], phone: {} };
    // Switched tab (or re-rendered) while loading: don't draw into the wrong place.
    if (mine !== gen || api.currentTabId !== 'home') return;
    api.panel.textContent = '';
    const city = await weatherCity(prefs);
    const feedCols = await myColumns();
    if (mine !== gen || api.currentTabId !== 'home') return;

    // Top: clock + weather
    const top = document.createElement('div');
    top.className = 'home-top';
    const now = new Date();
    top.innerHTML = `
      <div class="home-card hello">
        <div class="big-clock">${now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</div>
        <div class="hello-text">${greeting()} · ${now.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })}</div>
      </div>
      <div class="home-card wx" id="wx"><div class="wx-loading">Weather for ${city.name}…</div></div>`;
    api.panel.appendChild(top);

    // Quick launch
    const quick = document.createElement('div');
    quick.className = 'grid row';
    const q = (item, fn) => { const b = api.makeTile(item, 'cat quick'); b.addEventListener('click', fn); quick.appendChild(b); };
    const tvLast = hasChrome ? (await chrome.storage.local.get({ tvLast: null })).tvLast : null;
    if (mine !== gen || api.currentTabId !== 'home') return;
    q(tvLast && window.DVTV ? { name: `TV · ${tvLast.num}`, glyph: '📺', note: 'Back to your last channel' } : { name: 'TV', glyph: '📺', note: 'Numbered channels' },
      () => (tvLast && window.DVTV ? window.DVTV.resume(api) : api.goToTab('tv')));
    q({ name: `Multiview (${multiview.length})`, glyph: '▦', note: multiview.length ? 'Watch at once' : 'Add any tile with X' },
      () => (multiview.length ? api.openUrl(chrome.runtime.getURL('multiview.html')) : api.goToTab('world')));
    q({ name: 'Send to Deck', glyph: '📲', note: phone && phone.on ? 'On · scan to send' : 'Links from your phone' }, () => api.openPhone());
    q({ name: 'World TV', glyph: '🌍', note: '250 countries' }, () => api.goToTab('world'));
    q({ name: 'Search', glyph: '⌕', note: 'Everything' }, () => api.openSearch());
    api.sites.slice(0, 4).forEach((s) => {
      const b = api.makeTile(s, 'cat quick');
      b.addEventListener('click', () => api.openUrl(s.url));
      quick.appendChild(b);
    });
    api.section('Quick launch', quick);

    // Continue watching
    const hist = api.history.filter((h) => h && h.url).slice(0, 5);
    if (hist.length) {
      const g = document.createElement('div');
      g.className = 'grid row';
      hist.forEach((h) => {
        const b = api.makeTile({ name: h.title || api.hostOf(h.url), url: h.url, note: h.note || api.hostOf(h.url), logo: h.logo }, 'cat cont');
        b.addEventListener('click', () => api.openUrl(h.url));
        g.appendChild(b);
      });
      api.section('Continue watching', g);
    }

    // Headlines
    const news = document.createElement('div');
    news.className = 'home-news';
    api.section('Headlines', news);
    const cols = feedCols.map((col) => {
      const box = document.createElement('div');
      box.className = 'news-col';
      box.innerHTML = `<h3>${col.title}</h3><p class="news-src">Loading…</p>`;
      news.appendChild(box);
      return box;
    });

    // Fill in weather + news as they arrive (the page is already usable).
    weather(city).then((w) => {
      const el = document.getElementById('wx');
      if (!el) return;
      const [icon, words] = wmo(w.current.weather_code);
      const days = w.daily.time.slice(1, 4).map((d, i) => {
        const [di] = wmo(w.daily.weather_code[i + 1]);
        return `<div class="wx-day"><span>${new Date(d).toLocaleDateString([], { weekday: 'short' })}</span><span>${di}</span>
          <span>${Math.round(w.daily.temperature_2m_max[i + 1])}° / ${Math.round(w.daily.temperature_2m_min[i + 1])}°</span></div>`;
      }).join('');
      el.innerHTML = `<div class="wx-now"><span class="wx-icon">${icon}</span>
        <div><div class="wx-temp">${Math.round(w.current.temperature_2m)}°C</div>
        <div class="wx-words">${words} · ${city.name}${city.auto ? ' <span class="wx-pin" title="Where you are">📍</span>' : ''}</div>
        <div class="wx-sub">High ${Math.round(w.daily.temperature_2m_max[0])}° · Low ${Math.round(w.daily.temperature_2m_min[0])}° · Wind ${Math.round(w.current.wind_speed_10m)} km/h</div></div></div>
        <div class="wx-days">${days}</div>`;
    }).catch(() => {
      const el = document.getElementById('wx');
      if (el) el.innerHTML = `<div class="wx-loading">Weather unavailable (offline?) · ${city.name}</div>`;
    });
    feedCols.forEach((col, i) => headlines(col).then(({ name, items }) => {
      const box = cols[i];
      if (!box.isConnected) return;
      box.querySelector('.news-src').textContent = items.length ? name : `${name} · unavailable right now`;
      items.slice(0, 5).forEach((it) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'headline';
        b.textContent = it.title;
        b.dataset.url = it.link;
        b.dataset.name = it.title.slice(0, 40);
        b.addEventListener('click', () => api.openUrl(it.link));
        box.appendChild(b);
      });
    }));
  }

  window.DVTabs.push({
    id: 'home',
    title: '⌂ Home',
    label: 'Home',
    first: true,
    render(api) {
      render(api).then(async () => {
        // The weather can take a moment; don't grab the highlight if you've moved on.
        if (api.currentTabId !== 'home' || document.querySelector('.overlay:not([hidden])')) return;
        if (await api.restorePlace()) return;
        const t = api.panel.querySelector('.tile');
        if (t && !api.panel.contains(document.activeElement)) api.focusEl(t);
      });
    },
    hints: () => ['<b>A</b> open', '<b>X</b> multiview', '<b>Y</b> options', '<b>LB / RB</b> tabs'],
    CITIES,
    autoCity,
    async myCities() {
      const mine = window.DVCountries ? await window.DVCountries.get() : [];
      return mine.map((c) => CITIES[c]).filter(Boolean);
    },
  });
})();
