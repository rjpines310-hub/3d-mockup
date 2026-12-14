import type { AccountType, ArtworkAsset } from '@loomcad/shared-types';
import type { PlanId, PlanLimits } from '@loomcad/subscription-engine';

/** Response shapes of the SaaS endpoints (mirrors apps/api/src/routes). */

export interface Preferences {
  unit: 'cm' | 'in';
  defaultFit: 'mens' | 'womens' | 'unisex';
  reduceMotion: boolean;
  autosave: boolean;
}
export interface NotificationPrefs {
  billing: boolean;
  usageWarnings: boolean;
  productUpdates: boolean;
  support: boolean;
  projects: boolean;
}

export interface ProfileDto {
  name: string;
  email: string;
  accountType: AccountType;
  emailVerified: boolean;
  createdAt: string;
  lastLoginAt: string | null;
  googleLinked: boolean;
  hasPassword: boolean;
  jobTitle: string;
  phone: string;
  country: string;
  timezone: string;
  preferences: Partial<Preferences>;
  notificationPrefs: Partial<NotificationPrefs>;
}

export interface FeatureBlock {
  title: string;
  body: string;
  bullets: string[];
}
export interface FaqItem {
  q: string;
  a: string;
}
export interface Testimonial {
  quote: string;
  name: string;
  role: string;
  sample: boolean;
}
export interface PublicContent {
  'branding.name': string;
  'branding.tagline': string;
  'branding.supportEmail': string;
  'content.hero': { headline: string; description: string; primaryCta: string; secondaryCta: string };
  'content.features': FeatureBlock[];
  'content.faq': FaqItem[];
  'content.testimonials': Testimonial[];
  'content.pricing': { headline: string; subhead: string; terms: string };
  'content.support': { email: string; hours: string; responseTime: string };
  'platform.registrationOpen': boolean;
}
export interface AnnouncementDto {
  id: string;
  title: string;
  body: string;
  level: 'info' | 'success' | 'warning';
}

export interface PlanDto {
  id: PlanId;
  name: string;
  description: string;
  priceCents: number;
  currency: string;
  interval: string;
  price: string;
  features: { key: string; label: string; value: string }[];
  limits: PlanLimits;
}

export interface SubscriptionDto {
  planId: PlanId;
  effectivePlanId: PlanId;
  reason: string;
  status: 'ACTIVE' | 'PAST_DUE' | 'CANCELED' | 'EXPIRED';
  provider: string | null;
  priceCents: number;
  currency: string;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  canceledAt: string | null;
  graceUntil: string | null;
  autoRenews: boolean;
}

export interface UsageDto {
  planId: PlanId;
  planName: string;
  reason: string;
  accessUntil: string | null;
  limits: PlanLimits;
  usage: {
    activeProjects: { used: number; max: number; unlimited: boolean };
    totalProjects: number;
    storageBytes: { used: number; max: number };
    uploads: { used: number; max: number | null; unlimited: boolean };
    exports: { used: number; max: number };
    period: string;
  };
}

export interface BillingDto {
  canManage: boolean;
  subscription: SubscriptionDto;
  premium: { priceCents: number; currency: string; price: string };
  paymentMethod: string | null;
  checkoutProvider: { id: string; name: string; recurring: boolean } | null;
  usage: UsageDto;
  payments: { id: string; amount: string; amountCents: number; refundedCents: number; currency: string; status: string; failureReason: string | null; method: string | null; provider: string; createdAt: string }[];
  invoices: { id: string; number: string; amount: string; status: string; description: string; createdAt: string; hostedUrl: string | null }[];
}

export interface InvoiceDetailDto {
  id: string;
  number: string;
  status: string;
  description: string;
  amount: string;
  currency: string;
  periodStart: string | null;
  periodEnd: string | null;
  createdAt: string;
  organization: { name: string; country: string | null };
  payment: { provider: string; method: string | null; paidAt: string | null; reference: string } | null;
  hostedUrl: string | null;
}

export type AssetKind = 'LOGO' | 'ARTWORK' | 'TEXTURE' | 'PATTERN' | 'FABRIC' | 'REFERENCE' | 'MODEL';
export const ASSET_KINDS: AssetKind[] = ['LOGO', 'ARTWORK', 'TEXTURE', 'PATTERN', 'FABRIC', 'REFERENCE', 'MODEL'];
export interface LibraryAssetDto extends ArtworkAsset {
  kind: AssetKind;
  sizeBytes: number;
  folderId: string | null;
  folderName: string | null;
  projectId: string | null;
  uploadedBy: string;
  createdAt: string;
}
export interface FolderDto {
  id: string;
  name: string;
  count?: number;
}
export interface LibraryDto {
  assets: LibraryAssetDto[];
  folders: FolderDto[];
  storage: { used: number; max: number; maxUploadBytes: number };
}

export type ServerExportFormat = 'techpack-pdf' | 'pattern-svg' | 'pattern-dxf' | 'measurements-csv';
export type ClientExportFormat = 'png' | 'jpg' | 'glb' | 'gltf';
export interface ExportJobDto {
  id: string;
  projectId: string;
  projectName: string;
  format: ServerExportFormat | ClientExportFormat;
  status: 'QUEUED' | 'RUNNING' | 'SUCCEEDED' | 'FAILED' | 'CANCELLED';
  fileName: string | null;
  sizeBytes: number | null;
  error: string | null;
  attempts: number;
  requestedBy: string | null;
  createdAt: string;
  finishedAt: string | null;
  downloadUrl: string | null;
}

export interface NotificationDto {
  id: string;
  type: string;
  title: string;
  body: string;
  link: string | null;
  read: boolean;
  createdAt: string;
}

export interface TicketMessageDto {
  id: string;
  body: string;
  isStaff: boolean;
  author: string;
  createdAt: string;
}
export interface TicketDto {
  id: string;
  number: number;
  subject: string;
  category: string;
  priority: 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT';
  status: 'OPEN' | 'PENDING' | 'RESOLVED' | 'CLOSED';
  referenceType: string | null;
  referenceId: string | null;
  createdAt: string;
  updatedAt: string;
  user?: { name: string; email: string };
  messages: TicketMessageDto[];
  messageCount?: number;
  lastMessageAt?: string;
}

/** Details of a 402 `plan_limit` error (apps/api/src/services/entitlements.ts → limitError). */
export interface PlanLimitDetails {
  limit: string;
  message: string;
  current?: number;
  max?: number;
  planId: PlanId;
  title: string;
  unlock: string;
}
