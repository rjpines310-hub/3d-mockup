/**
 * Text layout for text nodes: wrapping, transforms, vertical and curved text. Measured with a 2D canvas
 * using the same font string the SVG renderer uses, so the box always matches what is drawn.
 */
import type { TextNode } from '@loomcad/canvas-engine';
import { localMatrix, apply } from '@loomcad/canvas-engine';

let ctx: CanvasRenderingContext2D | null = null;
function measureCtx() {
  if (!ctx) ctx = document.createElement('canvas').getContext('2d')!;
  return ctx;
}

export const fontString = (n: Pick<TextNode, 'italic' | 'fontWeight' | 'fontSize' | 'fontFamily'>) =>
  `${n.italic ? 'italic ' : ''}${n.fontWeight} ${n.fontSize}px "${n.fontFamily}", sans-serif`;

export function transformText(text: string, t: TextNode['textTransform']): string {
  if (t === 'uppercase') return text.toUpperCase();
  if (t === 'lowercase') return text.toLowerCase();
  if (t === 'capitalize') return text.replace(/(^|\s)(\p{L})/gu, (_m, s: string, c: string) => s + c.toUpperCase());
  return text;
}

function measure(s: string, n: TextNode): number {
  const c = measureCtx();
  c.font = fontString(n);
  // Letter spacing is added after every glyph (SVG behaviour).
  return c.measureText(s).width + n.letterSpacing * [...s].length;
}

export interface TextLayout {
  lines: { text: string; width: number }[];
  lineHeight: number;
  /** Baseline offset of the first line from the box top. */
  ascent: number;
  width: number;
  height: number;
  /** Curved text: arc radius (positive = arch) and the full string. */
  arc?: { radius: number; sweep: number; text: string; length: number };
}

function ascentOf(n: TextNode): number {
  const c = measureCtx();
  c.font = fontString(n);
  const m = c.measureText('Hg');
  const asc = m.fontBoundingBoxAscent || n.fontSize * 0.8;
  const desc = m.fontBoundingBoxDescent || n.fontSize * 0.2;
  // Centre the font box in the line box.
  const lh = n.fontSize * n.lineHeight;
  return (lh - (asc + desc)) / 2 + asc;
}

function wrap(text: string, n: TextNode, maxWidth: number): { text: string; width: number }[] {
  const out: { text: string; width: number }[] = [];
  for (const para of text.split('\n')) {
    if (!para) {
      out.push({ text: '', width: 0 });
      continue;
    }
    const words = para.split(/(\s+)/);
    let line = '';
    for (const w of words) {
      const candidate = line + w;
      if (!line || measure(candidate.trimEnd(), n) <= maxWidth) {
        line = candidate;
        // A single word longer than the box: break it by characters.
        if (measure(line.trimEnd(), n) > maxWidth && !/\s/.test(line.trim())) {
          let chunk = '';
          for (const ch of [...line]) {
            if (chunk && measure(chunk + ch, n) > maxWidth) {
              out.push({ text: chunk, width: measure(chunk, n) });
              chunk = ch;
            } else chunk += ch;
          }
          line = chunk;
        }
        continue;
      }
      out.push({ text: line.trimEnd(), width: measure(line.trimEnd(), n) });
      line = w.trimStart();
    }
    out.push({ text: line.trimEnd(), width: measure(line.trimEnd(), n) });
  }
  return out;
}

export function layoutText(n: TextNode): TextLayout {
  const text = transformText(n.text, n.textTransform);
  const lineHeight = n.fontSize * n.lineHeight;
  const ascent = ascentOf(n);
  if (n.vertical) {
    // One column per line, glyphs stacked top → bottom, columns left → right.
    const cols = text.split('\n');
    const maxChars = Math.max(1, ...cols.map((c) => [...c].length));
    const colW = lineHeight;
    return {
      lines: cols.map((t) => ({ text: t, width: [...t].length * n.fontSize * n.lineHeight })),
      lineHeight,
      ascent,
      width: Math.max(colW * cols.length, 1),
      height: maxChars * (n.fontSize + n.letterSpacing) + n.fontSize * 0.25,
    };
  }
  if (n.curve) {
    const flat = text.replace(/\n/g, ' ');
    const length = Math.max(1, measure(flat, n));
    // |curve| 100 → almost a full circle.
    const sweep = (Math.abs(n.curve) / 100) * Math.PI * 1.9;
    const radius = length / sweep;
    const chord = sweep < Math.PI ? 2 * radius * Math.sin(sweep / 2) : 2 * radius;
    const sag = sweep < Math.PI ? radius * (1 - Math.cos(sweep / 2)) : radius * (1 - Math.cos(sweep / 2));
    const width = chord + n.fontSize;
    const height = Math.min(2 * radius, sag) + lineHeight;
    return { lines: [{ text: flat, width: length }], lineHeight, ascent, width, height: Math.max(height, lineHeight), arc: { radius, sweep, text: flat, length } };
  }
  const lines = wrap(text, n, Math.max(1, n.width));
  return { lines, lineHeight, ascent, width: n.width, height: Math.max(lineHeight, lines.length * lineHeight) };
}

/**
 * Re-fit a text node's box to its layout. Straight text keeps its width and grows downward from the top
 * edge; curved and vertical text size themselves and stay centred.
 */
export function fitText(n: TextNode): TextNode {
  const l = layoutText(n);
  const auto = n.vertical || !!n.curve;
  const w = auto ? l.width : n.width;
  const h = l.height;
  if (Math.abs(w - n.width) < 0.01 && Math.abs(h - n.height) < 0.01) return n;
  const m = localMatrix(n);
  // Anchor in old local coords and the same anchor in new local coords.
  const a0 = auto ? { x: n.width / 2, y: n.height / 2 } : { x: n.width / 2, y: 0 };
  const a1 = auto ? { x: w / 2, y: h / 2 } : { x: w / 2, y: 0 };
  const p = apply(m, a0);
  const next = { ...n, width: w, height: h };
  const m2 = localMatrix(next);
  const q = apply(m2, a1);
  return { ...next, x: next.x + (p.x - q.x), y: next.y + (p.y - q.y) };
}

/** Characters used per font family (for export font embedding). */
export function fontUsage(texts: TextNode[]): Map<string, Set<number>> {
  const out = new Map<string, Set<number>>();
  for (const t of texts) {
    const s = out.get(t.fontFamily) ?? new Set<number>();
    for (const ch of transformText(t.text, t.textTransform)) s.add(ch.codePointAt(0)!);
    out.set(t.fontFamily, s);
  }
  return out;
}
