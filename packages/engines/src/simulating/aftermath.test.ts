// Steps 8 to 10 of a tick: labels, shown moods, ambitions and the town mood. Also scene scoring (S4.17)
// and the helpers several steps share.
import { addHours, dayNumber, previousHour } from '@modelora/contracts';
import type { Citizen, NewsItem, PayloadOf, Rules, VillageState } from '@modelora/contracts';
import { foundedVillage, rulesWith, sampleHash, shippedRules } from '@modelora/testkit';
import { describe, expect, it } from 'vitest';

import { fillVacancies, moodMoved, updateAmbitions, updateRelationshipLabels, updateShownMoods, updateTownMood } from './aftermath.ts';
import { runCalendar } from './calendar.ts';
import { changedValue, followUpHour, resolvePlace, setStanding, startCalendarEvent, startFollowUps } from './happenings.ts';
import { buildScenes, sceneFor, sceneScore } from './scenes.ts';
import { SimulationError, clamp, compareText, fillTemplate, need, pairKey, round2, sortedKeys, truncate } from './support.ts';
import { Tick } from './tick.ts';

const rules = shippedRules();
const DAY_EVENT = sampleHash(0xda);
const HOUR = '2026-12-14T10';
const HERO = 'stonegate.ember.1';
const RIVAL = 'windmere.flint.1';
const OTHER = 'riverhall.ember.1';
const CALM = { joy: 0, pride: 0, envy: 0, fear: 0, sadness: 0, anger: 0, shame: 0, grief: 0 };

function withCitizen(state: VillageState, id: string, change: Partial<Citizen>): VillageState {
  return { ...state, citizens: { ...state.citizens, [id]: { ...state.citizens[id]!, ...change } } };
}

function everyone(state: VillageState, change: Partial<Citizen>): VillageState {
  let changed = state;
  for (const id of Object.keys(state.citizens)) changed = withCitizen(changed, id, change);
  return changed;
}

function stage(change: (state: VillageState) => VillageState = (state) => state, hourId = HOUR, using: Rules = rules): Tick {
  const village = foundedVillage(8);
  const last = previousHour(hourId);
  const tick = new Tick(change({ ...village, clock: { ...village.clock, hourId: last, day: dayNumber(village.clock.foundingHour, last), dayEventId: DAY_EVENT } }), using, hourId, 'seed');
  runCalendar(tick);
  return tick;
}

function produced<T extends 'relationship.changed' | 'mood.changed' | 'citizen.ambition_set' | 'town.mood_changed' | 'storyline.closed' | 'storyline.opened' | 'citizen.job_changed'>(tick: Tick, run: (tick: Tick) => void, type: T): PayloadOf<T>[] {
  const from = tick.events.length;
  run(tick);
  return tick.events.slice(from).filter((event) => event.type === type).map((event) => event.payload as PayloadOf<T>);
}

describe('relationship labels (step 8)', () => {
  const regard = (affinity: number, label: Citizen['relationships'][string]['label'], met = true) => ({ relationships: { [OTHER]: { affinity, trust: 50, label, met } } });

  it('announces a label only when it changes (9.2)', () => {
    const friendly = stage((state) => withCitizen(everyone(state, { relationships: {} }), HERO, regard(35, 'acquaintance')));
    expect(produced(friendly, updateRelationshipLabels, 'relationship.changed')).toEqual([{ fromId: HERO, toId: OTHER, label: 'friend', previous: 'acquaintance' }]);
    expect(friendly.citizen(HERO).relationships[OTHER]?.label).toBe('friend');
    expect(friendly.events.at(-1)?.causes).toEqual([DAY_EVENT]);
    // A second look finds nothing new.
    expect(produced(friendly, updateRelationshipLabels, 'relationship.changed')).toEqual([]);
    const settled = stage((state) => withCitizen(everyone(state, { relationships: {} }), HERO, regard(35, 'friend')));
    expect(produced(settled, updateRelationshipLabels, 'relationship.changed')).toEqual([]);
  });

  it('follows affinity down as well as up, and knows housemates as kin', () => {
    const soured = stage((state) => withCitizen(everyone(state, { relationships: {} }), HERO, regard(-65, 'friend')));
    expect(produced(soured, updateRelationshipLabels, 'relationship.changed')).toEqual([{ fromId: HERO, toId: OTHER, label: 'enemy', previous: 'friend' }]);
    const kin = stage((state) => withCitizen(everyone(state, { relationships: {} }), HERO, { relationships: { 'stonegate.flint.1': { affinity: 0, trust: 50, label: 'acquaintance', met: true } } }));
    expect(produced(kin, updateRelationshipLabels, 'relationship.changed')).toEqual([{ fromId: HERO, toId: 'stonegate.flint.1', label: 'kin', previous: 'acquaintance' }]);
    // The founders start as kin of their housemates, correctly labelled: nothing to announce.
    expect(produced(stage(), updateRelationshipLabels, 'relationship.changed')).toEqual([]);
    // Someone only heard of, who has since left the village, is still a stranger and not kin.
    const gone = stage((state) => withCitizen(everyone(state, { relationships: {} }), HERO, { relationships: { 'nobody.at.all': { affinity: 0, trust: 0, label: 'acquaintance', met: false } } }));
    expect(produced(gone, updateRelationshipLabels, 'relationship.changed')).toEqual([{ fromId: HERO, toId: 'nobody.at.all', label: 'stranger', previous: 'acquaintance' }]);
  });
});

