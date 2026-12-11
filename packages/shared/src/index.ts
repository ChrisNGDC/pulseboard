import { z } from 'zod';

/* ------------------------------------------------------------------ *
 * Entities
 * ------------------------------------------------------------------ */

export type GlobalRole = 'admin' | 'user';

export interface User {
  id: string;
  username: string;
  displayName: string;
  email: string | null;
  role: GlobalRole;
  isActive: boolean;
  mustChangePassword: boolean;
  avatarColor: string | null;
  lastSeenAt: string | null;
  createdAt: string;
}

export type WorkspaceRole = 'owner' | 'admin' | 'editor' | 'commenter' | 'viewer';
export const WORKSPACE_ROLES = [
  'owner',
  'admin',
  'editor',
  'commenter',
  'viewer',
] as const satisfies readonly WorkspaceRole[];

export interface Workspace {
  id: string;
  name: string;
  icon: string | null;
  color: string;
  ownerId: string;
  description: string;
  isPersonal: boolean;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** Caller's role in this workspace (set on list/detail responses). */
  role?: WorkspaceRole;
  boardCount?: number;
  memberCount?: number;
}

export interface WorkspaceSummary {
  id: string;
  name: string;
  icon: string | null;
  color: string;
}

export interface WorkspaceMember {
  userId: string;
  username: string;
  displayName: string;
  email: string | null;
  role: WorkspaceRole;
  avatarColor: string | null;
  isActive: boolean;
  joinedAt: string;
}

export type BoardVisibility = 'workspace' | 'private';

export interface Board {
  id: string;
  name: string;
  ownerId: string;
  workspaceId: string;
  visibility: BoardVisibility;
  /** Fractional rank used for ordering boards inside a workspace. */
  rank: string;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** Enriched on board lists. */
  workspace?: WorkspaceSummary;
  favorite?: boolean;
  role?: WorkspaceRole | null;
  canManage?: boolean;
  scope?: 'own' | 'shared';
}

export interface BoardMember {
  id: string;
  username: string;
  displayName: string;
  /** Workspace role when the member belongs to the workspace. */
  role?: WorkspaceRole | null;
  avatarColor?: string | null;
}

/** Result row for the signed-in user's cross-board search. */
export interface GlobalSearchResult {
  card: Card;
  boardId: string;
  boardName: string;
  workspaceId: string;
  workspaceName: string;
  listTitle: string;
}

export interface AuthConfig {
  signupMode: SignupMode;
  /** False once the instance is closed to self-service registration. */
  registrationOpen: boolean;
  /** True while there are no accounts (the first registration bootstraps an admin). */
  needsBootstrap: boolean;
}

export type InviteStatus = 'active' | 'revoked' | 'accepted';

export interface Invite {
  id: string;
  workspaceId: string;
  email: string | null;
  role: WorkspaceRole;
  token: string;
  expiresAt: string;
  maxUses: number;
  usedCount: number;
  status: InviteStatus;
  createdBy: string;
  createdAt: string;
  /** True when the expiry has passed (computed at read time). */
  expired: boolean;
  exhausted: boolean;
  workspace?: WorkspaceSummary;
}

export interface BoardShare {
  boardId: string;
  token: string;
  expiresAt: string | null;
  revokedAt: string | null;
  createdAt: string;
  active: boolean;
}

export type SignupMode = 'open' | 'invite_only' | 'closed';
export const SIGNUP_MODES = ['open', 'invite_only', 'closed'] as const satisfies readonly SignupMode[];

export interface AdminStats {
  users: number;
  activeUsers: number;
  workspaces: number;
  boards: number;
  cards: number;
  databaseBytes: number;
  uptimeSeconds: number;
}

export interface KanbanList {
  id: string;
  boardId: string;
  title: string;
  rank: string;
  createdAt: string;
  updatedAt: string;
}

export interface Label {
  id: string;
  boardId: string;
  name: string;
  /** Hex value from the shared accessible palette. */
  color: string;
  createdAt: string;
}

