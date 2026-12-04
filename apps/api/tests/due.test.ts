import { describe, expect, it } from 'vitest';
import {
  daysUntil,
  dueStatus,
  isValidDateOnly,
  matchesDueFilter,
  parseDateOnly,
  todayDateString,
} from '@pulseboard/shared';

const TODAY = '2026-12-04';

describe('due-date helpers', () => {
  it('parses date-only strings in UTC and rejects malformed dates', () => {
    expect(parseDateOnly('2026-12-04')).toBe(Date.UTC(2026, 11, 4));
    expect(parseDateOnly('2026-02-30')).toBeNull();
    expect(parseDateOnly('2026-13-01')).toBeNull();
    expect(parseDateOnly('12/04/2026')).toBeNull();
    expect(isValidDateOnly('2024-02-29')).toBe(true);
    expect(isValidDateOnly('2025-02-29')).toBe(false);
  });

  it('counts whole days against an injected today', () => {
    expect(daysUntil('2026-12-04', TODAY)).toBe(0);
    expect(daysUntil('2026-12-06', TODAY)).toBe(2);
    expect(daysUntil('2026-12-01', TODAY)).toBe(-3);
    expect(daysUntil('not-a-date', TODAY)).toBeNull();
  });

  it('classifies overdue, today, soon, later and missing due dates', () => {
    expect(dueStatus(null, TODAY)).toBe('none');
    expect(dueStatus(undefined, TODAY)).toBe('none');
    expect(dueStatus('2026-12-03', TODAY)).toBe('overdue');
    expect(dueStatus(TODAY, TODAY)).toBe('today');
    expect(dueStatus('2026-12-05', TODAY)).toBe('soon');
    expect(dueStatus('2026-12-11', TODAY)).toBe('soon');
    expect(dueStatus('2026-12-12', TODAY)).toBe('later');
    expect(dueStatus('2026-12-08', TODAY, 2)).toBe('later');
  });

  it('matches UI filters using the same status logic', () => {
    expect(matchesDueFilter(null, 'none', TODAY)).toBe(true);
    expect(matchesDueFilter(null, 'overdue', TODAY)).toBe(false);
    expect(matchesDueFilter('2026-12-03', 'overdue', TODAY)).toBe(true);
    expect(matchesDueFilter(TODAY, 'today', TODAY)).toBe(true);
    expect(matchesDueFilter('2026-12-09', 'soon', TODAY)).toBe(true);
    expect(matchesDueFilter('2026-12-20', 'soon', TODAY)).toBe(false);
    expect(matchesDueFilter('2026-12-20', null, TODAY)).toBe(true);
  });

  it('formats today from a local Date', () => {
    expect(todayDateString(new Date(2026, 11, 4, 23, 30))).toBe('2026-12-04');
    expect(todayDateString(new Date(2026, 0, 1, 0, 0))).toBe('2026-01-01');
  });
});
