import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import websocket from '@fastify/websocket';
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import { sql } from 'drizzle-orm';
import { ZodError } from 'zod';
import { loadConfig, type AppConfig } from './config';
import { createDb, type DbHandle } from './db/client';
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
  config?: AppConfig;
  logger?: FastifyServerOptions['logger'];
  /** Pre-built database handle. When omitted, one is created from config. */
  db?: DbHandle;
}

export interface BuiltApp {
  app: FastifyInstance;
  db: DbHandle;
}

type PgError = Error & { code?: string };

function pgErrorStatus(code: string | undefined): { status: number; error: string; message: string } | null {
  switch (code) {
    case '23505':
      return { status: 409, error: 'constraint', message: 'That value is already in use' };
    case '23503':
      return {
        status: 409,
        error: 'constraint',
        message: 'That change conflicts with related data',
      };
    case '23514':
      return { status: 400, error: 'constraint', message: 'That value is not allowed' };
    case '22001':
      return { status: 400, error: 'validation', message: 'A value is too long' };
    default:
      return null;
  }
}

export async function buildApp(options: BuildAppOptions = {}): Promise<BuiltApp> {
  const config = options.config ?? loadConfig();
  const handle =
    options.db ??
    createDb(config.databaseUrl, {
      max: config.dbPoolMax,
      connectionTimeoutMillis: config.dbConnectTimeoutMs,
      applicationName: 'pulseboard',
    });

  const app = Fastify({
    logger: options.logger ?? false,
    bodyLimit: 1_048_576,
    trustProxy: config.trustProxy,
  });

  app.decorate('db', handle.db);
  app.decorate('pgPool', handle.pool);
  app.decorate('hub', new RealtimeHub());
  app.decorate('config', config);
  app.decorate('sessionSecret', config.sessionSecret);
  app.decorateRequest('user', null);

  await app.register(cookie);
  await app.register(websocket, {
    options: { maxPayload: 64 * 1024 },
  });
  await app.register(helmet, {
    global: true,
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'blob:'],
        fontSrc: ["'self'", 'data:'],
        connectSrc: ["'self'", 'ws:', 'wss:'],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
      },
    },
    hsts: config.isProduction
      ? { maxAge: 15_552_000, includeSubDomains: true, preload: false }
      : false,
    crossOriginEmbedderPolicy: false,
  });

  await app.register(rateLimit, {
    global: true,
    max: config.rateLimitMax,
    timeWindow: config.rateLimitWindow,
    allowList: (req) => req.url === '/healthz' || req.url === '/api/health',
  });

  // Reject cross-origin state-changing requests when a public origin is known.
  app.addHook('onRequest', async (req, reply) => {
    if (!config.publicOrigin) return;
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return;
    const origin = req.headers.origin;
    if (!origin) return;
    if (origin !== config.publicOrigin) {
      return reply.code(403).send({
        error: 'forbidden_origin',
        message: 'Cross-origin requests are not allowed',
      });
    }
  });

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

    const status = (error as { statusCode?: number }).statusCode;
    if (typeof status === 'number' && status >= 400 && status < 500) {
      return reply.code(status).send({
        error: 'request',
        message: (error as Error).message || 'Invalid request',
      });
    }

    const mapped = pgErrorStatus((error as PgError).code);
    if (mapped) {
      return reply.code(mapped.status).send({ error: mapped.error, message: mapped.message });
    }

    request.log.error(error);
    return reply.code(500).send({
      error: 'internal',
      message: 'Something went wrong',
    });
  });

  const health = async (_request: unknown, reply: { code: (status: number) => { send: (body: unknown) => unknown } }) => {
    try {
      await handle.db.execute(sql`SELECT 1`);
      return { ok: true, service: 'pulseboard-api' };
    } catch {
      return reply.code(503).send({
        ok: false,
        service: 'pulseboard-api',
        error: 'database_unavailable',
      });
    }
  };

  app.get('/api/health', health);
  app.get('/healthz', health);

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

  if (config.spaDir) {
    await app.register(fastifyStatic, {
      root: config.spaDir,
      wildcard: true,
      index: ['index.html'],
      maxAge: config.isProduction ? '1h' : 0,
    });
  }

  app.setNotFoundHandler((request, reply) => {
    const url = request.raw.url ?? '';
    if (
      request.method === 'GET' &&
      config.spaDir &&
      !url.startsWith('/api') &&
      !url.startsWith('/ws') &&
      (request.headers.accept ?? '').includes('text/html')
    ) {
      return reply.sendFile('index.html');
    }
    reply.code(404).send({ error: 'not_found', message: 'Route not found' });
  });

  app.addHook('onClose', async () => {
    if (!options.db) {
      await handle.pool.end();
    }
  });

  return { app, db: handle };
}
