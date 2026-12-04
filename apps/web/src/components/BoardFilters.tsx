import type { BoardDetail, DueFilter } from '@pulseboard/shared';
import { SearchIcon, XIcon } from './icons';

export interface BoardFilterState {
  q: string;
  assigneeId: string;
  labelId: string;
  due: DueFilter | '';
  sort: 'manual' | 'due';
}

export const EMPTY_FILTERS: BoardFilterState = {
  q: '',
  assigneeId: '',
  labelId: '',
  due: '',
  sort: 'manual',
};

export function hasActiveFilters(filters: BoardFilterState): boolean {
  return Boolean(filters.q.trim() || filters.assigneeId || filters.labelId || filters.due || filters.sort === 'due');
}

const DUE_LABELS: Record<DueFilter, string> = {
  overdue: 'Overdue',
  today: 'Due today',
  soon: 'Due this week',
  none: 'No due date',
};

const selectClass =
  'h-8 rounded-lg border border-white/10 bg-ink-900/80 px-2 py-0 pr-6 text-[11.5px] font-medium text-slate-300 outline-none transition hover:border-white/20 focus:border-indigo-400/50';

export function BoardFilters({
  board,
  filters,
  onChange,
  onClear,
  matching,
  pending,
}: {
  board: BoardDetail;
  filters: BoardFilterState;
  onChange: (patch: Partial<BoardFilterState>) => void;
  onClear: () => void;
  matching: number | null;
  pending: boolean;
}) {
  const active = hasActiveFilters(filters);
  const assignee = board.members.find((member) => member.id === filters.assigneeId);
  const label = board.labels.find((item) => item.id === filters.labelId);

  return (
    <div className="shrink-0 border-b border-white/[0.06] bg-ink-950/40 px-3 py-2 backdrop-blur-xl sm:px-5">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[11rem] flex-1 sm:max-w-xs">
          <SearchIcon className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
          <input
            value={filters.q}
            onChange={(event) => onChange({ q: event.target.value })}
            placeholder="Search cards, comments, checklist…"
            maxLength={200}
            aria-label="Search cards"
            className="h-8 w-full rounded-lg border border-white/10 bg-ink-900/80 pl-8 pr-7 text-[12px] text-slate-200 placeholder:text-slate-600 outline-none transition focus:border-indigo-400/50 focus:ring-2 focus:ring-indigo-500/15"
          />
          {filters.q ? (
            <button
              type="button"
              onClick={() => onChange({ q: '' })}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-slate-500 transition hover:bg-white/10 hover:text-slate-200"
              aria-label="Clear search"
            >
              <XIcon className="h-3 w-3" />
            </button>
          ) : null}
        </div>

        <select
          value={filters.assigneeId}
          onChange={(event) => onChange({ assigneeId: event.target.value })}
          className={selectClass}
          aria-label="Filter by assignee"
        >
          <option value="">All assignees</option>
          {board.members.map((member) => (
            <option key={member.id} value={member.id}>
              {member.displayName}
            </option>
          ))}
        </select>

        <select
          value={filters.labelId}
          onChange={(event) => onChange({ labelId: event.target.value })}
          className={selectClass}
          aria-label="Filter by label"
        >
          <option value="">All labels</option>
          {board.labels.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>

        <select
          value={filters.due}
          onChange={(event) => onChange({ due: event.target.value as DueFilter | '' })}
          className={selectClass}
          aria-label="Filter by due date"
        >
          <option value="">Any due date</option>
          {(Object.keys(DUE_LABELS) as DueFilter[]).map((value) => (
            <option key={value} value={value}>
              {DUE_LABELS[value]}
            </option>
          ))}
        </select>

        <button
          type="button"
          onClick={() => onChange({ sort: filters.sort === 'due' ? 'manual' : 'due' })}
          aria-pressed={filters.sort === 'due'}
          className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-[11.5px] font-medium transition ${
            filters.sort === 'due'
              ? 'border-indigo-400/40 bg-indigo-500/15 text-indigo-200'
              : 'border-white/10 bg-ink-900/80 text-slate-400 hover:border-white/20 hover:text-slate-200'
          }`}
          title="Sort cards by due date within each list"
        >
          Due date
        </button>

        {pending ? (
          <span className="text-[10.5px] text-slate-500">Searching…</span>
        ) : active && matching !== null ? (
          <span className="text-[10.5px] tabular-nums text-slate-500">
            {matching} matching card{matching === 1 ? '' : 's'}
          </span>
        ) : null}

        {active ? (
          <div className="ml-auto flex flex-wrap items-center gap-1.5">
            {filters.q.trim() ? (
              <FilterChip label={`“${filters.q.trim()}”`} onRemove={() => onChange({ q: '' })} />
            ) : null}
            {assignee ? (
              <FilterChip label={assignee.displayName} onRemove={() => onChange({ assigneeId: '' })} />
            ) : null}
            {label ? <FilterChip label={label.name} onRemove={() => onChange({ labelId: '' })} /> : null}
            {filters.due ? (
              <FilterChip label={DUE_LABELS[filters.due]} onRemove={() => onChange({ due: '' })} />
            ) : null}
            {filters.sort === 'due' ? (
              <FilterChip label="Sorted by due" onRemove={() => onChange({ sort: 'manual' })} />
            ) : null}
            <button
              type="button"
              onClick={onClear}
              className="rounded-md px-1.5 py-1 text-[10.5px] font-medium text-slate-500 transition hover:bg-white/5 hover:text-slate-300"
            >
              Clear all
            </button>
          </div>
        ) : null}
      </div>

      {active ? (
        <p className="mt-1 text-[10px] text-slate-600">
          Card dragging is paused while filters are active — clear them to reorder.
        </p>
      ) : null}
    </div>
  );
}

function FilterChip({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-indigo-400/25 bg-indigo-500/10 py-0.5 pl-2 pr-1 text-[10.5px] font-medium text-indigo-200">
      {label}
      <button
        type="button"
        onClick={onRemove}
        className="rounded-full p-0.5 text-indigo-300/70 transition hover:bg-indigo-400/20 hover:text-white"
        aria-label={`Remove filter ${label}`}
      >
        <XIcon className="h-2.5 w-2.5" />
      </button>
    </span>
  );
}
