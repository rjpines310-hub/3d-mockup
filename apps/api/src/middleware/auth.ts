import type { NextFunction, Request, Response } from 'express';
import { prisma, type OrgRole, type PlatformRole } from '@loomcad/database';
import { roleHasPermission, type Permission } from '@loomcad/shared-types';
import { SESSION_COOKIE, verifySession } from '../lib/auth';
import { HttpError, forbidden } from '../lib/http';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      userId?: string;
      platformRole?: PlatformRole;
      /** Raw request body, kept for webhook signature verification. */
      rawBody?: Buffer;
    }
  }
}

export function readToken(req: Request): string | undefined {
  const header = req.headers.authorization;
  return (req.cookies?.[SESSION_COOKIE] as string | undefined) ?? (header?.startsWith('Bearer ') ? header.slice(7) : undefined);
}

/**
 * Resolve and validate the session against the database on every request, so suspensions, deletions and
 * password resets (which bump sessionVersion) take effect immediately.
 */
export async function requireAuth(req: Request, _res: Response, next: NextFunction) {
  const token = readToken(req);
  const claims = token ? verifySession(token) : null;
  if (!claims) return next(new HttpError(401, 'Authentication required', 'unauthenticated'));
  try {
    const u = await prisma.user.findUnique({ where: { id: claims.sub }, select: { status: true, sessionVersion: true, deletedAt: true, platformRole: true } });
    if (!u || u.deletedAt || u.sessionVersion !== claims.ver) return next(new HttpError(401, 'Your session has ended. Please sign in again.', 'unauthenticated'));
    if (u.status === 'SUSPENDED') return next(new HttpError(403, 'This account is suspended. Contact support.', 'suspended'));
    req.userId = claims.sub;
    req.platformRole = u.platformRole;
    next();
  } catch (e) {
    next(e);
  }
}

/** Platform staff only (admin portal). Use after requireAuth. */
export function requirePlatformRole(...roles: PlatformRole[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.platformRole || !roles.includes(req.platformRole)) return next(new HttpError(403, 'Administrator access required', 'forbidden'));
    next();
  };
}

/** Resolve the caller's role in an organisation and assert a permission. Returns the role. */
export async function assertOrgPermission(userId: string, organizationId: string, permission: Permission): Promise<OrgRole> {
  const m = await prisma.organizationMembership.findUnique({ where: { userId_organizationId: { userId, organizationId } } });
  if (!m) throw new HttpError(404, 'Organization not found', 'not_found');
  if (!roleHasPermission(m.role, permission)) throw forbidden();
  return m.role;
}
