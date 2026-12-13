// S5.2 (live an hour, one transaction per tick), S5.3 (lead, catch-up and the long sleep: one test
// per row of the table in 7.9), S5.5 (founding once), S5.7 (replay) and the Town side of S5.10.
import { townTime } from '@modelora/contracts';
import type { HourId, Signal, StoredEvent } from '@modelora/contracts';
import { TownSystem, overriding, receivedEvent, rulesWith, samplePortrait, sampleSignal, sampleState, sampleStoryline, shippedRules } from '@modelora/testkit';
import { InvariantError } from '@modelora/utilities';
import { describe, expect, it } from 'vitest';

import { hoursToLive, scenesToNarrate, tensestStoryline, townManager } from './index.ts';

const SETTINGS = { leadHours: 2, maxCatchUpHoursPerRun: 6, longSleepAfterHours: 48 };
const rules = shippedRules();

const scenesIn = (events: readonly StoredEvent[]): Extract<StoredEvent, { type: 'scene.narrated' }>[] => events.flatMap((event) => (event.type === 'scene.narrated' ? [event] : []));
const typesOf = (events: readonly StoredEvent[]): string[] => events.map((event) => event.type);
/** The event the News manager stores for a signal that takes effect in an hour. */
const heardAt = (signal: Signal, hourId: HourId): ReturnType<typeof receivedEvent> => ({ ...receivedEvent(signal, hourId), hourId, at: townTime(hourId, 0) });
const hourEvents = (system: TownSystem, hourId: HourId): Promise<StoredEvent[]> => system.eventLog.readByHourRange(hourId, hourId);

async function founded(options: ConstructorParameters<typeof TownSystem>[0] = {}): Promise<TownSystem> {
  const system = new TownSystem(options);
  await system.found();
  return system;
}

describe('the hours a run lives (S5.3, 7.9)', () => {
  it('row 1, normal: every missing hour up to two hours ahead of now', () => {
    expect(hoursToLive({ firstMissing: '2026-12-10T14', now: '2026-12-10T12', hasLived: true }, SETTINGS)).toEqual({ hours: ['2026-12-10T14'], resumeAt: null, behind: false });
    expect(hoursToLive({ firstMissing: '2026-12-10T12', now: '2026-12-10T12', hasLived: false }, SETTINGS)).toEqual({ hours: ['2026-12-10T12', '2026-12-10T13', '2026-12-10T14'], resumeAt: null, behind: false });
    expect(hoursToLive({ firstMissing: '2026-12-10T23', now: '2026-12-10T22', hasLived: true }, SETTINGS).hours).toEqual(['2026-12-10T23', '2026-12-11T00']);
    // Nothing is missing: the lead is already there.
    expect(hoursToLive({ firstMissing: '2026-12-10T15', now: '2026-12-10T12', hasLived: true }, SETTINGS)).toEqual({ hours: [], resumeAt: null, behind: false });
    expect(hoursToLive({ firstMissing: '2026-12-10T19', now: '2026-12-10T12', hasLived: true }, SETTINGS).hours).toEqual([]);
    expect(hoursToLive({ firstMissing: '2026-12-10T12', now: '2026-12-10T12', hasLived: false }, { ...SETTINGS, leadHours: 0 }).hours).toEqual(['2026-12-10T12']);
  });

  it('row 2, behind by up to 48 hours: at most six hours a run, oldest first', () => {
    const plan = hoursToLive({ firstMissing: '2026-12-10T02', now: '2026-12-10T12', hasLived: true }, SETTINGS);
    expect(plan).toEqual({ hours: ['2026-12-10T02', '2026-12-10T03', '2026-12-10T04', '2026-12-10T05', '2026-12-10T06', '2026-12-10T07'], resumeAt: null, behind: true });
    // Exactly six missing: all of them, and the village is no longer behind.
    expect(hoursToLive({ firstMissing: '2026-12-10T09', now: '2026-12-10T12', hasLived: true }, SETTINGS)).toMatchObject({ hours: { length: 6 }, behind: false });
    expect(hoursToLive({ firstMissing: '2026-12-10T08', now: '2026-12-10T12', hasLived: true }, SETTINGS)).toMatchObject({ hours: { length: 6 }, behind: true });
    // Exactly 48 hours behind is still caught up hour by hour.
    expect(hoursToLive({ firstMissing: '2026-12-08T12', now: '2026-12-10T12', hasLived: true }, SETTINGS)).toMatchObject({ hours: { 0: '2026-12-08T12', length: 6 }, resumeAt: null, behind: true });
    expect(hoursToLive({ firstMissing: '2026-12-10T02', now: '2026-12-10T12', hasLived: true }, { ...SETTINGS, maxCatchUpHoursPerRun: 2 }).hours).toEqual(['2026-12-10T02', '2026-12-10T03']);
  });

  it('row 3, behind by more than 48 hours: the long sleep, resuming at the current hour', () => {
    expect(hoursToLive({ firstMissing: '2026-12-08T11', now: '2026-12-10T12', hasLived: true }, SETTINGS)).toEqual({ hours: ['2026-12-10T12', '2026-12-10T13', '2026-12-10T14'], resumeAt: '2026-12-10T12', behind: false });
    expect(hoursToLive({ firstMissing: '2026-11-01T00', now: '2026-12-10T12', hasLived: true }, { ...SETTINGS, longSleepAfterHours: 24 }).resumeAt).toBe('2026-12-10T12');
    expect(hoursToLive({ firstMissing: '2026-12-09T11', now: '2026-12-10T12', hasLived: true }, { ...SETTINGS, longSleepAfterHours: 24 }).resumeAt).toBe('2026-12-10T12');
    expect(hoursToLive({ firstMissing: '2026-12-09T12', now: '2026-12-10T12', hasLived: true }, { ...SETTINGS, longSleepAfterHours: 24 }).resumeAt).toBeNull();
    // A village that has never lived has nothing to sleep through: it starts at its founding hour.
    expect(hoursToLive({ firstMissing: '2026-12-01T00', now: '2026-12-10T12', hasLived: false }, SETTINGS)).toMatchObject({ hours: { 0: '2026-12-01T00', length: 6 }, resumeAt: null, behind: true });
  });
});

