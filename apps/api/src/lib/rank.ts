import { badRequest } from './errors';

/**
 * Fractional string ranks.
 *
 * Ranks are base-62 strings where lexicographic order === display order.
 * To insert between two neighbours we compute a string that sorts strictly
 * between them, so an insert never has to rewrite sibling rows.
 */
export const RANK_ALPHABET =
  '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

const BASE = RANK_ALPHABET.length;

export class RankOrderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RankOrderError';
  }
}

export class RankSpaceExhaustedError extends Error {
  constructor() {
    super('No rank space left at this position; move the item elsewhere');
    this.name = 'RankSpaceExhaustedError';
  }
}

function digitIndex(ch: string): number {
  const i = RANK_ALPHABET.indexOf(ch);
  if (i < 0) throw new RankOrderError(`Invalid rank character: "${ch}"`);
  return i;
}

function charAt(i: number): string {
  return RANK_ALPHABET[i]!;
}

/**
 * Returns a string s with a < s < b (b === null means "unbounded above").
 * `a` may be "" which represents "before every real rank".
 */
function midpoint(a: string, b: string | null): string {
  if (b !== null && a >= b) {
    throw new RankOrderError(`Lower bound "${a}" must sort before "${b}"`);
  }

  // Carry over the common prefix.
  let i = 0;
  while (b !== null && i < a.length && i < b.length && a[i] === b[i]) i += 1;
  if (i > 0) {
    return a.slice(0, i) + midpoint(a.slice(i), b === null ? null : b.slice(i));
  }

  if (a.length === 0) {
    if (b === null) return charAt(Math.floor(BASE / 2));
    const first = digitIndex(b[0]!);
    if (first === 0) {
      // b starts at the very bottom of the alphabet.
      if (b.length === 1) throw new RankSpaceExhaustedError();
      return '0';
    }
    return charAt(Math.floor(first / 2));
  }

  const da = digitIndex(a[0]!);
  const db = b === null ? BASE : digitIndex(b[0]!);

  if (db - da > 1) {
    return charAt(Math.floor((da + db) / 2));
  }

  // Digits are adjacent; keep a's first digit and extend past a's remainder.
  return a[0]! + midpoint(a.slice(1), null);
}

export function rankBetween(prev: string | null, next: string | null): string {
  if (prev !== null && next !== null && prev >= next) {
    throw new RankOrderError(`Previous rank "${prev}" must sort before next rank "${next}"`);
  }
  return midpoint(prev ?? '', next);
}

/** Rank for appending after the current last item. */
export function rankForAppend(last: string | null): string {
  return rankBetween(last, null);
}

/** Rank for inserting before the current first item. */
export function rankForPrepend(first: string | null): string {
  return rankBetween(null, first);
}

/** Route helper: map rank failures to a 400 instead of a 500. */
export function rankBetweenOrBadRequest(prev: string | null, next: string | null): string {
  try {
    return rankBetween(prev, next);
  } catch (err) {
    if (err instanceof RankOrderError || err instanceof RankSpaceExhaustedError) {
      throw badRequest(err.message);
    }
    throw err;
  }
}

export function compareRanks(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function byRank<T extends { rank: string }>(a: T, b: T): number {
  return compareRanks(a.rank, b.rank);
}
