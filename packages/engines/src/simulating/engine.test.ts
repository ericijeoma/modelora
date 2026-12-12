// The engine as a whole: founding, one tick, the long sleep, and purity (S4.19).
import { NewEventSchema, VillageStateSchema, hoursBetween } from '@modelora/contracts';
import type { NewEvent, VillageState } from '@modelora/contracts';
import { VILLAGE_FOUNDING_HOUR, castMember, foundedVillage, hourSeed, liveHours, receive, rulesWith, sampleCast, sampleHash, sampleSignal, shippedRules } from '@modelora/testkit';
import { hashValue } from '@modelora/utilities';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { runCalendar } from './calendar.ts';
import { applyEvent, fold, hashState } from './fold.ts';
import { foundVillage } from './found.ts';
import { createSimulatingEngine, simulateHour, skipTime } from './index.ts';
import { SimulationError, compareText } from './support.ts';
import { Tick } from './tick.ts';

const rules = shippedRules();

afterEach(() => {
  vi.restoreAllMocks();
});

describe('foundVillage (6.2, D-011)', () => {

  it('builds a valid genesis state at Founding Hour', () => {
    const village = foundedVillage(8);
    expect(VillageStateSchema.safeParse(village).error?.issues).toBeUndefined();
    expect(village.clock).toEqual({ hourId: VILLAGE_FOUNDING_HOUR, foundingHour: VILLAGE_FOUNDING_HOUR, day: 1, dayEventId: null });
    expect(village).toMatchObject({ townMood: 'calm', news: {}, candidates: {}, rumors: {}, storylines: {}, calendarEvents: {}, election: null, lastElectionDay: 0, graveyard: [], narratedPairsToday: {}, institutions: {} });
    expect(village.laws.attentionWindowDays).toBe(7);
  });

  it('gives each house the next plot, a style, and a finished quarter', () => {
    const village = foundedVillage(8);
    expect(Object.values(village.houses).map((house) => [house.id, house.name, house.plotIndex, house.hallId, house.emblem, house.standing, house.wealth, house.foundedHour])).toEqual([
      ['oakhouse', 'Oakhouse', 0, 'oakhouse-hall', 'sun', 50, 50, VILLAGE_FOUNDING_HOUR],
      ['riverhall', 'Riverhall', 1, 'riverhall-hall', 'wave', 50, 50, VILLAGE_FOUNDING_HOUR],
      ['stonegate', 'Stonegate', 2, 'stonegate-hall', 'leaf', 50, 50, VILLAGE_FOUNDING_HOUR],
      ['windmere', 'Windmere', 3, 'windmere-hall', 'star', 50, 50, VILLAGE_FOUNDING_HOUR],
    ]);
    expect(new Set(Object.values(village.houses).map((house) => house.colour)).size).toBe(4);
    // Thirteen fixed places plus a hall and two homes per house.
    expect(Object.keys(village.places)).toHaveLength(13 + 4 * 3);
    expect(Object.values(village.places).every((place) => place.state === 'open' && place.constructionStage === 4)).toBe(true);
    expect(village.places['riverhall-home-2']).toEqual({ id: 'riverhall-home-2', type: 'home', state: 'open', constructionStage: 4, houseId: 'riverhall', plotIndex: 1 });
    expect(village.places.square).toEqual({ id: 'square', type: 'square', state: 'open', constructionStage: 4, houseId: null, plotIndex: null });
  });

  it('spreads fame evenly from the most to the least talked-about, and makes the first founder mayor', () => {
    const village = foundedVillage(8);
    const cast = sampleCast(8);
    const fames = cast.map((portrait) => village.citizens[portrait.id]?.standing.fame);
    expect(fames[0]).toBe(70);
    expect(fames[7]).toBe(20);
    expect(fames[1]).toBeCloseTo(70 - 50 / 7, 2);
    for (let index = 1; index < fames.length; index += 1) expect(fames[index]!).toBeLessThan(fames[index - 1]!);
    expect(village.mayorId).toBe(cast[0]?.id);
    // The mayor has nothing left to gain by wanting to be mayor.
    expect(village.citizens[cast[0]!.id]?.ambition?.kind).not.toBe('become_mayor');
    expect(foundedVillage(1).citizens['oakhouse.ember.1']?.standing.fame).toBe(70);
  });

  it('settles everyone at home in bed, with a job of their own and their housemates as kin', () => {
    const village = foundedVillage(8);
    const spots = new Set<string>();
    for (const citizen of Object.values(village.citizens)) {
      expect(citizen.position).toMatchObject({ placeId: citizen.homeId });
      expect(citizen.position?.spotId).toMatch(/^bed-/);
      expect(citizen.homeId).toMatch(new RegExp(`^${citizen.houseId}-home-`));
      expect(citizen.bornHour).toBe(VILLAGE_FOUNDING_HOUR);
      spots.add(`${citizen.workplaceId ?? ''}/${citizen.workSpotId ?? ''}`);
      const housemates = Object.values(village.citizens).filter((other) => other.id !== citizen.id && other.houseId === citizen.houseId);
      expect(Object.keys(citizen.relationships).sort(compareText)).toEqual(housemates.map((other) => other.id).sort(compareText));
      for (const relationship of Object.values(citizen.relationships)) expect(relationship).toEqual({ affinity: 25, trust: 60, label: 'kin', met: true });
    }
    // No two founders share a work spot.
    expect(spots.size).toBe(8);
    // Two to a house here: each has a home to themselves.
    expect(new Set(Object.values(village.citizens).map((citizen) => citizen.homeId)).size).toBe(8);
  });

  it('is the same village for the same cast, whatever order the cast was settled in', () => {
    const village = foundedVillage(8);
    expect(hashState(foundedVillage(8))).toBe(hashState(village));
    expect(foundedVillage(8, { seed: 'other' }).citizens).toEqual(village.citizens);
    const weathers = new Set(Array.from({ length: 40 }, (_unused, index) => foundedVillage(2, { seed: `s${String(index)}` }).weather));
    expect(weathers.size).toBeGreaterThan(1);
    expect(foundedVillage(2, { seed: 's1' }).weather).toBe(foundedVillage(2, { seed: 's1' }).weather);
  });

  it('refuses a cast that names a model twice, or has more houses than the plots that may be taken', () => {
    const twice = [castMember(0), castMember(1), castMember(0)];
    expect(() => foundVillage({ cast: twice, rules, foundingHour: VILLAGE_FOUNDING_HOUR, seed: 's' })).toThrow('names a model twice');
    const many = Array.from({ length: 23 }, (_unused, index) => castMember(index, { id: `h${String(index)}.line.1`, houseId: `h${String(index)}`, lineId: `h${String(index)}.line` }));
    expect(() => foundVillage({ cast: many, rules, foundingHour: VILLAGE_FOUNDING_HOUR, seed: 's' })).toThrow('the founding cast has 23 houses, but only 22 plots may be taken at founding');
    expect(Object.keys(foundVillage({ cast: many.slice(0, 22), rules, foundingHour: VILLAGE_FOUNDING_HOUR, seed: 's' }).houses)).toHaveLength(22);
  });

  it('founds an empty village without a mayor', () => {
    const empty = foundVillage({ cast: [], rules, foundingHour: VILLAGE_FOUNDING_HOUR, seed: 's' });
    expect(empty.mayorId).toBeNull();
    expect(empty.citizens).toEqual({});
    expect(Object.keys(empty.places)).toHaveLength(13);
  });
});

