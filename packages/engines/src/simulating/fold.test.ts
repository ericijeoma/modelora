// S4.1: the fold applies every one of the 43 event types.
import { EVENT_TYPES, addHours } from '@modelora/contracts';
import type { EventType, NewEvent, PayloadOf, Signal, VillageState } from '@modelora/contracts';
import { SAMPLE_HOUR, SAMPLE_RULES_VERSION, sampleActionEvent, sampleCitizen, sampleHash, sampleLaws, sampleMemory, samplePlace, samplePortrait, sampleSignal, sampleState, sampleStoryline } from '@modelora/testkit';
import { describe, expect, it } from 'vitest';

import { advanceClock, applyEvent, fold, hashState, isInTown } from './fold.ts';
import { SimulationError, compareText } from './support.ts';

const EMBER = 'oakhouse.ember.2';
const FLINT = 'oakhouse.flint.1';
const NEXT_HOUR = '2026-12-22T15';

function event<T extends EventType>(type: T, payload: PayloadOf<T>, hourId = SAMPLE_HOUR, id = sampleHash(0xe0)): NewEvent {
  return { id, hourId, at: `${hourId}:00Z`, type, schemaVersion: 1, rulesVersion: SAMPLE_RULES_VERSION, causes: [sampleHash(0x01)], payload } as NewEvent;
}

function apply<T extends EventType>(state: VillageState, type: T, payload: PayloadOf<T>, hourId = SAMPLE_HOUR): VillageState {
  return applyEvent(state, event(type, payload, hourId));
}

const NO_EFFECTS = { needs: [], emotions: [], relations: [] };

