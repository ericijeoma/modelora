// Stage 6: the commands of the job, run inside the test process on a real database file.
// S6.5 (a `runs` row and a Markdown summary for every run) and S6.10 (`tick --paused`) are here;
// the checks that must start the job as a process are in `process.test.ts`.
import { cpSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { TemporaryFolders, catalogGlitch, repoPath, writeScenarioFolder } from '@modelora/testkit';
import { ConfigError, InvariantError, ManualClock, Secrets, createMemoryLogger, loadConfig } from '@modelora/utilities';
import { afterAll, describe, expect, it } from 'vitest';

import { restoreBackups } from './backup.ts';
import { parseCommand } from './cli.ts';
import { runCommand } from './commands.ts';
import type { JobWorld } from './commands.ts';
import { cannedReply, composeStored, fileRules, openStore } from './composition.ts';
import type { TownSystem } from './composition.ts';

const SLOW = 180_000;
const folders = new TemporaryFolders();
const memory = createMemoryLogger();

type Job = { world: JobWorld; lines: string[]; summaryPath: string; run: (...words: string[]) => Promise<number> };

function jobIn(folder: string, input: { root?: string; environment?: Record<string, string> } = {}): Job {
  const lines: string[] = [];
  const summaryPath = join(folder, 'summary.md');
  const environment = { GITHUB_STEP_SUMMARY: summaryPath, ...input.environment };
  const startedAt = new Date('2026-12-10T19:00:00.000Z');
  const world: JobWorld = {
    root: input.root ?? repoPath('.'),
    environment,
    secrets: new Secrets(environment),
    clock: new ManualClock(startedAt),
    startedAt,
    runId: 'test-run',
    logger: memory.logger,
    print: (line) => {
      lines.push(line);
    },
  };
  return {
    world,
    lines,
    summaryPath,
    run: (...words) => {
      lines.length = 0;
      return runCommand(parseCommand(words), world);
    },
  };
}

/** Looks into a database file the way the job does, through the composition root. */
async function look<T>(path: string, work: (system: TownSystem) => Promise<T>): Promise<T> {
  const database = openStore({ url: `file:${path}` });
  try {
    const system = composeStored({
      database,
      clock: new ManualClock('2026-12-10T19:00:00.000Z'),
      logger: memory.logger,
      config: loadConfig(repoPath('config')),
      rules: fileRules(repoPath('rules')),
      feeds: { kind: 'live' },
      model: { kind: 'fake', reply: cannedReply() },
    });
    return await work(system);
  } finally {
    database.close();
  }
}

async function thrownBy(work: () => Promise<unknown>): Promise<unknown> {
  try {
    await work();
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    return error;
  }
  throw new Error('expected the command to fail');
}

afterAll(async () => {
  await folders.removeAll();
});

describe('the life of a village through the commands of the job', () => {
  const folder = folders.create('job-');
  const path = join(folder, 'village.db');
  const database = `file:${path}`;
  // Nothing happens in this script except a catalog glitch in its third hour.
  const fixtures = `fixture:${writeScenarioFolder(join(folder, 'scenario'), { 2: catalogGlitch() })}`;
  const job = jobIn(folder);
  const tick = (now: string, ...more: string[]): Promise<number> => job.run('tick', '--now', now, '--feeds', fixtures, '--model', 'fake', '--database', database, ...more);
  const eventRows = (): Promise<number> => look(path, async (system) => (await system.eventLog.counts('2026-12')).eventRows);

  it('refuses to run on a database whose schema is behind, naming the remedy', async () => {
    const error = await thrownBy(() => tick('2026-12-10T20:07:00Z'));
    expect(error).toBeInstanceOf(ConfigError);
    expect((error as ConfigError).message).toBe('database: schema version: is 0 but this code needs 2: run `pnpm job migrate`');
  });

  it('migrate applies what is pending, and then has nothing left to do', async () => {
    expect(await job.run('migrate', '--database', database)).toBe(0);
    expect(job.lines).toEqual(['migrate: the local file given by --database', 'applied: 0001_initial, 0002_cheap_reads', 'schema version: 2']);
    expect(await job.run('migrate', '--database', database)).toBe(0);
    expect(job.lines[1]).toBe('applied: nothing pending');
  });

  it('a tick before the founding writes its run and publishes a village that is asleep', async () => {
    expect(await tick('2026-12-10T19:07:00Z')).toBe(0);
    expect(job.lines.at(-1)).toBe('tick: asleep; 0 hour(s) simulated, 0 events written; exit 0');
    expect(await look(path, (system) => system.eventLog.getFounding())).toBeNull();
  }, SLOW);

  it('found --dry-run shows the cast and founds nothing', async () => {
    expect(await job.run('found', '--dry-run', '--now', '2026-12-10T20:07:00Z', '--feeds', fixtures, '--database', database)).toBe(0);
    expect(job.lines[0]).toMatch(/^found: 24 founders, from \d+ lines weighed, in the local file given by --database$/);
    expect(job.lines[1]).toMatch(/^ {2}1\. \S.* of \S.* \(\S+; \d+ stories\)$/);
    expect(job.lines).toHaveLength(26);
    expect(job.lines.at(-1)).toContain('dry run, nothing was founded');
    expect(await look(path, (system) => system.eventLog.getFounding())).toBeNull();
  }, SLOW);

  it('found --confirm writes Founding Hour, once', async () => {
    expect(await job.run('found', '--confirm', '--now', '2026-12-10T20:07:00Z', '--feeds', fixtures, '--database', database)).toBe(0);
    expect(job.lines.at(-1)).toBe('found: the village is founded. Founding Hour is 2026-12-10T20.');
    expect(await look(path, (system) => system.eventLog.getFounding())).toEqual({ hour: '2026-12-10T20', seed: 'founding-2026-12-10T20' });

    const again = await thrownBy(() => job.run('found', '--confirm', '--now', '2026-12-10T21:07:00Z', '--feeds', fixtures, '--database', database));
    expect(again).toBeInstanceOf(InvariantError);
    expect(await job.run('found', '--dry-run', '--now', '2026-12-10T21:07:00Z', '--feeds', fixtures, '--database', database)).toBe(0);
    expect(job.lines.at(-1)).toBe('found: dry run. The village was founded at 2026-12-10T20.');
  }, SLOW);

  it('a tick lives the missing hours, writes a `runs` row and a Markdown summary (S6.5)', async () => {
    expect(await tick('2026-12-10T20:07:00Z')).toBe(0);
    expect(job.lines.at(-1)).toMatch(/^tick: live; 3 hour\(s\) simulated, \d+ events written; exit 0$/);

    const [row] = await look(path, (system) => system.eventLog.recentRuns(1));
    expect(row).toMatchObject({ id: `tick-2026-12-10T20-${String(Date.parse('2026-12-10T20:07:00Z'))}-at-${String(job.world.startedAt.getTime())}`, hoursSimulated: 3, exitCode: 0, holds: 0, degradations: [], feedItems: { openrouter: 35, hackernews: 0 } });
    expect(row?.eventsWritten).toBeGreaterThan(50);

    const summary = readFileSync(job.summaryPath, 'utf8');
    expect(summary).toContain('## Modelora tick: exit 0');
    expect(summary).toContain(`| Run | ${row?.id ?? ''} |`);
    expect(summary).toContain('| Hours simulated | 3 (2026-12-10T20 to 2026-12-10T22) |');
    expect(summary).toContain('| Needs the owner | nothing |');
  }, SLOW);

  it('the same hour ticked again changes nothing, and both runs are recorded (S8.6)', async () => {
    // Each run its own process: started at its own time. (Earlier tests ran this hour too, from the fixed start.)
    job.world.startedAt = new Date(job.world.startedAt.getTime() + 60_000);
    expect(await tick('2026-12-10T20:07:00Z')).toBe(0);
    const events = async (): Promise<number> => look(path, async (system) => (await system.eventLog.readAfter(0, 100_000)).length);
    const once = await events();
    // A later process, asked for the same hour: it has nothing to live, and records its run beside the first.
    job.world.startedAt = new Date(job.world.startedAt.getTime() + 60_000);
    expect(await tick('2026-12-10T20:07:00Z')).toBe(0);
    expect(await events()).toBe(once);
    const runs = await look(path, (system) => system.eventLog.recentRuns(2));
    expect(runs.map((run) => run.hoursSimulated)).toEqual([0, 0]);
    expect(new Set(runs.map((run) => run.id)).size).toBe(2);
  }, SLOW);

  it('tick --paused simulates nothing and publishes the status `paused` (S6.10)', async () => {
    const before = await eventRows();
    expect(await tick('2026-12-10T20:37:00Z', '--paused')).toBe(0);
    expect(job.lines.at(-1)).toBe('tick: paused; 0 hour(s) simulated, 0 events written; exit 0');
    expect(await eventRows()).toBe(before);
    expect(await look(path, (system) => system.published.getManifest())).toMatchObject({ status: 'paused', latestHour: '2026-12-10T22' });
    expect(readFileSync(job.summaryPath, 'utf8')).toContain('## Modelora paused tick: exit 0');
    const [row] = await look(path, (system) => system.eventLog.recentRuns(1));
    expect(row).toMatchObject({ hoursSimulated: 0, eventsWritten: 0, exitCode: 0 });
  }, SLOW);

  it('pause holds the village still until resume', async () => {
    expect(await job.run('pause', '--database', database)).toBe(0);
    const before = await eventRows();
    expect(await tick('2026-12-10T21:07:00Z')).toBe(0);
    expect(job.lines.at(-1)).toContain('tick: paused; 0 hour(s) simulated');
    expect(await eventRows()).toBe(before);

    expect(await job.run('resume', '--database', database)).toBe(0);
    expect(job.lines).toEqual(['resume: the village is no longer paused']);
    expect(await tick('2026-12-10T21:17:00Z')).toBe(0);
    expect(job.lines.at(-1)).toMatch(/^tick: live; 1 hour\(s\) simulated/);
    expect(await look(path, (system) => system.published.getManifest())).toMatchObject({ status: 'live', latestHour: '2026-12-10T23' });
  }, SLOW);

  it('a hold that waits makes the tick exit 2, and release-hold lets the next one exit 0', async () => {
    expect(await tick('2026-12-10T22:07:00Z')).toBe(2);
    expect(job.lines.at(-2)).toBe('tick: needs the owner: 1 hold waiting for the owner');
    expect(job.lines.at(-1)).toMatch(/^tick: live; 1 hour\(s\) simulated, \d+ events written; exit 2$/);
    expect(readFileSync(job.summaryPath, 'utf8')).toContain('## Modelora tick: exit 2');

    const [hold] = await look(path, (system) => system.registry.listHolds('open'));
    expect(hold).toBeDefined();
    expect(await job.run('release-hold', hold?.id ?? '', '--now', '2026-12-10T22:30:00Z', '--database', database)).toBe(0);
    expect(job.lines[0]).toMatch(/^release-hold: released [0-9a-f]+ \(/);
    expect(await look(path, (system) => system.registry.listHolds('open'))).toEqual([]);
    expect(await tick('2026-12-10T23:07:00Z')).toBe(0);
  }, SLOW);

  it('redact hides a scene and republishes its hour with a new rev', async () => {
    const scenes = await look(path, (system) => system.eventLog.readByType('scene.narrated', '2026-12-10T20', '2026-12-11T01'));
    const [scene] = scenes;
    expect(scene).toBeDefined();
    expect(await job.run('redact', scene?.id ?? '', '--reason', 'a test of taking things down', '--now', '2026-12-10T23:30:00Z', '--database', database)).toBe(0);
    expect(job.lines).toEqual([`redact: hidden; hour ${scene?.hourId ?? ''} is republished as rev 2`]);
    const redactions = await look(path, (system) => system.eventLog.readByType('moderation.redacted', '2026-12-10T20', '2026-12-11T01'));
    expect(redactions.map((event) => event.payload.targetEventId)).toEqual([scene?.id]);

    const missing = await thrownBy(() => job.run('redact', 'no-such-event', '--reason', 'x', '--database', database));
    expect(missing).toBeInstanceOf(InvariantError);
  }, SLOW);

  it('replay --verify rebuilds the state from the log and finds every checkpoint to match', async () => {
    expect(await job.run('replay', '--verify', '--database', database)).toBe(0);
    expect(job.lines[0]).toMatch(/^replay: \d+ events replayed, 2 checkpoints compared, state [0-9a-f]{12}$/);
    expect(job.lines.at(-1)).toBe('replay: every checkpoint matches');
  }, SLOW);

  it('daily checks the checkpoint of the day, exports the log and reports the budget', async () => {
    const backups = join(folder, 'backups');
    expect(await job.run('daily', '--now', '2026-12-11T03:23:00Z', '--backups', backups, '--database', database)).toBe(0);
    expect(job.lines[0]).toBe('daily: 2026-12-10');
    expect(job.lines[1]).toMatch(/^checkpoint: taken at 2026-12-10T23, state [0-9a-f]{12}$/);
    expect(job.lines[2]).toBe('backup: 1 day files, 2 written now');
    expect(existsSync(join(backups, 'genesis.json.gz'))).toBe(true);
    expect(existsSync(join(backups, 'days', '2026-12-10.jsonl.gz'))).toBe(true);
    const summary = readFileSync(job.summaryPath, 'utf8');
    expect(summary).toContain('## Modelora daily: exit 0');
    expect(summary).toContain('| Backup | 1 day files; written now: genesis.json.gz, days/2026-12-10.jsonl.gz |');
    expect(summary).toContain('### Model budget on 2026-12-10');

    // A second run finds everything up to date and writes nothing.
    expect(await job.run('daily', '--now', '2026-12-11T03:23:00Z', '--backups', backups, '--database', database)).toBe(0);
    expect(job.lines[2]).toBe('backup: 1 day files, 0 written now');
  }, SLOW);

  it('the backup, restored into an empty database, replays to the checkpoint of the day (S10.1)', async () => {
    const restoredPath = join(folder, 'restored.db');
    expect(await job.run('migrate', '--database', `file:${restoredPath}`)).toBe(0);
    const report = await look(restoredPath, (system) => restoreBackups(system.eventLog, join(folder, 'backups')));
    expect(report).toMatchObject({ founding: { hour: '2026-12-10T20', seed: 'founding-2026-12-10T20' }, days: 1, ticks: 4, checkpoints: 1 });

    expect(await job.run('replay', '--verify', '--database', `file:${restoredPath}`)).toBe(0);
    expect(job.lines.at(-1)).toBe('replay: every checkpoint matches');
    const original = await look(path, (system) => system.eventLog.listCheckpoints());
    const restored = await look(restoredPath, (system) => system.eventLog.listCheckpoints());
    expect(restored).toEqual(original.filter((checkpoint) => checkpoint.hourId <= '2026-12-10T23'));
    expect(restored).toHaveLength(2);

    // A backup goes into an empty database only.
    const again = await thrownBy(() => look(restoredPath, (system) => restoreBackups(system.eventLog, join(folder, 'backups'))));
    expect(again).toBeInstanceOf(InvariantError);
  }, SLOW);

  it('daily exits 2 when the village did not live the last hour of the day', async () => {
    expect(await job.run('daily', '--now', '2026-12-12T03:23:00Z', '--database', database)).toBe(2);
    expect(job.lines[1]).toBe('checkpoint: missing: the village did not live 2026-12-11T23');
    expect(readFileSync(job.summaryPath, 'utf8')).toContain('| Backup | not asked for (no --backups folder) |');
  }, SLOW);

  it('doctor passes on this database, and says only names', async () => {
    // Put together here so that no line of this file looks like a key to the secret scan (S2.19).
    const planted = { LLM_API_KEY: ['planted', 'model', 'value'].join('-'), HEALTHCHECK_URL: 'https://planted-healthcheck.example/ping-7d1e' };
    const doctor = jobIn(folder, { environment: planted });
    expect(await doctor.run('doctor', '--database', database)).toBe(0);
    expect(doctor.lines).toEqual([
      'PASS  environment: LLM_API_KEY',
      'PASS  environment: TURSO_DATABASE_URL and TURSO_AUTH_TOKEN',
      'PASS  configuration: config/',
      'PASS  rules data: rules/',
      'PASS  database: the local file given by --database can be reached',
      'PASS  database: schema version',
      'doctor: everything passes',
    ]);
  }, SLOW);
});

describe('when something is wrong inside (12.1)', () => {
  it('a corrupted rules file stops the tick with the file and key, and the failed run is recorded', async () => {
    const folder = folders.create('job-broken-');
    const root = join(folder, 'root');
    for (const part of ['config', 'rules', 'migrations']) cpSync(repoPath(part), join(root, part), { recursive: true });
    const database = `file:${join(folder, 'village.db')}`;
    const job = jobIn(folder, { root });
    expect(await job.run('migrate', '--database', database)).toBe(0);

    const behavior = JSON.parse(readFileSync(join(root, 'rules', 'behavior.json'), 'utf8')) as { choice: Record<string, unknown> };
    behavior.choice.maxActionsPerHour = 'many';
    writeFileSync(join(root, 'rules', 'behavior.json'), JSON.stringify(behavior));

    const error = await thrownBy(() => job.run('tick', '--now', '2026-12-10T20:07:00Z', '--feeds', `fixture:${writeScenarioFolder(join(folder, 'scenario'))}`, '--model', 'fake', '--database', database));
    expect(error).toBeInstanceOf(ConfigError);
    expect(error).toMatchObject({ file: 'rules/behavior.json', key: 'choice.maxActionsPerHour' });
    const [row] = await look(join(folder, 'village.db'), (system) => system.eventLog.recentRuns(1));
    expect(row).toMatchObject({ exitCode: 1, hoursSimulated: 0, eventsWritten: 0 });
  }, SLOW);

  it('doctor fails by name, never showing a value or the text of an error', async () => {
    const folder = folders.create('job-doctor-');
    const root = join(folder, 'root');
    for (const part of ['config', 'rules', 'migrations']) cpSync(repoPath(part), join(root, part), { recursive: true });
    writeFileSync(join(root, 'config', 'budgets.json'), '{ "requestsPerModelPerDay": "planted-config-value-91c3" }');
    const planted = { TURSO_DATABASE_URL: `file:${join(folder, 'planted-database-name-5b2e.db')}`, TURSO_READONLY_TOKEN: 'planted-readonly-token-c0ffee' };
    const doctor = jobIn(folder, { root, environment: planted });

    expect(await doctor.run('doctor')).toBe(1);
    expect(doctor.lines).toEqual([
      'FAIL  environment: LLM_API_KEY (environment: LLM_API_KEY)',
      'PASS  environment: TURSO_DATABASE_URL and TURSO_AUTH_TOKEN',
      expect.stringMatching(/^FAIL {2}configuration: config\/ \(config\/budgets\.json: \S+\)$/),
      'PASS  rules data: rules/',
      'PASS  database: the database of TURSO_DATABASE_URL can be reached',
      'FAIL  database: schema version (database: schema version)',
      'doctor: 3 checks failed',
    ]);
    expect(doctor.lines.join('\n')).not.toMatch(/planted/);
  }, SLOW);

  it('demo-seed refuses anything but a local file', async () => {
    const job = jobIn(folders.create('job-demo-'));
    const error = await thrownBy(() => runCommand({ name: 'demo-seed', now: null, database: { kind: 'environment' } }, job.world));
    expect(error).toMatchObject({ file: 'command line', key: '--database' });
  });
});
