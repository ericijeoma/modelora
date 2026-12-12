/**
 * `trimEdges` takes a repeated character off both ends of a text in one pass each way. A regular
 * expression such as `/^-+|-+$/g` can backtrack over a long run of that character, so text from
 * outside (the model catalog) could make it slow (D-063). The order of text, `compareText`, is in
 * `random/index.ts`, beside the other helpers that keep the village the same on every machine.
 */

/** `text` without any run of `char` at its start or its end. `char` is one UTF-16 code unit. */
export function trimEdges(text: string, char: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && text[start] === char) start += 1;
  while (end > start && text[end - 1] === char) end -= 1;
  return text.slice(start, end);
}
