import { useState } from 'react';
import { Navigate, NavLink, Outlet, useLocation } from 'react-router-dom';
import { ArrowLeft, BarChart3, CreditCard, FileClock, FolderKanban, LifeBuoy, Mail, Megaphone, Settings2, ShieldCheck, Users, Wallet } from 'lucide-react';
import { Badge, Button, Dialog, DialogContent, Input, Label } from '@/components/ui';
import { Wordmark } from '@/components/Logo';
import { PageSkeleton } from '@/components/Skeleton';
import { useSession } from '@/lib/session';
import { ApiError } from '@/lib/api';
import { cn } from '@/lib/utils';

const NAV: { group?: string; items: [string, string, React.ComponentType<{ className?: string }>][] }[] = [
  { items: [['/admin', 'Overview', BarChart3]] },
  {
    group: 'Customers',
    items: [
      ['/admin/users', 'Users', Users],
      ['/admin/subscriptions', 'Subscriptions', Wallet],
      ['/admin/payments', 'Payments', CreditCard],
      ['/admin/support', 'Support', LifeBuoy],
    ],
  },
  {
    group: 'Platform',
    items: [
      ['/admin/plans', 'Plans & pricing', ShieldCheck],
      ['/admin/operations', 'Projects & storage', FolderKanban],
      ['/admin/content', 'Website content', Megaphone],
      ['/admin/emails', 'Email outbox', Mail],
      ['/admin/audit', 'Audit log', FileClock],
      ['/admin/settings', 'Settings', Settings2],
    ],
  },
];

export function useAdminRole() {
  const { session } = useSession();
  const role = session?.user.platformRole ?? 'USER';
  return { role, isAdmin: role === 'ADMIN', isStaff: role === 'ADMIN' || role === 'SUPPORT' };
}

/** Staff only: signed-out → login, customers → their workspace. The API enforces the same rule. */
export function AdminLayout() {
  const { session, loading } = useSession();
  const { pathname, search } = useLocation();
  const { role, isStaff } = useAdminRole();
  if (loading) return <PageSkeleton />;
  if (!session) return <Navigate to={`/login?next=${encodeURIComponent(pathname + search)}`} replace />;
  if (!isStaff) return <Navigate to="/app" replace />;
  return (
    <div className="flex h-full bg-bg">
      <aside className="flex w-[232px] shrink-0 flex-col border-r border-border bg-panel">
        <div className="flex h-14 items-center gap-2 px-4">
          <Wordmark className="text-fg" />
          <Badge tone="warning" className="ml-auto">
            {role === 'ADMIN' ? 'Admin' : 'Support'}
          </Badge>
        </div>
        <nav className="flex-1 space-y-4 overflow-y-auto px-2 py-2">
          {NAV.map((g, i) => (
            <div key={i}>
              {g.group && <div className="mb-1 px-2.5 text-[10.5px] font-semibold uppercase tracking-wider text-faint">{g.group}</div>}
              {g.items.map(([to, label, Icon]) => (
                <NavLink
                  key={to}
                  to={to}
                  end={to === '/admin'}
                  className={({ isActive }) => cn('flex h-8 items-center gap-2.5 rounded-md px-2.5 text-[12.5px] text-muted hover:bg-elevated hover:text-fg', isActive && 'bg-elevated font-medium text-fg')}
                >
                  <Icon className="size-4" /> {label}
                </NavLink>
              ))}
            </div>
          ))}
        </nav>
        <div className="border-t border-border p-2">
          <NavLink to="/app" className="flex h-8 items-center gap-2 rounded-md px-2.5 text-[12.5px] text-muted hover:bg-elevated hover:text-fg">
            <ArrowLeft className="size-4" /> Back to workspace
          </NavLink>
          <div className="truncate px-2.5 pt-1 text-[11px] text-faint">{session.user.email}</div>
        </div>
      </aside>
      <main className="min-w-0 flex-1 overflow-y-auto">
        <Outlet />
      </main>
    </div>
  );
}

