/**
 * Pixel algorithms for raster tools. They work on RGBA buffers (`ImageData`-compatible), with no DOM,
 * so they run in workers and tests too.
 */

export interface Pixels {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

/** Per-pixel selection, 0 = unselected … 255 = fully selected. */
export type Mask = Uint8Array;

export function createPixels(width: number, height: number, fill?: [number, number, number, number]): Pixels {
  const data = new Uint8ClampedArray(width * height * 4);
  if (fill) for (let i = 0; i < data.length; i += 4) data.set(fill, i);
  return { width, height, data };
}

export const clonePixels = (p: Pixels): Pixels => ({ width: p.width, height: p.height, data: new Uint8ClampedArray(p.data) });

function colorDistance(d: Uint8ClampedArray, i: number, r: number, g: number, b: number, a: number): number {
  // Transparent pixels are all "the same colour".
  if (a < 8 && d[i + 3]! < 8) return 0;
  const dr = d[i]! - r, dg = d[i + 1]! - g, db = d[i + 2]! - b, da = d[i + 3]! - a;
  return Math.sqrt((dr * dr + dg * dg + db * db + da * da) / 4);
}

/**
 * Magic wand / paint-bucket region: pixels whose colour is within `tolerance` (0..255) of the seed,
 * contiguous (4-connected) or anywhere in the image.
 */
export function regionMask(img: Pixels, sx: number, sy: number, tolerance: number, contiguous = true): Mask {
  const { width: w, height: h, data: d } = img;
  const mask = new Uint8Array(w * h);
  const x0 = Math.floor(sx), y0 = Math.floor(sy);
  if (x0 < 0 || y0 < 0 || x0 >= w || y0 >= h) return mask;
  const si = (y0 * w + x0) * 4;
  const r = d[si]!, g = d[si + 1]!, b = d[si + 2]!, a = d[si + 3]!;
  if (!contiguous) {
    for (let p = 0; p < w * h; p++) if (colorDistance(d, p * 4, r, g, b, a) <= tolerance) mask[p] = 255;
    return mask;
  }
  const stack = [y0 * w + x0];
  mask[y0 * w + x0] = 255;
  while (stack.length) {
    const p = stack.pop()!;
    const x = p % w, y = (p - x) / w;
    const visit = (q: number) => {
      if (!mask[q] && colorDistance(d, q * 4, r, g, b, a) <= tolerance) {
        mask[q] = 255;
        stack.push(q);
      }
    };
    if (x > 0) visit(p - 1);
    if (x < w - 1) visit(p + 1);
    if (y > 0) visit(p - w);
    if (y < h - 1) visit(p + w);
  }
  return mask;
}

/** Fill the masked pixels with a colour (paint bucket). Partial mask values blend. */
export function fillMask(img: Pixels, mask: Mask, rgba: [number, number, number, number]) {
  const d = img.data;
  for (let p = 0; p < mask.length; p++) {
    const m = mask[p]! / 255;
    if (!m) continue;
    const i = p * 4;
    for (let c = 0; c < 4; c++) d[i + c] = d[i + c]! + (rgba[c]! - d[i + c]!) * m;
  }
}

/** Erase masked pixels (alpha reduced by mask). */
export function clearMask(img: Pixels, mask: Mask) {
  const d = img.data;
  for (let p = 0; p < mask.length; p++) if (mask[p]) d[p * 4 + 3] = d[p * 4 + 3]! * (1 - mask[p]! / 255);
}

export function invertMask(mask: Mask): Mask {
  const out = new Uint8Array(mask.length);
  for (let i = 0; i < mask.length; i++) out[i] = 255 - mask[i]!;
  return out;
}

export function maskCount(mask: Mask): number {
  let n = 0;
  for (let i = 0; i < mask.length; i++) if (mask[i]! > 127) n++;
  return n;
}

/** Separable box blur of a mask (3 passes ≈ gaussian), used for feathering selections. */
export function blurMask(mask: Mask, w: number, h: number, radius: number): Mask {
  const r = Math.max(0, Math.round(radius));
  if (!r) return mask.slice();
  let src = Float32Array.from(mask);
  let tmp = new Float32Array(src.length);
  for (let pass = 0; pass < 3; pass++) {
    for (let y = 0; y < h; y++) {
      let acc = 0;
      for (let x = -r; x <= r; x++) acc += src[y * w + Math.min(w - 1, Math.max(0, x))]!;
      for (let x = 0; x < w; x++) {
        tmp[y * w + x] = acc / (2 * r + 1);
        acc += src[y * w + Math.min(w - 1, x + r + 1)]! - src[y * w + Math.max(0, x - r)]!;
      }
    }
    for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let y = -r; y <= r; y++) acc += tmp[Math.min(h - 1, Math.max(0, y)) * w + x]!;
      for (let y = 0; y < h; y++) {
        src[y * w + x] = acc / (2 * r + 1);
        acc += tmp[Math.min(h - 1, y + r + 1) * w + x]! - tmp[Math.max(0, y - r) * w + x]!;
      }
    }
  }
  const out = new Uint8Array(mask.length);
  for (let i = 0; i < out.length; i++) out[i] = Math.round(src[i]!);
  tmp = new Float32Array(0);
  return out;
}

