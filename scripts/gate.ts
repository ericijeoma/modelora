// `pnpm gate:N` runs every check for stages 0 to N and exits non-zero on any failure (MODELORA.md 11.7).
//
// Usage: node scripts/gate.ts <stage>
//
// Each check names the checklist items of MODELORA.md Section 16 it proves. A check is either a
// command that must exit 0, or a small function that returns a problem or null. Nothing here
// decides that a failing check is acceptable.
//
// Owner-machine checks: three Stage 0 items look at files that are deliberately not in git
// (`.env`, and `MODELORA.md` while the owner keeps it ignored; docs/DECISIONS.md P-001). On a
// machine without `.env` (a fresh clone, CI) they are reported as "not applicable" rather than
// run. On the owner's machine they always run.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { stripVTControlCharacters } from 'node:util';

import { compareText } from '@modelora/utilities';

const ROOT = resolve(import.meta.dirname, '..');
const OWNER_MACHINE = existsSync(resolve(ROOT, '.env'));

type Outcome = { ok: true; detail: string } | { ok: false; detail: string };

interface Check {
  /** The checklist items this check proves. */
  items: string[];
  title: string;
  /** True when the check needs files that are not in git. */
  ownerMachine?: boolean;
  run: () => Outcome;
}

const pass = (detail: string): Outcome => ({ ok: true, detail });
const fail = (detail: string): Outcome => ({ ok: false, detail });

/** The last lines of a command's output, enough to see why it failed. */
function tail(text: string, lines = 40): string {
  return text.trimEnd().split('\n').slice(-lines).join('\n');
}

/** Runs a fixed command line in the repository root. The command must exit 0. */
/**
 * What the checks run with: this process's environment without `GITHUB_STEP_SUMMARY`. On GitHub
 * Vitest adds a report to the step's summary page at every run, and the gate runs it dozens of
 * times (mutation testing far more): the first CI run reached 2,213 KiB, and GitHub refuses a
 * summary past 1 MiB. The gate's own output is the record; nothing a check runs writes there.
 */
const CHILD_ENVIRONMENT: NodeJS.ProcessEnv = Object.fromEntries(Object.entries(process.env).filter(([name]) => name !== 'GITHUB_STEP_SUMMARY'));

function command(line: string, expect?: (stdout: string) => string | null): () => Outcome {
  return () => {
    // `line` is always a literal from this file, so running it through the shell is safe, and it
    // is the only way to start `pnpm` (a .cmd file on Windows) the same way on every platform.
    const result = spawnSync(line, { cwd: ROOT, shell: true, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env: CHILD_ENVIRONMENT });
    // On GitHub the tools colour their output, and colour codes sit inside the words a check looks
    // for ("Tests 1 passed"); they are taken out before anything is read.
    const stdout = stripVTControlCharacters(result.stdout);
    const output = `${stdout}${stripVTControlCharacters(result.stderr)}`;
    if (result.error !== undefined) return fail(`\`${line}\` could not start: ${result.error.message}`);
    if (result.status !== 0) return fail(`\`${line}\` exited ${String(result.status)}\n${tail(output)}`);
    const problem = expect?.(stdout) ?? null;
    return problem === null ? pass(`\`${line}\` exited 0`) : fail(`\`${line}\`: ${problem}\n${tail(output)}`);
  };
}

/** Runs a fixed command line that must exit 0 within a number of seconds, measured here. */
function timedCommand(line: string, withinSeconds: number): () => Outcome {
  return () => {
    const startedAt = performance.now();
    const outcome = command(line)();
    const seconds = (performance.now() - startedAt) / 1000;
    if (!outcome.ok) return outcome;
    return seconds < withinSeconds ? pass(`${outcome.detail} in ${seconds.toFixed(1)} s`) : fail(`\`${line}\` took ${seconds.toFixed(1)} s, and must take under ${String(withinSeconds)} s`);
  };
}

function filesExist(...paths: string[]): () => Outcome {
  return () => {
    const missing = paths.filter((path) => !existsSync(resolve(ROOT, path)));
    return missing.length === 0 ? pass(`${paths.join(', ')} exist`) : fail(`missing: ${missing.join(', ')}`);
  };
}

