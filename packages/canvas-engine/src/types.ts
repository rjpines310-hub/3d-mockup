/**
 * Artwork Designer document model.
 *
 * A design is a list of pages; each page holds a tree of nodes drawn bottom → top. Every node has a box
 * (`x`, `y`, `width`, `height`) in its parent's coordinate frame (the page, or the enclosing group's frame,
 * whose origin is the group's top-left corner), rotated by `rotation` degrees about the box centre and
 * optionally mirrored. Content is drawn in the box's local frame `[0, width] × [0, height]`.
 *
 * Everything visual (adjustments, effects, masks, crop, blend) is stored as parameters, so edits stay
 * non-destructive. Pixel tools write a new bitmap asset and keep `originalAssetId` so the original can be restored.
 */

export type BlendMode =
  | 'normal'
  | 'multiply'
  | 'screen'
  | 'overlay'
  | 'darken'
  | 'lighten'
  | 'color-dodge'
  | 'color-burn'
  | 'hard-light'
  | 'soft-light'
  | 'difference'
  | 'exclusion'
  | 'hue'
  | 'saturation'
  | 'color'
  | 'luminosity';

export const BLEND_MODES: BlendMode[] = [
  'normal',
  'multiply',
  'screen',
  'overlay',
  'darken',
  'lighten',
  'color-dodge',
  'color-burn',
  'hard-light',
  'soft-light',
  'difference',
  'exclusion',
  'hue',
  'saturation',
  'color',
  'luminosity',
];

export interface GradientStop {
  offset: number;
  color: string;
  opacity?: number;
}

export type Paint =
  | { type: 'none' }
  | { type: 'solid'; color: string }
  | { type: 'linear'; angle: number; stops: GradientStop[] }
  | { type: 'radial'; stops: GradientStop[] };

export interface Stroke {
  color: string;
  width: number;
  dash: 'solid' | 'dashed' | 'dotted';
  cap?: 'butt' | 'round' | 'square';
  join?: 'miter' | 'round' | 'bevel';
}

/** Image / layer adjustments. All 0 = unchanged. Ranges are documented per key in `ADJUSTMENT_RANGES`. */
export interface Adjustments {
  brightness: number;
  contrast: number;
  saturation: number;
  hue: number;
  exposure: number;
  temperature: number;
  tint: number;
  highlights: number;
  shadows: number;
  grayscale: number;
  blur: number;
  motionBlur: number;
  sharpen: number;
  vignette: number;
}

export type EffectType =
  | 'dropShadow'
  | 'innerShadow'
  | 'outerGlow'
  | 'innerGlow'
  | 'stroke'
  | 'colorOverlay'
  | 'gradientOverlay'
  | 'duotone'
  | 'noise'
  | 'feather';

interface EffectBase {
  id: string;
  enabled: boolean;
}
export interface DropShadowEffect extends EffectBase {
  type: 'dropShadow';
  color: string;
  opacity: number;
  x: number;
  y: number;
  blur: number;
  spread: number;
}
export interface InnerShadowEffect extends EffectBase {
  type: 'innerShadow';
  color: string;
  opacity: number;
  x: number;
  y: number;
  blur: number;
}
export interface OuterGlowEffect extends EffectBase {
  type: 'outerGlow';
  color: string;
  opacity: number;
  blur: number;
  spread: number;
}
export interface InnerGlowEffect extends EffectBase {
  type: 'innerGlow';
  color: string;
  opacity: number;
  blur: number;
}
export interface StrokeEffect extends EffectBase {
  type: 'stroke';
  color: string;
  opacity: number;
  width: number;
}
export interface ColorOverlayEffect extends EffectBase {
  type: 'colorOverlay';
  color: string;
  opacity: number;
}
export interface GradientOverlayEffect extends EffectBase {
  type: 'gradientOverlay';
  from: string;
  to: string;
  angle: number;
  opacity: number;
}
export interface DuotoneEffect extends EffectBase {
  type: 'duotone';
  dark: string;
  light: string;
}
export interface NoiseEffect extends EffectBase {
  type: 'noise';
  amount: number;
  scale: number;
}
export interface FeatherEffect extends EffectBase {
  type: 'feather';
  radius: number;
}
export type Effect =
  | DropShadowEffect
  | InnerShadowEffect
  | OuterGlowEffect
  | InnerGlowEffect
  | StrokeEffect
  | ColorOverlayEffect
  | GradientOverlayEffect
  | DuotoneEffect
  | NoiseEffect
  | FeatherEffect;