export interface CardAssignee {
  id: string;
  displayName: string;
}

export interface ChecklistItem {
  id: string;
  cardId: string;
  title: string;
  done: boolean;
  rank: string;
  createdAt: string;
  updatedAt: string;
}

export interface Card {
  id: string;
  boardId: string;
  listId: string;
  title: string;
  description: string;
  rank: string;
  /** Optional accent color (hex from the shared palette), null when unset. */
  color: string | null;
  /** Optional due date with date-only semantics (YYYY-MM-DD), null when unset. */
  dueDate: string | null;
  /** Monotonically increasing server-side version for optimistic concurrency. */
  version: number;
  createdAt: string;
  updatedAt: string;
  /** When the card entered its current list (ISO timestamp, server clock). */
  listEnteredAt: string;
  createdBy: string;
  assignees: CardAssignee[];
  labels: Label[];
  checklist: ChecklistItem[];
}

/** One entry in a card's move history timeline. */
export interface CardMove {
  id: string;
  cardId: string;
  boardId: string;
  /** Null for the creation entry. */
  fromListId: string | null;
  fromListTitle: string | null;
  toListId: string | null;
  toListTitle: string;
  movedAt: string;
  movedBy: string;
  movedByName: string;
}

export interface BoardList extends KanbanList {
  cards: Card[];
}

export interface BoardDetail {
  board: Board;
  lists: BoardList[];
  members: BoardMember[];
  labels: Label[];
  /** Multi-tenant enrichment (set by the board detail route). */
  workspace?: WorkspaceSummary;
  role?: WorkspaceRole | null;
  canEdit?: boolean;
  canComment?: boolean;
  canManage?: boolean;
  favorite?: boolean;
}

export interface Comment {
  id: string;
  cardId: string;
  boardId: string;
  authorId: string;
  authorName: string;
  body: string;
  createdAt: string;
}

export interface CardDetail {
  card: Card;
  list: KanbanList;
  comments: Comment[];
}

export type ActivityType =
  | 'board.created'
  | 'board.renamed'
  | 'board.deleted'
  | 'list.created'
  | 'list.renamed'
  | 'list.deleted'
  | 'list.reordered'
  | 'card.created'
  | 'card.updated'
  | 'card.moved'
  | 'cards.bulk_moved'
  | 'card.deleted'
  | 'comment.created';

export interface ActivityEvent {
  id: number;
  boardId: string;
  type: ActivityType;
  actorId: string;
  actorName: string;
  data: Record<string, unknown>;
  createdAt: string;
}

export interface Viewer {
  userId: string;
  displayName: string;
  /** Card the viewer currently has open in the drawer (presence, Phase 2). */
  editingCardId?: string | null;
}

export interface Actor {
  id: string;
  displayName: string;
}

/* ------------------------------------------------------------------ *
 * Palette — fixed, accessible colors shared by labels and card accents
 * ------------------------------------------------------------------ */

export interface PaletteColor {
  /** Stable identifier stored only in the UI (not persisted). */
  id: string;
  name: string;
  hex: string;
}

export const PALETTE: readonly PaletteColor[] = [
  { id: 'rose', name: 'Rose', hex: '#fb7185' },
  { id: 'orange', name: 'Orange', hex: '#fb923c' },
  { id: 'amber', name: 'Amber', hex: '#fbbf24' },
  { id: 'emerald', name: 'Emerald', hex: '#34d399' },
  { id: 'cyan', name: 'Cyan', hex: '#22d3ee' },
  { id: 'sky', name: 'Sky', hex: '#60a5fa' },
  { id: 'indigo', name: 'Indigo', hex: '#818cf8' },
  { id: 'pink', name: 'Pink', hex: '#f472b6' },
] as const;

export const PALETTE_HEXES: readonly string[] = PALETTE.map((color) => color.hex);

export function isPaletteHex(value: string): boolean {
  return PALETTE_HEXES.includes(value);
}