describe('live an hour (S5.2)', () => {
  it('does nothing before the founding', async () => {
    const system = new TownSystem();
    expect(await system.town.liveMissingHours(system.context())).toEqual({ hours: [], eventsWritten: 0, timeSkipped: false, behind: false, stateHash: null, degradations: [] });
    expect(await system.eventLog.latestCompletedTick()).toBeNull();
  });

  it('row 1: lives every missing hour up to now + 2, then one hour each run', async () => {
    const system = await founded();
    const first = await system.town.liveMissingHours(system.context());
    expect(first.hours).toEqual(['2026-12-10T12', '2026-12-10T13', '2026-12-10T14']);
    expect(first).toMatchObject({ timeSkipped: false, behind: false, degradations: [] });
    const stored = await system.eventLog.readByHourRange('2026-12-10T12', '2026-12-10T14');
    expect(first.eventsWritten).toBe(stored.length);
    // The run says what state it left the village in: the state a replay of the log arrives at.
    expect(first.stateHash).toBe((await system.town.verifyReplay()).stateHash);
    expect(first.eventsWritten).toBeGreaterThan(30);

    system.wait(1);
    expect((await system.town.liveMissingHours(system.context())).hours).toEqual(['2026-12-10T15']);
    const ticks = await Promise.all((['2026-12-10T12', '2026-12-10T15'] as const).map(async (hourId) => ({ tick: await system.eventLog.getTick(hourId), events: await hourEvents(system, hourId) })));
    for (const { tick, events } of ticks) expect(tick).toMatchObject({ status: 'completed', eventCount: events.length });
  });

  it('row 4: a tick for an hour already completed has no effect', async () => {
    const system = await founded();
    const context = system.context();
    await system.town.liveMissingHours(context);
    const before = await system.eventLog.readAfter(0, 100_000);
    const again = await system.town.liveMissingHours(context);
    expect(again).toEqual({ hours: [], eventsWritten: 0, timeSkipped: false, behind: false, stateHash: null, degradations: [] });
    expect(await system.eventLog.readAfter(0, 100_000)).toEqual(before);
  });

  it('row 4: when another run lives the hours first, what it wrote stands and nothing is written twice', async () => {
    const system = await founded();
    const context = system.context();
    // A second run, started while the first has only begun its first tick.
    let raced = false;
    const eventLog = overriding(system.eventLog, {
      beginTick: async (tick) => {
        const record = await system.eventLog.beginTick(tick);
        if (!raced) {
          raced = true;
          expect((await system.town.liveMissingHours(context)).hours).toHaveLength(3);
        }
        return record;
      },
    });
    const slow = townManager(SETTINGS)({ eventLog, rules: system.rules, simulating: system.simulating, narrating: system.narrating });
    const before = await system.eventLog.readAfter(0, 100_000);
    const report = await slow.liveMissingHours(context);
    expect(raced).toBe(true);
    expect(report).toMatchObject({ hours: [], eventsWritten: 0 });
    const events = await system.eventLog.readAfter(0, 100_000);
    expect(events.length).toBeGreaterThan(before.length + 30);
    expect(new Set(events.map((event) => event.id)).size).toBe(events.length);
    expect((await system.town.verifyReplay()).mismatches).toEqual([]);
  });

  it('finishes a tick that an earlier run began and never wrote', async () => {
    const system = await founded();
    const context = system.context();
    const twin = await founded();
    await twin.town.liveMissingHours(twin.context());
    const seed = (await twin.eventLog.getTick('2026-12-10T12'))?.seed ?? '';
    await system.eventLog.beginTick({ hourId: '2026-12-10T12', seed });
    expect((await system.town.liveMissingHours(context)).hours).toHaveLength(3);
    expect(await system.eventLog.readAfter(0, 100_000)).toEqual(await twin.eventLog.readAfter(0, 100_000));
  });

  it('does nothing while the village is paused, and carries on when it is not (15.4)', async () => {
    const system = await founded();
    await system.eventLog.setPaused(true);
    expect((await system.town.liveMissingHours(system.context())).hours).toEqual([]);
    expect(await system.eventLog.latestCompletedTick()).toBeNull();
    await system.eventLog.setPaused(false);
    expect((await system.town.liveMissingHours(system.context())).hours).toHaveLength(3);
  });

  it('seeds every hour from the founding seed and the hour alone', async () => {
    const one = await founded();
    const two = await founded();
    const other = new TownSystem();
    await other.found('another-seed');
    // Three villages apart from one another, so they live their hours at the same time.
    await Promise.all([one, two, other].map((system) => system.town.liveMissingHours(system.context())));
    const seedsOf = async (system: TownSystem): Promise<(string | undefined)[]> => [(await system.eventLog.getTick('2026-12-10T12'))?.seed, (await system.eventLog.getTick('2026-12-10T13'))?.seed];
    expect(await seedsOf(one)).toEqual(await seedsOf(two));
    expect((await seedsOf(one))[0]).not.toBe((await seedsOf(one))[1]);
    expect((await seedsOf(one))[0]).not.toBe((await seedsOf(other))[0]);
    expect(await one.eventLog.readAfter(0, 100_000)).toEqual(await two.eventLog.readAfter(0, 100_000));
  });

  it('gives the village what was heard for an hour in that hour', async () => {
    const system = await founded();
    await system.run();
    const praise = sampleSignal({ subjectId: 'oakhouse.ember.1', houseId: 'oakhouse', loudness: 8, observedHour: '2026-12-10T12', summary: 'Ember 1 is praised for careful work.' });
    await system.eventLog.appendOutsideTick([heardAt(praise, '2026-12-10T15')]);
    system.wait(1);
    await system.town.liveMissingHours(system.context());
    const events = await hourEvents(system, '2026-12-10T15');
    const received = events.find((event) => event.type === 'signal.received');
    // Something in the hour was caused by the news: the village reacted to it.
    expect(events.some((event) => received !== undefined && event.causes.includes(received.id))).toBe(true);
  });
});

