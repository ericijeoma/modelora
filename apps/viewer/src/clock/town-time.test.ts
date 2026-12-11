// S7.16: the date and time display of Section 10.5, at fixed times.
import { describe, expect, it } from 'vitest';

import { addHours, dateIdAt, dateStartMs, dayNumberAt, formatTownClock, hourIdAt, hourOfDay, hourStartMs, localTimeTooltip, minuteOfHour, seasonAt, seasonOfMonth, townDate, townHourMinute, weekdayAt } from './town-time.ts';

const at = (iso: string): number => Date.parse(iso);

describe('town time (S7.16, 10.5)', () => {
  it('shows Day N · Weekday D Mon · HH:MM · Season in town time', () => {
    expect(formatTownClock(at('2026-12-22T14:05:00Z'), '2026-12-11T09')).toBe('Day 12 · Tue 22 Dec · 14:05 · Winter');
    expect(formatTownClock(at('2026-12-11T09:00:00Z'), '2026-12-11T09')).toBe('Day 1 · Fri 11 Dec · 09:00 · Winter');
    // Seconds never show, and the minute does not round up.
    expect(formatTownClock(at('2026-12-22T14:05:59.999Z'), '2026-12-11T09')).toBe('Day 12 · Tue 22 Dec · 14:05 · Winter');
  });

  it('leaves the day out before the village is founded', () => {
    expect(formatTownClock(at('2026-12-22T14:05:00Z'), null)).toBe('Tue 22 Dec · 14:05 · Winter');
    expect(formatTownClock(at('2026-12-10T23:59:00Z'), '2026-12-11T09')).toBe('Thu 10 Dec · 23:59 · Winter');
  });

  it('counts day 1 as the whole UTC date of Founding Hour', () => {
    expect(dayNumberAt('2026-12-11T09', at('2026-12-11T00:00:00Z'))).toBe(1);
    expect(dayNumberAt('2026-12-11T09', at('2026-12-11T23:59:59Z'))).toBe(1);
    expect(dayNumberAt('2026-12-11T09', at('2026-12-12T00:00:00Z'))).toBe(2);
    expect(dayNumberAt('2026-12-11T09', at('2027-12-11T00:00:00Z'))).toBe(366);
    expect(dayNumberAt('2026-12-11T09', at('2026-12-10T23:59:59Z'))).toBe(0);
  });

  it.each([
    ['2026-02-28T23:59:59Z', 'winter', 'Winter'],
    ['2026-03-01T00:00:00Z', 'spring', 'Spring'],
    ['2026-05-31T23:59:59Z', 'spring', 'Spring'],
    ['2026-06-01T00:00:00Z', 'summer', 'Summer'],
    ['2026-08-31T23:59:59Z', 'summer', 'Summer'],
    ['2026-09-01T00:00:00Z', 'autumn', 'Autumn'],
    ['2026-11-30T23:59:59Z', 'autumn', 'Autumn'],
    ['2026-12-01T00:00:00Z', 'winter', 'Winter'],
    ['2027-01-15T12:00:00Z', 'winter', 'Winter'],
  ])('the season at %s is %s', (iso, season, shown) => {
    expect(seasonAt(at(iso))).toBe(season);
    expect(formatTownClock(at(iso), null).endsWith(`· ${shown}`)).toBe(true);
  });

  it('names the season of every month', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(seasonOfMonth)).toEqual(['winter', 'winter', 'spring', 'spring', 'spring', 'summer', 'summer', 'summer', 'autumn', 'autumn', 'autumn', 'winter']);
  });

  it('gives the visitor\'s own time in the tooltip, in their zone', () => {
    const instant = at('2026-12-22T14:05:00Z');
    // The zone's short name comes from the browser's own tables: `WAT` in some, `GMT+1` in others.
    expect(localTimeTooltip(instant, 'Africa/Lagos')).toMatch(/^Your time: Tue 22 Dec, 15:05 (WAT|GMT\+1)$/);
    expect(localTimeTooltip(instant, 'UTC')).toBe('Your time: Tue 22 Dec, 14:05 UTC');
    // Across the date line the day changes too.
    expect(localTimeTooltip(instant, 'Pacific/Auckland')).toMatch(/^Your time: Wed 23 Dec, 03:05 /);
    // With no zone given it is the machine's own, whatever that is.
    expect(localTimeTooltip(instant)).toMatch(/^Your time: \w{3} \d{1,2} Dec, \d{2}:05 /);
  });

  it('converts between instants, hours and dates', () => {
    expect(hourStartMs('2026-12-22T14')).toBe(at('2026-12-22T14:00:00Z'));
    expect(dateStartMs('2026-12-22')).toBe(at('2026-12-22T00:00:00Z'));
    expect(hourIdAt(at('2026-12-22T14:59:59.999Z'))).toBe('2026-12-22T14');
    expect(hourIdAt(at('2026-01-05T00:00:00Z'))).toBe('2026-01-05T00');
    expect(dateIdAt(at('2026-12-31T23:59:59Z'))).toBe('2026-12-31');
    expect(addHours('2026-12-31T23', 1)).toBe('2027-01-01T00');
    expect(addHours('2026-03-01T00', -1)).toBe('2026-02-28T23');
    expect(minuteOfHour(at('2026-12-22T14:05:30Z'))).toBe(5.5);
    expect(minuteOfHour(at('2026-12-22T14:00:00Z'))).toBe(0);
    expect(hourOfDay(at('2026-12-22T23:10:00Z'))).toBe(23);
    expect(townHourMinute(at('2026-12-22T04:07:00Z'))).toBe('04:07');
    expect(townDate(at('2026-12-06T04:07:00Z'))).toBe('Sun 6 Dec');
    expect(['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13'].map((date) => weekdayAt(at(`${date}T12:00:00Z`)))).toEqual(['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']);
  });
});
