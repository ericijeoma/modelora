/**
 * Small text helpers whose exact behaviour the Town System depends on.
 *
 * `compareText` is the order the village sorts names, ids and hours in. It is the order of
 * `Array.prototype.sort()` with no compare function, UTF-16 code units, written out: the same on
 * every machine, unlike `localeCompare`, whose order follows the machine's language. Typed for
 * strings, it also proves that no list of numbers is sorted as text.
 *
 * `trimEdges` takes a repeated character off both ends in one pass each way. A regular expression
 * such as `/^-+|-+$/g` can backtrack over a long run of that character, so text from outside (the
 * model catalog) could make it slow.
 */

/** Negative, zero or positive as `a` sorts before, with, or after `b`, by UTF-16 code units. */
export function compareText(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/** `text` without any run of `char` at its start or its end. `char` is one UTF-16 code unit. */
export function trimEdges(text: string, char: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && text[start] === char) start += 1;
  while (end > start && text[end - 1] === char) end -= 1;
  return text.slice(start, end);
}
