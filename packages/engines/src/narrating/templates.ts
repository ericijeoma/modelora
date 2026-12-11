/**
 * Template text (MODELORA.md 8.4, 5.9): the final fallback for narration and for the daily
 * episode. `rules/templates.json` holds at least three lines for every verb with every emotion and
 * with `neutral`, so a scene always gets lines, whatever the model does.
 */
import type { EpisodeInput, EpisodeReply, Rules, SceneBrief, SceneLine } from '@modelora/contracts';
import { createRandom } from '@modelora/utilities';

import { filterLine, filterText } from './filter.ts';

/** Said when every template for a scene is refused by the filter, which only an odd name can cause. */
export const PLAIN_LINE = 'Well. There it is.';
const TITLE_CHARS = 80;
const SUMMARY_CHARS = 900;
const CLIFFHANGER_CHARS = 240;
const HAPPENING_CHARS = 150;
const SUMMARY_SENTENCES = 5;

/** Fills the `{slot}` marks of a template. A slot nobody gave a value keeps a neutral word. */
export function fill(template: string, slots: Readonly<Record<string, string>>): string {
  return template.replace(/\{([a-z]+)\}/g, (_mark, slot: string) => slots[slot] ?? 'someone');
}

/** Lines a scene needs: one each for up to four speakers, and never fewer than two. */
export function lineCount(brief: SceneBrief): number {
  return Math.max(2, Math.min(4, brief.speakers.length));
}

/**
 * The template line for one position of a scene: spoken by the speaker whose turn it is, in the
 * mood they are in, chosen by the seed among the variants the rules give.
 */
export function templateLine(brief: SceneBrief, index: number, rules: Rules, seed: string, taken: readonly string[] = []): SceneLine {
  const speaker = brief.speakers[index % brief.speakers.length] ?? brief.speakers[0];
  if (speaker === undefined) throw new RangeError('a scene needs at least one speaker');
  const other = brief.speakers.find((candidate) => candidate.id !== speaker.id);
  const variants = rules.templates.lines[brief.verb][speaker.emotion ?? 'neutral'];
  const first = createRandom(`${seed}:${brief.sceneKey}:${String(index)}`).int(0, variants.length - 1);
  const slots = { actor: speaker.name, partner: other?.name ?? 'friend', place: brief.place, name: speaker.name, house: speaker.house };
  for (let offset = 0; offset < variants.length; offset += 1) {
    const verdict = filterLine(fill(variants[(first + offset) % variants.length] ?? PLAIN_LINE, slots), rules.safety);
    // The same speaker does not say the same thing twice in one scene.
    if (verdict.ok && !taken.includes(verdict.text)) return { speakerId: speaker.id, text: verdict.text };
  }
  return { speakerId: speaker.id, text: PLAIN_LINE };
}

/** Template lines for a whole scene. */
export function templateLines(brief: SceneBrief, rules: Rules, seed: string): SceneLine[] {
  const lines: SceneLine[] = [];
  for (let index = 0; index < lineCount(brief); index += 1) lines.push(templateLine(brief, index, rules, seed, lines.map((line) => line.text)));
  return lines;
}

/** Sentences of a text: pieces that end in a full stop, a question mark or an exclamation mark. */
export function sentencesOf(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length > 0);
}

function asSentence(text: string): string {
  const trimmed = text.replace(/\s+/g, ' ').trim().slice(0, HAPPENING_CHARS).trim();
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

/**
 * The episode of a day written from templates (5.9): a title, a summary of five sentences made of
 * the day's happenings, and a cliffhanger from the open storyline with the highest tension.
 */
export function templateEpisode(input: Pick<EpisodeInput, 'day' | 'happenings' | 'storyline' | 'storylineNames' | 'rules' | 'seed'>): EpisodeReply {
  const { episode } = input.rules.templates;
  const { safety } = input.rules;
  const random = createRandom(`${input.seed}:episode:${String(input.day)}`);
  const subject = input.storylineNames.join(' and ');
  const happenings = input.happenings.map(asSentence).filter((sentence) => filterText(sentence, safety, HAPPENING_CHARS + 1).ok);
  const slots = { day: String(input.day), count: String(happenings.length), subject: subject.length > 0 ? subject : 'the village' };
  const usable = (template: string): boolean => subject.length > 0 || !template.includes('{subject}');

  const quiet = happenings.length === 0;
  const titles = episode.titles.filter((title) => usable(title) && /quiet/i.test(title) === quiet);
  const titlePool = titles.length > 0 ? titles : episode.titles.filter(usable);
  const title = fill(random.fork('title').pick(titlePool.length > 0 ? titlePool : episode.titles), slots).slice(0, TITLE_CHARS);

  const calm = sentencesOf(fill(episode.quietSummary, slots));
  const sentences = quiet ? calm : [fill(episode.summaryLead, slots), ...happenings.slice(0, SUMMARY_SENTENCES - 1)];
  // A day with few happenings is rounded off with the calm of an ordinary day.
  for (const filler of calm.slice(1)) if (sentences.length < SUMMARY_SENTENCES) sentences.push(filler);
  const summary = sentences.slice(0, SUMMARY_SENTENCES).join(' ').slice(0, SUMMARY_CHARS);

  const closers = input.storyline === null || subject.length === 0 ? episode.quietCliffhanger : episode.cliffhangers[input.storyline.type];
  const cliffhanger = fill(random.fork('cliffhanger').pick(closers), slots).slice(0, CLIFFHANGER_CHARS);
  return { title, summary, cliffhanger };
}
