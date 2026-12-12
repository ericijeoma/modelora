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
import type { Checkpoint, DateId, EventLogAccess, Founding, HourId, NewEvent, StoredEvent } from '@modelora/contracts';
import { compareText, ConfigError, dateIdOf, InvariantError } from '@modelora/utilities';
import { z } from 'zod';

const FORMAT = 'modelora-log-backup';
const VERSION = 1;
const GENESIS_FILE = 'genesis.json.gz';
const DAYS_FOLDER = 'days';

const FoundingSchema = z.strictObject({ hour: HourIdSchema, seed: z.string().min(1) });
const CheckpointSchema = z.strictObject({ hourId: HourIdSchema, state: VillageStateSchema, stateHash: HashSchema });
const GenesisSchema = z.strictObject({ format: z.literal(FORMAT), version: z.literal(VERSION), founding: FoundingSchema, checkpoint: CheckpointSchema });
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

/** One town day of the log as text: a heading, then every tick, event and checkpoint in order. */
async function dayText(eventLog: EventLogAccess, founding: Founding, date: DateId, checkpointHours: readonly HourId[]): Promise<string> {
  const first = hourOfDate(date, 0);
  const last = hourOfDate(date, 23);
  const events = await eventLog.readByHourRange(first, last);
  const lines: Line[] = [{ kind: 'day', format: FORMAT, version: VERSION, date, founding, events: events.length }];
  for (let hour = 0; hour < 24; hour += 1) {
    const hourId = hourOfDate(date, hour);
    const tick = await eventLog.getTick(hourId);
    if (tick?.status === 'completed') lines.push({ kind: 'tick', hourId, seed: tick.seed });
    for (const event of events) if (event.hourId === hourId) lines.push({ kind: 'event', event });
    if (checkpointHours.includes(hourId)) {
      const checkpoint = await eventLog.loadCheckpoint(hourId);
      if (checkpoint?.hourId !== hourId) throw new InvariantError('a checkpoint that is listed cannot be loaded', { hourId });
      lines.push({ kind: 'checkpoint', checkpoint });
    }
  }
  return `${lines.map((line) => JSON.stringify(line)).join('\n')}\n`;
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

  const genesisHour = previousHour(founding.hour);
  const genesis = await eventLog.loadCheckpoint(genesisHour);
  if (genesis?.hourId !== genesisHour) throw new InvariantError('the genesis checkpoint is missing', { hourId: genesisHour });
  const genesisText = `${JSON.stringify({ format: FORMAT, version: VERSION, founding, checkpoint: genesis })}\n`;
  if (writeCompressed(join(input.directory, GENESIS_FILE), genesisText)) written.push(GENESIS_FILE);

  // A day is finished once the village has lived its last hour, or has moved on past it.
  const firstDay = dateOfHour(founding.hour);
  const today = dateIdOf(input.now);
  let lastClosedDay: DateId | null = null;
  if (latest !== null) {
    const reached = hoursBetween(hourOfDate(dateOfHour(latest.hourId), 23), latest.hourId) >= 0 ? dateOfHour(latest.hourId) : addDays(dateOfHour(latest.hourId), -1);
    const candidate = daysBetween(reached, today) > 0 ? reached : addDays(today, -1);
    lastClosedDay = daysBetween(firstDay, candidate) >= 0 ? candidate : null;
  }
  if (lastClosedDay === null || latest === null) return { founding, lastClosedDay: null, written, dayFiles: 0 };

  const redacted = new Set((await eventLog.readByType('moderation.redacted', founding.hour, latest.hourId)).map((event) => dateOfHour(event.hourId)));
  const checkpointHours = (await eventLog.listCheckpoints()).map((checkpoint) => checkpoint.hourId).filter((hourId) => hourId !== genesisHour);
  const days = daysBetween(firstDay, lastClosedDay) + 1;
  for (let index = 0; index < days; index += 1) {
    const date = addDays(firstDay, index);
    const path = join(daysFolder, dayFile(date));
    if (existsSync(path) && date !== lastClosedDay && !redacted.has(date)) continue;
    if (writeCompressed(path, await dayText(eventLog, founding, date, checkpointHours))) written.push(`${DAYS_FOLDER}/${dayFile(date)}`);
  }
  return { founding, lastClosedDay, written, dayFiles: days };
}

