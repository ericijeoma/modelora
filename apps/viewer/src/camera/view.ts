/**
 * The view (MODELORA.md 10.7): the point of the map at the centre of the screen and the zoom.
 * Pure arithmetic; the renderer only applies the result.
 */
import { screenToTilePoint, tileToScreen, type Point } from '../iso/projection.ts';

export const MIN_ZOOM = 0.5;
export const MAX_ZOOM = 2.5;
/** One press of plus or minus, or one notch of the wheel. */
export const ZOOM_STEP = 1.15;
/** Tiles moved by one press of an arrow key. */
export const KEY_PAN_TILES = 2;

/** `centre` is in map pixels before zoom: the output of `tileToScreen`. */
export type View = { centre: Point; zoom: number };
export type Size = { width: number; height: number };
export type MapSize = { width: number; height: number };

export function clampZoom(zoom: number): number {
  return Number.isFinite(zoom) ? Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom)) : 1;
}

/**
 * A view held to the map (10.7): its centre never leaves the tiles of the village. The map is
 * drawn as a diamond, so the box around it will not do: its corners are far from any tile, and
 * a camera held only to the box could be dragged to where nothing of the village is in sight.
 */
export function boundView(view: View, map: MapSize): View {
  const zoom = clampZoom(view.zoom);
  const tile = screenToTilePoint(view.centre);
  const held = { x: Math.min(map.width - 1, Math.max(0, tile.x)), y: Math.min(map.height - 1, Math.max(0, tile.y)) };
  // A centre that is on the map is left exactly as it is.
  if (held.x === tile.x && held.y === tile.y) return { centre: view.centre, zoom };
  return { centre: tileToScreen(held), zoom };
}

/** Where a point of the map falls on a screen of this size. */
export function mapToViewport(view: View, screen: Size, point: Point): Point {
  return { x: (point.x - view.centre.x) * view.zoom + screen.width / 2, y: (point.y - view.centre.y) * view.zoom + screen.height / 2 };
}

/** The point of the map under a point of the screen. */
export function viewportToMap(view: View, screen: Size, point: Point): Point {
  return { x: (point.x - screen.width / 2) / view.zoom + view.centre.x, y: (point.y - screen.height / 2) / view.zoom + view.centre.y };
}

/** The place, in tiles with their fraction, under a point of the screen. */
export function viewportToTilePoint(view: View, screen: Size, point: Point): Point {
  return screenToTilePoint(viewportToMap(view, screen, point));
}

/** A view centred on a place given in tiles. */
export function lookAt(tile: Point, zoom: number): View {
  return { centre: tileToScreen(tile), zoom: clampZoom(zoom) };
}

/** The view after a drag of this many screen pixels: the map follows the pointer. */
export function panBy(view: View, map: MapSize, dx: number, dy: number): View {
  return boundView({ centre: { x: view.centre.x - dx / view.zoom, y: view.centre.y - dy / view.zoom }, zoom: view.zoom }, map);
}

/**
 * The view after zooming by a factor about a point of the screen: what was under that point
 * stays under it, unless the bounds of the map forbid it.
 */
export function zoomAbout(view: View, map: MapSize, screen: Size, factor: number, anchorAt?: Point): View {
  const anchor = anchorAt ?? { x: screen.width / 2, y: screen.height / 2 };
  const zoom = clampZoom(view.zoom * factor);
  const under = viewportToMap(view, screen, anchor);
  const centre = { x: under.x - (anchor.x - screen.width / 2) / zoom, y: under.y - (anchor.y - screen.height / 2) / zoom };
  return boundView({ centre, zoom }, map);
}

export type CameraKey = 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown' | '+' | '=' | '-' | '_';

export function isCameraKey(key: string): key is CameraKey {
  return ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', '+', '=', '-', '_'].includes(key);
}

/** The view after one press of an arrow key, plus, or minus (10.7). */
export function keyMove(view: View, map: MapSize, screen: Size, key: CameraKey): View {
  const step = KEY_PAN_TILES * 32 * view.zoom;
  switch (key) {
    case 'ArrowLeft':
      return panBy(view, map, step, 0);
    case 'ArrowRight':
      return panBy(view, map, -step, 0);
    case 'ArrowUp':
      return panBy(view, map, 0, step);
    case 'ArrowDown':
      return panBy(view, map, 0, -step);
    case '+':
    case '=':
      return zoomAbout(view, map, screen, ZOOM_STEP);
    case '-':
    case '_':
      return zoomAbout(view, map, screen, 1 / ZOOM_STEP);
  }
}

/** The zoom after a pinch: the fingers were this far apart, and now are that far. */
export function pinchFactor(startDistance: number, distance: number): number {
  return startDistance > 0 && distance > 0 ? distance / startDistance : 1;
}
