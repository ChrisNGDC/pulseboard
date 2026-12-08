/**
 * Retention cleanup for the free database tier.
 *
 *   npm run db:prune              # sessions + activity older than 90 days
 *   npm run db:prune -- --days 30
 *
 * Safe to run while the app is online; deletes are independent statements.
 */
import { and, lt } from 'drizzle-orm';
import { closeDb, createDb, type DB } from './client';
import { activity, sessions } from './schema';

export interface PruneSummary {
  sessions: number;
  activity: number;
  activityCutoff: string;
}

export async function pruneSessions(db: DB): Promise<number> {
  const deleted = await db
    .delete(sessions)
    .where(lt(sessions.expiresAt, new Date().toISOString()))
    .returning({ id: sessions.id });
  return deleted.length;
}

export async function pruneActivity(
  db: DB,
  retentionDays: number,
): Promise<{ deleted: number; cutoff: string }> {
  const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000).toISOString();
  const deleted = await db
    .delete(activity)
    .where(and(lt(activity.createdAt, cutoff)))
    .returning({ id: activity.id });
  return { deleted: deleted.length, cutoff };
}

async function main(): Promise<void> {
  const daysArg = process.argv.indexOf('--days');
  const retentionDays = daysArg >= 0 ? Number(process.argv[daysArg + 1]) : 90;
  if (!Number.isFinite(retentionDays) || retentionDays <= 0) {
    throw new Error('--days must be a positive number');
  }

  const url = process.env.DIRECT_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!url) throw new Error('Set DATABASE_URL (or DIRECT_DATABASE_URL).');

  const handle = createDb(url, { max: 1, applicationName: 'pulseboard-prune' });
  try {
    const expiredSessions = await pruneSessions(handle.db);
    const oldActivity = await pruneActivity(handle.db, retentionDays);
    console.log(
      `Pruned ${expiredSessions} expired sessions and ${oldActivity.deleted} activity rows older than ${oldActivity.cutoff}.`,
    );
  } finally {
    await closeDb(handle);
  }
}

const invokedDirectly = process.argv[1]?.includes('prune');
if (invokedDirectly) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
