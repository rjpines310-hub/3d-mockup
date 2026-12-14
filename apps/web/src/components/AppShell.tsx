import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import {
  Bell,
  Boxes,
  Brush,
  ClipboardList,
  CreditCard,
  FileOutput,
  FolderKanban,
  ImageIcon,
  LayoutDashboard,
  LifeBuoy,
  LogOut,
  Palette,
  Ruler,
  Scissors,
  Settings,
  Shield,
  Shirt,
  Sparkles,
  Wand2,
  X,
} from 'lucide-react';
import { OfflineBanner } from './OfflineBanner';
import { prefetchProps } from '@/lib/perf';
import { useSession } from '@/lib/session';
import { api } from '@/lib/api';
import { cn, timeAgo } from '@/lib/utils';
import { Logo, Wordmark } from './Logo';
import { ResendVerification } from '@/pages/Auth';

type NavItem = { to: string; label: string; icon: React.ComponentType<{ className?: string }> };
const NAV: { group?: string; items: NavItem[] }[] = [
  {
    items: [
      { to: '/app', label: 'Dashboard', icon: LayoutDashboard },
      { to: '/app/projects', label: 'My Projects', icon: FolderKanban },
    ],
  },
  {
    group: 'Create',
    items: [
      { to: '/app/garments', label: 'Garment Library', icon: Shirt },
      { to: '/app/studio', label: 'Design Studio', icon: Wand2 },
      { to: '/app/patterns', label: 'Pattern Studio', icon: Scissors },
      { to: '/app/measurements', label: 'Measurement Studio', icon: Ruler },
      { to: '/app/fabrics', label: 'Fabric Library', icon: Palette },
      { to: '/app/assets', label: 'Asset Library', icon: ImageIcon },
      { to: '/app/designer', label: 'Artwork Designer', icon: Brush },
    ],
  },
  {
    group: 'Production',
    items: [
      { to: '/app/technical-packs', label: 'Technical Packs', icon: ClipboardList },
      { to: '/app/exports', label: 'Exports', icon: FileOutput },
    ],
  },
  {
    group: 'Account',
    items: [
      { to: '/app/billing', label: 'Billing', icon: CreditCard },
      { to: '/app/support', label: 'Support', icon: LifeBuoy },
      { to: '/app/settings', label: 'Settings', icon: Settings },
    ],
  },
];

export function usePlan() {
  const { currentOrg } = useSession();
  return useQuery({ queryKey: ['billing', currentOrg?.organizationId], queryFn: () => api.billing(currentOrg!.organizationId), enabled: !!currentOrg, staleTime: 30_000 });
}

export function AppShell() {
  const { session, currentOrg, setCurrentOrgId, logout } = useSession();
  const navigate = useNavigate();
  const billing = usePlan();
  const premium = billing.data?.subscription.effectivePlanId === 'premium';
  const projects = billing.data?.usage.usage.activeProjects;
  return (
    <div className="flex h-full">
      <aside className="flex w-[236px] shrink-0 flex-col border-r border-border bg-panel">
        <Link to="/app" className="flex h-14 items-center gap-2.5 px-4">
          <Logo />
          <Wordmark size={16} />
        </Link>
        {session && session.memberships.length > 0 && (
          <div className="px-3 pb-3">
            <select
              value={currentOrg?.organizationId}
              onChange={(e) => setCurrentOrgId(e.target.value)}
              className="h-8 w-full rounded-md border border-border bg-bg px-2 text-[12.5px] focus:outline-none"
              title="Workspace"
            >
              {session.memberships.map((m) => (
                <option key={m.organizationId} value={m.organizationId}>
                  {m.organizationName}
                </option>
              ))}
            </select>
          </div>
        )}
        <nav className="flex-1 space-y-3 overflow-y-auto px-2 pb-3">
          {NAV.map((g, i) => (
            <div key={i} className="space-y-0.5">
              {g.group && <div className="px-2.5 pb-1 pt-1 text-[10px] font-semibold uppercase tracking-[0.1em] text-faint">{g.group}</div>}
              {g.items.map((n) => (
                <NavLink
                  key={n.to}
                  to={n.to}
                  {...prefetchProps(n.to)}
                  end={n.to === '/app'}
                  className={({ isActive }) =>
                    cn('flex h-8 items-center gap-2.5 rounded-md px-2.5 text-[12.5px] text-muted transition-colors hover:bg-elevated hover:text-fg', isActive && 'bg-elevated text-fg')
                  }
                >
                  <n.icon className="size-4 shrink-0" />
                  <span className="flex-1 truncate">{n.label}</span>
                </NavLink>
              ))}
            </div>
          ))}
          {session && session.user.platformRole !== 'USER' && (
            <NavLink to="/admin" className="flex h-8 items-center gap-2.5 rounded-md px-2.5 text-[12.5px] text-warning hover:bg-elevated">
              <Shield className="size-4" /> Admin portal
            </NavLink>
          )}
        </nav>
        {billing.data && (
          <Link to="/app/billing" className="mx-3 mb-3 block rounded-lg border border-border bg-bg p-3 transition hover:border-border-strong">
            <div className="flex items-center justify-between text-[12px]">
              <span className="flex items-center gap-1.5 font-medium">
                {premium && <Sparkles className="size-3.5 text-accent" />}
                {premium ? 'Premium' : 'Free plan'}
              </span>
              {!premium && <span className="text-[11px] font-semibold text-accent">Upgrade</span>}
            </div>
            {projects && !projects.unlimited && (
              <>
                <div className="mt-2 h-1 overflow-hidden rounded-full bg-border">
                  <div className={cn('h-full rounded-full', projects.used >= projects.max ? 'bg-warning' : 'bg-accent')} style={{ width: `${Math.min(100, (projects.used / projects.max) * 100)}%` }} />
                </div>
                <div className="mt-1 text-[11px] text-faint">
                  {projects.used} / {projects.max} active projects
                </div>
              </>
            )}
          </Link>
        )}
        {session && (
          <div className="flex items-center gap-2.5 border-t border-border p-3">
            <Avatar name={session.user.name} url={session.user.avatarUrl} />
            <div className="min-w-0 flex-1">
              <div className="truncate text-[12.5px] font-medium">{session.user.name}</div>
              <div className="truncate text-[11px] text-faint">{currentOrg?.role.toLowerCase()}</div>
            </div>
            <button
              className="rounded p-1.5 text-muted hover:bg-elevated hover:text-fg"
              title="Sign out"
              onClick={async () => {
                await logout();
                navigate('/login');
              }}
            >
              <LogOut className="size-4" />
            </button>
          </div>
        )}
      </aside>
      <main className="relative min-w-0 flex-1 overflow-y-auto">
        <div className="pointer-events-none sticky top-0 z-30 flex justify-end px-4 pt-3" style={{ height: 0 }}>
          <div className="pointer-events-auto">
            <NotificationBell />
          </div>
        </div>
        <OfflineBanner />
        {session && !session.user.emailVerified && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-warning/20 bg-warning/10 px-8 py-2 text-[12.5px] text-warning">
            Verify your email to upgrade and receive billing notices. <ResendVerification />
          </div>
        )}
        <Outlet />
      </main>
    </div>
  );
}

