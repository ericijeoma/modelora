/**
 * The director (MODELORA.md 10.7): the default camera. It holds each shot at least 8 seconds and at
 * most 40, and eases between targets over 1.2 seconds.
 *
 * What it looks at, best first (D-077):
 * 1. A told scene being said, then one waiting to be said: a scene's bubbles are shown only while
 *    its speakers are on screen, so a scene the camera never goes to is never heard. A scene being
 *    said is watched to its last line.
 * 2. The highest-scoring scene of the published hints above 5, where its people are now.
 * 3. Where most people are, out of doors or inside a building, another such place after the
 *    longest hold.
 * 4. A slow pan along the main street, when nobody is about.
 * It is never stuck: a shot that has shown nobody for 4 seconds gives way at once.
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
/** A shot that has shown nobody this long gives way, however short its hold. */
export const EMPTY_MS = 4000;

/** A told scene the camera may go to: being said (`speaking`), or waiting for its speakers to be in sight. */
export type Talk = { sceneId: string; score: number; placeId: string; target: Point; speaking: boolean };
/** A place where people are: how many, and the middle of them; the building they are in, if most are. `key` names it while it lasts. */
export type Crowd = { key: string; count: number; target: Point; placeId: string | null };

export type Shot =
  | { kind: 'talk'; key: string; target: Point; score: number; placeId: string; speaking: boolean; hint: null }
  | { kind: 'scene'; key: string; target: Point; score: number; hint: PublishedHint }
  | { kind: 'crowd'; key: string; target: Point; score: number; placeId: string | null; hint: null }
  | { kind: 'pan'; key: 'pan'; target: Point; score: 0; hint: null };

/** How much each kind of shot is worth beside the others: a scene being said above all. */
const RANKS: Readonly<Record<Shot['kind'], number>> = { talk: 3, scene: 2, crowd: 1, pan: 0 };
function rankOf(shot: Shot): number {
  return RANKS[shot.kind] + (shot.kind === 'talk' && shot.speaking ? 1 : 0);
}

/** Whether one shot is worth more than another: by kind, then by score. */
function better(a: Shot, b: Shot): boolean {
  const [ra, rb] = [rankOf(a), rankOf(b)];
  return ra > rb || (ra === rb && a.score > b.score);
}

/** Shots best first; shots of equal worth keep the order they were offered in. */
const bestFirst = (a: Shot, b: Shot): number => rankOf(b) - rankOf(a) || b.score - a.score;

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
  /** Where the people of a hint are now; null, or left out, keeps the point the hint gives. */
  whereNow?: (hint: PublishedHint) => Point | null;
  /** Told scenes being said, then those waiting to be, in the order they should be seen. */
  talk?: readonly Talk[];
  /** Where people are, most first. */
  crowds?: readonly Crowd[];
  /** How many people the camera shows this frame. Left out, no shot is ever taken for empty. */
  seen?: number;
};

export class Director {
  #shot: Shot | null = null;
  #shotSince = 0;
  #emptySince: number | null = null;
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
    if (input.seen === undefined || input.seen > 0) this.#emptySince = null;
    else this.#emptySince ??= input.realMs;
    const next = this.#choose(input);
    if (this.#shot === null || next.key !== this.#shot.key) {
      this.#easeFrom = this.#position;
      this.#easeSince = input.realMs;
      this.#shotSince = input.realMs;
      this.#emptySince = null;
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

  /** Every shot on offer this frame, best first. */
  #offers(input: DirectorInput): Shot[] {
    const talk = (input.talk ?? []).map((scene): Shot => ({ kind: 'talk', key: `talk:${scene.sceneId}`, target: scene.target, score: scene.score, placeId: scene.placeId, speaking: scene.speaking, hint: null }));
    const scenes = candidates(input.hints, input.minute).map((hint): Shot => ({ kind: 'scene', key: hintKey(hint), target: input.whereNow?.(hint) ?? { x: hint.x, y: hint.y }, score: hint.score, hint }));
    const crowds = (input.crowds ?? []).map((crowd): Shot => ({ kind: 'crowd', key: `crowd:${crowd.key}`, target: crowd.target, score: crowd.count, placeId: crowd.placeId, hint: null }));
    return [...talk, ...scenes, ...crowds].sort(bestFirst);
  }

  #choose(input: DirectorInput): Shot {
    const pan: Shot = { kind: 'pan', key: 'pan', target: panPoint(input.mainStreet, input.realMs - (this.#started ?? input.realMs)), score: 0, hint: null };
    const offers = this.#offers(input);
    const best = offers[0] ?? pan;
    const current = this.#shot;
    if (current === null) return best;
    // The shot held, as it is offered now: where its people have got to. Undefined once it is over.
    const now = current.kind === 'pan' ? pan : offers.find((offer) => offer.key === current.key);
    const others = offers.filter((offer) => offer.key !== current.key);

    // Never stuck: a shot that has shown nobody for a while gives way at once, to anything else.
    const empty = this.#emptySince !== null && input.realMs - this.#emptySince >= EMPTY_MS;
    if (empty && (others.length > 0 || current.kind !== 'pan')) return others[0] ?? pan;

    // A shot is held at least 8 seconds, whatever else begins.
    const held = input.realMs - this.#shotSince;
    if (held < MIN_HOLD_MS) return now ?? current;
    if (current.kind === 'pan') return best;

    // At most 40 seconds: cut to the next best shot, or to the street when there is no other.
    if (held >= MAX_HOLD_MS) return others[0] ?? pan;
    if (now === undefined) return best;
    // A scene being said is watched to its last line.
    if (now.kind === 'talk' && now.speaking) return now;
    return better(best, now) ? best : now;
  }
}
