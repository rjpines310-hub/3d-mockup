import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowRight, Box, Check, ChevronDown, ClipboardList, FileOutput, Layers, Loader2, Minus, Palette, Ruler, Scissors, Shirt, Sparkles, Upload, Wand2 } from 'lucide-react';
import { GARMENT_TEMPLATES } from '@loomcad/garment-engine';
import { FABRICS } from '@loomcad/material-engine';
import type { GarmentCategory } from '@loomcad/shared-types';
import { ApiError, api, type FaqItem, type FeatureBlock, type PlanDto } from '@/lib/api';
import { useSession } from '@/lib/session';
import { cn } from '@/lib/utils';
import { Hero } from './Hero';
import { Reveal, SectionHead, useContent } from './MarketingLayout';

const FEATURE_ICONS = [Wand2, Scissors, Ruler, Palette, Layers, ClipboardList, FileOutput, Box];

const DEFAULT_FEATURES: FeatureBlock[] = [
  { title: 'Realistic 3D garments', body: 'See every change on a worn, draped garment with fabric-driven shading and subtle motion.', bullets: [] },
  { title: 'Editable 2D patterns', body: 'Every pattern piece sits beside the 3D view. Edit artwork on the flat and it lands on the garment.', bullets: [] },
  { title: 'Measurements and grading', body: 'Graded size charts from XS to 5XL, custom sizes and fit profiles for men, women and unisex.', bullets: [] },
  { title: 'Fabric library', body: 'Cotton jersey, fleece, French terry, denim and more, each with its own weight, stretch and drape.', bullets: [] },
  { title: 'Artwork and print', body: 'Place logos and prints on any panel, or run an all-over print across the whole pattern.', bullets: [] },
  { title: 'Technical packs', body: 'Measurement sheets, graded size charts, BOM, colourways, placement specs and construction notes in one PDF.', bullets: [] },
];

export function HomePage() {
  const c = useContent();
  return (
    <>
      <Hero />
      <Marquee />
      <FeatureGrid features={c?.['content.features'] ?? DEFAULT_FEATURES} />
      <Categories />
      <HowItWorks />
      <Showcase />
      <Comparison />
      <section className="py-24">
        <SectionHead eyebrow="Pricing" title={c?.['content.pricing'].headline ?? 'Start Designing for Free. Unlock More with Premium.'} sub={c?.['content.pricing'].subhead} />
        <PricingCards />
      </section>
      <Testimonials />
      <section className="bg-white/50 py-24">
        <SectionHead eyebrow="FAQ" title="Questions, answered" />
        <Faq items={(c?.['content.faq'] ?? []).slice(0, 6)} />
        <div className="mt-8 text-center">
          <Link to="/faq" className="mk-btn mk-btn-outline">
            All questions <ArrowRight className="size-4" />
          </Link>
        </div>
      </section>
      <FinalCta />
    </>
  );
}

/** Endless ribbon of real garments and fabrics from the libraries. */
function Marquee() {
  const items = [...GARMENT_TEMPLATES.filter((t) => t.status === 'available').map((t) => t.name), ...FABRICS.slice(0, 8).map((f) => f.name)];
  const row = [...items, ...items];
  return (
    <div className="relative overflow-hidden border-y border-brand-deep/10 bg-brand-forest py-4 text-brand-cream">
      <motion.div className="flex w-max gap-10 whitespace-nowrap" animate={{ x: ['0%', '-50%'] }} transition={{ duration: 40, repeat: Infinity, ease: 'linear' }}>
        {row.map((t, i) => (
          <span key={i} className="flex items-center gap-10 font-display text-[18px] font-semibold tracking-[-0.02em]">
            {t}
            <span className="size-1.5 rounded-full bg-brand-sage" />
          </span>
        ))}
      </motion.div>
    </div>
  );
}