describe('telling the hour (8.4, 5.9)', () => {
  it('stores the lines of the chosen scenes with the actions they are made of as their causes', async () => {
    const system = await founded();
    await system.town.liveMissingHours(system.context());
    const events = await system.eventLog.readByHourRange('2026-12-10T12', '2026-12-10T14');
    const scenes = scenesIn(events);
    expect(scenes.length).toBeGreaterThan(0);
    for (const scene of scenes) {
      const hour = events.filter((event) => event.hourId === scene.hourId);
      const actions = hour.flatMap((event) => (event.type === 'action.performed' && event.payload.sceneKey === scene.payload.sceneKey ? [event] : []));
      expect(actions.length).toBeGreaterThan(0);
      expect(scene.causes).toEqual(expect.arrayContaining(actions.map((action) => action.id)));
      expect(scene.payload).toMatchObject({ source: 'model', modelId: 'fake/model', placeId: actions[0]?.payload.placeId });
      expect(scene.payload.lines.every((line) => scene.payload.participantIds.includes(line.speakerId))).toBe(true);
      // A scene comes after everything the rules decided for the hour.
      expect(scene.seq).toBeGreaterThan(Math.max(...actions.map((action) => action.seq)));
    }
    expect(scenes.filter((scene) => scene.hourId === '2026-12-10T12').length).toBeLessThanOrEqual(rules.behavior.scene.scenesByDay);
  });

  it('tells nothing with the model when told not to', async () => {
    const system = await founded();
    await system.town.liveMissingHours(system.context(), { useModel: false });
    const scenes = scenesIn(await system.eventLog.readByHourRange('2026-12-10T12', '2026-12-10T14'));
    expect(scenes.length).toBeGreaterThan(0);
    expect(scenes.every((scene) => scene.payload.source === 'template' && scene.payload.modelId === null)).toBe(true);
    expect(system.model.calls).toEqual([]);
  });

  it('S5.10: with the model rate-limited every scene is told from templates, and the hours are still lived', async () => {
    const system = await founded();
    system.model.setMode('rate-limited');
    const report = await system.town.liveMissingHours(system.context());
    expect(report.hours).toHaveLength(3);
    expect(report.degradations.length).toBeGreaterThan(0);
    expect(report.degradations.every((degradation) => degradation.dependency === 'model')).toBe(true);
    const scenes = scenesIn(await system.eventLog.readByHourRange('2026-12-10T12', '2026-12-10T14'));
    expect(scenes.length).toBeGreaterThan(0);
    expect(scenes.every((scene) => scene.payload.source === 'template')).toBe(true);
  });

  it('row 2: catches up six hours a run and tells the hours already past from templates', async () => {
    const system = await founded();
    await system.town.liveMissingHours(system.context());
    system.model.calls.length = 0;
    system.wait(10);

    const report = await system.town.liveMissingHours(system.context());
    // Lived up to 14:00; it is now 22:07.
    expect(report.hours).toEqual(['2026-12-10T15', '2026-12-10T16', '2026-12-10T17', '2026-12-10T18', '2026-12-10T19', '2026-12-10T20']);
    expect(report).toMatchObject({ behind: true, timeSkipped: false });
    const past = scenesIn(await system.eventLog.readByHourRange('2026-12-10T15', '2026-12-10T20'));
    expect(past.length).toBeGreaterThan(0);
    expect(past.every((scene) => scene.payload.source === 'template')).toBe(true);
    expect(system.model.calls).toEqual([]);

    // The next run reaches the present: 21:00 is past and templated, 22:00 onwards is told by the model.
    const next = await system.town.liveMissingHours(system.context());
    expect(next.hours).toEqual(['2026-12-10T21', '2026-12-10T22', '2026-12-10T23', '2026-12-11T00']);
    expect(next.behind).toBe(false);
    expect(scenesIn(await hourEvents(system, '2026-12-10T21')).every((scene) => scene.payload.source === 'template')).toBe(true);
    const live = scenesIn(await system.eventLog.readByHourRange('2026-12-10T22', '2026-12-11T00'));
    expect(live.length).toBeGreaterThan(0);
    expect(live.every((scene) => scene.payload.source === 'model')).toBe(true);
  });

  it('row 3: after more than 48 hours it skips the gap in one event and resumes at the current hour', async () => {
    const system = await founded();
    await system.town.liveMissingHours(system.context());
    system.wait(60);

    const report = await system.town.liveMissingHours(system.context());
    // Lived up to 12-10 14:00; it is now 12-13 00:07.
    expect(report.hours).toEqual(['2026-12-13T00', '2026-12-13T01', '2026-12-13T02']);
    expect(report).toMatchObject({ timeSkipped: true, behind: false });
    const waking = await hourEvents(system, '2026-12-13T00');
    expect(waking[0]).toMatchObject({ type: 'world.time_skipped', payload: { fromHour: '2026-12-10T15', toHour: '2026-12-13T00', hours: 57 } });
    expect(typesOf(waking).filter((type) => type === 'world.time_skipped')).toHaveLength(1);
    // The waking hour is not narrated, and no episode is written for days nobody lived.
    expect(typesOf(waking)).not.toContain('scene.narrated');
    expect(typesOf(waking)).not.toContain('episode.closed');
    expect(await system.eventLog.readByHourRange('2026-12-10T15', '2026-12-12T23')).toEqual([]);
    expect(typesOf(await hourEvents(system, '2026-12-13T01'))).not.toContain('world.time_skipped');
    expect((await system.town.verifyReplay()).mismatches).toEqual([]);

    // The run after is an ordinary one.
    system.wait(1);
    expect(await system.town.liveMissingHours(system.context())).toMatchObject({ hours: ['2026-12-13T03'], timeSkipped: false });
  });

  it('row 3: on waking, what the catalog showed during the sleep is applied at once and old talk is dropped', async () => {
    const system = await founded();
    await system.town.liveMissingHours(system.context());
    const stranger = samplePortrait({ id: 'farhold.stranger.1', houseId: 'farhold', houseName: 'Farhold', lineId: 'farhold.stranger', displayName: 'Stranger 1' });
    const birth = sampleSignal({ id: 'b'.repeat(32), kind: 'birth', subjectId: stranger.id, houseId: 'farhold', observedHour: '2026-12-11T09', summary: 'Stranger 1 has appeared.', data: { portrait: stranger } });
    const talk = sampleSignal({ id: 'c'.repeat(32), kind: 'criticism', subjectId: 'oakhouse.ember.1', houseId: 'oakhouse', valence: -0.7, loudness: 9, observedHour: '2026-12-11T09', summary: 'Ember 1 is criticised.' });
    await system.eventLog.appendOutsideTick([heardAt(birth, '2026-12-11T09'), heardAt(talk, '2026-12-11T09')]);
    system.wait(60);
    await system.town.liveMissingHours(system.context());

    const [birthEvent, talkEvent] = await system.eventLog.readByType('signal.received', '2026-12-11T09', '2026-12-11T09');
    const waking = await hourEvents(system, '2026-12-13T00');
    expect(waking.some((event) => birthEvent !== undefined && event.causes.includes(birthEvent.id))).toBe(true);
    expect(waking.some((event) => talkEvent !== undefined && event.causes.includes(talkEvent.id))).toBe(false);
    expect((await system.town.verifyReplay()).mismatches).toEqual([]);
  });

  it('closes the day in the first hour of the next, caused by that hour, with the best scenes of the day', async () => {
    const system = await founded({ start: '2026-12-10T20:07:00.000Z' });
    await system.runHourly(3);
    // Lived 20:00 to 00:00.
    const midnight = await hourEvents(system, '2026-12-11T00');
    const dayStarted = midnight.find((event) => event.type === 'calendar.day_started');
    const [episode, ...more] = midnight.flatMap((event) => (event.type === 'episode.closed' ? [event] : []));
    expect(more).toEqual([]);
    expect(episode?.payload).toMatchObject({ date: '2026-12-10', day: 1, source: 'model', title: 'A day like any other' });
    expect(episode?.causes).toEqual([dayStarted?.id]);
    expect(midnight.at(-1)?.id).toBe(episode?.id);

    const day = await system.eventLog.readByHourRange('2026-12-10T20', '2026-12-10T23');
    const best = scenesIn(day).sort((a, b) => b.payload.score - a.payload.score || a.seq - b.seq).slice(0, 5).map((scene) => scene.id);
    expect(best.length).toBeGreaterThan(0);
    expect(episode?.payload.highlightSceneIds).toEqual(best);
    const storylines = (await system.eventLog.loadCheckpoint('2026-12-10T23'))?.state.storylines ?? {};
    const endsOn = episode?.payload.cliffhanger.storylineId ?? null;
    if (endsOn !== null) expect(Object.keys(storylines)).toContain(endsOn);
    // No other hour of the run closes a day.
    expect(typesOf(await system.eventLog.readByHourRange('2026-12-10T20', '2026-12-10T23'))).not.toContain('episode.closed');
  });

  it('writes no episode for the day before the village existed', async () => {
    const system = await founded({ start: '2026-12-11T00:07:00.000Z' });
    await system.town.liveMissingHours(system.context());
    expect(typesOf(await hourEvents(system, '2026-12-11T00'))).not.toContain('episode.closed');
  });

  it('writes the episode from templates when the model cannot be reached', async () => {
    const system = await founded({ start: '2026-12-10T21:07:00.000Z' });
    system.model.setMode('timeout');
    await system.runHourly(2);
    const episode = (await system.eventLog.readByType('episode.closed', '2026-12-11T00', '2026-12-11T00'))[0];
    expect(episode?.payload).toMatchObject({ date: '2026-12-10', day: 1, source: 'template', modelId: null });
    expect(episode?.payload.summary.length).toBeGreaterThan(20);
  });
});

