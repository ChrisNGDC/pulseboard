import type { FastifyInstance } from 'fastify';
import type { ServerMessage } from '@pulseboard/shared';
import { getBoardForUser } from '../lib/permissions';
import { parseCookieHeader, resolveSession, SESSION_COOKIE } from '../lib/session';

const WS_OPEN = 1;

export function realtimeRoutes(app: FastifyInstance): void {
  // Kept synchronous on purpose: the message listener must be attached before
  // the first client frame arrives. Session lookup is awaited per message.
  app.get('/ws', { websocket: true }, (socket, req) => {
    const cookies = parseCookieHeader(req.headers.cookie);
    const userPromise = resolveSession(app.db, cookies[SESSION_COOKIE], app.sessionSecret);
    let authFailed = false;

    // Per-socket budget: 40 frames per rolling 10 second window.
    const RATE_WINDOW_MS = 10_000;
    const RATE_MAX = 40;
    let windowStartedAt = Date.now();
    let windowCount = 0;
    let rateWarned = false;

    const send = (message: ServerMessage) => {
      if (socket.readyState === WS_OPEN) socket.send(JSON.stringify(message));
    };

    socket.on('message', (raw) => {
      handleMessage(raw).catch(() => {
        send({ type: 'error', message: 'Message could not be processed', code: 'internal' });
      });
    });

    // Reject quietly-connected sockets as soon as the session lookup finishes.
    userPromise
      .then((user) => {
        if (user || authFailed) return;
        authFailed = true;
        req.log.warn({ ip: req.ip }, 'WebSocket authentication failed');
        send({ type: 'error', message: 'Not authenticated', code: 'unauthorized' });
        socket.close(4401, 'Unauthorized');
      })
      .catch(() => {
        req.log.warn('WebSocket session lookup failed');
        socket.close(1011, 'Session lookup failed');
      });

    async function handleMessage(raw: unknown): Promise<void> {
      const now = Date.now();
      if (now - windowStartedAt >= RATE_WINDOW_MS) {
        windowStartedAt = now;
        windowCount = 0;
        rateWarned = false;
      }
      windowCount += 1;
      if (windowCount > RATE_MAX) {
        if (!rateWarned) {
          rateWarned = true;
          send({ type: 'error', message: 'Too many messages', code: 'rate_limited' });
        }
        return;
      }

      const user = await userPromise;
      if (!user) {
        if (!authFailed) {
          authFailed = true;
          send({ type: 'error', message: 'Not authenticated', code: 'unauthorized' });
          socket.close(4401, 'Unauthorized');
        }
        return;
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(String(raw));
      } catch {
        send({ type: 'error', message: 'Messages must be JSON', code: 'bad_json' });
        return;
      }

      if (typeof parsed !== 'object' || parsed === null || !('type' in parsed)) {
        send({ type: 'error', message: 'Missing message type', code: 'bad_message' });
        return;
      }

      const message = parsed as {
        type: unknown;
        boardId?: unknown;
        cardId?: unknown;
        x?: unknown;
        y?: unknown;
      };

      if (message.type === 'ping') {
        send({ type: 'pong' });
        return;
      }

      if (message.type === 'unsubscribe') {
        app.hub.disconnect(socket);
        return;
      }

      if (message.type === 'presence.editing') {
        if (
          typeof message.boardId !== 'string' ||
          !message.boardId ||
          message.boardId.length > 100
        ) {
          send({ type: 'error', message: 'boardId is invalid', code: 'bad_message' });
          return;
        }
        const cardId = message.cardId;
        if (cardId !== null && (typeof cardId !== 'string' || cardId.length > 100)) {
          send({ type: 'error', message: 'Invalid cardId', code: 'bad_message' });
          return;
        }
        app.hub.setEditing(socket, message.boardId, cardId as string | null);
        return;
      }

      if (message.type === 'presence.cursor') {
        if (
          typeof message.boardId !== 'string' ||
          !message.boardId ||
          message.boardId.length > 100
        ) {
          send({ type: 'error', message: 'boardId is invalid', code: 'bad_message' });
          return;
        }
        const { x, y } = message;
        if (
          typeof x !== 'number' ||
          typeof y !== 'number' ||
          !Number.isFinite(x) ||
          !Number.isFinite(y) ||
          x < 0 ||
          x > 1 ||
          y < 0 ||
          y > 1
        ) {
          send({ type: 'error', message: 'Invalid cursor position', code: 'bad_message' });
          return;
        }
        app.hub.setCursor(socket, message.boardId, x, y);
        return;
      }

      if (message.type === 'subscribe') {
        if (
          typeof message.boardId !== 'string' ||
          !message.boardId ||
          message.boardId.length > 100
        ) {
          send({ type: 'error', message: 'boardId is invalid', code: 'bad_message' });
          return;
        }

        const board = await getBoardForUser(app.db, message.boardId, user);
        if (!board) {
          send({
            type: 'error',
            message: 'Board not found or access denied',
            code: 'not_found',
          });
          return;
        }

        const change = app.hub.subscribe(socket, board.id, user);
        send({ type: 'ready', boardId: board.id, viewers: change.viewers });
        return;
      }

      send({ type: 'error', message: 'Unknown message type', code: 'bad_message' });
    }

    const keepAlive = setInterval(() => {
      if (socket.readyState === WS_OPEN) socket.ping();
    }, 30_000);

    socket.on('close', () => {
      clearInterval(keepAlive);
      app.hub.disconnect(socket);
    });
    socket.on('error', () => {
      clearInterval(keepAlive);
      app.hub.disconnect(socket);
    });
  });
}
