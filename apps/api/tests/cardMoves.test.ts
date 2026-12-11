import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  addMemberByEmail,
  createBoardIn,
  createCard,
  createList,
  createTestApp,
  createWorkspace,
  getBoard,
  registerAccount,
} from './helpers';

let app: FastifyInstance;

beforeEach(async () => {
  app = await createTestApp();
});

afterEach(async () => {
  await app.close();
});

/** Keeps consecutive server timestamps distinct (millisecond clock). */
const tick = () => new Promise((resolve) => setTimeout(resolve, 10));

async function setup() {
  const alice = await registerAccount(app, { username: 'alice', displayName: 'Alice' });
  const board = await createBoardIn(app, alice.cookie, { name: 'Moves' });
  const todo = await createList(app, alice.cookie, board.id, 'Todo');
  const doing = await createList(app, alice.cookie, board.id, 'Doing');
  const done = await createList(app, alice.cookie, board.id, 'Done');
  return { alice, board, todo, doing, done };
}

async function boardCards(cookie: string, boardId: string) {
  const detail = await getBoard(app, cookie, boardId);
  const byList = new Map<string, any[]>(
    detail.lists.map((list) => [list.id, list.cards] as [string, any[]]),
  );
  return { detail, byList };
}

async function cardFromBoard(cookie: string, boardId: string, cardId: string) {
  const { byList } = await boardCards(cookie, boardId);
  for (const cards of byList.values()) {
    const match = cards.find((card) => card.id === cardId);
    if (match) return match;
  }
  throw new Error(`Card ${cardId} not found on board`);
}

function moveCard(
  cookie: string,
  cardId: string,
  toListId: string,
  baseVersion: number,
  extra: Record<string, unknown> = {},
) {
  return app.inject({
    method: 'POST',
    url: `/api/cards/${cardId}/move`,
    headers: { cookie },
    payload: { toListId, baseVersion, ...extra },
  });
}

function bulkMove(cookie: string, listId: string, payload: Record<string, unknown>) {
  return app.inject({
    method: 'POST',
    url: `/api/lists/${listId}/cards/bulk-move`,
    headers: { cookie },
    payload,
  });
}

async function history(cookie: string, cardId: string) {
  const res = await app.inject({
    method: 'GET',
    url: `/api/cards/${cardId}/moves`,
    headers: { cookie },
  });
  expect(res.statusCode).toBe(200);
  return res.json().moves as Array<Record<string, any>>;
}

async function createLabel(cookie: string, boardId: string, name: string, color = '#f472b6') {
  const res = await app.inject({
    method: 'POST',
    url: `/api/boards/${boardId}/labels`,
    headers: { cookie },
    payload: { name, color },
  });
  expect(res.statusCode).toBe(201);
  return res.json().label as { id: string };
}

