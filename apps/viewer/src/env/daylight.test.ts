// S7.21: the day and night overlay, as a table.
import { describe, expect, it } from 'vitest';

import { COLOURS, mix } from '../theme/tokens.ts';
import { DUSK_OPACITY, NIGHT_OPACITY, glowsAt, overlayAt } from './daylight.ts';

describe('day and night (S7.21, 10.9)', () => {
  it.each([
    [0, COLOURS.night, 0.55],
    [6, COLOURS.night, 0.275],
    [12, COLOURS.dusk, 0],
    [19, COLOURS.dusk, 0.35],
    [23, COLOURS.night, 0.55],
  ])('at hour %i the overlay is %s at %f', (hour, colour, opacity) => {
    const overlay = overlayAt(hour);
    expect(overlay.opacity).toBe(opacity);
    // The colour of an overlay that cannot be seen is of no account.
    if (opacity > 0) expect(overlay.colour).toBe(colour);
  });

  it('is dusk at 35 percent from 18 to 20 and night at 55 percent from 22 to 05', () => {
    expect([DUSK_OPACITY, NIGHT_OPACITY]).toEqual([0.35, 0.55]);
    for (const hour of [18, 18.5, 19, 19.99, 20]) expect(overlayAt(hour)).toEqual({ colour: COLOURS.dusk, opacity: 0.35 });
    for (const hour of [22, 23, 23.99, 0, 1, 2, 3, 4, 5]) expect(overlayAt(hour)).toEqual({ colour: COLOURS.night, opacity: 0.55 });
  });

  it('is nothing by day', () => {
    for (const hour of [7, 8, 10, 12, 14, 16, 17]) expect(overlayAt(hour).opacity).toBe(0);
  });

  it('blends between: night into day at dawn, day into dusk, dusk into night', () => {
    expect(overlayAt(5.5)).toEqual({ colour: COLOURS.night, opacity: 0.413 });
    expect(overlayAt(6.5).opacity).toBeCloseTo(0.138, 12);
    expect(overlayAt(17.5)).toEqual({ colour: COLOURS.dusk, opacity: 0.175 });
    expect(overlayAt(21)).toEqual({ colour: mix(COLOURS.dusk, COLOURS.night, 0.5), opacity: 0.45 });
    // It never steps: neighbouring minutes differ by little.
    for (let minute = 0; minute < 24 * 60; minute += 1) {
      expect(Math.abs(overlayAt((minute + 1) / 60).opacity - overlayAt(minute / 60).opacity)).toBeLessThan(0.01);
    }
  });

  it('wraps round the day', () => {
    expect(overlayAt(24)).toEqual(overlayAt(0));
    expect(overlayAt(30)).toEqual(overlayAt(6));
    expect(overlayAt(-1)).toEqual(overlayAt(23));
  });

  it('lights lanterns and windows from 18 to 06', () => {
    expect([17, 17.99, 18, 21, 23.5, 0, 3, 5.99, 6, 7, 12].map(glowsAt)).toEqual([false, false, true, true, true, true, true, true, false, false, false]);
    expect(glowsAt(24 + 19)).toBe(true);
    expect(glowsAt(-2)).toBe(true);
  });
});