describe('a tick in progress', () => {
  const start = (): Tick => {
    const tick = new Tick(foundedVillage(8), rules, VILLAGE_FOUNDING_HOUR, 'seed');
    runCalendar(tick);
    return tick;
  };

  it('stamps every event with a deterministic id, its hour, the minute, and the rules version (9.1)', () => {
    const tick = start();
    const index = tick.events.length;
    const payload = { weather: 'rain' as const, previous: tick.state.weather };
    const event = tick.emit('weather.changed', payload, { causes: ['c1', 'c2', 'c1'], minute: 7 });
    expect(event).toEqual({
      id: hashValue([VILLAGE_FOUNDING_HOUR, 'weather.changed', payload, index]),
      hourId: VILLAGE_FOUNDING_HOUR,
      at: `${VILLAGE_FOUNDING_HOUR}:07Z`,
      type: 'weather.changed',
      schemaVersion: 1,
      rulesVersion: rules.version,
      causes: ['c1', 'c2'],
      payload,
    });
    expect(tick.events.at(-1)).toBe(event);
    expect(tick.state.weather).toBe('rain');
    // The same payload later in the tick is another event with another id.
    expect(tick.emit('weather.changed', payload, { causes: [] }).id).not.toBe(event.id);
    expect(tick.emit('weather.changed', payload, { causes: [] }).at).toBe(`${VILLAGE_FOUNDING_HOUR}:00Z`);
  });

  it('refuses an event that needs a cause and has none', () => {
    const tick = start();
    expect(() => tick.emit('citizen.recovered', { citizenId: 'oakhouse.ember.1' }, { causes: [] })).toThrow(new SimulationError('a citizen.recovered event needs a cause'));
    expect(tick.emit('citizen.recovered', { citizenId: 'oakhouse.ember.1' }, { causes: [tick.dayCause] }).causes).toEqual([tick.dayCause]);
  });

  it('knows the hour it is simulating', () => {
    const tick = new Tick(foundedVillage(8), rules, '2026-12-13T07', 'seed');
    expect([tick.hour, tick.date, tick.day, tick.hourId]).toEqual([7, '2026-12-13', 4, '2026-12-13T07']);
    // Time has passed for everyone since Founding Hour.
    expect(tick.state.clock.hourId).toBe('2026-12-13T07');
    expect(tick.citizen('oakhouse.ember.1').needs.energy).toBe(0);
    expect(() => tick.citizen('nobody')).toThrow('missing citizen "nobody"');
  });

  it('finds places, spots and beds', () => {
    const tick = start();
    expect(tick.fixedPlace('square')).toBe('square');
    expect(tick.fixedPlace('workshop')).toBe('workshop-row');
    expect(() => tick.fixedPlace('home')).toThrow('missing a fixed place of type "home"');
    expect(tick.geometry('tavern')).toBe(tick.geometry('tavern'));
    expect(tick.geometry('oakhouse-hall').spots[0]).toMatchObject({ id: 'entrance', kind: 'entrance' });
    expect(() => tick.geometry('moon')).toThrow('missing place "moon"');
    expect(tick.spot('square', 'stage')).toMatchObject({ id: 'stage', kind: 'stage' });
    expect(() => tick.spot('square', 'bed-1')).toThrow('missing spot "bed-1" of "square"');
    const hero = tick.citizen('oakhouse.ember.1');
    expect(tick.bed(hero)).toMatchObject({ placeId: 'oakhouse-home-1', spot: { id: 'bed-1', kind: 'bed' } });
  });

  it('shares the beds of a home among its residents in id order, and lodges the homeless at the tavern', () => {
    const tick = start();
    const crowded = { ...tick.state, citizens: Object.fromEntries(Object.entries(tick.state.citizens).map(([id, citizen]) => [id, { ...citizen, homeId: 'oakhouse-home-1' }])) };
    tick.state = crowded;
    const beds = Object.keys(crowded.citizens).sort(compareText).map((id) => tick.bed(tick.citizen(id)).spot.id);
    // Four beds for eight residents: the fifth shares the first bed.
    expect(beds).toEqual(['bed-1', 'bed-2', 'bed-3', 'bed-4', 'bed-1', 'bed-2', 'bed-3', 'bed-4']);
    // The dead give up their bed.
    tick.state = { ...crowded, citizens: { ...crowded.citizens, 'oakhouse.ember.1': { ...crowded.citizens['oakhouse.ember.1']!, status: 'dead' } } };
    expect(tick.bed(tick.citizen('oakhouse.flint.1')).spot.id).toBe('bed-1');
    expect(tick.bed({ ...tick.citizen('oakhouse.flint.1'), homeId: null })).toMatchObject({ placeId: 'tavern', spot: { id: 'seat-1', kind: 'seat' } });
  });

  it('knows where a citizen is: their recorded position, or their bed when none is recorded', () => {
    const tick = start();
    const hero = tick.citizen('oakhouse.ember.1');
    expect(tick.whereabouts(hero)).toEqual({ placeId: 'oakhouse-home-1', spotId: 'bed-1', tile: [hero.position!.x, hero.position!.y], known: true });
    expect(tick.whereabouts({ ...hero, position: { placeId: 'square', spotId: 'stage', x: 24, y: 34 } })).toEqual({ placeId: 'square', spotId: 'stage', tile: [24, 34], known: true });
    expect(tick.whereabouts({ ...hero, position: null })).toEqual({ placeId: 'oakhouse-home-1', spotId: 'bed-1', tile: [hero.position!.x, hero.position!.y], known: false });
    expect(tick.townsfolk().map((citizen) => citizen.id)).toEqual(Object.keys(tick.state.citizens).sort(compareText));
  });
});

