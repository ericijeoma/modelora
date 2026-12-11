// Scenario folders for tests of the job: the starting village of the thirty days, with a script of
// the test's own making.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { readRepoJson } from './repo.ts';

/**
 * Writes a one-day scenario folder: the starting catalog of `scenarios/thirty-days`, and 24 hours
 * in which nothing happens except what `hours` says, by hour index (0 is the first hour).
 */
export function writeScenarioFolder(directory: string, hours: Readonly<Record<number, unknown>> = {}): string {
  const start = readRepoJson('scenarios/thirty-days/start.json') as Record<string, unknown>;
  mkdirSync(join(directory, 'hours'), { recursive: true });
  writeFileSync(join(directory, 'start.json'), JSON.stringify({ ...start, days: 1 }));
  for (let hour = 0; hour < 24; hour += 1) {
    writeFileSync(join(directory, 'hours', `day-01-hour-${String(hour).padStart(2, '0')}.json`), JSON.stringify(hours[hour] ?? {}));
  }
  return directory;
}

/** One observation of the catalog in which this many of its entries are missing at once: a glitch (6.3). */
export function catalogGlitch(missing = 16): { catalog: { missing: string[] } } {
  const start = readRepoJson('scenarios/thirty-days/start.json') as { catalog: { id: string }[] };
  return { catalog: { missing: start.catalog.slice(0, missing).map((entry) => entry.id) } };
}
