/**
 * `pnpm rehearse <part>`: the full local rehearsal of MODELORA.md Stage 8, on this machine, on
 * local files only. Each part prints PASS or FAIL lines and exits 1 when anything fails.
 *
 *   pnpm rehearse drills   S8.4 to S8.8: a feed unreachable, a rules file corrupted, the same hour
 *                          ticked twice, the clock jumping 60 hours, the first model not existing
 *   pnpm rehearse demo     S8.2: demo-seed, then `pnpm dev`, and the page checked in a browser
 *   pnpm rehearse hours    S8.3: six consecutive real hourly ticks with live feeds and the live
 *                          model, a run at seven past each hour (it takes six hours; `--every
 *                          <minutes>` to space them otherwise, `--check` to judge a finished run)
 *   pnpm rehearse clone    S8.1: a clean clone of the last commit builds and passes `gate:7`
 *
 * Safety: every job run is given `--database file:` inside `.data/rehearsal/`, and the job is
 * handed an environment holding only the model key, so nothing here can reach the production
 * database. Drills that change configuration or rules change a copy of them.
 */
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { BudgetsConfigSchema, ModelsConfigSchema } from '@modelora/contracts';
import { HealthSchema, ManifestSchema } from '@modelora/contracts/published';
import { openDatabase, type Database } from '@modelora/resource-access';
import { Secrets, createLogger, eachInOrder, loadEnvironment, systemClock } from '@modelora/utilities';

import { runJob } from '../apps/job/src/main.ts';
import { runIdOf } from '../apps/job/src/run.ts';
import { tilesOf } from '../apps/viewer/src/status/tiles.ts';

import { findExecutable } from './lib/executable.ts';

const ROOT = resolve(import.meta.dirname, '..');
const BASE = join(ROOT, '.data', 'rehearsal');
const HOUR_MS = 3_600_000;
/** The scripted feeds every offline drill lives on: the thirty-day scenario's fixtures. */
const FIXTURE = `fixture:${join(ROOT, 'scenarios', 'thirty-days')}`;

type Ran = { code: number; out: string; error: string };
type Verdict = { item: string; ok: boolean; detail: string };

const verdicts: Verdict[] = [];
/** Records the verdict on one item of the checklist and prints it. */
function judge(verdict: Verdict): void {
  verdicts.push(verdict);
  process.stdout.write(`rehearse: ${verdict.ok ? 'PASS' : 'FAIL'}  ${verdict.item}  ${verdict.detail}\n`);
}

/** The model key, and nothing else of this machine's environment: no database address, no token. */
function modelOnlyEnvironment(): Record<string, string> {
  const all = loadEnvironment(ROOT);
  const kept: Record<string, string> = {};
  for (const name of ['LLM_API_KEY', 'LLM_BASE_URL']) {
    const value = all[name];
    if (value !== undefined && value !== '') kept[name] = value;
  }
  return kept;
}

/** A place for one drill: a fresh folder, a copy of what the job reads, and a local database file. */
function drillFolder(name: string): { folder: string; root: string; database: string; file: string } {
  const folder = join(BASE, name);
  rmSync(folder, { recursive: true, force: true });
  const root = join(folder, 'root');
  for (const part of ['config', 'rules', 'migrations', 'scenarios']) cpSync(join(ROOT, part), join(root, part), { recursive: true });
  const file = join(folder, 'village.db');
  return { folder, root, database: `file:${file}`, file };
}