describe('which scenes are told (8.4)', () => {
  const scenes = [9, 8, 7, 6, 5, 4].map((score) => ({ score, loudness: 0 }));
  // Numbers of their own, so these test how scenes are chosen, not how many the shipped rules ask for.
  const four = rulesWith((changed) => {
    Object.assign(changed.behavior.scene, { scenesByDay: 4, scenesByNight: 1 });
  });

  it('tells the best of the day hour\'s number by day, and of the night\'s at night', () => {
    expect(scenesToNarrate(scenes, four, '2026-12-10T12')).toEqual(scenes.slice(0, 4));
    expect(scenesToNarrate(scenes, four, '2026-12-10T07')).toHaveLength(4);
    expect(scenesToNarrate(scenes, four, '2026-12-10T05')).toHaveLength(4);
    expect(scenesToNarrate(scenes, four, '2026-12-10T21')).toHaveLength(4);
    expect(scenesToNarrate(scenes, four, '2026-12-10T22')).toEqual(scenes.slice(0, 1));
    expect(scenesToNarrate(scenes, four, '2026-12-10T00')).toHaveLength(1);
    expect(scenesToNarrate(scenes, four, '2026-12-10T04')).toHaveLength(1);
    expect(scenesToNarrate([], four, '2026-12-10T12')).toEqual([]);
    expect(scenesToNarrate(scenes.slice(0, 2), four, '2026-12-10T12')).toHaveLength(2);
  });

  it('always tells a scene that is loud enough, up to a day hour\'s number', () => {
    const loud = four.behavior.scene.alwaysAtLoudness;
    const night = [{ score: 9, loudness: 0 }, { score: 8, loudness: loud - 0.1 }, { score: 7, loudness: loud }, { score: 6, loudness: 10 }];
    expect(scenesToNarrate(night, four, '2026-12-10T23').map((scene) => scene.score)).toEqual([9, 7, 6]);
    const many = Array.from({ length: 8 }, (_unused, index) => ({ score: 20 - index, loudness: 10 }));
    expect(scenesToNarrate(many, four, '2026-12-10T23')).toEqual(many.slice(0, 4));
    expect(scenesToNarrate(many, four, '2026-12-10T12')).toEqual(many.slice(0, 4));
  });

  it('tells eight scenes in a day hour and two at night in the shipped rules (D-066)', () => {
    const many = Array.from({ length: 12 }, (_unused, index) => ({ score: 20 - index, loudness: 0 }));
    expect(scenesToNarrate(many, rules, '2026-12-10T12')).toHaveLength(8);
    expect(scenesToNarrate(many, rules, '2026-12-10T23')).toHaveLength(2);
  });
});

