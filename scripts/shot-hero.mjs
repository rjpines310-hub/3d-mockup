// Marketing assets: transparent renders of the real studio garment in several colourways.
//   node scripts/shot-hero.mjs   (needs the web dev server on :5173)
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
const OUT = 'apps/web/public/marketing';
mkdirSync(OUT, { recursive: true });
const exe = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync);
const browser = await chromium.launch({ executablePath: exe, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 2200, height: 1500 }, deviceScaleFactor: 1 });
await page.goto('http://127.0.0.1:5173/studio', { waitUntil: 'networkidle' });
await page.waitForFunction(() => window.__loomcad?.bridge?.panelMesh, null, { timeout: 60000 });
await page.waitForFunction(() => window.__loomcad.store.getState().drapeStatus === 'live', null, { timeout: 90000 }).catch(() => console.log('drape not live'));
await page.waitForTimeout(3000);
const SHOTS = (process.env.SHOTS ?? 'forest:#1f4d3a,oat:#e9e1cf,clay:#b65a3c').split(',').map((s) => s.split(':'));
for (const [name, hex] of SHOTS) {
  await page.evaluate((h) => window.__loomcad.store.getState().setColor(h), hex);
  await page.evaluate((v) => window.__loomcad.store.getState().requestView(v), process.env.VIEW ?? 'three-quarter');
  await page.waitForTimeout(3500);
  const data = await page.evaluate(async () => {
    const { captureMockup } = await import('/src/studio/actions.ts');
    const url = await captureMockup({ transparent: true });
    const img = new Image();
    img.src = url;
    await img.decode();
    // Portrait crop around the garment (the photo backdrop is part of the render).
    const h = img.height, w = Math.min(img.width, Math.round(h * 0.8));
    const scale = Math.min(1, 1100 / h);
    const o = document.createElement('canvas');
    o.width = Math.round(w * scale); o.height = Math.round(h * scale);
    o.getContext('2d').drawImage(img, (img.width - w) / 2, 0, w, h, 0, 0, o.width, o.height);
    return o.toDataURL('image/webp', 0.88);
  });
  writeFileSync(`${OUT}/hero-${name}.webp`, Buffer.from(data.split(',')[1], 'base64'));
  console.log('saved', name);
}
await browser.close();
