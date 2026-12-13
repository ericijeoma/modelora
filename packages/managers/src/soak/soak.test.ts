// S5.11: the soak of 11.5. What it measures is tested here on a scripted engine, hour by hour; the
// year itself is run by `pnpm job soak --days 365 --seed 1`.
import { addHours } from '@modelora/contracts';
import type { Citizen, DueSignal, HourId, NewEvent, Relationship, SimulatingEngine, SimulationResult, TownMood, Verb, VillageState } from '@modelora/contracts';
import { createSimulatingEngine } from '@modelora/engines';
import { overriding, shippedRules } from '@modelora/testkit';
import { compareText } from '@modelora/utilities';
import { describe, expect, it } from 'vitest';

import { SOAK_BANDS, soak, soakFailures } from './index.ts';
import type { SoakReport } from './index.ts';
import { FIRST_HOUR, OutsideWorld, RATES } from './outside.ts';
import type { Rates } from './outside.ts';

const rules = shippedRules();
const real = createSimulatingEngine();
const NEVER = Object.fromEntries(Object.keys(RATES).map((name) => [name, 0])) as Rates;
const CITIZENS = 10;

type Hour = { index: number; hourId: HourId; state: VillageState; due: DueSignal[] };
type Script = (hour: Hour) => { events?: NewEvent[]; state?: VillageState } | undefined;

/** Only what the soak reads of an event. */
const event = (type: NewEvent['type'], payload: object = {}): NewEvent => ({ type, payload }) as unknown as NewEvent;
const act = (citizenId: string, verb: Verb, placeId = 'square', spotId = 'gather-1'): NewEvent => event('action.performed', { citizenId, verb, placeId, spotId });

/** A soak on an engine that founds a real village and then does, each hour, only what the script says. */
function scripted(days: number, script: Script, seed = 'scripted', rates: Partial<Rates> = NEVER): { report: SoakReport; hours: Hour[] } {
  const hours: Hour[] = [];
  const simulating: SimulatingEngine = overriding(real, {
    simulateHour: (state, due, _rules, hourId): SimulationResult => {
      const hour = { index: hours.length, hourId, state, due };
      hours.push(hour);
      const outcome = script(hour);
      return { events: outcome?.events ?? [], state: outcome?.state ?? state, scenes: [] };
    },
  });
  return { report: soak({ simulating, rules }, { days, seed, citizens: CITIZENS, rates }), hours };
}

/** The citizens of the scripted village, in id order. */
const founders = (seed = 'scripted'): string[] => new OutsideWorld(rules, seed).cast(CITIZENS).map((portrait) => portrait.id).sort(compareText);
const [ANNA = '', BEN = '', CARA = '', DAN = ''] = founders();

const changed = (state: VillageState, id: string, change: (citizen: Citizen) => Citizen): VillageState => {
  const citizen = state.citizens[id];
  if (citizen === undefined) throw new Error(`no citizen ${id}`);
  return { ...state, citizens: { ...state.citizens, [id]: change(citizen) } };
};
const bond = (affinity: number): Relationship => ({ affinity, trust: 50, label: 'acquaintance', met: true });

/** A script in which, through hours 10 to 17, what is done alternates hour by hour between two actions. */
const alternating = (make: (turn: number) => NewEvent): Script => ({ index }) => (index >= 10 && index < 18 ? { events: [make(index % 2)] } : undefined);
/** A script in which Anna does `verb` at a spot of her home through the first nine hours: a night in bed, or not. */
const nightAt = (verb: Verb, spotId: string): Script => ({ index }) => (index < 9 ? { events: [act(ANNA, verb, 'home-1', spotId)] } : undefined);

/** Events in each hour of a three-day script: a few busy hours, one walk in every other. */
const BUSY_HOURS = new Map([
  [30, 50],
  [31, 20],
  [60, 60],
]);

/** A fortnight of verbs: a week of walking and talking, a week of work, then study and trade. */
function verbsOfWeek(index: number): NewEvent[] {
  if (index < 168) return [act(ANNA, 'walk'), act(BEN, 'walk'), act(ANNA, 'talk')];
  if (index < 336) return [act(ANNA, 'work')];
  return [act(ANNA, 'study'), act(ANNA, 'trade')];
}

/** How close the pairs are: apart until day 30, extreme for five hours of it, then middling. */
function closenessAt(index: number): number {
  if (index < 30 * 24) return 1;
  if (index < 30 * 24 + 5) return 3;
  return 2;
}

/** Anna's energy is broken at the end of day 2 and mended an hour later. */
const ANNAS_ENERGY = new Map([
  [47, 101],
  [48, 50],
]);

