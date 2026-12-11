// HG-3: "animate as much as possible". The motions of the village, from the time alone.
import { describe, expect, it } from 'vitest';

import { PUFFS, birdsOf, breathOf, cloudsOf, firefliesOf, flickerOf, flutterOf, glintOf, smokeOf, swayOf } from './life.ts';

const AREA = { width: 1280, height: 720 };
const seconds = (count: number): number => count * 1000;

describe('the life of the village (HG-3)', () => {
  it('sways each tree gently, each in its own time, harder in a strong wind', () => {
    const sways = Array.from({ length: 200 }, (_unused, step) => swayOf('tree:3,4', seconds(step / 10)));
    expect(Math.max(...sways.map(Math.abs))).toBeLessThan(0.05);
    expect(Math.max(...sways) - Math.min(...sways)).toBeGreaterThan(0.03);
    expect(swayOf('tree:3,4', seconds(7))).not.toBe(swayOf('tree:9,1', seconds(7)));
    expect(Math.abs(swayOf('tree:3,4', seconds(7), 2))).toBeCloseTo(Math.abs(swayOf('tree:3,4', seconds(7))) * 2, 9);
    expect(swayOf('tree:3,4', seconds(7), 0)).toBe(0);
  });

  it('flutters flags, lets people breathe, and makes flames flicker, all within bounds', () => {
    for (let step = 0; step < 300; step += 1) {
      const ms = step * 37;
      expect(Math.abs(flutterOf('banner', ms) - 1)).toBeLessThanOrEqual(0.11);
      expect(Math.abs(breathOf('folk', ms) - 1)).toBeLessThanOrEqual(0.012);
      expect(flickerOf('lamp', ms)).toBeGreaterThanOrEqual(0.78);
      expect(flickerOf('lamp', ms)).toBeLessThanOrEqual(1);
    }
  });

  it('sends smoke up from a chimney: rising, drifting, growing and fading', () => {
    const puffs = smokeOf('home', seconds(12));
    expect(puffs).toHaveLength(PUFFS);
    for (const puff of puffs) {
      expect(puff.y).toBeLessThanOrEqual(0);
      expect(puff.alpha).toBeGreaterThanOrEqual(0);
      expect(puff.alpha).toBeLessThanOrEqual(0.55);
    }
    // The higher a puff, the bigger and fainter.
    const sorted = [...puffs].sort((a, b) => b.y - a.y);
    const [low, high] = [sorted[1], sorted.at(-1)];
    expect(high?.scale).toBeGreaterThan(low?.scale ?? 0);
    expect(smokeOf('home', seconds(12))).toEqual(puffs);
  });

  it('flies birds across the sky, wings beating, and back round again', () => {
    const now = birdsOf(seconds(20), AREA);
    const later = birdsOf(seconds(20.5), AREA);
    expect(now.length).toBeGreaterThan(3);
    for (const bird of now) expect(bird.y).toBeLessThan(AREA.height * 0.6);
    // They fly to the right, unless they have just come round again on the left.
    const onward = now.filter((bird, index) => (later[index]?.x ?? 0) > bird.x);
    expect(onward.length).toBeGreaterThanOrEqual(now.length - 1);
    const wings = new Set(Array.from({ length: 40 }, (_unused, step) => birdsOf(step * 25, AREA)[0]?.wings));
    expect(wings).toEqual(new Set([0, 1]));
  });

  it('drifts cloud shadows slowly, and lets fireflies blink', () => {
    const [first] = cloudsOf(0, AREA);
    const [moved] = cloudsOf(seconds(10), AREA);
    expect(Math.abs((moved?.x ?? 0) - (first?.x ?? 0))).toBeLessThan(150);
    const flies = firefliesOf(seconds(3), AREA);
    expect(flies.length).toBeGreaterThan(10);
    for (const fly of flies) {
      expect(fly.alpha).toBeGreaterThanOrEqual(0);
      expect(fly.alpha).toBeLessThanOrEqual(1);
    }
    expect(new Set(Array.from({ length: 50 }, (_unused, step) => (firefliesOf(step * 100, AREA)[0]?.alpha ?? 0) > 0.5)).size).toBe(2);
  });

  it('lets water glint now and then, and mostly not', () => {
    const glints = Array.from({ length: 1000 }, (_unused, step) => glintOf('water:3', step * 20));
    const shining = glints.filter((glint) => glint > 0).length;
    expect(shining).toBeGreaterThan(0);
    expect(shining).toBeLessThan(500);
    for (const glint of glints) expect(glint).toBeLessThanOrEqual(1);
  });
});