describe('shown moods (9.2)', () => {
  const report = rules.behavior.moodReport;
  const shown = (dominant: Citizen['shownMood']['dominant'], emotions: Partial<typeof CALM> = {}) => ({ dominant, emotions: { ...CALM, ...emotions } });

  it('counts a mood as moved when the dominant emotion changes or an emotion moves by 10 or more', () => {
    expect(moodMoved({ emotions: CALM, shownMood: shown(null) }, report)).toBe(false);
    expect(moodMoved({ emotions: { ...CALM, joy: 9.9 }, shownMood: shown(null) }, report)).toBe(false);
    expect(moodMoved({ emotions: { ...CALM, joy: 10 }, shownMood: shown(null) }, report)).toBe(true);
    expect(moodMoved({ emotions: { ...CALM, joy: 40 }, shownMood: shown('joy', { joy: 49.9 }) }, report)).toBe(false);
    expect(moodMoved({ emotions: { ...CALM, joy: 40 }, shownMood: shown('joy', { joy: 50 }) }, report)).toBe(true);
    // The dominant emotion is the strongest at 30 or more: crossing that line is a change even for a small step.
    expect(moodMoved({ emotions: { ...CALM, joy: 31 }, shownMood: shown(null, { joy: 29 }) }, report)).toBe(true);
    expect(moodMoved({ emotions: { ...CALM, joy: 29 }, shownMood: shown('joy', { joy: 31 }) }, report)).toBe(true);
    expect(moodMoved({ emotions: { ...CALM, joy: 40, envy: 41 }, shownMood: shown('joy', { joy: 40, envy: 39 }) }, report)).toBe(true);
    expect(moodMoved({ emotions: { ...CALM, grief: 80 }, shownMood: shown('grief', { grief: 80, shame: 9 }) }, report)).toBe(false);
  });

  it('emits mood.changed for those whose mood moved, with the dominant emotion and all eight values', () => {
    const tick = stage((state) => withCitizen(everyone(state, { emotions: CALM, shownMood: shown(null) }), HERO, { emotions: { ...CALM, grief: 71.2345, joy: 5 } }));
    const changes = produced(tick, updateShownMoods, 'mood.changed');
    // One hour of fading has passed since the state was set: grief keeps 0.9971 of itself, joy 0.9715.
    expect(changes).toEqual([{ citizenId: HERO, dominant: 'grief', emotions: { ...CALM, grief: 71.03, joy: 4.86 } }]);
    expect(tick.citizen(HERO).shownMood).toEqual(changes[0] === undefined ? null : { dominant: changes[0].dominant, emotions: changes[0].emotions });
    expect(tick.events.at(-1)?.causes).toEqual([DAY_EVENT]);
    // Announced once: the next look finds the shown mood up to date.
    expect(produced(tick, updateShownMoods, 'mood.changed')).toEqual([]);
  });
});