function FeatureGrid({ features }: { features: FeatureBlock[] }) {
  return (
    <section className="py-24" id="features">
      <SectionHead eyebrow="Platform" title="Everything from first sketch to factory floor" sub="One workspace for design, fit and production files, so nothing gets lost between tools." />
      <div className="mx-auto mt-14 grid max-w-6xl gap-4 px-5 sm:grid-cols-2 lg:grid-cols-3">
        {features.map((f, i) => {
          const Icon = FEATURE_ICONS[i % FEATURE_ICONS.length]!;
          return (
            <Reveal key={f.title} delay={(i % 3) * 0.06}>
              <motion.div whileHover={{ y: -4 }} transition={{ type: 'spring', stiffness: 300, damping: 22 }} className="h-full rounded-2xl border border-brand-deep/10 bg-[#fbf9f4] p-6">
                <div className="flex size-10 items-center justify-center rounded-xl bg-brand-forest text-brand-cream">
                  <Icon className="size-5" />
                </div>
                <h3 className="mt-5 text-[16px] font-semibold">{f.title}</h3>
                <p className="mt-2 text-[14px] leading-relaxed text-brand-deep/65">{f.body}</p>
                {f.bullets.length > 0 && (
                  <ul className="mt-3 space-y-1.5">
                    {f.bullets.map((b) => (
                      <li key={b} className="flex gap-2 text-[13px] text-brand-deep/70">
                        <Check className="mt-0.5 size-3.5 shrink-0 text-brand-forest" /> {b}
                      </li>
                    ))}
                  </ul>
                )}
              </motion.div>
            </Reveal>
          );
        })}
      </div>
    </section>
  );
}

const CATEGORY_LABEL: Record<GarmentCategory, string> = { tops: 'Tops', outerwear: 'Outerwear', bottoms: 'Bottoms', 'full-body': 'Full-body', sportswear: 'Sportswear', uniforms: 'Uniforms', accessories: 'Accessories' };

