import { Router } from 'express';
import multer from 'multer';
import { prisma, type Prisma } from '@loomcad/database';
import { defaultDesignDocument, getTemplate, hasBuilder } from '@loomcad/garment-engine';
import { allows, checkDesign, checkProjectCount, type DesignForCheck } from '@loomcad/subscription-engine';
import type { DesignDocument, ProjectDetailDto, ProjectSummaryDto, ProjectVersionDto } from '@loomcad/shared-types';
import { HttpError, notFound, parse } from '../lib/http';
import { createProjectSchema, createVersionSchema, idParam, updateProjectSchema } from '../lib/schemas';
import { assertOrgPermission, requireAuth } from '../middleware/auth';
import { audit } from '../lib/audit';
import { storage, readObject } from '../lib/storage';
import { sniffImage } from '../lib/files';
import { activeProjectWhere, assertCanCreateProject, enforce, getEntitlements, limitError } from '../services/entitlements';
import { z } from 'zod';

export const projectRouter = Router();
projectRouter.use(requireAuth);

type ProjectWithCreator = Prisma.ProjectGetPayload<{ include: { createdBy: { select: { id: true; name: true } } } }>;

export const toSummary = (p: ProjectWithCreator): ProjectSummaryDto & { deletedAt: string | null } => ({
  id: p.id,
  organizationId: p.organizationId,
  name: p.name,
  description: p.description,
  status: p.status,
  garmentTemplateId: p.garmentTemplateId,
  category: p.category ?? getTemplate(p.garmentTemplateId)?.category ?? null,
  thumbnailUrl: p.thumbnailKey ? `/api/projects/${p.id}/thumbnail?v=${p.updatedAt.getTime()}` : null,
  createdAt: p.createdAt.toISOString(),
  updatedAt: p.updatedAt.toISOString(),
  createdBy: p.createdBy,
  deletedAt: p.deletedAt?.toISOString() ?? null,
});

const creator = { createdBy: { select: { id: true, name: true } } } as const;

export async function loadProject(id: string, userId: string, permission: 'project:read' | 'project:write' | 'project:delete', opts: { includeDeleted?: boolean } = {}) {
  const p = await prisma.project.findUnique({ where: { id }, include: creator });
  if (!p || (p.deletedAt && !opts.includeDeleted)) throw notFound('Project');
  await assertOrgPermission(userId, p.organizationId, permission);
  return p;
}

const forCheck = (d: unknown): DesignForCheck | null => {
  if (!d || typeof d !== 'object') return null;
  const x = d as DesignDocument;
  return { garmentTemplateId: x.garmentTemplateId, fabricId: x.fabricId, size: x.size, layers: (x.layers ?? []).map((l) => ({ name: l.name, print: l.print })) };
};

/** Keep at most `max` versions: autosave checkpoints are pruned first, then the oldest manual ones. */
async function pruneVersions(projectId: string, max: number) {
  const vs = await prisma.projectVersion.findMany({ where: { projectId }, orderBy: { number: 'asc' }, select: { id: true, auto: true } });
  let excess = vs.length - max;
  if (excess <= 0) return;
  const drop = [...vs.filter((v) => v.auto), ...vs.filter((v) => !v.auto)].slice(0, excess).map((v) => v.id);
  excess -= drop.length;
  await prisma.projectVersion.deleteMany({ where: { id: { in: drop } } });
}

async function createVersion(projectId: string, document: Prisma.InputJsonValue, userId: string, label: string | null, auto: boolean, maxVersions: number) {
  const v = await prisma.$transaction(async (tx) => {
    const last = await tx.projectVersion.findFirst({ where: { projectId }, orderBy: { number: 'desc' } });
    return tx.projectVersion.create({ data: { projectId, number: (last?.number ?? 0) + 1, label, auto, document, createdById: userId }, include: creator });
  });
  await pruneVersions(projectId, maxVersions);
  return v;
}

