/** Platform admin API (/api/admin). Shapes mirror apps/api/src/routes/admin.ts. */
import { qs, request } from './api';
import type { PlanDto, TicketDto } from './types';

export type PlatformRole = 'USER' | 'SUPPORT' | 'ADMIN';
export type AccountType = 'INDIVIDUAL' | 'BRAND' | 'MANUFACTURER';

export interface AdminOverview {
  range: { from: string; to: string };
  totals: {
    users: number;
    activeUsers: number;
    newUsers: number;
    workspaces: number;
    premium: number;
    free: number;
    projects: number;
    mrrCents: number;
    arrCents: number;
    mrr: string;
    arr: string;
    otherCurrencyMrr: string[];
    failedPayments: number;
    cancellations: number;
    storageBytes: number;
  };
  series: { day: string; registrations: number; projects: number; revenueCents: number; failed: number }[];
  recent: { id: string; action: string; user: string | null; entityType: string | null; createdAt: string }[];
}

export interface AdminUserRow {
  id: string;
  name: string;
  email: string;
  accountType: AccountType;
  platformRole: PlatformRole;
  status: 'ACTIVE' | 'SUSPENDED' | 'DELETED';
  emailVerified: boolean;
  plan: 'free' | 'premium';
  projects: number;
  workspaces: number;
  createdAt: string;
  lastLoginAt: string | null;
}

export interface AdminWorkspace {
  id: string;
  name: string;
  role: string;
  plan: 'free' | 'premium';
  subscription: { status: string; provider: string | null; currentPeriodEnd: string | null; cancelAtPeriodEnd: boolean; graceUntil: string | null } | null;
  projects: number;
  assets: number;
  storageBytes: number;
  sandboxDeclineRenewals: boolean;
}

export interface AdminUserDetail extends Omit<AdminUserRow, 'plan' | 'projects' | 'workspaces'> {
  suspendedReason: string | null;
  googleLinked: boolean;
  profile: { jobTitle: string | null; country: string | null };
  workspaces: AdminWorkspace[];
  activity: { id: string; action: string; entityType: string | null; createdAt: string; ip: string | null }[];
}

export interface AdminSubscription {
  id: string;
  organizationId: string;
  workspace: string;
  owner: { email: string; name: string } | null;
  planId: 'free' | 'premium';
  effectivePlan: 'free' | 'premium';
  status: 'ACTIVE' | 'PAST_DUE' | 'CANCELED' | 'EXPIRED';
  provider: string | null;
  price: string;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  graceUntil: string | null;
  updatedAt: string;
}

export interface SubEvent {
  id: string;
  type: string;
  workspace?: string;
  fromStatus: string | null;
  toStatus: string | null;
  data: unknown;
  createdAt: string;
}

export type AdminPlan = PlanDto & { subscribers: number; active?: boolean };

export interface AdminPayment {
  id: string;
  workspace: string;
  organizationId: string;
  provider: string;
  reference: string;
  amount: string;
  amountCents: number;
  refundedCents: number;
  currency: string;
  status: 'PENDING' | 'SUCCEEDED' | 'FAILED' | 'REFUNDED' | 'PARTIALLY_REFUNDED';
  failureReason: string | null;
  invoice: string | null;
  createdAt: string;
}

export interface AdminWebhook {
  id: string;
  provider: string;
  eventId: string;
  type: string;
  processed: boolean;
  error: string | null;
  receivedAt: string;
}

export interface AdminProjects {
  total: number;
  trashed: number;
  versions: number;
  byTemplate: { templateId: string; count: number }[];
  byStatus: { status: string; count: number }[];
  recent: { id: string; workspace: string; templateId: string; status: string; versions: number; exports: number; createdAt: string; updatedAt: string }[];
}

export interface AdminStorage {
  assets: { bytes: number; count: number };
  exports: { bytes: number; count: number };
  byWorkspace: { organizationId: string; workspace: string; bytes: number; count: number }[];
  byType: { mimeType: string; bytes: number; count: number }[];
  sizeBuckets: { bucket: string; count: number }[];
  largest: { id: string; workspace: string; mimeType: string; sizeBytes: number; createdAt: string }[];
}

export interface AdminJob {
  id: string;
  workspace: string;
  format: string;
  status: 'QUEUED' | 'RUNNING' | 'SUCCEEDED' | 'FAILED' | 'CANCELLED';
  error: string | null;
  attempts: number;
  sizeBytes: number | null;
  createdAt: string;
  finishedAt: string | null;
}

export type AdminTicket = TicketDto;

export interface ContactMessage {
  id: string;
  name: string;
  email: string;
  company: string | null;
  topic: string;
  message: string;
  handled: boolean;
  createdAt: string;
}

export interface AdminSettings {
  values: Record<string, unknown>;
  system: { providers: { id: string; name: string; configured: boolean; recurring: boolean }[]; mail: string; storage: string; jobs: string; sandbox: boolean; appUrl: string };
}

export interface Announcement {
  id: string;
  title: string;
  body: string;
  level: 'info' | 'success' | 'warning';
  active: boolean;
  startsAt: string;
  endsAt: string | null;
  createdAt: string;
}

export interface OutboxEmail {
  id: string;
  to: string;
  subject: string;
  template: string | null;
  status: string;
  error: string | null;
  createdAt: string;
  text: string;
}

export interface AuditRow {
  id: string;
  action: string;
  entityType: string | null;
  entityId: string | null;
  user: { name: string; email: string } | null;
  workspace: string | null;
  metadata: unknown;
  ip: string | null;
  createdAt: string;
}

