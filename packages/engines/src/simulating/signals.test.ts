// S4.5: the rulebook, one test per signal kind. Also admission and the population cap (S4.16).
import { SIGNAL_KINDS, dayNumber, previousHour } from '@modelora/contracts';
import type { Citizen, NewEvent, PayloadOf, Rules, Signal, VillageState } from '@modelora/contracts';
import { castMember, foundedVillage, receive, rulesWith, sampleHash, sampleSignal, shippedRules } from '@modelora/testkit';
import { describe, expect, it } from 'vitest';

import { runActions } from './actions.ts';
import { runCalendar } from './calendar.ts';
import { canonicalOrder, rescoreJob, rowForKeyword, rumorConfirmedBy, runSignals, updatePlaceStates } from './signals.ts';
import { compareText } from './support.ts';
import { Tick } from './tick.ts';

const rules = shippedRules();
const DAY_EVENT = sampleHash(0xda);
const HOUR = '2026-12-11T10';
const HERO = 'stonegate.ember.1';
const COURIER = 'stonegate.flint.1';
// The hero at founding: a builder with skill 42, wealth 43.6 and fame 55.71.

function before(state: VillageState, hourId: string): VillageState {
  const last = previousHour(hourId);
  return { ...state, clock: { ...state.clock, hourId: last, day: dayNumber(state.clock.foundingHour, last), dayEventId: DAY_EVENT } };
}

function apply(state: VillageState, signals: Signal[], hourId = HOUR, using: Rules = rules) {
  const arrived = receive(before(state, hourId), signals, hourId, using);
  const tick = new Tick(arrived.state, using, hourId, 'seed');
  runCalendar(tick);
  const from = tick.events.length;
  runSignals(tick, arrived.due);
  const events = tick.events.slice(from);
  const of = <T extends NewEvent['type']>(type: T): PayloadOf<T>[] => events.filter((event) => event.type === type).map((event) => event.payload as PayloadOf<T>);
  return { tick, events, of, state: tick.state, due: arrived.due, receivedId: arrived.events[0]?.id };
}

function about(kind: Signal['kind'], overrides: Partial<Signal> = {}): Signal {
  return sampleSignal({ id: sampleHash(0x700 + SIGNAL_KINDS.indexOf(kind)), kind, subjectId: HERO, houseId: 'stonegate', loudness: 4, valence: kind === 'criticism' || kind === 'contest_loss' || kind === 'house_bad_news' || kind === 'outage' || kind === 'retirement_announced' ? -0.6 : 0.6, observedHour: previousHour(HOUR), ...overrides });
}

function withCitizen(state: VillageState, id: string, change: Partial<Citizen>): VillageState {
  return { ...state, citizens: { ...state.citizens, [id]: { ...state.citizens[id]!, ...change } } };
}

const village = (): VillageState => foundedVillage(8);
const newcomer = castMember(9); // riverhall.wren.1
const types = (events: NewEvent[]): string[] => events.map((event) => event.type);

