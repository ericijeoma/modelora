// `pnpm secrets:scan`: the secret scan of MODELORA.md 15.1, with gitleaks.
//
//   (no flag)   every file git would commit: tracked files and new files that are not ignored
//   --staged    only what is staged, for the pre-commit hook
//   --history   every commit, for CI
//
// Findings are always redacted, so a real secret is never printed. Files that git ignores, such as
// `.env`, are never opened. Exits 1 when a key-shaped string is found, or when gitleaks is missing.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { findExecutable } from './lib/executable.ts';

const ROOT = resolve(import.meta.dirname, '..');
const GITLEAKS = ['git', '--redact', '--no-banner', '--log-level', 'warn', '--verbose'];

/** Runs a tool by the full path found in the fixed folders of PATH (scripts/lib/executable.ts). */
function run(command: string, args: string[], environment: NodeJS.ProcessEnv = process.env): number {
  const executable = findExecutable(command);
  const result = executable === null ? null : spawnSync(executable, args, { cwd: ROOT, stdio: 'inherit', env: environment });
  if (result === null || (result.error !== undefined && 'code' in result.error && result.error.code === 'ENOENT')) {
    process.stderr.write(`secrets:scan: "${command}" is not installed. Install gitleaks (https://github.com/gitleaks/gitleaks) and run again.\n`);
    return 1;
  }
  if (result.error !== undefined) {
    process.stderr.write(`secrets:scan: could not start "${command}": ${result.error.message}\n`);
    return 1;
  }
  return result.status ?? 1;
}

/**
 * Scans every file git would commit. The files are staged into a throwaway index, so the real
 * index is not touched and git's own ignore rules decide what is scanned.
 */
function scanWorkingTree(): number {
  const folder = mkdtempSync(join(tmpdir(), 'modelora-scan-'));
  const environment = { ...process.env, GIT_INDEX_FILE: join(folder, 'index') };
  try {
    const staged = run('git', ['-c', 'core.safecrlf=false', '-c', 'advice.addIgnoredFile=false', 'add', '--all'], environment);
    if (staged !== 0) return staged;
    return run('gitleaks', [...GITLEAKS, '--pre-commit', '--staged'], environment);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

const mode = process.argv[2];
let status: number;
if (mode === undefined) status = scanWorkingTree();
else if (mode === '--staged') status = run('gitleaks', [...GITLEAKS, '--pre-commit', '--staged']);
else if (mode === '--history') status = run('gitleaks', GITLEAKS);
else {
  process.stderr.write('usage: secret-scan.ts [--staged|--history]\n');
  status = 1;
}
process.stdout.write(status === 0 ? 'secrets:scan: no secrets found\n' : `secrets:scan: FAILED (exit ${String(status)})\n`);
process.exit(status);
