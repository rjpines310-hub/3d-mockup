import { useId } from 'react';

/** DropMesh tee silhouette (64×64 artboard). */
const TEE = 'M23 9L12 13Q8 14.5 6 18L3 23L11 29L16 26L16 55Q16 58 19 58L45 58Q48 58 48 55L48 26L53 29L61 23L58 18Q56 14.5 52 13L41 9Q37 14 32 14Q27 14 23 9Z';
const MESH = 'M10 24Q32 30 54 24M10 34Q32 40 54 34M10 44Q32 50 54 44M10 54Q32 60 54 54M38 8Q41 34 38 60M45 8Q48 34 45 60M52 8Q55 30 52 60';
/** 32 px and below: fewer, heavier mesh lines so the mark stays crisp. */
const MESH_SMALL = 'M10 30Q32 37 54 30M10 45Q32 52 54 45M42 8Q45 34 42 60';

/** DropMesh mark: flat (solid) left half → 3D (mesh) right half. */
export function BrandMark({ size = 26, color = 'var(--color-brand-mark, currentColor)' }: { size?: number; color?: string }) {
  const id = useId().replace(/:/g, '');
  const small = size <= 32;
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden style={{ color }}>
      <defs>
        <clipPath id={`l${id}`}>
          <rect x="0" y="0" width="32" height="64" />
        </clipPath>
        <clipPath id={`r${id}`}>
          <rect x="32" y="0" width="32" height="64" />
        </clipPath>
        <clipPath id={`s${id}`}>
          <path d={TEE} />
        </clipPath>
      </defs>
      <path d={TEE} fill="currentColor" stroke="currentColor" strokeWidth="3" strokeLinejoin="round" clipPath={`url(#l${id})`} />
      <g clipPath={`url(#r${id})`}>
        <path d={TEE} fill="none" stroke="currentColor" strokeWidth={small ? 3 : 2.2} strokeLinejoin="round" />
        <g clipPath={`url(#s${id})`}>
          <path d={small ? MESH_SMALL : MESH} fill="none" stroke="currentColor" strokeWidth={small ? 2.4 : 1.3} strokeOpacity=".8" />
        </g>
      </g>
    </svg>
  );
}

/** App icon: cream mark on a forest tile. */
export function Logo({ size = 26 }: { size?: number }) {
  return (
    <span
      className="inline-flex shrink-0 items-center justify-center bg-brand-forest"
      style={{ width: size, height: size, borderRadius: size * 0.225 }}
      aria-hidden
    >
      <BrandMark size={Math.round(size * 0.66)} color="var(--color-brand-cream)" />
    </span>
  );
}

/** Wordmark: Unbounded SemiBold, tracking −4%, lowercase. */
export function Wordmark({ size = 16, className = 'text-fg' }: { size?: number; className?: string }) {
  return (
    <span className={`font-display font-semibold leading-none ${className}`} style={{ fontSize: size, letterSpacing: '-0.04em' }}>
      dropmesh
    </span>
  );
}
