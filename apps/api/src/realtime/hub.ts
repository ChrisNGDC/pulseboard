import type { WebSocket } from 'ws';
import type { ServerMessage, User, Viewer } from '@pulseboard/shared';
import { PresenceRegistry } from '../lib/presence';

interface ConnectionMeta {
  boardId: string;
  userId: string;
  displayName: string;
  connectionId: string;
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
    });

    let room = this.rooms.get(boardId);
    if (!room) {
      room = new Set();
      this.rooms.set(boardId, room);
    }
    room.add(socket);

    const change = this.presence.join(boardId, user.id, user.displayName, connectionId);
    this.broadcast(boardId, {
      type: 'board.viewers',
      boardId,
      viewers: change.viewers,
      joined: change.joined,
    });

    return change;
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
    if (change.left) {
      this.broadcast(meta.boardId, {
        type: 'board.viewers',
        boardId: meta.boardId,
        viewers: change.viewers,
        left: change.left,
      });
    }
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
    return this.presence.viewers(boardId);
  }

  get activeConnections(): number {
    return this.connections.size;
  }
}
