// Readings of the village, including the town mood table of Section 7.6 (S4.14).
import type { Citizen, Emotions, VillageState } from '@modelora/contracts';
import { rulesWith, sampleCitizen, sampleHash, samplePlace, sampleState, sampleStoryline, shippedRules } from '@modelora/testkit';
import { describe, expect, it } from 'vitest';

import {
  calendarEventsOf,
  dayPhase,
  desiredPlaceState,
  dominantEmotion,
  festivalActive,
  isUsable,
  mentorshipRole,
  newsValence,
  placeIdsOf,
  placeName,
  presentAt,
  recentLoudness,
  relationshipLabel,
  seasonOf,
  storylinesOf,
  strongestEmotion,
  townMoodOf,
  townsfolkOf,
} from './world.ts';

const rules = shippedRules();
const CALM: Emotions = { joy: 0, pride: 0, envy: 0, fear: 0, sadness: 0, anger: 0, shame: 0, grief: 0 };
const feeling = (emotions: Partial<Emotions>, extra: Partial<Citizen> = {}): Citizen => sampleCitizen({ emotions: { ...CALM, ...emotions }, ...extra });

describe('time of day and year (5.3)', () => {
  it('names the day phase of every hour', () => {
    const phases = Array.from({ length: 24 }, (_unused, hour) => dayPhase(rules.calendar, hour));
    expect(phases).toEqual([
      ...Array.from({ length: 5 }, () => 'night'),
      'dawn',
      'dawn',
      ...Array.from({ length: 11 }, () => 'day'),
      'dusk',
      'dusk',
      'evening',
      'evening',
      'night',
      'night',
    ]);
  });

  it('names the season of a date by its month', () => {
    expect(seasonOf(rules.calendar, '2026-12-10')).toBe('winter');
    expect(seasonOf(rules.calendar, '2027-02-28')).toBe('winter');
    expect(seasonOf(rules.calendar, '2027-03-01')).toBe('spring');
    expect(seasonOf(rules.calendar, '2027-06-15')).toBe('summer');
    expect(seasonOf(rules.calendar, '2027-09-30')).toBe('autumn');
    const broken = rulesWith((changed) => (changed.calendar.seasons.summer = [6, 7, 7]));
    expect(() => seasonOf(broken.calendar, '2027-08-01')).toThrow('missing a season for month 8');
  });
});

describe('news readings', () => {
  it('gives the rulebook valence for data signals and the item valence for text signals', () => {
    expect(newsValence({ kind: 'praise', valence: 0.3 }, rules)).toBeCloseTo(0.3, 12);
    expect(newsValence({ kind: 'death', valence: 0.3 }, rules)).toBe(-1);
    expect(newsValence({ kind: 'birth', valence: -1 }, rules)).toBeCloseTo(0.6, 12);
  });

  it('adds up the loudness heard about a subject inside a window of days', () => {
    const state = sampleState();
    const item = state.news[sampleHash(0x71)]!;
    state.news = {
      a: { ...item, signalId: 'a', loudness: 4, applyAt: '2026-12-22T14' },
      b: { ...item, signalId: 'b', loudness: 2, applyAt: '2026-12-16T15' },
      c: { ...item, signalId: 'c', loudness: 1, applyAt: '2026-12-15T14' },
      d: { ...item, signalId: 'd', loudness: 8, applyAt: '2026-12-22T15' },
      e: { ...item, signalId: 'e', loudness: 9, subjectId: 'oakhouse.flint.1' },
    };
    // Within 7 days of hour 14 on the 22nd: a (now) and b (just under 6 days). c is exactly 7 days old; d is in the future.
    expect(recentLoudness(state, 'oakhouse.ember.2', '2026-12-22T14', 7)).toBe(6);
    expect(recentLoudness(state, 'oakhouse.ember.2', '2026-12-22T14', 8)).toBe(7);
    expect(recentLoudness(state, 'oakhouse.ember.2', '2026-12-22T15', 7)).toBe(14);
    expect(recentLoudness(state, 'oakhouse.flint.1', '2026-12-22T14', 7)).toBe(9);
    expect(recentLoudness(state, 'nobody', '2026-12-22T14', 7)).toBe(0);
    // A rumor is only talk: it never counts (6.6).
    state.news.r = { ...item, signalId: 'r', kind: 'rumor', loudness: 10, applyAt: '2026-12-22T14' };
    expect(recentLoudness(state, 'oakhouse.ember.2', '2026-12-22T14', 7)).toBe(6);
  });

  it('adds loudness up exactly, whatever ids the news was given (P3)', () => {
    const state = sampleState();
    const item = state.news[sampleHash(0x71)]!;
    const heard = (loudnesses: number[]): number => {
      state.news = Object.fromEntries(loudnesses.map((loudness, index) => [`n${String(index)}`, { ...item, signalId: `n${String(index)}`, loudness, applyAt: '2026-12-22T14' }]));
      return recentLoudness(state, 'oakhouse.ember.2', '2026-12-22T14', 7);
    };
    // Added as they come these differ: 0.3 + 0.3 + 2.4 is 3, and 2.4 + 0.3 + 0.3 is 2.9999999999999996.
    expect(heard([0.3, 0.3, 2.4])).toBe(3);
    expect(heard([2.4, 0.3, 0.3])).toBe(3);
    expect(heard([0.1, 0.2])).toBeCloseTo(0.3, 12);
    expect(heard([1.15, 1.15, 1.15])).toBeCloseTo(3.45, 12);
    expect(heard([])).toBe(0);
  });
});

