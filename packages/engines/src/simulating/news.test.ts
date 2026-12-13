// How news reaches citizens, and what they remember (7.3, 7.5, S4.10).
import { dayNumber, previousHour } from '@modelora/contracts';
import type { Citizen, Memory, NewsItem, PayloadOf, VillageState } from '@modelora/contracts';
import { foundedVillage, rulesWith, sampleHash, sampleMemory, shippedRules } from '@modelora/testkit';
import { describe, expect, it } from 'vitest';

import { runCalendar } from './calendar.ts';
import { feel, gossipToShare, makeRoomForMemory, remember, slots, subjectName, tell } from './news.ts';
import { compareText } from './support.ts';
import { Tick } from './tick.ts';

const rules = shippedRules();
const DAY_EVENT = sampleHash(0xda);
const HOUR = '2026-12-11T10';
const HERO = 'stonegate.ember.1';
const FRIEND = 'windmere.flint.1';
const OTHER = 'riverhall.ember.1';

function item(overrides: Partial<NewsItem> = {}): NewsItem {
  return { signalId: sampleHash(0x7a), eventId: sampleHash(0x7b), kind: 'praise', subjectId: FRIEND, houseId: 'windmere', valence: 0.8, loudness: 5, heard: 5, summary: 'Flint 1 built a fine roof.', applyAt: previousHour(HOUR), ...overrides };
}

function withCitizen(state: VillageState, id: string, change: Partial<Citizen>): VillageState {
  return { ...state, citizens: { ...state.citizens, [id]: { ...state.citizens[id]!, ...change } } };
}

function tickWith(change: (state: VillageState) => VillageState = (state) => state, news: NewsItem[] = [item()], using = rules): Tick {
  const village = foundedVillage(8);
  const last = previousHour(HOUR);
  const state = change({
    ...village,
    clock: { ...village.clock, hourId: last, day: dayNumber(village.clock.foundingHour, last), dayEventId: DAY_EVENT },
    news: Object.fromEntries(news.map((entry) => [entry.signalId, entry])),
  });
  const tick = new Tick(state, using, HOUR, 'seed');
  runCalendar(tick);
  return tick;
}

const payloads = <T extends 'memory.formed' | 'memory.merged' | 'gossip.spread'>(tick: Tick, type: T): PayloadOf<T>[] =>
  tick.events.filter((event) => event.type === type).map((event) => event.payload as PayloadOf<T>);
const friendly = (affinity: number) => ({ relationships: { [FRIEND]: { affinity, trust: 50, label: 'friend' as const, met: true } } });

