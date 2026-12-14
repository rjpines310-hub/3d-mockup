/**
 * @loomcad/material-engine
 * Fabric library and procedural fabric surface recipes.
 * Visual properties (rendering) are kept separate from physical properties (simulation / tech packs).
 */
import type { Fabric, FabricPhysicalProperties, FabricTextureKind, FabricVisualProperties } from '@loomcad/shared-types';

const fabric = (
  id: string,
  name: string,
  composition: string,
  description: string,
  defaultColor: string,
  visual: FabricVisualProperties,
  physical: FabricPhysicalProperties,
  compatibleCategories: Fabric['compatibleCategories'],
): Fabric => ({ id, name, composition, description, defaultColor, visual, physical, compatibleCategories });

const vis = (textureKind: FabricTextureKind, roughness: number, sheen: number, sheenRoughness: number, normalStrength: number, textureScaleCm: number, specular = 0.3, transparency = 0): FabricVisualProperties => ({
  textureKind, roughness, sheen, sheenRoughness, normalStrength, textureScaleCm, specular, transparency,
});
const phys = (gsm: number, thicknessMm: number, stretchPercent: number, elasticity: number, stiffness: number, drape: number, friction: number): FabricPhysicalProperties => ({
  gsm, thicknessMm, stretchPercent, elasticity, stiffness, drape, friction,
});

