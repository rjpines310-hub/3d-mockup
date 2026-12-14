/**
 * Non-destructive adjustments + layer effects compiled into one SVG filter per node, in the node's local
 * coordinate space (userSpaceOnUse), so blur/shadow sizes are page pixels and export identically.
 */
import type { ReactElement } from 'react';
import type { Adjustments, DesignNode, Effect } from '@loomcad/canvas-engine';
import { hasAdjustments } from '@loomcad/canvas-engine';

function hexToRgb(hex: string): [number, number, number] {
  let h = hex.replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h.slice(0, 6), 16) || 0;
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

const f4 = (v: number) => +v.toFixed(4);

/** Extra space around the box the filter needs (shadows, glows, outlines, blur). */
export function filterPadding(n: DesignNode): number {
  let pad = 0;
  const a = n.adjustments ?? {};
  pad = Math.max(pad, (a.blur ?? 0) * 3, (a.motionBlur ?? 0) * 3);
  for (const e of n.effects) {
    if (!e.enabled) continue;
    if (e.type === 'dropShadow') pad = Math.max(pad, Math.abs(e.x) + Math.abs(e.y) + e.blur * 3 + e.spread);
    if (e.type === 'outerGlow') pad = Math.max(pad, e.blur * 3 + e.spread);
    if (e.type === 'stroke') pad = Math.max(pad, e.width + 2);
  }
  if (n.type === 'text') pad += n.fontSize * 0.5 + (n.background?.padding ?? 0) + (n.stroke?.width ?? 0);
  if ((n.type === 'shape' || n.type === 'path') && n.stroke) pad += n.stroke.width;
  return pad + 4;
}

export function needsFilter(n: DesignNode): boolean {
  return hasAdjustments(n.adjustments) || n.effects.some((e) => e.enabled);
}

