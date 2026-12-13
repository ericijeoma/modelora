/**
 * Event log access (MODELORA.md 4.1, 9.1, 9.3): the append-only log, ticks, checkpoints, run
 * records, and the founding and paused flags.
 *
 * A tick is written in one transaction, so it is stored whole or not at all, and writing the same
 * tick twice stores it once (7.9).
 */
import { StoredEventSchema } from '@modelora/contracts';
import type {
  Checkpoint,
  EventLogAccess,
  EventType,
  Founding,
  HourId,
  NewEvent,
  RunRecord,
  StoredEvent,
  TickRecord,
} from '@modelora/contracts';
import { InvariantError } from '@modelora/utilities';
import type { Clock } from '@modelora/utilities';
import { z } from 'zod';

import {
  inTransaction,
  integerColumn,
  jsonColumn,
  nullableTextColumn,
  readFlag,
  tables,
  textColumn,
  validated,
  withDatabase,
  writeFlag,
} from '../db/index.ts';
import type { Database, InStatement, Queryable, Row, Tables } from '../db/index.ts';

import {
  CheckpointSchema,
  FoundingSchema,
  MonthSchema,
  RunRecordSchema,
  TickRecordSchema,
  assertDistinctIds,
  assertSameCheckpoint,
  assertSameSeed,
  checkLimit,
  checkLooseEvents,
  checkTickEvents,
} from './shared.ts';

const FOUNDING_HOUR = 'founding.hour';
const FOUNDING_SEED = 'founding.seed';
const PAUSED = 'paused';
/** The kv keys under which the trigger of migration 0002 counts the events of each month (D-069). */
const LOG_ROWS = 'log.rows.';
/** The first key after every `log.rows.` key: '/' follows '.'. */
const LOG_ROWS_END = 'log.rows/';

const EVENT_COLUMNS = 'seq, id, hour_id, at, type, schema_version, rules_version, causes, payload';

/**
 * What inserting an event does when an event with its id is already stored: `fail` (a tick's events
 * are new, and a clash is a bug that rolls the tick back) or `skip` (events outside a tick may be
 * appended again, and only the new ones are stored).
 */
type OnStoredId = 'fail' | 'skip';
const ON_STORED_ID_CLAUSE: Readonly<Record<OnStoredId, string>> = { fail: '', skip: ' ON CONFLICT (id) DO NOTHING' };

function eventFromRow(row: Row): StoredEvent {
  return validated('a stored event', StoredEventSchema, {
    seq: integerColumn(row, 'seq'),
    id: textColumn(row, 'id'),
    hourId: textColumn(row, 'hour_id'),
    at: textColumn(row, 'at'),
    type: textColumn(row, 'type'),
    schemaVersion: integerColumn(row, 'schema_version'),
    rulesVersion: textColumn(row, 'rules_version'),
    causes: jsonColumn(row, 'causes', z.unknown()),
    payload: jsonColumn(row, 'payload', z.unknown()),
  });
}

function tickFromRow(row: Row): TickRecord {
  return validated('a stored tick', TickRecordSchema, {
    hourId: textColumn(row, 'hour_id'),
    status: textColumn(row, 'status'),
    seed: textColumn(row, 'seed'),
    eventCount: integerColumn(row, 'event_count'),
    startedAt: textColumn(row, 'started_at'),
    completedAt: nullableTextColumn(row, 'completed_at'),
  });
}

export class SqlEventLog implements EventLogAccess {
  readonly #database: Database;
  readonly #clock: Clock;
  readonly #t: Tables;

  constructor(database: Database, clock: Clock, options: { tablePrefix?: string } = {}) {
    this.#database = database;
    this.#clock = clock;
    this.#t = tables(options.tablePrefix);
  }

  // ---- Founding and flags -------------------------------------------------------------------

