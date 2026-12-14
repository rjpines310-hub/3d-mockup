import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, Building2, Check, KeyRound, Loader2, Plus, SlidersHorizontal, Trash2, User, UserPlus } from 'lucide-react';
import { ORG_ROLES, roleHasPermission, type AccountType, type OrgRole, type SessionDto } from '@loomcad/shared-types';
import { Badge, Button, Card, Input, Label, Select } from '@/components/ui';
import { Avatar, PageHeader } from '@/components/AppShell';
import { api, type NotificationPrefs, type Preferences } from '@/lib/api';
import { useSession } from '@/lib/session';
import { cn, timeAgo } from '@/lib/utils';
import { errorText } from './Auth';

const TABS = [
  ['profile', 'Profile', User],
  ['security', 'Security', KeyRound],
  ['workspace', 'Workspace & members', Building2],
  ['notifications', 'Notifications', Bell],
  ['preferences', 'Preferences', SlidersHorizontal],
  ['account', 'Delete account', Trash2],
] as const;
type Tab = (typeof TABS)[number][0];

export function SettingsPage() {
  const [params, setParams] = useSearchParams();
  const tab = (TABS.find(([t]) => t === params.get('tab'))?.[0] ?? 'profile') as Tab;
  return (
    <div>
      <PageHeader title="Settings" />
      <div className="flex gap-8 px-8 py-6">
        <nav className="w-48 shrink-0 space-y-0.5">
          {TABS.map(([id, label, Icon]) => (
            <button
              key={id}
              onClick={() => setParams({ tab: id }, { replace: true })}
              className={cn('flex h-8 w-full items-center gap-2 rounded-md px-2.5 text-left text-[12.5px] text-muted hover:bg-elevated hover:text-fg', tab === id && 'bg-elevated text-fg', id === 'account' && 'text-danger/80')}
            >
              <Icon className="size-3.5" /> {label}
            </button>
          ))}
        </nav>
        <div className="min-w-0 max-w-3xl flex-1 space-y-6">
          {tab === 'profile' && <ProfileTab />}
          {tab === 'security' && <SecurityTab />}
          {tab === 'workspace' && <WorkspaceTab />}
          {tab === 'notifications' && <NotificationsTab />}
          {tab === 'preferences' && <PreferencesTab />}
          {tab === 'account' && <DeleteTab />}
        </div>
      </div>
    </div>
  );
}

function useProfile() {
  return useQuery({ queryKey: ['profile'], queryFn: api.profile });
}

function useSaveProfile() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: api.updateProfile,
    onSuccess: (s: SessionDto) => {
      qc.setQueryData(['session'], s);
      void qc.invalidateQueries({ queryKey: ['profile'] });
    },
  });
}

function Saved({ show }: { show: boolean }) {
  return show ? (
    <span className="flex items-center gap-1 text-[12px] text-success">
      <Check className="size-3.5" /> Saved
    </span>
  ) : null;
}

