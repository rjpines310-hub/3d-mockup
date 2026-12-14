// Dev helper: screenshot the main pages to check the branding.
import { chromium } from 'playwright-core';
import { existsSync } from 'node:fs';
const exe = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync);
const browser = await chromium.launch({ executablePath: exe, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
const dir = process.argv[2];
for (const [name, path] of [['studio', '/studio'], ['home', '/'], ['login', '/login']]) {
  await page.goto('http://127.0.0.1:5173' + path, { waitUntil: 'networkidle' });
  await page.waitForTimeout(name === 'studio' ? 9000 : 1500);
  await page.screenshot({ path: `${dir}/brand-${name}.png` });
}
await browser.close();
