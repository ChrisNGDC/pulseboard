import { describe, expect, it } from 'vitest';
import { PALETTE_HEXES, isPaletteHex } from '@pulseboard/shared';
import { PROFILE_AVATAR_COLORS } from './avatarPalette';

describe('profile avatar colors', () => {
  it('only offers colors the API accepts', () => {
    for (const color of PROFILE_AVATAR_COLORS) {
      expect(isPaletteHex(color), `${color} is not in the shared palette`).toBe(true);
    }
  });

  it('matches the shared palette exactly', () => {
    expect([...PROFILE_AVATAR_COLORS].sort()).toEqual([...PALETTE_HEXES].sort());
  });
});
