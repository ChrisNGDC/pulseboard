import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from './app';
import { loadConfig } from './config';
import { closeDb, createDb, type DB } from './db/client';
import { migrateWithLock } from './db/migrate';
import { pruneSessions } from './db/prune';
import { createPersonalWorkspace } from './lib/accounts';
import { hashPassword } from './lib/password';
import { users } from './db/schema';
import { eq, sql } from 'drizzle-orm';

function resolveSpaDir(configured: string | null): string | null {
  if (configured) return path.resolve(configured);
  const candidates = [
    path.resolve(process.cwd(), 'apps/web/dist'),
    path.resolve(process.cwd(), 'dist/public'),
    path.resolve(process.cwd(), 'public'),
    fileURLToPath(new URL('../../web/dist', import.meta.url)),
  ];
  return candidates.find((candidate) => existsSync(path.join(candidate, 'index.html'))) ?? null;
}

async function countAdmins(db: DB): Promise<number> {
  const [row] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(users)
    .where(eq(users.role, 'admin'));
  return row?.total ?? 0;
}

async function bootstrapAdmin(
  app: Awaited<ReturnType<typeof buildApp>>['app'],
  credentials: { username: string; email: string; password: string },
): Promise<void> {
  const username = credentials.username.toLowerCase();
  const [existing] = await app.db
    .select({ id: users.id, role: users.role })
    .from(users)
    .where(eq(users.username, username))
    .limit(1);
  if (existing) {
    if (existing.role === 'admin') return;
    throw new Error(
      `BOOTSTRAP_ADMIN_USERNAME "${username}" already exists but is not an administrator. ` +
        'Choose another username or promote that account manually.',
    );
  }

  const now = new Date().toISOString();
  const row = {
    id: randomUUID(),
    username,
    displayName: credentials.username,
    email: credentials.email.toLowerCase(),
    passwordHash: hashPassword(credentials.password),
    role: 'admin',
    isActive: true,
    mustChangePassword: false,
    avatarColor: null,
    lastSeenAt: null,
    createdAt: now,
  };
  await app.db.insert(users).values(row);
  await createPersonalWorkspace(app.db, {
    id: row.id,
    displayName: row.displayName,
    createdAt: now,
  });
  app.log.info(`Bootstrapped administrator "${username}"`);
}

function redactDatabaseUrl(url: string): string {
  try {
    const parsed = new URL(url);
    if (parsed.password) parsed.password = '***';
    return parsed.toString();
  } catch {
    return 'invalid-url';
  }
}

let config: ReturnType<typeof loadConfig>;
try {
  config = loadConfig();
  config.spaDir = resolveSpaDir(config.spaDir);
  if (config.isProduction && !config.spaDir) {
    throw new Error(
      'Could not find the built SPA (apps/web/dist/index.html). Run "npm run build" or set SPA_DIR.',
    );
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}

const handle = createDb(config.databaseUrl, {
  max: config.dbPoolMax,
  connectionTimeoutMillis: config.dbConnectTimeoutMs,
  applicationName: 'pulseboard',
});

try {
  if (config.runMigrations) {
    await migrateWithLock(handle.pool, config.migrationsDir ?? undefined);
  }

  const { app } = await buildApp({
    config,
    db: handle,
    logger: {
      level: config.logLevel,
      redact: {
        paths: ['req.headers.cookie', 'req.headers.authorization', 'res.headers["set-cookie"]'],
        censor: '[redacted]',
      },
    },
  });

  app.log.info(
    {
      nodeEnv: config.nodeEnv,
      runMigrations: config.runMigrations,
      database: redactDatabaseUrl(config.databaseUrl),
      spaDir: config.spaDir,
      trustProxy: config.trustProxy,
    },
    'Pulseboard configuration loaded',
  );

  try {
    const removed = await pruneSessions(app.db);
    if (removed > 0) app.log.info({ removed }, 'Pruned expired sessions');
  } catch (error) {
    app.log.warn({ err: error }, 'Session prune failed (continuing)');
  }

  if (config.bootstrapAdmin) {
    if ((await countAdmins(app.db)) === 0) {
      await bootstrapAdmin(app, config.bootstrapAdmin);
    } else if (config.isProduction) {
      app.log.info('Skipping admin bootstrap: an administrator already exists');
    }
  }

  await app.listen({ port: config.port, host: config.host });
  app.log.info(`Pulseboard listening on http://${config.host}:${config.port}`);

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    app.log.info(`Received ${signal}, shutting down`);
    try {
      await app.close();
    } finally {
      await closeDb(handle);
      process.exit(0);
    }
  };

  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, () => {
      void shutdown(signal);
    });
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  await closeDb(handle);
  process.exit(1);
}
