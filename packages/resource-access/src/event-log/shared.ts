/**
 * What the real event log and its fake twin share: the checks made before anything is stored.
 * Keeping them in one place is what makes the two behave the same (MODELORA.md 11.1).
 */
import { DependencySchema, HashSchema, HourIdSchema, NewEventSchema, VillageStateSchema } from '@modelora/contracts';
import type { Checkpoint, Founding, HourId, NewEvent, RunRecord, TickRecord } from '@modelora/contracts';
import { InvariantError } from '@modelora/utilities';
import { z } from 'zod';

import { validated } from '../db/index.ts';

const SeedSchema = z.string().min(1).max(100);

export const TickRecordSchema = z.strictObject({
  hourId: HourIdSchema,
  status: z.enum(['started', 'completed']),
  seed: SeedSchema,
  eventCount: z.number().int().min(0),
  startedAt: z.iso.datetime(),
  completedAt: z.iso.datetime().nullable(),
}) satisfies z.ZodType<TickRecord>;

export const FoundingSchema = z.strictObject({ hour: HourIdSchema, seed: SeedSchema }) satisfies z.ZodType<Founding>;

export const CheckpointSchema = z.strictObject({
  hourId: HourIdSchema,
  state: VillageStateSchema,
  stateHash: HashSchema,
}) satisfies z.ZodType<Checkpoint>;

const CountsSchema = z.record(z.string(), z.number().int().min(0));

export const RunRecordSchema = z.strictObject({
  id: z.string().min(1).max(100),
  startedAt: z.iso.datetime(),
  endedAt: z.iso.datetime(),
  hoursSimulated: z.number().int().min(0),
  feedItems: CountsSchema,
  signalsByKind: CountsSchema,
  itemsRejected: z.number().int().min(0),
  holds: z.number().int().min(0),
  eventsWritten: z.number().int().min(0),
  modelUsage: z.record(z.string(), z.strictObject({ requests: z.number().int().min(0), tokens: z.number().int().min(0) })),
  degradations: z.array(
    z.strictObject({
      dependency: DependencySchema,
      target: z.string().min(1).max(200),
      reason: z.string().min(1).max(300),
      count: z.number().int().min(1),
    }),
  ),
  exitCode: z.union([z.literal(0), z.literal(1), z.literal(2)]),
  gitCommit: z.string().min(1).max(64).nullable(),
}) satisfies z.ZodType<RunRecord>;

export const MonthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, { error: 'must be a month of the form YYYY-MM' });

/** Validates the events of one tick. Every event must belong to the tick's hour. */
export function checkTickEvents(hourId: HourId, events: readonly NewEvent[]): NewEvent[] {
  return events.map((event, index) => {
    const checked = validated(`event ${String(index)} of tick ${hourId}`, NewEventSchema, event);
    if (checked.hourId !== hourId) {
      throw new InvariantError('an event belongs to a different hour than its tick', { tick: hourId, eventHour: checked.hourId, eventId: checked.id });
    }
    return checked;
  });
}

/** Validates events appended outside a tick. */
export function checkLooseEvents(events: readonly NewEvent[]): NewEvent[] {
  return events.map((event, index) => validated(`event ${String(index)} appended outside a tick`, NewEventSchema, event));
}

/** One batch of events never holds the same id twice: ids are deterministic, so a repeat is a bug. */
export function assertDistinctIds(events: readonly NewEvent[]): void {
  const seen = new Set<string>();
  for (const event of events) {
    if (seen.has(event.id)) throw new InvariantError('two events in one batch have the same id', { eventId: event.id, type: event.type });
    seen.add(event.id);
  }
}

/** A tick is begun and completed with the same seed, because the seed is derived from the hour. */
export function assertSameSeed(existing: TickRecord, seed: string): void {
  if (existing.seed !== seed) {
    throw new InvariantError('a tick already has a different seed', { hourId: existing.hourId, stored: existing.seed, given: seed });
  }
}

/** Saving a checkpoint again for the same hour must give the same state: the fold is deterministic. */
export function assertSameCheckpoint(hourId: HourId, storedHash: string, givenHash: string): void {
  if (storedHash !== givenHash) {
    throw new InvariantError('a checkpoint for this hour already exists with a different state hash', { hourId, storedHash, givenHash });
  }
}

/** How many rows to return at most. A negative or fractional limit is a bug in the caller. */
export function checkLimit(limit: number): number {
  if (!Number.isSafeInteger(limit) || limit < 0) throw new InvariantError('a limit must be a whole number, zero or more', { limit });
  return limit;
}
