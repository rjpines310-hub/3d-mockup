/** Skeleton placeholders: the page's layout appears at once and fills in as code and data arrive. */
import { cn } from '@/lib/utils';

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cn('animate-pulse rounded-md bg-elevated', className)} />;
}

/** Card grid (projects, library) while the list loads. */
export function CardGridSkeleton({ count = 8, className }: { count?: number; className?: string }) {
  return (
    <div className={cn('grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-4', className)} aria-busy aria-label="Loading">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="overflow-hidden rounded-lg border border-border" style={{ animationDelay: `${i * 60}ms` }}>
          <Skeleton className="aspect-[4/3] rounded-none" />
          <div className="space-y-2 p-3">
            <Skeleton className="h-3.5 w-2/3" />
            <Skeleton className="h-3 w-1/3" />
          </div>
        </div>
      ))}
    </div>
  );
}

/** A page inside the app shell: header, toolbar row and a card grid. */
export function PageSkeleton() {
  return (
    <div className="h-full overflow-hidden" aria-busy aria-label="Loading">
      <div className="space-y-3 px-8 pb-6 pt-8">
        <Skeleton className="h-6 w-48" />
        <Skeleton className="h-3.5 w-80" />
      </div>
      <div className="flex gap-2 px-8 pb-6">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-8 w-20" />
        <Skeleton className="h-8 w-20" />
      </div>
      <CardGridSkeleton className="px-8" count={6} />
    </div>
  );
}

/** The studio's layout (top bar, both sidebars, viewport, bottom panel) while its code loads. */
export function StudioSkeleton() {
  return (
    <div className="flex h-full flex-col bg-bg" aria-busy aria-label="Loading studio">
      <div className="flex h-12 items-center gap-3 border-b border-border px-4">
        <Skeleton className="size-6" />
        <Skeleton className="h-4 w-40" />
        <div className="flex-1" />
        <Skeleton className="h-7 w-24" />
        <Skeleton className="h-7 w-20" />
      </div>
      <div className="flex min-h-0 flex-1">
        <div className="w-64 space-y-3 border-r border-border p-4">
          {[0, 1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-16" />
          ))}
        </div>
        <div className="flex min-w-0 flex-1 flex-col">
          <ViewportSkeleton className="flex-1" />
          <div className="h-40 space-y-2 border-t border-border p-4">
            <Skeleton className="h-4 w-64" />
            <Skeleton className="h-20" />
          </div>
        </div>
        <div className="w-72 space-y-3 border-l border-border p-4">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <Skeleton key={i} className="h-10" />
          ))}
        </div>
      </div>
    </div>
  );
}

/** The 3D viewport before its scene is up: a soft garment silhouette on the backdrop. */
export function ViewportSkeleton({ className }: { className?: string }) {
  return (
    <div className={cn('relative flex items-center justify-center overflow-hidden', className)} aria-hidden>
      <svg viewBox="0 0 100 100" className="h-3/5 animate-pulse text-elevated" fill="currentColor">
        <path d="M35 12 L22 18 L8 34 L18 44 L26 37 L26 90 L74 90 L74 37 L82 44 L92 34 L78 18 L65 12 Q50 22 35 12 Z" />
      </svg>
    </div>
  );
}
