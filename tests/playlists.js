// Playlists tab against a fake Xtream Codes server and an M3U link.
// Run: node tests/playlists.js   (needs ffmpeg for the test media, and Playwright)
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const assert = require('assert');
const { execFileSync } = require('child_process');
const { chromium } = require('playwright');

const EXT = path.resolve(__dirname, '..', 'extension');
const EXT_ID = (() => {
  const key = Buffer.from(JSON.parse(fs.readFileSync(path.join(EXT, 'manifest.json'), 'utf8')).key, 'base64');
  return require('crypto').createHash('sha256').update(key).digest('hex').slice(0, 32)
    .split('').map((c) => String.fromCharCode(97 + parseInt(c, 16))).join('');
})();

const MEDIA = fs.mkdtempSync(path.join(os.tmpdir(), 'dv-pl-'));
const ff = (args) => execFileSync('ffmpeg', ['-loglevel', 'error', '-y', ...args]);
ff(['-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=25', '-f', 'lavfi', '-i', 'sine=frequency=440', '-t', '20',
  '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-g', '25', '-c:a', 'aac',
  '-f', 'hls', '-hls_time', '2', '-hls_playlist_type', 'vod', path.join(MEDIA, 'index.m3u8')]);
ff(['-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=25', '-f', 'lavfi', '-i', 'sine=frequency=330', '-t', '90',
  '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', '+faststart', path.join(MEDIA, 'movie.mp4')]);

const USER = 'deckuser';
const PASS = 's3cretPW-9';
const HOST = 'iptv.test'; // mapped to 127.0.0.1: a plain-http, non-local server like real providers
const send = (res, type, body) => { res.setHeader('content-type', type); res.end(body); };
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/player_api.php') {
    if (u.searchParams.get('username') !== USER || u.searchParams.get('password') !== PASS) {
      return send(res, 'application/json', JSON.stringify({ user_info: { auth: 0 } }));
    }
    const a = u.searchParams.get('action');
    const out = !a ? { user_info: { auth: 1, status: 'Active', exp_date: String(Date.UTC(2027, 2, 12) / 1000) }, server_info: {} }
      : a === 'get_live_categories' ? [{ category_id: '1', category_name: 'News' }, { category_id: '2', category_name: 'Sport' }]
        : a === 'get_live_streams' ? [
          { num: 101, stream_id: 11, name: 'Test News', category_id: '1', stream_icon: '' },
          { num: 102, stream_id: 12, name: 'Test News 2', category_id: '1', stream_icon: '' },
          { num: 201, stream_id: 21, name: 'Test Sport', category_id: '2', stream_icon: '' }]
          : a === 'get_vod_categories' ? [{ category_id: '9', category_name: 'Films' }]
            : a === 'get_vod_streams' ? [{ stream_id: 7, name: 'Test Movie', category_id: '9', container_extension: 'mp4' }]
              : a === 'get_series_categories' ? [{ category_id: '30', category_name: 'Dramas' }]
                : a === 'get_series' ? [{ series_id: 40, name: 'Test Show', category_id: '30', cover: '', plot: 'A show for tests.' }]
                  : a === 'get_series_info' ? { info: { name: 'Test Show', plot: 'A show for tests.' }, episodes: { 1: [
                    { id: '501', episode_num: 1, title: 'Pilot', container_extension: 'mp4' },
                    { id: '502', episode_num: 2, title: 'Second', container_extension: 'mp4' }] } }
                    : a === 'get_short_epg' ? (() => {
                      const now = Math.floor(Date.now() / 1000);
                      const b64 = (t) => Buffer.from(t).toString('base64');
                      return { epg_listings: [
                        { title: b64('Morning Show'), start_timestamp: String(now - 600), stop_timestamp: String(now + 1800) },
                        { title: b64('Lunch News'), start_timestamp: String(now + 1800), stop_timestamp: String(now + 3600) }] };
                    })() : [];
    return send(res, 'application/json', JSON.stringify(out));
  }
  if (u.pathname === '/list.m3u') {
    return send(res, 'audio/x-mpegurl', `#EXTM3U\n#EXTINF:-1 group-title="Local",Link One\nhttp://${req.headers.host}/live/${USER}/${PASS}/11.m3u8\n`
      + `#EXTINF:-1 group-title="Local",Link Two\nhttp://${req.headers.host}/live/${USER}/${PASS}/12.m3u8\n`);
  }
  const auth = ['live', 'movie', 'series'].some((k) => u.pathname.startsWith(`/${k}/${USER}/${PASS}/`));
  if (!auth) { res.statusCode = 404; return res.end('no'); }
  const base = path.basename(u.pathname);
  if (/\.m3u8$/.test(base)) return send(res, 'application/vnd.apple.mpegurl', fs.readFileSync(path.join(MEDIA, 'index.m3u8')));
  if (/\.ts$/.test(base)) return send(res, 'video/mp2t', fs.readFileSync(path.join(MEDIA, base)));
  if (/\.mp4$/.test(base)) {
    // Range support so the movie can seek.
    const file = path.join(MEDIA, 'movie.mp4');
    const size = fs.statSync(file).size;
    const m = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '');
    res.setHeader('accept-ranges', 'bytes');
    res.setHeader('content-type', 'video/mp4');
    if (!m) { res.setHeader('content-length', size); return fs.createReadStream(file).pipe(res); }
    const start = +m[1], end = m[2] ? +m[2] : size - 1;
    res.statusCode = 206;
    res.setHeader('content-range', `bytes ${start}-${end}/${size}`);
    res.setHeader('content-length', end - start + 1);
    return fs.createReadStream(file, { start, end }).pipe(res);
  }
  res.statusCode = 404; res.end('no');
});