describe('simulateHour (7)', () => {

  it('returns valid events with unique ids, all stamped with the hour', () => {
    const village = foundedVillage(8);
    const first = simulateHour(village, [], rules, VILLAGE_FOUNDING_HOUR, hourSeed('s', VILLAGE_FOUNDING_HOUR));
    expect(first.events.length).toBeGreaterThan(8);
    for (const event of first.events) {
      const parsed = NewEventSchema.safeParse(event);
      expect(parsed.error?.issues, event.type).toBeUndefined();
      expect(event.hourId).toBe(VILLAGE_FOUNDING_HOUR);
    }
    expect(new Set(first.events.map((event) => event.id)).size).toBe(first.events.length);
    expect(first.events[0]?.type).toBe('calendar.day_started');
  });

  it('returns the state that folding its events over the start state gives (P2)', () => {
    const village = foundedVillage(8);
    const first = simulateHour(village, [], rules, VILLAGE_FOUNDING_HOUR, hourSeed('s', VILLAGE_FOUNDING_HOUR));
    expect(first.state).toEqual(fold(village, first.events));
    expect(hashState(first.state)).toBe(hashState(fold(village, first.events)));
    expect(VillageStateSchema.safeParse(first.state).error?.issues).toBeUndefined();
    expect(first.state.clock).toMatchObject({ hourId: VILLAGE_FOUNDING_HOUR, day: 1, dayEventId: first.events[0]?.id });
  });

  it('gives byte-identical output for the same inputs, and never changes its inputs (P1)', () => {
    const village = foundedVillage(8);
    const first = simulateHour(village, [], rules, VILLAGE_FOUNDING_HOUR, hourSeed('s', VILLAGE_FOUNDING_HOUR));
    const copy = structuredClone(village);
    const again = simulateHour(village, [], rules, VILLAGE_FOUNDING_HOUR, hourSeed('s', VILLAGE_FOUNDING_HOUR));
    expect(JSON.stringify(again.events)).toBe(JSON.stringify(first.events));
    expect(again.scenes).toEqual(first.scenes);
    expect(village).toEqual(copy);
    const other = simulateHour(village, [], rules, VILLAGE_FOUNDING_HOUR, hourSeed('other', VILLAGE_FOUNDING_HOUR));
    expect(JSON.stringify(other.events)).not.toBe(JSON.stringify(first.events));
  });

  it('lists the scene candidates of the hour, highest score first, each matching its actions', () => {
    const village = foundedVillage(8);
    const first = simulateHour(village, [], rules, VILLAGE_FOUNDING_HOUR, hourSeed('s', VILLAGE_FOUNDING_HOUR));
    expect(first.scenes.length).toBeGreaterThan(0);
    for (let index = 1; index < first.scenes.length; index += 1) expect(first.scenes[index]!.score).toBeLessThanOrEqual(first.scenes[index - 1]!.score);
    const actions = first.events.filter((event) => event.type === 'action.performed');
    for (const scene of first.scenes) {
      const own = actions.filter((action) => action.payload.sceneKey === scene.brief.sceneKey);
      expect(own.length).toBeGreaterThan(0);
      expect(own.map((action) => action.payload.citizenId).sort(compareText)).toEqual(scene.participantIds);
      expect(Math.max(...own.map((action) => action.payload.score))).toBe(scene.score);
      expect(own.every((action) => action.payload.placeId === scene.placeId)).toBe(true);
    }
  });

  it('applies the signals due, in the order of the rulebook, whatever order they arrive in (P3)', () => {
    const village = foundedVillage(8);
    const first = simulateHour(village, [], rules, VILLAGE_FOUNDING_HOUR, hourSeed('s', VILLAGE_FOUNDING_HOUR));
    const signals = [
      sampleSignal({ id: sampleHash(0x7c1), kind: 'praise', subjectId: 'stonegate.ember.1', houseId: 'stonegate', loudness: 5 }),
      sampleSignal({ id: sampleHash(0x7c2), kind: 'criticism', subjectId: 'oakhouse.ember.1', houseId: 'oakhouse', loudness: 3, valence: -0.7 }),
      sampleSignal({ id: sampleHash(0x7c3), kind: 'house_good_news', subjectId: 'windmere', houseId: 'windmere', loudness: 4 }),
    ];
    const hourId = '2026-12-10T13';
    const run = (order: number[]) => {
      const arrived = receive(first.state, order.map((index) => signals[index]!), hourId);
      return simulateHour(arrived.state, arrived.due, rules, hourId, hourSeed('s', hourId));
    };
    const forward = run([0, 1, 2]);
    expect(JSON.stringify(run([2, 0, 1]).events)).toBe(JSON.stringify(forward.events));
    expect(forward.state.citizens['stonegate.ember.1']?.standing.fame).toBeCloseTo(first.state.citizens['stonegate.ember.1']!.standing.fame + 5, 5);
    expect(forward.state.houses.windmere?.standing).toBe(56);
    // Everything that follows from a signal cites its arrival.
    const praised = forward.events.find((event) => event.type === 'citizen.standing_changed' && event.payload.citizenId === 'stonegate.ember.1');
    expect(praised?.causes).toEqual([forward.state.news[sampleHash(0x7c1)]?.eventId]);
  });

  it('refuses to simulate an hour the village has already passed', () => {
    const village = foundedVillage(8);
    const first = simulateHour(village, [], rules, VILLAGE_FOUNDING_HOUR, hourSeed('s', VILLAGE_FOUNDING_HOUR));
    expect(() => simulateHour(first.state, [], rules, '2026-12-10T11', 's')).toThrow('cannot simulate 2026-12-10T11: the village is already at 2026-12-10T12');
  });

  it('returns the start state itself when nothing at all happens', () => {
    const empty = foundVillage({ cast: [], rules, foundingHour: VILLAGE_FOUNDING_HOUR, seed: 's' });
    const opened = simulateHour(empty, [], rules, VILLAGE_FOUNDING_HOUR, 's');
    expect(opened.events.map((event) => event.type)).toContain('calendar.day_started');
    const quiet = simulateHour(opened.state, [], rules, '2026-12-10T13', 's');
    expect(quiet.events).toEqual([]);
    expect(quiet.state).toBe(opened.state);
    expect(quiet.scenes).toEqual([]);
  });

  it('once a day gives work to the jobless and looks for storylines that have grown', () => {
    const village = foundedVillage(8);
    const first = simulateHour(village, [], rules, VILLAGE_FOUNDING_HOUR, hourSeed('s', VILLAGE_FOUNDING_HOUR));
    const jobless: VillageState = { ...first.state, citizens: { ...first.state.citizens, 'stonegate.ember.1': { ...first.state.citizens['stonegate.ember.1']!, job: null, workplaceId: null, workSpotId: null } } };
    const sameDay = simulateHour(jobless, [], rules, '2026-12-10T13', 's');
    expect(sameDay.events.some((event) => event.type === 'citizen.job_changed')).toBe(false);
    const nextDay = liveHours(jobless, 12);
    expect(nextDay.events.filter((event) => event.type === 'citizen.job_changed').map((event) => event.hourId)).toEqual(['2026-12-11T00']);
    expect(nextDay.events.filter((event) => event.type === 'storyline.opened').every((event) => event.hourId >= '2026-12-10T12')).toBe(true);
    expect(first.events.some((event) => event.type === 'storyline.opened')).toBe(true);
  });

  it('is wired into an engine object that holds no resource', () => {
    const village = foundedVillage(8);
    const first = simulateHour(village, [], rules, VILLAGE_FOUNDING_HOUR, hourSeed('s', VILLAGE_FOUNDING_HOUR));
    const engine = createSimulatingEngine();
    expect(JSON.stringify(engine.simulateHour(village, [], rules, VILLAGE_FOUNDING_HOUR, hourSeed('s', VILLAGE_FOUNDING_HOUR)).events)).toBe(JSON.stringify(first.events));
    expect(engine.fold(village, first.events)).toEqual(first.state);
    expect(engine.applyEvent(village, first.events[0]!)).toEqual(applyEvent(village, first.events[0]!));
    expect(engine.hashState(village)).toBe(hashState(village));
    expect(engine.foundVillage({ cast: sampleCast(8), rules, foundingHour: VILLAGE_FOUNDING_HOUR, seed: 'test-village' })).toEqual(village);
    expect(engine.skipTime(first.state, rules, '2026-12-13T12').type).toBe('world.time_skipped');
  });
});

