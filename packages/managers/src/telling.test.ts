// The sentences of the ticker, of a day's happenings and of a citizen's history: every one a
// template with names put in. Each kind of event is told here from a real, valid event.
import { NO_EFFECTS, NewEventSchema, TICKER_EVENT_TYPES } from '@modelora/contracts';
import type { EventType, NewEvent, NewEventOf, Rules } from '@modelora/contracts';
import { SAMPLE_HOUR, SAMPLE_RULES_VERSION, rulesWith, sampleActionEvent, sampleCitizen, sampleHash, sampleHouse, samplePlace, sampleState, sampleStoryline, shippedRules } from '@modelora/testkit';
import { compareText, InvariantError } from '@modelora/utilities';
import { describe, expect, it } from 'vitest';

import { Teller, fillSlots, happeningsOf, minuteOf, placeNameOf } from './telling.ts';
import type { Telling, TickerType } from './telling.ts';

const EMBER = 'oakhouse.ember.2';
const FLINT = 'oakhouse.flint.1';
const NEWCOMER = 'oakhouse.wren.1';

/** Templates that show every slot a teller fills, so a sentence here says exactly what was put in. */
const SHOWN: Record<TickerType, string> = {
  'citizen.arrived': 'arrived: {subject} of {house}',
  'citizen.heir_born': 'heir: {subject} of {house}',
  'citizen.updated': 'updated: {subject}',
  'citizen.ability_gained': 'gained: {subject}',
  'citizen.ability_lost': 'lost: {subject}',
  'citizen.fell_ill': 'ill: {subject}',
  'citizen.recovered': 'well: {subject}',
  'citizen.died': 'died: {subject}',
  'citizen.job_changed': 'job: {subject}',
  'house.founded': 'founded: {house}',
  'house.standing_changed': 'standing: {house}',
  'place.construction_advanced': 'building: {place}',
  'rumor.started': 'a rumor started',
  'rumor.resolved': 'true: {subject}',
  'rumor.faded': 'a rumor faded',
  'storyline.opened': 'story: {subject}',
  'storyline.closed': 'story over: {subject}',
  'election.called': 'election: {count}',
  'election.decided': 'mayor: {subject}',
  'calendar.event_started': '{name} at {place}',
  'weather.changed': 'weather: {name}',
  'town.mood_changed': 'mood: {name}',
  'world.time_skipped': 'slept: {count}',
  'registry.moved_to_outskirts': 'left: {subject}',
};
const shown = (): Rules =>
  rulesWith((rules) => {
    rules.templates.ticker = { ...SHOWN };
  });

let made = 0;
function event<T extends EventType>(type: T, payload: NewEventOf<T>['payload'], minute = 5): NewEvent {
  made += 1;
  return { id: sampleHash(0x1000 + made), hourId: SAMPLE_HOUR, at: `${SAMPLE_HOUR}:${String(minute).padStart(2, '0')}Z`, type, schemaVersion: 1, rulesVersion: SAMPLE_RULES_VERSION, causes: [sampleHash(0x02)], payload } as NewEvent;
}

