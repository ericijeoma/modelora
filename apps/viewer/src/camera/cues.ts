/**
 * What the director is told each frame besides the hints (D-077): the told scenes the bubbles are
 * saying or waiting to say and where their people are, where the people of each hint are now, and
 * where people are gathered. Pure: the page and the tests give it the frame.
 */
import type { PublishedHint, PublishedScene } from '@modelora/contracts/published';

import type { Point } from '../iso/projection.ts';
import { compareText } from '../order.ts';
import type { Crowd, Talk } from './director.ts';

/** How far from its middle a gathering is counted, in tiles: well inside one shot at the usual zoom. */
export const CROWD_RADIUS = 6;
/** No more gatherings than this are offered: enough to move on to another. */
const MOST_CROWDS = 5;

/** The middle of where some citizens are now, leaving out any not to be found. Null when none is. */
export function middleOf(citizenIds: readonly string[], positions: ReadonlyMap<string, Point>): Point | null {
  const found = citizenIds.flatMap((id) => {
    const at = positions.get(id);
    return at === undefined ? [] : [at];
  });
  if (found.length === 0) return null;
  return { x: found.reduce((sum, at) => sum + at.x, 0) / found.length, y: found.reduce((sum, at) => sum + at.y, 0) / found.length };
}

/** A told scene as the bubbles hold it: being said, or waiting for its speakers to be in sight. */
export type Pending = { scene: PublishedScene; speaking: boolean };

/** The told scenes to go to, in the order given, each where its people are now; one whose people are all gone is left out. */
export function talkOf(pending: readonly Pending[], positions: ReadonlyMap<string, Point>): Talk[] {
  return pending.flatMap(({ scene, speaking }) => {
    const target = middleOf(scene.participantIds, positions);
    return target === null ? [] : [{ sceneId: scene.id, score: scene.score, placeId: scene.placeId, target, speaking }];
  });
}

/** Where the people of a hint are now. */
export function whereNowOf(positions: ReadonlyMap<string, Point>): (hint: PublishedHint) => Point | null {
  return (hint) => middleOf(hint.citizenIds, positions);
}

/** The building most of some people are in, when most of them are in one; else null (out of doors). */
function buildingOf(ids: readonly string[], indoors: ReadonlyMap<string, string>): string | null {
  const counts = new Map<string, number>();
  for (const id of ids) {
    const placeId = indoors.get(id);
    if (placeId !== undefined) counts.set(placeId, (counts.get(placeId) ?? 0) + 1);
  }
  const [placeId, count] = [...counts].sort(([a, x], [b, y]) => y - x || compareText(a, b))[0] ?? [null, 0];
  return count * 2 > ids.length ? placeId : null;
}

/**
 * Where people are gathered, most first: round each citizen, everyone within `CROWD_RADIUS`, in
 * the street or inside a building (`indoors`: the building each citizen inside one is in, so the
 * camera can look in); then the largest gatherings that do not overlap. Each is named by the one it
 * is gathered round, the first by id of those round whom as many are gathered, so that it keeps
 * its name from frame to frame.
 */
export function crowdsOf(positions: ReadonlyMap<string, Point>, indoors: ReadonlyMap<string, string> = new Map()): Crowd[] {
  const everyone = [...positions].sort(([a], [b]) => compareText(a, b));
  // By squares of the radius, so that only those in the squares round someone are looked at.
  const squares = new Map<string, [string, Point][]>();
  const squareOf = (at: Point, dx = 0, dy = 0): string => `${String(Math.floor(at.x / CROWD_RADIUS) + dx)},${String(Math.floor(at.y / CROWD_RADIUS) + dy)}`;
  for (const entry of everyone) squares.set(squareOf(entry[1]), [...(squares.get(squareOf(entry[1])) ?? []), entry]);
  const near = (at: Point): [string, Point][] =>
    [-1, 0, 1]
      .flatMap((dx) => [-1, 0, 1].flatMap((dy) => squares.get(squareOf(at, dx, dy)) ?? []))
      .filter(([, other]) => Math.hypot(other.x - at.x, other.y - at.y) <= CROWD_RADIUS)
      .sort(([a], [b]) => compareText(a, b));
  const gatherings = everyone.map(([id, at]) => ({ id, at, members: near(at) })).sort((a, b) => b.members.length - a.members.length);
  const crowds: Crowd[] = [];
  for (const { id, at, members } of gatherings) {
    if (crowds.length === MOST_CROWDS) break;
    if (crowds.some((crowd) => Math.hypot(crowd.target.x - at.x, crowd.target.y - at.y) <= CROWD_RADIUS)) continue;
    const target = { x: members.reduce((sum, [, member]) => sum + member.x, 0) / members.length, y: members.reduce((sum, [, member]) => sum + member.y, 0) / members.length };
    crowds.push({ key: id, count: members.length, target, placeId: buildingOf(members.map(([memberId]) => memberId), indoors) });
  }
  return crowds;
}
