/**
 * Inside the buildings (HG-3: "a movie has both indoor and outdoor experience").
 *
 * The published map puts every spot of a building in the yard in front of it. The viewer takes
 * the work, seats, stage and beds of a building indoors: whoever is at one of them walks in
 * through the door when their action begins, stays at a place inside the room, and walks out
 * when it ends. Only the entrance and the gathering spots stay outside. All of this is how the
 * scene is shown; what happens, where and when, is the published script's.
 *
 * A room is drawn only while its building is open to view (the director looks at a scene in it,
 * the visitor follows someone in it, or clicks it). Otherwise its roof is on, and whoever is
 * inside is out of sight.
 */
import type { PlaceType } from '@modelora/contracts/published';

import type { Furniture } from '../art/generators/furniture.ts';
import { DOOR_SHARES, type Doorway } from '../art/painter.ts';
import { ROOM_TYPES, type RoomType } from '../art/keys.ts';
import type { Point } from '../iso/projection.ts';
import type { Footprint } from './depth.ts';
import { aroundObstacles, clearanceOf, obstaclesOf, type Obstacle } from './obstacles.ts';

/** The kinds of spot that are indoors when their place is a building. */
const INDOOR_SPOT_KINDS: ReadonlySet<string> = new Set(['work', 'seat', 'stage', 'notice', 'bed']);
/** How long, in town minutes, walking in through the door or out of it takes. */
export const DOORWAY_MINUTES = 0.6;

export type Room = {
  placeId: string;
  type: RoomType;
  footprint: Footprint;
  /** The point just inside the door, in tiles. */
  door: Point;
  /** The point just outside the door, on the side of the entrance. */
  outside: Point;
  /** Where the door is drawn: the wall the entrance is at, and how far along it (D-075). */
  doorway: Doorway;
  furniture: { name: Furniture; at: Point }[];
  /** Where people stand or sit inside, the most visible first. */
  slots: Point[];
  /** The spots of the place that are indoors, by id, with the slot each leads to. */
  indoor: ReadonlyMap<string, Point>;
  /** The way from just inside the door to each slot, round the furniture (D-076), by `slotKey`. */
  routes: ReadonlyMap<string, readonly Point[]>;
};

/** How a slot is looked up among the routes of its room. */
const slotKey = (slot: Point): string => `${String(slot.x)},${String(slot.y)}`;

export type RoomPlace = {
  id: string;
  type: PlaceType;
  state: string;
  geometry: Footprint & { form: string; spots: readonly { id: string; kind: string; x: number; y: number }[] };
};

export function isRoomType(type: string): type is RoomType {
  return (ROOM_TYPES as readonly string[]).includes(type);
}

/** What stands in the middle of the floor, and against the back wall, by the type of room. */
const LAYOUT: Readonly<Record<RoomType, { middle: Furniture; wall: Furniture[] }>> = {
  tavern: { middle: 'table', wall: ['counter', 'barrel'] },
  library: { middle: 'desk', wall: ['chest'] },
  school: { middle: 'desk', wall: ['chest'] },
  studio: { middle: 'easel', wall: ['chest'] },
  workshop: { middle: 'workbench', wall: ['anvil', 'barrel'] },
  infirmary: { middle: 'bed', wall: ['chest'] },
  town_hall: { middle: 'longtable', wall: ['chest'] },
  house_hall: { middle: 'longtable', wall: ['barrel'] },
  home: { middle: 'table', wall: ['bed', 'chest'] },
};

const inside = (box: Footprint, point: Point): Point => ({
  x: Math.min(box.x + box.width - 0.65, Math.max(box.x - 0.35, point.x)),
  y: Math.min(box.y + box.height - 0.65, Math.max(box.y - 0.35, point.y)),
});

/** The place's entrance: its entrance spot, or the middle of its front when it has none. */
function entranceOf(geometry: Footprint & Pick<RoomPlace['geometry'], 'spots'>): Point {
  const entrance = geometry.spots.find((spot) => spot.kind === 'entrance');
  return entrance === undefined ? { x: geometry.x + (geometry.width - 1) / 2, y: geometry.y + geometry.height } : { x: entrance.x, y: entrance.y };
}

/** How far inside a wall the point just inside a door is, and how far out the point just outside it. */
const STEP_IN = 0.35;
const STEP_OUT = 0.4;

