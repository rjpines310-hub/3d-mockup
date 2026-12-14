import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, BadgeCheck, Ban, Crown, Search, ShieldAlert, Trash2, UserCheck } from 'lucide-react';
import { formatBytes } from '@loomcad/subscription-engine';
import { Badge, Button, Card, Input, Select } from '@/components/ui';
import { adminApi, type AdminWorkspace, type PlatformRole } from '@/lib/adminApi';
import { useSession } from '@/lib/session';
import { timeAgo } from '@/lib/utils';
import { ActionDialog, AdminHeader, Pager, StatusBadge, Table, Th, errText, fmtDate, useAdminRole } from './shared';

const ACCOUNT_LABEL = { INDIVIDUAL: 'Designer', BRAND: 'Brand', MANUFACTURER: 'Manufacturer' } as const;

export function AdminUsersPage() {
  const [sp, setSp] = useSearchParams();
  const [search, setSearch] = useState(sp.get('search') ?? '');
  const params = {
    page: Number(sp.get('page') ?? 1),
    pageSize: 25,
    search: sp.get('search') ?? undefined,
    status: sp.get('status') ?? undefined,
    plan: sp.get('plan') ?? undefined,
    accountType: sp.get('accountType') ?? undefined,
    verified: sp.get('verified') ?? undefined,
  };
  const set = (k: string, v: string | undefined) => {
    const n = new URLSearchParams(sp);
    if (v) n.set(k, v);
    else n.delete(k);
    if (k !== 'page') n.delete('page');
    setSp(n, { replace: true });
  };
  useEffect(() => {
    const t = setTimeout(() => (search || sp.get('search')) && search !== (sp.get('search') ?? '') && set('search', search || undefined), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);
  const q = useQuery({ queryKey: ['admin', 'users', params], queryFn: () => adminApi.users(params), placeholderData: (p) => p });
  return (
    <div>
      <AdminHeader title="Users" description="Accounts across every workspace. Opening a user is recorded in the audit log." />
      <div className="flex flex-wrap items-center gap-2 px-8 py-4">
        <div className="relative w-64">
          <Search className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-faint" />
          <Input className="pl-8" placeholder="Search name or email" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <Select className="w-32" value={params.status ?? ''} onChange={(e) => set('status', e.target.value || undefined)} aria-label="Status">
          <option value="">Any status</option>
          <option value="ACTIVE">Active</option>
          <option value="SUSPENDED">Suspended</option>
          <option value="DELETED">Deleted</option>
        </Select>
        <Select className="w-28" value={params.plan ?? ''} onChange={(e) => set('plan', e.target.value || undefined)} aria-label="Plan">
          <option value="">Any plan</option>
          <option value="free">Free</option>
          <option value="premium">Premium</option>
        </Select>
        <Select className="w-36" value={params.accountType ?? ''} onChange={(e) => set('accountType', e.target.value || undefined)} aria-label="Account type">
          <option value="">Any account type</option>
          <option value="INDIVIDUAL">Designer</option>
          <option value="BRAND">Brand</option>
          <option value="MANUFACTURER">Manufacturer</option>
        </Select>
        <Select className="w-32" value={params.verified ?? ''} onChange={(e) => set('verified', e.target.value || undefined)} aria-label="Email">
          <option value="">Any email</option>
          <option value="true">Verified</option>
          <option value="false">Unverified</option>
        </Select>
      </div>
      <div className="px-8 pb-10">
        {q.error && <p className="mb-3 text-[12.5px] text-danger">{errText(q.error)}</p>}
        <Table>
          <thead className="border-b border-border">
            <tr>
              <Th>User</Th>
              <Th>Type</Th>
              <Th>Plan</Th>
              <Th>Status</Th>
              <Th right>Projects</Th>
              <Th>Joined</Th>
              <Th>Last sign-in</Th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {q.data?.users.map((u) => (
              <tr key={u.id} className="hover:bg-elevated/50">
                <td className="px-3 py-2">
                  <Link to={`/admin/users/${u.id}`} className="font-medium hover:underline">
                    {u.name}
                  </Link>
                  <div className="flex items-center gap-1 text-[11.5px] text-muted">
                    {u.email}
                    {u.emailVerified ? <BadgeCheck className="size-3 text-success" aria-label="Verified" /> : <span className="text-warning">· unverified</span>}
                    {u.platformRole !== 'USER' && <Badge tone="warning">{u.platformRole.toLowerCase()}</Badge>}
                  </div>
                </td>
                <td className="px-3 py-2 text-muted">{ACCOUNT_LABEL[u.accountType]}</td>
                <td className="px-3 py-2">{u.plan === 'premium' ? <Badge tone="accent">Premium</Badge> : <span className="text-muted">Free</span>}</td>
                <td className="px-3 py-2">
                  <StatusBadge s={u.status} />
                </td>
                <td className="px-3 py-2 text-right tabular-nums">{u.projects}</td>
                <td className="px-3 py-2 text-muted">{fmtDate(u.createdAt)}</td>
                <td className="px-3 py-2 text-muted">{u.lastLoginAt ? timeAgo(u.lastLoginAt) : 'never'}</td>
              </tr>
            ))}
            {q.data && !q.data.users.length && (
              <tr>
                <td colSpan={7} className="p-6 text-center text-muted">
                  No users match these filters.
                </td>
              </tr>
            )}
          </tbody>
        </Table>
        {q.data && <Pager page={q.data.page} pageSize={q.data.pageSize} total={q.data.total} onPage={(p) => set('page', String(p))} />}
      </div>
    </div>
  );
}

function WorkspaceCard({ w, userId }: { w: AdminWorkspace; userId: string }) {
  const qc = useQueryClient();
  const { isAdmin } = useAdminRole();
  const refresh = () => qc.invalidateQueries({ queryKey: ['admin', 'user', userId] });
  const decline = useMutation({ mutationFn: (d: boolean) => adminApi.sandboxDecline(w.id, d), onSuccess: refresh });
  const renew = useMutation({ mutationFn: () => adminApi.sandboxRenewNow(w.id), onSuccess: refresh });
  const s = w.subscription;
  return (
    <Card className="p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-[13.5px] font-semibold">{w.name}</div>
          <div className="text-[11.5px] text-muted">
            {w.role.toLowerCase()} · {w.projects} projects · {w.assets} assets · {formatBytes(w.storageBytes)}
          </div>
        </div>
        {w.plan === 'premium' ? <Badge tone="accent">Premium</Badge> : <Badge>Free</Badge>}
      </div>
      {s && (
        <div className="mt-2 text-[11.5px] text-muted">
          {s.status.toLowerCase().replace('_', ' ')} · {s.provider ?? 'no provider'}
          {s.currentPeriodEnd && ` · ${s.cancelAtPeriodEnd ? 'ends' : 'renews'} ${fmtDate(s.currentPeriodEnd)}`}
          {s.graceUntil && ` · grace until ${fmtDate(s.graceUntil)}`}
        </div>
      )}
      {isAdmin && w.role === 'OWNER' && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          <ActionDialog
            trigger={
              <Button size="xs" variant="secondary">
                <Crown /> Grant Premium
              </Button>
            }
            title={`Grant Premium to ${w.name}`}
            description="Complimentary access that never auto-renews. Extends an existing complimentary period."
            field={{ label: 'Months (1–24)', type: 'number', initial: '1', min: 1 }}
            submitLabel="Grant"
            run={async (v) => {
              await adminApi.grantPremium(w.id, Math.max(1, Math.min(24, Number(v) || 1)));
              await refresh();
            }}
          />
          {w.plan === 'premium' && (
            <ActionDialog
              trigger={
                <Button size="xs" variant="danger">
                  End Premium now
                </Button>
              }
              title={`End Premium for ${w.name}`}
              description="Cancels the provider subscription and moves the workspace to Free immediately. No data is deleted."
              field={{ label: 'Reason', min: 3 }}
              danger
              submitLabel="End Premium"
              run={async (v) => {
                await adminApi.endPremium(w.id, v);
                await refresh();
              }}
            />
          )}
          {s?.provider === 'sandbox' && (
            <>
              <Button size="xs" variant="ghost" onClick={() => decline.mutate(!w.sandboxDeclineRenewals)} disabled={decline.isPending}>
                {w.sandboxDeclineRenewals ? 'Renewals: decline (on)' : 'Make renewals decline'}
              </Button>
              {w.plan === 'premium' && (
                <Button size="xs" variant="ghost" onClick={() => renew.mutate()} disabled={renew.isPending}>
                  Renew now
                </Button>
              )}
            </>
          )}
        </div>
      )}
      {(decline.error || renew.error) && <p className="mt-2 text-[11.5px] text-danger">{errText(decline.error ?? renew.error)}</p>}
    </Card>
  );
}

export function AdminUserPage() {
  const { userId } = useParams<{ userId: string }>();
  const nav = useNavigate();
  const qc = useQueryClient();
  const { session } = useSession();
  const { isAdmin } = useAdminRole();
  const q = useQuery({ queryKey: ['admin', 'user', userId], queryFn: () => adminApi.user(userId!), enabled: !!userId });
  const refresh = () => (qc.invalidateQueries({ queryKey: ['admin', 'user', userId] }), qc.invalidateQueries({ queryKey: ['admin', 'users'] }));
  const act = useMutation({ mutationFn: (f: () => Promise<unknown>) => f(), onSuccess: refresh });
  const u = q.data;
  if (q.error) return <p className="p-8 text-danger">{errText(q.error)}</p>;
  if (!u) return <p className="p-8 text-muted">Loading…</p>;
  const self = u.id === session?.user.id;
  const deleted = u.status === 'DELETED';
  return (
    <div>
      <AdminHeader
        title={u.name}
        description={`${u.email} · ${ACCOUNT_LABEL[u.accountType]} · joined ${fmtDate(u.createdAt)}`}
        actions={
          <Link to="/admin/users">
            <Button variant="ghost" size="sm">
              <ArrowLeft /> All users
            </Button>
          </Link>
        }
      />
      <div className="grid gap-6 px-8 py-6 xl:grid-cols-[1fr_360px]">
        <div className="space-y-6">
          <Card className="grid grid-cols-2 gap-4 p-4 text-[12.5px] lg:grid-cols-4">
            <div>
              <div className="text-faint">Status</div>
              <div className="mt-1">
                <StatusBadge s={u.status} />
              </div>
              {u.suspendedReason && <div className="mt-1 text-[11.5px] text-muted">{u.suspendedReason}</div>}
            </div>
            <div>
              <div className="text-faint">Email</div>
              <div className="mt-1">{u.emailVerified ? 'Verified' : <span className="text-warning">Unverified</span>}</div>
            </div>
            <div>
              <div className="text-faint">Sign-in</div>
              <div className="mt-1">{u.googleLinked ? 'Password + Google' : 'Password'}</div>
              <div className="text-[11.5px] text-muted">last {u.lastLoginAt ? timeAgo(u.lastLoginAt) : 'never'}</div>
            </div>
            <div>
              <div className="text-faint">Profile</div>
              <div className="mt-1 truncate">{[u.profile.jobTitle, u.profile.country].filter(Boolean).join(' · ') || '—'}</div>
            </div>
          </Card>
          <section>
            <h2 className="mb-3 text-[14px] font-semibold">Workspaces</h2>
            <div className="grid gap-3 lg:grid-cols-2">
              {u.workspaces.map((w) => (
                <WorkspaceCard key={w.id} w={w} userId={u.id} />
              ))}
              {!u.workspaces.length && <p className="text-[12.5px] text-muted">No workspaces.</p>}
            </div>
          </section>
          <section>
            <h2 className="mb-3 text-[14px] font-semibold">Activity</h2>
            <Card className="divide-y divide-border">
              {u.activity.map((a) => (
                <div key={a.id} className="flex items-center justify-between gap-3 px-4 py-2 text-[12px]">
                  <span className="truncate">
                    {a.action.replace(/[._]/g, ' ')} {a.entityType && <span className="text-faint">· {a.entityType}</span>}
                  </span>
                  <span className="shrink-0 text-[11px] text-faint">
                    {a.ip ?? ''} · {fmtDate(a.createdAt, true)}
                  </span>
                </div>
              ))}
              {!u.activity.length && <div className="p-4 text-[12px] text-muted">No activity recorded.</div>}
            </Card>
          </section>
        </div>
        <div className="space-y-3">
          <Card className="space-y-2 p-4">
            <div className="text-[12.5px] font-semibold">Account actions</div>
            {!isAdmin && <p className="text-[11.5px] text-muted">Support staff can view accounts. Changes need an admin.</p>}
            {self && <p className="text-[11.5px] text-muted">This is your account: manage it from Settings.</p>}
            {isAdmin && !self && !deleted && (
              <div className="flex flex-col gap-2">
                {!u.emailVerified && (
                  <Button size="sm" variant="secondary" onClick={() => act.mutate(() => adminApi.verify(u.id))}>
                    <BadgeCheck /> Mark email verified
                  </Button>
                )}
                {u.status === 'SUSPENDED' ? (
                  <Button size="sm" variant="secondary" onClick={() => act.mutate(() => adminApi.reactivate(u.id))}>
                    <UserCheck /> Reactivate
                  </Button>
                ) : (
                  <ActionDialog
                    trigger={
                      <Button size="sm" variant="secondary" className="w-full">
                        <Ban /> Suspend
                      </Button>
                    }
                    title={`Suspend ${u.name}`}
                    description="Signs them out everywhere and blocks sign-in. Their data stays; they are emailed the reason."
                    field={{ label: 'Reason (shown to the user)', min: 3 }}
                    danger
                    submitLabel="Suspend"
                    run={async (v) => {
                      await adminApi.suspend(u.id, v);
                      await refresh();
                    }}
                  />
                )}
                <div className="flex items-center gap-2">
                  <ShieldAlert className="size-3.5 text-muted" />
                  <Select className="flex-1" value={u.platformRole} onChange={(e) => confirm(`Change platform role to ${e.target.value}? They will be signed out.`) && act.mutate(() => adminApi.setRole(u.id, e.target.value as PlatformRole))} aria-label="Platform role">
                    <option value="USER">Customer</option>
                    <option value="SUPPORT">Support staff</option>
                    <option value="ADMIN">Admin</option>
                  </Select>
                </div>
                <ActionDialog
                  trigger={
                    <Button size="sm" variant="danger" className="w-full">
                      <Trash2 /> Delete account
                    </Button>
                  }
                  title={`Delete ${u.name}`}
                  description="Personal data is anonymised and workspaces they solely own (projects, assets) are deleted. Paid subscriptions are cancelled. This cannot be undone."
                  confirmText={u.email}
                  danger
                  submitLabel="Delete permanently"
                  run={async () => {
                    await adminApi.deleteUser(u.id, u.email);
                    await qc.invalidateQueries({ queryKey: ['admin', 'users'] });
                    nav('/admin/users');
                  }}
                />
              </div>
            )}
            {act.error && <p className="text-[11.5px] text-danger">{errText(act.error)}</p>}
          </Card>
          <Card className="p-4 text-[11.5px] text-muted">Project designs, artwork and thumbnails stay private. Staff can view reported content only from a content-report ticket.</Card>
        </div>
      </div>
    </div>
  );
}
