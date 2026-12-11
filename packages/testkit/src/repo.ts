/** Reading files of the repository from tests, wherever the test runner was started. */
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = new URL('../../../', import.meta.url);

/** The absolute path of a file given relative to the repository root. */
export function repoPath(relativePath: string): string {
  return fileURLToPath(new URL(relativePath, REPO_ROOT));
}

export function repoFileExists(relativePath: string): boolean {
  return existsSync(repoPath(relativePath));
}

export function readRepoText(relativePath: string): string {
  return readFileSync(repoPath(relativePath), 'utf8');
}

/** Parses a JSON file of the repository. The caller validates the shape. */
export function readRepoJson(relativePath: string): unknown {
  return JSON.parse(readRepoText(relativePath));
}
