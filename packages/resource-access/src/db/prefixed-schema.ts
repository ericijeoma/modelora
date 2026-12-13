/**
 * Creates and removes a private copy of the schema under a table prefix.
 *
 * The contract suites use it so that they can run against a shared database (the live Turso
 * database, S3.12) beside the real tables without touching them, and leave nothing behind.
 */
import { eachInOrder } from '@modelora/utilities';

import { TABLE_NAMES, readMigrations, tables, textColumn, withDatabase } from './index.ts';
import type { Database } from './index.ts';

/**
 * The migration SQL with every table, index and trigger name prefixed. Indexes and triggers are
 * named `<table>_by_...`, `<table>_reject_...` and `<table>_count_...`, so one pattern covers all three.
 */
export function prefixSql(sql: string, prefix: string): string {
  tables(prefix);
  const names = [...TABLE_NAMES].sort((a, b) => b.length - a.length).join('|');
  const identifier = new RegExp(String.raw`(?<![A-Za-z0-9_])(${names})((?:_by_|_reject_|_count_)[a-z_]+)?(?![A-Za-z0-9_])`, 'g');
  return sql
    .split('\n')
    .map((line) => (line.trimStart().startsWith('--') ? line : line.replace(identifier, (match) => `${prefix}${match}`)))
    .join('\n');
}

/** Creates every table of the migrations under the prefix. */
export async function createPrefixedSchema(database: Database, migrationsDirectory: string, prefix: string): Promise<void> {
  const migrations = readMigrations(migrationsDirectory);
  await withDatabase('creating a prefixed schema', async () => {
    // One after another, in version order: each migration builds on the tables the ones before it made.
    await eachInOrder(migrations, (migration) => database.executeMultiple(prefixSql(migration.sql, prefix)));
  });
}

/** Drops every table under the prefix, and returns the names of anything that is still there. */
export async function dropPrefixedSchema(database: Database, prefix: string): Promise<string[]> {
  const names = Object.values(tables(prefix));
  return withDatabase('dropping a prefixed schema', async () => {
    await database.batch(
      names.map((name) => `DROP TABLE IF EXISTS ${name}`),
      'write',
    );
    // `_` matches any one character in LIKE, so the prefix's own underscores are escaped.
    const escaped = prefix.replaceAll('_', String.raw`\_`);
    const left = await database.execute({
      sql: String.raw`SELECT name FROM sqlite_master WHERE name LIKE ? ESCAPE '\' ORDER BY name`,
      args: [`${escaped}%`],
    });
    return left.rows.map((row) => textColumn(row, 'name'));
  });
}
