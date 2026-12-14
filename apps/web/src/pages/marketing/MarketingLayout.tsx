import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Menu, X } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { Logo, Wordmark } from '@/components/Logo';
import { api, type PublicContent } from '@/lib/api';
import { useSession } from '@/lib/session';
import { cn } from '@/lib/utils';
import { prefetchProps } from '@/lib/perf';

/** Public CMS content (admin-editable). Falls back to nothing while loading; pages render their own defaults. */
export function useContent() {
  return useQuery({ queryKey: ['public-content'], queryFn: api.content, staleTime: 5 * 60_000 }).data as PublicContent | undefined;
}

const NAV = [
  ['/features', 'Features'],
  ['/pricing', 'Pricing'],
  ['/faq', 'FAQ'],
  ['/contact', 'Contact'],
] as const;

export function MarketingLayout() {
  const { session } = useSession();
  const { pathname, hash } = useLocation();
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [overHero, setOverHero] = useState(true);
  // Pages that open with a dark hero get a transparent, light-on-dark header until it is scrolled past.
  const darkTop = pathname === '/' || pathname === '/features';
  const dark = darkTop && overHero && !open;
  useEffect(() => {
    setOpen(false);
    if (!hash) window.scrollTo({ top: 0 });
  }, [pathname, hash]);
  useEffect(() => {
    const h = () => {
      setScrolled(window.scrollY > 8);
      setOverHero(window.scrollY < window.innerHeight * 0.75);
    };
    h();
    window.addEventListener('scroll', h, { passive: true });
    return () => window.removeEventListener('scroll', h);
  }, []);
  const announcements = useQuery({ queryKey: ['announcements'], queryFn: api.announcements, staleTime: 5 * 60_000 }).data ?? [];
  return (
    <div className="mk min-h-full bg-brand-cream text-brand-deep">
      {announcements[0] && (
        <div className="bg-brand-forest px-4 py-2 text-center text-[12.5px] text-brand-cream">
          <span className="font-semibold">{announcements[0].title}</span> {announcements[0].body}
        </div>
      )}
      <header
        className={cn(
          'sticky top-0 z-40 transition-colors duration-300',
          dark ? (scrolled ? 'border-b border-white/5 bg-[#0a1510]/70 text-brand-cream backdrop-blur-xl' : 'bg-[#0a1510] text-brand-cream') : scrolled ? 'border-b border-brand-deep/10 bg-brand-cream/85 backdrop-blur' : 'bg-brand-cream',
        )}
      >
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-8 px-5">
          <Link to="/" className="flex items-center gap-2.5" aria-label="DropMesh home">
            <Logo size={28} />
            <Wordmark size={17} className={cn('transition-colors', dark ? 'text-brand-cream' : 'text-brand-deep')} />
          </Link>
          <nav className="hidden flex-1 items-center gap-1 md:flex">
            {NAV.map(([to, label]) => (
              <NavLink key={to} to={to} className={({ isActive }) => cn('rounded-md px-3 py-1.5 text-[13.5px] transition', dark ? 'text-brand-cream/70 hover:text-brand-cream' : 'text-brand-deep/70 hover:text-brand-deep', isActive && (dark ? 'font-medium text-brand-cream' : 'font-medium text-brand-deep'))}>
                {label}
              </NavLink>
            ))}
          </nav>
          <div className="ml-auto hidden items-center gap-2 md:flex">
            {session ? (
              <Link to="/app" {...prefetchProps('/app')} className="mk-btn mk-btn-primary">
                Open workspace
              </Link>
            ) : (
              <>
                <Link to="/login" className={cn('mk-btn', dark ? 'text-brand-cream hover:bg-white/5' : 'mk-btn-ghost')}>
                  Sign in
                </Link>
                <Link to="/register" className={cn('mk-btn shimmer relative overflow-hidden', dark ? 'mk-btn-cream' : 'mk-btn-primary')}>
                  Start Creating
                </Link>
              </>
            )}
          </div>
          <button className="ml-auto rounded-md p-2 md:hidden" onClick={() => setOpen(!open)} aria-label="Menu" aria-expanded={open}>
            {open ? <X className="size-5" /> : <Menu className="size-5" />}
          </button>
        </div>
        <AnimatePresence>
          {open && (
            <motion.nav initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden border-t border-brand-deep/10 bg-brand-cream md:hidden">
              <div className="flex flex-col gap-1 p-4">
                {NAV.map(([to, label]) => (
                  <Link key={to} to={to} className="rounded-md px-3 py-2 text-[15px]">
                    {label}
                  </Link>
                ))}
                <Link to={session ? '/app' : '/register'} className="mk-btn mk-btn-primary mt-2 justify-center">
                  {session ? 'Open workspace' : 'Start Creating'}
                </Link>
                {!session && (
                  <Link to="/login" className="mk-btn mk-btn-ghost justify-center">
                    Sign in
                  </Link>
                )}
              </div>
            </motion.nav>
          )}
        </AnimatePresence>
      </header>
      <main>
        <Outlet />
      </main>
      <Footer />
    </div>
  );
}

