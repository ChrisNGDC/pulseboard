import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { buildApp } from './app';
import { loadConfig } from './config';
import { closeDb, createDb } from './db/client';
import { migrateWithLock } from './db/migrate';
import { countUsers, createPersonalWorkspace } from './lib/accounts';
import { hashPassword } from './lib/password';
import { users } from './db/schema';
import { eq } from 'drizzle-orm';

function resolveSpaDir(configured: string | null): string | null {
  if (configured) return path.resolve(configured);
  const candidates = [
    path.resolve(process.cwd(), 'apps/web/dist'),
    path.resolve(process.cwd(), 'dist/public'),
    path.resolve(process.cwd(), 'public'),
  ];
  return candidates.find((candidate) => existsSync(path.join(candidate, 'index.html'))) ?? null;
}

async function bootstrapAdmin(
  app: Awaited<ReturnType<typeof buildApp>>['app'],
  credentials: { username: string; email: string; password: string },
): Promise<void> {
  const username = credentials.username.toLowerCase();
  const [existing] = await app.db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.username, username))
    .limit(1);
  if (existing) return;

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

const config = loadConfig();
config.spaDir = resolveSpaDir(config.spaDir);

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
    logger: { level: config.logLevel },
  });

  if (config.bootstrapAdmin) {
    if ((await countUsers(app.db)) === 0) {
      await bootstrapAdmin(app, config.bootstrapAdmin);
    } else if (config.isProduction) {
      app.log.info('Skipping admin bootstrap: the instance already has users');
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
