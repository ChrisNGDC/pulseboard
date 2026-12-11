import { useRef, type MouseEvent } from 'react';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import type { Card } from '@pulseboard/shared';
import { Avatar } from './Avatar';
import { MoreIcon } from './icons';
import { relativeTime } from '../lib/format';
import {
  AssigneeStack,
  ChecklistProgress,
  ColorBar,
  DueBadge,
  EditingMarker,
  LabelPill,
} from './CardMeta';

interface CardTileProps {
  card: Card;
  creatorName: string;
  editingNames?: string[];
  dragDisabled?: boolean;
  readOnly?: boolean;
  onOpen: (cardId: string) => void;
  onActions?: (cardId: string) => void;
  onMoveTo?: (cardId: string) => void;
}

export function CardTile({
  card,
  creatorName,
  editingNames = [],
  dragDisabled = false,
  readOnly = false,
  onOpen,
  onActions,
  onMoveTo,
}: CardTileProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: card.id,
    data: { type: 'card', cardId: card.id, listId: card.listId },
    disabled: dragDisabled,
  });

  const downPoint = useRef<{ x: number; y: number } | null>(null);

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  const handleClick = (event: MouseEvent) => {
    const start = downPoint.current;
    downPoint.current = null;
    if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 6) return;
    onOpen(card.id);
  };

  const doneCount = card.checklist.filter((item) => item.done).length;
  const extraLabels = card.labels.length - 3;
  const enteredAt = card.listEnteredAt;
  const exactEntered = enteredAt ? new Date(enteredAt).toLocaleString() : '';

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...attributes}
      {...listeners}
      role="button"
      tabIndex={0}
      aria-label={`Open card ${card.title}`}
      onPointerDownCapture={(event) => {
        downPoint.current = { x: event.clientX, y: event.clientY };
      }}
      onClick={handleClick}
      onKeyDown={(event) => {
        // Only act when the tile itself is focused, so typing in a child input
        // (or a modified shortcut) never triggers a move.
        if (event.target !== event.currentTarget) return;
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onOpen(card.id);
        } else if (
          (event.key === 'm' || event.key === 'M') &&
          !event.metaKey &&
          !event.ctrlKey &&
          !event.altKey &&
          onMoveTo
        ) {
          event.preventDefault();
          onMoveTo(card.id);
        }
      }}
      className={`group/card relative min-h-[4rem] shrink-0 cursor-pointer select-none overflow-hidden rounded-xl border border-white/[0.07] bg-ink-850/95 p-3 shadow-sm shadow-ink-950/40 outline-none transition hover:border-indigo-400/35 hover:bg-ink-800 focus-visible:ring-2 focus-visible:ring-indigo-500/50 ${
        card.color ? 'pl-4' : ''
      } ${isDragging ? 'opacity-30' : ''}`}
    >
      <ColorBar color={card.color} />

      {card.labels.length > 0 || editingNames.length > 0 ? (
        <div className="mb-1.5 flex flex-wrap items-center gap-1">
          {card.labels.slice(0, 3).map((label) => (
            <LabelPill key={label.id} label={label} />
          ))}
          {extraLabels > 0 ? (
            <span className="text-[10px] font-medium text-slate-500">+{extraLabels}</span>
          ) : null}
          <span className="ml-auto">
            <EditingMarker names={editingNames} />
          </span>
        </div>
      ) : null}

      <div className="flex min-w-0 items-start justify-between gap-2">
        <p
          className="line-clamp-4 min-w-0 flex-1 break-words text-[13.5px] font-medium leading-snug text-slate-100"
          title={card.title}
        >
          {card.title}
        </p>
        {readOnly || !onActions ? null : (
          <button
            type="button"
            aria-label={`Actions for ${card.title}`}
            title="Card actions (M to move)"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              onActions(card.id);
            }}
            className="btn-icon -mr-1.5 -mt-1 h-7 w-7 shrink-0 text-slate-500 opacity-0 transition group-hover/card:opacity-100 focus-visible:opacity-100 max-sm:opacity-100"
          >
            <MoreIcon className="h-4 w-4" />
          </button>
        )}
      </div>

      {card.description ? (
        <p className="mt-1.5 line-clamp-3 break-words text-[12px] leading-relaxed text-slate-400">
          {card.description.replace(/[*_`#>]/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')}
        </p>
      ) : null}

      <div className="mt-3 flex items-end justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          {card.assignees.length > 0 ? (
            <AssigneeStack assignees={card.assignees} />
          ) : creatorName ? (
            <span className="flex items-center gap-1.5">
              <Avatar name={creatorName} size="xs" className="ring-ink-850" />
              <span className="max-w-[5rem] truncate text-[10px] text-slate-600">
                {creatorName.split(' ')[0]}
              </span>
            </span>
          ) : null}
          <DueBadge dueDate={card.dueDate} />
          <ChecklistProgress total={card.checklist.length} done={doneCount} />
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {enteredAt ? (
            <span
              className="text-[10px] text-slate-600"
              title={exactEntered ? `In this list since ${exactEntered}` : 'List entry time'}
            >
              {relativeTime(enteredAt)}
            </span>
          ) : null}
          <span
            className="hidden rounded-md bg-white/[0.04] px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-slate-600 sm:block"
            title={`Card version ${card.version}`}
          >
            v{card.version}
          </span>
        </div>
      </div>
    </div>
  );
}
