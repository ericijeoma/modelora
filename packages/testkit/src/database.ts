// Test databases. The schema is created under a table prefix, the same way the live contract
// suites create it on the shared Turso database, so the prefixed path is exercised in every run.
import { join } from 'node:path';

import { createPrefixedSchema, openDatabase } from '@modelora/resource-access';
import type { Database } from '@modelora/resource-access';

import { repoPath } from './repo.ts';
import type { TemporaryFolders } from './temporary.ts';

export const TEST_TABLE_PREFIX = 't_';

export type TestDatabase = { database: Database; tablePrefix: string };

/** A fresh in-memory database with the full schema. */
export async function memoryDatabase(): Promise<TestDatabase> {
  const database = openDatabase({ url: 'file::memory:' });
  await createPrefixedSchema(database, repoPath('migrations'), TEST_TABLE_PREFIX);
  return { database, tablePrefix: TEST_TABLE_PREFIX };
}

/** A fresh database in a local file, with the full schema. */
export async function fileDatabase(folders: TemporaryFolders): Promise<TestDatabase> {
  const database = openDatabase({ url: `file:${join(folders.create('db-'), 'test.db')}` });
  await createPrefixedSchema(database, repoPath('migrations'), TEST_TABLE_PREFIX);
  return { database, tablePrefix: TEST_TABLE_PREFIX };
}
