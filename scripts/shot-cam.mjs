// Dev helper: one screenshot from a given camera.  node scripts/shot-cam.mjs out.png px py pz tx ty tz
import { chromium } from 'playwright-core';
import { existsSync } from 'node:fs';
const [out, ...c] = process.argv.slice(2);
const cam = c.map(Number);
const exe = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync);
const browser = await chromium.launch({ executablePath: exe, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1500, height: 1000 } });
await page.goto('http://127.0.0.1:5173/studio', { waitUntil: 'networkidle' });
await page.waitForFunction(() => window.__loomcad?.bridge?.panelMesh, null, { timeout: 30000 });
if (process.env.FORM) await page.evaluate((f) => window.__loomcad.store.getState().setViewport({ presentation: f }), process.env.FORM);
await page.waitForTimeout(1500);
await page.waitForFunction(() => window.__loomcad.store.getState().drapeStatus === 'live', null, { timeout: 90000 }).catch(() => console.log('drape not live'));
await page.waitForTimeout(3000);
await page.evaluate((c) => window.__loomcad.bridge.controls.setLookAt(...c, false), cam);
await page.waitForTimeout(2000);
const box = await page.locator('canvas').first().boundingBox();
await page.screenshot({ path: out, clip: box });
await browser.close();
