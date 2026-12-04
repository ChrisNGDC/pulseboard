import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createBoard, createCard, createList, createTestApp, registerUser } from './helpers';

let app: FastifyInstance;

beforeEach(async () => {
  app = await createTestApp();
});

afterEach(async () => {
  await app.close();
});

interface ChecklistEntry {
  id: string;
  title: string;
  done: boolean;
  rank: string;
}

interface CardResponse {
  card: { id: string; version: number; checklist: ChecklistEntry[] };
}

describe('card checklists', () => {
  async function setup() {
    const alice = await registerUser(app, 'alice', 'Alice');
    const board = await createBoard(app, alice.cookie);
    const list = await createList(app, alice.cookie, board.id, 'Todo');
    const card = await createCard(app, alice.cookie, list.id, 'Has subtasks');
    return { alice, board, list, card };
  }

  const addItem = async (cookie: string, cardId: string, title: string) => {
    const res = await app.inject({
      method: 'POST',
      url: `/api/cards/${cardId}/checklist`,
      headers: { cookie },
      payload: { title },
    });
    expect(res.statusCode).toBe(201);
    return (res.json() as CardResponse).card;
  };

  it('adds ordered items and returns them with the card', async () => {
    const { alice, card } = await setup();
    const afterFirst = await addItem(alice.cookie, card.id, 'Write the spec');
    const afterSecond = await addItem(alice.cookie, card.id, 'Review the spec');

    expect(afterFirst.checklist).toHaveLength(1);
    expect(afterSecond.checklist.map((item) => item.title)).toEqual([
      'Write the spec',
      'Review the spec',
    ]);
    expect(afterSecond.checklist[0]!.rank < afterSecond.checklist[1]!.rank).toBe(true);
    expect(afterSecond.checklist.every((item) => item.done === false)).toBe(true);

    const missing = await app.inject({
      method: 'POST',
      url: `/api/cards/${card.id}/checklist`,
      headers: { cookie: alice.cookie },
      payload: { title: '   ' },
    });
    expect(missing.statusCode).toBe(400);
  });

  it('toggles, renames and deletes items', async () => {
    const { alice, card } = await setup();
    const withItems = await addItem(alice.cookie, card.id, 'Draft');
    const first = withItems.checklist[0]!;

    const toggled = await app.inject({
      method: 'PATCH',
      url: `/api/cards/${card.id}/checklist/${first.id}`,
      headers: { cookie: alice.cookie },
      payload: { done: true },
    });
    expect(toggled.statusCode).toBe(200);
    expect((toggled.json() as CardResponse).card.checklist[0]).toMatchObject({
      id: first.id,
      done: true,
      title: 'Draft',
    });

    const renamed = await app.inject({
      method: 'PATCH',
      url: `/api/cards/${card.id}/checklist/${first.id}`,
      headers: { cookie: alice.cookie },
      payload: { title: 'Draft v2' },
    });
    expect(renamed.statusCode).toBe(200);
    expect((renamed.json() as CardResponse).card.checklist[0]).toMatchObject({
      title: 'Draft v2',
      done: true,
    });

    const removed = await app.inject({
      method: 'DELETE',
      url: `/api/cards/${card.id}/checklist/${first.id}`,
      headers: { cookie: alice.cookie },
    });
    expect(removed.statusCode).toBe(200);
    expect((removed.json() as CardResponse).card.checklist).toEqual([]);
  });

  it('reorders items between neighbours', async () => {
    const { alice, card } = await setup();
    await addItem(alice.cookie, card.id, 'One');
    await addItem(alice.cookie, card.id, 'Two');
    const three = await addItem(alice.cookie, card.id, 'Three');
    const [one, two, third] = three.checklist;

    const movedFirst = await app.inject({
      method: 'POST',
      url: `/api/cards/${card.id}/checklist/${third!.id}/move`,
      headers: { cookie: alice.cookie },
      payload: { nextItemId: one!.id },
    });
    expect(movedFirst.statusCode).toBe(200);
    expect((movedFirst.json() as CardResponse).card.checklist.map((item) => item.title)).toEqual([
      'Three',
      'One',
      'Two',
    ]);

    const movedLast = await app.inject({
      method: 'POST',
      url: `/api/cards/${card.id}/checklist/${one!.id}/move`,
      headers: { cookie: alice.cookie },
      payload: { prevItemId: two!.id },
    });
    expect(movedLast.statusCode).toBe(200);
    expect((movedLast.json() as CardResponse).card.checklist.map((item) => item.title)).toEqual([
      'Three',
      'Two',
      'One',
    ]);
  });

  it('rejects malformed reorders and foreign items', async () => {
    const { alice, card } = await setup();
    const withItems = await addItem(alice.cookie, card.id, 'Solo');
    const solo = withItems.checklist[0]!;

    const selfNeighbour = await app.inject({
      method: 'POST',
      url: `/api/cards/${card.id}/checklist/${solo.id}/move`,
      headers: { cookie: alice.cookie },
      payload: { prevItemId: solo.id },
    });
    expect(selfNeighbour.statusCode).toBe(400);

    const unknown = await app.inject({
      method: 'PATCH',
      url: `/api/cards/${card.id}/checklist/chk_missing`,
      headers: { cookie: alice.cookie },
      payload: { done: true },
    });
    expect(unknown.statusCode).toBe(404);
  });

  it('blocks non-members from touching checklists', async () => {
    const { card } = await setup();
    const eve = await registerUser(app, 'eve', 'Eve');
    const res = await app.inject({
      method: 'POST',
      url: `/api/cards/${card.id}/checklist`,
      headers: { cookie: eve.cookie },
      payload: { title: 'Sneaky' },
    });
    expect(res.statusCode).toBe(403);
  });
});
