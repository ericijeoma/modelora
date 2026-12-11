// S7.15, S7.20: choosing a citizen, the notice board, a headstone or (since HG-3) a building with the pointer.
import { describe, expect, it } from 'vitest';

import { PICK_SLACK, boxHolds, pickAt, type Box } from './pick.ts';
import type { SceneItem, SceneKind } from './scene.ts';

const item = (id: string, kind: SceneKind): SceneItem => ({ id, kind, art: 'prop.well', options: {}, at: { x: 0, y: 0 } });

describe('picking (10.8, 10.9)', () => {
  const boxes: Record<string, Box> = {
    far: { left: 100, top: 100, width: 24, height: 40 },
    near: { left: 110, top: 110, width: 24, height: 40 },
    board: { left: 300, top: 100, width: 30, height: 30 },
    stone: { left: 400, top: 100, width: 16, height: 20 },
    hall: { left: 0, top: 0, width: 500, height: 300 },
  };
  const items = [item('hall', 'building'), item('far', 'citizen'), item('board', 'noticeboard'), item('stone', 'headstone'), item('near', 'citizen'), item('hidden', 'citizen')];
  const boxOf = (found: SceneItem): Box | null => boxes[found.id] ?? null;

  it('picks the nearest of the things under the pointer', () => {
    // Both citizens cover this point; the one drawn later is the one in front.
    expect(pickAt(items, boxOf, { x: 115, y: 120 })?.id).toBe('near');
    expect(pickAt(items, boxOf, { x: 102, y: 102 })?.id).toBe('far');
  });

  it('picks the notice board and headstones, and a building where nothing nearer stands (HG-3: a click looks inside)', () => {
    expect(pickAt(items, boxOf, { x: 310, y: 110 })?.id).toBe('board');
    expect(pickAt(items, boxOf, { x: 405, y: 105 })?.id).toBe('stone');
    expect(pickAt(items, boxOf, { x: 250, y: 250 })?.id).toBe('hall');
    expect(pickAt(items, boxOf, { x: 600, y: 250 })).toBeNull();
    expect(pickAt([item('folk', 'folk'), item('tree', 'prop'), item('gate', 'landmark')], () => boxes.hall ?? null, { x: 10, y: 10 })).toBeNull();
  });

  it('gives a little slack round a small thing, and no more: past it is the building behind', () => {
    expect(pickAt(items, boxOf, { x: 400 - PICK_SLACK, y: 100 })?.id).toBe('stone');
    expect(pickAt(items, boxOf, { x: 400 - PICK_SLACK - 1, y: 100 })?.id).toBe('hall');
    expect(pickAt(items, boxOf, { x: 416 + PICK_SLACK, y: 120 + PICK_SLACK })?.id).toBe('stone');
    expect(pickAt(items, boxOf, { x: 416 + PICK_SLACK + 1, y: 120 })?.id).toBe('hall');
    expect(pickAt(items, boxOf, { x: 405, y: 120 + PICK_SLACK + 1 })?.id).toBe('hall');
    expect(pickAt(items, boxOf, { x: 405, y: 100 - PICK_SLACK - 1 })?.id).toBe('hall');
  });

  it('picks nothing where nothing is, and skips what is not on show', () => {
    expect(pickAt([], boxOf, { x: 0, y: 0 })).toBeNull();
    expect(pickAt([item('hidden', 'citizen')], boxOf, { x: 0, y: 0 })).toBeNull();
  });

  it('knows whether a box holds a point', () => {
    const box = { left: 10, top: 20, width: 30, height: 40 };
    expect(boxHolds(box, { x: 10, y: 20 })).toBe(true);
    expect(boxHolds(box, { x: 40, y: 60 })).toBe(true);
    expect(boxHolds(box, { x: 9.9, y: 30 })).toBe(false);
    expect(boxHolds(box, { x: 40.1, y: 30 })).toBe(false);
    expect(boxHolds(box, { x: 20, y: 19.9 })).toBe(false);
    expect(boxHolds(box, { x: 20, y: 60.1 })).toBe(false);
    expect(boxHolds(box, { x: 8, y: 62 }, 2)).toBe(true);
  });
});