describe('emotions', () => {
  it('finds the dominant emotion: the strongest at or above the level at which it shows', () => {
    expect(dominantEmotion({ ...CALM, joy: 40, grief: 70 }, 30)).toBe('grief');
    expect(dominantEmotion({ ...CALM, joy: 29.9 }, 30)).toBeNull();
    expect(dominantEmotion({ ...CALM, joy: 30 }, 30)).toBe('joy');
    expect(dominantEmotion(CALM, 30)).toBeNull();
    // Equally strong: the first in the fixed order of emotions.
    expect(dominantEmotion({ ...CALM, envy: 50, anger: 50 }, 30)).toBe('envy');
    expect(dominantEmotion(CALM, 0)).toBe('joy');
  });

  it('finds the strength of the strongest emotion', () => {
    expect(strongestEmotion({ ...CALM, shame: 12, fear: 44 })).toBe(44);
    expect(strongestEmotion(CALM)).toBe(0);
  });
});

describe('relationship labels (5.2)', () => {
  const labels = rules.behavior.relationships;
  const label = (affinity: number, met = true, sameHouse = false, role: 'mentor' | 'apprentice' | null = null) => relationshipLabel({ affinity, met }, { sameHouse, role }, labels);

  it('goes by affinity between strangers', () => {
    expect(label(-60)).toBe('enemy');
    expect(label(-59.9)).toBe('rival');
    expect(label(-30)).toBe('rival');
    expect(label(-29.9)).toBe('acquaintance');
    expect(label(29.9)).toBe('acquaintance');
    expect(label(30)).toBe('friend');
    expect(label(59.9)).toBe('friend');
    expect(label(60)).toBe('close_friend');
  });

  it('keeps someone only heard of a stranger until they are liked a little or met', () => {
    expect(label(0, false)).toBe('stranger');
    expect(label(4.9, false)).toBe('stranger');
    expect(label(5, false)).toBe('acquaintance');
    expect(label(0, true)).toBe('acquaintance');
    expect(label(40, false)).toBe('friend');
  });

  it('calls housemates kin unless they have fallen out, and gives a mentorship its own labels', () => {
    expect(label(0, true, true)).toBe('kin');
    expect(label(80, true, true)).toBe('kin');
    expect(label(-30, true, true)).toBe('rival');
    expect(label(-70, true, true)).toBe('enemy');
    expect(label(40, true, false, 'mentor')).toBe('mentor');
    expect(label(40, true, true, 'apprentice')).toBe('apprentice');
    expect(label(-40, true, false, 'mentor')).toBe('rival');
  });

  it('reads the roles of an open mentorship: the first subject is the mentor', () => {
    const state = sampleState();
    state.storylines = { m: sampleStoryline({ id: 'm', type: 'mentorship', subjectIds: ['a', 'b'] }), r: sampleStoryline({ id: 'r', type: 'rivalry', subjectIds: ['c', 'd'] }) };
    expect(mentorshipRole(state, 'b', 'a')).toBe('mentor');
    expect(mentorshipRole(state, 'a', 'b')).toBe('apprentice');
    expect(mentorshipRole(state, 'a', 'c')).toBeNull();
    expect(mentorshipRole(state, 'c', 'd')).toBeNull();
    expect(mentorshipRole(state, 'd', 'c')).toBeNull();
  });
});