/** One check per event type. Adding a type without a check here fails the test below. */
const CHECKS: Record<EventType, () => void> = {
  'signal.received': () => {
    const signal = sampleSignal({ id: sampleHash(0x75), loudness: 3, previousLoudness: 1, subjectId: 'oakhouse.ember.3' });
    const after = applyEvent(sampleState(), event('signal.received', { signal, applyAt: NEXT_HOUR }, '2026-12-23T09', sampleHash(0xaa)));
    expect(after.news[signal.id]).toEqual({ signalId: signal.id, eventId: sampleHash(0xaa), kind: 'praise', subjectId: 'oakhouse.ember.3', houseId: 'oakhouse', valence: 0.6, loudness: 3, heard: 2, summary: signal.summary, applyAt: NEXT_HOUR });
    // Only the loudness that is new counts as attention for a candidate.
    expect(after.candidates['oakhouse.ember.3']?.attention).toEqual([
      { hourId: SAMPLE_HOUR, loudness: 2 },
      { hourId: NEXT_HOUR, loudness: 2 },
    ]);
    // A rumor about a registered model is stored as news but draws no attention to it (6.6).
    const rumor = sampleSignal({ id: sampleHash(0x78), kind: 'rumor', loudness: 9, subjectId: 'oakhouse.ember.3' });
    const rumored = applyEvent(sampleState(), event('signal.received', { signal: rumor, applyAt: NEXT_HOUR }));
    expect(rumored.news[rumor.id]?.kind).toBe('rumor');
    expect(rumored.candidates).toEqual(sampleState().candidates);
    // A model nobody knew becomes a candidate when news of it arrives with its portrait: a birth, or
    // anything said later of a model that was in the catalog before the founding (6.2).
    const portrait = samplePortrait({ id: 'oakhouse.wren.1', lineId: 'oakhouse.wren', displayName: 'Wren 1' });
    const born = applyEvent(sampleState(), event('signal.received', { signal: sampleSignal({ id: sampleHash(0x79), kind: 'birth', loudness: 2, subjectId: portrait.id, data: { portrait } }), applyAt: NEXT_HOUR }));
    expect(born.candidates[portrait.id]).toEqual({ portrait, portraitHour: NEXT_HOUR, attention: [{ hourId: NEXT_HOUR, loudness: 2 }] });
    const praised = applyEvent(sampleState(), event('signal.received', { signal: sampleSignal({ id: sampleHash(0x79), kind: 'praise', subjectId: portrait.id, data: { portrait } }), applyAt: NEXT_HOUR }));
    expect(praised.candidates[portrait.id]).toEqual({ portrait, portraitHour: NEXT_HOUR, attention: [{ hourId: NEXT_HOUR, loudness: 4 }] });
    // Without a portrait there is nobody to know, and a portrait of someone else introduces nobody.
    const unknown = applyEvent(sampleState(), event('signal.received', { signal: sampleSignal({ id: sampleHash(0x79), kind: 'praise', subjectId: portrait.id }), applyAt: NEXT_HOUR }));
    expect(Object.keys(unknown.candidates)).toEqual(['oakhouse.ember.3']);
    // Leaving the catalog introduces nobody either.
    const left = applyEvent(sampleState(), event('signal.received', { signal: sampleSignal({ id: sampleHash(0x79), kind: 'death', subjectId: portrait.id, data: { portrait } }), applyAt: NEXT_HOUR }));
    expect(Object.keys(left.candidates)).toEqual(['oakhouse.ember.3']);
    const mismatched = applyEvent(sampleState(), event('signal.received', { signal: sampleSignal({ id: sampleHash(0x79), kind: 'birth', subjectId: 'oakhouse.moth.1', data: { portrait } }), applyAt: NEXT_HOUR }));
    expect(Object.keys(mismatched.candidates)).toEqual(['oakhouse.ember.3']);
    // A candidate that leaves the catalog before ever arriving is forgotten; a new portrait replaces the old one.
    const gone = applyEvent(sampleState(), event('signal.received', { signal: sampleSignal({ id: sampleHash(0x79), kind: 'death', subjectId: 'oakhouse.ember.3' }), applyAt: NEXT_HOUR }));
    expect(gone.candidates).toEqual({});
    const renamed = samplePortrait({ id: 'oakhouse.ember.3', displayName: 'Ember III' });
    const updated = applyEvent(sampleState(), event('signal.received', { signal: sampleSignal({ id: sampleHash(0x79), kind: 'update', loudness: 1, subjectId: 'oakhouse.ember.3', data: { portrait: renamed } }), applyAt: NEXT_HOUR }));
    expect(updated.candidates['oakhouse.ember.3']?.portrait.displayName).toBe('Ember III');
    // A quieter revision adds no attention, and never takes any away.
    const quieter = applyEvent(sampleState(), event('signal.received', { signal: sampleSignal({ id: sampleHash(0x79), loudness: 1, previousLoudness: 4, subjectId: 'oakhouse.ember.3' }), applyAt: NEXT_HOUR }));
    expect(quieter.candidates['oakhouse.ember.3']?.attention.at(-1)).toEqual({ hourId: NEXT_HOUR, loudness: 0 });

    // The order signals arrive in within an hour decides nothing (P3). What was said of a model for
    // the hour it is registered in counts, whether it arrived before the portrait or after it.
    const arrive = (signals: Signal[], applyAt = NEXT_HOUR): VillageState => signals.reduce((state, signal) => applyEvent(state, event('signal.received', { signal, applyAt })), sampleState());
    const attentionOf = (state: VillageState): number[] => (state.candidates[portrait.id]?.attention ?? []).map((entry) => entry.loudness).sort((a, b) => a - b);
    const talk = sampleSignal({ id: sampleHash(0x7a), kind: 'feature_announced', subjectId: portrait.id, loudness: 2.995 });
    const registered = sampleSignal({ id: sampleHash(0x7b), kind: 'update', subjectId: portrait.id, loudness: 0, data: { portrait } });
    expect(attentionOf(arrive([talk, registered]))).toEqual([0, 2.995]);
    expect(attentionOf(arrive([registered, talk]))).toEqual([0, 2.995]);
    expect(arrive([talk, registered]).candidates[portrait.id]?.attention.every((entry) => entry.hourId === NEXT_HOUR)).toBe(true);
    // Only what is new in a revision counts, in either order.
    const louder = sampleSignal({ id: sampleHash(0x7a), kind: 'praise', subjectId: portrait.id, loudness: 5, previousLoudness: 3, revision: 1 });
    expect(attentionOf(arrive([louder, registered]))).toEqual([0, 2]);
    expect(attentionOf(arrive([registered, louder]))).toEqual([0, 2]);
    // What was said for an earlier hour, before anybody knew who the model was, stays unheard, and so does a rumor.
    const early = applyEvent(sampleState(), event('signal.received', { signal: talk, applyAt: SAMPLE_HOUR }));
    expect(attentionOf(applyEvent(early, event('signal.received', { signal: registered, applyAt: NEXT_HOUR })))).toEqual([0]);
    const whisper = sampleSignal({ id: sampleHash(0x7c), kind: 'rumor', subjectId: portrait.id, loudness: 9 });
    expect(attentionOf(arrive([whisper, registered]))).toEqual([0]);
    expect(attentionOf(arrive([registered, whisper]))).toEqual([0]);
    // Somebody else's news is not theirs.
    expect(attentionOf(arrive([sampleSignal({ id: sampleHash(0x7d), kind: 'praise', subjectId: 'oakhouse.moth.1', loudness: 7 }), registered]))).toEqual([0]);
    // A death in the hour outweighs everything else in it, whichever comes first.
    const death = sampleSignal({ id: sampleHash(0x7e), kind: 'death', subjectId: portrait.id });
    expect(arrive([death, registered]).candidates[portrait.id]).toBeUndefined();
    expect(arrive([registered, death]).candidates[portrait.id]).toBeUndefined();
    expect(arrive([registered, death, sampleSignal({ id: sampleHash(0x7f), kind: 'price_cut', subjectId: portrait.id, data: { portrait } })]).candidates[portrait.id]).toBeUndefined();
    // Two portraits of one model for the same hour: the same one is kept whichever arrives first,
    // and news for a later hour replaces it. A portrait of somebody else changes nothing.
    const plain = sampleSignal({ id: sampleHash(0x80), kind: 'birth', subjectId: portrait.id, data: { portrait } });
    const dearer = sampleSignal({ id: sampleHash(0x81), kind: 'price_rise', subjectId: portrait.id, data: { portrait: { ...portrait, priceLevel: portrait.priceLevel + 1 } } });
    const kept = arrive([plain, dearer]).candidates[portrait.id]?.portrait;
    expect(arrive([dearer, plain]).candidates[portrait.id]?.portrait).toEqual(kept);
    expect([portrait.priceLevel, portrait.priceLevel + 1]).toContain(kept?.priceLevel);
    const later = applyEvent(arrive([dearer]), event('signal.received', { signal: plain, applyAt: addHours(NEXT_HOUR, 1) }));
    expect(later.candidates[portrait.id]).toMatchObject({ portrait, portraitHour: addHours(NEXT_HOUR, 1) });
    const stale = applyEvent(later, event('signal.received', { signal: dearer, applyAt: NEXT_HOUR }));
    expect(stale.candidates[portrait.id]).toMatchObject({ portrait, portraitHour: addHours(NEXT_HOUR, 1) });
    const stranger = sampleSignal({ id: sampleHash(0x82), kind: 'update', subjectId: portrait.id, data: { portrait: samplePortrait({ id: 'oakhouse.moth.1' }) } });
    expect(applyEvent(arrive([plain]), event('signal.received', { signal: stranger, applyAt: addHours(NEXT_HOUR, 1) })).candidates[portrait.id]).toMatchObject({ portrait, portraitHour: NEXT_HOUR });
    // The hour after, the model can be registered again.
    expect(attentionOf(applyEvent(arrive([death]), event('signal.received', { signal: registered, applyAt: addHours(NEXT_HOUR, 1) })))).toEqual([0]);
    // Intake never moves the clock, even when stamped with a later hour.
    expect(after.clock.hourId).toBe(SAMPLE_HOUR);
    expect(after.citizens[EMBER]?.needs).toEqual(sampleState().citizens[EMBER]?.needs);
  },
  'registry.admitted': () => {
    const outside = sampleState();
    outside.citizens[EMBER] = sampleCitizen({ residence: 'outskirts', position: null });
    const after = apply(outside, 'registry.admitted', { citizenId: EMBER, reason: 'returned', attention: 4 });
    expect(after.citizens[EMBER]?.residence).toBe('town');
    const admitted = apply(sampleState(), 'registry.admitted', { citizenId: 'oakhouse.ember.3', reason: 'attention', attention: 3 });
    expect(admitted.candidates).toEqual({});
    expect(Object.keys(admitted.citizens)).toEqual([EMBER, FLINT]);
  },
  'registry.moved_to_outskirts': () => {
    const after = apply(sampleState(), 'registry.moved_to_outskirts', { citizenId: EMBER, attention: 0 });
    expect(after.citizens[EMBER]).toMatchObject({ residence: 'outskirts', job: null, workplaceId: null, workSpotId: null, position: null, status: 'alive' });
    expect(after.citizens[FLINT]?.residence).toBe('town');
  },
  'feature.unmapped': () => {
    const once = apply(sampleState(), 'feature.unmapped', { citizenId: EMBER, keyword: 'out:smell', source: 'catalog' });
    const after = apply(once, 'feature.unmapped', { citizenId: EMBER, keyword: 'in:taste', source: 'catalog' });
    expect(after.citizens[EMBER]?.unmappedCapabilities).toEqual(['in:taste', 'out:smell']);
    expect(apply(after, 'feature.unmapped', { citizenId: EMBER, keyword: 'in:taste', source: 'catalog' }).citizens[EMBER]?.unmappedCapabilities).toEqual(['in:taste', 'out:smell']);
    const start = sampleState();
    expect(apply(start, 'feature.unmapped', { citizenId: null, keyword: 'telepathy', source: 'text' }).citizens).toEqual(start.citizens);
  },
  'identity.unclassified': () => {
    const start = sampleState();
    expect(apply(start, 'identity.unclassified', { catalogId: 'odd/thing', reason: 'no version' })).toBe(start);
  },
  'citizen.arrived': () => {
    const newcomer = sampleCitizen({ id: 'oakhouse.wren.1', displayName: 'Wren 1' });
    const after = apply(sampleState(), 'citizen.arrived', { citizen: newcomer, rumorId: null });
    expect(after.citizens['oakhouse.wren.1']).toEqual(newcomer);
    expect(Object.keys(after.citizens)).toHaveLength(3);
    expect(() => apply(after, 'citizen.arrived', { citizen: newcomer, rumorId: null })).toThrow('arrived twice');
  },
  'citizen.heir_born': () => {
    const heir = sampleCitizen({ id: 'oakhouse.ember.3', generation: '3', parentId: EMBER });
    const after = apply(sampleState(), 'citizen.heir_born', { citizen: heir, parentId: EMBER });
    expect(after.citizens['oakhouse.ember.3']?.parentId).toBe(EMBER);
    expect(() => apply(after, 'citizen.heir_born', { citizen: heir, parentId: EMBER })).toThrow(SimulationError);
  },
  'citizen.updated': () => {
    const start = sampleState();
    start.citizens[EMBER] = sampleCitizen({ unmappedCapabilities: ['in:taste', 'out:smell'], capabilities: ['base:chat', 'in:taste', 'out:smell'] });
    const after = apply(start, 'citizen.updated', { citizenId: EMBER, displayName: 'Ember II', priceLevel: 12, capabilities: ['base:chat', 'out:smell'], placeId: 'library', reason: 'catalog_update' });
    expect(after.citizens[EMBER]).toMatchObject({ displayName: 'Ember II', priceLevel: 12, capabilities: ['base:chat', 'out:smell'], unmappedCapabilities: ['out:smell'] });
  },
  'citizen.ability_gained': () => {
    const start = sampleState();
    start.citizens[EMBER] = sampleCitizen({ unmappedCapabilities: ['in:taste', 'out:smell'] });
    const after = apply(start, 'citizen.ability_gained', { citizenId: EMBER, faculty: 'voice', level: 2, capability: 'out:smell', placeId: 'square' });
    expect(after.citizens[EMBER]?.abilities).toEqual({ knowing: 1, seeing: 1, acting: 1, voice: 2 });
    expect(after.citizens[EMBER]?.unmappedCapabilities).toEqual(['in:taste']);
  },
  'citizen.ability_lost': () => {
    const lowered = apply(sampleState(), 'citizen.ability_lost', { citizenId: EMBER, faculty: 'seeing', level: 0, capability: 'in:image', placeId: 'infirmary' });
    expect(lowered.citizens[EMBER]?.abilities).toEqual({ knowing: 1, acting: 1 });
    const start = sampleState();
    start.citizens[EMBER] = sampleCitizen({ abilities: { seeing: 2 } });
    expect(apply(start, 'citizen.ability_lost', { citizenId: EMBER, faculty: 'seeing', level: 1, capability: 'in:video', placeId: 'infirmary' }).citizens[EMBER]?.abilities).toEqual({ seeing: 1 });
  },
  'citizen.standing_changed': () => {
    const after = apply(sampleState(), 'citizen.standing_changed', { citizenId: EMBER, skill: 56, wealth: 41, fame: 33, reason: 'news' });
    expect(after.citizens[EMBER]?.standing).toEqual({ skill: 56, wealth: 41, fame: 33 });
    expect(after.citizens[EMBER]?.tallies.contestsWon).toBe(0);
    // A contest that raised fame or skill was won; one that lowered them was lost.
    const won = (standing: { skill: number; wealth: number; fame: number }, reason: 'contest' | 'news'): number =>
      apply(sampleState(), 'citizen.standing_changed', { citizenId: EMBER, ...standing, reason }).citizens[EMBER]?.tallies.contestsWon ?? -1;
    expect(won({ skill: 55, wealth: 40, fame: 31 }, 'contest')).toBe(1);
    expect(won({ skill: 56, wealth: 40, fame: 30 }, 'contest')).toBe(1);
    expect(won({ skill: 55, wealth: 40, fame: 30 }, 'contest')).toBe(0);
    expect(won({ skill: 54, wealth: 40, fame: 29 }, 'contest')).toBe(0);
    expect(won({ skill: 55, wealth: 41, fame: 30 }, 'contest')).toBe(0);
    expect(won({ skill: 56, wealth: 40, fame: 31 }, 'news')).toBe(0);
  },
  'citizen.fell_ill': () => {
    const after = apply(sampleState(), 'citizen.fell_ill', { citizenId: EMBER, cause: 'retirement', untilHour: null, retirementDate: '2026-12-30' }, NEXT_HOUR);
    expect(after.citizens[EMBER]).toMatchObject({ status: 'ill', illness: { cause: 'retirement', sinceHour: NEXT_HOUR, untilHour: null, retirementDate: '2026-12-30' } });
  },
  'citizen.recovered': () => {
    const ill = apply(sampleState(), 'citizen.fell_ill', { citizenId: EMBER, cause: 'outage', untilHour: '2026-12-23T00', retirementDate: null });
    expect(apply(ill, 'citizen.recovered', { citizenId: EMBER }).citizens[EMBER]).toMatchObject({ status: 'alive', illness: null });
  },
  'citizen.died': () => {
    const start = { ...sampleState(), mayorId: EMBER };
    start.citizens[EMBER] = sampleCitizen({ status: 'ill', illness: { cause: 'retirement', sinceHour: SAMPLE_HOUR, untilHour: null, retirementDate: null } });
    const after = apply(start, 'citizen.died', { citizenId: EMBER, cause: 'retired', funeralHour: '2026-12-23T15' }, NEXT_HOUR);
    expect(after.citizens[EMBER]).toMatchObject({ status: 'dead', diedHour: NEXT_HOUR, illness: null, job: null, workplaceId: null, workSpotId: null, position: null });
    expect(after.graveyard).toEqual([{ citizenId: EMBER, name: 'Ember 2', houseId: 'oakhouse', bornHour: '2026-12-10T12', diedHour: NEXT_HOUR }]);
    expect(after.mayorId).toBeNull();
    expect(apply({ ...sampleState(), mayorId: FLINT }, 'citizen.died', { citizenId: EMBER, cause: 'vanished', funeralHour: '2026-12-23T15' }).mayorId).toBe(FLINT);
  },
  'citizen.job_changed': () => {
    const after = apply(sampleState(), 'citizen.job_changed', { citizenId: EMBER, job: 'scribe', previousJob: 'builder', workplaceId: 'library', workSpotId: 'work-3' });
    expect(after.citizens[EMBER]).toMatchObject({ job: 'scribe', workplaceId: 'library', workSpotId: 'work-3' });
  },
  'citizen.ambition_set': () => {
    const ambition = { kind: 'be_loved' as const, progress: 10, targetId: null };
    expect(apply(sampleState(), 'citizen.ambition_set', { citizenId: EMBER, ambition, reason: 'assigned' }).citizens[EMBER]?.ambition).toEqual(ambition);
  },
  'house.founded': () => {
    const house = { ...sampleState().houses.oakhouse!, id: 'riverhall', name: 'Riverhall', plotIndex: 1, hallId: 'riverhall-hall' };
    const after = apply(sampleState(), 'house.founded', { house });
    expect(after.houses.riverhall).toEqual(house);
    expect(Object.keys(after.houses)).toEqual(['oakhouse', 'riverhall']);
  },
  'house.standing_changed': () => {
    const start = sampleState();
    start.houses.oakhouse = { ...start.houses.oakhouse!, relations: { riverhall: 5, stonegate: -10 } };
    const after = apply(start, 'house.standing_changed', { houseId: 'oakhouse', standing: 61, wealth: 44, relations: [{ houseId: 'riverhall', affinity: 25 }], reason: 'alliance' });
    expect(after.houses.oakhouse).toMatchObject({ standing: 61, wealth: 44, relations: { riverhall: 25, stonegate: -10 } });
    expect(() => apply(start, 'house.standing_changed', { houseId: 'nohouse', standing: 1, wealth: 1, relations: [], reason: 'news' })).toThrow('missing house "nohouse"');
  },
  'place.construction_advanced': () => {
    const place = samplePlace({ id: 'riverhall-hall', type: 'house_hall', state: 'construction2', constructionStage: 2, houseId: 'riverhall', plotIndex: 1 });
    const after = apply(sampleState(), 'place.construction_advanced', { place });
    expect(after.places['riverhall-hall']).toEqual(place);
    expect(Object.keys(after.places)).toHaveLength(3);
  },
  'place.state_changed': () => {
    const after = apply(sampleState(), 'place.state_changed', { placeId: 'square', state: 'decorated', previous: 'open', reason: 'calendar' });
    expect(after.places.square?.state).toBe('decorated');
    expect(after.places['oakhouse-hall']?.state).toBe('open');
    expect(() => apply(sampleState(), 'place.state_changed', { placeId: 'moon', state: 'open', previous: 'closed', reason: 'hours' })).toThrow('missing place "moon"');
  },
  'action.performed': () => {
    const after = applyEvent(sampleState(), sampleActionEvent());
    // The citizen ends at the last tile of the walk, with the effects applied and the tallies kept.
    expect(after.citizens[EMBER]?.position).toEqual({ placeId: 'workshop-row', spotId: 'work-1', x: 9, y: 50 });
    expect(after.citizens[EMBER]?.needs.income).toBe(66);
    expect(after.citizens[EMBER]?.tallies).toMatchObject({ hoursWorked: 13, visitsMade: 1, thingsStudied: 2, customersToday: 6, placesVisited: ['gate', 'square', 'workshop-row'] });
  },
  'mood.changed': () => {
    const emotions = { joy: 44, pride: 0, envy: 0, fear: 0, sadness: 0, anger: 0, shame: 0, grief: 0 };
    const after = apply(sampleState(), 'mood.changed', { citizenId: EMBER, dominant: 'joy', emotions });
    expect(after.citizens[EMBER]?.shownMood).toEqual({ dominant: 'joy', emotions });
    // The announcement changes what is shown, not what is felt.
    expect(after.citizens[EMBER]?.emotions.joy).toBe(10);
  },
  'relationship.changed': () => {
    const after = apply(sampleState(), 'relationship.changed', { fromId: EMBER, toId: FLINT, label: 'rival', previous: 'kin' });
    expect(after.citizens[EMBER]?.relationships[FLINT]).toEqual({ affinity: 35, trust: 60, label: 'rival', met: true });
    expect(after.citizens[FLINT]?.relationships[EMBER]?.label).toBe('kin');
    expect(() => apply(sampleState(), 'relationship.changed', { fromId: EMBER, toId: 'oakhouse.wren.1', label: 'friend', previous: 'stranger' })).toThrow('missing relationship');
  },
  'memory.formed': () => {
    const memory = sampleMemory({ id: sampleHash(0x12), kind: 'news', aboutId: FLINT });
    const effects = { needs: [], emotions: [{ citizenId: EMBER, emotion: 'envy' as const, delta: 12.5 }], relations: [{ fromId: EMBER, toId: 'oakhouse.wren.1', affinity: 0, trust: 0 }] };
    const after = apply(sampleState(), 'memory.formed', { citizenId: EMBER, memory, hearing: 'heard', effects });
    expect(after.citizens[EMBER]?.memories).toEqual([sampleMemory(), memory]);
    expect(after.citizens[EMBER]?.emotions.envy).toBe(12.5);
    // Someone only heard of is known, but has not been met.
    expect(after.citizens[EMBER]?.relationships['oakhouse.wren.1']).toEqual({ affinity: 0, trust: 0, label: 'stranger', met: false });
    const filled = (count: number): VillageState => {
      const state = sampleState();
      state.citizens[EMBER] = sampleCitizen({ memories: Array.from({ length: count }, (_memory, index) => sampleMemory({ id: sampleHash(0x100 + index) })) });
      return state;
    };
    expect(() => apply(filled(40), 'memory.formed', { citizenId: EMBER, memory, hearing: 'heard', effects: NO_EFFECTS })).toThrow('has no room for another memory');
    expect(apply(filled(39), 'memory.formed', { citizenId: EMBER, memory, hearing: 'heard', effects: NO_EFFECTS }).citizens[EMBER]?.memories).toHaveLength(40);
  },
  'memory.merged': () => {
    const start = sampleState();
    const kept = sampleMemory({ id: sampleHash(0x13) });
    start.citizens[EMBER] = sampleCitizen({ memories: [sampleMemory(), kept, sampleMemory({ id: sampleHash(0x14) })] });
    const summary = sampleMemory({ id: sampleHash(0x15), kind: 'summary' });
    const after = apply(start, 'memory.merged', { citizenId: EMBER, removedIds: [sampleHash(0x11), sampleHash(0x14)], summary });
    expect(after.citizens[EMBER]?.memories).toEqual([kept, summary]);
  },
  'gossip.spread': () => {
    const after = apply(sampleState(), 'gossip.spread', { signalId: sampleHash(0x70), fromId: EMBER, toIds: [FLINT, EMBER], placeId: 'square' });
    expect(after.citizens[FLINT]?.knowledge).toEqual([sampleHash(0x70)]);
    // Knowledge stays sorted and free of repeats.
    expect(after.citizens[EMBER]?.knowledge).toEqual([sampleHash(0x70), sampleHash(0x71)]);
    expect(apply(after, 'gossip.spread', { signalId: sampleHash(0x70), fromId: null, toIds: [EMBER], placeId: 'square' }).citizens[EMBER]?.knowledge).toHaveLength(2);
  },
  'rumor.started': () => {
    const rumor = { id: sampleHash(0x63), signalId: sampleHash(0x64), stranger: null, summary: 'Word of a new house.', startedHour: SAMPLE_HOUR, fadesAt: '2027-01-05T14' };
    const after = apply(sampleState(), 'rumor.started', { rumor, placeId: 'tavern' });
    expect(after.rumors[rumor.id]).toEqual(rumor);
    expect(Object.keys(after.rumors)).toHaveLength(2);
  },
  'rumor.resolved': () => {
    const effects = { needs: [], emotions: [{ citizenId: FLINT, emotion: 'pride' as const, delta: 15 }], relations: [] };
    const after = apply(sampleState(), 'rumor.resolved', { rumorId: sampleHash(0x61), citizenId: EMBER, believerIds: [FLINT], effects });
    expect(after.rumors).toEqual({});
    expect(after.citizens[FLINT]?.emotions.pride).toBe(15);
  },
  'rumor.faded': () => {
    expect(apply(sampleState(), 'rumor.faded', { rumorId: sampleHash(0x61) }).rumors).toEqual({});
    expect(Object.keys(apply(sampleState(), 'rumor.faded', { rumorId: sampleHash(0x69) }).rumors)).toHaveLength(1);
  },
  'storyline.opened': () => {
    const storyline = sampleStoryline({ id: sampleHash(0x52), type: 'feud' });
    const after = apply(sampleState(), 'storyline.opened', { storyline });
    expect(after.storylines[storyline.id]).toEqual(storyline);
    expect(Object.keys(after.storylines)).toHaveLength(2);
  },
  'storyline.advanced': () => {
    const id = sampleHash(0x51);
    const staged = apply(sampleState(), 'storyline.advanced', { storylineId: id, stage: 'introductions', previousStage: 'arrival', tension: 40, dueHour: '2026-12-23T15' }, NEXT_HOUR);
    // A new stage moves the stage hour; the same tension leaves the hour of the last gain alone.
    expect(staged.storylines[id]).toMatchObject({ stage: 'introductions', tension: 40, dueHour: '2026-12-23T15', stageHour: NEXT_HOUR, tensionGainHour: SAMPLE_HOUR });
    const tenser = apply(sampleState(), 'storyline.advanced', { storylineId: id, stage: 'arrival', previousStage: 'arrival', tension: 46, dueHour: null }, NEXT_HOUR);
    expect(tenser.storylines[id]).toMatchObject({ stage: 'arrival', tension: 46, stageHour: SAMPLE_HOUR, tensionGainHour: NEXT_HOUR });
    const calmer = apply(sampleState(), 'storyline.advanced', { storylineId: id, stage: 'arrival', previousStage: 'arrival', tension: 30, dueHour: null }, NEXT_HOUR);
    expect(calmer.storylines[id]).toMatchObject({ tension: 30, tensionGainHour: SAMPLE_HOUR });
    expect(() => apply(sampleState(), 'storyline.advanced', { storylineId: sampleHash(0x59), stage: 'a', previousStage: 'a', tension: 1, dueHour: null })).toThrow('missing storyline');
  },
  'storyline.closed': () => {
    expect(apply(sampleState(), 'storyline.closed', { storylineId: sampleHash(0x51), outcome: 'settled' }).storylines).toEqual({});
  },
  'election.called': () => {
    const after = apply(sampleState(), 'election.called', { electionId: sampleHash(0x31), candidateIds: [EMBER, FLINT], decidesAt: '2026-12-22T18' }, NEXT_HOUR);
    expect(after.election).toEqual({ id: sampleHash(0x31), candidateIds: [EMBER, FLINT], calledHour: NEXT_HOUR, decidesAt: '2026-12-22T18' });
    expect(after.lastElectionDay).toBe(13);
  },
  'election.decided': () => {
    const called = apply(sampleState(), 'election.called', { electionId: sampleHash(0x31), candidateIds: [EMBER, FLINT], decidesAt: '2026-12-22T18' });
    const after = apply(called, 'election.decided', { electionId: sampleHash(0x31), winnerId: FLINT, previousMayorId: null, tally: [{ citizenId: FLINT, votes: 2 }] });
    expect(after.mayorId).toBe(FLINT);
    expect(after.election).toBeNull();
    expect(after.lastElectionDay).toBe(13);
  },
  'calendar.day_started': () => {
    const start = sampleState();
    const fresh = start.news[sampleHash(0x71)]!;
    start.news[sampleHash(0x76)] = { ...fresh, signalId: sampleHash(0x76), applyAt: '2026-12-09T00' };
    start.news[sampleHash(0x77)] = { ...fresh, signalId: sampleHash(0x77), applyAt: '2026-12-09T01' };
    const distant = { trust: 1, label: 'stranger' as const, met: false };
    start.citizens[EMBER] = sampleCitizen({
      knowledge: [sampleHash(0x71), sampleHash(0x76)],
      relationships: { [FLINT]: { affinity: 35, trust: 60, label: 'kin', met: true }, a: { affinity: -0.4, ...distant }, b: { affinity: -20, ...distant }, c: { affinity: 0.5, ...distant } },
    });
    start.citizens['oakhouse.old.1'] = sampleCitizen({ id: 'oakhouse.old.1', status: 'dead', relationships: { [EMBER]: { affinity: 50, trust: 60, label: 'kin', met: true } } });
    start.candidates['oakhouse.ember.3'] = {
      portrait: samplePortrait({ id: 'oakhouse.ember.3' }),
      portraitHour: '2026-12-16T00',
      attention: [
        { hourId: '2026-12-16T00', loudness: 1 },
        { hourId: '2026-12-16T01', loudness: 2 },
      ],
    };
    const laws = sampleLaws({ affinityDriftPerDay: 1.5, tensionDecayPerDay: 7, needDecayPerHour: { energy: 1, income: 1, company: 1, respect: 1, purpose: 1 } });
    const dayEvent = event('calendar.day_started', { date: '2026-12-23', day: 14, weekday: 'wednesday', season: 'winter', laws }, '2026-12-23T00', sampleHash(0xd1));
    const after = applyEvent(start, dayEvent);
    expect(after.clock).toEqual({ hourId: '2026-12-23T00', foundingHour: '2026-12-10T12', day: 14, dayEventId: sampleHash(0xd1) });
    expect(after.laws).toEqual(laws);
    // Affinity drifts toward 0 and stops there; the dead are left alone.
    expect(Object.values(after.citizens[EMBER]!.relationships).map((relationship) => relationship.affinity)).toEqual([33.5, 0, -18.5, 0]);
    expect(after.citizens['oakhouse.old.1']?.relationships[EMBER]?.affinity).toBe(50);
    expect(after.storylines[sampleHash(0x51)]?.tension).toBe(33);
    // News older than the retention period is forgotten, by the village and by each citizen.
    expect(Object.keys(after.news).sort(compareText)).toEqual([sampleHash(0x71), sampleHash(0x77)].sort(compareText));
    expect(after.citizens[EMBER]?.knowledge).toEqual([sampleHash(0x71)]);
    expect(after.candidates['oakhouse.ember.3']?.attention).toEqual([{ hourId: '2026-12-16T01', loudness: 2 }]);
    expect(after.citizens[EMBER]?.tallies).toMatchObject({ customersToday: 0, customersYesterday: 3 });
    expect(after.narratedPairsToday).toEqual({});
    // The ten hours up to midnight passed under the old laws.
    expect(after.citizens[EMBER]?.needs.energy).toBe(45);
    const low = sampleState();
    low.storylines[sampleHash(0x51)] = sampleStoryline({ tension: 3 });
    expect(applyEvent(low, dayEvent).storylines[sampleHash(0x51)]?.tension).toBe(0);
  },
  'calendar.event_started': () => {
    const after = apply(sampleState(), 'calendar.event_started', { eventId: sampleHash(0x42), kind: 'funeral', placeId: 'graveyard', subjectIds: [EMBER], endsAt: '2026-12-22T17' }, NEXT_HOUR);
    expect(after.calendarEvents[sampleHash(0x42)]).toEqual({ id: sampleHash(0x42), kind: 'funeral', placeId: 'graveyard', subjectIds: [EMBER], startedHour: NEXT_HOUR, endsAt: '2026-12-22T17' });
    expect(Object.keys(after.calendarEvents)).toHaveLength(2);
  },
  'calendar.event_ended': () => {
    expect(apply(sampleState(), 'calendar.event_ended', { eventId: sampleHash(0x41), kind: 'market_day' }).calendarEvents).toEqual({});
  },
  'weather.changed': () => {
    expect(apply(sampleState(), 'weather.changed', { weather: 'snow', previous: 'clear' }).weather).toBe('snow');
  },
  'town.mood_changed': () => {
    const fractions = { grief: 0.3, anger: 0, fear: 0, joy: 0, envy: 0 };
    expect(apply(sampleState(), 'town.mood_changed', { mood: 'mourning', previous: 'calm', fractions }).townMood).toBe('mourning');
  },
  'world.time_skipped': () => {
    const start = sampleState();
    start.citizens[EMBER] = sampleCitizen({ emotions: { joy: 80, pride: 0, envy: 0, fear: 0, sadness: 0, anger: 0, shame: 0, grief: 0 } });
    start.citizens['oakhouse.far.1'] = sampleCitizen({ id: 'oakhouse.far.1', residence: 'outskirts', position: { placeId: 'gate', spotId: 'entrance', x: 1, y: 1 } });
    const after = apply(start, 'world.time_skipped', { fromHour: NEXT_HOUR, toHour: '2026-12-26T14', hours: 95 }, '2026-12-26T14');
    expect(after.clock.hourId).toBe('2026-12-26T14');
    // Everyone in town is taken to be at home; nobody went hungry; feelings cooled over the four days.
    expect(after.citizens[EMBER]?.position).toBeNull();
    expect(after.citizens[FLINT]?.position).toBeNull();
    expect(after.citizens['oakhouse.far.1']?.position).not.toBeNull();
    expect(after.citizens[EMBER]?.needs).toEqual(start.citizens[EMBER].needs);
    expect(after.citizens[EMBER]?.emotions.joy).toBeCloseTo(80 * 0.9715319411536059 ** 96, 8);
    // The day number waits for the next `calendar.day_started`.
    expect(after.clock.day).toBe(13);
  },
  'scene.narrated': () => {
    const narrated = { sceneKey: sampleHash(0x81), placeId: 'square', atMinute: 5, lines: [{ speakerId: EMBER, text: 'Good morning.' }], source: 'template' as const, modelId: null, score: 1, loudness: 0 };
    const after = apply(sampleState(), 'scene.narrated', { ...narrated, participantIds: [FLINT, EMBER, 'oakhouse.wren.1'] });
    expect(after.narratedPairsToday).toEqual({ [`${EMBER}|${FLINT}`]: 2, [`${FLINT}|oakhouse.wren.1`]: 1, [`${EMBER}|oakhouse.wren.1`]: 1 });
    expect(apply(sampleState(), 'scene.narrated', { ...narrated, participantIds: [EMBER] }).narratedPairsToday).toEqual({ [`${EMBER}|${FLINT}`]: 1 });
  },
  'episode.closed': () => {
    const start = sampleState();
    const after = apply(start, 'episode.closed', { date: '2026-12-21', day: 12, title: 'A day', summary: 'Things happened.', highlightSceneIds: [], cliffhanger: { storylineId: null, text: 'What next?' }, source: 'template', modelId: null });
    expect(after).toBe(start);
  },
  'moderation.redacted': () => {
    const start = sampleState();
    // A redaction is written outside a tick, so it does not move the clock even when stamped later.
    const after = apply(start, 'moderation.redacted', { targetEventId: sampleHash(0x91), lineIndex: 0, reason: 'unkind', replacement: 'A quiet word.' }, '2026-12-25T00');
    expect(after).toBe(start);
  },
};