/** SVG data URL with a gradient (or vignette) sized to the node box, used as an feImage. */
function gradientImage(w: number, h: number, body: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none"><defs>${body}</defs><rect width="${w}" height="${h}" fill="url(#g)"/></svg>`;
  return `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(svg)))}`;
}

function linearCoords(angle: number) {
  const r = (angle * Math.PI) / 180;
  const c = Math.cos(r) / 2, s = Math.sin(r) / 2;
  return { x1: f4(0.5 - c), y1: f4(0.5 - s), x2: f4(0.5 + c), y2: f4(0.5 + s) };
}

export function NodeFilter({ id, node }: { id: string; node: DesignNode }): ReactElement | null {
  if (!needsFilter(node)) return null;
  const w = Math.max(node.width, 1), h = Math.max(node.height, 1);
  const pad = filterPadding(node);
  const a = { ...node.adjustments } as Partial<Adjustments>;
  const prims: ReactElement[] = [];
  let k = 0;
  let cur = 'SourceGraphic';
  const next = () => `r${k++}`;
  const push = (el: (result: string) => ReactElement) => {
    const r = next();
    prims.push(el(r));
    cur = r;
    return r;
  };

  // ── adjustments ──
  const exposure = a.exposure ?? 0, contrast = a.contrast ?? 0, brightness = a.brightness ?? 0;
  if (exposure || contrast || brightness) {
    const es = Math.pow(2, exposure / 50);
    const cs = contrast >= 0 ? 1 + (contrast / 100) * 1.5 : 1 + contrast / 100;
    const slope = f4(es * cs), intercept = f4(0.5 * (1 - cs) + (brightness / 100) * 0.4);
    const inp = cur;
    push((r) => (
      <feComponentTransfer key={r} in={inp} result={r}>
        <feFuncR type="linear" slope={slope} intercept={intercept} />
        <feFuncG type="linear" slope={slope} intercept={intercept} />
        <feFuncB type="linear" slope={slope} intercept={intercept} />
      </feComponentTransfer>
    ));
  }
  const hi = (a.highlights ?? 0) / 100, sh = (a.shadows ?? 0) / 100;
  if (hi || sh) {
    const table = Array.from({ length: 17 }, (_, i) => {
      const v = i / 16;
      const ws = 6.75 * v * (1 - v) * (1 - v), wh = 6.75 * v * v * (1 - v);
      return f4(Math.max(0, Math.min(1, v + sh * 0.35 * ws + hi * 0.35 * wh)));
    }).join(' ');
    const inp = cur;
    push((r) => (
      <feComponentTransfer key={r} in={inp} result={r}>
        <feFuncR type="table" tableValues={table} />
        <feFuncG type="table" tableValues={table} />
        <feFuncB type="table" tableValues={table} />
      </feComponentTransfer>
    ));
  }
  const sat = (1 + (a.saturation ?? 0) / 100) * (1 - (a.grayscale ?? 0) / 100);
  if (Math.abs(sat - 1) > 1e-4) {
    const inp = cur;
    push((r) => <feColorMatrix key={r} in={inp} type="saturate" values={String(f4(Math.max(0, sat)))} result={r} />);
  }
  if (a.hue) {
    const inp = cur;
    push((r) => <feColorMatrix key={r} in={inp} type="hueRotate" values={String(a.hue)} result={r} />);
  }
  const temp = (a.temperature ?? 0) / 100, tint = (a.tint ?? 0) / 100;
  if (temp || tint) {
    const rOff = f4(temp * 0.12 + tint * 0.05), gOff = f4(-tint * 0.1), bOff = f4(-temp * 0.12 + tint * 0.05);
    const inp = cur;
    push((r) => <feColorMatrix key={r} in={inp} type="matrix" values={`1 0 0 0 ${rOff} 0 1 0 0 ${gOff} 0 0 1 0 ${bOff} 0 0 0 1 0`} result={r} />);
  }
  if (a.sharpen) {
    const s = f4((a.sharpen / 100) * 0.9);
    const inp = cur;
    push((r) => <feConvolveMatrix key={r} in={inp} order="3" preserveAlpha="true" kernelMatrix={`0 ${-s} 0 ${-s} ${f4(1 + 4 * s)} ${-s} 0 ${-s} 0`} result={r} />);
  }
  if (a.blur || a.motionBlur) {
    const inp = cur;
    push((r) => <feGaussianBlur key={r} in={inp} stdDeviation={`${f4((a.blur ?? 0) + (a.motionBlur ?? 0))} ${f4(a.blur ?? 0)}`} result={r} />);
  }
  if (a.vignette) {
    const v = a.vignette / 100;
    const href = gradientImage(w, h, `<radialGradient id="g" cx="0.5" cy="0.5" r="0.72"><stop offset="0.45" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="${f4(v)}"/></radialGradient>`);
    const base = cur;
    const img = next();
    prims.push(<feImage key={img} href={href} x={0} y={0} width={w} height={h} preserveAspectRatio="none" result={img} />);
    const clipped = next();
    prims.push(<feComposite key={clipped} in={img} in2={base} operator="in" result={clipped} />);
    push((r) => <feComposite key={r} in={clipped} in2={base} operator="over" result={r} />);
  }

  const fx = node.effects.filter((e) => e.enabled);
  const of = <T extends Effect['type']>(t: T) => fx.filter((e) => e.type === t) as Extract<Effect, { type: T }>[];

  // ── colour effects (applied to the content) ──
  for (const e of of('duotone')) {
    const [dr, dg, db] = hexToRgb(e.dark), [lr, lg, lb] = hexToRgb(e.light);
    const gray = next();
    const inp = cur;
    prims.push(<feColorMatrix key={gray} in={inp} type="saturate" values="0" result={gray} />);
    push((r) => (
      <feComponentTransfer key={r} in={gray} result={r}>
        <feFuncR type="table" tableValues={`${f4(dr)} ${f4(lr)}`} />
        <feFuncG type="table" tableValues={`${f4(dg)} ${f4(lg)}`} />
        <feFuncB type="table" tableValues={`${f4(db)} ${f4(lb)}`} />
      </feComponentTransfer>
    ));
  }
  for (const e of of('colorOverlay')) {
    const flood = next(), masked = next();
    const base = cur;
    prims.push(<feFlood key={flood} floodColor={e.color} floodOpacity={e.opacity} result={flood} />);
    prims.push(<feComposite key={masked} in={flood} in2={base} operator="in" result={masked} />);
    push((r) => <feComposite key={r} in={masked} in2={base} operator="over" result={r} />);
  }
  for (const e of of('gradientOverlay')) {
    const c = linearCoords(e.angle);
    const href = gradientImage(w, h, `<linearGradient id="g" x1="${c.x1}" y1="${c.y1}" x2="${c.x2}" y2="${c.y2}"><stop offset="0" stop-color="${e.from}" stop-opacity="${e.opacity}"/><stop offset="1" stop-color="${e.to}" stop-opacity="${e.opacity}"/></linearGradient>`);
    const img = next(), masked = next();
    const base = cur;
    prims.push(<feImage key={img} href={href} x={0} y={0} width={w} height={h} preserveAspectRatio="none" result={img} />);
    prims.push(<feComposite key={masked} in={img} in2={base} operator="in" result={masked} />);
    push((r) => <feComposite key={r} in={masked} in2={base} operator="over" result={r} />);
  }
  for (const e of of('noise')) {
    const turb = next(), gray = next(), masked = next();
    const base = cur;
    prims.push(<feTurbulence key={turb} type="fractalNoise" baseFrequency={f4(e.scale)} numOctaves={2} seed={3} stitchTiles="stitch" result={turb} />);
    prims.push(<feColorMatrix key={gray} in={turb} type="matrix" values={`0.33 0.33 0.33 0 0 0.33 0.33 0.33 0 0 0.33 0.33 0.33 0 0 0 0 0 0 ${f4(e.amount / 100)}`} result={gray} />);
    prims.push(<feComposite key={masked} in={gray} in2={base} operator="in" result={masked} />);
    push((r) => <feBlend key={r} in={masked} in2={base} mode="overlay" result={r} />);
  }

  // ── feather (soft alpha edge) ──
  let alpha = 'SourceAlpha';
  for (const e of of('feather')) {
    const er = next(), bl = next();
    prims.push(<feMorphology key={er} in="SourceAlpha" operator="erode" radius={f4(e.radius / 2)} result={er} />);
    prims.push(<feGaussianBlur key={bl} in={er} stdDeviation={f4(e.radius / 2)} result={bl} />);
    const base = cur;
    push((r) => <feComposite key={r} in={base} in2={bl} operator="in" result={r} />);
    alpha = bl;
  }

  // ── inner effects (inside the content) ──
  const inverted = () => {
    const r = next();
    prims.push(
      <feComponentTransfer key={r} in={alpha} result={r}>
        <feFuncA type="table" tableValues="1 0" />
      </feComponentTransfer>,
    );
    return r;
  };
  for (const e of [...of('innerShadow'), ...of('innerGlow')]) {
    const inv = inverted();
    let src = inv;
    if (e.type === 'innerShadow') {
      const o = next();
      prims.push(<feOffset key={o} in={inv} dx={e.x} dy={e.y} result={o} />);
      src = o;
    }
    const bl = next(), flood = next(), col = next(), inside = next();
    prims.push(<feGaussianBlur key={bl} in={src} stdDeviation={f4(e.blur)} result={bl} />);
    prims.push(<feFlood key={flood} floodColor={e.color} floodOpacity={e.opacity} result={flood} />);
    prims.push(<feComposite key={col} in={flood} in2={bl} operator="in" result={col} />);
    prims.push(<feComposite key={inside} in={col} in2={alpha} operator="in" result={inside} />);
    const base = cur;
    push((r) => <feComposite key={r} in={inside} in2={base} operator="over" result={r} />);
  }

  // ── outer effects (behind the content) ──
  const behind: string[] = [];
  for (const e of of('dropShadow')) {
    let src = alpha;
    if (e.spread > 0) {
      const d = next();
      prims.push(<feMorphology key={d} in={alpha} operator="dilate" radius={f4(e.spread)} result={d} />);
      src = d;
    }
    const o = next(), bl = next(), flood = next(), col = next();
    prims.push(<feOffset key={o} in={src} dx={e.x} dy={e.y} result={o} />);
    prims.push(<feGaussianBlur key={bl} in={o} stdDeviation={f4(e.blur / 2)} result={bl} />);
    prims.push(<feFlood key={flood} floodColor={e.color} floodOpacity={e.opacity} result={flood} />);
    prims.push(<feComposite key={col} in={flood} in2={bl} operator="in" result={col} />);
    behind.push(col);
  }
  for (const e of of('outerGlow')) {
    const d = next(), bl = next(), flood = next(), col = next();
    prims.push(<feMorphology key={d} in={alpha} operator="dilate" radius={f4(Math.max(0.01, e.spread))} result={d} />);
    prims.push(<feGaussianBlur key={bl} in={d} stdDeviation={f4(e.blur / 2)} result={bl} />);
    prims.push(<feFlood key={flood} floodColor={e.color} floodOpacity={e.opacity} result={flood} />);
    prims.push(<feComposite key={col} in={flood} in2={bl} operator="in" result={col} />);
    behind.push(col);
  }
  for (const e of of('stroke')) {
    const d = next(), flood = next(), col = next();
    prims.push(<feMorphology key={d} in={alpha} operator="dilate" radius={f4(e.width)} result={d} />);
    prims.push(<feFlood key={flood} floodColor={e.color} floodOpacity={e.opacity} result={flood} />);
    prims.push(<feComposite key={col} in={flood} in2={d} operator="in" result={col} />);
    behind.push(col);
  }
  if (behind.length) {
    const top = cur;
    push((r) => (
      <feMerge key={r} result={r}>
        {behind.map((b) => (
          <feMergeNode key={b} in={b} />
        ))}
        <feMergeNode in={top} />
      </feMerge>
    ));
  }

  return (
    <filter id={id} filterUnits="userSpaceOnUse" primitiveUnits="userSpaceOnUse" x={-pad} y={-pad} width={w + 2 * pad} height={h + 2 * pad} colorInterpolationFilters="sRGB">
      {prims}
    </filter>
  );
}

export const FILTER_PRESETS: { id: string; label: string; adjustments: Partial<Adjustments> }[] = [
  { id: 'none', label: 'Original', adjustments: {} },
  { id: 'vivid', label: 'Vivid', adjustments: { saturation: 35, contrast: 15 } },
  { id: 'warm', label: 'Warm', adjustments: { temperature: 40, saturation: 10 } },
  { id: 'cool', label: 'Cool', adjustments: { temperature: -40, tint: -5 } },
  { id: 'bw', label: 'Mono', adjustments: { grayscale: 100, contrast: 20 } },
  { id: 'fade', label: 'Fade', adjustments: { contrast: -30, brightness: 10, saturation: -20 } },
  { id: 'drama', label: 'Drama', adjustments: { contrast: 45, shadows: -30, highlights: 20, saturation: -10, vignette: 50 } },
  { id: 'vintage', label: 'Vintage', adjustments: { temperature: 30, saturation: -35, contrast: -10, tint: 10, vignette: 35 } },
  { id: 'noir', label: 'Noir', adjustments: { grayscale: 100, contrast: 60, exposure: -10, vignette: 60 } },
  { id: 'dreamy', label: 'Dreamy', adjustments: { brightness: 15, contrast: -15, blur: 1, saturation: 15 } },
];