describe('remember (7.3)', () => {
  it('forms a memory with the emotions of the appraisal, and applies them', () => {
    const tick = tickWith((state) => withCitizen(state, HERO, friendly(50)));
    expect(remember(tick, HERO, item(), 'witnessed', null, [sampleHash(0xc1)])).toBe(true);
    // Same job (both builders), liked at a = 0.5: joy = 0.4 * 40 * 0.5 = 8; fear = 0.3 * 40 * (100 - income) / 100.
    const income = tickWith().citizen(HERO).needs.income;
    const [formed] = payloads(tick, 'memory.formed');
    expect(formed).toEqual({
      citizenId: HERO,
      hearing: 'witnessed',
      memory: {
        id: formed?.memory.id,
        kind: 'news',
        what: 'Saw for themselves: Flint 1 built a fine roof.',
        aboutId: FRIEND,
        hourId: HOUR,
        strength: Math.round((8 + 0.12 * (100 - income)) * 100) / 100,
        signalId: sampleHash(0x7a),
      },
      effects: { needs: [], emotions: [{ citizenId: HERO, emotion: 'joy', delta: 8 }, { citizenId: HERO, emotion: 'fear', delta: Math.round(0.12 * (100 - income) * 100) / 100 }], relations: [] },
    });
    expect(tick.citizen(HERO).emotions.joy).toBe(8);
    expect(tick.citizen(HERO).memories).toHaveLength(1);
    expect(tick.events.at(-1)?.causes).toEqual([sampleHash(0xc1)]);
  });

  it('forms no memory when the observer is indifferent (total change below 3)', () => {
    const tick = tickWith();
    const from = tick.events.length;
    // The hero has never met the other and they share no trade: nothing is felt.
    expect(remember(tick, HERO, item({ subjectId: OTHER, houseId: 'riverhall' }), 'witnessed', null, [sampleHash(0xc1)])).toBe(false);
    expect(tick.events).toHaveLength(from);
    expect(tick.citizen(HERO).memories).toEqual([]);
  });

  it('says who told them when it came second-hand, and is fainter', () => {
    const tick = tickWith((state) => withCitizen(state, HERO, { ...friendly(50), job: 'bard' }));
    remember(tick, HERO, item(), 'heard', OTHER, [sampleHash(0xc1)], { minute: 25 });
    const [formed] = payloads(tick, 'memory.formed');
    expect(formed?.memory.what).toBe('Heard from Ember 1: Flint 1 built a fine roof.');
    expect(formed?.hearing).toBe('heard');
    expect(formed?.effects.emotions).toEqual([{ citizenId: HERO, emotion: 'joy', delta: 5.6 }]);
    expect(tick.events.at(-1)?.at).toBe(`${HOUR}:25Z`);
  });

  it('records that the observer has now heard of a subject they did not know', () => {
    const tick = tickWith();
    // Bad news about a housemate is felt even without a relationship (a = 0.4), so a memory forms.
    const bad = item({ subjectId: 'stonegate.flint.1', houseId: 'stonegate', kind: 'criticism', valence: -0.8 });
    const stranger = withCitizen(tick.state, HERO, { relationships: {} });
    tick.state = stranger;
    remember(tick, HERO, bad, 'witnessed', null, [sampleHash(0xc1)]);
    expect(payloads(tick, 'memory.formed')[0]?.effects.relations).toEqual([{ fromId: HERO, toId: 'stonegate.flint.1', affinity: 0, trust: 0 }]);
    expect(tick.citizen(HERO).relationships['stonegate.flint.1']).toEqual({ affinity: 0, trust: 0, label: 'stranger', met: false });
    // Someone already known gets no such entry, and news about oneself none either.
    const known = tickWith((state) => withCitizen(state, HERO, friendly(50)));
    remember(known, HERO, item(), 'witnessed', null, [sampleHash(0xc1)]);
    expect(payloads(known, 'memory.formed')[0]?.effects.relations).toEqual([]);
    const self = tickWith();
    remember(self, HERO, item({ subjectId: HERO, houseId: 'stonegate' }), 'lived', null, [sampleHash(0xc1)]);
    expect(payloads(self, 'memory.formed')[0]).toMatchObject({ hearing: 'lived', memory: { what: 'It happened to them: Flint 1 built a fine roof.', aboutId: HERO }, effects: { relations: [] } });
  });

  it('adds an extra feeling on top of the appraisal, even when the appraisal alone is indifference', () => {
    const tick = tickWith();
    const extra = { emotions: [{ emotion: 'anger' as const, delta: 8 }], relations: [{ fromId: HERO, toId: OTHER, affinity: -6, trust: 0 }] };
    expect(remember(tick, HERO, item({ subjectId: OTHER, houseId: 'riverhall' }), 'heard', OTHER, [sampleHash(0xc1)], { extra })).toBe(true);
    const [formed] = payloads(tick, 'memory.formed');
    expect(formed?.effects).toEqual({ needs: [], emotions: [{ citizenId: HERO, emotion: 'anger', delta: 8 }], relations: [{ fromId: HERO, toId: OTHER, affinity: -6, trust: 0 }] });
    expect(formed?.memory.strength).toBe(8);
    expect(tick.citizen(HERO).relationships[OTHER]).toMatchObject({ affinity: -6, met: false });
  });

  it('remembers news about nobody in particular without a subject', () => {
    const tick = tickWith();
    const extra = { emotions: [{ emotion: 'fear' as const, delta: 5 }], relations: [] };
    remember(tick, HERO, item({ subjectId: 'unknown', houseId: null, kind: 'rumor' }), 'witnessed', null, [sampleHash(0xc1)], { extra });
    expect(payloads(tick, 'memory.formed')[0]?.memory.aboutId).toBeNull();
  });

  it('keeps a memory within 200 characters and its strength within 100', () => {
    const tick = tickWith((state) => withCitizen(state, HERO, friendly(100)));
    const long = item({ kind: 'death', valence: -1, loudness: 10, summary: 'x'.repeat(140) });
    const wordy = rulesWith((changed) => (changed.templates.memories.witnessed = `${'They stood there and watched it all. '.repeat(4)}{summary}`));
    const other = new Tick(tick.state, wordy, HOUR, 'seed');
    remember(other, HERO, long, 'witnessed', null, [sampleHash(0xc1)]);
    const formed = other.events.at(-1)?.payload as PayloadOf<'memory.formed'>;
    expect(formed.memory.what).toHaveLength(200);
    expect(formed.memory.what.endsWith('…')).toBe(true);
    // Grief 100 + sadness 30 would be 130.
    expect(formed.memory.strength).toBe(100);
  });
});

