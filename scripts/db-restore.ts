// Rebuilds the log of a backup folder in a NEW local database file (MODELORA.md S10.1).
// Usage: pnpm db:restore <backup folder> <database file>
//
// The folder is what `pnpm job daily --backups <folder>` writes, and what the `backups` branch
// holds under `log/`. Afterwards `pnpm job replay --verify --database file:<database file>` proves
// the restored log whole. Like `pnpm db:migrate`, this script never reads TURSO_DATABASE_URL.
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

import { SqlEventLog, migrate, openDatabase } from '@modelora/resource-access';
import { systemClock } from '@modelora/utilities';

import { restoreBackups } from '../apps/job/src/backup.ts';

const ROOT = resolve(import.meta.dirname, '..');
const [folder, file] = process.argv.slice(2);
if (folder === undefined || file === undefined) {
  process.stderr.write('usage: pnpm db:restore <backup folder> <database file>\n');
  process.exit(1);
}
const path = resolve(file);
if (existsSync(path)) {
  process.stderr.write(`db:restore: ${path} already exists. A backup is restored into a new file only.\n`);
  process.exit(1);
}

const database = openDatabase({ url: `file:${path}` });
try {
  await migrate(database, resolve(ROOT, 'migrations'), systemClock.now());
  const report = await restoreBackups(new SqlEventLog(database, systemClock), resolve(folder));
  process.stdout.write(
    `${path}\n` +
      `founded at ${report.founding.hour}\n` +
      `restored: ${String(report.days)} days, ${String(report.ticks)} ticks, ${String(report.events)} events, ${String(report.checkpoints)} checkpoints\n` +
      `next: pnpm job replay --verify --database file:${path}\n`,
  );
} finally {
  database.close();
}