describe('ambitions (step 9)', () => {
  const holding = (kind: NonNullable<Citizen['ambition']>['kind'], progress: number, targetId: string | null = null) => ({ ambition: { kind, progress, targetId } });
  const tallies = (state: VillageState, change: Partial<Citizen['tallies']>) => ({ tallies: { ...state.citizens[HERO]!.tallies, ...change } });
  const only = (events: PayloadOf<'citizen.ambition_set'>[]) => events.filter((event) => event.citizenId === HERO);

  it('announces progress when it has moved by 10 or more', () => {
    // see_everything: 5 per place visited. The sheet says 20; four places make 20, six make 30.
    const small = stage((state) => withCitizen(state, HERO, { ...holding('see_everything', 20), ...tallies(state, { placesVisited: ['a', 'b', 'c', 'd', 'e'] }) }));
    expect(only(produced(small, updateAmbitions, 'citizen.ambition_set'))).toEqual([]);
    const enough = stage((state) => withCitizen(state, HERO, { ...holding('see_everything', 20), ...tallies(state, { placesVisited: ['a', 'b', 'c', 'd', 'e', 'f'] }) }));
    expect(only(produced(enough, updateAmbitions, 'citizen.ambition_set'))).toEqual([{ citizenId: HERO, ambition: { kind: 'see_everything', progress: 30, targetId: null }, reason: 'progress' }]);
    // Progress can fall too: a house that loses standing sets back the one restoring it.
    const fallen = (standing: number) => (state: VillageState): VillageState => ({ ...state, houses: { ...state.houses, stonegate: { ...state.houses.stonegate!, standing } } });
    const back = stage((state) => fallen(20)(withCitizen(state, HERO, holding('restore_the_house', 40))));
    expect(only(produced(back, updateAmbitions, 'citizen.ambition_set'))).toEqual([{ citizenId: HERO, ambition: { kind: 'restore_the_house', progress: 25, targetId: null }, reason: 'progress' }]);
  });

  it('ends a fulfilled ambition, closes its storyline, and assigns the next', () => {
    const story = { id: 's1', type: 'ambition' as const, stage: 'striving', tension: 60, subjectIds: [HERO], openedHour: HOUR, stageHour: HOUR, tensionGainHour: HOUR, dueHour: null, anchorId: 'see_everything' };
    const tick = stage((state) => ({ ...withCitizen(state, HERO, { ...holding('see_everything', 90), ...tallies(state, { placesVisited: Array.from({ length: 20 }, (_unused, index) => `p${String(index)}`) }) }), storylines: { s1: story } }));
    const from = tick.events.length;
    updateAmbitions(tick);
    const mine = tick.events.slice(from).filter((event) => (event.type === 'citizen.ambition_set' && event.payload.citizenId === HERO) || event.type === 'storyline.closed');
    expect(mine.map((event) => event.type)).toEqual(['citizen.ambition_set', 'storyline.closed', 'citizen.ambition_set']);
    expect(mine[0]?.payload).toEqual({ citizenId: HERO, ambition: { kind: 'see_everything', progress: 100, targetId: null }, reason: 'achieved' });
    expect(mine[1]?.payload).toEqual({ storylineId: 's1', outcome: 'achieved' });
    expect(mine[2]?.payload).toMatchObject({ citizenId: HERO, reason: 'assigned' });
    expect((mine[2]?.payload as PayloadOf<'citizen.ambition_set'>).ambition.kind).not.toBe('see_everything');
    // The new ambition cites the end of the old one.
    expect(mine[2]?.causes).toEqual([mine[0]?.id]);
    expect(tick.state.storylines).not.toHaveProperty('s1');
  });

  it('ends an ambition that has become impossible, keeping its progress, and assigns the next', () => {
    const tick = stage((state) => withCitizen(withCitizen(state, HERO, holding('outdo_a_rival', 35, RIVAL)), RIVAL, { status: 'dead', position: null, job: null }));
    const mine = only(produced(tick, updateAmbitions, 'citizen.ambition_set'));
    expect(mine[0]).toEqual({ citizenId: HERO, ambition: { kind: 'outdo_a_rival', progress: 35, targetId: RIVAL }, reason: 'impossible' });
    expect(mine[1]).toMatchObject({ reason: 'assigned' });
    expect(mine[1]?.ambition.kind).not.toBe('outdo_a_rival');
    expect(mine).toHaveLength(2);
  });

  it('leaves a fulfilled ambition alone once recorded, when there is nothing else to want', () => {
    const nothingElse = rulesWith((changed) => {
      for (const kind of Object.keys(changed.behavior.ambitions) as (keyof typeof changed.behavior.ambitions)[]) changed.behavior.ambitions[kind].progress = { skill: 10 };
    });
    const tick = stage((state) => withCitizen(state, HERO, holding('master_the_craft', 60)), HOUR, nothingElse);
    expect(only(produced(tick, updateAmbitions, 'citizen.ambition_set'))).toEqual([{ citizenId: HERO, ambition: { kind: 'master_the_craft', progress: 100, targetId: null }, reason: 'achieved' }]);
    expect(only(produced(tick, updateAmbitions, 'citizen.ambition_set'))).toEqual([]);
  });

  it('gives an ambition to a citizen who has none', () => {
    const tick = stage((state) => withCitizen(state, HERO, { ambition: null }));
    const mine = only(produced(tick, updateAmbitions, 'citizen.ambition_set'));
    expect(mine).toMatchObject([{ citizenId: HERO, reason: 'assigned' }]);
    expect(tick.citizen(HERO).ambition).toEqual(mine[0]?.ambition);
  });

  it('opens the ambition storyline once progress reaches 30, and only once', () => {
    const tick = stage((state) => withCitizen(state, HERO, { ...holding('see_everything', 30), ...tallies(state, { placesVisited: ['a', 'b', 'c', 'd', 'e', 'f'] }) }));
    const opened = produced(tick, updateAmbitions, 'storyline.opened').filter((event) => event.storyline.subjectIds[0] === HERO);
    expect(opened).toMatchObject([{ storyline: { type: 'ambition', anchorId: 'see_everything' } }]);
    expect(produced(tick, updateAmbitions, 'storyline.opened').filter((event) => event.storyline.subjectIds[0] === HERO)).toEqual([]);
  });
});

