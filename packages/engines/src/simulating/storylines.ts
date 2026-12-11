/**
 * Step 9 of a tick (MODELORA.md 5.9, 7.7): storylines open, advance and close.
 *
 * The clock part runs before citizens act, so a change of stage counts toward the scenes of the
 * same hour (7.8). Tension gained from what citizens did is added after they have acted.
 */
import { BOUNDS, SIGNAL_KINDS, hoursBetween } from '@modelora/contracts';
import type { Citizen, NewEvent, Storyline, StorylineType } from '@modelora/contracts';

import { impliedFame } from './calendar.ts';
import { isInTown } from './fold.ts';
import { closeStoryline, openStoryline, startFollowUps } from './happenings.ts';
import { tell } from './news.ts';
import { compareText, need, pairKey, sortedKeys } from './support.ts';
import type { Tick } from './tick.ts';

/** Types whose subjects must be citizens living in town for the story to go on. */
const NEEDS_LIVING_SUBJECTS: ReadonlySet<StorylineType> = new Set(['newcomer', 'rivalry', 'feud', 'ambition', 'mentorship', 'decline']);

function openStorylines(tick: Tick): Storyline[] {
  return sortedKeys(tick.state.storylines).map((id) => need(tick.state.storylines[id], 'storyline'));
}

/** Why a storyline is over, or null while it goes on. */
export function endingOf(tick: Tick, storyline: Storyline): string | null {
  const { state } = tick;
  const rule = tick.rules.storylines.types[storyline.type];
  const subjects = storyline.subjectIds.map((id) => state.citizens[id]);
  const protagonist = subjects[0];
  if (storyline.type === 'illness') {
    if (protagonist === undefined || protagonist.status === 'dead') return 'died';
    if (protagonist.status === 'alive') return 'recovered';
  }
  if (storyline.type === 'rumor' && (storyline.anchorId === null || !(storyline.anchorId in state.rumors))) return 'faded';
  if (NEEDS_LIVING_SUBJECTS.has(storyline.type) && subjects.some((subject) => subject === undefined || !isInTown(subject))) return 'left';
  if (storyline.type === 'ambition' && protagonist?.ambition?.kind !== storyline.anchorId) return 'moved_on';
  if ((storyline.type === 'rivalry' || storyline.type === 'mentorship') && subjects[0]?.job !== subjects[1]?.job) return 'parted';
  if (rule.closeAtTension !== null && storyline.tension <= rule.closeAtTension) return 'cooled';
  return null;
}

/** The rulebook follow-ups a storyline carries: those of the signal kind that opened it. */
function followUpsOf(tick: Tick, storyline: Storyline): { followUps: Tick['rules']['rulebook']['signals']['death']['followUps'] } | null {
  const anchored = storyline.anchorId === null ? undefined : tick.state.news[storyline.anchorId]?.kind;
  const kind = anchored ?? SIGNAL_KINDS.find((candidate) => tick.rules.rulebook.signals[candidate].opensStoryline === storyline.type && tick.rules.rulebook.signals[candidate].followUps.length > 0);
  return kind === undefined ? null : { followUps: tick.rules.rulebook.signals[kind].followUps };
}