function read(path: string): string {
  return readFileSync(resolve(ROOT, path), 'utf8');
}

/** The live site of HG-4 (docs/PROGRESS.md), checked from outside by stages 9 and 11. */
const SITE = 'https://modelora-umber.vercel.app';

/**
 * The item is ticked in docs/PROGRESS.md, where its evidence is written: what a person did or saw
 * (a reply, an email, a run on GitHub) cannot be re-run by a script.
 */
function recorded(item: string): () => Outcome {
  return () => (read('docs/PROGRESS.md').includes(`- [x] **${item}**`) ? pass(`${item} is ticked in docs/PROGRESS.md with its evidence`) : fail(`${item} is not ticked in docs/PROGRESS.md`));
}

/** A human gate is recorded as done in docs/PROGRESS.md. */
function humanGateDone(gate: string): () => Outcome {
  return () => (read('docs/PROGRESS.md').includes(`**${gate} done**`) ? pass(`"${gate} done" is in docs/PROGRESS.md`) : fail(`"${gate} done" is not in docs/PROGRESS.md`));
}

/** The text of one `## N. Title` section of MODELORA.md. */
function specSection(spec: string, number: number): string {
  const start = spec.search(new RegExp(String.raw`^## ${String(number)}\. `, 'm'));
  if (start < 0) return '';
  const rest = spec.slice(start + 1);
  const end = rest.search(/^## /m);
  return end < 0 ? rest : rest.slice(0, end);
}

const VERSIONED_TOOLS = [
  'typescript',
  'pnpm',
  'dependency-cruiser',
  'eslint',
  'typescript-eslint',
  'knip',
  'zod',
  'vitest',
  'fast-check',
  '@stryker-mutator/core',
  '@playwright/test',
  'pino',
  'gitleaks',
];

/** MODELORA.md 9.3. */
const TABLES_OF_SECTION_9_3 = [
  'events',
  'ticks',
  'checkpoints',
  'feed_items',
  'registry_entities',
  'registry_aliases',
  'registry_observations',
  'registry_holds',
  'llm_usage',
  'runs',
  'kv',
  'published_manifest',
  'published_hours',
  'published_states',
  'published_days',
  'published_citizens',
  'published_recap',
  'published_health',
];

const STAGES: Check[][] = [
  // ---- Stage 0: site survey ---------------------------------------------------------------
  [
    {
      items: ['S0.1'],
      title: 'HG-0 is recorded as done',
      run: () => (read('docs/PROGRESS.md').includes('HG-0 done') ? pass('"HG-0 done" is in docs/PROGRESS.md') : fail('"HG-0 done" is not in docs/PROGRESS.md')),
    },
    {
      items: ['S0.2'],
      title: 'the folder is a git repository',
      run: command('git rev-parse --is-inside-work-tree', (out) => (out.trim() === 'true' ? null : `printed "${out.trim()}", not "true"`)),
    },
    {
      items: ['S0.3'],
      title: 'Node.js is an LTS line, version 22 or higher',
      run: () => {
        const major = Number(process.versions.node.split('.')[0]);
        const lts = process.release.lts;
        if (major < 22) return fail(`Node.js ${process.versions.node} is older than 22`);
        if (lts === undefined) return fail(`Node.js ${process.versions.node} is not an LTS line`);
        return pass(`Node.js ${process.versions.node} (LTS "${lts}"); Active status is recorded in docs/VERSIONS.md`);
      },
    },
    { items: ['S0.4'], title: 'pnpm is available', run: command('pnpm -v') },
    {
      items: ['S0.5'],
      title: '.env exists and is ignored by git',
      ownerMachine: true,
      run: command('git check-ignore .env', (out) => (out.trim() === '.env' ? null : `printed "${out.trim()}", not ".env"`)),
    },
    {
      items: ['S0.6'],
      title: 'LLM_API_KEY is set',
      ownerMachine: true,
      run: command('node scripts/env-status.mjs LLM_API_KEY', (out) => (out.trim() === 'LLM_API_KEY: set' ? null : 'did not print exactly "LLM_API_KEY: set"')),
    },
    { items: ['S0.7'], title: 'MODELORA.md is at the repository root', ownerMachine: true, run: filesExist('MODELORA.md') },
    {
      items: ['S0.8'],
      title: 'the three record files exist',
      run: filesExist('docs/PROGRESS.md', 'docs/DECISIONS.md', 'docs/VERSIONS.md'),
    },
    {
      items: ['S0.9'],
      title: 'docs/VERSIONS.md lists every named tool',
      run: () => {
        const versions = read('docs/VERSIONS.md').toLowerCase();
        const missing = VERSIONED_TOOLS.filter((tool) => !versions.includes(tool));
        return missing.length === 0 ? pass(`${String(VERSIONED_TOOLS.length)} tools listed`) : fail(`not listed: ${missing.join(', ')}`);
      },
    },
    {
      items: ['S0.10'],
      title: 'every VERIFY of Sections 3 and 14 has a dated entry with a URL',
      run: () => {
        const decisions = read('docs/DECISIONS.md');
        const problems: string[] = [];
        for (const section of [3, 14]) {
          const entries = decisions.split(/^#### /m).filter((entry) => entry.startsWith(`V-${String(section)}.`));
          const incomplete = entries.filter((entry) => !entry.includes('https://') || !/\d{4}-\d{2}-\d{2}/.test(entry));
          if (entries.length === 0) problems.push(`no V-${String(section)} entries`);
          if (incomplete.length > 0) problems.push(`${String(incomplete.length)} V-${String(section)} entries lack a URL or a date`);
          if (existsSync(resolve(ROOT, 'MODELORA.md'))) {
            const marks = specSection(read('MODELORA.md'), section).split('**VERIFY').length - 1;
            if (entries.length !== marks) problems.push(`Section ${String(section)} has ${String(marks)} VERIFY marks but ${String(entries.length)} entries`);
          }
        }
        return problems.length === 0 ? pass('one entry per VERIFY mark, each with a URL and a date') : fail(problems.join('; '));
      },
    },
  ],
  // ---- Stage 1: blueprint -----------------------------------------------------------------
  [
    {
      items: ['S1.1'],
      title: 'the workspace installs and has nine @modelora packages',
      run: command('pnpm install --frozen-lockfile'),
    },
    {
      items: ['S1.1'],
      title: 'nine @modelora/* packages are listed',
      run: command('pnpm -r list --depth -1', (out) => {
        const names = new Set(out.match(/@modelora\/[a-z-]+/g) ?? []);
        return names.size === 9 ? null : `found ${String(names.size)} packages: ${[...names].join(', ')}`;
      }),
    },
    { items: ['S1.2', 'S1.10'], title: 'the whole workspace type-checks in strict mode', run: command('pnpm typecheck') },
    { items: ['S1.3'], title: 'config/ validates', run: command('pnpm config:validate') },
    { items: ['S1.4'], title: 'rules/ validates', run: command('pnpm rules:validate') },
    { items: ['S1.16'], title: 'the architecture rules hold', run: command('pnpm arch') },
    {
      items: ['S1.2', 'S1.3', 'S1.5', 'S1.6', 'S1.7', 'S1.8', 'S1.9', 'S1.11', 'S1.12', 'S1.13', 'S1.14', 'S1.15', 'S1.16', 'S1.17'],
      title: 'the tests pass',
      run: command('pnpm test'),
    },
  ],
  // ---- Stage 2: foundation ----------------------------------------------------------------
  [
    { items: ['S2.1'], title: 'lint passes', run: command('pnpm lint') },
    { items: ['S2.2'], title: 'the lint rules bite', run: command('pnpm lint:selftest') },
    { items: ['S2.3'], title: 'the architecture rules bite', run: command('pnpm arch:selftest') },
    { items: ['S2.5'], title: 'a failing property prints its seed and counterexample', run: command('pnpm test:selftest') },
    {
      items: ['S2.4', 'S2.7', 'S2.8', 'S2.9', 'S2.10', 'S2.11', 'S2.12', 'S2.13', 'S2.14', 'S2.15', 'S2.16', 'S2.18', 'S2.21'],
      title: 'the tests pass with coverage above the thresholds',
      run: command('pnpm test:coverage'),
    },
    { items: ['S2.6'], title: 'mutation score of utilities is 80 or more', run: command('pnpm mutate --scope utilities') },
    {
      items: ['S2.17'],
      title: 'migrating a fresh local file creates exactly the tables of Section 9.3',
      run: () => {
        const folder = mkdtempSync(join(tmpdir(), 'modelora-gate-'));
        try {
          const outcome = command(`node scripts/db-migrate.ts "${join(folder, 'fresh.db')}"`, (out) => {
            const listed = /^tables \(\d+\): (.*)$/m.exec(out)?.[1]?.split(', ') ?? [];
            const expected = [...TABLES_OF_SECTION_9_3, 'schema_migrations'].sort(compareText);
            return JSON.stringify(listed) === JSON.stringify(expected) ? null : `tables were: ${listed.join(', ')}`;
          })();
          return outcome;
        } finally {
          rmSync(folder, { recursive: true, force: true });
        }
      },
    },
    { items: ['S2.19'], title: 'the secret scan passes, and fails on a planted fake key', run: command('pnpm secrets:selftest') },
    { items: ['S2.20'], title: 'knip reports nothing unused', run: command('pnpm knip') },
    { items: ['S2.21'], title: 'the CI workflow exists', run: filesExist('.github/workflows/ci.yml') },
  ],
  // ---- Stage 3: resource access -----------------------------------------------------------
  [
    {
      items: ['S3.1', 'S3.2', 'S3.3', 'S3.4', 'S3.5', 'S3.6', 'S3.7', 'S3.8'],
      title: 'the contract suites and the access tests pass on the fakes and on a local file',
      run: command('pnpm exec vitest run packages/resource-access'),
    },
    {
      items: ['S3.9', 'S3.10', 'S3.14'],
      title: 'fakes are exported and used, the suite has no network, and budgets are within the reported limits',
      run: command('pnpm exec vitest run tests/access'),
    },
    { items: ['S3.10'], title: 'the whole default suite passes under the network guard', run: command('pnpm test') },
    {
      items: ['S3.11'],
      title: 'the three Turso variables are set',
      ownerMachine: true,
      run: command('pnpm env:check', (out) => {
        const unset = ['TURSO_DATABASE_URL', 'TURSO_AUTH_TOKEN', 'TURSO_READONLY_TOKEN'].filter((name) => !out.includes(`${name}: set`));
        return unset.length === 0 ? null : `not set: ${unset.join(', ')}`;
      }),
    },
    { items: ['S3.12'], title: 'the database contract suites pass against Turso and leave nothing behind', ownerMachine: true, run: command('pnpm test:live:db') },
    { items: ['S3.13'], title: 'each enabled feed answers with the expected shape', ownerMachine: true, run: command('pnpm test:live:feeds') },
    { items: ['S3.15'], title: 'both models answer a schema-constrained request in exactly 2 requests', ownerMachine: true, run: command('pnpm test:live:model') },
  ],
  // ---- Stage 4: engines -------------------------------------------------------------------
  [
    {
      items: ['S4.1', 'S4.2', 'S4.3', 'S4.4', 'S4.5', 'S4.6', 'S4.7', 'S4.8', 'S4.9', 'S4.10', 'S4.11', 'S4.12', 'S4.13', 'S4.14', 'S4.15', 'S4.16', 'S4.17', 'S4.19'],
      title: 'the Simulating engine: unit tests, and the properties its items name (P2, P6, P12)',
      run: command('pnpm exec vitest run packages/engines/src/simulating'),
    },
    { items: ['S4.18'], title: 'properties P1, P3, P4, P5, P10, P11 of the Simulating engine', run: command('pnpm test:property --scope simulating') },
    {
      items: ['S4.20'],
      title: 'simulateHour with 100 citizens averages under 250 ms',
      run: command('pnpm bench:simulate', (out) => (out.includes('100 citizens in town') ? null : 'the benchmark did not simulate 100 citizens')),
    },
    { items: ['S4.21'], title: 'mutation score of the Simulating engine is 80 or more', run: command('pnpm mutate --scope simulating') },
    {
      items: ['S4.22', 'S4.23', 'S4.24', 'S4.25', 'S4.26', 'S4.27', 'S4.28', 'S4.29', 'S4.30'],
      title: 'the Interpreting engine: identity, catalog diff, quarantine, text path, injection, loudness, rumors (P9, P14, P15, P18)',
      run: command('pnpm exec vitest run packages/engines/src/interpreting'),
    },
    {
      items: ['S4.31', 'S4.32', 'S4.33', 'S4.34'],
      title: 'the Narrating engine: prompt, output filter, template fallback, episode closing (P13)',
      run: command('pnpm exec vitest run packages/engines/src/narrating'),
    },
    { items: ['S4.35'], title: 'mutation score of interpreting and narrating is 70 or more', run: command('pnpm mutate --scope interpreting,narrating') },
  ],
  // ---- Stage 5: managers and the job ------------------------------------------------------
  [
    {
      items: ['S5.1', 'S5.3', 'S5.4', 'S5.5', 'S5.6', 'S5.7'],
      title: 'the managers with fakes: reflect the world, lead and catch-up, broadcast, founding once, redaction, replay',
      run: command('pnpm exec vitest run packages/managers/src/news packages/managers/src/town packages/managers/src/broadcast'),
    },
    { items: ['S5.2'], title: 'properties P7 and P8 of the Town manager', run: command('pnpm test:property --scope managers') },
    { items: ['S5.8'], title: 'degradation accounting and one test per alert condition', run: command('pnpm exec vitest run apps/job/src/alerts.test.ts apps/job/src/run.test.ts') },
    { items: ['S5.9'], title: 'the thirty-day scenario holds every assertion of 11.4', run: command('pnpm job scenario thirty-days') },
    {
      items: ['S5.10'],
      title: 'the same thirty days with the model rate-limited throughout: every scene from a template',
      run: command('pnpm exec vitest run apps/job/src/scenario -t "rate-limited throughout"', (out) => (/Tests\s+1 passed/.test(out) ? null : 'the rate-limited scenario did not run')),
    },
    { items: ['S5.11'], title: 'a year of soak holds every band of 11.5 in under 300 seconds', run: timedCommand('pnpm job soak --days 365 --seed 1', 300) },
    { items: ['S5.12'], title: 'mutation score of the managers is 70 or more', run: command('pnpm mutate --scope managers') },
  ],
  // ---- Stage 6: the job and the workflows ---------------------------------------------------
  [
    { items: ['S6.1'], title: 'only the composition root of the job constructs real resource access', run: command('pnpm arch') },
    {
      items: ['S6.2', 'S6.3', 'S6.4'],
      title: 'the job as a process: the help snapshot, doctor with planted secrets, every exit code of 12.3',
      run: command('pnpm exec vitest run apps/job/src/cli.test.ts apps/job/src/process.test.ts'),
    },
    {
      items: ['S6.5', 'S6.10'],
      title: 'each run writes a runs row and a Markdown summary; tick --paused writes no event and publishes paused',
      run: command('pnpm exec vitest run apps/job/src/commands.test.ts apps/job/src/summary.test.ts apps/job/src/backup.test.ts'),
    },
    { items: ['S6.6'], title: 'demo-seed builds a local village with at least 72 published hours', run: command('pnpm job:demo-check') },
    { items: ['S6.7'], title: 'twenty-four consecutive local ticks on fixtures with the fake model', run: command('pnpm job:ticks') },
    { items: ['S6.8'], title: 'one live local run exits 0 or 2, publishes an hour and stays within budget', ownerMachine: true, run: command('pnpm job:live') },
    {
      items: ['S6.9'],
      title: 'the four workflows: the linter passes, actions are pinned, permissions are declared',
      run: command('pnpm lint:workflows && pnpm exec vitest run tests/foundation/workflows.test.ts'),
    },
  ],
  // ---- Stage 7: the viewer ----------------------------------------------------------------
  [
    { items: ['S7.1'], title: 'the viewer and its API import only the published contracts (and utilities for the API)', run: command('pnpm arch') },
    {
      items: ['S7.2', 'S7.30'],
      title: 'colours are spelt out only in theme/tokens.ts; every downloaded asset is credited with its licence',
      run: command('pnpm exec vitest run tests/viewer/sources.test.ts tests/viewer/credits.test.ts apps/viewer/src/theme'),
    },
    {
      items: ['S7.4', 'S7.5'],
      title: 'the viewer API: seven endpoints with their cache headers, 400 and 404 replies, on a demo-seed database; only published tables',
      run: command('pnpm exec vitest run tests/viewer/api-demo.test.ts apps/viewer-api/src'),
    },
    { items: ['S7.6'], title: 'pnpm dev serves the viewer and the API together; the manifest it returns validates', run: command('pnpm dev:check') },
    {
      items: ['S7.7', 'S7.16', 'S7.17', 'S7.18'],
      title: 'the data client validates every response and finds the clock offset; date and time, badges, replay speeds and scrubber',
      run: command('pnpm exec vitest run apps/viewer/src/data apps/viewer/src/clock'),
    },
    {
      items: ['S7.8', 'S7.9', 'S7.10', 'S7.11', 'S7.14'],
      title: 'projection round trip for every tile; every art key yields a texture; depth order; characters; townsfolk from crowd counts',
      run: command('pnpm exec vitest run apps/viewer/src/iso apps/viewer/src/art apps/viewer/src/world'),
    },
    {
      items: ['S7.12', 'S7.13', 'S7.19', 'S7.20'],
      title: 'playback (property P16), speech bubbles that never overlap, the director camera, Follow and Free modes',
      run: command('pnpm exec vitest run apps/viewer/src/playback apps/viewer/src/camera'),
    },
    {
      items: ['S7.21', 'S7.22'],
      title: 'day and night overlay values; seasons, weather and town mood effects',
      run: command('pnpm exec vitest run apps/viewer/src/env'),
    },
    {
      items: ['S7.26', 'S7.28', 'S7.29'],
      title: 'the nine status tiles and when they turn red; every sound key resolves; volume sliders survive a storage that throws',
      run: command('pnpm exec vitest run apps/viewer/src/status apps/viewer/src/audio apps/viewer/src/storage'),
    },
    {
      items: ['S7.15', 'S7.23', 'S7.24', 'S7.25', 'S7.31'],
      title: 'the citizen card, the panels, the recap and the disclaimer, built from fixtures as text; the renderer; the page as a whole on the demo village',
      run: command('pnpm exec vitest run apps/viewer/src/ui apps/viewer/src/app apps/viewer/src/render tests/viewer/page'),
    },
    {
      items: ['S7.3', 'S7.10', 'S7.15', 'S7.20', 'S7.22', 'S7.23', 'S7.24', 'S7.25', 'S7.26', 'S7.27', 'S7.31', 'S7.32', 'S7.33', 'S7.34'],
      title: 'end-to-end in a browser: smoke, same-origin requests, panels, citizen card, recap, camera, sound on by default, rooms seen inside, the tips on looking around, status page, accessibility, first frame, the three snapshots',
      run: command('pnpm test:e2e'),
    },
    { items: ['S7.33'], title: 'the page loads at most 500 KB of compressed JavaScript at first', run: command('pnpm viewer:build && pnpm viewer:size') },
    { items: ['S7.33'], title: 'the update loop averages under 4 ms a frame with 100 citizens and 200 townsfolk', run: command('pnpm bench:viewer') },
    { items: ['S7.35'], title: 'mutation score of playback, camera and clock is 70 or more', run: command('pnpm mutate --scope viewer') },
    {
      items: ['S7.36'],
      title: 'HG-3 is recorded as done, and the About panel carries the approved disclaimer and contact address',
      run: () => {
        if (!read('docs/PROGRESS.md').includes('HG-3 done')) return fail('"HG-3 done" is not in docs/PROGRESS.md');
        return command('pnpm exec vitest run tests/viewer/page/approved.test.ts')();
      },
    },
  ],
  // ---- Stage 8: full local rehearsal ----------------------------------------------------------
  [
    {
      items: ['S8.1'],
      title: 'a clean clone of the last commit installs and passes gate:7',
      ownerMachine: true,
      run: command('pnpm rehearse clone'),
    },
    { items: ['S8.2'], title: 'the demo runs: demo-seed, pnpm dev, and the page checked in a browser', run: command('pnpm rehearse demo') },
    {
      items: ['S8.3'],
      title: 'six consecutive real hourly ticks ran with live feeds and the live model: exits 0 or 2, six hours published, within budget',
      ownerMachine: true,
      run: command('pnpm rehearse hours --check'),
    },
    {
      items: ['S8.4', 'S8.5', 'S8.6', 'S8.7', 'S8.8'],
      title: 'drills: a feed unreachable, a rules file corrupted, an hour ticked twice, a 60-hour jump, a first model that does not exist',
      ownerMachine: true,
      run: command('pnpm rehearse drills'),
    },
    { items: ['S8.9'], title: 'the documentation is complete: every document, every command, every row of Section 17', run: command('pnpm exec vitest run tests/docs/documents.test.ts') },
  ],
  // ---- Stage 9: deployment ----------------------------------------------------------------------
  // The live checks read only: the site from outside, and production with the read-only token.
  [
    {
      items: ['S9.1'],
      title: 'HG-4 is recorded, and the repository has its GitHub remote',
      run: () => {
        const done = humanGateDone('HG-4')();
        return done.ok ? command('git remote -v', (out) => (out.includes('github.com') ? null : 'no GitHub remote'))() : done;
      },
    },
    { items: ['S9.2'], title: 'CI passes on GitHub', run: recorded('S9.2') },
    {
      items: ['S9.3'],
      title: 'the production schema is the one this code needs',
      ownerMachine: true,
      run: command('pnpm job doctor', (out) => (out.includes('PASS  database: schema version') ? null : 'doctor did not pass the schema version')),
    },
    { items: ['S9.4'], title: 'HG-5 is recorded', run: humanGateDone('HG-5') },
    { items: ['S9.5'], title: 'the production village is founded', ownerMachine: true, run: command('node scripts/check-production.ts founded') },
    { items: ['S9.6'], title: 'a manually started tick succeeded', run: recorded('S9.6') },
    { items: ['S9.7'], title: 'the live site answers, validates and draws the village', ownerMachine: true, run: command(`pnpm check:live smoke ${SITE}`) },
    { items: ['S9.8'], title: 'every live endpoint carries the cache headers of 9.4', ownerMachine: true, run: command(`pnpm check:live headers ${SITE}`) },
    { items: ['S9.9'], title: 'the write token is not on Vercel', run: recorded('S9.9') },
    { items: ['S9.10'], title: 'three consecutive hourly runs succeeded unaided', run: recorded('S9.10') },
  ],
  // ---- Stage 10: autonomy drills -----------------------------------------------------------------
  // Each drill is recorded with its evidence; the destructive ones ran on staging, never production.
  [
    { items: ['S10.1'], title: 'backup and restore: the export of the day before replays with every checkpoint matching', run: recorded('S10.1') },
    { items: ['S10.2'], title: 'keep-alive: the daily workflow re-enabled the schedules', run: recorded('S10.2') },
    { items: ['S10.3'], title: 'pause: a paused run wrote nothing and the site said so; resume caught up', run: recorded('S10.3') },
    { items: ['S10.4'], title: 'redaction: a new rev, and the site shows the replacement', run: recorded('S10.4') },
    { items: ['S10.5'], title: 'narrator retirement, on staging', run: recorded('S10.5') },
    { items: ['S10.6'], title: 'quarantine, on staging: a hold shown, then released', run: recorded('S10.6') },
    { items: ['S10.7'], title: 'long sleep, on staging: world.time_skipped, then onward', run: recorded('S10.7') },
    {
      items: ['S10.8'],
      title: 'alerting: the failure email of the drill arrived (HG-6)',
      run: () => {
        const done = humanGateDone('HG-6')();
        return done.ok ? recorded('S10.8')() : done;
      },
    },
    { items: ['S10.9'], title: 'budget in production: a day of llm_usage within 8.5', run: recorded('S10.9') },
    { items: ['S10.10'], title: 'one nightly run is green', run: recorded('S10.10') },
  ],
  // ---- Stage 11: go-live and acceptance ----------------------------------------------------------
  [
    {
      items: ['S11.1'],
      title: 'seven days unattended: 168 hours published, no gap over 3 hours, no run that exited 1',
      ownerMachine: true,
      run: command('node scripts/check-production.ts uptime'),
    },
    {
      items: ['S11.2'],
      title: 'the production log replays with every checkpoint matching',
      ownerMachine: true,
      run: command('pnpm job replay --verify', (out) => (out.includes('replay: every checkpoint matches') ? null : 'replay did not report every checkpoint matching')),
    },
    { items: ['S11.3'], title: 'projected monthly row writes are under 80 percent of the free allowance', ownerMachine: true, run: command('node scripts/check-production.ts storage') },
    { items: ['S11.4'], title: 'the status page is healthy, or each red tile is explained', run: recorded('S11.4') },
    { items: ['S11.5'], title: 'HG-7: the handover is accepted', run: humanGateDone('HG-7') },
  ],
];

/** What a gate run was asked for: the stage, and `--only <item>` when one check is repeated. */
type GateRequest = { stage: number; only: string | null; chosen: (check: Check) => boolean };

/** Reads the command line; null when it asks for no stage that exists, or for an item no check carries. */
function parseRequest(argv: readonly string[]): GateRequest | null {
  const stage = Number(argv[0]);
  // `--only S5.10` runs just the checks that carry that item, to repeat one check after a fix. Such
  // a run is labelled as partial, and is never the passing of a gate.
  const onlyAt = argv.indexOf('--only');
  const only = onlyAt === -1 ? null : (argv[onlyAt + 1] ?? '');
  const chosen = (check: Check): boolean => only === null || check.items.includes(only);
  if (!Number.isInteger(stage) || stage < 0 || stage >= STAGES.length || only === '') return null;
  if (only !== null && !STAGES.slice(0, stage + 1).flat().some(chosen)) return null;
  return { stage, only, chosen };
}

/** Runs one check, or passes over it on a machine without `.env`, and prints its line. */
function runCheck(check: Check): 'passed' | 'failed' | 'not applicable' {
  const label = `${check.items.join(' ')}  ${check.title}`;
  if (check.ownerMachine === true && !OWNER_MACHINE) {
    process.stdout.write(`  n/a   ${label}\n        owner-machine check: there is no .env here (docs/DECISIONS.md P-001)\n`);
    return 'not applicable';
  }
  const started = Date.now();
  const outcome = check.run();
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  if (outcome.ok) {
    process.stdout.write(`  pass  ${label}  (${seconds}s)\n`);
    return 'passed';
  }
  process.stdout.write(`  FAIL  ${label}  (${seconds}s)\n${outcome.detail.replace(/^/gm, '        ')}\n`);
  return 'failed';
}

function main(argv: string[]): number {
  const request = parseRequest(argv);
  if (request === null) {
    process.stderr.write(`usage: gate.ts <stage 0 to ${String(STAGES.length - 1)}> [--only <an item of that stage or an earlier one, such as S5.10>]\n`);
    return 1;
  }
  const { stage, only, chosen } = request;
  let failed = 0;
  let skipped = 0;
  for (const [index, all] of STAGES.slice(0, stage + 1).entries()) {
    const checks = all.filter(chosen);
    if (checks.length === 0) continue;
    process.stdout.write(`\nStage ${String(index)}\n`);
    for (const check of checks) {
      const result = runCheck(check);
      if (result === 'failed') failed += 1;
      if (result === 'not applicable') skipped += 1;
    }
  }
  const total = STAGES.slice(0, stage + 1).reduce((sum, checks) => sum + checks.filter(chosen).length, 0);
  const name = only === null ? `gate:${String(stage)}` : `gate:${String(stage)} --only ${only} (one check, not the gate)`;
  process.stdout.write(`\n${name} ${failed === 0 ? 'PASSED' : 'FAILED'}: ${String(total - failed - skipped)} passed, ${String(failed)} failed, ${String(skipped)} not applicable\n`);
  return failed === 0 ? 0 : 1;
}

process.exit(main(process.argv.slice(2)));
