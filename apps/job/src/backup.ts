/**
 * The backup of the log (MODELORA.md 14.1 `daily`, 14.2, S10.1): one compressed file per town day
 * and one for the founding. A folder of these files is enough to rebuild the log in an empty
 * database, where `pnpm job replay --verify` then proves it whole.
 *
 * Only the log is exported. The registry, the feed items and what is published are rebuilt by the
 * runs that follow a restore.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';

import { DateIdSchema, HashSchema, HourIdSchema, NewEventSchema, StoredEventSchema, VillageStateSchema, addDays, dateOfHour, daysBetween, hourOfDate, hoursBetween, previousHour } from '@modelora/contracts';
import type { Checkpoint, DateId, EventLogAccess, Founding, HourId, NewEvent, StoredEvent, TickRecord } from '@modelora/contracts';
import { compareText, ConfigError, dateIdOf, eachInOrder, InvariantError } from '@modelora/utilities';
import { z } from 'zod';

const FORMAT = 'modelora-log-backup';
const VERSION = 1;
const GENESIS_FILE = 'genesis.json.gz';
const DAYS_FOLDER = 'days';

const FoundingSchema = z.strictObject({ hour: HourIdSchema, seed: z.string().min(1) });
const CheckpointSchema = z.strictObject({ hourId: HourIdSchema, state: VillageStateSchema, stateHash: HashSchema });
/**
 * `firstDay`: the day of the first event of the log, written only when the log begins before the
 * founding day (a run before the founding records what it saw of the catalog). Without it the
 * backup begins on the founding day, as every backup made before 2026-12-14 does.
 */
const GenesisSchema = z.strictObject({ format: z.literal(FORMAT), version: z.literal(VERSION), founding: FoundingSchema, checkpoint: CheckpointSchema, firstDay: DateIdSchema.optional() });
const LineSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('day'), format: z.literal(FORMAT), version: z.literal(VERSION), date: DateIdSchema, founding: FoundingSchema, events: z.number().int().min(0) }),
  z.strictObject({ kind: z.literal('tick'), hourId: HourIdSchema, seed: z.string().min(1) }),
  z.strictObject({ kind: z.literal('event'), event: StoredEventSchema }),
  z.strictObject({ kind: z.literal('checkpoint'), checkpoint: CheckpointSchema }),
]);
type Line = z.infer<typeof LineSchema>;

function dayFile(date: DateId): string {
  return `${date}.jsonl.gz`;
}

/** The text of a compressed file, or null when the file is not there. */
function readCompressed(path: string): string | null {
  if (!existsSync(path)) return null;
  try {
    return gunzipSync(readFileSync(path)).toString('utf8');
  } catch (cause) {
    throw new ConfigError(path, 'file', 'is not a gzip file that can be read', { cause });
  }
}

/** Writes the text compressed, unless the file already holds exactly this text. */
function writeCompressed(path: string, text: string): boolean {
  if (readCompressed(path) === text) return false;
  writeFileSync(path, gzipSync(Buffer.from(text, 'utf8'), { level: 9 }));
  return true;
}

function parsed<S extends z.ZodType>(path: string, what: string, schema: S, text: string): z.infer<S> {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (cause) {
    throw new ConfigError(path, what, 'is not JSON', { cause });
  }
  const checked = schema.safeParse(value);
  if (!checked.success) throw new ConfigError(path, what, `does not have the form of a log backup: ${z.prettifyError(checked.error)}`);
  return checked.data;
}

/**
 * What the log holds for one hour besides its events: its tick, and its checkpoint when the hour is
 * listed as having one (`undefined` when it is not listed, `null` when it is listed but cannot be loaded).
 */
type HourRecords = { hourId: HourId; tick: TickRecord | null; checkpoint: Checkpoint | null | undefined };

/** The lines of one hour of a day file: its tick, its events in log order, then its checkpoint. */
function hourLines(records: HourRecords, events: readonly StoredEvent[]): Line[] {
  const { hourId, tick, checkpoint } = records;
  const lines: Line[] = [];
  if (tick?.status === 'completed') lines.push({ kind: 'tick', hourId, seed: tick.seed });
  for (const event of events) if (event.hourId === hourId) lines.push({ kind: 'event', event });
  if (checkpoint === undefined) return lines;
  if (checkpoint?.hourId !== hourId) throw new InvariantError('a checkpoint that is listed cannot be loaded', { hourId });
  lines.push({ kind: 'checkpoint', checkpoint });
  return lines;
}

/** One town day of the log as text: a heading, then every tick, event and checkpoint in order. */
async function dayText(eventLog: EventLogAccess, founding: Founding, date: DateId, checkpointHours: readonly HourId[]): Promise<string> {
  const hourIds = Array.from({ length: 24 }, (_, hour) => hourOfDate(date, hour));
  // Reads only, none depending on another, so they run at the same time; the lines are put in order after.
  const [events, records] = await Promise.all([
    eventLog.readByHourRange(hourOfDate(date, 0), hourOfDate(date, 23)),
    Promise.all(
      hourIds.map(async (hourId): Promise<HourRecords> => {
        const [tick, checkpoint] = await Promise.all([eventLog.getTick(hourId), checkpointHours.includes(hourId) ? eventLog.loadCheckpoint(hourId) : undefined]);
        return { hourId, tick, checkpoint };
      }),
    ),
  ]);
  const lines: Line[] = [{ kind: 'day', format: FORMAT, version: VERSION, date, founding, events: events.length }, ...records.flatMap((hour) => hourLines(hour, events))];
  return `${lines.map((line) => JSON.stringify(line)).join('\n')}\n`;
}