describe('the storyline a day ends on (5.9)', () => {
  it('is the tensest open one, the first by id among equals', () => {
    const storyline = (id: string, tension: number): ReturnType<typeof sampleStoryline> => sampleStoryline({ id, tension });
    expect(tensestStoryline(sampleState({ storylines: {} }))).toBeNull();
    const calm = { b: storyline('b', 10), a: storyline('a', 10), c: storyline('c', 10) };
    expect(tensestStoryline(sampleState({ storylines: calm }))?.id).toBe('a');
    expect(tensestStoryline(sampleState({ storylines: { ...calm, c: storyline('c', 55) } }))?.id).toBe('c');
    expect(tensestStoryline(sampleState({ storylines: { ...calm, a: storyline('a', 9) } }))?.id).toBe('b');
  });
});

describe('founding (S5.5)', () => {
  it('records the founding hour and seed once and stores the village as it begins', async () => {
    const system = new TownSystem({ storyCounts: { '"Flint 1"': 40, '"Willow 1"': 12 } });
    const founding = await system.found('a-seed');
    expect(founding).toEqual({ hour: '2026-12-10T12', seed: 'a-seed' });
    expect(await system.eventLog.getFounding()).toEqual(founding);
    // The genesis is kept under the hour before the first tick.
    expect(await system.eventLog.listCheckpoints()).toEqual([{ hourId: '2026-12-10T11', stateHash: expect.any(String) as string }]);
    const genesis = await system.eventLog.loadCheckpoint('2026-12-10T11');
    expect(Object.keys(genesis?.state.citizens ?? {})).toHaveLength(12);
    expect(genesis?.stateHash).toBe(system.simulating.hashState(genesis?.state ?? ({} as never)));
    expect(await system.eventLog.latestCompletedTick()).toBeNull();
  });

  it('refuses a second founding with InvariantError and leaves the first as it was', async () => {
    const system = await founded();
    const first = await system.eventLog.getFounding();
    system.wait(5);
    await expect(system.found('another-seed')).rejects.toThrow(InvariantError);
    const { cast } = await system.news.proposeFoundingCast(system.context());
    await expect(system.town.found(system.context(), { cast, seed: 'test-village' })).rejects.toThrow(InvariantError);
    expect(await system.eventLog.getFounding()).toEqual(first);
    expect(await system.eventLog.listCheckpoints()).toHaveLength(1);
  });
});

