/**
 * The recap (MODELORA.md 10.10): "Previously on Modelora". Up to eight highlight scenes of the
 * last closed episode in about sixty seconds, then live. Shown by itself on a visitor's first
 * visit of each day, with a "Skip" button.
 */
import type { DateId, Recap } from '@modelora/contracts/published';

import { tourOf, type Tour } from '../app/tour.ts';
import { readStored, writeStored, type StorageSource } from '../storage/safe-storage.ts';

export const RECAP_TOTAL_MS = 60_000;
export const RECAP_MAX_SCENES = 8;
/** Each highlight gets an eighth of the minute, however few there are, so a short recap is short. */
export const RECAP_SCENE_MS = RECAP_TOTAL_MS / RECAP_MAX_SCENES;
export const RECAP_SEEN_KEY = 'modelora.recap.seen.v1';
const RECAP_TITLE = 'Previously on Modelora';

/** The recap as a tour. Without a closed episode, or without highlights, there is nothing to show. */
export function recapTour(recap: Recap): Tour | null {
  if (recap.episode === null || recap.highlights.length === 0) return null;
  return tourOf(`${RECAP_TITLE}: ${recap.episode.title}`, recap.highlights, RECAP_SCENE_MS, RECAP_MAX_SCENES);
}

/** Whether the recap plays by itself: on the first visit of a town day, when there is something to show. */
export function recapIsDue(storage: StorageSource, today: DateId, tour: Tour | null): boolean {
  return tour !== null && readStored(storage, RECAP_SEEN_KEY) !== today;
}

export function markRecapSeen(storage: StorageSource, today: DateId): boolean {
  return writeStored(storage, RECAP_SEEN_KEY, today);
}