export function Avatar({ name, url, size = 32 }: { name: string; url?: string | null; size?: number }) {
  return url ? (
    <img src={url} alt="" className="shrink-0 rounded-full object-cover" style={{ width: size, height: size }} />
  ) : (
    <div className="flex shrink-0 items-center justify-center rounded-full bg-accent/15 font-semibold text-accent" style={{ width: size, height: size, fontSize: size * 0.38 }}>
      {name.slice(0, 1).toUpperCase()}
    </div>
  );
}

function NotificationBell() {
  const [open, setOpen] = useState(false);
  const qc = useQueryClient();
  const nav = useNavigate();
  const ref = useRef<HTMLDivElement>(null);
  const q = useQuery({ queryKey: ['notifications'], queryFn: api.notifications, refetchInterval: 60_000, staleTime: 20_000 });
  const read = useMutation({ mutationFn: (ids?: string[]) => api.readNotifications(ids), onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }) });
  const del = useMutation({ mutationFn: api.deleteNotification, onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }) });
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener('mousedown', h);
    return () => window.removeEventListener('mousedown', h);
  }, [open]);
  const unread = q.data?.unread ?? 0;
  return (
    <div ref={ref} className="relative">
      <button onClick={() => setOpen(!open)} className="relative flex size-8 items-center justify-center rounded-full border border-border bg-panel text-muted shadow-sm hover:text-fg" title="Notifications" aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`}>
        <Bell className="size-4" />
        {unread > 0 && <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-accent px-1 text-[9.5px] font-bold text-on-accent">{unread > 9 ? '9+' : unread}</span>}
      </button>
      <AnimatePresence>
        {open && (
          <motion.div initial={{ opacity: 0, y: -6, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.15 }} className="absolute right-0 mt-2 w-[340px] overflow-hidden rounded-xl border border-border-strong bg-panel shadow-2xl">
            <div className="flex items-center justify-between border-b border-border px-3 py-2.5">
              <span className="text-[13px] font-semibold">Notifications</span>
              {unread > 0 && (
                <button className="text-[11.5px] text-accent hover:underline" onClick={() => read.mutate(undefined)}>
                  Mark all read
                </button>
              )}
            </div>
            <div className="max-h-[400px] overflow-y-auto">
              {q.data?.items.length ? (
                q.data.items.map((n) => (
                  <div key={n.id} className={cn('group flex gap-2 border-b border-border px-3 py-2.5 last:border-0', !n.read && 'bg-accent/5')}>
                    <button
                      className="min-w-0 flex-1 text-left"
                      onClick={() => {
                        if (!n.read) read.mutate([n.id]);
                        if (n.link) {
                          setOpen(false);
                          nav(n.link);
                        }
                      }}
                    >
                      <div className="flex items-center gap-1.5 text-[12.5px] font-medium">
                        {!n.read && <span className="size-1.5 shrink-0 rounded-full bg-accent" />}
                        <span className="truncate">{n.title}</span>
                      </div>
                      {n.body && <div className="mt-0.5 line-clamp-2 text-[11.5px] text-muted">{n.body}</div>}
                      <div className="mt-1 text-[10.5px] text-faint">{timeAgo(n.createdAt)}</div>
                    </button>
                    <button className="self-start rounded p-0.5 text-faint opacity-0 hover:text-fg group-hover:opacity-100" title="Dismiss" onClick={() => del.mutate(n.id)}>
                      <X className="size-3.5" />
                    </button>
                  </div>
                ))
              ) : (
                <div className="px-3 py-8 text-center text-[12px] text-muted">You’re all caught up.</div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export function PageHeader({ title, description, actions }: { title: string; description?: string; actions?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4 border-b border-border px-8 pb-5 pt-7 pr-16">
      <div>
        <h1 className="text-[20px] font-semibold tracking-tight">{title}</h1>
        {description && <p className="mt-1 max-w-2xl text-[13px] text-muted">{description}</p>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  );
}

export { Boxes };
