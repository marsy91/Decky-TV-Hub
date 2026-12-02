// Multiview: up to 4 channels or websites at once. Sound follows the highlighted one.
//   stream boxes: World TV channels, played here with hls.js
//   web boxes:    any site (iPlayer, YouTube, news, your sites) in "video only" view (tile.js)
(() => {
  const grid = document.getElementById('grid');
  const menu = document.getElementById('mv-menu');
  const TIMEOUT = 20000;
  let channels = [];
  let cells = [];
  let focus = 0;
  let solo = false;
  let volume = 1;

  const isWeb = (ch) => (ch.kind || 'stream') === 'web';
  const say = (t, kind) => window.deckNav && window.deckNav.notice(t, kind || 'on');
  const buzz = (k) => window.deckNav && window.deckNav.buzz(k);

  // YouTube videos play cleanest in YouTube's own embedded player.
  function embedUrl(url) {
    try {
      const u = new URL(url);
      const id = u.hostname.endsWith('youtube.com') && u.pathname === '/watch' ? u.searchParams.get('v')
        : u.hostname === 'youtu.be' ? u.pathname.slice(1) : '';
      if (id) return `https://www.youtube.com/embed/${id}?autoplay=1&mute=1&playsinline=1`;
    } catch (_) {}
    return url;
  }

  function tellFrame(cell) {
    if (!cell.frame) return;
    try {
      cell.frame.contentWindow.postMessage({ deckVideo: 'tile-audio', muted: cell !== cells[focus], volume, videoOnly: true }, '*');
    } catch (_) {}
  }

  function layout() {
    grid.className = `mv-grid n${cells.length}${solo ? ' solo' : ''}`;
    cells.forEach((c, i) => {
      c.el.classList.toggle('focus', i === focus);
      if (c.video) { c.video.muted = i !== focus; c.video.volume = volume; }
      tellFrame(c);
    });
    document.getElementById('empty').hidden = cells.length > 0;
  }

  function startStream(cell) {
    const { ch, video, state } = cell;
    state.textContent = 'Tuning in…';
    state.className = 'state';
    state.hidden = false;
    const fail = () => {
      if (cell.dead) return;
      cell.dead = true;
      if (cell.hls) { cell.hls.destroy(); cell.hls = null; }
      state.textContent = 'Channel offline · X to remove';
      state.className = 'state bad';
      state.hidden = false;
    };
    cell.timer = setTimeout(fail, TIMEOUT);
    video.onplaying = () => { clearTimeout(cell.timer); state.hidden = true; };
    if (window.Hls && window.Hls.isSupported() && !/\.(mp4|webm)(\?|$)/i.test(ch.url)) {
      // Small boxes don't need full HD: hls.js picks a quality that fits the box.
      cell.hls = new window.Hls({ capLevelToPlayerSize: true, maxBufferLength: 20, manifestLoadingMaxRetry: 2, levelLoadingMaxRetry: 2 });
      cell.hls.on(window.Hls.Events.ERROR, (_, d) => { if (d.fatal) fail(); });
      cell.hls.on(window.Hls.Events.MANIFEST_PARSED, () => video.play().catch(() => {}));
      cell.hls.loadSource(ch.url);
      cell.hls.attachMedia(video);
    } else {
      video.src = ch.url;
      video.onerror = fail;
      video.play().catch(() => {});
    }
  }

  function startWeb(cell) {
    const { state } = cell;
    state.textContent = 'Loading site…';
    state.className = 'state';
    state.hidden = false;
    cell.frame.addEventListener('load', () => { state.hidden = true; tellFrame(cell); });
    cell.frame.src = embedUrl(cell.ch.url);
  }

  function build() {
    grid.textContent = '';
    cells = channels.map((ch) => {
      const el = document.createElement('div');
      el.className = 'cell' + (isWeb(ch) ? ' web' : '');
      el.innerHTML = `${isWeb(ch)
        ? '<iframe allow="autoplay; fullscreen; encrypted-media; picture-in-picture" referrerpolicy="strict-origin-when-cross-origin"></iframe>'
        : '<video autoplay playsinline muted></video>'}
        <div class="label">${ch.logo ? '<img alt="" referrerpolicy="no-referrer">' : ''}<span class="name"></span><span class="sound">🔊</span></div>
        <div class="state"></div>`;
      el.querySelector('.name').textContent = `${ch.name}${ch.country ? ' · ' + ch.country : ''}`;
      if (ch.logo) el.querySelector('img').src = ch.logo;
      grid.appendChild(el);
      const cell = { ch, el, video: el.querySelector('video'), frame: el.querySelector('iframe'), state: el.querySelector('.state'), hls: null, timer: 0, dead: false };
      el.addEventListener('click', () => { focus = cells.indexOf(cell); layout(); });
      if (cell.frame) startWeb(cell); else startStream(cell);
      return cell;
    });
    focus = Math.min(focus, Math.max(cells.length - 1, 0));
    layout();
    const webs = channels.filter(isWeb).length;
    if (webs >= 3) say(`⚠ ${webs} WEBSITES AT ONCE CAN BE SLOW ON THE DECK`, 'off');
  }

  function moveFocus(dir) {
    if (solo || cells.length < 2) return;
    const cols = cells.length >= 2 ? 2 : 1;
    let r = Math.floor(focus / cols), c = focus % cols;
    if (dir === 'left') c--; if (dir === 'right') c++; if (dir === 'up') r--; if (dir === 'down') r++;
    const next = r * cols + c;
    if (c >= 0 && c < cols && next >= 0 && next < cells.length) { focus = next; layout(); buzz('tick'); }
  }

  async function removeFocused() {
    if (!cells.length) return;
    const cell = cells[focus];
    clearTimeout(cell.timer);
    if (cell.hls) cell.hls.destroy();
    channels = channels.filter((ch) => ch.url !== cell.ch.url);
    await chrome.storage.local.set({ multiview: channels });
    solo = false;
    build();
    buzz('select');
  }

  async function openFull() {
    const cell = cells[focus];
    if (!cell) return;
    if (isWeb(cell.ch)) {
      await chrome.runtime.sendMessage({ type: 'deck-approve' }).catch(() => {}); // your choice: don't bounce back
      location.href = cell.ch.url;
    } else {
      location.href = window.WorldTV ? window.WorldTV.channelLink(cell.ch, cell.ch.country)
        : chrome.runtime.getURL('player.html') + '?' + new URLSearchParams({ u: cell.ch.url, n: cell.ch.name, l: cell.ch.logo || '', c: cell.ch.country || '' });
    }
  }

  // ---------- Y: options for the highlighted box ----------
  let menuItems = [];
  let menuSel = 0;
  function drawMenu() {
    menu.querySelector('.items').innerHTML = menuItems.map((m, i) => `<div class="item${i === menuSel ? ' sel' : ''}">${m.label}</div>`).join('');
  }
  function openMenu() {
    const cell = cells[focus];
    if (!cell) return;
    menuItems = [
      { label: isWeb(cell.ch) ? '↗ Open this site full screen' : '↗ Open in the player', run: openFull },
      { label: solo ? '▦ Back to the grid' : '⛶ Fill the screen', run: () => { solo = !solo; layout(); } },
      { label: '✕ Remove from Multiview', run: removeFocused },
      { label: '← Close', run: () => {} },
    ];
    menuSel = 0;
    menu.querySelector('h3').textContent = cell.ch.name;
    drawMenu();
    menu.hidden = false;
    buzz('tab');
  }
  const menuOpen = () => !menu.hidden;
  function menuMove(d) { menuSel = (menuSel + d + menuItems.length) % menuItems.length; drawMenu(); buzz('tick'); }
  function menuPick() { const m = menuItems[menuSel]; menu.hidden = true; buzz('select'); m.run(); }

  const back = () => { location.href = chrome.runtime.getURL('launcher.html'); };
  const vol = (d) => {
    volume = Math.min(1, Math.max(0, volume + d));
    layout();
    say(`🔊 VOLUME ${Math.round(volume * 100)}%`);
  };

  // Recording (hold View in nav.js) records the highlighted box.
  if (window.deckRecorder) {
    const toggle = window.deckRecorder.toggle;
    window.deckRecorder.toggle = () => {
      const cell = cells[focus];
      if (cell && isWeb(cell.ch)) {
        // A website box: its frames are recorded by the background, like on a normal site.
        solo = true; layout();
        chrome.runtime.sendMessage({ type: 'deck-record' }).then((r) => {
          if (r && !r.ok && r.reason) say(r.reason === 'none' ? '⚠ NO VIDEO PLAYING TO RECORD' : '⚠ THIS VIDEO CAN\'T BE RECORDED', 'block');
        }).catch(() => {});
        return { ok: true };
      }
      if (window.deckRecorder.active()) return toggle(); // stopping
      // The recorder picks the biggest playing video: briefly go solo so that's this box.
      const wasSolo = solo; solo = true; layout();
      const r = toggle();
      if (!wasSolo) setTimeout(() => { solo = false; layout(); }, 0);
      return r;
    };
  }

  const dir = (d) => () => { if (menuOpen()) menuMove(d === 'up' || d === 'left' ? -1 : 1); else moveFocus(d); return true; };
  window.deckNavOverrides = {
    0: () => { if (menuOpen()) menuPick(); else if (cells.length) { solo = !solo; layout(); buzz('select'); } return true; }, // A
    1: () => { if (menuOpen()) { menu.hidden = true; buzz('tick'); } else back(); return true; },                              // B
    2: () => { if (!menuOpen()) removeFocused(); return true; },                                                              // X
    3: () => { if (menuOpen()) menu.hidden = true; else openMenu(); return true; },                                           // Y
    4: () => true, 5: () => true,
    6: () => { vol(-0.1); return true; },                                                                                      // LT
    7: () => { vol(0.1); return true; },                                                                                       // RT
    9: () => { back(); return true; },                                                                                         // Menu
    11: () => true,
    12: dir('up'), 13: dir('down'), 14: dir('left'), 15: dir('right'),
  };
  document.addEventListener('keydown', (e) => {
    const map = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };
    if (map[e.key]) window.deckNavOverrides[{ up: 12, down: 13, left: 14, right: 15 }[map[e.key]]]();
    else if (e.key === 'Enter' || e.key === ' ') window.deckNavOverrides[0]();
    else if (e.key === 'Delete' || e.key === 'x') window.deckNavOverrides[2]();
    else if (e.key === 'y' || e.key === 'o') window.deckNavOverrides[3]();
    else if (e.key === 'Escape' || e.key === 'Backspace') window.deckNavOverrides[1]();
  });
  // A box finished loading its page: tell it whether it has the sound.
  window.addEventListener('message', (e) => {
    if (!e.data || e.data.deckVideo !== 'tile-ready') return;
    const cell = cells.find((c) => c.frame && c.frame.contentWindow === e.source);
    if (cell) tellFrame(cell);
  });

  (async () => {
    const { multiview } = await chrome.storage.local.get({ multiview: [] });
    channels = (Array.isArray(multiview) ? multiview : []).slice(0, 4);
    // Let websites show inside the boxes (only in this tab, only while Multiview is open).
    if (channels.some(isWeb)) await chrome.runtime.sendMessage({ type: 'deck-mv-frames', on: true }).catch(() => {});
    build();
  })();
  window.addEventListener('pagehide', () => { chrome.runtime.sendMessage({ type: 'deck-mv-frames', on: false }).catch(() => {}); });
})();
