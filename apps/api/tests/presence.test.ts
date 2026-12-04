import { describe, expect, it } from 'vitest';
import { PresenceRegistry } from '../src/lib/presence';

describe('presence registry', () => {
  it('dedupes multiple connections from the same user', () => {
    const presence = new PresenceRegistry();

    const first = presence.join('board-1', 'u1', 'Alice', 'conn-1');
    expect(first.viewers).toEqual([{ userId: 'u1', displayName: 'Alice' }]);
    expect(first.joined).toEqual({ userId: 'u1', displayName: 'Alice' });

    const second = presence.join('board-1', 'u1', 'Alice', 'conn-2');
    expect(second.viewers).toHaveLength(1);
    expect(second.joined).toBeUndefined();
    expect(presence.connectionCount('board-1', 'u1')).toBe(2);

    const afterOneClose = presence.leave('board-1', 'u1', 'conn-1');
    expect(afterOneClose.viewers).toHaveLength(1);
    expect(afterOneClose.left).toBeUndefined();

    const afterLastClose = presence.leave('board-1', 'u1', 'conn-2');
    expect(afterLastClose.viewers).toHaveLength(0);
    expect(afterLastClose.left).toEqual({ userId: 'u1', displayName: 'Alice' });
  });

  it('keeps viewers sorted by display name and scoped per board', () => {
    const presence = new PresenceRegistry();
    presence.join('board-1', 'u2', 'Zoe', 'a');
    presence.join('board-1', 'u1', 'Alice', 'b');
    presence.join('board-2', 'u3', 'Mallory', 'c');

    expect(presence.viewers('board-1').map((v) => v.displayName)).toEqual(['Alice', 'Zoe']);
    expect(presence.viewers('board-2').map((v) => v.displayName)).toEqual(['Mallory']);

    presence.leave('board-1', 'u1', 'b');
    presence.leave('board-1', 'u2', 'a');
    expect(presence.viewers('board-1')).toEqual([]);
  });
});
