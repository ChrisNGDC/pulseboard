import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api, ApiError } from '../lib/api';
import { Avatar } from '../components/Avatar';
import { Logo } from '../components/Logo';
import { AlertIcon, BoardIcon, LockIcon, SparkIcon } from '../components/icons';
import { dueDateLabel, shortDate } from '../lib/format';

export default function PublicBoardPage() {
  const { token = '' } = useParams();

  const boardQuery = useQuery({
    queryKey: ['public-board', token],
    queryFn: () => api.getPublicBoard(token),
    enabled: Boolean(token),
    retry: false,
  });

  const data = boardQuery.data;
  const board = data?.board;
  const workspace = data?.workspace;

  if (boardQuery.isPending) {
    return (
      <div className="flex min-h-dvh items-center justify-center">
        <div className="animate-pulse text-sm uppercase tracking-[0.2em] text-slate-500">
          Loading shared board
        </div>
      </div>
    );
  }

  if (boardQuery.isError || !board) {
    const notFound = boardQuery.error instanceof ApiError && boardQuery.error.status === 404;
    return (
      <div className="relative flex min-h-dvh flex-col items-center justify-center px-6 py-12">
        <div className="grid-noise pointer-events-none absolute inset-0" />
        <div className="relative w-full max-w-md text-center">
          <div className="mb-8 flex justify-center">
            <Logo />
          </div>
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-rose-500/20 bg-rose-500/10">
            <AlertIcon className="h-6 w-6 text-rose-300" />
          </span>
          <h1 className="mt-5 text-xl font-semibold text-white">
            {notFound ? 'This link is not available' : 'Could not load board'}
          </h1>
          <p className="mt-2 text-sm text-slate-400">
            {notFound
              ? 'The public link was revoked, has expired, or the board is archived.'
              : 'Something went wrong while loading the shared board.'}
          </p>
          <Link to="/login" className="btn-ghost mt-6">
            Go to Pulseboard
          </Link>
        </div>
      </div>
    );
  }

  const cardCount = data.lists.reduce((total, list) => total + list.cards.length, 0);

  return (
    <div className="relative min-h-dvh">
      <div className="grid-noise pointer-events-none absolute inset-0 h-72 opacity-60" />

      <header className="relative border-b border-white/5 bg-ink-950/70 backdrop-blur-xl">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-3 px-6 py-4">
          <Logo />
          <span className="hidden h-5 w-px bg-white/10 sm:block" />
          <div className="flex min-w-0 items-center gap-2">
            <span
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-sm font-semibold text-white"
              style={{ backgroundColor: workspace?.color ?? '#6366f1' }}
            >
              {workspace?.icon || (workspace?.name?.[0] ?? 'W').toUpperCase()}
            </span>
            <div className="min-w-0">
              <h1 className="truncate text-sm font-semibold text-white">{board.name}</h1>
              <p className="truncate text-[11px] text-slate-500">
                {workspace?.name ?? 'Workspace'} · {data.lists.length} lists · {cardCount} cards
              </p>
            </div>
          </div>

          <div className="ml-auto flex items-center gap-2">
            <span className="chip">
              <LockIcon className="h-3.5 w-3.5 text-amber-300" />
              Read-only
            </span>
            <Link to="/login" className="btn-ghost">
              Sign in
            </Link>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-7xl px-6 py-3">
        <p className="flex flex-wrap items-center gap-2 text-[12px] text-slate-500">
          <SparkIcon className="h-3.5 w-3.5 text-indigo-300" />
          Anyone with this link can view the board, but cannot change it.
          {data.share?.expiresAt ? (
            <span className="text-slate-400">Link expires {shortDate(data.share.expiresAt)}.</span>
          ) : null}
        </p>
      </div>

      <main className="relative mx-auto max-w-7xl px-6 pb-16">
        <div className="flex items-start gap-4 overflow-x-auto pb-4">
          {data.lists.map((list) => (
            <section
              key={list.id}
              className="w-[290px] shrink-0 rounded-2xl border border-white/8 bg-white/[0.025] p-3"
            >
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-[12px] font-semibold uppercase tracking-wider text-slate-300">
                  {list.title}
                </h2>
                <span className="rounded-full bg-white/5 px-2 py-0.5 text-[10px] font-semibold text-slate-500">
                  {list.cards.length}
                </span>
              </div>

              <div className="space-y-2">
                {list.cards.map((card) => (
                  <article
                    key={card.id}
                    className="rounded-xl border border-white/8 bg-ink-900/80 p-3"
                    style={
                      card.color
                        ? { borderLeftColor: card.color, borderLeftWidth: 3 }
                        : undefined
                    }
                  >
                    <div className="flex items-start gap-2">
                      {card.color ? (
                        <span
                          className="mt-1.5 h-2 w-2 shrink-0 rounded-full"
                          style={{ backgroundColor: card.color }}
                        />
                      ) : null}
                      <h3 className="text-sm font-medium leading-snug text-slate-100">
                        {card.title}
                      </h3>
                    </div>

                    {card.labels.length > 0 ? (
                      <div className="mt-2 flex flex-wrap gap-1">
                        {card.labels.map((label) => (
                          <span
                            key={label.id}
                            className="rounded-full px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide"
                            style={{ backgroundColor: `${label.color}26`, color: label.color }}
                          >
                            {label.name}
                          </span>
                        ))}
                      </div>
                    ) : null}

                    {card.description ? (
                      <p className="mt-2 line-clamp-2 text-[12px] leading-snug text-slate-500">
                        {card.description}
                      </p>
                    ) : null}

                    <div className="mt-2 flex items-center gap-2">
                      {card.dueDate ? (
                        <span className="text-[10px] font-medium text-slate-400">
                          {dueDateLabel(card.dueDate, null)}
                        </span>
                      ) : null}
                      {card.checklist.length > 0 ? (
                        <span className="text-[10px] text-slate-500">
                          {card.checklist.filter((item) => item.done).length}/{card.checklist.length}
                        </span>
                      ) : null}
                      {card.assignees.length > 0 ? (
                        <div className="ml-auto flex -space-x-1.5">
                          {card.assignees.slice(0, 3).map((assignee) => (
                            <Avatar key={assignee.id} name={assignee.displayName} seed={assignee.id} size="xs" />
                          ))}
                        </div>
                      ) : null}
                    </div>
                  </article>
                ))}

                {list.cards.length === 0 ? (
                  <p className="py-6 text-center text-[12px] text-slate-600">No cards</p>
                ) : null}
              </div>
            </section>
          ))}

          {data.lists.length === 0 ? (
            <div className="flex w-full flex-col items-center py-20 text-center">
              <BoardIcon className="h-8 w-8 text-slate-600" />
              <p className="mt-3 text-sm text-slate-500">This board has no lists yet.</p>
            </div>
          ) : null}
        </div>
      </main>
    </div>
  );
}
