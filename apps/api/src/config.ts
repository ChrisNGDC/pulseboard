import { z } from 'zod';

const booleanish = z
  .string()
  .optional()
  .transform((value, ctx) => {
    if (value === undefined || value === '') return undefined;
    if (['1', 'true', 'yes', 'on'].includes(value.toLowerCase())) return true;
    if (['0', 'false', 'no', 'off'].includes(value.toLowerCase())) return false;
    ctx.addIssue({ code: 'custom', message: 'must be a boolean (1/0, true/false)' });
    return z.NEVER;
  });

const positiveInt = (fallback: number) =>
  z
    .string()
    .optional()
    .transform((value) => (value === undefined || value === '' ? fallback : Number(value)))
    .refine((value) => Number.isInteger(value) && value > 0, 'must be a positive integer');

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.string().optional(),
    API_PORT: z.string().optional(),
    HOST: z.string().optional(),
    API_HOST: z.string().optional(),
    DATABASE_URL: z.string().optional(),
    DIRECT_DATABASE_URL: z.string().optional(),
    SESSION_SECRET: z.string().optional(),
    PUBLIC_ORIGIN: z.string().optional(),
    COOKIE_SECURE: booleanish,
    TRUST_PROXY: z.string().optional(),
    RUN_MIGRATIONS: booleanish,
    DB_POOL_MAX: positiveInt(5),
    DB_CONNECT_TIMEOUT_MS: positiveInt(10_000),
    DB_STATEMENT_TIMEOUT_MS: positiveInt(15_000),
    LOG_LEVEL: z.string().default('info'),
    SPA_DIR: z.string().optional(),
    MIGRATIONS_DIR: z.string().optional(),
    BOOTSTRAP_ADMIN_USERNAME: z.string().optional(),
    BOOTSTRAP_ADMIN_EMAIL: z.string().optional(),
    BOOTSTRAP_ADMIN_PASSWORD: z.string().optional(),
    RATE_LIMIT_MAX: positiveInt(300),
    RATE_LIMIT_WINDOW: z.string().default('1 minute'),
    RATE_LIMIT_ENABLED: booleanish,
  })
  .superRefine((env, ctx) => {
    const production = env.NODE_ENV === 'production';
    if (!production) return;

    if (!env.DATABASE_URL) {
      ctx.addIssue({
        code: 'custom',
        path: ['DATABASE_URL'],
        message: 'DATABASE_URL is required in production',
      });
    }
    if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32) {
      ctx.addIssue({
        code: 'custom',
        path: ['SESSION_SECRET'],
        message: 'SESSION_SECRET must be at least 32 characters in production',
      });
    }
    if (!env.PUBLIC_ORIGIN) {
      ctx.addIssue({
        code: 'custom',
        path: ['PUBLIC_ORIGIN'],
        message: 'PUBLIC_ORIGIN is required in production (e.g. https://app.example.com)',
      });
    } else if (!isHttpsOrigin(env.PUBLIC_ORIGIN)) {
      const localHttp = /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(
        env.PUBLIC_ORIGIN,
      );
      if (!localHttp) {
        ctx.addIssue({
          code: 'custom',
          path: ['PUBLIC_ORIGIN'],
          message: 'PUBLIC_ORIGIN must use https in production (http is allowed for loopback only)',
        });
      }
    }
  })
  .superRefine((env, ctx) => {
    const parts = [
      env.BOOTSTRAP_ADMIN_USERNAME,
      env.BOOTSTRAP_ADMIN_EMAIL,
      env.BOOTSTRAP_ADMIN_PASSWORD,
    ];
    const set = parts.filter(Boolean).length;
    if (set !== 0 && set !== 3) {
      ctx.addIssue({
        code: 'custom',
        path: ['BOOTSTRAP_ADMIN_USERNAME'],
        message:
          'Set all three BOOTSTRAP_ADMIN_USERNAME/EMAIL/PASSWORD variables, or none of them',
      });
    }
  });

