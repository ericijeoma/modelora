// S7.10: ground, buildings and props are drawn in the right depth order.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { behind, depthKeys, drawOrderFor, inDrawOrder, inFrontOf, type Drawable } from './depth.ts';

const point = (name: string, x: number, y: number): Drawable<string> => ({ kind: 'point', at: { x, y }, item: name });
const box = (name: string, x: number, y: number, width: number, height: number): Drawable<string> => ({ kind: 'box', footprint: { x, y, width, height }, item: name });

describe('depth order (S7.10, 10.8)', () => {
  it('draws by tile row, then by column: what is nearer is drawn later', () => {
    expect(inDrawOrder([point('near', 5, 5), point('far', 2, 2), point('middle', 4, 3)])).toEqual(['far', 'middle', 'near']);
    // The same row: the greater column later.
    expect(inDrawOrder([point('right', 4, 2), point('left', 2, 4), point('centre', 3, 3)])).toEqual(['left', 'centre', 'right']);
    // Between tiles, too.
    expect(inDrawOrder([point('b', 3.6, 3), point('a', 3.5, 3)])).toEqual(['a', 'b']);
  });

  it('keeps the order given for things at the same place', () => {
    expect(inDrawOrder([point('first', 3, 3), point('second', 3, 3), point('third', 3, 3)])).toEqual(['first', 'second', 'third']);
    expect(inDrawOrder([])).toEqual([]);
  });

  it('draws a building by its nearest corner', () => {
    // A 3 by 2 building at (10, 10): its nearest tile is (12, 11).
    const hall = box('hall', 10, 10, 3, 2);
    expect(inDrawOrder([point('in front', 12, 12), hall, point('behind', 11, 9)])).toEqual(['behind', 'hall', 'in front']);
    expect(inDrawOrder([hall, point('far behind', 5, 5)])).toEqual(['far behind', 'hall']);
  });

  it('draws whoever stands beside the far end of a long building after it', () => {
    // A long workshop, 9 by 3, at (9, 51). Someone at its east end stands on an earlier row than its nearest corner.
    const workshop = box('workshop', 9, 51, 9, 3);
    const east = point('at the east end', 18, 51);
    const south = point('at the south side', 9, 54);
    expect(inFrontOf({ x: 18, y: 51 }, { x: 9, y: 51, width: 9, height: 3 })).toBe(true);
    expect(inFrontOf({ x: 9, y: 54 }, { x: 9, y: 51, width: 9, height: 3 })).toBe(true);
    expect(inDrawOrder([east, workshop])).toEqual(['workshop', 'at the east end']);
    expect(inDrawOrder([south, workshop])).toEqual(['workshop', 'at the south side']);
    // Someone behind it stays behind it.
    expect(inFrontOf({ x: 12, y: 50 }, { x: 9, y: 51, width: 9, height: 3 })).toBe(false);
    expect(inDrawOrder([workshop, point('behind', 12, 50)])).toEqual(['behind', 'workshop']);
    expect(inDrawOrder([workshop, point('west of it', 8, 52)])).toEqual(['west of it', 'workshop']);
  });

  it('leaves alone whoever is too far from a building for their pictures to touch', () => {
    const workshop = box('workshop', 9, 51, 9, 3);
    // Far to the east, on an early row: in front by the rule, but nowhere near.
    const [, far] = depthKeys([workshop, point('far', 40, 10)]);
    expect(far).toBe((40 + 10) * 1000 + 40);
  });

  it('orders two buildings by their nearest corners', () => {
    expect(inDrawOrder([box('near', 10, 20, 4, 4), box('far', 10, 10, 4, 4)])).toEqual(['far', 'near']);
  });

  it('always draws a building before whoever stands in front of one of its near sides', () => {
    fc.assert(
      fc.property(
        fc.record({ x: fc.integer({ min: 2, max: 40 }), y: fc.integer({ min: 2, max: 40 }), width: fc.integer({ min: 1, max: 10 }), height: fc.integer({ min: 1, max: 10 }) }),
        fc.double({ min: -2, max: 12, noNaN: true }),
        fc.double({ min: -2, max: 12, noNaN: true }),
        (footprint, dx, dy) => {
          const at = { x: footprint.x + dx, y: footprint.y + dy };
          const inside = at.x > footprint.x - 1 && at.x < footprint.x + footprint.width && at.y > footprint.y - 1 && at.y < footprint.y + footprint.height;
          fc.pre(!inside);
          const near = Math.abs(dx) <= footprint.width + 1 && Math.abs(dy) <= footprint.height + 1 && dx >= -2 && dy >= -2 && at.x <= footprint.x + footprint.width + 1 && at.y <= footprint.y + footprint.height + 1;
          fc.pre(near);
          const order = inDrawOrder<string>([{ kind: 'point', at, item: 'person' }, { kind: 'box', footprint, item: 'building' }]);
          const front = at.x > footprint.x + footprint.width - 1 || at.y > footprint.y + footprint.height - 1;
          expect(order).toEqual(front ? ['building', 'person'] : ['person', 'building']);
        },
      ),
    );
  });

  it('draws an open room after everyone behind its back walls and before everyone on its floor (HG-3)', () => {
    const room = { x: 10, y: 10, width: 4, height: 3 };
    const order = inDrawOrder<string>([
      { kind: 'point', at: { x: 12, y: 11 }, item: 'inside' },
      { kind: 'room', footprint: room, item: 'room' },
      { kind: 'point', at: { x: 8, y: 12 }, item: 'behind-left' },
      { kind: 'point', at: { x: 12, y: 8 }, item: 'behind-right' },
      { kind: 'point', at: { x: 15, y: 11 }, item: 'in-front' },
      { kind: 'point', at: { x: 2, y: 30 }, item: 'far-away' },
    ]);
    const at = (name: string): number => order.indexOf(name);
    expect(at('behind-left')).toBeLessThan(at('room'));
    expect(at('behind-right')).toBeLessThan(at('room'));
    expect(at('inside')).toBeGreaterThan(at('room'));
    expect(at('in-front')).toBeGreaterThan(at('room'));
    // Someone far from the room keeps their own place in the order.
    expect(depthKeys([{ kind: 'point', at: { x: 2, y: 30 }, item: 'far-away' }, { kind: 'room', footprint: room, item: 'room' }])[0]).toBe(depthKeys([{ kind: 'point', at: { x: 2, y: 30 }, item: 'far-away' }])[0]);
    expect(behind({ x: 9, y: 11 }, room)).toBe(true);
    expect(behind({ x: 10, y: 10 }, room)).toBe(false);
  });
});

