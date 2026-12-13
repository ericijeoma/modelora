// S7.22: seasons, weather effects, and town mood effects.
import { SEASONS, TOWN_MOODS, WEATHERS } from '@modelora/contracts/published';
import { describe, expect, it } from 'vitest';

import { compareText } from '../order.ts';
import { COLOURS } from '../theme/tokens.ts';
import { DESATURATION, SEASON_LOOKS, UNREST_CROWD, UNREST_TINT_OPACITY, ambienceOf, shownPlaceState, type AmbienceInput } from './ambience.ts';

const calm = (over: Partial<AmbienceInput> = {}): AmbienceInput => ({ weather: 'clear', mood: 'calm', season: 'summer', festival: false, reducedMotion: false, ...over });

describe('seasons (S7.22, 10.9)', () => {
  it('tints grass and trees differently in every season', () => {
    expect(new Set(SEASONS.map((season) => SEASON_LOOKS[season].grass)).size).toBe(4);
    expect(new Set(SEASONS.map((season) => SEASON_LOOKS[season].tree)).size).toBe(4);
    for (const season of SEASONS) {
      expect(ambienceOf(calm({ season }))).toMatchObject(SEASON_LOOKS[season]);
      expect(SEASON_LOOKS[season].grass).toMatch(/^#[0-9A-F]{6}$/);
    }
    expect(SEASON_LOOKS.summer.grass).toBe(COLOURS.meadow);
  });

  it('lays snow only in winter, and only when the weather says snow', () => {
    for (const season of SEASONS) {
      for (const weather of WEATHERS) expect(ambienceOf(calm({ season, weather })).snowCover).toBe(season === 'winter' && weather === 'snow');
    }
  });

  it('drops leaves in autumn', () => {
    expect(ambienceOf(calm({ season: 'autumn' })).particles).toEqual(['fx.leaves']);
    for (const season of ['winter', 'spring', 'summer'] as const) expect(ambienceOf(calm({ season })).particles).toEqual([]);
  });
});

describe('weather (S7.22, 10.9)', () => {
  it.each([
    ['clear', []],
    ['cloudy', []],
    ['rain', ['fx.rain']],
    ['fog', ['fx.fog']],
    ['snow', ['fx.snow']],
  ] as const)('%s shows %j', (weather, particles) => {
    expect(ambienceOf(calm({ weather })).particles).toEqual(particles);
  });

  it('runs weather, leaves and confetti together, in that order', () => {
    expect(ambienceOf(calm({ weather: 'rain', season: 'autumn', mood: 'festive' })).particles).toEqual(['fx.rain', 'fx.leaves', 'fx.confetti']);
  });

  it('runs no particles at all under reduced motion', () => {
    expect(ambienceOf(calm({ weather: 'snow', season: 'autumn', mood: 'festive', reducedMotion: true })).particles).toEqual([]);
    // What is not motion stays.
    expect(ambienceOf(calm({ weather: 'snow', season: 'winter', mood: 'festive', reducedMotion: true }))).toMatchObject({ snowCover: true, banners: 'festive' });
  });
});

describe('town mood (S7.22, 10.9)', () => {
  it.each([
    ['calm', { desaturation: 0, tint: null, banners: null, bell: false, squareCrowd: 0, particles: [] }],
    ['festive', { desaturation: 0, tint: null, banners: 'festive', bell: false, squareCrowd: 0, particles: ['fx.confetti'] }],
    ['tense', { desaturation: 0.25, tint: null, banners: null, bell: false, squareCrowd: 0, particles: [] }],
    ['unrest', { desaturation: 0, tint: { colour: COLOURS.ember, opacity: 0.12 }, banners: null, bell: false, squareCrowd: UNREST_CROWD, particles: [] }],
    ['mourning', { desaturation: 0.6, tint: null, banners: 'black', bell: true, squareCrowd: 0, particles: [] }],
  ] as const)('%s', (mood, expected) => {
    expect(ambienceOf(calm({ mood }))).toMatchObject(expected);
  });

  it('has an entry for every mood, and tints unrest with ember at 12 percent', () => {
    expect(Object.keys(DESATURATION).toSorted(compareText)).toEqual(TOWN_MOODS.toSorted(compareText));
    expect(UNREST_TINT_OPACITY).toBeCloseTo(0.12, 12);
    expect(DESATURATION.tense).toBeGreaterThan(0);
    expect(DESATURATION.tense).toBeLessThan(DESATURATION.mourning);
  });

  it('dresses the town for a festival whatever its mood, except in mourning', () => {
    expect(ambienceOf(calm({ festival: true }))).toMatchObject({ banners: 'festive', particles: ['fx.confetti'] });
    expect(ambienceOf(calm({ festival: true, mood: 'mourning' })).banners).toBe('black');
  });

  it('shutters the market in unrest and decorates the square when festive', () => {
    expect(shownPlaceState('market', 'open', 'unrest')).toBe('shuttered');
    expect(shownPlaceState('market', 'crowded', 'unrest')).toBe('shuttered');
    expect(shownPlaceState('tavern', 'open', 'unrest')).toBe('open');
    expect(shownPlaceState('square', 'open', 'festive')).toBe('decorated');
    expect(shownPlaceState('market', 'open', 'festive')).toBe('open');
    expect(shownPlaceState('market', 'closed', 'calm')).toBe('closed');
    // A building site is a building site whatever the mood.
    expect(shownPlaceState('market', 'construction2', 'unrest')).toBe('construction2');
    expect(shownPlaceState('square', 'construction4', 'festive')).toBe('construction4');
  });
});
