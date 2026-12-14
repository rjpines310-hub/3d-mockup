/**
 * Plain-language guidance for first-time brand founders: what a fabric feels like and is good for,
 * and which print/decoration method suits a given fabric, garment colour, artwork and order size.
 *
 * Rules of thumb follow common industry guidance (Printful, Printify, Custom Ink, Shopify, Maker's Row
 * guides — see docs/ARCHITECTURE.md). They are advice, not guarantees: always order a sample.
 */
import type { Fabric, PrintTechnique } from '@loomcad/shared-types';

// ───────────────────────────── fibres & weight ─────────────────────────────

export interface FiberContent {
  cotton: number;
  polyester: number;
  /** Nylon, elastane/spandex and other synthetics. */
  otherSynthetic: number;
  /** Linen, silk, wool, hemp… */
  otherNatural: number;
}

const SYNTHETIC = ['nylon', 'elastane', 'spandex', 'acrylic', 'rayon', 'viscose'];
const NATURAL = ['linen', 'silk', 'wool', 'merino', 'hemp', 'bamboo'];

/** Parse a composition string such as "60% cotton, 40% polyester" (percentages 0–100). */
export function fiberContent(composition: string): FiberContent {
  const out: FiberContent = { cotton: 0, polyester: 0, otherSynthetic: 0, otherNatural: 0 };
  const re = /(\d+(?:\.\d+)?)\s*%\s*([a-z]+(?:\s+[a-z]+)?)/gi;
  let m: RegExpExecArray | null;
  let total = 0;
  while ((m = re.exec(composition))) {
    const pct = Number(m[1]);
    const words = m[2]!.toLowerCase();
    total += pct;
    if (words.includes('cotton')) out.cotton += pct;
    else if (words.includes('polyester')) out.polyester += pct;
    else if (SYNTHETIC.some((w) => words.includes(w))) out.otherSynthetic += pct;
    else if (NATURAL.some((w) => words.includes(w))) out.otherNatural += pct;
    else out.otherSynthetic += pct;
  }
  if (total === 0) {
    // "100% combed cotton" etc. without a number would be odd; fall back on keywords.
    const c = composition.toLowerCase();
    if (c.includes('polyester')) out.polyester = 100;
    else if (c.includes('cotton')) out.cotton = 100;
  }
  return out;
}

export type WeightClass = 'light' | 'mid' | 'heavy' | 'extra-heavy';

export const WEIGHT_CLASSES: Record<WeightClass, { label: string; range: string; feel: string }> = {
  light: { label: 'Lightweight', range: 'under 150 GSM', feel: 'Thin, airy and drapey — summer tees, layering, athletic wear. Can show through on light colours.' },
  mid: { label: 'Midweight', range: '150–190 GSM', feel: 'The everyday retail tee: soft, versatile, prints well. A safe first product.' },
  heavy: { label: 'Heavyweight', range: '190–260 GSM', feel: 'Thick, structured, boxy streetwear feel. Reads "premium" and holds its shape.' },
  'extra-heavy': { label: 'Extra heavy', range: 'over 260 GSM', feel: 'Very dense — sweatshirts, hoodies, workwear, bags. Warm and stiff.' },
};

export function weightClass(gsm: number): WeightClass {
  if (gsm < 150) return 'light';
  if (gsm < 190) return 'mid';
  if (gsm <= 260) return 'heavy';
  return 'extra-heavy';
}

// ───────────────────────────── print methods ─────────────────────────────

export interface PrintMethodInfo {
  id: PrintTechnique;
  name: string;
  short: string;
  /** One-sentence plain explanation. */
  what: string;
  bestFor: string;
  /** Rough order size where it makes sense. */
  quantity: string;
  /** 1 (low) … 3 (high) */
  setupCost: 1 | 2 | 3;
  /** Per-garment cost at ~100 pcs, 1 (low) … 3 (high) */
  unitCost: 1 | 2 | 3;
  /** 1 … 5 */
  durability: 1 | 2 | 3 | 4 | 5;
  feel: string;
}

