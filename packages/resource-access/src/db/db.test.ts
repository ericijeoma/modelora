import { cpSync, existsSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';

import { TemporaryFolders, repoPath } from '@modelora/testkit';
import { compareText, ConfigError, ContractError, ExternalError } from '@modelora/utilities';
import { afterEach, describe, expect, it } from 'vitest';

import {
  DATABASE_REQUEST_TIMEOUT_MS,
  databaseError,
  integerColumn,
  listTables,
  migrate,
  nullableTextColumn,
  openDatabase,
  readMigrations,
  schemaVersion,
  textColumn,
  withDatabase,
} from './index.ts';
import type { Database } from './index.ts';

/** The tables of MODELORA.md 9.3, typed out from the specification, plus the migration record. */
const TABLES_OF_SECTION_9_3 = [
  'events',
  'ticks',
  'checkpoints',
  'feed_items',
  'registry_entities',
  'registry_aliases',
  'registry_observations',
  'registry_holds',
  'llm_usage',
  'runs',
  'kv',
  'published_manifest',
  'published_hours',
  'published_states',
  'published_days',
  'published_citizens',
  'published_recap',
  'published_health',
];

const NOW = new Date('2026-12-22T14:07:00Z');
const MIGRATIONS = repoPath('migrations');
const folders = new TemporaryFolders();
const databases: Database[] = [];
const temporaryFolder = (): string => folders.create('modelora-db-');

/** A fresh local database file, as S2.17 asks. */
function freshFileDatabase(): Database {
  const database = openDatabase({ url: `file:${join(temporaryFolder(), 'nested', 'test.db')}` });
  databases.push(database);
  return database;
}

/** A fresh database in memory: the same engine, with no file to clean up. */
function freshDatabase(): Database {
  const database = openDatabase({ url: 'file::memory:' });
  databases.push(database);
  return database;
}

async function insertEvent(database: Database, id: string): Promise<void> {
  await database.execute({
    sql: `INSERT INTO events (id, hour_id, at, type, schema_version, rules_version, causes, payload)
          VALUES (?, '2026-12-22T14', '2026-12-22T14:00Z', 'weather.changed', 1, 'abc', '[]', '{}')`,
    args: [id],
  });
}

afterEach(async () => {
  for (const database of databases.splice(0)) database.close();
  await folders.removeAll();
});

describe('migrate (S2.17)', () => {
  it('creates exactly the tables of Section 9.3 plus schema_migrations on a fresh local file', async () => {
    const database = freshFileDatabase();
    expect(await schemaVersion(database)).toBe(0);
    const report = await migrate(database, MIGRATIONS, NOW);

    expect(await listTables(database)).toEqual([...TABLES_OF_SECTION_9_3, 'schema_migrations'].sort(compareText));
    expect(report.applied[0]).toBe('0001_initial');
    expect(report.alreadyApplied).toBe(0);
    expect(report.schemaVersion).toBe(readMigrations(MIGRATIONS).length);
    expect(await schemaVersion(database)).toBe(report.schemaVersion);

    const recorded = await database.execute('SELECT version, name, checksum, applied_at FROM schema_migrations ORDER BY version');
    expect(recorded.rows[0]).toMatchObject({ version: 1, name: 'initial', applied_at: '2026-12-22T14:07:00.000Z' });
    expect(recorded.rows[0]?.checksum).toMatch(/^[0-9a-f]{64}$/);
  });

  it('creates the folder of a local database file when it is missing', () => {
    const folder = temporaryFolder();
    const database = openDatabase({ url: `file:${join(folder, 'a', 'b', 'village.db')}` });
    databases.push(database);
    expect(existsSync(join(folder, 'a', 'b'))).toBe(true);
  });

  it('does nothing the second time', async () => {
    const database = freshDatabase();
    const first = await migrate(database, MIGRATIONS, NOW);
    const second = await migrate(database, MIGRATIONS, new Date('2027-01-01T00:00:00Z'));
    expect(second).toEqual({ applied: [], alreadyApplied: first.applied.length, schemaVersion: first.schemaVersion });
    const recorded = await database.execute('SELECT applied_at FROM schema_migrations');
    expect(recorded.rows.map((row) => row.applied_at)).toEqual(first.applied.map(() => '2026-12-22T14:07:00.000Z'));
  });

  it('applies a later migration on top of the earlier ones', async () => {
    const database = freshDatabase();
    await migrate(database, MIGRATIONS, NOW);
    const extended = temporaryFolder();
    cpSync(MIGRATIONS, extended, { recursive: true });
    const next = readMigrations(MIGRATIONS).length + 1;
    const name = `${String(next).padStart(4, '0')}_add_probe.sql`;
    writeFileSync(join(extended, name), 'CREATE TABLE probe (id INTEGER PRIMARY KEY) STRICT;\nCREATE INDEX probe_by_id ON probe (id);\n');

    const report = await migrate(database, extended, NOW);
    expect(report.applied).toEqual([name.replace('.sql', '')]);
    expect(report.alreadyApplied).toBe(next - 1);
    expect(report.schemaVersion).toBe(next);
    expect(await listTables(database)).toContain('probe');
    expect(await schemaVersion(database)).toBe(next);
  });

  it('applies a migration fully or not at all', async () => {
    const database = freshDatabase();
    const broken = temporaryFolder();
    writeFileSync(join(broken, '0001_broken.sql'), 'CREATE TABLE half (id INTEGER PRIMARY KEY) STRICT;\nCREATE TABLE half (id INTEGER PRIMARY KEY) STRICT;\n');
    await expect(migrate(database, broken, NOW)).rejects.toBeInstanceOf(ContractError);
    expect(await listTables(database)).toEqual(['schema_migrations']);
    expect(await schemaVersion(database)).toBe(0);
  });

  it('refuses a migration that was changed after it was applied', async () => {
    const database = freshDatabase();
    const folder = temporaryFolder();
    writeFileSync(join(folder, '0001_first.sql'), 'CREATE TABLE first (id INTEGER PRIMARY KEY) STRICT;\n');
    await migrate(database, folder, NOW);
    writeFileSync(join(folder, '0001_first.sql'), 'CREATE TABLE first (id INTEGER PRIMARY KEY, extra TEXT) STRICT;\n');
    await expect(migrate(database, folder, NOW)).rejects.toThrow('a migration was changed after it was applied');
  });

  it('treats a migration whose line endings changed as the same migration', async () => {
    const database = freshDatabase();
    const folder = temporaryFolder();
    writeFileSync(join(folder, '0001_first.sql'), 'CREATE TABLE first (\n  id INTEGER PRIMARY KEY\n) STRICT;\n');
    await migrate(database, folder, NOW);
    writeFileSync(join(folder, '0001_first.sql'), 'CREATE TABLE first (\r\n  id INTEGER PRIMARY KEY\r\n) STRICT;\r\n');
    await expect(migrate(database, folder, NOW)).resolves.toMatchObject({ applied: [], alreadyApplied: 1 });
  });

  it('refuses a database that is ahead of the code', async () => {
    const database = freshDatabase();
    const folder = temporaryFolder();
    writeFileSync(join(folder, '0001_first.sql'), 'CREATE TABLE first (id INTEGER PRIMARY KEY) STRICT;\n');
    writeFileSync(join(folder, '0002_second.sql'), 'CREATE TABLE second (id INTEGER PRIMARY KEY) STRICT;\n');
    await migrate(database, folder, NOW);
    rmSync(join(folder, '0002_second.sql'));
    await expect(migrate(database, folder, NOW)).rejects.toThrow('the database has a migration this code does not know');
  });
});

describe('readMigrations', () => {
  it('reads the shipped migrations in order, with a checksum each', () => {
    const migrations = readMigrations(MIGRATIONS);
    expect(migrations.map((migration) => migration.version)).toEqual(migrations.map((_, index) => index + 1));
    expect(migrations[0]).toMatchObject({ version: 1, name: 'initial' });
    expect(migrations[0]?.sql).toContain('CREATE TABLE events');
    expect(migrations[0]?.checksum).toMatch(/^[0-9a-f]{64}$/);
  });

  it('ignores files that are not SQL', () => {
    const folder = temporaryFolder();
    writeFileSync(join(folder, '0001_first.sql'), 'SELECT 1;');
    writeFileSync(join(folder, 'README.md'), 'notes');
    expect(readMigrations(folder).map((migration) => migration.name)).toEqual(['first']);
  });

  it.each([
    ['a gap in the numbers', ['0001_a.sql', '0003_c.sql'], 'is out of sequence: expected number 2'],
    ['numbers that do not start at 1', ['0002_b.sql'], 'is out of sequence: expected number 1'],
    ['a repeated number', ['0001_a.sql', '0001_b.sql'], 'is out of sequence: expected number 2'],
    ['a file name without a number', ['initial.sql'], 'must look like 0001_name.sql'],
    ['a file name with capitals', ['0001_Initial.sql'], 'must look like 0001_name.sql'],
    ['a number of the wrong width', ['001_initial.sql'], 'must look like 0001_name.sql'],
  ])('refuses %s', (_name, files, message) => {
    const folder = temporaryFolder();
    for (const file of files) writeFileSync(join(folder, file), 'SELECT 1;');
    expect(() => readMigrations(folder)).toThrow(ConfigError);
    expect(() => readMigrations(folder)).toThrow(message);
  });

  it('refuses a folder that does not exist', () => {
    expect(() => readMigrations(join(temporaryFolder(), 'missing'))).toThrow('cannot be read at');
  });
});

describe('the events table is append-only (S2.18)', () => {
  it('rejects an update', async () => {
    const database = freshDatabase();
    await migrate(database, MIGRATIONS, NOW);
    await insertEvent(database, 'event-1');
    await expect(database.execute("UPDATE events SET payload = '{\"edited\":true}' WHERE id = 'event-1'")).rejects.toThrow(
      'events is append-only: updates are not allowed',
    );
    const stored = await database.execute("SELECT payload FROM events WHERE id = 'event-1'");
    expect(stored.rows[0]?.payload).toBe('{}');
  });

  it('rejects a delete', async () => {
    const database = freshDatabase();
    await migrate(database, MIGRATIONS, NOW);
    await insertEvent(database, 'event-1');
    await expect(database.execute("DELETE FROM events WHERE id = 'event-1'")).rejects.toThrow('events is append-only: deletes are not allowed');
    await expect(database.execute('DELETE FROM events')).rejects.toThrow('events is append-only');
    const stored = await database.execute('SELECT COUNT(*) AS n FROM events');
    expect(stored.rows[0]?.n).toBe(1);
  });

  it('rejects a second event with the same id, and numbers events in strictly increasing order', async () => {
    const database = freshDatabase();
    await migrate(database, MIGRATIONS, NOW);
    await insertEvent(database, 'event-1');
    await insertEvent(database, 'event-2');
    await expect(insertEvent(database, 'event-1')).rejects.toThrow(/UNIQUE/);
    await insertEvent(database, 'event-3');
    const stored = await database.execute('SELECT seq, id FROM events ORDER BY seq');
    expect(stored.rows.map((row) => row.id)).toEqual(['event-1', 'event-2', 'event-3']);
    const sequence = stored.rows.map((row) => Number(row.seq));
    expect(sequence[1]).toBeGreaterThan(sequence[0] ?? 0);
    expect(sequence[2]).toBeGreaterThan(sequence[1] ?? 0);
  });

  it('rejects a value of the wrong type, because tables are strict', async () => {
    const database = freshDatabase();
    await migrate(database, MIGRATIONS, NOW);
    await expect(
      database.execute("INSERT INTO ticks (hour_id, status, seed, event_count, started_at) VALUES ('2026-12-22T14', 'completed', 's', 'many', 'now')"),
    ).rejects.toThrow();
    await expect(
      database.execute("INSERT INTO ticks (hour_id, status, seed, event_count, started_at) VALUES ('2026-12-22T14', 'paused', 's', 1, 'now')"),
    ).rejects.toThrow(/CHECK/);
  });
});

describe('the events counted by month in kv, kept by the database (D-069)', () => {
  async function insertAt(database: Database, id: string, at: string, onConflict = ''): Promise<void> {
    await database.execute({
      sql: `INSERT INTO events (id, hour_id, at, type, schema_version, rules_version, causes, payload)
            VALUES (?, ?, ?, 'weather.changed', 1, 'abc', '[]', '{}')${onConflict}`,
      args: [id, at.slice(0, 13), at],
    });
  }

  async function countsByMonth(database: Database): Promise<Record<string, number>> {
    const result = await database.execute("SELECT key, value FROM kv WHERE key LIKE 'log.rows.%' ORDER BY key");
    return Object.fromEntries(result.rows.map((row) => [textColumn(row, 'key').slice('log.rows.'.length), Number(textColumn(row, 'value'))]));
  }

  async function storedEvents(database: Database): Promise<unknown> {
    const result = await database.execute('SELECT COUNT(*) AS n FROM events');
    return result.rows[0]?.n;
  }

  it('counts every stored event by the month of its time, and nothing for a skipped or rolled-back insert', async () => {
    const database = freshDatabase();
    await migrate(database, MIGRATIONS, NOW);
    await insertAt(database, 'a', '2026-12-31T23:59:00.000Z');
    await insertAt(database, 'b', '2027-01-01T00:00:00.000Z');
    await insertAt(database, 'c', '2027-01-01T00:05:00.000Z');
    // The same id again is skipped, as events outside a tick are, and must not be counted.
    await insertAt(database, 'a', '2026-12-31T23:59:00.000Z', ' ON CONFLICT (id) DO NOTHING');
    await expect(insertAt(database, 'b', '2027-01-01T00:00:00.000Z')).rejects.toThrow(/UNIQUE/);
    const transaction = await database.transaction('write');
    await transaction.execute({
      sql: `INSERT INTO events (id, hour_id, at, type, schema_version, rules_version, causes, payload)
            VALUES ('d', '2027-01-01T01', '2027-01-01T01:00:00.000Z', 'weather.changed', 1, 'abc', '[]', '{}')`,
      args: [],
    });
    await transaction.rollback();
    transaction.close();

    expect(await countsByMonth(database)).toEqual({ '2026-12': 1, '2027-01': 2 });
    expect(await storedEvents(database)).toBe(3);
  });

  it('counts the events stored before the migration that added it', async () => {
    const database = freshDatabase();
    const first = temporaryFolder();
    cpSync(join(MIGRATIONS, '0001_initial.sql'), join(first, '0001_initial.sql'));
    await migrate(database, first, NOW);
    await insertAt(database, 'a', '2026-12-13T13:00:00.000Z');
    await insertAt(database, 'b', '2026-12-13T14:00:00.000Z');
    await insertAt(database, 'c', '2027-01-02T08:00:00.000Z');

    await migrate(database, MIGRATIONS, NOW);
    expect(await countsByMonth(database)).toEqual({ '2026-12': 2, '2027-01': 1 });
    await insertAt(database, 'd', '2027-01-02T09:00:00.000Z');
    expect(await countsByMonth(database)).toEqual({ '2026-12': 2, '2027-01': 2 });
  });
});

describe('a remote database that does not answer (S-21)', () => {
  it('ends a request by the timeout, as a retryable outside failure', async () => {
    // A server that takes requests and never answers them.
    const silent = createServer(() => undefined);
    await new Promise<void>((listening) => silent.listen(0, '127.0.0.1', listening));
    const address = silent.address();
    const port = typeof address === 'object' && address !== null ? address.port : 0;
    const database = openDatabase({ url: `http://127.0.0.1:${String(port)}`, requestTimeoutMs: 300 });
    databases.push(database);
    const started = Date.now();
    try {
      const failure = withDatabase('probing', () => database.execute('SELECT 1'));
      await expect(failure).rejects.toBeInstanceOf(ExternalError);
      await expect(failure).rejects.toMatchObject({ dependency: 'database', retryable: true });
      expect(Date.now() - started).toBeLessThan(10_000);
    } finally {
      silent.closeAllConnections();
      await new Promise((closed) => silent.close(closed));
    }
  });

  it('waits 30 seconds by default', () => {
    expect(DATABASE_REQUEST_TIMEOUT_MS).toBe(30_000);
  });
});

describe('databaseError', () => {
  it('turns a rejected statement into a ContractError, because the statement is ours', async () => {
    const database = freshDatabase();
    const failure = withDatabase('probing', () => database.execute('SELECT * FROM no_such_table'));
    await expect(failure).rejects.toBeInstanceOf(ContractError);
    await expect(failure).rejects.toThrow('the database rejected a statement while probing');
  });

  it('turns anything else into a retryable ExternalError naming the database', () => {
    const error = databaseError(new Error('socket hang up'), 'writing a tick');
    expect(error).toBeInstanceOf(ExternalError);
    expect(error.message).toBe('the database failed while writing a tick: socket hang up');
    expect(error).toMatchObject({ dependency: 'database', retryable: true, context: { code: 'UNKNOWN' } });
    expect(databaseError('a string', 'reading')).toMatchObject({ message: 'the database failed while reading: a string' });
  });

  it('passes typed errors through unchanged', () => {
    const typed = [new ContractError('bug'), new ExternalError('database', 'down', { retryable: false }), new ConfigError('f', 'k', 'p')];
    for (const error of typed) expect(databaseError(error, 'anything')).toBe(error);
  });

  it('returns the result when nothing fails', async () => {
    await expect(withDatabase('adding', () => Promise.resolve(41 + 1))).resolves.toBe(42);
  });
});

describe('column readers', () => {
  it('read values of the right type and refuse the rest as malformed data', async () => {
    const database = freshDatabase();
    const result = await database.execute("SELECT 'abc' AS word, 7 AS count, NULL AS absent, 1.5 AS ratio");
    const [row] = result.rows;
    if (row === undefined) throw new Error('expected one row');
    expect(textColumn(row, 'word')).toBe('abc');
    expect(integerColumn(row, 'count')).toBe(7);
    expect(nullableTextColumn(row, 'absent')).toBeNull();
    expect(nullableTextColumn(row, 'word')).toBe('abc');
    expect(() => textColumn(row, 'count')).toThrow('column count is not text');
    expect(() => textColumn(row, 'absent')).toThrow(ContractError);
    expect(() => textColumn(row, 'missing')).toThrow(ContractError);
    expect(() => integerColumn(row, 'word')).toThrow('column word is not an integer');
    expect(() => integerColumn(row, 'ratio')).toThrow(ContractError);
    expect(() => nullableTextColumn(row, 'count')).toThrow(ContractError);
  });
});

describe('openDatabase', () => {
  it('refuses a URL the client does not accept, without repeating it', () => {
    try {
      openDatabase({ url: 'carrier-pigeon://nowhere' });
      expect.unreachable();
    } catch (error) {
      if (!(error instanceof ConfigError)) throw error;
      expect(error.key).toBe('TURSO_DATABASE_URL');
      expect(error.message).not.toContain('carrier-pigeon');
    }
  });

  it('opens an in-memory database', async () => {
    const database = openDatabase({ url: 'file::memory:' });
    databases.push(database);
    await expect(database.execute('SELECT 1 AS one')).resolves.toMatchObject({ rows: [{ one: 1 }] });
  });
});
