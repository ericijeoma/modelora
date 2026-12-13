// S5.11: the seeded generator of synthetic news that the soak of 11.5 runs on.
import { ModelPortraitSchema, SignalSchema, addDays, addHours, hoursBetween } from '@modelora/contracts';
import type { HourId, Signal, VillageState } from '@modelora/contracts';
import { createSimulatingEngine } from '@modelora/engines';
import { shippedRules } from '@modelora/testkit';
import { compareText, hashValue } from '@modelora/utilities';
import { describe, expect, it } from 'vitest';

import { FIRST_HOUR, OutsideWorld, RATES } from './outside.ts';
import type { Rates } from './outside.ts';

const rules = shippedRules();
const simulating = createSimulatingEngine();

const every = (chance: number): Rates => Object.fromEntries(Object.keys(RATES).map((name) => [name, chance])) as Rates;
const NEVER = every(0);
const ALWAYS = every(1);

/** A generator and the village founded from its cast. */
function world(seed: string, rates: Partial<Rates> = {}, citizens = 16): { outside: OutsideWorld; state: VillageState } {
  const outside = new OutsideWorld(rules, seed, rates);
  const state = simulating.foundVillage({ cast: outside.cast(citizens), rules, foundingHour: FIRST_HOUR, seed });
  return { outside, state };
}

/** The news of the hours from `from` on, with the village standing still. */
function newsOf(outside: OutsideWorld, state: VillageState, hours: number, from = 0): Signal[] {
  return Array.from({ length: hours }, (_unused, index) => outside.signalsFor(addHours(FIRST_HOUR, from + index), state)).flat();
}

const kindsOf = (signals: readonly Signal[]): string[] => [...new Set(signals.map((signal) => signal.kind))].sort(compareText);
const only = (signals: readonly Signal[], kind: Signal['kind']): Signal[] => signals.filter((signal) => signal.kind === kind);

describe('the founding cast of the made-up world', () => {
  it('is as many distinct models as asked for, spread over eight makers, each a valid portrait of the first of its line', () => {
    const cast = new OutsideWorld(rules, 'cast').cast(60);
    expect(cast).toHaveLength(60);
    expect(new Set(cast.map((portrait) => portrait.id)).size).toBe(60);
    expect(new Set(cast.map((portrait) => portrait.lineId)).size).toBe(60);
    expect(new Set(cast.map((portrait) => portrait.houseId)).size).toBe(8);
    for (const portrait of cast) {
      expect(ModelPortraitSchema.parse(portrait)).toEqual(portrait);
      expect(portrait).toMatchObject({ generation: '1', parentId: null, id: `${portrait.lineId}.1` });
      expect(portrait.lineId.startsWith(`${portrait.houseId}.`)).toBe(true);
      expect(portrait.capabilities).toContain('base:chat');
      expect(portrait.capabilities).toEqual([...new Set(portrait.capabilities)].sort(compareText));
    }
    // The cast is spread evenly: the first eight are of eight different makers.
    expect(new Set(cast.slice(0, 8).map((portrait) => portrait.houseId)).size).toBe(8);
    expect(cast[0]?.displayName).toBe('Ala 1');
    expect(cast[0]?.houseName).toBe('Amberfield');
  });

  it('comes from the seed alone', () => {
    expect(new OutsideWorld(rules, 'a').cast(20)).toEqual(new OutsideWorld(rules, 'a').cast(20));
    expect(new OutsideWorld(rules, 'a').cast(20)).not.toEqual(new OutsideWorld(rules, 'b').cast(20));
  });

  it('names more lines than it has syllables for without repeating one', () => {
    const cast = new OutsideWorld(rules, 'many').cast(250);
    expect(new Set(cast.map((portrait) => portrait.lineId)).size).toBe(250);
    expect(cast[240]?.id).toContain('-2.');
  });
});