/** Runs the job as the command line does, in a drill's root, and keeps what it said. */
async function job(root: string, words: string[]): Promise<Ran> {
  const environment = { ...modelOnlyEnvironment(), GITHUB_STEP_SUMMARY: join(root, '..', 'summary.md') };
  const secrets = new Secrets(environment);
  const startedAt = systemClock.now();
  const runId = runIdOf(startedAt, words[0] ?? 'job');
  const said: string[] = [];
  const errors: string[] = [];
  const logLines: string[] = [];
  const logger = createLogger({ runId, component: 'rehearsal', scrub: secrets.valuesToScrub(), sink: {
      write: (line: string) => {
        logLines.push(line);
      },
    },
  });
  const print = (line: string): void => {
    said.push(line);
  };
  const error = (text: string): void => {
    errors.push(text);
  };
  const code = await runJob(words, { root, environment, secrets, clock: systemClock, startedAt, runId, logger, print }, { error, scrub: secrets.valuesToScrub() });
  writeFileSync(join(root, '..', `${words[0] ?? 'job'}-${String(Date.now())}.log`), [...said, ...errors, ...logLines].join('\n'));
  return { code, out: said.join('\n'), error: errors.join('\n') };
}

async function withDb<T>(file: string, read: (database: Database) => Promise<T>): Promise<T> {
  const database = openDatabase({ url: `file:${file}` });
  try {
    return await read(database);
  } finally {
    database.close();
  }
}

/** A database cell as text: a number or a string as it is. */
function cell(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'bigint') return value.toString();
  return JSON.stringify(value);
}

async function count(file: string, sql: string, args: (string | number)[] = []): Promise<number> {
  return withDb(file, async (database) => Number((await database.execute({ sql, args })).rows[0]?.[0] ?? 0));
}

async function text(file: string, sql: string, args: (string | number)[] = []): Promise<string | null> {
  return withDb(file, async (database) => {
    const value = (await database.execute({ sql, args })).rows[0]?.[0];
    return value === undefined || value === null ? null : cell(value);
  });
}

/** Migrates a drill's file and founds a village in it from the scripted feeds, at an hour. */
async function founded(root: string, database: string, now: string): Promise<boolean> {
  return (await job(root, ['migrate', '--database', database])).code === 0 && (await job(root, ['found', '--confirm', '--feeds', FIXTURE, '--now', now, '--database', database])).code === 0;
}

const isoAt = (ms: number): string => new Date(ms).toISOString();
const hourOf = (iso: string): string => iso.slice(0, 13);

// ---- S8.4 to S8.8 -------------------------------------------------------------------------------

async function feedUnreachable(): Promise<void> {
  const item = 'S8.4 a feed is unreachable';
  const { root, database, file } = drillFolder('feed-unreachable');
  // Only the catalog, Hacker News, and one source at an address that can never be reached (RFC 2606).
  const feeds = JSON.parse(readFileSync(join(root, 'config', 'feeds.json'), 'utf8')) as { sources: { id: string }[] };
  feeds.sources = [...feeds.sources.filter((source) => source.id === 'openrouter' || source.id === 'hackernews'), { id: 'unreachable-feed', kind: 'text', format: 'rss', url: 'https://feed.unreachable.invalid/rss.xml', pollIntervalMinutes: 55, enabled: true } as { id: string }];
  writeFileSync(join(root, 'config', 'feeds.json'), JSON.stringify(feeds, null, 2));
  const now = systemClock.now().getTime();
  if (!(await founded(root, database, isoAt(now - 2 * HOUR_MS)))) {
    judge({ item, ok: false, detail: 'the village could not be founded' });
    return;
  }
  const ran = await job(root, ['tick', '--feeds', 'live', '--model', 'fake', '--database', database]);
  // A run's record holds its degradations.
  const degradations = (await text(file, 'SELECT body FROM runs ORDER BY started_at DESC LIMIT 1')) ?? '';
  const healthBody = await text(file, 'SELECT body FROM published_health LIMIT 1');
  const health = healthBody === null ? null : HealthSchema.parse(JSON.parse(healthBody));
  const feedTile = health === null ? undefined : tilesOf(health, Date.now()).find((tile) => tile.id === 'feeds');
  const ok = (ran.code === 0 || ran.code === 2) && degradations.includes('unreachable-feed') && feedTile?.red === true && feedTile.lines.some((line) => line.includes('unreachable-feed'));
  judge({ item, ok, detail: `the run exited ${String(ran.code)}; its degradations ${degradations.includes('unreachable-feed') ? 'name' : 'do not name'} the source; the status page's Feeds tile is ${feedTile?.red === true ? 'red and names it' : 'not red'}` });
}