/**
 * Where a building's door is (D-075): on the wall its entrance is beyond, as near the entrance as
 * a whole door can be. Shares run along a wall from the first corner of its name (see `Wall`);
 * the edges of a footprint are half a tile out from the middles of its tiles.
 */
export function doorwayOf(geometry: Footprint & Pick<RoomPlace['geometry'], 'spots'>): Doorway {
  const box: Footprint = { x: geometry.x, y: geometry.y, width: geometry.width, height: geometry.height };
  const entrance = entranceOf(geometry);
  const along = (entrance.x - (box.x - 0.5)) / box.width;
  const down = (box.y + box.height - 0.5 - entrance.y) / box.height;
  const share = (value: number): number => Math.round(Math.min(DOOR_SHARES.max, Math.max(DOOR_SHARES.min, value)) * 100) / 100;
  if (entrance.y >= box.y + box.height) return { wall: 'ws', share: share(along) };
  if (entrance.x >= box.x + box.width) return { wall: 'se', share: share(down) };
  if (entrance.y < box.y) return { wall: 'ne', share: share(along) };
  if (entrance.x < box.x) return { wall: 'wn', share: share(down) };
  // An entrance on the footprint itself: the door goes in the left front wall.
  return { wall: 'ws', share: share(along) };
}

/** The points just inside and just outside a door, in tiles: whoever goes in or out passes through it. */
export function thresholdOf(box: Footprint, doorway: Doorway): { door: Point; outside: Point } {
  const acrossX = box.x - 0.5 + doorway.share * box.width;
  const downY = box.y + box.height - 0.5 - doorway.share * box.height;
  const front = box.y + box.height - 0.5;
  const right = box.x + box.width - 0.5;
  const back = box.y - 0.5;
  const left = box.x - 0.5;
  switch (doorway.wall) {
    case 'ws':
      return { door: { x: acrossX, y: front - STEP_IN }, outside: { x: acrossX, y: front + STEP_OUT } };
    case 'se':
      return { door: { x: right - STEP_IN, y: downY }, outside: { x: right + STEP_OUT, y: downY } };
    case 'ne':
      return { door: { x: acrossX, y: back + STEP_IN }, outside: { x: acrossX, y: back - STEP_OUT } };
    case 'wn':
      return { door: { x: left + STEP_IN, y: downY }, outside: { x: left - STEP_OUT, y: downY } };
  }
}

/** The room of a place, when the place is a finished building one can look into. */
export function roomOf(place: RoomPlace): Room | null {
  if (place.geometry.form !== 'building' || !isRoomType(place.type) || place.state.startsWith('construction')) return null;
  const box: Footprint = { x: place.geometry.x, y: place.geometry.y, width: place.geometry.width, height: place.geometry.height };
  const layout = LAYOUT[place.type];
  const furniture: Room['furniture'] = [];
  const slots: Point[] = [];

  // Pieces in the middle of the floor, on every other tile, leaving the back row for the walls.
  for (let i = 1; i <= Math.max(1, box.width - 2); i += 2) {
    for (let j = 1; j <= Math.max(1, box.height - 2); j += 2) {
      const at = { x: box.x + Math.min(i, box.width - 1), y: box.y + Math.min(j, box.height - 1) };
      furniture.push({ name: layout.middle, at });
      // People stand on the near sides of a piece first, where nothing hides them, then the far sides.
      slots.push({ x: at.x + 0.75, y: at.y }, { x: at.x, y: at.y + 0.75 });
    }
  }
  for (const piece of furniture.slice()) slots.push({ x: piece.at.x - 0.75, y: piece.at.y }, { x: piece.at.x, y: piece.at.y - 0.75 });
  // Against the back walls: the first pieces along one, the rest along the other.
  layout.wall.forEach((name, index) => {
    furniture.push({ name, at: index % 2 === 0 ? { x: box.x + Math.floor(box.width / 2), y: box.y } : { x: box.x, y: box.y + Math.floor(box.height / 2) } });
  });

  const spots = place.geometry.spots;
  const doorway = doorwayOf(place.geometry);
  const { door, outside } = thresholdOf(box, doorway);
  const pieces = obstaclesOf(furniture.map((piece) => ({ kind: 'prop', art: `furn.${piece.name}`, at: piece.at })));
  const held = placesToStand(box, slots, pieces);
  const indoor = new Map<string, Point>();
  let next = 0;
  for (const spot of spots) {
    if (!INDOOR_SPOT_KINDS.has(spot.kind)) continue;
    const slot = held[next % Math.max(1, held.length)] ?? door;
    indoor.set(spot.id, slot);
    next += 1;
  }
  // From the door to each place, round the furniture, never through a wall.
  const routes = new Map([...held, door].map((slot) => [slotKey(slot), aroundObstacles([door, slot], pieces, (point) => !onFloor({ footprint: box }, point))] as const));
  return { placeId: place.id, type: place.type, footprint: box, door, outside, doorway, furniture, slots: held, indoor, routes };
}

