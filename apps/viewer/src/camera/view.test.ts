// S7.20: the free camera: bounds, zoom limits and the keyboard.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { screenToTilePoint, tileToScreen } from '../iso/projection.ts';
import { KEY_PAN_TILES, MAX_ZOOM, MIN_ZOOM, ZOOM_STEP, boundView, clampZoom, isCameraKey, keyMove, lookAt, mapToViewport, panBy, pinchFactor, viewportToMap, viewportToTilePoint, zoomAbout, type View } from './view.ts';

const MAP = { width: 64, height: 64 };
const SCREEN = { width: 1000, height: 600 };
const centre = (zoom = 1): View => lookAt({ x: 32, y: 32 }, zoom);

describe('the view (S7.20, 10.7)', () => {
  it('holds the zoom between 0.5x and 2.5x', () => {
    expect([MIN_ZOOM, MAX_ZOOM]).toEqual([0.5, 2.5]);
    expect([0.1, 0.5, 1, 2.5, 9].map(clampZoom)).toEqual([0.5, 0.5, 1, 2.5, 2.5]);
    expect(clampZoom(Number.NaN)).toBe(1);
    expect(clampZoom(Number.POSITIVE_INFINITY)).toBe(1);
  });

  it('never lets the centre leave the tiles of the village', () => {
    // The four tips of the diamond the map is drawn as.
    const [top, right, bottom, left] = [tileToScreen({ x: 0, y: 0 }), tileToScreen({ x: 63, y: 0 }), tileToScreen({ x: 63, y: 63 }), tileToScreen({ x: 0, y: 63 })];
    expect(boundView({ centre: { x: 0, y: -99_999 }, zoom: 1 }, MAP).centre).toEqual(top);
    expect(boundView({ centre: { x: 99_999, y: right.y }, zoom: 1 }, MAP).centre).toEqual(right);
    expect(boundView({ centre: { x: 0, y: 99_999 }, zoom: 1 }, MAP).centre).toEqual(bottom);
    expect(boundView({ centre: { x: -99_999, y: left.y }, zoom: 1 }, MAP).centre).toEqual(left);
    // The corner of the box around the diamond is nowhere near a tile: the centre is brought back to one.
    expect(boundView({ centre: { x: left.x, y: top.y }, zoom: 1 }, MAP).centre).toEqual(tileToScreen({ x: 0, y: 31.5 }));
    // A centre on the map is left exactly where it is; only the zoom is held.
    expect(boundView({ centre: { x: 10, y: 20 }, zoom: 7 }, MAP)).toEqual({ centre: { x: 10, y: 20 }, zoom: 2.5 });
    fc.assert(
      fc.property(fc.double({ min: -1e6, max: 1e6, noNaN: true }), fc.double({ min: -1e6, max: 1e6, noNaN: true }), fc.double({ min: -1e4, max: 1e4, noNaN: true }), fc.double({ min: -1e4, max: 1e4, noNaN: true }), (x, y, dx, dy) => {
        const view = panBy(boundView({ centre: { x, y }, zoom: 1 }, MAP), MAP, dx, dy);
        const tile = screenToTilePoint(view.centre);
        expect(tile.x).toBeGreaterThanOrEqual(-1e-9);
        expect(tile.x).toBeLessThanOrEqual(63 + 1e-9);
        expect(tile.y).toBeGreaterThanOrEqual(-1e-9);
        expect(tile.y).toBeLessThanOrEqual(63 + 1e-9);
      }),
    );
  });

  it('puts the centre of the view at the centre of the screen', () => {
    const view = centre(2);
    expect(mapToViewport(view, SCREEN, view.centre)).toEqual({ x: 500, y: 300 });
    expect(viewportToMap(view, SCREEN, { x: 500, y: 300 })).toEqual(view.centre);
    // At 2x, a point 10 map pixels to the right shows 20 screen pixels to the right.
    expect(mapToViewport(view, SCREEN, { x: view.centre.x + 10, y: view.centre.y - 5 })).toEqual({ x: 520, y: 290 });
    expect(viewportToTilePoint(view, SCREEN, { x: 500, y: 300 })).toEqual({ x: 32, y: 32 });
  });

  it('goes from the screen to the map and back', () => {
    fc.assert(
      fc.property(fc.double({ min: 0.5, max: 2.5, noNaN: true }), fc.double({ min: 0, max: 1000, noNaN: true }), fc.double({ min: 0, max: 600, noNaN: true }), (zoom, x, y) => {
        const view = centre(zoom);
        const back = mapToViewport(view, SCREEN, viewportToMap(view, SCREEN, { x, y }));
        expect(back.x).toBeCloseTo(x, 6);
        expect(back.y).toBeCloseTo(y, 6);
      }),
    );
  });

  it('drags the map with the pointer', () => {
    const view = centre(2);
    // Dragging 100 pixels right moves the centre 50 map pixels left at 2x.
    expect(panBy(view, MAP, 100, -40).centre).toEqual({ x: view.centre.x - 50, y: view.centre.y + 20 });
  });

  it('zooms about the pointer, so what is under it stays under it', () => {
    const view = centre(1);
    const anchor = { x: 700, y: 200 };
    const under = viewportToMap(view, SCREEN, anchor);
    const zoomed = zoomAbout(view, MAP, SCREEN, 2, anchor);
    expect(zoomed.zoom).toBe(2);
    const after = viewportToMap(zoomed, SCREEN, anchor);
    expect(after.x).toBeCloseTo(under.x, 9);
    expect(after.y).toBeCloseTo(under.y, 9);
    // With no pointer, the middle of the screen stays put.
    expect(zoomAbout(view, MAP, SCREEN, 2).centre).toEqual(view.centre);
    // The limits hold however hard the wheel is turned.
    expect(zoomAbout(view, MAP, SCREEN, 100).zoom).toBe(2.5);
    expect(zoomAbout(view, MAP, SCREEN, 0.001).zoom).toBe(0.5);
  });

  it('moves by the arrow keys and zooms by plus and minus', () => {
    const view = centre(1);
    const step = KEY_PAN_TILES * 32;
    expect(keyMove(view, MAP, SCREEN, 'ArrowLeft').centre).toEqual({ x: view.centre.x - step, y: view.centre.y });
    expect(keyMove(view, MAP, SCREEN, 'ArrowRight').centre).toEqual({ x: view.centre.x + step, y: view.centre.y });
    expect(keyMove(view, MAP, SCREEN, 'ArrowUp').centre).toEqual({ x: view.centre.x, y: view.centre.y - step });
    expect(keyMove(view, MAP, SCREEN, 'ArrowDown').centre).toEqual({ x: view.centre.x, y: view.centre.y + step });
    expect(keyMove(view, MAP, SCREEN, '+').zoom).toBeCloseTo(ZOOM_STEP, 9);
    expect(keyMove(view, MAP, SCREEN, '=').zoom).toBeCloseTo(ZOOM_STEP, 9);
    expect(keyMove(view, MAP, SCREEN, '-').zoom).toBeCloseTo(1 / ZOOM_STEP, 9);
    expect(keyMove(view, MAP, SCREEN, '_').zoom).toBeCloseTo(1 / ZOOM_STEP, 9);
    // The same step on screen at any zoom.
    expect(keyMove(centre(2), MAP, SCREEN, 'ArrowRight').centre.x).toBe(centre(2).centre.x + step);
    // A key at the edge of the map moves nothing.
    const edge = boundView({ centre: { x: 99_999, y: 0 }, zoom: 1 }, MAP);
    expect(keyMove(edge, MAP, SCREEN, 'ArrowRight')).toEqual(edge);
  });

  it('knows its keys', () => {
    expect(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', '+', '=', '-', '_'].every(isCameraKey)).toBe(true);
    expect(['a', 'Enter', ' ', 'Tab', 'Escape'].some(isCameraKey)).toBe(false);
  });

  it('turns a pinch into a zoom factor', () => {
    expect(pinchFactor(100, 150)).toBe(1.5);
    expect(pinchFactor(100, 50)).toBe(0.5);
    expect(pinchFactor(0, 50)).toBe(1);
    expect(pinchFactor(100, 0)).toBe(1);
  });

  it('looks at a tile', () => {
    expect(lookAt({ x: 3, y: 5 }, 9)).toEqual({ centre: tileToScreen({ x: 3, y: 5 }), zoom: 2.5 });
  });
});
