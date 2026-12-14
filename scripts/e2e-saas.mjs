// End-to-end SaaS flow in a real browser against the running dev servers (web :5173, API :4000).
//   node scripts/e2e-saas.mjs
// Register → onboarding → first project opens in the studio → verify email (from the dev outbox) →
// sandbox checkout → Premium confirmed by the webhook → cancel at period end.
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync } from 'node:fs';

const BASE = 'http://127.0.0.1:5173';
const OUT = '.data/shots/e2e-saas';
mkdirSync(OUT, { recursive: true });
const exe = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync);
const browser = await chromium.launch({ executablePath: exe, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push(m.text()));
const step = async (name, f) => {
  const t = Date.now();
  try {
    await f();
    console.log(`✓ ${name} (${Date.now() - t} ms)`);
  } catch (e) {
    await page.screenshot({ path: `${OUT}/FAIL-${name.replace(/\W+/g, '_')}.png` }).catch(() => {});
    console.log(`✗ ${name}: ${e.message.split('\n')[0]}`);
    await browser.close();
    process.exit(1);
  }
};

const email = `e2e+${Date.now()}@example.com`;
const password = 'Design-2026';

await step('register', async () => {
  await page.goto(`${BASE}/register`, { waitUntil: 'networkidle' });
  await page.getByRole('radio', { name: /Clothing Brand/ }).click();
  await page.fill('#name', 'E2E Founder');
  await page.fill('#org', 'E2E Apparel');
  await page.fill('#email', email);
  await page.fill('#pw', password);
  await page.fill('#pw2', password);
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: /Create account/ }).click();
  await page.waitForURL(/\/app\/onboarding/, { timeout: 15000 });
});

await step('onboarding', async () => {
  await page.getByRole('button', { name: /Continue/ }).click(); // account type
  await page.getByRole('button', { name: /Continue/ }).click(); // business
  await page.getByRole('button', { name: /Continue/ }).click(); // plan (free)
  await page.getByRole('button', { name: /Continue/ }).click(); // workspace
  await page.screenshot({ path: `${OUT}/onboarding-project.png` });
  await page.getByRole('button', { name: /Create & open studio/ }).click();
  await page.waitForURL(/\/app\/studio\/[\w-]+/, { timeout: 20000 });
  await page.waitForSelector('canvas', { timeout: 60000 });
});

await step('dashboard shows the project', async () => {
  await page.goto(`${BASE}/app`, { waitUntil: 'networkidle' });
  await page.getByText('My first tee').first().waitFor({ timeout: 10000 });
  await page.getByText('1 / 3').first().waitFor();
});

await step('verify email from dev outbox', async () => {
  const admin = await (await browser.newContext()).newPage();
  await admin.goto(`${BASE}/login`);
  const st = await admin.evaluate(async () => (await fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'admin@dropmesh.local', password: 'DropMesh-admin-2026' }) })).status);
  if (st !== 200) throw new Error(`admin login ${st}`);
  const emails = await admin.evaluate(async () => (await fetch('/api/admin/emails')).json());
  const mail = emails.find((m) => m.to === email && m.template === 'verify-email');
  const link = mail?.text.match(/https?:\/\/\S+verify-email\?token=[\w%-]+/)?.[0];
  if (!link) throw new Error('verification email not found');
  await page.goto(link.replace(/^https?:\/\/[^/]+/, BASE), { waitUntil: 'networkidle' });
  await page.getByText('Your email is verified').waitFor({ timeout: 10000 });
  await admin.context().close();
});

await step('sandbox checkout → Premium', async () => {
  await page.goto(`${BASE}/app/billing?upgrade=1`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: /Upgrade to Premium/ }).click();
  await page.waitForURL(/sandbox\/checkout/, { timeout: 15000 });
  await page.screenshot({ path: `${OUT}/sandbox-checkout.png` });
  await page.getByRole('button', { name: /^Pay/ }).click();
  await page.waitForURL(/\/app\/billing\?checkout=success/, { timeout: 15000 });
  await page.getByText('Payment confirmed. Premium is active.').waitFor({ timeout: 20000 });
  await page.getByText(/renews/).first().waitFor({ timeout: 10000 });
  await page.screenshot({ path: `${OUT}/billing-premium.png` });
});

await step('cancel at period end', async () => {
  await page.getByRole('button', { name: 'Cancel subscription' }).click();
  await page.getByRole('button', { name: 'Cancel at period end' }).click();
  await page.getByText(/^Ends /).first().waitFor({ timeout: 10000 });
});

await step('marketing pages render', async () => {
  for (const p of ['/', '/features', '/pricing', '/faq', '/contact', '/terms', '/privacy']) {
    await page.goto(`${BASE}${p}`, { waitUntil: 'networkidle' });
    await page.locator('h1, h2').first().waitFor({ timeout: 10000 });
  }
});

console.log(errors.length ? `console errors:\n${errors.join('\n')}` : 'no console errors');
await browser.close();
