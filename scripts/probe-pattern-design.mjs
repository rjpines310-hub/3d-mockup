// Dev helper: Pattern panel "Design tools" (designer on the pieces, live print) + full designer unaffected.
import { chromium } from 'playwright-core';
import { existsSync } from 'node:fs';
const OUT = process.argv[2] ?? '.';
const exe = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync);
const browser = await chromium.launch({ executablePath: exe, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1700, height: 1000 } });
const errs = [];
page.on('pageerror', (e) => errs.push(String(e)));
page.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
await page.goto('http://127.0.0.1:5173/studio', { waitUntil: 'networkidle' });
await page.waitForFunction(() => window.__loomcad?.bridge?.panelMesh, null, { timeout: 30000 });
await page.locator('[data-testid=pattern-mode] button', { hasText: 'Design tools' }).click();
await page.waitForSelector('[data-testid=garment-overlay]', { timeout: 30000 });
await page.waitForTimeout(2500);
await page.evaluate(() => {
  const s = window.__loomcadDesigner.store.getState();
  const p = s.doc.pages[0];
  const mk = (x, y, w, h, color) => ({ id: 'n' + Math.random().toString(36).slice(2), type: 'shape', shape: 'ellipse', name: 'dot', x, y, width: w, height: h, rotation: 0, opacity: 1, visible: true, locked: false, blendMode: 'normal', effects: [], fill: { type: 'solid', color }, stroke: null, cornerRadius: 0 });
  s.addNodes([mk(p.width * 0.12, p.height * 0.45, p.width * 0.25, p.width * 0.25, '#7b2cbf')]);
});
await page.waitForFunction(() => window.__loomcad.store.getState().doc.layers.some((l) => l.name.startsWith('Pattern print')), null, { timeout: 20000 });
await page.waitForTimeout(3000);
const layers = await page.evaluate(() => window.__loomcad.store.getState().doc.layers.map((l) => `${l.name} @${l.panelId}`));
console.log('layers', JSON.stringify(layers));
await page.screenshot({ path: `${OUT}/pattern-design.png` });
// Keys: Ctrl+Z after a click in the 3D view goes to the studio, not the designer.
await page.getByRole('button', { name: 'Design artwork' }).click();
await page.waitForSelector('[data-testid=designer-overlay]');
await page.waitForTimeout(2000);
const free = await page.evaluate(() => { const s = window.__loomcadDesigner.store.getState(); return { name: s.doc.name, w: s.doc.pages[0].width, overlay: !!document.querySelector('[data-testid=designer-overlay] [data-testid=garment-overlay]') }; });
console.log('full designer', JSON.stringify(free));
await page.screenshot({ path: `${OUT}/full-designer.png` });
console.log('errors:', errs.slice(0, 5));
await browser.close();