/** One valid event of every kind the ticker tells, about the village of `sampleState`. */
const EVENTS: Record<TickerType, () => NewEvent> = {
  'citizen.arrived': () => event('citizen.arrived', { citizen: sampleCitizen({ id: NEWCOMER, displayName: 'Wren 1', lineId: 'oakhouse.wren', generation: '1' }), rumorId: null }),
  'citizen.heir_born': () => event('citizen.heir_born', { citizen: sampleCitizen({ id: 'oakhouse.ember.3', displayName: 'Ember 3', generation: '3' }), parentId: EMBER }),
  'citizen.updated': () => event('citizen.updated', { citizenId: EMBER, displayName: 'Ember 2 Swift', priceLevel: 40, capabilities: [], placeId: 'square', reason: 'catalog_update' }),
  'citizen.ability_gained': () => event('citizen.ability_gained', { citizenId: EMBER, faculty: 'seeing', level: 2, capability: 'vision', placeId: 'square' }),
  'citizen.ability_lost': () => event('citizen.ability_lost', { citizenId: FLINT, faculty: 'seeing', level: 0, capability: 'vision', placeId: 'oakhouse-hall' }),
  'citizen.fell_ill': () => event('citizen.fell_ill', { citizenId: EMBER, cause: 'retirement', untilHour: null, retirementDate: '2026-12-28' }),
  'citizen.recovered': () => event('citizen.recovered', { citizenId: EMBER }),
  'citizen.died': () => event('citizen.died', { citizenId: FLINT, cause: 'retired', funeralHour: '2026-12-23T15' }),
  'citizen.job_changed': () => event('citizen.job_changed', { citizenId: EMBER, job: 'teacher', previousJob: null, workplaceId: 'square', workSpotId: 'work-1' }),
  'house.founded': () => event('house.founded', { house: sampleHouse({ id: 'farhold', name: 'Farhold', hallId: 'farhold-hall', plotIndex: 1 }) }),
  'house.standing_changed': () => event('house.standing_changed', { houseId: 'oakhouse', standing: 55, wealth: 50, relations: [], reason: 'news' }),
  'place.construction_advanced': () => event('place.construction_advanced', { place: samplePlace({ id: 'oakhouse-home-2', type: 'home', houseId: 'oakhouse', plotIndex: 0, constructionStage: 1 }) }),
  'rumor.started': () =>
    event('rumor.started', {
      rumor: { id: sampleHash(0x63), signalId: sampleHash(0x64), stranger: { id: 'stranger.zephyr', name: 'Zephyr', houseId: null }, summary: 'A newcomer called Zephyr is said to be on the way.', startedHour: SAMPLE_HOUR, fadesAt: '2027-01-05T14' },
      placeId: 'square',
    }),
  'rumor.resolved': () => event('rumor.resolved', { rumorId: sampleHash(0x61), citizenId: 'stranger.wren', believerIds: [EMBER], effects: NO_EFFECTS }),
  'rumor.faded': () => event('rumor.faded', { rumorId: sampleHash(0x61) }),
  'storyline.opened': () => event('storyline.opened', { storyline: sampleStoryline({ id: sampleHash(0x52), type: 'rivalry', stage: 'spark', subjectIds: [EMBER, FLINT] }) }),
  'storyline.closed': () => event('storyline.closed', { storylineId: sampleHash(0x51), outcome: 'settled' }),
  'election.called': () => event('election.called', { electionId: sampleHash(0x31), candidateIds: [EMBER, FLINT], decidesAt: '2026-12-22T20' }),
  'election.decided': () => event('election.decided', { electionId: sampleHash(0x31), winnerId: FLINT, previousMayorId: null, tally: [{ citizenId: FLINT, votes: 2 }] }),
  'calendar.event_started': () => event('calendar.event_started', { eventId: sampleHash(0x42), kind: 'market_day', placeId: 'square', subjectIds: [EMBER, 'oakhouse', 'nobody.known.1'], endsAt: '2026-12-22T16' }),
  'weather.changed': () => event('weather.changed', { weather: 'rain', previous: 'clear' }),
  'town.mood_changed': () => event('town.mood_changed', { mood: 'tense', previous: 'calm', fractions: { grief: 0, anger: 0.1, fear: 0.2, joy: 0, envy: 0 } }),
  'world.time_skipped': () => event('world.time_skipped', { fromHour: '2026-12-22T15', toHour: '2026-12-23T15', hours: 24 }),
  'registry.moved_to_outskirts': () => event('registry.moved_to_outskirts', { citizenId: EMBER, attention: 0 }),
};

