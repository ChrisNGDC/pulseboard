import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  closestCorners,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  horizontalListSortingStrategy,
  sortableKeyboardCoordinates,
} from '@dnd-kit/sortable';
import type {
  ActivityEvent,
  BoardDetail,
  BoardList,
  Card,
  CardDetail,
  MoveCardInput,
  ServerMessage,
} from '@pulseboard/shared';
import { todayDateString } from '@pulseboard/shared';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { useBoardSocket } from '../realtime/useBoardSocket';
import {
  bulkMoveOptimistic,
  cardMatchesFilter,
  findCard,
  moveCardOptimistic,
  removeCard,
  removeLabel,
  removeList,
  renameListOptimistic,
  reorderListOptimistic,
  upsertCard,
  upsertLabel,
  upsertList,
  type CardMoveFilter,
} from '../lib/boardCache';
import { Avatar, PresenceStack } from '../components/Avatar';
import { ConnectionBadge } from '../components/ConnectionBadge';
import { Column } from '../components/Column';
import { CardDrawer } from '../components/CardDrawer';
import { BulkMoveDialog, CardActionsSheet, ListPickerDialog, UndoBar } from '../components/CardMoveDialogs';
import { ActivityFeed } from '../components/ActivityFeed';
import { BoardFilters, EMPTY_FILTERS, type BoardFilterState } from '../components/BoardFilters';
import { LabelSettings } from '../components/LabelSettings';
import { LiveCursors } from '../components/LiveCursors';
import { ConfirmDialog } from '../components/Modal';
import {
  ActivityIcon,
  AlertIcon,
  CheckIcon,
  ChevronLeftIcon,
  CursorIcon,
  LockIcon,
  LogOutIcon,
  PencilIcon,
  PlusIcon,
  TagIcon,
  XIcon,
} from '../components/icons';

const errorMessage = (error: unknown, fallback = 'Something went wrong'): string =>
  error instanceof Error && error.message ? error.message : fallback;

function parseListIdFromOver(overId: string, board: BoardDetail): string | null {
  if (overId.startsWith('col:')) return overId.slice(4);
  if (overId.startsWith('list:')) return overId.slice(5);
  return findCard(board, overId)?.listId ?? null;
}

function parseCardDropTarget(
  overId: string,
  board: BoardDetail,
): { listId: string; index: number } | null {
  if (overId.startsWith('col:') || overId.startsWith('list:')) {
    const listId = overId.startsWith('col:') ? overId.slice(4) : overId.slice(5);
    const list = board.lists.find((l) => l.id === listId);
    return list ? { listId: list.id, index: list.cards.length } : null;
  }
  for (const list of board.lists) {
    const index = list.cards.findIndex((card) => card.id === overId);
    if (index >= 0) return { listId: list.id, index };
  }
  return null;
}

function applyMove(
  board: BoardDetail,
  cardId: string,
  toListId: string,
  index: number,
): BoardDetail {
  const card = findCard(board, cardId);
  if (!card) return board;

  const lists = board.lists.map((list) => ({
    ...list,
    cards: list.cards.filter((c) => c.id !== cardId),
  }));
  const target = lists.find((list) => list.id === toListId);
  if (!target) return board;

  const at = Math.max(0, Math.min(index, target.cards.length));
  const moved: Card = { ...card, listId: toListId };
  target.cards = [...target.cards.slice(0, at), moved, ...target.cards.slice(at)];
  return { ...board, lists };
}

function AddListTile({
  onAdd,
  busy,
}: {
  onAdd: (title: string) => Promise<void>;
  busy: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    const trimmed = title.trim();
    if (!trimmed || submitting) return;
    setSubmitting(true);
    try {
      await onAdd(trimmed);
      setTitle('');
      setOpen(false);
    } catch {
      // toast is raised by the caller's mutation
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="w-[19rem] shrink-0 self-start">
      {open ? (
        <form
          onSubmit={submit}
          className="rounded-2xl border border-white/[0.09] bg-ink-900/70 p-2 backdrop-blur-xl"
        >
          <input
            autoFocus
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                setOpen(false);
                setTitle('');
              }
            }}
            maxLength={80}
            placeholder="List title…"
            className="field px-2.5 py-2 text-[13px]"
          />
          <div className="mt-2 flex items-center gap-1.5">
            <button
              type="submit"
              className="btn-primary flex-1 px-3 py-1.5 text-xs"
              disabled={submitting || busy || !title.trim()}
            >
              {submitting ? 'Adding…' : 'Add list'}
            </button>
            <button
              type="button"
              className="btn-icon h-8 w-8"
              onClick={() => {
                setOpen(false);
                setTitle('');
              }}
              aria-label="Cancel"
            >
              <XIcon className="h-4 w-4" />
            </button>
          </div>
        </form>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="flex w-full items-center gap-2 rounded-2xl border border-dashed border-white/10 px-3 py-3 text-[12.5px] font-medium text-slate-500 transition hover:border-indigo-400/30 hover:bg-white/[0.02] hover:text-slate-300"
        >
          <PlusIcon className="h-4 w-4" />
          Add another list
        </button>
      )}
    </div>
  );
}

function BoardSkeleton() {
  return (
    <div className="flex h-dvh flex-col">
      <div className="h-14 shrink-0 border-b border-white/[0.06] bg-ink-950/60" />
      <div className="flex flex-1 gap-4 overflow-hidden p-4 sm:p-6">
        {[0, 1, 2].map((i) => (
          <div
            key={i}
            className="h-full w-[19rem] shrink-0 animate-pulse rounded-2xl border border-white/[0.06] bg-white/[0.02]"
          />
        ))}
      </div>
    </div>
  );
}