/** One test per signal kind. A kind without a test fails the check at the end. */
const KINDS: Record<Signal['kind'], () => void> = {
  birth: () => {
    // A birth nobody talks about stays a name in the registry: loudness 2 is under the threshold of 3.
    const quiet = apply(village(), [about('birth', { subjectId: newcomer.id, houseId: 'riverhall', loudness: 2, data: { portrait: newcomer } })]);
    expect(quiet.events).toEqual([]);
    expect(quiet.state.candidates[newcomer.id]?.attention).toEqual([{ hourId: HOUR, loudness: 2 }]);

    // With matching praise the newcomer arrives: gate first, then introductions on the square.
    const birth = about('birth', { subjectId: newcomer.id, houseId: 'riverhall', loudness: 2, data: { portrait: newcomer } });
    const talked = apply(village(), [birth, about('praise', { subjectId: newcomer.id, houseId: 'riverhall', loudness: 2 })]);
    expect(talked.of('registry.admitted')).toEqual([{ citizenId: newcomer.id, reason: 'attention', attention: 4 }]);
    const [arrival] = talked.of('citizen.arrived');
    // Fame is set from loudness: 10 per point.
    expect(arrival).toMatchObject({ rumorId: null, citizen: { id: newcomer.id, standing: { fame: 40 }, position: { placeId: 'gate', spotId: 'entrance' }, bornHour: HOUR, homeId: 'riverhall-home-1' } });
    expect(talked.of('action.performed')).toMatchObject([{ citizenId: newcomer.id, verb: 'arrive', placeId: 'gate', spotId: 'entrance', startMinute: 0, durationMinutes: 10, path: [], driver: 'event' }]);
    expect(talked.of('calendar.event_started')).toMatchObject([{ kind: 'introductions', placeId: 'square', subjectIds: [newcomer.id], endsAt: '2026-12-11T12' }]);
    expect(talked.of('storyline.opened')).toMatchObject([{ storyline: { type: 'newcomer', stage: 'arrival', subjectIds: [newcomer.id], anchorId: birth.id, dueHour: null } }]);
    expect(talked.state.citizens[newcomer.id]?.status).toBe('alive');
    expect(talked.state.candidates).toEqual({});
    // The arrival cites the birth news, and the action cites the arrival.
    const arrived = talked.events.find((event) => event.type === 'citizen.arrived');
    expect(arrived?.causes).toContain(talked.state.news[birth.id]?.eventId);
    expect(talked.events.find((event) => event.type === 'action.performed')?.causes).toEqual([arrived?.id]);
    expect(talked.tick.scenes).toMatchObject([{ verb: 'arrive', placeId: 'gate', participantIds: [newcomer.id], loudness: 4, signalId: birth.id }]);

    // A loud birth calls a festival (loudness 7 or more).
    const loud = apply(village(), [about('birth', { subjectId: newcomer.id, houseId: 'riverhall', loudness: 8, data: { portrait: newcomer } })]);
    expect(loud.of('citizen.arrived')[0]?.citizen.standing.fame).toBe(80);
    expect(loud.of('calendar.event_started').map((event) => [event.kind, event.placeId, event.endsAt])).toEqual([
      ['introductions', 'square', '2026-12-11T12'],
      ['festival', 'square', '2026-12-11T16'],
    ]);
    expect(loud.of('storyline.opened').map((event) => event.storyline.type)).toEqual(['newcomer', 'festival']);
    expect(loud.of('place.state_changed')).toContainEqual({ placeId: 'square', state: 'decorated', previous: 'open', reason: 'calendar' });
    const almost = apply(village(), [about('birth', { subjectId: newcomer.id, houseId: 'riverhall', loudness: 6.9, data: { portrait: newcomer } })]);
    expect(almost.of('calendar.event_started').map((event) => event.kind)).toEqual(['introductions']);
  },
  heir_born: () => {
    const heir = castMember(0, { id: 'oakhouse.ember.2', generation: '2', displayName: 'Ember 2', parentId: 'oakhouse.ember.1' });
    const signal = about('heir_born', { subjectId: heir.id, houseId: 'oakhouse', loudness: 4, data: { portrait: heir } });
    const born = apply(village(), [signal]);
    expect(born.of('registry.admitted')).toEqual([{ citizenId: heir.id, reason: 'heir', attention: 4 }]);
    // An heir is born into the house, at the house hall, with fame 8 per point of loudness.
    expect(born.of('citizen.heir_born')).toMatchObject([{ parentId: 'oakhouse.ember.1', citizen: { id: heir.id, parentId: 'oakhouse.ember.1', standing: { fame: 32 }, position: { placeId: 'oakhouse-hall', spotId: 'gather-1' } } }]);
    expect(born.of('citizen.arrived')).toEqual([]);
    expect(born.of('action.performed')).toEqual([]);
    // The parent gains pride.
    const parentMemory = born.of('memory.formed').find((memory) => memory.citizenId === 'oakhouse.ember.1' && memory.memory.kind === 'event');
    expect(parentMemory).toMatchObject({ hearing: 'lived', memory: { aboutId: heir.id, what: 'An heir, Ember 2, was born into the house of Oakhouse.', strength: 30 }, effects: { emotions: [{ citizenId: 'oakhouse.ember.1', emotion: 'pride', delta: 30 }] } });
    expect(born.state.citizens['oakhouse.ember.1']?.emotions.pride).toBeGreaterThanOrEqual(30);
    expect(born.of('storyline.opened')).toMatchObject([{ storyline: { type: 'newcomer', subjectIds: [heir.id] } }]);
    // The house hears of it.
    expect(born.of('gossip.spread')).toMatchObject([{ signalId: signal.id, fromId: null, placeId: 'oakhouse-hall', toIds: ['oakhouse.ember.1', 'oakhouse.ember.2', 'oakhouse.flint.1'] }]);
    // A new generation whose parent never lived in the village simply arrives.
    const orphan = apply(village(), [about('heir_born', { subjectId: 'oakhouse.wren.2', houseId: 'oakhouse', data: { portrait: castMember(8, { id: 'oakhouse.wren.2', parentId: 'oakhouse.wren.1' }) } })]);
    expect(orphan.of('citizen.heir_born')).toEqual([]);
    expect(orphan.of('citizen.arrived')).toMatchObject([{ citizen: { parentId: null } }]);
  },
  update: () => {
    const portrait = castMember(2, { displayName: 'Ember 1.1', capabilities: ['base:chat', 'param:tools'] });
    const updated = apply(village(), [about('update', { data: { portrait } })]);
    expect(updated.of('citizen.updated')).toEqual([{ citizenId: HERO, displayName: 'Ember 1.1', priceLevel: 34, capabilities: ['base:chat', 'param:tools'], placeId: 'library', reason: 'catalog_update' }]);
    // The citizen returns from study, improved: skill up by 2.
    expect(updated.of('citizen.standing_changed')).toEqual([{ citizenId: HERO, skill: 44, wealth: 43.6, fame: 55.71, reason: 'news' }]);
    expect(updated.of('gossip.spread')).toMatchObject([{ placeId: 'library', fromId: null }]);
    // Nothing to report when the portrait says what the sheet already says.
    const same = apply(village(), [about('update', { data: { portrait: castMember(2) } })]);
    expect(same.of('citizen.updated')).toEqual([]);
    expect(apply(village(), [about('update')]).of('citizen.updated')).toEqual([]);
  },
  feature_gained: () => {
    const portrait = castMember(2, { capabilities: ['base:chat', 'param:tools', 'param:reasoning'] });
    const gained = apply(village(), [about('feature_gained', { data: { portrait, featureKeyword: 'param:reasoning' } })]);
    expect(gained.of('citizen.updated')).toMatchObject([{ capabilities: ['base:chat', 'param:reasoning', 'param:tools'], reason: 'catalog_update' }]);
    // The faculty of the feature table, shown at the place of its row; skill up by 4.
    expect(gained.of('citizen.ability_gained')).toEqual([{ citizenId: HERO, faculty: 'thinking', level: 1, capability: 'param:reasoning', placeId: 'main-street' }]);
    expect(gained.of('citizen.standing_changed')).toEqual([{ citizenId: HERO, skill: 46, wealth: 43.6, fame: 55.71, reason: 'ability' }]);
    // The job is scored again: a thinker makes a better scholar than builder.
    expect(gained.of('citizen.job_changed')).toEqual([{ citizenId: HERO, job: 'scholar', previousJob: 'builder', workplaceId: 'library', workSpotId: 'work-2' }]);
    expect(gained.state.citizens[HERO]?.abilities).toEqual({ knowing: 1, acting: 1, thinking: 1 });

    // A capability with no row is not an error: it is recorded, listed, and the news is plain gossip (5.5).
    const unmapped = apply(village(), [about('feature_gained', { data: { featureKeyword: 'out:smell' } })]);
    expect(unmapped.of('feature.unmapped')).toEqual([{ citizenId: HERO, keyword: 'out:smell', source: 'catalog' }]);
    expect(unmapped.of('citizen.ability_gained')).toEqual([]);
    expect(unmapped.of('citizen.standing_changed')).toEqual([]);
    expect(unmapped.of('gossip.spread')).toHaveLength(1);
    expect(unmapped.state.citizens[HERO]?.unmappedCapabilities).toEqual(['out:smell']);
    // Said once: a capability already waiting is not announced again.
    const waiting = withCitizen(village(), HERO, { unmappedCapabilities: ['out:smell'] });
    expect(apply(waiting, [about('feature_gained', { data: { featureKeyword: 'out:smell' } })]).of('feature.unmapped')).toEqual([]);
    // A capability the rules say is no faculty is passed over in silence.
    expect(types(apply(village(), [about('feature_gained', { data: { featureKeyword: 'param:temperature' } })]).events)).toEqual(['gossip.spread', 'memory.formed', 'memory.formed']);
    // A faculty already held at that level gains nothing.
    const again = apply(village(), [about('feature_gained', { data: { featureKeyword: 'param:tools' } })]);
    expect(again.of('citizen.ability_gained')).toEqual([]);
    expect(again.of('citizen.standing_changed')).toEqual([]);
    expect(() => apply(village(), [about('feature_gained')])).toThrow('missing the capability of a feature_gained signal');
  },
  feature_lost: () => {
    const portrait = castMember(2, { capabilities: ['base:chat'] });
    const lost = apply(village(), [about('feature_lost', { data: { portrait, featureKeyword: 'param:tools' } })]);
    expect(lost.of('citizen.ability_lost')).toEqual([{ citizenId: HERO, faculty: 'acting', level: 0, capability: 'param:tools', placeId: 'infirmary' }]);
    // Skill down by 4, and a builder without the faculty for it becomes a clerk.
    expect(lost.of('citizen.standing_changed')).toEqual([{ citizenId: HERO, skill: 38, wealth: 43.6, fame: 55.71, reason: 'ability' }]);
    expect(lost.of('citizen.job_changed')).toMatchObject([{ job: 'clerk', previousJob: 'builder' }]);
    expect(lost.state.citizens[HERO]?.abilities).toEqual({ knowing: 1 });
    // A faculty still granted by another capability only falls to that level.
    const sighted = withCitizen(village(), HERO, { capabilities: ['base:chat', 'in:image', 'in:video'], abilities: { knowing: 1, seeing: 2 } });
    expect(apply(sighted, [about('feature_lost', { data: { featureKeyword: 'in:video' } })]).of('citizen.ability_lost')).toMatchObject([{ faculty: 'seeing', level: 1 }]);
    // Losing something that granted nothing changes nothing.
    const none = apply(sighted, [about('feature_lost', { data: { featureKeyword: 'in:image' } })]);
    expect(none.of('citizen.ability_lost')).toEqual([]);
    expect(none.of('citizen.standing_changed')).toEqual([]);
    expect(() => apply(village(), [about('feature_lost')])).toThrow('missing the capability of a feature_lost signal');
  },
  price_cut: () => {
    const cut = apply(village(), [about('price_cut', { data: { portrait: castMember(2, { priceLevel: 10 }), previousPriceLevel: 34 } })]);
    expect(cut.of('citizen.updated')).toMatchObject([{ citizenId: HERO, priceLevel: 10, placeId: 'market', reason: 'price_cut' }]);
    // Wealth down by 4 + 0.5 per point of loudness.
    expect(cut.of('citizen.standing_changed')).toEqual([{ citizenId: HERO, skill: 42, wealth: 37.6, fame: 55.71, reason: 'price' }]);
    expect(cut.state.citizens[HERO]?.priceLevel).toBe(10);
  },
  price_rise: () => {
    const rise = apply(village(), [about('price_rise', { data: { portrait: castMember(2, { priceLevel: 60 }) } })]);
    expect(rise.of('citizen.updated')).toMatchObject([{ priceLevel: 60, placeId: 'market', reason: 'price_rise' }]);
    expect(rise.of('citizen.standing_changed')).toEqual([{ citizenId: HERO, skill: 42, wealth: 49.6, fame: 55.71, reason: 'price' }]);
  },
  death: () => {
    const signal = about('death', { loudness: 6 });
    const died = apply({ ...village(), mayorId: HERO }, [signal]);
    // Death, then a funeral the next day at 15:00.
    expect(died.of('citizen.died')).toEqual([{ citizenId: HERO, cause: 'vanished', funeralHour: '2026-12-12T15' }]);
    expect(died.state.citizens[HERO]).toMatchObject({ status: 'dead', diedHour: HOUR, job: null, position: null });
    expect(died.state.graveyard).toMatchObject([{ citizenId: HERO, houseId: 'stonegate', diedHour: HOUR }]);
    expect(died.state.mayorId).toBeNull();
    // A vigil at the house hall now; the funeral is carried by the mourning storyline.
    expect(died.of('calendar.event_started')).toMatchObject([{ kind: 'vigil', placeId: 'stonegate-hall', subjectIds: [HERO], endsAt: '2026-12-11T13' }]);
    expect(died.of('storyline.opened')).toMatchObject([{ storyline: { type: 'mourning', stage: 'shock', subjectIds: [HERO], anchorId: signal.id, dueHour: '2026-12-12T15' } }]);
    // The house learns of it at once and grieves: a = 25 + 40 same house = 0.65.
    expect(died.of('gossip.spread')).toMatchObject([{ signalId: signal.id, fromId: null, placeId: 'stonegate-home-1', toIds: [COURIER] }]);
    expect(died.of('memory.formed')).toMatchObject([{ citizenId: COURIER, hearing: 'witnessed', effects: { emotions: [{ emotion: 'fear', delta: 72 }, { emotion: 'sadness', delta: 19.5 }, { emotion: 'grief', delta: 65 }] } }]);
    // No standing change for the dead, nor for the house.
    expect(died.of('citizen.standing_changed')).toEqual([]);
    expect(died.of('house.standing_changed')).toEqual([]);
    // Someone already ill of a retirement has retired.
    const retiring = withCitizen(village(), HERO, { status: 'ill', illness: { cause: 'retirement', sinceHour: '2026-12-10T12', untilHour: null, retirementDate: '2026-12-11' } });
    expect(apply(retiring, [signal]).of('citizen.died')[0]?.cause).toBe('retired');
    // Dying twice is impossible, and a model that never lived here leaves no grave.
    expect(apply(died.state, [about('death', { id: sampleHash(0x7ff), loudness: 6 })], '2026-12-11T11').of('citizen.died')).toEqual([]);
    const unknown = apply(village(), [about('death', { subjectId: 'riverhall.wren.1', houseId: 'riverhall' })]);
    expect(unknown.of('citizen.died')).toEqual([]);
    expect(unknown.of('storyline.opened')).toEqual([]);
  },
  retirement_announced: () => {
    const signal = about('retirement_announced', { data: { effectiveDate: '2026-12-17' } });
    const announced = apply(village(), [signal]);
    // The citizen falls ill; a date is known.
    expect(announced.of('citizen.fell_ill')).toEqual([{ citizenId: HERO, cause: 'retirement', untilHour: null, retirementDate: '2026-12-17' }]);
    expect(announced.state.citizens[HERO]).toMatchObject({ status: 'ill', illness: { cause: 'retirement', sinceHour: HOUR, retirementDate: '2026-12-17' } });
    expect(announced.of('storyline.opened')).toMatchObject([{ storyline: { type: 'illness', stage: 'diagnosis', subjectIds: [HERO], anchorId: signal.id } }]);
    expect(announced.of('gossip.spread')).toMatchObject([{ placeId: 'infirmary' }]);
    expect(announced.of('citizen.standing_changed')).toEqual([]);
    // Without a date it is still an illness; announced twice it is one illness.
    expect(apply(village(), [about('retirement_announced')]).of('citizen.fell_ill')).toMatchObject([{ retirementDate: null }]);
    const again = apply(announced.state, [about('retirement_announced', { id: sampleHash(0x7fe) })], '2026-12-11T11');
    expect(again.of('citizen.fell_ill')).toEqual([]);
    expect(again.of('storyline.opened')).toEqual([]);
    // Text cannot make someone ill who is not a citizen.
    expect(apply(village(), [about('retirement_announced', { subjectId: 'riverhall.wren.1' })]).of('citizen.fell_ill')).toEqual([]);
  },
  outage: () => {
    const down = apply(village(), [about('outage')]);
    // Under the weather for the day: until midnight.
    expect(down.of('citizen.fell_ill')).toEqual([{ citizenId: HERO, cause: 'outage', untilHour: '2026-12-12T00', retirementDate: null }]);
    expect(down.of('gossip.spread')).toMatchObject([{ placeId: 'stonegate-home-1' }]);
    expect(down.of('storyline.opened')).toEqual([]);
    // Someone already ill stays as they are.
    const retiring = withCitizen(village(), HERO, { status: 'ill', illness: { cause: 'retirement', sinceHour: '2026-12-10T12', untilHour: null, retirementDate: null } });
    expect(apply(retiring, [about('outage')]).of('citizen.fell_ill')).toEqual([]);
  },
  praise: () => {
    const signal = about('praise');
    const praised = apply(village(), [signal]);
    // Fame up by loudness; talk of the town on the square.
    expect(praised.of('citizen.standing_changed')).toEqual([{ citizenId: HERO, skill: 42, wealth: 43.6, fame: 59.71, reason: 'news' }]);
    expect(praised.of('gossip.spread')).toEqual([{ signalId: signal.id, fromId: null, toIds: [HERO, COURIER], placeId: 'square' }]);
    // The subject lived it: joy and pride of 0.6 * (10 * 4 * 0.6) = 14.4 each.
    expect(praised.of('memory.formed').find((memory) => memory.citizenId === HERO)).toMatchObject({
      hearing: 'lived',
      memory: { kind: 'news', aboutId: HERO, signalId: signal.id, strength: 28.8, what: `It happened to them: ${signal.summary}` },
      effects: { emotions: [{ citizenId: HERO, emotion: 'joy', delta: 14.4 }, { citizenId: HERO, emotion: 'pride', delta: 14.4 }], relations: [] },
    });
    expect(praised.events.find((event) => event.type === 'citizen.standing_changed')?.causes).toEqual([praised.receivedId]);
    // Praise of a model that is not a citizen is only talk, and counts as attention.
    const candidate = apply(village(), [about('praise', { subjectId: 'riverhall.wren.1', houseId: 'riverhall', loudness: 1 })]);
    expect(types(candidate.events)).toEqual(['gossip.spread']);
  },
  criticism: () => {
    const criticised = apply(village(), [about('criticism')]);
    expect(criticised.of('citizen.standing_changed')).toEqual([{ citizenId: HERO, skill: 42, wealth: 43.6, fame: 51.71, reason: 'news' }]);
    expect(criticised.of('gossip.spread')).toMatchObject([{ placeId: 'square' }]);
    // Sadness 0.6 * 24 * (1 + N) and shame 0.4 * 24, with the hero's neuroticism of 0.842.
    expect(criticised.of('memory.formed').find((memory) => memory.citizenId === HERO)?.effects.emotions).toEqual([
      { citizenId: HERO, emotion: 'sadness', delta: 26.52 },
      { citizenId: HERO, emotion: 'shame', delta: 9.6 },
    ]);
  },
  contest_win: () => {
    const won = apply(village(), [about('contest_win')]);
    // Skill up by 1 + 0.3 L, fame up by L, and it counts as a contest won.
    expect(won.of('citizen.standing_changed')).toEqual([{ citizenId: HERO, skill: 44.2, wealth: 43.6, fame: 59.71, reason: 'contest' }]);
    expect(won.state.citizens[HERO]?.tallies.contestsWon).toBe(1);
    expect(won.of('calendar.event_started')).toMatchObject([{ kind: 'contest', placeId: 'square', subjectIds: [HERO], endsAt: '2026-12-11T11' }]);
  },
  contest_loss: () => {
    const lost = apply(village(), [about('contest_loss', { data: { otherId: 'windmere.flint.1' } })]);
    expect(lost.of('citizen.standing_changed')).toEqual([{ citizenId: HERO, skill: 39.8, wealth: 43.6, fame: 51.71, reason: 'contest' }]);
    expect(lost.state.citizens[HERO]?.tallies.contestsWon).toBe(0);
    // Losing a contest raises anger toward the winner and lowers affinity (7.3).
    const memory = lost.of('memory.formed').find((entry) => entry.citizenId === HERO);
    expect(memory?.effects.emotions).toContainEqual({ citizenId: HERO, emotion: 'anger', delta: 15 });
    expect(memory?.effects.relations).toEqual([{ fromId: HERO, toId: 'windmere.flint.1', affinity: -6, trust: 0 }]);
    expect(lost.state.citizens[HERO]?.relationships['windmere.flint.1']).toMatchObject({ affinity: -6, met: false });
    // The courier who heard of it is not angry at anyone.
    expect(lost.of('memory.formed').find((entry) => entry.citizenId === COURIER)?.effects.emotions.some((entry) => entry.emotion === 'anger')).toBe(false);
    // With no named winner, or an unknown one, there is nobody to be angry at.
    for (const data of [{}, { otherId: 'nobody.at.all' }, { otherId: HERO }]) {
      const alone = apply(village(), [about('contest_loss', { data })]);
      expect(alone.of('memory.formed').find((entry) => entry.citizenId === HERO)?.effects.emotions.some((entry) => entry.emotion === 'anger')).toBe(false);
    }
  },
  feature_announced: () => {
    // Word spreads at the notice board; nothing changes until catalog data confirms it.
    const known = apply(village(), [about('feature_announced', { data: { featureKeyword: 'Vision' } })]);
    expect(types(known.events)).toEqual(['gossip.spread', 'memory.formed', 'memory.formed']);
    expect(known.of('gossip.spread')).toMatchObject([{ placeId: 'square' }]);
    expect(known.state.citizens[HERO]?.abilities).toEqual({ knowing: 1, acting: 1 });
    // A keyword with no row is listed for the owner, and nobody's sheet is touched.
    const unknown = apply(village(), [about('feature_announced', { data: { featureKeyword: 'telepathy' } })]);
    expect(unknown.of('feature.unmapped')).toEqual([{ citizenId: null, keyword: 'telepathy', source: 'text' }]);
    expect(unknown.state.citizens[HERO]?.unmappedCapabilities).toEqual([]);
    expect(apply(village(), [about('feature_announced')]).of('feature.unmapped')).toEqual([]);
  },
  house_good_news: () => {
    const good = apply(village(), [about('house_good_news', { subjectId: 'stonegate' })]);
    // House standing up by 1.5 per point of loudness.
    expect(good.of('house.standing_changed')).toEqual([{ houseId: 'stonegate', standing: 56, wealth: 50, relations: [], reason: 'news' }]);
    expect(good.of('gossip.spread')).toMatchObject([{ placeId: 'stonegate-hall' }]);
    expect(good.of('citizen.standing_changed')).toEqual([]);
  },
  house_bad_news: () => {
    const bad = apply(village(), [about('house_bad_news', { subjectId: 'stonegate' })]);
    expect(bad.of('house.standing_changed')).toEqual([{ houseId: 'stonegate', standing: 44, wealth: 50, relations: [], reason: 'news' }]);
    // A house the village does not know has no standing to change.
    expect(apply(village(), [about('house_bad_news', { subjectId: 'nohouse', houseId: 'nohouse' })]).of('house.standing_changed')).toEqual([]);
  },
  alliance: () => {
    const allied = apply(village(), [about('alliance', { subjectId: 'stonegate', loudness: 5, data: { otherId: 'windmere' } })]);
    // Two houses share a feast: affinity between them up by 4 per point of loudness, each way.
    expect(allied.of('house.standing_changed')).toEqual([
      { houseId: 'stonegate', standing: 51, wealth: 50, relations: [{ houseId: 'windmere', affinity: 20 }], reason: 'alliance' },
      { houseId: 'windmere', standing: 51, wealth: 50, relations: [{ houseId: 'stonegate', affinity: 20 }], reason: 'alliance' },
    ]);
    expect(allied.of('calendar.event_started')).toMatchObject([{ kind: 'feast', placeId: 'tavern', endsAt: '2026-12-11T12' }]);
    expect(allied.state.houses.stonegate?.relations).toEqual({ windmere: 20 });
    // It takes two known houses, and a house cannot ally with itself.
    for (const data of [{}, { otherId: 'nohouse' }, { otherId: 'stonegate' }]) {
      expect(apply(village(), [about('alliance', { subjectId: 'stonegate', data })]).of('house.standing_changed')).toEqual([]);
    }
  },
  rumor: () => {
    const signal = about('rumor', { subjectId: 'unknown', houseId: 'riverhall', loudness: 9, valence: 1, data: { strangerName: 'Wren the Younger' } });
    const start = village();
    const rumored = apply(start, [signal]);
    const [started] = rumored.of('rumor.started');
    // A notice appears at the tavern; talk only.
    expect(started).toMatchObject({ placeId: 'tavern', rumor: { signalId: signal.id, summary: signal.summary, startedHour: HOUR, fadesAt: '2026-12-25T10', stranger: { id: 'stranger.wrentheyounger', name: 'Wren the Younger', houseId: 'riverhall' } } });
    expect(rumored.of('storyline.opened')).toMatchObject([{ storyline: { type: 'rumor', stage: 'whispers', subjectIds: ['stranger.wrentheyounger'], anchorId: started?.rumor.id } }]);
    expect(rumored.of('gossip.spread')).toMatchObject([{ placeId: 'tavern', toIds: [COURIER] }]);
    // The firewall (6.6): no standing, ability, wealth or population changes, however loud.
    expect(types(rumored.events).filter((type) => type.startsWith('citizen.') || type.startsWith('house.') || type.startsWith('registry.'))).toEqual([]);
    expect(Object.keys(rumored.state.citizens)).toEqual(Object.keys(start.citizens));
    // A rumor with no name is still a rumor, about the house if one is known.
    expect(apply(village(), [about('rumor', { subjectId: 'unknown', houseId: 'riverhall' })]).of('storyline.opened')[0]?.storyline.subjectIds).toEqual(['riverhall']);
    expect(apply(village(), [about('rumor', { subjectId: 'unknown', houseId: null })]).of('rumor.started')[0]?.rumor.stranger).toBeNull();
    expect(apply(village(), [about('rumor', { subjectId: 'unknown', houseId: null, data: { strangerName: '???' } })]).of('rumor.started')[0]?.rumor.stranger?.id).toBe('stranger.unnamed');
  },
  other: () => {
    // Plain gossip: heard, perhaps felt, and nothing else.
    const heard = apply(village(), [about('other')]);
    expect(types(heard.events)).toEqual(['gossip.spread', 'memory.formed', 'memory.formed']);
    expect(heard.state.citizens[HERO]?.standing).toEqual(village().citizens[HERO]?.standing);
  },
};