export const FABRICS: Fabric[] = [
  fabric('cotton', 'Cotton (combed)', '100% combed cotton', 'Soft single-jersey cotton for everyday tees.', '#f4f4f2',
    vis('jersey', 0.88, 0.55, 0.6, 0.55, 0.55), phys(160, 0.55, 18, 0.55, 0.25, 0.6, 0.6), ['tops', 'sportswear', 'uniforms']),
  fabric('cotton-jersey', 'Cotton jersey', '95% cotton, 5% elastane', 'Mid-weight single jersey with a little stretch.', '#f2f2f0',
    vis('jersey', 0.85, 0.6, 0.55, 0.6, 0.5), phys(190, 0.6, 30, 0.75, 0.22, 0.65, 0.6), ['tops', 'full-body', 'sportswear']),
  fabric('french-terry', 'French terry', '80% cotton, 20% polyester', 'Looped-back knit for sweatshirts and hoodies.', '#d9d9d6',
    vis('terry', 0.92, 0.5, 0.7, 0.8, 0.7), phys(300, 1.2, 20, 0.6, 0.45, 0.4, 0.7), ['outerwear', 'bottoms', 'tops']),
  fabric('fleece', 'Fleece (brushed)', '60% cotton, 40% polyester', 'Brushed-back fleece with a soft, fuzzy face.', '#cfcfcc',
    vis('fleece', 0.97, 0.85, 0.85, 0.5, 1.2), phys(330, 2.2, 15, 0.5, 0.5, 0.35, 0.8), ['outerwear', 'bottoms']),
  fabric('polyester', 'Polyester interlock', '100% polyester', 'Smooth performance knit, ideal for sublimation.', '#f7f7f7',
    vis('smooth', 0.55, 0.35, 0.35, 0.25, 0.4, 0.5), phys(150, 0.45, 25, 0.8, 0.2, 0.7, 0.4), ['sportswear', 'tops', 'uniforms']),
  fabric('mesh', 'Mesh (athletic)', '100% polyester', 'Open-hole mesh for jerseys and linings.', '#fafafa',
    vis('mesh', 0.6, 0.3, 0.4, 0.7, 0.6, 0.4, 0.35), phys(130, 0.6, 20, 0.7, 0.2, 0.6, 0.35), ['sportswear']),
  fabric('denim', 'Denim 12 oz', '100% cotton 3×1 twill', 'Rigid indigo denim.', '#3a5578',
    vis('twill', 0.9, 0.2, 0.8, 1.1, 0.9), phys(400, 0.9, 2, 0.2, 0.85, 0.15, 0.8), ['bottoms', 'outerwear', 'full-body']),
  fabric('nylon', 'Nylon ripstop', '100% nylon', 'Lightweight technical shell.', '#e9e9e9',
    vis('plain-weave', 0.42, 0.25, 0.3, 0.35, 0.3, 0.6), phys(70, 0.15, 3, 0.4, 0.4, 0.55, 0.3), ['outerwear', 'accessories']),
  fabric('linen', 'Linen', '100% linen', 'Breathable plain weave with slub texture.', '#e8e1d2',
    vis('plain-weave', 0.93, 0.3, 0.8, 0.9, 0.5), phys(180, 0.4, 2, 0.2, 0.6, 0.45, 0.7), ['tops', 'full-body', 'bottoms']),
  fabric('spandex', 'Spandex blend', '80% nylon, 20% elastane', 'Four-way stretch compression fabric.', '#202022',
    vis('smooth', 0.4, 0.45, 0.3, 0.2, 0.3, 0.6), phys(220, 0.5, 80, 0.95, 0.1, 0.8, 0.5), ['sportswear', 'bottoms']),
  fabric('rib-knit', 'Rib knit 1×1', '95% cotton, 5% elastane', 'Rib for collars, cuffs and fitted tops.', '#efefed',
    vis('rib', 0.9, 0.55, 0.6, 0.9, 0.35), phys(230, 0.9, 60, 0.85, 0.3, 0.5, 0.6), ['tops', 'outerwear']),
  fabric('canvas', 'Canvas (cotton duck)', '100% cotton', 'Heavy duck canvas for bags and workwear.', '#d8cdb5',
    vis('canvas', 0.95, 0.15, 0.9, 1.0, 0.6), phys(450, 1.1, 1, 0.1, 0.95, 0.1, 0.85), ['accessories', 'uniforms', 'outerwear']),
  fabric('satin', 'Satin', '100% polyester satin', 'Lustrous face with fluid drape.', '#e6e2ef',
    vis('satin', 0.28, 0.2, 0.25, 0.15, 0.25, 0.9), phys(110, 0.25, 3, 0.3, 0.15, 0.9, 0.2), ['full-body', 'tops']),
  fabric('silk', 'Silk charmeuse', '100% mulberry silk', 'Fine, liquid drape with soft lustre.', '#f1ebe0',
    vis('satin', 0.32, 0.35, 0.3, 0.12, 0.2, 0.8), phys(80, 0.18, 4, 0.3, 0.08, 0.95, 0.25), ['full-body', 'tops', 'accessories']),
  fabric('wool', 'Wool suiting', '100% merino wool', 'Fine worsted twill for tailoring.', '#4a4d55',
    vis('twill', 0.9, 0.6, 0.75, 0.6, 0.4), phys(260, 0.7, 4, 0.5, 0.6, 0.45, 0.7), ['outerwear', 'bottoms', 'uniforms', 'accessories']),
  fabric('pique', 'Cotton piqué', '100% cotton piqué knit', 'Textured honeycomb knit for polo shirts.', '#f3f3f0',
    vis('mesh', 0.9, 0.5, 0.65, 0.85, 0.28, 0.3, 0), phys(210, 0.8, 12, 0.5, 0.35, 0.5, 0.65), ['tops', 'sportswear', 'uniforms']),
  fabric('poplin', 'Cotton poplin', '100% cotton poplin', 'Crisp, fine plain weave for shirts and uniforms.', '#f5f5f3',
    vis('plain-weave', 0.78, 0.25, 0.5, 0.35, 0.22, 0.4), phys(120, 0.25, 2, 0.15, 0.55, 0.4, 0.5), ['tops', 'uniforms', 'full-body']),
  fabric('flannel', 'Cotton flannel', '100% brushed cotton twill', 'Soft brushed twill for flannel shirts.', '#8c3b36',
    vis('twill', 0.96, 0.75, 0.85, 0.55, 0.45), phys(190, 0.6, 3, 0.25, 0.45, 0.45, 0.75), ['tops', 'outerwear']),
  fabric('chino-twill', 'Cotton twill (chino)', '98% cotton, 2% elastane twill', 'Mid-weight twill for chinos, caps and workwear.', '#c8b48e',
    vis('twill', 0.88, 0.25, 0.75, 0.8, 0.5), phys(270, 0.6, 4, 0.3, 0.65, 0.3, 0.75), ['bottoms', 'uniforms', 'accessories', 'outerwear']),
  fabric('leather', 'Lamb leather', 'Full-grain lambskin', 'Supple leather with a soft sheen.', '#1f1c1b',
    vis('smooth', 0.5, 0.15, 0.4, 0.45, 0.8, 0.55), phys(650, 1.1, 2, 0.2, 0.9, 0.15, 0.6), ['outerwear', 'accessories']),
  fabric('knit', 'Wool knit', '70% wool, 30% acrylic jersey knit', 'Chunky knit for sweaters, beanies and scarves.', '#8b8478',
    vis('rib', 0.95, 0.7, 0.8, 1.1, 0.7), phys(320, 2, 40, 0.7, 0.3, 0.55, 0.75), ['tops', 'outerwear', 'accessories']),
];

