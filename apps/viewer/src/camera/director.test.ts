// S7.19: the director camera, with a scripted sequence of hints.
import type { PublishedHint, Tile } from '@modelora/contracts/published';
import { describe, expect, it } from 'vitest';

import { Director, EASE_MS, MAX_HOLD_MS, MIN_HOLD_MS, PAN_TILES_PER_SECOND, SCORE_FLOOR, candidates, ease, hintKey, panPoint } from './director.ts';

const STREET: Tile[] = [[5, 59], [5, 49], [15, 49]];

function hint(over: Partial<PublishedHint>): PublishedHint {
  return { fromMinute: 0, toMinute: 60, placeId: 'square', x: 30, y: 30, score: 10, citizenIds: [], sceneId: null, ...over };
}

/** Runs the director frame by frame, 10 frames a second, and gives what it did at each second asked for. */
function run(director: Director, hints: readonly PublishedHint[], seconds: number, from = 0): { key: string; x: number; y: number }[] {
  const shots: { key: string; x: number; y: number }[] = [];
  for (let tenth = from * 10; tenth <= seconds * 10; tenth += 1) {
    const at = director.update({ realMs: tenth * 100, minute: tenth / 600, hints, mainStreet: STREET });
    if (tenth % 10 === 0) shots.push({ key: director.shot?.key ?? 'none', x: at.x, y: at.y });
  }
  return shots;
}


/** The lengths of the runs of equal keys, but the last: the end of the sample cuts that one short. */
function finishedRuns(keys: readonly string[]): number[] {
  const changes = keys.flatMap((key, index) => (index > 0 && key !== keys[index - 1] ? [index] : []));
  const starts = [0, ...changes];
  return changes.map((change, index) => change - (starts[index] ?? 0));
}

