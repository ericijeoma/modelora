/**
 * The clock the village is played against (MODELORA.md 10.5): real time when live; any day of
 * the past, at a chosen speed, in replay.
 */
import type { DateId } from '@modelora/contracts/published';

import { DAY_MS, dateIdAt, dateStartMs } from './town-time.ts';

export const REPLAY_SPEEDS = [1, 4, 16, 60] as const;
export type ReplaySpeed = (typeof REPLAY_SPEEDS)[number];

export function isReplaySpeed(value: number): value is ReplaySpeed {
  return (REPLAY_SPEEDS as readonly number[]).includes(value);
}

/** The speed after this one, going round: 1, 4, 16, 60, and 1 again. */
export function nextReplaySpeed(speed: ReplaySpeed): ReplaySpeed {
  return REPLAY_SPEEDS[(REPLAY_SPEEDS.indexOf(speed) + 1) % REPLAY_SPEEDS.length] ?? 1;
}

/** Where an instant sits in its town day: 0 at 00:00, up to 1 at the next midnight. */
export function scrubberFraction(date: DateId, ms: number): number {
  return Math.min(1, Math.max(0, (ms - dateStartMs(date)) / DAY_MS));
}

/** The instant of a place on the scrubber of a day. The very end is the last instant of the day. */
export function scrubberInstant(date: DateId, fraction: number): number {
  const share = Number.isFinite(fraction) ? Math.min(1, Math.max(0, fraction)) : 0;
  return dateStartMs(date) + Math.min(DAY_MS - 1, Math.round(share * DAY_MS));
}

export type ClockMode = 'live' | 'replay';
export type ClockReading = { mode: ClockMode; townMs: number; speed: ReplaySpeed; replayDate: DateId | null };

/**
 * Town time as a function of the visitor's clock. Live: the visitor's clock plus the offset to
 * the server. Replay: an anchor in the past that runs forward at the chosen speed, and turns
 * live again when it catches up with the present.
 */
export class PlaybackClock {
  readonly #offsetMs: number;
  #mode: ClockMode = 'live';
  #speed: ReplaySpeed = 1;
  /** In replay: town time at `#anchorReal` on the visitor's clock. */
  #anchorTown = 0;
  #anchorReal = 0;

  constructor(offsetMs: number) {
    this.#offsetMs = offsetMs;
  }

  /** Server time for an instant of the visitor's clock. */
  liveMs(realMs: number): number {
    return realMs + this.#offsetMs;
  }

  read(realMs: number): ClockReading {
    const live = this.liveMs(realMs);
    if (this.#mode === 'replay') {
      const townMs = this.#anchorTown + (realMs - this.#anchorReal) * this.#speed;
      if (townMs < live) return { mode: 'replay', townMs, speed: this.#speed, replayDate: dateIdAt(townMs) };
      // The replay has caught up with the present.
      this.goLive();
    }
    return { mode: 'live', townMs: live, speed: 1, replayDate: null };
  }

  /** Starts, or moves, the replay at an instant of town time. An instant in the future is live. */
  replayFrom(townMs: number, realMs: number): void {
    if (townMs >= this.liveMs(realMs)) {
      this.goLive();
      return;
    }
    this.#mode = 'replay';
    this.#anchorTown = townMs;
    this.#anchorReal = realMs;
  }

  /** Changes the speed without moving the replay from where it is. */
  setSpeed(speed: ReplaySpeed, realMs: number): void {
    const reading = this.read(realMs);
    this.#speed = speed;
    if (reading.mode === 'replay') {
      this.#anchorTown = reading.townMs;
      this.#anchorReal = realMs;
    }
  }

  goLive(): void {
    this.#mode = 'live';
    this.#speed = 1;
  }
}