  async getFounding(): Promise<Founding | null> {
    return withDatabase('reading the founding', async () => {
      const hour = await readFlag(this.#database, this.#t.kv, FOUNDING_HOUR);
      const seed = await readFlag(this.#database, this.#t.kv, FOUNDING_SEED);
      if (hour === null && seed === null) return null;
      return validated('the stored founding', FoundingSchema, { hour, seed });
    });
  }

  async found(founding: Founding, genesis: Checkpoint): Promise<void> {
    const checkedFounding = validated('the founding', FoundingSchema, founding);
    const checkedGenesis = validated('the genesis checkpoint', CheckpointSchema, genesis);
    await inTransaction(this.#database, 'founding the village', async (transaction) => {
      if ((await readFlag(transaction, this.#t.kv, FOUNDING_HOUR)) !== null) {
        throw new InvariantError('the village is already founded', { attemptedHour: checkedFounding.hour });
      }
      const now = this.#clock.now();
      await transaction.batch([
        writeFlag(this.#t.kv, FOUNDING_HOUR, checkedFounding.hour, now),
        writeFlag(this.#t.kv, FOUNDING_SEED, checkedFounding.seed, now),
        this.#insertCheckpoint(checkedGenesis, now),
      ]);
    });
  }

  async isPaused(): Promise<boolean> {
    return withDatabase('reading the paused flag', async () => (await readFlag(this.#database, this.#t.kv, PAUSED)) === 'true');
  }

  async setPaused(paused: boolean): Promise<void> {
    await withDatabase('setting the paused flag', () =>
      this.#database.execute(writeFlag(this.#t.kv, PAUSED, paused ? 'true' : 'false', this.#clock.now())),
    );
  }

  // ---- Ticks --------------------------------------------------------------------------------

  async latestCompletedTick(): Promise<TickRecord | null> {
    return withDatabase('reading the latest tick', async () => {
      const result = await this.#database.execute(
        `SELECT * FROM ${this.#t.ticks} WHERE status = 'completed' ORDER BY hour_id DESC LIMIT 1`,
      );
      const [row] = result.rows;
      return row === undefined ? null : tickFromRow(row);
    });
  }

  async getTick(hourId: HourId): Promise<TickRecord | null> {
    return withDatabase('reading a tick', () => this.#readTick(this.#database, hourId));
  }

  async beginTick(tick: { hourId: HourId; seed: string }): Promise<TickRecord> {
    const record = validated('a tick', TickRecordSchema, {
      hourId: tick.hourId,
      status: 'started',
      seed: tick.seed,
      eventCount: 0,
      startedAt: this.#clock.now().toISOString(),
      completedAt: null,
    });
    return inTransaction(this.#database, 'beginning a tick', async (transaction) => {
      const existing = await this.#readTick(transaction, record.hourId);
      if (existing !== null) {
        assertSameSeed(existing, record.seed);
        return existing;
      }
      await transaction.execute({
        sql: `INSERT INTO ${this.#t.ticks} (hour_id, status, seed, event_count, started_at, completed_at) VALUES (?, 'started', ?, 0, ?, NULL)`,
        args: [record.hourId, record.seed, record.startedAt],
      });
      return record;
    });
  }

  async writeTick(tick: { hourId: HourId; seed: string; events: NewEvent[] }): Promise<{ written: boolean; eventCount: number }> {
    const events = checkTickEvents(tick.hourId, tick.events);
    assertDistinctIds(events);
    const now = this.#clock.now().toISOString();
    const completed = validated('a tick', TickRecordSchema, {
      hourId: tick.hourId,
      status: 'completed',
      seed: tick.seed,
      eventCount: events.length,
      startedAt: now,
      completedAt: now,
    });
    return inTransaction(this.#database, 'writing a tick', async (transaction) => {
      const existing = await this.#readTick(transaction, completed.hourId);
      if (existing !== null) assertSameSeed(existing, completed.seed);
      if (existing?.status === 'completed') return { written: false, eventCount: existing.eventCount };
      await transaction.batch([
        {
          sql: `INSERT INTO ${this.#t.ticks} (hour_id, status, seed, event_count, started_at, completed_at) VALUES (?, 'completed', ?, ?, ?, ?)
                ON CONFLICT (hour_id) DO UPDATE SET status = 'completed', event_count = excluded.event_count, completed_at = excluded.completed_at`,
          args: [completed.hourId, completed.seed, completed.eventCount, completed.startedAt, completed.completedAt],
        },
        ...events.map((event) => this.#insertEvent(event, 'fail')),
      ]);
      return { written: true, eventCount: events.length };
    });
  }

  async appendOutsideTick(events: NewEvent[]): Promise<{ appended: number }> {
    const checked = checkLooseEvents(events);
    assertDistinctIds(checked);
    if (checked.length === 0) return { appended: 0 };
    return withDatabase('appending events', async () => {
      const results = await this.#database.batch(
        checked.map((event) => this.#insertEvent(event, 'skip')),
        'write',
      );
      return { appended: results.reduce((sum, result) => sum + result.rowsAffected, 0) };
    });
  }

  // ---- Reading events -----------------------------------------------------------------------

  async readByHourRange(from: HourId, to: HourId): Promise<StoredEvent[]> {
    return this.#readEvents('reading events by hour', 'hour_id >= ? AND hour_id <= ?', [from, to], null);
  }

  async readAfter(seq: number, limit: number): Promise<StoredEvent[]> {
    return this.#readEvents('reading events after a sequence number', 'seq > ?', [seq], checkLimit(limit));
  }

  async readByType<T extends EventType>(type: T, from: HourId, to: HourId): Promise<Extract<StoredEvent, { type: T }>[]> {
    const events = await this.#readEvents('reading events by type', 'type = ? AND hour_id >= ? AND hour_id <= ?', [type, from, to], null);
    return events.filter((event): event is Extract<StoredEvent, { type: T }> => event.type === type);
  }

  async getEvent(id: string): Promise<StoredEvent | null> {
    const [event] = await this.#readEvents('reading one event', 'id = ?', [id], 1);
    return event ?? null;
  }

  /**
   * The rows of the log, and the rows written in a month. Every part is a small read that does not
   * grow with the log (D-069): the events are counted by month in `kv` under `log.rows.YYYY-MM`,
   * kept by a trigger, and the other tables are read through a range of an index on their timestamp.
   */
  async counts(month: string): Promise<{ eventRows: number; rowsWrittenThisMonth: number }> {
    const checked = validated('a month', MonthSchema, month);
    // Timestamps are ISO text, so those of the month are exactly those from "YYYY-MM-" up to, not
    // including, "YYYY-MM." ('.' follows '-'). Unlike LIKE, such a range can be read from an index.
    const from = `${checked}-`;
    const until = `${checked}.`;
    return withDatabase('counting rows', async () => {
      const result = await this.#database.execute({
        sql: `SELECT
                (SELECT COALESCE(SUM(CAST(value AS INTEGER)), 0) FROM ${this.#t.kv} WHERE key >= '${LOG_ROWS}' AND key < '${LOG_ROWS_END}') AS event_rows,
                (SELECT COALESCE(SUM(CAST(value AS INTEGER)), 0) FROM ${this.#t.kv} WHERE key = ?)
                + (SELECT COUNT(*) FROM ${this.#t.ticks} WHERE started_at >= ? AND started_at < ?)
                + (SELECT COUNT(*) FROM ${this.#t.checkpoints} WHERE created_at >= ? AND created_at < ?)
                + (SELECT COUNT(*) FROM ${this.#t.runs} WHERE started_at >= ? AND started_at < ?) AS written`,
        args: [`${LOG_ROWS}${checked}`, from, until, from, until, from, until],
      });
      const [row] = result.rows;
      if (row === undefined) throw new InvariantError('a count query returned no row');
      return { eventRows: integerColumn(row, 'event_rows'), rowsWrittenThisMonth: integerColumn(row, 'written') };
    });
  }

  // ---- Checkpoints --------------------------------------------------------------------------

  async saveCheckpoint(checkpoint: Checkpoint): Promise<void> {
    const checked = validated('a checkpoint', CheckpointSchema, checkpoint);
    await inTransaction(this.#database, 'saving a checkpoint', async (transaction) => {
      const existing = await transaction.execute({
        sql: `SELECT state_hash FROM ${this.#t.checkpoints} WHERE hour_id = ?`,
        args: [checked.hourId],
      });
      const [row] = existing.rows;
      if (row !== undefined) {
        assertSameCheckpoint(checked.hourId, textColumn(row, 'state_hash'), checked.stateHash);
        return;
      }
      await transaction.execute(this.#insertCheckpoint(checked, this.#clock.now()));
    });
  }

  async loadCheckpoint(atOrBefore: HourId): Promise<Checkpoint | null> {
    return withDatabase('loading a checkpoint', async () => {
      const result = await this.#database.execute({
        sql: `SELECT hour_id, state_hash, state FROM ${this.#t.checkpoints} WHERE hour_id <= ? ORDER BY hour_id DESC LIMIT 1`,
        args: [atOrBefore],
      });
      const [row] = result.rows;
      if (row === undefined) return null;
      return validated('a stored checkpoint', CheckpointSchema, {
        hourId: textColumn(row, 'hour_id'),
        stateHash: textColumn(row, 'state_hash'),
        state: jsonColumn(row, 'state', z.unknown()),
      });
    });
  }

  async listCheckpoints(): Promise<{ hourId: HourId; stateHash: string }[]> {
    return withDatabase('listing checkpoints', async () => {
      const result = await this.#database.execute(`SELECT hour_id, state_hash FROM ${this.#t.checkpoints} ORDER BY hour_id`);
      return result.rows.map((row) => ({ hourId: textColumn(row, 'hour_id'), stateHash: textColumn(row, 'state_hash') }));
    });
  }

  // ---- Run records --------------------------------------------------------------------------

  async recordRun(run: RunRecord): Promise<void> {
    const checked = validated('a run record', RunRecordSchema, run);
    await withDatabase('recording a run', () =>
      this.#database.execute({
        sql: `INSERT INTO ${this.#t.runs} (id, started_at, ended_at, exit_code, body) VALUES (?, ?, ?, ?, ?)`,
        args: [checked.id, checked.startedAt, checked.endedAt, checked.exitCode, JSON.stringify(checked)],
      }),
    );
  }

  async recentRuns(limit: number): Promise<RunRecord[]> {
    checkLimit(limit);
    return withDatabase('reading recent runs', async () => {
      const result = await this.#database.execute({
        sql: `SELECT body FROM ${this.#t.runs} ORDER BY started_at DESC, id DESC LIMIT ?`,
        args: [limit],
      });
      return result.rows.map((row) => jsonColumn(row, 'body', RunRecordSchema));
    });
  }

  // ---- Private ------------------------------------------------------------------------------

  async #readTick(database: Queryable, hourId: HourId): Promise<TickRecord | null> {
    const result = await database.execute({ sql: `SELECT * FROM ${this.#t.ticks} WHERE hour_id = ?`, args: [hourId] });
    const [row] = result.rows;
    return row === undefined ? null : tickFromRow(row);
  }

  async #readEvents(doing: string, where: string, args: (string | number)[], limit: number | null): Promise<StoredEvent[]> {
    return withDatabase(doing, async () => {
      const result = await this.#database.execute({
        sql: `SELECT ${EVENT_COLUMNS} FROM ${this.#t.events} WHERE ${where} ORDER BY seq${limit === null ? '' : ' LIMIT ?'}`,
        args: limit === null ? args : [...args, limit],
      });
      return result.rows.map(eventFromRow);
    });
  }

  #insertEvent(event: NewEvent, onStoredId: OnStoredId): InStatement {
    return {
      sql: `INSERT INTO ${this.#t.events} (id, hour_id, at, type, schema_version, rules_version, causes, payload)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)${ON_STORED_ID_CLAUSE[onStoredId]}`,
      args: [
        event.id,
        event.hourId,
        event.at,
        event.type,
        event.schemaVersion,
        event.rulesVersion,
        JSON.stringify(event.causes),
        JSON.stringify(event.payload),
      ],
    };
  }

  #insertCheckpoint(checkpoint: Checkpoint, now: Date): InStatement {
    return {
      sql: `INSERT INTO ${this.#t.checkpoints} (hour_id, state_hash, state, created_at) VALUES (?, ?, ?, ?)`,
      args: [checkpoint.hourId, checkpoint.stateHash, JSON.stringify(checkpoint.state), now.toISOString()],
    };
  }
}
