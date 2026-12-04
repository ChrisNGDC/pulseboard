import { useEffect, useRef, useState } from 'react';
import type { BoardCursor } from '@pulseboard/shared';
import { avatarGradient } from '../lib/format';

const IDLE_MS = 4_000;

/** Renders other viewers' cursors and fades each one out after a few idle seconds. */
export function LiveCursors({
  cursors,
  selfUserId,
}: {
  cursors: BoardCursor[];
  selfUserId?: string;
}) {
  const [visible, setVisible] = useState<BoardCursor[]>([]);
  const timers = useRef(new Map<string, number>());
  const lastPositions = useRef(new Map<string, { x: number; y: number }>());

  useEffect(() => {
    const others = cursors.filter((cursor) => cursor.userId !== selfUserId);
    const present = new Set(others.map((cursor) => cursor.userId));

    for (const cursor of others) {
      const previous = lastPositions.current.get(cursor.userId);
      const moved = !previous || previous.x !== cursor.x || previous.y !== cursor.y;
      lastPositions.current.set(cursor.userId, { x: cursor.x, y: cursor.y });
      if (!moved) continue;

      window.clearTimeout(timers.current.get(cursor.userId));
      timers.current.set(
        cursor.userId,
        window.setTimeout(() => {
          timers.current.delete(cursor.userId);
          lastPositions.current.delete(cursor.userId);
          setVisible((current) => current.filter((item) => item.userId !== cursor.userId));
        }, IDLE_MS),
      );
    }

    // Viewers that left the board disappear immediately, without waiting for idle.
    for (const [userId, timer] of [...timers.current]) {
      if (present.has(userId)) continue;
      window.clearTimeout(timer);
      timers.current.delete(userId);
      lastPositions.current.delete(userId);
    }

    setVisible(others.filter((cursor) => timers.current.has(cursor.userId)));
  }, [cursors, selfUserId]);

  useEffect(
    () => () => {
      timers.current.forEach((timer) => window.clearTimeout(timer));
      timers.current.clear();
    },
    [],
  );

  return (
    <div className="pointer-events-none absolute inset-0 z-20 overflow-hidden" aria-hidden="true">
      {visible.map((cursor) => (
        <div
          key={cursor.userId}
          className="absolute transition-transform duration-75 ease-linear"
          style={{ left: `${cursor.x * 100}%`, top: `${cursor.y * 100}%` }}
        >
          <span
            className={`block h-2.5 w-2.5 rounded-full bg-gradient-to-br shadow-md ring-2 ring-ink-950 ${avatarGradient(cursor.userId)}`}
          />
          <span
            className={`absolute top-2 whitespace-nowrap rounded-md bg-ink-950/90 px-1.5 py-0.5 text-[10px] font-medium text-white shadow-lg ring-1 ring-white/10 ${
              cursor.x > 0.75 ? 'right-3' : 'left-3'
            }`}
          >
            {cursor.displayName}
          </span>
        </div>
      ))}
    </div>
  );
}
