/**
 * Primitive value schemas shared by every contract: identifiers, time keys, and bounded numbers.
 */
import { z } from 'zod';

import { BOUNDS } from './vocab.ts';

/** `YYYY-MM-DDTHH` in UTC: the key of one tick (Glossary). */
export const HOUR_ID_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2})$/;
/** `YYYY-MM-DD` in UTC: the key of one town day. */
export const DATE_ID_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

function isRealUtcDate(year: number, month: number, day: number): boolean {
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

export function isHourId(value: string): boolean {
  const match = HOUR_ID_PATTERN.exec(value);
  if (match === null) return false;
  const [, year, month, day, hour] = match;
  return Number(hour) <= 23 && isRealUtcDate(Number(year), Number(month), Number(day));
}

export function isDateId(value: string): boolean {
  const match = DATE_ID_PATTERN.exec(value);
  if (match === null) return false;
  const [, year, month, day] = match;
  return isRealUtcDate(Number(year), Number(month), Number(day));
}

export const HourIdSchema = z.string().refine(isHourId, { error: 'must be an hour id of the form YYYY-MM-DDTHH (UTC)' });
export type HourId = z.infer<typeof HourIdSchema>;

export const DateIdSchema = z.string().refine(isDateId, { error: 'must be a date of the form YYYY-MM-DD (UTC)' });
export type DateId = z.infer<typeof DateIdSchema>;

/** Town time at minute precision, ISO 8601 UTC, for example `2026-12-22T14:05Z` (9.1). */
export const TOWN_TIME_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z$/;
export const TownTimeSchema = z
  .string()
  .regex(TOWN_TIME_PATTERN, { error: 'must be town time of the form YYYY-MM-DDTHH:MMZ' })
  .refine((value) => isHourId(value.slice(0, 13)) && Number(value.slice(14, 16)) <= 59, {
    error: 'must be a real UTC date and time',
  });
export type TownTime = z.infer<typeof TownTimeSchema>;

/**
 * Entity identifiers are lowercase segments of `[a-z0-9-]` joined by dots, so they are safe in URLs
 * and can be split without ambiguity:
 *   house   `anthropic`
 *   line    `anthropic.claude-opus`
 *   citizen `anthropic.claude-opus.4-8`   (generation 4.8 written with a dash)
 */
export const ID_SEGMENT_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const ENTITY_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*(?:\.[a-z0-9]+(?:-[a-z0-9]+)*)*$/;

export const EntityIdSchema = z
  .string()
  .min(1)
  .max(120)
  .regex(ENTITY_ID_PATTERN, { error: 'must be lowercase segments of letters, digits, and dashes joined by dots' });
export type EntityId = z.infer<typeof EntityIdSchema>;

export const HouseIdSchema = EntityIdSchema;
export const LineIdSchema = EntityIdSchema;
export const CitizenIdSchema = EntityIdSchema;
export const PlaceIdSchema = EntityIdSchema;
export const SpotIdSchema = EntityIdSchema;

/** Deterministic content hashes (event ids, signal ids, rules version): lowercase hex. */
export const HashSchema = z.string().regex(/^[0-9a-f]{16,64}$/, { error: 'must be a lowercase hex hash' });

/** The signal subject when a headline is not about any known model or house (6.4). */
export const UNKNOWN_SUBJECT = 'unknown';
export const SubjectIdSchema = z.union([z.literal(UNKNOWN_SUBJECT), EntityIdSchema]);

const bounded = (range: { min: number; max: number }) => z.number().min(range.min).max(range.max);

/** 0 to 100: needs, emotions, standing, trust, tension, progress. */
export const PercentSchema = bounded(BOUNDS.need);
export const AffinitySchema = bounded(BOUNDS.affinity);
export const TraitValueSchema = bounded(BOUNDS.trait);
export const LoudnessSchema = bounded(BOUNDS.loudness);
export const ValenceSchema = bounded(BOUNDS.valence);

export const CountSchema = z.number().int().min(0);
export const MinuteSchema = z.number().int().min(0).max(59);

/** A tile coordinate on the 64 by 64 map (5.4), as `[x, y]`. */
export const TileSchema = z.tuple([z.number().int().min(0), z.number().int().min(0)]);
export type Tile = z.infer<typeof TileSchema>;

/** A colour as six hex digits with a leading hash. */
export const HexColourSchema = z.string().regex(/^#[0-9A-Fa-f]{6}$/, { error: 'must be a colour like #A1B2C3' });
