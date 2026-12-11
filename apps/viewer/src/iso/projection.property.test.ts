// S7.8: tile to screen to tile round-trips for every tile.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { TILE_HEIGHT, TILE_WIDTH, depthOf, screenToTile, screenToTilePoint, tileToScreen } from './projection.ts';

const MAP = 64;

describe('the isometric projection (S7.8, 10.2)', () => {
  it('round-trips every tile of the map', () => {
    for (let x = 0; x < MAP; x += 1) {
      for (let y = 0; y < MAP; y += 1) {
        const [tx, ty] = screenToTile(tileToScreen({ x, y }));
        expect([tx, ty]).toEqual([x, y]);
      }
    }
  });

  it('round-trips any tile, however large the map', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 100_000 }), fc.integer({ min: 0, max: 100_000 }), (x, y) => {
        expect(screenToTile(tileToScreen({ x, y }))).toEqual([x, y]);
      }),
    );
  });

  it('finds the tile under any point inside its diamond', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 63 }), fc.integer({ min: 0, max: 63 }), fc.double({ min: -0.49, max: 0.49, noNaN: true }), fc.double({ min: -0.49, max: 0.49, noNaN: true }), (x, y, dx, dy) => {
        // A point of the diamond is the tile's centre moved by less than half a tile along each axis.
        expect(screenToTile(tileToScreen({ x: x + dx, y: y + dy }))).toEqual([x, y]);
      }),
    );
  });

  it('round-trips places between tiles', () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 64, noNaN: true }), fc.double({ min: 0, max: 64, noNaN: true }), (x, y) => {
        const back = screenToTilePoint(tileToScreen({ x, y }));
        expect(back.x).toBeCloseTo(x, 9);
        expect(back.y).toBeCloseTo(y, 9);
      }),
    );
  });

  it('lays tiles out as 64 by 32 diamonds', () => {
    expect([TILE_WIDTH, TILE_HEIGHT]).toEqual([64, 32]);
    expect(tileToScreen({ x: 0, y: 0 })).toEqual({ x: 0, y: 0 });
    // One step along x goes right and down; one along y goes left and down.
    expect(tileToScreen({ x: 1, y: 0 })).toEqual({ x: 32, y: 16 });
    expect(tileToScreen({ x: 0, y: 1 })).toEqual({ x: -32, y: 16 });
    expect(tileToScreen({ x: 3, y: 5 })).toEqual({ x: -64, y: 128 });
  });

  it('orders depth by row, then by column', () => {
    // A later row is nearer than any tile of an earlier row.
    expect(depthOf({ x: 0, y: 5 })).toBeGreaterThan(depthOf({ x: 4, y: 0 }));
    expect(depthOf({ x: 63, y: 0 })).toBeLessThan(depthOf({ x: 0, y: 64 }));
    // Within a row, the greater column is drawn later.
    expect(depthOf({ x: 3, y: 2 })).toBeGreaterThan(depthOf({ x: 2, y: 3 }));
    expect(depthOf({ x: 2, y: 2 })).toBe(depthOf({ x: 2, y: 2 }));
  });
});
