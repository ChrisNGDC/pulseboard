import type {
  ActivityEvent,
  Board,
  BoardDetail,
  Card,
  CardDetail,
  Comment,
  CreateCardInput,
  CreateCommentInput,
  CreateListInput,
  LoginInput,
  MoveCardInput,
  MoveListInput,
  RegisterInput,
  UpdateCardInput,
  User,
} from '@pulseboard/shared';

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly payload?: {
      error?: string;
      message?: string;
      current?: Card;
      issues?: unknown;
    },
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');

  const res = await fetch(path, { ...init, headers, credentials: 'same-origin' });

  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }

  if (!res.ok) {
    const payload =
      typeof data === 'object' && data !== null
        ? (data as { error?: string; message?: string; current?: Card; issues?: unknown })
        : undefined;
    if (res.status === 401 && !path.startsWith('/api/auth/login')) {
      window.dispatchEvent(new Event('pb:unauthorized'));
    }
    throw new ApiError(
      res.status,
      payload?.message ?? `Request failed (${res.status})`,
      payload,
    );
  }

  return data as T;
}

export const api = {
  me: () => request<{ user: User }>('/api/me').then((r) => r.user),

  register: (input: RegisterInput) =>
    request<{ user: User }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(input),
    }).then((r) => r.user),

  login: (input: LoginInput) =>
    request<{ user: User }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(input),
    }).then((r) => r.user),

  logout: () => request<{ ok: true }>('/api/auth/logout', { method: 'POST' }),

  listBoards: () => request<{ boards: Board[] }>('/api/boards').then((r) => r.boards),

  createBoard: (name: string) =>
    request<{ board: Board }>('/api/boards', {
      method: 'POST',
      body: JSON.stringify({ name }),
    }).then((r) => r.board),

  renameBoard: (boardId: string, name: string) =>
    request<{ board: Board }>(`/api/boards/${boardId}`, {
      method: 'PATCH',
      body: JSON.stringify({ name }),
    }).then((r) => r.board),

  deleteBoard: (boardId: string) =>
    request<{ ok: true }>(`/api/boards/${boardId}`, { method: 'DELETE' }),

  getBoard: (boardId: string) => request<BoardDetail>(`/api/boards/${boardId}`),

  getActivity: (boardId: string) =>
    request<{ activity: ActivityEvent[] }>(`/api/boards/${boardId}/activity`).then(
      (r) => r.activity,
    ),

  createList: (boardId: string, input: CreateListInput) =>
    request<{ list: BoardDetail['lists'][number] }>(`/api/boards/${boardId}/lists`, {
      method: 'POST',
      body: JSON.stringify(input),
    }).then((r) => r.list),

  renameList: (listId: string, title: string) =>
    request<{ list: BoardDetail['lists'][number] }>(`/api/lists/${listId}`, {
      method: 'PATCH',
      body: JSON.stringify({ title }),
    }).then((r) => r.list),

  deleteList: (listId: string) =>
    request<{ ok: true }>(`/api/lists/${listId}`, { method: 'DELETE' }),

  reorderList: (listId: string, input: MoveListInput) =>
    request<{ list: BoardDetail['lists'][number] }>(`/api/lists/${listId}/reorder`, {
      method: 'POST',
      body: JSON.stringify(input),
    }).then((r) => r.list),

  createCard: (listId: string, input: CreateCardInput) =>
    request<{ card: Card }>(`/api/lists/${listId}/cards`, {
      method: 'POST',
      body: JSON.stringify(input),
    }).then((r) => r.card),

  getCard: (cardId: string) => request<CardDetail>(`/api/cards/${cardId}`),

  updateCard: (cardId: string, input: UpdateCardInput) =>
    request<{ card: Card }>(`/api/cards/${cardId}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    }).then((r) => r.card),

  moveCard: (cardId: string, input: MoveCardInput) =>
    request<{ card: Card }>(`/api/cards/${cardId}/move`, {
      method: 'POST',
      body: JSON.stringify(input),
    }).then((r) => r.card),

  deleteCard: (cardId: string) =>
    request<{ ok: true }>(`/api/cards/${cardId}`, { method: 'DELETE' }),

  createComment: (cardId: string, input: CreateCommentInput) =>
    request<{ comment: Comment }>(`/api/cards/${cardId}/comments`, {
      method: 'POST',
      body: JSON.stringify(input),
    }).then((r) => r.comment),
};
