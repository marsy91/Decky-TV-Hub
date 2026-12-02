// v2 feature tests: World TV player, recording, Continue watching, sleep timer,
// zoom, subtitles, parental PIN, search, backup, cloud gaming.
// Run: node tests/features.js   (needs ffmpeg for the test media, and Playwright)
const path = require('path');
const fs = require('fs');
const os = require('os');
const http = require('http');
const assert = require('assert');
const { execFileSync } = require('child_process');
const { chromium } = require('playwright');

const EXT = path.resolve(__dirname, '..', 'extension');
// The extension ID comes from the "key" in manifest.json (works for any build).
const EXT_ID = (() => {
  const key = Buffer.from(JSON.parse(require('fs').readFileSync(path.join(EXT, 'manifest.json'), 'utf8')).key, 'base64');
  return require('crypto').createHash('sha256').update(key).digest('hex').slice(0, 32)
    .replace(/[0-9a-f]/g, (c) => 'abcdefghijklmnop'[parseInt(c, 16)]);
})();
const LAUNCHER = `chrome-extension://${EXT_ID}/launcher.html`;

// ---------- test media (made with ffmpeg) ----------
const MEDIA = fs.mkdtempSync(path.join(os.tmpdir(), 'dv-media-'));
fs.mkdirSync(path.join(MEDIA, 'hls'));
const ff = (args) => execFileSync('ffmpeg', ['-loglevel', 'error', '-y', ...args]);
ff(['-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=25', '-f', 'lavfi', '-i', 'sine=frequency=440', '-t', '20',
  '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-g', '25', '-c:a', 'aac',
  '-f', 'hls', '-hls_time', '2', '-hls_playlist_type', 'vod', path.join(MEDIA, 'hls', 'index.m3u8')]);
ff(['-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=25', '-f', 'lavfi', '-i', 'sine=frequency=330', '-t', '30',
  '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-b:v', '500k', '-c:a', 'libopus', path.join(MEDIA, 'clip.webm')]);

const TYPES = { '.m3u8': 'application/vnd.apple.mpegurl', '.ts': 'video/mp2t', '.webm': 'video/webm', '.html': 'text/html' };
function serve(pages) {
  const s = http.createServer((req, res) => {
    const url = req.url.split('?')[0];
    if (pages[url]) {
      res.setHeader('content-type', 'text/html');
      if (url === '/framed') { // like most real sites: "don't show me inside another page"
        res.setHeader('x-frame-options', 'DENY');
        res.setHeader('content-security-policy', "frame-ancestors 'none'");
      }
      return res.end(pages[url]());
    }
    const file = path.join(MEDIA, url);
    if (!file.startsWith(MEDIA) || !fs.existsSync(file)) { res.statusCode = 404; return res.end('no'); }
    res.setHeader('content-type', TYPES[path.extname(file)] || 'application/octet-stream');
    res.setHeader('access-control-allow-origin', '*');
    fs.createReadStream(file).pipe(res);
  }).listen(0);
  return s;
}

