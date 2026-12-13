// What makes a citizen: temperament, abilities, jobs (S4.11) and ambitions (S4.12).
import { AMBITIONS, VillageStateSchema } from '@modelora/contracts';
import type { Ambition, Citizen, Temperament, VillageState } from '@modelora/contracts';
import { castMember, foundedVillage, rulesWith, sampleCitizen, samplePortrait, shippedRules } from '@modelora/testkit';
import { describe, expect, it } from 'vitest';

import { abilitiesFor, ambitionMetrics, ambitionObstacle, ambitionProgress, chooseAmbition, chooseHome, chooseJob, chooseRival, createCitizen, isIgnoredCapability, jobScore, positionAt, temperamentOf } from './citizens.ts';
import { generateMap } from './map.ts';

const rules = shippedRules();
const FLAT: Temperament = { openness: 0, conscientiousness: 0, extraversion: 0, agreeableness: 0, neuroticism: 0 };

function village(): VillageState {
  return foundedVillage(8);
}

function withCitizen(state: VillageState, id: string, change: Partial<Citizen>): VillageState {
  return { ...state, citizens: { ...state.citizens, [id]: { ...state.citizens[id]!, ...change } } };
}

describe('temperament (5.2)', () => {
  it('is the same five numbers for the same citizen id, every time', () => {
    const first = temperamentOf('oakhouse.ember.1', 'oakhouse', rules.temperament);
    expect(temperamentOf('oakhouse.ember.1', 'oakhouse', rules.temperament)).toEqual(first);
    expect(first).toEqual({ openness: 0.498, conscientiousness: 0.402, extraversion: 0.782, agreeableness: 0.215, neuroticism: 0.428 });
    expect(temperamentOf('oakhouse.ember.2', 'oakhouse', rules.temperament)).not.toEqual(first);
  });

  it('stays between 0 and 1 and differs from trait to trait', () => {
    for (let index = 0; index < 60; index += 1) {
      const traits = Object.values(temperamentOf(`house.line.${String(index)}`, 'house', rules.temperament));
      for (const value of traits) {
        expect(value).toBeGreaterThanOrEqual(0);
        expect(value).toBeLessThanOrEqual(1);
      }
      expect(new Set(traits).size).toBeGreaterThan(1);
    }
  });

  it('blends the hash of the id with the bias of the house', () => {
    const allHouse = rulesWith((changed) => (changed.temperament.houseBlend = 1)).temperament;
    expect(temperamentOf('anthropic.claude-opus.4', 'anthropic', allHouse)).toEqual(rules.temperament.houses.anthropic);
    // A house the rules do not list has a neutral bias.
    expect(temperamentOf('newmaker.thing.1', 'newmaker', allHouse)).toEqual({ openness: 0.5, conscientiousness: 0.5, extraversion: 0.5, agreeableness: 0.5, neuroticism: 0.5 });
    const noHouse = rulesWith((changed) => (changed.temperament.houseBlend = 0)).temperament;
    const own = temperamentOf('anthropic.claude-opus.4', 'anthropic', noHouse);
    expect(temperamentOf('anthropic.claude-opus.4', 'openai', noHouse)).toEqual(own);
    const blended = temperamentOf('anthropic.claude-opus.4', 'anthropic', rules.temperament);
    expect(blended.conscientiousness).toBeCloseTo(0.7 * own.conscientiousness + 0.3 * 0.8, 2);
    expect(blended.agreeableness).toBeCloseTo(0.7 * own.agreeableness + 0.3 * 0.75, 2);
  });
});

describe('abilities from capabilities (5.5)', () => {
  it('grants the faculty of every capability with a row, at the highest level any of them gives', () => {
    expect(abilitiesFor(['base:chat', 'in:image', 'in:video', 'param:tools'], rules.features)).toEqual({ abilities: { knowing: 1, seeing: 2, acting: 1 }, unmapped: [] });
    expect(abilitiesFor(['in:video', 'in:image'], rules.features).abilities).toEqual({ seeing: 2 });
    expect(abilitiesFor([], rules.features)).toEqual({ abilities: {}, unmapped: [] });
  });

  it('lists capabilities with no row as unmapped, unless the rules say to ignore them', () => {
    expect(abilitiesFor(['out:smell', 'in:text', 'param:temperature', 'in:taste', 'base:chat'], rules.features)).toEqual({ abilities: { knowing: 1 }, unmapped: ['in:taste', 'out:smell'] });
  });

  it('matches an ignore entry exactly, or by its start when it ends in a star', () => {
    const features = { ...rules.features, ignore: ['in:text', 'param:top_*'] };
    expect(isIgnoredCapability('in:text', features)).toBe(true);
    expect(isIgnoredCapability('in:text2', features)).toBe(false);
    expect(isIgnoredCapability('param:top_k', features)).toBe(true);
    expect(isIgnoredCapability('param:top_', features)).toBe(true);
    expect(isIgnoredCapability('param:to', features)).toBe(false);
    expect(isIgnoredCapability('x:param:top_k', features)).toBe(false);
  });
});

