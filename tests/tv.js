// TV tab: numbering, categories, playing straight from the lineup, and
// "open the app on the last channel". Fake channels, so no internet needed.
// Run: node tests/tv.js   (needs ffmpeg and Playwright)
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

// 1. Numbering, without a browser.
global.window = {};
global.chrome = {};
eval(fs.readFileSync(path.join(EXT, 'worldtv-data.js'), 'utf8'));
eval(fs.readFileSync(path.join(EXT, 'tv-tab.js'), 'utf8'));
const ch = (name, group, tags = []) => ({ name, group, tags, url: 'http://x/' + encodeURIComponent(name) + '.m3u8' });
const fr = window.DVTV.lineup('FR', [
  ch('6ter', 'Entertainment'), ch('AB1', 'Series'), ch('arte', 'Culture'), ch('BFM TV', 'News'), ch('France 2', 'General'),
  ch('France 3', 'General'), ch('Gulli', 'Kids'), ch('M6 HD', 'General'), ch('M6 SD', 'General'), ch('TF1', 'General'),
  ch('Equidia', 'Sports'), ch('Euronews French', 'News'),
]);
const num = (l, n) => (l.find((c) => c.name === n) || {}).num;
assert.deepStrictEqual([num(fr, 'TF1'), num(fr, 'France 2'), num(fr, 'France 3'), num(fr, 'M6 HD'), num(fr, 'arte'),
  num(fr, 'BFM TV'), num(fr, 'Gulli'), num(fr, '6ter')], [1, 2, 3, 6, 7, 15, 18, 22]);
assert.deepStrictEqual(fr.filter((c) => c.num >= 30).map((c) => `${c.num} ${c.name}`),
  ['30 M6 SD', '31 Euronews French', '32 Equidia', '33 AB1']);
const uk = window.DVTV.lineup('UK', [ch('BBC One East', 'General', ['Geo-blocked']), ch('BBC One', 'General'), ch('BBC Two HD', 'General'),
  ch('Channel 4', 'General'), ch('BBC Four', 'General'), ch('5 Cops', 'Series')]);
assert.deepStrictEqual(uk.map((c) => `${c.num} ${c.name}`), ['1 BBC One', '2 BBC Two HD', '4 Channel 4', '9 BBC Four', '10 BBC One East', '11 5 Cops']);
const sn = window.DVTV.lineup('SN', [ch('A2i Music', 'Music'), ch('A2i TV', 'General')]);
assert.deepStrictEqual(sn.map((c) => `${c.num} ${c.name}`), ['1 A2i TV', '2 A2i Music']);
console.log('ok  numbering: TF1 1, France 2 2, M6 6, Arte 7…; BBC One 1, BBC Two 2…; the rest after, by category');

// 2. In the app.
const MEDIA = fs.mkdtempSync(path.join(os.tmpdir(), 'dv-tv-'));
execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=25', '-f', 'lavfi', '-i', 'sine=frequency=440',
  '-t', '20', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-g', '25', '-c:a', 'aac',
  '-f', 'hls', '-hls_time', '2', '-hls_playlist_type', 'vod', path.join(MEDIA, 'index.m3u8')]);
const server = http.createServer((req, res) => {
  if (req.url.startsWith('/dead')) { res.statusCode = 404; return res.end(); } // an offline channel
  const base = path.basename(req.url.split('?')[0]);
  if (/\.m3u8$/.test(base)) { res.setHeader('content-type', 'application/vnd.apple.mpegurl'); return res.end(fs.readFileSync(path.join(MEDIA, 'index.m3u8'))); }
  const f = path.join(MEDIA, base);
  if (/\.ts$/.test(base) && fs.existsSync(f)) { res.setHeader('content-type', 'video/mp2t'); return res.end(fs.readFileSync(f)); }
  res.statusCode = 404; res.end();
});

