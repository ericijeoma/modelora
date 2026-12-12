/**
 * Steps 8 to 10 of a tick (MODELORA.md 7.1): relationship labels, shown moods, ambitions, and the
 * town mood. Each is announced only when it has changed enough to tell (9.2).
 */
import { BOUNDS, EMOTIONS } from '@modelora/contracts';
import type { AmbitionState, Citizen, Emotions, RelationshipLabel } from '@modelora/contracts';

import { ambitionObstacle, ambitionProgress, chooseAmbition } from './citizens.ts';
import { closeStoryline, openStoryline } from './happenings.ts';
import { rescoreJob } from './signals.ts';
import { compareText, need, round2, sortedKeys } from './support.ts';
import type { Tick } from './tick.ts';
import { dominantEmotion, festivalActive, mentorshipRole, relationshipLabel, townMoodOf } from './world.ts';

/** A `relationship.changed` for every relationship whose label no longer fits (5.2, 9.2). */
export function updateRelationshipLabels(tick: Tick): void {
  const rules = tick.rules.behavior.relationships;
  const mentoring = Object.values(tick.state.storylines).some((storyline) => storyline.type === 'mentorship');
  for (const citizen of tick.townsfolk()) {
    // Nearly every label still fits, every hour: only the few that do not are put in id order.
    const outdated: { otherId: string; label: RelationshipLabel; previous: RelationshipLabel }[] = [];
    for (const [otherId, relationship] of Object.entries(citizen.relationships)) {
      const other = tick.state.citizens[otherId];
      const label = relationshipLabel(
        relationship,
        { sameHouse: other?.houseId === citizen.houseId, role: mentoring ? mentorshipRole(tick.state, citizen.id, otherId) : null },
        rules,
      );
      if (label !== relationship.label) outdated.push({ otherId, label, previous: relationship.label });
    }
    outdated.sort((a, b) => compareText(a.otherId, b.otherId));
    for (const { otherId, label, previous } of outdated) tick.emit('relationship.changed', { fromId: citizen.id, toId: otherId, label, previous }, { causes: [tick.dayCause] });
  }
}

/** Whether a citizen's emotions differ enough from the last announced ones to be announced again (9.2). */
export function moodMoved(citizen: Pick<Citizen, 'emotions' | 'shownMood'>, report: { minChange: number; dominantAt: number }): boolean {
  if (dominantEmotion(citizen.emotions, report.dominantAt) !== citizen.shownMood.dominant) return true;
  return EMOTIONS.some((emotion) => Math.abs(citizen.emotions[emotion] - citizen.shownMood.emotions[emotion]) >= report.minChange);
}

export function updateShownMoods(tick: Tick): void {
  const report = tick.rules.behavior.moodReport;
  for (const citizen of tick.townsfolk()) {
    if (!moodMoved(citizen, report)) continue;
    const emotions = Object.fromEntries(EMOTIONS.map((emotion) => [emotion, round2(citizen.emotions[emotion])])) as Emotions;
    tick.emit('mood.changed', { citizenId: citizen.id, dominant: dominantEmotion(citizen.emotions, report.dominantAt), emotions }, { causes: [tick.dayCause] });
  }
}

function closeAmbitionStory(tick: Tick, citizenId: string, outcome: string, cause: string): void {
  for (const id of sortedKeys(tick.state.storylines)) {
    const storyline = need(tick.state.storylines[id], 'storyline');
    if (storyline.type === 'ambition' && storyline.subjectIds[0] === citizenId) closeStoryline(tick, id, outcome, [cause]);
  }
}

/** A citizen without an ambition is given the one that fits them best, if any is left. */
function assignAmbition(tick: Tick, citizen: Citizen): void {
  const first = chooseAmbition(citizen, tick.state, tick.rules);
  if (first !== null) tick.emit('citizen.ambition_set', { citizenId: citizen.id, ambition: first, reason: 'assigned' }, { causes: [tick.dayCause] });
}

/** An ambition ends, fulfilled or made impossible: its story closes and another ambition takes its place. */
function replaceAmbition(tick: Tick, citizen: Citizen, held: AmbitionState, reason: 'achieved' | 'impossible'): void {
  const fulfilled = reason === 'achieved';
  const ended = tick.emit(
    'citizen.ambition_set',
    { citizenId: citizen.id, ambition: { ...held, progress: fulfilled ? BOUNDS.progress.max : held.progress }, reason },
    { causes: [tick.dayCause] },
  );
  closeAmbitionStory(tick, citizen.id, fulfilled ? 'achieved' : 'abandoned', ended.id);
  const next = chooseAmbition(tick.citizen(citizen.id), tick.state, tick.rules, held.kind);
  if (next !== null) tick.emit('citizen.ambition_set', { citizenId: citizen.id, ambition: next, reason: 'assigned' }, { causes: [ended.id] });
}

/** Measures the progress of a held ambition: it ends, or its progress is announced and its story may open. */
function reviewAmbition(tick: Tick, citizen: Citizen, held: AmbitionState, storyFrom: number): void {
  const obstacle = ambitionObstacle(citizen, held.kind, held.targetId, tick.state, tick.rules);
  const progress = obstacle === null ? ambitionProgress(citizen, held, tick.state, tick.rules) : held.progress;
  const fulfilled = obstacle === null && progress >= BOUNDS.progress.max;
  if (obstacle !== null || fulfilled) {
    // Already recorded as fulfilled, with nothing new to want: leave it be.
    const alreadyRecorded = fulfilled && held.progress >= BOUNDS.progress.max;
    if (!alreadyRecorded) replaceAmbition(tick, citizen, held, fulfilled ? 'achieved' : 'impossible');
    return;
  }
  if (Math.abs(progress - held.progress) >= tick.rules.behavior.ambitionProgressStep) {
    tick.emit('citizen.ambition_set', { citizenId: citizen.id, ambition: { ...held, progress }, reason: 'progress' }, { causes: [tick.dayCause] });
  }
  if (progress >= storyFrom) openStoryline(tick, { type: 'ambition', subjectIds: [citizen.id], anchorId: held.kind }, [tick.dayCause]);
}

/** Ambitions: progress is measured, an ambition fulfilled or made impossible gives way to a new one (5.8). */
export function updateAmbitions(tick: Tick): void {
  const storyFrom = need(tick.rules.storylines.types.ambition.opensWhen.progressAtLeast, 'storylines.ambition.opensWhen.progressAtLeast');
  for (const listed of tick.townsfolk()) {
    const citizen = tick.citizen(listed.id);
    if (citizen.ambition === null) assignAmbition(tick, citizen);
    else reviewAmbition(tick, citizen, citizen.ambition, storyFrom);
  }
}

/** Step 10: the town mood, from everyone's emotions (7.6). */
export function updateTownMood(tick: Tick): void {
  const living = Object.values(tick.state.citizens).filter((citizen) => citizen.status !== 'dead' && citizen.residence === 'town');
  const { mood, fractions } = townMoodOf(living, festivalActive(tick.state), tick.rules.behavior.townMood);
  if (mood === tick.state.townMood) return;
  const rounded = { grief: round2(fractions.grief), anger: round2(fractions.anger), fear: round2(fractions.fear), joy: round2(fractions.joy), envy: round2(fractions.envy) };
  tick.emit('town.mood_changed', { mood, previous: tick.state.townMood, fractions: rounded }, { causes: [tick.dayCause] });
}

/** Once a day, citizens without work take any position that has come free (5.6). */
export function fillVacancies(tick: Tick): void {
  for (const citizen of tick.townsfolk()) if (citizen.job === null) rescoreJob(tick, citizen.id, [tick.dayCause]);
}