(async () => {
  let site, other;
  const otherServer = serve({
    '/frame': () => '<video id="fv" src="/clip.webm" autoplay muted loop width="480" height="270"></video>',
  });
  other = `http://localhost:${otherServer.address().port}`;
  const server = serve({
    '/watch': () => `<title>Test Show</title><h1>Watch</h1>
      <video id="v" src="/clip.webm" autoplay muted loop width="320" height="180"></video>
      <iframe id="f" src="${other}/frame" width="500" height="290" allow="autoplay"></iframe>`,
    '/plain': () => '<title>Plain page</title><h1>Nothing to record here</h1>',
    '/framed': () => '<title>Framed News</title><header style="height:80px;background:#333">Menu Menu Menu</header>'
      + '<p>Lots of text</p><video id="nv" src="/clip.webm" autoplay loop width="320" height="180"></video><footer>Footer</footer>',
    '/subs': () => '<video id="sv" width="320" height="180"></video><div class="vjs-text-track-display" id="cap">Caption</div>',
  });
  site = `http://127.0.0.1:${server.address().port}`;

  const ctx = await chromium.launchPersistentContext('', {
    headless: true, channel: 'chromium', viewport: { width: 1024, height: 640 },
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--autoplay-policy=no-user-gesture-required'],
  });
  await ctx.addInitScript(`
    window.__pad = { connected: true, index: 0, mapping: 'standard', axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })),
      vibrationActuator: { playEffect: (t, o) => { (window.__rumble = window.__rumble || []).push(o); return Promise.resolve('complete'); } } };
    navigator.getGamepads = () => [window.__pad];`);
  const sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker');
  const page = ctx.pages()[0];
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const bg = (fn, arg) => sw.evaluate(fn, arg);
  const pressBtn = async (i) => {
    await page.evaluate((b) => { window.__pad.buttons[b].pressed = true; }, i); await page.waitForTimeout(150);
    await page.evaluate((b) => { window.__pad.buttons[b].pressed = false; }, i); await page.waitForTimeout(150);
  };
  const store = (keys) => sw.evaluate((k) => chrome.storage.local.get(k), keys);
  const until = async (fn, ms = 15000, what = 'condition') => {
    const end = Date.now() + ms;
    for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) throw new Error('timed out: ' + what); await page.waitForTimeout(250); }
  };

  // 1. World TV player plays an HLS channel (plain http, like most streams).
  await page.goto(LAUNCHER);
  const link = await page.evaluate((u) => window.WorldTV.channelLink({ name: 'Test Channel', url: u, logo: '' }, 'Testland'), site + '/hls/index.m3u8');
  await page.goto(link);
  await until(() => page.evaluate(() => document.getElementById('video').currentTime > 1), 20000, 'HLS playing');
  assert.match(await page.textContent('#ch-name'), /Test Channel/);
  assert.ok(await page.isHidden('#status'), 'no error shown');
  console.log('ok  World TV player plays a live (HLS) channel over http');

  // ...and it goes into Continue watching.
  const hist = await until(async () => { const h = (await store({ history: [] })).history; return h.find((x) => x.title === 'Test Channel') && h; }, 5000, 'history entry');
  assert.ok(hist[0].url.includes('player.html'), 'history links back to the player');
  console.log('ok  the channel appears in Continue watching');

  // 2. Recording in the player: hold View -> deckRecorder.toggle(); file lands in Downloads.
  assert.deepStrictEqual(await page.evaluate(() => window.deckRecorder.toggle()), { ok: true, started: true });
  await page.waitForTimeout(3000);
  await page.evaluate(() => window.deckRecorder.toggle());
  // (The test browser stores downloads under its own names, so check the bytes, not the name.)
  const recordings = () => bg(() => chrome.downloads.search({ orderBy: ['-startTime'] })
    .then((d) => d.filter((x) => x.state === 'complete' && x.url.startsWith('blob:') && x.fileSize > 10000 && x.mime !== 'application/json')));
  const dl = (await until(async () => { const r = await recordings(); return r.length >= 1 && r; }, 10000, 'recording saved'))[0];
  assert.strictEqual(fs.readFileSync(dl.filename).subarray(0, 4).toString('hex'), '1a45dfa3', 'a WebM video file');
  console.log(`ok  recording saved as a WebM video (${Math.round(dl.fileSize / 1024)} KB)`);

  // 3. An offline channel says so instead of hanging.
  const deadLink = await page.evaluate((u) => window.WorldTV.channelLink({ name: 'Gone TV', url: u }, 'Testland'), site + '/hls/missing.m3u8');
  await page.goto(deadLink);
  await until(() => page.evaluate(() => /offline/i.test(document.getElementById('status').textContent)), 20000, 'offline message');
  await until(async () => (await store({ worldtvDead: {} })).worldtvDead[site + '/hls/missing.m3u8'], 3000, 'marked offline for the channel list');
  console.log('ok  an offline channel shows "Channel offline" and is marked in the list');

  // 4. Recording on a website: background picks the frame with the biggest playing video.
  await page.goto(site + '/watch');
  await page.waitForTimeout(2500);
  const tabId = await bg(() => chrome.tabs.query({}).then((t) => t[0].id));
  const startRes = await bg((id) => recordToggle(id), tabId);
  assert.deepStrictEqual(startRes, { ok: true, started: true });
  await page.waitForSelector('text=● REC', { timeout: 4000 });
  await page.waitForTimeout(2500);
  assert.deepStrictEqual(await bg((id) => recordToggle(id), tabId), { ok: true, stopped: true });
  const dl2 = await until(async () => { const r = await recordings(); return r.length >= 2 && r; }, 10000, 'site recording saved');
  assert.strictEqual(fs.readFileSync(dl2[0].filename).subarray(0, 4).toString('hex'), '1a45dfa3');
  await page.waitForSelector('text=SAVED TO DOWNLOADS', { timeout: 4000 });
  console.log(`ok  hold View on a site records the biggest video (inside a player frame) and saves it (${dl2.length} recordings)`);

  await page.goto(site + '/plain');
  await page.waitForTimeout(800);
  assert.deepStrictEqual(await bg((id) => recordToggle(id), tabId), { ok: false, reason: 'none' });
  console.log('ok  "no video playing" when there is nothing to record');

  // 5. Continue watching on My sites.
  await page.goto(site + '/watch');
  await until(async () => (await store({ history: [] })).history.some((h) => h.url.startsWith(site)), 9000, 'site history');
  await page.goto(LAUNCHER);
  await page.click('.tab[data-tab="mine"]');
  await page.waitForSelector('#continue-grid .tile');
  assert.ok((await page.$$eval('#continue-grid .tile .name', (e) => e.map((x) => x.textContent))).some((t) => /Test Show/.test(t)));
  console.log('ok  Continue watching row on My sites shows recent pages and channels');

  // 6. Sleep timer: alarm set, warning and close (alarm fired by hand).
  await page.evaluate(() => chrome.runtime.sendMessage({ type: 'deck-sleep-set', mins: 30 }));
  const sleepAlarms = () => bg(() => chrome.alarms.getAll()).then((a) => a.map((x) => x.name).filter((n) => n.startsWith('sleep')).sort());
  assert.deepStrictEqual(await sleepAlarms(), ['sleep', 'sleep-warn']);
  await page.reload(); await page.waitForTimeout(800);
  assert.match(await page.textContent('#sleep'), /30 min|29 min/);
  await page.evaluate(() => chrome.runtime.sendMessage({ type: 'deck-sleep-set', mins: 0 }));
  assert.deepStrictEqual(await sleepAlarms(), []);
  console.log('ok  sleep timer sets/cancels its alarms and shows the minutes left');

  // 7. Page zoom and subtitle size from Settings.
  await page.evaluate(() => chrome.storage.local.set({ prefs: { zoom: 125, subs: 'xl' } }));
  await page.goto(site + '/subs');
  await page.waitForTimeout(800);
  assert.strictEqual(await bg((id) => chrome.tabs.getZoom(id), tabId), 1.25);
  assert.strictEqual(await page.evaluate(() => getComputedStyle(document.getElementById('cap')).zoom), '2');
  await bg(() => chrome.storage.local.set({ prefs: { zoom: 100, subs: 'normal' } }));
  console.log('ok  page zoom (125%) and extra-large subtitles apply on sites');

  // 8. Parental PIN: set, locked tab asks, wrong/right PIN.
  await page.goto(LAUNCHER);
  const hash = await page.evaluate(async () => {
    const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('deckvideo:1234'));
    return Array.from(new Uint8Array(b)).map((x) => x.toString(16).padStart(2, '0')).join('');
  });
  await page.evaluate((h) => chrome.storage.local.set({ pinHash: h, locks: { tabs: ['games'], sites: [] } }), hash);
  await page.evaluate(() => chrome.storage.session.remove('pinUnlocked'));
  await page.reload(); await page.waitForTimeout(800);
  const keys = async (digits) => { for (const d of digits) await page.click(`#pin-keys .key:text-is("${d}")`); };
  await page.click('.tab[data-tab="games"]');
  await page.waitForSelector('#pinpad:not([hidden])');
  await keys('0000');
  await page.waitForSelector('text=Wrong PIN');
  assert.notStrictEqual(await page.getAttribute('.tab[aria-selected="true"]', 'data-tab'), 'games');
  await page.waitForTimeout(300);
  await keys('1234');
  await page.waitForSelector('#pinpad[hidden]', { state: 'attached' });
  assert.strictEqual(await page.getAttribute('.tab[aria-selected="true"]', 'data-tab'), 'games');
  await page.click('.tab[data-tab="settings"]');           // unlocked for the session now
  await page.waitForSelector('text=PIN lock is on');
  console.log('ok  parental PIN: locked tab asks for the PIN, wrong PIN refused, right PIN opens it');
  await page.evaluate(() => chrome.storage.local.set({ pinHash: '', locks: { tabs: [], sites: [] } }));

  // 9. Search across everything (catalog, My sites, World TV countries).
  await page.reload(); await page.waitForTimeout(800);
  await page.click('#search-btn');
  await page.fill('#s-input', 'senegal');
  const results = await page.$$eval('#s-results .tile .name', (e) => e.map((x) => x.textContent));
  assert.ok(results.includes('Senegal'), 'country found');
  await page.fill('#s-input', 'bbc one');
  assert.ok((await page.$$eval('#s-results .tile .name', (e) => e.map((x) => x.textContent))).includes('BBC One'));
  await page.fill('#s-input', 'zzzz-nothing');
  assert.ok(await page.isVisible('#s-empty'));
  await page.keyboard.press('Escape');
  console.log('ok  search finds channels, sites and countries');

  // 10. Backup export/import.
  await page.evaluate(() => chrome.storage.local.set({ sites: [{ name: 'Keep me', url: 'https://example.com/' }] }));
  await page.reload(); await page.waitForTimeout(600);
  await page.click('.tab[data-tab="settings"]');
  await page.click('text=Export backup');
  const bk = await until(() => bg(() => chrome.downloads.search({ orderBy: ['-startTime'] }).then((d) => d.find((x) => x.state === 'complete' && x.mime === 'application/json'))), 8000, 'backup saved');
  const saved = JSON.parse(fs.readFileSync(bk.filename, 'utf8'));
  assert.strictEqual(saved.app, 'decky-tv-hub');
  assert.deepStrictEqual(saved.sites, [{ name: 'Keep me', url: 'https://example.com/' }]);
  assert.ok(!('pinHash' in saved), 'PIN is never exported');
  await page.evaluate(() => chrome.storage.local.set({ sites: [] }));
  const chooser = page.waitForEvent('filechooser');
  await page.click('text=Import backup');
  await (await chooser).setFiles(bk.filename);
  await until(async () => (await store({ sites: [] })).sites.length === 1, 5000, 'backup restored');
  console.log('ok  backup exports (without the PIN) and imports');

  // 11. Cloud gaming: sites see Edge on Windows; the controller is handed to the game.
  const ua = await bg(() => chrome.declarativeNetRequest.getDynamicRules().then((r) => r.find((x) => x.id === 9500)));
  assert.ok(ua && /Edg\//.test(ua.action.requestHeaders[0].value) && ua.condition.requestDomains.includes('xbox.com'));
  const cloudSrc = fs.readFileSync(path.join(EXT, 'cloud.js'), 'utf8');
  await page.goto(site + '/plain');
  const spoofed = await page.evaluate((src) => { eval(src); return [navigator.userAgent, navigator.platform, navigator.userAgentData.platform]; }, cloudSrc);
  assert.ok(/Windows NT 10\.0/.test(spoofed[0]) && /Edg\//.test(spoofed[0]) && spoofed[1] === 'Win32' && spoofed[2] === 'Windows');
  const navSrc = fs.readFileSync(path.join(EXT, 'nav.js'), 'utf8');
  assert.ok(/GAME_HOSTS = \[[^\]]*'xbox\.com'/.test(navSrc) && /now - menuSince > 2000/.test(navSrc));
  console.log('ok  cloud gaming: Edge-on-Windows identity (headers + page) and hands-off game mode');

  // 12. Multiview: X on World TV channels adds them; 2 channels play at once; sound follows the highlight.
  await page.goto(LAUNCHER);
  await page.click('.tab[data-tab="world"]');
  await page.click('.tile[data-country="SN"]');
  await page.waitForSelector('.tile.channel', { timeout: 20000 });
  await page.focus('.tile.channel >> nth=0');
  await pressBtn(2);                                         // X
  await page.waitForSelector('#mv-open:text("Multiview (1)")');
  assert.match(await page.textContent('#toast'), /added to Multiview \(1\/4\)/);
  // Use local test streams for the playback part.
  const chA = { name: 'Alpha', url: site + '/hls/index.m3u8?a', logo: '', country: 'Testland' };
  const chB = { name: 'Bravo', url: site + '/hls/index.m3u8?b', logo: '', country: 'Testland' };
  await page.evaluate((list) => chrome.storage.local.set({ multiview: list }), [chA, chB]);
  await page.goto(`chrome-extension://${EXT_ID}/multiview.html`);
  await until(() => page.evaluate(() => [...document.querySelectorAll('.cell video')].every((v) => v.currentTime > 1)), 25000, 'both cells playing');
  const muted = () => page.evaluate(() => [...document.querySelectorAll('.cell video')].map((v) => v.muted));
  assert.deepStrictEqual(await muted(), [false, true], 'sound on the highlighted channel only');
  await page.keyboard.press('ArrowRight');
  assert.deepStrictEqual(await muted(), [true, false], 'sound follows the highlight');
  await page.keyboard.press('Enter');
  assert.ok(await page.evaluate(() => document.getElementById('grid').classList.contains('solo')), 'A = full screen');
  await page.keyboard.press('Enter');
  await page.keyboard.press('x');
  await until(async () => (await page.$$('.cell')).length === 1, 3000, 'cell removed');
  assert.deepStrictEqual((await store({ multiview: [] })).multiview.map((c) => c.name), ['Alpha']);
  console.log('ok  Multiview: X adds channels in World TV; 2 play at once, sound follows the D-pad, A full screen, X removes');

  // 13. Send to Deck, end to end through ntfy.sh (what your phone does).
  await page.goto(LAUNCHER);
  const phone = await page.evaluate(() => chrome.runtime.sendMessage({ type: 'deck-phone-set', on: true }));
  assert.match(phone.topic, /^dv-[a-z2-7]{22}$/);
  await until(() => bg(() => chrome.offscreen.hasDocument()), 5000, 'listener running');
  await page.waitForTimeout(2500);                            // let the listener connect
  // (This test server shares its IP with others, so ntfy's free daily quota is sometimes
  // used up here: retry on HTTP 429. At home you have your own allowance.)
  const send = async (text) => {
    for (let i = 0; i < 8; i++) {
      const out = execFileSync('curl', ['-s', '--max-time', '20', '-d', text, `https://ntfy.sh/${phone.topic}`]).toString();
      if (!/"http":429/.test(out)) return out;
      await page.waitForTimeout(1500);
    }
    throw new Error('ntfy.sh quota reached from this server');
  };
  await send(site + '/plain');
  await page.waitForURL(site + '/plain', { timeout: 20000 });
  console.log('ok  Send to Deck: a link sent to your ntfy code opens on the Deck');
  await send('senegal');
  await page.waitForURL(/launcher\.html/, { timeout: 20000 });
  await page.waitForSelector('#search:not([hidden])');
  assert.strictEqual(await page.inputValue('#s-input'), 'senegal');
  assert.ok((await page.$$eval('#s-results .tile .name', (e) => e.map((x) => x.textContent))).includes('Senegal'));
  console.log('ok  Send to Deck: plain words open the launcher search');
  await page.evaluate(() => chrome.runtime.sendMessage({ type: 'deck-phone-set', on: false }));
  await until(async () => !(await bg(() => chrome.offscreen.hasDocument())), 5000, 'listener stopped');

  // 14. Home: first tab, weather and headlines (live data).
  await page.evaluate(() => chrome.storage.local.set({ tab: 'home' }));
  await page.goto(LAUNCHER);
  assert.strictEqual(await page.getAttribute('.tab[aria-selected="true"]', 'data-tab'), 'home');
  await page.waitForSelector('#wx .wx-temp', { timeout: 20000 });
  assert.ok((await page.textContent('#wx')).includes('📍'), 'weather follows where the Deck is (automatic city)');
  await page.waitForSelector('.news-col .headline', { timeout: 20000 });
  const colCounts = () => page.$$eval('.news-col', (c) => c.map((x) => x.querySelectorAll('.headline').length));
  // All three if they arrive within 15 s (the Senegalese feed is the biggest), else at least two.
  const cols = await until(async () => { const c = await colCounts(); return c.every((n) => n > 0) && c; }, 15000, 'all three').catch(() => null)
    || await until(async () => { const c = await colCounts(); return c.filter((n) => n > 0).length >= 2 && c; }, 10000, 'headlines from at least 2 columns');
  console.log(`ok  Home: weather and headlines (${cols.join('/')} from your countries), quick launch`);

  // 15. Multiview everywhere: a website box (that refuses framing) next to a stream box.
  await bg(() => chrome.storage.local.set({ multiview: [] }));
  await page.goto(LAUNCHER);
  await page.click('.tab[data-tab="iplayer"]');
  await page.focus('#panel .tile >> nth=3');                       // BBC One
  await page.keyboard.press('x');
  await page.waitForSelector('#toast:text("BBC One added to Multiview")', { timeout: 5000 });
  assert.deepStrictEqual((await store({ multiview: [] })).multiview.map((m) => [m.kind, m.name]), [['web', 'BBC One']]);
  console.log('ok  X adds any tile (here iPlayer BBC One) to Multiview as a website box');
  await bg((list) => chrome.storage.local.set({ multiview: list }), [
    { kind: 'web', name: 'Framed News', url: site + '/framed' },
    { kind: 'stream', name: 'Alpha', url: site + '/hls/index.m3u8?mv', country: 'Testland' },
  ]);
  await page.goto(`chrome-extension://${EXT_ID}/multiview.html`);
  const webFrame = () => page.frames().find((f) => f.url() === site + '/framed');
  await until(async () => webFrame(), 10000, 'the site loads inside its box despite refusing frames');
  await until(() => webFrame().evaluate(() => document.getElementById('nv').hasAttribute('data-dv-fill') && document.documentElement.classList.contains('dv-tile')), 8000, 'video-only view');
  const fill = await webFrame().evaluate(() => { const r = document.getElementById('nv').getBoundingClientRect(); return [r.width, r.height, innerWidth, innerHeight]; });
  assert.ok(Math.abs(fill[0] - fill[2]) < 2 && Math.abs(fill[1] - fill[3]) < 2, 'the video fills its box: ' + fill);
  await until(() => webFrame().evaluate(() => document.getElementById('nv').muted === false), 6000, 'the highlighted website box has the sound');
  await page.keyboard.press('ArrowRight');
  await until(() => webFrame().evaluate(() => document.getElementById('nv').muted === true), 6000, 'sound moves away from the website box');
  assert.strictEqual(await page.evaluate(() => document.querySelector('.cell video').muted), false, 'the stream box now has the sound');
  const rule = await bg(() => chrome.declarativeNetRequest.getSessionRules().then((r) => r.find((x) => x.id === 8800)));
  assert.ok(rule, 'frame permission is on while Multiview is open');
  await page.keyboard.press('y');
  assert.ok(await page.isVisible('#mv-menu'), 'Y opens the options for the box');
  await page.keyboard.press('Escape');
  await page.goto(LAUNCHER);
  await until(async () => !(await bg(() => chrome.declarativeNetRequest.getSessionRules().then((r) => r.some((x) => x.id === 8800)))), 5000, 'frame permission off after leaving');
  console.log('ok  Multiview website box: loads even when the site refuses frames, video fills the box, sound follows the D-pad; permission removed after');

  // 16. Quick menu on a website (Menu): opens, keyboard/controller moves, "Add to Multiview" works.
  await bg(() => chrome.storage.local.set({ multiview: [] }));
  await page.goto(site + '/plain');
  await page.waitForTimeout(800);
  await page.evaluate(() => document.dispatchEvent(new Event('deckvideo-open-quick')));
  const qVisible = () => page.evaluate(() => [...document.querySelectorAll('div[data-deckvideo]')].some((d) => d.style.inset === '0px 0px 0px auto' && d.style.display === 'block'));
  await until(qVisible, 3000, 'quick menu open');
  await page.keyboard.press('ArrowDown');                    // -> Add to Multiview
  await page.keyboard.press('Enter');
  await until(async () => (await store({ multiview: [] })).multiview.length === 1, 3000, 'page added to Multiview');
  assert.strictEqual((await store({ multiview: [] })).multiview[0].url, site + '/plain');
  assert.ok(!(await qVisible()), 'menu closes after choosing');
  console.log('ok  quick menu on a site (Menu): opens as a side panel; "Add to Multiview" adds the page');

  // 17. Haptics, keeping your place, page jump.
  await page.goto(LAUNCHER);
  await page.evaluate(() => chrome.storage.local.set({ sites: [{ name: 'Local plain', url: location.origin.replace(/.*/, '') + 'about:blank' }] }));
  await bg((u) => chrome.storage.local.set({ sites: [{ name: 'Local plain', url: u }], tab: 'mine' }), site + '/plain');
  await page.goto(LAUNCHER);
  await page.waitForSelector('#mine-grid .tile[data-i="0"]');
  await page.evaluate(() => { window.__rumble = []; });
  await pressBtn(15);                                        // D-pad right: highlight moves
  assert.ok((await page.evaluate(() => window.__rumble.length)) > 0, 'a haptic tick when the highlight moves');
  await page.focus('#mine-grid .tile[data-i="0"]');
  await page.keyboard.press('Enter');
  await page.waitForURL(site + '/plain');
  await page.goBack();
  await until(() => page.evaluate((u) => document.activeElement && document.activeElement.dataset.url === u, site + '/plain'), 5000, 'back on the same tile');
  console.log('ok  haptic tick on movement; coming back from a site lands on the same tile');
  await page.click('.tab[data-tab="world"]');
  await page.waitForTimeout(500);
  const before = await page.evaluate(() => document.getElementById('panel').scrollTop);
  await pressBtn(7);                                         // RT: page down
  await page.waitForTimeout(600);
  assert.ok((await page.evaluate(() => document.getElementById('panel').scrollTop)) > before + 100, 'RT jumps a page down');
  console.log('ok  LT/RT jump a page in long lists');

  assert.deepStrictEqual(errors, [], 'no page errors');
  await ctx.close();
  server.close(); otherServer.close();
  fs.rmSync(MEDIA, { recursive: true, force: true });
  console.log('\nAll feature checks passed.');
})().catch((e) => { console.error(e); process.exit(1); });
