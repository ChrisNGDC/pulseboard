import { once } from 'node:events';
import type { FastifyInstance } from 'fastify';
import { WebSocket } from 'ws';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ServerMessage } from '@pulseboard/shared';
import { boardMembers } from '../src/db/schema';
import {
  createBoard,
  createCard,
  createList,
  createTestApp,
  registerUser,
} from './helpers';

let app: FastifyInstance | null = null;

beforeEach(async () => {
  app = await createTestApp();
});

afterEach(async () => {
  await app?.close();
  app = null;
});

class Inbox {
  private queue: ServerMessage[] = [];
  private waiter: {
    predicate: (message: ServerMessage) => boolean;
    resolve: (message: ServerMessage) => void;
    timer: NodeJS.Timeout;
  } | null = null;

  constructor(ws: WebSocket) {
    ws.on('message', (data) => this.receive(JSON.parse(String(data)) as ServerMessage));
  }

  private receive(message: ServerMessage): void {
    if (this.waiter && this.waiter.predicate(message)) {
      const waiter = this.waiter;
      this.waiter = null;
      clearTimeout(waiter.timer);
      waiter.resolve(message);
      return;
    }
    this.queue.push(message);
  }

  next(
    predicate: (message: ServerMessage) => boolean = () => true,
    timeoutMs = 5_000,
  ): Promise<ServerMessage> {
    const index = this.queue.findIndex(predicate);
    if (index >= 0) return Promise.resolve(this.queue.splice(index, 1)[0]!);

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiter = null;
        reject(new Error('Timed out waiting for WebSocket message'));
      }, timeoutMs);
      this.waiter = { predicate, resolve, timer };
    });
  }
}

function openSocket(port: number, cookie?: string): Promise<{ ws: WebSocket; inbox: Inbox }> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, {
      headers: cookie ? { cookie } : undefined,
    });
    const inbox = new Inbox(ws);
    ws.once('open', () => resolve({ ws, inbox }));
    ws.once('error', reject);
  });
}

async function listenPort(instance: FastifyInstance): Promise<number> {
  await instance.listen({ port: 0, host: '127.0.0.1' });
  const address = instance.server.address();
  if (!address || typeof address === 'string') throw new Error('No TCP address');
  return address.port;
}