function isHttpsOrigin(value: string): boolean {
  return /^https:\/\//.test(value);
}

export interface BootstrapAdmin {
  username: string;
  email: string;
  password: string;
}

export interface AppConfig {
  nodeEnv: 'development' | 'test' | 'production';
  isProduction: boolean;
  port: number;
  host: string;
  databaseUrl: string;
  directDatabaseUrl: string;
  sessionSecret: string;
  publicOrigin: string | null;
  cookieSecure: boolean;
  trustProxy: boolean | string;
  runMigrations: boolean;
  dbPoolMax: number;
  dbConnectTimeoutMs: number;
  dbStatementTimeoutMs: number;
  logLevel: string;
  spaDir: string | null;
  migrationsDir: string | null;
  bootstrapAdmin: BootstrapAdmin | null;
  rateLimitMax: number;
  rateLimitWindow: string;
  rateLimitEnabled: boolean;
}

const DEV_DATABASE_URL = 'postgres://postgres@127.0.0.1:55432/pulseboard_dev';
const DEV_SESSION_SECRET = 'pulseboard-local-dev-secret-do-not-use-in-production';

function parseTrustProxy(value: string | undefined): boolean | string {
  if (value === undefined || value === '') return false;
  if (['1', 'true', 'yes', 'on'].includes(value.toLowerCase())) return true;
  if (['0', 'false', 'no', 'off'].includes(value.toLowerCase())) return false;
  const hops = Number(value);
  return Number.isInteger(hops) && hops >= 0 ? value : true;
}

export function loadConfig(source: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${details}`);
  }

  const env = parsed.data;
  const isProduction = env.NODE_ENV === 'production';
  const port = Number(env.PORT ?? env.API_PORT ?? 3001);
  if (!Number.isInteger(port) || port <= 0) {
    throw new Error('PORT must be a positive integer');
  }

  const publicOrigin = env.PUBLIC_ORIGIN
    ? env.PUBLIC_ORIGIN.replace(/\/+$/, '')
    : null;

  return {
    nodeEnv: env.NODE_ENV,
    isProduction,
    port,
    host: env.HOST ?? env.API_HOST ?? (isProduction ? '0.0.0.0' : '127.0.0.1'),
    databaseUrl: env.DATABASE_URL ?? DEV_DATABASE_URL,
    directDatabaseUrl: env.DIRECT_DATABASE_URL ?? env.DATABASE_URL ?? DEV_DATABASE_URL,
    sessionSecret: env.SESSION_SECRET ?? DEV_SESSION_SECRET,
    publicOrigin,
    cookieSecure: env.COOKIE_SECURE ?? isProduction,
    trustProxy: parseTrustProxy(env.TRUST_PROXY),
    runMigrations: env.RUN_MIGRATIONS ?? isProduction,
    dbPoolMax: Number(env.DB_POOL_MAX),
    dbConnectTimeoutMs: Number(env.DB_CONNECT_TIMEOUT_MS),
    dbStatementTimeoutMs: Number(env.DB_STATEMENT_TIMEOUT_MS),
    logLevel: env.LOG_LEVEL,
    spaDir: env.SPA_DIR ?? null,
    migrationsDir: env.MIGRATIONS_DIR ?? null,
    bootstrapAdmin:
      env.BOOTSTRAP_ADMIN_USERNAME && env.BOOTSTRAP_ADMIN_EMAIL && env.BOOTSTRAP_ADMIN_PASSWORD
        ? {
            username: env.BOOTSTRAP_ADMIN_USERNAME,
            email: env.BOOTSTRAP_ADMIN_EMAIL,
            password: env.BOOTSTRAP_ADMIN_PASSWORD,
          }
        : null,
    rateLimitMax: Number(env.RATE_LIMIT_MAX),
    rateLimitWindow: env.RATE_LIMIT_WINDOW,
    rateLimitEnabled: env.RATE_LIMIT_ENABLED ?? true,
  };
}