/** Who a memory in the cap's sample is about: a friend for the first three, the other for two. */
function firstAbout(index: number): string | null {
  if (index < 3) return FRIEND;
  if (index < 5) return OTHER;
  return null;
}

/** The other way round, two each: memories whose subjects tie. */
function tiedAbout(index: number): string | null {
  if (index < 2) return OTHER;
  if (index < 4) return FRIEND;
  return null;
}

describe('the cap of 40 memories (S4.10)', () => {
  const memories = (count: number): Memory[] =>
    Array.from({ length: count }, (_unused, index) =>
      sampleMemory({ id: sampleHash(0x100 + index), strength: 10 + index, hourId: index % 2 === 0 ? '2026-12-10T12' : '2026-12-10T13', aboutId: firstAbout(index) }),
    );

  it('does nothing while there is room', () => {
    const tick = tickWith((state) => withCitizen(state, HERO, { memories: memories(39) }));
    const from = tick.events.length;
    makeRoomForMemory(tick, HERO, DAY_EVENT);
    expect(tick.events).toHaveLength(from);
  });

  it('merges the five weakest into one summary when the citizen holds 40', () => {
    const tick = tickWith((state) => withCitizen(state, HERO, { memories: memories(40) }));
    makeRoomForMemory(tick, HERO, DAY_EVENT);
    const [merged] = payloads(tick, 'memory.merged');
    expect(merged?.removedIds).toEqual([0, 1, 2, 3, 4].map((index) => sampleHash(0x100 + index)));
    expect(merged?.summary).toEqual({
      id: merged?.summary.id,
      kind: 'summary',
      // Three of the five are about the friend.
      what: 'A blur of 5 older memories, mostly about Flint 1.',
      aboutId: FRIEND,
      hourId: '2026-12-10T13',
      strength: 14,
      signalId: null,
    });
    expect(tick.citizen(HERO).memories).toHaveLength(36);
    expect(tick.citizen(HERO).memories.at(-1)).toEqual(merged?.summary);
    expect(tick.events.at(-1)?.causes).toEqual([DAY_EVENT]);
  });

  it('takes the oldest first among equally weak memories, and names the village when they are about nobody', () => {
    const equal = memories(40).map((memory, index) => ({ ...memory, strength: 20, aboutId: null, hourId: index < 20 ? '2026-12-10T13' : '2026-12-10T12' }));
    const tick = tickWith((state) => withCitizen(state, HERO, { memories: equal }));
    makeRoomForMemory(tick, HERO, DAY_EVENT);
    const [merged] = payloads(tick, 'memory.merged');
    expect(merged?.removedIds).toEqual([20, 21, 22, 23, 24].map((index) => sampleHash(0x100 + index)));
    expect(merged?.summary).toMatchObject({ what: 'A blur of 5 older memories, mostly about the village.', aboutId: null, hourId: '2026-12-10T12', strength: 20 });
  });

  it('merges as many as the rules say, and prefers the lower id when subjects tie', () => {
    const three = rulesWith((changed) => (changed.behavior.memory.mergeCount = 4));
    const tied = memories(40).map((memory, index) => ({ ...memory, aboutId: tiedAbout(index) }));
    const tick = tickWith((state) => withCitizen(state, HERO, { memories: tied }), [item()], three);
    makeRoomForMemory(tick, HERO, DAY_EVENT);
    expect(payloads(tick, 'memory.merged')[0]).toMatchObject({ removedIds: [0, 1, 2, 3].map((index) => sampleHash(0x100 + index)), summary: { aboutId: OTHER } });
    expect(tick.citizen(HERO).memories).toHaveLength(37);
  });

  it('makes room before every new memory, so a citizen never holds more than 40', () => {
    const tick = tickWith((state) => withCitizen(state, HERO, { ...friendly(50), memories: memories(40) }));
    remember(tick, HERO, item(), 'witnessed', null, [sampleHash(0xc1)]);
    expect(tick.events.slice(-2).map((event) => event.type)).toEqual(['memory.merged', 'memory.formed']);
    expect(tick.citizen(HERO).memories).toHaveLength(37);
    const direct = tickWith((state) => withCitizen(state, HERO, { memories: memories(40) }));
    feel(direct, HERO, { key: 'k', kind: 'event', what: 'Something.', aboutId: null, signalId: null, strength: 5 }, { emotions: [], relations: [] }, [DAY_EVENT]);
    expect(direct.citizen(HERO).memories).toHaveLength(37);
  });
});

