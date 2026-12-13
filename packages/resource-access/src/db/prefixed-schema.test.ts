// The private, prefixed copy of the schema that the contract suites run in (S3.12).
import { compareText, ContractError } from '@modelora/utilities';
import { repoPath } from '@modelora/testkit';
import { afterEach, describe, expect, it } from 'vitest';

import { TABLE_NAMES, listTables, migrate, openDatabase, tables, textColumn } from './index.ts';
import type { Database } from './index.ts';
import { createPrefixedSchema, dropPrefixedSchema, prefixSql } from './prefixed-schema.ts';

const opened: Database[] = [];
afterEach(() => {
  for (const database of opened.splice(0)) database.close();
});

function memory(): Database {
  const database = openDatabase({ url: 'file::memory:' });
  opened.push(database);
  return database;
}

describe('tables', () => {
  it('names the 18 tables of Section 9.3 and event_counts (D-069), with and without a prefix', () => {
    expect(Object.values(tables()).sort(compareText)).toEqual([...TABLE_NAMES].sort(compareText));
    expect(TABLE_NAMES).toHaveLength(19);
    expect(tables('zt_1_').events).toBe('zt_1_events');
    expect(tables('zt_1_').publishedHours).toBe('zt_1_published_hours');
  });

  it.each(['1abc', 'Abc_', 'a-b', 'a b', 'x; DROP TABLE events; --', `a${'b'.repeat(41)}`])('refuses the prefix %j, because names go into SQL text', (prefix) => {
    expect(() => tables(prefix)).toThrow(ContractError);
  });
});

describe('prefixSql', () => {
  it('prefixes tables, their indexes and their triggers, and nothing else', () => {
    const sql = [
      '-- The events table is append-only.',
      'CREATE TABLE events (seq INTEGER PRIMARY KEY, hour_id TEXT) STRICT;',
      'CREATE INDEX events_by_hour ON events (hour_id, seq);',
      'CREATE TRIGGER events_reject_update BEFORE UPDATE ON events BEGIN SELECT 1; END;',
      'CREATE TABLE published_hours (hour_id TEXT PRIMARY KEY, rev INTEGER) STRICT;',
      'CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT) STRICT;',
    ].join('\n');
    expect(prefixSql(sql, 't_').split('\n')).toEqual([
      '-- The events table is append-only.',
      'CREATE TABLE t_events (seq INTEGER PRIMARY KEY, hour_id TEXT) STRICT;',
      'CREATE INDEX t_events_by_hour ON t_events (hour_id, seq);',
      'CREATE TRIGGER t_events_reject_update BEFORE UPDATE ON t_events BEGIN SELECT 1; END;',
      'CREATE TABLE t_published_hours (hour_id TEXT PRIMARY KEY, rev INTEGER) STRICT;',
      'CREATE TABLE t_kv (key TEXT PRIMARY KEY, value TEXT) STRICT;',
    ]);
    expect(() => prefixSql(sql, 'Bad Prefix')).toThrow(ContractError);
  });
});

describe('createPrefixedSchema and dropPrefixedSchema', () => {
  it('creates the same tables as the migrations, under the prefix, with the append-only triggers', async () => {
    const database = memory();
    await createPrefixedSchema(database, repoPath('migrations'), 'zt_7_');
    expect(await listTables(database)).toEqual(TABLE_NAMES.map((name) => `zt_7_${name}`).sort(compareText));

    await database.execute("INSERT INTO zt_7_events (id, hour_id, at, type, schema_version, rules_version, causes, payload) VALUES ('a', 'h', 't', 'x', 1, 'r', '[]', '{}')");
    await expect(database.execute('DELETE FROM zt_7_events')).rejects.toThrow('append-only');
    await expect(database.execute("UPDATE zt_7_events SET type = 'y'")).rejects.toThrow('append-only');
  });

  it('lives beside the real tables without touching them, and leaves nothing behind when dropped', async () => {
    const database = memory();
    await migrate(database, repoPath('migrations'), new Date('2026-12-22T14:07:00.000Z'));
    await database.execute("INSERT INTO kv (key, value, updated_at) VALUES ('real', 'kept', 'now')");
    await createPrefixedSchema(database, repoPath('migrations'), 'zt_8_');
    await createPrefixedSchema(database, repoPath('migrations'), 'zt_9_');
    await database.execute("INSERT INTO zt_8_kv (key, value, updated_at) VALUES ('test', 'gone', 'now')");

    expect(await dropPrefixedSchema(database, 'zt_8_')).toEqual([]);
    const names = await database.execute("SELECT name FROM sqlite_master WHERE name LIKE 'zt%' ORDER BY name");
    expect(names.rows.every((row) => textColumn(row, 'name').startsWith('zt_9_'))).toBe(true);
    expect(names.rows.length).toBeGreaterThan(18);

    expect(await dropPrefixedSchema(database, 'zt_9_')).toEqual([]);
    expect(await listTables(database)).toEqual([...TABLE_NAMES, 'schema_migrations'].sort(compareText));
    expect((await database.execute('SELECT value FROM kv')).rows).toEqual([{ value: 'kept' }]);
  });

  it('reports what is left under a prefix it could not remove', async () => {
    const database = memory();
    await createPrefixedSchema(database, repoPath('migrations'), 'zt_5_');
    await database.execute('CREATE TABLE zt_5_stray (x TEXT)');
    expect(await dropPrefixedSchema(database, 'zt_5_')).toEqual(['zt_5_stray']);
  });
});
