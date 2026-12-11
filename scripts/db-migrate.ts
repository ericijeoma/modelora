// Applies pending migrations to a LOCAL database file.
// Usage: node scripts/db-migrate.ts [path]        (default: .data/modelora.db)
//
// This script never reads TURSO_DATABASE_URL, so it cannot touch the production database by
// accident. Production is migrated by `pnpm job migrate`.
import { resolve } from 'node:path';

import { listTables, migrate, openDatabase } from '@modelora/resource-access';

const ROOT = resolve(import.meta.dirname, '..');
const path = resolve(process.argv[2] ?? resolve(ROOT, '.data/modelora.db'));

const database = openDatabase({ url: `file:${path}` });
try {
  const report = await migrate(database, resolve(ROOT, 'migrations'), new Date());
  const tables = await listTables(database);
  process.stdout.write(
    `${path}\n` +
      `applied: ${report.applied.length > 0 ? report.applied.join(', ') : 'nothing (already up to date)'}\n` +
      `schema version: ${String(report.schemaVersion)}\n` +
      `tables (${String(tables.length)}): ${tables.join(', ')}\n`,
  );
} finally {
  database.close();
}