describe('what a soak measures', () => {
  it('lives every hour of every day once, in order, from the first hour of the year', () => {
    const { report, hours } = scripted(3, () => undefined);
    expect(report).toMatchObject({ days: 3, seed: 'scripted', hours: 72 });
    expect(hours.map((hour) => hour.hourId)).toEqual(Array.from({ length: 72 }, (_unused, index) => addHours(FIRST_HOUR, index)));
    expect(FIRST_HOUR).toBe('2027-01-01T00');
  });

  it('founds a village of sixty unless told otherwise, with the seed of the run', () => {
    let size = 0;
    const simulating: SimulatingEngine = overriding(real, {
      simulateHour: (state): SimulationResult => {
        size = Object.keys(state.citizens).length;
        return { events: [], state, scenes: [] };
      },
    });
    soak({ simulating, rules }, { days: 1, seed: 'sixty', rates: NEVER });
    expect(size).toBe(60);
    expect(scripted(1, () => undefined).hours[0]?.state.clock.foundingHour).toBe(FIRST_HOUR);
  });

  it('gives each hour its own seed, the one a tick of the Town manager would have', () => {
    const seeds: string[] = [];
    const simulating: SimulatingEngine = overriding(real, {
      simulateHour: (state, _due, _rules, _hourId, seed): SimulationResult => {
        seeds.push(seed);
        return { events: [], state, scenes: [] };
      },
    });
    soak({ simulating, rules }, { days: 1, seed: 'seeds', citizens: CITIZENS, rates: NEVER });
    expect(new Set(seeds).size).toBe(24);
    const again: string[] = [];
    soak({ simulating: overriding(real, { simulateHour: (state, _due, _rules, _hourId, seed): SimulationResult => (again.push(seed), { events: [], state, scenes: [] }) }), rules }, { days: 1, seed: 'seeds', citizens: CITIZENS, rates: NEVER });
    expect(again).toEqual(seeds);
  });

  it('hands the engine the news of the hour, already folded into the village, as signals that are due', () => {
    const { hours, report } = scripted(2, () => undefined, 'news', { ...NEVER, chatter: 1 });
    for (const hour of hours) {
      expect(hour.due).toHaveLength(hour.index >= 0 ? hour.due.length : 0);
      expect(hour.due.length).toBeGreaterThanOrEqual(1);
      for (const due of hour.due) {
        expect(due.signal.observedHour).toBe(hour.hourId);
        expect(hour.state.news[due.signal.id]).toMatchObject({ eventId: due.eventId, applyAt: hour.hourId });
      }
    }
    // Nothing else happened, so the events of the run are the signals received.
    expect(report.events).toBe(hours.reduce((sum, hour) => sum + hour.due.length, 0));
    expect(new Set(hours.flatMap((hour) => hour.due.map((due) => due.eventId))).size).toBe(report.events);
  });

  it('counts the hours of each town mood, by the mood the hour ends in', () => {
    const moods: TownMood[] = ['calm', 'tense', 'tense', 'unrest', 'festive', 'mourning'];
    const { report } = scripted(1, ({ index, state }) => ({ state: { ...state, townMood: moods[index % 6] ?? 'calm' } }));
    expect(report.moodHours).toEqual({ calm: 4, tense: 8, unrest: 4, festive: 4, mourning: 4 });
  });

  it('counts events, and the busiest day', () => {
    const { report, hours } = scripted(3, ({ index }) => ({ events: Array.from({ length: BUSY_HOURS.get(index) ?? 1 }, () => act(ANNA, 'walk')) }));
    const received = (from: number, to: number): number => hours.slice(from, to).reduce((sum, hour) => sum + hour.due.length, 0);
    expect(report.events).toBe(72 - 3 + 50 + 20 + 60 + received(0, 72));
    // Day 2 holds hours 24 to 47: 22 quiet hours and the two busy ones.
    expect(report.maxEventsPerDay).toBe(Math.max(24 + received(0, 24), 22 + 70 + received(24, 48), 23 + 60 + received(48, 72)));
    expect(report.maxEventsPerDay).toBeGreaterThanOrEqual(92);
  });

  it('counts how often each verb is used, and how many different ones each whole week', () => {
    const { report } = scripted(15, ({ index }) => ({
      events: verbsOfWeek(index),
    }));
    // The fifteenth day is not a whole week.
    expect(report.verbsPerWeek).toEqual([2, 1]);
    expect(report.verbs).toMatchObject({ walk: 336, talk: 168, work: 168, study: 24, trade: 24, argue: 0, protest: 0 });
  });

  describe('the longest run of one verb at one spot', () => {
    const longest = (script: Script, days = 2): SoakReport['longestStreak'] => scripted(days, script).report.longestStreak;

    it('is none when nobody acts', () => {
      expect(longest(() => undefined)).toBeNull();
    });

    it('counts hours in a row, once an hour however often the verb is done in it', () => {
      expect(longest(({ index }) => (index >= 10 && index < 18 ? { events: [act(ANNA, 'talk'), act(ANNA, 'talk')] } : undefined))).toEqual({ citizenId: ANNA, verb: 'talk', placeId: 'square', spotId: 'gather-1', hours: 8 });
    });

    it('starts again after an hour without it', () => {
      expect(longest(({ index }) => (index !== 14 && index >= 10 && index < 18 ? { events: [act(ANNA, 'talk')] } : undefined))?.hours).toBe(4);
      expect(longest(({ index }) => (index !== 12 && index >= 10 && index < 18 ? { events: [act(ANNA, 'talk')] } : undefined))?.hours).toBe(5);
    });

    it('tells citizens, verbs, places and spots apart', () => {
      expect(longest(alternating((turn) => act(turn === 0 ? ANNA : BEN, 'talk')))?.hours).toBe(1);
      expect(longest(alternating((turn) => act(ANNA, turn === 0 ? 'talk' : 'argue')))?.hours).toBe(1);
      expect(longest(alternating((turn) => act(ANNA, 'talk', turn === 0 ? 'square' : 'tavern')))?.hours).toBe(1);
      expect(longest(alternating((turn) => act(ANNA, 'talk', 'square', turn === 0 ? 'gather-1' : 'gather-2')))?.hours).toBe(1);
    });

    it('keeps the first of two equal runs, and the longer of two', () => {
      const script: Script = ({ index }) => ({ events: [...(index < 5 ? [act(ANNA, 'work', 'forge', 'work-1')] : []), ...(index >= 10 && index < 15 ? [act(BEN, 'study', 'library', 'seat-1')] : []), ...(index >= 20 && index < 27 ? [act(CARA, 'walk')] : [])] });
      expect(scripted(1, ({ index, ...rest }) => (index < 20 ? script({ index, ...rest }) : undefined)).report.longestStreak).toMatchObject({ citizenId: ANNA, hours: 5 });
      expect(longest(script)).toMatchObject({ citizenId: CARA, verb: 'walk', hours: 7 });
    });

    it('leaves out sleep: rest in a bed, but not rest in a seat nor anything else done in a bed', () => {
      const night = (verb: Verb, spotId: string): SoakReport['longestStreak'] => longest(nightAt(verb, spotId));
      expect(night('rest', 'bed-2')).toBeNull();
      expect(night('rest', 'seat-1')?.hours).toBe(9);
      expect(night('talk', 'bed-2')?.hours).toBe(9);
    });

    it('still counts a run that crosses the weekly tidying of old runs', () => {
      // Hours 160 to 175 cross the end of the seventh day; an older run of another citizen is forgotten there.
      const { report } = scripted(8, ({ index }) => ({ events: [...(index >= 160 && index < 176 ? [act(ANNA, 'talk')] : []), ...(index >= 100 && index < 103 ? [act(BEN, 'talk')] : []), ...(index >= 170 && index < 173 ? [act(BEN, 'talk')] : [])] }));
      expect(report.longestStreak).toMatchObject({ citizenId: ANNA, hours: 16 });
    });
  });

  it('measures the largest share of the living who feel each emotion strongly at once', () => {
    const { report } = scripted(1, ({ index, state }) => {
      if (index === 5) return { state: changed(changed(state, ANNA, (citizen) => ({ ...citizen, emotions: { ...citizen.emotions, fear: 60, joy: 59.9 } })), BEN, (citizen) => ({ ...citizen, emotions: { ...citizen.emotions, fear: 100 } })) };
      if (index === 6) return { state: changed(changed(state, BEN, (citizen) => ({ ...citizen, emotions: { ...citizen.emotions, fear: 0, anger: 70 } })), CARA, (citizen) => ({ ...citizen, status: 'dead', emotions: { ...citizen.emotions, grief: 100 } })) };
      return undefined;
    });
    // Two of ten afraid in hour 5; in hour 6 one of the nine still living, and one angry. The dead feel nothing.
    expect(report.peakShare).toMatchObject({ fear: 0.2, joy: 0, grief: 0 });
    expect(report.peakShare.anger).toBeCloseTo(1 / 9, 12);
  });

  it('counts those living in town at the end of each day, and arrivals and deaths as they happen', () => {
    const { report } = scripted(4, ({ index, state }) => {
      if (index === 30) return { state: changed(state, ANNA, (citizen) => ({ ...citizen, status: 'dead' })), events: [event('citizen.died'), event('citizen.arrived'), event('citizen.heir_born'), event('citizen.arrived')] };
      if (index === 60) return { state: changed(state, BEN, (citizen) => ({ ...citizen, residence: 'outskirts' })), events: [event('citizen.died')] };
      if (index === 80) return { state: changed(state, BEN, (citizen) => ({ ...citizen, residence: 'town' })) };
      return undefined;
    });
    expect(report.population).toEqual({ least: 8, most: 10, atEnd: 9, arrivals: 3, deaths: 2 });
  });

  it('samples relationships every thirty days and at the end, and keeps the worst sample', () => {
    const close = (state: VillageState, pairs: number): VillageState =>
      changed(changed(state, ANNA, (citizen) => ({ ...citizen, relationships: { [BEN]: bond(pairs > 0 ? 90 : 10), [CARA]: bond(pairs > 1 ? -90 : 10), [DAN]: bond(pairs > 2 ? 95 : 89.9) } })), BEN, (citizen) => ({ ...citizen, relationships: { [ANNA]: bond(0) } }));
    const everyone = (state: VillageState): VillageState => ({ ...state, citizens: Object.fromEntries(Object.entries(state.citizens).map(([id, citizen]) => [id, { ...citizen, relationships: {} }])) });
    const worst = (script: Script, days: number): SoakReport['pairs'] => scripted(days, script).report.pairs;

    // Nobody knows anybody.
    expect(worst(({ state }) => ({ state: everyone(state) }), 1)).toEqual({ total: 0, extreme: 0, share: 0 });
    // Three of four pairs extreme on day 30, one of four at the end: day 30 is kept.
    expect(worst(({ index, state }) => ({ state: close(everyone(state), index < 30 * 24 ? 3 : 1) }), 31)).toEqual({ total: 4, extreme: 3, share: 0.75 });
    // The other way round: the end is kept. A sample between two sampling days is never seen.
    expect(worst(({ index, state }) => ({ state: close(everyone(state), closenessAt(index)) }), 31)).toEqual({ total: 4, extreme: 2, share: 0.5 });
    // 89.9 is not extreme; 90 and -90 are.
    expect(worst(({ state }) => ({ state: close(everyone(state), 2) }), 1)).toEqual({ total: 4, extreme: 2, share: 0.5 });
    // Pairs with the dead, on either side, are not pairs any more.
    expect(worst(({ state }) => ({ state: changed(close(everyone(state), 3), DAN, (citizen) => ({ ...citizen, status: 'dead' })) }), 1)).toEqual({ total: 3, extreme: 2, share: 2 / 3 });
    expect(worst(({ state }) => ({ state: changed(close(everyone(state), 3), ANNA, (citizen) => ({ ...citizen, status: 'dead' })) }), 1)).toEqual({ total: 0, extreme: 0, share: 0 });
  });

  it('checks the village against its contract at the end of every day, and names what is wrong', () => {
    expect(scripted(2, () => undefined).report.violations).toEqual([]);
    const { report } = scripted(3, ({ index, state }) => {
      const energy = ANNAS_ENERGY.get(index);
      return energy === undefined ? undefined : { state: changed(state, ANNA, (citizen) => ({ ...citizen, needs: { ...citizen.needs, energy } })) };
    });
    expect(report.violations).toHaveLength(1);
    expect(report.violations[0]).toMatch(new RegExp(`^day 2: citizens\\.${ANNA.replaceAll('.', '\\.')}\\.needs\\.energy: `, 'u'));
  });

  it('reports the hash of the village at the end', () => {
    const { report, hours } = scripted(1, ({ index, state }) => (index === 23 ? { state: { ...state, townMood: 'festive' } } : undefined));
    expect(report.stateHash).toBe(real.hashState({ ...(hours[23]?.state ?? hours[0]!.state), townMood: 'festive' }));
    expect(report.stateHash).not.toBe(scripted(1, () => undefined).report.stateHash);
  });
});