type Q = Record<string, string | number | boolean | undefined>;
const ok = { ok: true } as const;

export const adminApi = {
  overview: (q: { from?: string; to?: string }) => request<AdminOverview>('GET', `/admin/overview${qs(q)}`),

  users: (q: Q) => request<{ total: number; page: number; pageSize: number; users: AdminUserRow[] }>('GET', `/admin/users${qs(q)}`),
  user: (id: string) => request<AdminUserDetail>('GET', `/admin/users/${id}`),
  suspend: (id: string, reason: string) => request<typeof ok>('POST', `/admin/users/${id}/suspend`, { reason }),
  reactivate: (id: string) => request<typeof ok>('POST', `/admin/users/${id}/reactivate`, {}),
  verify: (id: string) => request<typeof ok>('POST', `/admin/users/${id}/verify`, {}),
  setRole: (id: string, platformRole: PlatformRole) => request<typeof ok>('POST', `/admin/users/${id}/role`, { platformRole }),
  deleteUser: (id: string, confirm: string) => request<void>('DELETE', `/admin/users/${id}`, { confirm }),

  subscriptions: (q: Q) => request<{ total: number; subscriptions: AdminSubscription[] }>('GET', `/admin/subscriptions${qs(q)}`),
  subscriptionEvents: (id: string) => request<SubEvent[]>('GET', `/admin/subscriptions/${id}/events`),
  allSubscriptionEvents: (type?: string) => request<SubEvent[]>('GET', `/admin/subscription-events${qs({ type })}`),
  grantPremium: (orgId: string, months: number, note?: string) => request<{ ok: true; currentPeriodEnd: string }>('POST', `/admin/organizations/${orgId}/grant-premium`, { months, note }),
  endPremium: (orgId: string, reason: string) => request<typeof ok>('POST', `/admin/organizations/${orgId}/end-premium`, { reason }),
  sandboxDecline: (orgId: string, decline: boolean) => request<typeof ok>('POST', `/admin/organizations/${orgId}/sandbox-decline`, { decline }),
  sandboxRenewNow: (orgId: string) => request<typeof ok>('POST', `/admin/organizations/${orgId}/sandbox-renew-now`, {}),

  plans: () => request<AdminPlan[]>('GET', '/admin/plans'),
  updatePlan: (id: string, b: { name?: string; description?: string; priceCents?: number; active?: boolean; limits?: Record<string, unknown>; features?: { key: string; label: string; value: string }[] }) =>
    request<AdminPlan>('PATCH', `/admin/plans/${id}`, b),

  payments: (q: Q) => request<{ total: number; summary: { currency: string; status: string; count: number; amount: string; refunded: string }[]; payments: AdminPayment[] }>('GET', `/admin/payments${qs(q)}`),
  refund: (id: string, b: { amountCents?: number; reason: string; endAccess: boolean }) => request<{ ok: true; requestedCents: number }>('POST', `/admin/payments/${id}/refund`, b),
  webhooks: (failed?: boolean) => request<AdminWebhook[]>('GET', `/admin/webhooks${qs({ failed: failed ? 'true' : undefined })}`),
  reprocessWebhooks: () => request<Record<string, number>>('POST', '/admin/webhooks/reprocess', {}),

  projects: () => request<AdminProjects>('GET', '/admin/projects'),
  storage: () => request<AdminStorage>('GET', '/admin/storage'),
  jobs: (status?: string) => request<{ counts: Record<string, number>; jobs: AdminJob[] }>('GET', `/admin/jobs${qs({ status })}`),
  retryJob: (id: string) => request<typeof ok>('POST', `/admin/jobs/${id}/retry`, {}),

  tickets: (q: Q) => request<{ counts: Record<string, number>; tickets: AdminTicket[] }>('GET', `/admin/tickets${qs(q)}`),
  ticket: (id: string) => request<AdminTicket>('GET', `/admin/tickets/${id}`),
  replyTicket: (id: string, body: string, status?: string) => request<AdminTicket>('POST', `/admin/tickets/${id}/reply`, { body, status }),
  updateTicket: (id: string, b: { status?: string; priority?: string }) => request<AdminTicket>('PATCH', `/admin/tickets/${id}`, b),
  reportedContentUrl: (id: string) => `/api/admin/tickets/${id}/reported-content`,
  contactMessages: () => request<ContactMessage[]>('GET', '/admin/contact-messages'),
  markContact: (id: string, handled: boolean) => request<typeof ok>('PATCH', `/admin/contact-messages/${id}`, { handled }),

  settings: () => request<AdminSettings>('GET', '/admin/settings'),
  setSetting: (key: string, value: unknown) => request<{ key: string; value: unknown }>('PUT', `/admin/settings/${encodeURIComponent(key)}`, { value }),
  announcements: () => request<Announcement[]>('GET', '/admin/announcements'),
  createAnnouncement: (b: Partial<Announcement>) => request<Announcement>('POST', '/admin/announcements', b),
  updateAnnouncement: (id: string, b: Partial<Announcement>) => request<Announcement>('PATCH', `/admin/announcements/${id}`, b),
  deleteAnnouncement: (id: string) => request<void>('DELETE', `/admin/announcements/${id}`),
  emails: () => request<OutboxEmail[]>('GET', '/admin/emails'),

  audit: (q: Q) => request<{ total: number; logs: AuditRow[] }>('GET', `/admin/audit${qs(q)}`),
};