/** What the teller says of each of those events: the sentence, where, and about whom. */
const TOLD: Record<TickerType, { text: string; placeId: string | null; citizenIds: string[] }> = {
  'citizen.arrived': { text: 'arrived: Wren 1 of Oakhouse', placeId: null, citizenIds: [NEWCOMER] },
  'citizen.heir_born': { text: 'heir: Ember 3 of Oakhouse', placeId: null, citizenIds: ['oakhouse.ember.3', EMBER] },
  'citizen.updated': { text: 'updated: Ember 2 Swift', placeId: 'square', citizenIds: [EMBER] },
  'citizen.ability_gained': { text: 'gained: Ember 2', placeId: 'square', citizenIds: [EMBER] },
  'citizen.ability_lost': { text: 'lost: Flint', placeId: 'oakhouse-hall', citizenIds: [FLINT] },
  'citizen.fell_ill': { text: 'ill: Ember 2', placeId: null, citizenIds: [EMBER] },
  'citizen.recovered': { text: 'well: Ember 2', placeId: null, citizenIds: [EMBER] },
  'citizen.died': { text: 'died: Flint', placeId: null, citizenIds: [FLINT] },
  'citizen.job_changed': { text: 'job: Ember 2', placeId: 'square', citizenIds: [EMBER] },
  'house.founded': { text: 'founded: Farhold', placeId: null, citizenIds: [] },
  'house.standing_changed': { text: 'standing: Oakhouse', placeId: null, citizenIds: [] },
  'place.construction_advanced': { text: 'building: a home of Oakhouse', placeId: 'oakhouse-home-2', citizenIds: [] },
  'rumor.started': { text: 'a rumor started', placeId: 'square', citizenIds: [] },
  'rumor.resolved': { text: 'true: Wren', placeId: null, citizenIds: ['stranger.wren'] },
  'rumor.faded': { text: 'a rumor faded', placeId: null, citizenIds: [] },
  'storyline.opened': { text: 'story: Ember 2 and Flint', placeId: null, citizenIds: [EMBER, FLINT] },
  'storyline.closed': { text: 'story over: Ember 2', placeId: null, citizenIds: [EMBER] },
  'election.called': { text: 'election: 2', placeId: null, citizenIds: [EMBER, FLINT] },
  'election.decided': { text: 'mayor: Flint', placeId: null, citizenIds: [FLINT] },
  'calendar.event_started': { text: 'Market day at the square', placeId: 'square', citizenIds: [EMBER] },
  'weather.changed': { text: 'weather: rain', placeId: null, citizenIds: [] },
  'town.mood_changed': { text: 'mood: tense', placeId: null, citizenIds: [] },
  'world.time_skipped': { text: 'slept: 24', placeId: null, citizenIds: [] },
  'registry.moved_to_outskirts': { text: 'left: Ember 2', placeId: null, citizenIds: [EMBER] },
};

describe('filling a template', () => {
  it('puts each value in its slot, as often as the slot appears', () => {
    expect(fillSlots('{subject} met {other}; {subject} left.', { subject: 'Ember', other: 'Flint' })).toBe('Ember met Flint; Ember left.');
    expect(fillSlots('Nothing to fill.', {})).toBe('Nothing to fill.');
    expect(fillSlots('{a}{b}', { a: '', b: 'x', unused: 'y' })).toBe('x');
  });

  it('leaves alone what is not a slot: a slot is lowercase letters in braces', () => {
    expect(fillSlots('{Subject} {sub ject} {s1} {} { subject }', { subject: 'Ember' })).toBe('{Subject} {sub ject} {s1} {} { subject }');
  });

  it('refuses a slot it was given no value for, naming the slot and the template', () => {
    const fill = (): string => fillSlots('{subject} of {house}', { subject: 'Ember', house: undefined });
    expect(fill).toThrow(InvariantError);
    expect(fill).toThrow('a template uses a slot that was given no value');
    const thrown = ((): InvariantError => {
      try {
        fill();
      } catch (error) {
        if (!(error instanceof InvariantError)) throw error;
        return error;
      }
      throw new Error('expected an InvariantError');
    })();
    expect(thrown.context).toEqual({ slot: 'house', template: '{subject} of {house}' });
  });
});

