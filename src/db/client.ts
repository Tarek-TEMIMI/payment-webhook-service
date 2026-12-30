import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import * as schema from './schema.ts';

export function createDb(connection: pg.PoolConfig) {
  const pool = new pg.Pool({ ...connection, connectionTimeoutMillis: 3_000 });
  // An 'error' event without a listener stops the whole process. The pool only
  // listens to idle connections, so one lost in the middle of a transaction needs
  // its own listener. The query in progress still fails, and its caller handles it.
  pool.on('connect', (client) => {
    client.on('error', (error) => console.error('database connection lost:', error.message));
  });
  pool.on('error', () => {}); // idle connections: already logged above
  const db = drizzle(pool, { schema, casing: 'snake_case' });
  return { db, pool };
}

export type Db = ReturnType<typeof createDb>['db'];

export function runMigrations(db: Db): Promise<void> {
  return migrate(db, { migrationsFolder: fileURLToPath(new URL('./migrations', import.meta.url)) });
}