describe('feel', () => {
  it('records what happened to a citizen directly, with its feelings', () => {
    const tick = tickWith();
    feel(tick, HERO, { key: 'met:x', kind: 'encounter', what: 'Spent time with someone.', aboutId: OTHER, signalId: null, strength: 20.555 }, { emotions: [{ emotion: 'pride', delta: 30 }, { emotion: 'joy', delta: 0.001 }], relations: [] }, [sampleHash(0xc2)], 40);
    const [formed] = payloads(tick, 'memory.formed');
    expect(formed).toMatchObject({
      citizenId: HERO,
      hearing: 'lived',
      memory: { kind: 'encounter', what: 'Spent time with someone.', aboutId: OTHER, signalId: null, hourId: HOUR, strength: 20.56 },
      effects: { needs: [], emotions: [{ citizenId: HERO, emotion: 'pride', delta: 30 }], relations: [] },
    });
    expect(tick.events.at(-1)).toMatchObject({ at: `${HOUR}:40Z`, causes: [sampleHash(0xc2)] });
    expect(() => feel(tick, HERO, { key: 'k', kind: 'event', what: 'x', aboutId: null, signalId: null, strength: 1 }, { emotions: [], relations: [] }, [])).toThrow('a cause for a memory');
    // A different key gives a different memory; the same key the same id.
    feel(tick, HERO, { key: 'met:y', kind: 'encounter', what: 'y', aboutId: null, signalId: null, strength: 150 }, { emotions: [], relations: [] }, [DAY_EVENT]);
    const ids = payloads(tick, 'memory.formed').map((memory) => memory.memory.id);
    expect(new Set(ids).size).toBe(2);
    expect(payloads(tick, 'memory.formed')[1]?.memory.strength).toBe(100);
  });
});

