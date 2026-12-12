// Scene candidates and the briefs the narrator is told (7.8, 8.4), built directly on a tick.
import type { Citizen, Memory, Storyline, VillageState } from '@modelora/contracts';
import { foundedVillage, sampleHash, sampleSignal, receive, shippedRules } from '@modelora/testkit';
import { describe, expect, it } from 'vitest';

import { buildScenes, sceneFor, sceneScore } from './scenes.ts';
import { compareText, pairKey } from './support.ts';
import { Tick } from './tick.ts';

const rules = shippedRules();
const HOUR = '2026-12-10T13';
const CLERK = 'oakhouse.ember.1';
const PAINTER = 'oakhouse.flint.1';
const HEALER = 'riverhall.ember.1';
const BARD = 'riverhall.flint.1';
const BUILDER = 'stonegate.ember.1';
const CALM = { joy: 0, pride: 0, envy: 0, fear: 0, sadness: 0, anger: 0, shame: 0, grief: 0 };

function village(change: Partial<Record<string, Partial<Citizen>>> = {}, more: Partial<VillageState> = {}): VillageState {
  const state = foundedVillage(8);
  const citizens = Object.fromEntries(Object.entries(state.citizens).map(([id, citizen]) => [id, { ...citizen, emotions: CALM, memories: [], ...change[id] }]));
  return { ...state, citizens, ...more };
}

const tickOf = (state: VillageState): Tick => new Tick(state, rules, HOUR, 'seed');
const memory = (index: number, overrides: Partial<Memory>): Memory => ({ id: sampleHash(index), kind: 'event', what: `memory ${String(index)}`, aboutId: null, hourId: '2026-12-10T12', strength: 50, signalId: null, ...overrides });
const talk = { placeId: 'market', verb: 'talk' as const, atMinute: 10, loudness: 0, signalId: null, firstMeeting: false, causes: [] };

describe('the scene score (7.8)', () => {
  it('counts repeats only for a pair: one citizen alone has no pair to have been narrated', () => {
    const narrated = { [pairKey(CLERK, HEALER)]: 2, [pairKey(CLERK, CLERK)]: 5 };
    const tick = tickOf(village({}, { narratedPairsToday: narrated }));
    expect(sceneScore(tick, { participantIds: [CLERK, HEALER], loudness: 2, firstMeeting: false })).toBe(3 * 2 - 4 * 2);
    expect(sceneScore(tick, { participantIds: [CLERK], loudness: 2, firstMeeting: false })).toBe(6);
    expect(sceneScore(tick, { participantIds: [], loudness: 2, firstMeeting: true })).toBe(6 + 5);
  });

  it('adds the strongest emotion and the highest tension among those present', () => {
    const story: Storyline = { id: sampleHash(1), type: 'newcomer', stage: 'arrival', tension: 50, subjectIds: [HEALER], openedHour: HOUR, stageHour: HOUR, tensionGainHour: HOUR, dueHour: null, anchorId: null };
    const tick = tickOf(village({ [CLERK]: { emotions: { ...CALM, joy: 40 } } }, { storylines: { [story.id]: story } }));
    // 0.05 * 40 + 0.04 * 50; the decay of an hour has taken a little of the joy.
    const score = sceneScore(tick, { participantIds: [CLERK, HEALER], loudness: 0, firstMeeting: false });
    expect(score).toBeGreaterThan(0.04 * 50 + 0.05 * 35);
    expect(score).toBeLessThanOrEqual(0.04 * 50 + 0.05 * 40);
    tick.stageChanges.add(story.id);
    expect(sceneScore(tick, { participantIds: [CLERK, HEALER], loudness: 0, firstMeeting: false })).toBe(score + 8);
  });
});