describe('jobs (5.6)', () => {
  const standing = { skill: 50, wealth: 40, fame: 60 };

  it('scores a job as base + abilities . levels + standing . standing / 100', () => {
    // builder: 0 + acting 2 * 1 + collaborating 1 * 2 + skill 0.5 * 50 / 100 = 4.25
    expect(jobScore('builder', { acting: 1, collaborating: 2 }, standing, rules)).toBe(4.25);
    // merchant: 0.5 + collaborating 1 * 2 + acting 0.5 * 1 + wealth 0.8 * 0.4 + fame 0.4 * 0.6 = 3.56
    expect(jobScore('merchant', { acting: 1, collaborating: 2 }, standing, rules)).toBeCloseTo(3.56, 10);
    // clerk asks for nothing: its base alone.
    expect(jobScore('clerk', {}, standing, rules)).toBeCloseTo(0.9, 12);
    expect(jobScore('bard', { voice: 2 }, standing, rules)).toBeCloseTo(5.36, 10);
  });

  it('gives a citizen the highest-scoring job, at the first free work spot of its workplace', () => {
    const map = generateMap(rules.map);
    const state = village();
    expect(chooseJob({ id: 'x.y.1', abilities: { voice: 2 }, standing }, state, rules, map)).toEqual({ job: 'bard', workplaceId: 'tavern', workSpotId: 'work-2' });
    expect(chooseJob({ id: 'x.y.1', abilities: { acting: 1 }, standing }, state, rules, map)).toEqual({ job: 'builder', workplaceId: 'workshop-row', workSpotId: 'work-3' });
    // Their own place is not counted against them.
    expect(chooseJob(state.citizens['riverhall.flint.1']!, state, rules, map)).toEqual({ job: 'bard', workplaceId: 'tavern', workSpotId: 'work-1' });
  });

  it('passes over a job whose positions are filled, and a workplace with no free spot', () => {
    const map = generateMap(rules.map);
    let state = village();
    for (let index = 0; index < 5; index += 1) {
      const id = `x.bard.${String(index)}`;
      state = { ...state, citizens: { ...state.citizens, [id]: sampleCitizen({ id, job: 'bard', workplaceId: 'tavern', workSpotId: `work-${String(index + 2)}` }) } };
    }
    // Six bards hold the six positions: the next best job for a singer is teacher (voice 1 * 2 + skill and fame).
    expect(chooseJob({ id: 'x.y.1', abilities: { voice: 2 }, standing }, state, rules, map)?.job).toBe('teacher');
    const oneBard = rulesWith((changed) => (changed.jobs.jobs.bard.positions = 1));
    expect(chooseJob({ id: 'x.y.1', abilities: { voice: 2 }, standing }, village(), oneBard, map)?.job).toBe('teacher');
    // Those who have left town or died hold no position.
    const gone = withCitizen(village(), 'riverhall.flint.1', { residence: 'outskirts' });
    expect(chooseJob({ id: 'x.y.1', abilities: { voice: 2 }, standing }, gone, oneBard, map)).toEqual({ job: 'bard', workplaceId: 'tavern', workSpotId: 'work-1' });
  });

  it('takes equally good jobs in the order of the job list, and gives nothing when every job is full', () => {
    const map = generateMap(rules.map);
    const level = rulesWith((changed) => {
      for (const job of Object.values(changed.jobs.jobs)) Object.assign(job, { base: 1, abilities: {}, standing: {} });
    });
    expect(chooseJob({ id: 'x.y.1', abilities: {}, standing }, village(), level, map)?.job).toBe('builder');
    const none = rulesWith((changed) => {
      for (const job of Object.values(changed.jobs.jobs)) job.positions = 1;
    });
    let state = village();
    for (const [index, job] of ['teacher', 'painter', 'merchant', 'scribe', 'clerk'].entries()) {
      const id = `x.fill.${String(index)}`;
      state = { ...state, citizens: { ...state.citizens, [id]: sampleCitizen({ id, job: job as Citizen['job'], workplaceId: null, workSpotId: null }) } };
    }
    // The founders hold clerk, painter, healer, bard, builder, courier and scholar; the fillers hold the rest.
    expect(chooseJob({ id: 'x.y.1', abilities: {}, standing }, state, none, map)).toBeNull();
  });

  it('houses a citizen in the home of their house with the fewest residents', () => {
    const state = village();
    expect(chooseHome('oakhouse', state, rules.map)).toBe('oakhouse-home-1');
    const fuller = withCitizen(state, 'oakhouse.flint.1', { homeId: 'oakhouse-home-1' });
    expect(chooseHome('oakhouse', fuller, rules.map)).toBe('oakhouse-home-2');
    // The dead make room.
    expect(chooseHome('oakhouse', withCitizen(fuller, 'oakhouse.ember.1', { status: 'dead' }), rules.map)).toBe('oakhouse-home-2');
    expect(chooseHome('oakhouse', withCitizen(state, 'oakhouse.ember.1', { status: 'dead' }), rules.map)).toBe('oakhouse-home-1');
    expect(chooseHome('nohouse', state, rules.map)).toBeNull();
  });
});

