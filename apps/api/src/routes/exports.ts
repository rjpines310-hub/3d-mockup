import { Router } from 'express';
import multer from 'multer';
import { randomUUID } from 'node:crypto';
import { prisma, type Prisma } from '@loomcad/database';
import { checkExportResolution, checkFeature } from '@loomcad/subscription-engine';
import { z } from 'zod';
import { HttpError, notFound, parse } from '../lib/http';
import { idParam } from '../lib/schemas';
import { assertOrgPermission, requireAuth } from '../middleware/auth';
import { rateLimit } from '../middleware/security';
import { audit } from '../lib/audit';
import { storage } from '../lib/storage';
import { imageSize, sniff } from '../lib/files';
import { assertCanExport, enforce, recordUsage } from '../services/entitlements';
import { kickExports } from '../workers/jobRunner';
import { loadProject } from './projects';

export const exportRouter = Router();
exportRouter.use(requireAuth);

const exportLimit = rateLimit({ name: 'export', windowMs: 60_000, max: 20, key: (req) => req.userId ?? req.ip ?? '' });
const views = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024, files: 3 } });
const render = multer({ storage: multer.memoryStorage(), limits: { fileSize: 60 * 1024 * 1024, files: 1 } });

const SERVER = ['techpack-pdf', 'pattern-svg', 'pattern-dxf', 'measurements-csv'] as const;
const CLIENT = ['png', 'jpg', 'glb', 'gltf'] as const;
const FEATURE: Record<string, 'techPacks' | 'patternExports' | 'modelExports' | null> = {
  'techpack-pdf': 'techPacks',
  'pattern-svg': 'patternExports',
  'pattern-dxf': 'patternExports',
  'measurements-csv': null,
  png: null,
  jpg: null,
  glb: 'modelExports',
  gltf: 'modelExports',
};

type JobRow = Prisma.ExportJobGetPayload<{ include: { project: { select: { id: true; name: true } }; requestedBy: { select: { name: true } } } }>;
const toDto = (j: JobRow) => ({
  id: j.id,
  projectId: j.projectId,
  projectName: j.project.name,
  format: j.format,
  status: j.status,
  fileName: j.fileName,
  sizeBytes: j.sizeBytes,
  error: j.error,
  attempts: j.attempts,
  requestedBy: j.requestedBy?.name ?? null,
  createdAt: j.createdAt.toISOString(),
  finishedAt: j.finishedAt?.toISOString() ?? null,
  downloadUrl: j.status === 'SUCCEEDED' && j.fileKey ? `/api/exports/${j.id}/file` : null,
});
const include = { project: { select: { id: true, name: true } }, requestedBy: { select: { name: true } } } as const;

/** Queue a server-generated export (tech pack PDF, SVG/DXF pattern, measurement CSV). Optional view renders for the tech pack. */
exportRouter.post('/projects/:id/exports', exportLimit, views.fields([{ name: 'front' }, { name: 'back' }, { name: 'side' }]), async (req, res) => {
  const p = await loadProject(parse(idParam, req.params.id), req.userId!, 'project:read');
  const { format } = parse(z.object({ format: z.enum(SERVER) }), req.body);
  if (!p.document) throw new HttpError(400, 'Save the design in the studio before exporting', 'empty');
  const ent = await assertCanExport(p.organizationId);
  const feature = FEATURE[format];
  if (feature) enforce(checkFeature(ent.limits, feature), ent);
  const files = (req.files ?? {}) as Record<string, Express.Multer.File[]>;
  const viewKeys: { label: string; key: string }[] = [];
  for (const label of ['front', 'back', 'side']) {
    const f = files[label]?.[0];
    if (!f) continue;
    const mime = sniff(f.buffer);
    if (mime !== 'image/png' && mime !== 'image/jpeg') throw new HttpError(415, 'Views must be PNG or JPEG', 'unsupported_type');
    const key = `exports/${p.id}/views/${randomUUID()}.${mime === 'image/png' ? 'png' : 'jpg'}`;
    await storage.put(key, f.buffer, mime);
    viewKeys.push({ label: label[0]!.toUpperCase() + label.slice(1), key });
  }
  const job = await prisma.exportJob.create({ data: { projectId: p.id, requestedById: req.userId!, format, params: { views: viewKeys } }, include });
  await recordUsage(p.organizationId, 'exports');
  await audit(req, 'export.queue', 'ExportJob', job.id, p.organizationId, { format });
  kickExports();
  res.status(202).json(toDto(job));
});

/**
 * Record a client-rendered export (PNG/JPG mockup, GLB/GLTF model). The server enforces plan limits on the
 * actual file (pixel size is read from the image header), stores it and lists it under Exports.
 */
