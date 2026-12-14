/** Magic-byte detection, so a renamed file cannot masquerade as an allowed type. */
export function sniffImage(buf: Buffer): 'image/png' | 'image/jpeg' | 'image/webp' | 'image/svg+xml' | null {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length >= 12 && buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  const head = buf.subarray(0, 4096).toString('utf8').replace(/^﻿/, '').trimStart().toLowerCase();
  if ((head.startsWith('<?xml') || head.startsWith('<svg') || head.startsWith('<!--') || head.startsWith('<!doctype svg')) && head.includes('<svg')) return 'image/svg+xml';
  return null;
}

export function sniff(buf: Buffer): string | null {
  if (buf.length >= 4 && buf.subarray(0, 4).toString('latin1') === 'glTF') return 'model/gltf-binary';
  return sniffImage(buf);
}

/** Pixel size of a PNG or JPEG without decoding it (used to enforce export resolution limits). */
export function imageSize(buf: Buffer): { width: number; height: number } | null {
  if (sniffImage(buf) === 'image/png' && buf.length >= 24) return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  if (sniffImage(buf) === 'image/jpeg') {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) return null;
      const marker = buf[i + 1]!;
      const len = buf.readUInt16BE(i + 2);
      // SOF0..SOF15 except DHT (C4), JPG (C8), DAC (CC)
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
      i += 2 + len;
    }
  }
  if (sniffImage(buf) === 'image/webp' && buf.length >= 30) {
    const chunk = buf.subarray(12, 16).toString('latin1');
    if (chunk === 'VP8X') return { width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3) };
    if (chunk === 'VP8 ') return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
    if (chunk === 'VP8L') {
      const b = buf.readUInt32LE(21);
      return { width: (b & 0x3fff) + 1, height: ((b >> 14) & 0x3fff) + 1 };
    }
  }
  return null;
}

/**
 * Reject SVGs carrying active content. SVGs are additionally served with a sandboxing CSP, and the studio
 * only ever rasterises them through <img>, which never runs scripts.
 */
export function svgIsSafe(buf: Buffer): boolean {
  const s = buf.toString('utf8').toLowerCase();
  return !/<script|<foreignobject|\son[a-z]+\s*=|javascript:|<iframe|<embed|<object/.test(s);
}

export const EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/svg+xml': 'svg', 'model/gltf-binary': 'glb', 'application/pdf': 'pdf', 'text/csv': 'csv', 'application/dxf': 'dxf', 'model/gltf+json': 'gltf' };
const MIME_BY_EXT: Record<string, string> = Object.fromEntries(Object.entries(EXT).map(([m, e]) => [e, m]));
export const mimeForKey = (key: string): string | null => MIME_BY_EXT[key.split('.').pop()?.toLowerCase() ?? ''] ?? null;