function Footer() {
  const c = useContent();
  const cols: [string, [string, string][]][] = [
    ['Product', [['/features', 'Features'], ['/pricing', 'Pricing'], ['/studio', 'Try the studio'], ['/faq', 'FAQ']]],
    ['Company', [['/contact', 'Contact'], ['/contact?topic=sales', 'Sales'], ['/contact?topic=partnership', 'Partnerships']]],
    ['Legal', [['/terms', 'Terms of Service'], ['/privacy', 'Privacy Policy']]],
  ];
  return (
    <footer className="bg-brand-deep text-brand-cream">
      <div className="mx-auto grid max-w-6xl gap-10 px-5 py-14 md:grid-cols-[1.4fr_repeat(3,1fr)]">
        <div>
          <div className="flex items-center gap-2.5">
            <Logo size={28} />
            <Wordmark size={17} />
          </div>
          <p className="mt-5 font-display text-[22px] font-semibold leading-tight tracking-[-0.03em]">Design Beyond the Fabric.</p>
          <p className="mt-2 max-w-xs text-[13px] leading-relaxed text-brand-cream/60">Design apparel in 2D and 3D, then hand production a complete tech pack.</p>
          <p className="mt-4 text-[12.5px] text-brand-cream/50">{c?.['content.support'].email ?? ''}</p>
        </div>
        {cols.map(([title, links]) => (
          <div key={title}>
            <div className="text-[11px] font-semibold uppercase tracking-[0.12em] text-brand-sage">{title}</div>
            <ul className="mt-4 space-y-2.5 text-[13.5px]">
              {links.map(([to, label]) => (
                <li key={to}>
                  <Link to={to} className="text-brand-cream/75 transition hover:text-brand-cream">
                    {label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <div className="border-t border-brand-cream/10">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-5 py-5 text-[12px] text-brand-cream/45">
          <span>© {new Date().getFullYear()} DropMesh. All rights reserved.</span>
          <span>Prices in USD. Taxes may apply.</span>
        </div>
      </div>
    </footer>
  );
}

/** Section wrapper with a fade-up reveal when scrolled into view. */
export function Reveal({ children, className, delay = 0 }: { children: React.ReactNode; className?: string; delay?: number }) {
  return (
    <motion.div className={className} initial={{ opacity: 0, y: 24 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, margin: '-80px' }} transition={{ duration: 0.6, delay, ease: [0.22, 1, 0.36, 1] }}>
      {children}
    </motion.div>
  );
}

export function SectionHead({ eyebrow, title, sub, center = true }: { eyebrow?: string; title: string; sub?: string; center?: boolean }) {
  return (
    <Reveal className={cn('max-w-2xl', center && 'mx-auto text-center')}>
      {eyebrow && <div className="text-[11.5px] font-semibold uppercase tracking-[0.14em] text-brand-forest/70">{eyebrow}</div>}
      <h2 className="mt-3 font-display text-[30px] font-semibold leading-[1.1] tracking-[-0.03em] md:text-[38px]">{title}</h2>
      {sub && <p className="mt-4 text-[15.5px] leading-relaxed text-brand-deep/65">{sub}</p>}
    </Reveal>
  );
}
