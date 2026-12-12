// S7.22: weather and mood particles.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { compareText } from '../order.ts';
import type { ParticleKey } from './ambience.ts';
import { MARGIN, MOTIONS, particlesAt } from './particles.ts';

const AREA = { width: 800, height: 600 };
const KEYS = Object.keys(MOTIONS) as ParticleKey[];

describe('particles (S7.22, 10.9)', () => {
  it('has a motion for every particle effect', () => {
    expect(KEYS.toSorted(compareText)).toEqual(['fx.confetti', 'fx.fog', 'fx.leaves', 'fx.rain', 'fx.smoke', 'fx.snow']);
  });

  it('draws as many particles as the effect has, the same ones at the same instant', () => {
    for (const key of KEYS) {
      const first = particlesAt(key, 12_345, AREA);
      expect(first).toHaveLength(MOTIONS[key].count);
      expect(particlesAt(key, 12_345, AREA)).toEqual(first);
    }
  });

  it('keeps every particle within the area and its margin, at any time', () => {
    fc.assert(
      fc.property(fc.constantFrom(...KEYS), fc.integer({ min: 0, max: 86_400_000 }), fc.integer({ min: 100, max: 3000 }), fc.integer({ min: 100, max: 2000 }), (key, realMs, width, height) => {
        for (const particle of particlesAt(key, realMs, { width, height })) {
          expect(particle.x).toBeGreaterThanOrEqual(-MARGIN);
          expect(particle.x).toBeLessThan(width + MARGIN);
          expect(particle.y).toBeGreaterThanOrEqual(-MARGIN);
          expect(particle.y).toBeLessThan(height + MARGIN);
          expect(particle.alpha).toBe(MOTIONS[key].alpha);
        }
      }),
    );
  });

  it('lets rain fall down and to the left, fast, and smoke rise', () => {
    const fall = (key: ParticleKey): { dx: number; dy: number }[] => {
      const before = particlesAt(key, 1000, { width: 100_000, height: 100_000 });
      const after = particlesAt(key, 1100, { width: 100_000, height: 100_000 });
      return before.map((particle, index) => ({ dx: (after[index]?.x ?? 0) - particle.x, dy: (after[index]?.y ?? 0) - particle.y }));
    };
    // A tenth of a second of rain: about 62 pixels down, give or take the pace of each drop.
    const rain = fall('fx.rain').filter((moved) => Math.abs(moved.dy) < 1000);
    expect(rain.length).toBeGreaterThan(100);
    for (const moved of rain) {
      expect(moved.dy).toBeGreaterThan(40);
      expect(moved.dy).toBeLessThan(85);
      expect(moved.dx).toBeLessThan(0);
    }
    for (const moved of fall('fx.smoke').filter((found) => Math.abs(found.dy) < 1000)) expect(moved.dy).toBeLessThan(0);
    // Snow falls far more slowly than rain.
    for (const moved of fall('fx.snow').filter((found) => Math.abs(found.dy) < 1000)) expect(moved.dy).toBeLessThan(10);
  });

  it('spins leaves and confetti, and nothing else', () => {
    expect(particlesAt('fx.rain', 5000, AREA).every((particle) => particle.rotation === 0)).toBe(true);
    expect(particlesAt('fx.snow', 5000, AREA).every((particle) => particle.rotation === 0)).toBe(true);
    const turned = (key: ParticleKey): boolean => particlesAt(key, 5000, AREA).some((particle, index) => particle.rotation !== particlesAt(key, 5100, AREA)[index]?.rotation);
    expect(turned('fx.leaves')).toBe(true);
    expect(turned('fx.confetti')).toBe(true);
  });
});