describe('replay (S5.7)', () => {
  it('reports nothing to check before the founding', async () => {
    expect(await new TownSystem().town.verifyReplay()).toEqual({ checkpoints: 0, mismatches: [], eventsReplayed: 0, stateHash: null });
  });

  it('rebuilds the state from the log and matches every checkpoint and the live state', async () => {
    const system = await founded({ start: '2026-12-10T19:07:00.000Z' });
    await system.runHourly(30);
    // One checkpoint a town day, after its last hour, and the genesis.
    expect((await system.eventLog.listCheckpoints()).map((checkpoint) => checkpoint.hourId)).toEqual(['2026-12-10T18', '2026-12-10T23', '2026-12-11T23']);
    const report = await system.town.verifyReplay();
    const all = await system.eventLog.readAfter(0, 1_000_000);
    expect(report).toMatchObject({ checkpoints: 3, mismatches: [], eventsReplayed: all.length });

    // The state the next run would start from is the state the replay arrives at.
    const genesis = await system.eventLog.loadCheckpoint('2026-12-10T18');
    const replayed = system.simulating.fold(genesis?.state ?? ({} as never), all);
    expect(report.stateHash).toBe(system.simulating.hashState(replayed));
    const fromCheckpoint = await system.eventLog.loadCheckpoint('2026-12-12T02');
    const later = await system.eventLog.readByHourRange('2026-12-12T00', '2026-12-12T02');
    expect(system.simulating.hashState(system.simulating.fold(fromCheckpoint?.state ?? ({} as never), later))).toBe(report.stateHash);
  }, 60_000);

  it('names the checkpoint that the log no longer explains', async () => {
    const system = await founded({ start: '2026-12-10T19:07:00.000Z' });
    await system.runHourly(30);
    // History is changed behind the checkpoint of the second day: someone is made known before it was taken.
    const stranger = samplePortrait({ id: 'farhold.stranger.1', houseId: 'farhold', houseName: 'Farhold', lineId: 'farhold.stranger', displayName: 'Stranger 1' });
    const signal = sampleSignal({ subjectId: stranger.id, houseId: 'farhold', observedHour: '2026-12-11T10', data: { portrait: stranger } });
    await system.eventLog.appendOutsideTick([heardAt(signal, '2026-12-11T10')]);
    const report = await system.town.verifyReplay();
    expect(report.checkpoints).toBe(3);
    expect(report.mismatches).toEqual(['2026-12-11T23']);
  }, 60_000);

  it('fails loudly when the genesis checkpoint is gone', async () => {
    const system = await founded();
    const eventLog = overriding(system.eventLog, { loadCheckpoint: () => Promise.resolve(null) });
    const town = townManager(SETTINGS)({ eventLog, rules: system.rules, simulating: system.simulating, narrating: system.narrating });
    await expect(town.verifyReplay()).rejects.toThrow(InvariantError);
    await expect(town.liveMissingHours(system.context())).rejects.toThrow(InvariantError);
  });
});

