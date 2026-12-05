// Player for live TV and movies: a list of channels (?i=index, list kept in
// chrome.storage.session), one saved channel (?u=stream&n=name&l=logo&c=country),
// or one item from your own playlist (?pl=id&k=key).
//
// Live TV: LB/RB or D-pad up/down change channel (offline ones are skipped while
// you surf), ◀ goes back to the last channel, X opens the channel guide (Y in the
// guide adds a favourite). Movies: ◀/▶ skip, and they resume where you stopped.
(() => {
  const $ = (id) => document.getElementById(id);
  const video = $('video');
  const osd = $('osd');
  const status = $('status');
  const guide = $('guide');
  const params = new URLSearchParams(location.search);
  const TIMEOUT = 15000;     // ms before calling a channel offline
  const SURF_TIMEOUT = 8000; // shorter while channel-surfing
  const MAX_SKIPS = 12;      // offline channels skipped in a row before stopping

  let list = [];
  let index = 0;
  let prevIndex = -1;      // for "last channel"
  let dir = 0;             // +1 / -1 while surfing, so offline channels are skipped that way
  let skips = 0;
  let countryName = '';
  let source = 'World TV'; // label for Continue watching
  let listCode = '';       // country code or 'pl:<id>': favourites and "last channel" use it
  let tvCode = '';         // set when playing from the TV tab: remember the channel number
  let dead = {};           // stream url -> time it was found offline
  let favs = [];           // "code|name"
  let hls = null;
  let watchdog = 0;
  let osdTimer = 0;
  let token = 0; // bumps on every channel change, so stale callbacks are ignored

  function showStatus(text, bad) {
    status.textContent = text;
    status.className = 'status' + (bad ? ' bad' : '');
    status.hidden = !text;
  }
  function showOsd(ms = 4000) {
    osd.classList.remove('hide');
    clearTimeout(osdTimer);
    if (ms) osdTimer = setTimeout(() => osd.classList.add('hide'), ms);
  }

  async function markDead(url, isDead) {
    if (isDead) dead[url] = Date.now(); else delete dead[url];
    const { worldtvDead } = await chrome.storage.local.get({ worldtvDead: {} });
    if (isDead) worldtvDead[url] = Date.now(); else delete worldtvDead[url];
    // Forget old marks after a day: channels come back.
    for (const [u, t] of Object.entries(worldtvDead)) if (Date.now() - t > 864e5) delete worldtvDead[u];
    await chrome.storage.local.set({ worldtvDead });
  }

  function remember(ch) {
    chrome.runtime.sendMessage({
      type: 'deck-history',
      url: window.WorldTV.channelLink(ch, countryName),
      title: ch.name,
      note: (countryName ? countryName + ' · ' : '') + (ch.vod ? (ch.series ? 'Series' : 'Movie') : source),
      logo: ch.logo || '',
    }).catch(() => {});
  }

  function stop() {
    clearTimeout(watchdog);
    if (hls) { hls.destroy(); hls = null; }
    video.removeAttribute('src');
    video.load();
  }

  // ---------- movies: resume where you stopped ----------
  const spotKey = (ch) => (ch.pl && ch.key ? ch.pl + '|' + ch.key : ch.url);
  let spotTimer = 0;
  async function saveSpot() {
    // Read everything now: the player may move on while storage is busy.
    const ch = list[index];
    const t = video.currentTime, d = video.duration;
    if (!ch || !ch.vod || !isFinite(d) || t < 5) return;
    const k = spotKey(ch);
    const { vodSpots } = await chrome.storage.local.get({ vodSpots: {} });
    if (t > d * 0.95) delete vodSpots[k]; // finished
    else vodSpots[k] = { t: Math.floor(t), d: Math.floor(d), at: Date.now() };
    const keep = Object.entries(vodSpots).sort((a, b) => b[1].at - a[1].at).slice(0, 300); // most recent 300
    await chrome.storage.local.set({ vodSpots: Object.fromEntries(keep) });
  }
  async function resumeSpot(ch, my) {
    const { vodSpots } = await chrome.storage.local.get({ vodSpots: {} });
    const s = vodSpots[spotKey(ch)];
    if (my !== token || !s || s.t < 30 || !isFinite(video.duration) || s.t > video.duration - 30) return;
    video.currentTime = s.t;
    showStatus(`Resumed at ${fmt(s.t)} · ◀ to go back`);
    setTimeout(() => { if (my === token) showStatus(''); }, 2500);
  }

  // ---------- now / next (Xtream playlists) ----------
  async function showEpg(ch, my) {
    const box = $('ch-epg');
    box.hidden = true;
    if (ch.vod || !ch.pl || !/^l\d+/.test(ch.key || '') || !window.DVPlaylists.epg) return;
    const items = await window.DVPlaylists.epg(ch.pl, ch.key.slice(1)).catch(() => []);
    if (my !== token || !items.length) return;
    const hm = (t) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    box.innerHTML = '';
    items.slice(0, 2).forEach((it, i) => {
      const line = document.createElement('div');
      line.innerHTML = `<b>${i ? 'Next' : 'Now'}</b>`;
      line.append(`${hm(it.start)}–${hm(it.end)}  ${it.title}`);
      box.appendChild(line);
    });
    box.hidden = false;
  }

  function play(i, how = 0) {
    if (!list.length) return;
    saveSpot(); // the movie we're leaving
    const next = (i + list.length) % list.length;
    if (how !== 'skip') { skips = 0; if (next !== index) prevIndex = index; }
    dir = how === 'skip' ? dir : how;
    index = next;
    const ch = list[index];
    const my = ++token;
    stop();
    $('ch-name').textContent = (ch.num ? ch.num + '  ' : '') + ch.name;
    if (tvCode && ch.num) chrome.storage.local.set({ tvLast: { code: tvCode, num: ch.num } }).catch(() => {});
    $('ch-meta').textContent = [countryName, ch.group, ch.quality, ...(ch.tags || []), list.length > 1 ? `${index + 1} / ${list.length}` : ''].filter(Boolean).join(' · ');
    $('ch-logo').src = ch.logo || '';
    document.title = `${ch.name} · Decky TV Hub`;
    document.body.classList.toggle('vod', !!ch.vod);
    $('live').textContent = ch.vod ? '' : 'LIVE';
    showOsd(0);
    showStatus(ch.vod ? 'Loading…' : 'Tuning in…');
    if (params.get('i') !== null) history.replaceState(null, '', '?i=' + index);
    if (!guide.hidden) drawGuide();
    showEpg(ch, my);

    // While surfing, jump straight past channels already known to be offline.
    if (dir && list.length > 1 && dead[ch.url] && Date.now() - dead[ch.url] < 864e5 && skips < MAX_SKIPS) {
      skips++;
      play(index + dir, 'skip');
      return;
    }

    const offline = () => {
      if (my !== token) return;
      stop();
      markDead(ch.url, true);
      if (ch.vod) { showStatus("Couldn't play this one (offline, or a format the Deck's browser can't play)", true); showOsd(0); return; }
      if (dir && list.length > 1 && skips < MAX_SKIPS) {
        skips++;
        showStatus(`${ch.num ? ch.num + ' · ' : ''}${ch.name} is offline · next channel…`, true);
        setTimeout(() => { if (my === token) play(index + dir, 'skip'); }, 1200);
        return;
      }
      showStatus(list.length > 1 ? 'Channel offline · RB for the next channel' : 'Channel offline right now', true);
      showOsd(0);
    };
    watchdog = setTimeout(offline, dir ? SURF_TIMEOUT : TIMEOUT);
    video.onplaying = () => {
      if (my !== token) return;
      clearTimeout(watchdog);
      skips = 0;
      showStatus('');
      showOsd(3500);
      if (dead[ch.url]) markDead(ch.url, false);
      remember(ch);
    };
    video.onloadedmetadata = () => { if (ch.vod) resumeSpot(ch, my); };

    const isHls = /\.m3u8(\?|$)/i.test(ch.url) || !/\.(mp4|webm|mkv|mp3|aac|avi|mov)(\?|$)/i.test(ch.url);
    if (isHls && window.Hls && window.Hls.isSupported()) {
      hls = new window.Hls({ enableWorker: true, lowLatencyMode: false, manifestLoadingMaxRetry: 2, levelLoadingMaxRetry: 2 });
      let recovered = false;
      hls.on(window.Hls.Events.ERROR, (_, data) => {
        if (!data.fatal || my !== token) return;
        if (data.type === window.Hls.ErrorTypes.MEDIA_ERROR && !recovered) { recovered = true; hls.recoverMediaError(); return; }
        offline();
      });
      hls.on(window.Hls.Events.MANIFEST_PARSED, () => video.play().catch(() => {}));
      hls.loadSource(ch.url);
      hls.attachMedia(video);
    } else {
      video.src = ch.url;
      video.onerror = offline;
      video.play().catch(() => {});
    }
  }

  // Wait for the movie position to be saved (at most a moment) before leaving.
  const back = async () => {
    await Promise.race([saveSpot(), new Promise((r) => setTimeout(r, 400))]);
    location.href = chrome.runtime.getURL('launcher.html');
  };

  // Movies: D-pad left/right skips back 10 s / forward 30 s; the OSD shows the time.
  const fmt = (t) => {
    if (!isFinite(t)) return '';
    t = Math.floor(t);
    const h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60, sec = String(t % 60).padStart(2, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
  };
  const isVod = () => !!(list[index] && list[index].vod);
  function seek(by) {
    if (!isVod() || !isFinite(video.duration)) return;
    video.currentTime = Math.max(0, Math.min(video.duration - 1, video.currentTime + by));
    showOsd();
  }
  video.addEventListener('timeupdate', () => {
    if (!isVod()) return;
    $('live').textContent = `${fmt(video.currentTime)} / ${fmt(video.duration)}`;
    const now = Date.now();
    if (now - spotTimer > 10000) { spotTimer = now; saveSpot(); }
  });
  video.addEventListener('pause', () => saveSpot());
  video.addEventListener('seeked', () => saveSpot());
  video.addEventListener('ended', () => saveSpot());
  window.addEventListener('pagehide', () => saveSpot());

  // Live: back to the channel you were on before ("last" button on a remote).
  function lastChannel() {
    if (isVod()) { seek(-10); return; }
    if (prevIndex < 0 || prevIndex >= list.length) { showStatus('No previous channel yet'); setTimeout(() => showStatus(''), 1500); return; }
    play(prevIndex);
  }

  // ---------- channel guide (X) ----------
  let sel = 0;
  const favKey = (ch) => `${listCode}|${ch.name}`;
  function drawGuide() {
    const ol = $('guide-list');
    ol.textContent = '';
    list.forEach((ch, i) => {
      const li = document.createElement('li');
      li.className = (i === sel ? 'sel ' : '') + (i === index ? 'now ' : '') + (dead[ch.url] ? 'dead' : '');
      li.innerHTML = '<span class="n"></span><img alt=""><span class="nm"></span><span class="tag"></span>';
      li.querySelector('.n').textContent = ch.num || i + 1;
      const img = li.querySelector('img');
      if (ch.logo) { img.src = ch.logo; img.referrerPolicy = 'no-referrer'; } else img.style.visibility = 'hidden';
      li.querySelector('.nm').textContent = (favs.includes(favKey(ch)) ? '★ ' : '') + ch.name;
      li.querySelector('.tag').textContent = dead[ch.url] ? 'OFFLINE' : (ch.group || '');
      li.addEventListener('click', () => { sel = i; closeGuide(); play(i); });
      ol.appendChild(li);
    });
    const cur = ol.children[sel];
    if (cur) cur.scrollIntoView({ block: 'center' });
  }
  function openGuide() {
    if (isVod() || list.length < 2) return;
    sel = index;
    $('guide-title').textContent = countryName || 'Channels';
    guide.hidden = false;
    drawGuide();
  }
  function closeGuide() { guide.hidden = true; }
  function moveSel(by) {
    sel = Math.max(0, Math.min(list.length - 1, sel + by));
    const ol = $('guide-list');
    ol.querySelectorAll('li.sel').forEach((li) => li.classList.remove('sel'));
    const cur = ol.children[sel];
    if (cur) { cur.classList.add('sel'); cur.scrollIntoView({ block: 'nearest' }); }
  }
  async function toggleFav() {
    const ch = list[sel];
    if (!ch || !listCode) return;
    const k = favKey(ch);
    favs = favs.includes(k) ? favs.filter((f) => f !== k) : [...favs, k];
    await chrome.storage.local.set({ tvFavs: favs });
    drawGuide();
  }

  // Controller: A play/pause, B back, X guide, Y info, LB/RB and D-pad up/down channel,
  // ◀ last channel (movies: ◀/▶ skip). LT/RT volume and hold-View record come from nav.js.
  const inGuide = () => !guide.hidden;
  window.deckNavOverrides = {
    0: () => { if (inGuide()) { const i = sel; closeGuide(); play(i); } else { if (video.paused) video.play().catch(() => {}); else video.pause(); showOsd(); } return true; },
    1: () => { if (inGuide()) closeGuide(); else back(); return true; },
    2: () => { if (inGuide()) closeGuide(); else openGuide(); return true; },
    3: () => { if (inGuide()) toggleFav(); else if (osd.classList.contains('hide')) showOsd(0); else osd.classList.add('hide'); return true; },
    4: () => { if (inGuide()) moveSel(-10); else play(index - 1, -1); return true; },
    5: () => { if (inGuide()) moveSel(10); else play(index + 1, 1); return true; },
    9: () => { back(); return true; },
    11: () => true,
    12: () => { if (inGuide()) moveSel(-1); else play(index - 1, -1); return true; },
    13: () => { if (inGuide()) moveSel(1); else play(index + 1, 1); return true; },
    14: () => { if (!inGuide()) lastChannel(); return true; },
    15: () => { if (!inGuide()) seek(30); return true; },
  };
  document.addEventListener('keydown', (e) => {
    const map = { ArrowUp: 12, PageUp: 4, ArrowDown: 13, PageDown: 5, ArrowLeft: 14, ArrowRight: 15, ' ': 0, Enter: 0, x: 2, y: 3, Escape: 1, Backspace: 1 };
    const b = map[e.key];
    if (b === undefined) return;
    if (b === 0 && e.key === ' ' && inGuide()) return;
    e.preventDefault();
    window.deckNavOverrides[b]();
  });
  document.addEventListener('mousemove', () => showOsd());

  (async () => {
    const s = await chrome.storage.local.get({ worldtvDead: {}, tvFavs: [] });
    dead = s.worldtvDead || {};
    favs = Array.isArray(s.tvFavs) ? s.tvFavs : [];
    if (params.get('pl')) {
      // From Continue watching: one item from your own playlist, looked up on this Deck.
      const it = await window.DVPlaylists.resolve(params.get('pl'), params.get('k')).catch(() => null);
      if (!it || !it.url) { showStatus("That playlist isn't on this Deck any more · B to go back", true); return; }
      list = [{ name: params.get('n') || it.name || 'Channel', logo: params.get('l') || it.logo || '', group: '', tags: [], ...it }];
      countryName = params.get('c') || '';
      source = 'Playlist';
    } else if (params.get('u')) {
      list = [{ name: params.get('n') || 'Channel', url: params.get('u'), logo: params.get('l') || '', group: '', tags: [] }];
      countryName = params.get('c') || '';
    } else {
      const saved = (await chrome.storage.session.get('worldtv:list'))['worldtv:list'];
      if (!saved || !saved.channels || !saved.channels.length) { showStatus('No channel selected · B to go back', true); return; }
      list = saved.channels;
      countryName = saved.name || '';
      listCode = saved.code || '';
      if (saved.source) source = saved.source;
      if (saved.tv) tvCode = saved.code || '';
      index = Math.max(0, Number(params.get('i')) || 0);
    }
    play(index);
  })();
})();
