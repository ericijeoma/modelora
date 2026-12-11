/**
 * The fake twin of the rules access (MODELORA.md 11.2): serves rules it was given, from memory.
 */
import type { Rules, RulesAccess } from '@modelora/contracts';

export class FakeRules implements RulesAccess {
  readonly #rules: Rules;

  constructor(rules: Rules) {
    this.#rules = structuredClone(rules);
  }

  load(): Promise<Rules> {
    return Promise.resolve(structuredClone(this.#rules));
  }
}
