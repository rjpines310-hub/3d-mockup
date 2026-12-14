import { Router, type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { randomUUID } from 'node:crypto';
import { prisma, type Prisma, type AssetKind } from '@loomcad/database';
import type { ArtworkAsset } from '@loomcad/shared-types';
import { z } from 'zod';
import { HttpError, notFound, parse } from '../lib/http';
import { idParam } from '../lib/schemas';
import { assertOrgPermission, requireAuth } from '../middleware/auth';
import { rateLimit } from '../middleware/security';
import { storage } from '../lib/storage';
import { EXT, sniff, svgIsSafe } from '../lib/files';
import { config } from '../config';
import { audit } from '../lib/audit';
import { assertCanUpload, recordUsage, storageUsed, getEntitlements } from '../services/entitlements';
import { getSetting } from '../services/settings';
import { notifyOrgManagers } from '../services/notify';
import { formatBytes } from '@loomcad/subscription-engine';

export const assetRouter = Router();
assetRouter.use(requireAuth);

const ASSET_KINDS = ['LOGO', 'ARTWORK', 'TEXTURE', 'PATTERN', 'FABRIC', 'REFERENCE', 'MODEL'] as const;
const multipart = multer({ storage: multer.memoryStorage(), limits: { fileSize: config.maxUploadBytes, files: 3 } });
/** The original plus optional browser-made WebP renditions (thumb_s ≈ 160 px, thumb_m ≈ 640 px). */
const uploadFields = multipart.fields([{ name: 'file', maxCount: 1 }, { name: 'thumb_s', maxCount: 1 }, { name: 'thumb_m', maxCount: 1 }]);
const pickFile = (req: Request, _res: Response, next: NextFunction) => {
  req.file = (req.files as Record<string, Express.Multer.File[]> | undefined)?.file?.[0];
  next();
};
const RENDITION_SIZES = ['s', 'm'] as const;
const renditionKey = (key: string, size: 's' | 'm') => `${key}.${size}.webp`;
const uploadLimit = rateLimit({ name: 'upload', windowMs: 60_000, max: 60, key: (req) => req.userId ?? req.ip ?? '' });

const metaSchema = z.object({
  width: z.coerce.number().int().min(1).max(20000).default(1),
  height: z.coerce.number().int().min(1).max(20000).default(1),
  name: z.string().trim().max(200).optional(),
  kind: z.enum(ASSET_KINDS).optional(),
  folderId: z.string().max(64).optional(),
});

type AssetRow = Prisma.ArtworkAssetGetPayload<{ include: { folder: true; uploadedBy: { select: { name: true } } } }>;

const toDto = (a: { id: string; name: string; mimeType: string; width: number; height: number }): ArtworkAsset => ({ id: a.id, name: a.name, url: `/api/assets/${a.id}/file`, mimeType: a.mimeType, width: a.width, height: a.height });
const toLibraryDto = (a: AssetRow) => ({
  ...toDto(a),
  kind: a.kind,
  sizeBytes: a.sizeBytes,
  folderId: a.folderId,
  folderName: a.folder?.name ?? null,
  projectId: a.projectId,
  uploadedBy: a.uploadedBy.name,
  createdAt: a.createdAt.toISOString(),
});

/** Validate, store and record one upload for an organisation. Shared by project and library uploads. */
async function storeUpload(req: Request, organizationId: string, projectId: string | null) {
  const file = req.file;
  if (!file) throw new HttpError(400, 'Missing file field "file"', 'bad_file');
  const allowed = await getSetting('uploads.allowedTypes');
  const maxBytes = await getSetting('uploads.maxBytes');
  if (file.size > maxBytes) throw new HttpError(413, `Files can be up to ${formatBytes(maxBytes)}`, 'too_large');
  const mime = sniff(file.buffer);
  if (!mime || !allowed.includes(mime)) throw new HttpError(415, 'Only PNG, JPG, WebP and SVG images (or GLB 3D models) are supported', 'unsupported_type');
  if (mime === 'image/svg+xml' && !svgIsSafe(file.buffer)) throw new HttpError(415, 'SVG files with scripts or embedded content are not allowed', 'unsafe_svg');
  const ent = await assertCanUpload(organizationId, file.size);
  const meta = parse(metaSchema, req.body);
  if (meta.folderId && !(await prisma.assetFolder.findFirst({ where: { id: meta.folderId, organizationId } }))) throw notFound('Folder');
  const key = `orgs/${organizationId}/assets/${randomUUID()}.${EXT[mime]}`;
  await storage.put(key, file.buffer, mime);
  // Renditions are optional and only kept when they really are smaller WebP images.
  const parts = (req.files ?? {}) as Record<string, Express.Multer.File[]>;
  for (const size of RENDITION_SIZES) {
    const r = parts[`thumb_${size}`]?.[0];
    if (r && sniff(r.buffer) === 'image/webp' && r.size < file.size && r.size < 2 * 1024 * 1024) await storage.put(renditionKey(key, size), r.buffer, 'image/webp');
  }
  const kind: AssetKind = meta.kind ?? (mime === 'model/gltf-binary' ? 'MODEL' : 'ARTWORK');
  const a = await prisma.artworkAsset.create({
    data: { organizationId, projectId, folderId: meta.folderId ?? null, uploadedById: req.userId!, kind, name: (meta.name || file.originalname || 'Upload').slice(0, 200), mimeType: mime, sizeBytes: file.size, width: meta.width, height: meta.height, storageKey: key },
    include: { folder: true, uploadedBy: { select: { name: true } } },
  });
  await recordUsage(organizationId, 'uploads');
  await audit(req, 'asset.upload', 'ArtworkAsset', a.id, organizationId, { name: a.name, bytes: a.sizeBytes });
  // Usage warning at 80 % storage (once per crossing).
  const used = await storageUsed(organizationId);
  if (used >= ent.limits.storageBytes * 0.8 && used - file.size < ent.limits.storageBytes * 0.8) {
    await notifyOrgManagers(organizationId, { type: 'usage', title: 'Storage is 80% full', body: `${formatBytes(used)} of ${formatBytes(ent.limits.storageBytes)} used.`, link: '/app/assets' }, {
      template: 'usage-warning',
      content: { subject: 'Your DropMesh storage is almost full', title: 'Storage is 80% full', paragraphs: [`Your workspace uses ${formatBytes(used)} of ${formatBytes(ent.limits.storageBytes)}.`, 'Delete unused assets or upgrade to Premium for more space.'] },
    });
  }
  return a;
}

// ── project uploads (studio) ──
assetRouter.post('/projects/:id/assets', uploadLimit, uploadFields, pickFile, async (req, res) => {
  const projectId = parse(idParam, req.params.id);
  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project || project.deletedAt) throw notFound('Project');
  await assertOrgPermission(req.userId!, project.organizationId, 'project:write');
  const a = await storeUpload(req, project.organizationId, projectId);
  res.status(201).json(toDto(a));
});