describe('the long sleep (7.9)', () => {

  it('covers the gap with one world.time_skipped event for the resuming hour', () => {
    const lived = liveHours(foundedVillage(8), 3);
    const skip = skipTime(lived.state, rules, '2026-12-15T09');
    expect(NewEventSchema.safeParse(skip).error?.issues).toBeUndefined();
    expect(skip).toMatchObject({
      hourId: '2026-12-15T09',
      at: '2026-12-15T09:00Z',
      type: 'world.time_skipped',
      rulesVersion: rules.version,
      causes: [lived.state.clock.dayEventId],
      // The village last lived hour 14 on the 10th; hours 15 to 08 were skipped.
      payload: { fromHour: '2026-12-10T15', toHour: '2026-12-15T09', hours: hoursBetween('2026-12-10T15', '2026-12-15T09') },
    });
    expect(skip.payload.hours).toBe(114);
    expect(skipTime(lived.state, rules, '2026-12-15T09')).toEqual(skip);
  });

  it('refuses when there is no gap, and before the village has lived an hour', () => {
    const lived = liveHours(foundedVillage(8), 3);
    expect(() => skipTime(lived.state, rules, '2026-12-10T15')).toThrow('there is no gap to skip');
    expect(() => skipTime(lived.state, rules, '2026-12-10T14')).toThrow(SimulationError);
    expect(skipTime(lived.state, rules, '2026-12-10T16').payload).toEqual({ fromHour: '2026-12-10T15', toHour: '2026-12-10T16', hours: 1 });
    expect(() => skipTime(foundedVillage(4), rules, '2026-12-20T00')).toThrow('time cannot be skipped before the village has lived an hour');
  });

  it('lets the village resume at the hour the gap ends: everyone at home, a new day opened', () => {
    const lived = liveHours(foundedVillage(8), 3);
    const skip = skipTime(lived.state, rules, '2026-12-15T09');
    const woken = applyEvent(lived.state, skip);
    expect(woken.clock.hourId).toBe('2026-12-15T09');
    expect(Object.values(woken.citizens).every((citizen) => citizen.position === null)).toBe(true);
    const resumed = simulateHour(woken, [], rules, '2026-12-15T09', hourSeed('s', '2026-12-15T09'));
    expect(resumed.events[0]).toMatchObject({ type: 'calendar.day_started', payload: { date: '2026-12-15', day: 6 } });
    const all: NewEvent[] = [skip, ...resumed.events];
    expect(fold(lived.state, all)).toEqual(resumed.state);
    // Everyone acts again, starting from home.
    expect(new Set(resumed.events.filter((event) => event.type === 'action.performed').map((event) => event.payload.citizenId)).size).toBe(8);
    expect(Object.values(resumed.state.citizens).every((citizen) => citizen.position !== null)).toBe(true);
  });
});