describe('tell (7.5)', () => {
  it('records who learned of a piece of news, and lets each appraise it', () => {
    const tick = tickWith((state) => withCitizen(state, HERO, friendly(50)));
    const told = tell(tick, sampleHash(0x7a), [OTHER, HERO, HERO], { id: null, placeId: 'square' });
    expect(told).toEqual([OTHER, HERO].sort(compareText));
    expect(payloads(tick, 'gossip.spread')).toEqual([{ signalId: sampleHash(0x7a), fromId: null, toIds: [OTHER, HERO].sort(compareText), placeId: 'square' }]);
    const spread = tick.events.find((event) => event.type === 'gossip.spread');
    // The spread cites the arrival of the signal; each memory cites the spread.
    expect(spread?.causes).toEqual([sampleHash(0x7b)]);
    expect(tick.citizen(HERO).knowledge).toEqual([sampleHash(0x7a)]);
    expect(tick.citizen(OTHER).knowledge).toEqual([sampleHash(0x7a)]);
    // Only the hero cares; the other is indifferent but now knows.
    expect(payloads(tick, 'memory.formed').map((memory) => [memory.citizenId, memory.hearing])).toEqual([[HERO, 'witnessed']]);
    expect(tick.events.at(-1)?.causes).toEqual([spread?.id, sampleHash(0x7b)]);
  });

  it('tells nobody twice', () => {
    const tick = tickWith((state) => withCitizen(state, HERO, { knowledge: [sampleHash(0x7a)] }));
    const from = tick.events.length;
    expect(tell(tick, sampleHash(0x7a), [HERO], { id: null, placeId: 'square' })).toEqual([]);
    expect(tick.events).toHaveLength(from);
    expect(tell(tick, sampleHash(0x7a), [HERO, OTHER], { id: FRIEND, placeId: 'square' })).toEqual([OTHER]);
    expect(() => tell(tick, sampleHash(0x99), [HERO], { id: null, placeId: 'square' })).toThrow('missing news item');
  });

  it('counts as heard when someone told it, lived when it is about the listener, witnessed otherwise', () => {
    const hearings = (fromId: string | null, listenerId: string): string[] => {
      const tick = tickWith((state) => withCitizen(withCitizen(state, HERO, friendly(80)), FRIEND, { relationships: {} }));
      tell(tick, sampleHash(0x7a), [listenerId], { id: fromId, placeId: 'square' }, { minute: 12 });
      expect(tick.events.at(-1)?.at).toBe(`${HOUR}:12Z`);
      return payloads(tick, 'memory.formed').map((memory) => memory.hearing);
    };
    expect(hearings(null, HERO)).toEqual(['witnessed']);
    expect(hearings(OTHER, HERO)).toEqual(['heard']);
    expect(hearings(null, FRIEND)).toEqual(['lived']);
    expect(hearings(OTHER, FRIEND)).toEqual(['heard']);
  });

  it('passes an extra feeling to the listeners it is meant for', () => {
    const tick = tickWith();
    tell(tick, sampleHash(0x7a), [HERO, OTHER], { id: null, placeId: 'square' }, { extraFor: (id) => (id === OTHER ? { emotions: [{ emotion: 'anger', delta: 9 }], relations: [] } : undefined) });
    const angry = payloads(tick, 'memory.formed').filter((memory) => memory.effects.emotions.some((entry) => entry.emotion === 'anger'));
    expect(angry.map((memory) => memory.citizenId)).toEqual([OTHER]);
  });
});

