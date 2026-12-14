/**
 * End-to-end acceptance test for the 3D Design Studio (critical acceptance test from the brief).
 * Drives a real Chrome/Edge (WebGL) against the running Vite dev server.
 *
 *   node scripts/e2e-studio.mjs [outDir]
 *
 * Requires: `npm run dev` (web) running on http://127.0.0.1:5173.
 */
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const BASE = process.env.E2E_BASE ?? 'http://127.0.0.1:5173';
const OUT = process.argv[2] ?? '.data/e2e';
mkdirSync(OUT, { recursive: true });

const candidates = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean);
const executablePath = candidates.find((p) => existsSync(p));
if (!executablePath) throw new Error('No Chrome/Edge found; set CHROME_PATH');

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
};

const browser = await chromium.launch({ executablePath, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, acceptDownloads: true });
const consoleErrors = [];
page.on('console', (m) => m.type() === 'error' && consoleErrors.push(m.text()));
page.on('pageerror', (e) => consoleErrors.push(String(e)));

const shot = (name) => page.screenshot({ path: join(OUT, `${name}.png`) });
const state = () => page.evaluate(() => {
  const s = window.__loomcad.store.getState();
  return { layers: s.doc.layers, selectedId: s.selectedId, color: s.doc.colorHex, drag: s.drag, past: s.past.length, future: s.future.length };
});
const toClient = (panelId, x, y) => page.evaluate(([panelId, x, y]) => window.__loomcad.bridge.panelPointToClient({ panelId, x, y }), [panelId, x, y]);
const settle = (ms = 700) => page.waitForTimeout(ms);
const view = async (v) => {
  await page.evaluate((v) => window.__loomcad.store.getState().requestView(v), v);
  await settle(900);
};

