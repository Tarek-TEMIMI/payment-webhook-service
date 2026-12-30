import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import * as schema from './schema.ts';

export function createDb(connection: pg.PoolConfig) {
  const pool = new pg.Pool({ ...connection, connectionTimeoutMillis: 3_000 });
  // Without a listener, a dropped idle connection would crash the process.
  pool.on('error', (error) => console.error('idle database connection lost:', error.message));
  const db = drizzle(pool, { schema, casing: 'snake_case' });
  return { db, pool };
}

export type Db = ReturnType<typeof createDb>['db'];

export function runMigrations(db: Db): Promise<void> {
  return migrate(db, { migrationsFolder: fileURLToPath(new URL('./migrations', import.meta.url)) });
}