describe('small readings', () => {
  it('reads the minute of an event from its time', () => {
    expect(minuteOf({ at: '2026-12-22T14:05Z' })).toBe(5);
    expect(minuteOf({ at: '2026-12-22T14:00Z' })).toBe(0);
    expect(minuteOf({ at: '2026-12-22T14:59Z' })).toBe(59);
    expect(minuteOf({ at: '2026-12-22T23:40Z' })).toBe(40);
  });

  it('names a place the way a caption does', () => {
    expect(placeNameOf({ id: 'oakhouse-hall', type: 'house_hall' }, 'Oakhouse')).toBe('the hall of Oakhouse');
    expect(placeNameOf({ id: 'oakhouse-home-1', type: 'home' }, 'Oakhouse')).toBe('a home of Oakhouse');
    expect(placeNameOf({ id: 'square', type: 'square' }, null)).toBe('the square');
    expect(placeNameOf({ id: 'workshop-row', type: 'workshop' }, null)).toBe('the workshop row');
    expect(placeNameOf({ id: 'notice_board-east-side', type: 'square' }, null)).toBe('the notice board east side');
    // A hall nobody's house owns is named by its id like any other place.
    expect(placeNameOf({ id: 'old-hall', type: 'house_hall' }, null)).toBe('the old hall');
  });
});

describe('the names a teller knows', () => {
  const teller = new Teller(shippedRules(), sampleState());

  it('names citizens, candidates, strangers of a rumor and houses, and calls anyone else someone', () => {
    expect(teller.nameOf(EMBER)).toBe('Ember 2');
    expect(teller.nameOf(FLINT)).toBe('Flint');
    expect(teller.nameOf('oakhouse.ember.3')).toBe('Ember 3');
    expect(teller.nameOf('stranger.wren')).toBe('Wren');
    expect(teller.nameOf('oakhouse')).toBe('Oakhouse');
    expect(teller.nameOf('nobody.known.1')).toBe('someone');
    expect(teller.nameOf(null)).toBe('someone');
  });

  it('prefers the name of a citizen to that of a candidate or a stranger with the same id', () => {
    const state = sampleState();
    const candidate = state.candidates['oakhouse.ember.3'];
    if (candidate === undefined) throw new Error('the sample state has a candidate');
    const known = new Teller(shippedRules(), {
      ...state,
      candidates: { [EMBER]: { ...candidate, portrait: { ...candidate.portrait, id: EMBER, displayName: 'An older name' } } },
      rumors: Object.fromEntries(Object.entries(state.rumors).map(([id, rumor]) => [id, { ...rumor, stranger: { id: FLINT, name: 'A stranger', houseId: null } }])),
    });
    expect(known.nameOf(EMBER)).toBe('Ember 2');
    expect(known.nameOf(FLINT)).toBe('Flint');
  });

  it('skips a rumor about no stranger', () => {
    const state = sampleState();
    const quiet = new Teller(shippedRules(), { ...state, rumors: Object.fromEntries(Object.entries(state.rumors).map(([id, rumor]) => [id, { ...rumor, stranger: null }])) });
    expect(quiet.nameOf('stranger.wren')).toBe('someone');
  });

  it('names a house, or says "a house"', () => {
    expect(teller.houseName('oakhouse')).toBe('Oakhouse');
    expect(teller.houseName('farhold')).toBe('a house');
    expect(teller.houseName(null)).toBe('a house');
  });

  it('names a place, or says "the village"', () => {
    expect(teller.placeName('square')).toBe('the square');
    expect(teller.placeName('oakhouse-hall')).toBe('the hall of Oakhouse');
    expect(teller.placeName('nowhere')).toBe('the village');
    expect(teller.placeName(null)).toBe('the village');
    const state = sampleState();
    const orphan = new Teller(shippedRules(), { ...state, places: { ...state.places, 'farhold-hall': samplePlace({ id: 'farhold-hall', type: 'house_hall', houseId: 'farhold' }) } });
    expect(orphan.placeName('farhold-hall')).toBe('the hall of a house');
  });
});

