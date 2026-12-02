// World TV player: plays one channel from a country list (?i=index, list kept in
// chrome.storage.session) or a single saved channel (?u=stream&n=name&l=logo&c=country).
(() => {
  const $ = (id) => document.getElementById(id);
  const video = $('video');
  const osd = $('osd');
  const status = $('status');
  const params = new URLSearchParams(location.search);
  const TIMEOUT = 15000; // ms to wait before calling a channel offline

  let list = [];
  let index = 0;
  let countryName = '';
  let source = 'World TV'; // label for Continue watching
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
      note: (countryName ? countryName + ' · ' : '') + (ch.vod ? 'Movie' : source),
      logo: ch.logo || '',
    }).catch(() => {});
  }

  function stop() {
    clearTimeout(watchdog);
    if (hls) { hls.destroy(); hls = null; }
    video.removeAttribute('src');
    video.load();
  }

  function play(i) {
    if (!list.length) return;
    index = (i + list.length) % list.length;
    const ch = list[index];
    const my = ++token;
    stop();
    $('ch-name').textContent = ch.name;
    $('ch-meta').textContent = [countryName, ch.group, ch.quality, ...(ch.tags || []), list.length > 1 ? `${index + 1} / ${list.length}` : ''].filter(Boolean).join(' · ');
    $('ch-logo').src = ch.logo || '';
    document.title = `${ch.name} · Decky TV Hub`;
    document.body.classList.toggle('vod', !!ch.vod);
    $('live').textContent = ch.vod ? '' : 'LIVE';
    showOsd(0);
    showStatus(ch.vod ? 'Loading…' : 'Tuning in…');
    if (params.get('i') !== null) history.replaceState(null, '', '?i=' + index);

    const offline = () => {
      if (my !== token) return;
      stop();
      markDead(ch.url, true);
      if (ch.vod) showStatus("Couldn't play this one (offline, or a format the Deck's browser can't play)", true);
      else showStatus(list.length > 1 ? 'Channel offline · RB for the next channel' : 'Channel offline right now', true);
      showOsd(0);
    };
    watchdog = setTimeout(offline, TIMEOUT);
    video.onplaying = () => {
      if (my !== token) return;
      clearTimeout(watchdog);
      showStatus('');
      showOsd(3500);
      markDead(ch.url, false);
      remember(ch);
    };

    const isHls = /\.m3u8(\?|$)/i.test(ch.url) || !/\.(mp4|webm|mkv|mp3|aac)(\?|$)/i.test(ch.url);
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

  const back = () => { location.href = chrome.runtime.getURL('launcher.html'); };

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
    if (isVod()) $('live').textContent = `${fmt(video.currentTime)} / ${fmt(video.duration)}`;
  });

  // Controller: LB/RB and D-pad up/down change channel, A play/pause, Y info,
  // B back to the channel list, Menu launcher. LT/RT volume and hold-View record come from nav.js.
  window.deckNavOverrides = {
    0: () => { if (video.paused) video.play().catch(() => {}); else video.pause(); showOsd(); return true; },
    1: () => { back(); return true; },
    2: () => true,
    3: () => { if (osd.classList.contains('hide')) showOsd(0); else osd.classList.add('hide'); return true; },
    4: () => { play(index - 1); return true; },
    5: () => { play(index + 1); return true; },
    9: () => { back(); return true; },
    11: () => true,
    12: () => { play(index - 1); return true; },
    13: () => { play(index + 1); return true; },
    14: () => { seek(-10); return true; },
    15: () => { seek(30); return true; },
  };
  document.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowUp' || e.key === 'PageUp') play(index - 1);
    else if (e.key === 'ArrowDown' || e.key === 'PageDown') play(index + 1);
    else if (e.key === ' ') window.deckNavOverrides[0]();
    else if (e.key === 'ArrowLeft') seek(-10);
    else if (e.key === 'ArrowRight') seek(30);
    else if (e.key === 'Escape' || e.key === 'Backspace') back();
  });
  document.addEventListener('mousemove', () => showOsd());

  (async () => {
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
      if (saved.source) source = saved.source;
      index = Math.max(0, Number(params.get('i')) || 0);
    }
    play(index);
  })();
})();