/** The clock part: paced follow-ups that fall due, endings, and changes of stage. */
export function runStorylineClock(tick: Tick): void {
  for (const listed of openStorylines(tick)) {
    let storyline = listed;
    const cause = [tick.dayCause];

    if (storyline.dueHour !== null && hoursBetween(storyline.dueHour, tick.hourId) >= 0) {
      const first = tick.state.citizens[need(storyline.subjectIds[0], 'a storyline subject')];
      const subject = { ids: storyline.subjectIds, houseId: first?.houseId ?? null, homeId: first?.homeId ?? null };
      const carried = followUpsOf(tick, storyline);
      const dueHour = carried === null ? null : startFollowUps(tick, carried.followUps, storyline.openedHour, subject, cause);
      tick.emit('storyline.advanced', { storylineId: storyline.id, stage: storyline.stage, previousStage: storyline.stage, tension: storyline.tension, dueHour }, { causes: cause });
      storyline = need(tick.state.storylines[storyline.id], 'storyline');
      // A funeral is public: the whole town learns of the death when it begins.
      if (storyline.type === 'mourning' && storyline.anchorId !== null && storyline.anchorId in tick.state.news) {
        tell(tick, storyline.anchorId, tick.townsfolk().map((citizen) => citizen.id), { id: null, placeId: tick.fixedPlace('graveyard') });
      }
    }

    const ending = endingOf(tick, storyline);
    if (ending !== null) {
      closeStoryline(tick, storyline.id, ending, cause);
      continue;
    }

    const { stages } = tick.rules.storylines.types[storyline.type];
    const found = stages.findIndex((stage) => stage.name === storyline.stage);
    // A stage the rules no longer name is treated as the last one.
    const index = found === -1 ? stages.length - 1 : found;
    const stage = need(stages[index], 'a storyline stage');
    const next = stages[index + 1];
    const inStage = hoursBetween(storyline.stageHour, tick.hourId);
    const advance = (to: string): void => {
      tick.emit('storyline.advanced', { storylineId: storyline.id, stage: to, previousStage: storyline.stage, tension: storyline.tension, dueHour: storyline.dueHour }, { causes: cause });
      tick.stageChanges.add(storyline.id);
    };
    if (next === undefined) {
      if (inStage >= stage.minHours) closeStoryline(tick, storyline.id, 'ran_its_course', cause);
      continue;
    }
    const last = need(stages.at(-1), 'a last stage');
    if (storyline.type === 'election' && tick.state.election?.id !== storyline.anchorId) {
      // The vote is over: the story moves straight to its last stage.
      advance(last.name);
      continue;
    }
    const early = stage.advanceAtTension !== null && storyline.tension >= stage.advanceAtTension;
    if (storyline.type === 'feud' && next.name === last.name) {
      // A feud ends in reconciliation only after a climax, or after a long quiet (7.7).
      const quietHours = hoursBetween(storyline.tensionGainHour, tick.hourId);
      if (early || quietHours >= tick.rules.behavior.stabilisers.feudReconcileDays * 24) advance(next.name);
      continue;
    }
    if (early || inStage >= stage.minHours) advance(next.name);
  }
}

/** How many of this hour's events bear on a storyline (5.9). */
export function relatedEvents(tick: Tick, storyline: Storyline, hourEvents: readonly NewEvent[]): number {
  const subjects = new Set(storyline.subjectIds);
  const protagonist = tick.state.citizens[need(storyline.subjectIds[0], 'a storyline subject')];
  const rumor = storyline.type === 'rumor' && storyline.anchorId !== null ? tick.state.rumors[storyline.anchorId] : undefined;
  let count = 0;
  for (const event of hourEvents) {
    if (event.type === 'gossip.spread') {
      if (event.payload.signalId === rumor?.signalId) count += 1;
      continue;
    }
    if (event.type === 'citizen.standing_changed') {
      if (storyline.type === 'decline' && subjects.has(event.payload.citizenId)) count += 1;
      continue;
    }
    if (event.type !== 'action.performed') continue;
    const { citizenId, partnerId, verb, driver } = event.payload;
    // The partner's half of a shared action is not counted twice.
    if (driver === 'event' && partnerId !== null) continue;
    switch (storyline.type) {
      case 'rivalry':
      case 'feud':
      case 'mentorship':
        if (subjects.has(citizenId) && partnerId !== null && subjects.has(partnerId)) count += 1;
        break;
      case 'ambition':
        if (citizenId === protagonist?.id && protagonist.ambition !== null && tick.rules.behavior.ambitions[protagonist.ambition.kind].verbs.includes(verb)) count += 1;
        break;
      case 'newcomer':
      case 'illness':
        if (partnerId !== null && (subjects.has(citizenId) || subjects.has(partnerId))) count += 1;
        break;
      case 'decline':
        break;
      case 'election':
        if (subjects.has(citizenId) && (verb === 'talk' || verb === 'perform')) count += 1;
        break;
      case 'mourning':
        if (verb === 'mourn') count += 1;
        break;
      case 'festival':
        if (verb === 'celebrate') count += 1;
        break;
      case 'rumor':
        break;
    }
  }
  return count;
}

