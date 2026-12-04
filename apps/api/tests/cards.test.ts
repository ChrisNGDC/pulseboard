import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createBoard,
  createCard,
  createList,
  createTestApp,
  getBoard,
  registerUser,
} from './helpers';

let app: FastifyInstance;

beforeEach(async () => {
  app = await createTestApp();
});

afterEach(async () => {
  await app.close();
});

describe('cards, ordering, versions and comments', () => {
  async function setup() {
    const alice = await registerUser(app, 'alice', 'Alice');
    const board = await createBoard(app, alice.cookie);
    const todo = await createList(app, alice.cookie, board.id, 'Todo');
    const doing = await createList(app, alice.cookie, board.id, 'Doing');
    const a = await createCard(app, alice.cookie, todo.id, 'A');
    const b = await createCard(app, alice.cookie, todo.id, 'B');
    const c = await createCard(app, alice.cookie, todo.id, 'C');
    return { alice, board, todo, doing, a, b, c };
  }

  it('creates cards with increasing ranks and version 1', async () => {
    const { alice, board, todo, a, b, c } = await setup();
    expect(a.version).toBe(1);
    expect(b.version).toBe(1);
    expect(c.version).toBe(1);
    expect(a.rank < b.rank && b.rank < c.rank).toBe(true);

    const detail = await getBoard(app, alice.cookie, board.id);
    const cards = detail.lists.find((l) => l.id === todo.id)!.cards;
    expect(cards.map((card: { title: string }) => card.title)).toEqual(['A', 'B', 'C']);
  });

  it('edits a card and bumps the version', async () => {
    const { alice, b } = await setup();
    const res = await app.inject({
      method: 'PATCH',
      url: `/api/cards/${b.id}`,
      headers: { cookie: alice.cookie },
      payload: { title: 'B updated', description: 'Details', baseVersion: 1 },
    });
    expect(res.statusCode).toBe(200);
    const card = res.json().card;
    expect(card).toMatchObject({ title: 'B updated', description: 'Details', version: 2 });
  });

  it('rejects a stale update with 409 and the current server state', async () => {
    const { alice, b } = await setup();
    const first = await app.inject({
      method: 'PATCH',
      url: `/api/cards/${b.id}`,
      headers: { cookie: alice.cookie },
      payload: { title: 'First writer', baseVersion: 1 },
    });
    expect(first.statusCode).toBe(200);

    const stale = await app.inject({
      method: 'PATCH',
      url: `/api/cards/${b.id}`,
      headers: { cookie: alice.cookie },
      payload: { title: 'Stale writer', baseVersion: 1 },
    });
    expect(stale.statusCode).toBe(409);
    const body = stale.json();
    expect(body.error).toBe('conflict');
    expect(body.current.version).toBe(2);
    expect(body.current.title).toBe('First writer');
  });

  it('moves a card between lists and reorders with neighbours', async () => {
    const { alice, board, todo, doing, a, b, c } = await setup();

    const movedToTop = await app.inject({
      method: 'POST',
      url: `/api/cards/${c.id}/move`,
      headers: { cookie: alice.cookie },
      payload: { toListId: todo.id, nextCardId: a.id, baseVersion: 1 },
    });
    expect(movedToTop.statusCode).toBe(200);
    expect(movedToTop.json().card.version).toBe(2);
    expect(movedToTop.json().card.rank < a.rank).toBe(true);

    let detail = await getBoard(app, alice.cookie, board.id);
    let todoCards = detail.lists.find((l) => l.id === todo.id)!.cards;
    expect(todoCards.map((card: { title: string }) => card.title)).toEqual(['C', 'A', 'B']);

    const crossList = await app.inject({
      method: 'POST',
      url: `/api/cards/${b.id}/move`,
      headers: { cookie: alice.cookie },
      payload: { toListId: doing.id, baseVersion: 1 },
    });
    expect(crossList.statusCode).toBe(200);
    expect(crossList.json().card.listId).toBe(doing.id);

    detail = await getBoard(app, alice.cookie, board.id);
    todoCards = detail.lists.find((l) => l.id === todo.id)!.cards;
    expect(todoCards.map((card: { title: string }) => card.title)).toEqual(['C', 'A']);
    expect(detail.lists.find((l) => l.id === doing.id)!.cards).toHaveLength(1);
  });

  it('rejects a stale move with 409', async () => {
    const { alice, doing, b } = await setup();
    const first = await app.inject({
      method: 'POST',
      url: `/api/cards/${b.id}/move`,
      headers: { cookie: alice.cookie },
      payload: { toListId: doing.id, baseVersion: 1 },
    });
    expect(first.statusCode).toBe(200);

    const stale = await app.inject({
      method: 'POST',
      url: `/api/cards/${b.id}/move`,
      headers: { cookie: alice.cookie },
      payload: { toListId: doing.id, baseVersion: 1 },
    });
    expect(stale.statusCode).toBe(409);
    expect(stale.json().current.version).toBe(2);
  });

  it('validates move neighbours', async () => {
    const { alice, doing, a, b } = await setup();
    const res = await app.inject({
      method: 'POST',
      url: `/api/cards/${a.id}/move`,
      headers: { cookie: alice.cookie },
      payload: { toListId: doing.id, nextCardId: b.id, baseVersion: 1 },
    });
    expect(res.statusCode).toBe(400);
  });

  it('adds comments and surfaces them in card detail and activity', async () => {
    const { alice, board, a } = await setup();

    const comment = await app.inject({
      method: 'POST',
      url: `/api/cards/${a.id}/comments`,
      headers: { cookie: alice.cookie },
      payload: { body: 'Looks good to me' },
    });
    expect(comment.statusCode).toBe(201);
    expect(comment.json().comment).toMatchObject({
      body: 'Looks good to me',
      authorName: 'Alice',
      cardId: a.id,
    });

    const detail = await app.inject({
      method: 'GET',
      url: `/api/cards/${a.id}`,
      headers: { cookie: alice.cookie },
    });
    expect(detail.statusCode).toBe(200);
    expect(detail.json().comments).toHaveLength(1);
    expect(detail.json().card.id).toBe(a.id);

    const activity = await app.inject({
      method: 'GET',
      url: `/api/boards/${board.id}/activity`,
      headers: { cookie: alice.cookie },
    });
    const types = activity.json().activity.map((e: { type: string }) => e.type);
    expect(types[0]).toBe('comment.created');
  });

  it('deletes cards', async () => {
    const { alice, board, todo, c } = await setup();
    const res = await app.inject({
      method: 'DELETE',
      url: `/api/cards/${c.id}`,
      headers: { cookie: alice.cookie },
    });
    expect(res.statusCode).toBe(200);

    const detail = await getBoard(app, alice.cookie, board.id);
    const cards = detail.lists.find((l) => l.id === todo.id)!.cards;
    expect(cards.map((card: { title: string }) => card.title)).toEqual(['A', 'B']);
  });

  it('blocks non-members from mutating cards', async () => {
    const { alice, a } = await setup();
    const bob = await registerUser(app, 'bob', 'Bob');

    const res = await app.inject({
      method: 'PATCH',
      url: `/api/cards/${a.id}`,
      headers: { cookie: bob.cookie },
      payload: { title: 'Hacked', baseVersion: 1 },
    });
    expect(res.statusCode).toBe(403);
  });
});
