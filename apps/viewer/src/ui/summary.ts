/**
 * The text alternative of the canvas (MODELORA.md 10.12): a sentence or two that says what the
 * picture shows just now.
 */
import type { TownMood, Verb, Weather } from '@modelora/contracts/published';

const DOING: Readonly<Record<Verb, string>> = {
  walk: 'walking',
  arrive: 'arriving',
  depart: 'leaving',
  work: 'at work',
  build: 'building',
  trade: 'trading',
  talk: 'talking',
  argue: 'arguing',
  study: 'studying',
  perform: 'performing',
  rest: 'resting',
  celebrate: 'celebrating',
  mourn: 'mourning',
  protest: 'protesting',
  compete: 'competing',
  visit: 'visiting',
};

export type SummaryInput = {
  clock: string;
  mood: TownMood;
  weather: Weather;
  /** What the citizens in sight are doing, nearest the middle of the picture first. */
  inSight: readonly { name: string; verb: Verb | null }[];
  townsfolk: number;
  /** The script has run out: everybody is idle. */
  quiet: boolean;
};

/** No more than this many citizens are named. */
export const SUMMARY_NAMES = 4;

function listOf(parts: readonly string[]): string {
  if (parts.length <= 1) return parts.join('');
  return `${parts.slice(0, -1).join(', ')} and ${parts.at(-1) ?? ''}`;
}

export function sceneSummary(input: SummaryInput): string {
  const sentences = [`${input.clock}.`, `The town is ${input.mood}; the weather is ${input.weather}.`];
  if (input.quiet) sentences.push('The village is quiet: nothing new has been told yet.');
  const named = input.inSight.slice(0, SUMMARY_NAMES).map((citizen) => (citizen.verb === null ? `${citizen.name} is standing by` : `${citizen.name} is ${DOING[citizen.verb]}`));
  const others = input.inSight.length - named.length;
  if (named.length === 0) sentences.push('No citizen is in sight.');
  else {
    const more = others > 0 ? `, and ${String(others)} more` : '';
    sentences.push(`In sight: ${listOf(named)}${more}.`);
  }
  if (input.townsfolk > 0) sentences.push(`${String(input.townsfolk)} townsfolk are about.`);
  return sentences.join(' ');
}
