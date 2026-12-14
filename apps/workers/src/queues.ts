/**
 * Queue contracts shared by producers (API) and consumers (workers).
 * Milestone 1 defines the queues and the job lifecycle; the heavy processors land in later milestones.
 */
export const QUEUES = {
  simulation: 'loomcad.simulation',
  export: 'loomcad.export',
} as const;

export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];

/** Payload references DB rows; the row (SimulationJob / ExportJob) is the source of truth for status. */
export interface SimulationJobData {
  simulationJobId: string;
  projectId: string;
}

export interface ExportJobData {
  exportJobId: string;
  projectId: string;
  format: 'pdf' | 'png' | 'svg' | 'dxf' | 'glb' | 'gltf';
}

export function redisConnection(url = process.env.REDIS_URL ?? 'redis://127.0.0.1:6379') {
  const u = new URL(url);
  return {
    host: u.hostname,
    port: Number(u.port || 6379),
    username: u.username || undefined,
    password: u.password || undefined,
    // Required by BullMQ for blocking connections.
    maxRetriesPerRequest: null,
  };
}
