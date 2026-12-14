import type {
  Adjustments,
  CanvasDocument,
  DesignNode,
  Effect,
  EffectType,
  GroupNode,
  ImageNode,
  Page,
  Paint,
  PathNode,
  ShapeKind,
  ShapeNode,
  Stroke,
  TextNode,
} from './types';

let counter = 0;
export function newId(prefix = 'n'): string {
  counter = (counter + 1) % 1e6;
  const rnd = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}${counter.toString(36)}${rnd}`;
}

export const solid = (color: string): Paint => ({ type: 'solid', color });

export const NEUTRAL_ADJUSTMENTS: Adjustments = {
  brightness: 0,
  contrast: 0,
  saturation: 0,
  hue: 0,
  exposure: 0,
  temperature: 0,
  tint: 0,
  highlights: 0,
  shadows: 0,
  grayscale: 0,
  blur: 0,
  motionBlur: 0,
  sharpen: 0,
  vignette: 0,
};

/** Slider ranges per adjustment: [min, max, step]. */
export const ADJUSTMENT_RANGES: Record<keyof Adjustments, [number, number, number]> = {
  brightness: [-100, 100, 1],
  contrast: [-100, 100, 1],
  saturation: [-100, 100, 1],
  hue: [-180, 180, 1],
  exposure: [-100, 100, 1],
  temperature: [-100, 100, 1],
  tint: [-100, 100, 1],
  highlights: [-100, 100, 1],
  shadows: [-100, 100, 1],
  grayscale: [0, 100, 1],
  blur: [0, 50, 0.5],
  motionBlur: [0, 60, 0.5],
  sharpen: [0, 100, 1],
  vignette: [0, 100, 1],
};

export function hasAdjustments(a: Partial<Adjustments> | undefined): boolean {
  if (!a) return false;
  return (Object.keys(a) as (keyof Adjustments)[]).some((k) => (a[k] ?? 0) !== 0);
}

const base = (name: string, x: number, y: number, width: number, height: number) => ({
  id: newId(),
  name,
  x,
  y,
  width,
  height,
  rotation: 0,
  flipX: false,
  flipY: false,
  opacity: 1,
  visible: true,
  locked: false,
  blendMode: 'normal' as const,
  effects: [] as Effect[],
});

export const SHAPE_LABELS: Record<ShapeKind, string> = {
  rect: 'Rectangle',
  ellipse: 'Ellipse',
  triangle: 'Triangle',
  polygon: 'Polygon',
  star: 'Star',
  line: 'Line',
  arrow: 'Arrow',
  custom: 'Shape',
};

export function createShape(shape: ShapeKind, x: number, y: number, width: number, height: number, opts: Partial<ShapeNode> = {}): ShapeNode {
  const lineLike = shape === 'line' || shape === 'arrow';
  const stroke: Stroke | null = lineLike ? { color: '#1f2430', width: 6, dash: 'solid', cap: 'round', join: 'round' } : null;
  return {
    ...base(SHAPE_LABELS[shape], x, y, width, height),
    type: 'shape',
    shape,
    fill: lineLike ? { type: 'none' } : solid('#7c9cff'),
    stroke,
    cornerRadius: 0,
    sides: shape === 'star' ? 5 : 6,
    innerRatio: 0.45,
    ...opts,
  };
}

export function createText(text: string, x: number, y: number, opts: Partial<TextNode> = {}): TextNode {
  const fontSize = opts.fontSize ?? 64;
  return {
    ...base(text.split('\n')[0]!.slice(0, 32) || 'Text', x, y, opts.width ?? Math.max(120, text.length * fontSize * 0.55), opts.height ?? fontSize * 1.2),
    type: 'text',
    text,
    fontFamily: 'Inter',
    fontSize,
    fontWeight: 700,
    italic: false,
    underline: false,
    strike: false,
    fill: solid('#111318'),
    align: 'center',
    letterSpacing: 0,
    lineHeight: 1.2,
    textTransform: 'none',
    background: null,
    stroke: null,
    curve: 0,
    vertical: false,
    ...opts,
  };
}

export function createImage(assetId: string, name: string, x: number, y: number, width: number, height: number): ImageNode {
  return { ...base(name, x, y, width, height), type: 'image', assetId, lockAspect: true, crop: null, shapeMask: null, cornerRadius: 0 };
}

export function createPath(anchors: PathNode['anchors'], closed: boolean, x: number, y: number, width: number, height: number, opts: Partial<PathNode> = {}): PathNode {
  return {
    ...base('Path', x, y, width, height),
    type: 'path',
    anchors,
    closed,
    fill: closed ? solid('#7c9cff') : { type: 'none' },
    stroke: { color: '#1f2430', width: 4, dash: 'solid', cap: 'round', join: 'round' },
    ...opts,
  };
}

export function createGroup(children: DesignNode[], x: number, y: number, width: number, height: number): GroupNode {
  return { ...base('Group', x, y, width, height), type: 'group', children };
}

export function createEffect(type: EffectType): Effect {
  const id = newId('fx');
  switch (type) {
    case 'dropShadow':
      return { id, type, enabled: true, color: '#000000', opacity: 0.35, x: 6, y: 10, blur: 12, spread: 0 };
    case 'innerShadow':
      return { id, type, enabled: true, color: '#000000', opacity: 0.5, x: 4, y: 4, blur: 6 };
    case 'outerGlow':
      return { id, type, enabled: true, color: '#ffd166', opacity: 0.8, blur: 14, spread: 2 };
    case 'innerGlow':
      return { id, type, enabled: true, color: '#ffffff', opacity: 0.7, blur: 8 };
    case 'stroke':
      return { id, type, enabled: true, color: '#ffffff', opacity: 1, width: 6 };
    case 'colorOverlay':
      return { id, type, enabled: true, color: '#e4572e', opacity: 0.6 };
    case 'gradientOverlay':
      return { id, type, enabled: true, from: '#7c3aed', to: '#f97316', angle: 90, opacity: 0.7 };
    case 'duotone':
      return { id, type, enabled: true, dark: '#1d1b4b', light: '#ff9e7a' };
    case 'noise':
      return { id, type, enabled: true, amount: 30, scale: 0.9 };
    case 'feather':
      return { id, type, enabled: true, radius: 12 };
  }
}

export const EFFECT_LABELS: Record<EffectType, string> = {
  dropShadow: 'Drop shadow',
  innerShadow: 'Inner shadow',
  outerGlow: 'Outer glow',
  innerGlow: 'Inner glow',
  stroke: 'Outline',
  colorOverlay: 'Colour overlay',
  gradientOverlay: 'Gradient overlay',
  duotone: 'Duotone',
  noise: 'Noise',
  feather: 'Feather',
};

export function createPage(width = 1080, height = 1080, name = 'Page 1'): Page {
  return { id: newId('pg'), name, width, height, background: { color: '#ffffff' }, nodes: [], guides: { v: [], h: [] } };
}

export function createDocument(name = 'Untitled design', width = 1080, height = 1080): CanvasDocument {
  const now = new Date().toISOString();
  return { schemaVersion: 1, id: newId('doc'), name, createdAt: now, updatedAt: now, pages: [createPage(width, height)], assets: {}, fonts: [] };
}

/** Deep copy of a node subtree with fresh ids (effects too). */
export function cloneWithNewIds<T extends DesignNode>(n: T): T {
  const effects = n.effects.map((e) => ({ ...e, id: newId('fx') }));
  if (n.type === 'group') return { ...n, id: newId(), effects, children: n.children.map(cloneWithNewIds) } as T;
  return { ...n, id: newId(), effects };
}

export function clonePage(p: Page): Page {
  return { ...p, id: newId('pg'), name: `${p.name} copy`, nodes: p.nodes.map(cloneWithNewIds), guides: { v: [...p.guides.v], h: [...p.guides.h] } };
}

export interface SizePreset {
  label: string;
  width: number;
  height: number;
  group: string;
}

export const SIZE_PRESETS: SizePreset[] = [
  { group: 'Apparel print', label: 'Chest print 30×40 cm @150dpi', width: 1772, height: 2362 },
  { group: 'Apparel print', label: 'Left chest 10×10 cm @300dpi', width: 1181, height: 1181 },
  { group: 'Apparel print', label: 'Full back 35×45 cm @150dpi', width: 2067, height: 2657 },
  { group: 'Social', label: 'Instagram post', width: 1080, height: 1080 },
  { group: 'Social', label: 'Instagram story', width: 1080, height: 1920 },
  { group: 'Social', label: 'Facebook cover', width: 1640, height: 624 },
  { group: 'Social', label: 'YouTube thumbnail', width: 1280, height: 720 },
  { group: 'Print', label: 'A4 portrait @150dpi', width: 1240, height: 1754 },
  { group: 'Print', label: 'Poster 18×24 in @100dpi', width: 1800, height: 2400 },
  { group: 'Print', label: 'Business card', width: 1050, height: 600 },
  { group: 'Screen', label: 'Presentation 16:9', width: 1920, height: 1080 },
  { group: 'Screen', label: 'Logo', width: 1000, height: 1000 },
];