/* ------------------------------------------------------------------ *
 * Due dates — date-only semantics, no timezone maths
 * ------------------------------------------------------------------ */

export type DueStatus = 'none' | 'overdue' | 'today' | 'soon' | 'later';

const DAY_MS = 86_400_000;

/** Parse a `YYYY-MM-DD` string into a UTC midnight timestamp, or null. */
export function parseDateOnly(value: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split('-').map(Number) as [number, number, number];
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const ts = Date.UTC(year, month - 1, day);
  const date = new Date(ts);
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return ts;
}

export function isValidDateOnly(value: string): boolean {
  return parseDateOnly(value) !== null;
}

/** Today's date in the user's local timezone, as `YYYY-MM-DD`. */
export function todayDateString(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function daysUntil(dueDate: string, today: string): number | null {
  const due = parseDateOnly(dueDate);
  const base = parseDateOnly(today);
  if (due === null || base === null) return null;
  return Math.round((due - base) / DAY_MS);
}

export function dueStatus(
  dueDate: string | null | undefined,
  today: string,
  soonDays = 7,
): DueStatus {
  if (!dueDate) return 'none';
  const days = daysUntil(dueDate, today);
  if (days === null) return 'none';
  if (days < 0) return 'overdue';
  if (days === 0) return 'today';
  if (days <= soonDays) return 'soon';
  return 'later';
}

export const dueFilterValues = ['overdue', 'today', 'soon', 'none'] as const;
export type DueFilter = (typeof dueFilterValues)[number];

export function matchesDueFilter(
  dueDate: string | null,
  filter: DueFilter | null | undefined,
  today: string,
  soonDays = 7,
): boolean {
  if (!filter) return true;
  if (filter === 'none') return !dueDate;
  const status = dueStatus(dueDate, today, soonDays);
  return status === filter;
}

/* ------------------------------------------------------------------ *
 * Markdown — tiny sanitising parser (no raw HTML, safe links only)
 * ------------------------------------------------------------------ */

export type MarkdownInline =
  | { type: 'text'; text: string }
  | { type: 'strong'; children: MarkdownInline[] }
  | { type: 'em'; children: MarkdownInline[] }
  | { type: 'code'; text: string }
  | { type: 'link'; href: string; children: MarkdownInline[] };

export type MarkdownBlock =
  | { type: 'paragraph'; children: MarkdownInline[] }
  | { type: 'heading'; level: 1 | 2 | 3; children: MarkdownInline[] }
  | { type: 'code'; lang: string | null; text: string }
  | { type: 'quote'; children: MarkdownInline[] }
  | { type: 'list'; ordered: boolean; items: MarkdownInline[][] };

/** Only absolute http(s) links are allowed — no javascript:, data:, etc. */
export function safeLinkHref(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url.toString();
  } catch {
    return null;
  }
}

function mergeTextTokens(tokens: MarkdownInline[]): MarkdownInline[] {
  const out: MarkdownInline[] = [];
  for (const token of tokens) {
    if (token.type === 'text' && token.text === '') continue;
    const previous = out[out.length - 1];
    if (token.type === 'text' && previous?.type === 'text') {
      out[out.length - 1] = { type: 'text', text: previous.text + token.text };
    } else {
      out.push(token);
    }
  }
  return out;
}