/** Polygon (page → pixel coordinates already applied) rasterised to a mask; used by lasso and marquee. */
export function polygonMask(w: number, h: number, poly: { x: number; y: number }[]): Mask {
  const mask = new Uint8Array(w * h);
  if (poly.length < 3) return mask;
  for (let y = 0; y < h; y++) {
    const cy = y + 0.5;
    const xs: number[] = [];
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[i]!, b = poly[j]!;
      if (a.y > cy !== b.y > cy) xs.push(a.x + ((cy - a.y) * (b.x - a.x)) / (b.y - a.y));
    }
    xs.sort((p, q) => p - q);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const x0 = Math.max(0, Math.ceil(xs[k]! - 0.5)), x1 = Math.min(w - 1, Math.floor(xs[k + 1]! - 0.5));
      for (let x = x0; x <= x1; x++) mask[y * w + x] = 255;
    }
  }
  return mask;
}

/**
 * Background removal for product shots / logos on plain backdrops: everything connected to the image
 * border whose colour is close to one of the dominant border colours becomes transparent, with a soft edge.
 */
export function backgroundMask(img: Pixels, tolerance = 40): Mask {
  const { width: w, height: h, data: d } = img;
  // Dominant border colours (coarse 4-bit buckets).
  const buckets = new Map<number, { n: number; r: number; g: number; b: number; a: number }>();
  const border: number[] = [];
  for (let x = 0; x < w; x++) border.push(x, (h - 1) * w + x);
  for (let y = 1; y < h - 1; y++) border.push(y * w, y * w + w - 1);
  for (const p of border) {
    const i = p * 4;
    const key = ((d[i]! >> 4) << 12) | ((d[i + 1]! >> 4) << 8) | ((d[i + 2]! >> 4) << 4) | (d[i + 3]! >> 4);
    const e = buckets.get(key) ?? { n: 0, r: 0, g: 0, b: 0, a: 0 };
    e.n++;
    e.r += d[i]!;
    e.g += d[i + 1]!;
    e.b += d[i + 2]!;
    e.a += d[i + 3]!;
    buckets.set(key, e);
  }
  const dominant = [...buckets.values()]
    .sort((a, b) => b.n - a.n)
    .filter((e, i) => i < 4 && e.n >= border.length * 0.04)
    .map((e) => [e.r / e.n, e.g / e.n, e.b / e.n, e.a / e.n] as const);
  const isBg = (p: number) => dominant.some(([r, g, b, a]) => colorDistance(d, p * 4, r, g, b, a) <= tolerance);
  const mask = new Uint8Array(w * h);
  const stack: number[] = [];
  for (const p of border) if (!mask[p] && isBg(p)) (mask[p] = 255), stack.push(p);
  while (stack.length) {
    const p = stack.pop()!;
    const x = p % w, y = (p - x) / w;
    const visit = (q: number) => {
      if (!mask[q] && isBg(q)) {
        mask[q] = 255;
        stack.push(q);
      }
    };
    if (x > 0) visit(p - 1);
    if (x < w - 1) visit(p + 1);
    if (y > 0) visit(p - w);
    if (y < h - 1) visit(p + w);
  }
  return mask;
}

export function removeBackground(img: Pixels, tolerance = 40, feather = 1.5): Pixels {
  const out = clonePixels(img);
  const m = blurMask(backgroundMask(img, tolerance), img.width, img.height, feather);
  clearMask(out, m);
  return out;
}

/**
 * Content-aware fill (diffusion inpainting): fills masked pixels from the surrounding known pixels, peeling
 * inward ring by ring, then smooths the filled area while keeping the boundary fixed.
 */
