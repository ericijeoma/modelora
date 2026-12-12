// The scripts start the tools they use (git, gitleaks, actionlint, tar, pnpm) by a full path found
// in the absolute folders of PATH only: never the current folder, never a relative entry.
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { TemporaryFolders } from '@modelora/testkit';
import { afterAll, describe, expect, it } from 'vitest';

import { findExecutable, searchedFolders } from '../../scripts/lib/executable.ts';

const folders = new TemporaryFolders();
afterAll(() => folders.removeAll());

/** A search over pretend files: `present` lists the files that exist and may be run. */
const among = (present: readonly string[]) => (file: string) => present.includes(file);

describe('the folders searched for a tool', () => {
  it('are the absolute PATH entries of a POSIX system, in order, without relative or empty entries', () => {
    expect(searchedFolders({ platform: 'linux', cwd: '/home/me/repo', path: '/usr/local/bin::.:bin:./node_modules/.bin:/usr/bin:../tools' })).toEqual(['/usr/local/bin', '/usr/bin']);
  });

  it('leave out the current folder even when PATH names it absolutely', () => {
    expect(searchedFolders({ platform: 'linux', cwd: '/home/me/repo', path: '/home/me/repo:/home/me/repo/:/usr/bin' })).toEqual(['/usr/bin']);
    expect(searchedFolders({ platform: 'win32', cwd: String.raw`C:\Users\me\repo`, path: String.raw`c:\users\ME\repo;C:\Windows\System32` })).toEqual([String.raw`C:\Windows\System32`]);
  });

  it('are on Windows the folders named from a drive or a share, unquoted', () => {
    const path = [String.raw`C:\Program Files\Git\cmd`, String.raw`"C:\Program Files\nodejs"`, String.raw`\tools`, String.raw`D:tools`, 'bin', '.', '', String.raw`\\server\share\bin`, 'E:/tools'].join(';');
    expect(searchedFolders({ platform: 'win32', cwd: String.raw`C:\repo`, path })).toEqual([String.raw`C:\Program Files\Git\cmd`, String.raw`C:\Program Files\nodejs`, String.raw`\\server\share\bin`, 'E:/tools']);
  });

  it('are none when there is no PATH', () => {
    expect(searchedFolders({ platform: 'linux', cwd: '/', path: undefined })).toEqual([]);
  });
});

describe('finding a tool', () => {
  it('gives the full path in the first searched folder that holds it', () => {
    const search = { platform: 'linux' as const, cwd: '/repo', path: 'bin:/opt/bin:/usr/bin', windowsExtensions: ['.exe'] };
    expect(findExecutable('git', { ...search, isRunnable: among(['bin/git', '/usr/bin/git']) })).toBe('/usr/bin/git');
    expect(findExecutable('git', { ...search, isRunnable: among(['/opt/bin/git', '/usr/bin/git']) })).toBe('/opt/bin/git');
    expect(findExecutable('gitleaks', { ...search, isRunnable: among(['/usr/bin/git']) })).toBeNull();
  });

  it('never finds a tool in the current folder', () => {
    expect(findExecutable('git', { platform: 'linux', cwd: '/repo', path: '/repo:.', isRunnable: among(['/repo/git', 'git']) })).toBeNull();
  });

  it('tries the given endings on Windows, in order, in each folder before the next', () => {
    const search = { platform: 'win32' as const, cwd: String.raw`C:\repo`, path: String.raw`C:\a;C:\b` };
    expect(findExecutable('git', { ...search, windowsExtensions: ['.exe'], isRunnable: among([String.raw`C:\a\git.cmd`, String.raw`C:\b\git.exe`]) })).toBe(String.raw`C:\b\git.exe`);
    expect(findExecutable('pnpm', { ...search, windowsExtensions: ['.exe', '.cmd'], isRunnable: among([String.raw`C:\a\pnpm.cmd`, String.raw`C:\b\pnpm.exe`]) })).toBe(String.raw`C:\a\pnpm.cmd`);
    expect(findExecutable('git', { ...search, windowsExtensions: ['.exe'], isRunnable: among([String.raw`C:\a\git`]) })).toBeNull();
  });

  it('takes a bare name only', () => {
    expect(() => findExecutable('./git')).toThrow('bare name');
    expect(() => findExecutable(String.raw`bin\git`)).toThrow('bare name');
    expect(() => findExecutable('')).toThrow('bare name');
  });

  it('finds a real file that may be run, and not a folder or a file that may not', () => {
    const root = folders.create('executable-');
    const windows = process.platform === 'win32';
    const name = windows ? 'tool.exe' : 'tool';
    const runnable = join(root, 'runnable');
    const plain = join(root, 'plain');
    mkdirSync(runnable);
    mkdirSync(plain);
    mkdirSync(join(root, 'folder', name), { recursive: true });
    writeFileSync(join(runnable, name), '');
    writeFileSync(join(plain, name), '');
    chmodSync(join(runnable, name), 0o755);
    chmodSync(join(plain, name), 0o644);
    const path = [join(root, 'folder'), ...(windows ? [] : [plain]), runnable].join(windows ? ';' : ':');
    expect(findExecutable('tool', { path, cwd: root })).toBe(join(runnable, name));
  });

  it('finds the git this machine runs', () => {
    const git = findExecutable('git');
    expect(git).not.toBeNull();
    expect(git).toMatch(process.platform === 'win32' ? /git\.exe$/i : /\/git$/);
  });
});
