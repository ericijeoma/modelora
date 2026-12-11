// S3.3: the registry contract, on the fake and on a local database file.
import { ContractError, ManualClock } from '@modelora/utilities';
import { TemporaryFolders, fileDatabase, memoryDatabase, registryContract } from '@modelora/testkit';
import { afterAll, describe, expect, it } from 'vitest';

import type { Database } from '../db/index.ts';

import { FakeRegistry } from './fake.ts';
import { SqlRegistry } from './index.ts';

const folders = new TemporaryFolders();
const opened: Database[] = [];

afterAll(async () => {
  for (const database of opened) database.close();
  await folders.removeAll();
});

registryContract('fake', () => Promise.resolve(new FakeRegistry()));

registryContract('local database file', async () => {
  const { database, tablePrefix } = await fileDatabase(folders);
  opened.push(database);
  return new SqlRegistry(database, new ManualClock('2026-12-22T14:07:00.000Z'), { tablePrefix });
});

describe('SqlRegistry on stored data that is malformed', () => {
  it('refuses a stored entity, sighting or observation that no longer matches its contract', async () => {
    const { database, tablePrefix } = await memoryDatabase();
    opened.push(database);
    const registry = new SqlRegistry(database, new ManualClock('2026-12-22T14:07:00.000Z'), { tablePrefix });
    await database.execute(`INSERT INTO ${tablePrefix}registry_entities (id, kind, status, house_id, body) VALUES ('x', 'model', 'registered', NULL, '{"id":"x"}')`);
    await database.execute(`INSERT INTO ${tablePrefix}registry_observations (catalog_id, present, since_seq, body) VALUES ('a/b', 1, 1, '[]')`);
    await database.execute(`INSERT INTO ${tablePrefix}kv (key, value, updated_at) VALUES ('registry.observation', '{"seq":"one"}', '2026-12-22T14:07:00.000Z')`);
    await expect(registry.listEntities()).rejects.toThrow(ContractError);
    await expect(registry.getEntity('x')).rejects.toThrow('column body does not match its contract');
    await expect(registry.listSightings()).rejects.toThrow(ContractError);
    await expect(registry.latestObservation()).rejects.toThrow('the stored latest observation does not match its contract');
  });
});