export function inpaint(img: Pixels, mask: Mask, smoothing = 40): Pixels {
  const { width: w, height: h } = img;
  const out = clonePixels(img);
  const d = out.data;
  const known = new Uint8Array(w * h);
  let unknown = 0;
  for (let p = 0; p < w * h; p++) {
    if (mask[p]! > 127) unknown++;
    else known[p] = 1;
  }
  if (!unknown || unknown === w * h) return out;
  const nbrs = (p: number, f: (q: number) => void) => {
    const x = p % w, y = (p - x) / w;
    if (x > 0) f(p - 1);
    if (x < w - 1) f(p + 1);
    if (y > 0) f(p - w);
    if (y < h - 1) f(p + w);
    if (x > 0 && y > 0) f(p - w - 1);
    if (x < w - 1 && y > 0) f(p - w + 1);
    if (x > 0 && y < h - 1) f(p + w - 1);
    if (x < w - 1 && y < h - 1) f(p + w + 1);
  };
  let front: number[] = [];
  for (let p = 0; p < w * h; p++) {
    if (known[p]) continue;
    let edge = false;
    nbrs(p, (q) => (edge ||= !!known[q]));
    if (edge) front.push(p);
  }
  const filled: number[] = [];
  while (front.length) {
    const vals: [number, number, number, number, number][] = [];
    for (const p of front) {
      let r = 0, g = 0, b = 0, a = 0, n = 0;
      nbrs(p, (q) => {
        if (known[q]) {
          const i = q * 4;
          r += d[i]!;
          g += d[i + 1]!;
          b += d[i + 2]!;
          a += d[i + 3]!;
          n++;
        }
      });
      vals.push([p, r / n, g / n, b / n, a / n]);
    }
    for (const [p, r, g, b, a] of vals) {
      const i = p * 4;
      d[i] = r;
      d[i + 1] = g;
      d[i + 2] = b;
      d[i + 3] = a;
      known[p] = 2;
      filled.push(p);
    }
    const next = new Set<number>();
    for (const p of front) nbrs(p, (q) => !known[q] && next.add(q));
    front = [...next];
  }
  // Laplacian smoothing on the filled region only.
  for (let it = 0; it < smoothing; it++) {
    for (const p of filled) {
      let r = 0, g = 0, b = 0, a = 0, n = 0;
      nbrs(p, (q) => {
        const i = q * 4;
        r += d[i]!;
        g += d[i + 1]!;
        b += d[i + 2]!;
        a += d[i + 3]!;
        n++;
      });
      const i = p * 4;
      d[i] = r / n;
      d[i + 1] = g / n;
      d[i + 2] = b / n;
      d[i + 3] = a / n;
    }
  }
  return out;
}

// ───────────────────────────── brush dabs ─────────────────────────────

/** Soft round brush falloff: 1 in the core, 0 at the radius. `hardness` 0..1. */
export function falloff(dist: number, radius: number, hardness: number): number {
  if (dist >= radius) return 0;
  const core = radius * Math.min(0.99, Math.max(0, hardness));
  if (dist <= core) return 1;
  const t = (dist - core) / (radius - core);
  return 1 - t * t * (3 - 2 * t);
}

function forDab(img: Pixels, cx: number, cy: number, radius: number, fn: (i: number, x: number, y: number, k: number) => void, hardness = 0.5) {
  const x0 = Math.max(0, Math.floor(cx - radius)), x1 = Math.min(img.width - 1, Math.ceil(cx + radius));
  const y0 = Math.max(0, Math.floor(cy - radius)), y1 = Math.min(img.height - 1, Math.ceil(cy + radius));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const k = falloff(Math.hypot(x + 0.5 - cx, y + 0.5 - cy), radius, hardness);
      if (k > 0) fn((y * img.width + x) * 4, x, y, k);
    }
  }
}

/** Dodge (lighten) or burn (darken), weighted towards midtones like Photoshop's default range. */
export function dodgeBurnDab(img: Pixels, cx: number, cy: number, radius: number, exposure: number, mode: 'dodge' | 'burn', hardness = 0.3) {
  const d = img.data;
  forDab(img, cx, cy, radius, (i, _x, _y, k) => {
    for (let c = 0; c < 3; c++) {
      const v = d[i + c]! / 255;
      const mid = 4 * v * (1 - v) * 0.8 + 0.2;
      const amt = exposure * k * mid * 0.25;
      d[i + c] = 255 * (mode === 'dodge' ? v + (1 - v) * amt : v * (1 - amt));
    }
  }, hardness);
}

