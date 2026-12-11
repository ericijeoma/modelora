// The demo village (MODELORA.md 14.1), as a fixture: `pnpm job demo-seed` run once at a fixed
// instant into a local file, which the viewer API tests and the end-to-end tests then read.
// Seeding lives 72 hours of village life and takes a minute or two, so the file is kept and used
// again. Delete `.data/fixtures/` to have it made afresh.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..', '..');
const FOLDER = join(ROOT, '.data', 'fixtures');

/** The instant the demo village is seeded at: its last published hour is the hour of this instant. */
export const DEMO_NOW = '2026-12-10T12:00:00Z';
/** Raised whenever what is seeded changes shape, so an old file is not taken for a new one. */
const VERSION = 3;
const FILE = join(FOLDER, `demo-v${String(VERSION)}.db`);

/** The demo village's database file, seeded if it is not there yet. Returns its `file:` address. */
export function demoDatabase(): string {
  if (existsSync(FILE)) return `file:${FILE}`;
  mkdirSync(FOLDER, { recursive: true });
  // Seeded under another name and renamed when whole, so a run that is cut short leaves no half-made file.
  const making = join(FOLDER, `making-${String(process.pid)}.db`);
  rmSync(making, { force: true });
  const seeded = spawnSync(process.execPath, [join(ROOT, 'apps', 'job', 'src', 'index.ts'), 'demo-seed', '--database', `file:${making}`, '--now', DEMO_NOW], { cwd: FOLDER, encoding: 'utf8' });
  if (seeded.error !== undefined) throw seeded.error;
  if (seeded.status !== 0) throw new Error(`demo-seed exited ${String(seeded.status)}:\n${seeded.stdout}\n${seeded.stderr}`);
  // Another process may have made it meanwhile; either file will do.
  if (existsSync(FILE)) rmSync(making, { force: true });
  else renameSync(making, FILE);
  return `file:${FILE}`;
}
