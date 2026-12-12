// 9.4: reading the published rows.
import { join } from 'node:path';

import { TemporaryFolders } from '@modelora/testkit';
import { ConfigError, ContractError, ExternalError } from '@modelora/utilities';
import { afterAll, describe, expect, it } from 'vitest';

import { SqlPublishedReader, openReader } from './reader.ts';
import { SQL } from './sql.ts';

type Row = Record<string, string | number | null>;

/** A database that answers each statement from a table, and remembers what it was asked. */
function client(rows: Partial<Record<keyof typeof SQL, Row[]>>): { reader: SqlPublishedReader; asked: { sql: string; args: unknown[] }[] } {
  const asked: { sql: string; args: unknown[] }[] = [];
  const reader = new SqlPublishedReader({
    execute: ((statement: { sql: string; args: unknown[] }) => {
      asked.push(statement);
      const name = (Object.keys(SQL) as (keyof typeof SQL)[]).find((key) => SQL[key] === statement.sql);
      return Promise.resolve({ rows: name === undefined ? [] : (rows[name] ?? []) });
    }) as never,
  });
  return { reader, asked };
}

const folders = new TemporaryFolders();
afterAll(() => folders.removeAll());

describe('the published reader (9.4)', () => {
  it('reads each kind of row with its own statement and the id as a parameter', async () => {
    const { reader, asked } = client({ manifest: [{ body: 'm' }], day: [{ body: 'd', closed: 1 }], hour: [{ body: 'h', rev: 4 }], state: [{ body: 's' }], citizen: [{ body: 'c' }], recap: [{ body: 'r' }], health: [{ body: 'x' }] });
    expect(await reader.manifest()).toEqual({ body: 'm' });
    expect(await reader.day('2026-12-22')).toEqual({ body: 'd', closed: true });
    expect(await reader.hour('2026-12-22T14')).toEqual({ body: 'h', rev: 4 });
    expect(await reader.state('2026-12-22T14')).toEqual({ body: 's' });
    expect(await reader.citizen('oak.ember.1')).toEqual({ body: 'c' });
    expect(await reader.recap()).toEqual({ body: 'r' });
    expect(await reader.health()).toEqual({ body: 'x' });
    expect(asked).toEqual([
      { sql: SQL.manifest, args: [] },
      { sql: SQL.day, args: ['2026-12-22'] },
      { sql: SQL.hour, args: ['2026-12-22T14'] },
      { sql: SQL.state, args: ['2026-12-22T14'] },
      { sql: SQL.citizen, args: ['oak.ember.1'] },
      { sql: SQL.recap, args: [] },
      { sql: SQL.health, args: [] },
    ]);
  });

  it('gives null for what is not there', async () => {
    const { reader } = client({});
    expect([await reader.manifest(), await reader.day('2026-12-22'), await reader.hour('2026-12-22T14'), await reader.state('2026-12-22T14'), await reader.citizen('x'), await reader.recap(), await reader.health()]).toEqual([null, null, null, null, null, null, null]);
  });

  it('reads an open day as open', async () => {
    expect(await client({ day: [{ body: 'd', closed: 0 }] }).reader.day('2026-12-22')).toEqual({ body: 'd', closed: false });
  });

  it('refuses a row that is not what the schema says', async () => {
    await expect(client({ manifest: [{ body: 7 }] }).reader.manifest()).rejects.toThrow(ContractError);
    await expect(client({ manifest: [{ body: null }] }).reader.manifest()).rejects.toThrow('column body is not text');
    await expect(client({ hour: [{ body: 'h', rev: 'three' }] }).reader.hour('2026-12-22T14')).rejects.toThrow('column rev is not an integer');
    await expect(client({ hour: [{ body: 'h', rev: 1.5 }] }).reader.hour('2026-12-22T14')).rejects.toThrow(ContractError);
    await expect(client({ day: [{ body: 'd', closed: null }] }).reader.day('2026-12-22')).rejects.toThrow('column closed is not an integer');
    const reads = [(reader: SqlPublishedReader) => reader.state('x'), (reader: SqlPublishedReader) => reader.citizen('x'), (reader: SqlPublishedReader) => reader.recap(), (reader: SqlPublishedReader) => reader.health()];
    // Each read has a client of its own.
    await Promise.all(reads.map((read) => expect(read(client({ state: [{ body: 1 }], citizen: [{ body: 1 }], recap: [{ body: 1 }], health: [{ body: 1 }] }).reader)).rejects.toThrow(ContractError)));
  });

  it('reports a database that fails as an outside failure worth trying again', async () => {
    const cause = new Error('SQLITE_BUSY');
    const reader = new SqlPublishedReader({ execute: (() => Promise.reject(cause)) });
    const [outcome] = await Promise.allSettled([reader.manifest()]);
    expect(outcome.status).toBe('rejected');
    const error: unknown = outcome.status === 'rejected' ? outcome.reason : null;
    expect(error).toBeInstanceOf(ExternalError);
    expect(error).toMatchObject({ dependency: 'database', retryable: true, cause, message: 'the database failed while reading published data: SQLITE_BUSY' });
    const text = new SqlPublishedReader({ execute: () => ({ then: (_resolve: unknown, reject: (reason: unknown) => void) => { reject('gone'); } }) as never });
    await expect(text.recap()).rejects.toThrow('the database failed while reading published data: gone');
  });

  it('opens a local file, and reports a database that has no published tables', async () => {
    const opened = openReader({ url: `file:${join(folders.create('reader-'), 'empty.db')}` });
    await expect(opened.reader.manifest()).rejects.toThrow(ExternalError);
    opened.close();
  });

  it('refuses an address the client does not accept, without repeating it', () => {
    let thrown: unknown = null;
    try {
      openReader({ url: 'not-a-scheme://secret-host.example/db', authToken: 'secret-token-value' });
    } catch (error) {
      thrown = error;
      // Kept: the assertions below are on what was thrown.
      if (!(error instanceof ConfigError)) throw error;
    }
    expect(thrown).toBeInstanceOf(ConfigError);
    expect(thrown).toMatchObject({ file: 'environment', key: 'TURSO_DATABASE_URL' });
    expect((thrown as ConfigError).message).not.toContain('secret-host');
    expect((thrown as ConfigError).message).not.toContain('secret-token-value');
  });
});