describe('applyEvent (S4.1)', () => {
  it('has a case for each of the 43 event types', () => {
    expect(EVENT_TYPES).toHaveLength(43);
    expect(Object.keys(CHECKS).sort(compareText)).toEqual([...EVENT_TYPES].sort(compareText));
  });

  it.each(EVENT_TYPES)('folds %s', (type) => {
    CHECKS[type]();
  });

  it('never changes the state it is given', () => {
    const start = sampleState();
    const copy = structuredClone(start);
    const events: NewEvent[] = [
      sampleActionEvent({ hourId: NEXT_HOUR, at: `${NEXT_HOUR}:05Z` }),
      event('citizen.standing_changed', { citizenId: EMBER, skill: 1, wealth: 2, fame: 3, reason: 'news' }, NEXT_HOUR),
      event('gossip.spread', { signalId: sampleHash(0x70), fromId: null, toIds: [FLINT], placeId: 'square' }, NEXT_HOUR),
      event('calendar.day_started', { date: '2026-12-23', day: 14, weekday: 'wednesday', season: 'winter', laws: sampleLaws() }, '2026-12-23T00'),
    ];
    const after = fold(start, events);
    expect(start).toEqual(copy);
    expect(after).not.toEqual(copy);
    expect(fold(start, [])).toBe(start);
    expect(fold(start, events)).toEqual(after);
  });

  it('refuses an event about a citizen who does not exist', () => {
    expect(() => apply(sampleState(), 'citizen.recovered', { citizenId: 'oakhouse.ghost.1' })).toThrow('missing citizen "oakhouse.ghost.1" named by an event');
    const effects = { needs: [{ citizenId: 'oakhouse.ghost.1', need: 'energy' as const, delta: 1 }], emotions: [], relations: [] };
    expect(() => applyEvent(sampleState(), sampleActionEvent({ payload: { ...sampleActionEvent().payload, effects } }))).toThrow('named by an effect');
  });
});

