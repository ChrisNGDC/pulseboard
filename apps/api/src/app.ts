import cookie from '@fastify/cookie';
import websocket from '@fastify/websocket';
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import { ZodError } from 'zod';
import { createDb, type DB } from './db/client';
import { HttpError } from './lib/errors';
import { RealtimeHub } from './realtime/hub';
import { realtimeRoutes } from './realtime/ws';
import { adminRoutes } from './routes/admin';
import { authRoutes } from './routes/auth';
import { boardRoutes } from './routes/boards';
import { cardMetaRoutes } from './routes/cardMeta';
import { cardRoutes } from './routes/cards';
import { checklistRoutes } from './routes/checklists';
import { listRoutes } from './routes/lists';
import { profileRoutes } from './routes/profile';
import { searchRoutes } from './routes/search';
import { boardShareRoutes, publicBoardRoutes } from './routes/shares';
import { invitePreviewRoutes, workspaceRoutes } from './routes/workspaces';
import './types';

export interface BuildAppOptions {
  /** SQLite path; ':memory:' is used by tests. */
  dbPath?: string;
  sessionSecret?: string;
  logger?: FastifyServerOptions['logger'];
  runMigrations?: boolean;
}

export interface BuiltApp {
  app: FastifyInstance;
  db: DB;
}

const DEFAULT_SECRET = 'pulseboard-local-dev-secret-do-not-use-in-production';

export async function buildApp(options: BuildAppOptions = {}): Promise<FastifyInstance> {
  const { db, sqlite } = createDb(options.dbPath ?? ':memory:', {
    runMigrations: options.runMigrations,
  });

  const app = Fastify({
    logger: options.logger ?? false,
    bodyLimit: 1_048_576,
  });

  app.decorate('db', db);
  app.decorate('sqlite', sqlite);
  app.decorate('hub', new RealtimeHub());
  app.decorate('sessionSecret', options.sessionSecret ?? process.env.SESSION_SECRET ?? DEFAULT_SECRET);
  app.decorateRequest('user', null);

  await app.register(cookie);
  await app.register(websocket);

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ZodError) {
      return reply.code(400).send({
        error: 'validation',
        message: 'Invalid request',
        issues: error.issues,
      });
    }

    if (error instanceof HttpError) {
      return reply.code(error.statusCode).send({
        error: error.code,
        message: error.message,
        ...error.details,
      });
    }

    const code = (error as { code?: string }).code;
    if (typeof code === 'string' && code.startsWith('SQLITE_CONSTRAINT')) {
      return reply.code(409).send({
        error: 'constraint',
        message: 'That value is already in use',
      });
    }

    request.log.error(error);
    return reply.code(500).send({
      error: 'internal',
      message: 'Something went wrong',
    });
  });

  app.setNotFoundHandler((_request, reply) => {
    reply.code(404).send({ error: 'not_found', message: 'Route not found' });
  });

  app.get('/api/health', async () => ({ ok: true, service: 'pulseboard-api' }));

  // Each registration below is an encapsulated plugin scope, so route-level
  // auth hooks only apply to the routes declared inside that scope.
  await app.register(async (scope) => invitePreviewRoutes(scope));
  await app.register(async (scope) => publicBoardRoutes(scope));
  await app.register(async (scope) => authRoutes(scope));
  await app.register(async (scope) => workspaceRoutes(scope));
  await app.register(async (scope) => boardShareRoutes(scope));
  await app.register(async (scope) => profileRoutes(scope));
  await app.register(async (scope) => searchRoutes(scope));
  await app.register(async (scope) => adminRoutes(scope));
  await app.register(async (scope) => boardRoutes(scope));
  await app.register(async (scope) => listRoutes(scope));
  await app.register(async (scope) => cardRoutes(scope));
  await app.register(async (scope) => cardMetaRoutes(scope));
  await app.register(async (scope) => checklistRoutes(scope));
  await app.register(async (scope) => realtimeRoutes(scope));

  app.addHook('onClose', async () => {
    sqlite.close();
  });

  return app;
}