function ProfileTab() {
  const p = useProfile();
  const { session } = useSession();
  const qc = useQueryClient();
  const save = useSaveProfile();
  const fileRef = useRef<HTMLInputElement>(null);
  const [f, setF] = useState({ name: '', jobTitle: '', phone: '', country: '', timezone: '', accountType: 'INDIVIDUAL' as AccountType });
  useEffect(() => {
    if (p.data) setF({ name: p.data.name, jobTitle: p.data.jobTitle, phone: p.data.phone, country: p.data.country, timezone: p.data.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone, accountType: p.data.accountType });
  }, [p.data]);
  const avatar = useMutation({ mutationFn: api.uploadAvatar, onSuccess: (s) => qc.setQueryData(['session'], s) });
  const removeAvatar = useMutation({ mutationFn: api.removeAvatar, onSuccess: (s) => qc.setQueryData(['session'], s) });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  if (!p.data) return <p className="text-muted">Loading…</p>;
  return (
    <Card className="p-5">
      <h2 className="text-[14px] font-semibold">Profile</h2>
      <div className="mt-4 flex items-center gap-4">
        <Avatar name={session?.user.name ?? '?'} url={session?.user.avatarUrl} size={56} />
        <input
          ref={fileRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) avatar.mutate(file);
            e.target.value = '';
          }}
        />
        <Button variant="secondary" size="sm" onClick={() => fileRef.current?.click()} disabled={avatar.isPending}>
          {avatar.isPending && <Loader2 className="animate-spin" />} Upload photo
        </Button>
        {session?.user.avatarUrl && (
          <Button variant="ghost" size="sm" onClick={() => removeAvatar.mutate()}>
            Remove
          </Button>
        )}
        <span className="text-[11.5px] text-faint">PNG, JPG or WebP, up to 2 MB.</span>
      </div>
      {avatar.error && <p className="mt-2 text-[12px] text-danger">{errorText(avatar.error)}</p>}
      <form className="mt-5 grid grid-cols-2 gap-4" onSubmit={(e) => (e.preventDefault(), save.mutate(f))}>
        <div className="space-y-1.5">
          <Label>Full name</Label>
          <Input required maxLength={100} value={f.name} onChange={set('name')} />
        </div>
        <div className="space-y-1.5">
          <Label>Email</Label>
          <Input value={p.data.email} disabled />
          <p className="text-[11px] text-faint">{p.data.emailVerified ? 'Verified' : 'Not verified yet'}</p>
        </div>
        <div className="space-y-1.5">
          <Label>Account type</Label>
          <Select value={f.accountType} onChange={set('accountType')}>
            <option value="INDIVIDUAL">Individual Designer</option>
            <option value="BRAND">Clothing Brand</option>
            <option value="MANUFACTURER">Manufacturer</option>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label>Job title</Label>
          <Input maxLength={100} value={f.jobTitle} onChange={set('jobTitle')} />
        </div>
        <div className="space-y-1.5">
          <Label>Phone</Label>
          <Input maxLength={40} value={f.phone} onChange={set('phone')} />
        </div>
        <div className="space-y-1.5">
          <Label>Country</Label>
          <Input maxLength={60} value={f.country} onChange={set('country')} />
        </div>
        <div className="space-y-1.5">
          <Label>Time zone</Label>
          <Input maxLength={60} value={f.timezone} onChange={set('timezone')} />
        </div>
        <div className="col-span-2 flex items-center gap-3">
          <Button type="submit" disabled={save.isPending}>
            {save.isPending && <Loader2 className="animate-spin" />} Save profile
          </Button>
          <Saved show={save.isSuccess} />
          {save.error && <span className="text-[12px] text-danger">{errorText(save.error)}</span>}
        </div>
      </form>
    </Card>
  );
}