describe('telling an event', () => {
  it('builds every sample from a valid event', () => {
    for (const type of TICKER_EVENT_TYPES) expect(NewEventSchema.safeParse(EVENTS[type]()).error?.issues, type).toBeUndefined();
  });

  it.each(TICKER_EVENT_TYPES.map((type) => [type]))('tells %s: the sentence, the place, and the citizens it is about', (type) => {
    const told = EVENTS[type]();
    const telling = new Teller(shown(), sampleState()).tell(told);
    expect(telling).toEqual({ id: told.id, hourId: SAMPLE_HOUR, atMinute: 5, kind: type, ...TOLD[type] });
  });

  it('fills every shipped template: none uses a slot its teller does not give', () => {
    const rules = shippedRules();
    for (const type of TICKER_EVENT_TYPES) {
      const telling = new Teller(rules, sampleState()).tell(EVENTS[type]());
      expect(telling?.text.length, type).toBeGreaterThan(0);
      expect(telling?.text, type).not.toMatch(/[{}]/u);
    }
  });

  it('takes the minute from the event', () => {
    const teller = new Teller(shown(), sampleState());
    expect(teller.tell(event('rumor.faded', { rumorId: sampleHash(0x61) }, 47))?.atMinute).toBe(47);
    expect(teller.tell(event('rumor.faded', { rumorId: sampleHash(0x61) }, 0))?.atMinute).toBe(0);
  });

  it('does not tell what the ticker does not carry', () => {
    const teller = new Teller(shown(), sampleState());
    expect(teller.tell(sampleActionEvent())).toBeNull();
    expect(teller.tell(event('citizen.standing_changed', { citizenId: EMBER, skill: 50, wealth: 50, fame: 50, reason: 'news' }))).toBeNull();
  });

  it('calls a citizen or a house it has never heard of "someone" and "a house"', () => {
    const teller = new Teller(shown(), sampleState());
    expect(teller.tell(event('citizen.died', { citizenId: 'nobody.known.1', cause: 'vanished', funeralHour: '2026-12-23T15' }))?.text).toBe('died: someone');
    expect(teller.tell(event('citizen.arrived', { citizen: sampleCitizen({ id: 'farhold.zephyr.1', displayName: 'Zephyr', houseId: 'farhold' }), rumorId: null }))?.text).toBe('arrived: Zephyr of a house');
    expect(teller.tell(event('house.standing_changed', { houseId: 'farhold', standing: 50, wealth: 50, relations: [], reason: 'drift' }))?.text).toBe('standing: a house');
  });

  it('cuts a sentence at 200 characters', () => {
    const rules = rulesWith((edited) => {
      edited.templates.ticker['rumor.faded'] = `${'a'.repeat(150)}${'b'.repeat(100)}`;
      edited.templates.ticker['rumor.started'] = 'c'.repeat(200);
    });
    const teller = new Teller(rules, sampleState());
    expect(teller.tell(EVENTS['rumor.faded']())?.text).toBe(`${'a'.repeat(150)}${'b'.repeat(50)}`);
    expect(teller.tell(EVENTS['rumor.started']())?.text).toBe('c'.repeat(200));
  });

  it('names each citizen once', () => {
    const teller = new Teller(shown(), sampleState());
    expect(teller.tell(event('election.called', { electionId: sampleHash(0x31), candidateIds: [EMBER, FLINT, EMBER], decidesAt: '2026-12-22T20' }))).toMatchObject({ text: 'election: 3', citizenIds: [EMBER, FLINT] });
  });

  it('says where a thing happened only when the event says so', () => {
    const teller = new Teller(shown(), sampleState());
    expect(teller.tell(event('citizen.updated', { citizenId: EMBER, displayName: 'Ember 2', priceLevel: 40, capabilities: [], placeId: null, reason: 'price_cut' }))?.placeId).toBeNull();
    expect(teller.tell(event('citizen.job_changed', { citizenId: EMBER, job: null, previousJob: 'teacher', workplaceId: null, workSpotId: null }))?.placeId).toBeNull();
    expect(teller.tell(event('calendar.event_started', { eventId: sampleHash(0x42), kind: 'rest_day', placeId: null, subjectIds: [], endsAt: '2026-12-22T23' }))).toMatchObject({ text: 'Rest day at the village', placeId: null, citizenIds: [] });
  });
});

