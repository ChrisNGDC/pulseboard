import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ActivityEvent } from '@pulseboard/shared';
import { api } from '../lib/api';
import { relativeTime } from '../lib/format';
import { Avatar } from './Avatar';
import { ActivityIcon, XIcon } from './icons';

const TONES: Record<string, string> = {
  board: 'bg-emerald-400',
  list: 'bg-cyan-400',
  card: 'bg-indigo-400',
  comment: 'bg-amber-400',
};

function toneFor(type: string): string {
  return TONES[type.split('.')[0] ?? ''] ?? 'bg-slate-400';
}

function Strong({ children }: { children: ReactNode }) {
  return <span className="font-medium text-slate-100">{children}</span>;
}

function describe(event: ActivityEvent): ReactNode {
  const d = event.data as Record<string, unknown>;
  const text = (key: string) => (typeof d[key] === 'string' ? (d[key] as string) : '');

  switch (event.type) {
    case 'board.created':
      return (
        <>
          created the board <Strong>“{text('name')}”</Strong>
        </>
      );
    case 'board.renamed':
      return (
        <>
          renamed the board to <Strong>“{text('name')}”</Strong>
        </>
      );
    case 'list.created':
      return (
        <>
          added list <Strong>“{text('title')}”</Strong>
        </>
      );
    case 'list.renamed':
      return (
        <>
          renamed list <Strong>“{text('previousTitle')}”</Strong> to{' '}
          <Strong>“{text('title')}”</Strong>
        </>
      );
    case 'list.deleted':
      return (
        <>
          deleted list <Strong>“{text('title')}”</Strong>
        </>
      );
    case 'list.reordered':
      return (
        <>
          reordered list <Strong>“{text('title')}”</Strong>
        </>
      );
    case 'card.created':
      return (
        <>
          added card <Strong>“{text('title')}”</Strong> to <Strong>{text('listTitle')}</Strong>
        </>
      );
    case 'card.updated':
      return (
        <>
          updated card <Strong>“{text('title')}”</Strong>
        </>
      );
    case 'card.moved':
      return (
        <>
          moved <Strong>“{text('title')}”</Strong> from {text('fromListTitle')} to{' '}
          <Strong>{text('toListTitle')}</Strong>
        </>
      );
    case 'cards.bulk_moved': {
      const count = typeof d.count === 'number' ? d.count : Number(text('count')) || 0;
      return (
        <>
          moved <Strong>{count} card{count === 1 ? '' : 's'}</Strong> from{' '}
          {text('fromListTitle')} to <Strong>{text('toListTitle')}</Strong>
        </>
      );
    }
    case 'card.deleted':
      return (
        <>
          deleted card <Strong>“{text('title')}”</Strong>
        </>
      );
    case 'comment.created':
      return (
        <>
          commented on <Strong>“{text('cardTitle')}”</Strong>
        </>
      );
    default:
      return event.type;
  }
}

export function ActivityFeed({ boardId, onClose }: { boardId: string; onClose: () => void }) {
  const activityQuery = useQuery({
    queryKey: ['activity', boardId],
    queryFn: () => api.getActivity(boardId),
  });

  const events = activityQuery.data ?? [];

  return (
    <aside className="flex h-full w-[min(90vw,21rem)] shrink-0 flex-col border-l border-white/[0.06] bg-ink-950/60 backdrop-blur-xl max-lg:fixed max-lg:inset-y-0 max-lg:right-0 max-lg:z-40 max-lg:shadow-2xl">
      <header className="flex items-center justify-between border-b border-white/[0.06] px-4 py-3">
        <div className="flex items-center gap-2">
          <ActivityIcon className="h-4 w-4 text-indigo-300" />
          <h2 className="text-sm font-semibold text-white">Activity</h2>
          <span className="chip px-2 py-0.5 tabular-nums">{events.length}</span>
        </div>
        <button type="button" className="btn-icon" onClick={onClose} aria-label="Close activity">
          <XIcon className="h-4 w-4" />
        </button>
      </header>

      <div className="flex-1 overflow-y-auto px-3 py-3">
        {activityQuery.isPending ? (
          <div className="space-y-3">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="h-12 animate-pulse rounded-xl bg-white/[0.03]" />
            ))}
          </div>
        ) : events.length === 0 ? (
          <div className="mt-10 px-4 text-center">
            <span className="mx-auto flex h-10 w-10 items-center justify-center rounded-full border border-white/10 bg-white/5">
              <ActivityIcon className="h-5 w-5 text-slate-500" />
            </span>
            <p className="mt-3 text-sm font-medium text-slate-300">Nothing yet</p>
            <p className="mt-1 text-[12px] leading-relaxed text-slate-500">
              Create a list or a card — every change lands here instantly.
            </p>
          </div>
        ) : (
          <ol className="relative space-y-1">
            {events.map((event) => (
              <li
                key={event.id}
                className="group relative flex gap-2.5 rounded-xl px-2 py-2 transition hover:bg-white/[0.03]"
              >
                <div className="relative flex flex-col items-center">
                  <Avatar name={event.actorName} seed={event.actorId} size="xs" />
                  <span className="mt-1 h-1 flex-1 border-l border-dashed border-white/10" />
                </div>
                <div className="min-w-0 flex-1 pb-1">
                  <p className="text-[12.5px] leading-relaxed text-slate-400">
                    <span className="font-medium text-slate-200">{event.actorName}</span>{' '}
                    {describe(event)}
                  </p>
                  <p className="mt-1 flex items-center gap-1.5 text-[10.5px] text-slate-600">
                    <span className={`h-1 w-1 rounded-full ${toneFor(event.type)}`} />
                    {relativeTime(event.createdAt)}
                  </p>
                </div>
              </li>
            ))}
          </ol>
        )}
      </div>

      <footer className="border-t border-white/[0.06] px-4 py-2.5 text-[10.5px] text-slate-600">
        Activity streams live over WebSocket.
      </footer>
    </aside>
  );
}