describe('list_entered_at and card history', () => {
  it('stamps listEnteredAt on create and records a creation entry', async () => {
    const { alice, board, todo } = await setup();
    const before = Date.now();
    const created = await createCard(app, alice.cookie, todo.id, 'First');
    await tick();

    const card = await cardFromBoard(alice.cookie, board.id, created.id);
    expect(card.listEnteredAt).toBeTruthy();
    expect(new Date(card.listEnteredAt).getTime()).toBeGreaterThanOrEqual(before - 1_000);

    const moves = await history(alice.cookie, created.id);
    expect(moves).toHaveLength(1);
    expect(moves[0]).toMatchObject({
      cardId: created.id,
      boardId: board.id,
      fromListId: null,
      fromListTitle: null,
      toListId: todo.id,
      toListTitle: 'Todo',
      movedBy: alice.user.id,
      movedByName: 'Alice',
    });
  });

  it('refreshes listEnteredAt and appends history only when the list changes', async () => {
    const { alice, board, todo, doing } = await setup();
    const created = await createCard(app, alice.cookie, todo.id, 'Wanderer');
    const before = await cardFromBoard(alice.cookie, board.id, created.id);
    await tick();

    const moved = await moveCard(alice.cookie, created.id, doing.id, created.version);
    expect(moved.statusCode).toBe(200);
    const movedBody = moved.json();
    expect(typeof movedBody.moveId).toBe('string');
    expect(movedBody.card.listId).toBe(doing.id);
    expect(movedBody.card.listEnteredAt > before.listEnteredAt).toBe(true);

    const afterCrossList = await cardFromBoard(alice.cookie, board.id, created.id);
    expect(afterCrossList.listEnteredAt).toBe(movedBody.card.listEnteredAt);

    await tick();
    const reordered = await moveCard(alice.cookie, created.id, doing.id, movedBody.card.version);
    expect(reordered.statusCode).toBe(200);
    const reorderBody = reordered.json();
    expect(reorderBody.moveId).toBeNull();
    expect(reorderBody.card.listEnteredAt).toBe(movedBody.card.listEnteredAt);

    const moves = await history(alice.cookie, created.id);
    expect(moves).toHaveLength(2);
    expect(moves[0]).toMatchObject({
      fromListId: todo.id,
      fromListTitle: 'Todo',
      toListId: doing.id,
      toListTitle: 'Doing',
    });
  });

  it('validates history access and unknown cards', async () => {
    const { alice, todo } = await setup();
    const created = await createCard(app, alice.cookie, todo.id, 'Private');
    const outsider = await registerAccount(app, { username: 'mallory', displayName: 'Mallory' });

    const denied = await app.inject({
      method: 'GET',
      url: `/api/cards/${created.id}/moves`,
      headers: { cookie: outsider.cookie },
    });
    expect(denied.statusCode).toBe(403);

    const missing = await app.inject({
      method: 'GET',
      url: '/api/cards/nope/moves',
      headers: { cookie: alice.cookie },
    });
    expect(missing.statusCode).toBe(404);
  });
});