describe('what a teller learns as it goes', () => {
  it('knows a newcomer, an heir and a new name from the event that brought them', () => {
    const teller = new Teller(shown(), sampleState());
    expect(teller.nameOf(NEWCOMER)).toBe('someone');
    teller.tell(EVENTS['citizen.arrived']());
    expect(teller.nameOf(NEWCOMER)).toBe('Wren 1');
    teller.tell(event('citizen.heir_born', { citizen: sampleCitizen({ id: 'oakhouse.wren.2', displayName: 'Wren 2' }), parentId: NEWCOMER }));
    expect(teller.nameOf('oakhouse.wren.2')).toBe('Wren 2');
    teller.tell(EVENTS['citizen.updated']());
    expect(teller.nameOf(EMBER)).toBe('Ember 2 Swift');
    expect(teller.tell(EVENTS['citizen.recovered']())?.text).toBe('well: Ember 2 Swift');
  });

  it('knows a house once it is founded, and a place once it is being built', () => {
    const teller = new Teller(shown(), sampleState());
    expect(teller.houseName('farhold')).toBe('a house');
    teller.tell(EVENTS['house.founded']());
    expect(teller.houseName('farhold')).toBe('Farhold');
    expect(teller.placeName('farhold-hall')).toBe('the village');
    const built = teller.tell(event('place.construction_advanced', { place: samplePlace({ id: 'farhold-hall', type: 'house_hall', houseId: 'farhold', plotIndex: 1, constructionStage: 1 }) }));
    expect(built).toMatchObject({ text: 'building: the hall of Farhold', placeId: 'farhold-hall' });
    expect(teller.placeName('farhold-hall')).toBe('the hall of Farhold');
  });

  it('knows the stranger of a rumor from the hour the rumor starts', () => {
    const teller = new Teller(shown(), sampleState());
    expect(teller.nameOf('stranger.zephyr')).toBe('someone');
    teller.tell(EVENTS['rumor.started']());
    expect(teller.nameOf('stranger.zephyr')).toBe('Zephyr');
    // A rumor about nobody in particular teaches no name.
    const nobody = new Teller(shown(), sampleState());
    const told = nobody.tell(event('rumor.started', { rumor: { id: sampleHash(0x65), signalId: sampleHash(0x66), stranger: null, summary: 'Something is coming.', startedHour: SAMPLE_HOUR, fadesAt: '2027-01-05T14' }, placeId: 'square' }));
    expect(told).toMatchObject({ text: 'a rumor started', placeId: 'square', citizenIds: [] });
  });

  it('tells the end of a story that opened on its watch, and of one it never saw', () => {
    const teller = new Teller(shown(), sampleState());
    teller.tell(EVENTS['storyline.opened']());
    expect(teller.tell(event('storyline.closed', { storylineId: sampleHash(0x52), outcome: 'settled' }))).toMatchObject({ text: 'story over: Ember 2 and Flint', citizenIds: [EMBER, FLINT] });
    expect(teller.tell(event('storyline.closed', { storylineId: sampleHash(0x59), outcome: 'settled' }))).toMatchObject({ text: 'story over: someone', citizenIds: [] });
  });

  it('names the subjects of a story it can name, and lists only those who are people', () => {
    const teller = new Teller(shown(), sampleState());
    const mixed = teller.tell(event('storyline.opened', { storyline: sampleStoryline({ id: sampleHash(0x53), subjectIds: ['nobody.known.1', FLINT, 'oakhouse'] }) }));
    expect(mixed).toMatchObject({ text: 'story: Flint and Oakhouse', citizenIds: [FLINT] });
    const unknown = teller.tell(event('storyline.opened', { storyline: sampleStoryline({ id: sampleHash(0x54), subjectIds: ['nobody.known.1'] }) }));
    expect(unknown).toMatchObject({ text: 'story: someone', citizenIds: [] });
  });

  it('tells a list in order, leaving out what is not told', () => {
    const teller = new Teller(shown(), sampleState());
    const tellings = teller.tellAll([EVENTS['citizen.arrived'](), sampleActionEvent(), event('citizen.died', { citizenId: NEWCOMER, cause: 'vanished', funeralHour: '2026-12-23T15' }), EVENTS['weather.changed']()]);
    expect(tellings.map((telling) => telling.text)).toEqual(['arrived: Wren 1 of Oakhouse', 'died: Wren 1', 'weather: rain']);
    expect(teller.tellAll([])).toEqual([]);
  });
});

