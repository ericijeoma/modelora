// S4.4 (calendar and weather), S4.7 (the daily stabilisers) and S4.15 (elections).
import { dayNumber, previousHour } from '@modelora/contracts';
import type { Citizen, NewEvent, PayloadOf, Rules, VillageState } from '@modelora/contracts';
import { foundedVillage, rulesWith, sampleCitizen, sampleHash, shippedRules } from '@modelora/testkit';
import { describe, expect, it } from 'vitest';

import { impliedFame, isAnniversary, lawsOf, runCalendar, voteOf } from './calendar.ts';
import { compareText } from './support.ts';
import { Tick } from './tick.ts';

const rules = shippedRules();
const DAY_EVENT = sampleHash(0xda);
const HERO = 'stonegate.ember.1';

/** The village as if it had lived up to the hour before the given one. */
function before(state: VillageState, hourId: string): VillageState {
  const last = previousHour(hourId);
  return { ...state, clock: { ...state.clock, hourId: last, day: dayNumber(state.clock.foundingHour, last), dayEventId: DAY_EVENT } };
}

function calendarAt(state: VillageState, hourId: string, using: Rules = rules, seed = 'seed'): Tick {
  const tick = new Tick(before(state, hourId), using, hourId, seed);
  runCalendar(tick);
  return tick;
}

function of<T extends NewEvent['type']>(tick: Tick, type: T): PayloadOf<T>[] {
  return tick.events.filter((event) => event.type === type).map((event) => event.payload as PayloadOf<T>);
}

function withCitizen(state: VillageState, id: string, change: Partial<Citizen>): VillageState {
  return { ...state, citizens: { ...state.citizens, [id]: { ...state.citizens[id]!, ...change } } };
}

describe('the laws copied into the log (D-010)', () => {
  it('turn half-lives into the share of an emotion left after one hour', () => {
    const laws = lawsOf(rules);
    // Half-lives in hours: joy 24, pride 48, envy 72, fear 36, sadness 72, anger 48, shame 72, grief 240 (7.3).
    expect(laws.emotionRetentionPerHour.joy ** 24).toBeCloseTo(0.5, 12);
    expect(laws.emotionRetentionPerHour.pride ** 48).toBeCloseTo(0.5, 12);
    expect(laws.emotionRetentionPerHour.envy ** 72).toBeCloseTo(0.5, 12);
    expect(laws.emotionRetentionPerHour.fear ** 36).toBeCloseTo(0.5, 12);
    expect(laws.emotionRetentionPerHour.sadness ** 72).toBeCloseTo(0.5, 12);
    expect(laws.emotionRetentionPerHour.anger ** 48).toBeCloseTo(0.5, 12);
    expect(laws.emotionRetentionPerHour.shame ** 72).toBeCloseTo(0.5, 12);
    expect(laws.emotionRetentionPerHour.grief ** 240).toBeCloseTo(0.5, 12);
  });

  it('carry the decay of needs and the daily drifts', () => {
    expect(lawsOf(rules)).toMatchObject({
      needDecayPerHour: rules.behavior.needs.decayPerHour,
      affinityDriftPerDay: 1,
      tensionDecayPerDay: 4,
      newsRetentionDays: 14,
      attentionWindowDays: 7,
    });
    expect(lawsOf(rules).needDecayPerHour).not.toBe(rules.behavior.needs.decayPerHour);
    const changed = rulesWith((edited) => {
      edited.admission.windowDays = 9;
      edited.behavior.stabilisers.affinityDriftPerDay = 2;
    });
    expect(lawsOf(changed)).toMatchObject({ attentionWindowDays: 9, affinityDriftPerDay: 2 });
  });
});