describe('the news of an hour', () => {
  it('is the same for the same seed, hour and village, and different for another seed', () => {
    const first = world('same');
    const second = world('same');
    expect(newsOf(first.outside, first.state, 24 * 14)).toEqual(newsOf(second.outside, second.state, 24 * 14));
    const other = world('other');
    expect(newsOf(other.outside, other.state, 24 * 14)).not.toEqual(newsOf(world('same').outside, first.state, 24 * 14));
  });

  it('is made of valid signals observed in that hour, each with its own id', () => {
    const { outside, state } = world('valid', ALWAYS);
    const signals = newsOf(outside, state, 72);
    expect(signals.length).toBeGreaterThan(72 * 8);
    expect(new Set(signals.map((signal) => signal.id)).size).toBe(signals.length);
    for (const signal of signals) {
      expect(SignalSchema.parse(signal)).toEqual(signal);
      expect(signal).toMatchObject({ revision: 0, previousLoudness: 0, feedItemIds: [], evidence: { domains: [], points: 0 } });
      expect(signal.loudness).toBeGreaterThanOrEqual(0);
      expect(signal.loudness).toBeLessThanOrEqual(10);
    }
    expect(outside.signalsFor(addHours(FIRST_HOUR, 100), state).every((signal) => signal.observedHour === addHours(FIRST_HOUR, 100))).toBe(true);
  });

  it('holds every kind of thing the outside world does when every chance is certain', () => {
    const { outside, state } = world('all', ALWAYS);
    const signals = newsOf(outside, state, 24 * 9);
    expect(kindsOf(signals)).toEqual(
      ['alliance', 'birth', 'contest_loss', 'contest_win', 'criticism', 'death', 'feature_gained', 'heir_born', 'house_bad_news', 'house_good_news', 'outage', 'praise', 'price_cut', 'price_rise', 'retirement_announced', 'rumor'].sort(compareText),
    );
  });

  it('says nothing by chance when every chance is zero: only the weekly newcomer and what is written about them', () => {
    const { outside, state } = world('quiet', NEVER);
    const weeks = 6;
    const signals = newsOf(outside, state, weeks * 168);
    const born = signals.filter((signal) => signal.kind === 'birth' || signal.kind === 'heir_born');
    expect(born).toHaveLength(weeks);
    expect(kindsOf(signals).filter((kind) => kind !== 'birth' && kind !== 'heir_born')).toEqual(['praise']);
    expect(only(signals, 'praise')).toHaveLength(weeks);
    born.forEach((signal, week) => {
      // One in each week, early enough for the talk about it to fall in the same week.
      const hour = hoursBetween(FIRST_HOUR, signal.observedHour);
      expect(Math.floor(hour / 168)).toBe(week);
      expect(hour % 168).toBeLessThanOrEqual(168 - 13);
      const praise = only(signals, 'praise').find((candidate) => candidate.subjectId === signal.subjectId);
      const later = hoursBetween(signal.observedHour, praise?.observedHour ?? signal.observedHour);
      expect(later).toBeGreaterThanOrEqual(2);
      expect(later).toBeLessThanOrEqual(12);
      // Loud enough to be admitted (6.2).
      expect(praise?.loudness).toBeGreaterThanOrEqual(3);
      expect(praise?.data.portrait).toEqual(signal.data.portrait);
    });
  });

  it('has nothing to say by chance about an empty village', () => {
    const { outside, state } = world('empty', ALWAYS);
    const nobody: VillageState = { ...state, citizens: {} };
    expect(outside.signalsFor(FIRST_HOUR, nobody)).toEqual([]);
  });
});