(async () => {
  await new Promise((r) => server.listen(0, r));
  const host = `http://tv.test:${server.address().port}`;
  const fake = (names) => names.map(([name, group], i) => ({ name, group, tags: [], quality: '', logo: '', url: `${host}/c${i}/index.m3u8` }));
  const FR = fake([['TF1', 'General'], ['France 2', 'General'], ['France 3', 'General'], ['France 4', 'General'], ['BFM TV', 'News'], ['Euronews French', 'News'], ['Gulli', 'Kids']]);
  FR[3].url = `${host}/dead/index.m3u8`; // France 4 (14) is offline
  const UK = fake([['BBC One', 'General'], ['BBC Two HD', 'General'], ['5 Cops', 'Series']]);

  const ctx = await chromium.launchPersistentContext('', {
    headless: true, channel: 'chromium', viewport: { width: 1280, height: 800 },
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--host-resolver-rules=MAP tv.test 127.0.0.1'],
  });
  const page = ctx.pages()[0] || await ctx.newPage();
  const launcher = `chrome-extension://${EXT_ID}/launcher.html`;
  await page.goto(launcher);
  await page.waitForSelector('.tab');
  const seed = () => page.evaluate(([fr, uk]) => chrome.storage.session.set({
    'worldtv:pl:FR': { t: Date.now(), channels: fr }, 'worldtv:pl:UK': { t: Date.now(), channels: uk },
  }), [FR, UK]);
  await seed();
  await page.evaluate(() => chrome.storage.local.set({ myCountries: ['FR', 'UK'] }));
  await page.goto(launcher);
  await page.click('.tab[data-tab="tv"]');
  await page.waitForSelector('#panel .tile.tv');
  const tiles = () => page.$$eval('#panel .tile.tv', (t) => t.map((x) => `${x.querySelector('.ch-num').textContent} ${x.querySelector('.name').textContent}`));
  assert.deepStrictEqual((await tiles()).slice(0, 3), ['1 TF1', '2 France 2', '3 France 3']);
  const h2 = await page.$$eval('#panel h2', (h) => h.map((x) => x.textContent));
  assert.deepStrictEqual(h2, ['Main channels · 1–18', 'News · 30–30']);
  console.log('ok  TV tab: numbered tiles (1 TF1, 2 France 2, 3 France 3), rows by category: ' + h2.join(' / '));

  // Category filter.
  await page.click('.tv-pills .pill:has-text("News (")');
  await page.waitForFunction(() => document.querySelectorAll('#panel .tile.tv').length === 2);
  assert.deepStrictEqual(await tiles(), ['15 BFM TV', '30 Euronews French']);
  await page.click('.tv-pills .pill:has-text("All (")');
  await page.waitForSelector('#panel .tile.tv[data-num="2"]');
  console.log('ok  category filter: News shows 15 BFM TV and 30 Euronews French');

  // Plays straight from the lineup (no website), shows the number, LB/RB goes up the numbers.
  await page.click('#panel .tile.tv[data-num="2"]');
  await page.waitForURL(/player\.html/);
  await page.waitForFunction(() => document.querySelector('video').currentTime > 1, null, { timeout: 20000 });
  assert.strictEqual((await page.textContent('#ch-name')).replace(/\s+/g, ' '), '2 France 2');
  await page.keyboard.press('ArrowDown');
  await page.waitForFunction(() => /^3\s+France 3$/.test(document.getElementById('ch-name').textContent));
  const last = (await page.evaluate(() => chrome.storage.local.get('tvLast'))).tvLast;
  assert.deepStrictEqual(last, { code: 'FR', num: 3 }); // remembered as you surf
  console.log('ok  channel plays straight in the player as "2 France 2"; channel up goes to 3 France 3 (remembered)');

  // Surfing past an offline channel: 14 France 4 is skipped, 15 BFM TV plays.
  await page.keyboard.press('ArrowDown');
  await page.waitForFunction(() => /^15\s+BFM TV$/.test(document.getElementById('ch-name').textContent), null, { timeout: 20000 });
  await page.waitForFunction(() => document.querySelector('video').currentTime > 1, null, { timeout: 20000 });
  console.log('ok  channel up from 3 skips 14 France 4 (offline) and lands on 15 BFM TV');

  // ◀ = last channel.
  await page.keyboard.press('ArrowLeft');
  await page.waitForFunction(() => /^3\s+France 3$/.test(document.getElementById('ch-name').textContent));
  console.log('ok  ◀ goes back to the last channel (3 France 3)');

  // X = channel guide: numbers, offline marked, Y adds a favourite, A tunes.
  await page.keyboard.press('x');
  await page.waitForSelector('#guide:not([hidden])');
  const rows = await page.$$eval('#guide-list li', (l) => l.map((x) => `${x.querySelector('.n').textContent} ${x.querySelector('.nm').textContent}${x.classList.contains('dead') ? ' (offline)' : ''}`));
  assert.deepStrictEqual(rows, ['1 TF1', '2 France 2', '3 France 3', '14 France 4 (offline)', '15 BFM TV', '18 Gulli', '30 Euronews French']);
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('y');
  await page.waitForFunction(() => /★ France 2/.test(document.querySelector('#guide-list li.sel').textContent));
  assert.deepStrictEqual((await page.evaluate(() => chrome.storage.local.get('tvFavs'))).tvFavs, ['FR|France 2']);
  await page.keyboard.press('Enter');
  await page.waitForSelector('#guide', { state: 'hidden' });
  await page.waitForFunction(() => /^2\s+France 2$/.test(document.getElementById('ch-name').textContent));
  console.log('ok  X opens the guide (' + rows.length + ' channels, 14 marked offline); Y stars France 2; A tunes to it');

  // Favourites row on the TV tab, and checking every channel.
  await page.evaluate(() => chrome.storage.local.remove('worldtvDead'));
  await page.goto(launcher);
  await page.waitForSelector('#panel h2');
  assert.strictEqual(await page.textContent('#panel h2'), '★ Favourites (1)');
  assert.ok(await page.$('.tv-pills .pill:has-text("★ Favourites (1)")'));
  assert.ok(!(await page.$('#panel .tile.tv.offline')), 'nothing marked before the check');
  await page.click('#tv-check');
  await page.waitForSelector('#panel .tile.tv.offline[data-num="14"]', { timeout: 30000 });
  assert.strictEqual(await page.$$eval('#panel .tile.tv.offline', (t) => t.length), 1);
  console.log('ok  TV tab: ★ Favourites row first; "✓ Check channels" finds 14 France 4 offline (and only it)');

  // Country switch.
  await page.goto(launcher);
  await page.waitForSelector('.tv-pills');
  await page.click('.tv-pills .pill:has-text("United Kingdom")');
  await page.waitForFunction(() => document.querySelector('#panel .tile.tv .name') && document.querySelector('#panel .tile.tv .name').textContent === 'BBC One');
  assert.deepStrictEqual(await tiles(), ['1 BBC One', '2 BBC Two HD', '10 5 Cops']);
  console.log('ok  United Kingdom lineup: 1 BBC One, 2 BBC Two HD, 10 5 Cops');

  // Open the app straight onto the last channel.
  await page.evaluate(async () => {
    const { prefs } = await chrome.storage.local.get({ prefs: {} });
    await chrome.storage.local.set({ prefs: { ...prefs, tvStart: true } });
    await chrome.storage.session.remove('tv:started'); // as if the app had just been started
  });
  await page.goto(launcher);
  await page.waitForURL(/player\.html/, { timeout: 15000 });
  await page.waitForFunction(() => /^2\s+France 2$/.test(document.getElementById('ch-name').textContent));
  await page.waitForFunction(() => document.querySelector('video').currentTime > 1, null, { timeout: 20000 });
  await page.keyboard.press('Escape'); // B: back to the launcher, which must stay put
  await page.waitForURL(/launcher\.html/);
  await page.waitForTimeout(2500);
  assert.ok(page.url().includes('launcher.html'), 'stays on the launcher');
  console.log('ok  with "Last TV channel" on, the app opens straight onto 2 France 2 (the last one watched); B goes to the launcher and stays there');

  await ctx.close();
  server.close();
  fs.rmSync(MEDIA, { recursive: true, force: true });
  console.log('\nAll TV checks passed.');
})().catch((e) => { console.error(e); process.exit(1); });
