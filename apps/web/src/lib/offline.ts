/**
 * Offline-first support:
 * - registers the service worker (production builds) that serves the app, its code, fonts and artwork
 *   from cache, and the last API responses when the network is gone;
 * - `useOnline()` for the offline banner;
 * - a save outbox in IndexedDB: a project saved while offline is kept here and sent when the
 *   connection returns (and reopened from here meanwhile, so no edit is lost).
 */
import { useSyncExternalStore } from 'react';
import type { DesignDocument } from '@loomcad/shared-types';

export function registerServiceWorker() {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js').catch((e) => console.warn('Offline cache unavailable:', e));
  });
}

const subscribe = (cb: () => void) => {
  window.addEventListener('online', cb);
  window.addEventListener('offline', cb);
  return () => {
    window.removeEventListener('online', cb);
    window.removeEventListener('offline', cb);
  };
};

export const useOnline = () => useSyncExternalStore(subscribe, () => navigator.onLine, () => true);

// ───────────────────────────── save outbox ─────────────────────────────

export interface PendingSave {
  projectId: string;
  document: DesignDocument;
  savedAt: number;
}

const DB = 'dropmesh-offline';
const STORE = 'pending-saves';

function db(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'projectId' });
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await db();
  return new Promise((resolve, reject) => {
    const req = f(d.transaction(STORE, mode).objectStore(STORE));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export const queueSave = (projectId: string, document: DesignDocument) => tx('readwrite', (s) => s.put({ projectId, document, savedAt: Date.now() } satisfies PendingSave));
export const pendingSave = (projectId: string) => tx<PendingSave | undefined>('readonly', (s) => s.get(projectId)).catch(() => undefined);
export const clearPendingSave = (projectId: string) => tx('readwrite', (s) => s.delete(projectId)).catch(() => undefined);
const allPending = () => tx<PendingSave[]>('readonly', (s) => s.getAll()).catch(() => [] as PendingSave[]);

/**
 * Send every queued save (oldest first). `send` is the real save; a save that fails again stays queued.
 * Returns the project ids that were synced.
 */
export async function flushSaves(send: (p: PendingSave) => Promise<void>): Promise<string[]> {
  const done: string[] = [];
  for (const p of (await allPending()).sort((a, b) => a.savedAt - b.savedAt)) {
    try {
      await send(p);
      await clearPendingSave(p.projectId);
      done.push(p.projectId);
    } catch {
      /* still offline or rejected: keep it for the next attempt */
    }
  }
  return done;
}

/** Signing out: remove this account's cached API data, artwork and unsent saves from the device. */
export async function clearOfflineData() {
  navigator.serviceWorker?.controller?.postMessage({ type: 'clear-user-data' });
  await tx('readwrite', (s) => s.clear()).catch(() => undefined);
}