async function rulesCorrupted(): Promise<void> {
  const item = 'S8.5 a rules file is corrupted';
  const { root, database, file } = drillFolder('rules-corrupted');
  const now = '2027-03-01T00:07:00Z';
  if (!(await founded(root, database, now))) {
    judge({ item, ok: false, detail: 'the village could not be founded' });
    return;
  }
  // One good run first, so that there is something that must stay as it was.
  const good = await job(root, ['tick', '--now', '2027-03-01T01:07:00Z', '--feeds', FIXTURE, '--model', 'fake', '--database', database]);
  const before = [await count(file, 'SELECT COUNT(*) FROM events'), await count(file, 'SELECT COUNT(*) FROM published_hours')];
  if (good.code === 1 || before[0] === 0) {
    judge({ item, ok: false, detail: `the good run before the drill exited ${String(good.code)} with ${String(before[0])} events` });
    return;
  }
  const path = join(root, 'rules', 'behavior.json');
  const behavior = JSON.parse(readFileSync(path, 'utf8')) as { choice: Record<string, unknown> };
  behavior.choice.maxActionsPerHour = 'many';
  writeFileSync(path, JSON.stringify(behavior));
  const ran = await job(root, ['tick', '--now', '2027-03-01T03:07:00Z', '--feeds', FIXTURE, '--model', 'fake', '--database', database]);
  const after = [await count(file, 'SELECT COUNT(*) FROM events'), await count(file, 'SELECT COUNT(*) FROM published_hours')];
  const named = ran.error.includes('rules/behavior.json') && ran.error.includes('choice.maxActionsPerHour');
  const ok = ran.code === 1 && named && after[0] === before[0] && after[1] === before[1];
  judge({ item, ok, detail: `exit ${String(ran.code)}; the message ${named ? 'names' : 'does not name'} rules/behavior.json and choice.maxActionsPerHour; events ${String(before[0])} -> ${String(after[0])}, published hours ${String(before[1])} -> ${String(after[1])}` });
}

async function tickedTwice(): Promise<void> {
  const item = 'S8.6 the same hour is ticked twice';
  const { root, database, file } = drillFolder('ticked-twice');
  if (!(await founded(root, database, '2027-03-01T00:07:00Z'))) {
    judge({ item, ok: false, detail: 'the village could not be founded' });
    return;
  }
  const words = ['tick', '--now', '2027-03-01T04:07:00Z', '--feeds', FIXTURE, '--model', 'fake', '--database', database];
  const lived = async (): Promise<number> => (JSON.parse((await text(file, 'SELECT body FROM runs ORDER BY started_at DESC LIMIT 1')) ?? '{}') as { hoursSimulated?: number }).hoursSimulated ?? -1;
  // A run lives a few hours at most: run the hour until the village has caught up with it, at most
  // five times, or until a run fails. Gives the number of runs before the last one.
  const catchUp = async (runs: number): Promise<number> => {
    if (runs >= 5) return runs;
    if ((await job(root, words)).code === 1) return runs;
    if ((await lived()) === 0) return runs;
    return catchUp(runs + 1);
  };
  const runs = await catchUp(0);
  const once = await count(file, 'SELECT COUNT(*) FROM events');
  const again = await job(root, words);
  const twice = await count(file, 'SELECT COUNT(*) FROM events');
  const hours = await lived();
  judge({ item, ok: again.code !== 1 && hours === 0 && once === twice && once > 0, detail: `caught up after ${String(runs + 1)} run(s); the same hour again exited ${String(again.code)} and lived ${String(hours)} hours; events ${String(once)} before, ${String(twice)} after` });
}

