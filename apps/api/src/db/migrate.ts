import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import type { Pool } from './client';
import { resolveMigrationsFolder } from './client';
import * as schema from './schema';

/**
 * Serialise migrations across instances. Postgres advisory session locks are
 * held on a dedicated client; the lock disappears automatically if that
 * connection dies, so a crashed deploy cannot block the next one forever.
 */
export const MIGRATION_LOCK_KEY = 724_001;

export interface MigrateOptions {
  /**
   * Schema that owns the drizzle journal table. Defaults to `drizzle`;
   * tests point this at an isolated schema so runs do not share history.
   */
  migrationsSchema?: string;
}

export async function migrateWithLock(
  pool: Pool,
  migrationsFolder: string = resolveMigrationsFolder(),
  options: MigrateOptions = {},
): Promise<void> {
  const client = await pool.connect();
  let locked = false;
  try {
    await client.query("SET lock_timeout = '60s'");
    await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK_KEY]);
    locked = true;

    const db = drizzle(client, { schema });
    await migrate(db, {
      migrationsFolder,
      ...(options.migrationsSchema ? { migrationsSchema: options.migrationsSchema } : {}),
    });

    await client.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK_KEY]);
    locked = false;
  } finally {
    if (locked) {
      try {
        await client.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK_KEY]);
      } catch {
        // Force-discard the client so the session (and its lock) cannot return
        // to the pool in an unknown state.
        client.release(true);
        return;
      }
    }
    client.release();
  }
}
