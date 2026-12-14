import { PrismaClient } from '@prisma/client';

export * from '@prisma/client';

const globalForPrisma = globalThis as unknown as { __loomcadPrisma?: PrismaClient };

/** Shared Prisma client (single instance per process, survives tsx watch reloads). */
export const prisma: PrismaClient =
  globalForPrisma.__loomcadPrisma ?? new PrismaClient({ log: process.env.PRISMA_LOG ? ['query', 'warn', 'error'] : ['warn', 'error'] });

if (process.env.NODE_ENV !== 'production') globalForPrisma.__loomcadPrisma = prisma;
