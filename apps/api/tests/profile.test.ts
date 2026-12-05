import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createWorkspace, createTestApp, registerAccount } from './helpers';

let app: FastifyInstance;

beforeEach(async () => {
  app = await createTestApp();
});

afterEach(async () => {
  await app.close();
});

describe('profile settings', () => {
  it('updates display name, email and avatar colour', async () => {
    const ana = await registerAccount(app, {
      username: 'ana',
      displayName: 'Ana',
      email: 'ana@example.com',
    });
    const other = await registerAccount(app, {
      username: 'ben',
      displayName: 'Ben',
      email: 'ben@example.com',
    });

    const updated = await app.inject({
      method: 'PATCH',
      url: '/api/profile',
      headers: { cookie: ana.cookie },
      payload: {
        displayName: 'Ana Lima',
        email: 'ana.lima@example.com',
        avatarColor: '#f472b6',
      },
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json().user.displayName).toBe('Ana Lima');
    expect(updated.json().user.email).toBe('ana.lima@example.com');
    expect(updated.json().user.avatarColor).toBe('#f472b6');

    const me = await app.inject({
      method: 'GET',
      url: '/api/me',
      headers: { cookie: ana.cookie },
    });
    expect(me.json().user.displayName).toBe('Ana Lima');

    const duplicate = await app.inject({
      method: 'PATCH',
      url: '/api/profile',
      headers: { cookie: other.cookie },
      payload: { email: 'ana.lima@example.com' },
    });
    expect(duplicate.statusCode).toBe(400);

    const cleared = await app.inject({
      method: 'PATCH',
      url: '/api/profile',
      headers: { cookie: other.cookie },
      payload: { email: null, avatarColor: null },
    });
    expect(cleared.statusCode).toBe(200);
    expect(cleared.json().user.email).toBeNull();
    expect(cleared.json().user.avatarColor).toBeNull();
  });

  it('accepts pending invites when the profile email is added later', async () => {
    const admin = await registerAccount(app, {
      username: 'root',
      email: 'root@example.com',
    });
    const ben = await registerAccount(app, { username: 'ben' });
    const team = await createWorkspace(app, admin.cookie, 'Later team');
    const invite = await app.inject({
      method: 'POST',
      url: `/api/workspaces/${team.id}/invites`,
      headers: { cookie: admin.cookie },
      payload: { email: 'ben@example.com', role: 'commenter' },
    });
    expect(invite.statusCode).toBe(201);

    const update = await app.inject({
      method: 'PATCH',
      url: '/api/profile',
      headers: { cookie: ben.cookie },
      payload: { email: 'ben@example.com' },
    });
    expect(update.statusCode).toBe(200);

    const workspaces = await app.inject({
      method: 'GET',
      url: '/api/workspaces',
      headers: { cookie: ben.cookie },
    });
    expect(
      workspaces.json().workspaces.find((row: { id: string }) => row.id === team.id).role,
    ).toBe('commenter');
  });

  it('requires the current password and rejects reusing it', async () => {
    const ana = await registerAccount(app, { username: 'ana' });
    const wrong = await app.inject({
      method: 'POST',
      url: '/api/auth/change-password',
      headers: { cookie: ana.cookie },
      payload: { currentPassword: 'nope', newPassword: 'another-password' },
    });
    expect(wrong.statusCode).toBe(401);

    const same = await app.inject({
      method: 'POST',
      url: '/api/auth/change-password',
      headers: { cookie: ana.cookie },
      payload: { currentPassword: 'password123', newPassword: 'password123' },
    });
    expect(same.statusCode).toBe(400);

    const tooShort = await app.inject({
      method: 'POST',
      url: '/api/auth/change-password',
      headers: { cookie: ana.cookie },
      payload: { currentPassword: 'password123', newPassword: 'short' },
    });
    expect(tooShort.statusCode).toBe(400);

    const changed = await app.inject({
      method: 'POST',
      url: '/api/auth/change-password',
      headers: { cookie: ana.cookie },
      payload: { currentPassword: 'password123', newPassword: 'brand-new-password' },
    });
    expect(changed.statusCode).toBe(200);

    const oldLogin = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'ana', password: 'password123' },
    });
    expect(oldLogin.statusCode).toBe(401);
    const newLogin = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'ana', password: 'brand-new-password' },
    });
    expect(newLogin.statusCode).toBe(200);
  });
});