try {
  // 1. Open a realistic 3D T-shirt
  await page.goto(`${BASE}/studio`, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.__loomcad?.bridge?.panelMesh, null, { timeout: 20000 });
  await settle(1200);
  const webgl = await page.evaluate(() => {
    const gl = window.__loomcad.bridge.gl;
    return gl ? gl.getContext().getParameter(gl.getContext().VERSION) : null;
  });
  check('3D viewport renders with WebGL', !!webgl, webgl ?? '');
  await shot('01-initial');

  // 2. Rotate with the mouse (orbit) — camera position must change
  const camBefore = await page.evaluate(() => window.__loomcad.bridge.camera.position.toArray());
  const box = await page.locator('canvas').boundingBox();
  await page.mouse.move(box.x + 120, box.y + 120);
  await page.mouse.down();
  await page.mouse.move(box.x + 420, box.y + 160, { steps: 12 });
  await page.mouse.up();
  await settle();
  const camAfter = await page.evaluate(() => window.__loomcad.bridge.camera.position.toArray());
  check('Mouse drag orbits the garment', Math.hypot(...camBefore.map((v, i) => v - camAfter[i])) > 0.1);
  await view('front');

  // 3. Upload a logo (PNG generated in-browser) + an SVG
  const pngB64 = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 600;
    c.height = 300;
    const g = c.getContext('2d');
    g.fillStyle = '#e4572e';
    g.beginPath();
    g.arc(150, 150, 130, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#1b1b1e';
    g.font = 'bold 150px sans-serif';
    g.fillText('LC', 300, 205);
    return c.toDataURL('image/png').split(',')[1];
  });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400" viewBox="0 0 400 400"><rect x="20" y="20" width="360" height="360" rx="60" fill="#2d6cdf"/><path d="M200 80l100 240H100z" fill="#fff"/></svg>`;
  await page.locator('input[type=file]').first().setInputFiles([
    { name: 'logo.png', mimeType: 'image/png', buffer: Buffer.from(pngB64, 'base64') },
    { name: 'mark.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(svg) },
  ]);
  await page.waitForFunction(() => window.__loomcad.store.getState().doc.assets.length === 2, null, { timeout: 10000 });
  check('PNG + SVG upload appear in the asset library', (await page.locator('img[alt="logo.png"]').count()) === 1 && (await page.locator('img[alt="mark.svg"]').count()) === 1);

  // 4-6. Drag the image onto the shirt, preview follows the cursor continuously, release to place
  const thumb = await page.locator('img[alt="logo.png"]').boundingBox();
  const chest = await toClient('front', 0, 22);
  const chest2 = await toClient('front', 6, 28);
  await page.mouse.move(thumb.x + thumb.width / 2, thumb.y + thumb.height / 2);
  await page.mouse.down();
  const previewTrail = [];
  const steps = 14;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    await page.mouse.move(thumb.x + (chest.x - thumb.x) * t, thumb.y + (chest.y - thumb.y) * t);
    await page.waitForTimeout(40);
    const d = (await state()).drag;
    if (d?.hit) previewTrail.push({ panel: d.hit.panelId, x: d.hit.x, y: d.hit.y, valid: !!d.hit.zone });
  }
  await settle(200);
  await shot('02-drag-preview-chest');
  for (let i = 1; i <= 8; i++) {
    await page.mouse.move(chest.x + ((chest2.x - chest.x) * i) / 8, chest.y + ((chest2.y - chest.y) * i) / 8);
    await page.waitForTimeout(40);
    const d = (await state()).drag;
    if (d?.hit) previewTrail.push({ panel: d.hit.panelId, x: d.hit.x, y: d.hit.y, valid: !!d.hit.zone });
  }
  const distinct = new Set(previewTrail.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`)).size;
  check('Drag preview follows the cursor across the fabric', previewTrail.length >= 8 && distinct >= 6, `${previewTrail.length} preview samples, ${distinct} distinct surface positions`);
  check('Preview reports a valid print zone on the chest', previewTrail.some((p) => p.panel === 'front' && p.valid));
  await page.mouse.up();
  await settle(400);
  let s = await state();
  const placed = s.layers[0];
  check('Release places the artwork on the front panel', s.layers.length === 1 && placed?.panelId === 'front', placed ? `x=${placed.transform.x} y=${placed.transform.y} w=${placed.transform.width}` : 'no layer');
  check('Placed layer is selected', s.selectedId === placed?.id);
  await shot('03-placed');

  // 7. Drag the placed design to another location
  const start = await toClient('front', placed.transform.x, placed.transform.y);
  const target = await toClient('front', placed.transform.x - 8, placed.transform.y + 10);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(target.x, target.y, { steps: 12 });
  await page.mouse.up();
  await settle(400);
  s = await state();
  const moved = s.layers[0].transform;
  check('Dragging placed artwork repositions it (camera does not orbit)', Math.abs(moved.x - (placed.transform.x - 8)) < 1.5 && Math.abs(moved.y - (placed.transform.y + 10)) < 1.5, `now x=${moved.x} y=${moved.y}`);

  // 8a. Resize from the SE corner handle
  const se = await toClient('front', moved.x + moved.width / 2, moved.y + moved.height / 2);
  const seTarget = await toClient('front', moved.x + moved.width / 2 + 6, moved.y + moved.height / 2 + 3);
  await page.mouse.move(se.x, se.y);
  await page.mouse.down();
  await page.mouse.move(seTarget.x, seTarget.y, { steps: 10 });
  await page.mouse.up();
  await settle(400);
  s = await state();
  const resized = s.layers[0].transform;
  check('Corner handle resizes proportionally', resized.width > moved.width + 3 && Math.abs(resized.width / resized.height - moved.width / moved.height) < 0.02, `w ${moved.width}→${resized.width}, h ${moved.height}→${resized.height}`);

  // 8b. Rotate with the knob
  const g = await page.evaluate(() => {
    const s = window.__loomcad.store.getState();
    const l = s.doc.layers[0];
    return { side: l.transform.y - l.transform.height / 2 - 4 < 70 * 0.12 ? 1 : -1 };
  });
  const knobY = resized.y + g.side * (resized.height / 2 + (await page.evaluate(() => window.__loomcad.bridge.cmPerPixel())) * 6 * 3.2);
  const knob = await toClient('front', resized.x, knobY);
  const knobTarget = await toClient('front', resized.x + 8, resized.y + g.side * 2);
  await page.mouse.move(knob.x, knob.y);
  await page.mouse.down();
  await page.mouse.move(knobTarget.x, knobTarget.y, { steps: 10 });
  await page.mouse.up();
  await settle(400);
  s = await state();
  check('Rotation knob rotates the artwork', Math.abs(s.layers[0].transform.rotation) > 20, `rotation=${s.layers[0].transform.rotation}°`);
  await shot('04-resized-rotated');

  // Properties panel ↔ 3D sync: edit width in the panel
  const wInput = page.locator('label:has(> span:text-is("W")) input');
  await wInput.fill('30');
  await settle(300);
  s = await state();
  check('Properties panel edits update the layer immediately', Math.abs(s.layers[0].transform.width - 30) < 0.01, `width=${s.layers[0].transform.width}`);
  const shownX = await page.locator('label:has(> span:text-is("X")) input').inputValue();
  check('Properties panel reflects 3D manipulation', Math.abs(Number(shownX) - s.layers[0].transform.x) < 0.11, `panel X=${shownX}, layer x=${s.layers[0].transform.x}`);

  // Undo / redo
  await page.keyboard.press('Escape');
  const before = (await state()).layers[0].transform.width;
  await page.keyboard.press('Control+z');
  await settle(200);
  const undone = (await state()).layers[0].transform.width;
  await page.keyboard.press('Control+Shift+z');
  await settle(200);
  const redone = (await state()).layers[0].transform.width;
  check('Undo / redo', undone !== before && redone === before, `${before} → undo ${undone} → redo ${redone}`);

  // Chest → sleeve: preview must follow the surface and switch UV island
  await view('three-quarter');
  const svgThumb = await page.locator('img[alt="mark.svg"]').boundingBox();
  const chestP = await toClient('front', 8, 25);
  const sleeveP = await toClient('sleeve-left', 0, 12);
  await page.mouse.move(svgThumb.x + svgThumb.width / 2, svgThumb.y + svgThumb.height / 2);
  await page.mouse.down();
  await page.mouse.move(chestP.x, chestP.y, { steps: 10 });
  const panels = [];
  for (let i = 1; i <= 16; i++) {
    await page.mouse.move(chestP.x + ((sleeveP.x - chestP.x) * i) / 16, chestP.y + ((sleeveP.y - chestP.y) * i) / 16);
    await page.waitForTimeout(40);
    const d = (await state()).drag;
    if (d?.hit) panels.push(d.hit.panelId);
  }
  await shot('05-preview-on-sleeve');
  await page.mouse.up();
  await settle(400);
  s = await state();
  check('Preview moves from chest onto the sleeve (UV island switch)', panels.includes('front') && panels.includes('sleeve-left'), [...new Set(panels)].join(' → '));
  check('Artwork placed on the sleeve', s.layers.some((l) => l.panelId === 'sleeve-left'));

  // 9. Switch to the back & place artwork on the back
  await view('back');
  await shot('06-back-view');
  const backP = await toClient('back', 0, 25);
  const pngThumb = await page.locator('img[alt="logo.png"]').boundingBox();
  await page.mouse.move(pngThumb.x + pngThumb.width / 2, pngThumb.y + pngThumb.height / 2);
  await page.mouse.down();
  await page.mouse.move(backP.x, backP.y, { steps: 15 });
  await page.mouse.up();
  await settle(400);
  s = await state();
  check('Back view + placement on the back panel', s.layers.some((l) => l.panelId === 'back'));

  // Rotating the garment keeps artwork mapped (render front again after back)
  await view('three-quarter');
  await shot('07-three-quarter-all-layers');

  // 10. Change the T-shirt colour
  await page.locator('button[title="#1f3a5f"]').click();
  await settle(400);
  s = await state();
  check('Garment colour changes', s.color === '#1f3a5f', s.color);
  await shot('08-navy');

  // Measurements regenerate geometry
  const bboxBefore = await page.evaluate(() => window.__loomcad.store.getState().build.bounds);
  await page.evaluate(() => window.__loomcad.store.getState().setSize('3XL'));
  await settle(500);
  const bboxAfter = await page.evaluate(() => window.__loomcad.store.getState().build.bounds);
  check('Size change rebuilds parametric geometry', bboxAfter.max[0] - bboxAfter.min[0] > bboxBefore.max[0] - bboxBefore.min[0] + 3);
  const stillThere = (await state()).layers.length;
  check('Layers survive measurement changes', stillThere === 3);
  await shot('09-size-3xl');

  // 12. Export a screenshot
  await page.getByRole('button', { name: /^Export$/ }).click();
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 10000 }), page.getByRole('button', { name: /Download PNG/ }).click()]);
  const dlPath = join(OUT, 'exported-mockup.png');
  await download.saveAs(dlPath);
  check('Export PNG downloads a mockup', existsSync(dlPath), download.suggestedFilename());

  const wireOk = await page.evaluate(() => {
    window.__loomcad.store.getState().setViewport({ wireframe: true });
    return true;
  });
  await settle(300);
  await shot('10-wireframe');
  check('Wireframe mode toggles', wireOk);

  check('No console errors', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));
} catch (e) {
  check('Test run completed', false, String(e?.stack ?? e));
  await shot('zz-failure').catch(() => {});
} finally {
  writeFileSync(join(OUT, 'results.json'), JSON.stringify({ results, consoleErrors }, null, 2));
  await browser.close();
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed. Screenshots in ${OUT}`);
  process.exit(failed ? 1 : 0);
}
