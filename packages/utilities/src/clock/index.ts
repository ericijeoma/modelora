/**
 * An injectable clock, and the hour id helpers (MODELORA.md 3.5).
 *
 * Nothing outside this module and the composition file reads the real time. Code that needs "now"
 * or needs to wait is handed a `Clock`, so tests never sleep and never depend on the date.
 * The arithmetic on hour ids is pure and lives in `@modelora/contracts`, where the pure Simulating
 * engine can reach it; it is re-exported here so callers have one place to look.
 */
import { hourIdFromIndex, hourIndex } from '@modelora/contracts';
import type { DateId, HourId } from '@modelora/contracts';

export {
  addDays,
  addHours,
  dateOfHour,
  dayNumber,
  daysBetween,
  hourOfDate,
  hourOfDay,
  hourRange,
  hoursBetween,
  monthOf,
  nextHour,
  previousHour,
  townTime,
  weekdayOf,
} from '@modelora/contracts';

const MS_PER_HOUR = 3_600_000;

export interface Clock {
  /** The current instant. */
  now(): Date;
  /** Resolves after the given time has passed on this clock. */
  sleep(milliseconds: number): Promise<void>;
}

/** The real clock. Constructed only by the composition file. */
export const systemClock: Clock = {
  now: () => new Date(),
  sleep: (milliseconds) =>
    new Promise((resolve) => {
      setTimeout(resolve, Math.max(0, milliseconds));
    }),
};

/** A clock that only moves when told to. `sleep` moves it forward and resolves at once. */
export class ManualClock implements Clock {
  #ms: number;

  constructor(start: Date | string) {
    const ms = new Date(start).getTime();
    if (Number.isNaN(ms)) throw new RangeError(`"${String(start)}" is not a date`);
    this.#ms = ms;
  }

  now(): Date {
    return new Date(this.#ms);
  }

  advance(milliseconds: number): void {
    if (!Number.isFinite(milliseconds) || milliseconds < 0) throw new RangeError('a clock cannot go backwards');
    this.#ms += milliseconds;
  }

  set(instant: Date | string): void {
    const ms = new Date(instant).getTime();
    if (Number.isNaN(ms)) throw new RangeError(`"${String(instant)}" is not a date`);
    this.#ms = ms;
  }

  sleep(milliseconds: number): Promise<void> {
    this.advance(Math.max(0, milliseconds));
    return Promise.resolve();
  }
}

/** The id of the hour an instant falls in. */
export function hourIdOf(instant: Date): HourId {
  const ms = instant.getTime();
  if (Number.isNaN(ms)) throw new RangeError('cannot take the hour id of an invalid date');
  return hourIdFromIndex(Math.floor(ms / MS_PER_HOUR));
}

/** The instant an hour starts. */
export function startOfHour(hourId: HourId): Date {
  return new Date(hourIndex(hourId) * MS_PER_HOUR);
}

/** The UTC day an instant falls in. */
export function dateIdOf(instant: Date): DateId {
  return hourIdOf(instant).slice(0, 10);
}
