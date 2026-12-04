import type { Viewer } from '@pulseboard/shared';

interface PresenceEntry {
  displayName: string;
  connections: Set<string>;
}

export interface PresenceChange {
  viewers: Viewer[];
  joined?: Viewer;
  left?: Viewer;
}

/**
 * Tracks who is viewing a board. Multiple sockets from the same user count
 * as a single viewer; the viewer disappears only when the last socket closes.
 */
export class PresenceRegistry {
  private rooms = new Map<string, Map<string, PresenceEntry>>();

  join(
    boardId: string,
    userId: string,
    displayName: string,
    connectionId: string,
  ): PresenceChange {
    let room = this.rooms.get(boardId);
    if (!room) {
      room = new Map();
      this.rooms.set(boardId, room);
    }

    let entry = room.get(userId);
    const wasPresent = Boolean(entry && entry.connections.size > 0);
    if (!entry) {
      entry = { displayName, connections: new Set() };
      room.set(userId, entry);
    }
    entry.displayName = displayName;
    entry.connections.add(connectionId);

    return {
      viewers: this.viewers(boardId),
      joined: wasPresent ? undefined : { userId, displayName },
    };
  }

  leave(boardId: string, userId: string, connectionId: string): PresenceChange {
    const room = this.rooms.get(boardId);
    const entry = room?.get(userId);
    if (!room || !entry) return { viewers: this.viewers(boardId) };

    entry.connections.delete(connectionId);
    if (entry.connections.size > 0) {
      return { viewers: this.viewers(boardId) };
    }

    room.delete(userId);
    if (room.size === 0) this.rooms.delete(boardId);

    return {
      viewers: this.viewers(boardId),
      left: { userId, displayName: entry.displayName },
    };
  }

  viewers(boardId: string): Viewer[] {
    const room = this.rooms.get(boardId);
    if (!room) return [];
    return [...room.entries()]
      .map(([userId, entry]) => ({ userId, displayName: entry.displayName }))
      .sort((a, b) =>
        a.displayName.localeCompare(b.displayName, 'en', { sensitivity: 'base' }),
      );
  }

  connectionCount(boardId: string, userId: string): number {
    return this.rooms.get(boardId)?.get(userId)?.connections.size ?? 0;
  }

  clear(): void {
    this.rooms.clear();
  }
}
