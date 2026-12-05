import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { boardMembers } from '../src/db/schema';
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

async function teamSetup() {
  const root = await registerAccount(app, { username: 'root', email: 'root@example.com' });
  const ana = await registerAccount(app, {
    username: 'ana',
    displayName: 'Ana Owner',
    email: 'ana@example.com',
  });
  const ben = await registerAccount(app, { username: 'ben', email: 'ben@example.com' });
  const cara = await registerAccount(app, { username: 'cara', email: 'cara@example.com' });
  const dan = await registerAccount(app, { username: 'dan', email: 'dan@example.com' });
  const eve = await registerAccount(app, { username: 'eve', email: 'eve@example.com' });
  const frank = await registerAccount(app, { username: 'frank', email: 'frank@example.com' });

  const team = await createWorkspace(app, ana.cookie, 'Team');
  await addMemberByEmail(app, ana.cookie, team.id, 'ben@example.com', 'viewer');
  await addMemberByEmail(app, ana.cookie, team.id, 'cara@example.com', 'commenter');
  await addMemberByEmail(app, ana.cookie, team.id, 'dan@example.com', 'editor');
  await addMemberByEmail(app, ana.cookie, team.id, 'eve@example.com', 'admin');

  return { root, ana, ben, cara, dan, eve, frank, team };
}

const view = async (cookie: string, boardId: string) => {
  const res = await app.inject({
    method: 'GET',
    url: `/api/boards/${boardId}`,
    headers: { cookie },
  });
  return res;
};

