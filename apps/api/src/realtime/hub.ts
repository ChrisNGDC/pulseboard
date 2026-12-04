import type { WebSocket } from 'ws';
import type { BoardCursor, ServerMessage, User, Viewer } from '@pulseboard/shared';
import { PresenceRegistry } from '../lib/presence';

interface ConnectionMeta {
  boardId: string;
  userId: string;
  displayName: string;
  connectionId: string;
  editingCardId: string | null;
  cursor: { x: number; y: number } | null;
}

const WS_OPEN = 1;

/**
 * In-memory realtime hub. Rooms are keyed by board id; presence is deduped
 * per user so two tabs of the same account show as one viewer.
 */
export class RealtimeHub {
  private rooms = new Map<string, Set<WebSocket>>();
  private connections = new Map<WebSocket, ConnectionMeta>();
  private presence = new PresenceRegistry();
  private connectionSeq = 0;

  subscribe(
    socket: WebSocket,
    boardId: string,
    user: User,
  ): { viewers: Viewer[]; joined?: Viewer } {
    // A socket belongs to at most one board room.
    this.detach(socket);

    const connectionId = `conn-${++this.connectionSeq}`;
    this.connections.set(socket, {
      boardId,
      userId: user.id,
      displayName: user.displayName,
      connectionId,
      editingCardId: null,
      cursor: null,
    });

    let room = this.rooms.get(boardId);
    if (!room) {
      room = new Set();
      this.rooms.set(boardId, room);
    }
    room.add(socket);

    const change = this.presence.join(boardId, user.id, user.displayName, connectionId);
    const viewers = this.viewers(boardId);
    this.broadcast(boardId, {
      type: 'board.viewers',
      boardId,
      viewers,
      joined: change.joined,
    });

    return { viewers, joined: change.joined };
  }

  disconnect(socket: WebSocket): void {
    this.detach(socket);
  }

  private detach(socket: WebSocket): void {
    const meta = this.connections.get(socket);
    if (!meta) return;
    this.connections.delete(socket);

    const room = this.rooms.get(meta.boardId);
    if (room) {
      room.delete(socket);
      if (room.size === 0) this.rooms.delete(meta.boardId);
    }

    const change = this.presence.leave(meta.boardId, meta.userId, meta.connectionId);
    if (change.left || meta.editingCardId) {
      this.broadcast(meta.boardId, {
        type: 'board.viewers',
        boardId: meta.boardId,
        viewers: this.viewers(meta.boardId),
        left: change.left,
      });
    }
    this.broadcast(meta.boardId, {
      type: 'board.cursors',
      boardId: meta.boardId,
      cursors: this.cursors(meta.boardId),
    });
  }

  setEditing(socket: WebSocket, boardId: string, cardId: string | null): void {
    const meta = this.connections.get(socket);
    if (!meta || meta.boardId !== boardId) return;
    if (meta.editingCardId === cardId) return;
    meta.editingCardId = cardId;
    this.broadcast(boardId, {
      type: 'board.viewers',
      boardId,
      viewers: this.viewers(boardId),
    });
  }

  setCursor(socket: WebSocket, boardId: string, x: number, y: number): void {
    const meta = this.connections.get(socket);
    if (!meta || meta.boardId !== boardId) return;
    meta.cursor = { x, y };
    this.broadcast(
      boardId,
      { type: 'board.cursors', boardId, cursors: this.cursors(boardId) },
      socket,
    );
  }

  cursors(boardId: string): BoardCursor[] {
    const byUser = new Map<string, BoardCursor>();
    for (const [socket, meta] of this.connections) {
      if (meta.boardId !== boardId || !meta.cursor) continue;
      const room = this.rooms.get(boardId);
      if (!room?.has(socket)) continue;
      byUser.set(meta.userId, {
        userId: meta.userId,
        displayName: meta.displayName,
        x: meta.cursor.x,
        y: meta.cursor.y,
      });
    }
    return [...byUser.values()];
  }

  broadcast(boardId: string, message: ServerMessage, except?: WebSocket): void {
    const room = this.rooms.get(boardId);
    if (!room) return;
    const payload = JSON.stringify(message);
    for (const socket of room) {
      if (socket === except) continue;
      if (socket.readyState === WS_OPEN) socket.send(payload);
    }
  }

  viewers(boardId: string): Viewer[] {
    const editingByUser = new Map<string, string>();
    for (const meta of this.connections.values()) {
      if (meta.boardId === boardId && meta.editingCardId) {
        editingByUser.set(meta.userId, meta.editingCardId);
      }
    }
    return this.presence
      .viewers(boardId)
      .map((viewer) => ({ ...viewer, editingCardId: editingByUser.get(viewer.userId) ?? null }));
  }

  get activeConnections(): number {
    return this.connections.size;
  }
}