describe('a soak on the real engine', () => {
  const week = (seed: string): SoakReport => soak({ simulating: real, rules }, { days: 7, seed, citizens: 12 });

  it('is the same village for the same seed, and another for another', () => {
    const first = week('real');
    expect(week('real')).toEqual(first);
    expect(week('other').stateHash).not.toBe(first.stateHash);
    expect(first).toMatchObject({ hours: 168, violations: [], verbsPerWeek: [expect.any(Number)] });
    expect(first.events).toBeGreaterThan(168 * 12);
    expect(Object.values(first.moodHours).reduce((sum, hours) => sum + hours, 0)).toBe(168);
    expect(first.verbs.rest).toBeGreaterThan(0);
    expect(first.population.atEnd).toBeGreaterThanOrEqual(12);
  }, 120_000);
});

describe('the bands of 11.5', () => {
  const passing: SoakReport = {
    days: 365,
    seed: '1',
    hours: 1000,
    events: 3_000_000,
    moodHours: { calm: 700, festive: 100, tense: 100, unrest: 50, mourning: 50 },
    pairs: { total: 100, extreme: 20, share: 0.2 },
    longestStreak: { citizenId: 'a.b.1', verb: 'talk', placeId: 'square', spotId: 'gather-1', hours: 6 },
    maxEventsPerDay: 7999,
    verbsPerWeek: [16, 12, 14],
    verbs: {} as SoakReport['verbs'],
    peakShare: {} as SoakReport['peakShare'],
    population: { least: 55, most: 60, atEnd: 58, arrivals: 9, deaths: 4 },
    violations: [],
    stateHash: 'x',
  };
  const failing = (change: Partial<SoakReport>): string[] => soakFailures({ ...passing, ...change });

  it('are the numbers of the specification', () => {
    expect(SOAK_BANDS).toEqual({ calmAtLeast: 0.4, calmAtMost: 0.85, extremePairsAtMost: 0.2, sameActionHoursAtMost: 6, eventsPerDayBelow: 8000, verbsPerWeekAtLeast: 12 });
  });

  it('are all met at their edges', () => {
    expect(soakFailures(passing)).toEqual([]);
    expect(failing({ moodHours: { ...passing.moodHours, calm: 400, festive: 400 } })).toEqual([]);
    expect(failing({ moodHours: { calm: 850, festive: 50, tense: 50, unrest: 25, mourning: 25 } })).toEqual([]);
    expect(failing({ longestStreak: null })).toEqual([]);
  });

  it('calm between 40 and 85 percent of hours', () => {
    expect(failing({ moodHours: { ...passing.moodHours, calm: 399, festive: 401 } })).toEqual(['town mood is calm 39.9 percent of hours, outside 40 to 85 percent']);
    expect(failing({ moodHours: { calm: 851, festive: 49, tense: 50, unrest: 25, mourning: 25 } })).toEqual(['town mood is calm 85.1 percent of hours, outside 40 to 85 percent']);
    expect(failing({ hours: 0 })[0]).toBe('town mood is calm 0.0 percent of hours, outside 40 to 85 percent');
  });

  it('every other mood at least once', () => {
    for (const mood of ['festive', 'tense', 'unrest', 'mourning'] as const) {
      expect(failing({ moodHours: { ...passing.moodHours, [mood]: 0 } })).toEqual([`town mood was never ${mood}`]);
    }
    expect(failing({ moodHours: { calm: 700, festive: 300, tense: 0, unrest: 0, mourning: 0 } })).toEqual(['town mood was never mourning', 'town mood was never unrest', 'town mood was never tense']);
  });

  it('at most 20 percent of pairs at an affinity of 90 or more', () => {
    expect(failing({ pairs: { total: 1000, extreme: 201, share: 0.201 } })).toEqual(['20.1 percent of relationship pairs sit at an affinity of 90 or more, above 20 percent']);
  });

  it('nobody at one verb in one spot for more than 6 waking hours', () => {
    expect(failing({ longestStreak: { citizenId: 'a.b.1', verb: 'talk', placeId: 'square', spotId: 'gather-1', hours: 7 } })).toEqual(['a.b.1 repeated talk at square/gather-1 for 7 waking hours in a row, more than 6']);
  });

  it('under 8,000 events a day', () => {
    expect(failing({ maxEventsPerDay: 8000 })).toEqual(['8000 events in one day, not under 8,000']);
  });

  it('at least 12 of the 16 verbs every week', () => {
    expect(failing({ verbsPerWeek: [12, 16, 11, 13, 11] })).toEqual(['only 11 of the 16 verbs were used in week 3, fewer than 12']);
    // A run shorter than a week has no week to judge.
    expect(failing({ verbsPerWeek: [] })).toEqual([]);
  });

  it('no invariant violated', () => {
    expect(failing({ violations: ['day 3: citizens.x.needs.energy: too big', 'day 9: clock: wrong'], maxEventsPerDay: 9000 })).toEqual([
      'invariant violated on day 3: citizens.x.needs.energy: too big',
      'invariant violated on day 9: clock: wrong',
      '9000 events in one day, not under 8,000',
    ]);
  });
});