/** Clone stamp: copy from `src` at an offset (source = destination − offset). */
export function cloneDab(img: Pixels, src: Pixels, cx: number, cy: number, radius: number, ox: number, oy: number, opacity = 1, hardness = 0.5) {
  const d = img.data, s = src.data;
  forDab(img, cx, cy, radius, (i, x, y, k) => {
    const sx = Math.round(x - ox), sy = Math.round(y - oy);
    if (sx < 0 || sy < 0 || sx >= src.width || sy >= src.height) return;
    const j = (sy * src.width + sx) * 4;
    const t = k * opacity;
    for (let c = 0; c < 4; c++) d[i + c] = d[i + c]! + (s[j + c]! - d[i + c]!) * t;
  }, hardness);
}

/**
 * Healing brush: like the clone stamp, but the copied texture is shifted to the colour of the destination
 * area (mean of the ring around the dab), so repairs blend in.
 */
export function healDab(img: Pixels, src: Pixels, cx: number, cy: number, radius: number, ox: number, oy: number, hardness = 0.4) {
  const mean = (p: Pixels, x: number, y: number) => {
    let r = 0, g = 0, b = 0, n = 0;
    const R = radius * 1.4;
    for (let a = 0; a < 24; a++) {
      const px = Math.round(x + Math.cos((a / 24) * Math.PI * 2) * R), py = Math.round(y + Math.sin((a / 24) * Math.PI * 2) * R);
      if (px < 0 || py < 0 || px >= p.width || py >= p.height) continue;
      const i = (py * p.width + px) * 4;
      r += p.data[i]!;
      g += p.data[i + 1]!;
      b += p.data[i + 2]!;
      n++;
    }
    return n ? [r / n, g / n, b / n] : [0, 0, 0];
  };
  const dm = mean(img, cx, cy), sm = mean(src, cx - ox, cy - oy);
  const d = img.data, s = src.data;
  forDab(img, cx, cy, radius, (i, x, y, k) => {
    const sx = Math.round(x - ox), sy = Math.round(y - oy);
    if (sx < 0 || sy < 0 || sx >= src.width || sy >= src.height) return;
    const j = (sy * src.width + sx) * 4;
    for (let c = 0; c < 3; c++) d[i + c] = d[i + c]! + (s[j + c]! - sm[c]! + dm[c]! - d[i + c]!) * k;
  }, hardness);
}

/** Copy a rectangular region (clamped) so dabs can read pre-dab pixels without cloning the whole image. */
function region(img: Pixels, x0: number, y0: number, x1: number, y1: number): Pixels & { ox: number; oy: number } {
  const ox = Math.max(0, Math.floor(x0)), oy = Math.max(0, Math.floor(y0));
  const ex = Math.min(img.width, Math.ceil(x1) + 1), ey = Math.min(img.height, Math.ceil(y1) + 1);
  const w = Math.max(1, ex - ox), h = Math.max(1, ey - oy);
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h && oy + y < img.height; y++) {
    const start = ((oy + y) * img.width + ox) * 4;
    data.set(img.data.subarray(start, start + Math.min(w, img.width - ox) * 4), y * w * 4);
  }
  return { width: w, height: h, data, ox, oy };
}

/** Smudge: drags colour from the previous dab position towards the new one. */
export function smudgeDab(img: Pixels, fromX: number, fromY: number, toX: number, toY: number, radius: number, strength = 0.6) {
  const dx = toX - fromX, dy = toY - fromY;
  const snap = region(img, Math.min(fromX, toX) - radius - 1, Math.min(fromY, toY) - radius - 1, Math.max(fromX, toX) + radius + 1, Math.max(fromY, toY) + radius + 1);
  const d = img.data, s = snap.data;
  forDab(img, toX, toY, radius, (i, x, y, k) => {
    const sx = Math.round(x - dx) - snap.ox, sy = Math.round(y - dy) - snap.oy;
    if (sx < 0 || sy < 0 || sx >= snap.width || sy >= snap.height) return;
    const j = (sy * snap.width + sx) * 4;
    const t = k * strength;
    for (let c = 0; c < 4; c++) d[i + c] = d[i + c]! + (s[j + c]! - d[i + c]!) * t;
  });
}

function sample(p: Pixels, x: number, y: number, out: number[]) {
  const x0 = Math.max(0, Math.min(p.width - 1, Math.floor(x))), y0 = Math.max(0, Math.min(p.height - 1, Math.floor(y)));
  const x1 = Math.min(p.width - 1, x0 + 1), y1 = Math.min(p.height - 1, y0 + 1);
  const fx = Math.max(0, Math.min(1, x - x0)), fy = Math.max(0, Math.min(1, y - y0));
  const d = p.data;
  for (let c = 0; c < 4; c++) {
    const a = d[(y0 * p.width + x0) * 4 + c]!, b = d[(y0 * p.width + x1) * 4 + c]!;
    const e = d[(y1 * p.width + x0) * 4 + c]!, g = d[(y1 * p.width + x1) * 4 + c]!;
    out[c] = (a * (1 - fx) + b * fx) * (1 - fy) + (e * (1 - fx) + g * fx) * fy;
  }
}

