// Stage 6 checks that start the job as a process of its own:
//   S6.2  a snapshot of `pnpm job --help`
//   S6.3  `doctor` with planted secrets never shows a value
//   S6.4  the job exits with each code of MODELORA.md 12.3
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { TemporaryFolders, catalogGlitch, repoPath, writeScenarioFolder } from '@modelora/testkit';
import { afterAll, describe, expect, it } from 'vitest';

const SLOW = 240_000;
const folders = new TemporaryFolders();
afterAll(async () => {
  await folders.removeAll();
});

/** Names the job reads from its environment. The developer's own values must not reach a test. */
const OWN_NAMES = /^(LLM_|TURSO_|HEALTHCHECK_|GITHUB_|MODELORA_)/;

type Finished = { status: number | null; stdout: string; stderr: string; all: string };

/**
 * Starts `node apps/job/src/index.ts <words>`, as `pnpm job` does, in an empty folder, so that no
 * `.env` file is found and only the environment given here is seen.
 */
function job(folder: string, words: readonly string[], environment: Readonly<Record<string, string>> = {}): Finished {
  const inherited = Object.fromEntries(Object.entries(process.env).filter(([name]) => !OWN_NAMES.test(name)));
  const result = spawnSync(process.execPath, [repoPath('apps/job/src/index.ts'), ...words], {
    cwd: folder,
    env: { ...inherited, ...environment },
    encoding: 'utf8',
    timeout: SLOW,
  });
  if (result.error !== undefined) throw result.error;
  return { status: result.status, stdout: result.stdout, stderr: result.stderr, all: `${result.stdout}\n${result.stderr}` };
}

describe('pnpm job --help (S6.2)', () => {
  it('prints the commands of Section 14.1 and exits 0', async () => {
    const help = job(folders.create('job-help-'), ['--help']);
    expect(help.status).toBe(0);
    expect(help.stderr).toBe('');
    await expect(help.stdout).toMatchFileSnapshot('./help.snapshot.txt');
  }, SLOW);
});

describe('pnpm job --version (C-02)', () => {
  it('prints the commit a run would record and the schema version it needs, and exits 0', () => {
    const plain = job(folders.create('job-version-'), ['--version']);
    expect(plain.status).toBe(0);
    expect(plain.stdout.trim()).toBe('modelora job: commit not recorded (GITHUB_SHA is not set), schema version 2');
    const onGitHub = job(folders.create('job-version-'), ['--version'], { GITHUB_SHA: '5a7821d0123456789abcdef0123456789abcdef0' });
    expect(onGitHub.stdout.trim()).toBe('modelora job: commit 5a7821d0123456789abcdef0123456789abcdef0, schema version 2');
  }, SLOW);
});

describe('pnpm job doctor (S6.3)', () => {
  it('reports names and pass or fail, and never a value', () => {
    const folder = folders.create('job-doctor-');
    const planted = {
      LLM_API_KEY: 'gsk_plantedFakeKey0123456789abcdef',
      TURSO_DATABASE_URL: `file:${join(folder, 'planted-database-5b2e.db')}`,
      TURSO_AUTH_TOKEN: 'planted-write-token-77aa01',
      TURSO_READONLY_TOKEN: 'planted-read-token-88bb02',
      HEALTHCHECK_URL: 'https://planted-healthcheck.example/ping/99cc03',
    };
    const doctor = job(folder, ['doctor'], planted);
    // The planted database is an empty file: it can be reached, and its schema is behind.
    expect(doctor.status).toBe(1);
    expect(doctor.stdout.trimEnd().split(/\r?\n/)).toEqual([
      'PASS  environment: LLM_API_KEY',
      'PASS  environment: TURSO_DATABASE_URL and TURSO_AUTH_TOKEN',
      'PASS  configuration: config/',
      'PASS  rules data: rules/',
      'PASS  database: the database of TURSO_DATABASE_URL can be reached',
      'FAIL  database: schema version (database: schema version)',
      'doctor: 1 check failed',
    ]);
    for (const value of Object.values(planted)) expect(doctor.all).not.toContain(value);
    expect(doctor.all).not.toMatch(/planted/i);
  }, SLOW);
});

