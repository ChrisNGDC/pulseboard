import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import websocket from '@fastify/websocket';
import path from 'node:path';
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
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
import { cardMoveRoutes } from './routes/cardMoves';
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
    options: {
      maxPayload: 16 * 1024,
      verifyClient: (info, next) => {
        if (!config.publicOrigin || !info.origin) return next(true);
        if (info.origin === config.publicOrigin) return next(true);
        next(false, 403, 'Forbidden origin');
      },
    },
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
        // HSTS handles upgrades in production; forcing upgrade breaks local
        // production-mode runs served over http://127.0.0.1.
        upgradeInsecureRequests: null,
      },
    },
    hsts: config.isProduction
      ? { maxAge: 15_552_000, includeSubDomains: true, preload: false }
      : false,
    crossOriginEmbedderPolicy: false,
    xFrameOptions: { action: 'deny' },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  });

  if (config.rateLimitEnabled) {
    await app.register(rateLimit, {
      global: true,
      max: config.rateLimitMax,
      timeWindow: config.rateLimitWindow,
      allowList: (req) => req.url === '/healthz' || req.url === '/api/health',
    });
  }

  // Reject cross-origin state-changing requests when a public origin is known.
  app.addHook('onRequest', async (req, reply) => {
    if (!config.publicOrigin) return;
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return;
    const origin = req.headers.origin;
    if (!origin) return;
    if (origin !== config.publicOrigin) {
      req.log.warn({ origin, ip: req.ip }, 'Rejected cross-origin request');
      return reply.code(403).send({
        error: 'forbidden_origin',
        message: 'Cross-origin requests are not allowed',
      });
    }
  });

  app.addHook('onResponse', async (request, reply) => {
    if (reply.statusCode === 429) {
      request.log.warn({ ip: request.ip, url: request.url }, 'Rate limit exceeded');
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

  const health = async (
    _request: unknown,
    reply: { code: (status: number) => { send: (body: unknown) => unknown } },
  ) => {
    const startedAt = process.uptime();
    try {
      await Promise.race([
        handle.pool.query('SELECT 1'),
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error('health probe timed out')), 2_000).unref(),
        ),
      ]);
      return {
        ok: true,
        service: 'pulseboard-api',
        version: process.env.npm_package_version ?? '0.1.0',
        uptimeSeconds: Math.round(startedAt),
        db: 'up',
      };
    } catch {
      return reply.code(503).send({
        ok: false,
        service: 'pulseboard-api',
        version: process.env.npm_package_version ?? '0.1.0',
        uptimeSeconds: Math.round(startedAt),
        db: 'down',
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
  await app.register(async (scope) => cardMoveRoutes(scope));
  await app.register(async (scope) => cardMetaRoutes(scope));
  await app.register(async (scope) => checklistRoutes(scope));
  await app.register(async (scope) => realtimeRoutes(scope));

  if (config.spaDir) {
    const assetsDir = `${path.sep}assets${path.sep}`;
    await app.register(fastifyStatic, {
      root: config.spaDir,
      wildcard: true,
      index: ['index.html'],
      maxAge: 0,
      setHeaders: (res, filePath) => {
        if (filePath.includes(assetsDir)) {
          res.header(
            'Cache-Control',
            config.isProduction ? 'public, max-age=31536000, immutable' : 'no-cache',
          );
        } else {
          // index.html must always be revalidated so deploys roll out cleanly.
          res.header('Cache-Control', 'no-store');
        }
      },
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
