/**
 * Seeded randomness for the viewer: the same seed always draws the same picture, so visual
 * snapshots are stable. (The viewer may not import the Town System's own generator: R8.)
 */

/** A number from a string, the same on every machine (FNV-1a, 32 bits). */
export function hashOf(text: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    // Code units, not code points: codePointAt would change the look of every citizen with such a name.
    hash ^= text.charCodeAt(index); // NOSONAR
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** A stream of numbers from 0 up to, but never, 1 (mulberry32). */
export function randomOf(seed: number | string): () => number {
  let state = (typeof seed === 'string' ? hashOf(seed) : seed) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
  };
}