describe('the town mood (step 10) and vacancies', () => {
  it('announces the town mood when it changes, with the fractions the rule saw', () => {
    const grieving = stage((state) => withCitizen(withCitizen(everyone(state, { emotions: CALM }), HERO, { emotions: { ...CALM, grief: 90 } }), OTHER, { emotions: { ...CALM, grief: 90 } }));
    expect(produced(grieving, updateTownMood, 'town.mood_changed')).toEqual([{ mood: 'mourning', previous: 'calm', fractions: { grief: 0.25, anger: 0, fear: 0, joy: 0, envy: 0 } }]);
    expect(grieving.state.townMood).toBe('mourning');
    expect(produced(grieving, updateTownMood, 'town.mood_changed')).toEqual([]);
    expect(produced(stage((state) => everyone(state, { emotions: CALM })), updateTownMood, 'town.mood_changed')).toEqual([]);
  });

  it('rounds the fractions, leaves out those on the outskirts, and is festive while a festival runs', () => {
    const three = stage((state) => {
      let town = everyone(state, { emotions: CALM });
      for (const id of Object.keys(state.citizens).slice(0, 5)) town = withCitizen(town, id, { residence: 'outskirts', emotions: { ...CALM, grief: 100 } });
      return withCitizen(town, 'windmere.flint.1', { emotions: { ...CALM, envy: 70 } });
    });
    // Three remain in town; one of them is envious: a third, rounded to two places.
    expect(produced(three, updateTownMood, 'town.mood_changed')).toEqual([{ mood: 'tense', previous: 'calm', fractions: { grief: 0, anger: 0, fear: 0, joy: 0, envy: 0.33 } }]);
    const festival = { id: 'f', kind: 'festival' as const, placeId: 'square', subjectIds: [], startedHour: previousHour(HOUR), endsAt: addHours(HOUR, 5) };
    const festive = stage((state) => ({ ...everyone(state, { emotions: CALM }), calendarEvents: { f: festival } }));
    expect(produced(festive, updateTownMood, 'town.mood_changed')).toMatchObject([{ mood: 'festive' }]);
  });

  it('gives work to the jobless when a position is free', () => {
    const tick = stage((state) => withCitizen(state, HERO, { job: null, workplaceId: null, workSpotId: null }));
    expect(produced(tick, fillVacancies, 'citizen.job_changed')).toEqual([{ citizenId: HERO, job: 'builder', previousJob: null, workplaceId: 'workshop-row', workSpotId: 'work-1' }]);
    expect(produced(stage(), fillVacancies, 'citizen.job_changed')).toEqual([]);
  });
});

