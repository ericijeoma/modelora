/**
 * Depth order (MODELORA.md 10.8, S7.10): things are drawn by tile row, then column, so that what
 * is nearer covers what is farther. A building covers several tiles, so it is ordered by its
 * nearest corner, and whoever stands in front of one of its sides is drawn after it.
 */
import { depthOf, type Point } from '../iso/projection.ts';

export type Footprint = { x: number; y: number; width: number; height: number };

export type Drawable<T> =
  | { kind: 'point'; at: Point; item: T }
  /** `reach` is how many tiles to either side the picture of the box may cover. */
  | { kind: 'box'; footprint: Footprint; item: T }
  /**
   * The floor and back walls of a building seen inside: drawn before everyone on its floor and
   * after everyone behind its back walls.
   */
  | { kind: 'room'; footprint: Footprint; item: T };

const corner = (box: Footprint): Point => ({ x: box.x + box.width - 1, y: box.y + box.height - 1 });

/** Whether a point outside a box stands on its near side: past its far column or its far row. */
export function inFrontOf(at: Point, box: Footprint): boolean {
  const near = corner(box);
  return at.x > near.x || at.y > near.y;
}

/** The back walls of a room stand about four rows of tiles tall on the screen. */
const ROOM_REACH = 4;

/** Whether a point outside a box stands behind one of its back walls: before its first column or its first row. */
export function behind(at: Point, box: Footprint): boolean {
  return at.x < box.x - 0.5 || at.y < box.y - 0.5;
}

/** The key a room is drawn at: just before the nearest point of its floor. */
const roomKey = (box: Footprint): number => depthOf({ x: box.x - 0.5, y: box.y - 0.5 }) - 0.5;

/** A building's or room's tiles and key, worked out once a frame, not once for every person near it. */
type Near = { key: number; x0: number; y0: number; x1: number; y1: number };

const nearOf = (box: Footprint, key: number): Near => ({ key, x0: box.x, y0: box.y, x1: box.x + box.width - 1, y1: box.y + box.height - 1 });

/** Whether a point lies more than `reach` tiles away from a box's tiles, on some side. */
function beyond(near: Near, x: number, y: number, reach: number): boolean {
  return x < near.x0 - reach || y < near.y0 - reach || x > near.x1 + reach || y > near.y1 + reach;
}

/** The depth key of a point, moved before a room whose back walls it stands behind, and after a building it stands in front of. */
function pointKey(at: Point, rooms: readonly Near[], boxes: readonly Near[]): number {
  const { x, y } = at;
  let key = depthOf(at);
  for (const room of rooms) {
    // Behind the back walls of an open room, beside it: drawn before the room, so its walls hide them.
    if (key < room.key || beyond(room, x, y, ROOM_REACH)) continue;
    if (x < room.x0 - 0.5 || y < room.y0 - 0.5) key = room.key - 0.25;
  }
  for (const box of boxes) {
    // Beside a long building, a nearer point can sit on an earlier row than the building's corner.
    if (key > box.key || beyond(box, x, y, 2)) continue;
    if (x > box.x1 || y > box.y1) key = box.key + 0.5;
  }
  return key;
}

/** The depth key of each thing, in the order given. A greater key is drawn later. */
export function depthKeys<T>(drawables: readonly Drawable<T>[]): number[] {
  const boxes: Near[] = [];
  const rooms: Near[] = [];
  for (const drawable of drawables) {
    if (drawable.kind === 'box') boxes.push(nearOf(drawable.footprint, depthOf(corner(drawable.footprint))));
    else if (drawable.kind === 'room') rooms.push(nearOf(drawable.footprint, roomKey(drawable.footprint)));
  }
  return drawables.map((drawable) => {
    if (drawable.kind === 'box') return depthOf(corner(drawable.footprint));
    if (drawable.kind === 'room') return roomKey(drawable.footprint);
    return pointKey(drawable.at, rooms, boxes);
  });
}

/**
 * The draw order of a frame, with the scenery keyed once (D-077): what stands still for the hour is
 * keyed when it is set, and only what moves (people, as points) each frame. The order is the one
 * `inDrawOrder` gives the scenery followed by the movers.
 */
export function drawOrderFor<T>(scenery: readonly Drawable<T>[]): (movers: readonly (Drawable<T> & { kind: 'point' })[]) => T[] {
  const boxes: Near[] = [];
  const rooms: Near[] = [];
  for (const drawable of scenery) {
    if (drawable.kind === 'box') boxes.push(nearOf(drawable.footprint, depthOf(corner(drawable.footprint))));
    else if (drawable.kind === 'room') rooms.push(nearOf(drawable.footprint, roomKey(drawable.footprint)));
  }
  const keys = depthKeys(scenery);
  const fixed = scenery.map((drawable, index) => ({ item: drawable.item, key: keys[index] ?? 0, index }));
  return (movers) => {
    const moving = movers.map((mover, index) => ({ item: mover.item, key: pointKey(mover.at, rooms, boxes), index: fixed.length + index }));
    return [...fixed, ...moving].sort((a, b) => a.key - b.key || a.index - b.index).map((entry) => entry.item);
  };
}

/** The things in the order to draw them: farthest first. Equal depths keep the order given. */
export function inDrawOrder<T>(drawables: readonly Drawable<T>[]): T[] {
  const keys = depthKeys(drawables);
  return drawables
    .map((drawable, index) => ({ item: drawable.item, key: keys[index] ?? 0, index }))
    .sort((a, b) => a.key - b.key || a.index - b.index)
    .map((entry) => entry.item);
}
