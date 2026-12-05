import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { boardShares } from '../src/db/schema';
import {
  addMemberByEmail,
  createBoardIn,
  createCard,
  createList,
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

async function setup() {
  const root = await registerAccount(app, { username: 'root', email: 'root@example.com' });
  const ana = await registerAccount(app, {
    username: 'ana',
    displayName: 'Ana',
    email: 'ana@example.com',
  });
  const ben = await registerAccount(app, { username: 'ben', email: 'ben@example.com' });
  const team = await createWorkspace(app, ana.cookie, 'Team');
  await addMemberByEmail(app, ana.cookie, team.id, 'ben@example.com', 'editor');
  const board = await createBoardIn(app, ana.cookie, {
    name: 'Public roadmap',
    workspaceId: team.id,
  });
  const list = await createList(app, ana.cookie, board.id, 'Now');
  await createCard(app, ana.cookie, list.id, 'Ship the sharing modal');
  return { root, ana, ben, team, board, list };
}

async function shareBoard(cookie: string, boardId: string, payload: Record<string, unknown> = {}) {
  const res = await app.inject({
    method: 'POST',
    url: `/api/boards/${boardId}/share`,
    headers: { cookie },
    payload,
  });
  expect(res.statusCode).toBe(201);
  return res.json() as {
    share: { token: string; url: string; active: boolean; expiresAt: string | null };
  };
}

describe('public board links', () => {
  it('serves a read-only board without authentication and revokes on demand', async () => {
    const { ana, board } = await setup();
    const created = await shareBoard(ana.cookie, board.id);
    expect(created.share.url).toBe(`/share/${created.share.token}`);
    expect(created.share.active).toBe(true);

    const publicView = await app.inject({
      method: 'GET',
      url: `/api/public/boards/${created.share.token}`,
    });
    expect(publicView.statusCode).toBe(200);
    const payload = publicView.json();
    expect(payload.board.name).toBe('Public roadmap');
    expect(payload.canEdit).toBe(false);
    expect(payload.canComment).toBe(false);
    expect(payload.lists[0].cards[0].title).toBe('Ship the sharing modal');

    const privateRead = await app.inject({ method: 'GET', url: `/api/boards/${board.id}` });
    expect(privateRead.statusCode).toBe(401);

    const revoke = await app.inject({
      method: 'DELETE',
      url: `/api/boards/${board.id}/share`,
      headers: { cookie: ana.cookie },
    });
    expect(revoke.statusCode).toBe(200);
    const afterRevoke = await app.inject({
      method: 'GET',
      url: `/api/public/boards/${created.share.token}`,
    });
    expect(afterRevoke.statusCode).toBe(404);

    const share = await app.inject({
      method: 'GET',
      url: `/api/boards/${board.id}/share`,
      headers: { cookie: ana.cookie },
    });
    expect(share.json().share.active).toBe(false);
  });

  it('expires public links and hides them when the board or workspace is archived', async () => {
    const { ana, team, board } = await setup();
    const expiring = await shareBoard(ana.cookie, board.id, { expiresInDays: 1 });
    app.db
      .update(boardShares)
      .set({ expiresAt: new Date(Date.now() - 60_000).toISOString() })
      .where(eq(boardShares.boardId, board.id))
      .run();
    const expired = await app.inject({
      method: 'GET',
      url: `/api/public/boards/${expiring.share.token}`,
    });
    expect(expired.statusCode).toBe(404);

    const fresh = await shareBoard(ana.cookie, board.id);

    const archiveBoard = await app.inject({
      method: 'PATCH',
      url: `/api/boards/${board.id}`,
      headers: { cookie: ana.cookie },
      payload: { archived: true },
    });
    expect(archiveBoard.statusCode).toBe(200);
    const archived = await app.inject({
      method: 'GET',
      url: `/api/public/boards/${fresh.share.token}`,
    });
    expect(archived.statusCode).toBe(404);

    await app.inject({
      method: 'PATCH',
      url: `/api/boards/${board.id}`,
      headers: { cookie: ana.cookie },
      payload: { archived: false },
    });
    expect(
      (
        await app.inject({
          method: 'GET',
          url: `/api/public/boards/${fresh.share.token}`,
        })
      ).statusCode,
    ).toBe(200);

    await app.inject({
      method: 'PATCH',
      url: `/api/workspaces/${team.id}`,
      headers: { cookie: ana.cookie },
      payload: { archived: true },
    });
    expect(
      (
        await app.inject({
          method: 'GET',
          url: `/api/public/boards/${fresh.share.token}`,
        })
      ).statusCode,
    ).toBe(404);
  });

  it('can publicly share a private board while keeping it hidden from workspace members', async () => {
    const { ana, ben, team } = await setup();
    const secret = await createBoardIn(app, ana.cookie, {
      name: 'Private plan',
      workspaceId: team.id,
      visibility: 'private',
    });
    const list = await createList(app, ana.cookie, secret.id, 'Secret');
    await createCard(app, ana.cookie, list.id, 'Unannounced acquisition');

    expect(
      (
        await app.inject({
          method: 'GET',
          url: `/api/boards/${secret.id}`,
          headers: { cookie: ben.cookie },
        })
      ).statusCode,
    ).toBe(404);

    const created = await shareBoard(ana.cookie, secret.id);
    const publicView = await app.inject({
      method: 'GET',
      url: `/api/public/boards/${created.share.token}`,
    });
    expect(publicView.statusCode).toBe(200);
    expect(publicView.json().board.name).toBe('Private plan');

    const memberShare = await app.inject({
      method: 'POST',
      url: `/api/boards/${secret.id}/share`,
      headers: { cookie: ben.cookie },
      payload: {},
    });
    expect(memberShare.statusCode).toBe(404);
  });

  it('requires board-management rights to create or revoke a public link', async () => {
    const { ana, ben, board } = await setup();
    const existing = await shareBoard(ana.cookie, board.id);

    const read = await app.inject({
      method: 'GET',
      url: `/api/boards/${board.id}/share`,
      headers: { cookie: ben.cookie },
    });
    expect(read.statusCode).toBe(403);
    const create = await app.inject({
      method: 'POST',
      url: `/api/boards/${board.id}/share`,
      headers: { cookie: ben.cookie },
      payload: {},
    });
    expect(create.statusCode).toBe(403);
    const revoke = await app.inject({
      method: 'DELETE',
      url: `/api/boards/${board.id}/share`,
      headers: { cookie: ben.cookie },
    });
    expect(revoke.statusCode).toBe(403);

    const stillLive = await app.inject({
      method: 'GET',
      url: `/api/public/boards/${existing.share.token}`,
    });
    expect(stillLive.statusCode).toBe(200);
  });

  it('rejects unknown public tokens', async () => {
    const missing = await app.inject({
      method: 'GET',
      url: '/api/public/boards/not-a-real-token',
    });
    expect(missing.statusCode).toBe(404);
  });
});