describe('realtime websocket', () => {
  it('broadcasts cards and deduped presence to board members', async () => {
    const instance = app!;
    const alice = await registerUser(instance, 'alice', 'Alice');
    const bob = await registerUser(instance, 'bob', 'Bob');
    const board = await createBoard(instance, alice.cookie, 'Realtime');

    instance.db
      .insert(boardMembers)
      .values({ boardId: board.id, userId: bob.user.id, addedAt: new Date().toISOString() })
      .run();

    const port = await listenPort(instance);

    const connA = await openSocket(port, alice.cookie);
    connA.ws.send(JSON.stringify({ type: 'subscribe', boardId: board.id }));
    const readyA = await connA.inbox.next((m) => m.type === 'ready');
    expect(readyA.type).toBe('ready');
    if (readyA.type === 'ready') {
      expect(readyA.viewers.map((v) => v.displayName)).toEqual(['Alice']);
    }

    const connB = await openSocket(port, bob.cookie);
    connB.ws.send(JSON.stringify({ type: 'subscribe', boardId: board.id }));
    const readyB = await connB.inbox.next((m) => m.type === 'ready');
    expect(readyB.type).toBe('ready');

    const twoViewers = await connA.inbox.next(
      (m) => m.type === 'board.viewers' && m.viewers.length === 2,
    );
    if (twoViewers.type === 'board.viewers') {
      expect(twoViewers.viewers.map((v) => v.displayName).sort()).toEqual(['Alice', 'Bob']);
      expect(twoViewers.joined?.displayName).toBe('Bob');
    }

    const list = await createList(instance, alice.cookie, board.id, 'Todo');
    const card = await createCard(instance, alice.cookie, list.id, 'Broadcast me');

    const createdForA = await connA.inbox.next((m) => m.type === 'card.created');
    const createdForB = await connB.inbox.next((m) => m.type === 'card.created');
    if (createdForA.type === 'card.created' && createdForB.type === 'card.created') {
      expect(createdForA.card.id).toBe(card.id);
      expect(createdForB.card.id).toBe(card.id);
      expect(createdForB.actor.displayName).toBe('Alice');
    }

    // Both users' tabs of the same account dedupe to one viewer.
    const connA2 = await openSocket(port, alice.cookie);
    connA2.ws.send(JSON.stringify({ type: 'subscribe', boardId: board.id }));
    await connA2.inbox.next((m) => m.type === 'ready');
    const stillTwo = await connB.inbox.next(
      (m) => m.type === 'board.viewers' && m.viewers.length === 2,
    );
    if (stillTwo.type === 'board.viewers') {
      expect(stillTwo.viewers).toHaveLength(2);
    }

    const closeB = once(connB.ws, 'close');
    connB.ws.close();
    await closeB;

    const leftEvent = await connA.inbox.next(
      (m) => m.type === 'board.viewers' && m.viewers.length === 1 && Boolean(m.left),
    );
    if (leftEvent.type === 'board.viewers') {
      expect(leftEvent.left?.displayName).toBe('Bob');
    }

    connA.ws.close();
    connA2.ws.close();
    await Promise.all([once(connA.ws, 'close'), once(connA2.ws, 'close')]);
  });

  it('rejects unauthenticated sockets', async () => {
    const instance = app!;
    const port = await listenPort(instance);
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    const closed = once(ws, 'close');
    const [code] = (await closed) as [number, string];
    expect(code).toBe(4401);
  });

  it('rejects subscribing to a board the user is not a member of', async () => {
    const instance = app!;
    const alice = await registerUser(instance, 'alice', 'Alice');
    const bob = await registerUser(instance, 'bob', 'Bob');
    const board = await createBoard(instance, alice.cookie, 'Private');

    const port = await listenPort(instance);
    const conn = await openSocket(port, bob.cookie);
    conn.ws.send(JSON.stringify({ type: 'subscribe', boardId: board.id }));

    const error = await conn.inbox.next((m) => m.type === 'error');
    if (error.type === 'error') expect(error.code).toBe('not_found');

    conn.ws.close();
    await once(conn.ws, 'close');
  });

  it('broadcasts editing presence and live cursors, cleaning up on disconnect', async () => {
    const instance = app!;
    const alice = await registerUser(instance, 'alice', 'Alice');
    const bob = await registerUser(instance, 'bob', 'Bob');
    const board = await createBoard(instance, alice.cookie, 'Presence');
    instance.db
      .insert(boardMembers)
      .values({ boardId: board.id, userId: bob.user.id, addedAt: new Date().toISOString() })
      .run();
    const list = await createList(instance, alice.cookie, board.id, 'Todo');
    const card = await createCard(instance, alice.cookie, list.id, 'Edit me');

    const port = await listenPort(instance);
    const connA = await openSocket(port, alice.cookie);
    connA.ws.send(JSON.stringify({ type: 'subscribe', boardId: board.id }));
    await connA.inbox.next((m) => m.type === 'ready');

    const connB = await openSocket(port, bob.cookie);
    connB.ws.send(JSON.stringify({ type: 'subscribe', boardId: board.id }));
    await connB.inbox.next((m) => m.type === 'ready');

    connA.ws.send(
      JSON.stringify({ type: 'presence.editing', boardId: board.id, cardId: card.id }),
    );
    const editing = await connB.inbox.next(
      (m) =>
        m.type === 'board.viewers' &&
        m.viewers.some((v) => v.userId === alice.user.id && v.editingCardId === card.id),
    );
    if (editing.type === 'board.viewers') {
      expect(editing.viewers.find((v) => v.userId === alice.user.id)?.editingCardId).toBe(card.id);
    }

    connA.ws.send(
      JSON.stringify({ type: 'presence.cursor', boardId: board.id, x: 0.25, y: 0.75 }),
    );
    const cursors = await connB.inbox.next(
      (m) => m.type === 'board.cursors' && m.cursors.length > 0,
    );
    if (cursors.type === 'board.cursors') {
      expect(cursors.cursors[0]).toMatchObject({
        userId: alice.user.id,
        displayName: 'Alice',
        x: 0.25,
        y: 0.75,
      });
    }

    connA.ws.send(
      JSON.stringify({ type: 'presence.cursor', boardId: board.id, x: 1.5, y: 0 }),
    );
    const invalid = await connA.inbox.next((m) => m.type === 'error');
    if (invalid.type === 'error') expect(invalid.code).toBe('bad_message');

    connB.ws.send(
      JSON.stringify({ type: 'presence.editing', boardId: board.id, cardId: card.id }),
    );
    await connA.inbox.next(
      (m) =>
        m.type === 'board.viewers' &&
        m.viewers.some((v) => v.userId === bob.user.id && v.editingCardId === card.id),
    );

    const closed = once(connB.ws, 'close');
    connB.ws.close();
    await closed;

    const cleaned = await connA.inbox.next(
      (m) => m.type === 'board.viewers' && m.viewers.length === 1 && Boolean(m.left),
    );
    if (cleaned.type === 'board.viewers') {
      expect(cleaned.left?.displayName).toBe('Bob');
      expect(cleaned.viewers.map((v) => v.userId)).toEqual([alice.user.id]);
      expect(cleaned.viewers[0]?.editingCardId).toBe(card.id);
    }

    connA.ws.close();
    await once(connA.ws, 'close');
  });

  it('broadcasts label lifecycle and card label updates', async () => {
    const instance = app!;
    const alice = await registerUser(instance, 'alice', 'Alice');
    const board = await createBoard(instance, alice.cookie, 'Labels');
    const list = await createList(instance, alice.cookie, board.id, 'Todo');
    const card = await createCard(instance, alice.cookie, list.id, 'Tag me');

    const port = await listenPort(instance);
    const conn = await openSocket(port, alice.cookie);
    conn.ws.send(JSON.stringify({ type: 'subscribe', boardId: board.id }));
    await conn.inbox.next((m) => m.type === 'ready');

    const created = await instance.inject({
      method: 'POST',
      url: `/api/boards/${board.id}/labels`,
      headers: { cookie: alice.cookie },
      payload: { name: 'Design', color: '#f472b6' },
    });
    expect(created.statusCode).toBe(201);
    const labelId = created.json().label.id as string;
    const labelEvent = await conn.inbox.next((m) => m.type === 'label.created');
    if (labelEvent.type === 'label.created') {
      expect(labelEvent.label.id).toBe(labelId);
      expect(labelEvent.actor.displayName).toBe('Alice');
    }

    const tagged = await instance.inject({
      method: 'PUT',
      url: `/api/cards/${card.id}/labels`,
      headers: { cookie: alice.cookie },
      payload: { labelIds: [labelId] },
    });
    expect(tagged.statusCode).toBe(200);
    const taggedEvent = await conn.inbox.next(
      (m) => m.type === 'card.updated' && m.card.id === card.id,
    );
    if (taggedEvent.type === 'card.updated') {
      expect(taggedEvent.card.labels.map((label) => label.id)).toEqual([labelId]);
    }

    const renamed = await instance.inject({
      method: 'PATCH',
      url: `/api/labels/${labelId}`,
      headers: { cookie: alice.cookie },
      payload: { name: 'Product', color: '#34d399' },
    });
    expect(renamed.statusCode).toBe(200);
    const renamedEvent = await conn.inbox.next((m) => m.type === 'label.updated');
    if (renamedEvent.type === 'label.updated') {
      expect(renamedEvent.label.name).toBe('Product');
    }

    const removed = await instance.inject({
      method: 'DELETE',
      url: `/api/labels/${labelId}`,
      headers: { cookie: alice.cookie },
    });
    expect(removed.statusCode).toBe(200);
    const removedEvent = await conn.inbox.next((m) => m.type === 'label.deleted');
    if (removedEvent.type === 'label.deleted') {
      expect(removedEvent.labelId).toBe(labelId);
    }

    conn.ws.close();
    await once(conn.ws, 'close');
  });
});
