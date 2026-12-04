import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { BoardDetail, Card, CardDetail } from '@pulseboard/shared';
import { api, ApiError } from '../lib/api';
import { useToast } from '../context/ToastContext';
import { appendComment, patchCard, patchCardDetail, removeCard } from '../lib/boardCache';
import { relativeTime, shortDate } from '../lib/format';
import { Avatar } from './Avatar';
import { ConfirmDialog } from './Modal';
import { AlertIcon, ClockIcon, MessageIcon, SendIcon, TrashIcon, XIcon } from './icons';

interface CardDrawerProps {
  boardId: string;
  cardId: string;
  onClose: () => void;
  onDeleted: () => void;
}

function isCard(value: unknown): value is Card {
  return typeof value === 'object' && value !== null && 'id' in value && 'version' in value;
}

export function CardDrawer({ boardId, cardId, onClose, onDeleted }: CardDrawerProps) {
  const qc = useQueryClient();
  const { push } = useToast();

  const detailKey = ['card', cardId] as const;
  const boardKey = ['board', boardId] as const;

  const detailQuery = useQuery({
    queryKey: detailKey,
    queryFn: () => api.getCard(cardId),
    retry: false,
  });
  const detail = detailQuery.data;

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [baseline, setBaseline] = useState<{ title: string; description: string } | null>(null);
  const [loadedCardId, setLoadedCardId] = useState<string | null>(null);
  const [comment, setComment] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);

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
                  if (event.key === 'Enter') submit();
                }}
                maxLength={200}
                aria-label="Card title"
                className="w-full rounded-xl border border-transparent bg-transparent px-2 py-1 text-xl font-semibold tracking-tight text-white outline-none transition placeholder:text-slate-600 hover:border-white/[0.06] focus:border-indigo-400/40 focus:bg-ink-950/40"
                placeholder="Card title"
              />

              <label className="mt-4 block">
                <span className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-slate-500">
                  Description
                </span>
                <textarea
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) submit();
                  }}
                  rows={5}
                  maxLength={10_000}
                  placeholder="Add more context, acceptance criteria, links…"
                  className="field mt-1.5 min-h-[7.5rem] resize-y text-[13px] leading-relaxed"
                />
              </label>

              {dirty || save.isPending ? (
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
                      No comments yet — start the thread.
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
                          <p className="mt-1 whitespace-pre-wrap break-words text-[12.5px] leading-relaxed text-slate-400">
                            {item.body}
                          </p>
                        </div>
                      </li>
                    ))
                  )}
                </ul>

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
                    placeholder="Write a comment — Enter to send"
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
              </section>
            </div>

            <footer className="flex items-center justify-between gap-3 border-t border-white/[0.06] px-5 py-3">
              <p className="text-[10.5px] text-slate-600">⌘/Ctrl + Enter saves</p>
              <button
                type="button"
                className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12px] font-medium text-rose-300/80 transition hover:bg-rose-400/10 hover:text-rose-200"
                onClick={() => setConfirmDelete(true)}
              >
                <TrashIcon className="h-3.5 w-3.5" />
                Delete card
              </button>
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
