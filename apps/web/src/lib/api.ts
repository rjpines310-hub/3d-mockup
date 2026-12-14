import type {
  AccountType,
  ArtworkAsset,
  DesignDocument,
  OrgMemberDto,
  OrgRole,
  ProjectDetailDto,
  ProjectStatus,
  ProjectSummaryDto,
  ProjectVersionDto,
  SessionDto,
} from '@loomcad/shared-types';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

/** Thrown when the API server cannot be reached at all. */
export class ApiOfflineError extends Error {}

export async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      credentials: 'same-origin',
      headers: body instanceof FormData || body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body instanceof FormData ? body : body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiOfflineError('The DropMesh API is not reachable');
  }
  if (res.status === 502 || res.status === 504) throw new ApiOfflineError('The DropMesh API is not reachable');
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const e = data?.error;
    throw new ApiError(res.status, e?.message ?? `Request failed (${res.status})`, e?.code ?? 'error', e?.details);
  }
  return data as T;
}

export interface OrgSummary {
  id: string;
  name: string;
  slug: string;
  role: OrgRole;
  projectCount: number;
  memberCount: number;
}

export interface AuditEntry {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  user: string | null;
  createdAt: string;
}

import type * as T from './types';
export type * from './types';

export const qs = (o: Record<string, unknown>) => {
  const q = new URLSearchParams(Object.entries(o).filter(([, v]) => v !== undefined && v !== '' && v !== null).map(([k, v]) => [k, String(v)])).toString();
  return q ? `?${q}` : '';
};