export const PRINT_METHODS: Record<PrintTechnique, PrintMethodInfo> = {
  'screen-print': {
    id: 'screen-print',
    name: 'Screen printing',
    short: 'Screen',
    what: 'Ink is pushed through a mesh screen — one screen per colour.',
    bestFor: 'Bold logos and graphics with a few solid colours, in bulk.',
    quantity: 'Best from ~24–50 pieces; cheapest per shirt at volume.',
    setupCost: 3,
    unitCost: 1,
    durability: 5,
    feel: 'Vivid, slightly raised ink layer (plastisol) or soft (water-based).',
  },
  dtg: {
    id: 'dtg',
    name: 'DTG (direct to garment)',
    short: 'DTG',
    what: 'An inkjet printer sprays water-based ink straight into the fabric.',
    bestFor: 'Photos, gradients and many colours on cotton — no minimums.',
    quantity: '1–50 pieces; print-on-demand friendly.',
    setupCost: 1,
    unitCost: 3,
    durability: 3,
    feel: 'Very soft — the ink soaks into the fibres. Can fade faster than screen print.',
  },
  dtf: {
    id: 'dtf',
    name: 'DTF (direct to film)',
    short: 'DTF',
    what: 'The design is printed on film, then heat-pressed onto the garment.',
    bestFor: 'Full-colour designs on almost any fabric (cotton, polyester, blends, nylon).',
    quantity: '1–100 pieces.',
    setupCost: 1,
    unitCost: 2,
    durability: 4,
    feel: 'Thin, smooth film on top of the fabric; less breathable on very large areas.',
  },
  embroidery: {
    id: 'embroidery',
    name: 'Embroidery',
    short: 'Embroidery',
    what: 'Thread is stitched into the fabric to form the design.',
    bestFor: 'Small logos, left-chest marks, caps — a premium, durable look.',
    quantity: 'Any; priced by stitch count (size × fill).',
    setupCost: 2,
    unitCost: 2,
    durability: 5,
    feel: 'Raised, textured thread. Cannot reproduce photos or gradients.',
  },
  'heat-transfer': {
    id: 'heat-transfer',
    name: 'Vinyl heat transfer',
    short: 'Vinyl',
    what: 'Shapes are cut from coloured vinyl and heat-pressed on.',
    bestFor: 'Names, numbers and simple 1–2 colour text, small runs.',
    quantity: '1–30 pieces.',
    setupCost: 1,
    unitCost: 2,
    durability: 3,
    feel: 'Smooth plastic layer that sits on top of the fabric.',
  },
  sublimation: {
    id: 'sublimation',
    name: 'Sublimation',
    short: 'Sublimation',
    what: 'Dye turns to gas under heat and bonds into polyester fibres.',
    bestFor: 'All-over, edge-to-edge prints on light polyester (sportswear, jerseys).',
    quantity: '~10+ pieces.',
    setupCost: 2,
    unitCost: 2,
    durability: 5,
    feel: 'Zero feel — the colour is part of the fabric. Will not crack or peel.',
  },
};

export const PRINT_METHOD_ORDER: PrintTechnique[] = ['screen-print', 'dtg', 'dtf', 'embroidery', 'heat-transfer', 'sublimation'];

// ───────────────────────────── advisor ─────────────────────────────

export interface ArtworkTraits {
  /** Photographic / gradient-heavy (many distinct colours, soft transitions). */
  photographic: boolean;
  /** Estimated number of distinct ink colours (for flat artwork). */
  colorCount: number;
  /** Printed width in cm. */
  widthCm: number;
}

export type Verdict = 'recommended' | 'ok' | 'avoid';

export interface MethodAdvice {
  method: PrintTechnique;
  verdict: Verdict;
  score: number;
  reasons: string[];
}

