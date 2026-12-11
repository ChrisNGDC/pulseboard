import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { useDroppable } from '@dnd-kit/core';
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import type { BoardList } from '@pulseboard/shared';
import { CardTile } from './CardTile';
import { GripIcon, MoreIcon, MoveIcon, PlusIcon, TrashIcon, XIcon } from './icons';

const ACCENTS = [
  'from-slate-400 to-slate-500',
  'from-indigo-400 to-violet-500',
  'from-cyan-400 to-sky-500',
  'from-emerald-400 to-teal-500',
  'from-amber-400 to-orange-500',
  'from-rose-400 to-pink-500',
];

interface ColumnProps {
  list: BoardList;
  index: number;
  creatorName: (userId: string) => string;
  editingByCard?: Record<string, string[]>;
  dragDisabled?: boolean;
  filtered?: boolean;
  readOnly?: boolean;
  onOpenCard: (cardId: string) => void;
  onCardActions?: (cardId: string) => void;
  onCardMoveTo?: (cardId: string) => void;
  onCreateCard: (listId: string, title: string) => Promise<void>;
  onRenameList: (listId: string, title: string) => Promise<void>;
  onRequestDeleteList: (list: BoardList) => void;
  onRequestBulkMove: (list: BoardList) => void;
}

export function Column({
  list,
  index,
  creatorName,
  editingByCard = {},
  dragDisabled = false,
  filtered = false,
  readOnly = false,
  onOpenCard,
  onCardActions,
  onCardMoveTo,
  onCreateCard,
  onRenameList,
  onRequestDeleteList,
  onRequestBulkMove,
}: ColumnProps) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: `list:${list.id}`,
    data: { type: 'list', listId: list.id },
    disabled: readOnly,
  });

  const { setNodeRef: setDropRef, isOver } = useDroppable({
    id: `col:${list.id}`,
    data: { type: 'column', listId: list.id },
  });

  const [editing, setEditing] = useState(false);
  const [titleDraft, setTitleDraft] = useState(list.title);
  const [renaming, setRenaming] = useState(false);

  const [composerOpen, setComposerOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [creating, setCreating] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  const accent = ACCENTS[index % ACCENTS.length]!;

  const dragStartPoint = useRef<{ x: number; y: number } | null>(null);
  const draggedRef = useRef(false);

  const setColumnRef = (node: HTMLElement | null) => {
    setNodeRef(node);
    setDropRef(node);
  };

  // The list header doubles as the drag handle. Buttons inside it stop pointer
  // propagation so rename/delete keep working, and a real drag suppresses the
  // click that would otherwise open the rename input.
  const activatorProps = readOnly || editing
    ? {}
    : {
        ...attributes,
        ...listeners,
        onPointerDown: (event: ReactPointerEvent<HTMLElement>) => {
          dragStartPoint.current = { x: event.clientX, y: event.clientY };
          draggedRef.current = false;
          listeners?.onPointerDown?.(event);
        },
      };

  const handleHeaderPointerUp = (event: ReactPointerEvent<HTMLElement>) => {
    const start = dragStartPoint.current;
    dragStartPoint.current = null;
    if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 6) {
      draggedRef.current = true;
    }
  };

  const startEditingFromHeader = () => {
    if (draggedRef.current) {
      draggedRef.current = false;
      return;
    }
    startEditing();
  };

  const startEditing = () => {
    setTitleDraft(list.title);
    setEditing(true);
  };

  const commitRename = async () => {
    const next = titleDraft.trim();
    if (!next || next === list.title) {
      setEditing(false);
      return;
    }
    setRenaming(true);
    try {
      await onRenameList(list.id, next);
      setEditing(false);
    } finally {
      setRenaming(false);
    }
  };

  const onTitleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      void commitRename();
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      setEditing(false);
    }
  };

  const submitCard = async (event?: FormEvent) => {
    event?.preventDefault();
    const title = draft.trim();
    if (!title || creating) return;
    setCreating(true);
    try {
      await onCreateCard(list.id, title);
      setDraft('');
    } finally {
      setCreating(false);
    }
  };

  return (
    <article
      ref={setColumnRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={`group/col flex h-full max-h-full w-[85vw] max-w-[19rem] shrink-0 snap-start flex-col overflow-hidden rounded-2xl border bg-ink-900/55 backdrop-blur-xl transition sm:w-[19rem] sm:max-w-none ${
        isDragging
          ? 'border-indigo-400/40 opacity-40'
          : isOver
            ? 'border-indigo-400/30 bg-indigo-500/[0.04]'
            : 'border-white/[0.07]'
      }`}
    >
      <header
        ref={readOnly ? undefined : setActivatorNodeRef}
        {...activatorProps}
        onPointerUpCapture={handleHeaderPointerUp}
        className={`flex shrink-0 items-start justify-between gap-2 px-3 pb-2.5 pt-3 ${
          readOnly || editing ? '' : 'cursor-grab touch-none active:cursor-grabbing'
        }`}
      >
        <div className="flex min-w-0 items-start gap-1.5">
          {readOnly ? null : (
            <span
              className="btn-icon -ml-1 mt-0.5 h-6 w-6 shrink-0 text-slate-500"
              aria-hidden="true"
            >
              <GripIcon className="h-3.5 w-3.5" />
            </span>
          )}

          <div className="min-w-0">
            {editing && !readOnly ? (
              <input
                autoFocus
                value={titleDraft}
                onChange={(event) => setTitleDraft(event.target.value)}
                onKeyDown={onTitleKeyDown}
                onBlur={() => setEditing(false)}
                onPointerDown={(event) => event.stopPropagation()}
                disabled={renaming}
                maxLength={80}
                className="w-full rounded-md border border-indigo-400/40 bg-ink-950/80 px-2 py-1 text-sm font-semibold text-white outline-none ring-2 ring-indigo-500/20"
              />
            ) : readOnly ? (
              <div className="flex items-center gap-2 px-1 py-1 text-left">
                <span className={`h-1.5 w-1.5 rounded-full bg-gradient-to-r ${accent}`} />
                <span className="truncate text-[13px] font-semibold tracking-wide text-slate-100">
                  {list.title}
                </span>
                <span className="rounded-md bg-white/[0.06] px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-slate-400">
                  {list.cards.length}
                </span>
              </div>
            ) : (
              <button
                type="button"
                onClick={startEditingFromHeader}
                className="flex items-center gap-2 text-left"
                title="Click to rename, drag the header to move"
              >
                <span className={`h-1.5 w-1.5 rounded-full bg-gradient-to-r ${accent}`} />
                <span className="truncate text-[13px] font-semibold tracking-wide text-slate-100">
                  {list.title}
                </span>
                <span className="rounded-md bg-white/[0.06] px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-slate-400">
                  {list.cards.length}
                </span>
              </button>
            )}
          </div>
        </div>

        {readOnly ? null : (
          <div
            ref={menuRef}
            className="relative -mr-1.5 shrink-0"
            onPointerDown={(event) => event.stopPropagation()}
          >
            <button
              type="button"
              className="btn-icon h-8 w-8 transition max-sm:opacity-100 sm:opacity-0 sm:group-hover/col:opacity-100 sm:focus-visible:opacity-100"
              title="List actions"
              aria-label={`List actions for ${list.title}`}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((open) => !open)}
            >
              <MoreIcon className="h-4 w-4" />
            </button>
            {menuOpen ? (
              <div
                role="menu"
                className="animate-scale-in absolute right-0 top-9 z-20 w-48 rounded-xl border border-white/10 bg-ink-800/95 p-1 shadow-2xl shadow-ink-950/70 backdrop-blur-xl"
              >
                <button
                  type="button"
                  role="menuitem"
                  disabled={list.cards.length === 0}
                  onClick={() => {
                    setMenuOpen(false);
                    onRequestBulkMove(list);
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[12.5px] font-medium text-slate-200 transition hover:bg-white/[0.06] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <MoveIcon className="h-3.5 w-3.5 text-slate-500" />
                  Move all cards…
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    onRequestDeleteList(list);
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[12.5px] font-medium text-rose-300 transition hover:bg-rose-400/10"
                >
                  <TrashIcon className="h-3.5 w-3.5" />
                  Delete list
                </button>
              </div>
            ) : null}
          </div>
        )}
      </header>

      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto overscroll-contain px-2.5 pb-2">
        <SortableContext items={list.cards.map((card) => card.id)} strategy={verticalListSortingStrategy}>
          {list.cards.map((card) => (
            <CardTile
              key={card.id}
              card={card}
              creatorName={creatorName(card.createdBy)}
              editingNames={editingByCard[card.id]}
              dragDisabled={dragDisabled || readOnly}
              readOnly={readOnly}
              onOpen={onOpenCard}
              onActions={onCardActions}
              onMoveTo={onCardMoveTo}
            />
          ))}
        </SortableContext>

        {list.cards.length === 0 ? (
          <div className="flex min-h-[5rem] shrink-0 flex-1 items-center justify-center rounded-xl border border-dashed border-white/10 px-3 py-6 text-center text-[11px] leading-relaxed text-slate-600">
            {filtered ? 'No cards in this list match the filters.' : readOnly ? 'No cards here yet.' : 'Drop a card here, or add one below.'}
          </div>
        ) : null}
      </div>

      {readOnly ? null : (
        <div className="shrink-0 border-t border-white/[0.06] p-2">
        {composerOpen ? (
          <form onSubmit={submitCard} className="space-y-2">
            <textarea
              autoFocus
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  setComposerOpen(false);
                  setDraft('');
                }
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault();
                  void submitCard();
                }
              }}
              rows={2}
              maxLength={200}
              placeholder="Card title…"
              className="field resize-none px-2.5 py-2 text-[13px]"
            />
            <div className="flex items-center gap-1.5">
              <button type="submit" className="btn-primary flex-1 px-3 py-1.5 text-xs" disabled={creating || !draft.trim()}>
                {creating ? 'Adding…' : 'Add card'}
              </button>
              <button
                type="button"
                className="btn-icon h-8 w-8"
                onClick={() => {
                  setComposerOpen(false);
                  setDraft('');
                }}
                title="Close"
              >
                <XIcon className="h-4 w-4" />
              </button>
            </div>
          </form>
        ) : (
          <button
            type="button"
            onClick={() => setComposerOpen(true)}
            className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-[12px] font-medium text-slate-400 transition hover:bg-white/5 hover:text-slate-200"
          >
            <PlusIcon className="h-3.5 w-3.5" />
            Add a card
          </button>
        )}
      </div>
      )}
    </article>
  );
}
