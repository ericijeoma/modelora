/**
 * Town time (MODELORA.md 5.3, 10.5): the village lives in UTC. Hour ids, dates, day numbers and
 * seasons, and the clock text of the header. The viewer has its own copy of this arithmetic
 * because it may import nothing of the Town System but the published contract (R8).
 */
import type { DateId, HourId, Season, Weekday } from '@modelora/contracts/published';

const MINUTE_MS = 60_000;
export const HOUR_MS = 3_600_000;
export const DAY_MS = 86_400_000;

const WEEKDAYS: readonly Weekday[] = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const WEEKDAY_NAMES: Readonly<Record<Weekday, string>> = { monday: 'Mon', tuesday: 'Tue', wednesday: 'Wed', thursday: 'Thu', friday: 'Fri', saturday: 'Sat', sunday: 'Sun' };
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;
const SEASON_NAMES: Readonly<Record<Season, string>> = { winter: 'Winter', spring: 'Spring', summer: 'Summer', autumn: 'Autumn' };

const two = (value: number): string => String(value).padStart(2, '0');

/** The instant an hour begins. */
export function hourStartMs(hourId: HourId): number {
  return Date.UTC(Number(hourId.slice(0, 4)), Number(hourId.slice(5, 7)) - 1, Number(hourId.slice(8, 10)), Number(hourId.slice(11, 13)));
}

/** The instant a town day begins. */
export function dateStartMs(date: DateId): number {
  return Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)));
}

/** The town day an instant falls in. */
export function dateIdAt(ms: number): DateId {
  const date = new Date(ms);
  return `${String(date.getUTCFullYear()).padStart(4, '0')}-${two(date.getUTCMonth() + 1)}-${two(date.getUTCDate())}`;
}

/** The hour an instant falls in. */
export function hourIdAt(ms: number): HourId {
  return `${dateIdAt(ms)}T${two(new Date(ms).getUTCHours())}`;
}

export function addHours(hourId: HourId, hours: number): HourId {
  return hourIdAt(hourStartMs(hourId) + hours * HOUR_MS);
}

/** Minutes into its hour, with the fraction: 0 up to, but never, 60. */
export function minuteOfHour(ms: number): number {
  return (ms - Math.floor(ms / HOUR_MS) * HOUR_MS) / MINUTE_MS;
}

/** The hour of the town day, 0 to 23. */
export function hourOfDay(ms: number): number {
  return new Date(ms).getUTCHours();
}

/** Day 1 is the UTC date of Founding Hour (5.3). An instant before that day is day 0 or less. */
export function dayNumberAt(foundingHour: HourId, ms: number): number {
  const foundingDay = Math.floor(hourStartMs(foundingHour) / DAY_MS);
  return Math.floor(ms / DAY_MS) - foundingDay + 1;
}

/** Seasons follow real months (5.3): winter December to February, and so on round the year. */
export function seasonOfMonth(month: number): Season {
  if (month === 12 || month <= 2) return 'winter';
  if (month <= 5) return 'spring';
  if (month <= 8) return 'summer';
  return 'autumn';
}

export function seasonAt(ms: number): Season {
  return seasonOfMonth(new Date(ms).getUTCMonth() + 1);
}

export function weekdayAt(ms: number): Weekday {
  return WEEKDAYS[new Date(ms).getUTCDay()] ?? 'sunday';
}

/** `14:05`, in town time. */
export function townHourMinute(ms: number): string {
  const date = new Date(ms);
  return `${two(date.getUTCHours())}:${two(date.getUTCMinutes())}`;
}

/** `Tue 22 Dec`, in town time. */
export function townDate(ms: number): string {
  const date = new Date(ms);
  return `${WEEKDAY_NAMES[weekdayAt(ms)]} ${String(date.getUTCDate())} ${MONTH_NAMES[date.getUTCMonth()] ?? ''}`;
}

/**
 * The clock of the header (10.5): `Day N · Weekday D Mon · HH:MM · Season`, in town time.
 * Before the village is founded there is no day to number.
 */
export function formatTownClock(ms: number, foundingHour: HourId | null): string {
  const day = foundingHour === null ? null : dayNumberAt(foundingHour, ms);
  const parts = [townDate(ms), townHourMinute(ms), SEASON_NAMES[seasonAt(ms)]];
  return (day === null || day < 1 ? parts : [`Day ${String(day)}`, ...parts]).join(' · ');
}

/**
 * The visitor's own time for the same instant, for the tooltip of the clock (10.5). The zone is
 * the browser's unless one is given.
 */
export function localTimeTooltip(ms: number, timeZone?: string, locale = 'en-GB'): string {
  const options: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false, timeZoneName: 'short', ...(timeZone === undefined ? {} : { timeZone }) };
  return `Your time: ${new Intl.DateTimeFormat(locale, options).format(new Date(ms))}`;
}
