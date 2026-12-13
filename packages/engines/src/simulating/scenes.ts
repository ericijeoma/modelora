/**
 * Step 11 of a tick (MODELORA.md 7.8): scene candidates, their scores, and the briefs the narrator
 * may be told. A brief holds only fields written by rules: names, jobs, emotions, labels, one
 * memory each, and the cause in one neutral sentence.
 */
import type { SceneBrief, SceneSpeaker, SimulationResult, Verb } from '@modelora/contracts';
import { hashValue } from '@modelora/utilities/random';

import { slots, subjectName } from './news.ts';
import { compareText, fillTemplate, need, pairKey, round2, truncate } from './support.ts';
import type { SceneDraft, Tick } from './tick.ts';
import { dominantEmotion, placeName, storylinesOf, strongestEmotion } from './world.ts';

const MAX_SPEAKERS = 4;
const CAUSE_CHARS = 300;

/** `3 L + 0.05 maxEmotion + 0.04 tension + 5 first meeting + 8 stage change - 4 times narrated today`, weights from the rules. */
export function sceneScore(tick: Tick, scene: { participantIds: readonly string[]; loudness: number; firstMeeting: boolean }): number {
  const weights = tick.rules.behavior.scene;
  const participants = scene.participantIds.map((id) => tick.citizen(id));
  const storylines = scene.participantIds.flatMap((id) => storylinesOf(tick.state, id));
  const maxEmotion = Math.max(0, ...participants.map((citizen) => strongestEmotion(citizen.emotions)));
  const tension = Math.max(0, ...storylines.map((storyline) => storyline.tension));
  const stageChanged = storylines.some((storyline) => tick.stageChanges.has(storyline.id));
  const [first, second] = scene.participantIds;
  const narrated = first !== undefined && second !== undefined ? (tick.state.narratedPairsToday[pairKey(first, second)] ?? 0) : 0;
  return round2(
    weights.loudness * scene.loudness +
      weights.maxEmotion * maxEmotion +
      weights.tension * tension +
      (scene.firstMeeting ? weights.firstMeeting : 0) +
      (stageChanged ? weights.stageChange : 0) -
      weights.repeatPenalty * narrated,
  );
}

/**
 * Registers a scene candidate, or adds participants to one already registered under the same key,
 * and returns it with its score.
 */
export function sceneFor(
  tick: Tick,
  scene: { placeId: string; verb: Verb; atMinute: number; participantIds: readonly string[]; loudness: number; signalId: string | null; firstMeeting: boolean; causes: readonly string[]; group?: boolean },
): SceneDraft {
  const members = scene.group === true ? 'gathering' : [...scene.participantIds].sort(compareText);
  const sceneKey = hashValue(['scene', tick.hourId, scene.placeId, scene.verb, members, scene.group === true ? 0 : scene.atMinute]);
  const score = sceneScore(tick, scene);
  const known = tick.scenes.find((draft) => draft.sceneKey === sceneKey);
  if (known !== undefined) {
    for (const id of scene.participantIds) if (!known.participantIds.includes(id)) known.participantIds.push(id);
    for (const cause of scene.causes) if (!known.causes.includes(cause)) known.causes.push(cause);
    known.score = Math.max(known.score, score);
    known.loudness = Math.max(known.loudness, scene.loudness);
    known.signalId ??= scene.signalId;
    return { ...known, participantIds: [...known.participantIds], causes: [...known.causes], score };
  }
  const draft: SceneDraft = {
    sceneKey,
    placeId: scene.placeId,
    verb: scene.verb,
    atMinute: scene.atMinute,
    participantIds: [...scene.participantIds],
    loudness: scene.loudness,
    score,
    signalId: scene.signalId,
    causes: [...scene.causes],
  };
  tick.scenes.push(draft);
  // The caller gets its own copy: the registered candidate changes as others join it.
  return { ...draft, participantIds: [...draft.participantIds], causes: [...draft.causes] };
}

function speaker(tick: Tick, id: string, otherId: string | undefined, signalId: string | null): SceneSpeaker {
  const citizen = tick.citizen(id);
  const emotion = dominantEmotion(citizen.emotions, tick.rules.behavior.moodReport.dominantAt);
  type Memory = (typeof citizen.memories)[number];
  // A memory of the news being talked about comes first, then one of the other speaker.
  const ofTheNews = (memory: Memory): number => Number(signalId !== null && memory.signalId === signalId);
  const ofTheOther = (memory: Memory): number => Number(otherId !== undefined && memory.aboutId === otherId);
  const about = [...citizen.memories].sort((a, b) => ofTheNews(b) - ofTheNews(a) || ofTheOther(b) - ofTheOther(a) || b.strength - a.strength || compareText(a.id, b.id))[0];
  return {
    id,
    name: citizen.displayName,
    house: need(tick.state.houses[citizen.houseId], `house "${citizen.houseId}"`).name,
    job: citizen.job,
    emotion,
    emotionStrength: emotion === null ? 0 : round2(citizen.emotions[emotion]),
    relationship: otherId === undefined ? null : (citizen.relationships[otherId]?.label ?? 'stranger'),
    memory: about?.what ?? null,
  };
}

function brief(tick: Tick, draft: SceneDraft): SceneBrief {
  // The most moved speak first, at most four.
  const speakerIds = [...draft.participantIds]
    .sort((a, b) => strongestEmotion(tick.citizen(b).emotions) - strongestEmotion(tick.citizen(a).emotions) || compareText(a, b))
    .slice(0, MAX_SPEAKERS);
  const [firstId, secondId] = speakerIds;
  const item = draft.signalId === null ? undefined : tick.state.news[draft.signalId];
  const place = placeName(tick.state, draft.placeId);
  const actor = firstId === undefined ? 'someone' : tick.citizen(firstId).displayName;
  const partner = secondId === undefined ? 'someone' : tick.citizen(secondId).displayName;
  const cause =
    item === undefined
      ? fillTemplate(need(tick.rules.templates.captions[draft.verb][0], `a caption for ${draft.verb}`), slots({ actor, partner, place }))
      : fillTemplate(tick.rules.templates.causes[item.kind], slots({ actor, partner, place, subject: subjectName(tick, item.subjectId), summary: item.summary }));
  return {
    sceneKey: draft.sceneKey,
    place,
    verb: draft.verb,
    speakers: speakerIds.map((id) => speaker(tick, id, speakerIds.find((other) => other !== id), draft.signalId)),
    cause: truncate(cause, CAUSE_CHARS),
    hour: tick.hour,
    weather: tick.state.weather,
    outdoors: tick.geometry(draft.placeId).form === 'ground',
  };
}

/** Every scene candidate of the hour, highest score first. */
export function buildScenes(tick: Tick): SimulationResult['scenes'] {
  return [...tick.scenes]
    .sort((a, b) => b.score - a.score || compareText(a.sceneKey, b.sceneKey))
    .map((draft) => ({
      brief: brief(tick, draft),
      score: draft.score,
      loudness: draft.loudness,
      placeId: draft.placeId,
      atMinute: draft.atMinute,
      participantIds: [...draft.participantIds].sort(compareText),
      causes: [...draft.causes],
    }));
}