/**
 * The last town day the village has finished, or null when it has finished none. A day is
 * finished once the village has lived its last hour, or has moved on past it, and the real day is over.
 */
function lastClosedDayOf(founding: Founding, latestHour: HourId, now: Date): DateId | null {
  const latestDay = dateOfHour(latestHour);
  const reached = hoursBetween(hourOfDate(latestDay, 23), latestHour) >= 0 ? latestDay : addDays(latestDay, -1);
  const today = dateIdOf(now);
  const candidate = daysBetween(reached, today) > 0 ? reached : addDays(today, -1);
  return daysBetween(dateOfHour(founding.hour), candidate) >= 0 ? candidate : null;
}

/** The first day the backup holds: the day of the log's first event, when that is before the founding day. */
async function firstDayOf(eventLog: EventLogAccess, founding: Founding): Promise<DateId> {
  const foundingDay = dateOfHour(founding.hour);
  const [first] = await eventLog.readAfter(0, 1);
  return first !== undefined && daysBetween(dateOfHour(first.hourId), foundingDay) > 0 ? dateOfHour(first.hourId) : foundingDay;
}

/** Writes `genesis.json.gz`: the founding, the genesis checkpoint, and the first day when it is before the founding's. True when the file changed. */
async function writeGenesis(eventLog: EventLogAccess, founding: Founding, directory: string, firstDay: DateId): Promise<boolean> {
  const genesisHour = previousHour(founding.hour);
  const genesis = await eventLog.loadCheckpoint(genesisHour);
  if (genesis?.hourId !== genesisHour) throw new InvariantError('the genesis checkpoint is missing', { hourId: genesisHour });
  const before = firstDay === dateOfHour(founding.hour) ? {} : { firstDay };
  const genesisText = `${JSON.stringify({ format: FORMAT, version: VERSION, founding, checkpoint: genesis, ...before })}\n`;
  return writeCompressed(join(directory, GENESIS_FILE), genesisText);
}

export type BackupReport = {
  /** Null before the village is founded: there is nothing to back up. */
  founding: Founding | null;
  /** The last town day the village has lived to its end. Null when it has finished none. */
  lastClosedDay: DateId | null;
  /** Files written by this run, as paths inside the folder. */
  written: string[];
  /** Day files the folder holds once this run is done. */
  dayFiles: number;
};

/**
 * Brings a backup folder up to date: the founding, every finished day the folder lacks, the last
 * finished day, and every day that holds a redaction (its log grew after it ended). A file whose
 * content would not change is left alone, so running this twice writes nothing the second time.
 */
export async function exportBackups(eventLog: EventLogAccess, input: { now: Date; directory: string }): Promise<BackupReport> {
  const founding = await eventLog.getFounding();
  const latest = await eventLog.latestCompletedTick();
  if (founding === null) return { founding, lastClosedDay: null, written: [], dayFiles: 0 };
  const daysFolder = join(input.directory, DAYS_FOLDER);
  mkdirSync(daysFolder, { recursive: true });
  const written: string[] = [];
  const firstDay = await firstDayOf(eventLog, founding);
  if (await writeGenesis(eventLog, founding, input.directory, firstDay)) written.push(GENESIS_FILE);

  const lastClosedDay = latest === null ? null : lastClosedDayOf(founding, latest.hourId, input.now);
  if (lastClosedDay === null || latest === null) return { founding, lastClosedDay: null, written, dayFiles: 0 };

  const genesisHour = previousHour(founding.hour);
  const redacted = new Set((await eventLog.readByType('moderation.redacted', founding.hour, latest.hourId)).map((event) => dateOfHour(event.hourId)));
  const checkpointHours = (await eventLog.listCheckpoints()).map((checkpoint) => checkpoint.hourId).filter((hourId) => hourId !== genesisHour);
  // From the log's first day: events a run wrote before the founding are part of the log too.
  const days = daysBetween(firstDay, lastClosedDay) + 1;
  const dates = Array.from({ length: days }, (_, index) => addDays(firstDay, index));
  // One day at a time, so only one day of the log is held in memory and read from the database at once.
  await eachInOrder(dates, async (date) => {
    const path = join(daysFolder, dayFile(date));
    if (existsSync(path) && date !== lastClosedDay && !redacted.has(date)) return;
    if (writeCompressed(path, await dayText(eventLog, founding, date, checkpointHours))) written.push(`${DAYS_FOLDER}/${dayFile(date)}`);
  });
  return { founding, lastClosedDay, written, dayFiles: days };
}

