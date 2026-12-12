/**
 * The order the viewer sorts names and ids in: by UTF-16 code units, the order of `sort()` with no
 * compare function, written out. It is the same on every machine, unlike `localeCompare`. The
 * Town System has the same function in `@modelora/utilities`, which the viewer may not import (R8).
 */
export function compareText(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}
