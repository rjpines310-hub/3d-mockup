/**
 * Local development PostgreSQL without Docker.
 * Runs a real PostgreSQL 17 server from the `embedded-postgres` binaries,
 * persisting data in <repo>/.data/postgres. Use docker-compose in CI/production.
 */
import EmbeddedPostgres from 'embedded-postgres';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const dataDir = resolve(import.meta.dirname, '../../../.data/postgres');
const port = Number(process.env.PGPORT ?? 15432);

const pg = new EmbeddedPostgres({
  databaseDir: dataDir,
  user: 'loomcad',
  password: 'loomcad',
  port,
  persistent: true,
  initdbFlags: ['--encoding=UTF8', '--locale=C'],
  onLog: (m) => { if (process.env.PG_VERBOSE) console.log('[pg]', String(m).trim()); },
  onError: (m) => console.error('[pg:err]', m),
});

const fresh = !existsSync(resolve(dataDir, 'PG_VERSION'));
if (fresh) {
  console.log(`[db] initialising new cluster in ${dataDir}`);
  await pg.initialise();
}
await pg.start();
if (fresh) {
  await pg.createDatabase('loomcad');
  console.log('[db] created database "loomcad"');
}
console.log(`[db] PostgreSQL ready on postgresql://loomcad:loomcad@localhost:${port}/loomcad (Ctrl+C to stop)`);

const stop = async () => {
  console.log('\n[db] stopping…');
  await pg.stop();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
setInterval(() => {}, 1 << 30);
