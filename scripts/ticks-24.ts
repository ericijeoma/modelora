// `pnpm job:ticks` (S6.7): twenty-four consecutive local ticks on fixtures with the fake model.
// It founds a village in a throwaway local file, then starts the job once for each hour, stepping
// `--now` hour by hour. Every run must exit 0, and the 24 runs must publish 24 new hours.
import { spawnSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { SqlPublished, openDatabase } from '@modelora/resource-access';
import { systemClock } from '@modelora/utilities';

const ROOT = resolve(import.meta.dirname, '..');
const FOLDER = join(ROOT, '.data', 'ticks-24');
const DATABASE = `file:${join(FOLDER, 'village.db')}`;
const FIXTURES = `fixture:${join(ROOT, 'scenarios', 'thirty-days')}`;
const START = Date.parse('2026-12-10T12:07:00Z');
const HOUR_MS = 3_600_000;
const TICKS = 24;

/** Names the job reads from its environment: none of the developer's own reach these runs. */
const OWN_NAMES = /^(LLM_|TURSO_|HEALTHCHECK_|GITHUB_|MODELORA_)/;
const environment = Object.fromEntries(Object.entries(process.env).filter(([name]) => !OWN_NAMES.test(name)));

/** Starts the job in the throwaway folder, where there is no `.env`, and returns its exit code. */
function job(...words: string[]): number {
  const result = spawnSync(process.execPath, [join(ROOT, 'apps', 'job', 'src', 'index.ts'), ...words, '--database', DATABASE], { cwd: FOLDER, env: environment, encoding: 'utf8' });
  if (result.error !== undefined) throw result.error;
  if (result.status !== 0) process.stderr.write(`${result.stdout}${result.stderr}`);
  return result.status ?? 1;
}

async function publishedHours(): Promise<number> {
  const database = openDatabase({ url: DATABASE });
  try {
    return await new SqlPublished(database, systemClock).countHours();
  } finally {
    database.close();
  }
}

function fail(message: string): never {
  process.stdout.write(`job:ticks: FAILED: ${message}\n`);
  process.exit(1);
}

rmSync(FOLDER, { recursive: true, force: true });
mkdirSync(FOLDER, { recursive: true });
const at = (hour: number): string => new Date(START + hour * HOUR_MS).toISOString();

if (job('migrate') !== 0) fail('migrate did not exit 0');
if (job('found', '--confirm', '--now', at(0), '--feeds', FIXTURES) !== 0) fail('found --confirm did not exit 0');
// The first run after the founding also lives the hours of the lead. The 24 runs counted come after it.
if (job('tick', '--now', at(0), '--feeds', FIXTURES, '--model', 'fake') !== 0) fail('the first tick after the founding did not exit 0');
const before = await publishedHours();

const exitCodes: number[] = [];
for (let hour = 1; hour <= TICKS; hour += 1) {
  exitCodes.push(job('tick', '--now', at(hour), '--feeds', FIXTURES, '--model', 'fake'));
  process.stdout.write(`job:ticks: tick ${String(hour).padStart(2)} of ${String(TICKS)} at ${at(hour)} exit ${String(exitCodes.at(-1))}\n`);
}
const published = (await publishedHours()) - before;
if (exitCodes.some((code) => code !== 0)) fail(`exit codes were ${exitCodes.join(' ')}`);
if (published !== TICKS) fail(`${String(published)} new hours were published, not ${String(TICKS)}`);
process.stdout.write(`job:ticks: ${String(TICKS)} consecutive ticks exited 0 and published ${String(published)} new hours\n`);