function withoutSeq(event: StoredEvent): NewEvent {
  return NewEventSchema.parse(Object.fromEntries(Object.entries(event).filter(([key]) => key !== 'seq')));
}

export type RestoreReport = { founding: Founding; days: number; ticks: number; events: number; checkpoints: number };

/**
 * Rebuilds the log of a backup folder in an event log that holds no village yet. The order of the
 * events inside each hour is kept, which is all a replay depends on.
 */
export async function restoreBackups(eventLog: EventLogAccess, directory: string): Promise<RestoreReport> {
  const genesisPath = join(directory, GENESIS_FILE);
  const genesisText = readCompressed(genesisPath);
  if (genesisText === null) throw new ConfigError(genesisPath, 'file', 'is missing: this folder is not a log backup');
  const genesis = parsed(genesisPath, 'file', GenesisSchema, genesisText);
  if ((await eventLog.getFounding()) !== null) throw new InvariantError('a backup is restored into an empty database only: this one already holds a village', { founding: genesis.founding.hour });
  await eventLog.found(genesis.founding, genesis.checkpoint);

  const report: RestoreReport = { founding: genesis.founding, days: 0, ticks: 0, events: 0, checkpoints: 0 };
  const daysFolder = join(directory, DAYS_FOLDER);
  const files = existsSync(daysFolder) ? readdirSync(daysFolder).filter((name) => name.endsWith('.jsonl.gz')).sort(compareText) : [];
  let expected = dateOfHour(genesis.founding.hour);
  for (const name of files) {
    const path = join(daysFolder, name);
    const lines = (readCompressed(path) ?? '').split('\n').filter((line) => line !== '').map((line, index) => parsed(path, `line ${String(index + 1)}`, LineSchema, line));
    const [heading] = lines;
    if (heading?.kind !== 'day') throw new ConfigError(path, 'line 1', 'is not the heading of a day');
    if (heading.date !== expected) throw new ConfigError(path, 'date', `is ${heading.date}, but the next day to restore is ${expected}: a day is missing from the backup`);
    if (heading.founding.hour !== genesis.founding.hour || heading.founding.seed !== genesis.founding.seed) throw new ConfigError(path, 'founding', 'belongs to another village than genesis.json.gz');

    const seeds = new Map<HourId, string>();
    const eventsByHour = new Map<HourId, NewEvent[]>();
    const checkpoints: Checkpoint[] = [];
    for (const line of lines.slice(1)) {
      if (line.kind === 'day') throw new ConfigError(path, 'file', 'holds more than one day');
      if (line.kind === 'tick') seeds.set(line.hourId, line.seed);
      if (line.kind === 'checkpoint') checkpoints.push(line.checkpoint);
      if (line.kind === 'event') eventsByHour.set(line.event.hourId, [...(eventsByHour.get(line.event.hourId) ?? []), withoutSeq(line.event)]);
    }
    const stored = [...eventsByHour.values()].reduce((sum, events) => sum + events.length, 0);
    if (stored !== heading.events) throw new ConfigError(path, 'events', `the heading counts ${String(heading.events)} events but the file holds ${String(stored)}: the file is cut short`);

    for (let hour = 0; hour < 24; hour += 1) {
      const hourId = hourOfDate(heading.date, hour);
      const events = eventsByHour.get(hourId) ?? [];
      const seed = seeds.get(hourId);
      if (seed !== undefined) {
        await eventLog.writeTick({ hourId, seed, events });
        report.ticks += 1;
      } else if (events.length > 0) {
        await eventLog.appendOutsideTick(events);
      }
      report.events += events.length;
      for (const checkpoint of checkpoints) {
        if (checkpoint.hourId !== hourId) continue;
        await eventLog.saveCheckpoint(checkpoint);
        report.checkpoints += 1;
      }
    }
    report.days += 1;
    expected = addDays(expected, 1);
  }
  return report;
}
