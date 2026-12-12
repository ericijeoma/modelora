/**
 * Seeded randomness and deterministic hashing (MODELORA.md 7, 9.1).
 *
 * This module is the only helper the Simulating engine may import (R4). It therefore uses no
 * Node.js module, no clock, no global state and no `Math.random`: the same seed always gives the
 * same sequence, on every machine.
 */

/** Four 32-bit words mixed from a string (the cyrb128 hash). Not cryptographic. */
function mix128(text: string): [number, number, number, number] {
  let h1 = 1779033703;
  let h2 = 3144134277;
  let h3 = 1013904242;
  let h4 = 2773480762;
  for (let index = 0; index < text.length; index += 1) {
    // Code units, not code points: codePointAt would hash text with emoji differently, and change every id made from it.
    const code = text.charCodeAt(index); // NOSONAR
    h1 = h2 ^ Math.imul(h1 ^ code, 597399067);
    h2 = h3 ^ Math.imul(h2 ^ code, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ code, 951274213);
    h4 = h1 ^ Math.imul(h4 ^ code, 2716044179);
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
  h1 ^= h2 ^ h3 ^ h4;
  h2 ^= h1;
  h3 ^= h1;
  h4 ^= h1;
  return [h1 >>> 0, h2 >>> 0, h3 >>> 0, h4 >>> 0];
}

const hex8 = (word: number): string => word.toString(16).padStart(8, '0');

/**
 * A 128-bit hash of a string as 32 lowercase hex characters. Stable across machines and versions:
 * event ids and state hashes depend on it, so changing it would change every id.
 */
export function hashText(text: string): string {
  return mix128(text).map(hex8).join('');
}

/**
 * JSON with object keys in sorted order and no whitespace, so equal values always give equal text.
 * Throws `TypeError` on anything JSON cannot hold exactly: a non-finite number, `undefined` inside
 * an array, a function, a symbol, a bigint. Properties whose value is `undefined` are left out.
 */
export function canonicalJson(value: unknown): string {
  if (value === null) return 'null';
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError(`cannot write ${String(value)} as canonical JSON`);
    return Object.is(value, -0) ? '0' : JSON.stringify(value);
  }
  if (typeof value !== 'object') throw new TypeError(`cannot write a ${typeof value} as canonical JSON`);
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  const record = value as Record<string, unknown>;
  const parts: string[] = [];
  for (const key of Object.keys(record).sort(compareText)) {
    const item = record[key];
    if (item !== undefined) parts.push(`${JSON.stringify(key)}:${canonicalJson(item)}`);
  }
  return `{${parts.join(',')}}`;
}

/** The hash of a value's canonical JSON. */
export function hashValue(value: unknown): string {
  return hashText(canonicalJson(value));
}

/** A seeded pseudo-random generator. Instances hold their own state and share nothing. */
export interface Random {
  /** A float in [0, 1). */
  next(): number;
  /** An integer from `min` to `max`, both included. */
  int(min: number, max: number): number;
  /** A float in [min, max). */
  float(min: number, max: number): number;
  /** True with the given probability (clamped to 0 to 1). */
  chance(probability: number): boolean;
  /** One item of a non-empty list. */
  pick<T>(items: readonly T[]): T;
  /** One item chosen in proportion to its weight. Weights must be finite, not negative, and not all zero. */
  weighted<T>(items: readonly T[], weight: (item: T) => number): T;
  /** A new list with the same items in random order. The input is not changed. */
  shuffle<T>(items: readonly T[]): T[];
  /**
   * An independent generator named by a label. Forking does not advance this generator, so the
   * order in which forks are made or used never changes what any of them produces (P3).
   */
  fork(label: string): Random;
}

class Sfc32 implements Random {
  readonly #seed: string;
  #a: number;
  #b: number;
  #c: number;
  #d: number;

  constructor(seed: string) {
    this.#seed = seed;
    [this.#a, this.#b, this.#c, this.#d] = mix128(seed);
    // The first outputs of sfc32 are weakly mixed; discard them.
    for (let round = 0; round < 12; round += 1) this.#word();
  }

  #word(): number {
    // Each NOSONAR below: `| 0` wraps to 32 bits, which sfc32 needs; Math.trunc does not wrap, and every seeded sequence would change.
    const sum = (((this.#a + this.#b) | 0) + this.#d) | 0; // NOSONAR
    this.#d = (this.#d + 1) | 0; // NOSONAR
    this.#a = this.#b ^ (this.#b >>> 9);
    this.#b = (this.#c + (this.#c << 3)) | 0; // NOSONAR
    this.#c = (this.#c << 21) | (this.#c >>> 11);
    this.#c = (this.#c + sum) | 0; // NOSONAR
    return sum >>> 0;
  }

  next(): number {
    return this.#word() / 4294967296;
  }

  int(min: number, max: number): number {
    if (!Number.isInteger(min) || !Number.isInteger(max) || max < min) {
      throw new RangeError(`int(${String(min)}, ${String(max)}) needs integers with min <= max`);
    }
    return min + Math.floor(this.next() * (max - min + 1));
  }

  float(min: number, max: number): number {
    if (!Number.isFinite(min) || !Number.isFinite(max) || max < min) {
      throw new RangeError(`float(${String(min)}, ${String(max)}) needs finite numbers with min <= max`);
    }
    return min + this.next() * (max - min);
  }

  chance(probability: number): boolean {
    if (Number.isNaN(probability)) throw new RangeError('chance(NaN) is not a probability');
    return this.next() < probability;
  }

  pick<T>(items: readonly T[]): T {
    if (items.length === 0) throw new RangeError('pick() needs at least one item');
    return items[this.int(0, items.length - 1)] as T;
  }

  weighted<T>(items: readonly T[], weight: (item: T) => number): T {
    const weights = items.map((item) => {
      const value = weight(item);
      if (!Number.isFinite(value) || value < 0) throw new RangeError(`weighted() got the weight ${String(value)}`);
      return value;
    });
    const total = weights.reduce((sum, value) => sum + value, 0);
    if (total <= 0) throw new RangeError('weighted() needs at least one positive weight');
    let remaining = this.next() * total;
    let chosen = -1;
    for (let index = 0; index < weights.length; index += 1) {
      const value = weights[index] as number;
      if (value === 0) continue;
      chosen = index;
      remaining -= value;
      if (remaining < 0) break;
    }
    return items[chosen] as T;
  }

  shuffle<T>(items: readonly T[]): T[] {
    const result = [...items];
    for (let index = result.length - 1; index > 0; index -= 1) {
      const other = this.int(0, index);
      const moved = result[index] as T;
      result[index] = result[other] as T;
      result[other] = moved;
    }
    return result;
  }

  fork(label: string): Random {
    return new Sfc32(`${this.#seed}\u001f${label}`);
  }
}

/** A generator for a seed. The same seed always gives the same sequence. */
export function createRandom(seed: string): Random {
  return new Sfc32(seed);
}

/**
 * The order the village sorts names, ids, hours and keys in: negative, zero or positive as `a`
 * sorts before, with, or after `b`, by UTF-16 code units. It is the order of `sort()` with no
 * compare function, written out, and the same on every machine, unlike `localeCompare`, whose
 * order follows the machine's language. Typed for strings, it also proves that no list of numbers
 * is sorted as text. It lives here, beside `canonicalJson`, because the Simulating engine may
 * import only this module (R4) and its results must not depend on where it runs.
 */
export function compareText(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}