export const api = {
  health: () => request<{ status: string; db: string }>('GET', '/health'),
  me: () => request<SessionDto>('GET', '/auth/me'),
  session: () => request<SessionDto | null>('GET', '/auth/session'),
  login: (email: string, password: string) => request<SessionDto>('POST', '/auth/login', { email, password }),
  register: (b: { email: string; password: string; confirmPassword: string; name: string; accountType: AccountType; companyName?: string }) => request<SessionDto>('POST', '/auth/register', b),
  logout: () => request<void>('POST', '/auth/logout'),

  orgs: () => request<OrgSummary[]>('GET', '/organizations'),
  createOrg: (name: string) => request<OrgSummary>('POST', '/organizations', { name }),
  renameOrg: (id: string, name: string) => request<OrgSummary>('PATCH', `/organizations/${id}`, { name }),
  members: (orgId: string) => request<OrgMemberDto[]>('GET', `/organizations/${orgId}/members`),
  addMember: (orgId: string, email: string, role: OrgRole) => request<OrgMemberDto>('POST', `/organizations/${orgId}/members`, { email, role }),
  updateMember: (orgId: string, userId: string, role: OrgRole) => request<void>('PATCH', `/organizations/${orgId}/members/${userId}`, { role }),
  removeMember: (orgId: string, userId: string) => request<void>('DELETE', `/organizations/${orgId}/members/${userId}`),
  audit: (orgId: string) => request<AuditEntry[]>('GET', `/organizations/${orgId}/audit`),

  projects: (orgId: string, params: { status?: string; search?: string; category?: string; template?: string; sort?: string } = {}) => {
    const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v) as [string, string][]).toString();
    return request<ProjectSummaryDto[]>('GET', `/organizations/${orgId}/projects${q ? `?${q}` : ''}`);
  },
  createProject: (orgId: string, b: { name: string; description?: string; garmentTemplateId?: string }) => request<ProjectSummaryDto>('POST', `/organizations/${orgId}/projects`, b),
  project: (id: string) => request<ProjectDetailDto>('GET', `/projects/${id}`),
  updateProject: (id: string, b: { name?: string; description?: string | null; status?: ProjectStatus; document?: DesignDocument; autosave?: boolean }) => request<ProjectSummaryDto>('PATCH', `/projects/${id}`, b),
  /** Moves the project to Trash (restorable for the retention period). */
  deleteProject: (id: string) => request<void>('DELETE', `/projects/${id}`),
  purgeProject: (id: string) => request<void>('DELETE', `/projects/${id}?permanent=true`),
  restoreProject: (id: string) => request<ProjectSummaryDto>('POST', `/projects/${id}/restore`),
  duplicateProject: (id: string, name?: string) => request<ProjectSummaryDto>('POST', `/projects/${id}/duplicate`, { name }),
  versions: (id: string) => request<ProjectVersionDto[]>('GET', `/projects/${id}/versions`),
  createVersion: (id: string, label?: string) => request<ProjectVersionDto>('POST', `/projects/${id}/versions`, { label }),
  restoreVersion: (id: string, versionId: string) => request<void>('POST', `/projects/${id}/versions/${versionId}/restore`),
  uploadThumbnail: (id: string, blob: Blob) => {
    const fd = new FormData();
    fd.append('file', blob, 'thumbnail.png');
    return request<void>('PUT', `/projects/${id}/thumbnail`, fd);
  },
  uploadAsset: (projectId: string, file: Blob, meta: { name: string; width: number; height: number }, renditions: { s?: Blob; m?: Blob } = {}) => {
    const fd = new FormData();
    fd.append('width', String(meta.width));
    fd.append('height', String(meta.height));
    fd.append('name', meta.name);
    fd.append('file', file, meta.name);
    if (renditions.s) fd.append('thumb_s', renditions.s, 'thumb_s.webp');
    if (renditions.m) fd.append('thumb_m', renditions.m, 'thumb_m.webp');
    return request<ArtworkAsset>('POST', `/projects/${projectId}/assets`, fd);
  },

  // ── auth & account ──
  authConfig: () => request<{ googleEnabled: boolean; registrationOpen: boolean }>('GET', '/auth/config'),
  verifyEmail: (token: string) => request<unknown>('POST', '/auth/verify-email', { token }),
  resendVerification: () => request<{ ok: true }>('POST', '/auth/resend-verification'),
  forgotPassword: (email: string) => request<{ ok: true }>('POST', '/auth/forgot-password', { email }),
  resetPassword: (token: string, password: string, confirmPassword: string) => request<unknown>('POST', '/auth/reset-password', { token, password, confirmPassword }),
  changePassword: (b: { currentPassword?: string; newPassword: string }) => request<unknown>('POST', '/auth/change-password', b),
  revokeSessions: () => request<unknown>('POST', '/auth/sessions/revoke'),
  profile: () => request<T.ProfileDto>('GET', '/account/profile'),
  updateProfile: (b: Partial<Pick<T.ProfileDto, 'name' | 'accountType' | 'jobTitle' | 'phone' | 'country' | 'timezone'>> & { preferences?: Partial<T.Preferences>; notificationPrefs?: Partial<T.NotificationPrefs> }) =>
    request<SessionDto>('PATCH', '/account/profile', b),
  uploadAvatar: (file: Blob) => {
    const fd = new FormData();
    fd.append('file', file, 'avatar');
    return request<SessionDto>('PUT', '/account/avatar', fd);
  },
  removeAvatar: () => request<SessionDto>('DELETE', '/account/avatar'),
  onboarding: (b: { accountType: AccountType; companyName?: string; website?: string; country?: string; complete?: boolean }) => request<SessionDto>('POST', '/account/onboarding', b),
  deleteAccount: (b: { password?: string; confirm: 'DELETE' }) => request<void>('POST', '/account/delete', b),

  // ── public site ──
  content: () => request<T.PublicContent>('GET', '/public/content'),
  announcements: () => request<T.AnnouncementDto[]>('GET', '/public/announcements'),
  contact: (b: { name: string; email: string; company?: string; topic: string; message: string; website?: string }) => request<{ ok: true }>('POST', '/public/contact', b),

  // ── billing ──
  plans: () => request<T.PlanDto[]>('GET', '/billing/plans'),
  billing: (orgId: string) => request<T.BillingDto>('GET', `/billing/organizations/${orgId}`),
  invoice: (id: string) => request<T.InvoiceDetailDto>('GET', `/billing/invoices/${id}`),
  checkout: (organizationId: string) => request<{ url: string; checkoutSessionId: string }>('POST', '/billing/checkout', { organizationId }),
  checkoutStatus: (id: string) => request<{ status: string }>('GET', `/billing/checkout/${id}`),
  cancelSubscription: (organizationId: string, reason?: string) => request<T.SubscriptionDto>('POST', '/billing/cancel', { organizationId, reason }),
  resumeSubscription: (organizationId: string) => request<T.SubscriptionDto>('POST', '/billing/resume', { organizationId }),

  // ── asset library ──
  library: (orgId: string, p: { search?: string; kind?: string; folderId?: string; images?: boolean } = {}) => request<T.LibraryDto>('GET', `/organizations/${orgId}/assets${qs(p)}`),
  uploadLibraryAsset: (orgId: string, file: Blob, meta: { name: string; width?: number; height?: number; folderId?: string | null; kind?: string }, renditions: { s?: Blob; m?: Blob } = {}) => {
    const fd = new FormData();
    fd.append('name', meta.name);
    if (meta.width) fd.append('width', String(meta.width));
    if (meta.height) fd.append('height', String(meta.height));
    if (meta.folderId) fd.append('folderId', meta.folderId);
    if (meta.kind) fd.append('kind', meta.kind);
    fd.append('file', file, meta.name);
    if (renditions.s) fd.append('thumb_s', renditions.s, 'thumb_s.webp');
    if (renditions.m) fd.append('thumb_m', renditions.m, 'thumb_m.webp');
    return request<T.LibraryAssetDto>('POST', `/organizations/${orgId}/assets`, fd);
  },
  updateAsset: (id: string, b: { name?: string; folderId?: string | null; kind?: string }) => request<T.LibraryAssetDto>('PATCH', `/assets/${id}`, b),
  deleteAsset: (id: string) => request<void>('DELETE', `/assets/${id}`),
  createFolder: (orgId: string, name: string) => request<T.FolderDto>('POST', `/organizations/${orgId}/asset-folders`, { name }),
  renameFolder: (id: string, name: string) => request<T.FolderDto>('PATCH', `/asset-folders/${id}`, { name }),
  deleteFolder: (id: string) => request<void>('DELETE', `/asset-folders/${id}`),

  // ── exports ──
  exports: (orgId: string, p: { projectId?: string; status?: string } = {}) => request<T.ExportJobDto[]>('GET', `/organizations/${orgId}/exports${qs(p)}`),
  queueExport: (projectId: string, format: T.ServerExportFormat, views: { front?: Blob; back?: Blob; side?: Blob } = {}) => {
    const fd = new FormData();
    fd.append('format', format);
    for (const [k, b] of Object.entries(views)) if (b) fd.append(k, b, `${k}.png`);
    return request<T.ExportJobDto>('POST', `/projects/${projectId}/exports`, fd);
  },
  recordRender: (projectId: string, format: T.ClientExportFormat, file: Blob) => {
    const fd = new FormData();
    fd.append('format', format);
    fd.append('file', file, `render.${format}`);
    return request<T.ExportJobDto>('POST', `/projects/${projectId}/exports/render`, fd);
  },
  exportJob: (id: string) => request<T.ExportJobDto>('GET', `/exports/${id}`),
  retryExport: (id: string) => request<T.ExportJobDto>('POST', `/exports/${id}/retry`),
  deleteExport: (id: string) => request<void>('DELETE', `/exports/${id}`),

  // ── notifications & support ──
  notifications: () => request<{ unread: number; items: T.NotificationDto[] }>('GET', '/notifications'),
  readNotifications: (ids?: string[]) => request<{ ok: true }>('POST', '/notifications/read', { ids }),
  deleteNotification: (id: string) => request<void>('DELETE', `/notifications/${id}`),
  tickets: () => request<T.TicketDto[]>('GET', '/support/tickets'),
  ticket: (id: string) => request<T.TicketDto>('GET', `/support/tickets/${id}`),
  createTicket: (b: { subject: string; category: string; priority?: string; message: string; organizationId?: string; referenceType?: 'project' | 'asset'; referenceId?: string }) =>
    request<T.TicketDto>('POST', '/support/tickets', b),
  replyTicket: (id: string, body: string) => request<T.TicketDto>('POST', `/support/tickets/${id}/messages`, { body }),
  closeTicket: (id: string) => request<T.TicketDto>('POST', `/support/tickets/${id}/close`),
};