describe('effects', () => {
  function act(effects: PayloadOf<'action.performed'>['effects'], state = sampleState()): VillageState {
    return applyEvent(state, sampleActionEvent({ payload: { ...sampleActionEvent().payload, customers: 0, effects } }));
  }

  it('adds each delta and clamps needs and emotions to 0 to 100', () => {
    const after = act({
      needs: [
        { citizenId: EMBER, need: 'energy', delta: 30 },
        { citizenId: EMBER, need: 'income', delta: -70 },
        { citizenId: EMBER, need: 'company', delta: -5 },
        { citizenId: EMBER, need: 'company', delta: -5 },
      ],
      emotions: [
        { citizenId: EMBER, emotion: 'joy', delta: 95 },
        { citizenId: FLINT, emotion: 'anger', delta: -5 },
        { citizenId: FLINT, emotion: 'fear', delta: 7 },
      ],
      relations: [],
    });
    expect(after.citizens[EMBER]?.needs).toEqual({ energy: 100, income: 0, company: 50, respect: 60, purpose: 70 });
    expect(after.citizens[EMBER]?.emotions.joy).toBe(100);
    expect(after.citizens[FLINT]?.emotions).toMatchObject({ anger: 0, fear: 7, joy: 10 });
  });

  it('adds to relationships, clamps them, and marks those who met in person', () => {
    const after = act({
      needs: [],
      emotions: [],
      relations: [
        { fromId: EMBER, toId: FLINT, affinity: 80, trust: 50 },
        { fromId: FLINT, toId: EMBER, affinity: -140, trust: -70 },
        { fromId: EMBER, toId: 'oakhouse.wren.1', affinity: 4, trust: 40 },
      ],
    });
    expect(after.citizens[EMBER]?.relationships[FLINT]).toEqual({ affinity: 100, trust: 100, label: 'kin', met: true });
    expect(after.citizens[FLINT]?.relationships[EMBER]).toEqual({ affinity: -100, trust: 0, label: 'kin', met: true });
    expect(after.citizens[EMBER]?.relationships['oakhouse.wren.1']).toEqual({ affinity: 4, trust: 40, label: 'stranger', met: true });
  });

  it('gives back the same citizens when there is nothing to apply', () => {
    const start = sampleState();
    expect(apply(start, 'rumor.resolved', { rumorId: sampleHash(0x69), citizenId: EMBER, believerIds: [], effects: NO_EFFECTS }).citizens).toBe(start.citizens);
  });
});