export type ShapeKind = 'rect' | 'ellipse' | 'triangle' | 'polygon' | 'star' | 'line' | 'arrow' | 'custom';

/** Vector clip applied in the node's local box (image frames, shape masking). */
export interface ShapeMask {
  shape: Exclude<ShapeKind, 'line' | 'arrow'>;
  cornerRadius?: number;
  sides?: number;
  innerRatio?: number;
  customPath?: string;
}

/** Luminance mask image covering the node's box: white reveals, black hides. */
export interface LayerMask {
  assetId: string;
  enabled: boolean;
  inverted?: boolean;
}

/** Normalised crop window into the source image (0..1). */
export interface Crop {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Anchor {
  /** Normalised 0..1 position in the node box. */
  x: number;
  y: number;
  /** Incoming / outgoing Bézier handles, normalised, absolute (default = the anchor itself). */
  inX?: number;
  inY?: number;
  outX?: number;
  outY?: number;
}

interface NodeBase {
  id: string;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  flipX: boolean;
  flipY: boolean;
  opacity: number;
  visible: boolean;
  locked: boolean;
  blendMode: BlendMode;
  lockAspect?: boolean;
  adjustments?: Partial<Adjustments>;
  effects: Effect[];
  layerMask?: LayerMask | null;
  /** Clipping mask: this node is only visible inside the alpha of the node directly below it. */
  clipToBelow?: boolean;
}

export interface ImageNode extends NodeBase {
  type: 'image';
  assetId: string;
  /** The untouched asset, kept when pixel tools (brush, liquify, background removal…) produced `assetId`. */
  originalAssetId?: string | null;
  crop?: Crop | null;
  shapeMask?: ShapeMask | null;
  cornerRadius?: number;
}

export interface TextNode extends NodeBase {
  type: 'text';
  text: string;
  fontFamily: string;
  fontSize: number;
  fontWeight: number;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  fill: Paint;
  align: 'left' | 'center' | 'right' | 'justify';
  /** Extra tracking in px. */
  letterSpacing: number;
  /** Line height multiplier. */
  lineHeight: number;
  textTransform: 'none' | 'uppercase' | 'lowercase' | 'capitalize';
  background?: { color: string; opacity: number; padding: number; radius: number } | null;
  stroke?: { color: string; width: number } | null;
  /** -100..100; 0 = straight. Positive bends into an arch, negative into a smile. */
  curve: number;
  vertical: boolean;
}

export interface ShapeNode extends NodeBase {
  type: 'shape';
  shape: ShapeKind;
  fill: Paint;
  stroke: Stroke | null;
  cornerRadius: number;
  sides: number;
  innerRatio: number;
  /** For `custom`: path in a 0..100 viewBox using absolute M/L/C/Q/Z commands. */
  customPath?: string;
}

export interface PathNode extends NodeBase {
  type: 'path';
  anchors: Anchor[];
  closed: boolean;
  fill: Paint;
  stroke: Stroke | null;
}

export interface GroupNode extends NodeBase {
  type: 'group';
  children: DesignNode[];
  /** Smart object: behaves as one unit (no editing children on the canvas) until "Edit contents". */
  smart?: boolean;
}

export type DesignNode = ImageNode | TextNode | ShapeNode | PathNode | GroupNode;
export type NodeType = DesignNode['type'];

export interface PageBackground {
  /** `null` = transparent. */
  color: string | null;
  paint?: Paint | null;
  assetId?: string | null;
  fit?: 'cover' | 'contain' | 'stretch';
}

export interface Page {
  id: string;
  name: string;
  width: number;
  height: number;
  background: PageBackground;
  nodes: DesignNode[];
  guides: { v: number[]; h: number[] };
}

export interface AssetMeta {
  id: string;
  name: string;
  mime: string;
  width: number;
  height: number;
  kind: 'image' | 'font';
}

export interface FontRef {
  family: string;
  assetId: string;
}

export interface CanvasDocument {
  schemaVersion: 1;
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  pages: Page[];
  assets: Record<string, AssetMeta>;
  fonts: FontRef[];
}

export interface Vec {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}