export function parseMarkdownInline(text: string): MarkdownInline[] {
  const tokens: MarkdownInline[] = [];
  let buffer = '';
  let i = 0;

  const flush = () => {
    if (buffer) {
      tokens.push({ type: 'text', text: buffer });
      buffer = '';
    }
  };

  while (i < text.length) {
    const rest = text.slice(i);

    const code = /^`([^`\n]+)`/.exec(rest);
    if (code) {
      flush();
      tokens.push({ type: 'code', text: code[1]! });
      i += code[0].length;
      continue;
    }

    const link = /^\[([^\]\n]+)\]\(([^)\s]+)\)/.exec(rest);
    if (link) {
      flush();
      const href = safeLinkHref(link[2]!);
      if (href) {
        tokens.push({ type: 'link', href, children: parseMarkdownInline(link[1]!) });
      } else {
        buffer += link[0];
      }
      i += link[0].length;
      continue;
    }

    const strong = /^(\*\*|__)(?=\S)([\s\S]*?\S)\1/.exec(rest);
    if (strong) {
      flush();
      tokens.push({ type: 'strong', children: parseMarkdownInline(strong[2]!) });
      i += strong[0].length;
      continue;
    }

    const em = /^(\*|_)(?=\S)([^*_\n]*?\S)\1/.exec(rest);
    if (em) {
      flush();
      tokens.push({ type: 'em', children: parseMarkdownInline(em[2]!) });
      i += em[0].length;
      continue;
    }

    buffer += text[i];
    i += 1;
  }

  flush();
  return mergeTextTokens(tokens);
}

const FENCE = /^```(\S*)\s*$/;
const HEADING = /^(#{1,3})\s+(.*)$/;
const UL_ITEM = /^[-*+]\s+(.*)$/;
const OL_ITEM = /^\d+[.)]\s+(.*)$/;
const QUOTE = /^>\s?(.*)$/;