describe('the exit codes of Section 12.3 (S6.4)', () => {
  const folder = folders.create('job-exit-');
  const database = `file:${join(folder, 'village.db')}`;
  // Nothing happens in this script except a catalog glitch in its second hour.
  const fixtures = `fixture:${writeScenarioFolder(join(folder, 'scenario'), { 1: catalogGlitch() })}`;
  const summaryPath = join(folder, 'summary.md');
  const tick = (now: string, more: readonly string[] = []): Finished =>
    job(folder, ['tick', '--now', now, '--feeds', fixtures, '--model', 'fake', '--database', database, ...more], { GITHUB_STEP_SUMMARY: summaryPath });

  it('exits 1 on a configuration error, saying which key, and writes nothing', () => {
    const unmigrated = tick('2026-12-10T12:07:00Z');
    expect(unmigrated.status).toBe(1);
    expect(unmigrated.stderr).toContain('pnpm job tick: database: schema version: is 0 but this code needs 2: run `pnpm job migrate`');
    expect(readFileSync(summaryPath, 'utf8')).toContain('## Modelora tick: exit 1');

    const unknown = job(folder, ['launch']);
    expect(unknown.status).toBe(1);
    expect(unknown.stderr).toContain('pnpm job launch: command line: launch: is not a command');
    // The failure is also logged as one JSON line, with its context.
    const logged = unknown.stdout.split(/\r?\n/).filter((line) => line.startsWith('{')).map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatchObject({ level: 'fatal', event: 'job.failed', component: 'job', error: { name: 'ConfigError' } });
  }, SLOW);

  it('exits 0 when all ticks are written and nothing needs the owner', () => {
    expect(job(folder, ['migrate', '--database', database]).status).toBe(0);
    const founded = job(folder, ['found', '--confirm', '--now', '2026-12-10T12:07:00Z', '--feeds', fixtures, '--database', database]);
    expect(founded.status).toBe(0);
    expect(founded.stdout).toContain('found: the village is founded. Founding Hour is 2026-12-10T12.');

    const first = tick('2026-12-10T12:07:00Z');
    expect(first.status).toBe(0);
    expect(first.stdout).toMatch(/tick: live; 3 hour\(s\) simulated, \d+ events written; exit 0/);
    expect(readFileSync(summaryPath, 'utf8')).toContain('## Modelora tick: exit 0');
    expect(existsSync(join(folder, '.data'))).toBe(false);
  }, SLOW);

  it('exits 2 when the ticks are written but a hold waits for the owner', () => {
    const second = tick('2026-12-10T13:07:00Z');
    expect(second.status).toBe(2);
    expect(second.stdout).toContain('tick: needs the owner: 1 hold waiting for the owner');
    expect(second.stdout).toMatch(/tick: live; 1 hour\(s\) simulated, \d+ events written; exit 2/);
    expect(readFileSync(summaryPath, 'utf8')).toContain('## Modelora tick: exit 2');
  }, SLOW);

  it('pauses as tick.yml runs it, with no model key and no feed named, writing nothing (S10.3)', () => {
    // tick.yml gives `pnpm job tick --paused` the database and nothing else: the 21:07 UTC run of
    // 2026-12-13 failed here with "LLM_API_KEY: is not set" (exit 1) before it could pause.
    const paused = job(folder, ['tick', '--paused', '--now', '2026-12-10T14:07:00Z', '--database', database]);
    expect(paused.all).not.toContain('LLM_API_KEY');
    // The hold of the test before still waits: a paused village says so too, with exit 2.
    expect(paused.status, paused.all).toBe(2);
    expect(paused.stdout).toContain('tick: paused; 0 hour(s) simulated, 0 events written; exit 2');
  }, SLOW);
});