export default function BoardPage() {
  const { boardId } = useParams<{ boardId: string }>();
  const { user, logout } = useAuth();
  const { push } = useToast();
  const navigate = useNavigate();
  const qc = useQueryClient();

  const boardKey = useMemo(() => ['board', boardId ?? ''] as const, [boardId]);
  const activityKey = useMemo(() => ['activity', boardId ?? ''] as const, [boardId]);

  const boardQuery = useQuery({
    queryKey: boardKey,
    queryFn: () => api.getBoard(boardId!),
    enabled: !!boardId,
  });
  const board = boardQuery.data;

  const [filters, setFilters] = useState<BoardFilterState>(EMPTY_FILTERS);
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [labelsOpen, setLabelsOpen] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(filters.q), 250);
    return () => window.clearTimeout(timer);
  }, [filters.q]);

  useEffect(() => {
    setFilters(EMPTY_FILTERS);
    setDebouncedQuery('');
    setLabelsOpen(false);
  }, [boardId]);

  const trimmedSearch = debouncedQuery.trim();
  const filtersActive = Boolean(
    trimmedSearch || filters.assigneeId || filters.labelId || filters.due || filters.sort === 'due',
  );

  const filterQuery = useQuery({
    queryKey: [
      'board-filter',
      boardId ?? '',
      filters.assigneeId,
      filters.labelId,
      filters.due,
      filters.sort,
      trimmedSearch,
    ] as const,
    queryFn: () =>
      api.filterCards(boardId!, {
        q: trimmedSearch || undefined,
        assigneeId: filters.assigneeId || undefined,
        labelId: filters.labelId || undefined,
        due: filters.due || undefined,
        sort: filters.sort,
        today: todayDateString(),
      }),
    enabled: Boolean(boardId) && filtersActive,
    placeholderData: keepPreviousData,
  });

  const filteredIds =
    filtersActive && filterQuery.data ? new Set(filterQuery.data.cardIds) : null;
  const orderIndex = useMemo(
    () => new Map((filterQuery.data?.cardIds ?? []).map((id, index) => [id, index] as const)),
    [filterQuery.data],
  );

  const displayBoard = useMemo(() => {
    if (!board) return undefined;
    if (!filteredIds && !(filtersActive && filters.sort === 'due')) return board;
    return {
      ...board,
      lists: board.lists.map((list) => {
        let cards = list.cards;
        if (filteredIds) cards = cards.filter((card) => filteredIds.has(card.id));
        if (filters.sort === 'due' && filterQuery.data) {
          cards = [...cards].sort(
            (a, b) =>
              (orderIndex.get(a.id) ?? Number.MAX_SAFE_INTEGER) -
              (orderIndex.get(b.id) ?? Number.MAX_SAFE_INTEGER),
          );
        }
        return cards === list.cards ? list : { ...list, cards };
      }),
    };
  }, [board, filteredIds, filtersActive, filters.sort, filterQuery.data, orderIndex]);

  const [openCardId, setOpenCardId] = useState<string | null>(null);
  const openCardRef = useRef<string | null>(null);
  openCardRef.current = openCardId;

  const [searchParams] = useSearchParams();
  const handledCardParamRef = useRef<string | null>(null);
  useEffect(() => {
    const linkedCardId = searchParams.get('card');
    if (!linkedCardId || handledCardParamRef.current === linkedCardId) return;
    const exists = board?.lists.some((list) =>
      list.cards.some((card) => card.id === linkedCardId),
    );
    if (exists) {
      handledCardParamRef.current = linkedCardId;
      setOpenCardId(linkedCardId);
    }
  }, [searchParams, board]);

  const [dragBoard, setDragBoard] = useState<BoardDetail | null>(null);
  const dragBoardRef = useRef<BoardDetail | null>(null);
  const [activeDrag, setActiveDrag] = useState<{ type: 'card' | 'list'; id: string } | null>(null);

  const [activityOpen, setActivityOpen] = useState(
    () => typeof window === 'undefined' || window.innerWidth >= 1280,
  );
  const [cursorsOn, setCursorsOn] = useState(false);
  const [listToDelete, setListToDelete] = useState<BoardList | null>(null);
  const [cardActionsId, setCardActionsId] = useState<string | null>(null);
  const [movePickerId, setMovePickerId] = useState<string | null>(null);
  const [bulkListId, setBulkListId] = useState<string | null>(null);
  const [undo, setUndo] = useState<{ ids: string[]; message: string } | null>(null);
  const mainRef = useRef<HTMLElement | null>(null);
  const lastCursorSentRef = useRef(0);

  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [savingName, setSavingName] = useState(false);
  const cancelNameRef = useRef(false);

  const view = dragBoard ?? displayBoard ?? board;

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  /* ------------------------------------------------------------------ */
  /* Mutations                                                           */
  /* ------------------------------------------------------------------ */

  const createList = useMutation({
    mutationFn: (title: string) => api.createList(boardId!, { title }),
    onSuccess: (list) => {
      qc.setQueryData<BoardDetail>(boardKey, (current) =>
        current ? upsertList(current, { ...list, cards: [] }) : current,
      );
    },
    onError: (error) => push('error', errorMessage(error, 'Could not create the list')),
  });

  const reorderList = useMutation({
    mutationFn: (input: { listId: string; prevListId: string | null; nextListId: string | null }) =>
      api.reorderList(input.listId, {
        prevListId: input.prevListId,
        nextListId: input.nextListId,
      }),
    onMutate: async (input) => {
      await qc.cancelQueries({ queryKey: boardKey });
      const previous = qc.getQueryData<BoardDetail>(boardKey);
      if (previous) {
        qc.setQueryData<BoardDetail>(
          boardKey,
          reorderListOptimistic(previous, input.listId, input.prevListId, input.nextListId),
        );
      }
      return { previous };
    },
    onError: (error, _input, context) => {
      if (context?.previous) qc.setQueryData(boardKey, context.previous);
      push('error', errorMessage(error, 'Could not reorder the list'));
    },
    onSuccess: (list) => {
      qc.setQueryData<BoardDetail>(boardKey, (current) =>
        current ? upsertList(current, { ...list, cards: [] }) : current,
      );
    },
  });

  const renameList = useMutation({
    mutationFn: (input: { listId: string; title: string }) =>
      api.renameList(input.listId, input.title),
    onMutate: async (input) => {
      await qc.cancelQueries({ queryKey: boardKey });
      const previous = qc.getQueryData<BoardDetail>(boardKey);
      if (previous) {
        qc.setQueryData<BoardDetail>(boardKey, renameListOptimistic(previous, input.listId, input.title));
      }
      return { previous };
    },
    onError: (error, _input, context) => {
      if (context?.previous) qc.setQueryData(boardKey, context.previous);
      push('error', errorMessage(error, 'Could not rename the list'));
    },
    onSuccess: (list) => {
      qc.setQueryData<BoardDetail>(boardKey, (current) =>
        current ? upsertList(current, { ...list, cards: [] }) : current,
      );
    },
  });

  const deleteList = useMutation({
    mutationFn: (listId: string) => api.deleteList(listId),
    onMutate: async (listId) => {
      await qc.cancelQueries({ queryKey: boardKey });
      const previous = qc.getQueryData<BoardDetail>(boardKey);
      const removedCardIds =
        previous?.lists.find((list) => list.id === listId)?.cards.map((card) => card.id) ?? [];
      if (previous) qc.setQueryData<BoardDetail>(boardKey, removeList(previous, listId));
      return { previous, removedCardIds };
    },
    onError: (error, _listId, context) => {
      if (context?.previous) qc.setQueryData(boardKey, context.previous);
      push('error', errorMessage(error, 'Could not delete the list'));
    },
    onSuccess: (_data, _listId, context) => {
      context?.removedCardIds.forEach((id) => qc.removeQueries({ queryKey: ['card', id] }));
      if (openCardRef.current && context?.removedCardIds.includes(openCardRef.current)) {
        setOpenCardId(null);
      }
      setListToDelete(null);
      push('success', 'List deleted');
    },
  });

  const createCard = useMutation({
    mutationFn: (input: { listId: string; title: string }) =>
      api.createCard(input.listId, { title: input.title }),
    onSuccess: (card) => {
      qc.setQueryData<BoardDetail>(boardKey, (current) =>
        current ? upsertCard(current, card) : current,
      );
    },
    onError: (error) => push('error', errorMessage(error, 'Could not create the card')),
  });

  const moveCard = useMutation({
    mutationFn: (input: MoveCardInput & { cardId: string }) => {
      const { cardId, ...rest } = input;
      return api.moveCard(cardId, rest);
    },
    onMutate: async (input) => {
      await qc.cancelQueries({ queryKey: boardKey });
      const previous = qc.getQueryData<BoardDetail>(boardKey);
      if (previous) {
        qc.setQueryData<BoardDetail>(
          boardKey,
          moveCardOptimistic(
            previous,
            input.cardId,
            input.toListId,
            input.prevCardId ?? null,
            input.nextCardId ?? null,
          ),
        );
      }
      return { previous };
    },
    onError: (error, _input, context) => {
      if (context?.previous) qc.setQueryData(boardKey, context.previous);
      if (error instanceof ApiError && error.status === 409 && error.payload?.current) {
        qc.setQueryData<BoardDetail>(boardKey, (current) =>
          current ? upsertCard(current, error.payload!.current!) : current,
        );
        push('info', 'That card moved elsewhere — showing the latest version.');
        return;
      }
      push('error', errorMessage(error, 'Could not move the card'));
    },
    onSuccess: (result, input) => {
      qc.setQueryData<BoardDetail>(boardKey, (current) =>
        current ? upsertCard(current, result.card) : current,
      );
      qc.invalidateQueries({ queryKey: ['card-moves', result.card.id] });
      qc.invalidateQueries({ queryKey: ['board-filter', boardId ?? ''] });
      if (result.moveId) {
        const listTitle =
          qc
            .getQueryData<BoardDetail>(boardKey)
            ?.lists.find((list) => list.id === input.toListId)?.title ?? 'another list';
        setUndo({
          ids: [result.moveId],
          message: `Moved “${result.card.title}” to ${listTitle}`,
        });
      }
    },
  });

  const bulkMove = useMutation({
    mutationFn: (input: { listId: string; toListId: string; filter?: CardMoveFilter }) =>
      api.bulkMoveCards(input.listId, {
        toListId: input.toListId,
        filter: input.filter ?? null,
      }),
    onMutate: async (input) => {
      await qc.cancelQueries({ queryKey: boardKey });
      const previous = qc.getQueryData<BoardDetail>(boardKey);
      if (previous) {
        const source = previous.lists.find((list) => list.id === input.listId);
        const ids = new Set(
          (source?.cards ?? [])
            .filter((card) => cardMatchesFilter(card, input.filter))
            .map((card) => card.id),
        );
        qc.setQueryData<BoardDetail>(
          boardKey,
          bulkMoveOptimistic(previous, input.listId, input.toListId, ids),
        );
      }
      return { previous };
    },
    onError: (error, _input, context) => {
      if (context?.previous) qc.setQueryData(boardKey, context.previous);
      push('error', errorMessage(error, 'Could not move the cards'));
    },
    onSuccess: (result, input) => {
      qc.setQueryData<BoardDetail>(boardKey, (current) =>
        current ? result.cards.reduce((snapshot, card) => upsertCard(snapshot, card), current) : current,
      );
      for (const card of result.cards) {
        qc.invalidateQueries({ queryKey: ['card-moves', card.id] });
      }
      qc.invalidateQueries({ queryKey: ['board-filter', boardId ?? ''] });
      setBulkListId(null);
      if (result.moveIds.length > 0) {
        const listTitle =
          qc
            .getQueryData<BoardDetail>(boardKey)
            ?.lists.find((list) => list.id === input.toListId)?.title ?? 'another list';
        setUndo({
          ids: result.moveIds,
          message: `Moved ${result.count} card${result.count === 1 ? '' : 's'} to ${listTitle}`,
        });
      } else {
        push('info', 'No cards matched — nothing was moved.');
      }
    },
  });

  const undoMoves = useMutation({
    mutationFn: (ids: string[]) => api.undoCardMoves({ moveIds: ids }),
    onSuccess: (cards) => {
      qc.setQueryData<BoardDetail>(boardKey, (current) =>
        current ? cards.reduce((snapshot, card) => upsertCard(snapshot, card), current) : current,
      );
      for (const card of cards) qc.invalidateQueries({ queryKey: ['card-moves', card.id] });
      qc.invalidateQueries({ queryKey: ['board-filter', boardId ?? ''] });
      push('success', cards.length === 1 ? 'Move undone' : 'Moves undone');
    },
    onError: (error) => {
      push('error', errorMessage(error, 'Could not undo the move'));
      qc.invalidateQueries({ queryKey: boardKey });
    },
    onSettled: () => setUndo(null),
  });

  const createLabel = useMutation({
    mutationFn: (input: { name: string; color: string }) => api.createLabel(boardId!, input),
    onSuccess: (label) => {
      qc.setQueryData<BoardDetail>(boardKey, (current) =>
        current ? upsertLabel(current, label) : current,
      );
    },
    onError: (error) => push('error', errorMessage(error, 'Could not create the label')),
  });

  const updateLabel = useMutation({
    mutationFn: (input: { labelId: string; name: string; color: string }) =>
      api.updateLabel(input.labelId, { name: input.name, color: input.color }),
    onSuccess: (label) => {
      qc.setQueryData<BoardDetail>(boardKey, (current) =>
        current ? upsertLabel(current, label) : current,
      );
    },
    onError: (error) => push('error', errorMessage(error, 'Could not update the label')),
  });

  const deleteLabel = useMutation({
    mutationFn: (labelId: string) => api.deleteLabel(labelId),
    onSuccess: (_data, labelId) => {
      qc.setQueryData<BoardDetail>(boardKey, (current) =>
        current ? removeLabel(current, labelId) : current,
      );
      qc.setQueriesData<CardDetail>({ queryKey: ['card'] }, (current) =>
        current?.card.labels.some((label) => label.id === labelId)
          ? {
              ...current,
              card: {
                ...current.card,
                labels: current.card.labels.filter((label) => label.id !== labelId),
              },
            }
          : current,
      );
      setFilters((current) => (current.labelId === labelId ? { ...current, labelId: '' } : current));
    },
    onError: (error) => push('error', errorMessage(error, 'Could not delete the label')),
  });

  /* ------------------------------------------------------------------ */
  /* Undo                                                                */
  /* ------------------------------------------------------------------ */

  useEffect(() => {
    if (!undo) return;
    const timer = window.setTimeout(() => setUndo(null), 8_000);
    return () => window.clearTimeout(timer);
  }, [undo]);

  useEffect(() => {
    if (!undo) return;
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey) return;
      if (event.key.toLowerCase() !== 'z') return;
      const target = event.target as HTMLElement | null;
      // Leave native undo alone while typing.
      if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) {
        return;
      }
      event.preventDefault();
      undoMoves.mutate(undo.ids);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undo, undoMoves]);

  /* ------------------------------------------------------------------ */
  /* Realtime                                                            */
  /* ------------------------------------------------------------------ */

  const handleServerMessage = useCallback(
    (message: ServerMessage) => {
      switch (message.type) {
        case 'card.created':
        case 'card.updated':
        case 'card.moved': {
          qc.setQueryData<BoardDetail>(boardKey, (current) =>
            current ? upsertCard(current, message.card) : current,
          );
          qc.setQueryData<CardDetail>(['card', message.card.id], (current) =>
            current && current.card.version <= message.card.version
              ? { ...current, card: message.card }
              : current,
          );
          qc.invalidateQueries({ queryKey: ['board-filter', boardId ?? ''] });
          if (message.type === 'card.moved') {
            qc.invalidateQueries({ queryKey: ['card-moves', message.card.id] });
          }
          break;
        }
        case 'cards.moved': {
          qc.setQueryData<BoardDetail>(boardKey, (current) =>
            current
              ? message.cards.reduce((snapshot, card) => upsertCard(snapshot, card), current)
              : current,
          );
          for (const card of message.cards) {
            qc.invalidateQueries({ queryKey: ['card-moves', card.id] });
          }
          qc.invalidateQueries({ queryKey: ['board-filter', boardId ?? ''] });
          break;
        }
        case 'card.deleted': {
          qc.setQueryData<BoardDetail>(boardKey, (current) =>
            current ? removeCard(current, message.cardId) : current,
          );
          qc.removeQueries({ queryKey: ['card', message.cardId] });
          if (openCardRef.current === message.cardId) setOpenCardId(null);
          qc.invalidateQueries({ queryKey: ['board-filter', boardId ?? ''] });
          break;
        }
        case 'list.created':
        case 'list.updated':
        case 'list.moved': {
          qc.setQueryData<BoardDetail>(boardKey, (current) =>
            current ? upsertList(current, { ...message.list, cards: [] }) : current,
          );
          break;
        }
        case 'list.deleted': {
          const current = qc.getQueryData<BoardDetail>(boardKey);
          const removed =
            current?.lists.find((list) => list.id === message.listId)?.cards.map((c) => c.id) ?? [];
          removed.forEach((id) => qc.removeQueries({ queryKey: ['card', id] }));
          if (openCardRef.current && removed.includes(openCardRef.current)) setOpenCardId(null);
          qc.setQueryData<BoardDetail>(boardKey, (snapshot) =>
            snapshot ? removeList(snapshot, message.listId) : snapshot,
          );
          break;
        }
        case 'comment.created': {
          qc.setQueryData<CardDetail>(['card', message.comment.cardId], (current) =>
            current
              ? current.comments.some((c) => c.id === message.comment.id)
                ? current
                : { ...current, comments: [...current.comments, message.comment] }
              : current,
          );
          break;
        }
        case 'activity.created': {
          qc.setQueryData<ActivityEvent[]>(activityKey, (current) => {
            const list = current ?? [];
            if (list.some((event) => event.id === message.activity.id)) return list;
            return [message.activity, ...list].slice(0, 100);
          });
          break;
        }
        case 'label.created':
        case 'label.updated': {
          qc.setQueryData<BoardDetail>(boardKey, (current) =>
            current ? upsertLabel(current, message.label) : current,
          );
          qc.setQueriesData<CardDetail>({ queryKey: ['card'] }, (current) =>
            current?.card.labels.some((label) => label.id === message.label.id)
              ? {
                  ...current,
                  card: {
                    ...current.card,
                    labels: current.card.labels.map((label) =>
                      label.id === message.label.id ? message.label : label,
                    ),
                  },
                }
              : current,
          );
          break;
        }
        case 'label.deleted': {
          qc.setQueryData<BoardDetail>(boardKey, (current) =>
            current ? removeLabel(current, message.labelId) : current,
          );
          qc.setQueriesData<CardDetail>({ queryKey: ['card'] }, (current) =>
            current?.card.labels.some((label) => label.id === message.labelId)
              ? {
                  ...current,
                  card: {
                    ...current.card,
                    labels: current.card.labels.filter((label) => label.id !== message.labelId),
                  },
                }
              : current,
          );
          setFilters((current) =>
            current.labelId === message.labelId ? { ...current, labelId: '' } : current,
          );
          break;
        }
        case 'board.deleted': {
          qc.removeQueries({ queryKey: boardKey });
          qc.invalidateQueries({ queryKey: ['boards'] });
          push('info', 'This board was deleted');
          navigate('/', { replace: true });
          break;
        }
        case 'error': {
          if (message.code === 'not_member' || message.code === 'board_not_found') {
            push('error', 'You no longer have access to this board');
            navigate('/', { replace: true });
          } else if (message.code !== 'bad_message') {
            push('error', message.message);
          }
          break;
        }
        default:
          break;
      }
    },
    [qc, boardKey, activityKey, boardId, navigate, push],
  );

  const handleReconnect = useCallback(() => {
    qc.invalidateQueries({ queryKey: boardKey });
    qc.invalidateQueries({ queryKey: activityKey });
  }, [qc, boardKey, activityKey]);

  const { status, viewers, cursors, send } = useBoardSocket(boardId, {
    onMessage: handleServerMessage,
    onReconnect: handleReconnect,
  });

  const editingByCard = useMemo(() => {
    const map: Record<string, string[]> = {};
    for (const viewer of viewers) {
      if (!viewer.editingCardId || viewer.userId === user?.id) continue;
      (map[viewer.editingCardId] ??= []).push(viewer.displayName);
    }
    return map;
  }, [viewers, user?.id]);

  const setEditingCard = useCallback(
    (cardId: string | null) => {
      if (!boardId) return;
      send({ type: 'presence.editing', boardId, cardId });
    },
    [boardId, send],
  );

  const handleBoardPointerMove = (event: ReactPointerEvent<HTMLElement>) => {
    if (!cursorsOn || !boardId || !mainRef.current) return;
    const now = Date.now();
    if (now - lastCursorSentRef.current < 80) return;
    const rect = mainRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const x = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    const y = Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height));
    lastCursorSentRef.current = now;
    send({ type: 'presence.cursor', boardId, x, y });
  };

  /* ------------------------------------------------------------------ */
  /* Drag and drop                                                       */
  /* ------------------------------------------------------------------ */

  const handleDragStart = (event: DragStartEvent) => {
    if (!board) return;
    const data = event.active.data.current as { type?: string; listId?: string } | undefined;
    const baseline = displayBoard ?? board;
    dragBoardRef.current = baseline;
    setDragBoard(baseline);
    if (data?.type === 'list') {
      // Sortable ids are namespaced (`list:<id>`); keep the raw list id here so
      // lookups, optimistic ordering and the overlay all agree.
      setActiveDrag({ type: 'list', id: data.listId ?? String(event.active.id).replace(/^list:/, '') });
    } else {
      setActiveDrag({ type: 'card', id: String(event.active.id) });
    }
  };

  const handleDragOver = (event: DragOverEvent) => {
    const data = event.active.data.current as { type?: string } | undefined;
    if (data?.type === 'list' || !event.over) return;

    const activeId = String(event.active.id);
    const current = dragBoardRef.current;
    if (!current || activeId.startsWith('list:')) return;

    const sourceList = current.lists.find((list) => list.cards.some((card) => card.id === activeId));
    if (!sourceList) return;

    const target = parseCardDropTarget(String(event.over.id), current);
    if (!target || target.listId === sourceList.id) return;

    const targetList = current.lists.find((list) => list.id === target.listId);
    if (!targetList) return;

    const card = sourceList.cards.find((c) => c.id === activeId);
    if (!card) return;

    const at = Math.min(target.index, targetList.cards.length);
    const next: BoardDetail = {
      ...current,
      lists: current.lists.map((list) => {
        if (list.id === sourceList.id) {
          return { ...list, cards: list.cards.filter((c) => c.id !== activeId) };
        }
        if (list.id === targetList.id) {
          return {
            ...list,
            cards: [...list.cards.slice(0, at), { ...card, listId: targetList.id }, ...list.cards.slice(at)],
          };
        }
        return list;
      }),
    };

    dragBoardRef.current = next;
    setDragBoard(next);
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const data = event.active.data.current as { type?: string; listId?: string } | undefined;
    const overId = event.over ? String(event.over.id) : null;
    const snapshot = dragBoardRef.current;
    dragBoardRef.current = null;
    setDragBoard(null);
    setActiveDrag(null);

    if (!board || !overId || !view) return;

    if (data?.type === 'list') {
      const listId = data.listId ?? String(event.active.id).replace(/^list:/, '');
      const base = snapshot ?? board;
      const targetListId = parseListIdFromOver(overId, base);
      if (!targetListId || targetListId === listId) return;

      const from = base.lists.findIndex((list) => list.id === listId);
      const to = base.lists.findIndex((list) => list.id === targetListId);
      if (from < 0 || to < 0 || from === to) return;

      const ordered = arrayMove(base.lists, from, to);
      const index = ordered.findIndex((list) => list.id === listId);
      const prevListId = index > 0 ? ordered[index - 1]!.id : null;
      const nextListId = index < ordered.length - 1 ? ordered[index + 1]!.id : null;
      reorderList.mutate({ listId, prevListId, nextListId });
      return;
    }

    const cardId = String(event.active.id);
    const base = snapshot ?? board;
    const source = board.lists.find((list) => list.cards.some((card) => card.id === cardId));
    if (!source) return;

    const target = parseCardDropTarget(overId, base);
    if (!target) return;

    const sourceIndex = source.cards.findIndex((card) => card.id === cardId);
    const origPrevId = sourceIndex > 0 ? source.cards[sourceIndex - 1]!.id : null;
    const origNextId = sourceIndex < source.cards.length - 1 ? source.cards[sourceIndex + 1]!.id : null;

    const ordered = applyMove(base, cardId, target.listId, target.index);
    const finalList = ordered.lists.find((list) => list.cards.some((card) => card.id === cardId));
    if (!finalList) return;

    const finalIndex = finalList.cards.findIndex((card) => card.id === cardId);
    const prevCardId = finalIndex > 0 ? finalList.cards[finalIndex - 1]!.id : null;
    const nextCardId =
      finalIndex < finalList.cards.length - 1 ? finalList.cards[finalIndex + 1]!.id : null;

    if (
      source.id === finalList.id &&
      prevCardId === origPrevId &&
      nextCardId === origNextId
    ) {
      return;
    }

    const card = source.cards[sourceIndex]!;
    moveCard.mutate({
      cardId,
      toListId: finalList.id,
      prevCardId,
      nextCardId,
      baseVersion: card.version,
    });
  };

  /* ------------------------------------------------------------------ */
  /* Header helpers                                                      */
  /* ------------------------------------------------------------------ */

  const startEditingName = () => {
    if (!board) return;
    setNameDraft(board.board.name);
    cancelNameRef.current = false;
    setEditingName(true);
  };

  const commitName = async () => {
    if (!board) return;
    const trimmed = nameDraft.trim();
    if (!trimmed || trimmed === board.board.name) {
      setEditingName(false);
      return;
    }
    setSavingName(true);
    const previous = qc.getQueryData<BoardDetail>(boardKey);
    qc.setQueryData<BoardDetail>(boardKey, (current) =>
      current ? { ...current, board: { ...current.board, name: trimmed } } : current,
    );
    try {
      const updated = await api.renameBoard(board.board.id, trimmed);
      qc.setQueryData<BoardDetail>(boardKey, (current) =>
        current ? { ...current, board: updated } : current,
      );
      qc.invalidateQueries({ queryKey: ['boards'] });
      setEditingName(false);
    } catch (error) {
      if (previous) qc.setQueryData(boardKey, previous);
      push('error', errorMessage(error, 'Could not rename the board'));
    } finally {
      setSavingName(false);
    }
  };

  const handleLogout = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  const handleCreateCard = async (listId: string, title: string) => {
    try {
      await createCard.mutateAsync({ listId, title });
    } catch {
      // toast handled in the mutation
    }
  };

  const handleRenameList = async (listId: string, title: string) => {
    try {
      await renameList.mutateAsync({ listId, title });
    } catch {
      // toast handled in the mutation
    }
  };

  const handleCreateList = async (title: string) => {
    try {
      await createList.mutateAsync(title);
    } catch {
      // toast handled in the mutation
    }
  };

  const handleCreateLabel = async (name: string, color: string) => {
    try {
      await createLabel.mutateAsync({ name, color });
    } catch {
      // toast handled in the mutation
    }
  };

  const handleUpdateLabel = async (labelId: string, name: string, color: string) => {
    try {
      await updateLabel.mutateAsync({ labelId, name, color });
    } catch {
      // toast handled in the mutation
    }
  };

  const handleDeleteLabel = async (labelId: string) => {
    try {
      await deleteLabel.mutateAsync(labelId);
    } catch {
      // toast handled in the mutation
    }
  };

  const performMoveToList = (cardId: string, toListId: string) => {
    const source = board ? findCard(board, cardId) : undefined;
    setMovePickerId(null);
    setCardActionsId(null);
    if (!source) return;
    moveCard.mutate({ cardId, toListId, baseVersion: source.version });
  };

  /** Reorder by one slot using the same move API as drag and drop. */
  const moveCardWithinList = (cardId: string, direction: -1 | 1) => {
    setCardActionsId(null);
    if (!board) return;
    const list = board.lists.find((item) => item.cards.some((card) => card.id === cardId));
    if (!list) return;
    const index = list.cards.findIndex((card) => card.id === cardId);
    const insertAt = index + direction;
    if (insertAt < 0 || insertAt >= list.cards.length) return;
    const rest = list.cards.filter((card) => card.id !== cardId);
    const prevCardId = insertAt > 0 ? rest[insertAt - 1]!.id : null;
    const nextCardId = insertAt < rest.length ? rest[insertAt]!.id : null;
    const card = list.cards[index]!;
    moveCard.mutate({
      cardId,
      toListId: list.id,
      prevCardId,
      nextCardId,
      baseVersion: card.version,
    });
  };

  const memberName = useCallback(
    (userId: string) => board?.members.find((member) => member.id === userId)?.displayName ?? '',
    [board],
  );

  const actionsCard = board && cardActionsId ? findCard(board, cardActionsId) : undefined;
  const actionsList =
    board && actionsCard ? board.lists.find((list) => list.id === actionsCard.listId) : undefined;
  const actionsIndex =
    actionsCard && actionsList
      ? actionsList.cards.findIndex((card) => card.id === actionsCard.id)
      : -1;
  const movePickerCard = board && movePickerId ? findCard(board, movePickerId) : undefined;
  const bulkList = board && bulkListId ? (board.lists.find((list) => list.id === bulkListId) ?? null) : null;

  /* ------------------------------------------------------------------ */
  /* Render                                                              */
  /* ------------------------------------------------------------------ */

  const overlay = (() => {
    if (!activeDrag || !board) return null;
    if (activeDrag.type === 'card') {
      const card = findCard(board, activeDrag.id);
      if (!card) return null;
      return (
        <div className="w-[17.5rem] rotate-2 rounded-xl border border-indigo-400/40 bg-ink-800 p-3 shadow-2xl shadow-ink-950/80">
          <p className="break-words text-[13.5px] font-medium text-white">{card.title}</p>
          {card.description ? (
            <p className="mt-1.5 line-clamp-2 text-[11.5px] leading-relaxed text-slate-400">
              {card.description}
            </p>
          ) : null}
        </div>
      );
    }
    const list = board.lists.find((item) => item.id === activeDrag.id);
    if (!list) return null;
    return (
      <div className="w-[19rem] rotate-1 rounded-2xl border border-indigo-400/40 bg-ink-900/95 p-3 shadow-2xl shadow-ink-950/80">
        <p className="text-[13px] font-semibold text-white">{list.title}</p>
        <p className="mt-1 text-[11px] text-slate-500">
          {list.cards.length} card{list.cards.length === 1 ? '' : 's'}
        </p>
      </div>
    );
  })();

  if (boardQuery.isPending) return <BoardSkeleton />;

  if (boardQuery.isError || !board || !view) {
    const message =
      boardQuery.error instanceof ApiError && boardQuery.error.status === 404
        ? 'This board does not exist, or you are not a member.'
        : boardQuery.error instanceof ApiError && boardQuery.error.status === 403
          ? 'You do not have access to this board.'
          : errorMessage(boardQuery.error, 'Could not load this board.');
    return (
      <div className="flex min-h-dvh items-center justify-center p-6">
        <div className="glass w-full max-w-md p-8 text-center">
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-rose-400/20 bg-rose-400/10">
            <AlertIcon className="h-6 w-6 text-rose-300" />
          </span>
          <h1 className="mt-4 text-lg font-semibold text-white">Board unavailable</h1>
          <p className="mt-1.5 text-[13px] leading-relaxed text-slate-400">{message}</p>
          <Link to="/" className="btn-primary mt-5">
            <ChevronLeftIcon className="h-4 w-4" />
            All boards
          </Link>
        </div>
      </div>
    );
  }

  const cardCount = board.lists.reduce((total, list) => total + list.cards.length, 0);
  const canEdit = board.canEdit !== false;
  const canManage = Boolean(board.canManage);

  return (
    <div className="flex h-dvh flex-col overflow-hidden">
      <header className="relative z-30 shrink-0 border-b border-white/[0.06] bg-ink-950/60 backdrop-blur-xl">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5 sm:px-5">
          <Link to="/" className="btn-icon shrink-0" title="All boards" aria-label="All boards">
            <ChevronLeftIcon className="h-4 w-4" />
          </Link>

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              {editingName ? (
                <input
                  autoFocus
                  value={nameDraft}
                  onChange={(event) => setNameDraft(event.target.value)}
                  onBlur={() => {
                    if (cancelNameRef.current) {
                      cancelNameRef.current = false;
                      return;
                    }
                    void commitName();
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') event.currentTarget.blur();
                    if (event.key === 'Escape') {
                      cancelNameRef.current = true;
                      setEditingName(false);
                    }
                  }}
                  maxLength={120}
                  disabled={savingName}
                  className="field w-full max-w-sm px-2 py-1 text-[15px] font-semibold"
                  aria-label="Board name"
                />
              ) : canManage ? (
                <button
                  type="button"
                  onClick={startEditingName}
                  className="group flex min-w-0 items-center gap-1.5 rounded-lg px-1.5 py-0.5 text-left transition hover:bg-white/[0.04]"
                  title="Click to rename"
                >
                  <span className="truncate text-[15px] font-semibold tracking-tight text-white">
                    {board.board.name}
                  </span>
                  <PencilIcon className="h-3.5 w-3.5 shrink-0 text-slate-600 opacity-0 transition group-hover:opacity-100" />
                </button>
              ) : (
                <span className="flex min-w-0 items-center gap-1.5 px-1.5 py-0.5">
                  <span className="truncate text-[15px] font-semibold tracking-tight text-white">
                    {board.board.name}
                  </span>
                  {board.board.visibility === 'private' ? (
                    <LockIcon className="h-3.5 w-3.5 shrink-0 text-amber-300/80" />
                  ) : null}
                </span>
              )}
            </div>
            <p className="mt-0.5 flex items-center gap-1.5 overflow-hidden whitespace-nowrap px-1.5 text-[11px] text-slate-500">
              <span>
                {board.lists.length} list{board.lists.length === 1 ? '' : 's'}
              </span>
              <span className="text-slate-700">·</span>
              <span>
                {cardCount} card{cardCount === 1 ? '' : 's'}
              </span>
              <span className="hidden text-slate-700 sm:inline">·</span>
              {canEdit ? (
                <span className="hidden items-center gap-1 sm:inline-flex">
                  <CheckIcon className="h-3 w-3 text-emerald-400/70" />
                  Autosaved
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-amber-300/80" aria-label="Read-only">
                  <LockIcon className="h-3 w-3" />
                  <span className="hidden sm:inline">Read-only</span>
                </span>
              )}
            </p>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2">
            <span className="hidden sm:block">
              <PresenceStack viewers={viewers} />
            </span>
            <span className="hidden sm:block">
              <ConnectionBadge status={status} />
            </span>
            <button
              type="button"
              onClick={() => setLabelsOpen(true)}
              className="btn-icon"
              title="Board labels"
              aria-label="Board labels"
              hidden={!canEdit}
            >
              <TagIcon className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setCursorsOn((on) => !on)}
              className={`btn-icon hidden sm:inline-flex ${cursorsOn ? 'bg-indigo-500/15 text-indigo-200' : ''}`}
              title={cursorsOn ? 'Hide live cursors' : 'Show live cursors'}
              aria-label={cursorsOn ? 'Hide live cursors' : 'Show live cursors'}
              aria-pressed={cursorsOn}
            >
              <CursorIcon className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setActivityOpen((open) => !open)}
              className={`btn-icon ${activityOpen ? 'bg-indigo-500/15 text-indigo-200' : ''}`}
              title="Toggle activity feed"
              aria-label="Toggle activity feed"
              aria-pressed={activityOpen}
            >
              <ActivityIcon className="h-4 w-4" />
            </button>
            <div className="mx-1 hidden h-6 w-px bg-white/[0.08] sm:block" />
            <div className="hidden items-center gap-2 sm:flex" title={user?.displayName}>
              <Avatar
                name={user?.displayName ?? ''}
                seed={user?.id}
                color={user?.avatarColor}
                size="xs"
              />
              <span className="max-w-[8rem] truncate text-[12px] font-medium text-slate-300">
                {user?.displayName}
              </span>
            </div>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="btn-icon"
              title="Log out"
              aria-label="Log out"
            >
              <LogOutIcon className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      <BoardFilters
        board={board}
        filters={filters}
        onChange={(patch) => setFilters((current) => ({ ...current, ...patch }))}
        onClear={() => setFilters(EMPTY_FILTERS)}
        matching={filtersActive ? (filterQuery.data?.total ?? null) : null}
        pending={filtersActive && filterQuery.isFetching}
      />

      <div className="flex min-h-0 flex-1">
        <main
          ref={mainRef}
          onPointerMove={handleBoardPointerMove}
          onPointerLeave={() => {
            lastCursorSentRef.current = 0;
          }}
          className="relative min-w-0 flex-1 snap-x snap-mandatory scroll-px-3 overflow-x-auto overflow-y-hidden overscroll-x-contain px-3 py-3 sm:scroll-px-5 sm:px-5 sm:py-4"
        >
          <DndContext
            sensors={sensors}
            collisionDetection={closestCorners}
            onDragStart={handleDragStart}
            onDragOver={handleDragOver}
            onDragEnd={handleDragEnd}
            onDragCancel={() => {
              dragBoardRef.current = null;
              setDragBoard(null);
              setActiveDrag(null);
            }}
          >
            <div className="flex h-full items-stretch gap-3 sm:gap-4">
              <SortableContext
                items={view.lists.map((list) => `list:${list.id}`)}
                strategy={horizontalListSortingStrategy}
              >
                {view.lists.map((list, index) => (
                  <Column
                    key={list.id}
                    list={list}
                    index={index}
                    creatorName={memberName}
                    editingByCard={editingByCard}
                    dragDisabled={filtersActive}
                    filtered={filtersActive}
                    readOnly={!canEdit}
                    onOpenCard={setOpenCardId}
                    onCardActions={canEdit ? setCardActionsId : undefined}
                    onCardMoveTo={canEdit ? setMovePickerId : undefined}
                    onCreateCard={handleCreateCard}
                    onRenameList={handleRenameList}
                    onRequestDeleteList={setListToDelete}
                    onRequestBulkMove={(target) => setBulkListId(target.id)}
                  />
                ))}
              </SortableContext>

              {canEdit ? <AddListTile onAdd={handleCreateList} busy={createList.isPending} /> : null}
            </div>

            <DragOverlay dropAnimation={null}>{overlay}</DragOverlay>
          </DndContext>

          {board.lists.length === 0 ? (
            <p className="pointer-events-none -mt-24 text-center text-[12.5px] text-slate-600">
              {canEdit
                ? 'Create your first list to start organizing work.'
                : 'This board has no lists yet.'}
            </p>
          ) : null}

          {cursorsOn ? <LiveCursors cursors={cursors} selfUserId={user?.id} /> : null}
        </main>

        {activityOpen ? (
          <ActivityFeed boardId={board.board.id} onClose={() => setActivityOpen(false)} />
        ) : null}
      </div>

      {openCardId ? (
        <CardDrawer
          boardId={board.board.id}
          cardId={openCardId}
          viewers={viewers}
          onEditingChange={setEditingCard}
          onClose={() => setOpenCardId(null)}
          onDeleted={() => setOpenCardId(null)}
        />
      ) : null}

      <LabelSettings
        open={labelsOpen}
        labels={board.labels}
        onClose={() => setLabelsOpen(false)}
        onCreate={handleCreateLabel}
        onUpdate={handleUpdateLabel}
        onDelete={handleDeleteLabel}
      />

      <ConfirmDialog
        open={!!listToDelete}
        title={listToDelete ? `Delete “${listToDelete.title}”?` : 'Delete list?'}
        description={
          listToDelete
            ? `This will remove the list and its ${listToDelete.cards.length} card${
                listToDelete.cards.length === 1 ? '' : 's'
              }. This cannot be undone.`
            : ''
        }
        confirmLabel="Delete list"
        busy={deleteList.isPending}
        onCancel={() => setListToDelete(null)}
        onConfirm={() => {
          if (listToDelete) deleteList.mutate(listToDelete.id);
        }}
      />

      {actionsCard && actionsList ? (
        <CardActionsSheet
          open
          cardTitle={actionsCard.title}
          listTitle={actionsList.title}
          canMoveUp={actionsIndex > 0}
          canMoveDown={actionsIndex >= 0 && actionsIndex < actionsList.cards.length - 1}
          onMoveTo={() => {
            setCardActionsId(null);
            setMovePickerId(actionsCard.id);
          }}
          onMoveUp={() => moveCardWithinList(actionsCard.id, -1)}
          onMoveDown={() => moveCardWithinList(actionsCard.id, 1)}
          onClose={() => setCardActionsId(null)}
        />
      ) : null}

      {movePickerCard ? (
        <ListPickerDialog
          open
          cardTitle={movePickerCard.title}
          lists={board.lists}
          currentListId={movePickerCard.listId}
          onPick={(listId) => performMoveToList(movePickerCard.id, listId)}
          onClose={() => setMovePickerId(null)}
        />
      ) : null}

      {bulkList ? (
        <BulkMoveDialog
          key={bulkList.id}
          open
          source={bulkList}
          lists={board.lists}
          labels={board.labels}
          members={board.members}
          busy={bulkMove.isPending}
          onConfirm={({ toListId, filter }) =>
            bulkMove.mutate({ listId: bulkList.id, toListId, filter })
          }
          onClose={() => {
            if (!bulkMove.isPending) setBulkListId(null);
          }}
        />
      ) : null}

      <UndoBar
        message={undo?.message ?? null}
        busy={undoMoves.isPending}
        onUndo={() => {
          if (undo) undoMoves.mutate(undo.ids);
        }}
        onDismiss={() => setUndo(null)}
      />
    </div>
  );
}
