// Playlists tab: your own IPTV subscription (Xtream Codes login or M3U link).
// Playlists ▸ a playlist ▸ a category ▸ watch. Channels and movies play in player.html.
window.DVTabs = window.DVTabs || [];
(() => {
  const P = () => window.DVPlaylists;
  let playlists = [];
  let view = { pl: null, sec: null, group: null }; // where you are
  const data = {};   // playlist id -> loaded data, 'loading', or { error }
  const shows = {};  // series id -> info, 'loading', or { error }
  const MAX_TILES = 400;

  const saveView = () => chrome.storage.local.set({ playlistsView: view }).catch(() => {});
  const current = () => playlists.find((p) => p.id === view.pl);
  const fmtNum = (n) => n.toLocaleString();

  function head(api, title, sub, buttons) {
    const h = document.createElement('div');
    h.className = 'country-head';
    h.innerHTML = '<span class="flag-big">📺</span><div><h3></h3><p></p></div>';
    h.querySelector('h3').textContent = title;
    h.querySelector('p').textContent = sub;
    for (const [label, fn, cls] of buttons) {
      const b = document.createElement('button');
      b.className = 'pill' + (cls ? ' ' + cls : '');
      b.textContent = label;
      b.addEventListener('click', fn);
      h.appendChild(b);
    }
    api.panel.appendChild(h);
    return h;
  }

  function open(api, pl, sec = null, group = null, show = null) {
    view = { pl, sec, group, show };
    saveView();
    api.render();
  }

  function load(api, pl, fresh) {
    if (!fresh && data[pl.id] && !data[pl.id].error) return;
    data[pl.id] = 'loading';
    P().load(pl.id, fresh).then((d) => { data[pl.id] = d; }, (e) => { data[pl.id] = { error: e.message || 'failed' }; })
      .then(() => { if (api.currentTabId === 'playlists' && view.pl === pl.id) api.render(); });
  }

  // ---------- screens ----------
  function renderList(api) {
    head(api, 'Your playlists',
      'Bring the IPTV subscription you already have: an Xtream Codes login or an M3U link. Logins stay on this Deck.',
      [['+ Add playlist', () => openForm(api), 'primary']]);
    if (!playlists.length) {
      const p = document.createElement('p');
      p.className = 'empty';
      p.innerHTML = 'No playlists yet. Press <b>+ Add playlist</b> and enter the details your provider gave you.';
      api.panel.appendChild(p);
    } else {
      const g = document.createElement('div');
      g.className = 'grid row';
      for (const pl of playlists) {
        const b = api.makeTile({ name: pl.name, glyph: '📺', note: pl.kind === 'm3u' ? 'M3U link' : 'Xtream · live TV & movies' }, 'cat');
        b.dataset.pl = pl.id;
        b.addEventListener('click', () => open(api, pl.id));
        g.appendChild(b);
      }
      api.section(`Playlists (${playlists.length})`, g);
    }
    const f = document.createElement('p');
    f.className = 'footnote';
    f.textContent = 'Only add playlists you are entitled to watch. Logins are kept on this Deck only: not in backups, '
      + 'not in Continue watching, and only ever sent to your provider.';
    api.panel.appendChild(f);
    api.restorePlace();
  }

  function renderPlaylist(api, pl) {
    const d = data[pl.id];
    const status = !d || d === 'loading' ? 'Loading your playlist…'
      : d.error ? `Couldn't load it: ${d.error}.`
        : [`${fmtNum(d.live.length)} live channels`, d.movies.length ? `${fmtNum(d.movies.length)} movies` : '',
          (d.series || []).length ? `${fmtNum(d.series.length)} series` : '',
          d.expires ? 'account until ' + new Date(d.expires).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' }) : '']
          .filter(Boolean).join(' · ');
    head(api, pl.name, status, [
      ['✎ Edit', () => openForm(api, pl)],
      ['↻ Refresh', () => { load(api, pl, true); api.render(); }],
      ['← Playlists', () => open(api, null)],
    ]);
    load(api, pl);
    if (!d || d === 'loading') {
      const sk = document.createElement('div');
      sk.className = 'grid row';
      for (let i = 0; i < 6; i++) sk.appendChild(Object.assign(document.createElement('div'), { className: 'tile skeleton' }));
      api.panel.appendChild(sk);
      return;
    }
    if (d.error) return;
    for (const [sec, items, glyph, title] of [['live', d.live, '📡', 'Live TV'], ['movies', d.movies, '🎬', 'Movies'], ['series', d.series || [], '🎞', 'Series']]) {
      if (!items.length) continue;
      const g = document.createElement('div');
      g.className = 'grid compact';
      for (const [group, list] of P().groups(items)) {
        const b = api.makeTile({ name: group, glyph, note: `${fmtNum(list.length)} ${sec === 'live' ? 'channels' : sec}` }, 'cat');
        b.addEventListener('click', () => open(api, pl.id, sec, group));
        g.appendChild(b);
      }
      api.section(`${title} · ${g.children.length} categories`, g);
    }
    api.restorePlace();
  }

  function renderGroup(api, pl) {
    const d = data[pl.id];
    if (!d || d === 'loading' || d.error) { load(api, pl); renderPlaylist(api, pl); return; }
    if (view.sec === 'series') { renderSeriesGroup(api, pl, d); return; }
    const items = (view.sec === 'movies' ? d.movies : d.live).filter((it) => it.group === view.group);
    head(api, `${pl.name} · ${view.group}`,
      `${fmtNum(items.length)} ${view.sec === 'movies' ? 'movies' : 'channels'} · A to watch · X to add to Multiview`,
      [[`← ${pl.name}`, () => open(api, pl.id)]]);
    const g = document.createElement('div');
    g.className = 'grid compact';
    const label = `${pl.name} · ${view.group}`;
    items.slice(0, MAX_TILES).forEach((it, i) => {
      const b = api.makeTile({ name: it.name, logo: it.logo, note: it.vod ? 'Movie' : view.group, url: window.WorldTV.channelLink(it, pl.name) },
        'cat channel');
      b.chData = { name: it.name, url: it.url, logo: it.logo || '', country: pl.name };
      b.addEventListener('click', async () => {
        await chrome.storage.session.set({ 'worldtv:list': { name: label, code: 'pl:' + pl.id, source: 'Playlist', channels: items } });
        api.openUrl(chrome.runtime.getURL('player.html') + '?i=' + i);
      });
      g.appendChild(b);
    });
    api.section(view.group, g);
    if (items.length > MAX_TILES) {
      const p = document.createElement('p');
      p.className = 'footnote';
      p.textContent = `Showing the first ${MAX_TILES} of ${fmtNum(items.length)}. Press View to search the rest.`;
      api.panel.appendChild(p);
    }
    api.restorePlace();
  }

  // ---------- series ----------
  function renderSeriesGroup(api, pl, d) {
    const items = (d.series || []).filter((it) => it.group === view.group);
    head(api, `${pl.name} · ${view.group}`, `${fmtNum(items.length)} series · A to see the episodes`,
      [[`← ${pl.name}`, () => open(api, pl.id)]]);
    const g = document.createElement('div');
    g.className = 'grid compact';
    items.slice(0, MAX_TILES).forEach((it) => {
      const b = api.makeTile({ name: it.name, logo: it.logo, note: 'Series' }, 'cat');
      b.dataset.series = it.seriesId;
      b.addEventListener('click', () => open(api, pl.id, 'series', view.group, it.seriesId));
      g.appendChild(b);
    });
    api.section(view.group, g);
    api.restorePlace();
  }

  function renderShow(api, pl) {
    const id = view.show;
    const d = data[pl.id];
    const meta = d && d.series ? d.series.find((s) => s.seriesId === id) : null;
    const info = shows[id];
    const title = (meta && meta.name) || (info && info.name) || 'Series';
    head(api, title, !info || info === 'loading' ? 'Loading episodes…' : info.error ? `Couldn't load the episodes: ${info.error}.`
      : `${info.seasons.length} season${info.seasons.length === 1 ? '' : 's'} · ${fmtNum(info.seasons.reduce((n, s) => n + s[1].length, 0))} episodes · A to watch`,
    [[`← ${view.group || pl.name}`, () => open(api, pl.id, 'series', view.group)]]);
    if (!info || info.error) {
      shows[id] = 'loading';
      P().seriesInfo(pl.id, id).then((v) => { shows[id] = v; }, (e) => { shows[id] = { error: e.message || 'failed' }; })
        .then(() => { if (api.currentTabId === 'playlists' && view.show === id) api.render(); });
    }
    if (!info || info === 'loading' || info.error) return;
    if (info.plot || (meta && meta.plot)) {
      const p = document.createElement('p');
      p.className = 'footnote';
      p.textContent = info.plot || meta.plot;
      api.panel.appendChild(p);
    }
    for (const [season, eps] of info.seasons) {
      const g = document.createElement('div');
      g.className = 'grid row';
      eps.forEach((ep, i) => {
        const b = api.makeTile({ name: ep.name, logo: ep.logo || (meta && meta.logo), note: `S${season} · E${ep.ep}`,
          url: window.WorldTV.channelLink({ ...ep, name: `${title} · ${ep.name}` }, pl.name) }, 'cat');
        b.addEventListener('click', async () => {
          await chrome.storage.session.set({ 'worldtv:list': { name: `${title} · Season ${season}`, code: 'pl:' + pl.id, source: 'Series', channels: eps } });
          api.openUrl(chrome.runtime.getURL('player.html') + '?i=' + i);
        });
        g.appendChild(b);
      });
      api.section(`Season ${season} (${eps.length})`, g);
    }
    api.restorePlace();
  }

  // ---------- add / edit ----------
  function openForm(api, pl) {
    let kind = pl ? pl.kind : 'xtream';
    let armed = false; // Delete needs a second press
    const box = document.createElement('div');
    box.className = 'overlay pl-form';
    box.setAttribute('data-deck-nav-scope', '');
    box.innerHTML = `<form class="card" autocomplete="off">
      <h2>${pl ? 'Edit playlist' : 'Add playlist'}</h2>
      <div class="row"><button type="button" class="pill" data-kind="xtream">Xtream login</button>
        <button type="button" class="pill" data-kind="m3u">M3U link</button></div>
      <label>Name<input name="name" type="text" maxlength="40" placeholder="e.g. My IPTV"></label>
      <label data-for="xtream">Server address<input name="server" type="text" inputmode="url" spellcheck="false" placeholder="e.g. http://example.com:8080"></label>
      <label data-for="xtream">Username<input name="user" type="text" spellcheck="false" autocapitalize="off"></label>
      <label data-for="xtream">Password<input name="pass" type="password" spellcheck="false"></label>
      <label data-for="m3u">Playlist link<input name="url" type="text" inputmode="url" spellcheck="false" placeholder="https://… .m3u"></label>
      <p class="pl-error" role="alert"></p>
      <div class="row"><button type="submit" class="pill primary">Save</button>
        <button type="button" class="pill" data-act="cancel">Cancel</button>
        ${pl ? '<button type="button" class="pill danger" data-act="delete">Delete</button>' : ''}</div>
    </form>`;
    const form = box.querySelector('form');
    const f = (n) => form.elements[n];
    const err = box.querySelector('.pl-error');
    if (pl) {
      f('name').value = pl.name;
      if (pl.kind === 'm3u') f('url').value = pl.url; else { f('server').value = pl.server; f('user').value = pl.user; f('pass').value = pl.pass; }
    }
    const drawKind = () => {
      box.querySelectorAll('[data-kind]').forEach((b) => b.classList.toggle('on', b.dataset.kind === kind));
      box.querySelectorAll('[data-for]').forEach((l) => { l.hidden = l.dataset.for !== kind; });
    };
    box.querySelectorAll('[data-kind]').forEach((b) => b.addEventListener('click', () => { kind = b.dataset.kind; drawKind(); }));
    drawKind();

    const close = (focusSel) => {
      box.remove();
      api.render();
      if (focusSel) { const el = api.panel.querySelector(focusSel); if (el) api.focusEl(el); }
    };
    box.onclose = () => close();
    box.querySelector('[data-act="cancel"]').addEventListener('click', () => close());
    const del = box.querySelector('[data-act="delete"]');
    if (del) del.addEventListener('click', async () => {
      if (!armed) { armed = true; del.textContent = 'Press again to delete'; return; }
      await P().remove(pl.id);
      delete data[pl.id];
      playlists = await P().list();
      view = { pl: null, sec: null, group: null };
      saveView();
      api.toast(`Deleted ${pl.name}`);
      close();
    });

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      err.textContent = '';
      const name = f('name').value.trim();
      let next;
      // A provider's "get.php?username=…&password=…" M3U link is really an Xtream login:
      // use the login, which also brings the movies.
      const asLink = P().parseServer(kind === 'm3u' ? f('url').value : f('server').value);
      if (kind === 'm3u' && !(asLink && asLink.user && asLink.pass && /get\.php/i.test(f('url').value))) {
        const url = f('url').value.trim();
        if (!/^https?:\/\/\S+/i.test(url)) { err.textContent = 'Enter the full playlist link, starting with http:// or https://'; return; }
        next = { id: pl && pl.id, kind: 'm3u', name: name || 'My playlist', url };
      } else {
        if (!asLink) { err.textContent = 'Enter the server address, e.g. http://example.com:8080'; return; }
        const user = asLink.user || f('user').value.trim();
        const pass = asLink.pass || f('pass').value;
        if (!user || !pass) { err.textContent = 'Enter the username and password from your provider'; return; }
        next = { id: pl && pl.id, kind: 'xtream', name: name || 'My playlist', server: asLink.server, user, pass };
      }
      next.id = next.id || Math.random().toString(36).slice(2, 10);
      const save = form.querySelector('[type="submit"]');
      save.textContent = 'Checking…';
      save.disabled = true;
      try {
        const d = await P().load(next, true);
        await P().save(next);
        data[next.id] = d;
        playlists = await P().list();
        api.toast(`${next.name}: ${fmtNum(d.live.length)} channels${d.movies.length ? `, ${fmtNum(d.movies.length)} movies` : ''}`);
        view = { pl: next.id, sec: null, group: null };
        saveView();
        close();
      } catch (ex) {
        err.textContent = `Couldn't open that playlist: ${ex.message || 'no answer'}. Check the details and the connection.`;
        save.textContent = 'Save';
        save.disabled = false;
        api.focusEl(save);
      }
    });
    document.body.appendChild(box);
    api.focusEl(pl ? f('name') : f(kind === 'm3u' ? 'url' : 'server'));
  }

  window.DVTabs.push({
    id: 'playlists',
    title: '📺 Playlists',
    label: 'Playlists',
    async init() {
      playlists = await P().list();
      const s = await chrome.storage.local.get({ playlistsView: null });
      if (s.playlistsView && playlists.some((p) => p.id === s.playlistsView.pl)) view = s.playlistsView;
    },
    render(api) {
      const pl = current();
      if (!pl) { view = { pl: null, sec: null, group: null }; renderList(api); } else if (view.show) renderShow(api, pl); else if (view.group) renderGroup(api, pl); else renderPlaylist(api, pl);
    },
    onBack(api) {
      if (view.show) open(api, view.pl, 'series', view.group);
      else if (view.group) open(api, view.pl);
      else if (view.pl) open(api, null);
    },
    hints() {
      return view.group ? ['<b>A</b> watch', '<b>X</b> multiview', '<b>Y</b> options', '<b>B</b> categories', '<b>LT / RT</b> page']
        : view.pl ? ['<b>A</b> open', '<b>B</b> playlists', '<b>LT / RT</b> page', '<b>LB / RB</b> tabs']
          : ['<b>A</b> open', '<b>LB / RB</b> tabs', '<b>View</b> search'];
    },
    // Search finds channels and movies in playlists you've opened since the app started.
    searchItems() {
      const out = [];
      for (const pl of playlists) {
        const d = data[pl.id];
        if (!d || !d.live) continue;
        for (const it of [...d.live, ...d.movies].slice(0, 5000)) {
          out.push({ name: it.name, logo: it.logo, note: `${pl.name} · ${it.vod ? 'Movie' : it.group}`, url: window.WorldTV.channelLink(it, pl.name) });
        }
      }
      return out;
    },
  });
})();
