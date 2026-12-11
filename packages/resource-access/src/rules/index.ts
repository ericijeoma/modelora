/**
 * Rules access (MODELORA.md 4.1, R10): the validated contents of `rules/` and their version.
 * `rulesVersion` is stamped on every event, so the rules a tick ran with are always known (9.1).
 */
import type { Rules, RulesAccess } from '@modelora/contracts';
import { loadRules } from '@modelora/utilities';

export class FileRules implements RulesAccess {
  readonly #directory: string;

  constructor(directory: string) {
    this.#directory = directory;
  }

  /** Reads the files again on every call, so a long-lived process never serves stale rules. */
  load(): Promise<Rules> {
    return new Promise((resolve) => {
      resolve(loadRules(this.#directory));
    });
  }
}