export function AdminHeader({ title, description, actions }: { title: string; description?: string; actions?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4 border-b border-border px-8 pb-5 pt-7">
      <div>
        <h1 className="text-[20px] font-semibold tracking-tight">{title}</h1>
        {description && <p className="mt-1 max-w-2xl text-[13px] text-muted">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export const errText = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : 'Something went wrong');

export const fmtDate = (s: string | null | undefined, time = false) =>
  s ? new Date(s).toLocaleString('en', { month: 'short', day: 'numeric', year: 'numeric', ...(time ? { hour: '2-digit', minute: '2-digit' } : {}) }) : '—';

export function Pager({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div className="flex items-center justify-between px-1 py-3 text-[12px] text-muted">
      <span>
        {total ? `${(page - 1) * pageSize + 1}–${Math.min(total, page * pageSize)} of ${total.toLocaleString('en')}` : 'No results'}
      </span>
      <div className="flex gap-1">
        <Button size="xs" variant="secondary" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          Previous
        </Button>
        <Button size="xs" variant="secondary" disabled={page >= pages} onClick={() => onPage(page + 1)}>
          Next
        </Button>
      </div>
    </div>
  );
}

export function Th({ children, right }: { children?: React.ReactNode; right?: boolean }) {
  return <th className={cn('px-3 py-2 text-[11px] font-medium uppercase tracking-wide text-faint', right ? 'text-right' : 'text-left')}>{children}</th>;
}

export function Table({ children }: { children: React.ReactNode }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-border bg-panel">
      <table className="w-full text-[12.5px]">{children}</table>
    </div>
  );
}

export const STATUS_TONE: Record<string, 'default' | 'accent' | 'success' | 'warning' | 'danger'> = {
  ACTIVE: 'success',
  SUCCEEDED: 'success',
  RESOLVED: 'success',
  premium: 'accent',
  PAST_DUE: 'warning',
  PENDING: 'warning',
  QUEUED: 'default',
  RUNNING: 'accent',
  PARTIALLY_REFUNDED: 'warning',
  OPEN: 'accent',
  SUSPENDED: 'danger',
  FAILED: 'danger',
  DELETED: 'danger',
  REFUNDED: 'default',
  CANCELED: 'default',
  EXPIRED: 'default',
  CLOSED: 'default',
  URGENT: 'danger',
  HIGH: 'warning',
};

export const StatusBadge = ({ s }: { s: string }) => <Badge tone={STATUS_TONE[s] ?? 'default'}>{s.replace(/_/g, ' ').toLowerCase()}</Badge>;

/**
 * Action dialog with an optional reason/text field and an optional typed confirmation.
 * `run` receives the field value; errors are shown inline.
 */
export function ActionDialog({
  trigger,
  title,
  description,
  field,
  confirmText,
  danger,
  submitLabel,
  run,
  disabled,
}: {
  trigger: React.ReactNode;
  title: string;
  description?: string;
  field?: { label: string; placeholder?: string; min?: number; type?: string; initial?: string };
  confirmText?: string;
  danger?: boolean;
  submitLabel: string;
  run: (value: string) => Promise<unknown>;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(field?.initial ?? '');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const valid = (!field || value.trim().length >= (field.min ?? 0)) && (!confirmText || confirm === confirmText);
  return (
    <Dialog open={open} onOpenChange={(o) => (setOpen(o), o && (setValue(field?.initial ?? ''), setConfirm(''), setError(null)))}>
      <span onClick={() => !disabled && setOpen(true)}>{trigger}</span>
      <DialogContent title={title} description={description}>
        <form
          className="space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError(null);
            try {
              await run(value.trim());
              setOpen(false);
            } catch (err) {
              setError(errText(err));
            } finally {
              setBusy(false);
            }
          }}
        >
          {field && (
            <div className="space-y-1.5">
              <Label>{field.label}</Label>
              <Input autoFocus type={field.type ?? 'text'} value={value} placeholder={field.placeholder} onChange={(e) => setValue(e.target.value)} />
            </div>
          )}
          {confirmText && (
            <div className="space-y-1.5">
              <Label>
                Type <span className="font-mono text-fg">{confirmText}</span> to confirm
              </Label>
              <Input value={confirm} onChange={(e) => setConfirm(e.target.value)} />
            </div>
          )}
          {error && <p className="text-[12px] text-danger">{error}</p>}
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant={danger ? 'danger' : 'default'} disabled={!valid || busy}>
              {submitLabel}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
