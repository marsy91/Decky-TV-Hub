// Smoke test: loads the real extension in Chromium and drives the launcher
// with a simulated controller.  Run: node tests/smoke.js
const path = require('path');
const http = require('http');
const assert = require('assert');
const { chromium } = require('playwright');

const EXT = path.resolve(__dirname, '..', 'extension');
// The extension ID comes from the "key" in manifest.json (works for any build).
const EXT_ID = (() => {
  const key = Buffer.from(JSON.parse(require('fs').readFileSync(path.join(EXT, 'manifest.json'), 'utf8')).key, 'base64');
  return require('crypto').createHash('sha256').update(key).digest('hex').slice(0, 32)
    .replace(/[0-9a-f]/g, (c) => 'abcdefghijklmnop'[parseInt(c, 16)]);
})();

const PAD_SCRIPT = `
  window.__pad = { connected: true, index: 0, mapping: 'standard', axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) };
  navigator.getGamepads = () => [window.__pad];
`;
const BTN = { A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7, UP: 12, DOWN: 13, LEFT: 14, RIGHT: 15 };

(async () => {
  // A second "site" (localhost vs 127.0.0.1 count as different sites) plays the ad network.
  const adServer = http.createServer((req, res) => {
    res.setHeader('content-type', 'text/html');
    if (req.url === '/player') {               // an embedded player from another site, with its own ads
      return res.end(`<video id="v" width="300" height="150"></video>
        <div id="frame-ad" style="position:fixed;top:10px;left:10px;z-index:50;width:200px;height:80px;background:#f0f">
          <a href="${site}/prize">WIN A PRIZE</a></div>
        <button id="selfnav" onclick="location.href='${site}/server2'">player hands over to its video server</button>`);
    }
    if (req.url === '/adframe') {
      return res.end(`<button id="ad" onclick="top.location.href = location.origin + '/ad4'">ad in a frame</button>`);
    }
    res.end(`<h1>Other site ${req.url}</h1>`);
  }).listen(0);
  const other = `http://localhost:${adServer.address().port}`;

  const server = http.createServer((req, res) => {
    res.setHeader('content-type', 'text/html');
    if (req.url === '/hijack') {
      return res.end(`<h1>Redirect test</h1>
        <button id="hijack" onclick="location.href='${other}/ad1'">button that redirects</button>
        <a id="sneaky" href="/same">same-site link</a>
        <button id="timed" onclick="setTimeout(() => location.replace('${other}/ad3'), 50)">timed redirect</button>
        <button id="same" onclick="location.href='/next'">same-site move</button>
        <a id="real" href="${other}/chosen">link to another site</a>
        <iframe id="frame" src="${other}/adframe" width="300" height="80"></iframe>
        <script>
          document.getElementById('sneaky').addEventListener('click', (e) => { e.preventDefault(); location.assign('${other}/ad2'); });
        </script>`);
    }
    if (req.url === '/dialogs') {
      return res.end(`<h1>Dialog test</h1>
        <script>
          window.results = {};
          results.alert = String(alert('You won!'));
          results.confirm = confirm('Sure?');
          results.prompt = prompt('Name?');
          Notification.requestPermission().then((p) => { results.notif = p; });
          window.addEventListener('beforeunload', (e) => { e.preventDefault(); e.returnValue = 'x'; });
          window.onbeforeunload = () => 'Leave site?';
          results.obu = window.onbeforeunload;
        </script>
        <iframe id="pf" src="${other}/player" allowfullscreen width="400" height="220"></iframe>`);
    }
    if (req.url === '/overlay') {
      return res.end(`<h1>Overlay test</h1>
        <header id="menu" style="position:fixed;top:0;left:0;right:0;height:40px;background:#222">
          <a href="/home">Home</a> <a href="/films">Films</a> <a href="/tv">TV</a></header>
        <video id="vid" width="400" height="220" controls></video>
        <div id="banner" class="ad_728x90_container">banner ad</div>
        <div id="player" style="position:fixed;right:0;bottom:0;width:320px;height:180px">
          <iframe src="${other}/embed" allowfullscreen width="320" height="180"></iframe></div>
        <script>
          setTimeout(() => {
            const b = document.createElement('div');
            b.id = 'deals';
            b.style.cssText = 'position:fixed;top:30%;right:20px;width:260px;height:120px;z-index:99999;background:#29f';
            b.innerHTML = '<a href="${other}/deals">UK HOT DEALS - Vouchers</a><a href="${other}/x"><img alt=""></a><span>x</span>';
            document.body.appendChild(b);
            const o = document.createElement('a');
            o.id = 'clickjack'; o.href = '${other}/ad';
            o.style.cssText = 'position:fixed;inset:0;z-index:2147483000;opacity:0';
            document.body.appendChild(o);
          }, 400);
        </script>`);
    }
    if (req.url === '/popup') {
      return res.end(`<h1>Pop-up test</h1>
        <button id="open" onclick="window.__r = window.open('/ad', '_blank')">window.open</button>
        <a id="blank" href="/next" target="_blank">new-tab link</a>`);
    }
    res.end(`<h1>Test site ${req.url}</h1><a href="/next">next</a>`);
  }).listen(0);
  const site = `http://127.0.0.1:${server.address().port}`;

  const ctx = await chromium.launchPersistentContext('', {
    headless: true,
    channel: 'chromium', // full Chromium headless; needed for extensions
    viewport: { width: 1280, height: 800 },
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
  });
  await ctx.addInitScript(PAD_SCRIPT);
  const page = ctx.pages()[0] || await ctx.newPage(); // reuse the startup tab: the app is single-tab

  const press = async (name) => {
    await page.evaluate((i) => { window.__pad.buttons[i].pressed = true; }, BTN[name]);
    await page.waitForTimeout(130);
    await page.evaluate((i) => { window.__pad.buttons[i].pressed = false; }, BTN[name]);
    await page.waitForTimeout(130);
  };
  // Y opens the options menu; move down with the D-pad to the option and press A.
  const chooseOption = async (label) => {
    await press('Y');
    await page.waitForSelector('#options:not([hidden])');
    for (let i = 0; i < 12; i++) {
      if ((await page.evaluate(() => document.activeElement.textContent)).includes(label)) break;
      await press('DOWN');
    }
    assert.ok((await page.evaluate(() => document.activeElement.textContent)).includes(label), 'option ' + label);
    await press('A');
  };
  const active = () => page.evaluate(() => {
    const el = document.activeElement;
    return el.id || el.dataset.i !== undefined && 'tile' + el.dataset.i || el.textContent.trim();
  });
  const tiles = () => page.$$eval('#mine-grid .tile:not(.add) .name', (els) => els.map((e) => e.textContent));

  // 1. The fixed key gives the ID install.sh uses.
  await page.goto(`chrome-extension://${EXT_ID}/launcher.html`);
  await page.waitForSelector('.tab[data-tab="home"][aria-selected="true"]'); // fresh install opens on Home
  await page.click('.tab[data-tab="mine"]');
  await page.waitForSelector('#add');
  assert.deepStrictEqual(await tiles(), []);
  assert.strictEqual(await active(), 'add');
  console.log('ok  launcher opens at the fixed extension ID, empty, "Add site" focused');

  // 2. Add a site with the controller (typing stands in for the Steam keyboard).
  const addSite = async (name, url) => {
    await press('A');
    assert.strictEqual(await active(), 'f-url');
    await page.fill('#f-name', name);
    await page.fill('#f-url', url);
    await press('DOWN');            // Address -> Save
    assert.strictEqual(await active(), 'Save');
    await press('A');
    await page.waitForSelector('#editor[hidden]', { state: 'attached' });
  };
  await addSite('Local test', site);
  await press('RIGHT');             // from the new tile to "Add site"
  await addSite('', 'example.com');
  assert.deepStrictEqual(await tiles(), ['Local test', 'example.com']);
  console.log('ok  two sites added; blank name falls back to the address');

  // 3. Bad address shows an error and keeps the editor open.
  await press('RIGHT');
  await press('A');
  await page.fill('#f-url', 'not a url');
  await press('DOWN');
  await press('A');
  assert.match(await page.textContent('#f-error'), /doesn't look right/);
  await press('B');
  assert.ok(await page.$('#editor[hidden]'));
  console.log('ok  invalid address rejected, B closes the editor');

  // 4. Reorder with LT/RT, then Y options: Edit, Delete.
  await press('LEFT');              // -> example.com
  await press('LT');
  assert.deepStrictEqual(await tiles(), ['example.com', 'Local test']);
  assert.strictEqual(await active(), 'tile0');
  await chooseOption('Edit');
  assert.strictEqual(await active(), 'f-name');
  await page.click('#f-delete');
  assert.deepStrictEqual(await tiles(), ['Local test']);
  console.log('ok  LT moves a tile; Y options menu: Edit, then Delete removes');

  // 4b. Tabs: RB/LB switch, built-in tabs come from catalog.json, Y adds to My sites.
  const selectedTab = () => page.$eval('.tab[aria-selected="true"]', (e) => e.textContent);
  const tabNames = await page.$$eval('.tab', (els) => els.map((e) => e.textContent));
  for (const t of ['⌂ Home', 'My sites', 'iPlayer', 'YouTube', 'Live TV', 'Films', 'Games', 'World TV', '⚙ Settings']) {
    assert.ok(tabNames.includes(t), 'tab ' + t);
  }
  await page.click('.tab[data-tab="iplayer"]');
  assert.strictEqual(await selectedTab(), 'iPlayer');
  assert.strictEqual(await page.$$eval('#panel .tile', (els) => els.length), 14);
  await page.waitForTimeout(300);
  await press('DOWN');              // iPlayer home -> BBC One (first live channel)
  assert.strictEqual(await page.evaluate(() => document.activeElement.dataset.name), 'BBC One');
  await chooseOption('Add to My sites');
  assert.match(await page.textContent('#toast'), /Added BBC One/);
  // RB walks through every tab in order and wraps round.
  const start = tabNames.indexOf('iPlayer');
  for (let k = 1; k <= tabNames.length; k++) {
    await press('RB');
    assert.strictEqual(await selectedTab(), tabNames[(start + k) % tabNames.length]);
  }
  await page.click('.tab[data-tab="mine"]');
  assert.deepStrictEqual(await tiles(), ['Local test', 'BBC One']);
  await press('LB');
  assert.strictEqual(await selectedTab(), tabNames[(tabNames.indexOf('My sites') - 1 + tabNames.length) % tabNames.length]);
  await page.click('.tab[data-tab="world"]');
  await page.waitForTimeout(300);
  await press('UP');                // from the first tile up into the tab bar
  assert.strictEqual(await page.evaluate(() => document.activeElement.className), 'tab');
  assert.strictEqual(await page.evaluate(() => document.activeElement.textContent), 'World TV'); // lands on the selected tab
  await press('LEFT');
  await press('A');
  assert.strictEqual(await selectedTab(), tabNames[tabNames.indexOf('World TV') - 1]);
  // Back to My sites and drop the pinned tile so later steps see one site.
  await page.click('.tab[data-tab="mine"]');
  assert.strictEqual(await selectedTab(), 'My sites');
  await page.waitForTimeout(300);
  await press('RIGHT');
  assert.strictEqual(await page.evaluate(() => document.activeElement.dataset.i), '1'); // the pinned BBC One tile
  await chooseOption('Delete');
  await page.waitForTimeout(300);
  assert.deepStrictEqual(await tiles(), ['Local test']);
  console.log('ok  tabs switch with LB/RB and the tab bar; Y options adds a channel to My sites / deletes it');

  // 5. Sites survive a reload.
  await page.reload();
  await page.waitForSelector('.tile[data-i="0"]');
  assert.deepStrictEqual(await tiles(), ['Local test']);
  console.log('ok  saved sites persist');

  // 6. Opening a site, nav.js runs there, and the background sends you home.
  await press('A');
  await page.waitForURL(site + '/');
  await page.waitForFunction(() => document.querySelectorAll('div[style*="2147483647"]').length >= 2);
  console.log('ok  A opens the site and the navigation script is injected');
  await page.goBack();
  await page.waitForSelector('.tile[data-i="0"]');
  await page.evaluate(() => chrome.runtime.sendMessage({ type: 'deck-home' })).catch(() => {}); // the page reloads under us
  await page.waitForURL(/launcher\.html$/); await page.waitForSelector('.tile');
  assert.ok(page.url().endsWith('/launcher.html'));
  console.log('ok  "go home" message returns the tab to the launcher');

  // 7. Pop-ups: window.open does nothing, new-tab links stay in the page,
  //    and any new tab that still appears is closed by the background script.
  await page.goto(site + '/popup');
  await page.click('#open');                       // a real (trusted) click, like the trackpad
  await page.waitForTimeout(500);
  assert.strictEqual(await page.evaluate(() => window.__r), null);
  assert.strictEqual(ctx.pages().length, 1);
  assert.ok(await page.isVisible('text=POP-UP BLOCKED'));
  console.log('ok  window.open pop-up blocked, notice shown');
  await page.click('#blank');
  await page.waitForURL(site + '/next');
  assert.strictEqual(ctx.pages().length, 1);
  console.log('ok  "new tab" link opens in the same page');
  await page.goBack();
  const extra = await ctx.newPage().catch(() => null);
  if (extra) await extra.waitForEvent('close', { timeout: 3000 }).catch(() => {});
  await page.waitForTimeout(300);
  assert.strictEqual(ctx.pages().length, 1);
  await page.waitForSelector('text=POP-UP BLOCKED');
  console.log('ok  a new tab that slips through is closed straight away');

  // 8. Redirects: scripts can't send the page to another site; your own choices still work.
  const hijack = site + '/hijack';
  const stays = async (sel, what) => {
    await page.goto(hijack);
    await page.click(sel);                         // real click: the hijack runs in the page's handler
    await page.waitForTimeout(600);
    assert.strictEqual(page.url(), hijack, what + ' should be blocked');
    assert.ok(await page.isVisible('text=REDIRECT BLOCKED'), what + ' notice');
  };
  await stays('#hijack', 'button that sets location.href');
  await stays('#sneaky', 'link whose click handler redirects elsewhere');
  await stays('#timed', 'timed location.replace');
  console.log('ok  script redirects to another site are cancelled (button, hijacked link, timer)');

  await page.goto(hijack);
  assert.strictEqual(await page.getAttribute('#frame', 'sandbox'), null, 'frames are never sandboxed');
  await page.frameLocator('#frame').locator('#ad').click();  // ad frame does top.location = ...
  await page.waitForURL(hijack, { timeout: 8000 });          // ...and the app takes you straight back
  await page.waitForTimeout(1500);
  assert.strictEqual(page.url(), hijack, 'back on the page after the ad frame redirect');
  await page.waitForSelector('text=REDIRECT BLOCKED', { timeout: 5000 });
  console.log('ok  an ad frame redirect is undone straight away (frames are not sandboxed)');

  await page.goto(hijack);
  await page.click('#same');
  await page.waitForURL(site + '/next');
  console.log('ok  moving around the same site still works');

  await page.goto(hijack);
  await page.click('#real');
  await page.waitForURL(other + '/chosen');
  await page.waitForTimeout(2000);
  assert.strictEqual(page.url(), other + '/chosen', 'a link you chose is not undone');
  console.log('ok  clicking a link to another site still works');

  await page.goto(hijack);
  await page.evaluate(() => document.getElementById('real').click()); // a script "click" = not you
  await page.waitForTimeout(500);
  assert.strictEqual(page.url(), hijack);
  await page.evaluate(() => {                                          // what nav.js does on A
    const a = document.getElementById('real');
    a.setAttribute('data-deckvideo-chosen', String(Date.now()));
    a.click();
  });
  await page.waitForURL(other + '/chosen');
  await page.waitForTimeout(2000);
  assert.strictEqual(page.url(), other + '/chosen', 'a link you chose is not undone');
  console.log('ok  scripted link clicks are blocked, but the link you press A on goes through');

  // 8b. In-page ads: EasyList element hiding + the floating-ad cleaner.
  await page.goto(site + '/overlay');
  await page.waitForTimeout(1500);
  const present = (id) => page.evaluate((i) => !!document.getElementById(i), id);
  assert.strictEqual(await present('deals'), false, '"hot deals" bubble removed');
  assert.strictEqual(await present('clickjack'), false, 'invisible full-screen ad link removed');
  assert.strictEqual(await page.isVisible('#banner'), false, 'EasyList hides the banner');
  assert.ok(await present('menu') && await page.isVisible('#menu'), 'site menu kept');
  assert.ok(await present('player'), 'embedded player kept');
  assert.ok(await page.isVisible('#vid'), 'video kept');
  console.log('ok  floating ad bubble, click-jack overlay and banner removed; menu, player and video kept');

  // 8c. Dialog boxes, notification prompts, and ads inside an embedded player.
  let dialogs = 0;
  const onDialog = (d) => { dialogs++; d.dismiss().catch(() => {}); };
  page.on('dialog', onDialog);
  await page.goto(site + '/dialogs');
  await page.waitForTimeout(1500);
  const r = await page.evaluate(() => window.results);
  assert.strictEqual(dialogs, 0, 'no dialog boxes shown');
  assert.deepStrictEqual(r, { alert: 'undefined', confirm: false, prompt: null, notif: 'denied', obu: null });
  console.log('ok  alert/confirm/prompt, "Leave site?" and "Allow notifications?" are all blocked');
  const player = page.frames().find((f) => f.url().endsWith('/player'));
  assert.ok(player, 'player frame loaded');
  assert.strictEqual(await player.evaluate(() => !!document.getElementById('frame-ad')), false, 'ad inside player removed');
  assert.ok(await player.evaluate(() => !!document.getElementById('v')), 'player video kept');
  assert.strictEqual(await page.getAttribute('#pf', 'sandbox'), null, 'player not sandboxed');
  await page.frameLocator('#pf').locator('#selfnav').click();
  await page.waitForTimeout(1000);
  const playerNow = page.frames().find((f) => f.parentFrame());
  assert.ok(playerNow.url().endsWith('/server2'), 'player may load its video server: ' + playerNow.url());
  assert.ok(page.url().endsWith('/dialogs'), 'page itself stays put');
  page.off('dialog', onDialog);
  console.log('ok  player frames load normally (no sandbox, can hand over to their video server); pinned ads inside them removed');

  // 9. Ad-network rules (EasyList) and the bounce-back page.
  await page.goto(`chrome-extension://${EXT_ID}/launcher.html`);
  const outcome = (req) => page.evaluate((r) => chrome.declarativeNetRequest.testMatchOutcome(r)
    .then((o) => o.matchedRules.map((m) => m.ruleId)), req);
  assert.ok((await outcome({ url: 'https://popads.net/', type: 'main_frame' })).length, 'popads page redirected');
  assert.ok((await outcome({ url: 'https://securepubads.g.doubleclick.net/tag/js/gpt.js', type: 'script', initiator: 'https://example.com' })).length, 'doubleclick script blocked');
  assert.deepStrictEqual(await outcome({ url: 'https://www.youtube.com/watch?v=x', type: 'main_frame' }), [1]); // only the allow rule
  assert.deepStrictEqual(await outcome({ url: 'https://rr1.googlevideo.com/videoplayback', type: 'media', initiator: 'https://www.youtube.com' }), []);
  console.log('ok  ad networks blocked (EasyList rules); video hosts untouched');

  // Pretend localhost is an ad network, then follow a link there: it must bounce back.
  await page.evaluate(() => chrome.declarativeNetRequest.updateDynamicRules({
    addRules: [{ id: 9001, priority: 2, action: { type: 'redirect', redirect: { extensionPath: '/blocked.html' } },
      condition: { requestDomains: ['localhost'], resourceTypes: ['main_frame'] } }],
  }));
  await page.goto(hijack);
  await page.click('#real');
  await page.waitForURL(/blocked\.html/);
  await page.waitForURL(hijack, { timeout: 5000 });
  console.log('ok  landing on an ad network bounces straight back to the page you were on');
  await page.goto(`chrome-extension://${EXT_ID}/launcher.html`);
  await page.evaluate(() => chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: [9001] }));

  // 10. Per-site shield switch (R3 on a site / Shield button in the edit box).
  const shield = (off) => page.evaluate((o) => chrome.runtime.sendMessage({ type: 'deck-shield-set', site: '127.0.0.1', off: o }), off);
  await page.goto(`chrome-extension://${EXT_ID}/launcher.html`);
  await shield(true);
  assert.ok((await outcome({ url: site + '/', type: 'main_frame' })).includes(1000), 'ad-list exception added for the site');
  await page.reload();
  await page.waitForSelector('.tile[data-i="0"]');
  assert.ok(await page.isVisible('.tile[data-i="0"] .shield-badge'), 'SHIELD OFF badge on the tile');
  assert.strictEqual(await page.textContent('#shield'), 'On · 1 off');

  await page.goto(hijack);
  await page.waitForTimeout(400);
  await page.click('#hijack');                     // with the shield off, the site may redirect
  await page.waitForURL(other + '/ad1', { timeout: 5000 });
  await page.waitForTimeout(2000);
  assert.strictEqual(page.url(), other + '/ad1', 'not sent back with the shield off');
  await page.goto(site + '/overlay');
  await page.waitForTimeout(1500);
  assert.strictEqual(await present('deals'), true, 'cleaner off');
  assert.strictEqual(await page.isVisible('#banner'), true, 'ad hiding off');
  assert.strictEqual(await page.evaluate(() => window.open('about:blank') !== null), true, 'window.open works again');
  await page.waitForTimeout(500);
  assert.strictEqual(ctx.pages().length, 1, 'but a new window still can\'t trap you');
  // The instant flag: on this (second) load the guard never armed at all.
  assert.strictEqual(await page.evaluate(() => localStorage.getItem('deckvideo-shield')), 'off');
  console.log('ok  shield off for one site: its redirects, pop-up calls and ads go through; badge and count in the launcher');

  await page.goto(`chrome-extension://${EXT_ID}/launcher.html`);
  await shield(false);
  await stays('#hijack', 'redirect with the shield back on');
  await page.goto(site + '/overlay');
  await page.waitForTimeout(1500);
  assert.strictEqual(await present('deals'), false, 'cleaner back on');
  assert.strictEqual(await page.isVisible('#banner'), false, 'ad hiding back on');
  assert.strictEqual(await page.evaluate(() => localStorage.getItem('deckvideo-shield')), null, 'flag cleared');
  console.log('ok  shield back on: blocking returns');

  await page.waitForTimeout(800);
  await page.screenshot({ path: path.join(__dirname, '..', 'screenshots', 'launcher.png') }).catch(() => {});
  await ctx.close();
  server.close();
  adServer.close();
  console.log('\nAll checks passed.');
})().catch((e) => { console.error(e); process.exit(1); });
