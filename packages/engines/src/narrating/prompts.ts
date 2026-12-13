/**
 * The narrating and episode prompts (MODELORA.md 8.4, Appendix B). The model is told only what
 * rules wrote about a scene already decided: who is present, how each feels, and what happened.
 * No raw feed title ever enters a prompt (S4.31).
 */
import type { ChatMessage, EpisodeInput, SafetyRules, SceneBrief } from '@modelora/contracts';

export const NARRATING_SYSTEM = [
  'You write short spoken lines for villagers in the fictional village of Modelora.',
  'Each scene tells you who is present, how each feels, and what happened. Write what they would say.',
  'They are ordinary villagers. They never mention AI, models, prompts, or the real world.',
  'Do not state invented facts about real companies, products, or people. No real people\'s names.',
  'No URLs or markup. Two to four lines per scene, each at most 160 characters.',
  'Show the emotion through what is said. Do not name the emotion.',
  'Each scene gives the hour, the weather, and whether they are outdoors. Let these colour what is said when it fits: rain, snow, cold, the dark.',
].join('\n');

export const EPISODE_SYSTEM = [
  'You are the chronicler of the fictional village of Modelora.',
  "From the day's events, write a title of at most 8 words, a summary of exactly 5 sentences,",
  'and one closing sentence that leaves the given open storyline unresolved.',
  'Report only what the events say. Invent nothing.',
].join('\n');

/** The most happenings of a day that are sent for the episode text. */
const MAX_HAPPENINGS = 24;

/**
 * One narrating request: the fixed instruction with the narration rules of `rules/safety.json`,
 * and the scenes as a JSON array (8.4).
 */
export function narratingMessages(briefs: readonly SceneBrief[], safety: SafetyRules): ChatMessage[] {
  const scenes = briefs.map((brief) => ({
    sceneKey: brief.sceneKey,
    place: brief.place,
    verb: brief.verb,
    cause: brief.cause,
    hour: brief.hour,
    weather: brief.weather,
    outdoors: brief.outdoors,
    speakers: brief.speakers.map((speaker) => ({
      speakerId: speaker.id,
      name: speaker.name,
      house: speaker.house,
      job: speaker.job,
      emotion: speaker.emotion,
      emotionStrength: Math.round(speaker.emotionStrength),
      relationship: speaker.relationship,
      memory: speaker.memory,
    })),
  }));
  return [
    { role: 'system', content: [NARRATING_SYSTEM, ...safety.narrationRules].join('\n') },
    { role: 'user', content: JSON.stringify(scenes) },
  ];
}

/** One episode request: the day's happenings and the open storyline, as JSON. */
export function episodeMessages(input: Pick<EpisodeInput, 'date' | 'day' | 'happenings' | 'storyline' | 'storylineNames'>): ChatMessage[] {
  const storyline = input.storyline === null ? null : { type: input.storyline.type, stage: input.storyline.stage, about: input.storylineNames };
  return [
    { role: 'system', content: EPISODE_SYSTEM },
    { role: 'user', content: JSON.stringify({ day: input.day, date: input.date, events: input.happenings.slice(0, MAX_HAPPENINGS), openStoryline: storyline }) },
  ];
}
