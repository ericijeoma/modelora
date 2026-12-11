/**
 * The small motions that make the village feel alive (HG-3: "animate as much as possible"):
 * trees swaying, flags fluttering, people breathing, lamps flickering, smoke from chimneys, birds
 * crossing the sky by day, the shadows of clouds drifting over the ground, fireflies on warm
 * nights. Like the particles, every one depends only on the time and on what it belongs to, so a
 * frame can be drawn again exactly and nothing is kept between frames. Under reduced motion the
 * page asks for none of them (10.12).
 */
import type { Point } from '../iso/projection.ts';
import { hashOf, randomOf } from '../world/random.ts';
import type { Area } from './particles.ts';

const TAU = Math.PI * 2;

/** A phase from 0 to a full turn that belongs to a thing, so that no two sway together. */
const phaseOf = (id: string): number => ((hashOf(`phase:${id}`) % 1000) / 1000) * TAU;

/** How far a tree leans in the wind at an instant: a slow sway with a quicker shiver in it, in radians of skew. */
export function swayOf(id: string, realMs: number, wind = 1): number {
  const t = realMs / 1000;
  const phase = phaseOf(id);
  // Adding nothing turns the -0 of a still day into a plain 0.
  return wind * (0.035 * Math.sin(t * 0.9 + phase) + 0.012 * Math.sin(t * 2.7 + phase * 2)) + 0;
}

/** How a flag or a banner stretches as it flutters: 1 at rest. */
export function flutterOf(id: string, realMs: number): number {
  const t = realMs / 1000;
  return 1 + 0.08 * Math.sin(t * 5 + phaseOf(id)) + 0.03 * Math.sin(t * 11 + phaseOf(id) * 3);
}

/** A person at rest breathes: their height, as a share, at an instant. */
export function breathOf(id: string, realMs: number): number {
  return 1 + 0.012 * Math.sin((realMs / 1000) * 1.6 + phaseOf(id));
}

/** How bright a flame is at an instant, from 0.78 to 1: lanterns and lit windows flicker, each in its own way. */
export function flickerOf(id: string, realMs: number): number {
  const t = realMs / 1000;
  const phase = phaseOf(id);
  const wobble = 0.5 + 0.5 * Math.sin(t * 7.3 + phase) * Math.sin(t * 3.1 + phase * 1.7);
  return 0.78 + 0.22 * wobble;
}

export type Puff = { x: number; y: number; alpha: number; scale: number };

/** How many puffs of smoke are in the air above one chimney. */
export const PUFFS = 6;
const PUFF_SECONDS = 6;

/** The puffs above a chimney at an instant, in pixels from its top: rising, drifting with the wind, growing and fading. */
export function smokeOf(id: string, realMs: number): Puff[] {
  const t = realMs / 1000 + (phaseOf(id) / TAU) * PUFF_SECONDS;
  const puffs: Puff[] = [];
  for (let index = 0; index < PUFFS; index += 1) {
    const age = (t + (index * PUFF_SECONDS) / PUFFS) % PUFF_SECONDS;
    const share = age / PUFF_SECONDS;
    puffs.push({ x: share * 26 + Math.sin(age * 1.3 + index) * 2.5, y: -share * 46, alpha: 0.55 * (1 - share) * Math.min(1, share * 6), scale: 0.45 + share * 1.4 });
  }
  return puffs;
}

export type Bird = { x: number; y: number; wings: 0 | 1; scale: number };

const BIRDS = 7;

/** The birds over the village at an instant: a loose flock crossing the sky, then another, its wings beating. */
export function birdsOf(realMs: number, area: Area): Bird[] {
  const t = realMs / 1000;
  const random = randomOf('birds');
  const span = area.width + 240;
  const birds: Bird[] = [];
  for (let index = 0; index < BIRDS; index += 1) {
    const speed = 38 + random() * 18;
    const lane = random() * area.height * 0.45;
    const start = random() * span;
    const flap = random() * TAU;
    birds.push({
      x: ((start + t * speed) % span) - 120,
      y: 30 + lane + Math.sin(t * 0.7 + flap) * 8,
      wings: Math.sin(t * 9 + flap) > 0 ? 1 : 0,
      scale: 0.7 + random() * 0.5,
    });
  }
  return birds;
}

export type Cloud = { x: number; y: number; scale: number };

const CLOUDS = 4;

/** The shadows of clouds drifting over the ground at an instant, in screen pixels. */
export function cloudsOf(realMs: number, area: Area): Cloud[] {
  const t = realMs / 1000;
  const random = randomOf('clouds');
  const span = area.width + 700;
  const clouds: Cloud[] = [];
  for (let index = 0; index < CLOUDS; index += 1) {
    const start = random() * span;
    const y = random() * area.height;
    const speed = 7 + random() * 5;
    clouds.push({ x: ((start + t * speed) % span) - 350, y, scale: 1.4 + random() * 1.4 });
  }
  return clouds;
}

export type Firefly = { x: number; y: number; alpha: number };

const FIREFLIES = 26;

/** Fireflies on a warm night, wandering and blinking, in screen pixels. */
export function firefliesOf(realMs: number, area: Area): Firefly[] {
  const t = realMs / 1000;
  const random = randomOf('fireflies');
  const flies: Firefly[] = [];
  for (let index = 0; index < FIREFLIES; index += 1) {
    const home: Point = { x: random() * area.width, y: area.height * 0.25 + random() * area.height * 0.75 };
    const phase = random() * TAU;
    flies.push({
      x: home.x + Math.sin(t * 0.4 + phase) * 30 + Math.sin(t * 1.1 + phase * 2) * 8,
      y: home.y + Math.cos(t * 0.3 + phase) * 18,
      alpha: Math.max(0, Math.sin(t * 1.7 + phase)) ** 2,
    });
  }
  return flies;
}

/** How much a patch of water glints at an instant, 0 to 1. Most of the time it does not. */
export function glintOf(id: string, realMs: number): number {
  const wave = Math.sin((realMs / 1000) * 1.3 + phaseOf(id));
  return wave > 0.82 ? (wave - 0.82) / 0.18 : 0;
}
