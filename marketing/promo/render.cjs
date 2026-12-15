// Renders every frame in promo.html to PNG (2x) in marketing/promo/out.
//   NODE_PATH=$(npm root -g) node marketing/promo/render.cjs
const path = require('node:path');
const fs = require('node:fs');
const { chromium } = require('playwright');

(async () => {
  const dir = __dirname;
  const out = path.join(dir, 'out');
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 2100, height: 1200 }, deviceScaleFactor: 2 });
  await page.goto('file://' + path.join(dir, 'promo.html'));
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);
  const ids = await page.$$eval('.frame', (els) => els.map((e) => e.dataset.id));
  for (const id of ids) {
    const el = await page.$(`.frame[data-id="${id}"]`);
    const transparent = id.includes('cutout');
    await el.screenshot({ path: path.join(out, `${id}.png`), omitBackground: transparent });
    console.log('wrote', `${id}.png`);
  }
  await browser.close();
})();
