/**
 * Playback (MODELORA.md 10.6): a published hour turned into where every citizen is, and what
 * they are doing, at any minute of it. Each action is a walk along its path, then the verb at
 * the spot. Positions are continuous: nobody crosses more than one tile between two frames
 * unless the action is flagged `teleport` (property P16).
 */
import type { PublishedAction, PublishedHour, PublishedState, Verb } from '@modelora/contracts/published';

import type { Point } from '../iso/projection.ts';

export const FRAMES_PER_SECOND = 30;
export const MINUTES_PER_HOUR = 60;
/**
 * No walk is shown faster than this. At the fastest replay (60 times real time, 30 frames a
 * second) a frame covers a thirtieth of a town minute, so this is nine tenths of a tile per frame.
 * A walk whose stated time is too short for its length takes the time it needs instead of jumping.
 */
export const MAX_TILES_PER_MINUTE = 27;
/** Steps of a walk cycle shown each second. */
const STEPS_PER_SECOND = 6;
export const WALK_FRAMES = 4;

export const DIRECTIONS = ['se', 'sw', 'nw', 'ne'] as const;
export type Direction = (typeof DIRECTIONS)[number];

/** Bends a walk round what stands in its way (D-076); keeps it as it is by default. */
export type Avoid = (way: readonly Point[]) => Point[];
const asItIs: Avoid = (way) => [...way];

/** One point of a citizen's way through the hour. Two steps at the same minute are a jump. */
export type Step = { minute: number; x: number; y: number };

/** One action as it plays: walking until `arriveMinute`, then the verb until `endMinute`. */
type Activity = { startMinute: number; arriveMinute: number; endMinute: number; action: PublishedAction };

export type Track = {
  citizenId: string;
  /** In order of time. Empty for someone who is nowhere to be seen this hour. */
  steps: Step[];
  /** In order of start. */
  activities: Activity[];
};

export type Pose = {
  x: number;
  y: number;
  /** What the body shows: `walk` on the way, the verb of the action at the spot, `walk` standing still otherwise. */
  verb: Verb;
  moving: boolean;
  direction: Direction;
  /** 0 to 3. */
  frame: number;
  /** The action being walked to or performed. Null when idle. */
  action: PublishedAction | null;
};

function distance(from: Point, to: Point): number {
  return Math.hypot(to.x - from.x, to.y - from.y);
}

