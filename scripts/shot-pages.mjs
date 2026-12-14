// Dev helper: screenshot public pages.  node scripts/shot-pages.mjs [outDir] [/path ...]
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync } from 'node:fs';
const OUT = process.argv[2] ?? '.data/shots/pages';
const paths = (process.argv.slice(3).length ? process.argv.slice(3) : ["home", "login", "register"]).map((p) => (p === "home" ? "/" : "/" + p.replace(/^[/]/, "").replace(/~/g, "/")));
mkdirSync(OUT, { recursive: true });
const exe = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync);
const browser = await chromium.launch({ executablePath: exe, headless: true });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
const errors = [];
if (process.env.LOGIN) {
  // LOGIN=email:password signs in through the API first (same-origin cookie).
  const [email, password] = process.env.LOGIN.split(':');
  await page.goto('http://127.0.0.1:5173/login', { waitUntil: 'domcontentloaded' });
  const r = await page.evaluate(async ([email, password]) => (await fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) })).status, [email, password]);
  console.log('login', r);
}
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
page.on('pageerror', (e) => errors.push(String(e)));
for (const p of paths) {
  await page.goto(`http://127.0.0.1:5173${p}`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(Number(process.env.WAIT ?? 2500));
  if (process.env.FULL) {
    // Scroll through so in-view reveals run, then back to the top.
    for (let y = 0; y < (await page.evaluate(() => document.body.scrollHeight)); y += 500) {
      await page.evaluate((v) => window.scrollTo(0, v), y);
      await page.waitForTimeout(250);
    }
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(800);
  }
  const name = p.replace(/\W+/g, '_') || 'home';
  await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: !!process.env.FULL });
  console.log('shot', p);
}
console.log(errors.length ? 'ERRORS:\n' + errors.join('\n') : 'no console errors');
await browser.close();