describe('ambitions (S4.12)', () => {
  const HERO = 'stonegate.ember.1';
  /** The hero with one strong trait and nothing else, so one ambition clearly fits best. */
  function hero(state: VillageState, change: Partial<Citizen>): { state: VillageState; citizen: Citizen } {
    const changed = withCitizen(state, HERO, { temperament: FLAT, standing: { skill: 10, wealth: 10, fame: 10 }, ...change });
    return { state: changed, citizen: changed.citizens[HERO]! };
  }
  const choose = (change: Partial<Citizen>, state = village()): Ambition | undefined => {
    const scene = hero(state, change);
    return chooseAmbition(scene.citizen, scene.state, rules)?.kind;
  };
  const progressOf = (kind: Ambition, change: Partial<Citizen>, state = village(), targetId: string | null = null): number => {
    const scene = hero(state, change);
    return ambitionProgress(scene.citizen, { kind, targetId }, scene.state, rules);
  };
  const tallies = (change: Partial<Citizen['tallies']>): Pick<Citizen, 'tallies'> => ({ tallies: { ...sampleCitizen().tallies, hoursWorked: 0, contestsWon: 0, visitsMade: 0, thingsStudied: 0, placesVisited: [], customersToday: 0, customersYesterday: 0, ...change } });
  const friends = (count: number): Pick<Citizen, 'relationships'> => ({
    relationships: Object.fromEntries(Array.from({ length: count }, (_unused, index) => [`f.${String(index)}`, { affinity: 40, trust: 50, label: index % 2 === 0 ? ('friend' as const) : ('close_friend' as const), met: true }])),
  });

  it('become mayor: for the outgoing and famous; progress from fame, friendships and winning office', () => {
    expect(choose({ temperament: { ...FLAT, extraversion: 1 }, standing: { skill: 10, wealth: 10, fame: 90 } })).toBe('become_mayor');
    // 0.5 * fame 40 + 4 * 3 friends = 32
    expect(progressOf('become_mayor', { standing: { skill: 0, wealth: 0, fame: 40 }, ...friends(3), ...tallies({}) })).toBe(32);
    // The mayor has got there.
    expect(progressOf('become_mayor', { standing: { skill: 0, wealth: 0, fame: 0 } }, { ...village(), mayorId: HERO })).toBe(100);
    expect(choose({ temperament: { ...FLAT, extraversion: 1 }, standing: { skill: 10, wealth: 10, fame: 90 } }, { ...village(), mayorId: HERO })).not.toBe('become_mayor');
  });

  it('master the craft: for the conscientious; progress from skill and work done', () => {
    expect(choose({ temperament: { ...FLAT, conscientiousness: 1 } })).toBe('master_the_craft');
    // 0.6 * skill 50 + 0.2 * 40 work actions = 38
    expect(progressOf('master_the_craft', { standing: { skill: 50, wealth: 0, fame: 0 }, ...tallies({ hoursWorked: 40 }) })).toBe(38);
  });

  it('outdo a rival: for the neurotic who has a same-job rival; progress from contests won and customers taken', () => {
    expect(choose({ temperament: { ...FLAT, neuroticism: 1 } })).toBe('outdo_a_rival');
    const scene = hero(village(), { temperament: { ...FLAT, neuroticism: 1 } });
    // The other builder is the rival.
    expect(chooseAmbition(scene.citizen, scene.state, rules)).toEqual({ kind: 'outdo_a_rival', progress: 0, targetId: 'windmere.flint.1' });
    // Nobody shares the trade of the only healer.
    const alone = withCitizen(village(), 'riverhall.ember.1', { temperament: { ...FLAT, neuroticism: 1 } });
    expect(chooseAmbition(alone.citizens['riverhall.ember.1']!, alone, rules)?.kind).not.toBe('outdo_a_rival');
    // 12 * 2 contests + 3 * (9 - 4 customers yesterday) = 39
    const rival = withCitizen(village(), 'windmere.flint.1', tallies({ customersYesterday: 4 }));
    expect(progressOf('outdo_a_rival', tallies({ contestsWon: 2, customersYesterday: 9 }), rival, 'windmere.flint.1')).toBe(39);
    // Fewer customers than the rival is no lead at all, not a negative one.
    expect(progressOf('outdo_a_rival', tallies({ contestsWon: 2, customersYesterday: 1 }), rival, 'windmere.flint.1')).toBe(24);
  });

  it('be loved: for the agreeable; progress from friends and visits made', () => {
    expect(choose({ temperament: { ...FLAT, agreeableness: 1 } })).toBe('be_loved');
    // 8 * 4 friends + 1 * 5 visits = 37. Kin and acquaintances are not counted as friends.
    const kin = { 'k.1': { affinity: 80, trust: 50, label: 'kin' as const, met: true }, 'a.1': { affinity: 10, trust: 50, label: 'acquaintance' as const, met: true } };
    expect(progressOf('be_loved', { relationships: { ...friends(4).relationships, ...kin }, ...tallies({ visitsMade: 5 }) })).toBe(37);
  });

  it('see everything: for the open; progress from places visited and things studied', () => {
    expect(choose({ temperament: { ...FLAT, openness: 1 } })).toBe('see_everything');
    // 5 * 6 places + 1 * 7 studies = 37
    expect(progressOf('see_everything', tallies({ placesVisited: ['a', 'b', 'c', 'd', 'e', 'f'], thingsStudied: 7 }))).toBe(37);
  });

  it('restore the house: only for members of a house whose standing fell; progress from house standing', () => {
    const fallen = village();
    fallen.houses.stonegate = { ...fallen.houses.stonegate!, standing: 30 };
    expect(choose({ temperament: { ...FLAT, conscientiousness: 0.2 } }, fallen)).toBe('restore_the_house');
    expect(choose({ temperament: { ...FLAT, conscientiousness: 0.2 } })).not.toBe('restore_the_house');
    // 1.25 * house standing 30 = 37.5
    expect(progressOf('restore_the_house', {}, fallen)).toBe(37.5);
    expect(progressOf('restore_the_house', {})).toBe(62.5);
  });

  it('keeps progress between 0 and 100', () => {
    expect(progressOf('master_the_craft', { standing: { skill: 100, wealth: 0, fame: 0 }, ...tallies({ hoursWorked: 9000 }) })).toBe(100);
    expect(progressOf('see_everything', tallies({}))).toBe(0);
  });

  it('passes over an ambition already fulfilled, one that is excluded, and gives none when none is left', () => {
    const traits = { temperament: { ...FLAT, conscientiousness: 1 } };
    const master = { standing: { skill: 100, wealth: 0, fame: 0 }, ...tallies({ hoursWorked: 400 }) };
    expect(choose({ ...traits, ...master })).not.toBe('master_the_craft');
    const scene = hero(village(), traits);
    expect(chooseAmbition(scene.citizen, scene.state, rules, 'master_the_craft')?.kind).not.toBe('master_the_craft');
    const nothingLeft = rulesWith((changed) => {
      for (const kind of AMBITIONS) changed.behavior.ambitions[kind].progress = { skill: 10 };
    });
    expect(chooseAmbition(scene.citizen, scene.state, nothingLeft)).toBeNull();
  });

  it('prefers the first of the list among equally fitting ambitions', () => {
    const level = rulesWith((changed) => {
      for (const kind of AMBITIONS) Object.assign(changed.behavior.ambitions[kind], { base: 0, traits: {}, standing: {} });
    });
    const scene = hero(village(), {});
    expect(chooseAmbition(scene.citizen, scene.state, level)?.kind).toBe('become_mayor');
  });

  it('measures what an ambition is judged by', () => {
    const state = withCitizen(village(), 'windmere.flint.1', tallies({ customersYesterday: 2 }));
    const scene = hero(state, { standing: { skill: 11, wealth: 22, fame: 33 }, ...friends(2), ...tallies({ hoursWorked: 4, contestsWon: 5, visitsMade: 6, thingsStudied: 7, placesVisited: ['a', 'b'], customersYesterday: 12 }) });
    expect(ambitionMetrics(scene.citizen, 'windmere.flint.1', scene.state)).toEqual({
      fame: 33,
      skill: 11,
      hoursWorked: 4,
      contestsWon: 5,
      customerLead: 10,
      friends: 2,
      visitsMade: 6,
      placesVisited: 2,
      thingsStudied: 7,
      houseStanding: 50,
      isMayor: 0,
    });
    expect(ambitionMetrics(scene.citizen, null, { ...scene.state, mayorId: HERO })).toMatchObject({ customerLead: 0, isMayor: 1 });
    expect(ambitionMetrics(scene.citizen, 'nobody.at.all', scene.state).customerLead).toBe(0);
  });

  it('picks as rival the same-job citizen just ahead in fame, or failing that the closest behind', () => {
    let state = village();
    const add = (id: string, fame: number, change: Partial<Citizen> = {}): void => {
      state = { ...state, citizens: { ...state.citizens, [id]: sampleCitizen({ id, job: 'builder', standing: { skill: 50, wealth: 50, fame }, ...change }) } };
    };
    const me = { ...state.citizens[HERO]!, standing: { skill: 50, wealth: 50, fame: 50 } };
    expect(chooseRival(me, state)).toBe('windmere.flint.1');
    add('x.behind.1', 45);
    expect(chooseRival(me, state)).toBe('x.behind.1');
    add('x.ahead.1', 80);
    add('x.near.1', 55);
    expect(chooseRival(me, state)).toBe('x.near.1');
    add('x.level.1', 50);
    expect(chooseRival(me, state)).toBe('x.level.1');
    add('x.dead.1', 51, { status: 'dead' });
    add('x.away.1', 51, { residence: 'outskirts' });
    add('x.other.1', 51, { job: 'bard' });
    expect(chooseRival(me, state)).toBe('x.level.1');
    expect(chooseRival({ ...me, job: null }, state)).toBeNull();
    expect(chooseRival(state.citizens['riverhall.ember.1']!, state)).toBeNull();
  });

  it('says when an ambition can no longer be held', () => {
    const state = village();
    const me = state.citizens[HERO]!;
    expect(ambitionObstacle(me, 'outdo_a_rival', 'windmere.flint.1', state, rules)).toBeNull();
    expect(ambitionObstacle(me, 'outdo_a_rival', null, state, rules)).toBe('no rival');
    expect(ambitionObstacle(me, 'outdo_a_rival', 'riverhall.flint.1', state, rules)).toBe('no rival');
    expect(ambitionObstacle(me, 'outdo_a_rival', 'windmere.flint.1', withCitizen(state, 'windmere.flint.1', { status: 'dead' }), rules)).toBe('no rival');
    expect(ambitionObstacle(me, 'outdo_a_rival', 'windmere.flint.1', withCitizen(state, 'windmere.flint.1', { residence: 'outskirts' }), rules)).toBe('no rival');
    expect(ambitionObstacle({ ...me, job: null }, 'outdo_a_rival', 'windmere.flint.1', withCitizen(state, 'windmere.flint.1', { job: null }), rules)).toBe('no rival');
    expect(ambitionObstacle(me, 'restore_the_house', null, state, rules)).toBe('the house stands well');
    const fallen = { ...state, houses: { ...state.houses, stonegate: { ...state.houses.stonegate!, standing: 49.9 } } };
    expect(ambitionObstacle(me, 'restore_the_house', null, fallen, rules)).toBeNull();
    for (const kind of ['become_mayor', 'master_the_craft', 'be_loved', 'see_everything'] as const) expect(ambitionObstacle(me, kind, null, state, rules)).toBeNull();
  });
});