describe('purity (S4.19, R4)', () => {
  it('runs 24 simulated hours with Date.now, Math.random and fetch all throwing', () => {
    const village = foundedVillage(8);
    const expected = liveHours(village, 24);
    const forbidden = (name: string) => () => {
      throw new Error(`the Simulating engine called ${name}`);
    };
    vi.spyOn(Date, 'now').mockImplementation(forbidden('Date.now'));
    vi.spyOn(Math, 'random').mockImplementation(forbidden('Math.random'));
    vi.spyOn(globalThis, 'fetch').mockImplementation(forbidden('fetch'));
    let run: ReturnType<typeof liveHours>;
    try {
      // The guards themselves work.
      expect(() => Date.now()).toThrow('called Date.now');
      expect(() => Math.random()).toThrow('called Math.random');
      run = liveHours(village, 24);
    } finally {
      vi.restoreAllMocks();
    }
    expect(run.hours).toHaveLength(24);
    expect(run.hours.at(-1)?.hourId).toBe('2026-12-11T11');
    expect(run.events.length).toBeGreaterThan(200);
    // And the hours it lived are the same hours as without the guards.
    expect(hashState(run.state)).toBe(hashState(expected.state));
  });

  it('gives a rule change a different rules version on every event, and nothing else unexplained', () => {
    const changed = rulesWith((edited) => (edited.behavior.choice.walkingCostPerTile = 0.005));
    const run = simulateHour(foundedVillage(4, { rules: changed }), [], changed, VILLAGE_FOUNDING_HOUR, 's');
    expect(new Set(run.events.map((event) => event.rulesVersion))).toEqual(new Set([changed.version]));
    expect(changed.version).not.toBe(rules.version);
  });
});
