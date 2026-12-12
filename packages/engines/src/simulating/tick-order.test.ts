// The steps of Section 7.1 as `simulateHour` runs them: each one happens, in its place, in a whole tick.
import { addHours, dayNumber, previousHour } from '@modelora/contracts';
import { PublishedMapSchema } from '@modelora/contracts/published';
import type { Citizen, NewEvent, PayloadOf, Rules, Storyline, VillageState } from '@modelora/contracts';
import { VILLAGE_FOUNDING_HOUR, foundedVillage, receive, rulesWith, sampleCast, sampleHash, sampleSignal, shippedRules } from '@modelora/testkit';
import { hashValue } from '@modelora/utilities';
import { describe, expect, it } from 'vitest';

import { appraise } from './appraisal.ts';
import { foundVillage } from './found.ts';
import { createSimulatingEngine, simulateHour, skipTime } from './index.ts';
import { generateMap, placeGeometry } from './map.ts';
import { compareText } from './support.ts';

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

/** A village that has lived up to the hour before, changed as asked. */
function lived(change: (state: VillageState) => VillageState = (state) => state, hourId = HOUR): VillageState {
  const village = foundedVillage(8);
  const last = previousHour(hourId);
  return change({ ...village, clock: { ...village.clock, hourId: last, day: dayNumber(village.clock.foundingHour, last), dayEventId: DAY_EVENT } });
}

function hour(state: VillageState, hourId = HOUR, using: Rules = rules): NewEvent[] {
  return simulateHour(state, [], using, hourId, 'seed').events;
}

const of = <T extends NewEvent['type']>(events: NewEvent[], type: T): PayloadOf<T>[] => events.filter((event) => event.type === type).map((event) => event.payload as PayloadOf<T>);
const story = (overrides: Partial<Storyline>): Storyline => ({ id: 's1', type: 'newcomer', stage: 'arrival', tension: 40, subjectIds: [HERO], openedHour: previousHour(HOUR), stageHour: previousHour(HOUR), tensionGainHour: previousHour(HOUR), dueHour: null, anchorId: null, ...overrides });

