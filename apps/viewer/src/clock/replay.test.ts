// S7.18: replay speeds and the scrubber.
import { describe, expect, it } from 'vitest';

import { PlaybackClock, REPLAY_SPEEDS, isReplaySpeed, nextReplaySpeed, scrubberFraction, scrubberInstant } from './replay.ts';

const NOW = Date.parse('2026-12-22T14:05:00Z');
const DAY = '2026-12-20';
const DAY_START = Date.parse('2026-12-20T00:00:00Z');

describe('replay speeds (S7.18, 10.5)', () => {
  it('offers 1x, 4x, 16x and 60x, and goes round them', () => {
    expect(REPLAY_SPEEDS).toEqual([1, 4, 16, 60]);
    expect(REPLAY_SPEEDS.map(nextReplaySpeed)).toEqual([4, 16, 60, 1]);
    expect([1, 4, 16, 60, 2, 0, -1, 61].map(isReplaySpeed)).toEqual([true, true, true, true, false, false, false, false]);
  });

  it('runs live at the visitor\'s clock plus the offset to the server', () => {
    const clock = new PlaybackClock(7_200_000);
    expect(clock.read(NOW - 7_200_000)).toEqual({ mode: 'live', townMs: NOW, speed: 1, replayDate: null });
    expect(clock.liveMs(1000)).toBe(7_201_000);
    expect(new PlaybackClock(-500).read(NOW).townMs).toBe(NOW - 500);
  });

  it.each(REPLAY_SPEEDS)('replays the past at %sx', (speed) => {
    const clock = new PlaybackClock(0);
    clock.replayFrom(DAY_START, NOW);
    clock.setSpeed(speed, NOW);
    expect(clock.read(NOW)).toEqual({ mode: 'replay', townMs: DAY_START, speed, replayDate: DAY });
    // Ten real seconds later, town time has moved on by ten seconds times the speed.
    expect(clock.read(NOW + 10_000)).toEqual({ mode: 'replay', townMs: DAY_START + 10_000 * speed, speed, replayDate: DAY });
  });

  it('changes speed without moving the replay from where it is', () => {
    const clock = new PlaybackClock(0);
    clock.replayFrom(DAY_START, NOW);
    clock.setSpeed(60, NOW + 5_000);
    expect(clock.read(NOW + 5_000).townMs).toBe(DAY_START + 5_000);
    expect(clock.read(NOW + 6_000).townMs).toBe(DAY_START + 5_000 + 60_000);
    clock.setSpeed(4, NOW + 6_000);
    expect(clock.read(NOW + 7_000).townMs).toBe(DAY_START + 65_000 + 4_000);
  });

  it('names the day being replayed as the replay crosses midnight', () => {
    const clock = new PlaybackClock(0);
    clock.replayFrom(DAY_START + 86_400_000 - 1000, NOW);
    expect(clock.read(NOW).replayDate).toBe('2026-12-20');
    expect(clock.read(NOW + 1000).replayDate).toBe('2026-12-21');
  });

  it('turns live again when the replay catches up with the present', () => {
    const clock = new PlaybackClock(0);
    clock.replayFrom(NOW - 60_000, NOW);
    clock.setSpeed(60, NOW);
    expect(clock.read(NOW + 500).mode).toBe('replay');
    // After two real seconds the replay has covered two minutes and passed the present.
    expect(clock.read(NOW + 2_000)).toEqual({ mode: 'live', townMs: NOW + 2_000, speed: 1, replayDate: null });
    // And stays live, at the speed of real time.
    expect(clock.read(NOW + 3_000)).toEqual({ mode: 'live', townMs: NOW + 3_000, speed: 1, replayDate: null });
  });

  it('treats a replay of the present or the future as live', () => {
    const clock = new PlaybackClock(0);
    clock.replayFrom(NOW, NOW);
    expect(clock.read(NOW).mode).toBe('live');
    clock.replayFrom(NOW + 1, NOW);
    expect(clock.read(NOW).mode).toBe('live');
  });

  it('keeps a chosen speed for the replay that follows, and drops it on going live', () => {
    const clock = new PlaybackClock(0);
    clock.setSpeed(16, NOW);
    expect(clock.read(NOW).speed).toBe(1);
    clock.replayFrom(DAY_START, NOW);
    expect(clock.read(NOW + 1000)).toMatchObject({ mode: 'replay', speed: 16, townMs: DAY_START + 16_000 });
    clock.goLive();
    expect(clock.read(NOW + 1000)).toMatchObject({ mode: 'live', speed: 1, townMs: NOW + 1000 });
  });
});

describe('the scrubber (S7.18, 10.5)', () => {
  it('covers the day from 00:00 to the last instant before midnight', () => {
    expect(scrubberInstant(DAY, 0)).toBe(DAY_START);
    expect(scrubberInstant(DAY, 0.5)).toBe(DAY_START + 43_200_000);
    expect(scrubberInstant(DAY, 1)).toBe(DAY_START + 86_400_000 - 1);
    expect(scrubberFraction(DAY, DAY_START)).toBe(0);
    expect(scrubberFraction(DAY, DAY_START + 21_600_000)).toBe(0.25);
  });

  it('holds a place outside the day to its ends', () => {
    expect(scrubberInstant(DAY, -3)).toBe(DAY_START);
    expect(scrubberInstant(DAY, 7)).toBe(DAY_START + 86_400_000 - 1);
    expect(scrubberInstant(DAY, Number.NaN)).toBe(DAY_START);
    expect(scrubberFraction(DAY, DAY_START - 5)).toBe(0);
    expect(scrubberFraction(DAY, DAY_START + 2 * 86_400_000)).toBe(1);
  });

  it('gives back the place it was given', () => {
    for (const fraction of [0, 0.1, 0.25, 0.5, 0.75, 0.999]) expect(scrubberFraction(DAY, scrubberInstant(DAY, fraction))).toBeCloseTo(fraction, 6);
  });
});