async function clockJumps(): Promise<void> {
  const item = 'S8.7 the clock jumps forward 60 hours';
  const { root, database, file } = drillFolder('clock-jumps');
  if (!(await founded(root, database, '2027-03-01T00:07:00Z'))) {
    judge({ item, ok: false, detail: 'the village could not be founded' });
    return;
  }
  const start = Date.parse('2027-03-01T03:07:00Z');
  const first = await job(root, ['tick', '--now', isoAt(start), '--feeds', FIXTURE, '--model', 'fake', '--database', database]);
  const later = isoAt(start + 60 * HOUR_MS);
  const second = await job(root, ['tick', '--now', later, '--feeds', FIXTURE, '--model', 'fake', '--database', database]);
  const skipped = await count(file, "SELECT COUNT(*) FROM events WHERE type = 'world.time_skipped'");
  const manifest = await text(file, 'SELECT body FROM published_manifest LIMIT 1');
  const latest = manifest === null ? null : ManifestSchema.parse(JSON.parse(manifest)).latestHour;
  const ok = first.code !== 1 && second.code !== 1 && skipped === 1 && latest !== null && latest >= hourOf(later);
  judge({ item, ok, detail: `${String(skipped)} world.time_skipped event; the latest published hour is ${latest ?? 'none'}, the jump went to ${hourOf(later)}` });
}

async function modelMissing(): Promise<void> {
  const item = 'S8.8 the first model in a chain does not exist';
  if (modelOnlyEnvironment().LLM_API_KEY === undefined) {
    judge({ item, ok: false, detail: 'LLM_API_KEY is not set: this drill asks the live model' });
    return;
  }
  const { root, database, file } = drillFolder('model-missing');
  const path = join(root, 'config', 'models.json');
  const models = ModelsConfigSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
  const missing = 'openai/no-such-model-modelora-drill';
  models.chains.narrating = [missing, ...models.chains.narrating];
  writeFileSync(path, JSON.stringify(models, null, 2));
  // Founded an hour and a half ago, so the run lives the hours since with the live model.
  const now = systemClock.now().getTime();
  if (!(await founded(root, database, isoAt(now - 90 * 60_000)))) {
    judge({ item, ok: false, detail: 'the village could not be founded' });
    return;
  }
  const ran = await job(root, ['tick', '--feeds', FIXTURE, '--model', 'live', '--database', database]);
  const retired = (await text(file, "SELECT value FROM kv WHERE key = 'model.retired'")) ?? '';
  const scenes = await withDb(file, async (database) => (await database.execute('SELECT body FROM published_hours')).rows.reduce((sum, row) => sum + (JSON.parse(cell(row[0])) as { scenes: unknown[] }).scenes.length, 0));
  const ok = ran.code === 2 && retired.includes(missing) && scenes > 0;
  judge({ item, ok, detail: `exit ${String(ran.code)}; the missing model is ${retired.includes(missing) ? 'marked retired' : 'not marked retired'}; ${String(scenes)} scenes were still told` });
}

async function drills(): Promise<void> {
  await feedUnreachable();
  await rulesCorrupted();
  await tickedTwice();
  await clockJumps();
  await modelMissing();
}

// ---- S8.2 -----------------------------------------------------------------------------------------