/** Actions out in the open and under a roof, by the weather of the hour they were done in. */
function activityByWeather(events: readonly StoredEvent[], startWeather: string, ground: ReadonlySet<string>): Map<string, { outdoor: number; indoor: number }> {
  const tally = new Map<string, { outdoor: number; indoor: number }>();
  let weather = startWeather;
  for (const event of events) {
    if (event.type === 'weather.changed') weather = event.payload.weather;
    if (event.type !== 'action.performed') continue;
    const row = tally.get(weather) ?? { outdoor: 0, indoor: 0 };
    if (ground.has(event.payload.placeId)) row.outdoor += 1;
    else row.indoor += 1;
    tally.set(weather, row);
  }
  return tally;
}

const outdoorShare = (row: { outdoor: number; indoor: number } | undefined): number => (row === undefined ? Number.NaN : row.outdoor / (row.outdoor + row.indoor));

describe('the weather (D-066)', () => {
  it('keeps the village indoors in rain and snow, and leaves a clear day as it was', async () => {
    const system = new TownSystem();
    const founding = await system.found('weather-measure');
    await system.runHourly(480, { useModel: false });
    const genesis = await system.eventLog.loadCheckpoint(founding.hour);
    const ground = new Set(shippedRules().map.places.filter((place) => place.form === 'ground').map((place) => place.id));
    const tally = activityByWeather(await system.eventLog.readAfter(0, 1_000_000), genesis?.state.weather ?? 'clear', ground);
    const [clear, rain, snow] = [tally.get('clear'), tally.get('rain'), tally.get('snow')];
    // Enough of each weather for the shares to mean something.
    for (const row of [clear, rain, snow]) expect((row?.outdoor ?? 0) + (row?.indoor ?? 0)).toBeGreaterThan(200);
    // Measured over 1,000 hours: about 35 % of activity outdoors on a clear day, 13 % in rain, 11 % in snow.
    expect(outdoorShare(clear)).toBeGreaterThan(0.25);
    expect(outdoorShare(rain)).toBeLessThan(0.6 * outdoorShare(clear));
    expect(outdoorShare(snow)).toBeLessThan(0.6 * outdoorShare(clear));
  }, 120_000);
});