describe('bulk move', () => {
  it('moves every card in a list transactionally and refreshes timestamps', async () => {
    const { alice, board, todo, doing } = await setup();
    const a = await createCard(app, alice.cookie, todo.id, 'A');
    const b = await createCard(app, alice.cookie, todo.id, 'B');
    const c = await createCard(app, alice.cookie, doing.id, 'C');
    const aBefore = await cardFromBoard(alice.cookie, board.id, a.id);
    const bBefore = await cardFromBoard(alice.cookie, board.id, b.id);
    await tick();

    const res = await bulkMove(alice.cookie, todo.id, { toListId: doing.id });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.count).toBe(2);
    expect(body.moveIds).toHaveLength(2);
    expect(new Set(body.cards.map((card: any) => card.id))).toEqual(new Set([a.id, b.id]));
    for (const card of body.cards) {
      expect(card.listId).toBe(doing.id);
      expect(card.version).toBe(2);
    }

    const { byList } = await boardCards(alice.cookie, board.id);
    expect(byList.get(todo.id)).toEqual([]);
    const doingCards = byList.get(doing.id)!;
    expect(doingCards.map((card) => card.title)).toEqual(['C', 'A', 'B']);
    const aAfter = doingCards.find((card) => card.id === a.id)!;
    const bAfter = doingCards.find((card) => card.id === b.id)!;
    expect(aAfter.listEnteredAt > aBefore.listEnteredAt).toBe(true);
    expect(bAfter.listEnteredAt > bBefore.listEnteredAt).toBe(true);

    const activity = await app.inject({
      method: 'GET',
      url: `/api/boards/${board.id}/activity`,
      headers: { cookie: alice.cookie },
    });
    expect(activity.json().activity[0]).toMatchObject({
      type: 'cards.bulk_moved',
      actorId: alice.user.id,
      actorName: 'Alice',
      data: { count: 2, fromListTitle: 'Todo', toListTitle: 'Doing' },
    });

    const moves = await history(alice.cookie, a.id);
    expect(moves).toHaveLength(2);
    expect(moves[0]).toMatchObject({ fromListId: todo.id, toListId: doing.id });
    expect(body.moveIds).toContain(moves[0].id);
  });

  it('moves only cards matching a label filter', async () => {
    const { alice, board, todo, doing } = await setup();
    const tagged = await createCard(app, alice.cookie, todo.id, 'Tagged');
    const plain = await createCard(app, alice.cookie, todo.id, 'Plain');
    const design = await createLabel(alice.cookie, board.id, 'Design');
    const taggedRes = await app.inject({
      method: 'PUT',
      url: `/api/cards/${tagged.id}/labels`,
      headers: { cookie: alice.cookie },
      payload: { labelIds: [design.id] },
    });
    expect(taggedRes.statusCode).toBe(200);

    const res = await bulkMove(alice.cookie, todo.id, {
      toListId: doing.id,
      filter: { labelId: design.id },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().count).toBe(1);
    expect(res.json().cards[0].id).toBe(tagged.id);

    const { byList } = await boardCards(alice.cookie, board.id);
    expect(byList.get(todo.id)!.map((card) => card.id)).toEqual([plain.id]);
    expect(byList.get(doing.id)!.map((card) => card.id)).toEqual([tagged.id]);
  });

  it('moves only cards matching an assignee filter and handles empty matches', async () => {
    const { alice, board, todo, doing } = await setup();
    const assigned = await createCard(app, alice.cookie, todo.id, 'Assigned');
    const other = await createCard(app, alice.cookie, todo.id, 'Other');
    const unused = await createLabel(alice.cookie, board.id, 'Unused');
    const assignRes = await app.inject({
      method: 'POST',
      url: `/api/cards/${assigned.id}/assignees`,
      headers: { cookie: alice.cookie },
      payload: { userId: alice.user.id },
    });
    expect(assignRes.statusCode).toBe(201);

    const res = await bulkMove(alice.cookie, todo.id, {
      toListId: doing.id,
      filter: { assigneeId: alice.user.id },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().count).toBe(1);
    expect(res.json().cards[0].id).toBe(assigned.id);

    const empty = await bulkMove(alice.cookie, todo.id, {
      toListId: doing.id,
      filter: { labelId: unused.id },
    });
    expect(empty.statusCode).toBe(200);
    expect(empty.json()).toMatchObject({ count: 0, cards: [], moveIds: [] });

    const { byList } = await boardCards(alice.cookie, board.id);
    expect(byList.get(todo.id)!.map((card) => card.id)).toEqual([other.id]);
  });

  it('rejects the same list, cross-board targets and foreign labels', async () => {
    const { alice, board, todo, doing } = await setup();
    await createCard(app, alice.cookie, todo.id, 'A');
    const otherBoard = await createBoardIn(app, alice.cookie, { name: 'Elsewhere' });
    const foreignList = await createList(app, alice.cookie, otherBoard.id, 'Far away');
    const foreignLabel = await createLabel(alice.cookie, otherBoard.id, 'Foreign');

    const same = await bulkMove(alice.cookie, todo.id, { toListId: todo.id });
    expect(same.statusCode).toBe(400);

    const crossBoard = await bulkMove(alice.cookie, todo.id, { toListId: foreignList.id });
    expect(crossBoard.statusCode).toBe(400);

    const badLabel = await bulkMove(alice.cookie, todo.id, {
      toListId: doing.id,
      filter: { labelId: foreignLabel.id },
    });
    expect(badLabel.statusCode).toBe(400);
  });
});

describe('undo', () => {
  it('restores the previous list and list_entered_at, and records the undo in history', async () => {
    const { alice, board, todo, doing } = await setup();
    const created = await createCard(app, alice.cookie, todo.id, 'Boing');
    const before = await cardFromBoard(alice.cookie, board.id, created.id);
    await tick();

    const moved = await moveCard(alice.cookie, created.id, doing.id, created.version);
    const { moveId, card: movedCard } = moved.json();
    expect(moveId).toBeTruthy();
    await tick();

    const undo = await app.inject({
      method: 'POST',
      url: '/api/card-moves/undo',
      headers: { cookie: alice.cookie },
      payload: { moveIds: [moveId] },
    });
    expect(undo.statusCode).toBe(200);
    const restored = undo.json().cards[0];
    expect(restored.listId).toBe(todo.id);
    expect(restored.listEnteredAt).toBe(before.listEnteredAt);
    expect(restored.version).toBe(movedCard.version + 1);

    const onBoard = await cardFromBoard(alice.cookie, board.id, created.id);
    expect(onBoard.listId).toBe(todo.id);
    expect(onBoard.listEnteredAt).toBe(before.listEnteredAt);

    const moves = await history(alice.cookie, created.id);
    expect(moves).toHaveLength(3);
    expect(moves[0]).toMatchObject({
      fromListId: doing.id,
      fromListTitle: 'Doing',
      toListId: todo.id,
      toListTitle: 'Todo',
    });
  });

  it('undoes a bulk move, restoring every card at once', async () => {
    const { alice, board, todo, doing } = await setup();
    const a = await createCard(app, alice.cookie, todo.id, 'A');
    const b = await createCard(app, alice.cookie, todo.id, 'B');
    const aBefore = await cardFromBoard(alice.cookie, board.id, a.id);
    const bBefore = await cardFromBoard(alice.cookie, board.id, b.id);
    await tick();

    const bulk = await bulkMove(alice.cookie, todo.id, { toListId: doing.id });
    const { moveIds } = bulk.json();
    await tick();

    const undo = await app.inject({
      method: 'POST',
      url: '/api/card-moves/undo',
      headers: { cookie: alice.cookie },
      payload: { moveIds },
    });
    expect(undo.statusCode).toBe(200);
    expect(undo.json().cards).toHaveLength(2);

    const { byList } = await boardCards(alice.cookie, board.id);
    const restored = byList.get(todo.id)!;
    expect(restored.map((card) => card.id)).toEqual([a.id, b.id]);
    expect(restored.find((card) => card.id === a.id)!.listEnteredAt).toBe(aBefore.listEnteredAt);
    expect(restored.find((card) => card.id === b.id)!.listEnteredAt).toBe(bBefore.listEnteredAt);
    expect(byList.get(doing.id)).toEqual([]);
  });

  it('refuses to undo someone else’s move', async () => {
    const alice = await registerAccount(app, { username: 'alice', displayName: 'Alice' });
    const bob = await registerAccount(app, {
      username: 'bob',
      displayName: 'Bob',
      email: 'bob@example.com',
    });
    const team = await createWorkspace(app, alice.cookie, 'Team');
    await addMemberByEmail(app, alice.cookie, team.id, 'bob@example.com', 'editor');
    const board = await createBoardIn(app, alice.cookie, {
      name: 'Shared moves',
      workspaceId: team.id,
    });
    const todo = await createList(app, alice.cookie, board.id, 'Todo');
    const doing = await createList(app, alice.cookie, board.id, 'Doing');
    const created = await createCard(app, alice.cookie, todo.id, 'Contested');
    await tick();

    const moved = await moveCard(alice.cookie, created.id, doing.id, created.version);
    const { moveId } = moved.json();

    const undo = await app.inject({
      method: 'POST',
      url: '/api/card-moves/undo',
      headers: { cookie: bob.cookie },
      payload: { moveIds: [moveId] },
    });
    expect(undo.statusCode).toBe(403);

    const stillThere = await cardFromBoard(alice.cookie, board.id, created.id);
    expect(stillThere.listId).toBe(doing.id);
  });

  it('returns 409 when the card moved again, and 400 for creation entries', async () => {
    const { alice, board, todo, doing, done } = await setup();
    const created = await createCard(app, alice.cookie, todo.id, 'Restless');
    await tick();
    const first = await moveCard(alice.cookie, created.id, doing.id, created.version);
    const { moveId, card: inDoing } = first.json();
    await tick();
    const second = await moveCard(alice.cookie, created.id, done.id, inDoing.version);
    expect(second.statusCode).toBe(200);

    const stale = await app.inject({
      method: 'POST',
      url: '/api/card-moves/undo',
      headers: { cookie: alice.cookie },
      payload: { moveIds: [moveId] },
    });
    expect(stale.statusCode).toBe(409);

    const moves = await history(alice.cookie, created.id);
    const creation = moves.find((move) => move.fromListId === null)!;
    const creationUndo = await app.inject({
      method: 'POST',
      url: '/api/card-moves/undo',
      headers: { cookie: alice.cookie },
      payload: { moveIds: [creation.id] },
    });
    expect(creationUndo.statusCode).toBe(400);

    const onBoard = await cardFromBoard(alice.cookie, board.id, created.id);
    expect(onBoard.listId).toBe(done.id);
  });
});
