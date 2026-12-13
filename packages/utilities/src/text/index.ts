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

/**
 * A text as one exact phrase for a search ("GPT-6.3 Astra" in quotes), so the search matches the
 * words together and in order rather than each on its own. A quote inside would end the phrase
 * early, so it is left out (D-065).
 */
export function exactPhrase(text: string): string {
  return `"${text.replaceAll('"', '')}"`;
}

/**
 * How a model is searched for in the news: its name as one exact phrase. A name without a number
 * is often a common word ("Glimpse", "Sonar", "Inkling") and would count every story that uses the
 * word, so such a name must appear with its maker's name, unless it holds that name already
 * ("Amazon Ergo"). A name with a number ("GPT-6.3 Astra", "Inkling 2 Mini") is enough alone (D-065).
 */
export function searchPhraseOf(name: string, maker: string): string {
  const phrase = exactPhrase(name);
  if (/\d/.test(name) || name.toLowerCase().includes(maker.toLowerCase())) return phrase;
  return `${phrase} ${exactPhrase(maker)}`;
}