const AUTO_CHECKPOINT_MS = 10 * 60_000;
const listQuery = z.object({
  status: z.enum(['DRAFT', 'IN_REVIEW', 'APPROVED', 'ARCHIVED', 'ACTIVE', 'DELETED', 'ALL']).optional(),
  search: z.string().max(100).optional(),
  category: z.string().max(40).optional(),
  template: z.string().max(64).optional(),
  sort: z.enum(['updated', 'created', 'name']).default('updated'),
});

// ── list / create within an organisation ──
projectRouter.get('/organizations/:orgId/projects', async (req, res) => {
  const orgId = parse(idParam, req.params.orgId);
  await assertOrgPermission(req.userId!, orgId, 'project:read');
  const q = parse(listQuery, req.query);
  const where: Prisma.ProjectWhereInput = { organizationId: orgId, deletedAt: q.status === 'DELETED' ? { not: null } : null };
  if (q.status === 'ACTIVE') where.status = { not: 'ARCHIVED' };
  else if (q.status && !['DELETED', 'ALL'].includes(q.status)) where.status = q.status as Prisma.EnumProjectStatusFilter['equals'];
  if (q.search) where.OR = [{ name: { contains: q.search, mode: 'insensitive' } }, { description: { contains: q.search, mode: 'insensitive' } }];
  if (q.category) where.category = q.category;
  if (q.template) where.garmentTemplateId = q.template;
  const orderBy: Prisma.ProjectOrderByWithRelationInput = q.sort === 'name' ? { name: 'asc' } : q.sort === 'created' ? { createdAt: 'desc' } : { updatedAt: 'desc' };
  const ps = await prisma.project.findMany({ where, include: creator, orderBy, take: 300 });
  res.json(ps.map(toSummary));
});

projectRouter.post('/organizations/:orgId/projects', async (req, res) => {
  const orgId = parse(idParam, req.params.orgId);
  await assertOrgPermission(req.userId!, orgId, 'project:create');
  const body = parse(createProjectSchema, req.body);
  const tpl = getTemplate(body.garmentTemplateId);
  if (!tpl) throw new HttpError(400, 'Unknown garment template', 'bad_template');
  if (tpl.status !== 'available' || !hasBuilder(tpl.id)) throw new HttpError(400, `${tpl.name} is coming soon and cannot be designed yet`, 'template_unavailable');
  const ent = await assertCanCreateProject(orgId);
  if (!allows(ent.limits.templates, tpl.id)) throw limitError({ limit: 'template', message: `${tpl.name} is part of the full template library.` }, ent.effective.planId);
  const doc = defaultDesignDocument(tpl.id);
  const p = await prisma.project.create({
    data: { organizationId: orgId, createdById: req.userId!, name: body.name, description: body.description ?? null, garmentTemplateId: tpl.id, category: tpl.category, document: doc as unknown as Prisma.InputJsonValue },
    include: creator,
  });
  await audit(req, 'project.create', 'Project', p.id, orgId, { name: p.name, template: tpl.id });
  res.status(201).json(toSummary(p));
});

// ── single project ──
projectRouter.get('/projects/:id', async (req, res) => {
  const p = await loadProject(parse(idParam, req.params.id), req.userId!, 'project:read');
  const versionCount = await prisma.projectVersion.count({ where: { projectId: p.id } });
  const dto: ProjectDetailDto = { ...toSummary(p), document: (p.document as unknown as DesignDocument | null) ?? null, versionCount };
  res.json(dto);
});