describe('scene candidates', () => {
  it('keys a scene by its place, verb, members and minute, whatever order the members are named in', () => {
    const tick = tickOf(village());
    const first = sceneFor(tick, { ...talk, participantIds: [CLERK, HEALER] });
    const again = sceneFor(tick, { ...talk, participantIds: [HEALER, CLERK] });
    expect(again.sceneKey).toBe(first.sceneKey);
    expect(tick.scenes).toHaveLength(1);
    expect(sceneFor(tick, { ...talk, participantIds: [CLERK, HEALER], atMinute: 30 }).sceneKey).not.toBe(first.sceneKey);
    expect(sceneFor(tick, { ...talk, participantIds: [CLERK, BARD] }).sceneKey).not.toBe(first.sceneKey);
    expect(sceneFor(tick, { ...talk, participantIds: [CLERK, HEALER], placeId: 'tavern' }).sceneKey).not.toBe(first.sceneKey);
    expect(tick.scenes).toHaveLength(4);
  });

  it('keys a gathering by its place and verb alone, so everyone who joins is in one scene', () => {
    const tick = tickOf(village());
    const first = sceneFor(tick, { ...talk, verb: 'celebrate', participantIds: [CLERK], group: true, causes: ['a'.repeat(16)] });
    const joined = sceneFor(tick, { ...talk, verb: 'celebrate', participantIds: [HEALER], atMinute: 40, group: true, loudness: 3, signalId: sampleHash(7), causes: ['b'.repeat(16), 'a'.repeat(16)] });
    expect(joined.sceneKey).toBe(first.sceneKey);
    expect(joined.participantIds).toEqual([CLERK, HEALER]);
    expect(joined.causes).toEqual(['a'.repeat(16), 'b'.repeat(16)]);
    expect(tick.scenes).toHaveLength(1);
    expect(tick.scenes[0]).toMatchObject({ atMinute: 10, loudness: 3, signalId: sampleHash(7), score: 9 });
    // A pair doing the same thing at the same place is not the gathering.
    expect(sceneFor(tick, { ...talk, verb: 'celebrate', participantIds: [CLERK, HEALER] }).sceneKey).not.toBe(first.sceneKey);
    // What the caller is handed is its own copy.
    joined.participantIds.push(BARD);
    joined.causes.push('c'.repeat(16));
    expect(tick.scenes[0]?.participantIds).toEqual([CLERK, HEALER]);
    expect(tick.scenes[0]?.causes).toHaveLength(2);
  });

  it('gives the first caller a copy too, and keeps the first news a scene was about', () => {
    const tick = tickOf(village());
    const first = sceneFor(tick, { ...talk, participantIds: [CLERK, HEALER], signalId: sampleHash(1), causes: ['a'.repeat(16)] });
    first.participantIds.push(BARD);
    first.causes.push('z'.repeat(16));
    expect(tick.scenes[0]).toMatchObject({ participantIds: [CLERK, HEALER], causes: ['a'.repeat(16)] });
    sceneFor(tick, { ...talk, participantIds: [CLERK, HEALER], signalId: sampleHash(2) });
    expect(tick.scenes[0]?.signalId).toBe(sampleHash(1));
  });
});

