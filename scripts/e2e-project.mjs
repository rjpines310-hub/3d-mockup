/**
 * End-to-end test of Milestone 1 flows through the real UI + API + PostgreSQL:
 * register → dashboard → create project → studio → upload artwork (object storage) → place →
 * save (document + thumbnail) → reload → design persisted → snapshot version → org settings.
 *
 *   node scripts/e2e-project.mjs [outDir]
 * Requires `npm run db:start`, `npm run dev:api` and `npm run dev`.
 */
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const BASE = process.env.E2E_BASE ?? 'http://127.0.0.1:5173';
const OUT = process.argv[2] ?? '.data/e2e';
mkdirSync(OUT, { recursive: true });
const executablePath = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome'].filter(Boolean).find((p) => existsSync(p));

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
};

const browser = await chromium.launch({ executablePath, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
const consoleErrors = [];
page.on('console', (m) => m.type() === 'error' && consoleErrors.push(m.text()));
page.on('pageerror', (e) => consoleErrors.push(String(e)));
const shot = (n) => page.screenshot({ path: join(OUT, `p-${n}.png`) });
const email = `e2e_${Date.now().toString(36)}@example.test`;

try {
  await page.goto(`${BASE}/app`, { waitUntil: 'networkidle' });
  check('Unauthenticated users are sent to sign-in', page.url().includes('/login?next='));

  await page.goto(`${BASE}/register`, { waitUntil: 'networkidle' });
  await page.getByRole('radio', { name: /Individual Designer/ }).click();
  await page.fill('#name', 'Ada Pattern');
  await page.fill('#org', 'Atelier E2E');
  await page.fill('#email', email);
  await page.fill('#pw', 'sturdy-password-9');
  await page.fill('#pw2', 'sturdy-password-9');
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: /Create account/ }).click();
  await page.waitForURL(/\/app\/onboarding/);
  await page.getByRole('button', { name: 'Skip setup' }).click();
  await page.waitForURL(`${BASE}/app`);
  await page.getByText(/Good (morning|afternoon|evening), Ada/).waitFor();
  check('Registration creates an account + organization and opens the dashboard', true);
  await shot('01-dashboard');

  await page.getByRole('button', { name: /New project/ }).first().click();
  await page.getByPlaceholder('SS27 launch tee').fill('E2E Launch Tee');
  await page.getByRole('button', { name: /Create & open studio/ }).click();
  await page.waitForURL(/\/app\/studio\/[\w-]+$/);
  await page.waitForFunction(() => window.__loomcad?.bridge?.panelMesh, null, { timeout: 20000 });
  const projectId = page.url().split('/').pop();
  check('Project creation opens the project studio', !!projectId);

  const pngB64 = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    const g = c.getContext('2d');
    g.fillStyle = '#16a34a';
    g.fillRect(28, 28, 200, 200);
    return c.toDataURL('image/png').split(',')[1];
  });
  await page.locator('input[type=file]').first().setInputFiles({ name: 'badge.png', mimeType: 'image/png', buffer: Buffer.from(pngB64, 'base64') });
  await page.waitForFunction(() => window.__loomcad.store.getState().doc.assets.length === 1);
  const assetUrl = await page.evaluate(() => window.__loomcad.store.getState().doc.assets[0].url);
  check('Artwork is uploaded to object storage via the API', assetUrl.startsWith('/api/assets/'), assetUrl);

  await page.locator('img[alt="badge.png"]').click(); // click-to-place on the facing panel
  await page.waitForFunction(() => window.__loomcad.store.getState().doc.layers.length === 1);
  await page.locator('button[title="#7a1f2b"]').click();
  await page.keyboard.press('Control+s');
  await page.getByText('Saved', { exact: true }).waitFor({ timeout: 15000 });
  check('Ctrl+S saves the design document', true);
  await shot('02-studio-saved');

  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.__loomcad?.store?.getState().doc.layers.length === 1, null, { timeout: 20000 });
  const persisted = await page.evaluate(() => {
    const d = window.__loomcad.store.getState().doc;
    return { color: d.colorHex, layer: d.layers[0].panelId, assets: d.assets.length };
  });
  check('Design persists across reload (PostgreSQL)', persisted.color === '#7a1f2b' && persisted.layer === 'front' && persisted.assets === 1, JSON.stringify(persisted));
  await page.waitForTimeout(800);
  await shot('03-reloaded');

  const ver = await page.evaluate(async (id) => (await fetch(`/api/projects/${id}/versions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"label":"Proof 1"}' })).status, projectId);
  check('Version snapshot', ver === 201);

  // Autosave: an edit is saved without pressing Save.
  await page.locator('button[title="#1f3a5f"]').first().click();
  await page.getByText('Unsaved', { exact: true }).waitFor({ timeout: 5000 });
  await page.getByText('Saved', { exact: true }).waitFor({ timeout: 15000 });
  const stored = await page.evaluate(async (id) => (await (await fetch(`/api/projects/${id}`)).json()).document.colorHex, projectId);
  check('Autosave stores edits a few seconds after the last change', stored === '#1f3a5f', stored);

  // Version history: restore Proof 1 brings the earlier colour back.
  await page.getByRole('button', { name: /Versions/ }).click();
  await page.getByText('Proof 1').waitFor();
  await page.locator('div', { hasText: 'Proof 1' }).getByRole('button', { name: /Restore/ }).last().click();
  await page.waitForFunction(() => window.__loomcad?.store?.getState().doc.colorHex === '#7a1f2b', null, { timeout: 15000 });
  check('Restoring a version reloads that design in the studio', true);

  // Export dialog: PNG is recorded under Exports; GLB on the Free plan opens the upgrade prompt.
  await page.getByRole('button', { name: /^Export$/ }).click();
  const [png] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), page.getByRole('button', { name: /Download PNG/ }).click()]);
  await page.getByText(/saved to Exports/).waitFor({ timeout: 10000 });
  check('Studio PNG export downloads and is recorded', png.suggestedFilename().endsWith('.png'));
  await page.getByRole('button', { name: /^GLB$/ }).click();
  await page.getByText('3D export is a Premium feature').waitFor({ timeout: 5000 });
  check('GLB export on Free opens the upgrade prompt', true);
  await page.getByRole('button', { name: 'Not now' }).click();
  await page.keyboard.press('Escape');
  await shot('03b-export');

  await page.goto(`${BASE}/app/projects`, { waitUntil: 'networkidle' });
  await page.getByText('E2E Launch Tee').waitFor();
  const thumb = await page.locator('img[src*="/thumbnail"]').count();
  check('Projects list shows the project with a rendered thumbnail', thumb >= 1);
  await shot('04-projects');

  await page.goto(`${BASE}/app/settings?tab=workspace`, { waitUntil: 'networkidle' });
  await page.getByText('(you)').waitFor();
  check('Settings shows organization and membership', (await page.getByText('(you)').count()) === 1);

  await page.goto(`${BASE}/app/garments`, { waitUntil: 'networkidle' });
  check('Garment library lists templates with New project actions', (await page.getByText('Hoodie', { exact: true }).count()) >= 1 && (await page.getByRole('button', { name: /New project/ }).count()) >= 1);
  await page.goto(`${BASE}/app/measurements`, { waitUntil: 'networkidle' });
  await shot('05-measurements');

  check('No console errors', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));
} catch (e) {
  check('Test run completed', false, String(e?.stack ?? e));
  await shot('zz-failure').catch(() => {});
} finally {
  writeFileSync(join(OUT, 'results-project.json'), JSON.stringify({ results, consoleErrors }, null, 2));
  await browser.close();
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed.`);
  process.exit(failed ? 1 : 0);
}