describe('the rulebook (S4.5)', () => {
  it('has a test for each of the 20 signal kinds', () => {
    expect(Object.keys(KINDS).sort(compareText)).toEqual([...SIGNAL_KINDS].sort(compareText));
    expect(SIGNAL_KINDS).toHaveLength(20);
  });

  it.each(SIGNAL_KINDS)('%s', (kind) => {
    KINDS[kind]();
  });

  it('applies signals in canonical order: priority, then subject, then id', () => {
    const a = about('praise', { id: 'b1', subjectId: 'b' });
    const b = about('praise', { id: 'a2', subjectId: 'b' });
    const c = about('praise', { id: 'z9', subjectId: 'a' });
    const d = about('death', { id: 'zz' });
    const e = about('other', { id: 'aa', subjectId: 'a' });
    const due = [e, a, d, c, b].map((signal) => ({ signal, eventId: signal.id }));
    expect(canonicalOrder(due, rules).map((entry) => entry.signal.id)).toEqual(['zz', 'z9', 'a2', 'b1', 'aa']);
    expect(due.map((entry) => entry.signal.id)).toEqual(['aa', 'b1', 'zz', 'z9', 'a2']);
  });

  it('refuses a signal whose arrival was never folded into the state', () => {
    const state = before(village(), HOUR);
    const tick = new Tick(state, rules, HOUR, 'seed');
    runCalendar(tick);
    expect(() => runSignals(tick, [{ signal: about('praise'), eventId: sampleHash(0xee) }])).toThrow('has not been folded into the state');
    const arrived = receive(state, [about('praise')], HOUR);
    const other = new Tick(arrived.state, rules, HOUR, 'seed');
    runCalendar(other);
    expect(() => runSignals(other, [{ signal: about('praise'), eventId: sampleHash(0xee) }])).toThrow('has not been folded into the state');
  });

  it('applies only the extra loudness of a later revision', () => {
    const first = apply(village(), [about('praise', { loudness: 4 })]);
    const revised = apply(first.state, [about('praise', { loudness: 6.5, previousLoudness: 4, revision: 1 })], '2026-12-11T11');
    // Fame was 59.71 after the first; 2.5 more loudness adds 2.5.
    expect(revised.of('citizen.standing_changed')).toEqual([{ citizenId: HERO, skill: 42, wealth: 43.6, fame: 62.21, reason: 'news' }]);
    expect(types(revised.events)).toEqual(['citizen.standing_changed']);
    // No extra loudness, a rumor, plain gossip, or a subject who is gone: nothing.
    expect(apply(first.state, [about('praise', { loudness: 4, previousLoudness: 4, revision: 1 })], '2026-12-11T11').events).toEqual([]);
    expect(apply(village(), [about('rumor', { loudness: 9, previousLoudness: 1, revision: 2 })]).events).toEqual([]);
    expect(apply(village(), [about('other', { loudness: 9, previousLoudness: 1, revision: 2 })]).events).toEqual([]);
    expect(apply(withCitizen(village(), HERO, { status: 'dead' }), [about('praise', { loudness: 9, previousLoudness: 1, revision: 1 })]).events).toEqual([]);
    // A revised contest win adds 0.3 skill per extra point, without the flat part.
    expect(apply(village(), [about('contest_win', { loudness: 6, previousLoudness: 4, revision: 1 })]).of('citizen.standing_changed')).toEqual([{ citizenId: HERO, skill: 42.6, wealth: 43.6, fame: 57.71, reason: 'contest' }]);
  });

  it('lets those at the place witness a town event, and sends couriers when hardly anyone is there', () => {
    const onSquare = (id: string, state: VillageState): VillageState => withCitizen(state, id, { position: { placeId: 'square', spotId: 'gather-1', x: 24, y: 34 } });
    const crowd = onSquare('oakhouse.ember.1', onSquare('riverhall.ember.1', village()));
    const witnessed = apply(crowd, [about('praise')]);
    expect(witnessed.of('gossip.spread')[0]?.toIds).toEqual(['oakhouse.ember.1', 'riverhall.ember.1', HERO]);
    expect(witnessed.of('memory.formed').map((memory) => [memory.citizenId, memory.hearing])).toEqual([[HERO, 'lived']]);
    // News about nobody in town, with the square empty: the courier brings it in.
    const carried = apply(village(), [about('praise', { subjectId: 'unknown', houseId: null })]);
    expect(carried.of('gossip.spread')[0]?.toIds).toEqual([COURIER]);
    const noCouriers = rulesWith((changed) => (changed.behavior.gossip.couriers = 0));
    expect(apply(village(), [about('praise', { subjectId: 'unknown', houseId: null })], HOUR, noCouriers).of('gossip.spread')).toEqual([]);
  });

  it('treats news about the dead as talk only', () => {
    const late = apply(withCitizen(village(), HERO, { status: 'dead', position: null, job: null }), [about('praise')]);
    expect(late.of('citizen.standing_changed')).toEqual([]);
    expect(late.of('gossip.spread')).toHaveLength(1);
  });

  it('finds the feature row a keyword points at', () => {
    expect(rowForKeyword('vision', rules.features)?.id).toBe('image-input');
    expect(rowForKeyword('  Tool Use ', rules.features)?.id).toBe('tools');
    expect(rowForKeyword('in:image', rules.features)?.id).toBe('image-input');
    expect(rowForKeyword('telepathy', rules.features)).toBeUndefined();
  });

  it('looks up waiting capabilities again on every tick, so a new row takes effect at once (5.5)', () => {
    const waiting = withCitizen(village(), HERO, { unmappedCapabilities: ['out:smell'], capabilities: ['base:chat', 'param:tools', 'out:smell'] });
    expect(apply(waiting, []).of('citizen.ability_gained')).toEqual([]);
    const withRow = rulesWith((changed) => changed.features.rows.push({ id: 'smell', capability: 'out:smell', keywords: [], faculty: 'making', level: 2, place: 'studio', textKey: 'makes' }));
    const granted = apply(waiting, [], HOUR, withRow);
    expect(granted.of('citizen.ability_gained')).toEqual([{ citizenId: HERO, faculty: 'making', level: 2, capability: 'out:smell', placeId: 'studio' }]);
    expect(granted.of('citizen.standing_changed')).toEqual([{ citizenId: HERO, skill: 46, wealth: 43.6, fame: 55.71, reason: 'ability' }]);
    expect(granted.state.citizens[HERO]?.unmappedCapabilities).toEqual([]);
    // A row that grants nothing new still clears the waiting capability.
    const lower = rulesWith((changed) => changed.features.rows.push({ id: 'smell', capability: 'out:smell', keywords: [], faculty: 'acting', level: 1, place: 'studio', textKey: 'makes' }));
    const cleared = apply(waiting, [], HOUR, lower);
    expect(cleared.of('citizen.ability_gained')).toEqual([{ citizenId: HERO, faculty: 'acting', level: 1, capability: 'out:smell', placeId: 'studio' }]);
    expect(cleared.of('citizen.standing_changed')).toEqual([]);
    expect(cleared.state.citizens[HERO]?.unmappedCapabilities).toEqual([]);
  });
});

