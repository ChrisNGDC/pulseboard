import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { invites } from '../src/db/schema';
import {
  addMemberByEmail,
  createTestApp,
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

async function base() {
  const root = await registerAccount(app, { username: 'root', email: 'root@example.com' });
  const ana = await registerAccount(app, {
    username: 'ana',
    displayName: 'Ana Owner',
    email: 'ana@example.com',
  });
  const team = await createWorkspace(app, ana.cookie, 'Team');
  return { root, ana, team };
}

async function createInvite(
  cookie: string,
  workspaceId: string,
  payload: Record<string, unknown>,
) {
  const res = await app.inject({
    method: 'POST',
    url: `/api/workspaces/${workspaceId}/invites`,
    headers: { cookie },
    payload,
  });
  expect(res.statusCode).toBe(201);
  return res.json() as {
    invite: { id: string; token: string; status: string; maxUses: number; usedCount: number };
    addedExisting: boolean;
  };
}

describe('workspace invites', () => {
  it('adds existing accounts immediately by email', async () => {
    const { ana, team } = await base();
    const ben = await registerAccount(app, {
      username: 'ben',
      displayName: 'Ben',
      email: 'ben@example.com',
    });

    const result = await createInvite(ana.cookie, team.id, {
      email: 'ben@example.com',
      role: 'editor',
    });
    expect(result.addedExisting).toBe(true);
    expect(result.invite.status).toBe('accepted');

    const workspaces = await app.inject({
      method: 'GET',
      url: '/api/workspaces',
      headers: { cookie: ben.cookie },
    });
    const memberTeam = workspaces
      .json()
      .workspaces.find((row: { id: string }) => row.id === team.id);
    expect(memberTeam.role).toBe('editor');

    const members = await app.inject({
      method: 'GET',
      url: `/api/workspaces/${team.id}/members`,
      headers: { cookie: ana.cookie },
    });
    expect(
      members.json().members.find((row: { userId: string }) => row.userId === ben.user.id).role,
    ).toBe('editor');
  });

  it('auto-accepts pending email invites when the account is registered later', async () => {
    const { ana, team } = await base();
    const invite = await createInvite(ana.cookie, team.id, {
      email: 'cara@example.com',
      role: 'commenter',
    });

    const preview = await app.inject({
      method: 'GET',
      url: `/api/invites/${invite.invite.token}/preview`,
    });
    expect(preview.statusCode).toBe(200);
    expect(preview.json().usable).toBe(true);
    expect(preview.json().invite.workspace.name).toBe('Team');
    expect(preview.json().invite.role).toBe('commenter');

    const cara = await registerAccount(app, {
      username: 'cara',
      displayName: 'Cara',
      email: 'cara@example.com',
    });
    const workspaces = await app.inject({
      method: 'GET',
      url: '/api/workspaces',
      headers: { cookie: cara.cookie },
    });
    expect(
      workspaces.json().workspaces.find((row: { id: string }) => row.id === team.id).role,
    ).toBe('commenter');

    const [after] = await app.db
      .select()
      .from(invites)
      .where(eq(invites.id, invite.invite.id))
      .limit(1);
    expect(after?.status).toBe('accepted');
    expect(after?.usedCount).toBe(1);

    const previewAfter = await app.inject({
      method: 'GET',
      url: `/api/invites/${invite.invite.token}/preview`,
    });
    expect(previewAfter.json().usable).toBe(false);
  });

  it('rejects a token used by a different email address', async () => {
    const { ana, team } = await base();
    const invite = await createInvite(ana.cookie, team.id, {
      email: 'delivery@example.com',
      role: 'viewer',
    });

    const wrongEmail = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: {
        username: 'eve',
        displayName: 'Eve',
        password: 'password123',
        email: 'eve@example.com',
        inviteToken: invite.invite.token,
      },
    });
    expect(wrongEmail.statusCode).toBe(403);

    // No half-created account may survive a rejected token.
    const login = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'eve', password: 'password123' },
    });
    expect(login.statusCode).toBe(401);

    const rightEmail = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: {
        username: 'delivery',
        displayName: 'Delivery',
        password: 'password123',
        email: 'delivery@example.com',
        inviteToken: invite.invite.token,
      },
    });
    expect(rightEmail.statusCode).toBe(201);
  });

  it('enforces invite link max uses, expiry and revocation', async () => {
    const { ana, team } = await base();
    const invite = await createInvite(ana.cookie, team.id, {
      role: 'viewer',
      maxUses: 2,
    });
    expect(invite.invite.status).toBe('active');
    expect(invite.invite.maxUses).toBe(2);

    const first = await registerAccount(app, {
      username: 'dave',
      email: 'dave@example.com',
      inviteToken: invite.invite.token,
    });
    const second = await registerAccount(app, {
      username: 'erin',
      email: 'erin@example.com',
      inviteToken: invite.invite.token,
    });
    for (const account of [first, second]) {
      const workspaces = await app.inject({
        method: 'GET',
        url: '/api/workspaces',
        headers: { cookie: account.cookie },
      });
      expect(
        workspaces.json().workspaces.some((row: { id: string }) => row.id === team.id),
      ).toBe(true);
    }

    const third = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: {
        username: 'frank',
        displayName: 'Frank',
        password: 'password123',
        inviteToken: invite.invite.token,
      },
    });
    expect(third.statusCode).toBe(400);

    const exhaustedPreview = await app.inject({
      method: 'GET',
      url: `/api/invites/${invite.invite.token}/preview`,
    });
    expect(exhaustedPreview.json().usable).toBe(false);
    expect(exhaustedPreview.json().invite.exhausted).toBe(true);

    const expiring = await createInvite(ana.cookie, team.id, {
      role: 'editor',
      expiresInDays: 1,
    });
    await app.db
      .update(invites)
      .set({ expiresAt: new Date(Date.now() - 60_000).toISOString() })
      .where(eq(invites.id, expiring.invite.id));
    const expiredPreview = await app.inject({
      method: 'GET',
      url: `/api/invites/${expiring.invite.token}/preview`,
    });
    expect(expiredPreview.json().usable).toBe(false);
    expect(expiredPreview.json().invite.expired).toBe(true);
    const expiredAccept = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: {
        username: 'gina',
        displayName: 'Gina',
        password: 'password123',
        email: 'gina@example.com',
        inviteToken: expiring.invite.token,
      },
    });
    expect(expiredAccept.statusCode).toBe(400);

    const revocable = await createInvite(ana.cookie, team.id, { role: 'viewer' });
    const revoke = await app.inject({
      method: 'DELETE',
      url: `/api/invites/${revocable.invite.id}`,
      headers: { cookie: ana.cookie },
    });
    expect(revoke.statusCode).toBe(200);
    const revokedPreview = await app.inject({
      method: 'GET',
      url: `/api/invites/${revocable.invite.token}/preview`,
    });
    expect(revokedPreview.json().usable).toBe(false);
    const revokedAccept = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: {
        username: 'hank',
        displayName: 'Hank',
        password: 'password123',
        inviteToken: revocable.invite.token,
      },
    });
    expect(revokedAccept.statusCode).toBe(400);

    const resend = await app.inject({
      method: 'POST',
      url: `/api/invites/${revocable.invite.id}/resend`,
      headers: { cookie: ana.cookie },
    });
    expect(resend.statusCode).toBe(200);
    expect(resend.json().invite.status).toBe('active');
    const resentPreview = await app.inject({
      method: 'GET',
      url: `/api/invites/${revocable.invite.token}/preview`,
    });
    expect(resentPreview.json().usable).toBe(true);
  });

  it('requires manager rights to inspect or revoke invites', async () => {
    const { ana, team } = await base();
    const ben = await registerAccount(app, {
      username: 'ben',
      email: 'ben@example.com',
    });
    await addMemberByEmail(app, ana.cookie, team.id, 'ben@example.com', 'editor');
    const invite = await createInvite(ana.cookie, team.id, { role: 'viewer' });

    const list = await app.inject({
      method: 'GET',
      url: `/api/workspaces/${team.id}/invites`,
      headers: { cookie: ben.cookie },
    });
    expect(list.statusCode).toBe(403);
    const revoke = await app.inject({
      method: 'DELETE',
      url: `/api/invites/${invite.invite.id}`,
      headers: { cookie: ben.cookie },
    });
    expect(revoke.statusCode).toBe(403);
    const create = await app.inject({
      method: 'POST',
      url: `/api/workspaces/${team.id}/invites`,
      headers: { cookie: ben.cookie },
      payload: { role: 'viewer' },
    });
    expect(create.statusCode).toBe(403);
  });
});
