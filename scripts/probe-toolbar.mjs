// Dev helper: click every view-toolbar control and report whether the 3D render changes.
import { chromium } from 'playwright-core';
import { existsSync } from 'node:fs';
const exe = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync);
const browser = await chromium.launch({ executablePath: exe, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1500, height: 1000 }, acceptDownloads: true });
const errs = [];
page.on('pageerror', (e) => errs.push(String(e)));
page.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
await page.goto('http://127.0.0.1:5173/studio', { waitUntil: 'networkidle' });
await page.waitForFunction(() => window.__loomcad?.bridge?.panelMesh, null, { timeout: 30000 });
await page.evaluate(() => window.__loomcad.store.getState().setViewport({ cloth: false, autoRotate: false }));
await page.waitForTimeout(2500);
const canvas = page.locator('canvas').first();
const shot = async () => { await page.waitForTimeout(1500); return (await canvas.screenshot()).toString('base64'); };
const vp = () => page.evaluate(() => window.__loomcad.store.getState().viewport);
const results = [];
const check = async (name, act, undo) => {
  const a = await shot(); await act(); const b = await shot();
  results.push(`${a !== b ? 'OK     ' : 'NO-OP  '} ${name}`);
  if (undo) { await undo(); await page.waitForTimeout(800); }
};
const btn = (title) => page.locator(`button[title="${title}"]`).first();
for (const t of ['Shadows', 'Turntable']) {
  await check(t, () => btn(t).click(), async () => { const b = page.locator(`button[title="${t === 'Perspective camera' ? 'Orthographic camera' : t}"]`).first(); await b.click(); });
}
const sel = (label) => page.locator(`select[aria-label="${label}"]`);
for (const v of ['photo-blinds', 'photo-none', 'studio', 'photo-leaves']) await check(`Scene ${v}`, () => sel('Scene').selectOption(v));
await check('Presentation hanger', () => sel('Presentation').selectOption('hanger'), () => sel('Presentation').selectOption('ghost'));
await check('Backdrop swatch', () => page.locator('button[title="Backdrop #3b3d40"]').click(), () => page.locator('button[title="Backdrop #a9b8a3"]').click());
// Zones need a selection: add text then toggle.
await check('Cloth motion', () => btn('Cloth motion (follows the fabric)').click());
await page.waitForTimeout(4000);
await check('Wind', () => btn('Wind').click(), () => btn('Wind').click());
const dl = page.waitForEvent('download', { timeout: 15000 }).then((d) => d.suggestedFilename()).catch(() => null);
await page.getByRole('button', { name: 'Export PNG' }).click();
results.push(`${(await dl) ? 'OK     ' : 'NO-OP  '} Export PNG (${await dl})`);
console.log(results.join('\n'));
console.log('errors:', errs.slice(0, 5));
await browser.close();