/** The index of the last step at or before a minute, or -1 when the track begins later. */
function stepIndexAt(steps: readonly Step[], minute: number): number {
  let low = 0;
  let high = steps.length - 1;
  let found = -1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const step = steps[middle];
    if (step !== undefined && step.minute <= minute) {
      found = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return found;
}

/** Where a way through the hour has got to at a minute. Null before its first step. */
export function positionAt(steps: readonly Step[], minute: number): Point | null {
  const index = stepIndexAt(steps, minute);
  const from = steps[index];
  if (from === undefined) return null;
  const to = steps[index + 1];
  if (to === undefined || to.minute <= from.minute) return { x: from.x, y: from.y };
  const share = (minute - from.minute) / (to.minute - from.minute);
  return { x: from.x + (to.x - from.x) * share, y: from.y + (to.y - from.y) * share };
}

/** The way someone faces when moving by this much, on a map whose x runs down-right and y down-left. */
export function directionOf(dx: number, dy: number, fallback: Direction = 'se'): Direction {
  if (dx === 0 && dy === 0) return fallback;
  if (Math.abs(dx) >= Math.abs(dy)) return dx > 0 ? 'se' : 'nw';
  return dy > 0 ? 'sw' : 'ne';
}

/**
 * Cuts a walk still under way short where it has got to at `at`. What already happened at this
 * very minute stays: a jump made by an earlier action is not turned into a glide.
 */
function cutShortAt(steps: Step[], at: number, here: Point | null): void {
  while ((steps.at(-1)?.minute ?? -1) > at) steps.pop();
  if (here !== null && (steps.at(-1)?.minute ?? -1) < at) steps.push({ minute: at, x: here.x, y: here.y });
}

/** The points an action walks through: its path, or, for one that comes without a path, its spot. */
function routeOf(action: PublishedAction, spotOf: (action: PublishedAction) => Point | null): Point[] {
  if (action.path.length > 0) return action.path.map(([x, y]) => ({ x, y }));
  const spot = spotOf(action);
  return spot === null ? [] : [spot];
}

/** The length of a way, in tiles. */
function lengthOf(way: readonly Point[], from: Point): number {
  let length = 0;
  for (let index = 1; index < way.length; index += 1) length += distance(way[index - 1] ?? from, way[index] ?? from);
  return length;
}

/** When a walk sets off, how many minutes it takes, and how many tiles long it is. */
type WalkTiming = { at: number; minutes: number; length: number };

/** A step at every point of a way, each at the minute the walk reaches it, at an even pace. */
function pushWalk(steps: Step[], way: readonly Point[], from: Point, timing: WalkTiming): void {
  let walked = 0;
  for (let index = 1; index < way.length; index += 1) {
    const point = way[index] ?? from;
    const leg = distance(way[index - 1] ?? from, point);
    if (leg === 0) continue;
    walked += leg;
    steps.push({ minute: timing.at + (timing.minutes * walked) / timing.length, x: point.x, y: point.y });
  }
}

/** Walks an action's route from where its citizen is (`here`), adding the steps; the minute they arrive. */
function walkRoute(steps: Step[], action: PublishedAction, here: Point | null, route: readonly Point[], avoid: Avoid): number {
  const at = action.startMinute;
  const [first] = route;
  if (first === undefined) return at;
  // Put there without a walk: someone new to the scene, or an action flagged `teleport`.
  const placed = here === null || action.teleport;
  const from = placed ? first : here;
  if (placed) steps.push({ minute: at, x: first.x, y: first.y });
  const way = avoid([from, ...route]);
  const length = lengthOf(way, from);
  // A way of no length (already there) takes no time.
  if (length > 0) {
    const minutes = Math.max(action.walkMinutes, length / MAX_TILES_PER_MINUTE);
    pushWalk(steps, way, from, { at, minutes, length });
    return at + minutes;
  }
  return at;
}

/**
 * The track of one citizen: from where they stand as the hour begins (null when they are not in
 * town), through their actions in order of start.
 *
 * `spotOf` says where the spot of an action is, for an action that comes without a path; `avoid`
 * bends each walk round what stands in its way.
 */
export function buildTrack(citizenId: string, start: Point | null, actions: readonly PublishedAction[], spotOf: (action: PublishedAction) => Point | null = () => null, avoid: Avoid = asItIs): Track {
  const steps: Step[] = start === null ? [] : [{ minute: 0, x: start.x, y: start.y }];
  const activities: Activity[] = [];
  const ordered = actions.map((action, index) => ({ action, index })).sort((a, b) => a.action.startMinute - b.action.startMinute || a.index - b.index);

  for (const { action } of ordered) {
    const at = action.startMinute;
    const here = positionAt(steps, at);
    cutShortAt(steps, at, here);
    const arriveMinute = walkRoute(steps, action, here, routeOf(action, spotOf), avoid);
    activities.push({ startMinute: at, arriveMinute, endMinute: arriveMinute + action.durationMinutes, action });
  }
  return { citizenId, steps, activities };
}

/** The activity under way at a minute: the last one begun. Null before the first. */
function activityAt(activities: readonly Activity[], minute: number): Activity | null {
  let found: Activity | null = null;
  for (const activity of activities) {
    if (activity.startMinute > minute) break;
    found = activity;
  }
  return found;
}

/** The way someone faces at a minute: along the stretch they are on, or the last one they walked. */
function facingAt(steps: readonly Step[], minute: number): Direction {
  for (let index = Math.min(stepIndexAt(steps, minute), steps.length - 2); index >= 0; index -= 1) {
    const from = steps[index];
    const to = steps[index + 1];
    if (from === undefined || to === undefined || to.minute <= from.minute) continue;
    if (to.x !== from.x || to.y !== from.y) return directionOf(to.x - from.x, to.y - from.y);
  }
  return 'se';
}

/**
 * Where a citizen is and what their body shows at a minute of the hour. Null when they are not
 * to be seen. `slow` halves the pace of the walk cycle, for someone who is ill (10.8).
 */
export function poseAt(track: Track, minute: number, slow = false): Pose | null {
  const place = positionAt(track.steps, minute);
  if (place === null) return null;
  const activity = activityAt(track.activities, minute);
  const direction = facingAt(track.steps, minute);
  const cycle = Math.floor((minute * 60 * STEPS_PER_SECOND) / (slow ? 2 : 1)) % WALK_FRAMES;

  if (activity === null || minute >= activity.endMinute) return { ...place, verb: 'walk', moving: false, direction, frame: 0, action: null };
  if (minute < activity.arriveMinute) return { ...place, verb: 'walk', moving: true, direction, frame: cycle, action: activity.action };
  return { ...place, verb: activity.action.verb, moving: false, direction, frame: cycle, action: activity.action };
}

/** Where every spot of the village is: the fixed places of the map, and the buildings a state adds. */
export function spotFinder(places: readonly { id: string; spots: readonly { id: string; x: number; y: number }[] }[]): (action: PublishedAction) => Point | null {
  const spots = new Map<string, Point>();
  for (const place of places) for (const spot of place.spots) spots.set(`${place.id}\u001f${spot.id}`, { x: spot.x, y: spot.y });
  return (action) => spots.get(`${action.placeId}\u001f${action.spotId}`) ?? null;
}

/**
 * The tracks of everyone in an hour. Each begins where the state of the hour puts them, or, when
 * the hour before was played, where that hour left them (`carried`), so nobody jumps at the turn
 * of the hour. Each walk steps round what stands in its way (`avoid`).
 */
export function buildTracks(
  state: Pick<PublishedState, 'citizens'>,
  hour: Pick<PublishedHour, 'actions'>,
  spotOf: (action: PublishedAction) => Point | null = () => null,
  carried: ReadonlyMap<string, Point> = new Map(),
  avoid: Avoid = asItIs,
): Map<string, Track> {
  const actionsOf = new Map<string, PublishedAction[]>();
  for (const action of hour.actions) actionsOf.set(action.citizenId, [...(actionsOf.get(action.citizenId) ?? []), action]);

  const tracks = new Map<string, Track>();
  for (const citizen of state.citizens) {
    if (citizen.status === 'dead') continue;
    const start = carried.get(citizen.id) ?? (citizen.position === null ? null : { x: citizen.position.x, y: citizen.position.y });
    tracks.set(citizen.id, buildTrack(citizen.id, start, actionsOf.get(citizen.id) ?? [], spotOf, avoid));
  }
  // Someone who acts in the hour without being in its state yet: a newcomer walking in.
  for (const [citizenId, actions] of actionsOf) {
    if (!tracks.has(citizenId) && !state.citizens.some((citizen) => citizen.id === citizenId)) tracks.set(citizenId, buildTrack(citizenId, null, actions, spotOf, avoid));
  }
  return tracks;
}

/** Where everyone stands as the hour ends, to carry into the next. */
export function endPositions(tracks: ReadonlyMap<string, Track>): Map<string, Point> {
  const ends = new Map<string, Point>();
  for (const [citizenId, track] of tracks) {
    const place = positionAt(track.steps, MINUTES_PER_HOUR);
    if (place !== null) ends.set(citizenId, place);
  }
  return ends;
}
