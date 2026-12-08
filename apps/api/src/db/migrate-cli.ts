import { createDb, closeDb } from './client';
import { migrateWithLock } from './migrate';

const url = process.env.DIRECT_DATABASE_URL ?? process.env.DATABASE_URL;

if (!url) {
  console.error('DATABASE_URL (or DIRECT_DATABASE_URL) is required to run migrations.');
  process.exit(1);
}

const handle = createDb(url, { applicationName: 'pulseboard-migrate' });

try {
  await migrateWithLock(handle.pool);
  console.log('Migrations applied.');
} catch (error) {
  console.error('Migration failed:', error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await closeDb(handle);
}
