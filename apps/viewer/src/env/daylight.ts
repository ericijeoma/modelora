/**
 * Day and night (MODELORA.md 10.9): a full-screen colour overlay keyed by the hour. None by day,
 * `dusk` at 35 percent from 18 to 20, `night` at 55 percent from 22 to 05, blended between.
 * Lanterns and windows glow from 18 to 06.
 */
import { COLOURS, mix } from '../theme/tokens.ts';

export type Overlay = { colour: string; opacity: number };

export const DUSK_OPACITY = 0.35;
export const NIGHT_OPACITY = 0.55;

type Key = { hour: number; colour: string; opacity: number };

/** The overlay at each turning point of the day. Between two of them it is blended. */
const KEYS: readonly Key[] = [
  { hour: 0, colour: COLOURS.night, opacity: NIGHT_OPACITY },
  { hour: 5, colour: COLOURS.night, opacity: NIGHT_OPACITY },
  { hour: 7, colour: COLOURS.night, opacity: 0 },
  { hour: 17, colour: COLOURS.dusk, opacity: 0 },
  { hour: 18, colour: COLOURS.dusk, opacity: DUSK_OPACITY },
  { hour: 20, colour: COLOURS.dusk, opacity: DUSK_OPACITY },
  { hour: 22, colour: COLOURS.night, opacity: NIGHT_OPACITY },
  { hour: 24, colour: COLOURS.night, opacity: NIGHT_OPACITY },
];

/** The overlay at an hour of the town day, 0 up to 24, with its fraction. */
export function overlayAt(hour: number): Overlay {
  const at = ((hour % 24) + 24) % 24;
  for (const [index, from] of KEYS.entries()) {
    const to = KEYS[index + 1];
    if (to === undefined || at >= to.hour) continue;
    const share = (at - from.hour) / (to.hour - from.hour);
    return { colour: mix(from.colour, to.colour, share), opacity: Math.round((from.opacity + (to.opacity - from.opacity) * share) * 1000) / 1000 };
  }
  return { colour: COLOURS.night, opacity: NIGHT_OPACITY };
}

/** Whether lanterns and windows glow: from 18 to 06. */
export function glowsAt(hour: number): boolean {
  const at = ((hour % 24) + 24) % 24;
  return at >= 18 || at < 6;
}
