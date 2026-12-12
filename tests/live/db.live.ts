// S3.12: the database contract suites against the real Turso database.
//
// Each test gets its own private copy of the schema under a unique table prefix, so the real
// tables are never touched. Everything created here is dropped at the end, and the run fails if
// anything is left behind.
import { SqlEventLog, SqlPublished, SqlRegistry, createPrefixedSchema, dropPrefixedSchema, openDatabase, textColumn } from '@modelora/resource-access';
import type { Database } from '@modelora/resource-access';
import { eventLogContract, publishedContract, registryContract, repoPath } from '@modelora/testkit';
import { ManualClock, eachInOrder } from '@modelora/utilities';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { liveSecrets } from './environment.ts';

/** Every prefix made by any run starts with this, so leftovers of a run that died can be found. */
const FAMILY = 'zt_';
const RUN = `${FAMILY}${Date.now().toString(36)}_`;
const START = '2026-12-22T14:07:00.000Z';

let database: Database;
let counter = 0;
const created: string[] = [];

async function leftovers(): Promise<string[]> {
  const found = await database.execute(String.raw`SELECT name FROM sqlite_master WHERE name LIKE 'zt\_%' ESCAPE '\' ORDER BY name`);
  return found.rows.map((row) => textColumn(row, 'name'));
}

/**
 * Drops each schema copy, one at a time: every drop is a write transaction on the one remote
 * database, which takes one writer at a time.
 */
async function dropAll(prefixes: Iterable<string>, check: (left: string[]) => void = () => undefined): Promise<void> {
  await eachInOrder(prefixes, async (prefix) => {
    check(await dropPrefixedSchema(database, prefix));
  });
}

/** A private, empty copy of the schema. */
async function freshPrefix(): Promise<string> {
  counter += 1;
  const prefix = `${RUN}${String(counter)}_`;
  created.push(prefix);
  await createPrefixedSchema(database, repoPath('migrations'), prefix);
  return prefix;
}

beforeAll(async () => {
  database = openDatabase({ url: liveSecrets.require('TURSO_DATABASE_URL'), authToken: liveSecrets.require('TURSO_AUTH_TOKEN') });
  // Tables left by an earlier run that died are removed first.
  const stale = new Set((await leftovers()).map((name) => /^zt_[a-z0-9]+_\d+_/.exec(name)?.[0]).filter((prefix) => prefix !== undefined));
  await dropAll(stale);
});

afterAll(async () => {
  await dropAll(created);
  const left = await leftovers();
  database.close();
  expect(left).toEqual([]);
});

describe('Turso (S3.12)', () => {
  it('is reachable with the write token', async () => {
    const result = await database.execute('SELECT 1 AS one');
    expect(result.rows[0]?.one).toBe(1);
  });
});

eventLogContract('Turso', async () => {
  const clock = new ManualClock(START);
  return { log: new SqlEventLog(database, clock, { tablePrefix: await freshPrefix() }), clock };
});

registryContract('Turso', async () => new SqlRegistry(database, new ManualClock(START), { tablePrefix: await freshPrefix() }));

publishedContract('Turso', async () => new SqlPublished(database, new ManualClock(START), { tablePrefix: await freshPrefix() }));

describe('Turso cleanup (S3.12)', () => {
  it('leaves no test tables behind', async () => {
    await dropAll(created.splice(0), (left) => {
      expect(left).toEqual([]);
    });
    expect(await leftovers()).toEqual([]);
  });
});