describe('the director (S7.19, 10.7)', () => {
  it('holds each shot at least 8 seconds and at most 40, on a scripted sequence of hints', () => {
    expect([MIN_HOLD_MS, MAX_HOLD_MS, EASE_MS, SCORE_FLOOR]).toEqual([8000, 40_000, 1200, 5]);
    const a = hint({ placeId: 'square', x: 30, y: 30, score: 10 });
    const b = hint({ placeId: 'market', x: 40, y: 36, score: 20, fromMinute: 0 });
    const director = new Director();

    // Only A plays: the director takes it at once.
    expect(run(director, [a], 2).map((shot) => shot.key)).toEqual([hintKey(a), hintKey(a), hintKey(a)]);
    // B, the better scene, begins at second 3. A has not had its 8 seconds: it is held.
    const withB = run(director, [a, b], 9, 3);
    expect(withB.slice(0, 5).map((shot) => shot.key)).toEqual([hintKey(a), hintKey(a), hintKey(a), hintKey(a), hintKey(a)]);
    // At second 8 the hold is over and the better scene takes the camera.
    expect(withB.at(-2)?.key).toBe(hintKey(b));
    // B is held, even when A becomes the better scene a moment later.
    const better = { ...a, score: 30 };
    const held = run(director, [better, b], 15, 10);
    expect(held.every((shot) => shot.key === hintKey(b))).toBe(true);
    // Eight seconds after B began, the better scene takes over.
    expect(run(director, [better, b], 17, 16).at(-1)?.key).toBe(hintKey(a));
  });

  it('never holds one scene longer than 40 seconds while another plays', () => {
    const a = hint({ placeId: 'square', score: 20 });
    const b = hint({ placeId: 'market', x: 40, y: 36, score: 8 });
    const director = new Director();
    const shots = run(director, [a, b], 100);
    // A, the better scene, from the start; at 40 seconds the cut to B; B for its 8 seconds; then A again.
    expect(shots[39]?.key).toBe(hintKey(a));
    expect(shots[40]?.key).toBe(hintKey(b));
    expect(shots[47]?.key).toBe(hintKey(b));
    expect(shots[48]?.key).toBe(hintKey(a));
    // No run of one shot is shorter than 8 seconds or longer than 40.
    const runs = finishedRuns(shots.map((shot) => shot.key));
    expect(runs.length).toBeGreaterThanOrEqual(3);
    for (const seconds of runs) {
      expect(seconds).toBeGreaterThanOrEqual(8);
      expect(seconds).toBeLessThanOrEqual(40);
    }
  });

  it('cuts to the street after 40 seconds of the only scene, and comes back', () => {
    const only = hint({ score: 9 });
    const director = new Director();
    const shots = run(director, [only], 60);
    expect(shots[39]?.key).toBe(hintKey(only));
    expect(shots[40]?.key).toBe('pan');
    expect(shots[47]?.key).toBe('pan');
    expect(shots[48]?.key).toBe(hintKey(only));
  });

  it('eases between targets over 1.2 seconds', () => {
    const a = hint({ x: 10, y: 10, score: 10 });
    const b = hint({ placeId: 'market', x: 30, y: 10, score: 20 });
    const director = new Director();
    // The first frame cuts straight to its target.
    expect(director.update({ realMs: 0, minute: 0, hints: [a], mainStreet: STREET })).toEqual({ x: 10, y: 10 });
    director.update({ realMs: 7999, minute: 0, hints: [a, b], mainStreet: STREET });
    // The cut happens at 8 seconds: the camera has not moved yet.
    expect(director.update({ realMs: 8000, minute: 0, hints: [a, b], mainStreet: STREET })).toEqual({ x: 10, y: 10 });
    // Half-way through the ease it is half-way there; it starts and stops gently.
    expect(director.update({ realMs: 8000 + EASE_MS / 2, minute: 0, hints: [a, b], mainStreet: STREET }).x).toBeCloseTo(20, 9);
    const early = director.update({ realMs: 8000 + EASE_MS / 2, minute: 0, hints: [a, b], mainStreet: STREET });
    expect(early.y).toBe(10);
    expect(director.update({ realMs: 8000 + EASE_MS, minute: 0, hints: [a, b], mainStreet: STREET })).toEqual({ x: 30, y: 10 });
    expect(director.update({ realMs: 8000 + EASE_MS + 5000, minute: 0, hints: [a, b], mainStreet: STREET })).toEqual({ x: 30, y: 10 });
    expect([ease(0), ease(0.5), ease(1), ease(-1), ease(2)]).toEqual([0, 0.5, 1, 0, 1]);
    expect(ease(0.1)).toBeLessThan(0.1);
    expect(ease(0.9)).toBeGreaterThan(0.9);
  });

  it('pans slowly along the main street when nothing scores above 5', () => {
    const dull = hint({ score: 5 });
    const director = new Director();
    const first = director.update({ realMs: 0, minute: 0, hints: [dull], mainStreet: STREET });
    expect(director.shot?.kind).toBe('pan');
    // The street is 20 tiles long, 10 up and 10 across: the pan begins at its middle, the corner.
    expect(first).toEqual({ x: 5, y: 49 });
    // Ten seconds on, it has moved along the street at its slow pace.
    const later = director.update({ realMs: 10_000, minute: 0, hints: [], mainStreet: STREET });
    expect(later.x).toBeCloseTo(5 + 10 * PAN_TILES_PER_SECOND, 9);
    expect(later.y).toBe(49);
    // A scene that scores above 5 takes the camera once the pan has had its 8 seconds.
    const good = hint({ score: 5.1 });
    director.update({ realMs: 10_100, minute: 0, hints: [good], mainStreet: STREET });
    expect(director.shot?.key).toBe(hintKey(good));
  });

  it('walks the street to its end and back', () => {
    // 20 tiles long: 10 up, 10 across.
    const at = (seconds: number): { x: number; y: number } => panPoint(STREET, (seconds * 1000) / PAN_TILES_PER_SECOND);
    // It begins in the middle of the street, goes to its far end, and comes back the whole way.
    expect(at(0)).toEqual({ x: 5, y: 49 });
    expect(at(5)).toEqual({ x: 10, y: 49 });
    expect(at(10)).toEqual({ x: 15, y: 49 });
    expect(at(15)).toEqual({ x: 10, y: 49 });
    expect(at(25)).toEqual({ x: 5, y: 54 });
    expect(at(30)).toEqual({ x: 5, y: 59 });
    expect(at(35)).toEqual({ x: 5, y: 54 });
    expect(at(40)).toEqual({ x: 5, y: 49 });
    expect(panPoint([[3, 3], [3, 3]], 5000)).toEqual({ x: 3, y: 3 });
    expect(panPoint([], 5000)).toEqual({ x: 0, y: 0 });
    expect(panPoint(STREET, -50)).toEqual({ x: 5, y: 49 });
  });

  it('considers only the hints playing now that score above the floor, best first', () => {
    const early = hint({ placeId: 'a', fromMinute: 0, toMinute: 10, score: 9 });
    const late = hint({ placeId: 'b', fromMinute: 10, toMinute: 20, score: 7 });
    const dull = hint({ placeId: 'c', score: 5 });
    const best = hint({ placeId: 'd', fromMinute: 5, toMinute: 15, score: 12 });
    expect(candidates([early, late, dull, best], 4).map((found) => found.placeId)).toEqual(['a']);
    expect(candidates([early, late, dull, best], 5).map((found) => found.placeId)).toEqual(['d', 'a']);
    expect(candidates([early, late, dull, best], 10).map((found) => found.placeId)).toEqual(['d', 'b']);
    expect(candidates([early, late, dull, best], 20)).toEqual([]);
    // Equal scores: the one that began first, then by key, so the choice never flickers.
    const twin = hint({ placeId: 'e', fromMinute: 5, toMinute: 15, score: 12 });
    expect(candidates([twin, best], 6).map((found) => found.placeId)).toEqual(['d', 'e']);
    expect(candidates([best, twin], 6).map((found) => found.placeId)).toEqual(['d', 'e']);
    expect(candidates([hint({ placeId: 'z', fromMinute: 3, score: 12 }), best], 6).map((found) => found.placeId)).toEqual(['z', 'd']);
  });

  it('moves on when its scene ends, once the hold is over', () => {
    const short = hint({ placeId: 'a', fromMinute: 0, toMinute: 1, score: 9 });
    const director = new Director();
    director.update({ realMs: 0, minute: 0, hints: [short], mainStreet: STREET });
    // The scene is over after a minute of town time; at 60x that is one real second. The shot is held.
    director.update({ realMs: 1000, minute: 1, hints: [short], mainStreet: STREET });
    expect(director.shot?.key).toBe(hintKey(short));
    director.update({ realMs: 8000, minute: 8, hints: [short], mainStreet: STREET });
    expect(director.shot?.kind).toBe('pan');
  });

  it('forgets everything on reset', () => {
    const a = hint({ x: 10, y: 10 });
    const b = hint({ placeId: 'market', x: 50, y: 50, score: 99 });
    const director = new Director();
    director.update({ realMs: 0, minute: 0, hints: [a], mainStreet: STREET });
    director.reset();
    expect(director.shot).toBeNull();
    // After a reset the next frame cuts straight to the best scene, with no hold and no ease.
    expect(director.update({ realMs: 100, minute: 0, hints: [a, b], mainStreet: STREET })).toEqual({ x: 50, y: 50 });
  });
});
