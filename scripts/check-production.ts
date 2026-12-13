/**
 * Read-only checks of the production village, for gates 9 to 11. It connects with the read-only
 * token (`TURSO_READONLY_TOKEN`, from the environment or `.env`), so it cannot write, and it prints
 * figures only: never a secret, never the database's address.
 *
 *   node scripts/check-production.ts founded   the village has a founding hour (S9.5)
 *   node scripts/check-production.ts uptime    the last 168 hours are all published, no two
 *                                              completed runs are over 3 hours apart, and no run
 *                                              exited 1 (S11.1)
 *   node scripts/check-production.ts storage   an upper estimate of this month's row writes is
 *                                              under 80 percent of the free allowance (S11.3)
 */
import { resolve } from 'node:path';

import { integerColumn, openDatabase, tables, textColumn, withDatabase } from '@modelora/resource-access';
import { Secrets, isExternalFailure, loadConfig, loadEnvironment } from '@modelora/utilities';

const ROOT = resolve(import.meta.dirname, '..');
const HOUR_MS = 3_600_000;
/** S11.1: seven days of hours, and the longest a village may go without a completed run. */
export const WINDOW_HOURS = 168;
export const MAX_GAP_MS = 3 * HOUR_MS;
/** S11.3: the share of the free allowance the projection must stay under. */
export const STORAGE_LIMIT_SHARE = 0.8;
/**
 * The rows one run can write outside the tables that are counted exactly, at most: the manifest,
 * the health record, the recap and the day (one each), and every citizen's page (35 at founding,
 * with room for newcomers). Hours and states are added per hour lived.
 */
export const PUBLISHED_ROWS_PER_RUN = 4 + 60;

/** The hour id of an instant: `YYYY-MM-DDTHH`. */
export function hourIdOf(at: Date): string {
  return at.toISOString().slice(0, 13);
}

function hoursBefore(hourId: string, count: number): string {
  return hourIdOf(new Date(Date.parse(`${hourId}:00:00.000Z`) - count * HOUR_MS));
}

export type Run = { startedAt: string; exitCode: number };

/**
 * What stands between the village and S11.1, as sentences; empty when nothing does. The window is
 * the 168 hours that end with the current hour.
 */
export function uptimeProblems(input: { now: Date; foundingHour: string | null; publishedHours: ReadonlySet<string>; runs: readonly Run[] }): string[] {
  const { now, foundingHour, publishedHours, runs } = input;
  if (foundingHour === null) return ['the village is not founded'];
  const current = hourIdOf(now);
  const first = hoursBefore(current, WINDOW_HOURS - 1);
  if (foundingHour > first) {
    const age = Math.floor((now.getTime() - Date.parse(`${foundingHour}:00:00.000Z`)) / HOUR_MS);
    return [`the village is ${String(age)} hours old; ${String(WINDOW_HOURS)} are needed`];
  }
  const problems: string[] = [];
  const missing = Array.from({ length: WINDOW_HOURS }, (_unused, back) => hoursBefore(current, back)).filter((hourId) => !publishedHours.has(hourId));
  // `missing` runs from the current hour back, so its last entry is the earliest.
  if (missing.length > 0) problems.push(`${String(missing.length)} hour(s) of the window are not published, the first ${missing.at(-1) ?? ''}`);
  const windowStartMs = Date.parse(`${first}:00:00.000Z`);
  const inWindow = runs.filter((run) => Date.parse(run.startedAt) >= windowStartMs).toSorted((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt));
  const crashed = inWindow.filter((run) => run.exitCode === 1);
  if (crashed.length > 0) problems.push(`${String(crashed.length)} run(s) exited 1, the first at ${crashed[0]?.startedAt ?? ''}`);
  const completed = inWindow.filter((run) => run.exitCode !== 1).map((run) => Date.parse(run.startedAt));
  const marks = [windowStartMs, ...completed, now.getTime()];
  const longest = marks.slice(1).reduce((most, at, index) => Math.max(most, at - (marks[index] ?? at)), 0);
  if (longest > MAX_GAP_MS) problems.push(`the longest time without a completed run is ${(longest / HOUR_MS).toFixed(1)} hours, over 3`);
  return problems;
}

export type MonthWrites = {
  /** Rows counted exactly: events, ticks, checkpoints, runs and new feed items of the month. */
  exact: number;
  /** Runs of the month, and hours lived in it. */
  runs: number;
  hours: number;
  /** Model requests and fallbacks of the month: each writes or updates a usage row at most twice. */
  modelRequests: number;
  /** Rows of kv and of the registry: an upper bound of what a month's changes rewrite there. */
  kvRows: number;
  registryRows: number;
};

/** An upper estimate of the rows written in the month so far. */
export function writesSoFar(month: MonthWrites): number {
  return month.exact + month.runs * (PUBLISHED_ROWS_PER_RUN + month.kvRows) + 2 * month.hours + 2 * month.modelRequests + month.registryRows;
}

/** The month's writes projected to its end, from the share of it that has passed. */
export function projectedWrites(soFar: number, now: Date): number {
  const start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
  const end = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1);
  const passed = Math.max(HOUR_MS, now.getTime() - start);
  return Math.ceil((soFar * (end - start)) / passed);
}

type Database = ReturnType<typeof openDatabase>;
type Count = (sql: string, args?: (string | number)[]) => Promise<number>;

/** S9.5: the village has a founding hour. */
function founded(foundingHour: string | null): number {
  process.stdout.write(foundingHour === null ? 'check-production founded: FAILED: no founding hour\n' : `check-production founded: PASSED: founded at ${foundingHour}\n`);
  return foundingHour === null ? 1 : 0;
}