function Categories() {
  const cats = (Object.keys(CATEGORY_LABEL) as GarmentCategory[])
    .map((c) => ({ c, list: GARMENT_TEMPLATES.filter((t) => t.category === c) }))
    .filter((x) => x.list.length);
  return (
    <section className="bg-brand-deep py-24 text-brand-cream">
      <Reveal className="mx-auto max-w-2xl px-5 text-center">
        <div className="text-[11.5px] font-semibold uppercase tracking-[0.14em] text-brand-sage">Garment library</div>
        <h2 className="mt-3 font-display text-[30px] font-semibold leading-[1.1] tracking-[-0.03em] md:text-[38px]">Real patterns, not reskinned meshes</h2>
        <p className="mt-4 text-[15.5px] leading-relaxed text-brand-cream/65">Each garment owns its pattern pieces, measurements and 3D geometry. Coming-soon templates are marked as such.</p>
      </Reveal>
      <div className="mx-auto mt-12 grid max-w-6xl gap-4 px-5 sm:grid-cols-2 lg:grid-cols-4">
        {cats.map(({ c, list }, i) => (
          <Reveal key={c} delay={(i % 4) * 0.05}>
            <div className="h-full rounded-2xl border border-brand-cream/10 bg-brand-cream/[0.03] p-5">
              <div className="flex items-center justify-between">
                <span className="text-[15px] font-semibold">{CATEGORY_LABEL[c]}</span>
                <Shirt className="size-4 text-brand-sage" />
              </div>
              <ul className="mt-4 space-y-2">
                {list.slice(0, 6).map((t) => (
                  <li key={t.id} className="flex items-center justify-between gap-2 text-[13px]">
                    <span className={t.status === 'available' ? 'text-brand-cream' : 'text-brand-cream/45'}>{t.name}</span>
                    {t.status === 'available' ? (
                      <span className="rounded bg-brand-sage/20 px-1.5 text-[10px] font-semibold uppercase tracking-wide text-brand-sage">Ready</span>
                    ) : (
                      <span className="text-[10px] uppercase tracking-wide text-brand-cream/35">Soon</span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          </Reveal>
        ))}
      </div>
    </section>
  );
}

const STEPS = [
  { icon: Shirt, title: 'Pick a garment', body: 'Start from a parametric tee, hoodie, shorts or joggers.' },
  { icon: Ruler, title: 'Set the fit', body: 'Choose a size chart or enter custom measurements.' },
  { icon: Upload, title: 'Design in 2D and 3D', body: 'Add artwork, colours and fabric. Both views stay in sync.' },
  { icon: ClipboardList, title: 'Export for production', body: 'Download mockups, pattern files and a complete tech pack.' },
];

function HowItWorks() {
  return (
    <section className="py-24">
      <SectionHead eyebrow="How it works" title="Four steps to a production-ready design" />
      <div className="relative mx-auto mt-14 grid max-w-6xl gap-6 px-5 md:grid-cols-4">
        <motion.div aria-hidden className="absolute left-[12%] right-[12%] top-7 hidden h-px origin-left bg-brand-forest/25 md:block" initial={{ scaleX: 0 }} whileInView={{ scaleX: 1 }} viewport={{ once: true }} transition={{ duration: 1.2, ease: 'easeInOut' }} />
        {STEPS.map((s, i) => (
          <Reveal key={s.title} delay={i * 0.12} className="relative text-center">
            <div className="relative mx-auto flex size-14 items-center justify-center rounded-2xl border border-brand-deep/10 bg-brand-cream shadow-sm">
              <s.icon className="size-6 text-brand-forest" />
              <span className="absolute -right-2 -top-2 flex size-6 items-center justify-center rounded-full bg-brand-forest text-[11px] font-bold text-brand-cream">{i + 1}</span>
            </div>
            <h3 className="mt-5 text-[15.5px] font-semibold">{s.title}</h3>
            <p className="mx-auto mt-2 max-w-[220px] text-[13.5px] leading-relaxed text-brand-deep/60">{s.body}</p>
          </Reveal>
        ))}
      </div>
    </section>
  );
}

function Showcase() {
  const shots = [
    { src: '/marketing/hero-forest.webp', label: 'Forest · cotton jersey' },
    { src: '/marketing/hero-oat.webp', label: 'Oat · cotton jersey' },
    { src: '/marketing/hero-clay.webp', label: 'Clay · cotton jersey' },
  ];
  return (
    <section className="bg-white/50 py-24">
      <SectionHead eyebrow="Showcase" title="Rendered in the studio, not a stock photo" sub="Every image here was produced by the DropMesh editor from the same parametric pattern." />
      <div className="mx-auto mt-12 grid max-w-6xl gap-5 px-5 md:grid-cols-3">
        {shots.map((s, i) => (
          <Reveal key={s.src} delay={i * 0.08}>
            <motion.figure whileHover={{ scale: 1.015 }} className="overflow-hidden rounded-2xl border border-brand-deep/10 bg-[#c9cdc4]">
              <img src={s.src} alt={s.label} loading="lazy" className="aspect-[4/5] w-full object-cover" />
              <figcaption className="bg-[#fbf9f4] px-4 py-3 text-[13px] text-brand-deep/70">{s.label}</figcaption>
            </motion.figure>
          </Reveal>
        ))}
      </div>
    </section>
  );
}

function Comparison() {
  const rows: [string, string, string][] = [
    ['See the garment before sampling', 'Realistic 3D in seconds', 'Wait for a physical sample'],
    ['Pattern and design in sync', 'Edit once, both views update', 'Separate files, manual updates'],
    ['Sizing', 'Graded charts and custom sizes', 'Spreadsheets'],
    ['Tech pack', 'Generated from the design', 'Assembled by hand'],
    ['Cost to start', '$0', 'Software licences and samples'],
  ];
  return (
    <section className="py-24">
      <SectionHead eyebrow="Why DropMesh" title="Fewer samples. Faster decisions." />
      <Reveal className="mx-auto mt-12 max-w-4xl px-5">
        <div className="overflow-hidden rounded-2xl border border-brand-deep/10 bg-[#fbf9f4]">
          <div className="grid grid-cols-[1.2fr_1fr_1fr] border-b border-brand-deep/10 bg-brand-deep/[0.03] px-5 py-3 text-[12px] font-semibold uppercase tracking-wide text-brand-deep/55">
            <span />
            <span className="text-brand-forest">DropMesh</span>
            <span>Traditional workflow</span>
          </div>
          {rows.map(([a, b, c]) => (
            <div key={a} className="grid grid-cols-[1.2fr_1fr_1fr] gap-3 border-b border-brand-deep/5 px-5 py-4 text-[13.5px] last:border-0">
              <span className="font-medium">{a}</span>
              <span className="flex gap-2 text-brand-deep/80">
                <Check className="mt-0.5 size-4 shrink-0 text-brand-forest" />
                {b}
              </span>
              <span className="flex gap-2 text-brand-deep/50">
                <Minus className="mt-0.5 size-4 shrink-0" />
                {c}
              </span>
            </div>
          ))}
        </div>
      </Reveal>
    </section>
  );
}

function Testimonials() {
  const items = useContent()?.['content.testimonials'] ?? [];
  if (!items.length) return null;
  const anySample = items.some((t) => t.sample);
  return (
    <section className="bg-brand-forest py-24 text-brand-cream">
      <Reveal className="mx-auto max-w-2xl px-5 text-center">
        <h2 className="font-display text-[30px] font-semibold tracking-[-0.03em] md:text-[36px]">Built for first-time founders and seasoned studios</h2>
        {anySample && <p className="mt-3 text-[12.5px] uppercase tracking-[0.12em] text-brand-cream/55">Sample testimonials for illustration</p>}
      </Reveal>
      <div className="mx-auto mt-12 grid max-w-6xl gap-5 px-5 md:grid-cols-3">
        {items.map((t, i) => (
          <Reveal key={i} delay={i * 0.08}>
            <figure className="h-full rounded-2xl border border-brand-cream/10 bg-brand-cream/[0.05] p-6">
              <blockquote className="text-[15px] leading-relaxed">“{t.quote}”</blockquote>
              <figcaption className="mt-5 text-[13px]">
                <span className="font-semibold">{t.name}</span>
                <span className="text-brand-cream/60"> · {t.role}</span>
                {t.sample && <span className="ml-2 rounded bg-brand-cream/10 px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-brand-cream/60">Sample</span>}
              </figcaption>
            </figure>
          </Reveal>
        ))}
      </div>
    </section>
  );
}

function FinalCta() {
  const { session } = useSession();
  return (
    <section className="px-5 py-24">
      <Reveal className="relative mx-auto max-w-5xl overflow-hidden rounded-3xl bg-brand-deep px-8 py-16 text-center text-brand-cream">
        <motion.div aria-hidden className="absolute -left-20 -top-20 size-72 rounded-full bg-brand-forest blur-3xl" animate={{ x: [0, 40, 0], y: [0, 20, 0] }} transition={{ duration: 14, repeat: Infinity, ease: 'easeInOut' }} />
        <div className="relative">
          <h2 className="font-display text-[30px] font-semibold tracking-[-0.03em] md:text-[40px]">Your next collection starts here</h2>
          <p className="mx-auto mt-4 max-w-lg text-[15.5px] text-brand-cream/65">Create a free workspace in under a minute. Upgrade only when you need more.</p>
          <div className="mt-8 flex flex-wrap justify-center gap-3">
            <Link to={session ? '/app' : '/register'} className="mk-btn mk-btn-cream mk-btn-lg">
              Start Creating <ArrowRight className="size-4" />
            </Link>
            <Link to="/studio" className="mk-btn mk-btn-outline-cream mk-btn-lg">
              Try the studio without an account
            </Link>
          </div>
        </div>
      </Reveal>
    </section>
  );
}

// ───────────── pricing ─────────────

export function PricingCards() {
  const plans = useQuery({ queryKey: ['plans'], queryFn: api.plans, staleTime: 5 * 60_000 });
  const { session } = useSession();
  const list = plans.data ?? [];
  return (
    <div className="mx-auto mt-12 grid max-w-4xl gap-5 px-5 md:grid-cols-2">
      {plans.isLoading && [0, 1].map((i) => <div key={i} className="h-[460px] animate-pulse rounded-3xl bg-brand-deep/5" />)}
      {plans.error && <p className="text-center text-[14px] text-red-700 md:col-span-2">Pricing could not be loaded. Please refresh.</p>}
      {list.map((p, i) => (
        <PlanCard key={p.id} plan={p} featured={p.id === 'premium'} delay={i * 0.08} cta={session ? (p.id === 'premium' ? '/app/billing?upgrade=1' : '/app') : p.id === 'premium' ? '/register?plan=premium' : '/register'} />
      ))}
    </div>
  );
}

function PlanCard({ plan, featured, cta, delay }: { plan: PlanDto; featured: boolean; cta: string; delay: number }) {
  return (
    <Reveal delay={delay}>
      <div className={cn('relative flex h-full flex-col rounded-3xl border p-7', featured ? 'border-brand-forest bg-brand-deep text-brand-cream shadow-2xl' : 'border-brand-deep/10 bg-[#fbf9f4]')}>
        {featured && (
          <span className="absolute -top-3 left-7 inline-flex items-center gap-1 rounded-full bg-brand-sage px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide text-brand-deep">
            <Sparkles className="size-3" /> Most flexible
          </span>
        )}
        <div className="text-[15px] font-semibold">{plan.name}</div>
        <p className={cn('mt-1 text-[13.5px]', featured ? 'text-brand-cream/65' : 'text-brand-deep/60')}>{plan.description}</p>
        <div className="mt-6 flex items-baseline gap-1">
          <span className="font-display text-[44px] font-semibold tracking-[-0.04em]">{plan.price}</span>
          <span className={featured ? 'text-brand-cream/60' : 'text-brand-deep/50'}>{plan.priceCents ? `${plan.currency} / month` : 'forever'}</span>
        </div>
        <Link to={cta} className={cn('mk-btn mk-btn-lg mt-6 justify-center', featured ? 'mk-btn-cream' : 'mk-btn-primary')}>
          {plan.priceCents ? 'Upgrade to Premium' : 'Start for free'}
        </Link>
        <ul className="mt-7 space-y-2.5">
          {plan.features.map((f) =>
            f.value === 'false' ? (
              <li key={f.key} className={cn('flex items-start gap-2.5 text-[13.5px]', featured ? 'text-brand-cream/35' : 'text-brand-deep/35')}>
                <Minus className="mt-0.5 size-4 shrink-0" />
                <span className="line-through decoration-1">{f.label}</span>
              </li>
            ) : (
              <li key={f.key} className="flex items-start gap-2.5 text-[13.5px]">
                <Check className={cn('mt-0.5 size-4 shrink-0', featured ? 'text-brand-sage' : 'text-brand-forest')} />
                {f.value === 'true' ? (
                  <span className="font-medium">{f.label}</span>
                ) : (
                  <span>
                    <span className={featured ? 'text-brand-cream/70' : 'text-brand-deep/60'}>{f.label}: </span>
                    <span className="font-medium">{f.value}</span>
                  </span>
                )}
              </li>
            ),
          )}
        </ul>
      </div>
    </Reveal>
  );
}

export function PricingPage() {
  const c = useContent()?.['content.pricing'];
  const faq = (useContent()?.['content.faq'] ?? []).filter((f) => /plan|premium|cancel|price|pay|free/i.test(f.q));
  return (
    <>
      <section className="pb-12 pt-20">
        <SectionHead eyebrow="Pricing" title={c?.headline ?? 'Start Designing for Free. Unlock More with Premium.'} sub={c?.subhead} />
        <PricingCards />
        {c?.terms && <p className="mx-auto mt-10 max-w-2xl px-5 text-center text-[12.5px] leading-relaxed text-brand-deep/55">{c.terms}</p>}
      </section>
      {faq.length > 0 && (
        <section className="pb-24 pt-8">
          <SectionHead title="Billing questions" />
          <Faq items={faq} />
        </section>
      )}
    </>
  );
}

// ───────────── features ─────────────

export function FeaturesPage() {
  const c = useContent();
  return (
    <>
      <section className="bg-brand-deep px-5 pb-20 pt-20 text-center text-brand-cream">
        <Reveal className="mx-auto max-w-3xl">
          <div className="text-[11.5px] font-semibold uppercase tracking-[0.14em] text-brand-sage">Features</div>
          <h1 className="mt-3 font-display text-[38px] font-semibold leading-[1.05] tracking-[-0.04em] md:text-[52px]">A complete apparel design studio in your browser</h1>
          <p className="mx-auto mt-5 max-w-xl text-[16px] leading-relaxed text-brand-cream/65">Patterns, 3D, fit, fabric, artwork and production files, connected end to end.</p>
        </Reveal>
      </section>
      <FeatureGrid features={c?.['content.features'] ?? DEFAULT_FEATURES} />
      <HowItWorks />
      <Comparison />
      <FinalCta />
    </>
  );
}

// ───────────── FAQ ─────────────

export function Faq({ items }: { items: FaqItem[] }) {
  const [open, setOpen] = useState<number | null>(0);
  return (
    <div className="mx-auto mt-10 max-w-3xl divide-y divide-brand-deep/10 rounded-2xl border border-brand-deep/10 bg-[#fbf9f4] px-5">
      {items.map((f, i) => (
        <div key={f.q}>
          <button className="flex w-full items-center justify-between gap-4 py-4 text-left text-[15px] font-medium" onClick={() => setOpen(open === i ? null : i)} aria-expanded={open === i}>
            {f.q}
            <motion.span animate={{ rotate: open === i ? 180 : 0 }}>
              <ChevronDown className="size-4 text-brand-deep/50" />
            </motion.span>
          </button>
          <AnimatePresence initial={false}>
            {open === i && (
              <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.25 }} className="overflow-hidden">
                <p className="pb-5 text-[14px] leading-relaxed text-brand-deep/65">{f.a}</p>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      ))}
      {!items.length && <p className="py-6 text-center text-[14px] text-brand-deep/50">Loading…</p>}
    </div>
  );
}

export function FaqPage() {
  const items = useContent()?.['content.faq'] ?? [];
  return (
    <section className="py-20">
      <SectionHead eyebrow="FAQ" title="Frequently asked questions" sub="Can’t find an answer? Contact us and a person will reply." />
      <Faq items={items} />
      <div className="mt-10 text-center">
        <Link to="/contact" className="mk-btn mk-btn-primary">
          Contact us
        </Link>
      </div>
    </section>
  );
}

// ───────────── contact ─────────────

const TOPICS = [
  ['sales', 'Sales'],
  ['support', 'Support'],
  ['billing', 'Billing'],
  ['partnership', 'Partnership'],
  ['press', 'Press'],
  ['other', 'Other'],
] as const;

export function ContactPage() {
  const [params] = useSearchParams();
  const support = useContent()?.['content.support'];
  const [f, setF] = useState({ name: '', email: '', company: '', topic: TOPICS.some(([t]) => t === params.get('topic')) ? params.get('topic')! : 'sales', message: '', website: '' });
  const m = useMutation({ mutationFn: () => api.contact({ ...f, company: f.company || undefined }) });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const err = m.error instanceof ApiError ? (Object.values((m.error.details as { fieldErrors?: Record<string, string[]> })?.fieldErrors ?? {}).flat()[0] ?? m.error.message) : m.error ? 'Could not send. Please try again.' : null;
  return (
    <section className="py-20">
      <div className="mx-auto grid max-w-5xl gap-12 px-5 md:grid-cols-[1fr_1.3fr]">
        <Reveal>
          <div className="text-[11.5px] font-semibold uppercase tracking-[0.14em] text-brand-forest/70">Contact</div>
          <h1 className="mt-3 font-display text-[36px] font-semibold leading-[1.08] tracking-[-0.035em]">Talk to the DropMesh team</h1>
          <p className="mt-4 text-[15px] leading-relaxed text-brand-deep/65">Questions about plans, production files or partnerships. Customers can also open a ticket from their workspace.</p>
          {support && (
            <dl className="mt-8 space-y-4 text-[14px]">
              <div>
                <dt className="text-brand-deep/50">Email</dt>
                <dd className="font-medium">{support.email}</dd>
              </div>
              <div>
                <dt className="text-brand-deep/50">Hours</dt>
                <dd className="font-medium">{support.hours}</dd>
              </div>
              <div>
                <dt className="text-brand-deep/50">Response time</dt>
                <dd className="font-medium">{support.responseTime}</dd>
              </div>
            </dl>
          )}
        </Reveal>
        <Reveal delay={0.08}>
          {m.isSuccess ? (
            <div className="rounded-2xl border border-brand-forest/25 bg-brand-forest/5 p-8 text-center">
              <Check className="mx-auto size-8 text-brand-forest" />
              <h2 className="mt-3 text-[18px] font-semibold">Message sent</h2>
              <p className="mt-2 text-[14px] text-brand-deep/65">We’ll reply to {f.email}.</p>
            </div>
          ) : (
            <form className="space-y-4 rounded-2xl border border-brand-deep/10 bg-[#fbf9f4] p-6" onSubmit={(e) => (e.preventDefault(), m.mutate())}>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block space-y-1.5 text-[13px] font-medium">
                  Name
                  <input className="mk-input" required maxLength={100} value={f.name} onChange={set('name')} autoComplete="name" />
                </label>
                <label className="block space-y-1.5 text-[13px] font-medium">
                  Email
                  <input className="mk-input" type="email" required value={f.email} onChange={set('email')} autoComplete="email" />
                </label>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block space-y-1.5 text-[13px] font-medium">
                  Company <span className="font-normal text-brand-deep/45">(optional)</span>
                  <input className="mk-input" maxLength={100} value={f.company} onChange={set('company')} autoComplete="organization" />
                </label>
                <label className="block space-y-1.5 text-[13px] font-medium">
                  Topic
                  <select className="mk-input" value={f.topic} onChange={set('topic')}>
                    {TOPICS.map(([v, l]) => (
                      <option key={v} value={v}>
                        {l}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <label className="block space-y-1.5 text-[13px] font-medium">
                Message
                <textarea className="mk-input" rows={6} required minLength={10} maxLength={5000} value={f.message} onChange={set('message')} />
              </label>
              {/* Honeypot: hidden from people, filled by bots. */}
              <input tabIndex={-1} autoComplete="off" className="absolute left-[-9999px]" aria-hidden value={f.website} onChange={set('website')} name="website" />
              {err && <p className="text-[13px] text-red-700">{err}</p>}
              <button className="mk-btn mk-btn-primary mk-btn-lg w-full justify-center" disabled={m.isPending}>
                {m.isPending && <Loader2 className="size-4 animate-spin" />} Send message
              </button>
            </form>
          )}
        </Reveal>
      </div>
    </section>
  );
}

// ───────────── legal ─────────────

function Legal({ title, updated, children }: { title: string; updated: string; children: React.ReactNode }) {
  return (
    <section className="py-20">
      <div className="mk-prose mx-auto max-w-3xl px-5">
        <h1 className="font-display text-[36px] font-semibold tracking-[-0.035em]">{title}</h1>
        <p className="!text-[13px] !text-brand-deep/50">Last updated {updated}</p>
        <p className="mt-4 rounded-lg border border-amber-700/20 bg-amber-100/50 p-3 !text-[13px]">This is a template for the DropMesh service. Have it reviewed by a qualified lawyer for your jurisdiction before relying on it.</p>
        {children}
      </div>
    </section>
  );
}

export function TermsPage() {
  const email = useContent()?.['content.support'].email ?? 'support@dropmesh.local';
  return (
    <Legal title="Terms of Service" updated="26 November 2026">
      <h2>1. The service</h2>
      <p>DropMesh provides browser-based tools to design apparel in 2D and 3D, manage measurements and produce export files such as mockups, pattern files and technical packs.</p>
      <h2>2. Accounts</h2>
      <p>You must give accurate information, keep your password secure and be at least 16 years old. You are responsible for activity in your account and workspaces.</p>
      <h2>3. Plans and billing</h2>
      <ul>
        <li>The Free plan costs $0 and has the limits shown on the pricing page.</li>
        <li>Premium is billed monthly in advance at the price shown at checkout (currently $4.99 USD per month). Prices may change with at least 30 days’ notice.</li>
        <li>You can cancel at any time. Premium stays active until the end of the paid period and is not refunded pro rata unless required by law.</li>
        <li>If a renewal payment fails we retry during a grace period; if it still fails, the workspace returns to Free.</li>
        <li>Downgrading never deletes your projects or assets. Actions beyond Free limits pause until you upgrade again.</li>
      </ul>
      <h2>4. Your content</h2>
      <p>You keep all rights to designs, artwork and files you create or upload. You grant DropMesh a limited licence to store, process and display them only to provide the service to you and the people you share them with. You confirm you have the rights to anything you upload.</p>
      <h2>5. Acceptable use</h2>
      <p>Do not upload unlawful content, infringe others’ intellectual property, attempt to break or overload the service, or resell access without permission. We may suspend accounts that breach these terms.</p>
      <h2>6. Visualisation accuracy</h2>
      <p>3D previews and cloth motion are design visualisations. Always approve a physical sample before production; DropMesh is not liable for manufacturing outcomes.</p>
      <h2>7. Liability</h2>
      <p>The service is provided “as is”. To the extent permitted by law, our total liability is limited to the amount you paid in the 12 months before the claim.</p>
      <h2>8. Contact</h2>
      <p>Questions about these terms: {email}.</p>
    </Legal>
  );
}

export function PrivacyPage() {
  const email = useContent()?.['content.support'].email ?? 'support@dropmesh.local';
  return (
    <Legal title="Privacy Policy" updated="26 November 2026">
      <h2>What we collect</h2>
      <ul>
        <li>Account data: name, email, account type, company and optional profile details.</li>
        <li>Workspace content: projects, designs, measurements, uploaded artwork and exports.</li>
        <li>Billing data: plan, payment status and invoices. Card details are handled by our payment provider and never stored by DropMesh.</li>
        <li>Usage and security data: sign-in times, IP address and an audit log of important account actions.</li>
      </ul>
      <h2>How we use it</h2>
      <p>To run the service, enforce plan limits, process payments, send account and billing emails, provide support and keep the platform secure. We do not sell personal data.</p>
      <h2>Who can see your designs</h2>
      <p>Only members of your workspace. DropMesh staff see aggregate statistics only, and view a specific design solely when you or another user reports it through a support ticket; every such access is logged.</p>
      <h2>Retention and deletion</h2>
      <p>Deleted projects stay in Trash for a limited period, then are removed. You can delete your account from Settings; personal data is anonymised and workspaces you solely own are deleted. Invoices are kept as required for accounting.</p>
      <h2>Your rights</h2>
      <p>You can access, correct, export or delete your data. Contact {email}.</p>
      <h2>Cookies</h2>
      <p>We use one essential, httpOnly session cookie to keep you signed in. No advertising cookies.</p>
    </Legal>
  );
}
export { MarketingLayout } from './MarketingLayout';