(async () => {
  await new Promise((r) => server.listen(0, r));
  const ORIGIN = `http://${HOST}:${server.address().port}`;
  const ctx = await chromium.launchPersistentContext('', {
    headless: true,
    channel: 'chromium',
    viewport: { width: 1280, height: 800 },
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, `--host-resolver-rules=MAP ${HOST} 127.0.0.1`],
  });
  const page = ctx.pages()[0] || await ctx.newPage();
  const launcher = `chrome-extension://${EXT_ID}/launcher.html`;
  const playing = (min = 1) => page.waitForFunction((m) => document.querySelector('video').currentTime > m, min, { timeout: 20000 });
  const toTab = async () => {
    await page.goto(launcher);
    await page.waitForSelector('.tab[data-tab="playlists"]');
    await page.click('.tab[data-tab="playlists"]');
    await page.waitForSelector('#panel .country-head');
  };

  // 1. Empty tab explains what to do.
  await toTab();
  assert.ok((await page.textContent('#panel')).includes('No playlists yet'));
  console.log('ok  Playlists tab: empty state explains how to add one');

  // 2. Wrong password is refused with a clear message; the right one loads live TV and movies.
  await page.click('text=+ Add playlist');
  await page.waitForSelector('.pl-form form');
  assert.strictEqual(await page.evaluate(() => document.activeElement.name), 'server');
  await page.fill('input[name="name"]', 'Test IPTV');
  await page.fill('input[name="server"]', `${HOST}:${server.address().port}`);
  await page.fill('input[name="user"]', USER);
  await page.fill('input[name="pass"]', 'wrong');
  await page.click('.pl-form [type="submit"]');
  await page.waitForFunction(() => /login refused/.test(document.querySelector('.pl-error').textContent));
  await page.fill('input[name="pass"]', PASS);
  await page.click('.pl-form [type="submit"]');
  await page.waitForSelector('.pl-form form', { state: 'detached' });
  await page.waitForFunction(() => /3 live channels · 1 movies · 1 series · account until/.test(document.querySelector('#panel .country-head p').textContent));
  const cats = await page.$$eval('#panel h2', (h) => h.map((x) => x.textContent));
  assert.deepStrictEqual(cats, ['Live TV · 2 categories', 'Movies · 1 categories', 'Series · 1 categories']);
  console.log('ok  Xtream login: wrong password refused clearly; right one shows 3 channels in 2 categories, 1 movie, 1 series, expiry date');

  // 3. A channel plays over plain http, and the address bar never shows the login.
  await page.click('#panel .tile:has-text("News")');
  await page.waitForSelector('#panel .tile:has-text("Test News 2")');
  await page.click('#panel .tile:has-text("Test News")');
  await page.waitForURL(/player\.html/);
  await playing();
  assert.ok(!page.url().includes(PASS), 'no password in the address');
  assert.strictEqual(await page.textContent('#ch-meta').then((t) => t.includes('Test IPTV · News')), true);
  console.log('ok  channel plays (plain-http server); the page address has no login in it');

  // 4. RB flips to the next channel in the category.
  await page.keyboard.press('ArrowDown');
  await page.waitForFunction(() => /^102\s+Test News 2$/.test(document.getElementById('ch-name').textContent));
  await playing();
  console.log('ok  next channel plays, shown with the provider\'s number (102 Test News 2)');

  // 5. A movie seeks with the D-pad and shows its time.
  await toTab();
  await page.waitForSelector('#panel .tile:has-text("Films")', { timeout: 15000 }).catch(async () => {
    await page.click('text=← Test IPTV'); await page.waitForSelector('#panel .tile:has-text("Films")');
  });
  await page.click('#panel .tile:has-text("Films")');
  await page.click('#panel .tile:has-text("Test Movie")');
  await page.waitForURL(/player\.html/);
  await playing();
  const t0 = await page.evaluate(() => document.querySelector('video').currentTime);
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction((t) => document.querySelector('video').currentTime > t + 20, t0);
  assert.ok(/\d+:\d\d \/ 1:30/.test(await page.textContent('#live')), 'time shown');
  console.log('ok  movie plays, D-pad right skips 30 s, the time shows (e.g. "0:31 / 1:30")');

  // 6. Continue watching keeps a reference, not the login, and still plays.
  await page.waitForTimeout(500);
  const store = await page.evaluate(() => chrome.storage.local.get(null));
  const { myPlaylists, ...rest } = store;
  assert.ok(myPlaylists && myPlaylists[0].pass === PASS, 'login saved on the device');
  const restText = JSON.stringify(rest);
  assert.ok(!restText.includes(PASS), 'login found outside the playlist store: ' + restText.slice(restText.indexOf(PASS) - 80, restText.indexOf(PASS) + 20));
  const hist = (rest.history || []).find((h) => h.title === 'Test Movie');
  assert.ok(hist && /[?&]pl=/.test(hist.url), 'history entry is a reference');
  await page.goto(hist.url);
  await playing();
  console.log('ok  Continue watching stores a reference (no login anywhere else on the device) and it plays again');

  // 7. A provider's get.php M3U link is turned into the Xtream login; a plain M3U link works too.
  await toTab(); // comes back where you were (Films), so step back up with the ← buttons
  for (let i = 0; i < 3 && !(await page.$('text=+ Add playlist')); i++) await page.click('#panel .country-head .pill:has-text("←")');
  await page.click('text=+ Add playlist');
  await page.click('.pl-form [data-kind="m3u"]');
  await page.fill('input[name="name"]', 'Plain list');
  await page.fill('input[name="url"]', `${ORIGIN}/list.m3u`);
  await page.click('.pl-form [type="submit"]');
  await page.waitForSelector('.pl-form form', { state: 'detached' });
  await page.waitForFunction(() => /2 live channels/.test(document.querySelector('#panel .country-head p').textContent));
  await page.click('text=← Playlists');
  await page.click('text=+ Add playlist');
  await page.click('.pl-form [data-kind="m3u"]');
  await page.fill('input[name="url"]', `${ORIGIN}/get.php?username=${USER}&password=${PASS}&type=m3u_plus&output=ts`);
  await page.click('.pl-form [type="submit"]');
  await page.waitForSelector('.pl-form form', { state: 'detached' });
  await page.waitForFunction(() => /3 live channels · 1 movies/.test(document.querySelector('#panel .country-head p').textContent));
  const kinds = (await page.evaluate(() => chrome.storage.local.get('myPlaylists'))).myPlaylists.map((p) => p.kind);
  assert.deepStrictEqual(kinds, ['xtream', 'm3u', 'xtream']);
  console.log('ok  M3U link loads; a provider get.php link becomes an Xtream login (brings the movies too)');

  // 8. Delete needs two presses.
  await page.click('text=✎ Edit');
  await page.click('.pl-form [data-act="delete"]');
  assert.ok(await page.$('.pl-form form'), 'first press only arms');
  await page.click('.pl-form [data-act="delete"]');
  await page.waitForSelector('.pl-form form', { state: 'detached' });
  assert.strictEqual((await page.evaluate(() => chrome.storage.local.get('myPlaylists'))).myPlaylists.length, 2);
  console.log('ok  delete asks for a second press, then removes the playlist');

  // 9. Series: category ▸ show ▸ seasons ▸ episode plays.
  const toPlaylist = async () => {
    await toTab();
    for (let i = 0; i < 4 && !(await page.$('text=+ Add playlist')); i++) await page.click('#panel .country-head .pill:has-text("←")');
    await page.click('#panel .tile:has-text("Test IPTV")');
    await page.waitForSelector('#panel .tile:has-text("Dramas")');
  };
  await toPlaylist();
  await page.click('#panel .tile:has-text("Dramas")');
  await page.click('#panel .tile:has-text("Test Show")');
  await page.waitForFunction(() => /1 season · 2 episodes/.test(document.querySelector('#panel .country-head p').textContent));
  assert.deepStrictEqual(await page.$$eval('#panel h2', (h) => h.map((x) => x.textContent)), ['Season 1 (2)']);
  await page.click('#panel .tile:has-text("Second")');
  await page.waitForURL(/player\.html/);
  await page.waitForFunction(() => document.querySelector('video').currentTime > 1, null, { timeout: 20000 });
  assert.strictEqual(await page.textContent('#ch-name'), 'Second');
  console.log('ok  series: Dramas ▸ Test Show ▸ Season 1 (2 episodes) ▸ "Second" plays');

  // 10. Movies resume where you stopped (earlier steps left a spot; start clean).
  await page.evaluate(() => chrome.storage.local.remove('vodSpots'));
  await toPlaylist();
  await page.click('#panel .tile:has-text("Films")');
  await page.click('#panel .tile:has-text("Test Movie")');
  await page.waitForURL(/player\.html/);
  await page.waitForFunction(() => document.querySelector('video').currentTime > 1, null, { timeout: 20000 });
  await page.keyboard.press('ArrowRight'); // +30 s: well before the end (the last 30 s don't resume)
  await page.waitForFunction(() => document.querySelector('video').currentTime > 28);
  await page.keyboard.press('Escape'); // back to the launcher, saving the spot
  await page.waitForURL(/launcher\.html/);
  await page.waitForTimeout(500);
  await page.click('#panel .tile:has-text("Test Movie")');
  await page.waitForURL(/player\.html/);
  await page.waitForFunction(() => /Resumed at/.test(document.getElementById('status').textContent), null, { timeout: 20000 });
  assert.ok(await page.evaluate(() => document.querySelector('video').currentTime) > 27, 'resumed past 27 s');
  console.log('ok  movie resumes where you stopped ("Resumed at 0:3x")');

  // 11. Now / next from the provider's guide on live channels.
  await toPlaylist();
  await page.click('#panel .tile:has-text("News")');
  await page.click('#panel .tile:has-text("Test News 2")');
  await page.waitForURL(/player\.html/);
  await page.waitForFunction(() => !document.getElementById('ch-epg').hidden, null, { timeout: 15000 });
  const epg = await page.textContent('#ch-epg');
  assert.ok(/Now.*Morning Show/.test(epg) && /Next.*Lunch News/.test(epg), epg);
  console.log('ok  live channel shows Now: Morning Show / Next: Lunch News from the provider');

  // 12. The TV tab has your playlist as a lineup, with the provider's channel numbers.
  await page.goto(`chrome-extension://${EXT_ID}/launcher.html`);
  await page.click('.tab[data-tab="tv"]');
  await page.click('.tv-pills .pill:has-text("Test IPTV")');
  await page.waitForFunction(() => document.querySelectorAll('#panel .tile.tv').length === 3);
  const tv = await page.$$eval('#panel .tile.tv', (t) => t.map((x) => `${x.querySelector('.ch-num').textContent} ${x.querySelector('.name').textContent}`));
  assert.deepStrictEqual(tv, ['101 Test News', '102 Test News 2', '201 Test Sport']);
  console.log('ok  TV tab: "📺 Test IPTV" lineup with the provider\'s numbers (101, 102, 201)');

  await ctx.close();
  server.close();
  fs.rmSync(MEDIA, { recursive: true, force: true });
  console.log('\nAll playlist checks passed.');
})().catch((e) => { console.error(e); process.exit(1); });
