/** Built-in starter templates, made of ordinary editable nodes. */
import type { CanvasDocument, DesignNode, Page, Paint } from './types';
import { createDocument, createEffect, createShape, createText, solid } from './factory';
import { CUSTOM_SHAPES } from './shapes';

export interface TemplateDef {
  id: string;
  name: string;
  category: 'Apparel' | 'Social' | 'Print' | 'Brand';
  width: number;
  height: number;
  /** Preview background for the gallery card. */
  swatch: string;
  build(): Page['nodes'];
  background: Page['background'];
}

const lin = (angle: number, a: string, b: string): Paint => ({ type: 'linear', angle, stops: [{ offset: 0, color: a }, { offset: 1, color: b }] });
const custom = (id: string) => CUSTOM_SHAPES.find((s) => s.id === id)!.path;
const shadow = <T extends DesignNode>(n: T, o: Partial<{ x: number; y: number; blur: number; opacity: number }> = {}): T => ({ ...n, effects: [...n.effects, { ...createEffect('dropShadow'), ...o } as never] });

export const TEMPLATES: TemplateDef[] = [
  {
    id: 'street-chest',
    name: 'Streetwear chest print',
    category: 'Apparel',
    width: 1772,
    height: 2362,
    swatch: '#3f5f4a',
    background: { color: null },
    build: () => [
      createText('BUILD IT.', 136, 640, { width: 1500, fontFamily: 'Permanent Marker', fontSize: 300, fill: solid('#ffffff'), curve: 18, name: 'Headline' }),
      createText('NOT\nGENERATE IT.', 236, 1060, { width: 1300, fontFamily: 'Permanent Marker', fontSize: 210, lineHeight: 1.05, fill: solid('#ffffff'), name: 'Subline' }),
      createShape('rect', 486, 1640, 800, 14, { fill: solid('#ffffff'), name: 'Rule' }),
      createText('EST. 2026 · MADE BY HAND', 286, 1700, { width: 1200, fontFamily: 'Oswald', fontWeight: 500, fontSize: 64, letterSpacing: 18, fill: solid('#ffffff'), name: 'Tagline' }),
    ],
  },
  {
    id: 'vintage-badge',
    name: 'Vintage badge',
    category: 'Apparel',
    width: 1000,
    height: 1000,
    swatch: '#f3e9d6',
    background: { color: null },
    build: () => [
      createShape('ellipse', 100, 100, 800, 800, { fill: solid('#f3e9d6'), stroke: { color: '#2b2118', width: 18, dash: 'solid' }, name: 'Badge' }),
      createShape('ellipse', 150, 150, 700, 700, { fill: { type: 'none' }, stroke: { color: '#2b2118', width: 6, dash: 'dashed' }, name: 'Stitch ring' }),
      createText('MOUNTAIN CLUB', 150, 210, { width: 700, fontFamily: 'Oswald', fontSize: 92, letterSpacing: 8, fill: solid('#2b2118'), curve: 55, name: 'Arc title' }),
      createShape('custom', 380, 380, 240, 200, { customPath: 'M0 100 L35 30 L55 62 L75 0 L100 100 Z', fill: solid('#c0532f'), name: 'Peaks' }),
      createText('EST. 1998', 250, 640, { width: 500, fontFamily: 'Bebas Neue', fontWeight: 400, fontSize: 96, letterSpacing: 10, fill: solid('#2b2118'), name: 'Year' }),
      createShape('star', 190, 470, 60, 60, { fill: solid('#c0532f'), name: 'Star left' }),
      createShape('star', 750, 470, 60, 60, { fill: solid('#c0532f'), name: 'Star right' }),
    ],
  },
  {
    id: 'sale-post',
    name: 'Drop announcement',
    category: 'Social',
    width: 1080,
    height: 1080,
    swatch: '#7c3aed',
    background: { color: '#7c3aed', paint: lin(135, '#7c3aed', '#f97316') },
    build: () => [
      shadow(createText('NEW DROP', 90, 300, { width: 900, fontFamily: 'Bebas Neue', fontWeight: 400, fontSize: 230, fill: solid('#ffffff'), name: 'Headline' }), { y: 14, blur: 24, opacity: 0.3 }),
      createText('Heavyweight tees · Friday 6 PM', 140, 560, { width: 800, fontFamily: 'Inter', fontWeight: 600, fontSize: 44, fill: solid('#fff4e6'), name: 'Details' }),
      shadow(createShape('rect', 340, 700, 400, 110, { cornerRadius: 55, fill: solid('#111318'), name: 'Button' })),
      createText('SHOP NOW', 340, 727, { width: 400, fontFamily: 'Inter', fontWeight: 800, fontSize: 46, letterSpacing: 4, fill: solid('#ffffff'), name: 'Button label' }),
      createShape('custom', 860, 80, 140, 140, { customPath: custom('badge'), fill: solid('#ffd166'), rotation: 12, name: 'Burst' }),
      createText('-20%', 860, 124, { width: 140, fontFamily: 'Inter', fontWeight: 900, fontSize: 40, fill: solid('#111318'), rotation: 12, name: 'Burst label' }),
    ],
  },
  {
    id: 'event-poster',
    name: 'Event poster',
    category: 'Print',
    width: 1800,
    height: 2400,
    swatch: '#111318',
    background: { color: '#111318' },
    build: () => [
      createShape('ellipse', 300, 260, 1200, 1200, { fill: lin(160, '#ff5f6d', '#ffc371'), name: 'Sun', effects: [{ ...createEffect('outerGlow'), color: '#ff8a65', blur: 60, opacity: 0.6 } as never] }),
      createShape('rect', 0, 1100, 1800, 1300, { fill: solid('#111318'), name: 'Horizon' }),
      createText('SUMMER\nSOUND', 150, 1180, { width: 1500, fontFamily: 'Bebas Neue', fontWeight: 400, fontSize: 380, lineHeight: 0.9, fill: solid('#ffffff'), name: 'Title' }),
      createText('LIVE · 21.06 · WAREHOUSE 9', 150, 1960, { width: 1500, fontFamily: 'Oswald', fontWeight: 500, fontSize: 90, letterSpacing: 12, fill: solid('#ffc371'), name: 'Info' }),
    ],
  },
  {
    id: 'business-card',
    name: 'Business card',
    category: 'Print',
    width: 1050,
    height: 600,
    swatch: '#f5f5f0',
    background: { color: '#f5f5f0' },
    build: () => [
      createShape('rect', 0, 0, 24, 600, { fill: solid('#2d6cdf'), name: 'Accent bar' }),
      createText('Alex Morgan', 90, 180, { width: 700, align: 'left', fontFamily: 'Playfair Display', fontSize: 76, fill: solid('#111318'), name: 'Name' }),
      createText('Founder · Threadline Studio', 90, 290, { width: 700, align: 'left', fontFamily: 'Inter', fontWeight: 500, fontSize: 32, fill: solid('#5d636d'), name: 'Role' }),
      createText('hello@threadline.studio\n+1 555 0100', 90, 400, { width: 700, align: 'left', fontFamily: 'Inter', fontWeight: 400, fontSize: 28, lineHeight: 1.5, fill: solid('#111318'), name: 'Contact' }),
      createShape('polygon', 840, 220, 140, 160, { sides: 6, fill: solid('#2d6cdf'), name: 'Mark' }),
    ],
  },
  {
    id: 'minimal-logo',
    name: 'Minimal logo',
    category: 'Brand',
    width: 1000,
    height: 1000,
    swatch: '#ffffff',
    background: { color: '#ffffff' },
    build: () => [
      createShape('rect', 350, 240, 300, 300, { cornerRadius: 80, fill: lin(45, '#2d6cdf', '#7c9cff'), name: 'Mark' }),
      createShape('custom', 420, 310, 160, 160, { customPath: custom('bolt'), fill: solid('#ffffff'), name: 'Bolt' }),
      createText('VOLTWEAR', 150, 610, { width: 700, fontFamily: 'Inter', fontWeight: 900, fontSize: 110, letterSpacing: 6, fill: solid('#111318'), name: 'Wordmark' }),
      createText('PERFORMANCE APPAREL', 150, 750, { width: 700, fontFamily: 'Inter', fontWeight: 500, fontSize: 34, letterSpacing: 14, fill: solid('#5d636d'), name: 'Tagline' }),
    ],
  },
];

export function documentFromTemplate(t: TemplateDef): CanvasDocument {
  const doc = createDocument(t.name, t.width, t.height);
  const page = doc.pages[0]!;
  return { ...doc, pages: [{ ...page, background: t.background, nodes: t.build() }] };
}

export function pageFromTemplate(t: TemplateDef, base: Page): Page {
  return { ...base, width: t.width, height: t.height, background: t.background, nodes: t.build() };
}
