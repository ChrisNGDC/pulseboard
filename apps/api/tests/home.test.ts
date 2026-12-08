import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { favorites } from '../src/db/schema';
import {
  addMemberByEmail,
  createBoard,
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
  return { root, ana, ben, team };
}

function listBoards(cookie: string) {
  return app.inject({
    method: 'GET',
    url: '/api/boards',
    headers: { cookie },
  });
}

describe('home feeds, favorites and global search', () => {
  it('pins favorites first per user', async () => {
    const { ana, ben, team } = await setup();
    const personal = await createBoard(app, ana.cookie, 'Ana personal');
    const first = await createBoardIn(app, ana.cookie, {
      name: 'Team first',
      workspaceId: team.id,
    });
    await createBoardIn(app, ana.cookie, { name: 'Team second', workspaceId: team.id });

    const favorite = await app.inject({
      method: 'PUT',
      url: `/api/boards/${personal.id}/favorite`,
      headers: { cookie: ana.cookie },
    });
    expect(favorite.statusCode).toBe(200);

    const anaBoards = await listBoards(ana.cookie);
    expect(anaBoards.json().boards[0].id).toBe(personal.id);
    expect(anaBoards.json().boards[0].favorite).toBe(true);
    expect(anaBoards.json().boards[0].scope).toBe('own');

    const benBoards = await listBoards(ben.cookie);
    expect(benBoards.json().boards.every((row: { favorite: boolean }) => row.favorite === false)).toBe(
      true,
    );
    const benFavorite = await app.inject({
      method: 'PUT',
      url: `/api/boards/${first.id}/favorite`,
      headers: { cookie: ben.cookie },
    });
    expect(benFavorite.statusCode).toBe(200);
    expect((await listBoards(ben.cookie)).json().boards[0].id).toBe(first.id);

    const unfavorite = await app.inject({
      method: 'DELETE',
      url: `/api/boards/${first.id}/favorite`,
      headers: { cookie: ben.cookie },
    });
    expect(unfavorite.statusCode).toBe(200);
    const favoriteRows = await app.db
      .select()
      .from(favorites)
      .where(eq(favorites.boardId, first.id));
    expect(favoriteRows.some((row: { userId: string }) => row.userId === ben.user.id)).toBe(false);

    // Favorites are per-user and cannot be added for an inaccessible board.
    const outsider = await createBoard(app, ben.cookie, 'Ben private home');
    const anaFavoriteOutsider = await app.inject({
      method: 'PUT',
      url: `/api/boards/${outsider.id}/favorite`,
      headers: { cookie: ana.cookie },
    });
    expect(anaFavoriteOutsider.statusCode).toBe(403);
  });

  it('drops archived boards from the home feed and restores them when unarchived', async () => {
    const { ana, team } = await setup();
    const board = await createBoardIn(app, ana.cookie, {
      name: 'Archive me',
      workspaceId: team.id,
    });
    await app.inject({
      method: 'PUT',
      url: `/api/boards/${board.id}/favorite`,
      headers: { cookie: ana.cookie },
    });

    const archive = await app.inject({
      method: 'PATCH',
      url: `/api/boards/${board.id}`,
      headers: { cookie: ana.cookie },
      payload: { archived: true },
    });
    expect(archive.statusCode).toBe(200);
    expect(
      (await listBoards(ana.cookie))
        .json()
        .boards.some((row: { id: string }) => row.id === board.id),
    ).toBe(false);

    const hidden = await app.inject({
      method: 'GET',
      url: `/api/boards/${board.id}`,
      headers: { cookie: ana.cookie },
    });
    expect(hidden.statusCode).toBe(404);

    await app.inject({
      method: 'PATCH',
      url: `/api/boards/${board.id}`,
      headers: { cookie: ana.cookie },
      payload: { archived: false },
    });
    const restored = (await listBoards(ana.cookie)).json().boards;
    expect(restored[0].id).toBe(board.id);
    expect(restored[0].favorite).toBe(true);
  });

  it('scopes global search to accessible, unarchived boards', async () => {
    const { ana, ben, team } = await setup();
    const announced = await createBoardIn(app, ana.cookie, {
      name: 'Announced',
      workspaceId: team.id,
    });
    const announcedList = await createList(app, ana.cookie, announced.id, 'Now');
    const announcedCard = await createCard(
      app,
      ana.cookie,
      announcedList.id,
      'Nebula launch plan',
    );

    const privateBoard = await createBoardIn(app, ana.cookie, {
      name: 'Secret',
      workspaceId: team.id,
      visibility: 'private',
    });
    const privateList = await createList(app, ana.cookie, privateBoard.id, 'Plans');
    await createCard(app, ana.cookie, privateList.id, 'Nebula acquisition');

    const personal = await createBoard(app, ana.cookie, 'Personal');
    const personalList = await createList(app, ana.cookie, personal.id, 'Inbox');
    await createCard(app, ana.cookie, personalList.id, 'Nebula holiday');

    const archivedBoard = await createBoardIn(app, ana.cookie, {
      name: 'Old',
      workspaceId: team.id,
    });
    const archivedList = await createList(app, ana.cookie, archivedBoard.id, 'Old');
    await createCard(app, ana.cookie, archivedList.id, 'Nebula retrospective');
    await app.inject({
      method: 'PATCH',
      url: `/api/boards/${archivedBoard.id}`,
      headers: { cookie: ana.cookie },
      payload: { archived: true },
    });

    const unauth = await app.inject({ method: 'GET', url: '/api/search?q=nebula' });
    expect(unauth.statusCode).toBe(401);

    const benSearch = await app.inject({
      method: 'GET',
      url: '/api/search?q=nebula',
      headers: { cookie: ben.cookie },
    });
    expect(benSearch.statusCode).toBe(200);
    expect(benSearch.json().results.map((row: { card: { id: string } }) => row.card.id)).toEqual([
      announcedCard.id,
    ]);
    expect(benSearch.json().results[0].boardName).toBe('Announced');
    expect(benSearch.json().results[0].listTitle).toBe('Now');

    const anaSearch = await app.inject({
      method: 'GET',
      url: '/api/search?q=nebula&limit=50',
      headers: { cookie: ana.cookie },
    });
    const titles = anaSearch
      .json()
      .results.map((row: { card: { title: string } }) => row.card.title)
      .sort();
    expect(titles).toEqual(['Nebula acquisition', 'Nebula holiday', 'Nebula launch plan']);

    const limited = await app.inject({
      method: 'GET',
      url: '/api/search?q=nebula&limit=1',
      headers: { cookie: ana.cookie },
    });
    expect(limited.json().results).toHaveLength(1);
  });

  it('transfers workspace ownership and prevents the owner from leaving', async () => {
    const { ana, ben, team } = await setup();

    const leave = await app.inject({
      method: 'POST',
      url: `/api/workspaces/${team.id}/leave`,
      headers: { cookie: ana.cookie },
    });
    expect(leave.statusCode).toBe(400);

    const transfer = await app.inject({
      method: 'POST',
      url: `/api/workspaces/${team.id}/transfer`,
      headers: { cookie: ana.cookie },
      payload: { userId: ben.user.id },
    });
    expect(transfer.statusCode).toBe(200);

    const members = await app.inject({
      method: 'GET',
      url: `/api/workspaces/${team.id}/members`,
      headers: { cookie: ana.cookie },
    });
    const byId = new Map(
      members.json().members.map((row: { userId: string; role: string }) => [row.userId, row.role]),
    );
    expect(byId.get(ben.user.id)).toBe('owner');
    expect(byId.get(ana.user.id)).toBe('admin');

    const newOwnerLeave = await app.inject({
      method: 'POST',
      url: `/api/workspaces/${team.id}/leave`,
      headers: { cookie: ben.cookie },
    });
    expect(newOwnerLeave.statusCode).toBe(400);

    const anaLeave = await app.inject({
      method: 'POST',
      url: `/api/workspaces/${team.id}/leave`,
      headers: { cookie: ana.cookie },
    });
    expect(anaLeave.statusCode).toBe(200);
    const after = await app.inject({
      method: 'GET',
      url: `/api/workspaces/${team.id}`,
      headers: { cookie: ana.cookie },
    });
    expect(after.statusCode).toBe(403);
  });
});
