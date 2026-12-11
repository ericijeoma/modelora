/**
 * The output filter (MODELORA.md 8.4): code that runs on every line the model wrote, after
 * validation. A line is rejected when it contains a URL, an angle bracket, a blocked term, a name
 * from the real-people list, or more than 160 characters. A rejected line is replaced by a
 * template line; it never stops the tick.
 */
import { BOUNDS } from '@modelora/contracts';
import type { SafetyRules } from '@modelora/contracts';

export type FilterVerdict = { ok: true; text: string } | { ok: false; reason: string };

/** `http://`, `https://`, `www.`, or a bare domain such as `example.com/page`. */
const URL = /https?:\/\/|www\.|\b[a-z0-9-]+\.(?:com|org|net|io|ai|dev|app|co|gov|edu|xyz|info)\b/i;

/** The words of a text in lower case: runs of letters and digits, whatever stands between them. */
function wordsOf(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length > 0);
}

/**
 * The first of the terms that a text contains as a run of whole words, ignoring case and
 * punctuation. Comparing words rather than characters means `A.I.`, `a-i` and `A I` are all the
 * same term, and `again` does not contain `ai`.
 */
export function findTerm(text: string, terms: readonly string[]): string | null {
  const words = wordsOf(text);
  for (const term of terms) {
    const wanted = wordsOf(term);
    if (wanted.length === 0) continue;
    for (let start = 0; start + wanted.length <= words.length; start += 1) {
      if (wanted.every((part, offset) => words[start + offset] === part)) return term;
    }
  }
  return null;
}

/**
 * Judges one piece of model text against a length limit. Accepted text comes back with its
 * whitespace tidied; it has no URL, no angle bracket, no blocked term and no real person's name.
 */
export function filterText(raw: string, safety: SafetyRules, maxChars: number): FilterVerdict {
  const text = raw.replace(/\s+/g, ' ').trim();
  if (text.length === 0) return { ok: false, reason: 'empty' };
  if (text.length > maxChars) return { ok: false, reason: `longer than ${String(maxChars)} characters` };
  if (/[<>]/.test(text)) return { ok: false, reason: 'an angle bracket' };
  if (URL.test(text)) return { ok: false, reason: 'a URL' };
  if (findTerm(text, safety.blockedTerms) !== null) return { ok: false, reason: 'a blocked term' };
  if (findTerm(text, safety.realPeople) !== null) return { ok: false, reason: 'the name of a real person' };
  return { ok: true, text };
}

/** Judges one spoken line: at most 160 characters (P13). */
export function filterLine(raw: string, safety: SafetyRules): FilterVerdict {
  return filterText(raw, safety, BOUNDS.lineChars);
}
