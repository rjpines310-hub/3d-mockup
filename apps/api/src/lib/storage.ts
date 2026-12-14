import { createReadStream } from 'node:fs';
import { mkdir, stat, unlink, writeFile } from 'node:fs/promises';
import { createHash, createHmac } from 'node:crypto';
import { dirname, join, normalize, sep } from 'node:path';
import { Readable } from 'node:stream';
import { config } from '../config';
import { mimeForKey } from './files';

/**
 * Object storage abstraction. PostgreSQL rows only hold storage keys.
 * LocalDiskStorage for development; S3Storage for S3-compatible services (AWS S3, MinIO, Cloudflare R2),
 * selected with STORAGE_DRIVER=s3.
 */
export interface StorageDriver {
  put(key: string, body: Buffer, contentType: string): Promise<void>;
  get(key: string): Promise<{ stream: Readable; size: number; contentType: string | null } | null>;
  delete(key: string): Promise<void>;
}

export class LocalDiskStorage implements StorageDriver {
  constructor(private readonly root: string) {}

  private pathFor(key: string): string {
    const p = normalize(join(this.root, key));
    if (!p.startsWith(normalize(this.root) + sep)) throw new Error('Invalid storage key');
    return p;
  }

  async put(key: string, body: Buffer): Promise<void> {
    const p = this.pathFor(key);
    await mkdir(dirname(p), { recursive: true });
    await writeFile(p, body);
  }

  async get(key: string) {
    const p = this.pathFor(key);
    try {
      const s = await stat(p);
      return { stream: createReadStream(p), size: s.size, contentType: mimeForKey(key) };
    } catch {
      return null;
    }
  }

  async delete(key: string) {
    try {
      await unlink(this.pathFor(key));
    } catch {
      /* already gone */
    }
  }
}

/** Minimal AWS Signature V4 S3 client (path-style URLs, works with MinIO and R2). */
export class S3Storage implements StorageDriver {
  constructor(
    private readonly o: { endpoint: string; region: string; bucket: string; accessKeyId: string; secretAccessKey: string },
  ) {}

  private async send(method: 'PUT' | 'GET' | 'DELETE', key: string, body?: Buffer, contentType?: string): Promise<Response> {
    if (key.includes('..')) throw new Error('Invalid storage key');
    const url = new URL(`${this.o.endpoint.replace(/\/$/, '')}/${this.o.bucket}/${key.split('/').map(encodeURIComponent).join('/')}`);
    const now = new Date();
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
    const date = amzDate.slice(0, 8);
    const payloadHash = createHash('sha256').update(body ?? Buffer.alloc(0)).digest('hex');
    const headers: Record<string, string> = { host: url.host, 'x-amz-content-sha256': payloadHash, 'x-amz-date': amzDate };
    if (contentType) headers['content-type'] = contentType;
    const signed = Object.keys(headers).sort();
    const canonical = [method, url.pathname, '', ...signed.map((h) => `${h}:${headers[h]}`), '', signed.join(';'), payloadHash].join('\n');
    const scope = `${date}/${this.o.region}/s3/aws4_request`;
    const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, createHash('sha256').update(canonical).digest('hex')].join('\n');
    const h = (k: Buffer | string, d: string) => createHmac('sha256', k).update(d).digest();
    const kSig = h(h(h(h(`AWS4${this.o.secretAccessKey}`, date), this.o.region), 's3'), 'aws4_request');
    const sig = createHmac('sha256', kSig).update(toSign).digest('hex');
    headers.authorization = `AWS4-HMAC-SHA256 Credential=${this.o.accessKeyId}/${scope}, SignedHeaders=${signed.join(';')}, Signature=${sig}`;
    delete headers.host;
    return fetch(url, { method, headers, body: body ? new Uint8Array(body) : undefined });
  }

  async put(key: string, body: Buffer, contentType: string) {
    const r = await this.send('PUT', key, body, contentType);
    if (!r.ok) throw new Error(`S3 put failed (${r.status})`);
  }

  async get(key: string) {
    const r = await this.send('GET', key);
    if (r.status === 404) return null;
    if (!r.ok || !r.body) throw new Error(`S3 get failed (${r.status})`);
    return { stream: Readable.fromWeb(r.body as never), size: Number(r.headers.get('content-length') ?? 0), contentType: r.headers.get('content-type') };
  }

  async delete(key: string) {
    const r = await this.send('DELETE', key);
    if (!r.ok && r.status !== 404) throw new Error(`S3 delete failed (${r.status})`);
  }
}

function createStorage(): StorageDriver {
  if (process.env.STORAGE_DRIVER === 's3') {
    const need = ['S3_ENDPOINT', 'S3_BUCKET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'];
    const missing = need.filter((k) => !process.env[k]);
    if (missing.length) throw new Error(`STORAGE_DRIVER=s3 needs ${missing.join(', ')}`);
    return new S3Storage({
      endpoint: process.env.S3_ENDPOINT!,
      region: process.env.S3_REGION ?? 'us-east-1',
      bucket: process.env.S3_BUCKET!,
      accessKeyId: process.env.S3_ACCESS_KEY_ID!,
      secretAccessKey: process.env.S3_SECRET_ACCESS_KEY!,
    });
  }
  return new LocalDiskStorage(config.storageDir);
}

export const storage: StorageDriver = createStorage();

/** Read a stored object fully into memory (exports, tech packs). */
export async function readObject(key: string): Promise<Buffer | null> {
  const o = await storage.get(key);
  if (!o) return null;
  const chunks: Buffer[] = [];
  for await (const c of o.stream) chunks.push(Buffer.from(c as Buffer));
  return Buffer.concat(chunks);
}