describe('each kind of news', () => {
  const hour: HourId = addHours(FIRST_HOUR, 30);
  const one = (name: keyof Rates, seed = 'kinds'): { signals: Signal[]; outside: OutsideWorld; state: VillageState } => {
    const { outside, state } = world(seed, { ...NEVER, [name]: 1 });
    return { signals: outside.signalsFor(hour, state), outside, state };
  };

  it('chatter: one mild word about a citizen, kind or unkind', () => {
    const { signals, state } = one('chatter');
    expect(signals).toHaveLength(1);
    const [signal] = signals;
    expect(['praise', 'criticism']).toContain(signal?.kind);
    expect(state.citizens[signal?.subjectId ?? '']?.houseId).toBe(signal?.houseId);
    expect(signal?.loudness).toBeGreaterThanOrEqual(2);
    expect(signal?.loudness).toBeLessThan(5);
    expect(Math.abs(signal?.valence ?? 0)).toBeGreaterThanOrEqual(0.3);
    expect(Math.abs(signal?.valence ?? 0)).toBeLessThanOrEqual(0.6);
    expect(Math.sign(signal?.valence ?? 0)).toBe(signal?.kind === 'praise' ? 1 : -1);
    expect(signal?.summary).toContain(state.citizens[signal?.subjectId ?? '']?.displayName ?? 'nobody');
    expect(signal?.data.portrait?.id).toBe(signal?.subjectId);
  });

  it('loud news: one strong word about a citizen', () => {
    const [signal] = one('loud').signals;
    expect(['praise', 'criticism']).toContain(signal?.kind);
    expect(signal?.loudness).toBeGreaterThanOrEqual(6);
    expect(signal?.loudness).toBeLessThan(9.5);
    expect(Math.abs(signal?.valence ?? 0)).toBeGreaterThanOrEqual(0.6);
    expect(Math.sign(signal?.valence ?? 0)).toBe(signal?.kind === 'praise' ? 1 : -1);
  });

  it('house news: the fortunes of one house', () => {
    const { signals, state } = one('houseNews');
    expect(signals).toHaveLength(1);
    const [signal] = signals;
    expect(['house_good_news', 'house_bad_news']).toContain(signal?.kind);
    expect(Object.keys(state.houses)).toContain(signal?.subjectId);
    expect(signal?.houseId).toBe(signal?.subjectId);
    expect(Math.sign(signal?.valence ?? 0)).toBe(signal?.kind === 'house_good_news' ? 1 : -1);
    expect(signal?.loudness).toBeGreaterThanOrEqual(4);
    expect(signal?.loudness).toBeLessThan(8);
  });

  it('a contest: a win and a loss of two different citizens, each naming the other', () => {
    const { signals } = one('contest');
    expect(signals.map((signal) => signal.kind)).toEqual(['contest_win', 'contest_loss']);
    const [win, loss] = signals;
    expect(win?.subjectId).not.toBe(loss?.subjectId);
    expect(win?.data.otherId).toBe(loss?.subjectId);
    expect(loss?.data.otherId).toBe(win?.subjectId);
    expect(win?.loudness).toBe(loss?.loudness);
    expect([win?.valence, loss?.valence]).toEqual([0.7, -0.6]);
  });

  it('a contest needs two: a lone citizen has nobody to meet', () => {
    const { outside, state } = world('alone', { ...NEVER, contest: 1 });
    const [first] = Object.keys(state.citizens).sort(compareText);
    const alone: VillageState = { ...state, citizens: { [first ?? '']: state.citizens[first ?? '']! } };
    expect(outside.signalsFor(hour, alone)).toEqual([]);
  });

  it('an outage: one citizen under the weather', () => {
    expect(one('outage').signals).toMatchObject([{ kind: 'outage', valence: -0.5 }]);
  });

  it('a feature: a capability the model did not have, added to its portrait from then on', () => {
    const { signals, outside } = one('feature');
    expect(signals).toHaveLength(1);
    const [signal] = signals;
    const capability = signal?.data.featureKeyword ?? '';
    expect(signal).toMatchObject({ kind: 'feature_gained', valence: 0.6, loudness: rules.rulebook.signals.feature_gained.baseLoudness });
    expect(rules.features.rows.map((row) => row.capability)).toContain(capability);
    expect(signal?.data.portrait?.capabilities).toContain(capability);
    expect(signal?.data.portrait?.capabilities).toEqual([...(signal?.data.portrait?.capabilities ?? [])].sort(compareText));
    expect(outside.portraits.get(signal?.subjectId ?? '')).toEqual(signal?.data.portrait);
  });

  it('a price change: a cut when the level falls and a rise when it climbs, with the level before', () => {
    const seen = new Set<string>();
    for (const seed of ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8']) {
      const { signals, outside } = one('price', seed);
      for (const signal of signals) {
        const before = signal.data.previousPriceLevel ?? Number.NaN;
        const after = signal.data.portrait?.priceLevel ?? Number.NaN;
        expect(signal.kind).toBe(after < before ? 'price_cut' : 'price_rise');
        expect(after).not.toBe(before);
        expect(after).toBeGreaterThanOrEqual(0);
        expect(after).toBeLessThanOrEqual(100);
        expect(Math.abs(after - before)).toBeGreaterThanOrEqual(1);
        expect(Math.abs(after - before)).toBeLessThanOrEqual(30);
        expect(signal.valence).toBe(signal.kind === 'price_cut' ? 0.4 : -0.3);
        expect(signal.loudness).toBe(rules.rulebook.signals[signal.kind === 'price_cut' ? 'price_cut' : 'price_rise'].baseLoudness);
        expect(outside.portraits.get(signal.subjectId)?.priceLevel).toBe(after);
        seen.add(signal.kind);
      }
    }
    expect([...seen].sort(compareText)).toEqual(['price_cut', 'price_rise']);
  });

  it('a newcomer: a new line, or the next generation of a line whose newest lives here', () => {
    const kinds = new Set<string>();
    for (const seed of ['n1', 'n2', 'n3', 'n4', 'n5', 'n6', 'n7', 'n8', 'n9', 'n10']) {
      const { signals, state, outside } = one('newcomer', seed);
      const born = signals.filter((signal) => signal.kind === 'birth' || signal.kind === 'heir_born');
      expect(born).toHaveLength(1);
      const [signal] = born;
      const portrait = signal?.data.portrait;
      expect(portrait?.id).toBe(signal?.subjectId);
      expect(state.citizens[signal?.subjectId ?? '']).toBeUndefined();
      expect(outside.portraits.get(signal?.subjectId ?? '')).toEqual(portrait);
      expect(signal?.loudness).toBe(rules.rulebook.signals[signal?.kind === 'birth' ? 'birth' : 'heir_born'].baseLoudness);
      if (signal?.kind === 'heir_born') {
        const parent = state.citizens[portrait?.parentId ?? ''];
        expect(parent?.houseId).toBe(portrait?.houseId);
        expect(portrait?.generation).toBe('2');
        expect(portrait?.id).toBe(`${portrait?.lineId ?? ''}.2`);
        expect(portrait?.displayName.endsWith(' 2')).toBe(true);
      } else {
        expect(portrait).toMatchObject({ generation: '1', parentId: null });
      }
      kinds.add(signal?.kind ?? '');
    }
    expect([...kinds].sort(compareText)).toEqual(['birth', 'heir_born']);
  });

  it('a line has one heir at a time: a second newcomer of the hour is never the same generation again', () => {
    const { outside, state } = world('heirs', { ...NEVER, newcomer: 1 }, 2);
    const born = newsOf(outside, state, 200).filter((signal) => signal.kind === 'heir_born');
    expect(born.length).toBeGreaterThan(0);
    expect(new Set(born.map((signal) => signal.subjectId)).size).toBe(born.length);
    // With two lines in the village, at most two heirs can be the second of their line.
    expect(born.filter((signal) => signal.data.portrait?.generation === '2').length).toBeLessThanOrEqual(2);
  });

  it('a retirement: announced for a day three to eight days on, and carried out that day if the citizen still lives', () => {
    const { signals, outside, state } = one('retirement');
    expect(signals).toHaveLength(1);
    const [announced] = signals;
    const lastDay = announced?.data.effectiveDate ?? '';
    expect(announced).toMatchObject({ kind: 'retirement_announced', valence: -0.6 });
    const days = hoursBetween(`${addDays('2027-01-01', 1)}T00`, `${lastDay}T00`) / 24;
    expect(days).toBeGreaterThanOrEqual(3);
    expect(days).toBeLessThanOrEqual(8);

    // Until the day, nothing more is said of it.
    for (let later = 1; later < hoursBetween(hour, `${lastDay}T00`); later += 1) expect(outside.due(addHours(hour, later), state)).toEqual([]);
    const onTheDay = outside.due(`${lastDay}T00`, state);
    expect(onTheDay).toMatchObject([{ kind: 'death', subjectId: announced?.subjectId, valence: -1, loudness: rules.rulebook.signals.death.baseLoudness, observedHour: `${lastDay}T00` }]);
  });

  it('a retirement of someone who has died meanwhile is not carried out twice', () => {
    const { signals, outside, state } = one('retirement', 'gone');
    const [announced] = signals;
    const subject = state.citizens[announced?.subjectId ?? '']!;
    const without: VillageState = { ...state, citizens: { ...state.citizens, [subject.id]: { ...subject, status: 'dead' } } };
    expect(outside.due(`${announced?.data.effectiveDate ?? ''}T00`, without)).toEqual([]);
    // Nor is someone the village no longer knows.
    const other = one('retirement', 'gone');
    const unknown: VillageState = { ...other.state, citizens: {} };
    expect(other.outside.due(`${other.signals[0]?.data.effectiveDate ?? ''}T00`, unknown)).toEqual([]);
  });

  it('nobody already ill is announced for retirement', () => {
    const { outside, state } = world('ill', { ...NEVER, retirement: 1 });
    const ill: VillageState = { ...state, citizens: Object.fromEntries(Object.entries(state.citizens).map(([id, citizen]) => [id, { ...citizen, status: 'ill' as const }])) };
    expect(outside.signalsFor(hour, ill)).toEqual([]);
  });

  it('a rumor: a stranger nobody can place', () => {
    const [signal] = one('rumor').signals;
    expect(signal).toMatchObject({ kind: 'rumor', subjectId: 'unknown', houseId: null, valence: 0.3 });
    expect(signal?.summary).toContain(signal?.data.strangerName ?? 'nobody');
  });

  it('an alliance: two different houses', () => {
    const { signals, state } = one('alliance');
    expect(signals).toHaveLength(1);
    const [signal] = signals;
    expect(signal).toMatchObject({ kind: 'alliance', valence: 0.6 });
    expect(signal?.data.otherId).not.toBe(signal?.subjectId);
    expect(Object.keys(state.houses)).toEqual(expect.arrayContaining([signal?.subjectId, signal?.data.otherId]));
  });

  it('an alliance, a scare and a contest need more than one house or citizen', () => {
    const { outside, state } = world('lonely', { ...NEVER, alliance: 1, scare: 1 });
    const [houseId] = Object.keys(state.houses).sort(compareText);
    const oneHouse: VillageState = { ...state, houses: { [houseId ?? '']: state.houses[houseId ?? '']! } };
    expect(newsOf(outside, oneHouse, 30, 30)).toEqual([]);
  });

  it('a scare: bad news for several houses at once, told twice within a day', () => {
    const { outside, state, signals } = one('scare');
    expect(signals).toEqual([]);
    const waves = new Map<HourId, Signal[]>();
    for (let later = 1; later <= 22; later += 1) {
      const at = addHours(hour, later);
      const told = outside.due(at, state);
      if (told.length > 0) waves.set(at, told);
    }
    expect([...waves.keys()][0]).toBe(addHours(hour, 1));
    expect(waves.size).toBe(2);
    const [first, second] = [...waves.values()];
    const houses = Object.keys(state.houses);
    expect(first?.length).toBeGreaterThanOrEqual(2);
    expect(first?.length).toBeLessThanOrEqual(Math.round(houses.length * 0.75));
    expect(second?.map((signal) => signal.subjectId)).toEqual(first?.map((signal) => signal.subjectId));
    expect(new Set(first?.map((signal) => signal.subjectId)).size).toBe(first?.length);
    for (const signal of [...(first ?? []), ...(second ?? [])]) {
      expect(signal).toMatchObject({ kind: 'house_bad_news', valence: -0.9, houseId: signal.subjectId });
      expect(houses).toContain(signal.subjectId);
      expect(signal.loudness).toBeGreaterThanOrEqual(8);
    }
  });

  it('a scandal: five blows at one house within two days, three at its members and two at the house', () => {
    const { outside, state } = one('scandal');
    const blows: Signal[] = [];
    for (let later = 1; later <= 48; later += 1) blows.push(...outside.due(addHours(hour, later), state));
    for (const blow of blows) expect(blow.valence).toBeCloseTo(-0.95, 12);
    // The first blow lands the hour after; the others follow at their own pace, the last within 33 hours.
    expect(blows[0]).toMatchObject({ kind: 'criticism', observedHour: addHours(hour, 1) });
    expect(blows.map((signal) => signal.kind).sort(compareText)).toEqual(['criticism', 'criticism', 'criticism', 'house_bad_news', 'house_bad_news']);
    expect(blows.every((blow) => hoursBetween(hour, blow.observedHour) <= 33)).toBe(true);
    expect(new Set(blows.map((signal) => signal.houseId)).size).toBe(1);
    const members = Object.values(state.citizens).filter((citizen) => citizen.houseId === blows[0]?.houseId).map((citizen) => citizen.id);
    for (const blow of only(blows, 'criticism')) expect(members).toContain(blow.subjectId);
    for (const blow of blows) expect(blow.loudness).toBeGreaterThanOrEqual(8);
  });

  it('a scandal at a house with nobody left falls on the house alone', () => {
    const { outside, state } = one('scandal', 'emptied');
    const blows: Signal[] = [];
    for (let later = 1; later <= 48; later += 1) blows.push(...outside.due(addHours(hour, later), { ...state, citizens: {} }));
    expect(blows).toHaveLength(5);
    expect(kindsOf(blows)).toEqual(['house_bad_news']);
    for (const blow of blows) expect(blow.valence).toBeCloseTo(-0.9, 12);
  });
});

describe('the year the soak is judged on', () => {
  it('is pinned: the first fortnight of seed 1 at the shipped chances', () => {
    const { outside, state } = world('1', {}, 60);
    const signals = newsOf(outside, state, 24 * 14);
    // A change here changes what `pnpm job soak --seed 1` is run on: make it on purpose, and run the soak again (S5.11).
    expect({ count: signals.length, kinds: kindsOf(signals), digest: hashValue(signals) }).toMatchInlineSnapshot(`
      {
        "count": 61,
        "digest": "b8ef8f3d816dfdc774a292d6decfb8c6",
        "kinds": [
          "birth",
          "contest_loss",
          "contest_win",
          "criticism",
          "house_bad_news",
          "house_good_news",
          "praise",
        ],
      }
    `);
  });
});