describe('workspace role matrix', () => {
  it('enforces view, comment and edit levels for each role', async () => {
    const { ana, ben, cara, dan, eve, frank, team } = await teamSetup();
    const board = await createBoardIn(app, ana.cookie, {
      name: 'Team board',
      workspaceId: team.id,
    });
    const list = await createList(app, ana.cookie, board.id, 'Todo');
    const card = await createCard(app, ana.cookie, list.id, 'Role check');

    // Viewer: can read but cannot comment or edit.
    const viewerView = await view(ben.cookie, board.id);
    expect(viewerView.statusCode).toBe(200);
    expect(viewerView.json().canEdit).toBe(false);
    expect(viewerView.json().canComment).toBe(false);
    const viewerComment = await app.inject({
      method: 'POST',
      url: `/api/cards/${card.id}/comments`,
      headers: { cookie: ben.cookie },
      payload: { body: 'I should not be able to do this' },
    });
    expect(viewerComment.statusCode).toBe(403);
    const viewerList = await app.inject({
      method: 'POST',
      url: `/api/boards/${board.id}/lists`,
      headers: { cookie: ben.cookie },
      payload: { title: 'Nope' },
    });
    expect(viewerList.statusCode).toBe(403);

    // Commenter: comments are allowed, edits are not.
    const commenterView = await view(cara.cookie, board.id);
    expect(commenterView.statusCode).toBe(200);
    expect(commenterView.json().canComment).toBe(true);
    expect(commenterView.json().canEdit).toBe(false);
    const comment = await app.inject({
      method: 'POST',
      url: `/api/cards/${card.id}/comments`,
      headers: { cookie: cara.cookie },
      payload: { body: 'A useful note' },
    });
    expect(comment.statusCode).toBe(201);
    const commenterList = await app.inject({
      method: 'POST',
      url: `/api/boards/${board.id}/lists`,
      headers: { cookie: cara.cookie },
      payload: { title: 'Nope' },
    });
    expect(commenterList.statusCode).toBe(403);

    // Editor: can change content but cannot manage the workspace.
    const editorView = await view(dan.cookie, board.id);
    expect(editorView.statusCode).toBe(200);
    expect(editorView.json().canEdit).toBe(true);
    const editorList = await app.inject({
      method: 'POST',
      url: `/api/boards/${board.id}/lists`,
      headers: { cookie: dan.cookie },
      payload: { title: 'Doing' },
    });
    expect(editorList.statusCode).toBe(201);
    const editorCard = await app.inject({
      method: 'PATCH',
      url: `/api/cards/${card.id}`,
      headers: { cookie: dan.cookie },
      payload: { title: 'Role check edited', baseVersion: 1 },
    });
    expect(editorCard.statusCode).toBe(200);
    const editorWorkspace = await app.inject({
      method: 'PATCH',
      url: `/api/workspaces/${team.id}`,
      headers: { cookie: dan.cookie },
      payload: { name: 'Hijacked' },
    });
    expect(editorWorkspace.statusCode).toBe(403);

    // Workspace admin: can manage the workspace and the board.
    const adminView = await view(eve.cookie, board.id);
    expect(adminView.statusCode).toBe(200);
    expect(adminView.json().canManage).toBe(true);
    const adminRename = await app.inject({
      method: 'PATCH',
      url: `/api/boards/${board.id}`,
      headers: { cookie: eve.cookie },
      payload: { name: 'Renamed by admin' },
    });
    expect(adminRename.statusCode).toBe(200);
    const adminWorkspace = await app.inject({
      method: 'PATCH',
      url: `/api/workspaces/${team.id}`,
      headers: { cookie: eve.cookie },
      payload: { description: 'Managed by Eve' },
    });
    expect(adminWorkspace.statusCode).toBe(200);

    // Non-members cannot discover a workspace board at all.
    const outsider = await view(frank.cookie, board.id);
    expect(outsider.statusCode).toBe(403);
    const outsiderBoards = await app.inject({
      method: 'GET',
      url: '/api/boards',
      headers: { cookie: frank.cookie },
    });
    expect(outsiderBoards.json().boards).toEqual([]);
  });

  it('keeps private boards to the creator, workspace owner and workspace admins', async () => {
    const { ana, ben, cara, dan, eve, frank, team } = await teamSetup();
    const privateBoard = await createBoardIn(app, ana.cookie, {
      name: 'Secret launch',
      workspaceId: team.id,
      visibility: 'private',
    });
    const list = await createList(app, ana.cookie, privateBoard.id, 'Plans');
    await createCard(app, ana.cookie, list.id, 'Private Zephyr plan');

    expect((await view(ana.cookie, privateBoard.id)).statusCode).toBe(200);
    expect((await view(eve.cookie, privateBoard.id)).statusCode).toBe(200);

    for (const cookie of [ben.cookie, cara.cookie, dan.cookie, frank.cookie]) {
      expect((await view(cookie, privateBoard.id)).statusCode).toBe(404);
    }

    const benBoards = await app.inject({
      method: 'GET',
      url: '/api/boards',
      headers: { cookie: ben.cookie },
    });
    expect(benBoards.json().boards).toEqual([]);
    const eveBoards = await app.inject({
      method: 'GET',
      url: '/api/boards',
      headers: { cookie: eve.cookie },
    });
    expect(eveBoards.json().boards.map((board: { id: string }) => board.id)).toContain(
      privateBoard.id,
    );

    const hiddenSearch = await app.inject({
      method: 'GET',
      url: '/api/search?q=zephyr',
      headers: { cookie: dan.cookie },
    });
    expect(hiddenSearch.statusCode).toBe(200);
    expect(hiddenSearch.json().results).toEqual([]);

    const ownerSearch = await app.inject({
      method: 'GET',
      url: '/api/search?q=zephyr',
      headers: { cookie: ana.cookie },
    });
    expect(ownerSearch.json().results.map((row: { card: { id: string } }) => row.card.id)).toHaveLength(1);

    const adminSearch = await app.inject({
      method: 'GET',
      url: '/api/search?q=zephyr',
      headers: { cookie: eve.cookie },
    });
    expect(adminSearch.json().results).toHaveLength(1);
  });

  it('hides archived workspace boards and blocks writes until unarchived', async () => {
    const { ana, dan, team } = await teamSetup();
    const board = await createBoardIn(app, ana.cookie, {
      name: 'Pre-archive',
      workspaceId: team.id,
    });
    const list = await createList(app, ana.cookie, board.id, 'Todo');

    const archive = await app.inject({
      method: 'PATCH',
      url: `/api/workspaces/${team.id}`,
      headers: { cookie: ana.cookie },
      payload: { archived: true },
    });
    expect(archive.statusCode).toBe(200);
    expect(archive.json().workspace.archivedAt).toBeTruthy();

    expect((await view(dan.cookie, board.id)).statusCode).toBe(404);
    const write = await app.inject({
      method: 'POST',
      url: `/api/lists/${list.id}/cards`,
      headers: { cookie: dan.cookie },
      payload: { title: 'Blocked' },
    });
    expect(write.statusCode).toBe(404);

    const listBoards = await app.inject({
      method: 'GET',
      url: '/api/boards',
      headers: { cookie: dan.cookie },
    });
    expect(listBoards.json().boards).toEqual([]);

    const createBoard = await app.inject({
      method: 'POST',
      url: '/api/boards',
      headers: { cookie: ana.cookie },
      payload: { name: 'Nope', workspaceId: team.id },
    });
    expect(createBoard.statusCode).toBe(403);

    const unarchive = await app.inject({
      method: 'PATCH',
      url: `/api/workspaces/${team.id}`,
      headers: { cookie: ana.cookie },
      payload: { archived: false },
    });
    expect(unarchive.statusCode).toBe(200);
    expect(unarchive.json().workspace.archivedAt).toBeNull();
    expect((await view(dan.cookie, board.id)).statusCode).toBe(200);
  });

  it('revokes access when membership is removed and reflects role changes', async () => {
    const { ana, ben, team } = await teamSetup();
    const board = await createBoardIn(app, ana.cookie, {
      name: 'Membership board',
      workspaceId: team.id,
    });

    const remove = await app.inject({
      method: 'DELETE',
      url: `/api/workspaces/${team.id}/members/${ben.user.id}`,
      headers: { cookie: ana.cookie },
    });
    expect(remove.statusCode).toBe(200);
    expect((await view(ben.cookie, board.id)).statusCode).toBe(403);

    await addMemberByEmail(app, ana.cookie, team.id, 'ben@example.com', 'viewer');
    const asViewer = await view(ben.cookie, board.id);
    expect(asViewer.statusCode).toBe(200);
    expect(asViewer.json().canEdit).toBe(false);

    const promote = await app.inject({
      method: 'PATCH',
      url: `/api/workspaces/${team.id}/members/${ben.user.id}`,
      headers: { cookie: ana.cookie },
      payload: { role: 'editor' },
    });
    expect(promote.statusCode).toBe(200);
    const asEditor = await view(ben.cookie, board.id);
    expect(asEditor.json().canEdit).toBe(true);
  });

  it('honours legacy direct board grants for workspace boards, but not private ones', async () => {
    const { ana, ben, team } = await teamSetup();
    const shared = await createBoardIn(app, ana.cookie, {
      name: 'Legacy share',
      workspaceId: team.id,
    });
    const secret = await createBoardIn(app, ana.cookie, {
      name: 'Legacy private',
      workspaceId: team.id,
      visibility: 'private',
    });
    const now = new Date().toISOString();
    for (const board of [shared, secret]) {
      await app.db
        .insert(boardMembers)
        .values({ boardId: board.id, userId: ben.user.id, addedAt: now })
        .run();
    }

    const legacy = await view(ben.cookie, shared.id);
    expect(legacy.statusCode).toBe(200);
    expect(legacy.json().canEdit).toBe(true);
    expect((await view(ben.cookie, secret.id)).statusCode).toBe(404);
  });

  it('moves boards between workspaces without leaking them to the old workspace', async () => {
    const { ana, ben, dan, team } = await teamSetup();
    const secondary = await createWorkspace(app, ana.cookie, 'Secondary');
    await addMemberByEmail(app, ana.cookie, secondary.id, 'dan@example.com', 'editor');
    const board = await createBoardIn(app, ana.cookie, {
      name: 'Movable',
      workspaceId: team.id,
    });

    const move = await app.inject({
      method: 'POST',
      url: `/api/boards/${board.id}/move`,
      headers: { cookie: ana.cookie },
      payload: { workspaceId: secondary.id },
    });
    expect(move.statusCode).toBe(200);
    expect(move.json().board.workspaceId).toBe(secondary.id);

    expect((await view(ben.cookie, board.id)).statusCode).toBe(403);
    const anaBoards = await app.inject({
      method: 'GET',
      url: '/api/boards',
      headers: { cookie: ana.cookie },
    });
    const moved = anaBoards
      .json()
      .boards.find((row: { id: string }) => row.id === board.id);
    expect(moved.workspaceId).toBe(secondary.id);
    expect(moved.workspace.name).toBe('Secondary');
  });
});