describe('the day (S4.4)', () => {
  it('opens the first day in the first tick, with its date, number, weekday, season and laws', () => {
    const village = foundedVillage(8);
    const tick = new Tick(village, rules, '2026-12-10T12', 'seed');
    runCalendar(tick);
    expect(of(tick, 'calendar.day_started')).toEqual([{ date: '2026-12-10', day: 1, weekday: 'thursday', season: 'winter', laws: lawsOf(rules) }]);
    expect(tick.events[0]?.type).toBe('calendar.day_started');
    expect(tick.dayStarted).toBe(true);
    expect(tick.state.clock.dayEventId).toBe(tick.events[0]?.id);
    expect(tick.dayCause).toBe(tick.events[0]?.id);
  });

  it('does not open the same day twice, and opens the next one at midnight', () => {
    const village = foundedVillage(8);
    const same = calendarAt(village, '2026-12-10T13');
    expect(of(same, 'calendar.day_started')).toEqual([]);
    expect(same.dayStarted).toBe(false);
    const next = calendarAt(village, '2026-12-11T00');
    expect(of(next, 'calendar.day_started')).toMatchObject([{ date: '2026-12-11', day: 2, weekday: 'friday' }]);
    expect(next.dayStarted).toBe(true);
  });

  it('opens the right day when hours were skipped', () => {
    const village = foundedVillage(8);
    const stale = { ...village, clock: { ...village.clock, hourId: '2026-12-19T14', day: 4, dayEventId: DAY_EVENT } };
    const tick = new Tick(stale, rules, '2026-12-19T14', 'seed');
    runCalendar(tick);
    expect(of(tick, 'calendar.day_started')).toMatchObject([{ date: '2026-12-19', day: 10, weekday: 'saturday' }]);
  });

  it('knows the season of every month', () => {
    const season = (hourId: string): string | undefined => of(calendarAt(foundedVillage(4), hourId), 'calendar.day_started')[0]?.season;
    expect(season('2027-01-15T00')).toBe('winter');
    expect(season('2027-04-15T00')).toBe('spring');
    expect(season('2027-07-15T00')).toBe('summer');
    expect(season('2027-10-15T00')).toBe('autumn');
  });

  it('refuses to name a cause before the day is open', () => {
    const tick = new Tick(foundedVillage(4), rules, '2026-12-10T12', 'seed');
    expect(() => tick.dayCause).toThrow('the calendar step must run first');
  });
});

describe('the week (S4.4)', () => {
  it('holds market day on Saturday, from the opening hour to the closing hour', () => {
    const village = foundedVillage(8);
    // 2026-12-12 is a Saturday.
    expect(of(calendarAt(village, '2026-12-12T07'), 'calendar.event_started')).toEqual([]);
    const opening = calendarAt(village, '2026-12-12T08');
    expect(of(opening, 'calendar.event_started')).toMatchObject([{ kind: 'market_day', placeId: 'market', subjectIds: [], endsAt: '2026-12-12T16' }]);
    // Already running: not started again.
    const running = new Tick(opening.state, rules, '2026-12-12T09', 'seed');
    runCalendar(running);
    expect(of(running, 'calendar.event_started')).toEqual([]);
    // A village that wakes up in the middle of market day still has its market.
    expect(of(calendarAt(village, '2026-12-12T15'), 'calendar.event_started')).toMatchObject([{ kind: 'market_day', endsAt: '2026-12-12T16' }]);
    expect(of(calendarAt(village, '2026-12-12T16'), 'calendar.event_started')).toEqual([]);
    expect(of(calendarAt(village, '2026-12-11T10'), 'calendar.event_started')).toEqual([]);
  });

  it('ends an event at the first hour in which it is over', () => {
    const village = foundedVillage(8);
    const opening = calendarAt(village, '2026-12-12T08');
    const eventId = of(opening, 'calendar.event_started')[0]?.eventId;
    const still = new Tick(opening.state, rules, '2026-12-12T15', 'seed');
    runCalendar(still);
    expect(of(still, 'calendar.event_ended')).toEqual([]);
    const closing = new Tick(opening.state, rules, '2026-12-12T16', 'seed');
    runCalendar(closing);
    expect(of(closing, 'calendar.event_ended')).toEqual([{ eventId, kind: 'market_day' }]);
    expect(closing.state.calendarEvents).toEqual({});
  });

  it('holds rest day on Sunday, all day', () => {
    const village = foundedVillage(8);
    // 2026-12-13 is a Sunday.
    const sunday = calendarAt(village, '2026-12-13T00');
    expect(of(sunday, 'calendar.event_started')).toMatchObject([{ kind: 'rest_day', placeId: null, endsAt: '2026-12-14T00' }]);
    const monday = new Tick(sunday.state, rules, '2026-12-14T00', 'seed');
    runCalendar(monday);
    expect(of(monday, 'calendar.event_ended')).toMatchObject([{ kind: 'rest_day' }]);
    expect(of(monday, 'calendar.event_started')).toEqual([]);
  });

  it('takes its market day and rest day from the rules', () => {
    const village = foundedVillage(8);
    const moved = rulesWith((changed) => Object.assign(changed.calendar, { marketDay: 'friday', restDay: 'saturday' }));
    expect(of(calendarAt(village, '2026-12-11T08', moved), 'calendar.event_started').map((event) => event.kind)).toEqual(['market_day']);
    expect(of(calendarAt(village, '2026-12-12T08', moved), 'calendar.event_started').map((event) => event.kind)).toEqual(['rest_day']);
  });
});