/** Liquify forward warp: push pixels under the brush along (dx, dy). */
export function liquifyDab(img: Pixels, cx: number, cy: number, radius: number, dx: number, dy: number, strength = 0.8) {
  const m = Math.abs(dx) + Math.abs(dy) + 2;
  const src = region(img, cx - radius - m, cy - radius - m, cx + radius + m, cy + radius + m);
  const tmp = [0, 0, 0, 0];
  forDab(img, cx, cy, radius, (i, x, y, k) => {
    const t = k * strength;
    sample(src, x - dx * t - src.ox, y - dy * t - src.oy, tmp);
    img.data.set(tmp.map((v) => Math.round(v)), i);
  }, 0);
}

// ───────────────────────────── perspective ─────────────────────────────

/** Homography mapping the unit square to quad `q` (TL, TR, BR, BL). Returns 3×3 row-major. */
export function squareToQuad(q: { x: number; y: number }[]): number[] {
  const [p0, p1, p2, p3] = q as [{ x: number; y: number }, { x: number; y: number }, { x: number; y: number }, { x: number; y: number }];
  const dx1 = p1.x - p2.x, dx2 = p3.x - p2.x, dx3 = p0.x - p1.x + p2.x - p3.x;
  const dy1 = p1.y - p2.y, dy2 = p3.y - p2.y, dy3 = p0.y - p1.y + p2.y - p3.y;
  let g = 0, h = 0;
  if (Math.abs(dx3) > 1e-9 || Math.abs(dy3) > 1e-9) {
    const den = dx1 * dy2 - dx2 * dy1;
    g = (dx3 * dy2 - dx2 * dy3) / den;
    h = (dx1 * dy3 - dx3 * dy1) / den;
  }
  return [p1.x - p0.x + g * p1.x, p3.x - p0.x + h * p3.x, p0.x, p1.y - p0.y + g * p1.y, p3.y - p0.y + h * p3.y, p0.y, g, h, 1];
}

function invert3(m: number[]): number[] {
  const [a, b, c, d, e, f, g, h, i] = m as [number, number, number, number, number, number, number, number, number];
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * B + c * C;
  return [A / det, -(b * i - c * h) / det, (b * f - c * e) / det, B / det, (a * i - c * g) / det, -(a * f - c * d) / det, C / det, -(a * h - b * g) / det, (a * e - b * d) / det];
}

/**
 * Perspective-warp `src` so its corners land on `quad` (output pixel coordinates). Output size is the
 * quad's bounding box; returns the image plus its offset.
 */
export function perspectiveWarp(src: Pixels, quad: { x: number; y: number }[]): { pixels: Pixels; offsetX: number; offsetY: number } {
  const minX = Math.floor(Math.min(...quad.map((p) => p.x))), minY = Math.floor(Math.min(...quad.map((p) => p.y)));
  const maxX = Math.ceil(Math.max(...quad.map((p) => p.x))), maxY = Math.ceil(Math.max(...quad.map((p) => p.y)));
  const w = Math.max(1, maxX - minX), h = Math.max(1, maxY - minY);
  const H = squareToQuad(quad.map((p) => ({ x: p.x - minX, y: p.y - minY })));
  const Hi = invert3(H);
  const out = createPixels(w, h);
  const tmp = [0, 0, 0, 0];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const X = x + 0.5, Y = y + 0.5;
      const z = Hi[6]! * X + Hi[7]! * Y + Hi[8]!;
      const u = (Hi[0]! * X + Hi[1]! * Y + Hi[2]!) / z, v = (Hi[3]! * X + Hi[4]! * Y + Hi[5]!) / z;
      if (u < 0 || v < 0 || u > 1 || v > 1) continue;
      sample(src, u * src.width - 0.5, v * src.height - 0.5, tmp);
      out.data.set(tmp.map((c) => Math.round(c)), (y * w + x) * 4);
    }
  }
  return { pixels: out, offsetX: minX, offsetY: minY };
}

/** Bounding box of a mask's selected pixels, or null. */
export function maskBounds(mask: Mask, w: number, h: number): { x: number; y: number; width: number; height: number } | null {
  let minX = w, minY = h, maxX = -1, maxY = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (mask[y * w + x]! > 127) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  return maxX < 0 ? null : { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
}
