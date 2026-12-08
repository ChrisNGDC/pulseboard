#!/usr/bin/env node
/**
 * End-to-end smoke test against a running Pulseboard instance.
 *
 *   SMOKE_USERNAME=admin SMOKE_PASSWORD=... npm run smoke:prod
 *
 * Optional: SMOKE_BASE_URL (default http://127.0.0.1:4000).
 * Creates a throwaway board (list + card + share), checks search and the
 * WebSocket handshake, then deletes the board.
 */
import { WebSocket } from 'ws';

const baseUrl = (process.env.SMOKE_BASE_URL ?? 'http://127.0.0.1:4000').replace(/\/+$/, '');
const username = process.env.SMOKE_USERNAME;
const password = process.env.SMOKE_PASSWORD;

let failures = 0;

function pass(name, detail = '') {
  console.log(`ok   ${name}${detail ? ` (${detail})` : ''}`);
}

function fail(name, error) {
  failures += 1;
  console.error(`FAIL ${name}: ${error instanceof Error ? error.message : error}`);
}

async function step(name, fn) {
  try {
    const detail = await fn();
    pass(name, detail);
  } catch (error) {
    fail(name, error);
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function cookiesFrom(response) {
  const raw = response.headers.getSetCookie?.() ?? [];
  if (raw.length === 0) {
    const single = response.headers.get('set-cookie');
    if (single) raw.push(single);
  }
  return raw.map((value) => value.split(';')[0]).join('; ');
}

async function json(response) {
  const text = await response.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`Expected JSON, got ${response.status}: ${text.slice(0, 120)}`);
  }
}

async function main() {
  if (!username || !password) {
    throw new Error('Set SMOKE_USERNAME and SMOKE_PASSWORD to an existing account.');
  }

  console.log(`Smoke testing ${baseUrl}`);

  await step('GET /healthz', async () => {
    const res = await fetch(`${baseUrl}/healthz`);
    const body = await json(res);
    assert(res.status === 200 && body.ok === true, `status ${res.status}`);
    return `db=${body.db}`;
  });

  await step('GET / serves the SPA', async () => {
    const res = await fetch(`${baseUrl}/`, { headers: { accept: 'text/html' } });
    const html = await res.text();
    assert(res.status === 200, `status ${res.status}`);
    assert(/<div id="root"/.test(html), 'missing root element');
    return `${html.length} bytes`;
  });

  const login = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  const loginBody = await json(login);
  if (login.status !== 200) {
    fail('POST /api/auth/login', new Error(`status ${login.status}: ${loginBody.message ?? ''}`));
    process.exitCode = 1;
    return;
  }
  pass('POST /api/auth/login', loginBody.user?.username);
  const cookie = cookiesFrom(login);
  const auth = { cookie, 'content-type': 'application/json' };

  await step('GET /api/me', async () => {
    const res = await fetch(`${baseUrl}/api/me`, { headers: { cookie } });
    const body = await json(res);
    assert(res.status === 200 && body.user?.id, `status ${res.status}`);
    return body.user.username;
  });

  const boardRes = await fetch(`${baseUrl}/api/boards`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ name: `Smoke ${new Date().toISOString()}` }),
  });
  const boardBody = await json(boardRes);
  if (boardRes.status !== 201) {
    fail('POST /api/boards', new Error(`${boardRes.status}: ${boardBody.message ?? ''}`));
    process.exitCode = 1;
    return;
  }
  const board = boardBody.board;
  pass('POST /api/boards', board.id);

  let listId = null;
  let cardId = null;
  let shareToken = null;

  try {
    await step('POST /api/boards/:id/lists', async () => {
      const res = await fetch(`${baseUrl}/api/boards/${board.id}/lists`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ title: 'Smoke list' }),
      });
      const body = await json(res);
      assert(res.status === 201, `status ${res.status}`);
      listId = body.list.id;
      return listId;
    });

    await step('POST /api/lists/:id/cards', async () => {
      const res = await fetch(`${baseUrl}/api/lists/${listId}/cards`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({
          title: 'Smoke zephyrquartz card',
          description: 'Created by scripts/smoke.mjs',
        }),
      });
      const body = await json(res);
      assert(res.status === 201, `status ${res.status}`);
      cardId = body.card.id;
      return cardId;
    });

    await step('GET /api/search finds the card', async () => {
      const res = await fetch(`${baseUrl}/api/search?q=zephyrquartz`, {
        headers: { cookie },
      });
      const body = await json(res);
      assert(res.status === 200, `status ${res.status}`);
      const ids = (body.results ?? []).map((row) => row.card.id);
      assert(ids.includes(cardId), 'created card missing from search results');
      return `${ids.length} result(s)`;
    });

    await step('POST /api/boards/:id/share + public read', async () => {
      const res = await fetch(`${baseUrl}/api/boards/${board.id}/share`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({}),
      });
      const body = await json(res);
      assert(res.status === 200 || res.status === 201, `share status ${res.status}`);
      shareToken = body.share?.token ?? body.token;
      assert(shareToken, 'no share token returned');
      const pub = await fetch(`${baseUrl}/api/public/boards/${shareToken}`);
      const pubBody = await json(pub);
      assert(pub.status === 200, `public status ${pub.status}`);
      assert(pubBody.board?.id === board.id, 'public board mismatch');
      return shareToken.slice(0, 8) + '…';
    });

    await step('WebSocket subscribe', async () => {
      const wsUrl = baseUrl.replace(/^http/, 'ws') + '/ws';
      const messages = [];
      const socket = new WebSocket(wsUrl, { headers: { cookie } });
      const ready = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('timeout waiting for ready')), 5_000);
        socket.on('open', () => {
          socket.send(JSON.stringify({ type: 'subscribe', boardId: board.id }));
        });
        socket.on('message', (data) => {
          const message = JSON.parse(String(data));
          messages.push(message.type);
          if (message.type === 'ready') {
            clearTimeout(timer);
            resolve(message);
          }
          if (message.type === 'error') {
            clearTimeout(timer);
            reject(new Error(message.message ?? message.code));
          }
        });
        socket.on('error', (error) => {
          clearTimeout(timer);
          reject(error);
        });
      });
      socket.close();
      assert(ready.boardId === board.id, 'ready board mismatch');
      return `viewers=${ready.viewers?.length ?? 0}`;
    });
  } finally {
    if (cardId) {
      await fetch(`${baseUrl}/api/cards/${cardId}`, { method: 'DELETE', headers: auth }).catch(
        () => {},
      );
    }
    await fetch(`${baseUrl}/api/boards/${board.id}`, { method: 'DELETE', headers: auth }).catch(
      () => {},
    );
  }

  if (failures > 0) {
    console.error(`\n${failures} smoke check(s) failed`);
    process.exitCode = 1;
  } else {
    console.log('\nAll smoke checks passed');
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
