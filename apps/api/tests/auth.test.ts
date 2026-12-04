import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, extractCookie, registerUser } from './helpers';

let app: FastifyInstance;

beforeEach(async () => {
  app = await createTestApp();
});

afterEach(async () => {
  await app.close();
});

describe('auth', () => {
  it('registers a user, sets an httpOnly cookie and resolves /api/me', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { username: 'alice', displayName: 'Alice', password: 'password123' },
    });

    expect(res.statusCode).toBe(201);
    expect(res.json().user).toMatchObject({
      username: 'alice',
      displayName: 'Alice',
      createdAt: expect.any(String),
    });
    const setCookie = String(res.headers['set-cookie']);
    expect(setCookie).toContain('pb_session=');
    expect(setCookie.toLowerCase()).toContain('httponly');

    const cookie = extractCookie(res);
    const me = await app.inject({ method: 'GET', url: '/api/me', headers: { cookie } });
    expect(me.statusCode).toBe(200);
    expect(me.json().user.username).toBe('alice');
  });

  it('rejects duplicate usernames (case-insensitive)', async () => {
    await registerUser(app, 'alice');
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { username: 'ALICE', displayName: 'Another Alice', password: 'password123' },
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toBe('username_taken');
  });

  it('logs in case-insensitively and rejects wrong passwords', async () => {
    await registerUser(app, 'alice', 'Alice', 'correct-horse');

    const bad = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'alice', password: 'wrong-password' },
    });
    expect(bad.statusCode).toBe(401);

    const good = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'ALICE', password: 'correct-horse' },
    });
    expect(good.statusCode).toBe(200);
    expect(good.json().user.displayName).toBe('Alice');
  });

  it('invalidates the session on logout', async () => {
    const { cookie } = await registerUser(app);

    const logout = await app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { cookie },
    });
    expect(logout.statusCode).toBe(200);

    const me = await app.inject({ method: 'GET', url: '/api/me', headers: { cookie } });
    expect(me.statusCode).toBe(401);
  });

  it('rejects unauthenticated and malformed requests', async () => {
    const me = await app.inject({ method: 'GET', url: '/api/me' });
    expect(me.statusCode).toBe(401);

    const invalid = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { username: 'x', displayName: '', password: 'short' },
    });
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json().error).toBe('validation');
  });

  it('rejects a tampered session cookie', async () => {
    const { cookie } = await registerUser(app);
    const tampered = `${cookie.slice(0, -2)}xx`;
    const me = await app.inject({ method: 'GET', url: '/api/me', headers: { cookie: tampered } });
    expect(me.statusCode).toBe(401);
  });
});
