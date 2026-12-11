/**
 * Environment variables that hold secrets (MODELORA.md 3.4, 15.1, rule 0.5).
 *
 * A `Secrets` object hands a value only to code that asks for it by name. Printed, logged,
 * serialised or inspected, it shows names with `set` or `unset` and nothing else.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from 'node:util';

import { ConfigError } from '../errors/index.ts';

/** Every environment variable whose value must never be shown. */
export const SECRET_NAMES = ['LLM_API_KEY', 'TURSO_DATABASE_URL', 'TURSO_AUTH_TOKEN', 'TURSO_READONLY_TOKEN', 'HEALTHCHECK_URL'] as const;
export type SecretName = (typeof SECRET_NAMES)[number];

export type SecretStatus = 'set' | 'unset';

const INSPECT = Symbol.for('nodejs.util.inspect.custom');

export class Secrets {
  readonly #values = new Map<SecretName, string>();

  constructor(environment: Readonly<Record<string, string | undefined>>) {
    for (const name of SECRET_NAMES) {
      const value = environment[name]?.trim();
      if (value !== undefined && value.length > 0) this.#values.set(name, value);
    }
  }

  has(name: SecretName): boolean {
    return this.#values.has(name);
  }

  /** The value, or a `ConfigError` naming the variable when it is unset. */
  require(name: SecretName): string {
    const value = this.#values.get(name);
    if (value === undefined) throw new ConfigError('environment', name, 'is not set');
    return value;
  }

  /** The value, or null when it is unset. For variables that are optional. */
  optional(name: SecretName): string | null {
    return this.#values.get(name) ?? null;
  }

  /** Names with `set` or `unset`. The only description of secrets that may be shown. */
  describe(): Record<SecretName, SecretStatus> {
    return Object.fromEntries(SECRET_NAMES.map((name) => [name, this.has(name) ? 'set' : 'unset'])) as Record<
      SecretName,
      SecretStatus
    >;
  }

  /** Every value that is set, for the logger to scrub from its output. Never log the result. */
  valuesToScrub(): string[] {
    return [...this.#values.values()];
  }

  toJSON(): Record<SecretName, SecretStatus> {
    return this.describe();
  }

  toString(): string {
    return SECRET_NAMES.map((name) => `${name}: ${this.has(name) ? 'set' : 'unset'}`).join(', ');
  }

  [INSPECT](): string {
    return `Secrets { ${this.toString()} }`;
  }
}

/**
 * The environment a process should use: the real environment, with names it does not define
 * filled in from the parsed contents of a `.env` file. The real environment always wins.
 */
export function mergeEnvironment(
  processEnvironment: Readonly<Record<string, string | undefined>>,
  fileEnvironment: Readonly<Record<string, string | undefined>>,
): Record<string, string | undefined> {
  const merged: Record<string, string | undefined> = { ...fileEnvironment };
  for (const [name, value] of Object.entries(processEnvironment)) {
    if (value !== undefined && value.trim().length > 0) merged[name] = value;
  }
  return merged;
}

/**
 * The names and values of a `.env` file, or nothing when the file does not exist. The values are
 * secrets: pass the result to `mergeEnvironment` and `Secrets`, and never print it.
 */
export function readEnvFile(path: string): Record<string, string | undefined> {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return {};
    throw new ConfigError('.env', '(file)', 'exists but cannot be read', { cause: error });
  }
  return { ...parseEnv(text) };
}

/** The environment of this process, completed from the `.env` file of a folder when there is one. */
export function loadEnvironment(folder: string): Record<string, string | undefined> {
  return mergeEnvironment(process.env, readEnvFile(join(folder, '.env')));
}