describe('what a speaker passes on (7.5)', () => {
  const news = [
    item({ signalId: 'quiet', loudness: 2, applyAt: '2026-12-11T08' }),
    item({ signalId: 'loud', loudness: 8, applyAt: '2026-12-11T06' }),
    item({ signalId: 'newer', loudness: 5, applyAt: '2026-12-11T09' }),
    item({ signalId: 'older', loudness: 5, applyAt: '2026-12-11T05' }),
    item({ signalId: 'slur', loudness: 1, kind: 'criticism', valence: -0.5, subjectId: OTHER, houseId: 'riverhall', applyAt: '2026-12-11T04' }),
  ];
  const all = news.map((entry) => entry.signalId).sort(compareText);
  const shared = (tick: Tick): string[] => gossipToShare(tick, HERO, FRIEND).map((entry) => entry.signalId);

  it('tells up to two things the listener has not heard: the loudest, then the newest', () => {
    expect(shared(tickWith((state) => withCitizen(state, HERO, { knowledge: all }), news))).toEqual(['loud', 'newer']);
    expect(shared(tickWith((state) => withCitizen(withCitizen(state, HERO, { knowledge: all }), FRIEND, { knowledge: ['loud'] }), news))).toEqual(['newer', 'older']);
    // The speaker can only tell what they know.
    expect(shared(tickWith((state) => withCitizen(state, HERO, { knowledge: ['quiet'] }), news))).toEqual(['quiet']);
    expect(shared(tickWith((state) => withCitizen(state, HERO, { knowledge: [] }), news))).toEqual([]);
    expect(shared(tickWith((state) => withCitizen(withCitizen(state, HERO, { knowledge: all }), FRIEND, { knowledge: all }), news))).toEqual([]);
  });

  it('takes the number of items from the rules, and the lower id among equals', () => {
    const three = rulesWith((changed) => (changed.behavior.gossip.itemsPerTalk = 3));
    expect(shared(tickWith((state) => withCitizen(state, HERO, { knowledge: all }), news, three))).toEqual(['loud', 'newer', 'older']);
    const twins = [item({ signalId: 'b' }), item({ signalId: 'a' })];
    expect(shared(tickWith((state) => withCitizen(state, HERO, { knowledge: ['a', 'b'] }), twins))).toEqual(['a', 'b']);
  });

  it('puts bad news about someone the speaker resents first, when they are angry or envious enough', () => {
    const resentful = (change: Partial<Citizen>) =>
      shared(tickWith((state) => withCitizen(state, HERO, { knowledge: all, relationships: { [OTHER]: { affinity: -20, trust: 10, label: 'rival', met: true } }, ...change }), news));
    const feelings = { joy: 0, pride: 0, envy: 0, fear: 0, sadness: 0, anger: 0, shame: 0, grief: 0 };
    // One hour passes before the talk, so 31 has faded to just over the level of 30, and 30 to just under it.
    expect(resentful({ emotions: { ...feelings, anger: 31 } })).toEqual(['slur', 'loud']);
    expect(resentful({ emotions: { ...feelings, envy: 31 } })).toEqual(['slur', 'loud']);
    // Not angry enough, or not about someone they dislike: the usual order.
    expect(resentful({ emotions: { ...feelings, anger: 30 } })).toEqual(['loud', 'newer']);
    expect(resentful({ emotions: { ...feelings, envy: 30 } })).toEqual(['loud', 'newer']);
    expect(resentful({ emotions: { ...feelings, sadness: 90 } })).toEqual(['loud', 'newer']);
    expect(resentful({ emotions: { ...feelings, anger: 90 }, relationships: { [OTHER]: { affinity: 0, trust: 10, label: 'acquaintance', met: true } } })).toEqual(['loud', 'newer']);
    expect(resentful({ emotions: { ...feelings, anger: 90 }, relationships: {} })).toEqual(['loud', 'newer']);
  });

  it('does not push good news about someone resented, nor bad news about the speaker', () => {
    const feelings = { joy: 0, pride: 0, envy: 0, fear: 0, sadness: 0, anger: 90, shame: 0, grief: 0 };
    const good = [...news.slice(0, 4), item({ signalId: 'slur', loudness: 1, subjectId: OTHER, houseId: 'riverhall' })];
    const angry = { knowledge: all, emotions: feelings, relationships: { [OTHER]: { affinity: -20, trust: 10, label: 'rival' as const, met: true } } };
    expect(shared(tickWith((state) => withCitizen(state, HERO, angry), good))).toEqual(['loud', 'newer']);
    const own = [...news.slice(0, 4), item({ signalId: 'slur', loudness: 1, kind: 'criticism', valence: -0.5, subjectId: HERO, houseId: 'stonegate' })];
    const selfLoathing = { ...angry, relationships: { [HERO]: { affinity: -20, trust: 10, label: 'rival' as const, met: true } } };
    expect(shared(tickWith((state) => withCitizen(state, HERO, selfLoathing), own))).toEqual(['loud', 'newer']);
  });
});

describe('names and template slots', () => {
  it('names the subject of a piece of news', () => {
    const tick = tickWith((state) => ({
      ...state,
      candidates: { 'riverhall.wren.1': { portrait: { id: 'riverhall.wren.1', houseId: 'riverhall', houseName: 'Riverhall', lineId: 'riverhall.wren', generation: '1', displayName: 'Wren 1', parentId: null, capabilities: [], contextLength: 1, priceLevel: 1, createdAt: 1 }, portraitHour: previousHour(HOUR), attention: [] } },
      rumors: { r: { id: 'r', signalId: 's', stranger: { id: 'stranger.moth', name: 'Moth', houseId: null }, summary: 'x', startedHour: HOUR, fadesAt: '2026-12-25T10' } },
    }));
    expect(subjectName(tick, HERO)).toBe('Ember 1');
    expect(subjectName(tick, 'stonegate')).toBe('Stonegate');
    expect(subjectName(tick, 'riverhall.wren.1')).toBe('Wren 1');
    expect(subjectName(tick, 'stranger.moth')).toBe('Moth');
    expect(subjectName(tick, 'unknown')).toBe('someone');
  });

  it('fills every slot, with a neutral word where the caller has nothing to say', () => {
    expect(slots({ actor: 'Ember', count: '3' })).toEqual({ actor: 'Ember', partner: 'someone', place: 'the village', subject: 'someone', house: 'a house', summary: 'something happened', day: '1', count: '3', name: 'someone' });
  });
});
