import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { users } from '../src/db/schema';
import {
  createBoard,
  createTestApp,
  extractCookie,
  createWorkspace,
  registerAccount,
} from './helpers';

let app: FastifyInstance;

beforeEach(async () => {
  app = await createTestApp();
});

afterEach(async () => {
  await app.close();
});

async function adminAndUser() {
  const admin = await registerAccount(app, {
    username: 'root',
    displayName: 'Root Admin',
    email: 'root@example.com',
  });
  const ben = await registerAccount(app, {
    username: 'ben',
    displayName: 'Ben User',
    email: 'ben@example.com',
  });
  return { admin, ben };
}

const asAdmin = (cookie: string) => ({ cookie });

describe('global administration', () => {
  it('makes the first account an admin and denies admin APIs to normal users', async () => {
    const { admin, ben } = await adminAndUser();
    expect(admin.user.role).toBe('admin');
    expect(ben.user.role).toBe('user');

    for (const path of ['/api/admin/stats', '/api/admin/users', '/api/admin/settings']) {
      const res = await app.inject({
        method: 'GET',
        url: path,
        headers: asAdmin(ben.cookie),
      });
      expect(res.statusCode).toBe(403);
    }

    const create = await app.inject({
      method: 'POST',
      url: '/api/admin/users',
      headers: asAdmin(ben.cookie),
      payload: { username: 'sneaky', displayName: 'Sneaky' },
    });
    expect(create.statusCode).toBe(403);

    const settings = await app.inject({
      method: 'PATCH',
      url: '/api/admin/settings',
      headers: asAdmin(ben.cookie),
      payload: { signupMode: 'closed' },
    });
    expect(settings.statusCode).toBe(403);

    const stats = await app.inject({
      method: 'GET',
      url: '/api/admin/stats',
      headers: asAdmin(admin.cookie),
    });
    expect(stats.statusCode).toBe(200);
    const value = stats.json().stats;
    expect(value.users).toBe(2);
    expect(value.activeUsers).toBe(2);
    expect(value.workspaces).toBeGreaterThanOrEqual(2);
    expect(value.boards).toBe(0);
    expect(value.databaseBytes).toBeGreaterThan(0);
    expect(value.uptimeSeconds).toBeGreaterThanOrEqual(0);
  });

  it('creates accounts with a temporary password that must be changed before use', async () => {
    const { admin } = await adminAndUser();
    const created = await app.inject({
      method: 'POST',
      url: '/api/admin/users',
      headers: asAdmin(admin.cookie),
      payload: { username: 'cara', displayName: 'Cara New', email: 'cara@example.com' },
    });
    expect(created.statusCode).toBe(201);
    const tempPassword = created.json().tempPassword as string;
    expect(tempPassword.length).toBeGreaterThanOrEqual(8);
    expect(created.json().user.mustChangePassword).toBe(true);

    const login = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'cara', password: tempPassword },
    });
    expect(login.statusCode).toBe(200);
    const cookie = extractCookie(login);

    const blocked = await app.inject({
      method: 'GET',
      url: '/api/boards',
      headers: { cookie },
    });
    expect(blocked.statusCode).toBe(403);
    expect(blocked.json().error).toBe('password_change_required');

    const me = await app.inject({
      method: 'GET',
      url: '/api/me',
      headers: { cookie },
    });
    expect(me.statusCode).toBe(200);
    expect(me.json().user.mustChangePassword).toBe(true);

    const wrongCurrent = await app.inject({
      method: 'POST',
      url: '/api/auth/change-password',
      headers: { cookie },
      payload: { currentPassword: 'wrong-password', newPassword: 'newpassword123' },
    });
    expect(wrongCurrent.statusCode).toBe(401);

    const changed = await app.inject({
      method: 'POST',
      url: '/api/auth/change-password',
      headers: { cookie },
      payload: { currentPassword: tempPassword, newPassword: 'newpassword123' },
    });
    expect(changed.statusCode).toBe(200);
    expect(changed.json().user.mustChangePassword).toBe(false);

    const allowed = await app.inject({
      method: 'GET',
      url: '/api/boards',
      headers: { cookie },
    });
    expect(allowed.statusCode).toBe(200);

    const oldLogin = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'cara', password: tempPassword },
    });
    expect(oldLogin.statusCode).toBe(401);
    const newLogin = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'cara', password: 'newpassword123' },
    });
    expect(newLogin.statusCode).toBe(200);
  });

  it('searches, sorts and paginates the user directory', async () => {
    const { admin } = await adminAndUser();
    await registerAccount(app, { username: 'zoe', displayName: 'Zoe', email: 'zoe@example.com' });
    await registerAccount(app, { username: 'amy', displayName: 'Amy', email: 'amy@example.com' });

    const search = await app.inject({
      method: 'GET',
      url: '/api/admin/users?q=zoe',
      headers: asAdmin(admin.cookie),
    });
    expect(search.statusCode).toBe(200);
    expect(search.json().total).toBe(1);
    expect(search.json().users[0].username).toBe('zoe');

    const byName = await app.inject({
      method: 'GET',
      url: '/api/admin/users?sort=displayName&pageSize=100',
      headers: asAdmin(admin.cookie),
    });
    const names = byName.json().users.map((row: { displayName: string }) => row.displayName);
    expect(names).toEqual([...names].sort((a: string, b: string) => a.localeCompare(b)));

    const page = await app.inject({
      method: 'GET',
      url: '/api/admin/users?pageSize=1&page=2&sort=username',
      headers: asAdmin(admin.cookie),
    });
    expect(page.json().page).toBe(2);
    expect(page.json().pageSize).toBe(1);
    expect(page.json().users).toHaveLength(1);
    expect(page.json().total).toBe(4);
  });

  it('edits, deactivates and reactivates accounts', async () => {
    const { admin, ben } = await adminAndUser();

    const edit = await app.inject({
      method: 'PATCH',
      url: `/api/admin/users/${ben.user.id}`,
      headers: asAdmin(admin.cookie),
      payload: { displayName: 'Benjamin', email: 'benjamin@example.com' },
    });
    expect(edit.statusCode).toBe(200);
    expect(edit.json().user.displayName).toBe('Benjamin');
    expect(edit.json().user.email).toBe('benjamin@example.com');

    const selfDeactivate = await app.inject({
      method: 'PATCH',
      url: `/api/admin/users/${admin.user.id}`,
      headers: asAdmin(admin.cookie),
      payload: { isActive: false },
    });
    expect(selfDeactivate.statusCode).toBe(400);

    const deactivate = await app.inject({
      method: 'PATCH',
      url: `/api/admin/users/${ben.user.id}`,
      headers: asAdmin(admin.cookie),
      payload: { isActive: false },
    });
    expect(deactivate.statusCode).toBe(200);
    expect(deactivate.json().user.isActive).toBe(false);

    const staleSession = await app.inject({
      method: 'GET',
      url: '/api/me',
      headers: { cookie: ben.cookie },
    });
    expect(staleSession.statusCode).toBe(401);
    const blockedLogin = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'ben', password: 'password123' },
    });
    expect(blockedLogin.statusCode).toBe(403);

    const reactivate = await app.inject({
      method: 'PATCH',
      url: `/api/admin/users/${ben.user.id}`,
      headers: asAdmin(admin.cookie),
      payload: { isActive: true },
    });
    expect(reactivate.statusCode).toBe(200);
    const login = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'ben', password: 'password123' },
    });
    expect(login.statusCode).toBe(200);
  });

  it('resets passwords to a new temporary password and ends existing sessions', async () => {
    const { admin, ben } = await adminAndUser();
    const reset = await app.inject({
      method: 'POST',
      url: `/api/admin/users/${ben.user.id}/reset-password`,
      headers: asAdmin(admin.cookie),
    });
    expect(reset.statusCode).toBe(200);
    const tempPassword = reset.json().tempPassword as string;
    expect(reset.json().user.mustChangePassword).toBe(true);

    const stale = await app.inject({
      method: 'GET',
      url: '/api/me',
      headers: { cookie: ben.cookie },
    });
    expect(stale.statusCode).toBe(401);

    const oldPassword = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'ben', password: 'password123' },
    });
    expect(oldPassword.statusCode).toBe(401);

    const tempLogin = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'ben', password: tempPassword },
    });
    expect(tempLogin.statusCode).toBe(200);
    expect(tempLogin.json().user.mustChangePassword).toBe(true);
  });

  it('deletes accounts by transferring or deleting their content', async () => {
    const { admin, ben } = await adminAndUser();
    const benBoard = await createBoard(app, ben.cookie, 'Ben board');

    const transfer = await app.inject({
      method: 'DELETE',
      url: `/api/admin/users/${ben.user.id}`,
      headers: asAdmin(admin.cookie),
      payload: { action: 'transfer', transferToUserId: admin.user.id },
    });
    expect(transfer.statusCode).toBe(200);

    const [owner] = await app.db
      .select()
      .from(users)
      .where(eq(users.id, admin.user.id))
      .limit(1);
    expect(owner).toBeTruthy();
    const [gone] = await app.db.select().from(users).where(eq(users.id, ben.user.id)).limit(1);
    expect(gone).toBeUndefined();

    const transferred = await app.inject({
      method: 'GET',
      url: `/api/boards/${benBoard.id}`,
      headers: asAdmin(admin.cookie),
    });
    expect(transferred.statusCode).toBe(200);
    expect(transferred.json().board.ownerId).toBe(admin.user.id);

    const cara = await registerAccount(app, {
      username: 'cara',
      email: 'cara@example.com',
    });
    const caraTeam = await createWorkspace(app, cara.cookie, 'Cara team');
    const caraBoard = await createBoard(app, cara.cookie, 'Cara board');
    const remove = await app.inject({
      method: 'DELETE',
      url: `/api/admin/users/${cara.user.id}`,
      headers: asAdmin(admin.cookie),
      payload: { action: 'delete' },
    });
    expect(remove.statusCode, remove.body).toBe(200);
    expect(
      (
        await app.inject({
          method: 'GET',
          url: `/api/boards/${caraBoard.id}`,
          headers: asAdmin(admin.cookie),
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await app.inject({
          method: 'GET',
          url: `/api/workspaces/${caraTeam.id}`,
          headers: asAdmin(admin.cookie),
        })
      ).statusCode,
    ).toBe(404);

    const self = await app.inject({
      method: 'DELETE',
      url: `/api/admin/users/${admin.user.id}`,
      headers: asAdmin(admin.cookie),
      payload: { action: 'delete' },
    });
    expect(self.statusCode).toBe(400);
  });

  it('applies open, invite-only and closed signup policies', async () => {
    const { admin } = await adminAndUser();
    const setMode = async (signupMode: string) => {
      const res = await app.inject({
        method: 'PATCH',
        url: '/api/admin/settings',
        headers: asAdmin(admin.cookie),
        payload: { signupMode },
      });
      expect(res.statusCode).toBe(200);
      return res;
    };

    await setMode('closed');
    const config = await app.inject({ method: 'GET', url: '/api/auth/config' });
    expect(config.json().signupMode).toBe('closed');
    expect(config.json().registrationOpen).toBe(false);
    const closed = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { username: 'cara', displayName: 'Cara', password: 'password123' },
    });
    expect(closed.statusCode).toBe(403);

    await setMode('invite_only');
    const noInvite = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: {
        username: 'cara',
        displayName: 'Cara',
        password: 'password123',
        email: 'cara@example.com',
      },
    });
    expect(noInvite.statusCode).toBe(403);

    const team = await createWorkspace(app, admin.cookie, 'Invite team');
    const invite = await app.inject({
      method: 'POST',
      url: `/api/workspaces/${team.id}/invites`,
      headers: asAdmin(admin.cookie),
      payload: { role: 'editor', maxUses: 5 },
    });
    const token = invite.json().invite.token as string;
    const withInvite = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: {
        username: 'cara',
        displayName: 'Cara',
        password: 'password123',
        email: 'cara@example.com',
        inviteToken: token,
      },
    });
    expect(withInvite.statusCode).toBe(201);

    const pending = await app.inject({
      method: 'POST',
      url: `/api/workspaces/${team.id}/invites`,
      headers: asAdmin(admin.cookie),
      payload: { email: 'dora@example.com', role: 'viewer' },
    });
    expect(pending.statusCode).toBe(201);
    const emailInviteOnly = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: {
        username: 'dora',
        displayName: 'Dora',
        password: 'password123',
        email: 'dora@example.com',
      },
    });
    expect(emailInviteOnly.statusCode).toBe(201);

    await setMode('open');
    const open = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: {
        username: 'frank',
        displayName: 'Frank',
        password: 'password123',
        email: 'frank@example.com',
      },
    });
    expect(open.statusCode).toBe(201);
  });
});