exportRouter.post('/projects/:id/exports/render', exportLimit, render.single('file'), async (req, res) => {
  const p = await loadProject(parse(idParam, req.params.id), req.userId!, 'project:read');
  const { format } = parse(z.object({ format: z.enum(CLIENT) }), req.body);
  const f = req.file;
  if (!f) throw new HttpError(400, 'Missing file', 'bad_file');
  const ent = await assertCanExport(p.organizationId);
  const feature = FEATURE[format];
  if (feature) enforce(checkFeature(ent.limits, feature), ent);
  const mime = sniff(f.buffer);
  if (format === 'png' || format === 'jpg') {
    if (mime !== (format === 'png' ? 'image/png' : 'image/jpeg')) throw new HttpError(415, `Expected a ${format.toUpperCase()} file`, 'unsupported_type');
    const size = imageSize(f.buffer);
    if (!size) throw new HttpError(415, 'Unreadable image', 'unsupported_type');
    enforce(checkExportResolution(ent.limits, Math.max(size.width, size.height)), ent);
  } else if (format === 'glb' && mime !== 'model/gltf-binary') throw new HttpError(415, 'Expected a GLB file', 'unsupported_type');
  else if (format === 'gltf') {
    try {
      JSON.parse(f.buffer.toString('utf8'));
    } catch {
      throw new HttpError(415, 'Expected a GLTF (JSON) file', 'unsupported_type');
    }
  }
  const id = randomUUID();
  const key = `exports/${p.id}/${id}.${format}`;
  const contentType = format === 'png' ? 'image/png' : format === 'jpg' ? 'image/jpeg' : format === 'glb' ? 'model/gltf-binary' : 'model/gltf+json';
  await storage.put(key, f.buffer, contentType);
  const fileName = `${p.name.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_').slice(0, 60) || 'design'}.${format}`;
  const job = await prisma.exportJob.create({ data: { id, projectId: p.id, requestedById: req.userId!, format, status: 'SUCCEEDED', fileKey: key, fileName, sizeBytes: f.size, attempts: 1, startedAt: new Date(), finishedAt: new Date() }, include });
  await recordUsage(p.organizationId, 'exports');
  await audit(req, 'export.render', 'ExportJob', job.id, p.organizationId, { format, bytes: f.size });
  res.status(201).json(toDto(job));
});

exportRouter.get('/organizations/:orgId/exports', async (req, res) => {
  const orgId = parse(idParam, req.params.orgId);
  await assertOrgPermission(req.userId!, orgId, 'project:read');
  const q = parse(z.object({ projectId: z.string().max(64).optional(), status: z.enum(['QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'CANCELLED']).optional() }), req.query);
  const jobs = await prisma.exportJob.findMany({ where: { project: { organizationId: orgId, deletedAt: null }, projectId: q.projectId, status: q.status }, include, orderBy: { createdAt: 'desc' }, take: 200 });
  res.json(jobs.map(toDto));
});

async function loadJob(id: string, userId: string, perm: 'project:read' | 'project:write') {
  const j = await prisma.exportJob.findUnique({ where: { id }, include: { ...include, project: { select: { id: true, name: true, organizationId: true } } } });
  if (!j) throw notFound('Export');
  await assertOrgPermission(userId, j.project.organizationId, perm);
  return j;
}

exportRouter.get('/exports/:id', async (req, res) => {
  res.json(toDto(await loadJob(parse(idParam, req.params.id), req.userId!, 'project:read')));
});

exportRouter.get('/exports/:id/file', async (req, res) => {
  const j = await loadJob(parse(idParam, req.params.id), req.userId!, 'project:read');
  if (j.status !== 'SUCCEEDED' || !j.fileKey) throw new HttpError(409, 'This export is not ready', 'not_ready');
  const obj = await storage.get(j.fileKey);
  if (!obj) throw notFound('Export file');
  res.setHeader('Content-Type', obj.contentType ?? 'application/octet-stream');
  res.setHeader('Content-Length', String(obj.size));
  res.setHeader('Content-Disposition', `attachment; filename="${(j.fileName ?? 'export').replace(/"/g, '')}"`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  obj.stream.pipe(res);
});

exportRouter.post('/exports/:id/retry', async (req, res) => {
  const j = await loadJob(parse(idParam, req.params.id), req.userId!, 'project:write');
  if (j.status !== 'FAILED') throw new HttpError(409, 'Only failed exports can be retried', 'not_failed');
  const u = await prisma.exportJob.update({ where: { id: j.id }, data: { status: 'QUEUED', attempts: 0, error: null, finishedAt: null }, include });
  kickExports();
  res.json(toDto(u));
});

exportRouter.delete('/exports/:id', async (req, res) => {
  const j = await loadJob(parse(idParam, req.params.id), req.userId!, 'project:write');
  if (j.fileKey) await storage.delete(j.fileKey);
  for (const v of ((j.params as { views?: { key: string }[] })?.views ?? [])) await storage.delete(v.key);
  await prisma.exportJob.delete({ where: { id: j.id } });
  res.status(204).end();
});
