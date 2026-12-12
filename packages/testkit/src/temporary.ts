/** Temporary folders for tests that need real files. */
import { mkdirSync, mkdtempSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Every temporary folder of every test lives under this one, so leftovers can be purged together. */
export const TEMPORARY_ROOT = join(tmpdir(), 'modelora-tests');

/**
 * On Windows the native database library keeps a closed database file locked until its handle is
 * garbage-collected, which can be seconds later. Such a file cannot be removed yet: it is left
 * behind and purged at the start of the next test run.
 */
function isStillLocked(error: unknown): boolean {
  return error instanceof Error && 'code' in error && (error.code === 'EPERM' || error.code === 'EBUSY' || error.code === 'ENOTEMPTY');
}

/** Removes a folder. Returns false when a file in it is still locked. */
async function removeFolder(folder: string): Promise<boolean> {
  try {
    await rm(folder, { recursive: true, force: true, maxRetries: 2, retryDelay: 10 });
    return true;
  } catch (error) {
    if (!isStillLocked(error)) throw error;
    return false;
  }
}

/** Removes whatever earlier test runs had to leave behind. Called once before a test run. */
export async function purgeTemporaryRoot(): Promise<void> {
  await removeFolder(TEMPORARY_ROOT);
}

export class TemporaryFolders {
  readonly #folders: string[] = [];

  /** A new, empty folder. */
  create(prefix = 'modelora-'): string {
    mkdirSync(TEMPORARY_ROOT, { recursive: true });
    const folder = mkdtempSync(join(TEMPORARY_ROOT, prefix));
    this.#folders.push(folder);
    return folder;
  }

  /** Removes every folder created so far. Call from `afterEach`, after closing any database. */
  async removeAll(): Promise<void> {
    // The folders are apart from one another, so they are removed at the same time.
    await Promise.all(this.#folders.splice(0).map(removeFolder));
  }
}
