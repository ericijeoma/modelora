/**
 * What is under the pointer (MODELORA.md 10.8, 10.9): citizens, the notice board and headstones
 * can be chosen. The nearest thing wins, as it is the one the visitor sees.
 */
import type { Point } from '../iso/projection.ts';
import type { SceneItem, SceneKind } from './scene.ts';

/** The rectangle a drawn thing covers, in the same pixels as the point asked about. */
export type Box = { left: number; top: number; width: number; height: number };

const PICKABLE: ReadonlySet<SceneKind> = new Set<SceneKind>(['citizen', 'noticeboard', 'headstone', 'building']);
/** A small thing is easier to hit than it is to see: its box is widened by this much on every side. */
export const PICK_SLACK = 4;

export function boxHolds(box: Box, point: Point, slack = 0): boolean {
  return point.x >= box.left - slack && point.x <= box.left + box.width + slack && point.y >= box.top - slack && point.y <= box.top + box.height + slack;
}

/**
 * The thing under a point. `items` are in draw order, farthest first; `boxOf` gives the box of a
 * drawn thing, or null for one that is not on show.
 */
export function pickAt(items: readonly SceneItem[], boxOf: (item: SceneItem) => Box | null, point: Point): SceneItem | null {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index];
    if (item === undefined || !PICKABLE.has(item.kind)) continue;
    const box = boxOf(item);
    if (box !== null && boxHolds(box, point, PICK_SLACK)) return item;
  }
  return null;
}
