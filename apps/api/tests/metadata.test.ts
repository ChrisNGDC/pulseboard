import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { todayDateString } from '@pulseboard/shared';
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

function dateIn(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
}

describe('card metadata: assignees, labels, colors and due dates', () => {
  async function setup() {
    const alice = await registerUser(app, 'alice', 'Alice');
    const board = await createBoard(app, alice.cookie, 'Metadata');
    const list = await createList(app, alice.cookie, board.id, 'Todo');
    const card = await createCard(app, alice.cookie, list.id, 'Styled card');
    return { alice, board, list, card };
  }

  it('manages board labels and rejects colors outside the palette', async () => {
    const { alice, board } = await setup();

    const created = await app.inject({
      method: 'POST',
      url: `/api/boards/${board.id}/labels`,
      headers: { cookie: alice.cookie },
      payload: { name: 'Design', color: '#f472b6' },
    });
    expect(created.statusCode).toBe(201);
    const label = created.json().label;
    expect(label).toMatchObject({ boardId: board.id, name: 'Design', color: '#f472b6' });

    const badColor = await app.inject({
      method: 'POST',
      url: `/api/boards/${board.id}/labels`,
      headers: { cookie: alice.cookie },
      payload: { name: 'Nope', color: '#123456' },
    });
    expect(badColor.statusCode).toBe(400);

    const renamed = await app.inject({
      method: 'PATCH',
      url: `/api/labels/${label.id}`,
      headers: { cookie: alice.cookie },
      payload: { name: 'Product design', color: '#34d399' },
    });
    expect(renamed.statusCode).toBe(200);
    expect(renamed.json().label).toMatchObject({ name: 'Product design', color: '#34d399' });

    const detail = await getBoard(app, alice.cookie, board.id);
    expect(detail.labels).toEqual([
      expect.objectContaining({ id: label.id, name: 'Product design', color: '#34d399' }),
    ]);
  });

  it('assigns and unassigns board members, refusing non-members', async () => {
    const { alice, board, card } = await setup();

    const assigned = await app.inject({
      method: 'POST',
      url: `/api/cards/${card.id}/assignees`,
      headers: { cookie: alice.cookie },
      payload: { userId: alice.user.id },
    });
    expect(assigned.statusCode).toBe(201);
    expect(assigned.json().card.assignees).toEqual([
      { id: alice.user.id, displayName: alice.user.displayName },
    ]);

    // Assigning twice is idempotent.
    const again = await app.inject({
      method: 'POST',
      url: `/api/cards/${card.id}/assignees`,
      headers: { cookie: alice.cookie },
      payload: { userId: alice.user.id },
    });
    expect(again.statusCode).toBe(201);
    expect(again.json().card.assignees).toHaveLength(1);

    const outsider = await registerUser(app, 'mallory', 'Mallory');
    const refused = await app.inject({
      method: 'POST',
      url: `/api/cards/${card.id}/assignees`,
      headers: { cookie: alice.cookie },
      payload: { userId: outsider.user.id },
    });
    expect(refused.statusCode).toBe(400);

    const removed = await app.inject({
      method: 'DELETE',
      url: `/api/cards/${card.id}/assignees/${alice.user.id}`,
      headers: { cookie: alice.cookie },
    });
    expect(removed.statusCode).toBe(200);
    expect(removed.json().card.assignees).toEqual([]);

    const boardDetail = await getBoard(app, alice.cookie, board.id);
    const boardCard = boardDetail.lists[0]!.cards[0]!;
    expect(boardCard.assignees).toEqual([]);
  });

  it('sets a board-scoped label set on cards and replaces it on save', async () => {
    const { alice, board, card } = await setup();

    const makeLabel = async (name: string, color: string) => {
      const res = await app.inject({
        method: 'POST',
        url: `/api/boards/${board.id}/labels`,
        headers: { cookie: alice.cookie },
        payload: { name, color },
      });
      return res.json().label as { id: string; name: string };
    };
    const design = await makeLabel('Design', '#f472b6');
    const backend = await makeLabel('Backend', '#60a5fa');

    const first = await app.inject({
      method: 'PUT',
      url: `/api/cards/${card.id}/labels`,
      headers: { cookie: alice.cookie },
      payload: { labelIds: [design.id, backend.id, design.id] },
    });
    expect(first.statusCode).toBe(200);
    expect(first.json().card.labels.map((l: { name: string }) => l.name).sort()).toEqual([
      'Backend',
      'Design',
    ]);

    const second = await app.inject({
      method: 'PUT',
      url: `/api/cards/${card.id}/labels`,
      headers: { cookie: alice.cookie },
      payload: { labelIds: [backend.id] },
    });
    expect(second.json().card.labels).toEqual([
      expect.objectContaining({ id: backend.id, name: 'Backend' }),
    ]);

    const otherBoard = await createBoard(app, alice.cookie, 'Other');
    const otherLabel = await app.inject({
      method: 'POST',
      url: `/api/boards/${otherBoard.id}/labels`,
      headers: { cookie: alice.cookie },
      payload: { name: 'Elsewhere', color: '#fbbf24' },
    });
    const foreign = await app.inject({
      method: 'PUT',
      url: `/api/cards/${card.id}/labels`,
      headers: { cookie: alice.cookie },
      payload: { labelIds: [otherLabel.json().label.id] },
    });
    expect(foreign.statusCode).toBe(400);

    // Deleting a label removes it from cards via the cascade.
    await app.inject({
      method: 'DELETE',
      url: `/api/labels/${backend.id}`,
      headers: { cookie: alice.cookie },
    });
    const detail = await app.inject({
      method: 'GET',
      url: `/api/cards/${card.id}`,
      headers: { cookie: alice.cookie },
    });
    expect(detail.json().card.labels).toEqual([]);
  });

  it('sets and clears a card color and due date with version checks', async () => {
    const { alice, card } = await setup();
    const due = dateIn(5);

    const patched = await app.inject({
      method: 'PATCH',
      url: `/api/cards/${card.id}`,
      headers: { cookie: alice.cookie },
      payload: { color: '#818cf8', dueDate: due, baseVersion: 1 },
    });
    expect(patched.statusCode).toBe(200);
    expect(patched.json().card).toMatchObject({ color: '#818cf8', dueDate: due, version: 2 });

    const stale = await app.inject({
      method: 'PATCH',
      url: `/api/cards/${card.id}`,
      headers: { cookie: alice.cookie },
      payload: { color: '#fb7185', baseVersion: 1 },
    });
    expect(stale.statusCode).toBe(409);
    expect(stale.json().current).toMatchObject({ color: '#818cf8', version: 2 });

    const invalidDate = await app.inject({
      method: 'PATCH',
      url: `/api/cards/${card.id}`,
      headers: { cookie: alice.cookie },
      payload: { dueDate: '2026-02-30', baseVersion: 2 },
    });
    expect(invalidDate.statusCode).toBe(400);

    const invalidColor = await app.inject({
      method: 'PATCH',
      url: `/api/cards/${card.id}`,
      headers: { cookie: alice.cookie },
      payload: { color: '#000000', baseVersion: 2 },
    });
    expect(invalidColor.statusCode).toBe(400);

    const cleared = await app.inject({
      method: 'PATCH',
      url: `/api/cards/${card.id}`,
      headers: { cookie: alice.cookie },
      payload: { color: null, dueDate: null, baseVersion: 2 },
    });
    expect(cleared.statusCode).toBe(200);
    expect(cleared.json().card).toMatchObject({ color: null, dueDate: null, version: 3 });
  });

  it('filters by assignee, label and due status, optionally sorted by due date', async () => {
    const { alice, board, list, card } = await setup();
    const today = todayDateString();

    const label = (
      await app.inject({
        method: 'POST',
        url: `/api/boards/${board.id}/labels`,
        headers: { cookie: alice.cookie },
        payload: { name: 'Urgent', color: '#fb7185' },
      })
    ).json().label;

    const other = await createCard(app, alice.cookie, list.id, 'Other card');

    await app.inject({
      method: 'POST',
      url: `/api/cards/${card.id}/assignees`,
      headers: { cookie: alice.cookie },
      payload: { userId: alice.user.id },
    });
    await app.inject({
      method: 'PUT',
      url: `/api/cards/${card.id}/labels`,
      headers: { cookie: alice.cookie },
      payload: { labelIds: [label.id] },
    });
    await app.inject({
      method: 'PATCH',
      url: `/api/cards/${card.id}`,
      headers: { cookie: alice.cookie },
      payload: { dueDate: dateIn(-2), baseVersion: 1 },
    });

    const filter = async (query: string) => {
      const res = await app.inject({
        method: 'GET',
        url: `/api/boards/${board.id}/cards?${query}`,
        headers: { cookie: alice.cookie },
      });
      expect(res.statusCode).toBe(200);
      return res.json() as { cardIds: string[]; total: number; today: string };
    };

    expect((await filter(`assigneeId=${alice.user.id}`)).cardIds).toEqual([card.id]);
    expect((await filter(`labelId=${label.id}`)).cardIds).toEqual([card.id]);
    expect((await filter('due=overdue')).cardIds).toEqual([card.id]);
    expect((await filter('due=today')).cardIds).toEqual([]);
    expect((await filter('due=none')).cardIds).toEqual([other.id]);
    expect((await filter(`assigneeId=${alice.user.id}&labelId=${label.id}&due=overdue`)).cardIds).toEqual([
      card.id,
    ]);

    // Overdue card sorts before the undated one.
    const sorted = await filter('sort=due');
    expect(sorted.cardIds[0]).toBe(card.id);
    expect(sorted.total).toBe(2);

    // The server echoes the caller's local date so clients stay in sync.
    expect((await filter(`today=${today}`)).today).toBe(today);
  });

  it('requires membership for label and card metadata routes', async () => {
    const { board, list, card } = await setup();
    const outsider = await registerUser(app, 'eve', 'Eve');

    const res = await app.inject({
      method: 'POST',
      url: `/api/boards/${board.id}/labels`,
      headers: { cookie: outsider.cookie },
      payload: { name: 'Sneaky', color: '#fbbf24' },
    });
    expect(res.statusCode).toBe(403);

    const res2 = await app.inject({
      method: 'POST',
      url: `/api/cards/${card.id}/assignees`,
      headers: { cookie: outsider.cookie },
      payload: { userId: outsider.user.id },
    });
    expect(res2.statusCode).toBe(403);

    const res3 = await app.inject({
      method: 'GET',
      url: `/api/boards/${board.id}/cards`,
      headers: { cookie: outsider.cookie },
    });
    expect(res3.statusCode).toBe(403);
    expect(list.id).toBeTruthy();
  });
});
