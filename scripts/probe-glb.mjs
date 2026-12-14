// Dev helper: import a GLB through the studio UI and screenshot it.  node scripts/probe-glb.mjs <file.glb> <out.png>
import { chromium } from 'playwright-core';
import { existsSync } from 'node:fs';
const exe = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync);
const browser = await chromium.launch({ executablePath: exe, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1500, height: 1000 } });
const errs = [];
page.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
page.on('pageerror', (e) => errs.push(String(e)));
await page.goto('http://127.0.0.1:5173/studio', { waitUntil: 'networkidle' });
await page.waitForFunction(() => window.__loomcad?.bridge?.panelMesh, null, { timeout: 30000 });
await page.getByRole('tab', { name: 'Garment' }).click();
await page.locator('input[type=file][accept*=".glb"]').setInputFiles(process.argv[2]);
await page.waitForFunction(() => window.__loomcad.store.getState().build.templateId === 'custom-model', null, { timeout: 30000 });
const info = await page.evaluate(() => {
  const b = window.__loomcad.store.getState().build;
  return { size: b.atlas.sizeCm.toFixed(1), panels: b.panels.map((p) => `${p.id}:${p.width.toFixed(0)}x${p.height.toFixed(0)}`), trims: b.parts.filter((p) => p.kind === 'trim').length, bounds: b.bounds };
});
console.log(JSON.stringify(info));
// Drop a text layer on the front to check printing.
await page.evaluate(() => window.__loomcad.store.getState().requestView('three-quarter'));
await page.waitForTimeout(2500);
const box = await page.locator('canvas').first().boundingBox();
await page.screenshot({ path: process.argv[3], clip: box });
console.log('errors:', errs.slice(0, 5));
await browser.close();