describe('the happenings of a day (5.9)', () => {
  const telling = (kind: TickerType, text: string): Telling => ({ id: sampleHash(0x70), hourId: SAMPLE_HOUR, atMinute: 0, kind, text, placeId: null, citizenIds: [] });

  it('puts the most notable first: a death before an arrival, down to a rumor taken down', () => {
    const notable: TickerType[] = [
      'citizen.died',
      'citizen.arrived',
      'citizen.heir_born',
      'election.decided',
      'house.founded',
      'rumor.resolved',
      'citizen.fell_ill',
      'citizen.recovered',
      'world.time_skipped',
      'election.called',
      'citizen.ability_gained',
      'citizen.ability_lost',
      'storyline.closed',
      'registry.moved_to_outskirts',
      'town.mood_changed',
      'calendar.event_started',
      'storyline.opened',
      'rumor.started',
      'citizen.job_changed',
      'citizen.updated',
      'rumor.faded',
    ];
    const backwards = [...notable].reverse().map((kind) => telling(kind, kind));
    expect(happeningsOf(backwards, 100)).toEqual(notable);
    // Sorted by the name of the kind, so no order of arrival helps.
    const shuffled = [...notable].sort(compareText).map((kind) => telling(kind, kind));
    expect(happeningsOf(shuffled, 100)).toEqual(notable);
  });

  it('keeps the order things happened in among equals', () => {
    const day = [telling('citizen.arrived', 'first arrival'), telling('rumor.faded', 'a rumor'), telling('citizen.arrived', 'second arrival'), telling('citizen.died', 'a death'), telling('citizen.arrived', 'third arrival')];
    expect(happeningsOf(day, 10)).toEqual(['a death', 'first arrival', 'second arrival', 'third arrival', 'a rumor']);
  });

  it('leaves out the weather, building work and the standing of houses', () => {
    const day = [telling('weather.changed', 'rain'), telling('place.construction_advanced', 'building'), telling('house.standing_changed', 'standing'), telling('rumor.faded', 'a rumor')];
    expect(happeningsOf(day, 10)).toEqual(['a rumor']);
  });

  it('keeps no more than the limit, the most notable of them', () => {
    const day = [telling('rumor.faded', 'a rumor'), telling('citizen.arrived', 'an arrival'), telling('citizen.died', 'a death')];
    expect(happeningsOf(day, 2)).toEqual(['a death', 'an arrival']);
    expect(happeningsOf(day, 3)).toEqual(['a death', 'an arrival', 'a rumor']);
    expect(happeningsOf(day, 0)).toEqual([]);
    expect(happeningsOf([], 5)).toEqual([]);
  });
});