describe('town mood (S4.14): the first matching row wins', () => {
  const mood = rules.behavior.townMood;
  const of = (citizens: Citizen[], festival = false) => townMoodOf(citizens, festival, mood);
  const calm = feeling({});

  it('mourning: f(grief) >= 0.1 as shipped (0.25 in the table of 7.6, tuned by D-051), even when the town is also angry, afraid and joyful', () => {
    const town = [feeling({ grief: 60, anger: 90, fear: 90, joy: 90 }), feeling({ anger: 90, joy: 90 }), feeling({ fear: 90 }), calm];
    expect(of(town, true)).toEqual({ mood: 'mourning', fractions: { grief: 0.25, anger: 0.5, fear: 0.5, joy: 0.5, envy: 0 } });
    expect(of([feeling({ grief: 59.9 }), calm, calm, calm]).mood).toBe('calm');
    const others = (count: number): Citizen[] => Array.from({ length: count }, () => calm);
    expect(of([feeling({ grief: 100 }), ...others(9)]).mood).toBe('mourning');
    expect(of([feeling({ grief: 100 }), ...others(10)]).mood).toBe('calm');
  });

  it('unrest: f(anger) + f(fear) >= 0.35, ahead of festive and tense', () => {
    expect(of([feeling({ anger: 60 }), feeling({ fear: 60 }), feeling({ joy: 80 }), feeling({ joy: 80 })], true).mood).toBe('unrest');
    // One citizen both angry and afraid counts in both fractions: 0.2 + 0.2 = 0.4.
    expect(of([feeling({ anger: 70, fear: 70 }), calm, calm, calm, calm]).mood).toBe('unrest');
    // 1 of 3 angry is 0.33: not enough.
    expect(of([feeling({ anger: 70 }), calm, calm]).mood).toBe('tense');
    expect(of([feeling({ anger: 70 }), feeling({ fear: 70 }), calm, calm, calm, calm]).mood).toBe('tense');
  });

  it('festive: f(joy) >= 0.35, or a festival is active', () => {
    expect(of([feeling({ joy: 60 }), feeling({ joy: 60 }), calm, calm, calm]).mood).toBe('festive');
    expect(of([feeling({ joy: 60 }), calm, calm]).mood).toBe('calm');
    expect(of([calm, calm, calm], true).mood).toBe('festive');
    // A festival does not hide tension below it in the table, but it outranks it.
    expect(of([feeling({ envy: 70 }), calm, calm, calm], true).mood).toBe('festive');
  });

  it('tense: f(envy) + f(fear) + f(anger) >= 0.20', () => {
    expect(of([feeling({ envy: 60 }), calm, calm, calm, calm]).mood).toBe('tense');
    expect(of([feeling({ envy: 60 }), calm, calm, calm, calm, calm]).mood).toBe('calm');
    expect(of([feeling({ fear: 60 }), calm, calm, calm, calm]).mood).toBe('tense');
    expect(of([feeling({ anger: 60 }), calm, calm, calm, calm]).mood).toBe('tense');
    expect(of([feeling({ envy: 60 }), feeling({ fear: 60 }), ...Array.from({ length: 8 }, () => calm)]).mood).toBe('tense');
  });

  it('calm otherwise, and for an empty town', () => {
    expect(of([feeling({ sadness: 100, shame: 100, pride: 100 }), calm])).toEqual({ mood: 'calm', fractions: { grief: 0, anger: 0, fear: 0, joy: 0, envy: 0 } });
    expect(of([])).toEqual({ mood: 'calm', fractions: { grief: 0, anger: 0, fear: 0, joy: 0, envy: 0 } });
  });

  it('counts only the living', () => {
    const dead = feeling({ grief: 100 }, { status: 'dead' });
    expect(of([dead, dead, calm, calm]).mood).toBe('calm');
    expect(of([feeling({ grief: 100 }), dead, dead, dead]).mood).toBe('mourning');
  });

  it('reads its thresholds from the rules', () => {
    const jumpy = rulesWith((changed) => Object.assign(changed.behavior.townMood, { emotionAt: 10, tenseEnvyFearAnger: 0.5 }));
    expect(townMoodOf([feeling({ envy: 10 }), calm], false, jumpy.behavior.townMood).mood).toBe('tense');
    expect(townMoodOf([feeling({ envy: 9 }), calm], false, jumpy.behavior.townMood).mood).toBe('calm');
    expect(townMoodOf([feeling({ envy: 10 }), calm, calm], false, jumpy.behavior.townMood).mood).toBe('calm');
  });

  it('knows when a festival is on', () => {
    const state = sampleState();
    expect(festivalActive(state)).toBe(false);
    const market = state.calendarEvents[sampleHash(0x41)]!;
    expect(festivalActive({ ...state, calendarEvents: { f: { ...market, id: 'f', kind: 'festival' } } })).toBe(true);
    expect(festivalActive({ ...state, calendarEvents: { f: { ...market, id: 'f', kind: 'founders_festival' } } })).toBe(true);
    expect(festivalActive({ ...state, calendarEvents: { f: { ...market, id: 'f', kind: 'birthday' } } })).toBe(false);
  });
});

