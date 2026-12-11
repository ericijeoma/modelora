// `pnpm job:demo-check` (S6.6): runs `pnpm job demo-seed` into a throwaway local file, then counts
// the rows of `published_hours` with a query of its own. There must be 72 or more.
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { integerColumn, openDatabase, tables } from '@modelora/resource-access';

const ROOT = resolve(import.meta.dirname, '..');
const FOLDER = join(ROOT, '.data', 'demo-check');
const DATABASE = `file:${join(FOLDER, 'village.db')}`;
const AT_LEAST = 72;

mkdirSync(FOLDER, { recursive: true });
const seeded = spawnSync(process.execPath, [join(ROOT, 'apps', 'job', 'src', 'index.ts'), 'demo-seed', '--database', DATABASE], { cwd: FOLDER, encoding: 'utf8' });
if (seeded.error !== undefined) throw seeded.error;
for (const line of seeded.stdout.split(/\r?\n/)) if (line.startsWith('demo-seed:')) process.stdout.write(`${line}\n`);
if (seeded.status !== 0) {
  process.stderr.write(seeded.stderr);
  process.stdout.write(`job:demo-check: FAILED: demo-seed exited ${String(seeded.status)}\n`);
  process.exit(1);
}

const database = openDatabase({ url: DATABASE });
let rows: number;
try {
  const [row] = (await database.execute(`SELECT COUNT(*) AS n FROM ${tables().publishedHours}`)).rows;
  rows = row === undefined ? 0 : integerColumn(row, 'n');
} finally {
  database.close();
}
const enough = rows >= AT_LEAST;
process.stdout.write(`job:demo-check: ${enough ? '' : 'FAILED: '}published_hours holds ${String(rows)} rows (${String(AT_LEAST)} or more are needed)\n`);
process.exit(enough ? 0 : 1);