describe('anniversaries (S4.4)', () => {
  it('compares the day of the year, in a later year', () => {
    expect(isAnniversary('2027-12-10', '2026-12-10')).toBe(true);
    expect(isAnniversary('2026-12-10', '2026-12-10')).toBe(false);
    expect(isAnniversary('2027-12-11', '2026-12-10')).toBe(false);
    expect(isAnniversary('2027-11-10', '2026-12-10')).toBe(false);
  });

  it("holds each citizen's birthday at their house hall on the anniversary of their arrival", () => {
    const village = withCitizen(foundedVillage(8), HERO, { bornHour: '2025-12-15T09' });
    // The founders arrived on 2026-12-10, so only the hero has a birthday on 2026-12-15.
    expect(of(calendarAt(village, '2026-12-15T16'), 'calendar.event_started')).toEqual([]);
    expect(of(calendarAt(village, '2026-12-15T17'), 'calendar.event_started')).toMatchObject([{ kind: 'birthday', placeId: 'stonegate-hall', subjectIds: [HERO], endsAt: '2026-12-15T19' }]);
    expect(of(calendarAt(village, '2026-12-15T18'), 'calendar.event_started')).toHaveLength(1);
    expect(of(calendarAt(village, '2026-12-15T19'), 'calendar.event_started')).toEqual([]);
    expect(of(calendarAt(village, '2026-12-16T17'), 'calendar.event_started')).toEqual([]);
    // One year on, every founder has a birthday.
    expect(of(calendarAt(foundedVillage(8), '2027-12-10T17'), 'calendar.event_started').filter((event) => event.kind === 'birthday')).toHaveLength(8);
    // The dead have none.
    expect(of(calendarAt(withCitizen(village, HERO, { status: 'dead' }), '2026-12-15T17'), 'calendar.event_started')).toEqual([]);
  });

  it("holds the Founders' Festival on the founding date, from the second year", () => {
    const village = foundedVillage(8);
    const festival = (hourId: string) => of(calendarAt(village, hourId), 'calendar.event_started').filter((event) => event.kind === 'founders_festival');
    expect(festival('2027-12-10T09')).toEqual([]);
    expect(festival('2027-12-10T10')).toMatchObject([{ placeId: 'square', subjectIds: [], endsAt: '2027-12-10T20' }]);
    expect(festival('2027-12-10T19')).toHaveLength(1);
    expect(festival('2027-12-10T20')).toEqual([]);
    expect(festival('2027-12-11T10')).toEqual([]);
    // Not on Founding Day itself.
    const first = new Tick(village, rules, '2026-12-10T12', 'seed');
    runCalendar(first);
    expect(of(first, 'calendar.event_started')).toEqual([]);
  });
});

