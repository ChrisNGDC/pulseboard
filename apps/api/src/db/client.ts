import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from './schema';

export type DB = NodePgDatabase<typeof schema>;
export type Tx = Parameters<Parameters<DB['transaction']>[0]>[0];
export type Pool = pg.Pool;

export interface DbHandle {
  db: DB;
  pool: Pool;
}

export interface CreateDbOptions {
  max?: number;
  connectionTimeoutMillis?: number;
  idleTimeoutMillis?: number;
  applicationName?: string;
  /** Sets `search_path` on every pooled connection. Used by tests for isolation. */
  searchPath?: string;
}

function resolveMigrationsFolder(): string {
  const candidates = [
    process.env.MIGRATIONS_DIR,
    path.resolve(process.cwd(), 'drizzle'),
    path.resolve(process.cwd(), 'apps/api/drizzle'),
    fileURLToPath(new URL('../../drizzle', import.meta.url)),
    fileURLToPath(new URL('../drizzle', import.meta.url)),
  ].filter((c): c is string => Boolean(c));

  for (const candidate of candidates) {
    if (existsSync(path.join(candidate, 'meta', '_journal.json'))) return candidate;
  }
  throw new Error(
    `Could not locate Drizzle migrations. Tried:\n${candidates.join('\n')}. Run "npm run db:generate" first.`,
  );
}

export function createDb(databaseUrl: string, options: CreateDbOptions = {}): DbHandle {
  if (options.searchPath !== undefined && !/^[a-z0-9_, "$]+$/i.test(options.searchPath)) {
    throw new Error(`Invalid search_path: ${options.searchPath}`);
  }

  const pool = new pg.Pool({
    connectionString: databaseUrl,
    max: options.max ?? 5,
    connectionTimeoutMillis: options.connectionTimeoutMillis ?? 10_000,
    idleTimeoutMillis: options.idleTimeoutMillis ?? 30_000,
    application_name: options.applicationName ?? 'pulseboard',
    ...(options.searchPath ? { options: `-c search_path=${options.searchPath}` } : {}),
  });

  // Errors emitted by idle clients must never crash the process.
  pool.on('error', (error) => {
    console.error('[db] idle client error', error.message);
  });

  const db = drizzle(pool, { schema });
  return { db, pool };
}

export async function closeDb(handle: DbHandle): Promise<void> {
  await handle.pool.end();
}

export { resolveMigrationsFolder };
export { schema };
