// Shared by the self-tests: a temporary copy of the source tree to plant violations in, and a
// uniform report. A self-test passes only when every planted violation is caught (MODELORA.md 4.6).
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

export const ROOT = resolve(import.meta.dirname, '../..');

const COPIED = [
  'packages',
  'apps',
  'api',
  '.dependency-cruiser.cjs',
  'eslint.config.js',
  'tsconfig.base.json',
  'tsconfig.eslint.json',
  'vitest.config.ts',
];
const SKIPPED = new Set(['node_modules', 'dist', 'coverage']);

/**
 * Links every workspace package of the copy under the copy's own `node_modules`, as the package
 * manager does in the real tree. Without this an import of `@modelora/contracts` inside the copy
 * resolves, by walking up, to the real repository: a tool would then judge files outside the copy,
 * and a rule that lists what may be imported (R4) would fail before anything was planted.
 */
function linkWorkspacePackages(copy: string): void {
  for (const group of ['packages', 'apps']) {
    if (!existsSync(join(copy, group))) continue;
    for (const folder of readdirSync(join(copy, group))) {
      const manifestPath = join(copy, group, folder, 'package.json');
      if (!existsSync(manifestPath)) continue;
      const { name } = JSON.parse(readFileSync(manifestPath, 'utf8')) as { name?: string };
      if (name === undefined) continue;
      const link = join(copy, 'node_modules', name);
      mkdirSync(dirname(link), { recursive: true });
      // A junction needs no special rights on Windows; elsewhere the type is ignored.
      symlinkSync(join(copy, group, folder), link, 'junction');
    }
  }
}

/**
 * Copies the source tree into `.selftest-tmp/<name>` inside the repository, so that tools started
 * there still find the installed third-party packages by walking up, and links the copy's own
 * packages to one another. The copy is removed when `work` ends.
 */
export function withTemporaryCopy<T>(name: string, work: (copy: string) => T): T {
  const copy = join(ROOT, '.selftest-tmp', name);
  rmSync(copy, { recursive: true, force: true });
  mkdirSync(copy, { recursive: true });
  try {
    for (const entry of COPIED) {
      const source = join(ROOT, entry);
      if (!existsSync(source)) continue;
      cpSync(source, join(copy, entry), { recursive: true, filter: (path) => !SKIPPED.has(basename(path)) });
    }
    linkWorkspacePackages(copy);
    return work(copy);
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
}

/** Writes files into the copy and returns a function that removes them again. */
export function plant(copy: string, files: Record<string, string>): () => void {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(copy, path)), { recursive: true });
    writeFileSync(join(copy, path), content);
  }
  return () => {
    for (const path of Object.keys(files)) rmSync(join(copy, path), { force: true });
  };
}

/** The entry script of a command-line tool installed in the repository, read from its package.json. */
function toolScript(packageName: string, command: string): string {
  const folder = join(ROOT, 'node_modules', packageName);
  const manifest = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')) as { bin?: Record<string, string> };
  const script = manifest.bin?.[command];
  if (script === undefined) throw new Error(`${packageName} has no command named ${command}`);
  return join(folder, script);
}

/** Runs a tool that is installed in the repository with Node.js, from the given folder. */
export function runTool(
  cwd: string,
  tool: { package: string; command: string },
  args: string[],
): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [toolScript(tool.package, tool.command), ...args], {
    cwd,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  });
  if (result.error !== undefined) throw result.error;
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

export type Verdict = { name: string; caught: boolean; detail: string };

/** Prints one line per planted violation and returns the exit code: 0 only if all were caught. */
export function report(title: string, verdicts: Verdict[]): number {
  process.stdout.write(`${title}\n`);
  for (const verdict of verdicts) {
    process.stdout.write(`  ${verdict.caught ? 'caught' : 'MISSED'}  ${verdict.name}  ${verdict.detail}\n`);
  }
  const missed = verdicts.filter((verdict) => !verdict.caught).length;
  process.stdout.write(
    missed === 0 ? `${title}: all ${String(verdicts.length)} planted violations were caught\n` : `${title}: ${String(missed)} planted violation(s) were NOT caught\n`,
  );
  return missed === 0 ? 0 : 1;
}
