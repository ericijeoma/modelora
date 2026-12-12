// `pnpm mutate --scope <name>[,<name>]`: mutation testing with the minimum scores of MODELORA.md 11.6.
// The run fails when the mutation score of any requested scope is below its minimum.
//
// `--full` ignores the incremental cache (the nightly run). Without it, only mutants in changed
// code are re-tested (CI).
//
// `--only <file>` mutates one file of the scope and keeps the results of the others. It is for
// working through a large scope piece by piece; it does not judge the score. The check is the run
// without it.
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');

/** `tests` names the test configuration of a scope that does not run the whole suite per mutant (docs/DECISIONS.md D-047). */
type Scope = { mutate: string[]; minimumScore: number; tests?: string };

/** The engines' own unit tests: no property tests and no tests of the layers above (see the file). */
const ENGINE_UNIT_TESTS = 'vitest.mutation.config.ts';

const NOT_TESTS = ['!**/*.test.ts', '!**/fixtures/**'];

/** Which mutants a run tests: only those in changed code (the incremental cache), or all of them (`--full`). */
type Retest = 'changed' | 'all';

/** Section 11.6. */
const SCOPES: Record<string, Scope> = {
  simulating: { mutate: ['packages/engines/src/simulating/**/*.ts'], minimumScore: 80, tests: ENGINE_UNIT_TESTS },
  utilities: { mutate: ['packages/utilities/src/**/*.ts'], minimumScore: 80, tests: 'vitest.utilities.config.ts' },
  contracts: { mutate: ['packages/contracts/src/**/*.ts'], minimumScore: 80, tests: 'vitest.contracts.config.ts' },
  interpreting: { mutate: ['packages/engines/src/interpreting/**/*.ts'], minimumScore: 70, tests: ENGINE_UNIT_TESTS },
  narrating: { mutate: ['packages/engines/src/narrating/**/*.ts'], minimumScore: 70, tests: ENGINE_UNIT_TESTS },
  managers: { mutate: ['packages/managers/src/**/*.ts'], minimumScore: 70, tests: 'vitest.managers.config.ts' },
  viewer: {
    mutate: ['apps/viewer/src/playback/**/*.ts', 'apps/viewer/src/camera/**/*.ts', 'apps/viewer/src/clock/**/*.ts'],
    minimumScore: 70,
    tests: 'vitest.viewer.config.ts',
  },
};

function parseArguments(argv: string[]): { scopes: string[]; retest: Retest; only: string | null } {
  const scopeAt = argv.indexOf('--scope');
  const requested = scopeAt >= 0 ? (argv[scopeAt + 1] ?? '') : '';
  const scopes = requested.split(',').filter((name) => name.length > 0);
  const unknown = scopes.filter((name) => !(name in SCOPES));
  if (scopes.length === 0 || unknown.length > 0) {
    process.stderr.write(
      `usage: mutate.ts --scope <${Object.keys(SCOPES).join('|')}>[,<scope>...] [--full] [--only <file>]\n` +
        (unknown.length > 0 ? `unknown scope: ${unknown.join(', ')}\n` : ''),
    );
    process.exit(1);
  }
  const onlyAt = argv.indexOf('--only');
  const only = onlyAt >= 0 ? (argv[onlyAt + 1] ?? null) : null;
  if (onlyAt >= 0 && (only === null || scopes.length !== 1)) {
    process.stderr.write('--only needs a file path and exactly one scope\n');
    process.exit(1);
  }
  return { scopes, retest: argv.includes('--full') ? 'all' : 'changed', only };
}

function runScope(name: string, scope: Scope, retest: Retest, only: string | null): number {
  const base = JSON.parse(readFileSync(join(ROOT, 'stryker.config.json'), 'utf8')) as Record<string, unknown>;
  delete base._comment;
  const reports = join(ROOT, 'reports', 'stryker', name);
  mkdirSync(reports, { recursive: true });
  const config = {
    ...base,
    mutate: [...(only === null ? scope.mutate : [only.replaceAll('\\', '/')]), ...NOT_TESTS],
    ...(scope.tests === undefined ? {} : { vitest: { configFile: scope.tests } }),
    // One file of a scope says nothing about the scope's score, so it cannot fail the run.
    thresholds: { high: 90, low: scope.minimumScore, break: only === null ? scope.minimumScore : null },
    incrementalFile: join(reports, 'incremental.json'),
    jsonReporter: { fileName: join(reports, 'mutation.json') },
    htmlReporter: { fileName: join(reports, 'mutation.html') },
  };
  const configFile = join(reports, 'stryker.conf.json');
  writeFileSync(configFile, `${JSON.stringify(config, null, 2)}\n`);

  process.stdout.write(`\nmutate: scope ${name}, minimum score ${String(scope.minimumScore)}\n`);
  const result = spawnSync(
    process.execPath,
    [join(ROOT, 'node_modules/@stryker-mutator/core/bin/stryker.js'), 'run', configFile, ...(retest === 'all' ? ['--force'] : [])],
    { cwd: ROOT, stdio: 'inherit' },
  );
  if (result.error !== undefined) throw result.error;
  return result.status ?? 1;
}

const { scopes, retest, only } = parseArguments(process.argv.slice(2));
let failed = 0;
for (const name of scopes) {
  const scope = SCOPES[name];
  if (scope === undefined) continue;
  const status = runScope(name, scope, retest, only);
  const verdict = status === 0 ? 'passed' : `FAILED (exit ${String(status)})`;
  process.stdout.write(`mutate: scope ${name} ${verdict}\n`);
  if (status !== 0) failed += 1;
}
process.exit(failed === 0 ? 0 : 1);