projectRouter.patch('/projects/:id', async (req, res) => {
  const p = await loadProject(parse(idParam, req.params.id), req.userId!, 'project:write');
  const body = parse(updateProjectSchema, req.body);
  const ent = await getEntitlements(p.organizationId);
  if (body.document) {
    if (body.document.garmentTemplateId !== p.garmentTemplateId) throw new HttpError(400, 'Document garment does not match project', 'template_mismatch');
    enforce(checkDesign(ent.limits, forCheck(body.document)!, forCheck(p.document)), ent);
  }
  // Un-archiving makes the project active again, which counts against the plan.
  if (body.status && body.status !== 'ARCHIVED' && p.status === 'ARCHIVED') {
    enforce(checkProjectCount(ent.limits, await prisma.project.count({ where: activeProjectWhere(p.organizationId) })), ent);
  }
  const updated = await prisma.project.update({
    where: { id: p.id },
    data: { name: body.name, description: body.description, status: body.status, document: body.document ? (body.document as unknown as Prisma.InputJsonValue) : undefined },
    include: creator,
  });
  if (body.document && body.autosave) {
    const lastAuto = await prisma.projectVersion.findFirst({ where: { projectId: p.id }, orderBy: { number: 'desc' } });
    if (!lastAuto || Date.now() - lastAuto.createdAt.getTime() > AUTO_CHECKPOINT_MS) {
      await createVersion(p.id, body.document as unknown as Prisma.InputJsonValue, req.userId!, 'Autosave', true, ent.limits.maxVersions);
    }
  } else {
    const action = body.document ? 'project.save' : body.status === 'ARCHIVED' ? 'project.archive' : body.status && p.status === 'ARCHIVED' ? 'project.unarchive' : 'project.update';
    await audit(req, action, 'Project', p.id, p.organizationId, { fields: Object.keys(body) });
  }
  res.json(toSummary(updated));
});

projectRouter.post('/projects/:id/duplicate', async (req, res) => {
  const p = await loadProject(parse(idParam, req.params.id), req.userId!, 'project:read');
  await assertOrgPermission(req.userId!, p.organizationId, 'project:create');
  const ent = await assertCanCreateProject(p.organizationId);
  if (!allows(ent.limits.templates, p.garmentTemplateId)) throw limitError({ limit: 'template', message: 'This garment is part of the full template library.' }, ent.effective.planId);
  const { name } = parse(z.object({ name: z.string().trim().min(1).max(120).optional() }), req.body ?? {});
  const copy = await prisma.project.create({
    data: {
      organizationId: p.organizationId,
      createdById: req.userId!,
      name: name ?? `${p.name} (copy)`.slice(0, 120),
      description: p.description,
      garmentTemplateId: p.garmentTemplateId,
      category: p.category,
      document: (p.document ?? undefined) as Prisma.InputJsonValue | undefined,
    },
    include: creator,
  });
  if (p.thumbnailKey) {
    const buf = await readObject(p.thumbnailKey);
    if (buf) {
      const key = `thumbnails/${copy.id}.img`;
      await storage.put(key, buf, sniffImage(buf) ?? 'image/png');
      await prisma.project.update({ where: { id: copy.id }, data: { thumbnailKey: key } });
      copy.thumbnailKey = key;
    }
  }
  await audit(req, 'project.duplicate', 'Project', copy.id, p.organizationId, { from: p.id });
  res.status(201).json(toSummary(copy));
});

/** Soft delete: the project moves to the trash and is purged after the retention period. */
projectRouter.delete('/projects/:id', async (req, res) => {
  const p = await loadProject(parse(idParam, req.params.id), req.userId!, 'project:delete', { includeDeleted: true });
  const permanent = req.query.permanent === 'true';
  if (permanent) {
    if (!p.deletedAt) throw new HttpError(409, 'Move the project to the trash first', 'not_deleted');
    await purgeProject(p.id);
    await audit(req, 'project.purge', 'Project', p.id, p.organizationId, { name: p.name });
  } else {
    await prisma.project.update({ where: { id: p.id }, data: { deletedAt: new Date() } });
    await audit(req, 'project.delete', 'Project', p.id, p.organizationId, { name: p.name });
  }
  res.status(204).end();
});

projectRouter.post('/projects/:id/restore', async (req, res) => {
  const p = await loadProject(parse(idParam, req.params.id), req.userId!, 'project:delete', { includeDeleted: true });
  if (!p.deletedAt) throw new HttpError(409, 'Project is not in the trash', 'not_deleted');
  if (p.status !== 'ARCHIVED') {
    const ent = await getEntitlements(p.organizationId);
    enforce(checkProjectCount(ent.limits, await prisma.project.count({ where: activeProjectWhere(p.organizationId) })), ent);
  }
  const r = await prisma.project.update({ where: { id: p.id }, data: { deletedAt: null }, include: creator });
  await audit(req, 'project.restore_trash', 'Project', p.id, p.organizationId);
  res.json(toSummary(r));
});