async function demo(): Promise<void> {
  const item = 'S8.2 the demo runs: demo-seed, then pnpm dev, and the page in a browser';
  const folder = join(BASE, 'demo');
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  const database = `file:${join(folder, 'demo.db')}`;
  const seeded = spawnSync(process.execPath, [join(ROOT, 'apps', 'job', 'src', 'index.ts'), 'demo-seed', '--database', database], { cwd: folder, encoding: 'utf8' });
  if (seeded.status !== 0) {
    judge({ item, ok: false, detail: `demo-seed exited ${String(seeded.status)}` });
    return;
  }
  const { startDev } = await import('./dev.ts');
  const { chromium } = await import('@playwright/test');
  const dev = await startDev({ database, port: 0 });
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    const problems: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error') problems.push(message.text());
    });
    page.on('pageerror', (error) => problems.push(String(error)));
    await page.goto(dev.url);
    await page.waitForFunction(() => (window as unknown as { __modelora?: (() => { ready: boolean }) | null }).__modelora?.().ready === true, null, { timeout: 60_000 });
    // A first visit of the day plays the recap by itself (10.10): skip it, as a visitor may, and the village is live.
    if (await page.locator('#recap-skip').isVisible().catch(() => false)) await page.locator('#recap-skip').click();
    await page.waitForFunction(() => document.querySelector('#badge')?.textContent.trim() === 'LIVE', null, { timeout: 60_000 }).catch(() => undefined);
    await page.waitForFunction(() => document.querySelectorAll('#chronicle [data-entry]').length > 0, null, { timeout: 30_000 }).catch(() => undefined);
    const badge = (await page.locator('#badge').textContent()) ?? '';
    const told = await page.locator('#chronicle [data-entry]').count();
    const people = await page.evaluate(() => (window as unknown as { __modelora: () => { citizens: unknown[]; inside: Record<string, string> } }).__modelora());
    const ok = badge.trim() === 'LIVE' && told > 0 && people.citizens.length + Object.keys(people.inside).length > 0 && problems.length === 0;
    judge({ item, ok, detail: `badge ${badge.trim()}; ${String(told)} Chronicle entries; ${String(people.citizens.length)} citizens in sight, ${String(Object.keys(people.inside).length)} indoors; ${String(problems.length)} console errors` });
  } finally {
    await browser.close();
    await dev.close();
  }
}

// ---- S8.3 -----------------------------------------------------------------------------------------

const HOURS = 6;

type HourRun = { at: string; code: number };

async function hoursCheck(file: string, runs: readonly HourRun[]): Promise<void> {
  const item = 'S8.3 six consecutive real hourly ticks with live feeds and the live model';
  const published = await count(file, 'SELECT COUNT(*) FROM published_hours');
  const budgets = BudgetsConfigSchema.parse(JSON.parse(readFileSync(join(ROOT, 'config', 'budgets.json'), 'utf8')));
  const usage = await withDb(file, async (database) => (await database.execute('SELECT model_id, date, requests, tokens FROM llm_usage')).rows.map((row) => ({ model: cell(row[0]), date: cell(row[1]), requests: Number(row[2]), tokens: Number(row[3]) })));
  const over = usage.filter((row) => row.requests > budgets.requestsPerModelPerDay || row.tokens > budgets.tokensPerModelPerDay);
  const codes = runs.map((run) => run.code);
  const ok = runs.length >= HOURS && codes.every((code) => code === 0 || code === 2) && published >= HOURS && over.length === 0;
  const budget = over.length === 0 ? 'within budget' : `over budget for ${over.map((row) => row.model).join(', ')}`;
  judge({ item, ok, detail: `${String(runs.length)} runs, exit codes ${codes.join(', ')}; ${String(published)} hours published; llm_usage ${budget}` });
}

/** Waits until the next run is due: seven past the next hour, as `tick.yml` is scheduled; or `--every` minutes on. */
async function untilNextRun(everyMinutes: number): Promise<void> {
  const now = Date.now();
  const next = everyMinutes === 60 ? Math.ceil((now - 7 * 60_000) / HOUR_MS) * HOUR_MS + 7 * 60_000 : now + everyMinutes * 60_000;
  await new Promise((done) => setTimeout(done, Math.max(0, next - now)));
}

