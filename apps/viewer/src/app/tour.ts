/**
 * A tour (MODELORA.md 10.10): a few scenes shown one after another, each for its share of the
 * time. The recap is a tour of the last episode's highlights; choosing an episode begins with a
 * tour of its highlights.
 */
import type { PublishedScene } from '@modelora/contracts/published';

import { hourStartMs } from '../clock/town-time.ts';

/** A scene's moment is entered this long before it, so its first line is seen being said. */
export const LEAD_IN_MS = 2000;

export type TourStep = { scene: PublishedScene; fromMs: number; untilMs: number; townMs: number };
export type Tour = { title: string; steps: TourStep[]; totalMs: number };

/** The instant of town time a scene happens at. */
export function sceneInstant(scene: Pick<PublishedScene, 'hourId' | 'atMinute'>): number {
  return hourStartMs(scene.hourId) + scene.atMinute * 60_000;
}

/** A tour of some scenes, in the order they happened, each shown for `stepMs`. */
export function tourOf(title: string, scenes: readonly PublishedScene[], stepMs: number, most: number): Tour {
  const ordered = [...scenes].sort((a, b) => sceneInstant(a) - sceneInstant(b) || (a.id < b.id ? -1 : 1)).slice(0, most);
  const steps = ordered.map((scene, index) => ({ scene, fromMs: index * stepMs, untilMs: (index + 1) * stepMs, townMs: sceneInstant(scene) - LEAD_IN_MS }));
  return { title, steps, totalMs: steps.length * stepMs };
}

/** The step of a tour that is on after so many milliseconds. Null once the tour is over. */
export function tourStepAt(tour: Tour, elapsedMs: number): TourStep | null {
  if (elapsedMs < 0) return null;
  return tour.steps.find((step) => elapsedMs >= step.fromMs && elapsedMs < step.untilMs) ?? null;
}
