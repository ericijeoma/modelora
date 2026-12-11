import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  ManualClock,
  addDays,
  addHours,
  dateIdOf,
  dateOfHour,
  dayNumber,
  daysBetween,
  hourIdOf,
  hourOfDate,
  hourOfDay,
  hourRange,
  hoursBetween,
  monthOf,
  nextHour,
  previousHour,
  startOfHour,
  systemClock,
  townTime,
  weekdayOf,
} from './index.ts';

const MS_PER_HOUR = 3_600_000;
/** Instants from year 1900 to year 2200, the oracle being JavaScript's own Date. */
const instant = fc.integer({ min: -2_208_988_800_000, max: 7_258_118_400_000 }).map((ms) => new Date(ms));
const WEEKDAYS_FROM_SUNDAY = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

describe('hour ids (S2.11)', () => {
  it('names the hour of an instant the way ISO 8601 does', () => {
    fc.assert(
      fc.property(instant, (date) => {
        expect(hourIdOf(date)).toBe(date.toISOString().slice(0, 13));
        expect(dateIdOf(date)).toBe(date.toISOString().slice(0, 10));
      }),
    );
  });

  it('round trips: the start of an hour id names the same hour', () => {
    fc.assert(
      fc.property(instant, (date) => {
        const hourId = hourIdOf(date);
        const start = startOfHour(hourId);
        expect(hourIdOf(start)).toBe(hourId);
        expect(start.getTime()).toBeLessThanOrEqual(date.getTime());
        expect(date.getTime() - start.getTime()).toBeLessThan(MS_PER_HOUR);
        expect(start.toISOString()).toBe(`${hourId}:00:00.000Z`);
      }),
    );
  });

  it('next and previous move exactly one hour and undo each other', () => {
    fc.assert(
      fc.property(instant, (date) => {
        const hourId = hourIdOf(date);
        expect(startOfHour(nextHour(hourId)).getTime()).toBe(startOfHour(hourId).getTime() + MS_PER_HOUR);
        expect(startOfHour(previousHour(hourId)).getTime()).toBe(startOfHour(hourId).getTime() - MS_PER_HOUR);
        expect(previousHour(nextHour(hourId))).toBe(hourId);
        expect(nextHour(previousHour(hourId))).toBe(hourId);
        expect(nextHour(hourId) > hourId).toBe(true);
      }),
    );
  });

  it('adds and measures hours consistently with the real calendar', () => {
    fc.assert(
      fc.property(instant, fc.integer({ min: -100_000, max: 100_000 }), (date, hours) => {
        const hourId = hourIdOf(date);
        const moved = addHours(hourId, hours);
        expect(startOfHour(moved).getTime()).toBe(startOfHour(hourId).getTime() + hours * MS_PER_HOUR);
        expect(hoursBetween(hourId, moved)).toBe(hours);
        expect(hoursBetween(moved, hourId)).toBe(-hours === 0 ? 0 : -hours);
      }),
    );
  });

  it('crosses days, months, leap days and years correctly', () => {
    expect(nextHour('2026-12-31T23')).toBe('2027-01-01T00');
    expect(previousHour('2027-01-01T00')).toBe('2026-12-31T23');
    expect(nextHour('2028-02-28T23')).toBe('2028-02-29T00');
    expect(nextHour('2027-02-28T23')).toBe('2027-03-01T00');
    expect(nextHour('2100-02-28T23')).toBe('2100-03-01T00');
    expect(nextHour('2000-02-28T23')).toBe('2000-02-29T00');
    expect(addHours('2026-12-22T14', 0)).toBe('2026-12-22T14');
    expect(addHours('2026-12-22T14', 24)).toBe('2026-12-23T14');
    expect(addHours('1970-01-01T00', -1)).toBe('1969-12-31T23');
  });

  it('lists a range of hours with both ends included', () => {
    expect(hourRange('2026-12-22T22', '2026-12-23T01')).toEqual(['2026-12-22T22', '2026-12-22T23', '2026-12-23T00', '2026-12-23T01']);
    expect(hourRange('2026-12-22T22', '2026-12-22T22')).toEqual(['2026-12-22T22']);
    expect(hourRange('2026-12-22T22', '2026-12-22T21')).toEqual([]);
  });

  it('splits an hour id into its day and hour, and puts them back together', () => {
    fc.assert(
      fc.property(instant, (date) => {
        const hourId = hourIdOf(date);
        expect(dateOfHour(hourId)).toBe(date.toISOString().slice(0, 10));
        expect(hourOfDay(hourId)).toBe(date.getUTCHours());
        expect(hourOfDate(dateOfHour(hourId), hourOfDay(hourId))).toBe(hourId);
        expect(monthOf(dateOfHour(hourId))).toBe(date.getUTCMonth() + 1);
        expect(weekdayOf(dateOfHour(hourId))).toBe(WEEKDAYS_FROM_SUNDAY[date.getUTCDay()]);
      }),
    );
  });

  it('adds and measures days consistently with the real calendar', () => {
    fc.assert(
      fc.property(instant, fc.integer({ min: -5000, max: 5000 }), (date, days) => {
        const day = dateIdOf(date);
        const moved = addDays(day, days);
        expect(moved).toBe(new Date(Date.parse(`${day}T00:00:00Z`) + days * 24 * MS_PER_HOUR).toISOString().slice(0, 10));
        expect(daysBetween(day, moved)).toBe(days);
      }),
    );
  });

  it('knows the weekdays', () => {
    expect(weekdayOf('1970-01-01')).toBe('thursday');
    expect(weekdayOf('2026-12-22')).toBe('tuesday');
    expect(weekdayOf('2026-12-26')).toBe('saturday');
    expect(weekdayOf('2026-12-27')).toBe('sunday');
    expect(weekdayOf('2026-12-28')).toBe('monday');
    expect(weekdayOf('1969-12-31')).toBe('wednesday');
  });

  it('counts town days from the founding day, which is day 1', () => {
    expect(dayNumber('2026-12-10T12', '2026-12-10T12')).toBe(1);
    expect(dayNumber('2026-12-10T12', '2026-12-10T23')).toBe(1);
    expect(dayNumber('2026-12-10T12', '2026-12-11T00')).toBe(2);
    expect(dayNumber('2026-12-10T23', '2027-01-08T05')).toBe(30);
  });

  it('writes town time at minute precision', () => {
    expect(townTime('2026-12-22T14', 5)).toBe('2026-12-22T14:05Z');
    expect(townTime('2026-12-22T14', 0)).toBe('2026-12-22T14:00Z');
    expect(townTime('2026-12-22T14', 59)).toBe('2026-12-22T14:59Z');
  });

  it.each([
    ['an hour of 24', () => nextHour('2026-12-22T24')],
    ['a month of 13', () => nextHour('2026-13-01T00')],
    ['a day that does not exist', () => nextHour('2026-02-30T00')],
    ['29 February in a common year', () => dateOfHour('2027-02-29T00')],
    ['a date without an hour', () => hourOfDay('2026-12-22')],
    ['town time', () => addHours('2026-12-22T14:05Z', 1)],
    ['an hour id where a date is wanted', () => weekdayOf('2026-12-22T14')],
    ['a month of zero', () => monthOf('2026-00-10')],
    ['a day of zero', () => addDays('2026-01-00', 1)],
    ['a fractional number of hours', () => addHours('2026-12-22T14', 0.5)],
    ['a fractional number of days', () => addDays('2026-12-22', 1.5)],
    ['minute 60', () => townTime('2026-12-22T14', 60)],
    ['minute -1', () => townTime('2026-12-22T14', -1)],
    ['a fractional minute', () => townTime('2026-12-22T14', 1.5)],
    ['town time of a bad hour', () => townTime('2026-12-22T25', 0)],
    ['hour 24 of a day', () => hourOfDate('2026-12-22', 24)],
    ['hour -1 of a day', () => hourOfDate('2026-12-22', -1)],
    ['a fractional hour of a day', () => hourOfDate('2026-12-22', 1.5)],
    ['a year past 9999', () => addDays('9999-12-31', 1)],
    ['a year before 0000', () => addDays('0000-01-01', -1)],
    ['an invalid instant', () => hourIdOf(new Date(Number.NaN))],
  ])('throws RangeError for %s', (_name, attempt) => {
    expect(attempt).toThrow(RangeError);
  });

  it('reaches the first and last representable days', () => {
    expect(addDays('9999-12-30', 1)).toBe('9999-12-31');
    expect(addDays('0000-01-02', -1)).toBe('0000-01-01');
    expect(hourOfDate('2026-12-22', 0)).toBe('2026-12-22T00');
    expect(hourOfDate('2026-12-22', 23)).toBe('2026-12-22T23');
  });
});

