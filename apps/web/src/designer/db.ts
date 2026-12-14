/**
 * Local persistence for the Artwork Designer (IndexedDB): documents, version snapshots and asset blobs.
 * Assets are stored once as Blobs and referenced by id from documents, so autosaves stay small.
 */
import type { AssetMeta, CanvasDocument } from '@loomcad/canvas-engine';

const DB_NAME = 'loomcad-designer';
const DB_VERSION = 1;

export interface DocRecord {
  id: string;
  name: string;
  updatedAt: string;
  doc: CanvasDocument;
  thumb?: string | null;
}

export interface VersionRecord {
  id?: number;
  docId: string;
  at: string;
  label: string;
  doc: CanvasDocument;
}

interface AssetRecord {
  id: string;
  blob: Blob;
  meta: AssetMeta;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('docs')) db.createObjectStore('docs', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('assets')) db.createObjectStore('assets', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('versions')) db.createObjectStore('versions', { keyPath: 'id', autoIncrement: true }).createIndex('docId', 'docId');
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB unavailable'));
  });
  return dbPromise;
}

function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
  return open().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(store, mode);
        const s = t.objectStore(store);
        const req = fn(s);
        t.oncomplete = () => resolve(req ? req.result : (undefined as T));
        t.onerror = () => reject(t.error ?? new Error('IndexedDB error'));
        t.onabort = () => reject(t.error ?? new Error('IndexedDB aborted (storage full?)'));
      }),
  );
}

// ───────────────────────────── documents ─────────────────────────────

export const saveDocRecord = (r: DocRecord) => tx('docs', 'readwrite', (s) => void s.put(r));
export const loadDocRecord = (id: string) => tx<DocRecord | undefined>('docs', 'readonly', (s) => s.get(id));
export const deleteDocRecord = (id: string) => tx('docs', 'readwrite', (s) => void s.delete(id));
export async function listDocs(): Promise<Omit<DocRecord, 'doc'>[]> {
  const all = await tx<DocRecord[]>('docs', 'readonly', (s) => s.getAll());
  return all.map(({ doc: _d, ...r }) => r).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export const setMeta = (key: string, value: unknown) => tx('meta', 'readwrite', (s) => void s.put(value, key));
export const getMeta = <T>(key: string) => tx<T | undefined>('meta', 'readonly', (s) => s.get(key));

// ───────────────────────────── versions ─────────────────────────────

export const addVersion = (v: VersionRecord) => tx<IDBValidKey>('versions', 'readwrite', (s) => s.add(v));
export async function listVersions(docId: string): Promise<VersionRecord[]> {
  const all = await tx<VersionRecord[]>('versions', 'readonly', (s) => s.index('docId').getAll(docId));
  return all.sort((a, b) => b.at.localeCompare(a.at));
}
export const deleteVersion = (id: number) => tx('versions', 'readwrite', (s) => void s.delete(id));

// ───────────────────────────── assets ─────────────────────────────

const urls = new Map<string, string>();
const dataUrls = new Map<string, Promise<string>>();
const listeners = new Set<() => void>();

export const onAssetsChanged = (f: () => void) => {
  listeners.add(f);
  return () => listeners.delete(f);
};

/** Browser URL for an asset, or undefined while it is still being loaded. */
export const assetUrl = (id: string | null | undefined) => (id ? urls.get(id) : undefined);

export async function putAsset(blob: Blob, meta: AssetMeta): Promise<AssetMeta> {
  await tx('assets', 'readwrite', (s) => void s.put({ id: meta.id, blob, meta } satisfies AssetRecord));
  if (!urls.has(meta.id)) urls.set(meta.id, URL.createObjectURL(blob));
  listeners.forEach((f) => f());
  return meta;
}

/** Make sure object URLs exist for these assets (loads blobs from IndexedDB). */
export async function ensureAssets(ids: string[]): Promise<string[]> {
  const missing = ids.filter((id) => !urls.has(id));
  const failed: string[] = [];
  for (const id of missing) {
    const r = await tx<AssetRecord | undefined>('assets', 'readonly', (s) => s.get(id));
    if (r) urls.set(id, URL.createObjectURL(r.blob));
    else failed.push(id);
  }
  if (missing.length) listeners.forEach((f) => f());
  return failed;
}

export async function assetBlob(id: string): Promise<Blob | null> {
  const r = await tx<AssetRecord | undefined>('assets', 'readonly', (s) => s.get(id));
  if (r) return r.blob;
  const u = urls.get(id);
  return u ? (await fetch(u)).blob() : null;
}

/** Inline data URL of an asset (for SVG export and the system clipboard). */
export function assetDataUrl(id: string): Promise<string> {
  let p = dataUrls.get(id);
  if (!p) {
    p = assetBlob(id).then((b) => {
      if (!b) throw new Error(`Missing asset ${id}`);
      return blobToDataUrl(b);
    });
    dataUrls.set(id, p);
    p.catch(() => dataUrls.delete(id));
  }
  return p;
}

export function blobToDataUrl(b: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(b);
  });
}

export async function dataUrlToBlob(u: string): Promise<Blob> {
  return (await fetch(u)).blob();
}
