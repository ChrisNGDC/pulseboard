import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { BoardDetail, Card, CardDetail, Viewer } from '@pulseboard/shared';
import { PALETTE } from '@pulseboard/shared';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import {
  appendComment,
  moveChecklistItemOptimistic,
  patchCard,
  patchCardDetail,
  removeCard,
  removeChecklistItemOptimistic,
  updateCardInBoard,
  updateChecklistOptimistic,
} from '../lib/boardCache';
import { relativeTime, shortDate } from '../lib/format';
import { Avatar } from './Avatar';
import { Checklist } from './Checklist';
import { Markdown } from './Markdown';
import { ConfirmDialog } from './Modal';
import { DueBadge } from './CardMeta';
import {
  AlertIcon,
  CalendarIcon,
  CheckIcon,
  ClockIcon,
  MessageIcon,
  PaletteIcon,
  SendIcon,
  TagIcon,
  TrashIcon,
  UsersIcon,
  XIcon,
} from './icons';

interface CardDrawerProps {
  boardId: string;
  cardId: string;
  viewers?: Viewer[];
  onEditingChange?: (cardId: string | null) => void;
  onClose: () => void;
  onDeleted: () => void;
}

function isCard(value: unknown): value is Card {
  return typeof value === 'object' && value !== null && 'id' in value && 'version' in value;
}

