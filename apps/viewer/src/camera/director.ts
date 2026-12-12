/**
 * The director (MODELORA.md 10.7): the default camera. It follows the highest-scoring scene of
 * the moment from the published hints, holds each shot at least 8 seconds and at most 40, eases
 * between targets over 1.2 seconds, and pans slowly along the main street when nothing scores
 * above 5.
 */
import type { PublishedHint, Tile } from '@modelora/contracts/published';

import type { Point } from '../iso/projection.ts';
import { compareText } from '../order.ts';

export const MIN_HOLD_MS = 8000;
export const MAX_HOLD_MS = 40_000;
export const EASE_MS = 1200;
/** A hint must score above this to be worth a shot. */
export const SCORE_FLOOR = 5;
/** The fallback pan covers this many tiles of the main street each second. */
export const PAN_TILES_PER_SECOND = 0.75;

export type Shot =
  | { kind: 'scene'; key: string; target: Point; score: number; hint: PublishedHint }
  | { kind: 'pan'; key: 'pan'; target: Point; score: 0; hint: null };

/** What tells one hint from another across the frames it lasts. */
export function hintKey(hint: PublishedHint): string {
  return `${hint.placeId}:${String(hint.x)},${String(hint.y)}:${String(hint.fromMinute)}`;
}

/** The hints playing at a minute that score above the floor, best first. Ties go to the earlier, then the key. */
export function candidates(hints: readonly PublishedHint[], minute: number): PublishedHint[] {
  return hints
    .filter((hint) => hint.fromMinute <= minute && minute < hint.toMinute && hint.score > SCORE_FLOOR)
    .sort((a, b) => b.score - a.score || a.fromMinute - b.fromMinute || compareText(hintKey(a), hintKey(b)));
}

/** Smooth start and stop: 0 at 0, 1 at 1, level at both ends. */
export function ease(share: number): number {
  const t = Math.min(1, Math.max(0, share));
  return t * t * (3 - 2 * t);
}

/**
 * Where the slow pan has got to: along the main street and back, for ever. It begins in the
 * middle of the street, so that what a visitor sees first is the village and not its edge.
 */
export function panPoint(mainStreet: readonly Tile[], elapsedMs: number): Point {
  const points = mainStreet.map(([x, y]) => ({ x, y }));
  const [first] = points;
  if (first === undefined) return { x: 0, y: 0 };
  const legs = points.slice(1).map((point, index) => Math.hypot(point.x - (points[index]?.x ?? point.x), point.y - (points[index]?.y ?? point.y)));
  const length = legs.reduce((sum, leg) => sum + leg, 0);
  if (length === 0) return first;
  const travelled = (length / 2 + (Math.max(0, elapsedMs) / 1000) * PAN_TILES_PER_SECOND) % (2 * length);
  let along = travelled <= length ? travelled : 2 * length - travelled;
  for (const [index, leg] of legs.entries()) {
    const from = points[index] ?? first;
    const to = points[index + 1] ?? from;
    if (along <= leg && leg > 0) return { x: from.x + ((to.x - from.x) * along) / leg, y: from.y + ((to.y - from.y) * along) / leg };
    along -= leg;
  }
  return points.at(-1) ?? first;
}

export type DirectorInput = {
  /** The visitor's clock. Holds and eases are counted in real time, whatever the replay speed. */
  realMs: number;
  /** Minutes into the hour being played, with the fraction. */
  minute: number;
  hints: readonly PublishedHint[];
  mainStreet: readonly Tile[];
};

export class Director {
  #shot: Shot | null = null;
  #shotSince = 0;
  #easeFrom: Point | null = null;
  #easeSince = 0;
  #position: Point | null = null;
  #started: number | null = null;

  /** The shot being held. Null before the first frame. */
  get shot(): Shot | null {
    return this.#shot;
  }

  /** Forgets everything: the next frame cuts straight to its shot. Used when the time is moved. */
  reset(): void {
    this.#shot = null;
    this.#easeFrom = null;
    this.#position = null;
    this.#started = null;
  }

  /** The place, in tiles, the camera looks at this frame. */
  update(input: DirectorInput): Point {
    this.#started ??= input.realMs;
    const next = this.#choose(input);
    if (this.#shot === null || next.key !== this.#shot.key) {
      this.#easeFrom = this.#position;
      this.#easeSince = input.realMs;
      this.#shotSince = input.realMs;
    }
    this.#shot = next;

    const target = next.kind === 'pan' ? panPoint(input.mainStreet, input.realMs - this.#started) : next.target;
    const from = this.#easeFrom;
    const share = from === null ? 1 : (input.realMs - this.#easeSince) / EASE_MS;
    if (from === null || share >= 1) {
      this.#easeFrom = null;
      this.#position = target;
    } else {
      const eased = ease(share);
      this.#position = { x: from.x + (target.x - from.x) * eased, y: from.y + (target.y - from.y) * eased };
    }
    return this.#position;
  }

  #choose(input: DirectorInput): Shot {
    const playing = candidates(input.hints, input.minute);
    const pan: Shot = { kind: 'pan', key: 'pan', target: panPoint(input.mainStreet, input.realMs - (this.#started ?? input.realMs)), score: 0, hint: null };
    const shotOf = (hint: PublishedHint): Shot => ({ kind: 'scene', key: hintKey(hint), target: { x: hint.x, y: hint.y }, score: hint.score, hint });
    const [best] = playing;
    const current = this.#shot;
    if (current === null) return best === undefined ? pan : shotOf(best);

    const held = input.realMs - this.#shotSince;
    // A shot is held at least 8 seconds, whatever else begins.
    if (held < MIN_HOLD_MS) return current;

    const other = playing.find((hint) => hintKey(hint) !== current.key);
    if (current.kind === 'pan') return best === undefined ? current : shotOf(best);

    // At most 40 seconds: cut to the next best scene, or to the street when there is no other.
    if (held >= MAX_HOLD_MS) return other === undefined ? pan : shotOf(other);

    const still = playing.find((hint) => hintKey(hint) === current.key);
    if (still === undefined) return best === undefined ? pan : shotOf(best);
    if (best !== undefined && best.score > still.score) return shotOf(best);
    return { ...current, score: still.score, hint: still };
  }
}