/** How far apart two places to stand in a room are kept, in tiles. */
const SLOT_SPACING = 0.45;

/**
 * Where people stand in a room (D-076): the places beside the furniture first, then any floor left
 * clear on a half-tile grid, the nearest the viewer first; none on a piece of furniture, none on
 * another place.
 */
function placesToStand(box: Footprint, beside: readonly Point[], pieces: readonly Obstacle[]): Point[] {
  const grid: Point[] = [];
  for (let x = box.x - 0.25; x <= box.x + box.width - 0.75; x += 0.5) for (let y = box.y - 0.25; y <= box.y + box.height - 0.75; y += 0.5) grid.push({ x, y });
  grid.sort((a, b) => b.x + b.y - (a.x + a.y) || b.x - a.x);
  const clear = (point: Point): boolean => pieces.every((piece) => Math.hypot(point.x - piece.x, point.y - piece.y) >= clearanceOf(piece));
  const candidates = [...beside.map((slot) => inside(box, slot)), ...grid];
  const held: Point[] = [];
  for (const point of candidates) {
    if (clear(point) && held.every((other) => Math.hypot(point.x - other.x, point.y - other.y) >= SLOT_SPACING)) held.push(point);
  }
  if (held.length > 0) return held;
  // A room its furniture fills: the one place farthest from every piece.
  const room = (point: Point): number => Math.min(...pieces.map((piece) => Math.hypot(point.x - piece.x, point.y - piece.y) - clearanceOf(piece)));
  const best = candidates.toSorted((a, b) => room(b) - room(a))[0];
  return best === undefined ? [] : [best];
}

/** Whether a point is on the floor of a room: inside its walls. */
export function onFloor(room: Pick<Room, 'footprint'>, point: Point): boolean {
  const box = room.footprint;
  return point.x > box.x - 0.5 && point.x < box.x + box.width - 0.5 && point.y > box.y - 0.5 && point.y < box.y + box.height - 0.5;
}

function lerp(from: Point, to: Point, share: number): Point {
  return { x: from.x + (to.x - from.x) * share, y: from.y + (to.y - from.y) * share };
}

/**
 * Where someone at an indoor spot is, `share` of the way from the spot in the yard (0) to their
 * place inside (1): to the door, through it, then across the floor round the furniture.
 */
export function wayIn(room: Room, from: Point, slot: Point, share: number): Point {
  const k = Math.min(1, Math.max(0, share));
  if (k < 1 / 3) return lerp(from, room.outside, k * 3);
  if (k < 2 / 3) return lerp(room.outside, room.door, (k - 1 / 3) * 3);
  return along(room.routes.get(slotKey(slot)) ?? [room.door, slot], (k - 2 / 3) * 3);
}

/** The point a share of the way along a way of several stretches, by length. */
function along(way: readonly Point[], share: number): Point {
  const stretches = way.slice(1).map((point, index) => ({ from: way[index] ?? point, to: point }));
  const total = stretches.reduce((sum, { from, to }) => sum + Math.hypot(to.x - from.x, to.y - from.y), 0);
  let left = share * total;
  for (const { from, to } of stretches) {
    const length = Math.hypot(to.x - from.x, to.y - from.y);
    if (left <= length && length > 0) return lerp(from, to, left / length);
    left -= length;
  }
  return way.at(-1) ?? { x: 0, y: 0 };
}

/** How far in someone is, 0 to 1, from the minute of their action: in at its start, out at its end. */
export function inwardShare(minute: number, arriveMinute: number, endMinute: number, doorway = DOORWAY_MINUTES): number {
  if (minute < arriveMinute || minute >= endMinute) return 0;
  return Math.min(1, (minute - arriveMinute) / doorway, (endMinute - minute) / doorway);
}
