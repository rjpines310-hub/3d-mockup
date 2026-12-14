/**
 * Font catalogue + loading. Google fonts load on demand via their CSS API; uploaded fonts are registered
 * with the FontFace API from blobs stored in IndexedDB. Exports embed the exact font files used.
 */
import { assetBlob, blobToDataUrl } from './db';

export interface FontDef {
  family: string;
  category: 'Sans' | 'Serif' | 'Display' | 'Script' | 'Mono';
  /** Google Fonts css2 axis spec. */
  spec?: string;
}

export const FONTS: FontDef[] = [
  { family: 'Inter', category: 'Sans', spec: 'ital,wght@0,400;0,500;0,600;0,700;0,800;0,900;1,400;1,700' },
  { family: 'Montserrat', category: 'Sans', spec: 'ital,wght@0,400;0,600;0,700;0,900;1,400;1,700' },
  { family: 'Poppins', category: 'Sans', spec: 'ital,wght@0,400;0,600;0,700;0,900;1,400;1,700' },
  { family: 'Roboto', category: 'Sans', spec: 'ital,wght@0,400;0,500;0,700;0,900;1,400;1,700' },
  { family: 'Raleway', category: 'Sans', spec: 'ital,wght@0,400;0,600;0,800;1,400' },
  { family: 'Space Grotesk', category: 'Sans', spec: 'wght@400;500;700' },
  { family: 'Oswald', category: 'Display', spec: 'wght@400;500;700' },
  { family: 'Bebas Neue', category: 'Display' },
  { family: 'Anton', category: 'Display' },
  { family: 'Archivo Black', category: 'Display' },
  { family: 'Bangers', category: 'Display' },
  { family: 'Bungee', category: 'Display' },
  { family: 'Righteous', category: 'Display' },
  { family: 'Abril Fatface', category: 'Display' },
  { family: 'Press Start 2P', category: 'Display' },
  { family: 'Rubik Mono One', category: 'Display' },
  { family: 'Playfair Display', category: 'Serif', spec: 'ital,wght@0,400;0,700;0,900;1,400;1,700' },
  { family: 'DM Serif Display', category: 'Serif', spec: 'ital@0;1' },
  { family: 'Lora', category: 'Serif', spec: 'ital,wght@0,400;0,700;1,400;1,700' },
  { family: 'Merriweather', category: 'Serif', spec: 'ital,wght@0,400;0,700;0,900;1,400' },
  { family: 'Permanent Marker', category: 'Script' },
  { family: 'Pacifico', category: 'Script' },
  { family: 'Lobster', category: 'Script' },
  { family: 'Dancing Script', category: 'Script', spec: 'wght@400;700' },
  { family: 'Caveat', category: 'Script', spec: 'wght@400;700' },
  { family: 'Shrikhand', category: 'Script' },
  { family: 'JetBrains Mono', category: 'Mono', spec: 'ital,wght@0,400;0,700;1,400' },
];

const cssUrl = (f: FontDef) => `https://fonts.googleapis.com/css2?family=${encodeURIComponent(f.family).replace(/%20/g, '+')}${f.spec ? `:${f.spec}` : ''}&display=swap`;

const injected = new Set<string>();
const custom = new Map<string, string>(); // family → assetId

/** Inject the stylesheet for a Google font and ask the browser to load the face we need. */
export function ensureFont(family: string, weight = 400, italic = false): Promise<void> {
  const def = FONTS.find((f) => f.family === family);
  if (def && !injected.has(family)) {
    injected.add(family);
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = cssUrl(def);
    document.head.appendChild(link);
    return new Promise((resolve) => {
      link.onload = () => void document.fonts.load(`${italic ? 'italic ' : ''}${weight} 32px "${family}"`).then(() => resolve(), () => resolve());
      link.onerror = () => resolve();
    });
  }
  return document.fonts.load(`${italic ? 'italic ' : ''}${weight} 32px "${family}"`).then(
    () => undefined,
    () => undefined,
  );
}

/** Register an uploaded font file (stored as an asset). */
export async function registerCustomFont(family: string, assetId: string, blob?: Blob): Promise<void> {
  if (custom.get(family) === assetId) return;
  const b = blob ?? (await assetBlob(assetId));
  if (!b) throw new Error(`Font file for ${family} is missing`);
  const face = new FontFace(family, await b.arrayBuffer());
  await face.load();
  document.fonts.add(face);
  custom.set(family, assetId);
}

export const isCustomFont = (family: string) => custom.has(family);

// ───────────────────────────── export embedding ─────────────────────────────

const cssCache = new Map<string, Promise<string>>();
const fileCache = new Map<string, Promise<string>>();

function unicodeRangeCovers(range: string | undefined, chars: Set<number>): boolean {
  if (!range) return true;
  const parts = range.split(',').map((r) => r.trim().replace(/^U\+/i, ''));
  for (const c of chars) {
    for (const p of parts) {
      const [a, b] = p.includes('-') ? p.split('-') : [p.replace(/\?/g, '0'), p.replace(/\?/g, 'F')];
      if (c >= parseInt(a!, 16) && c <= parseInt(b!, 16)) return true;
    }
  }
  return false;
}

const fetchDataUrl = (url: string) => {
  let p = fileCache.get(url);
  if (!p) {
    p = fetch(url)
      .then((r) => {
        if (!r.ok) throw new Error(`Font download failed (${r.status})`);
        return r.blob();
      })
      .then(blobToDataUrl);
    fileCache.set(url, p);
    p.catch(() => fileCache.delete(url));
  }
  return p;
};

/**
 * `@font-face` CSS with inlined font files for the given families/characters, so exported SVGs (and the
 * PNG/JPG/PDF rendered from them) never fall back to a different font.
 */
export async function embeddedFontCss(usage: Map<string, Set<number>>, fonts: { family: string; assetId: string }[]): Promise<{ css: string; missing: string[] }> {
  const blocks: string[] = [];
  const missing: string[] = [];
  for (const [family, chars] of usage) {
    const up = fonts.find((f) => f.family === family);
    if (up) {
      try {
        const b = await assetBlob(up.assetId);
        if (!b) throw new Error('missing');
        blocks.push(`@font-face{font-family:"${family}";src:url(${await blobToDataUrl(b)});}`);
      } catch {
        missing.push(family);
      }
      continue;
    }
    const def = FONTS.find((f) => f.family === family);
    if (!def) continue; // system font
    try {
      let css = cssCache.get(family);
      if (!css) {
        css = fetch(cssUrl(def)).then((r) => r.text());
        cssCache.set(family, css);
      }
      const text = await css;
      const faces = text.match(/@font-face\s*{[^}]*}/g) ?? [];
      for (const face of faces) {
        const range = face.match(/unicode-range:\s*([^;]+);/)?.[1];
        if (!unicodeRangeCovers(range, chars)) continue;
        const url = face.match(/url\((https:[^)]+)\)/)?.[1];
        if (!url) continue;
        blocks.push(face.replace(url, await fetchDataUrl(url)));
      }
    } catch {
      missing.push(family);
    }
  }
  return { css: blocks.join('\n'), missing };
}
