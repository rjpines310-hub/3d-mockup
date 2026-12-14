// Dev helper: close-ups (hem, side seam, shoulder, neck).  node scripts/shot-closeups.mjs <tag> [template]
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync } from 'node:fs';
const [TAG = 'c', ID = 'tshirt-classic'] = process.argv.slice(2);
const OUT = '.data/shots';
mkdirSync(OUT, { recursive: true });
const exe = ['C:/Program Files/Google/Chrome/Application/chrome.exe'].find(existsSync);
const browser = await chromium.launch({ executablePath: exe, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1500, height: 1000 } });
page.on('pageerror', (e) => console.log('pageerror', e.message));
await page.goto('http://127.0.0.1:5173/studio', { waitUntil: 'networkidle' });
await page.waitForFunction(() => window.__loomcad?.bridge?.panelMesh, null, { timeout: 30000 });
if (ID !== 'tshirt-classic') await page.evaluate((id) => window.__loomcad.store.getState().setTemplate(id), ID);
await page.waitForFunction(() => window.__loomcad.store.getState().drapeStatus === 'live', null, { timeout: 120000 }).catch(() => console.log('drape not live'));
await page.waitForTimeout(3000);
const cams = { hem: [0.12, -0.2, 0.7, 0.05, -0.33, 0.1], side: [0.75, 0.05, 0.35, 0.22, -0.05, 0], shoulder: [0.35, 0.55, 0.6, 0.12, 0.3, 0.02], neck: [0.05, 0.45, 0.75, 0, 0.32, 0.05] };
for (const [name, c] of Object.entries(cams)) {
  await page.evaluate((c) => window.__loomcad.bridge.controls.setLookAt(...c, false), c);
  await page.waitForTimeout(2000);
  const box = await page.locator('canvas').first().boundingBox();
  await page.screenshot({ path: `${OUT}/${TAG}-${name}.png`, clip: box });
}
await browser.close();
