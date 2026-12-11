// The arithmetic of hour ids, date ids and town time. The village counts every hour and every day
// with these functions and nothing else, so they are checked against the calendar itself.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  addDays,
  addHours,
  dateFromDayIndex,
  dateOfHour,
  dayIndex,
  dayNumber,
  daysBetween,
  hourIdFromIndex,
  hourIndex,
  hourOfDate,
  hourOfDay,
  hourRange,
  hoursBetween,
  monthOf,
  nextHour,
  previousHour,
  townTime,
  weekdayOf,
} from './time.ts';
import { WEEKDAYS } from './vocab.ts';

const DAY_MS = 86_400_000;
const FIRST_DAY = -719_528; // 0000-01-01
const LAST_DAY = 2_932_896; // 9999-12-31

/** The same day by the platform's own calendar, which also knows the years before 100. */
const calendarDate = (index: number): string => new Date(index * DAY_MS).toISOString().slice(0, 10).replace(/^\+0?/u, '');
const aDay = fc.integer({ min: FIRST_DAY, max: LAST_DAY });
const anHour = fc.integer({ min: FIRST_DAY * 24, max: LAST_DAY * 24 + 23 });

describe('days', () => {
  it('counts days from 1970-01-01', () => {
    expect(dayIndex('1970-01-01')).toBe(0);
    expect(dayIndex('1970-01-02')).toBe(1);
    expect(dayIndex('1969-12-31')).toBe(-1);
    expect(dayIndex('1970-12-31')).toBe(364);
    expect(dayIndex('1971-01-01')).toBe(365);
    expect(dayIndex('2000-02-29')).toBe(11_016);
    expect(dayIndex('2000-03-01')).toBe(11_017);
    expect(dayIndex('2026-12-10')).toBe(20_797);
    expect(dayIndex('0000-01-01')).toBe(FIRST_DAY);
    expect(dayIndex('9999-12-31')).toBe(LAST_DAY);
  });

  it('names the day of an index', () => {
    expect(dateFromDayIndex(0)).toBe('1970-01-01');
    expect(dateFromDayIndex(-1)).toBe('1969-12-31');
    expect(dateFromDayIndex(59)).toBe('1970-03-01');
    expect(dateFromDayIndex(11_016)).toBe('2000-02-29');
    expect(dateFromDayIndex(20_797)).toBe('2026-12-10');
    expect(dateFromDayIndex(FIRST_DAY)).toBe('0000-01-01');
    expect(dateFromDayIndex(FIRST_DAY + 59)).toBe('0000-02-29');
    expect(dateFromDayIndex(LAST_DAY)).toBe('9999-12-31');
    // Years and months are written at full width.
    expect(dateFromDayIndex(dayIndex('0987-06-05'))).toBe('0987-06-05');
  });

  it('agrees with the calendar on every day of the years 0000 to 9999', () => {
    fc.assert(
      fc.property(aDay, (index) => {
        expect(dateFromDayIndex(index)).toBe(calendarDate(index));
        expect(dayIndex(calendarDate(index))).toBe(index);
      }),
    );
  });

  it('walks every day of four centuries without a gap, leap days included', () => {
    let date = '1896-01-01';
    const start = dayIndex(date);
    for (let offset = 0; offset < 146_097; offset += 37) {
      date = dateFromDayIndex(start + offset);
      expect(dayIndex(date)).toBe(start + offset);
      expect(date).toBe(calendarDate(start + offset));
    }
  });

  it('knows the leap years: every fourth, but of the centuries only every fourth', () => {
    for (const leap of ['2024-02-29', '2000-02-29', '1600-02-29', '0004-02-29', '0000-02-29']) expect(dateFromDayIndex(dayIndex(leap))).toBe(leap);
    for (const none of ['2023-02-29', '1900-02-29', '2100-02-29', '2026-02-29']) expect(() => dayIndex(none)).toThrow(new RangeError(`"${none}" is not a real date`));
  });

  it('refuses a day that is not on the calendar', () => {
    for (const wrong of ['2026-02-30', '2026-04-31', '2026-13-01', '2026-00-10', '2026-01-00', '2026-01-32', '2026-12-32']) {
      expect(() => dayIndex(wrong)).toThrow(new RangeError(`"${wrong}" is not a real date`));
    }
  });

  it('refuses what is not written as a date id', () => {
    for (const wrong of ['2026-1-01', '2026-12-10T05', '26-12-10', '2026/12/10', '', ' 2026-12-10', '2026-12-10 ', '12026-12-10']) {
      expect(() => dayIndex(wrong)).toThrow(new RangeError(`"${wrong}" is not a date id`));
    }
  });

  it('refuses an index that is no day, or a day outside the years 0000 to 9999', () => {
    expect(() => dateFromDayIndex(1.5)).toThrow(new RangeError('day index 1.5 is not an integer'));
    expect(() => dateFromDayIndex(Number.NaN)).toThrow(new RangeError('day index NaN is not an integer'));
    expect(() => dateFromDayIndex(FIRST_DAY - 1)).toThrow(new RangeError(`day index ${String(FIRST_DAY - 1)} is outside years 0000 to 9999`));
    expect(() => dateFromDayIndex(LAST_DAY + 1)).toThrow(new RangeError(`day index ${String(LAST_DAY + 1)} is outside years 0000 to 9999`));
  });

  it('adds days and counts the days between two dates', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2027-01-01', -1)).toBe('2026-12-31');
    expect(addDays('2024-02-28', 1)).toBe('2024-02-29');
    expect(addDays('2023-02-28', 1)).toBe('2023-03-01');
    expect(addDays('2026-12-10', 0)).toBe('2026-12-10');
    expect(addDays('2026-12-10', 365)).toBe('2027-12-10');
    expect(daysBetween('2026-12-10', '2026-12-10')).toBe(0);
    expect(daysBetween('2026-12-10', '2026-12-24')).toBe(14);
    expect(daysBetween('2026-12-24', '2026-12-10')).toBe(-14);
    expect(daysBetween('2024-01-01', '2025-01-01')).toBe(366);
    fc.assert(
      fc.property(aDay, fc.integer({ min: -400, max: 400 }), (index, days) => {
        fc.pre(index + days >= FIRST_DAY && index + days <= LAST_DAY);
        const date = dateFromDayIndex(index);
        expect(daysBetween(date, addDays(date, days))).toBe(days);
      }),
    );
  });

  it('names the weekday: 1970-01-01 was a Thursday, and a week starts on Monday', () => {
    expect(weekdayOf('1970-01-01')).toBe('thursday');
    expect(weekdayOf('1969-12-31')).toBe('wednesday');
    expect(weekdayOf('1969-12-28')).toBe('sunday');
    expect(weekdayOf('1969-12-29')).toBe('monday');
    expect(weekdayOf('2026-12-10')).toBe('thursday');
    expect(['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13'].map(weekdayOf)).toEqual([...WEEKDAYS]);
    expect(weekdayOf('0000-01-01')).toBe('saturday');
    fc.assert(
      fc.property(aDay, (index) => {
        // The platform counts from Sunday.
        expect(weekdayOf(dateFromDayIndex(index))).toBe(WEEKDAYS[(new Date(index * DAY_MS).getUTCDay() + 6) % 7]);
      }),
    );
  });

  it('gives the month, 1 to 12, of a real date only', () => {
    expect(['2026-01-31', '2026-02-01', '2026-09-30', '2026-10-01', '2026-12-31'].map(monthOf)).toEqual([1, 2, 9, 10, 12]);
    expect(() => monthOf('2026-02-30')).toThrow(RangeError);
    expect(() => monthOf('2026-12')).toThrow(RangeError);
  });
});