export async function purgeProject(id: string) {
  const p = await prisma.project.findUnique({ where: { id }, include: { exportJobs: true } });
  if (!p) return;
  for (const e of p.exportJobs) if (e.fileKey) await storage.delete(e.fileKey);
  if (p.thumbnailKey) await storage.delete(p.thumbnailKey);
  await prisma.project.delete({ where: { id } });
}

// ── versions ──
const versionDto = (v: Prisma.ProjectVersionGetPayload<{ include: typeof creator }>): ProjectVersionDto & { auto: boolean } => ({
  id: v.id,
  number: v.number,
  label: v.label,
  auto: v.auto,
  createdAt: v.createdAt.toISOString(),
  createdBy: v.createdBy,
});

projectRouter.get('/projects/:id/versions', async (req, res) => {
  const p = await loadProject(parse(idParam, req.params.id), req.userId!, 'project:read');
  const vs = await prisma.projectVersion.findMany({ where: { projectId: p.id }, include: creator, orderBy: { number: 'desc' } });
  res.json(vs.map(versionDto));
});

projectRouter.post('/projects/:id/versions', async (req, res) => {
  const p = await loadProject(parse(idParam, req.params.id), req.userId!, 'project:write');
  const { label } = parse(createVersionSchema, req.body ?? {});
  if (!p.document) throw new HttpError(400, 'Project has no design to snapshot', 'empty');
  const ent = await getEntitlements(p.organizationId);
  const v = await createVersion(p.id, p.document as Prisma.InputJsonValue, req.userId!, label ?? null, false, ent.limits.maxVersions);
  await audit(req, 'project.version', 'ProjectVersion', v.id, p.organizationId, { number: v.number });
  res.status(201).json(versionDto(v));
});

projectRouter.post('/projects/:id/versions/:versionId/restore', async (req, res) => {
  const p = await loadProject(parse(idParam, req.params.id), req.userId!, 'project:write');
  const v = await prisma.projectVersion.findFirst({ where: { id: parse(idParam, req.params.versionId), projectId: p.id } });
  if (!v) throw notFound('Version');
  const ent = await getEntitlements(p.organizationId);
  // Keep the current state recoverable before overwriting it.
  if (p.document) await createVersion(p.id, p.document as Prisma.InputJsonValue, req.userId!, `Before restoring v${v.number}`, true, ent.limits.maxVersions);
  await prisma.project.update({ where: { id: p.id }, data: { document: v.document as Prisma.InputJsonValue } });
  await audit(req, 'project.restore', 'Project', p.id, p.organizationId, { version: v.number });
  res.json({ ok: true });
});

// ── thumbnail ──
const thumbUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 4 * 1024 * 1024 } });

projectRouter.put('/projects/:id/thumbnail', thumbUpload.single('file'), async (req, res) => {
  const p = await loadProject(parse(idParam, req.params.id), req.userId!, 'project:write');
  const mime = req.file ? sniffImage(req.file.buffer) : null;
  if (!req.file || !mime || mime === 'image/svg+xml') throw new HttpError(400, 'Expected a PNG/JPEG/WebP file field "file"', 'bad_file');
  const key = `thumbnails/${p.id}.img`;
  await storage.put(key, req.file.buffer, mime);
  // Thumbnail writes don't change updatedAt semantics for the user; keep them cheap.
  await prisma.project.update({ where: { id: p.id }, data: { thumbnailKey: key } });
  res.status(204).end();
});

projectRouter.get('/projects/:id/thumbnail', async (req, res) => {
  const p = await loadProject(parse(idParam, req.params.id), req.userId!, 'project:read', { includeDeleted: true });
  const head = p.thumbnailKey ? await readObject(p.thumbnailKey) : null;
  if (!head) throw notFound('Thumbnail');
  res.setHeader('Content-Type', sniffImage(head) || 'image/png');
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.end(head);
});
