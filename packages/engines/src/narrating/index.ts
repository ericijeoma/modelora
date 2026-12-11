/**
 * The Narrating engine (MODELORA.md 8.4, 5.9): writes lines for scenes already decided, and the
 * title, summary and cliffhanger of a closed day.
 *
 * The model never decides what happens. Its every line is checked against the scene it was written
 * for and passed through the output filter; whatever fails is replaced by a template line, so a
 * scene always gets lines. The engine reaches the outside only through Model access (R5).
 */
import { EpisodeReplySchema } from '@modelora/contracts';
import type { EpisodeText, ModelAccess, NarratedScene, Narration, NarratingEngine, Rules, SceneBrief, SceneLine } from '@modelora/contracts';
import { z } from 'zod';

import { filterLine, filterText } from './filter.ts';
import { episodeMessages, narratingMessages } from './prompts.ts';
import { lineCount, sentencesOf, templateEpisode, templateLine, templateLines } from './templates.ts';

const MAX_LINES = 4;
const TITLE_WORDS = 8;
const SUMMARY_SENTENCES = 5;
/** The length limits of the episode form (`EpisodeReplySchema`). */
const TITLE_CHARS = 80;
const SUMMARY_CHARS = 900;
const CLIFFHANGER_CHARS = 240;

/**
 * The form the model must fill in, as it is sent and first checked: the fields and types of
 * `NarratingReplySchema` without its limits. Each line is then judged on its own, so one bad line
 * costs one line, not the whole hour.
 */
export const NarrationBatchSchema = z.strictObject({
  scenes: z.array(
    z.strictObject({
      sceneKey: z.string(),
      lines: z.array(z.strictObject({ speakerId: z.string(), text: z.string() })),
    }),
  ),
});
type ModelScene = z.infer<typeof NarrationBatchSchema>['scenes'][number];

/**
 * The lines of one scene: the model's where they pass, a template line in the place of each that
 * does not. A line passes when its speaker is in the scene and the output filter accepts its text.
 */
export function linesFor(brief: SceneBrief, written: ModelScene | undefined, rules: Rules, seed: string): { lines: SceneLine[]; fromModel: number } {
  const speakers = new Set(brief.speakers.map((speaker) => speaker.id));
  const offered = (written?.lines ?? []).slice(0, MAX_LINES);
  const wanted = Math.max(lineCount(brief), Math.min(offered.length, MAX_LINES));
  const lines: SceneLine[] = [];
  let fromModel = 0;
  for (let index = 0; index < wanted; index += 1) {
    const line = offered[index];
    const verdict = line === undefined || !speakers.has(line.speakerId) ? null : filterLine(line.text, rules.safety);
    if (line !== undefined && verdict?.ok === true) {
      lines.push({ speakerId: line.speakerId, text: verdict.text });
      fromModel += 1;
    } else {
      lines.push(templateLine(brief, index, rules, seed, lines.map((kept) => kept.text)));
    }
  }
  return { lines, fromModel };
}

function fromTemplates(briefs: readonly SceneBrief[], rules: Rules, seed: string): NarratedScene[] {
  return briefs.map((brief) => ({ sceneKey: brief.sceneKey, lines: templateLines(brief, rules, seed), source: 'template', modelId: null }));
}

/** Whether the model's episode text may be used: clean, a title of at most 8 words, a summary of exactly 5 sentences. */
export function episodeProblem(reply: { title: string; summary: string; cliffhanger: string }, rules: Rules): string | null {
  const parts = [
    ['title', reply.title, TITLE_CHARS],
    ['summary', reply.summary, SUMMARY_CHARS],
    ['cliffhanger', reply.cliffhanger, CLIFFHANGER_CHARS],
  ] as const;
  for (const [name, text, maxChars] of parts) {
    const verdict = filterText(text, rules.safety, maxChars);
    if (!verdict.ok) return `the ${name} has ${verdict.reason}`;
  }
  if (reply.title.trim().split(/\s+/).length > TITLE_WORDS) return `the title has more than ${String(TITLE_WORDS)} words`;
  const sentences = sentencesOf(reply.summary).length;
  if (sentences !== SUMMARY_SENTENCES) return `the summary has ${String(sentences)} sentences, not ${String(SUMMARY_SENTENCES)}`;
  return null;
}

export function createNarratingEngine(access: { model: ModelAccess }): NarratingEngine {
  const { model } = access;

  return {
    async narrateScenes({ briefs, rules, seed, useModel }): Promise<Narration> {
      if (briefs.length === 0) return { scenes: [], degradations: [] };
      // Hours being caught up, and hours the budget cannot cover, are told from templates alone (7.9).
      if (!useModel) return { scenes: fromTemplates(briefs, rules, seed), degradations: [] };
      const outcome = await model.complete('narrating', narratingMessages(briefs, rules.safety), { name: 'scene_lines', schema: NarrationBatchSchema });
      if (!outcome.ok) return { scenes: fromTemplates(briefs, rules, seed), degradations: outcome.degradations };

      const written = new Map<string, ModelScene>();
      // A second scene under the same key is ignored; a scene under a key that was not sent is never looked up.
      for (const scene of outcome.value.scenes) if (!written.has(scene.sceneKey)) written.set(scene.sceneKey, scene);
      const scenes = briefs.map((brief): NarratedScene => {
        const { lines, fromModel } = linesFor(brief, written.get(brief.sceneKey), rules, seed);
        return { sceneKey: brief.sceneKey, lines, source: fromModel > 0 ? 'model' : 'template', modelId: fromModel > 0 ? outcome.modelId : null };
      });
      return { scenes, degradations: outcome.degradations };
    },

    async closeEpisode(input): Promise<EpisodeText> {
      const template = (): EpisodeText => ({ ...templateEpisode(input), source: 'template', modelId: null, degradations: [] });
      if (!input.useModel) return template();
      const outcome = await model.complete('episode', episodeMessages(input), { name: 'episode', schema: EpisodeReplySchema });
      if (!outcome.ok) return { ...template(), degradations: outcome.degradations };
      // The text of a day is all the model's or all the templates': a half-and-half episode reads badly.
      if (episodeProblem(outcome.value, input.rules) !== null) return { ...template(), degradations: outcome.degradations };
      const tidy = (text: string): string => text.replace(/\s+/g, ' ').trim();
      return { title: tidy(outcome.value.title), summary: tidy(outcome.value.summary), cliffhanger: tidy(outcome.value.cliffhanger), source: 'model', modelId: outcome.modelId, degradations: outcome.degradations };
    },
  };
}

export { filterLine } from './filter.ts';
export { templateLines } from './templates.ts';