describe('one tick runs every step (7.1)', () => {
  it('runs the storyline clock: a stage that has lasted long enough changes in the tick', () => {
    const events = hour(lived((state) => ({ ...state, storylines: { s1: story({ stageHour: addHours(HOUR, -1) }) } })));
    expect(of(events, 'storyline.advanced')).toContainEqual({ storylineId: 's1', stage: 'introductions', previousStage: 'arrival', tension: 40, dueHour: null });
  });

  it('runs the storyline clock before citizens act, so a stage change counts toward the scenes of the hour', () => {
    const talkative = rulesWith((changed) => {
      changed.behavior.choice.temperature = 0.0001;
      changed.behavior.verbs.talk.base += 20;
    });
    const start = lived((state) => ({ ...state, citizens: Object.fromEntries(Object.entries(state.citizens).map(([id, citizen]) => [id, { ...citizen, emotions: CALM }])), storylines: { s1: story({ stageHour: addHours(HOUR, -1) }) } }));
    const result = simulateHour(start, [], talkative, HOUR, 'seed');
    const advancedAt = result.events.findIndex((event) => event.type === 'storyline.advanced');
    const firstAction = result.events.findIndex((event) => event.type === 'action.performed');
    expect(advancedAt).toBeGreaterThanOrEqual(0);
    expect(advancedAt).toBeLessThan(firstAction);
    // A scene with the newcomer in it carries the stage-change bonus of 8.
    const withHero = result.scenes.filter((scene) => scene.participantIds.includes(HERO));
    expect(withHero.length).toBeGreaterThan(0);
    expect(Math.max(...withHero.map((scene) => scene.score))).toBeGreaterThanOrEqual(8);
  });

  it('updates relationship labels after citizens have acted', () => {
    const start = lived((state) => withCitizen(state, HERO, { relationships: { [OTHER]: { affinity: 45, trust: 50, label: 'acquaintance', met: true } } }));
    const events = hour(start);
    expect(of(events, 'relationship.changed')).toContainEqual({ fromId: HERO, toId: OTHER, label: 'friend', previous: 'acquaintance' });
    const at = events.findIndex((event) => event.type === 'relationship.changed');
    expect(at).toBeGreaterThan(events.findIndex((event) => event.type === 'action.performed'));
  });

  it('counts toward tension only what citizens did, not what the calendar and the news did before', () => {
    // At midnight every citizen's fame drifts: a standing change for the subject of a decline, before anyone acts.
    const midnight = '2026-12-15T00';
    const decline = story({ type: 'decline', stage: 'slipping', tension: 30, stageHour: previousHour(midnight), openedHour: previousHour(midnight), tensionGainHour: previousHour(midnight) });
    const start = lived((state) => ({ ...state, storylines: { s1: decline } }), midnight);
    const events = hour(start, midnight);
    expect(of(events, 'citizen.standing_changed').some((change) => change.citizenId === HERO && change.reason === 'drift')).toBe(true);
    // The day's decay of tension aside, nothing was gained from the drift.
    expect(of(events, 'storyline.advanced').filter((advance) => advance.storylineId === 's1')).toEqual([]);
  });

  it('updates ambitions, shown moods and the town mood at the end of the tick', () => {
    const grieving = { ...CALM, grief: 95 };
    const start = lived((state) => {
      let changed = state;
      for (const id of Object.keys(state.citizens)) changed = withCitizen(changed, id, { emotions: grieving, shownMood: { dominant: null, emotions: CALM } });
      return withCitizen(changed, HERO, { emotions: grieving, shownMood: { dominant: null, emotions: CALM }, ambition: null });
    });
    const events = hour(start);
    expect(of(events, 'citizen.ambition_set')).toContainEqual(expect.objectContaining({ citizenId: HERO, reason: 'assigned' }));
    expect(of(events, 'mood.changed').map((change) => change.citizenId)).toHaveLength(8);
    expect(of(events, 'mood.changed').every((change) => change.dominant === 'grief')).toBe(true);
    expect(of(events, 'town.mood_changed')).toMatchObject([{ mood: 'mourning', previous: 'calm' }]);
    // In that order, and after the actions of the hour.
    const order = ['action.performed', 'citizen.ambition_set', 'mood.changed', 'town.mood_changed'].map((type) => events.map((event) => event.type).lastIndexOf(type as NewEvent['type']));
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it('looks for new storylines once a day, at the start of the day', () => {
    const fond = { affinity: -70, trust: 5, label: 'enemy' as const, met: true };
    const feuding = (state: VillageState): VillageState => withCitizen(state, HERO, { relationships: { [OTHER]: fond } });
    const midday = hour(lived(feuding));
    expect(of(midday, 'storyline.opened').filter((opened) => opened.storyline.type === 'feud')).toEqual([]);
    const midnight = hour(lived(feuding, '2026-12-15T00'), '2026-12-15T00');
    expect(of(midnight, 'storyline.opened').filter((opened) => opened.storyline.type === 'feud')).toMatchObject([{ storyline: { subjectIds: [OTHER, HERO] } }]);
  });

  it('applies the signals due before anyone acts, so the hour is lived knowing the news', () => {
    const signal = sampleSignal({ id: sampleHash(0x7e1), kind: 'praise', subjectId: HERO, houseId: 'stonegate', loudness: 6 });
    const arrived = receive(lived(), [signal], HOUR);
    const events = simulateHour(arrived.state, arrived.due, rules, HOUR, 'seed').events;
    const praised = events.findIndex((event) => event.type === 'citizen.standing_changed' && event.payload.reason === 'news');
    expect(praised).toBeGreaterThanOrEqual(0);
    expect(praised).toBeLessThan(events.findIndex((event) => event.type === 'action.performed'));
  });
});

describe('the long sleep event', () => {
  it('has an id that depends on the hour it resumes at, and on nothing that varies between runs', () => {
    const state = lived();
    const skip = skipTime(state, rules, '2026-12-20T09');
    expect(skip.id).toBe(hashValue(['2026-12-20T09', 'world.time_skipped', skip.payload, 'skip']));
    expect(skipTime(state, rules, '2026-12-20T10').id).not.toBe(skip.id);
    expect(skip.schemaVersion).toBe(1);
  });
});

describe('founding, whatever order the cast is given in', () => {
  const level = rulesWith((changed) => Object.assign(changed.admission.foundingCast, { fameTop: 40, fameBottom: 40 }));
  const found = (cast: ReturnType<typeof sampleCast>, seed = 'test-village') => foundVillage({ cast, rules: level, foundingHour: VILLAGE_FOUNDING_HOUR, seed });

  it('gives houses their plots in order of house id', () => {
    const reversed = [...sampleCast(8)].reverse();
    expect(Object.values(found(reversed).houses).sort((a, b) => compareText(a.id, b.id)).map((house) => [house.id, house.plotIndex])).toEqual([
      ['oakhouse', 0],
      ['riverhall', 1],
      ['stonegate', 2],
      ['windmere', 3],
    ]);
  });

  it('settles founders in id order, so jobs and homes do not depend on the order of the cast', () => {
    // Twelve founders with the same abilities and fame compete for the same jobs.
    const twelve = sampleCast(12).map((portrait) => ({ ...portrait, capabilities: ['base:chat', 'param:tools'], priceLevel: 20 }));
    const forward = found(twelve);
    const backward = found([...twelve].reverse());
    const placing = (state: VillageState) => Object.fromEntries(Object.values(state.citizens).map((citizen) => [citizen.id, [citizen.job, citizen.workSpotId, citizen.homeId, citizen.position?.spotId]]));
    expect(placing(backward)).toEqual(placing(forward));
    // The first in id order gets the first work spot.
    expect(forward.citizens['oakhouse.ember.1']).toMatchObject({ job: 'builder', workSpotId: 'work-1' });
    expect(forward.citizens['oakhouse.flint.1']).toMatchObject({ job: 'builder', workSpotId: 'work-2' });
    // Only the mayor differs: the first of the cast as given.
    expect(forward.mayorId).toBe(twelve[0]?.id);
    expect(backward.mayorId).toBe(twelve[11]?.id);
  });

  it('draws the founding weather from the seed', () => {
    expect(['a', 'b', 'c', 'd', 'e', 'f'].map((seed) => found(sampleCast(2), seed).weather)).toEqual(['cloudy', 'clear', 'cloudy', 'cloudy', 'snow', 'clear']);
  });
});

describe('appraisal at the edges', () => {
  it('does not count two citizens without work as being of the same trade', () => {
    const state = lived((village) => withCitizen(withCitizen(village, HERO, { job: null, relationships: { [RIVAL]: { affinity: -50, trust: 10, label: 'rival', met: true } } }), RIVAL, { job: null }));
    const news = { kind: 'praise' as const, subjectId: RIVAL, houseId: 'windmere', valence: 0.8, loudness: 5 };
    const felt = appraise(state.citizens[HERO]!, news, 'witnessed', state, rules);
    // Disliked, but not a rival in trade: no fear for one's income.
    expect(felt.changes.fear).toBeUndefined();
    expect(felt.changes.envy).toBeGreaterThan(0);
  });

  it('feels nothing about another house when its own house is unknown to the village', () => {
    const state = lived((village) => withCitizen(village, HERO, { houseId: 'nowhere' }));
    const news = { kind: 'house_good_news' as const, subjectId: 'riverhall', houseId: 'riverhall', valence: 0.8, loudness: 5 };
    expect(appraise(state.citizens[HERO]!, news, 'witnessed', state, rules)).toEqual({ changes: {}, total: 0, indifferent: true });
  });
});

describe('the map, as the engine describes it to those who publish it (5.4)', () => {
  const engine = createSimulatingEngine();

  it('is the generated map without its working parts, and fits the published form', () => {
    const described = engine.describeMap(rules);
    const generated = generateMap(rules.map);
    expect(PublishedMapSchema.safeParse(described).error?.issues).toBeUndefined();
    expect(described).toEqual({ width: generated.width, height: generated.height, tilesPerMinute: generated.tilesPerMinute, rows: generated.rows, places: generated.places, mainStreet: generated.mainStreet });
    expect(Object.keys(described).sort(compareText)).toEqual(['height', 'mainStreet', 'places', 'rows', 'tilesPerMinute', 'width']);
  });

  it('places a building on its plot', () => {
    const state = foundedVillage(8);
    const hall = Object.values(state.places).find((place) => place.type === 'house_hall' && place.houseId === 'oakhouse');
    expect(hall).toBeDefined();
    const geometry = engine.describePlace(rules, hall!);
    expect(geometry).toEqual(placeGeometry(rules.map, generateMap(rules.map), hall!));
    expect(geometry).toMatchObject({ id: hall!.id, type: 'house_hall', form: 'building' });
    expect(geometry.spots.length).toBeGreaterThan(0);
  });
});
