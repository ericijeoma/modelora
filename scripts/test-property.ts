// `pnpm test:property [--scope <name>]`: runs the property tests (MODELORA.md 11.3), all of them
// or those of one scope. Property tests live in `*.property.test.ts` files; every property runs at
// least 200 times and prints its seed and counterexample on failure (tests/setup/fast-check.ts).
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');

const SCOPES: Record<string, string> = {
  simulating: 'packages/engines/src/simulating',
  interpreting: 'packages/engines/src/interpreting',
  narrating: 'packages/engines/src/narrating',
  utilities: 'packages/utilities/src',
  contracts: 'packages/contracts/src',
  managers: 'packages/managers/src',
};

const scopeAt = process.argv.indexOf('--scope');
const scope = scopeAt >= 0 ? process.argv[scopeAt + 1] : undefined;
if (scopeAt >= 0 && (scope === undefined || !(scope in SCOPES))) {
  process.stderr.write(`usage: test-property.ts [--scope <${Object.keys(SCOPES).join('|')}>]\n`);
  process.exit(1);
}

const folders = scope === undefined ? ['packages', 'apps', 'tests'] : [SCOPES[scope] ?? ''];
const files = folders.flatMap((folder) =>
  readdirSync(join(ROOT, folder), { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.property.test.ts') && !name.includes('node_modules'))
    .map((name) => relative(ROOT, join(ROOT, folder, name)).replaceAll('\\', '/')),
);
if (files.length === 0) {
  const where = scope === undefined ? '' : ` for scope "${scope}"`;
  process.stderr.write(`test:property FAILED: no property test files found${where}\n`);
  process.exit(1);
}

const manifest = JSON.parse(readFileSync(join(ROOT, 'node_modules/vitest/package.json'), 'utf8')) as { bin: Record<string, string> };
const vitest = join(ROOT, 'node_modules/vitest', manifest.bin.vitest ?? 'vitest.mjs');
const result = spawnSync(process.execPath, [vitest, 'run', ...files], { cwd: ROOT, stdio: 'inherit' });
process.exit(result.status ?? 1);