function withoutSeq(event: StoredEvent): NewEvent {
  return NewEventSchema.parse(Object.fromEntries(Object.entries(event).filter(([key]) => key !== 'seq')));
}

export type RestoreReport = { founding: Founding; days: number; ticks: number; events: number; checkpoints: number };

/** One day file of a backup, read and checked. */
type BackupDay = { date: DateId; seeds: Map<HourId, string>; eventsByHour: Map<HourId, NewEvent[]>; checkpoints: Checkpoint[] };

/** Reads and checks `genesis.json.gz`. */
function readGenesis(directory: string): z.infer<typeof GenesisSchema> {
  const genesisPath = join(directory, GENESIS_FILE);
  const genesisText = readCompressed(genesisPath);
  if (genesisText === null) throw new ConfigError(genesisPath, 'file', 'is missing: this folder is not a log backup');
  return parsed(genesisPath, 'file', GenesisSchema, genesisText);
}

/** Adds one line after the heading of a day file to the day. */
function addLine(day: BackupDay, line: Line, path: string): void {
  switch (line.kind) {
    case 'day':
      throw new ConfigError(path, 'file', 'holds more than one day');
    case 'tick':
      day.seeds.set(line.hourId, line.seed);
      return;
    case 'checkpoint':
      day.checkpoints.push(line.checkpoint);
      return;
    case 'event':
      day.eventsByHour.set(line.event.hourId, [...(day.eventsByHour.get(line.event.hourId) ?? []), withoutSeq(line.event)]);
  }
}

/** Reads one day file, checking that it is the day `expected` of the village `founding`, and whole. */
function readDay(path: string, expected: DateId, founding: Founding): BackupDay {
  const lines = (readCompressed(path) ?? '').split('\n').filter((line) => line !== '').map((line, index) => parsed(path, `line ${String(index + 1)}`, LineSchema, line));
  const [heading] = lines;
  if (heading?.kind !== 'day') throw new ConfigError(path, 'line 1', 'is not the heading of a day');
  if (heading.date !== expected) throw new ConfigError(path, 'date', `is ${heading.date}, but the next day to restore is ${expected}: a day is missing from the backup`);
  if (heading.founding.hour !== founding.hour || heading.founding.seed !== founding.seed) throw new ConfigError(path, 'founding', 'belongs to another village than genesis.json.gz');

  const day: BackupDay = { date: heading.date, seeds: new Map(), eventsByHour: new Map(), checkpoints: [] };
  for (const line of lines.slice(1)) addLine(day, line, path);
  const stored = [...day.eventsByHour.values()].reduce((sum, events) => sum + events.length, 0);
  if (stored !== heading.events) throw new ConfigError(path, 'events', `the heading counts ${String(heading.events)} events but the file holds ${String(stored)}: the file is cut short`);
  return day;
}

/** Writes one hour of a day back into the log: its tick or its loose events, then its checkpoints. */
async function restoreHour(eventLog: EventLogAccess, day: BackupDay, hourId: HourId, report: RestoreReport): Promise<void> {
  const events = day.eventsByHour.get(hourId) ?? [];
  const seed = day.seeds.get(hourId);
  if (seed !== undefined) {
    await eventLog.writeTick({ hourId, seed, events });
    report.ticks += 1;
  } else if (events.length > 0) {
    await eventLog.appendOutsideTick(events);
  }
  report.events += events.length;
  // In the order the file lists them, as every write of a restore.
  await eachInOrder(
    day.checkpoints.filter((checkpoint) => checkpoint.hourId === hourId),
    async (checkpoint) => {
      await eventLog.saveCheckpoint(checkpoint);
      report.checkpoints += 1;
    },
  );
}

/**
 * Rebuilds the log of a backup folder in an event log that holds no village yet. The order of the
 * events inside each hour is kept, which is all a replay depends on.
 */
export async function restoreBackups(eventLog: EventLogAccess, directory: string): Promise<RestoreReport> {
  const genesis = readGenesis(directory);
  if ((await eventLog.getFounding()) !== null) throw new InvariantError('a backup is restored into an empty database only: this one already holds a village', { founding: genesis.founding.hour });
  await eventLog.found(genesis.founding, genesis.checkpoint);

  const report: RestoreReport = { founding: genesis.founding, days: 0, ticks: 0, events: 0, checkpoints: 0 };
  const daysFolder = join(directory, DAYS_FOLDER);
  const files = existsSync(daysFolder) ? readdirSync(daysFolder).filter((name) => name.endsWith('.jsonl.gz')).sort(compareText) : [];
  const firstDay = genesis.firstDay ?? dateOfHour(genesis.founding.hour);
  // Day by day and hour by hour, in order: the log is rebuilt in the order it was written, and each
  // day file is read and checked only once the days before it are restored.
  await eachInOrder(files, async (name, index) => {
    const day = readDay(join(daysFolder, name), addDays(firstDay, index), genesis.founding);
    await eachInOrder(
      Array.from({ length: 24 }, (_, hour) => hourOfDate(day.date, hour)),
      (hourId) => restoreHour(eventLog, day, hourId, report),
    );
    report.days += 1;
  });
  return report;
}
