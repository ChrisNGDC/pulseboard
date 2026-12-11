import type { BoardDetail, Card, CardDetail, Comment, Label } from '@pulseboard/shared';

const byRank = (a: { rank: string }, b: { rank: string }): number =>
  a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : 0;

export interface CardMoveFilter {
  labelId?: string;
  assigneeId?: string;
}

/** Matches the server-side filter used by the bulk move endpoint. */
export function cardMatchesFilter(card: Card, filter?: CardMoveFilter | null): boolean {
  if (!filter) return true;
  if (filter.labelId && !card.labels.some((label) => label.id === filter.labelId)) return false;
  if (filter.assigneeId && !card.assignees.some((user) => user.id === filter.assigneeId)) {
    return false;
  }
  return true;
}

export function findCard(board: BoardDetail, cardId: string): Card | undefined {
  for (const list of board.lists) {
    const card = list.cards.find((c) => c.id === cardId);
    if (card) return card;
  }
  return undefined;
}

export function upsertCard(board: BoardDetail, card: Card): BoardDetail {
  const existing = findCard(board, card.id);
  if (existing && existing.version > card.version) return board;

  const lists = board.lists.map((list) => ({
    ...list,
    cards: list.cards.filter((c) => c.id !== card.id),
  }));
  const target = lists.find((list) => list.id === card.listId);
  if (!target) return board;

  target.cards = [...target.cards, card].sort(byRank);
  return { ...board, lists };
}

export function removeCard(board: BoardDetail, cardId: string): BoardDetail {
  return {
    ...board,
    lists: board.lists.map((list) => ({
      ...list,
      cards: list.cards.filter((card) => card.id !== cardId),
    })),
  };
}

export function patchCard(
  board: BoardDetail,
  cardId: string,
  patch: Partial<Pick<Card, 'title' | 'description' | 'color' | 'dueDate'>>,
): BoardDetail {
  return {
    ...board,
    lists: board.lists.map((list) => ({
      ...list,
      cards: list.cards.map((card) =>
        card.id === cardId ? { ...card, ...patch, version: card.version + 1 } : card,
      ),
    })),
  };
}

/** Apply a local mutation to a single card, bumping its optimistic version. */
export function updateCardInBoard(
  board: BoardDetail,
  cardId: string,
  updater: (card: Card) => Card,
): BoardDetail {
  return {
    ...board,
    lists: board.lists.map((list) => ({
      ...list,
      cards: list.cards.map((card) =>
        card.id === cardId ? { ...updater(card), version: card.version + 1 } : card,
      ),
    })),
  };
}

export function upsertLabel(board: BoardDetail, label: Label): BoardDetail {
  const exists = board.labels.some((item) => item.id === label.id);
  return {
    ...board,
    labels: exists
      ? board.labels.map((item) => (item.id === label.id ? label : item))
      : [...board.labels, label],
    lists: board.lists.map((list) => ({
      ...list,
      cards: list.cards.map((card) =>
        exists && card.labels.some((item) => item.id === label.id)
          ? { ...card, labels: card.labels.map((item) => (item.id === label.id ? label : item)) }
          : card,
      ),
    })),
  };
}

export function removeLabel(board: BoardDetail, labelId: string): BoardDetail {
  return {
    ...board,
    labels: board.labels.filter((label) => label.id !== labelId),
    lists: board.lists.map((list) => ({
      ...list,
      cards: list.cards.map((card) =>
        card.labels.some((label) => label.id === labelId)
          ? { ...card, labels: card.labels.filter((label) => label.id !== labelId) }
          : card,
      ),
    })),
  };
}

export function moveCardOptimistic(
  board: BoardDetail,
  cardId: string,
  toListId: string,
  prevCardId: string | null,
  nextCardId: string | null,
): BoardDetail {
  const card = findCard(board, cardId);
  if (!card) return board;

  const lists = board.lists.map((list) => ({
    ...list,
    cards: list.cards.filter((c) => c.id !== cardId),
  }));
  const target = lists.find((list) => list.id === toListId);
  if (!target) return board;

  let index = target.cards.length;
  if (prevCardId) {
    const i = target.cards.findIndex((c) => c.id === prevCardId);
    if (i >= 0) index = i + 1;
  } else if (nextCardId) {
    const i = target.cards.findIndex((c) => c.id === nextCardId);
    if (i >= 0) index = i;
  }

  const moved: Card = {
    ...card,
    listId: toListId,
    listEnteredAt:
      card.listId === toListId ? card.listEnteredAt : new Date().toISOString(),
    version: card.version + 1,
  };
  target.cards = [...target.cards.slice(0, index), moved, ...target.cards.slice(index)];

  return { ...board, lists };
}

