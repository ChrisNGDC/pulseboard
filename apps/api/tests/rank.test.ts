import { describe, expect, it } from 'vitest';
import {
  RankOrderError,
  compareRanks,
  rankBetween,
  rankForAppend,
  rankForPrepend,
} from '../src/lib/rank';

function isSorted(values: string[]): boolean {
  return values.every((v, i) => i === 0 || values[i - 1]! < v);
}

describe('fractional ranks', () => {
  it('produces a first rank that is orderable', () => {
    const first = rankBetween(null, null);
    expect(first.length).toBeGreaterThan(0);
    expect(rankForPrepend(first) < first).toBe(true);
    expect(rankForAppend(first) > first).toBe(true);
  });

  it('places ranks strictly between neighbours', () => {
    let prev = rankBetween(null, null);
    for (let i = 0; i < 50; i += 1) {
      const next = rankForAppend(prev);
      const mid = rankBetween(prev, next);
      expect(prev < mid && mid < next).toBe(true);
      prev = next;
    }
  });

  it('supports repeated prepends (each sorts before the prior first)', () => {
    let first = rankBetween(null, null);
    const ranks = [first];
    for (let i = 0; i < 5; i += 1) {
      first = rankForPrepend(first);
      ranks.unshift(first);
    }
    expect(isSorted(ranks)).toBe(true);
  });

  it('keeps 300 random insertions fully sorted', () => {
    // Deterministic LCG so failures are reproducible.
    let seed = 42;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };

    const ranks: string[] = [rankBetween(null, null)];
    for (let i = 0; i < 300; i += 1) {
      const at = Math.floor(rand() * (ranks.length + 1));
      const prev = at === 0 ? null : ranks[at - 1]!;
      const next = at === ranks.length ? null : ranks[at]!;
      const inserted = rankBetween(prev, next);
      ranks.splice(at, 0, inserted);
    }

    expect(new Set(ranks).size).toBe(ranks.length);
    expect(isSorted(ranks)).toBe(true);
    for (let i = 1; i < ranks.length; i += 1) {
      expect(compareRanks(ranks[i - 1]!, ranks[i]!)).toBe(-1);
    }
  });

  it('rejects invalid bounds', () => {
    expect(() => rankBetween('b', 'a')).toThrow(RankOrderError);
    expect(() => rankBetween('a', 'a')).toThrow(RankOrderError);
  });

  it('appends beyond the highest rank', () => {
    const last = 'z';
    expect(rankForAppend(last) > last).toBe(true);
  });
});
