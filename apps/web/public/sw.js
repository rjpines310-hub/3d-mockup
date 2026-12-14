/*
 * DropMesh service worker: offline-first app shell and assets.
 *
 * - Built code (/assets/*, content-hashed) and fonts: cache first — they never change under a URL.
 * - Artwork / model files (/api/assets/:id/file, immutable) and their thumbnails: cache first.
 * - Pages (navigations): network first, falling back to the cached app shell, so the app opens offline.
 * - Other GET /api/* (projects, library, session): network first with the last good response as the
 *   offline fallback (marked with an `X-DropMesh-Offline` header).
 * - Non-GET requests are never cached (saves are queued by the app itself while offline).
 * - Never cached: /api/admin/*, sandbox checkout pages, webhook and export-download routes.
 */
const VERSION = 'v2';
const SHELL = `dropmesh-shell-${VERSION}`;
const STATIC = `dropmesh-static-${VERSION}`;
const FILES = `dropmesh-files-${VERSION}`;
const API = `dropmesh-api-${VERSION}`;
const KEEP = [SHELL, STATIC, FILES, API];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches
      .open(SHELL)
      .then((c) => c.addAll(['/', '/index.html']))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('dropmesh-') && !KEEP.includes(k)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

/** Keep a cache from growing without bound (oldest entries first). */
async function trim(name, max) {
  const c = await caches.open(name);
  const keys = await c.keys();
  for (let i = 0; i < keys.length - max; i++) await c.delete(keys[i]);
}

async function cacheFirst(req, name, max) {
  const c = await caches.open(name);
  const hit = await c.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) {
    await c.put(req, res.clone());
    if (max) void trim(name, max);
  }
  return res;
}

async function networkFirst(req, name, fallback) {
  const c = await caches.open(name);
  try {
    const res = await fetch(req);
    if (res.ok) await c.put(req, res.clone());
    return res;
  } catch (err) {
    const hit = (await c.match(req)) ?? (fallback ? await caches.match(fallback) : undefined);
    if (!hit) throw err;
    const h = new Headers(hit.headers);
    h.set('X-DropMesh-Offline', '1');
    return new Response(hit.body, { status: hit.status, statusText: hit.statusText, headers: h });
  }
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) {
    // Web fonts and other CDN files used by the app.
    if (/fonts\.(googleapis|gstatic)\.com$/.test(url.hostname)) e.respondWith(cacheFirst(req, STATIC, 60));
    return;
  }
  // Server-rendered API pages (sandbox checkout) and staff/billing/download routes are never cached on the device.
  if (url.pathname.startsWith('/api/') && (req.mode === 'navigate' || /^\/api\/(admin|billing\/sandbox|webhooks)\//.test(url.pathname) || /^\/api\/exports\/[^/]+\/file/.test(url.pathname))) return;
  if (req.mode === 'navigate') return e.respondWith(networkFirst(req, SHELL, '/index.html'));
  if (url.pathname.startsWith('/assets/') || /\.(woff2?|ttf|hdr|exr|png|jpg|webp|svg)$/.test(url.pathname)) return e.respondWith(cacheFirst(req, STATIC, 400));
  if (/^\/api\/assets\/[^/]+\/file/.test(url.pathname)) return e.respondWith(cacheFirst(req, FILES, 600));
  if (url.pathname.startsWith('/api/') && !url.pathname.startsWith('/api/auth/logout')) return e.respondWith(networkFirst(req, API));
});

// Signing out: drop cached account data (API responses and artwork files) from this device.
self.addEventListener('message', (e) => {
  if (e.data?.type === 'clear-user-data') e.waitUntil(Promise.all([caches.delete(API), caches.delete(FILES)]));
});
