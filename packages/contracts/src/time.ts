/**
 * The arithmetic of the time keys defined in `primitives.ts`: hour ids, date ids and town time.
 *
 * These are pure integer functions with no clock and no `Date`, so the Simulating engine, which may
 * import only this package and the seeded random helper (R4), can count hours and days.
 * Every function throws `RangeError` on a malformed key: a malformed key inside the core is a bug.
 */
import { DATE_ID_PATTERN, HOUR_ID_PATTERN } from './primitives.ts';
import type { DateId, HourId, TownTime } from './primitives.ts';
import { WEEKDAYS } from './vocab.ts';
import type { Weekday } from './vocab.ts';

const HOURS_PER_DAY = 24;

/** Days since 1970-01-01 of a civil date in the proleptic Gregorian calendar. */
function daysFromCivil(year: number, month: number, day: number): number {
  const y = month <= 2 ? year - 1 : year;
  const era = Math.floor(y / 400);
  const yearOfEra = y - era * 400;
  const dayOfYear = Math.floor((153 * (month > 2 ? month - 3 : month + 9) + 2) / 5) + day - 1;
  const dayOfEra = yearOfEra * 365 + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100) + dayOfYear;
  return era * 146_097 + dayOfEra - 719_468;
}

function civilFromDays(days: number): { year: number; month: number; day: number } {
  const z = days + 719_468;
  const era = Math.floor(z / 146_097);
  const dayOfEra = z - era * 146_097;
  const yearOfEra = Math.floor(
    (dayOfEra - Math.floor(dayOfEra / 1460) + Math.floor(dayOfEra / 36_524) - Math.floor(dayOfEra / 146_096)) / 365,
  );
  const dayOfYear = dayOfEra - (365 * yearOfEra + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100));
  const monthIndex = Math.floor((5 * dayOfYear + 2) / 153);
  const day = dayOfYear - Math.floor((153 * monthIndex + 2) / 5) + 1;
  const month = monthIndex < 10 ? monthIndex + 3 : monthIndex - 9;
  return { year: yearOfEra + era * 400 + (month <= 2 ? 1 : 0), month, day };
}

const pad = (value: number, width: number): string => String(value).padStart(width, '0');

/** Days since 1970-01-01 of a date id. */
export function dayIndex(date: DateId): number {
  const match = DATE_ID_PATTERN.exec(date);
  if (match === null) throw new RangeError(`"${date}" is not a date id`);
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const index = daysFromCivil(year, month, day);
  const back = civilFromDays(index);
  if (back.year !== year || back.month !== month || back.day !== day) throw new RangeError(`"${date}" is not a real date`);
  return index;
}

export function dateFromDayIndex(index: number): DateId {
  if (!Number.isInteger(index)) throw new RangeError(`day index ${String(index)} is not an integer`);
  const { year, month, day } = civilFromDays(index);
  if (year < 0 || year > 9999) throw new RangeError(`day index ${String(index)} is outside years 0000 to 9999`);
  return `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`;
}

/** Hour ids already read, and their index. The simulation asks about the same few hours over and over. */
const KNOWN_HOURS = new Map<HourId, number>();
const KNOWN_HOURS_KEPT = 4096;

/** Hours since 1970-01-01T00 of an hour id. */
export function hourIndex(hourId: HourId): number {
  const known = KNOWN_HOURS.get(hourId);
  if (known !== undefined) return known;
  const match = HOUR_ID_PATTERN.exec(hourId);
  if (match === null) throw new RangeError(`"${hourId}" is not an hour id`);
  const hour = Number(match[4]);
  if (hour >= HOURS_PER_DAY) throw new RangeError(`"${hourId}" is not a real hour`);
  const index = dayIndex(hourId.slice(0, 10)) * HOURS_PER_DAY + hour;
  if (KNOWN_HOURS.size >= KNOWN_HOURS_KEPT) KNOWN_HOURS.clear();
  KNOWN_HOURS.set(hourId, index);
  return index;
}

export function hourIdFromIndex(index: number): HourId {
  if (!Number.isInteger(index)) throw new RangeError(`hour index ${String(index)} is not an integer`);
  const day = Math.floor(index / HOURS_PER_DAY);
  return `${dateFromDayIndex(day)}T${pad(index - day * HOURS_PER_DAY, 2)}`;
}

export function addHours(hourId: HourId, hours: number): HourId {
  return hourIdFromIndex(hourIndex(hourId) + hours);
}

export function nextHour(hourId: HourId): HourId {
  return addHours(hourId, 1);
}

export function previousHour(hourId: HourId): HourId {
  return addHours(hourId, -1);
}

/** How many hours `to` is after `from`. Negative when it is before. */
export function hoursBetween(from: HourId, to: HourId): number {
  return hourIndex(to) - hourIndex(from);
}

/** Every hour id from `from` to `to`, both included. Empty when `to` is before `from`. */
export function hourRange(from: HourId, to: HourId): HourId[] {
  const start = hourIndex(from);
  const end = hourIndex(to);
  const hours: HourId[] = [];
  for (let index = start; index <= end; index += 1) hours.push(hourIdFromIndex(index));
  return hours;
}

/** The town day an hour belongs to. */
export function dateOfHour(hourId: HourId): DateId {
  hourIndex(hourId);
  return hourId.slice(0, 10);
}

/** 0 to 23. */
export function hourOfDay(hourId: HourId): number {
  return hourIndex(hourId) - dayIndex(hourId.slice(0, 10)) * HOURS_PER_DAY;
}

/** The hour id of an hour of a day. */
export function hourOfDate(date: DateId, hour: number): HourId {
  if (!Number.isInteger(hour) || hour < 0 || hour >= HOURS_PER_DAY) throw new RangeError(`${String(hour)} is not an hour of the day`);
  return hourIdFromIndex(dayIndex(date) * HOURS_PER_DAY + hour);
}

export function addDays(date: DateId, days: number): DateId {
  return dateFromDayIndex(dayIndex(date) + days);
}

/** How many days `to` is after `from`. */
export function daysBetween(from: DateId, to: DateId): number {
  return dayIndex(to) - dayIndex(from);
}

/** 1970-01-01 was a Thursday, which is index 3 of a week that starts on Monday. */
export function weekdayOf(date: DateId): Weekday {
  const index = (((dayIndex(date) + 3) % 7) + 7) % 7;
  const weekday = WEEKDAYS[index];
  if (weekday === undefined) throw new RangeError(`no weekday at index ${String(index)}`);
  return weekday;
}

/** 1 to 12. */
export function monthOf(date: DateId): number {
  dayIndex(date);
  return Number(date.slice(5, 7));
}

/** The town day number of an hour: day 1 is the UTC date of Founding Hour (3.5). */
export function dayNumber(foundingHour: HourId, hourId: HourId): number {
  return daysBetween(dateOfHour(foundingHour), dateOfHour(hourId)) + 1;
}

/** Town time at a minute of an hour, for example `2026-12-22T14:05Z` (9.1). */
export function townTime(hourId: HourId, minute: number): TownTime {
  hourIndex(hourId);
  if (!Number.isInteger(minute) || minute < 0 || minute > 59) throw new RangeError(`${String(minute)} is not a minute of the hour`);
  return `${hourId}:${pad(minute, 2)}Z`;
}