describe('weather (S4.4)', () => {
  const weatherOn = (hourId: string, seed: string, using: Rules = rules) => calendarAt(foundedVillage(4), hourId, using, seed).state.weather;

  it('is the same for the same seed and day', () => {
    for (const seed of ['a', 'b', 'c', 'd']) expect(weatherOn('2026-12-20T00', seed)).toBe(weatherOn('2026-12-20T00', seed));
  });

  it('varies with the seed, by the weights of the season', () => {
    const seeds = Array.from({ length: 300 }, (_unused, index) => `seed-${String(index)}`);
    const count = (hourId: string): Record<string, number> => {
      const counts: Record<string, number> = {};
      for (const seed of seeds) counts[weatherOn(hourId, seed)] = (counts[weatherOn(hourId, seed)] ?? 0) + 1;
      return counts;
    };
    const winter = count('2027-01-15T00');
    expect(Object.keys(winter).sort(compareText)).toEqual(['clear', 'cloudy', 'fog', 'rain', 'snow']);
    // Summer weights: clear 8, cloudy 2, rain 2, fog 0, snow 0.
    const summer = count('2027-07-15T00');
    expect(Object.keys(summer).sort(compareText)).toEqual(['clear', 'cloudy', 'rain']);
    expect(summer.clear).toBeGreaterThan(150);
    expect(summer.clear).toBeLessThan(250);
  });

  it('never snows outside winter', () => {
    for (let index = 0; index < 200; index += 1) {
      expect(weatherOn('2027-04-10T00', `s${String(index)}`)).not.toBe('snow');
      expect(weatherOn('2027-10-10T00', `s${String(index)}`)).not.toBe('snow');
    }
  });

  it('is recorded as weather.changed only when it changes, and only at the start of a day', () => {
    const village = foundedVillage(4);
    const onlyRain = rulesWith((changed) => (changed.calendar.weather.winter = { clear: 0, cloudy: 0, rain: 1, fog: 0, snow: 0 }));
    const dry = { ...village, weather: 'clear' as const };
    const changed = calendarAt(dry, '2026-12-20T00', onlyRain);
    expect(of(changed, 'weather.changed')).toEqual([{ weather: 'rain', previous: 'clear' }]);
    expect(changed.events.find((event) => event.type === 'weather.changed')?.causes).toEqual([]);
    expect(of(calendarAt({ ...village, weather: 'rain' }, '2026-12-20T00', onlyRain), 'weather.changed')).toEqual([]);
    expect(of(calendarAt(dry, '2026-12-20T05', onlyRain), 'weather.changed')).toEqual([]);
  });
});