describe('places', () => {
  const state = (overrides: Partial<VillageState> = {}): VillageState => ({ ...sampleState(), calendarEvents: {}, ...overrides });
  const market = samplePlace({ id: 'market', type: 'market' });

  it('shows the market closed outside its hours', () => {
    expect(desiredPlaceState(market, state(), rules, 7)).toEqual({ state: 'closed', reason: 'hours' });
    expect(desiredPlaceState(market, state(), rules, 8)).toEqual({ state: 'open', reason: 'hours' });
    expect(desiredPlaceState(market, state(), rules, 15)).toEqual({ state: 'open', reason: 'hours' });
    expect(desiredPlaceState(market, state(), rules, 16)).toEqual({ state: 'closed', reason: 'hours' });
    expect(desiredPlaceState(samplePlace(), state(), rules, 3)).toEqual({ state: 'open', reason: 'hours' });
  });

  it('shutters the market and the school in unrest, and nothing else', () => {
    const unrest = state({ townMood: 'unrest' });
    expect(desiredPlaceState(market, unrest, rules, 10)).toEqual({ state: 'shuttered', reason: 'mood' });
    expect(desiredPlaceState(samplePlace({ id: 'school', type: 'school' }), unrest, rules, 10)).toEqual({ state: 'shuttered', reason: 'mood' });
    expect(desiredPlaceState(samplePlace({ id: 'tavern', type: 'tavern' }), unrest, rules, 10)).toEqual({ state: 'open', reason: 'hours' });
    // When the unrest is over, the reopening is put down to the mood.
    expect(desiredPlaceState({ ...market, state: 'shuttered' }, state(), rules, 10)).toEqual({ state: 'open', reason: 'mood' });
  });

  it('decorates the place of a festival or a feast', () => {
    const event = { id: 'f', kind: 'festival' as const, placeId: 'square', subjectIds: [], startedHour: '2026-12-22T10', endsAt: '2026-12-22T16' };
    expect(desiredPlaceState(samplePlace(), state({ calendarEvents: { f: event } }), rules, 12)).toEqual({ state: 'decorated', reason: 'calendar' });
    expect(desiredPlaceState(samplePlace({ id: 'tavern', type: 'tavern' }), state({ calendarEvents: { f: { ...event, kind: 'feast', placeId: 'tavern' } } }), rules, 12)?.state).toBe('decorated');
    expect(desiredPlaceState(samplePlace(), state({ calendarEvents: { f: { ...event, kind: 'founders_festival' } } }), rules, 12)?.state).toBe('decorated');
    expect(desiredPlaceState(samplePlace(), state({ calendarEvents: { f: { ...event, kind: 'funeral' } } }), rules, 12)?.state).toBe('open');
    expect(desiredPlaceState(samplePlace({ id: 'tavern', type: 'tavern' }), state({ calendarEvents: { f: event } }), rules, 12)?.state).toBe('open');
    expect(desiredPlaceState({ ...samplePlace(), state: 'decorated' }, state(), rules, 12)).toEqual({ state: 'open', reason: 'calendar' });
  });

  it('leaves a building that is still going up to its construction events', () => {
    expect(desiredPlaceState(samplePlace({ constructionStage: 3, state: 'construction3' }), state({ townMood: 'unrest' }), rules, 12)).toBeNull();
    expect(desiredPlaceState(samplePlace({ constructionStage: 4 }), state(), rules, 12)).not.toBeNull();
  });

  it('says where citizens can act', () => {
    expect(isUsable(samplePlace())).toBe(true);
    expect(isUsable(samplePlace({ state: 'decorated' }))).toBe(true);
    expect(isUsable(samplePlace({ state: 'crowded' }))).toBe(true);
    expect(isUsable(samplePlace({ state: 'closed' }))).toBe(false);
    expect(isUsable(samplePlace({ state: 'shuttered' }))).toBe(false);
    expect(isUsable(samplePlace({ constructionStage: 3, state: 'construction3' }))).toBe(false);
    // A home is always usable by its own, even while it is being built.
    expect(isUsable(samplePlace({ type: 'home', constructionStage: 1, state: 'construction1' }))).toBe(true);
  });

  it('names places for briefs and captions', () => {
    const village = sampleState();
    village.places['town-hall'] = samplePlace({ id: 'town-hall', type: 'town_hall' });
    village.places['oakhouse-home-1'] = samplePlace({ id: 'oakhouse-home-1', type: 'home', houseId: 'oakhouse', plotIndex: 0 });
    expect(placeName(village, 'square')).toBe('the square');
    expect(placeName(village, 'town-hall')).toBe('the town hall');
    expect(placeName(village, 'oakhouse-hall')).toBe('the hall of Oakhouse');
    expect(placeName(village, 'oakhouse-home-1')).toBe('a home of Oakhouse');
    expect(() => placeName(village, 'nowhere')).toThrow('missing place "nowhere"');
  });
});

