// Dev helper: screenshot the studio garment from several views.  node scripts/shot-side.mjs <outDir> [tag]
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync } from 'node:fs';
const OUT = process.argv[2] ?? '.data/shots';
const TAG = process.argv[3] ?? 'now';
mkdirSync(OUT, { recursive: true });
const exe = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync);
const browser = await chromium.launch({ executablePath: exe, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1500, height: 1000 } });
await page.goto('http://127.0.0.1:5173/studio', { waitUntil: 'networkidle' });
await page.waitForFunction(() => window.__loomcad?.bridge?.panelMesh, null, { timeout: 30000 });
await page.waitForTimeout(4000);
if (process.env.CUT) {
  await page.evaluate((c) => window.__loomcad.store.getState().setCut(c), process.env.CUT);
  await page.waitForTimeout(1500);
}
if (process.env.FORM) {
  await page.evaluate((f) => window.__loomcad.store.getState().setViewport({ presentation: f }), process.env.FORM);
  await page.waitForTimeout(1500);
}
if (process.env.NOCLOTH) await page.evaluate(() => window.__loomcad.store.getState().setViewport({ cloth: false }));
// Wait for the cloth drape to settle.
if (!process.env.NOCLOTH) await page.waitForFunction(() => window.__loomcad.store.getState().drapeStatus === "live", null, { timeout: 90000 }).catch(() => console.log("drape not live"));
await page.waitForTimeout(2500);
await page.waitForTimeout(1500);
for (const v of ['left', 'front', 'three-quarter']) {
  await page.evaluate((v) => window.__loomcad.store.getState().requestView(v), v);
  await page.waitForTimeout(2500);
  const box = await page.locator('canvas').first().boundingBox();
  await page.screenshot({ path: `${OUT}/${TAG}-${v}.png`, clip: box });
}
// Elevated three-quarter (looking down at the shoulders and neck).
await page.evaluate(() => { const d = [0.75, 0.8, 0.45]; const k = 2.05 / Math.hypot(...d); return window.__loomcad.bridge.controls.setLookAt(d[0] * k, d[1] * k, d[2] * k, 0, 0, 0, false); });
await page.waitForTimeout(2500);
{ const box = await page.locator('canvas').first().boundingBox(); await page.screenshot({ path: `${OUT}/${TAG}-elevated.png`, clip: box }); }
// Close-up of the neck from above-front.
await page.evaluate(() => window.__loomcad.bridge.controls.setLookAt(0.25, 0.75, 0.55, 0, 0.3, 0, false));
await page.waitForTimeout(2000);
{ const box = await page.locator('canvas').first().boundingBox(); await page.screenshot({ path: `${OUT}/${TAG}-neck.png`, clip: box }); }
for (const [name, cam] of [['hem', [0.2, -0.2, 0.55, 0.15, -0.36, 0.1]], ['cuff', [0.75, 0.1, 0.55, 0.3, 0.02, 0]], ['corner', [0.45, 0.62, 0.05, 0.1, 0.36, -0.02]]]) {
  await page.evaluate((c) => window.__loomcad.bridge.controls.setLookAt(...c, false), cam);
  await page.waitForTimeout(2000);
  const box = await page.locator('canvas').first().boundingBox();
  await page.screenshot({ path: `${OUT}/${TAG}-${name}.png`, clip: box });
}
await browser.close();