async function hours(argv: readonly string[]): Promise<void> {
  const folder = join(BASE, 'hours');
  const file = join(folder, 'village.db');
  const record = join(folder, 'runs.json');
  if (argv.includes('--check')) {
    const runs = existsSync(record) ? (JSON.parse(readFileSync(record, 'utf8')) as HourRun[]) : [];
    return hoursCheck(file, runs);
  }
  const everyAt = argv.indexOf('--every');
  const everyMinutes = everyAt === -1 ? 60 : Number(argv[everyAt + 1]);
  if (!Number.isFinite(everyMinutes) || everyMinutes <= 0) throw new Error('--every needs a number of minutes');
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  const database = `file:${file}`;
  // The real job, as the scheduled workflow runs it, but on a local file.
  const environment = { ...modelOnlyEnvironment(), PATH: process.env.PATH ?? '', SYSTEMROOT: process.env.SYSTEMROOT ?? '' };
  const run = (...words: string[]): number => spawnSync(process.execPath, [join(ROOT, 'apps', 'job', 'src', 'index.ts'), ...words, '--database', database], { cwd: folder, env: environment, encoding: 'utf8', stdio: 'inherit' }).status ?? 1;
  if (run('migrate') !== 0) {
    judge({ item: 'S8.3', ok: false, detail: 'migrate failed' });
    return;
  }
  if (run('found', '--confirm', '--feeds', 'live') !== 0) {
    judge({ item: 'S8.3', ok: false, detail: 'found --confirm failed' });
    return;
  }
  const runs: HourRun[] = [];
  // One run after another, on the schedule: each waits for its time, after the run before it.
  await eachInOrder(
    Array.from({ length: HOURS }, (_unused, index) => index),
    async (index) => {
      if (index > 0) await untilNextRun(everyMinutes);
      const code = run('tick', '--feeds', 'live', '--model', 'live');
      runs.push({ at: new Date().toISOString(), code });
      writeFileSync(record, JSON.stringify(runs, null, 2));
      process.stdout.write(`rehearse: hour ${String(index + 1)} of ${String(HOURS)} exited ${String(code)}\n`);
    },
  );
  await hoursCheck(file, runs);
}

// ---- S8.1 -----------------------------------------------------------------------------------------

function clone(): void {
  const item = 'S8.1 a clean clone builds and passes';
  const folder = join(BASE, 'clone');
  rmSync(folder, { recursive: true, force: true });
  const step = (words: string[], cwd: string): number => {
    process.stdout.write(`rehearse: ${words.join(' ')}\n`);
    // The tool is started by the full path found in the fixed folders of PATH (scripts/lib/executable.ts).
    // pnpm is a script on Windows (pnpm.cmd) and needs a shell there; git does not. Through a shell,
    // a path with a space in it (C:\Users\Eric Ijeoma\...) must be quoted, or it splits in two.
    const [name = '', ...rest] = words;
    const tool = findExecutable(name, { windowsExtensions: ['.exe', '.cmd'] });
    if (tool === null) return 1;
    const shell = process.platform === 'win32' && /\.cmd$/i.test(tool);
    const quoted = (word: string): string => (shell && /\s/.test(word) ? `"${word}"` : word);
    return spawnSync(quoted(tool), rest.map(quoted), { cwd, stdio: 'inherit', shell }).status ?? 1;
  };
  if (step(['git', 'clone', '--quiet', ROOT, folder], ROOT) !== 0) {
    judge({ item, ok: false, detail: 'git clone failed' });
    return;
  }
  if (step(['pnpm', 'install', '--frozen-lockfile'], folder) !== 0) {
    judge({ item, ok: false, detail: 'pnpm install failed' });
    return;
  }
  // No `.env` in a clone: the checks that need this machine's secrets say "not applicable", as on CI.
  const gate = step(['pnpm', 'gate:7'], folder);
  judge({ item, ok: gate === 0, detail: `git clone, pnpm install --frozen-lockfile and pnpm gate:7 in ${folder}: gate exited ${String(gate)}` });
}

// ---- the command line ---------------------------------------------------------------------------

const [part, ...rest] = process.argv.slice(2);
mkdirSync(BASE, { recursive: true });
if (part === 'drills') await drills();
else if (part === 'demo') await demo();
else if (part === 'hours') await hours(rest);
else if (part === 'clone') clone();
else {
  process.stderr.write('usage: pnpm rehearse drills | demo | hours [--every <minutes>] [--check] | clone\n');
  process.exit(1);
}
const failed = verdicts.filter((verdict) => !verdict.ok);
process.stdout.write(`rehearse ${part}: ${failed.length === 0 ? 'PASSED' : 'FAILED'} (${String(verdicts.length - failed.length)} of ${String(verdicts.length)})\n`);
process.exit(failed.length === 0 ? 0 : 1);
