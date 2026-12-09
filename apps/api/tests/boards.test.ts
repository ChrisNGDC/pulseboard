import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createBoard,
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

describe('boards, lists and activity', () => {
  it('creates boards and scopes listing to membership', async () => {
    const alice = await registerUser(app, 'alice', 'Alice');
    const bob = await registerUser(app, 'bob', 'Bob');

    const board = await createBoard(app, alice.cookie, 'Roadmap');

    const aliceBoards = await app.inject({
      method: 'GET',
      url: '/api/boards',
      headers: { cookie: alice.cookie },
    });
    expect(aliceBoards.json().boards.map((b: { id: string }) => b.id)).toEqual([board.id]);

    const bobBoards = await app.inject({
      method: 'GET',
      url: '/api/boards',
      headers: { cookie: bob.cookie },
    });
    expect(bobBoards.json().boards).toEqual([]);

    const bobDetail = await app.inject({
      method: 'GET',
      url: `/api/boards/${board.id}`,
      headers: { cookie: bob.cookie },
    });
    expect(bobDetail.statusCode).toBe(403);

    const missing = await app.inject({
      method: 'GET',
      url: '/api/boards/does-not-exist',
      headers: { cookie: alice.cookie },
    });
    expect(missing.statusCode).toBe(404);
  });

  it('renames and deletes a board', async () => {
    const alice = await registerUser(app, 'alice', 'Alice');
    const board = await createBoard(app, alice.cookie, 'Old name');

    const renamed = await app.inject({
      method: 'PATCH',
      url: `/api/boards/${board.id}`,
      headers: { cookie: alice.cookie },
      payload: { name: 'New name' },
    });
    expect(renamed.statusCode).toBe(200);
    expect(renamed.json().board.name).toBe('New name');

    const deleted = await app.inject({
      method: 'DELETE',
      url: `/api/boards/${board.id}`,
      headers: { cookie: alice.cookie },
    });
    expect(deleted.statusCode).toBe(200);

    const after = await app.inject({
      method: 'GET',
      url: `/api/boards/${board.id}`,
      headers: { cookie: alice.cookie },
    });
    expect(after.statusCode).toBe(404);
  });

  it('creates lists in rank order, renames, reorders and deletes them', async () => {
    const alice = await registerUser(app, 'alice', 'Alice');
    const board = await createBoard(app, alice.cookie);

    const todo = await createList(app, alice.cookie, board.id, 'Todo');
    const doing = await createList(app, alice.cookie, board.id, 'Doing');
    const done = await createList(app, alice.cookie, board.id, 'Done');

    let detail = await getBoard(app, alice.cookie, board.id);
    expect(detail.lists.map((l) => l.title)).toEqual(['Todo', 'Doing', 'Done']);
    expect(detail.lists[0]!.rank < detail.lists[1]!.rank).toBe(true);

    const renamed = await app.inject({
      method: 'PATCH',
      url: `/api/lists/${doing.id}`,
      headers: { cookie: alice.cookie },
      payload: { title: 'In progress' },
    });
    expect(renamed.statusCode).toBe(200);
    expect(renamed.json().list.title).toBe('In progress');

    // Move Done to the front: no previous neighbour, Todo is next.
    const moved = await app.inject({
      method: 'POST',
      url: `/api/lists/${done.id}/reorder`,
      headers: { cookie: alice.cookie },
      payload: { prevListId: null, nextListId: todo.id },
    });
    expect(moved.statusCode).toBe(200);
    expect(moved.json().list.rank < todo.rank).toBe(true);

    detail = await getBoard(app, alice.cookie, board.id);
    expect(detail.lists.map((l) => l.title)).toEqual(['Done', 'Todo', 'In progress']);

    // Move Done to the end: In progress is the previous neighbour, nothing after.
    const toEnd = await app.inject({
      method: 'POST',
      url: `/api/lists/${done.id}/reorder`,
      headers: { cookie: alice.cookie },
      payload: { prevListId: doing.id, nextListId: null },
    });
    expect(toEnd.statusCode).toBe(200);
    expect(toEnd.json().list.rank > doing.rank).toBe(true);

    // Order is persisted, not just echoed back by the reorder response.
    detail = await getBoard(app, alice.cookie, board.id);
    expect(detail.lists.map((l) => l.title)).toEqual(['Todo', 'In progress', 'Done']);
    expect(detail.lists.map((l) => l.rank)).toEqual(
      [...detail.lists.map((l) => l.rank)].sort(),
    );

    const deleted = await app.inject({
      method: 'DELETE',
      url: `/api/lists/${todo.id}`,
      headers: { cookie: alice.cookie },
    });
    expect(deleted.statusCode).toBe(200);

    detail = await getBoard(app, alice.cookie, board.id);
    expect(detail.lists.map((l) => l.title)).toEqual(['In progress', 'Done']);
  });

  it('rejects reorder neighbours from another board', async () => {
    const alice = await registerUser(app, 'alice', 'Alice');
    const first = await createBoard(app, alice.cookie, 'First');
    const second = await createBoard(app, alice.cookie, 'Second');
    const listA = await createList(app, alice.cookie, first.id, 'A');
    const listB = await createList(app, alice.cookie, second.id, 'B');

    const res = await app.inject({
      method: 'POST',
      url: `/api/lists/${listA.id}/reorder`,
      headers: { cookie: alice.cookie },
      payload: { prevListId: listB.id },
    });
    expect(res.statusCode).toBe(400);
  });

  it('records activity for board and list changes, newest first', async () => {
    const alice = await registerUser(app, 'alice', 'Alice');
    const board = await createBoard(app, alice.cookie);
    await createList(app, alice.cookie, board.id, 'Todo');

    const res = await app.inject({
      method: 'GET',
      url: `/api/boards/${board.id}/activity`,
      headers: { cookie: alice.cookie },
    });
    expect(res.statusCode).toBe(200);
    const events = res.json().activity as Array<{ type: string; actorName: string }>;
    expect(events.map((e) => e.type)).toEqual(['list.created', 'board.created']);
    expect(events[0]!.actorName).toBe('Alice');
  });
});