assetRouter.get('/projects/:id/assets', async (req, res) => {
  const projectId = parse(idParam, req.params.id);
  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project) throw notFound('Project');
  await assertOrgPermission(req.userId!, project.organizationId, 'project:read');
  const as = await prisma.artworkAsset.findMany({ where: { projectId, deletedAt: null }, orderBy: { createdAt: 'asc' } });
  res.json(as.map(toDto));
});

// ── organisation asset library ──
assetRouter.get('/organizations/:orgId/assets', async (req, res) => {
  const orgId = parse(idParam, req.params.orgId);
  await assertOrgPermission(req.userId!, orgId, 'project:read');
  const q = parse(z.object({ search: z.string().max(100).optional(), kind: z.enum(ASSET_KINDS).optional(), folderId: z.string().max(64).optional(), images: z.enum(['true', 'false']).optional() }), req.query);
  const where: Prisma.ArtworkAssetWhereInput = { organizationId: orgId, deletedAt: null };
  if (q.search) where.name = { contains: q.search, mode: 'insensitive' };
  if (q.kind) where.kind = q.kind;
  if (q.folderId) where.folderId = q.folderId === 'none' ? null : q.folderId;
  if (q.images === 'true') where.mimeType = { startsWith: 'image/' };
  const [assets, folders, used, ent] = await Promise.all([
    prisma.artworkAsset.findMany({ where, include: { folder: true, uploadedBy: { select: { name: true } } }, orderBy: { createdAt: 'desc' }, take: 500 }),
    prisma.assetFolder.findMany({ where: { organizationId: orgId }, include: { _count: { select: { assets: { where: { deletedAt: null } } } } }, orderBy: { name: 'asc' } }),
    storageUsed(orgId),
    getEntitlements(orgId),
  ]);
  res.json({
    assets: assets.map(toLibraryDto),
    folders: folders.map((f) => ({ id: f.id, name: f.name, count: f._count.assets })),
    storage: { used, max: ent.limits.storageBytes, maxUploadBytes: ent.limits.maxUploadBytes },
  });
});

assetRouter.post('/organizations/:orgId/assets', uploadLimit, uploadFields, pickFile, async (req, res) => {
  const orgId = parse(idParam, req.params.orgId);
  await assertOrgPermission(req.userId!, orgId, 'project:write');
  const a = await storeUpload(req, orgId, null);
  res.status(201).json(toLibraryDto(a));
});

async function loadAsset(id: string, userId: string, perm: 'project:read' | 'project:write') {
  const a = await prisma.artworkAsset.findUnique({ where: { id } });
  if (!a || a.deletedAt) throw notFound('Asset');
  await assertOrgPermission(userId, a.organizationId, perm);
  return a;
}

