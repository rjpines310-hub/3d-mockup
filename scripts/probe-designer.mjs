// Dev helper: open /designer, report console errors and failed requests, screenshot.  node scripts/probe-designer.mjs <out.png>
import { chromium } from 'playwright-core';
import { existsSync } from 'node:fs';
const exe = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync);
const browser = await chromium.launch({ executablePath: exe, headless: true });
const page = await browser.newPage({ viewport: { width: 1500, height: 920 } });
page.on('console', (m) => (m.type() === 'error' || m.type() === 'warning') && console.log(`[${m.type()}]`, m.text().slice(0, 300)));
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
page.on('response', (r) => r.status() >= 400 && console.log('[http]', r.status(), r.url()));
await page.goto('http://127.0.0.1:5173/designer', { waitUntil: 'networkidle' });
await page.waitForTimeout(3000);
await page.screenshot({ path: process.argv[2] ?? 'designer.png' });
await browser.close();