describe('clocks', () => {
  it('ManualClock only moves when told to', async () => {
    const clock = new ManualClock('2026-12-22T14:07:00Z');
    expect(clock.now().toISOString()).toBe('2026-12-22T14:07:00.000Z');
    expect(clock.now().toISOString()).toBe('2026-12-22T14:07:00.000Z');
    clock.advance(90_000);
    expect(clock.now().toISOString()).toBe('2026-12-22T14:08:30.000Z');
    await clock.sleep(30_000);
    expect(clock.now().toISOString()).toBe('2026-12-22T14:09:00.000Z');
    await clock.sleep(-5);
    expect(clock.now().toISOString()).toBe('2026-12-22T14:09:00.000Z');
    clock.set(new Date('2027-01-01T00:00:00Z'));
    expect(hourIdOf(clock.now())).toBe('2027-01-01T00');
  });

  it('ManualClock hands out copies, so callers cannot move it by accident', () => {
    const clock = new ManualClock('2026-12-22T14:07:00Z');
    clock.now().setUTCFullYear(1999);
    expect(clock.now().toISOString()).toBe('2026-12-22T14:07:00.000Z');
  });

  it('ManualClock refuses invalid dates and going backwards', () => {
    expect(() => new ManualClock('not a date')).toThrow(RangeError);
    const clock = new ManualClock('2026-12-22T14:07:00Z');
    expect(() => clock.set('nonsense')).toThrow(RangeError);
    expect(() => clock.advance(-1)).toThrow(RangeError);
    expect(() => clock.advance(Number.NaN)).toThrow(RangeError);
    clock.advance(0);
    expect(clock.now().toISOString()).toBe('2026-12-22T14:07:00.000Z');
  });

  it('the system clock tells the real time and really waits', async () => {
    const before = Date.now();
    const now = systemClock.now().getTime();
    expect(now).toBeGreaterThanOrEqual(before);
    expect(now).toBeLessThanOrEqual(Date.now());
    await systemClock.sleep(20);
    expect(Date.now() - before).toBeGreaterThanOrEqual(15);
    await systemClock.sleep(-100);
  });
});