describe('createCitizen', () => {
  it('fills in the whole sheet from a portrait', () => {
    const map = generateMap(rules.map);
    const state = village();
    const portrait = castMember(9, { capabilities: ['base:chat', 'in:image', 'out:smell'], priceLevel: 50 });
    const position = positionAt(state, rules, map, 'gate', 'entrance');
    const citizen = createCitizen(portrait, { fame: 42.123, hourId: '2026-12-20T09', position }, state, rules, map);
    expect(citizen).toMatchObject({
      id: 'riverhall.wren.1',
      displayName: 'Wren 1',
      houseId: 'riverhall',
      lineId: 'riverhall.wren',
      generation: '1',
      parentId: null,
      bornHour: '2026-12-20T09',
      diedHour: null,
      status: 'alive',
      residence: 'town',
      illness: null,
      // skill = 30 + 6 * (knowing 1 + seeing 1); wealth = 30 + 0.4 * 50; fame as given, to two decimals.
      standing: { skill: 42, wealth: 50, fame: 42.12 },
      abilities: { knowing: 1, seeing: 1 },
      capabilities: ['base:chat', 'in:image', 'out:smell'],
      unmappedCapabilities: ['out:smell'],
      job: 'healer',
      workplaceId: 'infirmary',
      workSpotId: 'work-2',
      priceLevel: 50,
      homeId: 'riverhall-home-1',
      needs: rules.behavior.needs.start,
      relationships: {},
      memories: [],
      knowledge: [],
      position,
      tallies: { hoursWorked: 0, contestsWon: 0, visitsMade: 0, thingsStudied: 0, placesVisited: [], customersToday: 0, customersYesterday: 0, streaks: [] },
    });
    expect(citizen.temperament).toEqual(temperamentOf('riverhall.wren.1', 'riverhall', rules.temperament));
    expect(Object.values(citizen.emotions)).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
    expect(citizen.shownMood).toEqual({ dominant: null, emotions: citizen.emotions });
    expect(citizen.ambition).not.toBeNull();
    expect(VillageStateSchema.shape.citizens.valueType.safeParse(citizen).success).toBe(true);
    // The needs are a copy, not the rules' own object.
    expect(citizen.needs).not.toBe(rules.behavior.needs.start);
  });

  it('keeps the parent only when the parent lives in the village, and clamps standing', () => {
    const map = generateMap(rules.map);
    const state = village();
    // Rich and famous with no abilities: merchant (0.5 + 0.8 * 0.7 + 0.4 * 1.0) beats clerk (0.9).
    const heir = samplePortrait({ id: 'oakhouse.ember.2', lineId: 'oakhouse.ember', parentId: 'oakhouse.ember.1', priceLevel: 100, capabilities: Array.from({ length: 30 }, (_unused, index) => `cap:${String(index)}`) });
    expect(createCitizen(heir, { fame: 250, hourId: '2026-12-20T09', position: null }, state, rules, map)).toMatchObject({ parentId: 'oakhouse.ember.1', standing: { skill: 30, wealth: 70, fame: 100 }, job: 'merchant' });
    const orphan = { ...heir, parentId: 'oakhouse.ember.0' };
    expect(createCitizen(orphan, { fame: -5, hourId: '2026-12-20T09', position: null }, state, rules, map)).toMatchObject({ parentId: null, standing: { fame: 0 } });
    const gifted = { ...heir, capabilities: ['base:chat', 'in:image', 'in:video', 'in:audio', 'out:audio', 'out:image', 'out:video', 'param:tools', 'param:reasoning', 'ctx:vast', 'param:parallel_tool_calls', 'param:web_search_options'] };
    expect(createCitizen(gifted, { fame: 1, hourId: '2026-12-20T09', position: null }, state, rules, map).standing.skill).toBe(100);
  });

  it('finds the tile of a spot of a kind, or the first spot when the place has none of that kind', () => {
    const map = generateMap(rules.map);
    const state = village();
    expect(positionAt(state, rules, map, 'gate', 'entrance')).toEqual({ placeId: 'gate', spotId: 'entrance', x: 3, y: 60 });
    expect(positionAt(state, rules, map, 'oakhouse-home-1', 'bed')).toEqual({ placeId: 'oakhouse-home-1', spotId: 'bed-1', x: 26, y: 45 });
    expect(positionAt(state, rules, map, 'oakhouse-home-1', 'stage').spotId).toBe('bed-1');
    expect(() => positionAt(state, rules, map, 'moon', 'bed')).toThrow('missing place "moon"');
  });
});