assetRouter.patch('/assets/:id', async (req, res) => {
  const a = await loadAsset(parse(idParam, req.params.id), req.userId!, 'project:write');
  const b = parse(z.object({ name: z.string().trim().min(1).max(200).optional(), kind: z.enum(ASSET_KINDS).optional(), folderId: z.string().max(64).nullable().optional() }), req.body);
  if (b.folderId && !(await prisma.assetFolder.findFirst({ where: { id: b.folderId, organizationId: a.organizationId } }))) throw notFound('Folder');
  const u = await prisma.artworkAsset.update({ where: { id: a.id }, data: { name: b.name, kind: b.kind, folderId: b.folderId }, include: { folder: true, uploadedBy: { select: { name: true } } } });
  await audit(req, 'asset.update', 'ArtworkAsset', a.id, a.organizationId, { fields: Object.keys(b) });
  res.json(toLibraryDto(u));
});

/** Deleting frees storage immediately. Designs that still reference the asset show it as missing. */
assetRouter.delete('/assets/:id', async (req, res) => {
  const a = await loadAsset(parse(idParam, req.params.id), req.userId!, 'project:write');
  await storage.delete(a.storageKey);
  for (const size of RENDITION_SIZES) await storage.delete(renditionKey(a.storageKey, size));
  await prisma.artworkAsset.update({ where: { id: a.id }, data: { deletedAt: new Date() } });
  await audit(req, 'asset.delete', 'ArtworkAsset', a.id, a.organizationId, { name: a.name, bytes: a.sizeBytes });
  res.status(204).end();
});

assetRouter.post('/organizations/:orgId/asset-folders', async (req, res) => {
  const orgId = parse(idParam, req.params.orgId);
  await assertOrgPermission(req.userId!, orgId, 'project:write');
  const { name } = parse(z.object({ name: z.string().trim().min(1).max(60) }), req.body);
  if (await prisma.assetFolder.findUnique({ where: { organizationId_name: { organizationId: orgId, name } } })) throw new HttpError(409, 'A folder with that name exists', 'exists');
  const f = await prisma.assetFolder.create({ data: { organizationId: orgId, name } });
  res.status(201).json({ id: f.id, name: f.name, count: 0 });
});

assetRouter.patch('/asset-folders/:id', async (req, res) => {
  const f = await prisma.assetFolder.findUnique({ where: { id: parse(idParam, req.params.id) } });
  if (!f) throw notFound('Folder');
  await assertOrgPermission(req.userId!, f.organizationId, 'project:write');
  const { name } = parse(z.object({ name: z.string().trim().min(1).max(60) }), req.body);
  const u = await prisma.assetFolder.update({ where: { id: f.id }, data: { name } }).catch(() => {
    throw new HttpError(409, 'A folder with that name exists', 'exists');
  });
  res.json({ id: u.id, name: u.name });
});

/** Removing a folder keeps its assets (they move to "Unfiled"). */
assetRouter.delete('/asset-folders/:id', async (req, res) => {
  const f = await prisma.assetFolder.findUnique({ where: { id: parse(idParam, req.params.id) } });
  if (!f) throw notFound('Folder');
  await assertOrgPermission(req.userId!, f.organizationId, 'project:write');
  await prisma.assetFolder.delete({ where: { id: f.id } });
  res.status(204).end();
});

/** Copy a library asset into a project's design (asset rows are org-wide; this links it for listing). */
assetRouter.get('/assets/:id', async (req, res) => {
  const a = await prisma.artworkAsset.findUnique({ where: { id: parse(idParam, req.params.id) }, include: { folder: true, uploadedBy: { select: { name: true } } } });
  if (!a || a.deletedAt) throw notFound('Asset');
  await assertOrgPermission(req.userId!, a.organizationId, 'project:read');
  res.json(toLibraryDto(a));
});

assetRouter.get('/assets/:id/file', async (req, res) => {
  const a = await prisma.artworkAsset.findUnique({ where: { id: parse(idParam, req.params.id) } });
  if (!a || a.deletedAt) throw notFound('Asset');
  await assertOrgPermission(req.userId!, a.organizationId, 'project:read');
  const size = req.query.size === 's' || req.query.size === 'm' ? req.query.size : null;
  // A requested rendition falls back to the original when none was stored (small images, SVG, models).
  const rendition = size ? await storage.get(renditionKey(a.storageKey, size)) : null;
  const obj = rendition ?? (await storage.get(a.storageKey));
  if (!obj) throw notFound('Asset file');
  res.setHeader('Content-Type', rendition ? 'image/webp' : a.mimeType);
  res.setHeader('Content-Length', String(obj.size));
  res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.query.download === '1') res.setHeader('Content-Disposition', `attachment; filename="${a.name.replace(/[^\w.\- ]+/g, '_')}"`);
  // SVGs are user content: forbid script execution if opened directly.
  res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox");
  obj.stream.pipe(res);
});
