// Finds a tool the scripts start (git, gitleaks, actionlint, tar, pnpm) by its full path, so that
// starting it never depends on the current folder or a relative PATH entry. Started by a bare
// name, a program is looked up through every PATH entry, and on Windows in the current folder
// first: a folder anyone can write to, or one that moves with the current folder, could then
// supply a program of the same name. Here only absolute PATH entries are searched, never the
// current folder, and the tool is then started by the path found.
import { statSync } from 'node:fs';
import { posix, win32 } from 'node:path';

export type ExecutableSearch = {
  /** The PATH to search. */
  path: string | undefined;
  platform: NodeJS.Platform;
  /** The current folder: never searched, even when PATH names it absolutely. */
  cwd: string;
  /**
   * The endings tried on Windows, in order. A program started without a shell must be an `.exe`
   * there; a `.cmd` (such as pnpm's) runs only through a shell.
   */
  windowsExtensions: readonly string[];
  /** Whether a file exists there that may be run. */
  isRunnable: (file: string) => boolean;
};

/**
 * True for a file that may be run: one with an execute permission bit set. On Windows any file:
 * whether it runs is decided by its ending.
 */
function isRunnableFile(file: string): boolean {
  const stats = statSync(file, { throwIfNoEntry: false });
  if (stats?.isFile() !== true) return false;
  return process.platform === 'win32' || (stats.mode & 0o111) !== 0;
}

function thisProcess(): ExecutableSearch {
  return { path: process.env.PATH, platform: process.platform, cwd: process.cwd(), windowsExtensions: ['.exe'], isRunnable: isRunnableFile };
}

/** A folder named from the root of a drive or share (Windows) or of the file system: not relative to where the process runs. */
function isFixedFolder(entry: string, platform: NodeJS.Platform): boolean {
  if (platform !== 'win32') return posix.isAbsolute(entry);
  // `C:\tools` or `\\server\share`; not `\tools` (on the current drive) nor `C:tools` (in the drive's current folder).
  return /^[A-Za-z]:[\\/]/.test(entry) || /^[\\/]{2}[^\\/]/.test(entry);
}

/** The folders of PATH that may be searched: absolute, and not the current folder. */
export function searchedFolders(search: Pick<ExecutableSearch, 'path' | 'platform' | 'cwd'>): string[] {
  const windows = search.platform === 'win32';
  const paths = windows ? win32 : posix;
  return (search.path ?? '')
    .split(windows ? ';' : ':')
    .map((entry) => (windows ? entry.trim().replace(/^"([^"]*)"$/, '$1') : entry))
    .filter((entry) => isFixedFolder(entry, search.platform) && paths.relative(search.cwd, entry) !== '');
}

/**
 * The full path of the tool `name` in the first fixed folder of PATH that holds it, or null when
 * none does. `name` is a bare name such as `git`, without a folder.
 */
export function findExecutable(name: string, overrides: Partial<ExecutableSearch> = {}): string | null {
  if (name === '' || /[\\/]/.test(name)) throw new Error(`findExecutable takes the bare name of a tool, not "${name}"`);
  const search = { ...thisProcess(), ...overrides };
  const windows = search.platform === 'win32';
  const paths = windows ? win32 : posix;
  const files = windows ? search.windowsExtensions.map((extension) => `${name}${extension}`) : [name];
  for (const folder of searchedFolders(search)) {
    const found = files.map((file) => paths.join(folder, file)).find((candidate) => search.isRunnable(candidate));
    if (found !== undefined) return found;
  }
  return null;
}
