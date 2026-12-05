import { useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { AppHeader } from '../components/AppHeader';
import { SearchIcon, TagIcon } from '../components/icons';
import { dueDateLabel } from '../lib/format';

export default function SearchPage() {
  const [params, setParams] = useSearchParams();
  const initial = params.get('q') ?? '';
  const [query, setQuery] = useState(initial);
  const [submitted, setSubmitted] = useState(initial.trim());

  useEffect(() => {
    const next = params.get('q') ?? '';
    setQuery(next);
    setSubmitted(next.trim());
  }, [params]);

  const searchQuery = useQuery({
    queryKey: ['global-search', submitted],
    queryFn: () => api.search(submitted, 40),
    enabled: submitted.length > 0,
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const next = query.trim();
    setSubmitted(next);
    setParams(next ? { q: next } : {});
  };

  const results = searchQuery.data ?? [];
  const grouped = results.reduce<Record<string, { workspaceName: string; boardName: string; items: typeof results }>>(
    (acc, result) => {
      const key = `${result.workspaceId}:${result.boardId}`;
      acc[key] ??= {
        workspaceName: result.workspaceName,
        boardName: result.boardName,
        items: [],
      };
      acc[key]!.items.push(result);
      return acc;
    },
    {},
  );

  return (
    <div className="relative min-h-dvh">
      <div className="grid-noise pointer-events-none absolute inset-0 h-64 opacity-50" />
      <AppHeader />

      <main className="relative mx-auto max-w-4xl px-6 pb-20 pt-8">
        <div className="animate-fade-up">
          <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-indigo-300/80">
            Search
          </p>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight text-white">
            Find cards across your boards
          </h1>
          <p className="mt-2 max-w-xl text-sm text-slate-400">
            Results only include boards you can access. Private boards you cannot see never appear.
          </p>
        </div>

        <form onSubmit={submit} className="relative mt-6">
          <SearchIcon className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
          <input
            className="field py-3 pl-11 pr-24 text-[15px]"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search titles and descriptions…"
            autoFocus
            aria-label="Search query"
          />
          <button type="submit" className="btn-primary absolute right-1.5 top-1/2 -translate-y-1/2 py-2">
            Search
          </button>
        </form>

        {!submitted ? (
          <div className="mt-12 rounded-2xl border border-dashed border-white/10 bg-white/[0.02] p-12 text-center">
            <TagIcon className="mx-auto h-7 w-7 text-slate-600" />
            <p className="mt-3 text-sm text-slate-500">
              Type a keyword to search card titles, descriptions and comments.
            </p>
          </div>
        ) : searchQuery.isPending ? (
          <div className="mt-8 space-y-3">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-20 animate-pulse rounded-xl border border-white/5 bg-white/[0.03]" />
            ))}
          </div>
        ) : searchQuery.isError ? (
          <div className="mt-8 rounded-2xl border border-rose-500/20 bg-rose-500/5 p-8 text-center">
            <p className="text-sm text-rose-200">Search failed. Try again.</p>
            <button type="button" className="btn-ghost mt-4" onClick={() => searchQuery.refetch()}>
              Retry
            </button>
          </div>
        ) : results.length === 0 ? (
          <div className="mt-8 rounded-2xl border border-white/8 bg-white/[0.02] p-10 text-center">
            <p className="text-sm text-slate-400">
              No cards matched “<span className="text-slate-200">{submitted}</span>”.
            </p>
            <p className="mt-1 text-[13px] text-slate-500">
              Try a shorter phrase, or check that the board is not private.
            </p>
          </div>
        ) : (
          <div className="mt-8 space-y-8">
            <p className="text-[12px] uppercase tracking-wider text-slate-500">
              {results.length} result{results.length === 1 ? '' : 's'}
            </p>
            {Object.entries(grouped).map(([key, group]) => (
              <section key={key}>
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-semibold text-white">{group.boardName}</h2>
                  <span className="text-[11px] text-slate-500">in {group.workspaceName}</span>
                </div>
                <div className="mt-3 space-y-2">
                  {group.items.map((result) => (
                    <Link
                      key={result.card.id}
                      to={`/b/${result.boardId}?card=${result.card.id}`}
                      className="block rounded-xl border border-white/8 bg-white/[0.03] p-3.5 transition hover:border-indigo-400/30 hover:bg-white/[0.05]"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-slate-100">
                            {result.card.title}
                          </p>
                          <p className="mt-0.5 text-[11px] text-slate-500">
                            {group.boardName} · {result.listTitle}
                          </p>
                          {result.card.description ? (
                            <p className="mt-1.5 line-clamp-2 text-[12px] text-slate-500">
                              {result.card.description}
                            </p>
                          ) : null}
                        </div>
                        <div className="flex shrink-0 flex-col items-end gap-1">
                          {result.card.dueDate ? (
                            <span className="text-[10px] text-slate-400">
                              {dueDateLabel(result.card.dueDate, null)}
                            </span>
                          ) : null}
                          {result.card.labels.slice(0, 2).map((label) => (
                            <span
                              key={label.id}
                              className="rounded-full px-1.5 py-0.5 text-[9px] font-semibold uppercase"
                              style={{ backgroundColor: `${label.color}26`, color: label.color }}
                            >
                              {label.name}
                            </span>
                          ))}
                        </div>
                      </div>
                    </Link>
                  ))}
                </div>
              </section>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