export function parseMarkdown(source: string): MarkdownBlock[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i]!;

    if (!line.trim()) {
      i += 1;
      continue;
    }

    const fence = FENCE.exec(line);
    if (fence) {
      const body: string[] = [];
      i += 1;
      while (i < lines.length && !/^```\s*$/.test(lines[i]!)) {
        body.push(lines[i]!);
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push({ type: 'code', lang: fence[1] || null, text: body.join('\n') });
      continue;
    }

    const heading = HEADING.exec(line);
    if (heading) {
      blocks.push({
        type: 'heading',
        level: heading[1]!.length as 1 | 2 | 3,
        children: parseMarkdownInline(heading[2]!),
      });
      i += 1;
      continue;
    }

    if (QUOTE.test(line)) {
      const body: string[] = [];
      while (i < lines.length) {
        const match = QUOTE.exec(lines[i]!);
        if (!match) break;
        body.push(match[1]!);
        i += 1;
      }
      blocks.push({ type: 'quote', children: parseMarkdownInline(body.join(' ')) });
      continue;
    }

    if (UL_ITEM.test(line) || OL_ITEM.test(line)) {
      const ordered = OL_ITEM.test(line);
      const items: MarkdownInline[][] = [];
      while (i < lines.length) {
        const match = ordered ? OL_ITEM.exec(lines[i]!) : UL_ITEM.exec(lines[i]!);
        if (!match) break;
        items.push(parseMarkdownInline(match[1]!));
        i += 1;
      }
      blocks.push({ type: 'list', ordered, items });
      continue;
    }

    const paragraph: string[] = [];
    while (i < lines.length) {
      const current = lines[i]!;
      if (
        !current.trim() ||
        FENCE.test(current) ||
        HEADING.test(current) ||
        QUOTE.test(current) ||
        UL_ITEM.test(current) ||
        OL_ITEM.test(current)
      ) {
        break;
      }
      paragraph.push(current.trim());
      i += 1;
    }
    blocks.push({ type: 'paragraph', children: parseMarkdownInline(paragraph.join(' ')) });
  }

  return blocks;
}

export function markdownToPlainText(source: string): string {
  const inlineText = (tokens: MarkdownInline[]): string =>
    tokens
      .map((token) => {
        switch (token.type) {
          case 'text':
          case 'code':
            return token.text;
          case 'strong':
          case 'em':
          case 'link':
            return inlineText(token.children);
        }
      })
      .join('');

  return parseMarkdown(source)
    .map((block) => {
      switch (block.type) {
        case 'paragraph':
        case 'heading':
        case 'quote':
          return inlineText(block.children);
        case 'code':
          return block.text;
        case 'list':
          return block.items.map(inlineText).join(' ');
      }
    })
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/* ------------------------------------------------------------------ *
 * Validation schemas (used by the API; kept in shared for symmetry)
 * ------------------------------------------------------------------ */

const id = z.string().min(1).max(100);

const paletteColor = z
  .string()
  .refine((value) => isPaletteHex(value), 'Pick a color from the palette');

const dateOnly = z.string().refine((value) => isValidDateOnly(value), 'Use a YYYY-MM-DD date');

const email = z.string().trim().toLowerCase().email().max(200);
const workspaceColor = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, 'Use a hex color like #6366f1');

export const registerInputSchema = z.object({
  username: z
    .string()
    .min(3)
    .max(32)
    .regex(/^[a-zA-Z0-9_]+$/, 'Use letters, numbers and underscores only'),
  displayName: z.string().trim().min(1).max(60),
  password: z.string().min(8).max(200),
  email: email.optional(),
  inviteToken: z.string().min(8).max(200).optional(),
});

export const loginInputSchema = z.object({
  username: z.string().min(1).max(64),
  password: z.string().min(1).max(200),
});

export const changePasswordInputSchema = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: z.string().min(8).max(200),
});

export const updateProfileInputSchema = z
  .object({
    displayName: z.string().trim().min(1).max(60).optional(),
    email: email.nullable().optional(),
    avatarColor: paletteColor.nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, 'Provide at least one field');

export const createWorkspaceInputSchema = z.object({
  name: z.string().trim().min(1).max(80),
  icon: z.string().trim().max(8).nullable().optional(),
  color: workspaceColor.optional(),
  description: z.string().trim().max(500).optional(),
});

export const updateWorkspaceInputSchema = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    icon: z.string().trim().max(8).nullable().optional(),
    color: workspaceColor.optional(),
    description: z.string().trim().max(500).optional(),
    archived: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, 'Provide at least one field');

export const createBoardInputSchema = z.object({
  name: z.string().trim().min(1).max(80),
  workspaceId: id.optional(),
  visibility: z.enum(['workspace', 'private']).optional(),
});

export const updateBoardInputSchema = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    visibility: z.enum(['workspace', 'private']).optional(),
    archived: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, 'Provide at least one field');

export const moveBoardInputSchema = z.object({
  workspaceId: id,
  prevBoardId: id.nullish(),
  nextBoardId: id.nullish(),
});

const memberRoleSchema = z.enum(['admin', 'editor', 'commenter', 'viewer']);

export const inviteInputSchema = z.object({
  email: email.optional(),
  role: memberRoleSchema.default('editor'),
  expiresInDays: z.number().int().min(1).max(30).default(7),
  maxUses: z.number().int().min(1).max(100).optional(),
});

export const updateMemberRoleInputSchema = z.object({ role: memberRoleSchema });

export const transferOwnershipInputSchema = z.object({ userId: id });

export const shareBoardInputSchema = z.object({
  expiresInDays: z.number().int().min(1).max(365).nullable().optional(),
});

export const adminCreateUserInputSchema = z.object({
  username: z
    .string()
    .min(3)
    .max(32)
    .regex(/^[a-zA-Z0-9_]+$/, 'Use letters, numbers and underscores only'),
  displayName: z.string().trim().min(1).max(60),
  email: email.optional(),
  password: z.string().min(8).max(200).optional(),
});

export const adminUpdateUserInputSchema = z
  .object({
    displayName: z.string().trim().min(1).max(60).optional(),
    email: email.nullable().optional(),
    isActive: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, 'Provide at least one field');

export const adminDeleteUserInputSchema = z.object({
  action: z.enum(['transfer', 'delete']),
  transferToUserId: id.optional(),
});

export const adminSettingsInputSchema = z.object({
  signupMode: z.enum(SIGNUP_MODES),
});

export const globalSearchQuerySchema = z.object({
  q: z.string().trim().min(1).max(200),
  limit: z.coerce.number().int().min(1).max(50).optional(),
});

export const createListInputSchema = z.object({
  title: z.string().trim().min(1).max(80),
});

export const updateListInputSchema = createListInputSchema;

export const moveListInputSchema = z.object({
  prevListId: id.nullish(),
  nextListId: id.nullish(),
});

export const createCardInputSchema = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().max(10_000).optional(),
});

export const updateCardInputSchema = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    description: z.string().max(10_000).optional(),
    color: paletteColor.nullable().optional(),
    dueDate: dateOnly.nullable().optional(),
    baseVersion: z.number().int().min(1),
  })
  .refine(
    (v) =>
      v.title !== undefined ||
      v.description !== undefined ||
      v.color !== undefined ||
      v.dueDate !== undefined,
    {
      message: 'Provide at least one field to update',
    },
  );

export const createLabelInputSchema = z.object({
  name: z.string().trim().min(1).max(40),
  color: paletteColor,
});

export const updateLabelInputSchema = createLabelInputSchema;

export const assignCardInputSchema = z.object({
  userId: id,
});

export const setCardLabelsInputSchema = z.object({
  labelIds: z.array(id).max(50),
});

export const createChecklistItemInputSchema = z.object({
  title: z.string().trim().min(1).max(200),
});

export const updateChecklistItemInputSchema = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    done: z.boolean().optional(),
  })
  .refine((v) => v.title !== undefined || v.done !== undefined, {
    message: 'Provide a title or done flag',
  });

export const moveChecklistItemInputSchema = z.object({
  prevItemId: id.nullish(),
  nextItemId: id.nullish(),
});

export const cardFilterQuerySchema = z.object({
  q: z.string().trim().max(200).optional(),
  assigneeId: id.optional(),
  labelId: id.optional(),
  due: z.enum(dueFilterValues).optional(),
  sort: z.enum(['manual', 'due']).optional(),
  /** The caller's local date, so overdue/today/soon match their calendar. */
  today: dateOnly.optional(),
});


export const moveCardInputSchema = z.object({
  toListId: id,
  prevCardId: id.nullish(),
  nextCardId: id.nullish(),
  baseVersion: z.number().int().min(1),
});

export const bulkMoveCardsInputSchema = z.object({
  toListId: id,
  /** Optional narrowing of the source list's cards. */
  filter: z
    .object({
      labelId: id.optional(),
      assigneeId: id.optional(),
    })
    .nullish(),
});

export const undoCardMovesInputSchema = z.object({
  moveIds: z.array(id).min(1).max(200),
});

export const createCommentInputSchema = z.object({
  body: z.string().trim().min(1).max(5_000),
});

export type RegisterInput = z.infer<typeof registerInputSchema>;
export type LoginInput = z.infer<typeof loginInputSchema>;
export type ChangePasswordInput = z.infer<typeof changePasswordInputSchema>;
export type UpdateProfileInput = z.infer<typeof updateProfileInputSchema>;
export type CreateWorkspaceInput = z.infer<typeof createWorkspaceInputSchema>;
export type UpdateWorkspaceInput = z.infer<typeof updateWorkspaceInputSchema>;
export type CreateBoardInput = z.infer<typeof createBoardInputSchema>;
export type UpdateBoardInput = z.infer<typeof updateBoardInputSchema>;
export type MoveBoardInput = z.infer<typeof moveBoardInputSchema>;
export type InviteInput = z.infer<typeof inviteInputSchema>;
export type UpdateMemberRoleInput = z.infer<typeof updateMemberRoleInputSchema>;
export type ShareBoardInput = z.infer<typeof shareBoardInputSchema>;
export type AdminCreateUserInput = z.infer<typeof adminCreateUserInputSchema>;
export type AdminUpdateUserInput = z.infer<typeof adminUpdateUserInputSchema>;
export type AdminDeleteUserInput = z.infer<typeof adminDeleteUserInputSchema>;
export type AdminSettingsInput = z.infer<typeof adminSettingsInputSchema>;
export type GlobalSearchQuery = z.infer<typeof globalSearchQuerySchema>;
export type CreateListInput = z.infer<typeof createListInputSchema>;
export type UpdateListInput = z.infer<typeof updateListInputSchema>;
export type MoveListInput = z.infer<typeof moveListInputSchema>;
export type CreateCardInput = z.infer<typeof createCardInputSchema>;
export type UpdateCardInput = z.infer<typeof updateCardInputSchema>;
export type MoveCardInput = z.infer<typeof moveCardInputSchema>;
export type BulkMoveCardsInput = z.infer<typeof bulkMoveCardsInputSchema>;
export type UndoCardMovesInput = z.infer<typeof undoCardMovesInputSchema>;
export type CreateCommentInput = z.infer<typeof createCommentInputSchema>;
export type CreateLabelInput = z.infer<typeof createLabelInputSchema>;
export type UpdateLabelInput = z.infer<typeof updateLabelInputSchema>;
export type AssignCardInput = z.infer<typeof assignCardInputSchema>;
export type SetCardLabelsInput = z.infer<typeof setCardLabelsInputSchema>;
export type CreateChecklistItemInput = z.infer<typeof createChecklistItemInputSchema>;
export type UpdateChecklistItemInput = z.infer<typeof updateChecklistItemInputSchema>;
export type MoveChecklistItemInput = z.infer<typeof moveChecklistItemInputSchema>;
export type CardFilterQuery = z.infer<typeof cardFilterQuerySchema>;

/* ------------------------------------------------------------------ *
 * Realtime protocol
 * ------------------------------------------------------------------ */

export interface BoardCursor {
  userId: string;
  displayName: string;
  /** Normalised 0..1 coordinates within the board canvas. */
  x: number;
  y: number;
}

export type ClientMessage =
  | { type: 'subscribe'; boardId: string }
  | { type: 'unsubscribe' }
  | { type: 'ping' }
  | { type: 'presence.editing'; boardId: string; cardId: string | null }
  | { type: 'presence.cursor'; boardId: string; x: number; y: number };

export type ServerMessage =
  | { type: 'ready'; boardId: string; viewers: Viewer[] }
  | {
      type: 'board.viewers';
      boardId: string;
      viewers: Viewer[];
      joined?: Viewer;
      left?: Viewer;
    }
  | { type: 'board.cursors'; boardId: string; cursors: BoardCursor[] }
  | { type: 'board.deleted'; boardId: string }
  | { type: 'card.created'; boardId: string; card: Card; actor: Actor }
  | { type: 'card.updated'; boardId: string; card: Card; actor: Actor }
  | {
      type: 'card.moved';
      boardId: string;
      card: Card;
      fromListId: string;
      toListId: string;
      actor: Actor;
    }
  | {
      type: 'cards.moved';
      boardId: string;
      cards: Card[];
      fromListId: string;
      toListId: string;
      actor: Actor;
    }
  | {
      type: 'card.deleted';
      boardId: string;
      cardId: string;
      listId: string;
      title: string;
      actor: Actor;
    }
  | { type: 'list.created'; boardId: string; list: KanbanList; actor: Actor }
  | { type: 'list.updated'; boardId: string; list: KanbanList; actor: Actor }
  | { type: 'list.deleted'; boardId: string; listId: string; actor: Actor }
  | { type: 'list.moved'; boardId: string; list: KanbanList; actor: Actor }
  | { type: 'label.created'; boardId: string; label: Label; actor: Actor }
  | { type: 'label.updated'; boardId: string; label: Label; actor: Actor }
  | { type: 'label.deleted'; boardId: string; labelId: string; actor: Actor }
  | { type: 'comment.created'; boardId: string; comment: Comment; actor: Actor }
  | { type: 'activity.created'; boardId: string; activity: ActivityEvent }
  | { type: 'pong' }
  | { type: 'error'; message: string; code?: string };

/** Server returns this body (with status 409) when a write is based on a stale version. */
export interface ConflictPayload {
  error: 'conflict';
  message: string;
  current: Card;
}

export interface ApiErrorPayload {
  error: string;
  message: string;
  issues?: unknown;
}