/** S11.1: seven days unattended. */
async function uptime(database: Database, now: Date, foundingHour: string | null): Promise<number> {
  const t = tables();
  const from = hoursBefore(hourIdOf(now), WINDOW_HOURS - 1);
  const hours = await database.execute({ sql: `SELECT hour_id FROM ${t.publishedHours} WHERE hour_id >= ?`, args: [from] });
  const runs = await database.execute({ sql: `SELECT started_at, exit_code FROM ${t.runs} WHERE started_at >= ?`, args: [`${from}:00:00.000Z`] });
  const problems = uptimeProblems({
    now,
    foundingHour,
    publishedHours: new Set(hours.rows.map((row) => textColumn(row, 'hour_id'))),
    runs: runs.rows.map((row) => ({ startedAt: textColumn(row, 'started_at'), exitCode: integerColumn(row, 'exit_code') })),
  });
  process.stdout.write(`check-production uptime: ${String(hours.rows.length)} published hours and ${String(runs.rows.length)} runs since ${from}\n`);
  for (const problem of problems) process.stdout.write(`  ${problem}\n`);
  process.stdout.write(problems.length === 0 ? 'check-production uptime: PASSED\n' : 'check-production uptime: FAILED\n');
  return problems.length === 0 ? 0 : 1;
}

/** S11.3: the month's writes, projected, stay under 80 percent of the free allowance. */
async function storage(count: Count, now: Date): Promise<number> {
  const t = tables();
  const month = now.toISOString().slice(0, 7);
  // ISO timestamps of the month are those from "YYYY-MM-" up to, not including, "YYYY-MM.".
  const range = [`${month}-`, `${month}.`];
  const runs = await count(`SELECT COUNT(*) AS n FROM ${t.runs} WHERE started_at >= ? AND started_at < ?`, range);
  const hours = await count(`SELECT COUNT(*) AS n FROM ${t.ticks} WHERE started_at >= ? AND started_at < ?`, range);
  const exact =
    (await count(`SELECT COALESCE(SUM(CAST(value AS INTEGER)), 0) AS n FROM ${t.kv} WHERE key = ?`, [`log.rows.${month}`])) +
    hours +
    runs +
    (await count(`SELECT COUNT(*) AS n FROM ${t.checkpoints} WHERE created_at >= ? AND created_at < ?`, range)) +
    (await count(`SELECT COUNT(*) AS n FROM ${t.feedItems} WHERE first_seen_at >= ? AND first_seen_at < ?`, range));
  const registryRows =
    (await count(`SELECT COUNT(*) AS n FROM ${t.registryEntities}`)) + (await count(`SELECT COUNT(*) AS n FROM ${t.registryAliases}`)) + (await count(`SELECT COUNT(*) AS n FROM ${t.registryObservations}`));
  const soFar = writesSoFar({
    exact,
    runs,
    hours,
    modelRequests: await count(`SELECT COALESCE(SUM(requests + fallbacks), 0) AS n FROM ${t.llmUsage} WHERE date >= ? AND date < ?`, range),
    kvRows: await count(`SELECT COUNT(*) AS n FROM ${t.kv}`),
    registryRows,
  });
  const projected = projectedWrites(soFar, now);
  const allowance = loadConfig(resolve(ROOT, 'config')).town.storage.monthlyRowWriteAllowance;
  const share = projected / allowance;
  process.stdout.write(`check-production storage: ${month}: at most ${String(soFar)} rows written so far, projected ${String(projected)} by the month's end, ${(share * 100).toFixed(1)} % of ${String(allowance)}\n`);
  process.stdout.write(share < STORAGE_LIMIT_SHARE ? 'check-production storage: PASSED\n' : `check-production storage: FAILED: over ${String(STORAGE_LIMIT_SHARE * 100)} %\n`);
  return share < STORAGE_LIMIT_SHARE ? 0 : 1;
}

async function main(check: string | undefined): Promise<number> {
  if (check !== 'founded' && check !== 'uptime' && check !== 'storage') {
    process.stderr.write('usage: check-production.ts founded|uptime|storage\n');
    return 1;
  }
  const secrets = new Secrets(loadEnvironment(ROOT));
  const database = openDatabase({ url: secrets.require('TURSO_DATABASE_URL'), authToken: secrets.require('TURSO_READONLY_TOKEN') });
  const count: Count = async (sql, args = []) => {
    const [row] = (await database.execute({ sql, args })).rows;
    return row === undefined ? 0 : integerColumn(row, 'n');
  };
  try {
    // Every failure of the database becomes a typed error here: an outside one is reported below.
    return await withDatabase(`checking ${check}`, async () => {
      const now = new Date();
      const [founding] = (await database.execute(`SELECT value FROM ${tables().kv} WHERE key = 'founding.hour'`)).rows;
      const foundingHour = founding === undefined ? null : textColumn(founding, 'value');
      if (check === 'founded') return founded(foundingHour);
      if (check === 'uptime') return uptime(database, now, foundingHour);
      return storage(count, now);
    });
  } catch (error) {
    if (!isExternalFailure(error)) throw error;
    // Its message can carry the database's address, so only that it failed is printed.
    process.stdout.write(`check-production ${check}: FAILED: the database could not be read (${error.name})\n`);
    return 1;
  } finally {
    database.close();
  }
}

if (import.meta.main) process.exit(await main(process.argv[2]));
