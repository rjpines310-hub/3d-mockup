import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AnimatePresence, motion, useMotionValue, useReducedMotion, useScroll, useSpring, useTransform, animate } from 'motion/react';
import { ArrowRight, Layers3, MousePointer2, Ruler, Scissors } from 'lucide-react';
import { patternFor, type PatternPiece } from '@loomcad/pattern-engine';
import { gradeMeasurements } from '@loomcad/measurement-engine';
import { useSession } from '@/lib/session';
import { Aurora, FloatingPieces, MeshField, RotatingText, Spotlight, TextReveal } from '@/components/motion';
import { prefetchProps } from '@/lib/perf';
import { cn } from '@/lib/utils';
import { useContent } from './MarketingLayout';

/**
 * Landing hero. Everything in the visual is real product output: the garment renders were captured from
 * the DropMesh studio (scripts/shot-hero.mjs) and the pattern pieces are generated live by
 * @loomcad/pattern-engine from graded size-chart measurements, so the outlines morph exactly as the
 * pattern does when the size changes.
 */

const COLORWAYS = [
  { id: 'forest', name: 'Forest', hex: '#1f4d3a', src: '/marketing/hero-forest.webp' },
  { id: 'oat', name: 'Oat', hex: '#e9e1cf', src: '/marketing/hero-oat.webp' },
  { id: 'clay', name: 'Clay', hex: '#b65a3c', src: '/marketing/hero-clay.webp' },
] as const;
const SIZES = ['S', 'M', 'XL'] as const;
type Size = (typeof SIZES)[number];

const toPath = (pts: [number, number][], dx: number, dy: number) => "M" + pts.map((p) => `${(p[0] + dx).toFixed(2)} ${(p[1] + dy).toFixed(2)}`).join('L') + 'Z';

/** Pattern pieces laid out on a sheet, per size (point counts are stable across sizes, so `d` morphs). */
function useSheets() {
  return useMemo(() => {
    const out = {} as Record<Size, { id: string; name: string; d: string; grain: [number, number, number, number]; label: string }[]>;
    for (const size of SIZES) {
      const pieces = patternFor('tshirt-classic', gradeMeasurements('tshirt-classic', 'unisex', size)).pieces;
      const front = pieces.find((p) => p.id === 'front')!;
      const back = pieces.find((p) => p.id === 'back')!;
      const sl = pieces.find((p) => p.id === 'sleeve-left')!;
      const place = (p: PatternPiece, x: number, y: number) => {
        const dx = x - p.bounds.minX, dy = y - p.bounds.minY;
        const w = p.bounds.maxX - p.bounds.minX, h = p.bounds.maxY - p.bounds.minY;
        return {
          id: p.id,
          name: p.name,
          d: toPath(p.outline, dx, dy),
          grain: [p.grainline[0][0] + dx, p.grainline[0][1] + dy, p.grainline[1][0] + dx, p.grainline[1][1] + dy] as [number, number, number, number],
          label: `${Math.round(w)} × ${Math.round(h)} cm`,
        };
      };
      out[size] = [place(front, 4, 6), place(back, 66, 6), place(sl, 4, 86), place(sl, 52, 86)];
    }
    return out;
  }, []);
}

function Counter({ value, suffix = '' }: { value: number; suffix?: string }) {
  const mv = useMotionValue(value);
  const text = useTransform(mv, (v) => `${v.toFixed(1)}${suffix}`);
  useEffect(() => {
    const c = animate(mv, value, { duration: 0.9, ease: [0.22, 1, 0.36, 1] });
    return c.stop;
  }, [value, mv]);
  return <motion.span className="tabular-nums">{text}</motion.span>;
}