describe('admission (S4.16)', () => {
  const birthOf = (portrait = newcomer, loudness = 4): Signal => about('birth', { id: sampleHash(0x7b0), subjectId: portrait.id, houseId: portrait.houseId, loudness, data: { portrait } });

  it('admits a registered model when its loudness over 7 days reaches 3', () => {
    expect(apply(village(), [birthOf(newcomer, 2.9)]).of('citizen.arrived')).toEqual([]);
    expect(apply(village(), [birthOf(newcomer, 3)]).of('citizen.arrived')).toHaveLength(1);
    // Attention gathers over days, and stops counting after seven.
    const quiet = apply(village(), [birthOf(newcomer, 2)]);
    const sixDays = apply(quiet.state, [about('praise', { subjectId: newcomer.id, houseId: 'riverhall', loudness: 1 })], '2026-12-17T10');
    expect(sixDays.of('registry.admitted')).toEqual([{ citizenId: newcomer.id, reason: 'attention', attention: 3 }]);
    const eightDays = apply(quiet.state, [about('praise', { subjectId: newcomer.id, houseId: 'riverhall', loudness: 1 })], '2026-12-19T10');
    expect(eightDays.of('registry.admitted')).toEqual([]);
    // The same attention admits whatever order it was heard in (P3). Added as they come,
    // 0.3 + 0.3 + 2.4 reaches 3 and 2.4 + 0.3 + 0.3 stops a hair short of it.
    for (const heard of [[0.3, 0.3, 2.4], [2.4, 0.3, 0.3], [0.3, 2.4, 0.3]]) {
      const [first = 0, ...later] = heard;
      const known = apply(village(), [birthOf(newcomer, first)]);
      const talk = later.map((loudness, index) => about('praise', { id: sampleHash(0x7c0 + index), subjectId: newcomer.id, houseId: 'riverhall', loudness }));
      expect(apply(known.state, talk, '2026-12-12T10').of('registry.admitted'), heard.join(' + ')).toEqual([{ citizenId: newcomer.id, reason: 'attention', attention: 3 }]);
    }
  });

  it('founds a house for a maker never seen before, on the next free plot, and starts building', () => {
    const stranger = castMember(0, { id: 'newmaker.thing.1', houseId: 'newmaker', houseName: 'New Maker', lineId: 'newmaker.thing' });
    const arrived = apply(village(), [birthOf(stranger)]);
    expect(arrived.of('house.founded')).toEqual([
      { house: { id: 'newmaker', name: 'New Maker', emblem: 'tower', colour: rules.map.houseStyles[4]?.colour, standing: 50, wealth: 50, foundedHour: HOUR, plotIndex: 4, hallId: 'newmaker-hall', relations: {} } },
    ]);
    expect(arrived.of('place.construction_advanced').map((event) => event.place)).toEqual([
      { id: 'newmaker-hall', type: 'house_hall', state: 'construction1', constructionStage: 1, houseId: 'newmaker', plotIndex: 4 },
      { id: 'newmaker-home-1', type: 'home', state: 'construction1', constructionStage: 1, houseId: 'newmaker', plotIndex: 4 },
      { id: 'newmaker-home-2', type: 'home', state: 'construction1', constructionStage: 1, houseId: 'newmaker', plotIndex: 4 },
    ]);
    expect(arrived.of('citizen.arrived')[0]?.citizen).toMatchObject({ houseId: 'newmaker', homeId: 'newmaker-home-1' });
    expect(types(arrived.events).indexOf('house.founded')).toBeLessThan(types(arrived.events).indexOf('citizen.arrived'));
    // With every plot taken, the house is founded without a quarter and its citizen lodges at the tavern.
    const noPlots = rulesWith((changed) => (changed.map.plots.origins = changed.map.plots.origins.slice(0, 4)));
    const crowded = apply(village(), [birthOf(stranger)], HOUR, noPlots);
    expect(crowded.of('house.founded')[0]?.house).toMatchObject({ plotIndex: null, hallId: null });
    expect(crowded.of('place.construction_advanced')).toEqual([]);
    expect(crowded.of('citizen.arrived')[0]?.citizen.homeId).toBeNull();
    expect(crowded.tick.bed(crowded.state.citizens['newmaker.thing.1']!)).toMatchObject({ placeId: 'tavern', spot: { id: 'seat-1' } });
  });

  it('resolves the rumor a newcomer confirms: the stranger becomes a citizen and believers gain pride (6.6)', () => {
    const rumor = about('rumor', { subjectId: 'unknown', houseId: 'riverhall', data: { strangerName: 'Wren' } });
    const rumored = apply(village(), [rumor]);
    expect(rumorConfirmedBy(newcomer, rumored.state)?.signalId).toBe(rumor.id);
    const arrived = apply(rumored.state, [birthOf()], '2026-12-12T10');
    expect(arrived.of('registry.admitted')).toMatchObject([{ reason: 'rumor_confirmed' }]);
    const rumorId = Object.keys(rumored.state.rumors)[0];
    expect(arrived.of('citizen.arrived')[0]?.rumorId).toBe(rumorId);
    // The courier heard the rumor at the tavern, and is proud to have known.
    expect(arrived.of('rumor.resolved')).toEqual([{ rumorId, citizenId: newcomer.id, believerIds: [COURIER], effects: { needs: [], emotions: [{ citizenId: COURIER, emotion: 'pride', delta: 15 }], relations: [] } }]);
    expect(arrived.of('storyline.closed')).toMatchObject([{ outcome: 'confirmed' }]);
    expect(arrived.state.rumors).toEqual({});
  });

  it('matches a rumored name loosely, and not at all when the name is too short to tell', () => {
    const state = (name: string | null): VillageState => ({ ...village(), rumors: { r: { id: 'r', signalId: 's', stranger: name === null ? null : { id: 'stranger.x', name, houseId: null }, summary: 'x', startedHour: HOUR, fadesAt: HOUR } } });
    expect(rumorConfirmedBy(newcomer, state('WREN-1'))).not.toBeNull();
    expect(rumorConfirmedBy(newcomer, state('wren'))).not.toBeNull();
    expect(rumorConfirmedBy(newcomer, state('The Wren 1 model'))).not.toBeNull();
    expect(rumorConfirmedBy(newcomer, state('Heron'))).toBeNull();
    expect(rumorConfirmedBy(newcomer, state('wr'))).toBeNull();
    expect(rumorConfirmedBy(newcomer, state(null))).toBeNull();
    expect(rumorConfirmedBy(newcomer, village())).toBeNull();
  });

  it('never lets the population pass the cap: the quietest citizen not in a storyline moves to the outskirts', () => {
    const full = rulesWith((changed) => (changed.admission.populationCap = 8));
    const arrived = apply(village(), [birthOf()], HOUR, full);
    // The least famous founder nobody talks about walks out through the gate.
    expect(arrived.of('registry.moved_to_outskirts')).toEqual([{ citizenId: 'windmere.flint.1', attention: 0 }]);
    const departure = arrived.of('action.performed').find((action) => action.verb === 'depart');
    expect(departure).toMatchObject({ citizenId: 'windmere.flint.1', placeId: 'gate', spotId: 'entrance', driver: 'event', durationMinutes: 10 });
    expect(departure?.path.at(-1)).toEqual([3, 60]);
    expect(departure?.walkMinutes).toBeGreaterThan(3);
    expect(arrived.state.citizens['windmere.flint.1']).toMatchObject({ residence: 'outskirts', job: null, position: null });
    expect(arrived.tick.townsfolk()).toHaveLength(8);
    expect(arrived.tick.townsfolk().map((citizen) => citizen.id)).toContain(newcomer.id);
    // Being talked about, being in a storyline, or being mayor keeps a citizen in town.
    const item = { signalId: 'n', eventId: 'e', kind: 'praise' as const, subjectId: 'windmere.flint.1', houseId: 'windmere', valence: 0.5, loudness: 1, heard: 1, summary: 's', applyAt: previousHour(HOUR) };
    expect(apply({ ...village(), news: { n: item } }, [birthOf()], HOUR, full).of('registry.moved_to_outskirts')[0]?.citizenId).toBe(COURIER);
    const storied = { ...village(), storylines: { s: { id: 's', type: 'decline' as const, stage: 'slipping', tension: 30, subjectIds: ['windmere.flint.1'], openedHour: HOUR, stageHour: HOUR, tensionGainHour: HOUR, dueHour: null, anchorId: null } } };
    expect(apply(storied, [birthOf()], HOUR, full).of('registry.moved_to_outskirts')[0]?.citizenId).toBe(COURIER);
    expect(apply({ ...village(), mayorId: 'windmere.flint.1' }, [birthOf()], HOUR, full).of('registry.moved_to_outskirts')[0]?.citizenId).toBe(COURIER);
    // The newcomer of this very tick is the last to go.
    const tiny = rulesWith((changed) => (changed.admission.populationCap = 1));
    const squeezed = apply(village(), [birthOf()], HOUR, tiny);
    expect(squeezed.tick.townsfolk().map((citizen) => citizen.id)).toEqual([newcomer.id]);
  });

  it('brings a citizen back from the outskirts when they are talked about again', () => {
    const away = withCitizen(village(), 'windmere.flint.1', { residence: 'outskirts', job: null, workplaceId: null, workSpotId: null, position: null });
    expect(apply(away, [about('praise', { subjectId: 'windmere.flint.1', houseId: 'windmere', loudness: 2.9 })]).of('registry.admitted')).toEqual([]);
    const back = apply(away, [about('praise', { subjectId: 'windmere.flint.1', houseId: 'windmere', loudness: 3 })]);
    expect(back.of('registry.admitted')).toEqual([{ citizenId: 'windmere.flint.1', reason: 'returned', attention: 3 }]);
    expect(back.of('citizen.job_changed')).toMatchObject([{ citizenId: 'windmere.flint.1', job: 'builder', previousJob: null, workplaceId: 'workshop-row' }]);
    expect(back.state.citizens['windmere.flint.1']).toMatchObject({ residence: 'town', job: 'builder' });
    // The dead do not come back.
    const dead = withCitizen(away, 'windmere.flint.1', { status: 'dead' });
    expect(apply(dead, [about('praise', { subjectId: 'windmere.flint.1', houseId: 'windmere', loudness: 9 })]).of('registry.admitted')).toEqual([]);
  });
});