export function getFabric(id: string): Fabric {
  const f = FABRICS.find((x) => x.id === id);
  if (!f) throw new Error(`Unknown fabric "${id}"`);
  return f;
}

/** Merge user overrides into a fabric, clamping each property to its valid range. */
export function resolveFabric(id: string, overrides: Partial<FabricVisualProperties & FabricPhysicalProperties> = {}): Fabric {
  const base = getFabric(id);
  const visual = { ...base.visual };
  const physical = { ...base.physical };
  for (const [k, v] of Object.entries(overrides)) {
    if (v === undefined) continue;
    const range = PROPERTY_RANGES[k as keyof typeof PROPERTY_RANGES];
    if (!range) continue;
    const value = typeof v === 'number' ? Math.min(range.max, Math.max(range.min, v)) : v;
    if (k in visual) (visual as Record<string, unknown>)[k] = value;
    else if (k in physical) (physical as Record<string, unknown>)[k] = value;
  }
  return { ...base, visual, physical };
}

export const PROPERTY_RANGES = {
  roughness: { min: 0, max: 1, step: 0.01, label: 'Roughness', group: 'visual' },
  sheen: { min: 0, max: 1, step: 0.01, label: 'Sheen', group: 'visual' },
  sheenRoughness: { min: 0, max: 1, step: 0.01, label: 'Sheen roughness', group: 'visual' },
  normalStrength: { min: 0, max: 2, step: 0.05, label: 'Texture depth', group: 'visual' },
  textureScaleCm: { min: 0.1, max: 3, step: 0.05, label: 'Texture scale (cm)', group: 'visual' },
  transparency: { min: 0, max: 0.9, step: 0.01, label: 'Transparency', group: 'visual' },
  specular: { min: 0, max: 1, step: 0.01, label: 'Specular', group: 'visual' },
  gsm: { min: 40, max: 600, step: 5, label: 'GSM (g/m²)', group: 'physical' },
  thicknessMm: { min: 0.1, max: 5, step: 0.05, label: 'Thickness (mm)', group: 'physical' },
  stretchPercent: { min: 0, max: 120, step: 1, label: 'Stretch (%)', group: 'physical' },
  elasticity: { min: 0, max: 1, step: 0.01, label: 'Elasticity', group: 'physical' },
  stiffness: { min: 0, max: 1, step: 0.01, label: 'Bending stiffness', group: 'physical' },
  drape: { min: 0, max: 1, step: 0.01, label: 'Drape', group: 'physical' },
  friction: { min: 0, max: 1, step: 0.01, label: 'Friction', group: 'physical' },
} as const;

/** Estimated fabric consumption in kg for a given area in cm² (used for BOM/costing). */
export function fabricWeightKg(gsm: number, areaCm2: number): number {
  return (gsm * areaCm2) / 10_000 / 1000;
}

// ───────────────────────────── procedural surface recipes ─────────────────────────────

/**
 * Generate a tileable height field (0..1) of `size`×`size` describing the fabric surface relief.
 * Pure function: the web app converts it into a normal map, a worker could bake it to disk.
 */