/** Perceived lightness 0..1 of a hex colour. */
export function luminance(hex: string): number {
  const n = parseInt(hex.replace('#', '').slice(0, 6), 16);
  const r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * Rate every print method for this fabric / garment colour / artwork / order size.
 * Results are sorted best-first; each carries short, plain-language reasons.
 */
export function advisePrintMethods(input: { fabric: Fabric; garmentHex: string; artwork: ArtworkTraits; quantity: number }): MethodAdvice[] {
  const { fabric, garmentHex, artwork, quantity } = input;
  const fib = fiberContent(fabric.composition);
  const dark = luminance(garmentHex) < 0.45;
  const gsm = fabric.physical.gsm;
  const results: MethodAdvice[] = [];

  const add = (method: PrintTechnique, f: (r: string[]) => number) => {
    const reasons: string[] = [];
    const score = f(reasons);
    results.push({ method, score, reasons, verdict: score <= 0 ? 'avoid' : score >= 3 ? 'recommended' : 'ok' });
  };

  add('screen-print', (r) => {
    let s = 2;
    if (quantity >= 50) {
      s += 1.5;
      r.push(`At ${quantity} pieces the screen setup is spread thin — lowest cost per shirt.`);
    } else if (quantity < 24) {
      s -= 1.5;
      r.push(`Only ${quantity} pieces: paying for screens on a small run makes each shirt expensive.`);
    }
    if (artwork.photographic) {
      s -= 1.5;
      r.push('Photos/gradients need halftone separations — possible, but ask your printer.');
    } else if (artwork.colorCount > 6) {
      s -= 1;
      r.push(`About ${artwork.colorCount} colours = ${artwork.colorCount} screens; fewer colours is cheaper.`);
    } else {
      s += 0.5;
      r.push(`${artwork.colorCount} colour${artwork.colorCount === 1 ? '' : 's'} → ${artwork.colorCount} screen${artwork.colorCount === 1 ? '' : 's'}.`);
    }
    if (fib.otherNatural >= 50 && fib.cotton < 30) {
      s -= 0.5;
      r.push('Delicate natural fabric — test print first.');
    }
    return s;
  });

  add('dtg', (r) => {
    let s = 2;
    if (fib.cotton >= 80) {
      s += 1;
      r.push(`${fib.cotton}% cotton — DTG ink soaks in and looks its best.`);
    } else if (fib.polyester >= 50) {
      s -= 4;
      r.push(`${fib.polyester}% polyester — DTG ink is made for cotton and washes out faster here.`);
    } else if (fib.cotton < 50) {
      s -= 1;
      r.push('Low cotton content — colours may look dull; use DTF instead.');
    }
    if (artwork.photographic || artwork.colorCount > 6) {
      s += 1;
      r.push('Handles photos and unlimited colours at no extra cost.');
    }
    if (quantity <= 50) {
      s += 0.5;
      r.push('No minimum order — good for samples and print-on-demand.');
    } else if (quantity >= 150) {
      s -= 1;
      r.push('Per-shirt price stays high at volume; screen printing gets cheaper.');
    }
    if (dark) r.push('Dark garment: needs a white underbase (slightly stiffer print).');
    return s;
  });

  add('dtf', (r) => {
    let s = 2;
    r.push('Works on cotton, polyester, blends and nylon.');
    if (artwork.photographic || artwork.colorCount > 4) {
      s += 0.75;
      r.push('Full colour with sharp detail.');
    }
    if (quantity <= 100) s += 0.25;
    else {
      s -= 0.5;
      r.push('For large runs, screen printing is usually cheaper.');
    }
    if (artwork.widthCm > 30) {
      s -= 0.75;
      r.push('Very large transfers feel heavy and less breathable.');
    }
    return s;
  });

  add('embroidery', (r) => {
    let s = 2;
    if (artwork.photographic) {
      s -= 3;
      r.push('Thread cannot reproduce photos or gradients.');
    } else if (artwork.colorCount > 8) {
      s -= 1;
      r.push('Many thread colours — simplify the design for embroidery.');
    }
    if (artwork.widthCm <= 12) {
      s += 1;
      r.push('Small mark — classic left-chest / sleeve embroidery size.');
    } else if (artwork.widthCm > 20) {
      s -= 1.5;
      r.push(`At ${artwork.widthCm.toFixed(0)} cm wide the stitch count (and price) gets high and the panel goes stiff.`);
    }
    if (gsm < 150) {
      s -= 1;
      r.push(`${gsm} GSM is light — stitches can pucker; use a heavier blank or backing.`);
    } else if (gsm >= 190) {
      s += 0.5;
      r.push(`${gsm} GSM holds stitches well.`);
    }
    return s;
  });

  add('heat-transfer', (r) => {
    let s = 1.5;
    if (artwork.photographic) {
      s -= 2.5;
      r.push('Cut vinyl is single-colour shapes — not for photos.');
    } else if (artwork.colorCount <= 2) {
      s += 1;
      r.push('Simple 1–2 colour design — ideal for names and numbers.');
    } else {
      s -= 1;
      r.push('Each colour is a separate vinyl layer; gets bulky beyond 2 colours.');
    }
    if (quantity > 30) {
      s -= 1;
      r.push('Slow to weed and press in bulk.');
    }
    return s;
  });

  add('sublimation', (r) => {
    let s = 2;
    if (fib.polyester < 40) {
      s -= 4;
      r.push(fib.polyester === 0 ? 'Sublimation dye only bonds to polyester — this fabric has none.' : `Only ${fib.polyester}% polyester — sublimation needs 40%+ (ideally 100%).`);
    } else if (fib.polyester >= 85) {
      s += 1;
      r.push(`${fib.polyester}% polyester — vibrant, permanent colour.`);
    }
    if (dark) {
      s -= 4;
      r.push('Sublimation ink is transparent — it cannot show on dark garments. Use white/light blanks.');
    }
    if (artwork.photographic && s > 0) {
      s += 0.5;
      r.push('Great for photos and edge-to-edge all-over prints.');
    }
    return s;
  });

  return results.sort((a, b) => b.score - a.score);
}

/** Print methods that generally work on this fabric (ignoring artwork / quantity). */
export function printableMethods(fabric: Fabric, garmentHex = '#ffffff'): PrintTechnique[] {
  return advisePrintMethods({ fabric, garmentHex, artwork: { photographic: false, colorCount: 3, widthCm: 25 }, quantity: 50 })
    .filter((a) => a.verdict !== 'avoid')
    .map((a) => a.method)
    .filter((m) => m !== 'heat-transfer'); // vinyl is situational, keep the list focused
}