describe('scene scoring (S4.17)', () => {
  const pair = { participantIds: [HERO, OTHER], loudness: 0, firstMeeting: false };
  const calm = (state: VillageState): VillageState => everyone(state, { emotions: CALM });

  it('scores 3 per point of loudness', () => {
    const tick = stage(calm);
    expect(sceneScore(tick, pair)).toBe(0);
    expect(sceneScore(tick, { ...pair, loudness: 4 })).toBe(12);
    expect(sceneScore(tick, { ...pair, loudness: 10 })).toBe(30);
  });

  it('adds 0.05 per point of the strongest emotion among those present', () => {
    const tick = stage((state) => withCitizen(withCitizen(calm(state), HERO, { emotions: { ...CALM, envy: 40 } }), OTHER, { emotions: { ...CALM, grief: 80, joy: 30 } }));
    // One hour of fading: grief 80 * 0.997116 = 79.77; 0.05 * 79.77 = 3.99.
    expect(sceneScore(tick, pair)).toBeCloseTo(3.99, 12);
    expect(sceneScore(tick, { ...pair, participantIds: [HERO] })).toBe(round2(0.05 * 40 * 0.9904194430179774));
  });

  it('adds 0.04 per point of the highest tension among their storylines, and 8 when one changed stage this hour', () => {
    const storyline = { id: 's1', type: 'rivalry' as const, stage: 'noticing', tension: 50, subjectIds: [HERO, RIVAL], openedHour: HOUR, stageHour: HOUR, tensionGainHour: HOUR, dueHour: null, anchorId: null };
    const quiet = { ...storyline, id: 's2', tension: 20, subjectIds: [OTHER] };
    const tick = stage((state) => ({ ...calm(state), storylines: { s1: storyline, s2: quiet } }));
    expect(sceneScore(tick, pair)).toBe(2);
    expect(sceneScore(tick, { ...pair, participantIds: [OTHER] })).toBeCloseTo(0.8, 12);
    expect(sceneScore(tick, { ...pair, participantIds: ['windmere.ember.1'] })).toBe(0);
    tick.stageChanges.add('s2');
    expect(sceneScore(tick, pair)).toBe(10);
    expect(sceneScore(tick, { ...pair, participantIds: [HERO] })).toBe(2);
  });

  it('adds 5 the first time a pair interacts', () => {
    const tick = stage(calm);
    expect(sceneScore(tick, { ...pair, firstMeeting: true })).toBe(5);
  });

  it('takes off 4 for each time the pair was narrated today', () => {
    const tick = stage((state) => ({ ...calm(state), narratedPairsToday: { [pairKey(HERO, OTHER)]: 2, [pairKey(HERO, RIVAL)]: 5 } }));
    expect(sceneScore(tick, { ...pair, loudness: 5 })).toBe(7);
    expect(sceneScore(tick, { ...pair, participantIds: [OTHER, HERO], loudness: 5 })).toBe(7);
    // Someone alone has no pair to repeat.
    expect(sceneScore(tick, { ...pair, participantIds: [HERO], loudness: 5 })).toBe(15);
  });

  it('adds it all up: 3 L + 0.05 maxEmotion + 0.04 tension + 5 + 8 - 4 n', () => {
    const storyline = { id: 's1', type: 'rivalry' as const, stage: 'noticing', tension: 50, subjectIds: [HERO, OTHER], openedHour: HOUR, stageHour: HOUR, tensionGainHour: HOUR, dueHour: null, anchorId: null };
    const tick = stage((state) => ({ ...withCitizen(calm(state), HERO, { emotions: { ...CALM, shame: 100 } }), storylines: { s1: storyline }, narratedPairsToday: { [pairKey(HERO, OTHER)]: 1 } }));
    tick.stageChanges.add('s1');
    // 3 * 2 + 0.05 * 99.04 + 0.04 * 50 + 5 + 8 - 4 = 21.95
    expect(sceneScore(tick, { participantIds: [HERO, OTHER], loudness: 2, firstMeeting: true })).toBeCloseTo(21.95, 12);
  });

  it('takes its weights from the rules', () => {
    const heavy = rulesWith((changed) => Object.assign(changed.behavior.scene, { loudness: 10, firstMeeting: 1 }));
    const tick = stage(calm, HOUR, heavy);
    expect(sceneScore(tick, { ...pair, loudness: 2, firstMeeting: true })).toBe(21);
  });
});

