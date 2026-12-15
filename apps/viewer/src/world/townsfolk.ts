/**
 * Townsfolk (MODELORA.md 10.9): small anonymous figures, as many at each place as the published
 * crowd counts say. Where each stands is decided by the place and the hour alone, so the same
 * hour always shows the same crowd.
 */
import type { PublishedAmbient, PublishedPlaceGeometry } from '@modelora/contracts/published';

import type { Wall } from '../art/painter.ts';
import type { Point } from '../iso/projection.ts';
import { doorwayOf } from './interiors.ts';
import { randomOf } from './random.ts';

/** No more than this many are drawn in all, whatever the counts say (10.12). */
export const MAX_TOWNSFOLK = 200;
export const TOWNSFOLK_VARIANTS = 12;

export type Townsperson = { id: string; placeId: string; x: number; y: number; variant: number; phase: number };

type Crowd = PublishedAmbient['crowds'][number];

/**
 * How many to draw at each place: the counts as published while they fit, and otherwise each
 * place's fair share of the limit, largest crowds first, never more than its count.
 */
export function allotCrowds(crowds: readonly Crowd[], limit = MAX_TOWNSFOLK): Map<string, number> {
  const total = crowds.reduce((sum, crowd) => sum + crowd.count, 0);
  const allotted = new Map<string, number>();
  if (total <= limit) {
    for (const crowd of crowds) allotted.set(crowd.placeId, (allotted.get(crowd.placeId) ?? 0) + crowd.count);
    return allotted;
  }
  let left = limit;
  const ordered = [...crowds].sort((a, b) => b.count - a.count || (a.placeId < b.placeId ? -1 : 1));
  for (const crowd of ordered) {
    const share = Math.min(left, Math.floor((crowd.count * limit) / total));
    allotted.set(crowd.placeId, (allotted.get(crowd.placeId) ?? 0) + share);
    left -= share;
  }
  // What rounding down left over goes to the largest crowds that can still take one.
  for (const crowd of ordered) {
    if (left === 0) break;
    const has = allotted.get(crowd.placeId) ?? 0;
    if (has < crowd.count) {
      allotted.set(crowd.placeId, has + 1);
      left -= 1;
    }
  }
  return allotted;
}

/** The row of tiles outside each wall of a building, as a point along it (`along`, 0 to 1) and a little way out (`out`, 0 to 1). */
const OUTSIDE: Readonly<Record<Wall, (place: PublishedPlaceGeometry, along: number, out: number) => Point>> = {
  ws: (place, along, out) => ({ x: place.x + along * (place.width - 1), y: place.y + place.height + out * 0.8 }),
  se: (place, along, out) => ({ x: place.x + place.width + out * 0.8, y: place.y + along * (place.height - 1) }),
  ne: (place, along, out) => ({ x: place.x + along * (place.width - 1), y: place.y - 1 - out * 0.8 }),
  wn: (place, along, out) => ({ x: place.x - 1 - out * 0.8, y: place.y + along * (place.height - 1) }),
};

/**
 * Where the townsfolk of a place stand. On open ground they spread over it; at a building they
 * gather outside the wall its door is in, where its yard is (D-076), since nobody is drawn inside
 * a wall.
 */
function standingPlace(place: PublishedPlaceGeometry, random: () => number): Point {
  if (place.form === 'building') {
    const along = random();
    return OUTSIDE[doorwayOf(place).wall](place, along, random());
  }
  return { x: place.x + random() * (place.width - 1), y: place.y + random() * (place.height - 1) };
}

/** How many places a townsperson is offered before they are left out for having nowhere clear to stand. */
const TRIES = 12;

/**
 * The townsfolk of an hour. `extra` adds to a place's count: the crowd a mood brings to the square.
 * Each stands only where `clear` says the ground is clear: not in a building, the water, or a tree
 * (D-076); one who finds nowhere clear is not drawn.
 */
export function townsfolkOf(crowds: readonly Crowd[], places: readonly PublishedPlaceGeometry[], seed: string, extra: ReadonlyMap<string, number> = new Map(), clear: (point: Point) => boolean = () => true): Townsperson[] {
  const counts = new Map<string, number>();
  for (const crowd of crowds) counts.set(crowd.placeId, (counts.get(crowd.placeId) ?? 0) + crowd.count);
  for (const [placeId, count] of extra) counts.set(placeId, (counts.get(placeId) ?? 0) + count);
  const known = new Map(places.map((place) => [place.id, place]));
  const drawable = [...counts].filter(([placeId, count]) => known.has(placeId) && count > 0).map(([placeId, count]) => ({ placeId, count }));
  const allotted = allotCrowds(drawable);

  const folk: Townsperson[] = [];
  for (const { placeId } of drawable) {
    const place = known.get(placeId);
    if (place === undefined) continue;
    const random = randomOf(`${seed}:${placeId}`);
    const count = allotted.get(placeId) ?? 0;
    for (let index = 0; index < count; index += 1) {
      // Offered again only when the first place is not clear, so whoever stood clear stands where they always did.
      let at = standingPlace(place, random);
      for (let tries = 1; tries < TRIES && !clear(at); tries += 1) at = standingPlace(place, random);
      const [variant, phase] = [Math.floor(random() * TOWNSFOLK_VARIANTS), random()];
      if (clear(at)) folk.push({ id: `${placeId}#${String(index)}`, placeId, x: at.x, y: at.y, variant, phase });
    }
  }
  return folk;
}

/** How many townsfolk stand within a distance, in tiles, of a place on the map: what the crowd murmur follows (10.3). */
export function townsfolkNear(folk: readonly Townsperson[], centre: Point, radius: number): number {
  return folk.filter((person) => Math.hypot(person.x - centre.x, person.y - centre.y) <= radius).length;
}