describe('the brief of a scene (8.4)', () => {
  it('lets the most moved speak first, at most four, and names each one by the rules', () => {
    const state = village({
      [CLERK]: { emotions: { ...CALM, joy: 20 } },
      [HEALER]: { emotions: { ...CALM, anger: 80 }, relationships: { [BARD]: { affinity: 60, trust: 50, label: 'friend', met: true } } },
      [BARD]: { emotions: { ...CALM, fear: 50 } },
      [PAINTER]: { emotions: { ...CALM, pride: 35 } },
    });
    const tick = tickOf(state);
    sceneFor(tick, { ...talk, verb: 'celebrate', participantIds: [CLERK, PAINTER, HEALER, BARD, BUILDER], group: true });
    const [scene] = buildScenes(tick);
    expect(scene?.brief.speakers.map((speaker) => speaker.id)).toEqual([HEALER, BARD, PAINTER, CLERK]);
    expect(scene?.participantIds).toEqual([CLERK, PAINTER, HEALER, BARD, BUILDER]);
    const [healer, bard, painter, clerk] = scene?.brief.speakers ?? [];
    expect(healer).toMatchObject({ name: 'Ember 1', house: 'Riverhall', job: 'healer', emotion: 'anger', relationship: 'friend', memory: null });
    expect(healer?.emotionStrength).toBeGreaterThan(70);
    // Everyone else is described by how they regard the first speaker: one of the same house is kin, and a pair never met are strangers.
    expect(bard).toMatchObject({ emotion: 'fear', relationship: 'kin' });
    expect(painter).toMatchObject({ house: 'Oakhouse', job: 'painter', emotion: 'pride', relationship: 'stranger' });
    // Below the threshold no emotion is named, and its strength is 0.
    expect(clerk).toMatchObject({ emotion: null, emotionStrength: 0 });
    expect(scene?.brief.place).toBe('the market');
  });

  it('breaks a tie between equally moved speakers by id, and describes one alone without a relationship', () => {
    const tick = tickOf(village());
    sceneFor(tick, { ...talk, participantIds: [HEALER, CLERK] });
    sceneFor(tick, { ...talk, verb: 'trade', participantIds: [BARD], atMinute: 20 });
    const scenes = buildScenes(tick);
    const pair = scenes.find((scene) => scene.brief.verb === 'talk');
    const alone = scenes.find((scene) => scene.brief.verb === 'trade');
    expect(pair?.brief.speakers.map((speaker) => speaker.id)).toEqual([CLERK, HEALER]);
    expect(alone?.brief.speakers).toMatchObject([{ id: BARD, relationship: null }]);
    // With no news behind it, the cause is the caption of the verb.
    expect(pair?.brief.cause).toBe('Ember 1 talks with Ember 1 at the market.');
    expect(alone?.brief.cause).toBe('Flint 1 trades at the market.');
  });

  it('picks for each speaker the memory of the news at hand, then one of the other speaker, then the strongest', () => {
    const news = sampleHash(0x51);
    const memories = [
      memory(1, { strength: 90 }),
      memory(2, { aboutId: HEALER, strength: 20 }),
      memory(3, { signalId: news, strength: 10 }),
      memory(4, { signalId: sampleHash(0x52), strength: 95 }),
    ];
    const about = (kept: Memory[], signalId: string | null): string | null | undefined => {
      const tick = tickOf(village({ [CLERK]: { memories: kept } }));
      sceneFor(tick, { ...talk, participantIds: [CLERK, HEALER], signalId });
      return buildScenes(tick)[0]?.brief.speakers.find((speaker) => speaker.id === CLERK)?.memory;
    };
    expect(about(memories, news)).toBe('memory 3');
    // Not about this news: the memory of the one spoken with.
    expect(about(memories, sampleHash(0x99))).toBe('memory 2');
    expect(about(memories, null)).toBe('memory 2');
    // Nobody in particular: the strongest, and among equals the first by id.
    expect(about([memories[0]!, memories[3]!], null)).toBe('memory 4');
    expect(about([memory(9, { strength: 50 }), memory(8, { strength: 50 })], null)).toBe('memory 8');
    // A memory of somebody else does not count as one of the other speaker.
    expect(about([memory(5, { aboutId: BARD, strength: 10 }), memory(6, { strength: 30 })], null)).toBe('memory 6');
    expect(about([], news)).toBeNull();
  });

  it('writes the cause from the news the scene is about, by the rules', () => {
    const signal = sampleSignal({ id: sampleHash(0x61), kind: 'praise', subjectId: HEALER, houseId: 'riverhall', summary: 'the healer mended a broken arm in a day.' });
    const arrived = receive(village(), [signal], HOUR);
    const tick = tickOf(arrived.state);
    sceneFor(tick, { ...talk, participantIds: [CLERK, BARD], signalId: signal.id });
    expect(buildScenes(tick)[0]?.brief.cause).toBe('The town is full of praise for Ember 1. Word is that the healer mended a broken arm in a day.');
    // News the village no longer holds leaves the caption.
    const other = tickOf(village());
    sceneFor(other, { ...talk, participantIds: [CLERK, BARD], signalId: signal.id });
    expect(buildScenes(other)[0]?.brief.cause).toBe('Ember 1 talks with Flint 1 at the market.');
  });

  it('orders the candidates by score, then by key', () => {
    const tick = tickOf(village());
    const quiet = sceneFor(tick, { ...talk, participantIds: [CLERK, HEALER] });
    const loud = sceneFor(tick, { ...talk, participantIds: [BARD, PAINTER], loudness: 4, causes: ['d'.repeat(16)] });
    const level = sceneFor(tick, { ...talk, participantIds: [BUILDER, CLERK], atMinute: 30 });
    const built = buildScenes(tick);
    expect(built.map((scene) => scene.brief.sceneKey)).toEqual([loud.sceneKey, ...[quiet.sceneKey, level.sceneKey].sort(compareText)]);
    expect(built[0]).toMatchObject({ score: 12, loudness: 4, placeId: 'market', atMinute: 10, participantIds: [PAINTER, BARD], causes: ['d'.repeat(16)] });
  });
});