describe('scene candidates and briefs', () => {
  const news: NewsItem = { signalId: 'n1', eventId: 'e1', kind: 'praise', subjectId: OTHER, houseId: 'riverhall', valence: 0.6, loudness: 4, heard: 4, summary: 'Ember 1 mended the mill wheel.', applyAt: previousHour(HOUR) };
  const scene = { placeId: 'square', verb: 'talk' as const, atMinute: 12, participantIds: [HERO, OTHER], loudness: 4, signalId: 'n1', firstMeeting: true, causes: ['c1'] };

  it('registers a candidate with a key and a score', () => {
    const tick = stage((state) => everyone(state, { emotions: CALM }));
    const draft = sceneFor(tick, scene);
    expect(draft).toEqual({ sceneKey: draft.sceneKey, placeId: 'square', verb: 'talk', atMinute: 12, participantIds: [HERO, OTHER], loudness: 4, score: 17, signalId: 'n1', causes: ['c1'] });
    expect(draft.sceneKey).toMatch(/^[0-9a-f]{32}$/);
    expect(tick.scenes).toEqual([draft]);
    expect(tick.scenes[0]).not.toBe(draft);
    // The same people at another minute, place or verb make another scene; in another order, the same one.
    expect(sceneFor(tick, { ...scene, atMinute: 30 }).sceneKey).not.toBe(draft.sceneKey);
    expect(sceneFor(tick, { ...scene, placeId: 'tavern' }).sceneKey).not.toBe(draft.sceneKey);
    expect(sceneFor(tick, { ...scene, verb: 'argue' }).sceneKey).not.toBe(draft.sceneKey);
    expect(sceneFor(tick, { ...scene, participantIds: [OTHER, HERO] }).sceneKey).toBe(draft.sceneKey);
    expect(tick.scenes).toHaveLength(4);
  });

  it('gathers a group into one candidate: participants join, and the best score and loudness stand', () => {
    const tick = stage((state) => withCitizen(everyone(state, { emotions: CALM }), RIVAL, { emotions: { ...CALM, joy: 60 } }));
    const group = { placeId: 'square', verb: 'celebrate' as const, loudness: 0, signalId: null, firstMeeting: false, causes: [], group: true };
    const first = sceneFor(tick, { ...group, atMinute: 5, participantIds: [HERO] });
    const second = sceneFor(tick, { ...group, atMinute: 40, participantIds: [RIVAL], loudness: 3, signalId: 'n1', causes: ['c2'] });
    const third = sceneFor(tick, { ...group, atMinute: 50, participantIds: [HERO], causes: ['c2'] });
    expect(second.sceneKey).toBe(first.sceneKey);
    expect(third.sceneKey).toBe(first.sceneKey);
    expect(tick.scenes).toHaveLength(1);
    // The joiner's own score is returned for their action; the candidate keeps the best.
    expect(first.score).toBe(0);
    expect(second.score).toBeGreaterThan(9);
    expect(third.score).toBe(0);
    expect(tick.scenes[0]).toMatchObject({ participantIds: [HERO, RIVAL], atMinute: 5, loudness: 3, signalId: 'n1', causes: ['c2'], score: second.score });
    // Another verb at the same place is another gathering.
    expect(sceneFor(tick, { ...group, verb: 'mourn', atMinute: 5, participantIds: [HERO] }).sceneKey).not.toBe(first.sceneKey);
  });

  it('writes a brief from rule-written fields only: who, how they feel, how they stand, one memory each, and the cause', () => {
    const memory = { id: 'm1', kind: 'news' as const, what: 'Heard from Flint 1: Ember 1 mended the mill wheel.', aboutId: OTHER, hourId: HOUR, strength: 20, signalId: 'n1' };
    const stronger = { ...memory, id: 'm2', what: 'A stronger memory about something else.', aboutId: null, strength: 90, signalId: null };
    const tick = stage((state) => ({
      ...withCitizen(withCitizen(everyone(state, { emotions: CALM }), HERO, { emotions: { ...CALM, envy: 55 }, memories: [stronger, memory], relationships: { [OTHER]: { affinity: -35, trust: 20, label: 'rival', met: true } } }), OTHER, { emotions: { ...CALM, pride: 20 } }),
      news: { n1: news },
    }));
    sceneFor(tick, scene);
    const [built] = buildScenes(tick);
    expect(built).toMatchObject({ score: tick.scenes[0]?.score, loudness: 4, placeId: 'square', atMinute: 12, participantIds: [OTHER, HERO].sort(compareText), causes: ['c1'] });
    expect(built?.brief).toEqual({
      sceneKey: tick.scenes[0]?.sceneKey,
      place: 'the square',
      verb: 'talk',
      // The most moved speaks first.
      speakers: [
        { id: HERO, name: 'Ember 1', house: 'Stonegate', job: 'builder', emotion: 'envy', emotionStrength: round2(55 * 0.9904194430179774), relationship: 'rival', memory: memory.what },
        { id: OTHER, name: 'Ember 1', house: 'Riverhall', job: 'healer', emotion: null, emotionStrength: 0, relationship: 'stranger', memory: null },
      ],
      // The cause is the rules' sentence for praise, built from the interpreter's summary.
      cause: 'The town is full of praise for Ember 1. Word is that Ember 1 mended the mill wheel.',
      // The setting (D-066): the hour, its weather, and that the square is open to the sky.
      hour: tick.hour,
      weather: tick.state.weather,
      outdoors: true,
    });
  });

  it('gives a scene that is not about news the caption of its verb as cause, and a lone speaker no relationship', () => {
    const tick = stage((state) => everyone(state, { emotions: CALM }));
    sceneFor(tick, { ...scene, signalId: null, participantIds: [HERO], verb: 'mourn', placeId: 'graveyard' });
    const [built] = buildScenes(tick);
    expect(built?.brief.cause).toBe(rules.templates.captions.mourn[0]?.replace('{actor}', 'Ember 1').replace('{place}', 'the graveyard'));
    expect(built?.brief.speakers).toMatchObject([{ id: HERO, relationship: null }]);
  });

  it('lists every candidate, highest score first, with at most four speakers each', () => {
    const tick = stage((state) => everyone(state, { emotions: CALM }));
    sceneFor(tick, { ...scene, signalId: null, loudness: 1, firstMeeting: false });
    sceneFor(tick, { ...scene, signalId: null, loudness: 6, firstMeeting: false, atMinute: 30 });
    sceneFor(tick, { ...scene, signalId: null, loudness: 3, firstMeeting: false, atMinute: 40, participantIds: Object.keys(tick.state.citizens) });
    const built = buildScenes(tick);
    expect(built.map((entry) => entry.score)).toEqual([18, 9, 3]);
    expect(built[1]?.brief.speakers).toHaveLength(4);
    expect(built[1]?.participantIds).toHaveLength(8);
    expect(buildScenes(stage())).toEqual([]);
  });
});

