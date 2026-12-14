import { z } from 'zod';
import { ORG_ROLES, SIZE_CODES } from '@loomcad/shared-types';

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Expected #RRGGBB');
const finite = z.number().finite();

export const passwordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(200)
  .refine((p) => /[A-Za-z]/.test(p) && /\d/.test(p), 'Use at least one letter and one number');

export const ACCOUNT_TYPES = ['INDIVIDUAL', 'BRAND', 'MANUFACTURER'] as const;

export const registerSchema = z
  .object({
    email: z.string().trim().toLowerCase().email().max(200),
    password: passwordSchema,
    confirmPassword: z.string().max(200).optional(),
    name: z.string().trim().min(1, 'Enter your full name').max(100),
    accountType: z.enum(ACCOUNT_TYPES).default('INDIVIDUAL'),
    companyName: z.string().trim().max(100).optional().transform((v) => v || undefined),
    /** Legacy field name. */
    organizationName: z.string().trim().max(100).optional(),
  })
  .refine((b) => b.confirmPassword === undefined || b.confirmPassword === b.password, { message: 'Passwords do not match', path: ['confirmPassword'] })
  .transform((b) => ({ ...b, companyName: b.companyName ?? (b.organizationName || undefined) }));

export const changePasswordSchema = z.object({ currentPassword: z.string().max(200).optional(), newPassword: passwordSchema });

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1).max(200),
});

export const createOrgSchema = z.object({ name: z.string().trim().min(1).max(100) });
export const updateOrgSchema = z.object({ name: z.string().trim().min(1).max(100) });

export const addMemberSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  role: z.enum(ORG_ROLES).default('DESIGNER'),
});
export const updateMemberSchema = z.object({ role: z.enum(ORG_ROLES) });

const transform = z.object({ x: finite, y: finite, width: finite.positive().max(500), height: finite.positive().max(500), rotation: finite.min(-360).max(360) });

const layerBase = {
  id: z.string().min(1).max(64),
  name: z.string().max(200),
  panelId: z.string().min(1).max(64),
  zoneId: z.string().max(64).nullable(),
  transform,
  opacity: finite.min(0).max(1),
  visible: z.boolean(),
  locked: z.boolean(),
  lockAspect: z.boolean(),
  technique: z.enum(['screen-print', 'dtg', 'dtf', 'embroidery', 'heat-transfer', 'sublimation']),
  print: z.enum(['placement', 'all-over']).optional(),
};

const modelRef = z.object({ url: z.string().max(500).regex(/^(\/api\/assets\/|idb:)/, 'Models must be uploaded before saving'), name: z.string().max(200), base: z.record(z.string().max(64), finite.min(0).max(500)).optional() });

export const designDocumentSchema = z.object({
  schemaVersion: z.literal(1),
  garmentTemplateId: z.string().min(1).max(64),
  fit: z.enum(['mens', 'womens', 'unisex']),
  cut: z.enum(['regular', 'boxy', 'oversized']).optional(),
  size: z.union([z.enum(SIZE_CODES), z.literal('custom')]),
  measurements: z.record(z.string().max(64), finite.min(0).max(500)),
  unit: z.enum(['cm', 'in']),
  fabricId: z.string().min(1).max(64),
  fabricOverrides: z.record(z.string().max(64), finite).default({}),
  colorHex: hex,
  trimColorHex: hex.optional(),
  panelColors: z.record(z.string().max(64), hex).optional(),
  insideColorHex: hex.optional(),
  insidePanelColors: z.record(z.string().max(64), hex).optional(),
  shape: z.record(z.string().max(64), finite.nullable()).optional(),
  customModel: modelRef.optional(),
  referenceModel: modelRef.optional(),
  orderQuantity: z.number().int().min(1).max(1_000_000).optional(),
  layers: z
    .array(
      z.discriminatedUnion('kind', [
        z.object({ ...layerBase, kind: z.literal('image'), assetId: z.string().min(1).max(64) }),
        z.object({ ...layerBase, kind: z.literal('text'), text: z.string().max(500), fontFamily: z.string().max(100), fontWeight: z.number().int().min(100).max(900), italic: z.boolean(), color: hex }),
      ]),
    )
    .max(200),
  assets: z
    .array(
      z.object({
        id: z.string().min(1).max(64),
        name: z.string().max(200),
        // Only server-hosted asset URLs are persisted (no data:/blob: blobs in Postgres).
        url: z.string().max(500).regex(/^\/api\/assets\//, 'Assets must be uploaded before saving'),
        mimeType: z.string().max(100),
        width: z.number().int().positive(),
        height: z.number().int().positive(),
      }),
    )
    .max(200),
});

export const createProjectSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(2000).optional(),
  garmentTemplateId: z.string().min(1).max(64).default('tshirt-classic'),
});

export const updateProjectSchema = z.object({
  /** Autosave writes: the server may also record an automatic version checkpoint. */
  autosave: z.boolean().optional(),
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().trim().max(2000).nullable().optional(),
  status: z.enum(['DRAFT', 'IN_REVIEW', 'APPROVED', 'ARCHIVED']).optional(),
  document: designDocumentSchema.optional(),
});

export const createVersionSchema = z.object({ label: z.string().trim().max(120).optional() });

export const idParam = z.string().min(1).max(64);
