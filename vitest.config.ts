import { defineConfig } from 'vitest/config';
import { readFileSync, existsSync } from 'node:fs';

// Load the database URL for API integration tests (skipped if the DB is not running).
const env: Record<string, string> = {};
const envFile = 'packages/database/.env';
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*"?([^"]*)"?\s*$/);
    if (m) env[m[1]!] = m[2]!;
  }
}

export default defineConfig({
  test: {
    include: ['packages/*/src/**/*.test.ts', 'apps/api/src/**/*.test.ts'],
    environment: 'node',
    env: { ...env, STORAGE_DIR: '.data/test-storage' },
    testTimeout: 20000,
  },
});
