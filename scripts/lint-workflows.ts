// `pnpm lint:workflows`: the workflow linter of S6.9, actionlint, over `.github/workflows`.
//
// `actionlint` in a fixed folder of the PATH is used when there is one (CI installs it). Otherwise
// the pinned release is downloaded once into `.tools/`, which git ignores, and is used only if its
// SHA-256 is the one written here (taken from the release's own checksum file; docs/VERSIONS.md).
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { findExecutable } from './lib/executable.ts';

const ROOT = resolve(import.meta.dirname, '..');
const VERSION = '1.7.12';
const ARCHIVES: Record<string, { file: string; sha256: string }> = {
  'win32-x64': { file: `actionlint_${VERSION}_windows_amd64.zip`, sha256: '6e7241b51e6817ea6a047693d8e6fed13b31819c9a0dd6c5a726e1592d22f6e9' },
  'linux-x64': { file: `actionlint_${VERSION}_linux_amd64.tar.gz`, sha256: '8aca8db96f1b94770f1b0d72b6dddcb1ebb8123cb3712530b08cc387b349a3d8' },
  'linux-arm64': { file: `actionlint_${VERSION}_linux_arm64.tar.gz`, sha256: '325e971b6ba9bfa504672e29be93c24981eeb1c07576d730e9f7c8805afff0c6' },
  'darwin-x64': { file: `actionlint_${VERSION}_darwin_amd64.tar.gz`, sha256: '5b44c3bc2255115c9b69e30efc0fecdf498fdb63c5d58e17084fd5f16324c644' },
  'darwin-arm64': { file: `actionlint_${VERSION}_darwin_arm64.tar.gz`, sha256: 'aba9ced2dee8d27fecca3dc7feb1a7f9a52caefa1eb46f3271ea66b6e0e6953f' },
};

function fail(message: string): never {
  process.stderr.write(`lint:workflows: ${message}\n`);
  process.exit(1);
}

/** The actionlint in a fixed folder of PATH (scripts/lib/executable.ts), when there is one that runs. */
function onPath(): string | null {
  const found = findExecutable('actionlint');
  if (found === null) return null;
  const result = spawnSync(found, ['-version'], { stdio: 'ignore' });
  return result.error === undefined && result.status === 0 ? found : null;
}

/** The pinned actionlint under `.tools/`, downloaded and verified when it is not there yet. */
async function pinned(): Promise<string> {
  const folder = join(ROOT, '.tools', `actionlint-${VERSION}`);
  const binary = join(folder, process.platform === 'win32' ? 'actionlint.exe' : 'actionlint');
  if (existsSync(binary)) return binary;

  const archive = ARCHIVES[`${process.platform}-${process.arch}`];
  if (archive === undefined) fail(`no pinned actionlint for ${process.platform}-${process.arch}; install actionlint ${VERSION} (https://github.com/rhysd/actionlint) and run again`);
  const url = `https://github.com/rhysd/actionlint/releases/download/v${VERSION}/${archive.file}`;
  process.stdout.write(`lint:workflows: downloading actionlint ${VERSION}\n`);
  const response = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(120_000) });
  if (!response.ok) fail(`could not download ${url}: HTTP ${String(response.status)}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  if (sha256 !== archive.sha256) fail(`the download of ${archive.file} has SHA-256 ${sha256}, not the pinned ${archive.sha256}: it is not used`);

  mkdirSync(folder, { recursive: true });
  const archivePath = join(folder, archive.file);
  writeFileSync(archivePath, bytes);
  // The tar of Windows itself reads zip files; the tar of Git Bash does not.
  const tar = process.platform === 'win32' ? join(process.env.SystemRoot ?? String.raw`C:\Windows`, 'System32', 'tar.exe') : findExecutable('tar');
  const unpacked = tar === null ? null : spawnSync(tar, ['-xf', archivePath, '-C', folder], { stdio: 'inherit' });
  rmSync(archivePath, { force: true });
  if (unpacked === null || unpacked.error !== undefined || unpacked.status !== 0 || !existsSync(binary)) fail(`could not unpack ${archive.file}`);
  return binary;
}

const actionlint = onPath() ?? (await pinned());
const result = spawnSync(actionlint, ['-color'], { cwd: ROOT, stdio: 'inherit' });
if (result.error !== undefined) fail(`could not start actionlint: ${result.error.message}`);
const status = result.status ?? 1;
process.stdout.write(status === 0 ? 'lint:workflows: no problems found\n' : `lint:workflows: FAILED (exit ${String(status)})\n`);
process.exit(status);
