/**
 * LoomCAD background workers.
 *
 *   REDIS_URL=redis://127.0.0.1:6379 npm run dev -w @loomcad/workers
 *
 * Status in Milestone 1: the queue plumbing and DB job lifecycle (QUEUED → RUNNING → SUCCEEDED/FAILED)
 * are real; the processors themselves are NOT implemented yet and fail the job with an explicit message.
 * Nothing in the web app enqueues jobs yet — mockup PNG export runs client-side.
 */
import { Worker, type Job } from 'bullmq';
import { prisma } from '@loomcad/database';
import { QUEUES, redisConnection, type ExportJobData, type SimulationJobData } from './queues';

const connection = redisConnection();

class NotImplementedError extends Error {}

async function runSimulation(job: Job<SimulationJobData>) {
  const { simulationJobId } = job.data;
  await prisma.simulationJob.update({ where: { id: simulationJobId }, data: { status: 'RUNNING', progress: 0 } });
  try {
    // Planned (Milestone 4): XPBD cloth solver over the pattern-engine panels, sewn along SewingRelationships,
    // draped on an avatar, result stored as a SimulationResult mesh cache in object storage.
    throw new NotImplementedError('Cloth simulation is planned for a later milestone');
  } catch (e) {
    await prisma.simulationJob.update({ where: { id: simulationJobId }, data: { status: 'FAILED', error: String((e as Error).message), finishedAt: new Date() } });
    throw e;
  }
}

async function runExport(job: Job<ExportJobData>) {
  const { exportJobId, format } = job.data;
  await prisma.exportJob.update({ where: { id: exportJobId }, data: { status: 'RUNNING' } });
  try {
    // Planned: server-side tech-pack PDF, DXF pattern export and GLB/GLTF garment export.
    throw new NotImplementedError(`Server-side ${format} export is planned for a later milestone`);
  } catch (e) {
    await prisma.exportJob.update({ where: { id: exportJobId }, data: { status: 'FAILED', error: String((e as Error).message), finishedAt: new Date() } });
    throw e;
  }
}

const workers = [
  new Worker<SimulationJobData>(QUEUES.simulation, runSimulation, { connection, concurrency: 1 }),
  new Worker<ExportJobData>(QUEUES.export, runExport, { connection, concurrency: 2 }),
];
for (const w of workers) {
  w.on('ready', () => console.log(`[workers] listening on ${w.name}`));
  w.on('failed', (job, err) => console.warn(`[workers] ${w.name} job ${job?.id} failed: ${err.message}`));
  w.on('error', (err) => console.error(`[workers] ${w.name}: ${err.message}`));
}

async function shutdown() {
  await Promise.all(workers.map((w) => w.close()));
  await prisma.$disconnect();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
