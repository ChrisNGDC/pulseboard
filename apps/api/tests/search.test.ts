import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildFtsQuery } from '../src/lib/search';
import {
  createBoard,
  createCard,
  createList,
  createTestApp,
  registerUser,
} from './helpers';

let app: FastifyInstance;

beforeEach(async () => {
  app = await createTestApp();
});

afterEach(async () => {
  await app.close();
});

describe('buildFtsQuery', () => {
  it('lowercases and prefix-matches tokens', () => {
    expect(buildFtsQuery('Offline Queue')).toBe('offline:* & queue:*');
    expect(buildFtsQuery('  offl ')).toBe('offl:*');
  });

  it('returns null when there is nothing searchable', () => {
    expect(buildFtsQuery('')).toBeNull();
    expect(buildFtsQuery('   ')).toBeNull();
    expect(buildFtsQuery('!!!')).toBeNull();
    expect(buildFtsQuery(undefined)).toBeNull();
  });

  it('caps tokens and strips quotes', () => {
    expect(buildFtsQuery('a b c d e f g h i j')).toBe(
      'a:* & b:* & c:* & d:* & e:* & f:* & g:* & h:*',
    );
    expect(buildFtsQuery('say "hi"')).toBe('say:* & hi:*');
    expect(buildFtsQuery('rock & roll!')).toBe('rock:* & roll:*');
  });
});

describe('card search', () => {
  async function setup() {
    const alice = await registerUser(app, 'alice', 'Alice');
    const board = await createBoard(app, alice.cookie);
    const list = await createList(app, alice.cookie, board.id, 'Todo');
    const presence = await createCard(
      app,
      alice.cookie,
      list.id,
      'Realtime presence avatars',
      'Live cursors travel over the websocket.',
    );
    const generic = await createCard(
      app,
      alice.cookie,
      list.id,
      'Generic follow-up',
      'Mentions nothing relevant.',
    );
    const keyboard = await createCard(app, alice.cookie, list.id, 'Keyboard shortcuts');
    return { alice, board, list, presence, generic, keyboard };
  }

  const search = async (cookie: string, boardId: string, query: string) => {
    const res = await app.inject({
      method: 'GET',
      url: `/api/boards/${boardId}/cards?q=${encodeURIComponent(query)}`,
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
    return res.json() as { cardIds: string[]; total: number };
  };

  it('searches titles, descriptions, comments and checklist items', async () => {
    const { alice, board, presence, keyboard } = await setup();

    expect((await search(alice.cookie, board.id, 'presence')).cardIds).toEqual([presence.id]);
    expect((await search(alice.cookie, board.id, 'websocket')).cardIds).toEqual([presence.id]);

    const comment = await app.inject({
      method: 'POST',
      url: `/api/cards/${keyboard.id}/comments`,
      headers: { cookie: alice.cookie },
      payload: { body: 'Add a **command palette** shortcut too' },
    });
    expect(comment.statusCode).toBe(201);
    expect((await search(alice.cookie, board.id, 'palette')).cardIds).toEqual([keyboard.id]);

    const item = await app.inject({
      method: 'POST',
      url: `/api/cards/${keyboard.id}/checklist`,
      headers: { cookie: alice.cookie },
      payload: { title: 'Flibbertigibbet acceptance check' },
    });
    expect(item.statusCode).toBe(201);
    expect((await search(alice.cookie, board.id, 'flibber')).cardIds).toEqual([keyboard.id]);

    expect((await search(alice.cookie, board.id, 'nothingmatches')).cardIds).toEqual([]);
  });

  it('keeps the search index in sync with edits and deletes', async () => {
    const { alice, board, presence, keyboard } = await setup();

    const edited = await app.inject({
      method: 'PATCH',
      url: `/api/cards/${presence.id}`,
      headers: { cookie: alice.cookie },
      payload: { title: 'Presence renamed', description: 'Cursors now travel over SSE.', baseVersion: 1 },
    });
    expect(edited.statusCode).toBe(200);

    expect((await search(alice.cookie, board.id, 'realtime')).cardIds).toEqual([]);
    expect((await search(alice.cookie, board.id, 'renamed')).cardIds).toEqual([presence.id]);
    expect((await search(alice.cookie, board.id, 'websocket')).cardIds).toEqual([]);

    const item = await app.inject({
      method: 'POST',
      url: `/api/cards/${keyboard.id}/checklist`,
      headers: { cookie: alice.cookie },
      payload: { title: 'Temporary zebra token' },
    });
    const itemId = item.json().card.checklist[0].id as string;
    expect((await search(alice.cookie, board.id, 'zebra')).cardIds).toEqual([keyboard.id]);

    await app.inject({
      method: 'DELETE',
      url: `/api/cards/${keyboard.id}/checklist/${itemId}`,
      headers: { cookie: alice.cookie },
    });
    expect((await search(alice.cookie, board.id, 'zebra')).cardIds).toEqual([]);

    await app.inject({
      method: 'DELETE',
      url: `/api/cards/${keyboard.id}`,
      headers: { cookie: alice.cookie },
    });
    expect((await search(alice.cookie, board.id, 'keyboard')).cardIds).toEqual([]);
  });

  it('ranks title matches above description matches', async () => {
    const { alice, board, list } = await setup();
    const inDescription = await createCard(
      app,
      alice.cookie,
      list.id,
      'Unrelated title',
      'The word roadmap appears only here.',
    );
    const inTitle = await createCard(app, alice.cookie, list.id, 'Roadmap planning');
    void inDescription;

    const result = await search(alice.cookie, board.id, 'roadmap');
    expect(result.cardIds[0]).toBe(inTitle.id);
    expect(result.cardIds).toHaveLength(2);
  });

  it('scopes search to the requested board', async () => {
    const { alice, board } = await setup();
    const bob = await registerUser(app, 'bob', 'Bob');
    const otherBoard = await createBoard(app, bob.cookie, 'Bob board');
    const bobList = await createList(app, bob.cookie, otherBoard.id, 'Todo');
    await createCard(app, bob.cookie, bobList.id, 'Presence on a private board');

    const result = await search(alice.cookie, board.id, 'presence');
    expect(result.cardIds).toHaveLength(1);
    expect(result.total).toBe(1);
  });

  it('combines free text with metadata filters', async () => {
    const { alice, board, presence } = await setup();
    await app.inject({
      method: 'POST',
      url: `/api/cards/${presence.id}/assignees`,
      headers: { cookie: alice.cookie },
      payload: { userId: alice.user.id },
    });

    const res = await app.inject({
      method: 'GET',
      url: `/api/boards/${board.id}/cards?q=presence&assigneeId=${alice.user.id}`,
      headers: { cookie: alice.cookie },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().cardIds).toEqual([presence.id]);
  });
});