describe('daily stabilisers (S4.7)', () => {
  it('lets fame drift half a point a day toward what recent talk implies', () => {
    const village = foundedVillage(8);
    const tick = calendarAt(village, '2026-12-11T00');
    const drifted = of(tick, 'citizen.standing_changed');
    // Nobody is talked about, so everyone's fame drifts toward 0.
    expect(drifted).toHaveLength(8);
    for (const change of drifted) {
      const was = village.citizens[change.citizenId]!.standing;
      expect(change).toEqual({ citizenId: change.citizenId, skill: was.skill, wealth: was.wealth, fame: Math.round((was.fame - 0.5) * 100) / 100, reason: 'drift' });
    }
    expect(tick.events.filter((event) => event.type === 'citizen.standing_changed').every((event) => event.causes[0] === tick.dayCause)).toBe(true);
    // Not in the middle of a day.
    expect(of(calendarAt(village, '2026-12-11T01'), 'citizen.standing_changed')).toEqual([]);
  });

  it('drifts up toward 6 points of fame per point of loudness heard in the last 14 days', () => {
    let village = withCitizen(foundedVillage(8), HERO, { standing: { skill: 40, wealth: 40, fame: 20 } });
    const item = { signalId: 'n1', eventId: sampleHash(0x7b), kind: 'praise' as const, subjectId: HERO, houseId: 'stonegate', valence: 0.5, summary: 'Praised.' };
    village = { ...village, news: { n1: { ...item, loudness: 3, heard: 3, applyAt: '2026-12-15T10' }, n2: { ...item, signalId: 'n2', loudness: 2, heard: 2, applyAt: '2026-12-19T10' } } };
    const tick = calendarAt(village, '2026-12-20T00');
    expect(impliedFame(tick, HERO)).toBe(30);
    expect(of(tick, 'citizen.standing_changed').find((change) => change.citizenId === HERO)?.fame).toBe(20.5);
    // Close to the target, it lands on it and then stays.
    const near = calendarAt(withCitizen(village, HERO, { standing: { skill: 40, wealth: 40, fame: 30.3 } }), '2026-12-20T00');
    expect(of(near, 'citizen.standing_changed').find((change) => change.citizenId === HERO)?.fame).toBe(30);
    const there = calendarAt(withCitizen(village, HERO, { standing: { skill: 40, wealth: 40, fame: 30 } }), '2026-12-20T00');
    expect(of(there, 'citizen.standing_changed').find((change) => change.citizenId === HERO)).toBeUndefined();
    // Implied fame is never above 100.
    const loud = { ...village, news: { n1: { ...item, loudness: 10, heard: 10, applyAt: '2026-12-19T10' }, n2: { ...item, signalId: 'n2', loudness: 10, heard: 10, applyAt: '2026-12-19T11' } } };
    expect(impliedFame(calendarAt(loud, '2026-12-20T00'), HERO)).toBe(100);
  });

  it('raises a building by one stage a day until it opens', () => {
    const village = foundedVillage(8);
    const site = { id: 'newhouse-hall', type: 'house_hall' as const, state: 'construction1' as const, constructionStage: 1, houseId: 'oakhouse', plotIndex: 9 };
    const stages: unknown[] = [];
    let state: VillageState = { ...village, places: { ...village.places, [site.id]: site } };
    for (const hourId of ['2026-12-11T00', '2026-12-12T00', '2026-12-13T00', '2026-12-14T00']) {
      const tick = calendarAt(state, hourId);
      stages.push(of(tick, 'place.construction_advanced').map((event) => [event.place.constructionStage, event.place.state]));
      state = tick.state;
    }
    expect(stages).toEqual([[[2, 'construction2']], [[3, 'construction3']], [[4, 'open']], []]);
    expect(state.places[site.id]).toEqual({ ...site, constructionStage: 4, state: 'open' });
  });

  it('ends an outage at its hour, and never ends a retirement', () => {
    const outage = { cause: 'outage' as const, sinceHour: '2026-12-11T09', untilHour: '2026-12-12T00', retirementDate: null };
    const ill = withCitizen(foundedVillage(8), HERO, { status: 'ill', illness: outage });
    expect(of(calendarAt(ill, '2026-12-11T23'), 'citizen.recovered')).toEqual([]);
    expect(of(calendarAt(ill, '2026-12-12T00'), 'citizen.recovered')).toEqual([{ citizenId: HERO }]);
    expect(of(calendarAt(ill, '2026-12-12T05'), 'citizen.recovered')).toEqual([{ citizenId: HERO }]);
    const retiring = withCitizen(ill, HERO, { illness: { ...outage, cause: 'retirement', untilHour: null } });
    expect(of(calendarAt(retiring, '2026-12-20T00'), 'citizen.recovered')).toEqual([]);
  });

  it('lets a rumor fade at its hour (6.6)', () => {
    const village = foundedVillage(8);
    const rumor = { id: 'r1', signalId: 's1', stranger: null, summary: 'Word of a stranger.', startedHour: '2026-12-10T12', fadesAt: '2026-12-24T12' };
    const state = { ...village, rumors: { r1: rumor } };
    expect(of(calendarAt(state, '2026-12-24T11'), 'rumor.faded')).toEqual([]);
    const faded = calendarAt(state, '2026-12-24T12');
    expect(of(faded, 'rumor.faded')).toEqual([{ rumorId: 'r1' }]);
    expect(faded.state.rumors).toEqual({});
  });
});