function SecurityTab() {
  const p = useProfile();
  const qc = useQueryClient();
  const nav = useNavigate();
  const [f, setF] = useState({ currentPassword: '', password: '', confirmPassword: '' });
  const change = useMutation({ mutationFn: () => api.changePassword({ currentPassword: f.currentPassword || undefined, newPassword: f.password }), onSuccess: () => (setF({ currentPassword: '', password: '', confirmPassword: '' }), qc.invalidateQueries({ queryKey: ['session'] })) });
  const revoke = useMutation({
    mutationFn: api.revokeSessions,
    onSuccess: () => {
      qc.setQueryData(['session'], null);
      nav('/login');
    },
  });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <>
      <Card className="p-5">
        <h2 className="text-[14px] font-semibold">{p.data?.hasPassword ? 'Change password' : 'Set a password'}</h2>
        <p className="mt-1 text-[12px] text-muted">Changing your password signs out every other device.</p>
        <form className="mt-4 grid max-w-md gap-3" onSubmit={(e) => (e.preventDefault(), change.mutate())}>
          {p.data?.hasPassword && (
            <div className="space-y-1.5">
              <Label>Current password</Label>
              <Input type="password" autoComplete="current-password" required value={f.currentPassword} onChange={set('currentPassword')} />
            </div>
          )}
          <div className="space-y-1.5">
            <Label>New password</Label>
            <Input type="password" autoComplete="new-password" minLength={8} required value={f.password} onChange={set('password')} />
          </div>
          <div className="space-y-1.5">
            <Label>Confirm new password</Label>
            <Input type="password" autoComplete="new-password" required value={f.confirmPassword} onChange={set('confirmPassword')} />
          </div>
          <div className="flex items-center gap-3">
            <Button type="submit" disabled={change.isPending || f.password !== f.confirmPassword}>
              {change.isPending && <Loader2 className="animate-spin" />} Update password
            </Button>
            <Saved show={change.isSuccess} />
          </div>
          {change.error && <p className="text-[12px] text-danger">{errorText(change.error)}</p>}
        </form>
      </Card>
      <Card className="p-5">
        <h2 className="text-[14px] font-semibold">Sessions</h2>
        <p className="mt-1 text-[12px] text-muted">
          Last sign-in {p.data?.lastLoginAt ? timeAgo(p.data.lastLoginAt) : '—'}. {p.data?.googleLinked ? 'Google sign-in is linked.' : ''}
        </p>
        <Button variant="secondary" className="mt-4" onClick={() => confirm('Sign out on all devices, including this one?') && revoke.mutate()} disabled={revoke.isPending}>
          Sign out everywhere
        </Button>
      </Card>
    </>
  );
}

