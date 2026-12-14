/**
 * Startup and navigation performance: one memoised loader per route chunk (the router and the
 * prefetcher share it, so a prefetched chunk is never fetched twice), predictive prefetching on
 * hover / focus / idle, and startup timing marks.
 */

const once = <T,>(f: () => Promise<T>) => {
  let p: Promise<T> | null = null;
  return () => (p ??= f().catch((e) => ((p = null), Promise.reject(e))));
};

export const loaders = {
  marketing: once(() => import('@/pages/marketing/Pages')),
  auth: once(() => import('@/pages/Auth')),
  dashboard: once(() => import('@/pages/Dashboard')),
  projects: once(() => import('@/pages/Projects')),
  projectDetail: once(() => import('@/pages/ProjectDetail')),
  library: once(() => import('@/pages/Library')),
  production: once(() => import('@/pages/Production')),
  billing: once(() => import('@/pages/Billing')),
  settings: once(() => import('@/pages/Settings')),
  assets: once(() => import('@/pages/Assets')),
  patterns: once(() => import('@/pages/Patterns')),
  support: once(() => import('@/pages/Support')),
  studio: once(() => import('@/pages/StudioPages')),
  designer: once(() => import('@/pages/DesignerPage')),
};

type Chunk = keyof typeof loaders;

/** Which chunk renders a path. */
export function chunkFor(path: string): Chunk | null {
  if (/^\/(features|pricing|faq|contact|terms|privacy)?$/.test(path)) return 'marketing';
  if (/^\/(login|register|forgot-password|reset-password|verify-email)$/.test(path) || path === '/app/onboarding') return 'auth';
  if (path === '/app') return 'dashboard';
  if (path === '/studio' || path === '/app/studio' || /^\/app\/studio\/[^/]+$/.test(path)) return 'studio';
  if (path === '/app/projects') return 'projects';
  if (/^\/app\/projects\/[^/]+$/.test(path)) return 'projectDetail';
  if (path === '/designer' || path === '/app/designer') return 'designer';
  if (path === '/app/settings') return 'settings';
  if (path.startsWith('/app/billing')) return 'billing';
  if (/^\/app\/(exports|technical-packs)$/.test(path)) return 'production';
  if (/^\/app\/(garments|fabrics|measurements)$/.test(path)) return 'library';
  if (path === '/app/assets') return 'assets';
  if (path === '/app/patterns') return 'patterns';
  if (path.startsWith('/app/support')) return 'support';
  return null;
}

const saveData = () => (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;

/** Load a route's code ahead of navigation (hover, focus, touch). Skipped on data-saver / 2G. */
export function prefetchRoute(path: string) {
  const c = saveData();
  if (c?.saveData || /2g/.test(c?.effectiveType ?? '')) return;
  const k = chunkFor(path);
  if (k) void loaders[k]().catch(() => {});
}

/** Props for a link: prefetch its route when the pointer or keyboard focus reaches it. */
export const prefetchProps = (path: string) => ({
  onMouseEnter: () => prefetchRoute(path),
  onFocus: () => prefetchRoute(path),
  onTouchStart: () => prefetchRoute(path),
});

const idle = (f: () => void) => {
  if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(f, { timeout: 4000 });
  else setTimeout(f, 1500);
};

/**
 * After the first screen is up, warm the chunks the user most likely opens next, one at a time in idle
 * time: the studio (the heaviest, and where almost every session goes), then the project list.
 */
export function prefetchLikelyNext(current: string) {
  const order: string[] = !current.startsWith('/app') ? ['/login', '/register'] : current.startsWith('/app/studio') ? ['/app/projects', '/app'] : ['/app/studio', '/app/projects'];
  const next = () => {
    const p = order.shift();
    if (!p) return;
    prefetchRoute(p);
    idle(next);
  };
  idle(next);
}

/** Startup timing (User Timing marks, visible in the browser's performance panel). */
export function mark(name: string) {
  try {
    performance.mark(`dropmesh:${name}`);
    if (import.meta.env.DEV) console.debug(`[perf] ${name} ${Math.round(performance.now())} ms`);
  } catch {
    /* unsupported */
  }
}
