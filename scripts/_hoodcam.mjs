import { chromium } from 'playwright-core';
import { existsSync } from 'node:fs';
const [ID = 'hoodie-pullover', OUT = '.data/shots'] = process.argv.slice(2);
const exe = ['C:/Program Files/Google/Chrome/Application/chrome.exe'].find(existsSync);
const browser = await chromium.launch({ executablePath: exe, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1500, height: 1000 } });
page.on('pageerror', (e) => console.log('pageerror', e.message));
await page.goto('http://127.0.0.1:5173/studio', { waitUntil: 'load', timeout: 90000 });
await page.waitForFunction(() => window.__loomcad?.bridge?.panelMesh, null, { timeout: 30000 });
await page.evaluate((id) => { const s = window.__loomcad.store.getState(); s.setTemplate(id); s.setViewport({ presentation: 'ghost' }); }, ID);
await page.waitForFunction(() => window.__loomcad.store.getState().drapeStatus === 'live', null, { timeout: 120000 }).catch(() => console.log('drape not live'));
await page.waitForTimeout(4000);
const shots = JSON.parse(process.env.CAMS ?? '[["hoodin",[0,0.55,1.1],[0,0.35,-0.4]]]');
for (const [name, eyeF, tgtF] of shots) {
  const info = await page.evaluate(([e, t]) => {
    const b = window.__loomcad.bridge; const m = b.panelMesh; m.geometry.computeBoundingBox();
    const bb = m.geometry.boundingBox.clone().applyMatrix4(m.matrixWorld);
    const c = bb.getCenter(new m.position.constructor()); const s = bb.getSize(new m.position.constructor());
    const P = (f) => [c.x + f[0] * s.x / 2, c.y + f[1] * s.y / 2, c.z + f[2] * s.z / 2];
    const E = P(e), T = P(t);
    b.controls.setLookAt(...E, ...T, false);
    return { min: bb.min.toArray(), max: bb.max.toArray(), E, T };
  }, [eyeF, tgtF]);
  console.log(name, JSON.stringify(info));
  await page.waitForTimeout(2500);
  const box = await page.locator('canvas').first().boundingBox();
  await page.screenshot({ path: `${OUT}/${ID}-${name}.png`, clip: box });
}
await browser.close();
