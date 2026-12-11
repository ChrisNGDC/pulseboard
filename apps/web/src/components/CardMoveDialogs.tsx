import { useState, type ReactNode } from 'react';
import type { BoardDetail, BoardList, Label } from '@pulseboard/shared';
import { cardMatchesFilter, type CardMoveFilter } from '../lib/boardCache';
import { Modal } from './Modal';
import { ArrowDownIcon, ArrowUpIcon, MoveIcon, UndoIcon, XIcon } from './icons';

interface ActionRowProps {
  icon: ReactNode;
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
}

function ActionRow({ icon, children, onClick, disabled = false, danger = false }: ActionRowProps) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      disabled={disabled}
      className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-[13px] font-medium transition disabled:cursor-not-allowed disabled:opacity-40 ${
        danger
          ? 'text-rose-300 hover:bg-rose-400/10'
          : 'text-slate-200 hover:bg-white/[0.06]'
      }`}
    >
      <span className="text-slate-500">{icon}</span>
      {children}
    </button>
  );
}

export function CardActionsSheet({
  open,
  cardTitle,
  listTitle,
  canMoveUp,
  canMoveDown,
  onMoveTo,
  onMoveUp,
  onMoveDown,
  onClose,
}: {
  open: boolean;
  cardTitle: string;
  listTitle: string;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onMoveTo: () => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onClose: () => void;
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Card actions"
      description={`“${cardTitle}” in ${listTitle}`}
    >
      <div role="menu" className="space-y-1">
        <ActionRow icon={<MoveIcon className="h-4 w-4" />} onClick={onMoveTo}>
          Move to…
        </ActionRow>
        <ActionRow
          icon={<ArrowUpIcon className="h-4 w-4" />}
          onClick={onMoveUp}
          disabled={!canMoveUp}
        >
          Move up
        </ActionRow>
        <ActionRow
          icon={<ArrowDownIcon className="h-4 w-4" />}
          onClick={onMoveDown}
          disabled={!canMoveDown}
        >
          Move down
        </ActionRow>
      </div>
    </Modal>
  );
}

export function ListPickerDialog({
  open,
  cardTitle,
  lists,
  currentListId,
  onPick,
  onClose,
}: {
  open: boolean;
  cardTitle: string;
  lists: BoardDetail['lists'];
  currentListId: string;
  onPick: (listId: string) => void;
  onClose: () => void;
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Move to…"
      description={`Choose where “${cardTitle}” should go.`}
    >
      <div role="menu" className="max-h-[60vh] space-y-1 overflow-y-auto">
        {lists.map((list) => {
          const current = list.id === currentListId;
          return (
            <button
              key={list.id}
              type="button"
              role="menuitem"
              disabled={current}
              onClick={() => onPick(list.id)}
              className={`flex w-full items-center justify-between gap-3 rounded-xl border px-3 py-2.5 text-left text-[13px] font-medium transition ${
                current
                  ? 'cursor-default border-indigo-400/30 bg-indigo-500/10 text-indigo-100'
                  : 'border-white/[0.07] text-slate-200 hover:border-indigo-400/30 hover:bg-white/[0.04]'
              }`}
            >
              <span className="truncate">{list.title}</span>
              <span className="flex shrink-0 items-center gap-2 text-[10.5px] font-normal text-slate-500">
                <span className="tabular-nums">
                  {list.cards.length} card{list.cards.length === 1 ? '' : 's'}
                </span>
                {current ? (
                  <span className="rounded-md bg-indigo-500/20 px-1.5 py-0.5 text-[9.5px] font-semibold uppercase tracking-wide text-indigo-200">
                    Current
                  </span>
                ) : null}
              </span>
            </button>
          );
        })}
      </div>
    </Modal>
  );
}

type FilterKind = 'all' | 'label' | 'assignee';

export function BulkMoveDialog({
  open,
  source,
  lists,
  labels,
  members,
  busy,
  onConfirm,
  onClose,
}: {
  open: boolean;
  source: BoardList | null;
  lists: BoardDetail['lists'];
  labels: Label[];
  members: BoardDetail['members'];
  busy: boolean;
  onConfirm: (input: { toListId: string; filter?: CardMoveFilter }) => void;
  onClose: () => void;
}) {
  const targets = lists.filter((list) => list.id !== source?.id);
  const [toListId, setToListId] = useState(targets[0]?.id ?? '');
  const [filterKind, setFilterKind] = useState<FilterKind>('all');
  const [labelId, setLabelId] = useState(labels[0]?.id ?? '');
  const [assigneeId, setAssigneeId] = useState(members[0]?.id ?? '');

  const filter: CardMoveFilter | undefined =
    filterKind === 'label' && labelId
      ? { labelId }
      : filterKind === 'assignee' && assigneeId
        ? { assigneeId }
        : undefined;

  const matching = source ? source.cards.filter((card) => cardMatchesFilter(card, filter)) : [];
  const destination = lists.find((list) => list.id === toListId);
  const canMove = Boolean(destination) && matching.length > 0 && !busy;
  const filterInvalid =
    (filterKind === 'label' && !labelId) || (filterKind === 'assignee' && !assigneeId);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Move all cards"
      description={
        source ? `Move cards out of “${source.title}” into another list.` : undefined
      }
    >
      {source ? (
        <div className="space-y-4">
          <div>
            <label
              htmlFor="bulk-destination"
              className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-slate-500"
            >
              Destination
            </label>
            <select
              id="bulk-destination"
              value={toListId}
              onChange={(event) => setToListId(event.target.value)}
              className="field mt-1.5 w-full px-3 py-2 text-[13px]"
            >
              {targets.length === 0 ? <option value="">No other list</option> : null}
              {targets.map((list) => (
                <option key={list.id} value={list.id}>
                  {list.title} ({list.cards.length})
                </option>
              ))}
            </select>
          </div>

          <div>
            <span className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-slate-500">
              Which cards
            </span>
            <div className="mt-1.5 grid grid-cols-3 gap-1 rounded-xl border border-white/[0.08] p-1">
              {(['all', 'label', 'assignee'] as const).map((kind) => {
                const disabled =
                  (kind === 'label' && labels.length === 0) ||
                  (kind === 'assignee' && members.length === 0);
                return (
                  <button
                    key={kind}
                    type="button"
                    disabled={disabled}
                    aria-pressed={filterKind === kind}
                    onClick={() => {
                      setFilterKind(kind);
                      if (kind === 'label' && !labelId && labels[0]) setLabelId(labels[0].id);
                      if (kind === 'assignee' && !assigneeId && members[0]) {
                        setAssigneeId(members[0].id);
                      }
                    }}
                    className={`rounded-lg px-2 py-1.5 text-[11.5px] font-medium capitalize transition disabled:cursor-not-allowed disabled:opacity-40 ${
                      filterKind === kind
                        ? 'bg-indigo-500/20 text-indigo-100'
                        : 'text-slate-400 hover:bg-white/[0.04] hover:text-slate-200'
                    }`}
                  >
                    {kind === 'all' ? 'All cards' : kind}
                  </button>
                );
              })}
            </div>

            {filterKind === 'label' ? (
              <select
                aria-label="Filter by label"
                value={labelId}
                onChange={(event) => setLabelId(event.target.value)}
                className="field mt-2 w-full px-3 py-2 text-[13px]"
              >
                {labels.map((label) => (
                  <option key={label.id} value={label.id}>
                    {label.name}
                  </option>
                ))}
              </select>
            ) : null}

            {filterKind === 'assignee' ? (
              <select
                aria-label="Filter by assignee"
                value={assigneeId}
                onChange={(event) => setAssigneeId(event.target.value)}
                className="field mt-2 w-full px-3 py-2 text-[13px]"
              >
                {members.map((member) => (
                  <option key={member.id} value={member.id}>
                    {member.displayName}
                  </option>
                ))}
              </select>
            ) : null}
          </div>

          <div className="rounded-xl border border-white/[0.07] bg-ink-950/40 px-3 py-2.5">
            <p className="text-[12.5px] font-medium text-slate-200">
              {filterInvalid
                ? 'Pick a value to filter by.'
                : matching.length === 0
                  ? 'No cards match — nothing to move.'
                  : `Will move ${matching.length} card${matching.length === 1 ? '' : 's'}${
                      destination ? ` to ${destination.title}` : ''
                    }.`}
            </p>
            {matching.length > 0 ? (
              <p className="mt-1 line-clamp-2 text-[11.5px] leading-relaxed text-slate-500">
                {matching
                  .slice(0, 4)
                  .map((card) => card.title)
                  .join(', ')}
                {matching.length > 4 ? `, +${matching.length - 4} more` : ''}
              </p>
            ) : null}
          </div>

          <div className="flex justify-end gap-2">
            <button type="button" className="btn-ghost" onClick={onClose} disabled={busy}>
              Cancel
            </button>
            <button
              type="button"
              className="btn-primary px-4 py-2 text-sm disabled:opacity-50"
              disabled={!canMove}
              onClick={() => onConfirm({ toListId, filter })}
            >
              {busy
                ? 'Moving…'
                : `Move ${matching.length} card${matching.length === 1 ? '' : 's'}`}
            </button>
          </div>
        </div>
      ) : null}
    </Modal>
  );
}

export function UndoBar({
  message,
  busy,
  onUndo,
  onDismiss,
}: {
  message: string | null;
  busy: boolean;
  onUndo: () => void;
  onDismiss: () => void;
}) {
  if (!message) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-4 z-[55] flex justify-center px-4 max-sm:bottom-[max(1rem,env(safe-area-inset-bottom))]">
      <div className="animate-toast-in pointer-events-auto flex max-w-[min(94vw,26rem)] items-center gap-2.5 rounded-xl border border-white/10 bg-ink-800/95 px-3 py-2 text-[12.5px] text-slate-200 shadow-2xl shadow-ink-950/70 backdrop-blur-xl">
        <span className="min-w-0 flex-1 truncate" title={message}>
          {message}
        </span>
        <span className="hidden shrink-0 rounded-md border border-white/10 px-1.5 py-0.5 text-[10px] text-slate-500 sm:inline">
          ⌘Z
        </span>
        <button
          type="button"
          onClick={onUndo}
          disabled={busy}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-indigo-500/20 px-2.5 py-1.5 text-[12px] font-semibold text-indigo-100 transition hover:bg-indigo-500/30 disabled:opacity-50"
        >
          <UndoIcon className="h-3.5 w-3.5" />
          {busy ? 'Undoing…' : 'Undo'}
        </button>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss undo"
          className="shrink-0 rounded-md p-1 text-slate-500 transition hover:bg-white/5 hover:text-slate-200"
        >
          <XIcon className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
