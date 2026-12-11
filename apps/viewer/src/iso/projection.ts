/**
 * The isometric projection (MODELORA.md 10.2, S7.8): a tile is a 64 by 32 pixel diamond. Tile
 * (0, 0) is the top corner of the map; x runs down to the right, y down to the left.
 */
import type { Tile } from '@modelora/contracts/published';

export const TILE_WIDTH = 64;
export const TILE_HEIGHT = 32;

export type Point = { x: number; y: number };

/** The screen point of the centre of a tile, or of any place between tiles, before the camera. */
export function tileToScreen(tile: Point): Point {
  return { x: ((tile.x - tile.y) * TILE_WIDTH) / 2, y: ((tile.x + tile.y) * TILE_HEIGHT) / 2 };
}

/** The place on the map, in tiles with their fraction, that a screen point shows. */
export function screenToTilePoint(point: Point): Point {
  const across = point.x / (TILE_WIDTH / 2);
  const down = point.y / (TILE_HEIGHT / 2);
  return { x: (down + across) / 2, y: (down - across) / 2 };
}

/** The tile a screen point falls in. */
export function screenToTile(point: Point): Tile {
  const place = screenToTilePoint(point);
  // Adding zero turns the -0 that rounding gives for a hair under nothing into a plain 0.
  return [Math.round(place.x) + 0, Math.round(place.y) + 0];
}

/**
 * How near the viewer something stands: what is nearer is drawn later and covers what is farther.
 * The rows of the picture run across the diamonds, so the row of a tile is x + y; within a row,
 * the column decides.
 */
export function depthOf(place: Point): number {
  return (place.x + place.y) * 1000 + place.x;
}
