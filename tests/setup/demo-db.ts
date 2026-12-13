// The demo village (MODELORA.md 14.1), as a fixture: `pnpm job demo-seed` run once at a fixed
// instant into a local file, which the viewer API tests and the end-to-end tests then read.
// Seeding lives 72 hours of village life and takes a minute or two, so the file is kept and used
// again: its name carries a hash of what it is made from, so a change to the saved catalog, the
// story counts, the rules or the configuration makes a new one. Delete `.data/fixtures/` to have it
// made afresh.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { compareText } from '@modelora/utilities';

const ROOT = resolve(import.meta.dirname, '..', '..');
const FOLDER = join(ROOT, '.data', 'fixtures');

/** The instant the demo village is seeded at: its last published hour is the hour of this instant. */
export const DEMO_NOW = '2026-12-10T12:00:00Z';
/** Raised whenever the code changes what is seeded; a change to the data is caught by `inputsHash`. */
const VERSION = 3;

/** The files the demo village is made from, in a fixed order. */
function inputFiles(): string[] {
  const filesIn = (folder: string, extension: string): string[] => readdirSync(join(ROOT, folder)).filter((name) => name.endsWith(extension)).map((name) => `${folder}/${name}`);
  // The migrations too: a village seeded on an older schema is not the one the code now reads.
  return ['scenarios/demo/story-counts.json', 'scenarios/fixtures/openrouter-models.json', ...filesIn('rules', '.json'), ...filesIn('config', '.json'), ...filesIn('migrations', '.sql')].toSorted(compareText);
}

/** The first 12 hex digits of a hash of the inputs' names and bytes. */
function inputsHash(): string {
  const hash = createHash('sha256');
  for (const file of inputFiles()) hash.update(file).update('\0').update(readFileSync(join(ROOT, file))).update('\0');
  return hash.digest('hex').slice(0, 12);
}

const FILE = join(FOLDER, `demo-v${String(VERSION)}-${inputsHash()}.db`);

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
