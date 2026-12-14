import type { Request } from 'express';
import { prisma } from '@loomcad/database';

export async function audit(req: Request, action: string, entityType: string, entityId: string | null, organizationId: string | null, metadata: Record<string, unknown> = {}) {
  try {
    await prisma.auditLog.create({
      data: { action, entityType, entityId, organizationId, userId: req.userId ?? null, metadata: metadata as object, ip: req.ip ?? null },
    });
  } catch (e) {
    console.warn('[audit] failed to record', action, e);
  }
}
