import { Router } from 'express';
import { prisma } from '@loomcad/database';
import type { OrgMemberDto } from '@loomcad/shared-types';
import { HttpError, parse } from '../lib/http';
import { addMemberSchema, createOrgSchema, idParam, updateMemberSchema, updateOrgSchema } from '../lib/schemas';
import { assertOrgPermission, requireAuth } from '../middleware/auth';
import { audit } from '../lib/audit';
import { uniqueSlug } from '../lib/slug';

export const orgRouter = Router();
orgRouter.use(requireAuth);

orgRouter.get('/', async (req, res) => {
  const ms = await prisma.organizationMembership.findMany({
    where: { userId: req.userId! },
    include: { organization: { include: { _count: { select: { projects: true, memberships: true } } } } },
    orderBy: { createdAt: 'asc' },
  });
  res.json(
    ms.map((m) => ({
      id: m.organization.id,
      name: m.organization.name,
      slug: m.organization.slug,
      role: m.role,
      projectCount: m.organization._count.projects,
      memberCount: m.organization._count.memberships,
    })),
  );
});

orgRouter.post('/', async (req, res) => {
  const { name } = parse(createOrgSchema, req.body);
  const org = await prisma.$transaction(async (tx) => {
    const o = await tx.organization.create({ data: { name, slug: await uniqueSlug(name, tx) } });
    await tx.organizationMembership.create({ data: { userId: req.userId!, organizationId: o.id, role: 'OWNER' } });
    return o;
  });
  await audit(req, 'organization.create', 'Organization', org.id, org.id);
  res.status(201).json({ id: org.id, name: org.name, slug: org.slug, role: 'OWNER', projectCount: 0, memberCount: 1 });
});

orgRouter.patch('/:orgId', async (req, res) => {
  const orgId = parse(idParam, req.params.orgId);
  await assertOrgPermission(req.userId!, orgId, 'org:manage');
  const { name } = parse(updateOrgSchema, req.body);
  const org = await prisma.organization.update({ where: { id: orgId }, data: { name } });
  await audit(req, 'organization.update', 'Organization', org.id, org.id, { name });
  res.json({ id: org.id, name: org.name, slug: org.slug });
});

orgRouter.get('/:orgId/members', async (req, res) => {
  const orgId = parse(idParam, req.params.orgId);
  await assertOrgPermission(req.userId!, orgId, 'project:read');
  const ms = await prisma.organizationMembership.findMany({ where: { organizationId: orgId }, include: { user: true }, orderBy: { createdAt: 'asc' } });
  res.json(ms.map((m): OrgMemberDto => ({ userId: m.userId, name: m.user.name, email: m.user.email, role: m.role, joinedAt: m.createdAt.toISOString() })));
});

orgRouter.post('/:orgId/members', async (req, res) => {
  const orgId = parse(idParam, req.params.orgId);
  const myRole = await assertOrgPermission(req.userId!, orgId, 'org:members');
  const { email, role } = parse(addMemberSchema, req.body);
  if (role === 'OWNER' && myRole !== 'OWNER') throw new HttpError(403, 'Only owners can add owners', 'forbidden');
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) throw new HttpError(404, 'No LoomCAD account uses that email. Ask them to register first.', 'user_not_found');
  const exists = await prisma.organizationMembership.findUnique({ where: { userId_organizationId: { userId: user.id, organizationId: orgId } } });
  if (exists) throw new HttpError(409, 'That person is already a member', 'already_member');
  const m = await prisma.organizationMembership.create({ data: { userId: user.id, organizationId: orgId, role } });
  await audit(req, 'member.add', 'OrganizationMembership', m.id, orgId, { email, role });
  res.status(201).json({ userId: user.id, name: user.name, email: user.email, role: m.role, joinedAt: m.createdAt.toISOString() } satisfies OrgMemberDto);
});

orgRouter.patch('/:orgId/members/:userId', async (req, res) => {
  const orgId = parse(idParam, req.params.orgId);
  const userId = parse(idParam, req.params.userId);
  const myRole = await assertOrgPermission(req.userId!, orgId, 'org:members');
  const { role } = parse(updateMemberSchema, req.body);
  const target = await prisma.organizationMembership.findUnique({ where: { userId_organizationId: { userId, organizationId: orgId } } });
  if (!target) throw new HttpError(404, 'Member not found', 'not_found');
  if ((target.role === 'OWNER' || role === 'OWNER') && myRole !== 'OWNER') throw new HttpError(403, 'Only owners can change owner roles', 'forbidden');
  if (target.role === 'OWNER' && role !== 'OWNER') await assertNotLastOwner(orgId);
  const m = await prisma.organizationMembership.update({ where: { id: target.id }, data: { role } });
  await audit(req, 'member.role', 'OrganizationMembership', m.id, orgId, { userId, role });
  res.json({ ok: true });
});

orgRouter.delete('/:orgId/members/:userId', async (req, res) => {
  const orgId = parse(idParam, req.params.orgId);
  const userId = parse(idParam, req.params.userId);
  const self = userId === req.userId;
  const myRole = self ? await assertOrgPermission(req.userId!, orgId, 'project:read') : await assertOrgPermission(req.userId!, orgId, 'org:members');
  const target = await prisma.organizationMembership.findUnique({ where: { userId_organizationId: { userId, organizationId: orgId } } });
  if (!target) throw new HttpError(404, 'Member not found', 'not_found');
  if (target.role === 'OWNER') {
    if (myRole !== 'OWNER') throw new HttpError(403, 'Only owners can remove owners', 'forbidden');
    await assertNotLastOwner(orgId);
  }
  await prisma.organizationMembership.delete({ where: { id: target.id } });
  await audit(req, 'member.remove', 'OrganizationMembership', target.id, orgId, { userId });
  res.status(204).end();
});

orgRouter.get('/:orgId/audit', async (req, res) => {
  const orgId = parse(idParam, req.params.orgId);
  await assertOrgPermission(req.userId!, orgId, 'org:members');
  const logs = await prisma.auditLog.findMany({ where: { organizationId: orgId }, include: { user: { select: { name: true } } }, orderBy: { createdAt: 'desc' }, take: 50 });
  res.json(logs.map((l) => ({ id: l.id, action: l.action, entityType: l.entityType, entityId: l.entityId, user: l.user?.name ?? null, createdAt: l.createdAt.toISOString(), metadata: l.metadata })));
});

async function assertNotLastOwner(orgId: string) {
  const owners = await prisma.organizationMembership.count({ where: { organizationId: orgId, role: 'OWNER' } });
  if (owners <= 1) throw new HttpError(409, 'An organization needs at least one owner', 'last_owner');
}
