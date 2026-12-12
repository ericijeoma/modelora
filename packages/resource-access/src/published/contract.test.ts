// S3.8: the published contract, on the fake and on a local database file.
import { ContractError, ManualClock } from '@modelora/utilities';
import { TemporaryFolders, fileDatabase, memoryDatabase, publishedContract, samplePublishedHour } from '@modelora/testkit';
import { afterAll, describe, expect, it } from 'vitest';

import { integerColumn, textColumn } from '../db/index.ts';
import type { Database } from '../db/index.ts';

import { FakePublished } from './fake.ts';
import { SqlPublished } from './index.ts';

const NOW = '2026-12-22T14:07:00.000Z';
const folders = new TemporaryFolders();
const opened: Database[] = [];

afterAll(async () => {
  for (const database of opened) database.close();
  await folders.removeAll();
});

publishedContract('fake', () => Promise.resolve(new FakePublished()));

publishedContract('local database file', async () => {
  const { database, tablePrefix } = await fileDatabase(folders);
  opened.push(database);
  return new SqlPublished(database, new ManualClock(NOW), { tablePrefix });
});

describe('SqlPublished', () => {
  it('writes all seven published tables and no other table (S3.8)', async () => {
    const { database, tablePrefix } = await memoryDatabase();
    opened.push(database);
    const store = new SqlPublished(database, new ManualClock(NOW), { tablePrefix });
    const {
      sampleCitizenProfile,
      sampleHealth,
      sampleManifest,
      samplePublishedDay,
      samplePublishedState,
      sampleRecap,
    } = await import('@modelora/testkit');
    await store.putManifest(sampleManifest());
    await store.putDay(samplePublishedDay());
    await store.putHour(samplePublishedHour());
    await store.putState(samplePublishedState());
    await store.putCitizen(sampleCitizenProfile());
    await store.putRecap(sampleRecap());
    await store.putHealth(sampleHealth());

    const names = await database.execute("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name");
    // Each table is counted on its own, and only read: they are counted at the same time.
    const counted = await Promise.all(
      names.rows.map(async (row) => {
        const table = textColumn(row, 'name');
        const [count] = (await database.execute(`SELECT COUNT(*) AS n FROM ${table}`)).rows;
        return { table, rows: count === undefined ? 0 : integerColumn(count, 'n') };
      }),
    );
    const filled = counted.filter(({ rows }) => rows > 0).map(({ table }) => table.slice(tablePrefix.length));
    expect(filled).toEqual([
      'published_citizens',
      'published_days',
      'published_health',
      'published_hours',
      'published_manifest',
      'published_recap',
      'published_states',
    ]);
  });

  it('keeps the revision in step in the row and in the body, with the time of the last change', async () => {
    const { database, tablePrefix } = await memoryDatabase();
    opened.push(database);
    const clock = new ManualClock(NOW);
    const store = new SqlPublished(database, clock, { tablePrefix });
    await store.putHour(samplePublishedHour());
    clock.advance(60_000);
    await store.putHour(samplePublishedHour());
    const unchanged = await database.execute(`SELECT rev, updated_at FROM ${tablePrefix}published_hours`);
    expect(unchanged.rows[0]).toMatchObject({ rev: 1, updated_at: NOW });
    await store.putHour(samplePublishedHour({ scenes: [] }));
    const changed = await database.execute(`SELECT rev, body, updated_at FROM ${tablePrefix}published_hours`);
    expect(changed.rows[0]).toMatchObject({ rev: 2, updated_at: '2026-12-22T14:08:00.000Z' });
    const [row] = changed.rows;
    if (row === undefined) throw new Error('expected one row');
    expect(JSON.parse(textColumn(row, 'body'))).toMatchObject({ rev: 2, scenes: [] });
  });

  it('refuses stored data that no longer matches the published contract', async () => {
    const { database, tablePrefix } = await memoryDatabase();
    opened.push(database);
    const store = new SqlPublished(database, new ManualClock(NOW), { tablePrefix });
    await database.execute(`INSERT INTO ${tablePrefix}published_recap (id, body, updated_at) VALUES (1, '{"episode": 7}', '${NOW}')`);
    await expect(store.getRecap()).rejects.toThrow(ContractError);
  });
});