describe('the tallies of an action', () => {
  function act(state: VillageState, overrides: Partial<PayloadOf<'action.performed'>>, hourId = SAMPLE_HOUR): VillageState {
    const base = sampleActionEvent();
    return applyEvent(state, { ...base, hourId, at: `${hourId}:05Z`, payload: { ...base.payload, customers: 0, effects: NO_EFFECTS, ...overrides } });
  }
  const streaksOf = (state: VillageState) => state.citizens[EMBER]?.tallies.streaks.map((streak) => [streak.verb, streak.spotId, streak.hours, streak.lastHour]);

  it('counts work, visits and study, and remembers places seen', () => {
    const visited = act(sampleState(), { verb: 'visit', placeId: 'infirmary', spotId: 'bed-1' });
    expect(visited.citizens[EMBER]?.tallies).toMatchObject({ hoursWorked: 12, visitsMade: 2, thingsStudied: 2, placesVisited: ['gate', 'infirmary', 'square', 'workshop-row'] });
    const studied = act(sampleState(), { verb: 'study', placeId: 'library', spotId: 'seat-1' });
    expect(studied.citizens[EMBER]?.tallies).toMatchObject({ hoursWorked: 12, visitsMade: 1, thingsStudied: 3 });
    expect(act(sampleState(), { customers: 4 }).citizens[EMBER]?.tallies.customersToday).toBe(7);
  });

  it('keeps the citizen where they stand when the walk is empty, and fails if nobody knows where that is', () => {
    const stayed = act(sampleState(), { path: [], spotId: 'work-2' });
    expect(stayed.citizens[EMBER]?.position).toEqual({ placeId: 'workshop-row', spotId: 'work-2', x: 9, y: 50 });
    const lost = sampleState();
    lost.citizens[EMBER] = sampleCitizen({ position: null });
    expect(() => act(lost, { path: [] })).toThrow('who acts without walking');
    expect(act(lost, { path: [[3, 4]] }).citizens[EMBER]?.position).toEqual({ placeId: 'workshop-row', spotId: 'work-1', x: 3, y: 4 });
  });

  it('counts the hours in a row a verb is done at one spot (7.7)', () => {
    // The sample citizen has worked at work-1 for two hours, the latest being the sample hour.
    const sameHour = act(sampleState(), {});
    expect(streaksOf(sameHour)).toEqual([['work', 'work-1', 2, SAMPLE_HOUR]]);
    const nextHour = act(sameHour, {}, NEXT_HOUR);
    expect(streaksOf(nextHour)).toEqual([['work', 'work-1', 3, NEXT_HOUR]]);
    // Another action in the same hour starts its own count and leaves the first alone.
    const talked = act(nextHour, { verb: 'talk', placeId: 'square', spotId: 'seat-1' }, NEXT_HOUR);
    expect(streaksOf(talked)).toEqual([
      ['work', 'work-1', 3, NEXT_HOUR],
      ['talk', 'seat-1', 1, NEXT_HOUR],
    ]);
    // The same verb at another spot, another verb at the same spot, or the same at another place is a different thing.
    expect(streaksOf(act(talked, { spotId: 'work-2' }, NEXT_HOUR))).toContainEqual(['work', 'work-2', 1, NEXT_HOUR]);
    expect(streaksOf(act(talked, { verb: 'build' }, NEXT_HOUR))).toContainEqual(['build', 'work-1', 1, NEXT_HOUR]);
    expect(streaksOf(act(talked, { placeId: 'library' }, NEXT_HOUR))).toHaveLength(3);
  });

  it('drops a count once an acting hour has passed without the action', () => {
    const worked = act(sampleState(), {}, NEXT_HOUR);
    // In the hour after, the citizen only talks: the work count stays, in case they work later that hour.
    const talked = act(worked, { verb: 'talk', placeId: 'square', spotId: 'seat-1' }, '2026-12-22T16');
    expect(streaksOf(talked)).toEqual([
      ['work', 'work-1', 3, NEXT_HOUR],
      ['talk', 'seat-1', 1, '2026-12-22T16'],
    ]);
    // One hour later it is gone, and working again starts from one.
    const again = act(talked, {}, '2026-12-22T17');
    expect(streaksOf(again)).toEqual([
      ['talk', 'seat-1', 1, '2026-12-22T16'],
      ['work', 'work-1', 1, '2026-12-22T17'],
    ]);
  });
});

