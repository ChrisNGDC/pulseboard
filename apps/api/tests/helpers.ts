import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app';

export const TEST_SECRET = 'test-session-secret';

export async function createTestApp(): Promise<FastifyInstance> {
  const app = await buildApp({
    dbPath: ':memory:',
    sessionSecret: TEST_SECRET,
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

export async function createBoard(
  app: FastifyInstance,
  cookie: string,
  name = 'Test Board',
): Promise<{ id: string; name: string }> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/boards',
    headers: { cookie },
    payload: { name },
  });
  if (res.statusCode !== 201) throw new Error(`Board create failed: ${res.body}`);
  return res.json().board;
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