/**
 * Move every card in `cardIds` from one list to the end of another, keeping
 * their relative order. Mirrors the server's bulk move transaction.
 */
export function bulkMoveOptimistic(
  board: BoardDetail,
  fromListId: string,
  toListId: string,
  cardIds: Set<string>,
): BoardDetail {
  const source = board.lists.find((list) => list.id === fromListId);
  const target = board.lists.find((list) => list.id === toListId);
  if (!source || !target) return board;

  const now = new Date().toISOString();
  const moving = source.cards
    .filter((card) => cardIds.has(card.id))
    .map((card) => ({ ...card, listId: toListId, listEnteredAt: now, version: card.version + 1 }));
  if (moving.length === 0) return board;

  const lists = board.lists.map((list) => {
    if (list.id === fromListId) {
      return { ...list, cards: list.cards.filter((card) => !cardIds.has(card.id)) };
    }
    if (list.id === toListId) {
      return { ...list, cards: [...list.cards, ...moving] };
    }
    return list;
  });

  return { ...board, lists };
}

export function upsertList(board: BoardDetail, list: BoardDetail['lists'][number]): BoardDetail {
  const nextList = { ...list, cards: list.cards ?? [] };
  const exists = board.lists.some((l) => l.id === list.id);
  const lists = exists
    ? board.lists.map((l) =>
        l.id === list.id ? { ...l, ...nextList, cards: nextList.cards.length ? nextList.cards : l.cards } : l,
      )
    : [...board.lists, nextList];
  return { ...board, lists: lists.sort(byRank) };
}

export function removeList(board: BoardDetail, listId: string): BoardDetail {
  return { ...board, lists: board.lists.filter((list) => list.id !== listId) };
}

export function reorderListOptimistic(
  board: BoardDetail,
  listId: string,
  prevListId: string | null,
  nextListId: string | null,
): BoardDetail {
  const list = board.lists.find((l) => l.id === listId);
  if (!list) return board;

  const rest = board.lists.filter((l) => l.id !== listId);
  let index = rest.length;
  if (prevListId) {
    const i = rest.findIndex((l) => l.id === prevListId);
    if (i >= 0) index = i + 1;
  } else if (nextListId) {
    const i = rest.findIndex((l) => l.id === nextListId);
    if (i >= 0) index = i;
  }

  return { ...board, lists: [...rest.slice(0, index), list, ...rest.slice(index)] };
}

export function renameListOptimistic(
  board: BoardDetail,
  listId: string,
  title: string,
): BoardDetail {
  return {
    ...board,
    lists: board.lists.map((list) => (list.id === listId ? { ...list, title } : list)),
  };
}

export function appendComment(detail: CardDetail, comment: Comment): CardDetail {
  if (detail.comments.some((c) => c.id === comment.id)) return detail;
  return { ...detail, comments: [...detail.comments, comment] };
}

export function patchCardDetail(
  detail: CardDetail,
  patch: Partial<Pick<Card, 'title' | 'description' | 'color' | 'dueDate'>>,
): CardDetail {
  return {
    ...detail,
    card: { ...detail.card, ...patch, version: detail.card.version + 1 },
  };
}

export function updateChecklistOptimistic(
  card: Card,
  itemId: string,
  patch: Partial<Pick<Card['checklist'][number], 'title' | 'done'>>,
): Card {
  return {
    ...card,
    checklist: card.checklist.map((item) => (item.id === itemId ? { ...item, ...patch } : item)),
  };
}

export function removeChecklistItemOptimistic(card: Card, itemId: string): Card {
  return { ...card, checklist: card.checklist.filter((item) => item.id !== itemId) };
}

export function moveChecklistItemOptimistic(
  card: Card,
  itemId: string,
  prevItemId: string | null,
  nextItemId: string | null,
): Card {
  const item = card.checklist.find((entry) => entry.id === itemId);
  if (!item) return card;
  const rest = card.checklist.filter((entry) => entry.id !== itemId);
  let index = rest.length;
  if (prevItemId) {
    const i = rest.findIndex((entry) => entry.id === prevItemId);
    if (i >= 0) index = i + 1;
  } else if (nextItemId) {
    const i = rest.findIndex((entry) => entry.id === nextItemId);
    if (i >= 0) index = i;
  }
  return { ...card, checklist: [...rest.slice(0, index), item, ...rest.slice(index)] };
}