export function Hero() {
  const c = useContent()?.['content.hero'];
  const { session } = useSession();
  const reduce = useReducedMotion();
  const sheets = useSheets();
  const [color, setColor] = useState(0);
  const [size, setSize] = useState<Size>('M');
  const [hoverPiece, setHoverPiece] = useState<string | null>(null);
  const auto = useRef(true);

  // Gentle autoplay: cycle colourway and size until the visitor interacts.
  useEffect(() => {
    if (reduce) return;
    let n = 0;
    const t = setInterval(() => {
      if (!auto.current) return;
      n++;
      if (n % 2) setColor((c) => (c + 1) % COLORWAYS.length);
      else setSize((s) => SIZES[(SIZES.indexOf(s) + 1) % SIZES.length]!);
    }, 2600);
    return () => clearInterval(t);
  }, [reduce]);
  const stop = () => (auto.current = false);

  // Pointer parallax on the studio window.
  const px = useMotionValue(0), py = useMotionValue(0);
  const rx = useSpring(useTransform(py, [-0.5, 0.5], [5, -5]), { stiffness: 120, damping: 18 });
  const ry = useSpring(useTransform(px, [-0.5, 0.5], [-7, 7]), { stiffness: 120, damping: 18 });

  // Scroll: the studio window lifts and the copy fades as the visitor scrolls past the hero.
  const sectionRef = useRef<HTMLElement>(null);
  const { scrollYProgress } = useScroll({ target: sectionRef, offset: ['start start', 'end start'] });
  const winY = useTransform(scrollYProgress, [0, 1], [0, -120]);
  const copyY = useTransform(scrollYProgress, [0, 1], [0, 80]);
  const copyOpacity = useTransform(scrollYProgress, [0, 0.7], [1, 0]);

  const m = gradeMeasurements('tshirt-classic', 'unisex', size);
  const cw = COLORWAYS[color]!;
  const pieces = sheets[size];

  return (
    <section
      ref={sectionRef}
      className="relative overflow-hidden bg-[#0a1510] text-brand-cream"
      onPointerMove={(e) => {
        if (reduce) return;
        const r = e.currentTarget.getBoundingClientRect();
        px.set((e.clientX - r.left) / r.width - 0.5);
        py.set((e.clientY - r.top) / r.height - 0.5);
      }}
    >
      <Aurora />
      <MeshField opacity={0.09} />
      <Spotlight size={640} />
      <FloatingPieces layout="scatter" className="opacity-50" />
      <div className="relative mx-auto grid max-w-6xl items-center gap-12 px-5 pb-20 pt-14 lg:grid-cols-[1.08fr_1fr] lg:pb-28 lg:pt-16">
        <motion.div style={reduce ? undefined : { y: copyY, opacity: copyOpacity }}>
          <motion.div
            initial={reduce ? false : { opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5 }}
            className="mb-6 inline-flex items-center gap-2 rounded-full border border-brand-cream/15 bg-brand-cream/5 px-3 py-1 text-[12px] text-brand-cream/80"
          >
            <span className="relative flex size-2">
              <span className="absolute inline-flex size-full animate-ping rounded-full bg-brand-sage opacity-60" />
              <span className="relative inline-flex size-2 rounded-full bg-brand-sage" />
            </span>
            <span className="font-semibold text-brand-cream">Design Beyond the Fabric.</span>
            <span className="text-brand-cream/40">|</span>
            <RotatingText items={['2D and 3D in sync', 'Real fabric drape', 'Tech packs in one click']} />
          </motion.div>
          <TextReveal
            text={c?.headline ?? 'Where Design Meets Dimension.'}
            highlight={/Dimension/}
            delay={0.1}
            className="font-display text-[44px] font-semibold leading-[1.02] tracking-[-0.045em] sm:text-[56px] lg:text-[62px]"
          />
          <motion.p
            initial={reduce ? false : { opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.7, delay: 0.55 }}
            className="mt-6 max-w-xl text-[16.5px] leading-relaxed text-brand-cream/70"
          >
            {c?.description ??
              'Create apparel designs in 2D and visualize them instantly in realistic 3D. Edit patterns, customize garment measurements, preview fabrics, apply artwork, and generate manufacturing-ready technical packs, all in one platform.'}
          </motion.p>
          <motion.div initial={reduce ? false : { opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.7, delay: 0.7 }} className="mt-8 flex flex-wrap gap-3">
            <Link to={session ? '/app' : '/register'} {...prefetchProps(session ? '/app' : '/register')} className="mk-btn mk-btn-cream mk-btn-lg shimmer group relative overflow-hidden shadow-[0_12px_50px_-12px_rgba(243,238,227,0.55)]">
              {c?.primaryCta ?? 'Start Creating'}
              <ArrowRight className="size-4 transition group-hover:translate-x-0.5" />
            </Link>
            <Link to="/features" className="mk-btn mk-btn-outline-cream mk-btn-lg">
              {c?.secondaryCta ?? 'Explore Features'}
            </Link>
          </motion.div>
          <motion.div initial={reduce ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.95 }} className="mt-7 flex flex-wrap gap-x-5 gap-y-2 text-[12.5px] text-brand-cream/55">
            <span>Free plan, no card needed</span>
            <span>Premium $4.99 / month</span>
            <span>Cancel any time</span>
          </motion.div>
        </motion.div>

        {/* Studio window */}
        <motion.div style={{ rotateX: rx, rotateY: ry, y: reduce ? 0 : winY, transformPerspective: 1400 }} initial={reduce ? false : { opacity: 0, y: 40, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: 0.9, delay: 0.25, ease: [0.22, 1, 0.36, 1] }} className="relative">
          <div className="overflow-hidden rounded-2xl border border-brand-cream/12 bg-[#0e1511] shadow-[0_40px_120px_-30px_rgba(0,0,0,0.7)]">
            <div className="flex h-9 items-center gap-2 border-b border-white/5 px-3">
              <span className="size-2.5 rounded-full bg-white/15" />
              <span className="size-2.5 rounded-full bg-white/15" />
              <span className="size-2.5 rounded-full bg-white/15" />
              <span className="ml-3 truncate text-[11.5px] text-white/45">DropMesh Studio · SS27 Classic Tee</span>
              <span className="ml-auto rounded bg-brand-sage/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-brand-sage">Live</span>
            </div>
            <div className="grid grid-cols-[1fr_0.92fr]">
              <PatternPane pieces={pieces} hex={cw.hex} hover={hoverPiece} setHover={(id) => (stop(), setHoverPiece(id))} reduce={!!reduce} />
              <div className="relative aspect-[4/5] overflow-hidden bg-[#c9cdc4]">
                <AnimatePresence initial={false}>
                  <motion.img
                    key={cw.id}
                    src={cw.src}
                    alt={`Classic tee in ${cw.name}, rendered in the DropMesh 3D studio`}
                    className="absolute inset-0 h-full w-full object-cover"
                    initial={{ opacity: 0, scale: 1.03 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.9, ease: 'easeInOut' }}
                    draggable={false}
                  />
                </AnimatePresence>
                {!reduce && <BreathingSheen />}
                <AnimatePresence>
                  {hoverPiece && (
                    <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="absolute left-3 top-3 rounded-md bg-black/55 px-2 py-1 text-[11px] text-white backdrop-blur">
                      {pieces.find((p) => p.id === hoverPiece)?.name} · synced to 3D
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </div>
            {/* Toolbar: colourway + size, both drive the pattern and the garment */}
            <div className="flex flex-wrap items-center gap-4 border-t border-white/5 px-4 py-3">
              <div className="flex items-center gap-2">
                <span className="text-[10.5px] font-semibold uppercase tracking-wider text-white/40">Colour</span>
                {COLORWAYS.map((x, i) => (
                  <button
                    key={x.id}
                    title={x.name}
                    aria-label={`Colour ${x.name}`}
                    onClick={() => (stop(), setColor(i))}
                    className={cn('relative size-6 rounded-full ring-1 ring-white/20 transition', i === color && 'ring-2 ring-brand-sage ring-offset-2 ring-offset-[#0e1511]')}
                    style={{ background: x.hex }}
                  />
                ))}
              </div>
              <div className="flex items-center gap-1 rounded-lg bg-white/5 p-0.5">
                {SIZES.map((s) => (
                  <button key={s} onClick={() => (stop(), setSize(s))} className={cn('relative h-6 rounded-md px-2.5 text-[11.5px] font-semibold text-white/60 transition hover:text-white', s === size && 'text-[#0e1511]')}>
                    {s === size && <motion.span layoutId="hero-size" className="absolute inset-0 rounded-md bg-brand-sage" transition={{ type: 'spring', stiffness: 400, damping: 32 }} />}
                    <span className="relative">{s}</span>
                  </button>
                ))}
              </div>
              <div className="ml-auto flex gap-3 text-[11.5px] text-white/55">
                <span>
                  Chest <span className="text-white">{<Counter value={m.chestWidth ?? 0} suffix=" cm" />}</span>
                </span>
                <span className="hidden sm:inline">
                  Length <span className="text-white">{<Counter value={m.bodyLength ?? 0} suffix=" cm" />}</span>
                </span>
              </div>
            </div>
          </div>

          {/* Floating callouts */}
          <FloatChip className="-left-6 top-24 hidden md:flex" delay={1.1} icon={<Scissors className="size-3.5" />} reduce={!!reduce}>
            4 pattern pieces · seams validated
          </FloatChip>
          <FloatChip className="-right-4 top-10 hidden md:flex" delay={1.3} icon={<Layers3 className="size-3.5" />} reduce={!!reduce}>
            Cotton jersey · 180 gsm
          </FloatChip>
          <FloatChip className="-bottom-5 left-1/3 hidden md:flex" delay={1.5} icon={<Ruler className="size-3.5" />} reduce={!!reduce}>
            Graded XS–5XL
          </FloatChip>
        </motion.div>
      </div>
    </section>
  );
}

function PatternPane({ pieces, hex, hover, setHover, reduce }: { pieces: ReturnType<typeof useSheets>[Size]; hex: string; hover: string | null; setHover: (id: string | null) => void; reduce: boolean }) {
  return (
    <div className="relative border-r border-white/5 bg-[#f4f1ea]">
      <div className="absolute left-2 top-2 z-10 flex items-center gap-1 rounded bg-white/80 px-1.5 py-0.5 text-[10px] font-medium text-brand-deep/70">
        <MousePointer2 className="size-3" /> Pattern · cm
      </div>
      <svg viewBox="0 0 128 128" className="h-full w-full" role="img" aria-label="T-shirt pattern pieces">
        <defs>
          <pattern id="hero-grid" width="5" height="5" patternUnits="userSpaceOnUse">
            <path d="M5 0H0V5" fill="none" stroke="#12301f" strokeOpacity=".07" strokeWidth=".25" />
          </pattern>
        </defs>
        <rect width="128" height="128" fill="url(#hero-grid)" />
        {pieces.map((p, i) => (
          <g key={`${p.id}-${i}`} onPointerEnter={() => setHover(p.id)} onPointerLeave={() => setHover(null)} className="cursor-pointer">
            <motion.path
              d={p.d}
              fill={hex}
              animate={{ d: p.d, fill: hex, fillOpacity: hover === p.id ? 0.55 : 0.32 }}
              initial={reduce ? { d: p.d, fill: hex } : { pathLength: 0, d: p.d, fill: hex, fillOpacity: 0 }}
              transition={{ d: { duration: 0.9, ease: [0.22, 1, 0.36, 1] }, fill: { duration: 0.9 }, fillOpacity: { duration: 0.3 } }}
              stroke="#12301f"
              strokeWidth={hover === p.id ? 0.7 : 0.45}
              strokeLinejoin="round"
            />
            <motion.path
              d={p.d}
              fill="none"
              stroke="#12301f"
              strokeWidth=".45"
              initial={reduce ? { d: p.d } : { pathLength: 0, d: p.d }}
              animate={{ pathLength: 1, opacity: [1, 1, 0], d: p.d }}
              transition={{ pathLength: { duration: 1.4, delay: 0.4 + i * 0.18, ease: 'easeInOut' }, opacity: { duration: 1.9, delay: 0.4 + i * 0.18, times: [0, 0.8, 1] }, d: { duration: 0.9 } }}
            />
            <motion.line x1={p.grain[0]} y1={p.grain[1]} x2={p.grain[2]} y2={p.grain[3]} initial={{ x1: p.grain[0], y1: p.grain[1], x2: p.grain[2], y2: p.grain[3] }} animate={{ x1: p.grain[0], y1: p.grain[1], x2: p.grain[2], y2: p.grain[3] }} transition={{ duration: 0.9 }} stroke="#12301f" strokeOpacity=".45" strokeWidth=".3" strokeDasharray="1.2 .8" />
          </g>
        ))}
        {pieces.slice(0, 3).map((p, i) => (
          <motion.text key={p.id + 'l'} x={[22, 84, 14][i]} y={[44, 44, 99][i]} fontSize="2.6" fill="#12301f" fillOpacity=".7" textAnchor="middle" fontFamily="Inter, sans-serif">
            {p.label}
          </motion.text>
        ))}
      </svg>
    </div>
  );
}

/** A very subtle moving light across the render: a hint of motion, never a swing. */
function BreathingSheen() {
  return (
    <motion.div
      aria-hidden
      className="pointer-events-none absolute inset-0 mix-blend-soft-light"
      style={{ background: 'linear-gradient(115deg, transparent 30%, rgba(255,255,255,0.35) 48%, transparent 62%)', backgroundSize: '250% 100%' }}
      animate={{ backgroundPositionX: ['120%', '-20%'] }}
      transition={{ duration: 7, repeat: Infinity, ease: 'easeInOut', repeatDelay: 2 }}
    />
  );
}

function FloatChip({ children, icon, className, delay, reduce }: { children: React.ReactNode; icon: React.ReactNode; className?: string; delay: number; reduce: boolean }) {
  return (
    <motion.div
      initial={reduce ? false : { opacity: 0, scale: 0.9, y: 10 }}
      animate={reduce ? { opacity: 1 } : { opacity: 1, scale: 1, y: [0, -6, 0] }}
      transition={{ opacity: { delay, duration: 0.4 }, scale: { delay, duration: 0.4 }, y: { delay: delay + 0.4, duration: 5, repeat: Infinity, ease: 'easeInOut' } }}
      className={cn('absolute items-center gap-1.5 rounded-full border border-brand-deep/10 bg-brand-cream px-3 py-1.5 text-[11.5px] font-medium text-brand-deep shadow-xl', className)}
    >
      <span className="text-brand-forest">{icon}</span>
      {children}
    </motion.div>
  );
}