describe('a newcomer\'s first hour', () => {
  it('starts after the arrival is over: the arrival is part of the hour\'s schedule (P6)', () => {
    const arrived = apply(village(), [about('birth', { id: sampleHash(0x7b0), subjectId: newcomer.id, houseId: newcomer.houseId, loudness: 4, data: { portrait: newcomer } })]);
    runActions(arrived.tick);
    const own = arrived.tick.events.filter((event) => event.type === 'action.performed' && event.payload.citizenId === newcomer.id).map((event) => event.payload as PayloadOf<'action.performed'>);
    expect(own[0]).toMatchObject({ verb: 'arrive', startMinute: 0, durationMinutes: 10 });
    expect(own.length).toBeGreaterThan(1);
    // The arrival counts as one of the three actions of the hour.
    expect(own.length).toBeLessThanOrEqual(3);
    let free = 0;
    for (const action of own) {
      expect(action.startMinute).toBeGreaterThanOrEqual(free);
      free = action.startMinute + Math.ceil(action.walkMinutes) + action.durationMinutes;
    }
    expect(own[1]?.startMinute).toBeGreaterThanOrEqual(10);
  });
});

describe('jobs and places after news', () => {
  it('moves a citizen to a better job only when it scores strictly higher', () => {
    const tickFor = (state: VillageState): Tick => {
      const tick = new Tick(before(state, HOUR), rules, HOUR, 'seed');
      runCalendar(tick);
      return tick;
    };
    const same = tickFor(village());
    rescoreJob(same, HERO, [DAY_EVENT]);
    expect(same.events).toEqual([]);
    const jobless = tickFor(withCitizen(village(), HERO, { job: null, workplaceId: null, workSpotId: null }));
    rescoreJob(jobless, HERO, [DAY_EVENT]);
    expect(jobless.events.map((event) => event.payload)).toEqual([{ citizenId: HERO, job: 'builder', previousJob: null, workplaceId: 'workshop-row', workSpotId: 'work-1' }]);
    const away = tickFor(withCitizen(village(), HERO, { residence: 'outskirts', job: null }));
    rescoreJob(away, HERO, [DAY_EVENT]);
    expect(away.events).toEqual([]);
    // A singer who works as a clerk takes the stage when given the choice.
    const miscast = tickFor(withCitizen(village(), HERO, { job: 'clerk', workplaceId: 'town-hall', workSpotId: 'work-2', abilities: { voice: 2 } }));
    rescoreJob(miscast, HERO, [DAY_EVENT]);
    expect(miscast.events.map((event) => event.payload)).toMatchObject([{ job: 'bard', previousJob: 'clerk' }]);
  });

  it('opens and closes the market by the hour, and shutters market and school in unrest', () => {
    const changes = (state: VillageState, hourId: string) => {
      const tick = new Tick(before(state, hourId), rules, hourId, 'seed');
      runCalendar(tick);
      const from = tick.events.length;
      updatePlaceStates(tick);
      return tick.events.slice(from).map((event) => event.payload);
    };
    expect(changes(village(), '2026-12-11T10')).toEqual([]);
    expect(changes(village(), '2026-12-11T16')).toEqual([{ placeId: 'market', state: 'closed', previous: 'open', reason: 'hours' }]);
    const closed = village();
    closed.places.market = { ...closed.places.market!, state: 'closed' };
    expect(changes(closed, '2026-12-11T08')).toEqual([{ placeId: 'market', state: 'open', previous: 'closed', reason: 'hours' }]);
    expect(changes({ ...village(), townMood: 'unrest' }, '2026-12-11T10')).toEqual([
      { placeId: 'market', state: 'shuttered', previous: 'open', reason: 'mood' },
      { placeId: 'school', state: 'shuttered', previous: 'open', reason: 'mood' },
    ]);
  });
});
