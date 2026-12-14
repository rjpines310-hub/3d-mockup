// Dev helper: screenshot any garment template.  node scripts/shot-garment.mjs <template> <form: ghost|hanger> [outDir]
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync } from 'node:fs';
const [ID = 'hoodie-pullover', FORM = 'ghost', OUT = '.data/shots'] = process.argv.slice(2);
mkdirSync(OUT, { recursive: true });
const exe = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync);
const browser = await chromium.launch({ executablePath: exe, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1500, height: 1000 } });
page.on('pageerror', (e) => console.log('pageerror', e.message));
await page.goto('http://127.0.0.1:5173/studio', { waitUntil: 'networkidle' });
await page.waitForFunction(() => window.__loomcad?.bridge?.panelMesh, null, { timeout: 30000 });
await page.evaluate(([id, f, c]) => { const s = window.__loomcad.store.getState(); s.setTemplate(id); if (c) s.setCut(c); s.setViewport({ presentation: f }); }, [ID, FORM, process.env.CUT]);
await page.waitForFunction(() => window.__loomcad.store.getState().drapeStatus === 'live', null, { timeout: 120000 }).catch(() => console.log('drape not live'));
console.log('template', await page.evaluate(() => window.__loomcad.store.getState().doc.garmentTemplateId));
await page.waitForTimeout(3000);
for (const v of process.env.VIEWS?.split(',') ?? ['front', 'left', 'back', 'three-quarter']) {
  await page.evaluate((v) => window.__loomcad.store.getState().requestView(v), v);
  await page.waitForTimeout(2500);
  const box = await page.locator('canvas').first().boundingBox();
  await page.screenshot({ path: `${OUT}/${ID}-${FORM}${process.env.CUT ? '-' + process.env.CUT : ''}-${v}.png`, clip: box });
}
await browser.close();
