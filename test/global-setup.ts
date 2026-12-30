import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';
import type { TestProject } from 'vitest/node';
import { createDb, runMigrations } from '../src/db/client.ts';

declare module 'vitest' {
  export interface ProvidedContext {
    database: { host: string; port: number; user: string; password: string; database: string };
  }
}

/**
 * Starts a real PostgreSQL server for the run, so `npm test` needs no Docker.
 * The tests rely on real concurrent connections, which an in-process database
 * cannot offer.
 */
export default async function setup(project: TestProject) {
  const dir = await mkdtemp(join(tmpdir(), 'payment-webhook-'));
  const database = {
    host: '127.0.0.1',
    port: await freePort(),
    user: 'postgres',
    password: randomUUID(),
    database: 'payments_test',
  };
  const server = new EmbeddedPostgres({
    databaseDir: join(dir, 'data'),
    user: database.user,
    password: database.password,
    port: database.port,
    // Removed below, with retries: Windows can hold the files for a moment.
    persistent: true,
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
    onLog: () => {},
  });
  await server.initialise();
  await server.start();
  await server.createDatabase(database.database);

  const { db, pool } = createDb(database);
  await runMigrations(db);
  await pool.end();
  project.provide('database', database);

  return async () => {
    await server.stop();
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  };
}

export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      probe.close(() => resolve(port));
    });
  });
}
