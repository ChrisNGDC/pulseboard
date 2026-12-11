import type {
  ActivityEvent,
  AdminStats,
  AuthConfig,
  Board,
  BoardDetail,
  BoardShare,
  BulkMoveCardsInput,
  Card,
  CardDetail,
  CardFilterQuery,
  CardMove,
  Comment,
  CreateCardInput,
  CreateChecklistItemInput,
  CreateCommentInput,
  CreateLabelInput,
  CreateListInput,
  CreateWorkspaceInput,
  GlobalSearchResult,
  Invite,
  InviteInput,
  Label,
  LoginInput,
  MoveBoardInput,
  MoveCardInput,
  MoveChecklistItemInput,
  MoveListInput,
  RegisterInput,
  SignupMode,
  UndoCardMovesInput,
  UpdateCardInput,
  UpdateChecklistItemInput,
  UpdateLabelInput,
  UpdateWorkspaceInput,
  User,
  Workspace,
  WorkspaceMember,
  WorkspaceRole,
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

export type DirectoryUser = User & { boardCount: number };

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

export interface InvitePreview {
  invite: Invite & {
    workspace?: { id: string; name: string; icon: string | null; color: string };
  };
  usable: boolean;
  workspaceArchived: boolean;
}

export interface WorkspaceInvite extends Invite {
  link: string;
  workspace?: { id: string; name: string; icon: string | null; color: string };
}

export const api = {
  authConfig: () => request<AuthConfig>('/api/auth/config'),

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

  changePassword: (input: { currentPassword: string; newPassword: string }) =>
    request<{ user: User }>('/api/auth/change-password', {
      method: 'POST',
      body: JSON.stringify(input),
    }).then((r) => r.user),

  updateProfile: (input: {
    displayName?: string;
    email?: string | null;
    avatarColor?: string | null;
  }) =>
    request<{ user: User }>('/api/profile', {
      method: 'PATCH',
      body: JSON.stringify(input),
    }).then((r) => r.user),

  /* ------------------------------- workspaces ------------------------------- */

  listWorkspaces: () =>
    request<{ workspaces: Workspace[] }>('/api/workspaces').then((r) => r.workspaces),

  getWorkspace: (workspaceId: string) =>
    request<{ workspace: Workspace }>(`/api/workspaces/${workspaceId}`).then((r) => r.workspace),

  createWorkspace: (input: CreateWorkspaceInput) =>
    request<{ workspace: Workspace }>('/api/workspaces', {
      method: 'POST',
      body: JSON.stringify(input),
    }).then((r) => r.workspace),

  updateWorkspace: (workspaceId: string, input: UpdateWorkspaceInput) =>
    request<{ workspace: Workspace }>(`/api/workspaces/${workspaceId}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    }).then((r) => r.workspace),

  listMembers: (workspaceId: string) =>
    request<{ members: WorkspaceMember[] }>(`/api/workspaces/${workspaceId}/members`).then(
      (r) => r.members,
    ),

  updateMemberRole: (workspaceId: string, userId: string, role: Exclude<WorkspaceRole, 'owner'>) =>
    request<{ member: { userId: string; role: WorkspaceRole } }>(
      `/api/workspaces/${workspaceId}/members/${userId}`,
      { method: 'PATCH', body: JSON.stringify({ role }) },
    ),

  removeMember: (workspaceId: string, userId: string) =>
    request<{ ok: true }>(`/api/workspaces/${workspaceId}/members/${userId}`, {
      method: 'DELETE',
    }),

  leaveWorkspace: (workspaceId: string) =>
    request<{ ok: true }>(`/api/workspaces/${workspaceId}/leave`, { method: 'POST' }),

  transferWorkspace: (workspaceId: string, userId: string) =>
    request<{ ok: true }>(`/api/workspaces/${workspaceId}/transfer`, {
      method: 'POST',
      body: JSON.stringify({ userId }),
    }),

  listInvites: (workspaceId: string) =>
    request<{ invites: WorkspaceInvite[] }>(`/api/workspaces/${workspaceId}/invites`).then(
      (r) => r.invites,
    ),

  createInvite: (workspaceId: string, input: InviteInput) =>
    request<{ invite: WorkspaceInvite; addedExisting: boolean }>(
      `/api/workspaces/${workspaceId}/invites`,
      { method: 'POST', body: JSON.stringify(input) },
    ),

  revokeInvite: (inviteId: string) =>
    request<{ ok: true }>(`/api/invites/${inviteId}`, { method: 'DELETE' }),

  resendInvite: (inviteId: string) =>
    request<{ invite: WorkspaceInvite }>(`/api/invites/${inviteId}/resend`, { method: 'POST' }),

  previewInvite: (token: string) =>
    request<InvitePreview>(`/api/invites/${encodeURIComponent(token)}/preview`),

  acceptInvite: (token: string) =>
    request<{ workspaceId: string; role: WorkspaceRole; alreadyMember: boolean }>(
      `/api/invites/${encodeURIComponent(token)}/accept`,
      { method: 'POST' },
    ),

  /* --------------------------------- boards --------------------------------- */

  listBoards: () => request<{ boards: Board[] }>('/api/boards').then((r) => r.boards),

  createBoard: (input: { name: string; workspaceId?: string; visibility?: 'workspace' | 'private' }) =>
    request<{ board: Board }>('/api/boards', {
      method: 'POST',
      body: JSON.stringify(input),
    }).then((r) => r.board),

  renameBoard: (boardId: string, name: string) =>
    request<{ board: Board }>(`/api/boards/${boardId}`, {
      method: 'PATCH',
      body: JSON.stringify({ name }),
    }).then((r) => r.board),

  updateBoard: (
    boardId: string,
    input: { name?: string; visibility?: 'workspace' | 'private'; archived?: boolean },
  ) =>
    request<{ board: Board }>(`/api/boards/${boardId}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    }).then((r) => r.board),

  deleteBoard: (boardId: string) =>
    request<{ ok: true }>(`/api/boards/${boardId}`, { method: 'DELETE' }),

  moveBoard: (boardId: string, input: MoveBoardInput) =>
    request<{ board: Board }>(`/api/boards/${boardId}/move`, {
      method: 'POST',
      body: JSON.stringify(input),
    }).then((r) => r.board),

  favoriteBoard: (boardId: string, favorite: boolean) =>
    request<{ favorite: boolean }>(`/api/boards/${boardId}/favorite`, {
      method: favorite ? 'PUT' : 'DELETE',
    }).then((r) => r.favorite),

  getBoard: (boardId: string) => request<BoardDetail>(`/api/boards/${boardId}`),

  getPublicBoard: (token: string) =>
    request<BoardDetail & { share: BoardShare | null }>(
      `/api/public/boards/${encodeURIComponent(token)}`,
    ),

  getShare: (boardId: string) =>
    request<{ share: (BoardShare & { url?: string }) | null }>(`/api/boards/${boardId}/share`).then(
      (r) => r.share,
    ),

  createShare: (boardId: string, expiresInDays: number | null) =>
    request<{ share: BoardShare & { url: string } }>(`/api/boards/${boardId}/share`, {
      method: 'POST',
      body: JSON.stringify({ expiresInDays }),
    }).then((r) => r.share),

  revokeShare: (boardId: string) =>
    request<{ ok: true }>(`/api/boards/${boardId}/share`, { method: 'DELETE' }),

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
    request<{ card: Card; moveId: string | null }>(`/api/cards/${cardId}/move`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  bulkMoveCards: (listId: string, input: BulkMoveCardsInput) =>
    request<{ cards: Card[]; moveIds: string[]; count: number }>(
      `/api/lists/${listId}/cards/bulk-move`,
      { method: 'POST', body: JSON.stringify(input) },
    ),

  undoCardMoves: (input: UndoCardMovesInput) =>
    request<{ cards: Card[] }>('/api/card-moves/undo', {
      method: 'POST',
      body: JSON.stringify(input),
    }).then((r) => r.cards),

  getCardMoves: (cardId: string) =>
    request<{ moves: CardMove[] }>(`/api/cards/${cardId}/moves`).then((r) => r.moves),

  deleteCard: (cardId: string) =>
    request<{ ok: true }>(`/api/cards/${cardId}`, { method: 'DELETE' }),

  createComment: (cardId: string, input: CreateCommentInput) =>
    request<{ comment: Comment }>(`/api/cards/${cardId}/comments`, {
      method: 'POST',
      body: JSON.stringify(input),
    }).then((r) => r.comment),

  createLabel: (boardId: string, input: CreateLabelInput) =>
    request<{ label: Label }>(`/api/boards/${boardId}/labels`, {
      method: 'POST',
      body: JSON.stringify(input),
    }).then((r) => r.label),

  updateLabel: (labelId: string, input: UpdateLabelInput) =>
    request<{ label: Label }>(`/api/labels/${labelId}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    }).then((r) => r.label),

  deleteLabel: (labelId: string) =>
    request<{ ok: true }>(`/api/labels/${labelId}`, { method: 'DELETE' }),

  assignCard: (cardId: string, userId: string) =>
    request<{ card: Card }>(`/api/cards/${cardId}/assignees`, {
      method: 'POST',
      body: JSON.stringify({ userId }),
    }).then((r) => r.card),

  unassignCard: (cardId: string, userId: string) =>
    request<{ card: Card }>(`/api/cards/${cardId}/assignees/${userId}`, {
      method: 'DELETE',
    }).then((r) => r.card),

  setCardLabels: (cardId: string, labelIds: string[]) =>
    request<{ card: Card }>(`/api/cards/${cardId}/labels`, {
      method: 'PUT',
      body: JSON.stringify({ labelIds }),
    }).then((r) => r.card),

  addChecklistItem: (cardId: string, input: CreateChecklistItemInput) =>
    request<{ card: Card }>(`/api/cards/${cardId}/checklist`, {
      method: 'POST',
      body: JSON.stringify(input),
    }).then((r) => r.card),

  updateChecklistItem: (cardId: string, itemId: string, input: UpdateChecklistItemInput) =>
    request<{ card: Card }>(`/api/cards/${cardId}/checklist/${itemId}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    }).then((r) => r.card),

  deleteChecklistItem: (cardId: string, itemId: string) =>
    request<{ card: Card }>(`/api/cards/${cardId}/checklist/${itemId}`, {
      method: 'DELETE',
    }).then((r) => r.card),

  moveChecklistItem: (cardId: string, itemId: string, input: MoveChecklistItemInput) =>
    request<{ card: Card }>(`/api/cards/${cardId}/checklist/${itemId}/move`, {
      method: 'POST',
      body: JSON.stringify(input),
    }).then((r) => r.card),

  filterCards: (boardId: string, filter: CardFilterQuery) => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(filter)) {
      if (value !== undefined && value !== null && value !== '') params.set(key, String(value));
    }
    const suffix = params.toString();
    return request<{ cardIds: string[]; total: number; today: string }>(
      `/api/boards/${boardId}/cards${suffix ? `?${suffix}` : ''}`,
    );
  },

  /* ------------------------------ global search ----------------------------- */

  search: (q: string, limit = 20) =>
    request<{ results: GlobalSearchResult[] }>(
      `/api/search?q=${encodeURIComponent(q)}&limit=${limit}`,
    ).then((r) => r.results),

  /* --------------------------------- admin --------------------------------- */

  adminStats: () => request<{ stats: AdminStats }>('/api/admin/stats').then((r) => r.stats),

  adminUsers: (params: {
    q?: string;
    sort?: string;
    page?: number;
    pageSize?: number;
    active?: 'true' | 'false';
  }) => {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== '') search.set(key, String(value));
    }
    const suffix = search.toString();
    return request<{ users: DirectoryUser[]; total: number; page: number; pageSize: number }>(
      `/api/admin/users${suffix ? `?${suffix}` : ''}`,
    );
  },

  adminCreateUser: (input: { username: string; displayName: string; email?: string; password?: string }) =>
    request<{ user: User; tempPassword: string }>('/api/admin/users', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  adminUpdateUser: (
    userId: string,
    input: { displayName?: string; email?: string | null; isActive?: boolean },
  ) =>
    request<{ user: User }>(`/api/admin/users/${userId}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    }).then((r) => r.user),

  adminResetPassword: (userId: string) =>
    request<{ user: User; tempPassword: string }>(`/api/admin/users/${userId}/reset-password`, {
      method: 'POST',
    }),

  adminDeleteUser: (
    userId: string,
    input: { action: 'transfer' | 'delete'; transferToUserId?: string },
  ) =>
    request<{ ok: true }>(`/api/admin/users/${userId}`, {
      method: 'DELETE',
      body: JSON.stringify(input),
    }),

  adminSettings: () =>
    request<{ signupMode: SignupMode; modes: SignupMode[] }>('/api/admin/settings'),

  adminUpdateSettings: (signupMode: SignupMode) =>
    request<{ signupMode: SignupMode }>('/api/admin/settings', {
      method: 'PATCH',
      body: JSON.stringify({ signupMode }),
    }),
};