function WorkspaceTab() {
  const { currentOrg, session, refresh, setCurrentOrgId } = useSession();
  const qc = useQueryClient();
  const orgId = currentOrg?.organizationId;
  const canManage = !!currentOrg && roleHasPermission(currentOrg.role, 'org:manage');
  const canMembers = !!currentOrg && roleHasPermission(currentOrg.role, 'org:members');
  const members = useQuery({ queryKey: ['members', orgId], queryFn: () => api.members(orgId!), enabled: !!orgId });
  const [orgName, setOrgName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<OrgRole>('DESIGNER');
  const [newOrg, setNewOrg] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const onErr = (e: unknown) => setErr(errorText(e));
  const rename = useMutation({ mutationFn: () => api.renameOrg(orgId!, orgName), onSuccess: () => (setOrgName(''), refresh()), onError: onErr });
  const add = useMutation({ mutationFn: () => api.addMember(orgId!, email, role), onSuccess: () => (setEmail(''), setErr(null), qc.invalidateQueries({ queryKey: ['members'] })), onError: onErr });
  const change = useMutation({ mutationFn: (v: { userId: string; role: OrgRole }) => api.updateMember(orgId!, v.userId, v.role), onSuccess: () => qc.invalidateQueries({ queryKey: ['members'] }), onError: onErr });
  const remove = useMutation({ mutationFn: (userId: string) => api.removeMember(orgId!, userId), onSuccess: () => qc.invalidateQueries({ queryKey: ['members'] }), onError: onErr });
  const create = useMutation({
    mutationFn: () => api.createOrg(newOrg),
    onSuccess: async (o) => {
      setNewOrg('');
      await refresh();
      setCurrentOrgId(o.id);
    },
    onError: onErr,
  });
  return (
    <>
      {err && <div className="rounded-md border border-danger/30 bg-danger/10 px-3 py-2 text-[12.5px] text-danger">{err}</div>}
      <Card className="p-5">
        <h2 className="text-[14px] font-semibold">Workspace</h2>
        <p className="mt-1 text-[12px] text-muted">
          {currentOrg?.organizationName} · <span className="font-mono">{currentOrg?.organizationSlug}</span> · your role: <Badge tone="accent">{currentOrg?.role}</Badge>
        </p>
        {canManage && (
          <form className="mt-4 flex max-w-md gap-2" onSubmit={(e) => (e.preventDefault(), rename.mutate())}>
            <Input placeholder="New workspace name" maxLength={100} value={orgName} onChange={(e) => setOrgName(e.target.value)} />
            <Button type="submit" variant="secondary" disabled={!orgName.trim() || rename.isPending}>
              Rename
            </Button>
          </form>
        )}
      </Card>
      <Card className="p-5">
        <h2 className="text-[14px] font-semibold">Members</h2>
        <p className="mt-1 text-[12px] text-muted">Owners manage billing and the workspace; admins manage members; designers edit projects; viewers are read-only.</p>
        {canMembers && (
          <form className="mt-4 flex max-w-xl items-end gap-2" onSubmit={(e) => (e.preventDefault(), add.mutate())}>
            <div className="flex-1 space-y-1.5">
              <Label>Add a DropMesh user by email</Label>
              <Input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="teammate@brand.com" />
            </div>
            <Select className="w-32" value={role} onChange={(e) => setRole(e.target.value as OrgRole)}>
              {ORG_ROLES.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </Select>
            <Button type="submit" disabled={add.isPending}>
              {add.isPending ? <Loader2 className="animate-spin" /> : <UserPlus />} Add
            </Button>
          </form>
        )}
        <div className="mt-4 divide-y divide-border rounded-lg border border-border">
          {members.data?.map((m) => (
            <div key={m.userId} className="flex items-center gap-3 px-3 py-2.5">
              <Avatar name={m.name} />
              <div className="min-w-0 flex-1">
                <div className="text-[12.5px] font-medium">
                  {m.name} {m.userId === session?.user.id && <span className="text-faint">(you)</span>}
                </div>
                <div className="text-[11.5px] text-faint">
                  {m.email} · joined {timeAgo(m.joinedAt)}
                </div>
              </div>
              {canMembers ? (
                <Select className="w-32" value={m.role} onChange={(e) => change.mutate({ userId: m.userId, role: e.target.value as OrgRole })}>
                  {ORG_ROLES.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </Select>
              ) : (
                <Badge>{m.role}</Badge>
              )}
              {canMembers && m.userId !== session?.user.id && (
                <Button size="icon-sm" variant="ghost" className="hover:text-danger" title="Remove" onClick={() => remove.mutate(m.userId)}>
                  <Trash2 />
                </Button>
              )}
            </div>
          ))}
        </div>
      </Card>
      <Card className="p-5">
        <h2 className="text-[14px] font-semibold">Create another workspace</h2>
        <p className="mt-1 text-[12px] text-muted">Each workspace has its own projects and plan.</p>
        <form className="mt-3 flex max-w-md gap-2" onSubmit={(e) => (e.preventDefault(), create.mutate())}>
          <Input placeholder="Brand or client name" maxLength={100} value={newOrg} onChange={(e) => setNewOrg(e.target.value)} />
          <Button type="submit" variant="secondary" disabled={!newOrg.trim() || create.isPending}>
            <Plus /> Create
          </Button>
        </form>
      </Card>
    </>
  );
}

function Toggle({ checked, onChange, label, hint, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string; disabled?: boolean }) {
  return (
    <label className={cn('flex items-start justify-between gap-4 py-3', disabled && 'opacity-60')}>
      <span>
        <span className="block text-[12.5px] font-medium">{label}</span>
        {hint && <span className="block text-[11.5px] text-muted">{hint}</span>}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn('relative mt-0.5 h-5 w-9 shrink-0 rounded-full transition', checked ? 'bg-accent' : 'bg-border-strong')}
      >
        <span className={cn('absolute top-0.5 size-4 rounded-full bg-fg transition-all', checked ? 'left-[18px]' : 'left-0.5')} />
      </button>
    </label>
  );
}

function NotificationsTab() {
  const p = useProfile();
  const save = useSaveProfile();
  const n: NotificationPrefs = { billing: true, usageWarnings: true, productUpdates: false, support: true, projects: true, ...p.data?.notificationPrefs };
  const set = (k: keyof NotificationPrefs) => (v: boolean) => save.mutate({ notificationPrefs: { [k]: v } });
  return (
    <Card className="p-5">
      <h2 className="text-[14px] font-semibold">Email notifications</h2>
      <p className="mt-1 text-[12px] text-muted">In-app notifications are always shown. Security emails are always sent.</p>
      <div className="mt-2 divide-y divide-border">
        <Toggle label="Billing and receipts" hint="Payments, renewals and plan changes. Required while you have a paid plan." checked={n.billing} onChange={set('billing')} />
        <Toggle label="Usage warnings" hint="When storage or monthly limits reach 80%." checked={n.usageWarnings} onChange={set('usageWarnings')} />
        <Toggle label="Support replies" checked={n.support} onChange={set('support')} />
        <Toggle label="Project activity" hint="Exports finished, versions restored." checked={n.projects} onChange={set('projects')} />
        <Toggle label="Product updates" hint="New garments and features, about once a month." checked={n.productUpdates} onChange={set('productUpdates')} />
      </div>
      <Saved show={save.isSuccess} />
    </Card>
  );
}

function PreferencesTab() {
  const p = useProfile();
  const save = useSaveProfile();
  const pr: Preferences = { unit: 'cm', defaultFit: 'unisex', reduceMotion: false, autosave: true, ...p.data?.preferences };
  return (
    <Card className="p-5">
      <h2 className="text-[14px] font-semibold">Studio preferences</h2>
      <div className="mt-4 grid max-w-md grid-cols-2 gap-4">
        <div className="space-y-1.5">
          <Label>Units</Label>
          <Select value={pr.unit} onChange={(e) => save.mutate({ preferences: { unit: e.target.value as Preferences['unit'] } })}>
            <option value="cm">Centimetres</option>
            <option value="in">Inches</option>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label>Default fit</Label>
          <Select value={pr.defaultFit} onChange={(e) => save.mutate({ preferences: { defaultFit: e.target.value as Preferences['defaultFit'] } })}>
            <option value="unisex">Unisex</option>
            <option value="mens">Men’s</option>
            <option value="womens">Women’s</option>
          </Select>
        </div>
      </div>
      <div className="mt-3 max-w-md divide-y divide-border">
        <Toggle label="Autosave" hint="Save project changes automatically while you work." checked={pr.autosave} onChange={(v) => save.mutate({ preferences: { autosave: v } })} />
        <Toggle label="Reduce motion" hint="Turn off cloth motion and interface animations." checked={pr.reduceMotion} onChange={(v) => save.mutate({ preferences: { reduceMotion: v } })} />
      </div>
      <Saved show={save.isSuccess} />
    </Card>
  );
}

function DeleteTab() {
  const p = useProfile();
  const qc = useQueryClient();
  const nav = useNavigate();
  const [password, setPassword] = useState('');
  const [confirmText, setConfirmText] = useState('');
  const del = useMutation({
    mutationFn: () => api.deleteAccount({ password: password || undefined, confirm: 'DELETE' }),
    onSuccess: () => {
      qc.clear();
      nav('/', { replace: true });
    },
  });
  return (
    <Card className="border-danger/30 p-5">
      <h2 className="text-[14px] font-semibold text-danger">Delete account</h2>
      <p className="mt-1 text-[12.5px] text-muted">
        Your personal data is removed and you are signed out. Workspaces you own alone are deleted with their projects and assets. Active Premium subscriptions are cancelled. This cannot be undone.
      </p>
      <form className="mt-4 grid max-w-sm gap-3" onSubmit={(e) => (e.preventDefault(), del.mutate())}>
        {p.data?.hasPassword && (
          <div className="space-y-1.5">
            <Label>Password</Label>
            <Input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
          </div>
        )}
        <div className="space-y-1.5">
          <Label>Type DELETE to confirm</Label>
          <Input value={confirmText} onChange={(e) => setConfirmText(e.target.value)} />
        </div>
        {del.error && <p className="text-[12px] text-danger">{errorText(del.error)}</p>}
        <Button type="submit" variant="danger" disabled={confirmText !== 'DELETE' || del.isPending}>
          {del.isPending && <Loader2 className="animate-spin" />} Delete my account
        </Button>
      </form>
    </Card>
  );
}