describe('what several steps make happen', () => {
  it('resolves the place a rule names: a fixed place, or the subject\'s own hall or home', () => {
    const tick = stage();
    const hero = tick.citizen(HERO);
    expect(resolvePlace(tick, 'market', hero)).toBe('market');
    expect(resolvePlace(tick, 'house_hall', hero)).toBe('stonegate-hall');
    expect(resolvePlace(tick, 'home', hero)).toBe('stonegate-home-1');
    // Without a home the hall stands in; without a house, or with a hall still going up, the square.
    expect(resolvePlace(tick, 'home', { houseId: 'stonegate', homeId: null })).toBe('stonegate-hall');
    expect(resolvePlace(tick, 'home', { houseId: null, homeId: null })).toBe('square');
    expect(resolvePlace(tick, 'house_hall', { houseId: null, homeId: null })).toBe('square');
    expect(resolvePlace(tick, 'house_hall', { houseId: 'nohouse', homeId: null })).toBe('square');
    const building = stage((state) => ({ ...state, places: { ...state.places, 'stonegate-hall': { ...state.places['stonegate-hall']!, constructionStage: 2, state: 'construction2' } } }));
    expect(resolvePlace(building, 'house_hall', hero)).toBe('square');
    expect(resolvePlace(building, 'home', hero)).toBe('stonegate-home-1');
  });

  it('starts a calendar event unless the same one is running or it would already be over', () => {
    const tick = stage();
    const event = { kind: 'feast' as const, placeId: 'tavern', subjectIds: ['b', 'a'], endsAt: addHours(HOUR, 2) };
    const started = startCalendarEvent(tick, event, [DAY_EVENT]);
    expect(started?.payload).toEqual({ eventId: started?.payload.eventId, kind: 'feast', placeId: 'tavern', subjectIds: ['a', 'b'], endsAt: addHours(HOUR, 2) });
    expect(started?.causes).toEqual([DAY_EVENT]);
    expect(startCalendarEvent(tick, { ...event, subjectIds: ['a', 'b'] }, [DAY_EVENT])).toBeNull();
    expect(startCalendarEvent(tick, { ...event, placeId: 'square' }, [DAY_EVENT])).not.toBeNull();
    expect(startCalendarEvent(tick, { ...event, kind: 'festival' }, [DAY_EVENT])).not.toBeNull();
    expect(startCalendarEvent(tick, { ...event, subjectIds: ['a'] }, [DAY_EVENT])).not.toBeNull();
    expect(startCalendarEvent(tick, { ...event, kind: 'contest', endsAt: HOUR }, [DAY_EVENT])).toBeNull();
    expect(startCalendarEvent(tick, { ...event, kind: 'contest', endsAt: previousHour(HOUR) }, [DAY_EVENT])).toBeNull();
    expect(startCalendarEvent(tick, { ...event, kind: 'contest', endsAt: addHours(HOUR, 1) }, [DAY_EVENT])).not.toBeNull();
  });

  it('works out the hour a follow-up starts', () => {
    expect(followUpHour({ afterDays: 0, atHour: null }, '2026-12-14T10')).toBe('2026-12-14T10');
    // The next day at 15:00, as for a funeral.
    expect(followUpHour({ afterDays: 1, atHour: 15 }, '2026-12-14T10')).toBe('2026-12-15T15');
    expect(followUpHour({ afterDays: 1, atHour: 15 }, '2026-12-14T23')).toBe('2026-12-15T15');
    // A number of days later, at the same time of day.
    expect(followUpHour({ afterDays: 2, atHour: null }, '2026-12-14T10')).toBe('2026-12-16T10');
    // Later the same day; or, when that time has passed, in the next hour.
    expect(followUpHour({ afterDays: 0, atHour: 18 }, '2026-12-14T10')).toBe('2026-12-14T18');
    expect(followUpHour({ afterDays: 0, atHour: 9 }, '2026-12-14T10')).toBe('2026-12-14T11');
    expect(followUpHour({ afterDays: 0, atHour: 10 }, '2026-12-14T10')).toBe('2026-12-14T11');
  });

  it('starts the follow-ups that begin now and says when the next one is due', () => {
    const tick = stage();
    const followUps = rules.rulebook.signals.death.followUps;
    const subject = { ids: [HERO], houseId: 'stonegate', homeId: 'stonegate-home-1' };
    expect(startFollowUps(tick, followUps, HOUR, subject, [DAY_EVENT])).toBe('2026-12-15T15');
    expect(Object.values(tick.state.calendarEvents).map((event) => [event.kind, event.placeId, event.endsAt])).toEqual([['vigil', 'stonegate-hall', addHours(HOUR, 3)]]);
    expect(startFollowUps(tick, [], HOUR, subject, [DAY_EVENT])).toBeNull();
    // The earliest of several later ones is the next due.
    const later = [
      { event: 'feast' as const, afterDays: 3, atHour: 12, durationHours: 2, place: 'tavern' as const },
      { event: 'contest' as const, afterDays: 1, atHour: 9, durationHours: 1, place: 'square' as const },
    ];
    expect(startFollowUps(tick, later, HOUR, subject, [DAY_EVENT])).toBe('2026-12-15T09');
    expect(startFollowUps(tick, [...later].reverse(), HOUR, subject, [DAY_EVENT])).toBe('2026-12-15T09');
  });

  it('applies a rulebook change: flat + perLoudness * loudness, added or set, within 0 to 100', () => {
    expect(changedValue(50, { mode: 'add', flat: 1, perLoudness: 0.3 }, 4)).toBeCloseTo(52.2, 12);
    expect(changedValue(50, { mode: 'add', flat: 0, perLoudness: -1 }, 4)).toBe(46);
    expect(changedValue(50, { mode: 'set', flat: 0, perLoudness: 10 }, 4)).toBe(40);
    expect(changedValue(50, { mode: 'set', flat: 5, perLoudness: 10 }, 0)).toBe(5);
    expect(changedValue(98, { mode: 'add', flat: 0, perLoudness: 1 }, 7)).toBe(100);
    expect(changedValue(3, { mode: 'add', flat: 0, perLoudness: -1 }, 7)).toBe(0);
    expect(changedValue(10, { mode: 'add', flat: 0.004, perLoudness: 0 }, 0)).toBe(10);
  });

  it('records a new standing only when it differs, keeping what is not named', () => {
    const tick = stage();
    const from = tick.events.length;
    expect(setStanding(tick, HERO, {}, 'news', [DAY_EVENT])).toBe(false);
    expect(setStanding(tick, HERO, { fame: tick.citizen(HERO).standing.fame }, 'news', [DAY_EVENT])).toBe(false);
    expect(setStanding(tick, HERO, { fame: tick.citizen(HERO).standing.fame + 0.004 }, 'news', [DAY_EVENT])).toBe(false);
    expect(tick.events).toHaveLength(from);
    expect(setStanding(tick, HERO, { fame: 60.126, skill: 140 }, 'contest', [DAY_EVENT])).toBe(true);
    expect(tick.events.at(-1)?.payload).toEqual({ citizenId: HERO, skill: 100, wealth: 43.6, fame: 60.13, reason: 'contest' });
    expect(setStanding(tick, HERO, { wealth: -5 }, 'price', [DAY_EVENT])).toBe(true);
    expect(tick.citizen(HERO).standing).toEqual({ skill: 100, wealth: 0, fame: 60.13 });
    expect(setStanding(tick, HERO, { skill: 99 }, 'news', [DAY_EVENT])).toBe(true);
  });
});