/** Tension rises with what happened this hour. A rise is recorded when it is large enough to tell (5.9). */
export function gainTension(tick: Tick, hourEvents: readonly NewEvent[]): void {
  const { tensionStep, types } = tick.rules.storylines;
  for (const storyline of openStorylines(tick)) {
    const rule = types[storyline.type];
    const gain = Math.min(BOUNDS.tension.max - storyline.tension, relatedEvents(tick, storyline, hourEvents) * rule.gainPerEvent);
    const threshold = rule.stages.find((stage) => stage.name === storyline.stage)?.advanceAtTension ?? null;
    const crosses = threshold !== null && storyline.tension < threshold && storyline.tension + gain >= threshold;
    // Reaching the ceiling is always worth telling, however small the last step.
    const peaks = storyline.tension + gain >= BOUNDS.tension.max;
    if (gain <= 0 || (gain < tensionStep && !crosses && !peaks)) continue;
    tick.emit('storyline.advanced', { storylineId: storyline.id, stage: storyline.stage, previousStage: storyline.stage, tension: storyline.tension + gain, dueHour: storyline.dueHour }, { causes: [tick.dayCause] });
  }
}

/** Storylines that grow out of how citizens stand with each other. Looked for once a day. */
export function openEmergentStorylines(tick: Tick): void {
  const { types } = tick.rules.storylines;
  const town = tick.townsfolk().filter((citizen) => citizen.status === 'alive');
  const affinity = (from: Citizen, to: Citizen): number => from.relationships[to.id]?.affinity ?? 0;
  const cause = [tick.dayCause];

  const pairs: { first: Citizen; second: Citizen }[] = [];
  town.forEach((first, index) => {
    for (const second of town.slice(index + 1)) pairs.push({ first, second });
  });

  const feudAt = need(types.feud.opensWhen.affinityAtMost, 'storylines.feud.opensWhen.affinityAtMost');
  for (const { first, second } of pairs) {
    if (Math.min(affinity(first, second), affinity(second, first)) <= feudAt) openStoryline(tick, { type: 'feud', subjectIds: [first.id, second.id], anchorId: null }, cause);
  }

  const fameGap = need(types.rivalry.opensWhen.fameGap, 'storylines.rivalry.opensWhen.fameGap');
  const coolBelow = need(types.rivalry.opensWhen.affinityBelow, 'storylines.rivalry.opensWhen.affinityBelow');
  const rivals = pairs
    .filter(({ first, second }) => first.job !== null && first.job === second.job)
    .filter(({ first, second }) => Math.abs(first.standing.fame - second.standing.fame) <= fameGap && affinity(first, second) < coolBelow && affinity(second, first) < coolBelow)
    .sort((a, b) => Math.abs(a.first.standing.fame - a.second.standing.fame) - Math.abs(b.first.standing.fame - b.second.standing.fame) || compareText(pairKey(a.first.id, a.second.id), pairKey(b.first.id, b.second.id)));
  for (const { first, second } of rivals) openStoryline(tick, { type: 'rivalry', subjectIds: [first.id, second.id], anchorId: null }, cause);

  const skillGap = need(types.mentorship.opensWhen.skillGap, 'storylines.mentorship.opensWhen.skillGap');
  const warmFrom = need(types.mentorship.opensWhen.affinityAtLeast, 'storylines.mentorship.opensWhen.affinityAtLeast');
  for (const { first, second } of pairs) {
    if (first.job === null || first.job !== second.job) continue;
    if (Math.abs(first.standing.skill - second.standing.skill) < skillGap || affinity(first, second) < warmFrom || affinity(second, first) < warmFrom) continue;
    const [mentor, apprentice] = first.standing.skill >= second.standing.skill ? [first, second] : [second, first];
    openStoryline(tick, { type: 'mentorship', subjectIds: [mentor.id, apprentice.id], anchorId: null }, cause);
  }

  const fameDrop = need(types.decline.opensWhen.fameDrop, 'storylines.decline.opensWhen.fameDrop');
  const fading = town
    .map((citizen) => ({ citizen, drop: citizen.standing.fame - impliedFame(tick, citizen.id) }))
    .filter((entry) => entry.drop >= fameDrop)
    .sort((a, b) => b.drop - a.drop || compareText(a.citizen.id, b.citizen.id));
  for (const { citizen } of fading) openStoryline(tick, { type: 'decline', subjectIds: [citizen.id], anchorId: null }, cause);
}
