// Renders the app icon and Steam library artwork from art/icon.svg.
//   node art/render.js        (needs Playwright + Chromium)
// Outputs:
//   extension/icons/icon-{16,32,48,128,256,512}.png  (browser, desktop menu, Steam icon)
//   art/steam/capsule.png  600x900   library cover
//   art/steam/wide.png     920x430   wide cover / recent games
//   art/steam/hero.png     1920x620  game page background
//   art/steam/logo.png     1280x400  logo over the background (transparent)
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const svg = fs.readFileSync(path.join(__dirname, 'icon.svg'), 'utf8');
const svgUrl = 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64');
const font = (w) => 'data:font/woff2;base64,' +
  fs.readFileSync(path.join(ROOT, 'extension', 'fonts', `orbitron-${w}.woff2`)).toString('base64');

const CSS = `
  @font-face { font-family: Orbitron; font-weight: 700; src: url(${font(700)}); }
  @font-face { font-family: Orbitron; font-weight: 900; src: url(${font(900)}); }
  * { margin: 0; box-sizing: border-box; }
  html, body { width: 100%; height: 100%; overflow: hidden; }
  .bg {
    position: absolute; inset: 0;
    background:
      radial-gradient(ellipse at 15% -10%, rgba(0,229,255,.28), transparent 55%),
      radial-gradient(ellipse at 105% 115%, rgba(255,43,214,.26), transparent 55%),
      linear-gradient(180deg, #0a1a2e, #03060c);
  }
  .grid {
    position: absolute; left: -50%; right: -50%; bottom: -5%; height: 50%;
    background-image: linear-gradient(rgba(0,229,255,.35) 2px, transparent 2px),
                      linear-gradient(90deg, rgba(0,229,255,.35) 2px, transparent 2px);
    background-size: 80px 80px; transform: perspective(500px) rotateX(62deg); transform-origin: bottom;
    -webkit-mask-image: linear-gradient(to top, #000 10%, transparent 90%);
  }
  .scan { position: absolute; inset: 0; background: repeating-linear-gradient(180deg, rgba(255,255,255,.035) 0 2px, transparent 2px 5px); }
  .title { font-family: Orbitron; font-weight: 900; color: #dff9ff; letter-spacing: .1em; text-transform: uppercase;
           text-shadow: 0 0 24px rgba(0,229,255,.8), 0 0 4px rgba(0,229,255,.9); white-space: nowrap; }
  .title span { color: #00e5ff; }
  .sub { font-family: Orbitron; font-weight: 700; color: #6fd6ea; letter-spacing: .4em; text-transform: uppercase; white-space: nowrap; }
  .center { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; }
`;

const page = (body, transparent) => `<!doctype html><html><head><style>${CSS}
  ${transparent ? 'html,body{background:transparent}' : ''}</style></head><body>${body}</body></html>`;

const ART = {
  capsule: [600, 900, page(`
    <div class="bg"></div><div class="grid"></div><div class="scan"></div>
    <div class="center" style="gap:46px;padding-bottom:60px">
      <img src="${svgUrl}" width="330" height="330" style="filter:drop-shadow(0 0 30px rgba(0,229,255,.45))">
      <div class="title" style="font-size:62px">Decky<span>//</span>TV Hub</div>
      <div class="sub" style="font-size:20px;margin-top:-26px">Media terminal</div>
    </div>`)],
  wide: [920, 430, page(`
    <div class="bg"></div><div class="grid"></div><div class="scan"></div>
    <div class="center" style="flex-direction:row;gap:40px">
      <img src="${svgUrl}" width="250" height="250" style="filter:drop-shadow(0 0 24px rgba(0,229,255,.45))">
      <div><div class="title" style="font-size:66px">Decky<span>//</span>TV Hub</div>
      <div class="sub" style="font-size:20px;margin-top:14px">Media terminal</div></div>
    </div>`)],
  hero: [1920, 620, page(`<div class="bg"></div><div class="grid" style="height:70%"></div><div class="scan"></div>`)],
  logo: [1280, 400, page(`
    <div class="center" style="flex-direction:row;gap:44px">
      <img src="${svgUrl}" width="260" height="260" style="filter:drop-shadow(0 0 24px rgba(0,229,255,.5))">
      <div class="title" style="font-size:96px">Decky<span>//</span>TV Hub</div>
    </div>`, true)],
};

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ deviceScaleFactor: 1 });
  const p = await ctx.newPage();

  fs.mkdirSync(path.join(ROOT, 'extension', 'icons'), { recursive: true });
  for (const size of [16, 32, 48, 128, 256, 512]) {
    await p.setViewportSize({ width: size, height: size });
    await p.setContent(page(`<img src="${svgUrl}" width="${size}" height="${size}" style="display:block">`, true));
    await p.screenshot({ path: path.join(ROOT, 'extension', 'icons', `icon-${size}.png`), omitBackground: true });
  }

  fs.mkdirSync(path.join(__dirname, 'steam'), { recursive: true });
  for (const [name, [w, h, html]] of Object.entries(ART)) {
    await p.setViewportSize({ width: w, height: h });
    await p.setContent(html);
    await p.evaluate(() => document.fonts.ready);
    // Longer app names: shrink the title until it fits inside the image.
    await p.evaluate(() => {
      for (const t of document.querySelectorAll('.title')) {
        let size = parseFloat(getComputedStyle(t).fontSize);
        while (t.getBoundingClientRect().right > innerWidth - 30 && size > 18) { size -= 2; t.style.fontSize = size + 'px'; }
      }
    });
    await p.waitForTimeout(200);
    await p.screenshot({ path: path.join(__dirname, 'steam', `${name}.png`), omitBackground: name === 'logo' });
  }
  await browser.close();
  console.log('Rendered icons and Steam artwork.');
})();