describe('hours', () => {
  it('counts hours from 1970-01-01T00', () => {
    expect(hourIndex('1970-01-01T00')).toBe(0);
    expect(hourIndex('1970-01-01T23')).toBe(23);
    expect(hourIndex('1970-01-02T00')).toBe(24);
    expect(hourIndex('1969-12-31T23')).toBe(-1);
    expect(hourIndex('1969-12-31T00')).toBe(-24);
    expect(hourIndex('2026-12-10T12')).toBe(20_797 * 24 + 12);
    // Asked twice, an hour is still the same hour.
    expect(hourIndex('2026-12-10T12')).toBe(20_797 * 24 + 12);
  });

  it('names the hour of an index', () => {
    expect(hourIdFromIndex(0)).toBe('1970-01-01T00');
    expect(hourIdFromIndex(-1)).toBe('1969-12-31T23');
    expect(hourIdFromIndex(-24)).toBe('1969-12-31T00');
    expect(hourIdFromIndex(-25)).toBe('1969-12-30T23');
    expect(hourIdFromIndex(9)).toBe('1970-01-01T09');
    expect(hourIdFromIndex(20_797 * 24 + 12)).toBe('2026-12-10T12');
    expect(() => hourIdFromIndex(0.5)).toThrow(new RangeError('hour index 0.5 is not an integer'));
    expect(() => hourIdFromIndex((LAST_DAY + 1) * 24)).toThrow(RangeError);
  });

  it('goes from hour to index and back for every hour of the years 0000 to 9999', () => {
    fc.assert(
      fc.property(anHour, (index) => {
        const hourId = hourIdFromIndex(index);
        expect(hourIndex(hourId)).toBe(index);
        expect(hourId).toBe(`${calendarDate(Math.floor(index / 24))}T${String(((index % 24) + 24) % 24).padStart(2, '0')}`);
      }),
    );
  });

  it('stays right however many different hours it is asked about', () => {
    // More hours than are remembered at once: the earliest are worked out again.
    const start = hourIndex('2031-05-01T00');
    for (let offset = 0; offset < 5000; offset += 1) expect(hourIndex(hourIdFromIndex(start + offset))).toBe(start + offset);
    for (let offset = 0; offset < 5000; offset += 499) expect(hourIndex(hourIdFromIndex(start + offset))).toBe(start + offset);
  });

  it('refuses an hour that is not on the clock or the calendar, each time it is asked', () => {
    for (let asked = 0; asked < 2; asked += 1) {
      expect(() => hourIndex('2026-12-10T24')).toThrow(new RangeError('"2026-12-10T24" is not a real hour'));
      expect(() => hourIndex('2026-12-10T99')).toThrow(new RangeError('"2026-12-10T99" is not a real hour'));
      expect(() => hourIndex('2026-02-30T05')).toThrow(new RangeError('"2026-02-30" is not a real date'));
      for (const wrong of ['2026-12-10', '2026-12-10T5', '2026-12-10T05:00', '2026-12-10 05', '', '2026-12-10T050', 'x2026-12-10T05']) {
        expect(() => hourIndex(wrong)).toThrow(new RangeError(`"${wrong}" is not an hour id`));
      }
    }
  });

  it('steps forward and back across days, months and years', () => {
    expect(nextHour('2026-12-10T22')).toBe('2026-12-10T23');
    expect(nextHour('2026-12-10T23')).toBe('2026-12-11T00');
    expect(nextHour('2026-12-31T23')).toBe('2027-01-01T00');
    expect(nextHour('2024-02-28T23')).toBe('2024-02-29T00');
    expect(previousHour('2026-12-10T01')).toBe('2026-12-10T00');
    expect(previousHour('2026-12-10T00')).toBe('2026-12-09T23');
    expect(previousHour('2027-01-01T00')).toBe('2026-12-31T23');
    expect(addHours('2026-12-10T12', 0)).toBe('2026-12-10T12');
    expect(addHours('2026-12-10T12', 36)).toBe('2026-12-12T00');
    expect(addHours('2026-12-10T12', -13)).toBe('2026-12-09T23');
    expect(addHours('2026-12-10T12', 24 * 365)).toBe('2027-12-10T12');
    expect(() => addHours('2026-12-10T12', 0.5)).toThrow(RangeError);
    expect(() => nextHour('9999-12-31T23')).toThrow(RangeError);
    expect(() => previousHour('0000-01-01T00')).toThrow(RangeError);
  });

  it('counts the hours between two hours, with a sign', () => {
    expect(hoursBetween('2026-12-10T12', '2026-12-10T12')).toBe(0);
    expect(hoursBetween('2026-12-10T12', '2026-12-10T13')).toBe(1);
    expect(hoursBetween('2026-12-10T13', '2026-12-10T12')).toBe(-1);
    expect(hoursBetween('2026-12-10T12', '2026-12-12T11')).toBe(47);
    expect(hoursBetween('2026-12-31T23', '2027-01-01T00')).toBe(1);
    fc.assert(
      fc.property(anHour, fc.integer({ min: -10_000, max: 10_000 }), (index, hours) => {
        fc.pre(index + hours >= FIRST_DAY * 24 && index + hours <= LAST_DAY * 24 + 23);
        const hourId = hourIdFromIndex(index);
        expect(hoursBetween(hourId, addHours(hourId, hours))).toBe(hours);
        expect(hoursBetween(addHours(hourId, hours), hourId)).toBe(-hours === 0 ? 0 : -hours);
      }),
    );
  });

  it('lists the hours from one to another, both included', () => {
    expect(hourRange('2026-12-10T22', '2026-12-11T01')).toEqual(['2026-12-10T22', '2026-12-10T23', '2026-12-11T00', '2026-12-11T01']);
    expect(hourRange('2026-12-10T22', '2026-12-10T22')).toEqual(['2026-12-10T22']);
    expect(hourRange('2026-12-10T22', '2026-12-10T21')).toEqual([]);
    expect(hourRange('2026-12-10T22', '2026-12-09T22')).toEqual([]);
    expect(hourRange('2026-12-10T00', '2026-12-12T23')).toHaveLength(72);
  });

  it('gives the day and the hour of the day of an hour', () => {
    expect(dateOfHour('2026-12-10T00')).toBe('2026-12-10');
    expect(dateOfHour('2026-12-10T23')).toBe('2026-12-10');
    expect(() => dateOfHour('2026-12-10T24')).toThrow(RangeError);
    expect(() => dateOfHour('2026-02-30T05')).toThrow(RangeError);
    expect(() => dateOfHour('2026-12-10')).toThrow(RangeError);
    expect(hourOfDay('2026-12-10T00')).toBe(0);
    expect(hourOfDay('2026-12-10T07')).toBe(7);
    expect(hourOfDay('2026-12-10T23')).toBe(23);
    expect(hourOfDay('1969-12-31T23')).toBe(23);
    expect(hourOfDay('0000-01-01T05')).toBe(5);
    expect(() => hourOfDay('2026-12-10T24')).toThrow(RangeError);
  });

  it('makes the hour id of an hour of a day', () => {
    expect(hourOfDate('2026-12-10', 0)).toBe('2026-12-10T00');
    expect(hourOfDate('2026-12-10', 9)).toBe('2026-12-10T09');
    expect(hourOfDate('2026-12-10', 23)).toBe('2026-12-10T23');
    expect(hourOfDate('1969-12-31', 23)).toBe('1969-12-31T23');
    for (const wrong of [24, -1, 1.5, Number.NaN]) expect(() => hourOfDate('2026-12-10', wrong)).toThrow(new RangeError(`${String(wrong)} is not an hour of the day`));
    expect(() => hourOfDate('2026-02-30', 5)).toThrow(new RangeError('"2026-02-30" is not a real date'));
  });
});

