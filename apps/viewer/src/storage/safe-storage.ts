/**
 * The browser's storage, made safe (MODELORA.md 10.3). Storage may be missing, full, or
 * forbidden (private mode, a sandboxed frame); what is kept there is a convenience, so a failure
 * means only that the page forgets.
 *
 * This is the one file of the viewer where a `catch` may end without a `throw`: the lint rule of
 * Section 12.1 is lifted for it alone (eslint.config.js), because 10.3 asks for exactly this.
 */

export type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;
/** Asked for each time, because merely reaching for `localStorage` can throw. */
export type StorageSource = () => StorageLike;

export const browserStorage: StorageSource = () => globalThis.localStorage;

/** The text kept under a key. Null when there is none, or when storage cannot be read. */
export function readStored(source: StorageSource, key: string): string | null {
  try {
    return source().getItem(key);
  } catch {
    return null;
  }
}

/** Keeps a text under a key. Returns whether it was kept. */
export function writeStored(source: StorageSource, key: string, value: string): boolean {
  try {
    source().setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

/** The JSON kept under a key. Null when there is none, when it cannot be read, or when it is not JSON. */
export function readStoredJson(source: StorageSource, key: string): unknown {
  const text = readStored(source, key);
  if (text === null) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}