describe('the draw order with its scenery keyed once (D-077)', () => {
  it('draws exactly as keying everything every frame would, for any scenery and anyone in it', () => {
    const tile = fc.integer({ min: 0, max: 30 });
    const box = fc.record({ x: tile, y: tile, width: fc.integer({ min: 1, max: 6 }), height: fc.integer({ min: 1, max: 6 }) });
    const point = fc.record({ x: fc.double({ min: -2, max: 32, noNaN: true }), y: fc.double({ min: -2, max: 32, noNaN: true }) });
    const still = fc.oneof(
      point.map((at): Drawable<string> => ({ kind: 'point', at, item: '' })),
      box.map((footprint): Drawable<string> => ({ kind: 'box', footprint, item: '' })),
      box.map((footprint): Drawable<string> => ({ kind: 'room', footprint, item: '' })),
    );
    fc.assert(
      fc.property(fc.array(still, { maxLength: 25 }), fc.array(point, { maxLength: 25 }), (sceneryOf, people) => {
        const scenery = sceneryOf.map((drawable, index) => ({ ...drawable, item: `scenery-${String(index)}` }));
        const movers = people.map((at, index) => ({ kind: 'point' as const, at, item: `person-${String(index)}` }));
        expect(drawOrderFor(scenery)(movers)).toEqual(inDrawOrder([...scenery, ...movers]));
      }),
    );
  });

  it('keys the scenery once however many frames are drawn from it', () => {
    const scenery: Drawable<string>[] = [{ kind: 'box', footprint: { x: 4, y: 4, width: 3, height: 2 }, item: 'hall' }];
    const order = drawOrderFor(scenery);
    expect(order([{ kind: 'point', at: { x: 5, y: 7 }, item: 'front' }])).toEqual(['hall', 'front']);
    expect(order([{ kind: 'point', at: { x: 5, y: 2 }, item: 'behind' }])).toEqual(['behind', 'hall']);
  });
});