describe('town days and town time', () => {
  it('numbers town days from 1 on the date of Founding Hour, whatever the hour of founding', () => {
    expect(dayNumber('2026-12-10T12', '2026-12-10T12')).toBe(1);
    expect(dayNumber('2026-12-10T12', '2026-12-10T00')).toBe(1);
    expect(dayNumber('2026-12-10T12', '2026-12-10T23')).toBe(1);
    expect(dayNumber('2026-12-10T12', '2026-12-11T00')).toBe(2);
    expect(dayNumber('2026-12-10T23', '2026-12-11T00')).toBe(2);
    expect(dayNumber('2026-12-10T12', '2027-01-08T23')).toBe(30);
    expect(dayNumber('2026-12-10T12', '2027-12-10T00')).toBe(366);
    // The day before the founding is day 0: nothing lives then, and nothing is numbered wrongly.
    expect(dayNumber('2026-12-10T00', '2026-12-09T23')).toBe(0);
    expect(() => dayNumber('2026-12-10T24', '2026-12-10T12')).toThrow(RangeError);
    expect(() => dayNumber('2026-12-10T12', '2026-12-10T24')).toThrow(RangeError);
  });

  it('writes town time as the hour, a minute at two digits, and Z', () => {
    expect(townTime('2026-12-22T14', 5)).toBe('2026-12-22T14:05Z');
    expect(townTime('2026-12-22T14', 0)).toBe('2026-12-22T14:00Z');
    expect(townTime('2026-12-22T14', 59)).toBe('2026-12-22T14:59Z');
    expect(townTime('2026-12-22T00', 10)).toBe('2026-12-22T00:10Z');
    for (const wrong of [60, -1, 0.5, Number.NaN]) expect(() => townTime('2026-12-22T14', wrong)).toThrow(new RangeError(`${String(wrong)} is not a minute of the hour`));
    expect(() => townTime('2026-12-22T24', 5)).toThrow(new RangeError('"2026-12-22T24" is not a real hour'));
    expect(() => townTime('2026-12-22', 5)).toThrow(new RangeError('"2026-12-22" is not an hour id'));
  });
});