describe('elections (S4.15)', () => {
  const voters = rules.calendar.election;
  // Day 30 of a village founded on 2026-12-10 is 2027-01-08.
  const ELECTION_DAY = '2027-01-08';

  it('are called every 30 town days, at the calling hour, among the most famous', () => {
    const village = foundedVillage(8);
    expect(of(calendarAt(village, '2027-01-07T12'), 'election.called')).toEqual([]);
    expect(of(calendarAt(village, `${ELECTION_DAY}T07`), 'election.called')).toEqual([]);
    const tick = calendarAt(village, `${ELECTION_DAY}T08`);
    const [called] = of(tick, 'election.called');
    // The four most famous founders, listed in id order.
    expect(called).toMatchObject({ candidateIds: ['oakhouse.ember.1', 'riverhall.ember.1', 'stonegate.ember.1', 'windmere.ember.1'], decidesAt: `${ELECTION_DAY}T18` });
    expect(tick.state.election).toMatchObject({ id: called?.electionId, calledHour: `${ELECTION_DAY}T08` });
    expect(tick.state.lastElectionDay).toBe(30);
    expect(of(tick, 'calendar.event_started').filter((event) => event.kind === 'election')).toMatchObject([{ placeId: 'square', endsAt: `${ELECTION_DAY}T18`, subjectIds: called?.candidateIds }]);
    expect(of(tick, 'storyline.opened')).toMatchObject([{ storyline: { type: 'election', stage: 'called', anchorId: called?.electionId, subjectIds: called?.candidateIds } }]);
    // Not called again while it is being held, nor the next day.
    const later = new Tick(tick.state, rules, `${ELECTION_DAY}T09`, 'seed');
    runCalendar(later);
    expect(of(later, 'election.called')).toEqual([]);
    expect(of(calendarAt({ ...village, lastElectionDay: 30 }, '2027-01-09T08'), 'election.called')).toEqual([]);
    expect(of(calendarAt({ ...village, lastElectionDay: 30 }, '2027-02-07T08'), 'election.called')).toHaveLength(1);
  });

  it('leave out the ill, and wait when nobody can stand', () => {
    const village = foundedVillage(8);
    const ill = withCitizen(village, 'oakhouse.ember.1', { status: 'ill' });
    expect(of(calendarAt(ill, `${ELECTION_DAY}T08`), 'election.called')[0]?.candidateIds).toEqual(['oakhouse.flint.1', 'riverhall.ember.1', 'stonegate.ember.1', 'windmere.ember.1']);
    const few = rulesWith((changed) => (changed.calendar.election.maxCandidates = 2));
    expect(of(calendarAt(village, `${ELECTION_DAY}T08`, few), 'election.called')[0]?.candidateIds).toEqual(['oakhouse.ember.1', 'riverhall.ember.1']);
    let nobody = village;
    for (const id of Object.keys(village.citizens)) nobody = withCitizen(nobody, id, { status: 'ill' });
    expect(of(calendarAt(nobody, `${ELECTION_DAY}T08`), 'election.called')).toEqual([]);
  });

  it('decide an hour later when called after the deciding hour has passed', () => {
    const late = calendarAt(foundedVillage(8), `${ELECTION_DAY}T20`);
    expect(of(late, 'election.called')[0]?.decidesAt).toBe(`${ELECTION_DAY}T21`);
    expect(of(calendarAt(foundedVillage(8), `${ELECTION_DAY}T18`), 'election.called')[0]?.decidesAt).toBe(`${ELECTION_DAY}T19`);
  });

  it('a vote goes to the candidate with the most fame plus half the voter\'s affinity', () => {
    const famous = sampleCitizen({ id: 'c.famous.1', standing: { skill: 50, wealth: 50, fame: 80 } });
    const liked = sampleCitizen({ id: 'c.liked.1', standing: { skill: 50, wealth: 50, fame: 50 } });
    const relation = (affinity: number) => ({ relationships: { 'c.liked.1': { affinity, trust: 50, label: 'friend' as const, met: true } } });
    // 80 against 50 + 0.5 * 50 = 75: fame wins. 50 + 0.5 * 70 = 85: affinity wins. 50 + 0.5 * 60 = 80: a tie goes to the first listed.
    expect(voteOf(sampleCitizen(relation(50)), [famous, liked], voters)).toBe('c.famous.1');
    expect(voteOf(sampleCitizen(relation(70)), [famous, liked], voters)).toBe('c.liked.1');
    expect(voteOf(sampleCitizen(relation(60)), [famous, liked], voters)).toBe('c.famous.1');
    expect(voteOf(sampleCitizen(), [famous, liked], voters)).toBe('c.famous.1');
    // A candidate likes themselves completely: 50 + 0.5 * 100 = 100.
    expect(voteOf(liked, [famous, liked], voters)).toBe('c.liked.1');
    expect(voteOf(sampleCitizen(relation(-100)), [liked], voters)).toBe('c.liked.1');
    expect(() => voteOf(sampleCitizen(), [], voters)).toThrow('a candidate to vote for');
  });

  it('are decided by fame and affinity at the deciding hour', () => {
    const village = foundedVillage(8);
    const called = calendarAt(village, `${ELECTION_DAY}T08`).state;
    const early = new Tick(called, rules, `${ELECTION_DAY}T17`, 'seed');
    runCalendar(early);
    expect(of(early, 'election.decided')).toEqual([]);

    // Each candidate votes for themselves. Of the other four, three go to the most famous (70); the fourth prefers
    // a housemate: fame 62.86 plus half the affinity of kin, 12.5, is more than 70.
    const plain = new Tick(called, rules, `${ELECTION_DAY}T18`, 'seed');
    runCalendar(plain);
    expect(of(plain, 'election.decided')).toEqual([
      {
        electionId: called.election?.id,
        winnerId: 'oakhouse.ember.1',
        previousMayorId: 'oakhouse.ember.1',
        tally: [
          { citizenId: 'oakhouse.ember.1', votes: 4 },
          { citizenId: 'riverhall.ember.1', votes: 2 },
          { citizenId: 'stonegate.ember.1', votes: 1 },
          { citizenId: 'windmere.ember.1', votes: 1 },
        ],
      },
    ]);
    expect(plain.state.mayorId).toBe('oakhouse.ember.1');
    expect(plain.state.election).toBeNull();

    // A less famous candidate whom the town loves wins instead.
    let fond = called;
    for (const id of Object.keys(called.citizens)) {
      if (id !== 'windmere.ember.1') fond = withCitizen(fond, id, { relationships: { ...fond.citizens[id]!.relationships, 'windmere.ember.1': { affinity: 90, trust: 80, label: 'close_friend', met: true } } });
    }
    const loved = new Tick(fond, rules, `${ELECTION_DAY}T18`, 'seed');
    runCalendar(loved);
    const [decided] = of(loved, 'election.decided');
    expect(decided?.winnerId).toBe('windmere.ember.1');
    expect(decided?.tally.find((entry) => entry.citizenId === 'windmere.ember.1')?.votes).toBe(5);
    expect(loved.state.mayorId).toBe('windmere.ember.1');
  });

  it('breaks a tie in votes by fame, then by id', () => {
    const village = foundedVillage(2);
    const even = { ...village, election: { id: 'e1', candidateIds: Object.keys(village.citizens), calledHour: `${ELECTION_DAY}T08`, decidesAt: `${ELECTION_DAY}T18` }, lastElectionDay: 30 };
    // Fame 50 and 45: each of the two votes for themselves, one vote each. The more famous wins.
    const close = withCitizen(withCitizen(even, 'oakhouse.ember.1', { standing: { skill: 1, wealth: 1, fame: 50 } }), 'riverhall.ember.1', { standing: { skill: 1, wealth: 1, fame: 45 } });
    const tick = calendarAt(close, `${ELECTION_DAY}T18`);
    expect(of(tick, 'election.decided')[0]).toMatchObject({ winnerId: 'oakhouse.ember.1', tally: [{ votes: 1 }, { votes: 1 }] });
    const level = withCitizen(withCitizen(even, 'oakhouse.ember.1', { standing: { skill: 1, wealth: 1, fame: 40 } }), 'riverhall.ember.1', { standing: { skill: 1, wealth: 1, fame: 40 } });
    expect(of(calendarAt(level, `${ELECTION_DAY}T18`), 'election.decided')[0]?.winnerId).toBe('oakhouse.ember.1');
    const reversed = withCitizen(level, 'riverhall.ember.1', { standing: { skill: 1, wealth: 1, fame: 41 } });
    expect(of(calendarAt(reversed, `${ELECTION_DAY}T18`), 'election.decided')[0]?.winnerId).toBe('riverhall.ember.1');
  });

  it('chooses among everyone when every candidate has gone, and waits in an empty town', () => {
    const village = foundedVillage(4);
    const held = { ...village, election: { id: 'e1', candidateIds: ['oakhouse.ember.1'], calledHour: `${ELECTION_DAY}T08`, decidesAt: `${ELECTION_DAY}T18` }, lastElectionDay: 30 };
    const gone = withCitizen(held, 'oakhouse.ember.1', { status: 'dead' });
    const [decided] = of(calendarAt(gone, `${ELECTION_DAY}T18`), 'election.decided');
    expect(decided?.winnerId).toBe('riverhall.ember.1');
    expect(decided?.tally).toHaveLength(3);
    let empty: VillageState = held;
    for (const id of Object.keys(held.citizens)) empty = withCitizen(empty, id, { residence: 'outskirts' });
    const waiting = calendarAt(empty, `${ELECTION_DAY}T18`);
    expect(of(waiting, 'election.decided')).toEqual([]);
    expect(waiting.state.election).not.toBeNull();
  });
});