describe('who and what is where', () => {
  it('lists the citizens at a place: someone with no recorded position is at home', () => {
    const state = sampleState();
    state.citizens.a = sampleCitizen({ id: 'a', position: null, homeId: 'school' });
    state.citizens.b = sampleCitizen({ id: 'b', position: { placeId: 'school', spotId: 'seat-1', x: 1, y: 1 }, status: 'dead' });
    state.citizens.c = sampleCitizen({ id: 'c', position: { placeId: 'school', spotId: 'seat-2', x: 1, y: 1 }, residence: 'outskirts' });
    expect(presentAt(state, 'school').map((citizen) => citizen.id)).toEqual(['a', 'oakhouse.flint.1']);
    expect(presentAt(state, 'workshop-row').map((citizen) => citizen.id)).toEqual(['oakhouse.ember.2']);
    expect(presentAt(state, 'square')).toEqual([]);
  });

  it('lists the townsfolk in id order, without the dead and those on the outskirts', () => {
    const state = sampleState();
    state.citizens.zed = sampleCitizen({ id: 'zed', status: 'ill' });
    state.citizens.amy = sampleCitizen({ id: 'amy' });
    state.citizens.bob = sampleCitizen({ id: 'bob', status: 'dead' });
    state.citizens.cat = sampleCitizen({ id: 'cat', residence: 'outskirts' });
    expect(townsfolkOf(state).map((citizen) => citizen.id)).toEqual(['amy', 'oakhouse.ember.2', 'oakhouse.flint.1', 'zed']);
    expect(townsfolkOf(state)).toBe(townsfolkOf(state));
  });

  it('lists the storylines of a subject, the calendar events and the places, each in id order', () => {
    const state = sampleState();
    state.storylines = {
      b: sampleStoryline({ id: 'b', subjectIds: ['x', 'y'] }),
      a: sampleStoryline({ id: 'a', subjectIds: ['y'] }),
      c: sampleStoryline({ id: 'c', subjectIds: ['z'] }),
    };
    expect(storylinesOf(state, 'y').map((storyline) => storyline.id)).toEqual(['a', 'b']);
    expect(storylinesOf(state, 'x').map((storyline) => storyline.id)).toEqual(['b']);
    expect(storylinesOf(state, 'nobody')).toEqual([]);
    const market = state.calendarEvents[sampleHash(0x41)]!;
    state.calendarEvents = { z: { ...market, id: 'z' }, k: { ...market, id: 'k' } };
    expect(calendarEventsOf(state).map((event) => event.id)).toEqual(['k', 'z']);
    expect(placeIdsOf(state)).toEqual(['oakhouse-hall', 'square']);
  });
});
