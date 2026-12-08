import { randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app';
import { loadConfig } from '../src/config';
import { closeDb, createDb } from '../src/db/client';
import { migrateWithLock } from '../src/db/migrate';

export const TEST_SECRET = 'test-session-secret-pulseboard-0123456789';

function resolveTestDatabaseUrl(): string {
  if (process.env.TEST_DATABASE_URL) return process.env.TEST_DATABASE_URL;
  // Accept DATABASE_URL only when it clearly points at a test database;
  // tests create and drop databases, so never let a dev/prod URL sneak in.
  const fallback = process.env.DATABASE_URL;
  if (fallback) {
    try {
      if (new URL(fallback).pathname.endsWith('_test')) return fallback;
    } catch {
      // Ignore malformed URLs and use the portable-local default below.
    }
  }
  return 'postgres://postgres@127.0.0.1:55432/pulseboard_test';
}

export const TEST_DATABASE_URL = resolveTestDatabaseUrl();

function databaseUrlFor(baseUrl: string, database: string): string {
  const url = new URL(baseUrl);
  url.pathname = `/${database}`;
  return url.toString();
}

async function dropDatabase(database: string): Promise<void> {
  const admin = createDb(TEST_DATABASE_URL, { max: 1, applicationName: 'pulseboard-test-teardown' });
  try {
    await admin.pool.query(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`);
  } finally {
    await closeDb(admin);
  }
}

/**
 * Builds an app backed by a throwaway Postgres database so test files can run
 * in parallel without sharing tables. The database is dropped when the app
 * closes. Tests therefore need a role that may CREATE DATABASE.
 */
export async function createTestApp(): Promise<FastifyInstance> {
  // The generated migration qualifies foreign keys as "public"."<table>", so
  // each test needs a real database rather than a schema on a shared one.
  const database = `pb_test_${randomBytes(6).toString('hex')}`;
  const url = databaseUrlFor(TEST_DATABASE_URL, database);

  const admin = createDb(TEST_DATABASE_URL, { max: 1, applicationName: 'pulseboard-test-setup' });
  try {
    await admin.pool.query(`CREATE DATABASE "${database}"`);
  } finally {
    await closeDb(admin);
  }

  const handle = createDb(url, {
    max: 5,
    applicationName: `pulseboard-test-${database}`,
  });

  try {
    await migrateWithLock(handle.pool);
  } catch (error) {
    await closeDb(handle);
    await dropDatabase(database).catch(() => {});
    throw error;
  }

  const config = loadConfig({
    ...process.env,
    NODE_ENV: 'test',
    DATABASE_URL: url,
    RUN_MIGRATIONS: 'false',
    SESSION_SECRET: TEST_SECRET,
    COOKIE_SECURE: 'false',
    TRUST_PROXY: 'false',
    PUBLIC_ORIGIN: '',
    RATE_LIMIT_MAX: '100000',
    RATE_LIMIT_ENABLED: 'false',
    SPA_DIR: '',
  });

  const { app } = await buildApp({ config, db: handle, logger: process.env.TEST_LOG ? true : false });

  app.addHook('onClose', async () => {
    await closeDb(handle);
    await dropDatabase(database);
  });

  await app.ready();
  return app;
}

export function extractCookie(res: { headers: Record<string, unknown> }): string {
  const raw = res.headers['set-cookie'];
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (!value) throw new Error('Expected a Set-Cookie header');
  return String(value).split(';')[0]!;
}

export interface TestUser {
  user: { id: string; username: string; displayName: string; createdAt: string };
  cookie: string;
}

export async function registerUser(
  app: FastifyInstance,
  username = 'alice',
  displayName = 'Alice Example',
  password = 'password123',
): Promise<TestUser> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/register',
    payload: { username, displayName, password },
  });
  if (res.statusCode !== 201) {
    throw new Error(`Registration failed (${res.statusCode}): ${res.body}`);
  }
  return {
    user: res.json().user,
    cookie: extractCookie(res),
  };
}

export interface TestAccount extends TestUser {
  user: TestUser['user'] & {
    email: string | null;
    role: 'admin' | 'user';
    mustChangePassword: boolean;
  };
}

/** Registration with the Phase 3 fields (email + optional invite token). */
export async function registerAccount(
  app: FastifyInstance,
  input: {
    username: string;
    displayName?: string;
    password?: string;
    email?: string;
    inviteToken?: string;
  },
): Promise<TestAccount> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/register',
    payload: {
      username: input.username,
      displayName: input.displayName ?? input.username,
      password: input.password ?? 'password123',
      ...(input.email ? { email: input.email } : {}),
      ...(input.inviteToken ? { inviteToken: input.inviteToken } : {}),
    },
  });
  if (res.statusCode !== 201) {
    throw new Error(`Registration failed (${res.statusCode}): ${res.body}`);
  }
  return { user: res.json().user, cookie: extractCookie(res) };
}

export async function createBoard(
  app: FastifyInstance,
  cookie: string,
  name = 'Test Board',
): Promise<{ id: string; name: string }> {
  return createBoardIn(app, cookie, { name });
}

export async function createBoardIn(
  app: FastifyInstance,
  cookie: string,
  input: { name: string; workspaceId?: string; visibility?: 'workspace' | 'private' },
): Promise<{ id: string; name: string; workspaceId: string; visibility: string }> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/boards',
    headers: { cookie },
    payload: input,
  });
  if (res.statusCode !== 201) throw new Error(`Board create failed: ${res.body}`);
  return res.json().board;
}

export async function createWorkspace(
  app: FastifyInstance,
  cookie: string,
  name = 'Team',
): Promise<{ id: string; name: string }> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/workspaces',
    headers: { cookie },
    payload: { name },
  });
  if (res.statusCode !== 201) throw new Error(`Workspace create failed: ${res.body}`);
  return res.json().workspace;
}

/** Invite an existing account by email; the API adds them immediately. */
export async function addMemberByEmail(
  app: FastifyInstance,
  cookie: string,
  workspaceId: string,
  email: string,
  role: 'admin' | 'editor' | 'commenter' | 'viewer',
): Promise<void> {
  const res = await app.inject({
    method: 'POST',
    url: `/api/workspaces/${workspaceId}/invites`,
    headers: { cookie },
    payload: { email, role },
  });
  if (res.statusCode !== 201) throw new Error(`Invite failed: ${res.body}`);
  if (!res.json().addedExisting) throw new Error(`Expected ${email} to join immediately`);
}

export async function createList(
  app: FastifyInstance,
  cookie: string,
  boardId: string,
  title: string,
): Promise<{ id: string; title: string; rank: string }> {
  const res = await app.inject({
    method: 'POST',
    url: `/api/boards/${boardId}/lists`,
    headers: { cookie },
    payload: { title },
  });
  if (res.statusCode !== 201) throw new Error(`List create failed: ${res.body}`);
  return res.json().list;
}

export async function createCard(
  app: FastifyInstance,
  cookie: string,
  listId: string,
  title: string,
  description = '',
): Promise<{ id: string; version: number; rank: string }> {
  const res = await app.inject({
    method: 'POST',
    url: `/api/lists/${listId}/cards`,
    headers: { cookie },
    payload: { title, description },
  });
  if (res.statusCode !== 201) throw new Error(`Card create failed: ${res.body}`);
  return res.json().card;
}

export async function getBoard(
  app: FastifyInstance,
  cookie: string,
  boardId: string,
): Promise<{
  board: { id: string; name: string };
  lists: Array<{ id: string; title: string; rank: string; cards: any[] }>;
  members: Array<{ id: string; displayName: string }>;
  labels: Array<{ id: string; boardId: string; name: string; color: string }>;
}> {
  const res = await app.inject({
    method: 'GET',
    url: `/api/boards/${boardId}`,
    headers: { cookie },
  });
  if (res.statusCode !== 200) throw new Error(`Board fetch failed: ${res.body}`);
  return res.json();
}