describe('advanceClock (step 5 of a tick)', () => {
  it('lowers needs by the hourly decay and fades emotions by their retention', () => {
    const start = sampleState();
    start.citizens[EMBER] = sampleCitizen({ emotions: { joy: 50, pride: 50, envy: 50, fear: 50, sadness: 50, anger: 50, shame: 50, grief: 50 } });
    const after = advanceClock(start, '2026-12-22T16');
    expect(after.clock.hourId).toBe('2026-12-22T16');
    expect(after.citizens[EMBER]?.needs).toEqual({ energy: 73, income: 54, company: 54, respect: 57, purpose: 66 });
    expect(after.citizens[EMBER]?.emotions.joy).toBeCloseTo(50 * 0.9715319411536059 ** 2, 10);
    expect(after.citizens[EMBER]?.emotions.grief).toBeCloseTo(50 * 0.9971160696435408 ** 2, 10);
    expect(start.citizens[EMBER].needs.energy).toBe(80);
  });

  it('does nothing for the same hour or an earlier one', () => {
    const start = sampleState();
    expect(advanceClock(start, SAMPLE_HOUR)).toBe(start);
    expect(advanceClock(start, '2026-12-22T13')).toBe(start);
  });

  it('stops needs at zero and lets a faint emotion pass', () => {
    const start = sampleState();
    start.citizens[EMBER] = sampleCitizen({ emotions: { joy: 0.051, pride: 0.06, envy: 0, fear: 0, sadness: 0, anger: 0, shame: 0, grief: 0 } });
    const after = advanceClock(start, '2026-12-24T14');
    expect(after.citizens[EMBER]?.needs).toEqual({ energy: 0, income: 0, company: 0, respect: 0, purpose: 0 });
    expect(after.citizens[EMBER]?.emotions.joy).toBe(0);
    const oneHour = advanceClock(start, NEXT_HOUR);
    expect(oneHour.citizens[EMBER]?.emotions.joy).toBe(0);
    expect(oneHour.citizens[EMBER]?.emotions.pride).toBeCloseTo(0.06 * 0.9856632240112396, 12);
  });

  it('leaves the dead and those on the outskirts as they are', () => {
    const start = sampleState();
    start.citizens[EMBER] = sampleCitizen({ status: 'dead' });
    start.citizens[FLINT] = sampleCitizen({ id: FLINT, residence: 'outskirts' });
    const after = advanceClock(start, '2026-12-22T20');
    expect(after.citizens[EMBER]).toBe(start.citizens[EMBER]);
    expect(after.citizens[FLINT]).toBe(start.citizens[FLINT]);
    expect(isInTown(sampleCitizen())).toBe(true);
    expect(isInTown(sampleCitizen({ status: 'ill' }))).toBe(true);
    expect(isInTown(start.citizens[EMBER])).toBe(false);
    expect(isInTown(start.citizens[FLINT])).toBe(false);
  });

  it('can let time pass without hunger, for the long sleep', () => {
    const after = advanceClock(sampleState(), '2026-12-22T20', { needsDecay: false });
    expect(after.citizens[EMBER]?.needs).toEqual(sampleState().citizens[EMBER]?.needs);
    expect(after.citizens[EMBER]?.emotions.joy).toBeLessThan(10);
  });

  it('is applied by the first event of a later hour, and only once', () => {
    const first = apply(sampleState(), 'weather.changed', { weather: 'rain', previous: 'clear' }, NEXT_HOUR);
    expect(first.clock.hourId).toBe(NEXT_HOUR);
    expect(first.citizens[EMBER]?.needs.energy).toBe(76.5);
    const second = apply(first, 'weather.changed', { weather: 'fog', previous: 'rain' }, NEXT_HOUR);
    expect(second.citizens[EMBER]?.needs.energy).toBe(76.5);
  });
});

describe('hashState', () => {
  it('is the same for equal states and different for different ones', () => {
    expect(hashState(sampleState())).toBe(hashState(structuredClone(sampleState())));
    expect(hashState(sampleState())).toMatch(/^[0-9a-f]{32}$/);
    expect(hashState(sampleState({ weather: 'fog' }))).not.toBe(hashState(sampleState()));
  });
});
