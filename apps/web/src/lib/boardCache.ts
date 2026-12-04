import type { BoardDetail, Card, CardDetail, Comment } from '@pulseboard/shared';

const byRank = (a: { rank: string }, b: { rank: string }): number =>
  a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : 0;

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
  patch: Partial<Pick<Card, 'title' | 'description'>>,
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

  const moved: Card = { ...card, listId: toListId, version: card.version + 1 };
  target.cards = [...target.cards.slice(0, index), moved, ...target.cards.slice(index)];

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
  patch: Partial<Pick<Card, 'title' | 'description'>>,
): CardDetail {
  return {
    ...detail,
    card: { ...detail.card, ...patch, version: detail.card.version + 1 },
  };
}
