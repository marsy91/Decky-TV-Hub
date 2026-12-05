// Your own IPTV playlists: an Xtream Codes login (server, username, password) or an
// M3U link from a provider you already pay for. Logins stay on this Deck
// (chrome.storage.local): they are never sent anywhere except your provider's server,
// never put in backups, and history keeps a reference instead of the stream address.
(() => {
  const KEY = 'myPlaylists';
  const CACHE_MS = 2 * 3600e3;
  const memo = {}; // id -> { t, data } for this page

  const newId = () => Math.random().toString(36).slice(2, 10);

  // "host:8080", "http://host:8080/", or a provider's M3U link
  // ("http://host:8080/get.php?username=u&password=p&type=m3u_plus") -> parts.
  function parseServer(text) {
    let s = String(text || '').trim();
    if (!s) return null;
    if (!/^https?:\/\//i.test(s)) s = 'http://' + s;
    let u;
    try { u = new URL(s); } catch (_) { return null; }
    if (!u.hostname) return null;
    const user = u.searchParams.get('username') || '';
    const pass = u.searchParams.get('password') || '';
    return { server: u.origin, user, pass };
  }

  async function list() {
    const got = await chrome.storage.local.get({ [KEY]: [] });
    return Array.isArray(got[KEY]) ? got[KEY] : [];
  }
  async function save(pl) {
    const all = await list();
    const clean = pl.kind === 'm3u'
      ? { id: pl.id || newId(), kind: 'm3u', name: pl.name || 'My playlist', url: pl.url }
      : { id: pl.id || newId(), kind: 'xtream', name: pl.name || 'My playlist', server: pl.server, user: pl.user, pass: pl.pass };
    const i = all.findIndex((p) => p.id === clean.id);
    if (i >= 0) all[i] = clean; else all.push(clean);
    await chrome.storage.local.set({ [KEY]: all });
    delete memo[clean.id];
    return clean;
  }
  async function remove(id) {
    await chrome.storage.local.set({ [KEY]: (await list()).filter((p) => p.id !== id) });
    delete memo[id];
  }
  const get = async (id) => (await list()).find((p) => p.id === id) || null;

  // ---------- Xtream Codes ----------
  const api = (pl, action) => {
    const q = new URLSearchParams({ username: pl.user, password: pl.pass });
    if (action) q.set('action', action);
    return `${pl.server}/player_api.php?${q}`;
  };
  async function getJson(url) {
    const res = await fetch(url, { cache: 'no-store', credentials: 'omit' });
    if (!res.ok) throw new Error(res.status === 401 || res.status === 403 ? 'login refused' : 'server answered ' + res.status);
    try { return await res.json(); } catch (_) { throw new Error("that address isn't an Xtream server"); }
  }
  const liveUrl = (pl, id) => `${pl.server}/live/${encodeURIComponent(pl.user)}/${encodeURIComponent(pl.pass)}/${id}.m3u8`;
  const seriesUrl = (pl, id, ext) => `${pl.server}/series/${encodeURIComponent(pl.user)}/${encodeURIComponent(pl.pass)}/${id}.${ext || 'mp4'}`;
  const movieUrl = (pl, id, ext) => `${pl.server}/movie/${encodeURIComponent(pl.user)}/${encodeURIComponent(pl.pass)}/${id}.${ext || 'mp4'}`;

  async function loadXtream(pl) {
    const info = await getJson(api(pl));
    const ui = info && info.user_info;
    if (!ui || Number(ui.auth) !== 1) throw new Error('login refused (check the username and password)');
    if (ui.status && !/active/i.test(ui.status)) throw new Error('account ' + String(ui.status).toLowerCase());
    const [liveCats, live, vodCats, vod, serCats, ser] = await Promise.all([
      getJson(api(pl, 'get_live_categories')).catch(() => []),
      getJson(api(pl, 'get_live_streams')),
      getJson(api(pl, 'get_vod_categories')).catch(() => []),
      getJson(api(pl, 'get_vod_streams')).catch(() => []),
      getJson(api(pl, 'get_series_categories')).catch(() => []),
      getJson(api(pl, 'get_series')).catch(() => []),
    ]);
    const names = (cats) => Object.fromEntries((Array.isArray(cats) ? cats : []).map((c) => [String(c.category_id), c.category_name]));
    const lc = names(liveCats), vc = names(vodCats), sc = names(serCats);
    const arr = (x) => (Array.isArray(x) ? x : []);
    return {
      expires: Number(ui.exp_date) ? Number(ui.exp_date) * 1000 : 0,
      live: arr(live).map((s) => ({
        name: String(s.name || 'Channel').trim(), logo: s.stream_icon || '', group: lc[String(s.category_id)] || 'Other',
        key: 'l' + s.stream_id, num: Number(s.num) || undefined,
      })),
      movies: arr(vod).map((s) => ({
        name: String(s.name || 'Movie').trim(), logo: s.stream_icon || '', group: vc[String(s.category_id)] || 'Other',
        key: 'm' + s.stream_id + '.' + (s.container_extension || 'mp4'), vod: true,
      })),
      series: arr(ser).map((s) => ({
        name: String(s.name || 'Series').trim(), logo: s.cover || '', group: sc[String(s.category_id)] || 'Other',
        seriesId: String(s.series_id), plot: s.plot || '',
      })),
    };
  }

  // ---------- M3U link ----------
  async function loadM3U(pl) {
    const res = await fetch(pl.url, { cache: 'no-store', credentials: 'omit' });
    if (!res.ok) throw new Error('playlist answered ' + res.status);
    const text = await res.text();
    if (!/#EXTM3U|#EXTINF/i.test(text.slice(0, 4096))) throw new Error("that link isn't an M3U playlist");
    const all = window.WorldTV.parseM3U(text, { keepAll: true });
    const vod = (ch) => /\.(mp4|mkv|avi|mov|webm)(\?|$)/i.test(ch.url) || /\/(movie|series)\//.test(ch.url);
    // Keys by name (stable when the provider refreshes the list), numbered if a name repeats.
    const seen = {};
    const item = (c) => {
      const n = (seen[c.name] = (seen[c.name] || 0) + 1);
      return { name: c.name, logo: c.logo, group: c.group, key: 'n:' + c.name + (n > 1 ? '#' + n : ''), url: c.url, vod: vod(c) || undefined };
    };
    const items = all.map(item);
    return { expires: 0, live: items.filter((i) => !i.vod), movies: items.filter((i) => i.vod), series: [] };
  }

  // Stream address for a channel/movie key (never stored outside this device).
  function urlFor(pl, item) {
    if (item.url) return item.url;
    const k = item.key || '';
    if (k[0] === 'l') return liveUrl(pl, k.slice(1));
    if (k[0] === 'm') { const [id, ext] = k.slice(1).split('.'); return movieUrl(pl, id, ext); }
    if (k[0] === 's') { const [id, ext] = k.slice(1).split('.'); return seriesUrl(pl, id, ext); }
    return '';
  }

  // { expires, live: [...], movies: [...] } with each item's url filled in, and
  // `pl` / `key` kept so history can refer to it without the address.
  async function load(plOrId, fresh) {
    const pl = typeof plOrId === 'string' ? await get(plOrId) : plOrId;
    if (!pl) throw new Error('playlist not found');
    const hit = memo[pl.id];
    if (!fresh && hit && Date.now() - hit.t < CACHE_MS) return hit.data;
    const raw = pl.kind === 'm3u' ? await loadM3U(pl) : await loadXtream(pl);
    const fill = (it) => ({ ...it, pl: pl.id, url: urlFor(pl, it) });
    const data = { expires: raw.expires, live: raw.live.map(fill), movies: raw.movies.map(fill), series: (raw.series || []).map((it) => ({ ...it, pl: pl.id })) };
    memo[pl.id] = { t: Date.now(), data };
    return data;
  }

  // Player: turn a history reference back into a playable item.
  async function resolve(id, key) {
    const pl = await get(id);
    if (!pl) return null;
    if (pl.kind === 'xtream' && /^[lms]/.test(key)) return { url: urlFor(pl, { key }), vod: key[0] !== 'l', series: key[0] === 's' || undefined, pl: id, key };
    const data = await load(pl);
    return [...data.live, ...data.movies].find((it) => it.key === key) || null;
  }

  // One series: { seasons: [[season, [episode…]], …] }, each episode ready to play.
  async function seriesInfo(plId, seriesId) {
    const pl = await get(plId);
    if (!pl || pl.kind !== 'xtream') throw new Error('playlist not found');
    const q = new URLSearchParams({ username: pl.user, password: pl.pass, action: 'get_series_info', series_id: seriesId });
    const info = await getJson(`${pl.server}/player_api.php?${q}`);
    const eps = (info && info.episodes) || {};
    const seasons = Object.keys(eps).sort((a, b) => Number(a) - Number(b)).map((season) => [season,
      (Array.isArray(eps[season]) ? eps[season] : []).map((e) => {
        const key = 's' + e.id + '.' + (e.container_extension || 'mp4');
        const n = e.episode_num || '';
        const title = String(e.title || '').trim();
        return { name: title || `Episode ${n}`, ep: n, season, logo: (e.info && e.info.movie_image) || '', key, pl: pl.id,
          url: urlFor(pl, { key }), vod: true, series: true, group: `Season ${season}` };
      })]);
    return { name: (info.info && info.info.name) || '', plot: (info.info && info.info.plot) || '', seasons };
  }

  // Now / next for an Xtream live channel: [{ title, start, end }] (cached 10 min).
  const epgMemo = {};
  async function epg(plId, streamId) {
    const k = plId + '|' + streamId;
    if (epgMemo[k] && Date.now() - epgMemo[k].t < 600e3) return epgMemo[k].v;
    const pl = await get(plId);
    if (!pl || pl.kind !== 'xtream') return [];
    const q = new URLSearchParams({ username: pl.user, password: pl.pass, action: 'get_short_epg', stream_id: streamId, limit: '3' });
    const d = await getJson(`${pl.server}/player_api.php?${q}`);
    const b64 = (x) => { try { return new TextDecoder().decode(Uint8Array.from(atob(x || ''), (c) => c.charCodeAt(0))).trim(); } catch (_) { return String(x || ''); } };
    const now = Date.now();
    const v = ((d && d.epg_listings) || []).map((e) => ({
      title: b64(e.title), start: Number(e.start_timestamp) * 1000, end: Number(e.stop_timestamp) * 1000,
    })).filter((e) => e.title && e.end > now).sort((a, b) => a.start - b.start);
    epgMemo[k] = { t: now, v };
    return v;
  }

  // Groups in the provider's own order: [[group, items], ...].
  function groups(items) {
    const g = new Map();
    for (const it of items) { if (!g.has(it.group)) g.set(it.group, []); g.get(it.group).push(it); }
    return [...g.entries()];
  }

  window.DVPlaylists = { list, get, save, remove, load, resolve, parseServer, groups, urlFor, seriesInfo, epg };
})();
