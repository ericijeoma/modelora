/**
 * Seasons, weather and town mood (MODELORA.md 10.9), as a plain description of what the scene
 * should show. The renderer reads it; nothing here draws.
 */
import type { PublishedAmbient, PlaceState, PlaceType, Season, TownMood, Weather } from '@modelora/contracts/published';

import { COLOURS, mix, shade } from '../theme/tokens.ts';

export type ParticleKey = 'fx.rain' | 'fx.snow' | 'fx.fog' | 'fx.leaves' | 'fx.confetti' | 'fx.smoke';

export type SeasonLook = { grass: string; tree: string };

/** Grass and tree tints by season. */
export const SEASON_LOOKS: Readonly<Record<Season, SeasonLook>> = {
  spring: { grass: shade(COLOURS.meadow, 0.08), tree: COLOURS.moss },
  summer: { grass: COLOURS.meadow, tree: shade(COLOURS.moss, -0.1) },
  autumn: { grass: mix(COLOURS.meadow, COLOURS.path, 0.45), tree: mix(COLOURS.moss, COLOURS.ember, 0.6) },
  winter: { grass: mix(COLOURS.meadow, COLOURS.stone, 0.45), tree: mix(COLOURS.moss, COLOURS.stone, 0.4) },
};

export const UNREST_TINT_OPACITY = 0.12;
/** How much colour is taken out of the picture: 0 leaves it alone, 1 leaves it grey. */
export const DESATURATION: Readonly<Record<TownMood, number>> = { calm: 0, festive: 0, tense: 0.25, unrest: 0, mourning: 0.6 };
/** Townsfolk added to the square while the town is in unrest. */
export const UNREST_CROWD = 24;

export type Ambience = {
  grass: string;
  tree: string;
  /** Snow lies on the ground: winter, and the weather says snow. */
  snowCover: boolean;
  /** Particle effects to run, in the order they are drawn. Empty under reduced motion. */
  particles: ParticleKey[];
  /** 0 to 1. */
  desaturation: number;
  /** A colour laid over the whole picture, after the day-and-night overlay. */
  tint: { colour: string; opacity: number } | null;
  banners: 'festive' | 'black' | null;
  /** The funeral bell tolls while the town mourns. */
  bell: boolean;
  /** Townsfolk the mood adds to the square. */
  squareCrowd: number;
};

export type AmbienceInput = Pick<PublishedAmbient, 'weather' | 'mood' | 'season' | 'festival'> & { reducedMotion: boolean };

const WEATHER_PARTICLES: Readonly<Record<Weather, ParticleKey | null>> = { clear: null, cloudy: null, rain: 'fx.rain', fog: 'fx.fog', snow: 'fx.snow' };

export function ambienceOf(input: AmbienceInput): Ambience {
  const look = SEASON_LOOKS[input.season];
  const festive = input.mood === 'festive' || input.festival;
  let banners: Ambience['banners'] = null;
  if (input.mood === 'mourning') banners = 'black';
  else if (festive) banners = 'festive';
  const particles: ParticleKey[] = [];
  const weather = WEATHER_PARTICLES[input.weather];
  if (weather !== null) particles.push(weather);
  if (input.season === 'autumn') particles.push('fx.leaves');
  if (festive) particles.push('fx.confetti');

  return {
    grass: look.grass,
    tree: look.tree,
    snowCover: input.season === 'winter' && input.weather === 'snow',
    // Reduced motion (10.12): no particles, no confetti.
    particles: input.reducedMotion ? [] : particles,
    desaturation: DESATURATION[input.mood],
    tint: input.mood === 'unrest' ? { colour: COLOURS.ember, opacity: UNREST_TINT_OPACITY } : null,
    banners,
    bell: input.mood === 'mourning',
    squareCrowd: input.mood === 'unrest' ? UNREST_CROWD : 0,
  };
}

/**
 * The state a place is drawn in (10.9): the published state, except that the market is shuttered
 * while the town is in unrest and the square is decorated while it is festive.
 */
export function shownPlaceState(type: PlaceType, state: PlaceState, mood: TownMood): PlaceState {
  if (state.startsWith('construction')) return state;
  if (mood === 'unrest' && type === 'market') return 'shuttered';
  if (mood === 'festive' && type === 'square') return 'decorated';
  return state;
}
