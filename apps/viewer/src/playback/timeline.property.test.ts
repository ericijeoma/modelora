// Property P16 (MODELORA.md 11.3, S7.12): playback positions are continuous. A citizen never
// moves more than one tile between two frames unless an action flagged `teleport` begins there.
import type { PublishedAction, Tile } from '@modelora/contracts/published';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { REPLAY_SPEEDS } from '../clock/replay.ts';
import { FRAMES_PER_SECOND, MAX_TILES_PER_MINUTE, buildTrack, positionAt } from './timeline.ts';

const tile = fc.tuple(fc.integer({ min: 0, max: 63 }), fc.integer({ min: 0, max: 63 }));

/** A corner path as the Town System publishes them: each stretch runs along one axis. */
const cornerPath: fc.Arbitrary<Tile[]> = fc.tuple(tile, fc.array(fc.tuple(fc.boolean(), fc.integer({ min: 0, max: 63 })), { maxLength: 5 })).map(([start, turns]) => {
  const tiles: Tile[] = [start];
  let [x, y] = start;
  for (const [alongX, to] of turns) {
    if (alongX) x = to;
    else y = to;
    tiles.push([x, y]);
  }
  return tiles;
});

const action: fc.Arbitrary<PublishedAction> = fc.record({
  id: fc.constant('a'.repeat(16)),
  citizenId: fc.constant('oak.ember.1'),
  verb: fc.constantFrom('walk', 'work', 'talk', 'rest', 'arrive', 'depart', 'visit' as const),
  placeId: fc.constant('square'),
  spotId: fc.constant('gather-1'),
  startMinute: fc.integer({ min: 0, max: 59 }),
  // Stated walk times of every kind: none at all, far too short, honest, and long.
  walkMinutes: fc.oneof(fc.constant(0), fc.double({ min: 0, max: 0.2, noNaN: true }), fc.double({ min: 0, max: 30, noNaN: true })),
  durationMinutes: fc.integer({ min: 10, max: 60 }),
  path: fc.oneof(fc.constant<Tile[]>([]), cornerPath),
  partnerId: fc.constant(null),
  teleport: fc.boolean(),
  caption: fc.constant('Something happens.'),
});

/** The counterexample CI found (seed 1537720390): a teleport at minute 32, and an action with no path. */
const teleportAt32: PublishedAction = { id: 'a'.repeat(16), citizenId: 'oak.ember.1', verb: 'walk', placeId: 'square', spotId: 'gather-1', startMinute: 32, walkMinutes: 0, durationMinutes: 10, path: [[0, 0]], partnerId: null, teleport: true, caption: 'Something happens.' };
const standingAt0: PublishedAction = { ...teleportAt32, startMinute: 0, path: [], teleport: false };

const start = fc.option(fc.record({ x: fc.integer({ min: 0, max: 63 }), y: fc.integer({ min: 0, max: 63 }) }), { nil: null });

describe('P16 playback continuity (11.3, S7.12)', () => {
  it('a citizen never moves more than one tile between frames unless the action is flagged teleport', () => {
    fc.assert(
      fc.property(start, fc.array(action, { maxLength: 6 }), fc.constantFrom(...REPLAY_SPEEDS), fc.double({ min: 0, max: 1, noNaN: true }), (from, actions, speed, phase) => {
        const track = buildTrack('oak.ember.1', from, actions, () => ({ x: 20, y: 20 }));
        // Town minutes that pass between two frames at this replay speed.
        const frame = speed / (FRAMES_PER_SECOND * 60);
        // At real-time speeds an hour is 108,000 frames: look at a stretch of it, wherever `phase` puts it.
        const frames = Math.min(Math.ceil(60 / frame), 6000);
        const begin = phase * Math.max(0, 60 - frames * frame);
        let before = positionAt(track.steps, begin);
        let previous = begin;
        for (let index = 1; index <= frames; index += 1) {
          const minute = begin + index * frame;
          const now = positionAt(track.steps, minute);
          if (before !== null && now !== null) {
            const moved = Math.hypot(now.x - before.x, now.y - before.y);
            // Between the two frames as they were drawn: `minute - frame` can round to just past a
            // teleport at the very minute the earlier frame was drawn before.
            const jumped = actions.some((candidate) => candidate.teleport && candidate.startMinute > previous && candidate.startMinute <= minute);
            if (!jumped) expect(moved).toBeLessThanOrEqual(1);
          }
          before = now;
          previous = minute;
        }
      }),
      // Found on CI: a teleport at minute 32, between two frames whose times round either side of it.
      { examples: [[null, [teleportAt32, standingAt0], 16, 1]] },
    );
  }, 180_000);

  it('a way through the hour has a jump only where a teleport or a first appearance puts one', () => {
    fc.assert(
      fc.property(start, fc.array(action, { maxLength: 6 }), (from, actions) => {
        const track = buildTrack('oak.ember.1', from, actions, () => ({ x: 20, y: 20 }));
        for (let index = 1; index < track.steps.length; index += 1) {
          const a = track.steps[index - 1];
          const b = track.steps[index];
          if (a === undefined || b === undefined) continue;
          expect(b.minute).toBeGreaterThanOrEqual(a.minute);
          const length = Math.hypot(b.x - a.x, b.y - a.y);
          if (b.minute === a.minute) {
            // A jump: only an action flagged teleport, beginning at that very minute, makes one.
            if (length > 0) expect(actions.some((candidate) => candidate.teleport && candidate.startMinute === b.minute)).toBe(true);
          } else {
            // A walk: never faster than the limit.
            expect(length / (b.minute - a.minute)).toBeLessThanOrEqual(MAX_TILES_PER_MINUTE * (1 + 1e-9));
          }
        }
      }),
    );
  });
});
