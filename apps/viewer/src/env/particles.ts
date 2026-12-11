/**
 * Particles (MODELORA.md 10.9): rain, snow, fog, falling leaves and confetti. Where each particle
 * is depends only on the time, so a frame can be drawn again exactly and nothing is kept between
 * frames.
 */
import type { Point } from '../iso/projection.ts';
import { randomOf } from '../world/random.ts';
import type { ParticleKey } from './ambience.ts';

export type Area = { width: number; height: number };
export type Particle = { x: number; y: number; rotation: number; alpha: number };

type Motion = {
  count: number;
  /** Pixels a second: across and down. */
  drift: Point;
  /** How far a particle swings from side to side, in pixels, and how many times a second. */
  sway: number;
  swayRate: number;
  /** Turns a second. */
  spin: number;
  alpha: number;
};

export const MOTIONS: Readonly<Record<ParticleKey, Motion>> = {
  'fx.rain': { count: 140, drift: { x: -90, y: 620 }, sway: 0, swayRate: 0, spin: 0, alpha: 0.7 },
  'fx.snow': { count: 110, drift: { x: -12, y: 46 }, sway: 14, swayRate: 0.3, spin: 0, alpha: 0.9 },
  'fx.fog': { count: 16, drift: { x: 9, y: 0 }, sway: 6, swayRate: 0.05, spin: 0, alpha: 0.5 },
  'fx.leaves': { count: 28, drift: { x: 22, y: 38 }, sway: 20, swayRate: 0.4, spin: 0.25, alpha: 0.9 },
  'fx.confetti': { count: 60, drift: { x: 6, y: 70 }, sway: 10, swayRate: 0.8, spin: 0.9, alpha: 1 },
  'fx.smoke': { count: 6, drift: { x: 4, y: -18 }, sway: 3, swayRate: 0.2, spin: 0, alpha: 0.5 },
};

/** Particles leave the area by this much before they come back in on the other side. */
export const MARGIN = 48;

const wrap = (value: number, size: number): number => (((value % size) + size) % size) - MARGIN;

/** Where every particle of one effect is at an instant, inside an area. */
export function particlesAt(key: ParticleKey, realMs: number, area: Area): Particle[] {
  const motion = MOTIONS[key];
  const seconds = realMs / 1000;
  const random = randomOf(key);
  const width = area.width + MARGIN * 2;
  const height = area.height + MARGIN * 2;
  const particles: Particle[] = [];
  for (let index = 0; index < motion.count; index += 1) {
    const startX = random() * width;
    const startY = random() * height;
    // No two fall at quite the same speed.
    const pace = 0.7 + random() * 0.6;
    const phase = random() * Math.PI * 2;
    const swing = motion.sway * Math.sin(seconds * motion.swayRate * Math.PI * 2 + phase);
    particles.push({
      x: wrap(startX + motion.drift.x * pace * seconds + swing, width),
      y: wrap(startY + motion.drift.y * pace * seconds, height),
      rotation: motion.spin === 0 ? 0 : phase + seconds * motion.spin * pace * Math.PI * 2,
      alpha: motion.alpha,
    });
  }
  return particles;
}