export function fabricHeightField(kind: FabricTextureKind, size = 256, seed = 1): Float32Array {
  const h = new Float32Array(size * size);
  const rand = mulberry32(seed);
  const noise = tileableNoise(size, 8, rand);
  const fine = tileableNoise(size, 32, rand);
  const TAU = Math.PI * 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const n = noise[y * size + x]!;
      const f = fine[y * size + x]!;
      let val: number;
      switch (kind) {
        case 'jersey': {
          // Columns of interlocking V-shaped loops (wales) — 8 wales × 10 courses per tile.
          const wu = u * 8;
          const cv = v * 10;
          const local = wu - Math.floor(wu) - 0.5;
          const vshape = Math.abs(local) * 2; // 0 at wale centre
          const loop = 0.5 + 0.5 * Math.cos(TAU * (cv + vshape * 0.5));
          val = (1 - vshape * 0.85) * (0.55 + 0.45 * loop) + f * 0.12;
          break;
        }
        case 'rib': {
          const wu = u * 6;
          val = 0.5 + 0.5 * Math.cos(TAU * wu) + 0.08 * Math.cos(TAU * v * 12) + f * 0.08;
          break;
        }
        case 'terry':
          val = 0.5 + 0.25 * Math.cos(TAU * u * 10) * Math.cos(TAU * v * 10) + f * 0.35;
          break;
        case 'fleece':
          val = 0.5 + n * 0.3 + f * 0.45;
          break;
        case 'twill': {
          const d = (u * 10 + v * 10) % 1;
          val = 0.5 + 0.45 * Math.sin(TAU * d) + f * 0.15 + n * 0.1;
          break;
        }
        case 'plain-weave':
        case 'canvas': {
          const cells = kind === 'canvas' ? 8 : 12;
          const cu = Math.floor(u * cells);
          const cvv = Math.floor(v * cells);
          const over = (cu + cvv) % 2 === 0;
          const pu = Math.sin(Math.PI * ((u * cells) % 1));
          const pv = Math.sin(Math.PI * ((v * cells) % 1));
          val = (over ? pu : pv) * 0.8 + n * 0.2 + f * 0.1;
          break;
        }
        case 'mesh': {
          const cu = (u * 6) % 1 - 0.5;
          const cvv = (v * 6) % 1 - 0.5;
          const r = Math.hypot(cu, cvv);
          val = r < 0.28 ? 0 : 0.6 + 0.4 * Math.min(1, (r - 0.28) * 6) + f * 0.05;
          break;
        }
        case 'satin':
          val = 0.5 + 0.15 * Math.sin(TAU * (u * 24 + v * 3)) + n * 0.08;
          break;
        case 'smooth':
        default:
          val = 0.5 + n * 0.1 + f * 0.05;
      }
      h[y * size + x] = Math.min(1, Math.max(0, val));
    }
  }
  return h;
}

/** Opacity mask (1 = solid) for fabrics with holes. Returns null for solid fabrics. */
export function fabricAlphaField(kind: FabricTextureKind, size = 256): Float32Array | null {
  if (kind !== 'mesh') return null;
  const a = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const cu = ((x / size) * 6) % 1 - 0.5;
      const cv = ((y / size) * 6) % 1 - 0.5;
      a[y * size + x] = Math.hypot(cu, cv) < 0.26 ? 0 : 1;
    }
  }
  return a;
}

/** Convert a tileable height field to a tangent-space normal map (RGBA8). */
export function heightToNormalRGBA(h: Float32Array, size: number, strength = 2): Uint8ClampedArray {
  const out = new Uint8ClampedArray(size * size * 4);
  const at = (x: number, y: number) => h[((y + size) % size) * size + ((x + size) % size)]!;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      const nx = -dx, ny = dy, nz = 1;
      const l = Math.hypot(nx, ny, nz);
      const i = (y * size + x) * 4;
      out[i] = ((nx / l) * 0.5 + 0.5) * 255;
      out[i + 1] = ((ny / l) * 0.5 + 0.5) * 255;
      out[i + 2] = ((nz / l) * 0.5 + 0.5) * 255;
      out[i + 3] = 255;
    }
  }
  return out;
}

function mulberry32(a: number) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Tileable value noise in [-1, 1] with `cells` lattice cells per tile. */
function tileableNoise(size: number, cells: number, rand: () => number): Float32Array {
  const lattice = Array.from({ length: cells * cells }, () => rand() * 2 - 1);
  const L = (i: number, j: number) => lattice[((j % cells) + cells) % cells * cells + (((i % cells) + cells) % cells)]!;
  const out = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const fx = (x / size) * cells;
      const fy = (y / size) * cells;
      const ix = Math.floor(fx), iy = Math.floor(fy);
      const tx = fx - ix, ty = fy - iy;
      const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
      const a = L(ix, iy) + (L(ix + 1, iy) - L(ix, iy)) * sx;
      const b = L(ix, iy + 1) + (L(ix + 1, iy + 1) - L(ix, iy + 1)) * sx;
      out[y * size + x] = a + (b - a) * sy;
    }
  }
  return out;
}
export * from './guide';