describe('support', () => {
  it('fails loudly on missing data', () => {
    expect(need(0, 'a number')).toBe(0);
    expect(need('', 'a text')).toBe('');
    expect(need(false, 'a flag')).toBe(false);
    expect(() => need(null, 'the thing')).toThrow(new SimulationError('missing the thing'));
    expect(() => need(undefined, 'the thing')).toThrow(SimulationError);
    expect(new SimulationError('x').name).toBe('SimulationError');
  });

  it('clamps, rounds, orders and pairs', () => {
    expect([clamp(5, 0, 10), clamp(-1, 0, 10), clamp(11, 0, 10), clamp(0, 0, 10), clamp(10, 0, 10)]).toEqual([5, 0, 10, 0, 10]);
    expect([round2(1.005), round2(2.344), round2(2.345), round2(-1.239), round2(7)]).toEqual([1, 2.34, 2.35, -1.24, 7]);
    expect(sortedKeys({ b: 1, a: 2, c: 3 })).toEqual(['a', 'b', 'c']);
    expect([compareText('a', 'b'), compareText('b', 'a'), compareText('a', 'a')]).toEqual([-1, 1, 0]);
    expect(pairKey('b', 'a')).toBe('a|b');
    expect(pairKey('a', 'b')).toBe('a|b');
  });

  it('fills templates and cuts long text', () => {
    expect(fillTemplate('{actor} met {partner} at {place}. {actor} smiled.', { actor: 'Ember', partner: 'Flint', place: 'the square' })).toBe('Ember met Flint at the square. Ember smiled.');
    expect(fillTemplate('No slots here.', {})).toBe('No slots here.');
    expect(() => fillTemplate('{actor} waved.', {})).toThrow('missing value for the template slot {actor}');
    expect(truncate('short', 10)).toBe('short');
    expect(truncate('exactly10!', 10)).toBe('exactly10!');
    expect(truncate('a longer sentence', 10)).toBe('a longer…');
    expect(truncate('a longer sentence', 10)).toHaveLength(9);
    expect(truncate('abcdefghijkl', 10)).toBe('abcdefghi…');
  });
});