export function CardDrawer({
  boardId,
  cardId,
  viewers = [],
  onEditingChange,
  onClose,
  onDeleted,
}: CardDrawerProps) {
  const qc = useQueryClient();
  const { push } = useToast();
  const { user } = useAuth();

  const detailKey = ['card', cardId] as const;
  const boardKey = ['board', boardId] as const;

  const boardQuery = useQuery({
    queryKey: boardKey,
    queryFn: () => api.getBoard(boardId),
    staleTime: 30_000,
  });
  const board = boardQuery.data;
  const canEdit = board?.canEdit !== false;
  const canComment = board?.canComment !== false;

  const detailQuery = useQuery({
    queryKey: detailKey,
    queryFn: () => api.getCard(cardId),
    retry: false,
  });
  const detail = detailQuery.data;

  // Loaded only while the drawer is open, so board reads stay cheap.
  const movesQuery = useQuery({
    queryKey: ['card-moves', cardId],
    queryFn: () => api.getCardMoves(cardId),
    staleTime: 10_000,
  });
  const moves = movesQuery.data ?? [];

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [baseline, setBaseline] = useState<{ title: string; description: string } | null>(null);
  const [loadedCardId, setLoadedCardId] = useState<string | null>(null);
  const [comment, setComment] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [descriptionMode, setDescriptionMode] = useState<'edit' | 'preview'>('edit');

  useEffect(() => {
    if (detail && loadedCardId !== detail.card.id) {
      setTitle(detail.card.title);
      setDescription(detail.card.description);
      setBaseline({ title: detail.card.title, description: detail.card.description });
      setComment('');
      setLoadedCardId(detail.card.id);
    }
  }, [detail, loadedCardId]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    if (!onEditingChange) return;
    onEditingChange(cardId);
    return () => onEditingChange(null);
  }, [cardId, onEditingChange]);

  const applyServerCard = (card: Card) => {
    qc.setQueryData<CardDetail>(detailKey, (current) =>
      current ? { ...current, card } : current,
    );
    qc.setQueryData<BoardDetail>(boardKey, (current) =>
      current
        ? {
            ...current,
            lists: current.lists.map((list) => ({
              ...list,
              cards: list.cards.map((c) => (c.id === card.id ? card : c)),
            })),
          }
        : current,
    );
  };

  const save = useMutation({
    mutationFn: (patch: { title?: string; description?: string }) => {
      if (!detail) throw new Error('Card is still loading');
      return api.updateCard(cardId, { ...patch, baseVersion: detail.card.version });
    },
    onMutate: async (patch) => {
      await qc.cancelQueries({ queryKey: detailKey });
      const previousDetail = qc.getQueryData<CardDetail>(detailKey);
      const previousBoard = qc.getQueryData<BoardDetail>(boardKey);
      if (previousDetail) qc.setQueryData<CardDetail>(detailKey, patchCardDetail(previousDetail, patch));
      if (previousBoard) qc.setQueryData<BoardDetail>(boardKey, patchCard(previousBoard, cardId, patch));
      return { previousDetail, previousBoard };
    },
    onError: (error, _patch, context) => {
      if (context?.previousDetail) qc.setQueryData(detailKey, context.previousDetail);
      if (context?.previousBoard) qc.setQueryData(boardKey, context.previousBoard);

      const current = error instanceof ApiError ? error.payload?.current : undefined;
      if (error instanceof ApiError && error.status === 409 && isCard(current)) {
        applyServerCard(current);
        setTitle(current.title);
        setDescription(current.description);
        setBaseline({ title: current.title, description: current.description });
        push('info', 'This card changed elsewhere — reloaded the latest version.');
        return;
      }
      push('error', error instanceof Error ? error.message : 'Could not save the card');
    },
    onSuccess: (card) => {
      applyServerCard(card);
      setTitle(card.title);
      setDescription(card.description);
      setBaseline({ title: card.title, description: card.description });
      push('success', 'Card saved');
    },
  });

  const rollback = (context?: { previousDetail?: CardDetail; previousBoard?: BoardDetail }) => {
    if (context?.previousDetail) qc.setQueryData(detailKey, context.previousDetail);
    if (context?.previousBoard) qc.setQueryData(boardKey, context.previousBoard);
  };

  const patchLocally = (updater: (card: Card) => Card) => {
    const previousDetail = qc.getQueryData<CardDetail>(detailKey);
    const previousBoard = qc.getQueryData<BoardDetail>(boardKey);
    if (previousDetail) {
      qc.setQueryData<CardDetail>(detailKey, {
        ...previousDetail,
        card: { ...updater(previousDetail.card), version: previousDetail.card.version + 1 },
      });
    }
    if (previousBoard) {
      qc.setQueryData<BoardDetail>(boardKey, updateCardInBoard(previousBoard, cardId, updater));
    }
    return { previousDetail, previousBoard };
  };

  const updateMeta = useMutation({
    mutationFn: (patch: { color?: string | null; dueDate?: string | null }) => {
      if (!detail) throw new Error('Card is still loading');
      return api.updateCard(cardId, { ...patch, baseVersion: detail.card.version });
    },
    onMutate: async (patch) => {
      await qc.cancelQueries({ queryKey: detailKey });
      return patchLocally((card) => ({ ...card, ...patch }));
    },
    onError: (error, _patch, context) => {
      rollback(context);
      if (error instanceof ApiError && error.status === 409 && isCard(error.payload?.current)) {
        applyServerCard(error.payload.current);
        push('info', 'This card changed elsewhere — reloaded the latest version.');
        return;
      }
      push('error', error instanceof Error ? error.message : 'Could not update the card');
    },
    onSuccess: (card) => applyServerCard(card),
  });

  const toggleAssignee = useMutation({
    mutationFn: (input: { userId: string; assign: boolean }) =>
      input.assign ? api.assignCard(cardId, input.userId) : api.unassignCard(cardId, input.userId),
    onMutate: async (input) => {
      await qc.cancelQueries({ queryKey: detailKey });
      return patchLocally((card) => {
        if (input.assign) {
          if (card.assignees.some((assignee) => assignee.id === input.userId)) return card;
          const member = board?.members.find((item) => item.id === input.userId);
          if (!member) return card;
          return {
            ...card,
            assignees: [...card.assignees, { id: member.id, displayName: member.displayName }],
          };
        }
        return {
          ...card,
          assignees: card.assignees.filter((assignee) => assignee.id !== input.userId),
        };
      });
    },
    onError: (error, _input, context) => {
      rollback(context);
      push('error', error instanceof Error ? error.message : 'Could not update assignees');
    },
    onSuccess: (card) => applyServerCard(card),
  });

  const setLabels = useMutation({
    mutationFn: (labelIds: string[]) => api.setCardLabels(cardId, labelIds),
    onMutate: async (labelIds) => {
      await qc.cancelQueries({ queryKey: detailKey });
      return patchLocally((card) => ({
        ...card,
        labels: (board?.labels ?? []).filter((label) => labelIds.includes(label.id)),
      }));
    },
    onError: (error, _labelIds, context) => {
      rollback(context);
      push('error', error instanceof Error ? error.message : 'Could not update labels');
    },
    onSuccess: (card) => applyServerCard(card),
  });

  const metaBusy = updateMeta.isPending || toggleAssignee.isPending || setLabels.isPending;

  const toggleLabel = (labelId: string) => {
    if (!detail) return;
    const current = detail.card.labels.map((label) => label.id);
    const next = current.includes(labelId)
      ? current.filter((id) => id !== labelId)
      : [...current, labelId];
    setLabels.mutate(next);
  };

  /**
   * Checklist edits don't bump `version` optimistically — the server does that
   * once per request, so a quick echo still supersedes the local snapshot.
   */
  const patchChecklistLocally = (updater: (card: Card) => Card) => {
    const previousDetail = qc.getQueryData<CardDetail>(detailKey);
    const previousBoard = qc.getQueryData<BoardDetail>(boardKey);
    if (previousDetail) {
      qc.setQueryData<CardDetail>(detailKey, {
        ...previousDetail,
        card: updater(previousDetail.card),
      });
    }
    if (previousBoard) {
      qc.setQueryData<BoardDetail>(boardKey, {
        ...previousBoard,
        lists: previousBoard.lists.map((list) => ({
          ...list,
          cards: list.cards.map((card) => (card.id === cardId ? updater(card) : card)),
        })),
      });
    }
    return { previousDetail, previousBoard };
  };

  const addChecklistItem = useMutation({
    mutationFn: (title: string) => api.addChecklistItem(cardId, { title }),
    onMutate: async (title) => {
      await qc.cancelQueries({ queryKey: detailKey });
      const now = new Date().toISOString();
      return patchChecklistLocally((card) => ({
        ...card,
        checklist: [
          ...card.checklist,
          {
            id: `tmp_${Date.now()}`,
            cardId,
            title,
            done: false,
            rank: 'zzzzzz',
            createdAt: now,
            updatedAt: now,
          },
        ],
      }));
    },
    onError: (error, _title, context) => {
      rollback(context);
      push('error', error instanceof Error ? error.message : 'Could not add the checklist item');
    },
    onSuccess: (card) => applyServerCard(card),
  });

  const updateChecklistItem = useMutation({
    mutationFn: (input: { itemId: string; patch: { title?: string; done?: boolean } }) =>
      api.updateChecklistItem(cardId, input.itemId, input.patch),
    onMutate: async (input) => {
      await qc.cancelQueries({ queryKey: detailKey });
      return patchChecklistLocally((card) =>
        updateChecklistOptimistic(card, input.itemId, input.patch),
      );
    },
    onError: (error, _input, context) => {
      rollback(context);
      push('error', error instanceof Error ? error.message : 'Could not update the checklist item');
    },
    onSuccess: (card) => applyServerCard(card),
  });

  const deleteChecklistItem = useMutation({
    mutationFn: (itemId: string) => api.deleteChecklistItem(cardId, itemId),
    onMutate: async (itemId) => {
      await qc.cancelQueries({ queryKey: detailKey });
      return patchChecklistLocally((card) => removeChecklistItemOptimistic(card, itemId));
    },
    onError: (error, _itemId, context) => {
      rollback(context);
      push('error', error instanceof Error ? error.message : 'Could not delete the checklist item');
    },
    onSuccess: (card) => applyServerCard(card),
  });

  const moveChecklistItem = useMutation({
    mutationFn: (input: { itemId: string; prevItemId: string | null; nextItemId: string | null }) =>
      api.moveChecklistItem(cardId, input.itemId, {
        prevItemId: input.prevItemId,
        nextItemId: input.nextItemId,
      }),
    onMutate: async (input) => {
      await qc.cancelQueries({ queryKey: detailKey });
      return patchChecklistLocally((card) =>
        moveChecklistItemOptimistic(card, input.itemId, input.prevItemId, input.nextItemId),
      );
    },
    onError: (error, _input, context) => {
      rollback(context);
      push('error', error instanceof Error ? error.message : 'Could not reorder the checklist');
    },
    onSuccess: (card) => applyServerCard(card),
  });

  const handleAddChecklistItem = async (title: string) => {
    try {
      await addChecklistItem.mutateAsync(title);
    } catch {
      // toast handled in the mutation
    }
  };

  const addComment = useMutation({
    mutationFn: (body: string) => api.createComment(cardId, { body }),
    onSuccess: (created) => {
      qc.setQueryData<CardDetail>(detailKey, (current) =>
        current ? appendComment(current, created) : current,
      );
      setComment('');
    },
    onError: (error) => push('error', error instanceof Error ? error.message : 'Could not post comment'),
  });

  const remove = useMutation({
    mutationFn: () => api.deleteCard(cardId),
    onMutate: async () => {
      await qc.cancelQueries({ queryKey: boardKey });
      const previousBoard = qc.getQueryData<BoardDetail>(boardKey);
      if (previousBoard) qc.setQueryData<BoardDetail>(boardKey, removeCard(previousBoard, cardId));
      return { previousBoard };
    },
    onError: (error, _vars, context) => {
      if (context?.previousBoard) qc.setQueryData(boardKey, context.previousBoard);
      push('error', error instanceof Error ? error.message : 'Could not delete the card');
    },
    onSuccess: () => {
      qc.removeQueries({ queryKey: detailKey });
      push('success', 'Card deleted');
      onDeleted();
    },
  });

  const dirty =
    !!baseline && (title.trim() !== baseline.title || description !== baseline.description);

  const submit = () => {
    if (!detail) return;
    const trimmed = title.trim();
    if (!trimmed) {
      push('error', 'A card needs a title');
      return;
    }
    const patch: { title?: string; description?: string } = {};
    if (trimmed !== detail.card.title) patch.title = trimmed;
    if (description !== detail.card.description) patch.description = description;
    if (Object.keys(patch).length === 0) return;
    save.mutate(patch);
  };

  const discard = () => {
    if (!detail) return;
    setTitle(detail.card.title);
    setDescription(detail.card.description);
    setBaseline({ title: detail.card.title, description: detail.card.description });
  };

  const comments = detail?.comments ?? [];
  const editors = viewers.filter(
    (viewer) => viewer.editingCardId === cardId && viewer.userId !== user?.id,
  );

  return (
    <div className="fixed inset-0 z-40">
      <button
        type="button"
        aria-label="Close card"
        className="absolute inset-0 cursor-default bg-ink-950/60 backdrop-blur-sm"
        onClick={onClose}
      />

      <aside className="animate-drawer-in absolute inset-y-0 right-0 flex w-full max-w-[34rem] flex-col border-l border-white/[0.08] bg-ink-900/95 shadow-2xl">
        {detailQuery.isPending ? (
          <div className="flex-1 p-6">
            <div className="h-6 w-2/3 animate-pulse rounded-lg bg-white/[0.06]" />
            <div className="mt-4 h-20 animate-pulse rounded-xl bg-white/[0.04]" />
            <div className="mt-6 h-24 animate-pulse rounded-xl bg-white/[0.04]" />
          </div>
        ) : detailQuery.isError || !detail ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 px-8 text-center">
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl border border-rose-400/20 bg-rose-400/10">
              <AlertIcon className="h-6 w-6 text-rose-300" />
            </span>
            <p className="text-sm font-medium text-slate-200">This card is unavailable</p>
            <p className="text-[12.5px] leading-relaxed text-slate-500">
              It may have been deleted by someone else.
            </p>
            <button type="button" className="btn-ghost mt-2" onClick={onClose}>
              Close
            </button>
          </div>
        ) : (
          <>
            <header className="flex items-start justify-between gap-3 border-b border-white/[0.06] px-5 py-4">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-slate-500">
                  <span>Card</span>
                  <span className="text-slate-700">/</span>
                  <span className="truncate text-slate-400">{detail.list.title}</span>
                  <span
                    className="chip mono normal-case tracking-normal"
                    title="Server version — every save must match it, stale edits are rejected"
                  >
                    v{detail.card.version}
                  </span>
                </div>
                <div className="mt-2 flex items-center gap-2 text-[11px] text-slate-500">
                  <ClockIcon className="h-3.5 w-3.5" />
                  Created {shortDate(detail.card.createdAt)}
                </div>
              </div>
              <button type="button" className="btn-icon shrink-0" onClick={onClose} aria-label="Close">
                <XIcon className="h-4 w-4" />
              </button>
            </header>

            <div className="flex-1 overflow-y-auto px-5 py-4">
              <input
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && canEdit) submit();
                }}
                readOnly={!canEdit}
                maxLength={200}
                aria-label="Card title"
                className="w-full rounded-xl border border-transparent bg-transparent px-2 py-1 text-xl font-semibold tracking-tight text-white outline-none transition placeholder:text-slate-600 hover:border-white/[0.06] focus:border-indigo-400/40 focus:bg-ink-950/40"
                placeholder="Card title"
              />

              {editors.length > 0 ? (
                <div className="mt-3 flex items-center gap-2 rounded-xl border border-amber-400/20 bg-amber-400/[0.06] px-3 py-2 text-[11.5px] text-amber-200">
                  <span className="relative flex h-2 w-2 shrink-0">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber-300/60" />
                    <span className="relative inline-flex h-2 w-2 rounded-full bg-amber-300" />
                  </span>
                  <span>
                    <span className="font-semibold">
                      {editors.map((viewer) => viewer.displayName).join(', ')}
                    </span>{' '}
                    {editors.length === 1 ? 'is' : 'are'} editing this card
                  </span>
                </div>
              ) : null}

              <div className="mt-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-slate-500">
                    Description
                  </span>
                  <div className="flex items-center rounded-lg border border-white/[0.08] p-0.5">
                    {(['edit', 'preview'] as const)
                      .filter((mode) => mode === 'preview' || canEdit)
                      .map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => setDescriptionMode(mode)}
                        aria-pressed={descriptionMode === mode}
                        className={`rounded-md px-2 py-0.5 text-[10.5px] font-medium capitalize transition ${
                          descriptionMode === mode
                            ? 'bg-white/[0.09] text-slate-200'
                            : 'text-slate-500 hover:text-slate-300'
                        }`}
                      >
                        {mode}
                      </button>
                    ))}
                  </div>
                </div>
                {descriptionMode === 'preview' || !canEdit ? (
                  <div className="mt-1.5 min-h-[7.5rem] rounded-xl border border-white/[0.08] bg-ink-950/40 px-3 py-2.5">
                    <Markdown source={description} empty="Nothing here yet." />
                  </div>
                ) : (
                  <textarea
                    value={description}
                    onChange={(event) => setDescription(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && canEdit) submit();
                    }}
                    readOnly={!canEdit}
                    rows={5}
                    maxLength={10_000}
                    placeholder="Add more context, acceptance criteria, links… Markdown supported."
                    aria-label="Description"
                    className="field mt-1.5 min-h-[7.5rem] resize-y text-[13px] leading-relaxed"
                  />
                )}
                <p className="mt-1 text-[10.5px] text-slate-600">
                  Markdown: **bold**, *italic*, `code`, lists, quotes and links.
                </p>
              </div>

              {canEdit && (dirty || save.isPending) ? (
                <div className="mt-2 flex items-center justify-between gap-3 rounded-xl border border-indigo-400/20 bg-indigo-400/[0.06] px-3 py-2">
                  <p className="text-[11px] text-indigo-200/80">Unsaved changes</p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      className="btn-ghost px-3 py-1.5 text-[12px]"
                      onClick={discard}
                      disabled={save.isPending}
                    >
                      Discard
                    </button>
                    <button
                      type="button"
                      className="btn-primary px-3 py-1.5 text-[12px]"
                      onClick={submit}
                      disabled={save.isPending}
                    >
                      {save.isPending ? 'Saving…' : 'Save changes'}
                    </button>
                  </div>
                </div>
              ) : null}

              <section className="mt-7 space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-[12.5px] font-semibold text-slate-200">Details</h3>
                  {metaBusy ? (
                    <span className="text-[10.5px] text-slate-500">Syncing…</span>
                  ) : null}
                </div>

                <div>
                  <p className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-slate-500">
                    <UsersIcon className="h-3.5 w-3.5" />
                    Assignees
                  </p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {(board?.members ?? []).map((member) => {
                      const selected = detail.card.assignees.some(
                        (assignee) => assignee.id === member.id,
                      );
                      return (
                        <button
                          key={member.id}
                          type="button"
                          aria-pressed={selected}
                          disabled={metaBusy || !canEdit}
                          onClick={() => toggleAssignee.mutate({ userId: member.id, assign: !selected })}
                          className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-1 text-[11.5px] font-medium transition ${
                            selected
                              ? 'border-indigo-400/40 bg-indigo-500/15 text-indigo-100'
                              : 'border-white/10 bg-white/[0.03] text-slate-400 hover:border-white/20 hover:text-slate-200'
                          }`}
                        >
                          <Avatar name={member.displayName} seed={member.id} size="xs" className="h-5 w-5 text-[8px]" />
                          {member.displayName}
                          {selected ? <CheckIcon className="h-3 w-3" /> : null}
                        </button>
                      );
                    })}
                    {(board?.members ?? []).length === 0 ? (
                      <p className="text-[11.5px] text-slate-600">No board members to assign.</p>
                    ) : null}
                  </div>
                </div>

                <div>
                  <p className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-slate-500">
                    <TagIcon className="h-3.5 w-3.5" />
                    Labels
                  </p>
                  {(board?.labels ?? []).length > 0 ? (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {(board?.labels ?? []).map((label) => {
                        const selected = detail.card.labels.some((item) => item.id === label.id);
                        return (
                          <button
                            key={label.id}
                            type="button"
                            aria-pressed={selected}
                            disabled={metaBusy || !canEdit}
                            onClick={() => toggleLabel(label.id)}
                            className="inline-flex items-center gap-1.5 rounded-full border px-2 py-1 text-[11.5px] font-medium transition"
                            style={{
                              backgroundColor: selected ? `${label.color}2b` : 'rgba(255,255,255,0.03)',
                              borderColor: selected ? `${label.color}80` : 'rgba(255,255,255,0.1)',
                              color: selected ? label.color : undefined,
                            }}
                          >
                            <span
                              className="h-2 w-2 rounded-full"
                              style={{ backgroundColor: label.color }}
                            />
                            <span className={selected ? '' : 'text-slate-400'}>{label.name}</span>
                            {selected ? <CheckIcon className="h-3 w-3" /> : null}
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="mt-1.5 text-[11.5px] leading-relaxed text-slate-600">
                      No labels yet — create them with the tag button in the board header.
                    </p>
                  )}
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <p className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-slate-500">
                      <PaletteIcon className="h-3.5 w-3.5" />
                      Accent
                    </p>
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        aria-label="No accent color"
                        aria-pressed={!detail.card.color}
                        disabled={metaBusy || !canEdit}
                        onClick={() => updateMeta.mutate({ color: null })}
                        className={`flex h-5 w-5 items-center justify-center rounded-full border border-dashed text-slate-500 transition hover:text-slate-200 ${
                          !detail.card.color ? 'border-slate-300/60 text-slate-200' : 'border-white/20'
                        }`}
                      >
                        <XIcon className="h-3 w-3" />
                      </button>
                      {PALETTE.map((color) => (
                        <button
                          key={color.id}
                          type="button"
                          title={color.name}
                          aria-label={`Set accent ${color.name}`}
                          aria-pressed={detail.card.color === color.hex}
                          disabled={metaBusy || !canEdit}
                          onClick={() => updateMeta.mutate({ color: color.hex })}
                          className={`h-5 w-5 rounded-full transition ${
                            detail.card.color === color.hex
                              ? 'ring-2 ring-white/80 ring-offset-2 ring-offset-ink-900'
                              : 'opacity-80 hover:opacity-100'
                          }`}
                          style={{ backgroundColor: color.hex }}
                        />
                      ))}
                    </div>
                  </div>

                  <div>
                    <p className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-slate-500">
                      <CalendarIcon className="h-3.5 w-3.5" />
                      Due date
                    </p>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <input
                        type="date"
                        value={detail.card.dueDate ?? ''}
                        onChange={(event) =>
                          updateMeta.mutate({ dueDate: event.target.value || null })
                        }
                        disabled={metaBusy || !canEdit}
                        aria-label="Due date"
                        className="field w-auto px-2 py-1.5 text-[12px] [color-scheme:dark]"
                      />
                      {detail.card.dueDate ? (
                        <button
                          type="button"
                          onClick={() => updateMeta.mutate({ dueDate: null })}
                          disabled={metaBusy || !canEdit}
                          className="rounded-md p-1 text-slate-500 transition hover:bg-white/5 hover:text-slate-200"
                          aria-label="Clear due date"
                        >
                          <XIcon className="h-3.5 w-3.5" />
                        </button>
                      ) : null}
                      <DueBadge dueDate={detail.card.dueDate} />
                    </div>
                  </div>
                </div>
              </section>

              <section className="mt-7">
                <div className="flex items-center gap-2">
                  <ClockIcon className="h-4 w-4 text-slate-500" />
                  <h3 className="text-[12.5px] font-semibold text-slate-200">History</h3>
                </div>
                {movesQuery.isPending ? (
                  <div className="mt-3 space-y-2">
                    {[0, 1].map((i) => (
                      <div key={i} className="h-8 animate-pulse rounded-lg bg-white/[0.03]" />
                    ))}
                  </div>
                ) : movesQuery.isError ? (
                  <p className="mt-2 text-[11.5px] text-slate-500">History could not be loaded.</p>
                ) : moves.length === 0 ? (
                  <p className="mt-2 text-[11.5px] text-slate-500">No history yet.</p>
                ) : (
                  <ol className="mt-3 space-y-2.5">
                    {moves.map((move) => (
                      <li key={move.id} className="flex gap-2.5">
                        <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-indigo-400/60" />
                        <div className="min-w-0 flex-1">
                          <p className="text-[12px] leading-relaxed text-slate-400">
                            {move.fromListId ? (
                              <>
                                moved to{' '}
                                <span className="font-medium text-slate-200">
                                  {move.toListTitle}
                                </span>
                                {move.fromListTitle ? (
                                  <span className="text-slate-500"> from {move.fromListTitle}</span>
                                ) : null}
                              </>
                            ) : (
                              <>
                                created in{' '}
                                <span className="font-medium text-slate-200">
                                  {move.toListTitle}
                                </span>
                              </>
                            )}
                          </p>
                          <p
                            className="text-[10.5px] text-slate-600"
                            title={new Date(move.movedAt).toLocaleString()}
                          >
                            {move.movedByName} · {relativeTime(move.movedAt)}
                          </p>
                        </div>
                      </li>
                    ))}
                  </ol>
                )}
              </section>

              <section className="mt-7">
                <Checklist
                  items={detail.card.checklist}
                  readOnly={!canEdit}
                  onAdd={handleAddChecklistItem}
                  onToggle={(itemId, done) => updateChecklistItem.mutate({ itemId, patch: { done } })}
                  onRename={(itemId, title) => updateChecklistItem.mutate({ itemId, patch: { title } })}
                  onDelete={(itemId) => deleteChecklistItem.mutate(itemId)}
                  onMove={(itemId, prevItemId, nextItemId) =>
                    moveChecklistItem.mutate({ itemId, prevItemId, nextItemId })
                  }
                />
              </section>

              <section className="mt-7">
                <div className="flex items-center gap-2">
                  <MessageIcon className="h-4 w-4 text-slate-500" />
                  <h3 className="text-[12.5px] font-semibold text-slate-200">
                    Comments
                    <span className="ml-1.5 text-slate-500">{comments.length}</span>
                  </h3>
                </div>

                <ul className="mt-3 space-y-3">
                  {comments.length === 0 ? (
                    <li className="rounded-xl border border-dashed border-white/[0.08] px-3 py-4 text-center text-[12px] text-slate-500">
                      {canComment ? 'No comments yet — start the thread.' : 'No comments yet.'}
                    </li>
                  ) : (
                    comments.map((item) => (
                      <li key={item.id} className="flex gap-2.5">
                        <Avatar name={item.authorName} seed={item.authorId} size="sm" />
                        <div className="min-w-0 flex-1 rounded-xl rounded-tl-sm border border-white/[0.06] bg-white/[0.03] px-3 py-2">
                          <div className="flex items-baseline justify-between gap-2">
                            <span className="text-[12px] font-medium text-slate-200">
                              {item.authorName}
                            </span>
                            <span className="shrink-0 text-[10.5px] text-slate-600">
                              {relativeTime(item.createdAt)}
                            </span>
                          </div>
                          <Markdown source={item.body} className="mt-1 !text-[12.5px] text-slate-400" />
                        </div>
                      </li>
                    ))
                  )}
                </ul>

                {canComment ? (
                  <form
                    className="mt-3 flex items-end gap-2"
                    onSubmit={(event) => {
                      event.preventDefault();
                      const body = comment.trim();
                      if (!body || addComment.isPending) return;
                      addComment.mutate(body);
                    }}
                  >
                    <textarea
                      value={comment}
                      onChange={(event) => setComment(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' && !event.shiftKey) {
                          event.preventDefault();
                          (event.currentTarget.form as HTMLFormElement | null)?.requestSubmit();
                        }
                      }}
                      rows={2}
                      maxLength={4000}
                      placeholder="Write a comment — Markdown supported, Enter to send"
                      className="field min-h-[2.75rem] flex-1 resize-none text-[12.5px]"
                    />
                    <button
                      type="submit"
                      className="btn-primary h-10 w-10 shrink-0 !px-0"
                      disabled={!comment.trim() || addComment.isPending}
                      aria-label="Send comment"
                    >
                      <SendIcon className="h-4 w-4" />
                    </button>
                  </form>
                ) : (
                  <p className="mt-3 rounded-lg border border-white/[0.06] bg-white/[0.02] px-3 py-2 text-[11.5px] text-slate-500">
                    You can read comments, but your role cannot post new ones.
                  </p>
                )}
              </section>
            </div>

            <footer className="flex items-center justify-between gap-3 border-t border-white/[0.06] px-5 py-3">
              <p className="text-[10.5px] text-slate-600">
                {canEdit ? '⌘/Ctrl + Enter saves' : canComment ? 'Comments only' : 'Read-only card'}
              </p>
              {canEdit ? (
                <button
                  type="button"
                  className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12px] font-medium text-rose-300/80 transition hover:bg-rose-400/10 hover:text-rose-200"
                  onClick={() => setConfirmDelete(true)}
                >
                  <TrashIcon className="h-3.5 w-3.5" />
                  Delete card
                </button>
              ) : null}
            </footer>

            <ConfirmDialog
              open={confirmDelete}
              title="Delete this card?"
              description={`“${detail.card.title}” and its ${comments.length} comment${comments.length === 1 ? '' : 's'} will be permanently removed.`}
              confirmLabel="Delete card"
              busy={remove.isPending}
              onCancel={() => setConfirmDelete(false)}
              onConfirm={() => remove.mutate()}
            />
          </>
        )}
      </aside>
    </div>
  );
}
