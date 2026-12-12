// S5.4 (everything the viewer is given, validated) and S5.6 (redaction).
import type { FeedItem, HeadlineRecord, HourId, RunRecord, StoredEvent } from '@modelora/contracts';
import {
  HealthSchema,
  ManifestSchema,
  PublishedCitizenProfileSchema,
  PublishedDaySchema,
  PublishedHourSchema,
  PublishedStateSchema,
  RecapSchema,
} from '@modelora/contracts/published';
import type { PublishedCitizenProfile, PublishedHour, PublishedState } from '@modelora/contracts/published';
import { TownSystem, sampleFeedItem, shippedRules } from '@modelora/testkit';
import { compareText, InvariantError } from '@modelora/utilities';
import { describe, expect, it } from 'vitest';

import { REDACTED_LINE } from './index.ts';
import type { Telling } from '../telling.ts';
import { bodyVariantOf, citizenProfile, phaseOf, seasonOf } from './publish.ts';

const rules = shippedRules();
const TITLE = 'Ember 1 turns out to be very good at careful refactoring';
const HOURS = ['2026-12-10T12', '2026-12-10T13', '2026-12-10T14'] as const;

const story = (id: string, createdAt: string): FeedItem => sampleFeedItem({ id, title: TITLE, url: `https://example.org/${id}`, createdAt, fetchedAt: createdAt });
const praise = (key: string): HeadlineRecord => ({ key, subjectId: 'oakhouse.ember.1', houseId: 'oakhouse', kind: 'praise', valence: 0.6, featureKeyword: null, effectiveDate: null, unknownName: null, summary: 'People speak well of the work.' });

async function founded(options: ConstructorParameters<typeof TownSystem>[0] = {}): Promise<TownSystem> {
  const system = new TownSystem(options);
  await system.found();
  return system;
}

async function hourOf(system: TownSystem, hourId: HourId): Promise<PublishedHour> {
  const hour = await system.published.getHour(hourId);
  if (hour === null) throw new Error(`hour ${hourId} is not published`);
  return hour;
}

async function stateOf(system: TownSystem, hourId: HourId): Promise<PublishedState> {
  const state = await system.published.getState(hourId);
  if (state === null) throw new Error(`state ${hourId} is not published`);
  return state;
}

const sceneEvents = async (system: TownSystem, from: HourId, to: HourId): Promise<Extract<StoredEvent, { type: 'scene.narrated' }>[]> =>
  (await system.eventLog.readByHourRange(from, to)).flatMap((event) => (event.type === 'scene.narrated' ? [event] : []));

const runRecord = (id: string, startedAt: string, overrides: Partial<RunRecord> = {}): RunRecord => ({
  id,
  startedAt,
  endedAt: new Date(Date.parse(startedAt) + 42_000).toISOString(),
  hoursSimulated: 1,
  feedItems: {},
  signalsByKind: {},
  itemsRejected: 0,
  holds: 0,
  eventsWritten: 30,
  modelUsage: {},
  degradations: [],
  exitCode: 0,
  gitCommit: 'abc1234',
  ...overrides,
});

describe('broadcast (S5.4)', () => {
  it('before the founding publishes a manifest and health that say so, and nothing else', async () => {
    const system = new TownSystem();
    const { broadcast } = await system.run();
    expect(broadcast).toEqual({ hoursPublished: [], status: 'asleep' });
    const manifest = await system.published.getManifest();
    expect(ManifestSchema.parse(manifest)).toMatchObject({ villageName: 'Modelora', foundingHour: null, status: 'asleep', latestHour: null, currentDay: 0, publishedAt: '2026-12-10T12:07:00.000Z' });
    expect(HealthSchema.parse(await system.published.getHealth())).toMatchObject({
      heartbeat: { lastSuccessfulTickAt: null, latestSimulatedHour: null, leadHours: 0 },
      village: { population: 0, houses: 0, mood: null, openStorylines: 0, eventsLast24h: 0, eventsLast3h: 0 },
    });
    expect(await system.published.countHours()).toBe(0);
    expect(await system.published.getRecap()).toBeNull();
  });

  it('publishes the hour, the state, the day, the citizens, the recap, the manifest and the health, each valid', async () => {
    const system = await founded();
    const { broadcast } = await system.run();
    expect(broadcast).toEqual({ hoursPublished: [...HOURS], status: 'live' });
    expect(await system.published.countHours()).toBe(3);

    const manifest = ManifestSchema.parse(await system.published.getManifest());
    expect(manifest).toMatchObject({ foundingHour: '2026-12-10T12', status: 'live', latestHour: '2026-12-10T14', currentDay: 1 });
    expect(manifest.map).toEqual(system.simulating.describeMap(rules));

    // Reads only: each hour is read on its own, at the same time.
    const readHours = await Promise.all(
      HOURS.map(async (hourId) => ({ hourId, hour: await system.published.getHour(hourId), stored: await system.eventLog.readByHourRange(hourId, hourId), state: await system.published.getState(hourId) })),
    );
    for (const { hourId, stored, hour: storedHour, state: storedState } of readHours) {
      const hour = PublishedHourSchema.parse(storedHour);
      expect(hour).toMatchObject({ hourId, rev: 1, day: 1 });
      expect(hour.actions.map((action) => action.id)).toEqual(stored.flatMap((event) => (event.type === 'action.performed' ? [event.id] : [])));
      expect(hour.scenes.map((scene) => scene.id)).toEqual(stored.flatMap((event) => (event.type === 'scene.narrated' ? [event.id] : [])));
      expect(hour.actions.every((action) => action.caption.length > 0 && !action.caption.includes('{'))).toBe(true);
      expect(hour.ticker.every((item) => item.text.length > 0 && !item.text.includes('{'))).toBe(true);
      expect(hour.ambient).toMatchObject({ phase: 'day', season: 'winter', festival: false });
      const state = PublishedStateSchema.parse(storedState);
      expect(state).toMatchObject({ hourId, day: 1 });
      expect(state.citizens).toHaveLength(12);
    }

    const day = PublishedDaySchema.parse(await system.published.getDay('2026-12-10'));
    expect(day).toMatchObject({ date: '2026-12-10', day: 1, weekday: 'thursday', season: 'winter', closed: false, episode: null });
    expect(day.hours).toEqual(HOURS.map((hourId) => ({ hourId, rev: 1 })));
    expect(day.moodTimeline.map((entry) => entry.hourId)).toEqual([...HOURS]);
    expect(day.weatherTimeline.map((entry) => entry.hourId)).toEqual([...HOURS]);

    const last = await stateOf(system, '2026-12-10T14');
    const pages = await Promise.all(last.citizens.map(async (citizen) => ({ citizen, storedPage: await system.published.getCitizen(citizen.id) })));
    for (const { citizen, storedPage } of pages) {
      const page = PublishedCitizenProfileSchema.parse(storedPage);
      expect(page).toMatchObject({ id: citizen.id, name: citizen.name, houseId: citizen.houseId, status: 'alive', diedHour: null, ageDays: 0 });
      expect(page.biography.length).toBeGreaterThan(20);
      expect(page.biography).not.toContain('{');
      expect(page.relationships.length).toBeLessThanOrEqual(3);
    }

    const recap = RecapSchema.parse(await system.published.getRecap());
    expect(recap.episode).toBeNull();
    expect(recap.highlights.length).toBeGreaterThan(0);
    expect(recap.highlights.length).toBeLessThanOrEqual(8);
    expect(recap.storylines.length).toBeLessThanOrEqual(5);

    const health = HealthSchema.parse(await system.published.getHealth());
    expect(health.heartbeat).toEqual({ lastSuccessfulTickAt: '2026-12-10T12:07:00.000Z', latestSimulatedHour: '2026-12-10T14', leadHours: 2 });
    expect(health.village).toMatchObject({ population: 12, houses: 4 });
    expect(health.village.eventsLast3h).toBe((await system.eventLog.readByHourRange(HOURS[0], HOURS[2])).length);
    expect(health.village.eventsLast24h).toBe(health.village.eventsLast3h);
    expect(health.versions).toMatchObject({ rulesVersion: rules.version, gitCommit: null });
    expect(health.storage.monthlyAllowance).toBe(system.townConfig.storage.monthlyRowWriteAllowance);
    expect(health.storage.eventRows).toBe(health.village.eventsLast3h);
  });

  it('gives a viewer all it needs to start at any hour in `states/{H}` and `hours/{H}` (9.4)', async () => {
    const system = await founded({ start: '2026-12-10T05:07:00.000Z' });
    const runs = await system.runHourly(8);
    const hours = runs.flatMap((run) => run.town.hours);
    expect(hours).toHaveLength(10);
    const published = await Promise.all(hours.map(async (hourId) => ({ state: await stateOf(system, hourId), hour: await hourOf(system, hourId) })));
    let walked = 0;
    for (const [index, { state, hour }] of published.entries()) {
      const where = new Map(state.citizens.map((citizen) => [citizen.id, citizen.position === null ? null : { x: citizen.position.x, y: citizen.position.y }]));
      for (const action of hour.actions) {
        // Everyone who acts is in the state the hour starts from, and walks on from where they were last seen.
        expect(where.has(action.citizenId)).toBe(true);
        const start = action.path[0];
        const end = action.path.at(-1);
        if (start !== undefined && end !== undefined) {
          expect(action.teleport).toBe(false);
          expect(where.get(action.citizenId)).toEqual({ x: start[0], y: start[1] });
          where.set(action.citizenId, { x: end[0], y: end[1] });
          walked += 1;
        }
      }
      // Where the hour leaves everyone is where the next state has them.
      const next = published[index + 1];
      if (next === undefined) continue;
      for (const citizen of next.state.citizens) {
        if (citizen.position !== null) expect(where.get(citizen.id)).toEqual({ x: citizen.position.x, y: citizen.position.y });
      }
    }
    expect(walked).toBeGreaterThan(50);
  }, 60_000);

  it('points each hint at the scene told there and at the people in it', async () => {
    const system = await founded();
    await system.run();
    let told = 0;
    for (const hour of await Promise.all(HOURS.map((hourId) => hourOf(system, hourId)))) {
      const acting = new Set(hour.actions.map((action) => action.citizenId));
      expect(hour.hints.length).toBeGreaterThanOrEqual(hour.scenes.length);
      expect(hour.hints.map((hint) => hint.fromMinute)).toEqual(hour.hints.map((hint) => hint.fromMinute).sort((a, b) => a - b));
      for (const hint of hour.hints) {
        expect(hint.toMinute).toBeGreaterThanOrEqual(hint.fromMinute);
        expect(hint.toMinute).toBeLessThanOrEqual(60);
        expect(hint.citizenIds.every((id) => acting.has(id))).toBe(true);
        if (hint.sceneId === null) continue;
        const scene = hour.scenes.find((candidate) => candidate.id === hint.sceneId);
        expect(scene?.placeId).toBe(hint.placeId);
        expect(hint.citizenIds).toEqual(expect.arrayContaining(scene?.participantIds ?? ['nobody']));
        told += 1;
      }
      expect(hour.scenes.every((scene) => hour.hints.some((hint) => hint.sceneId === scene.id))).toBe(true);
    }
    expect(told).toBeGreaterThan(0);
  });

  it('never publishes a headline, a feed address or a feed item id (9.4)', async () => {
    const system = await founded({
      headlines: (now) => (now.toISOString() >= '2026-12-10T13:00' ? [story('hackernews:777001', '2026-12-10T12:40:00.000Z')] : []),
      script: { records: (headlines) => headlines.map((headline) => praise(headline.key)) },
    });
    const runs = await system.runHourly(5);
    expect(runs.reduce((sum, run) => sum + (run.news.signalsByKind.praise ?? 0), 0)).toBe(1);
    const state = await stateOf(system, '2026-12-10T18');
    const everything = JSON.stringify([
      await system.published.getManifest(),
      await system.published.getDay('2026-12-10'),
      await Promise.all(runs.flatMap((run) => run.town.hours).flatMap((hourId) => [system.published.getHour(hourId), system.published.getState(hourId)])),
      await Promise.all(state.citizens.map((citizen) => system.published.getCitizen(citizen.id))),
      await system.published.getRecap(),
      await system.published.getHealth(),
    ]);
    expect(everything).toContain('oakhouse.ember.1');
    expect(everything).not.toContain('careful refactoring');
    expect(everything).not.toContain('example.org');
    expect(everything).not.toContain('777001');
    // The village did hear of it: the status page counts the signal without saying what it was.
    expect((await system.published.getHealth())?.intake.signalsLast24h).toEqual([{ kind: 'praise', count: 1 }]);
  });

  it('says whether the village is live, asleep or paused', async () => {
    const system = await founded();
    expect((await system.run()).broadcast.status).toBe('live');
    // Three hours on, the hours published have run out: 14:00 was the last and it is 15:07.
    system.wait(3);
    const late = await system.broadcast.broadcast(system.context(), { hours: [], paused: false });
    expect(late).toEqual({ hoursPublished: [], status: 'asleep' });
    expect((await system.published.getManifest())?.status).toBe('asleep');
    expect((await system.published.getHealth())?.heartbeat.leadHours).toBe(-1);
    // Exactly at the last hour the village is still live.
    const edge = await founded();
    await edge.run();
    edge.wait(2);
    expect((await edge.broadcast.broadcast(edge.context(), { hours: [], paused: false })).status).toBe('live');
    expect((await edge.broadcast.broadcast(edge.context(), { hours: [], paused: true })).status).toBe('paused');
    expect((await edge.published.getManifest())?.status).toBe('paused');
  });

  it('closes the day with its episode and leads the recap with it', async () => {
    const system = await founded({ start: '2026-12-10T19:07:00.000Z' });
    await system.runHourly(4);
    // Lived 19:00 on the 10th to 00:00 on the 11th.
    const closed = PublishedDaySchema.parse(await system.published.getDay('2026-12-10'));
    const [episode] = await system.eventLog.readByType('episode.closed', '2026-12-11T00', '2026-12-11T00');
    expect(closed.closed).toBe(true);
    expect(closed.episode).toEqual({ date: '2026-12-10', day: 1, title: episode?.payload.title, summary: episode?.payload.summary, highlightSceneIds: episode?.payload.highlightSceneIds, cliffhanger: episode?.payload.cliffhanger.text });
    expect(closed.hours.map((entry) => entry.hourId)).toEqual(['2026-12-10T19', '2026-12-10T20', '2026-12-10T21', '2026-12-10T22', '2026-12-10T23']);
    const open = PublishedDaySchema.parse(await system.published.getDay('2026-12-11'));
    expect(open).toMatchObject({ day: 2, weekday: 'friday', closed: false, episode: null, hours: [{ hourId: '2026-12-11T00', rev: 1 }] });

    const recap = RecapSchema.parse(await system.published.getRecap());
    expect(recap.episode).toEqual(closed.episode);
    const highlights = episode?.payload.highlightSceneIds ?? [];
    expect(highlights.length).toBeGreaterThan(0);
    // The scenes the episode names come first, in its order; then the best of the new day.
    expect(recap.highlights.slice(0, highlights.length).map((scene) => scene.id).sort(compareText)).toEqual([...highlights].sort(compareText));
    expect(recap.highlights.slice(highlights.length).every((scene) => scene.hourId >= '2026-12-11T00')).toBe(true);
    expect(new Set(recap.highlights.map((scene) => scene.id)).size).toBe(recap.highlights.length);

    // A later run keeps the episode and the closed day as they are.
    await system.run();
    expect(await system.published.getDay('2026-12-10')).toEqual(closed);
    expect((await system.published.getRecap())?.episode).toEqual(closed.episode);
    expect((await system.published.getManifest())?.currentDay).toBe(2);
  }, 60_000);

  it('keeps the best scenes since the last episode in the recap, best first, without repeats', async () => {
    const system = await founded();
    await system.runHourly(6);
    const recap = RecapSchema.parse(await system.published.getRecap());
    const scenes = await sceneEvents(system, '2026-12-10T12', '2026-12-10T19');
    const best = [...scenes].sort((a, b) => b.payload.score - a.payload.score || (a.id < b.id ? -1 : 1)).slice(0, 8);
    expect(scenes.length).toBeGreaterThan(8);
    expect(recap.highlights.map((scene) => scene.id)).toEqual(best.map((scene) => scene.id));
    const tensions = recap.storylines.map((storyline) => storyline.tension);
    expect(tensions).toEqual([...tensions].sort((a, b) => b - a));
  });

  it('adds what the ticker told of a citizen to their page, newest first', async () => {
    const system = await founded();
    await system.runHourly(40);
    const state = await stateOf(system, '2026-12-12T05');
    const pages = (await Promise.all(state.citizens.map((citizen) => system.published.getCitizen(citizen.id)))).flatMap((page) => (page === null ? [] : [page]));
    expect(pages).toHaveLength(12);
    const busiest = [...pages].sort((a, b) => b.events.length - a.events.length)[0];
    if (busiest === undefined) throw new Error('no citizen pages');
    expect(busiest.events.length).toBeGreaterThan(2);
    for (const page of pages) {
      expect(page.events.map((event) => event.hourId)).toEqual(page.events.map((event) => event.hourId).sort(compareText).reverse());
      expect(new Set(page.events.map((event) => event.id)).size).toBe(page.events.length);
    }
    // Each event on the page was told in the ticker of its hour, about them, over more than one run.
    const hoursOfEvents = await Promise.all(busiest.events.map((event) => hourOf(system, event.hourId)));
    for (const [index, event] of busiest.events.entries()) {
      const item = hoursOfEvents[index]?.ticker.find((candidate) => candidate.id === event.id);
      expect(item).toMatchObject({ text: event.text, kind: event.kind });
      expect(item?.citizenIds).toContain(busiest.id);
    }
    expect(new Set(busiest.events.map((event) => event.hourId)).size).toBeGreaterThan(1);
  }, 90_000);

  it('keeps the newest fifty events of a page and never lists one twice', async () => {
    const system = await founded();
    const founding = await system.eventLog.getFounding();
    const state = (await system.eventLog.loadCheckpoint('2026-12-10T11'))?.state;
    const citizen = state?.citizens['oakhouse.ember.1'];
    if (founding === null || state === undefined || citizen === undefined) throw new Error('the village is not founded');
    const telling = (index: number, citizenIds: string[] = [citizen.id]): Telling => ({ id: index.toString(16).padStart(32, '0'), hourId: '2026-12-10T12', atMinute: index % 60, kind: 'storyline.opened', text: `Event ${String(index)}.`, placeId: null, citizenIds });
    const page = (earlier: PublishedCitizenProfile['events'], tellings: Telling[]): PublishedCitizenProfile => PublishedCitizenProfileSchema.parse(citizenProfile({ citizen, state, founding, hourId: '2026-12-10T12', rules, earlier, tellings }));

    const first = page([], [telling(1), telling(2), telling(3, ['riverhall.willow.1']), telling(4, ['riverhall.willow.1', citizen.id])]);
    expect(first.events.map((event) => event.text)).toEqual(['Event 4.', 'Event 2.', 'Event 1.']);
    expect(first.events[0]).toEqual({ id: telling(4).id, hourId: '2026-12-10T12', kind: 'storyline.opened', text: 'Event 4.' });

    // What is told again (an hour republished) is listed once, in its new place.
    const again = page(first.events, [telling(2), telling(5)]);
    expect(again.events.map((event) => event.text)).toEqual(['Event 5.', 'Event 2.', 'Event 4.', 'Event 1.']);

    const many = page(again.events, Array.from({ length: 60 }, (_unused, index) => telling(100 + index)));
    expect(many.events).toHaveLength(50);
    expect(many.events[0]?.text).toBe('Event 159.');
    expect(many.events[49]?.text).toBe('Event 110.');
    expect(page(many.events, [telling(500)]).events.map((event) => event.text).slice(0, 2)).toEqual(['Event 500.', 'Event 159.']);
    expect(page(many.events, [telling(500)]).events).toHaveLength(50);
  });

  it('shows the last day of runs and what degraded them on the status page (13.3)', async () => {
    const system = await founded();
    const degradation = { dependency: 'feeds' as const, target: 'hackernews', reason: 'http_503', count: 2 };
    await system.eventLog.recordRun(runRecord('old', '2026-12-09T11:07:00.000Z', { signalsByKind: { praise: 9 }, itemsRejected: 9, degradations: [degradation] }));
    await system.eventLog.recordRun(runRecord('a', '2026-12-10T10:07:00.000Z', { signalsByKind: { praise: 2, birth: 1 }, itemsRejected: 4, degradations: [degradation] }));
    await system.eventLog.recordRun(runRecord('b', '2026-12-10T11:07:00.000Z', { exitCode: 2, hoursSimulated: 3, degradations: [degradation, { dependency: 'model', target: 'fake/model', reason: 'http_429', count: 1 }] }));
    const facts = {
      feeds: [{ sourceId: 'openrouter', lastSuccessAt: '2026-12-10T12:07:00.000Z', itemsLast24h: 12 }],
      models: [{ modelId: 'fake/model', requestsToday: 3, requestBudget: 50, tokensToday: 900, tokenBudget: 100_000, retired: false, fallbacksToday: 0 }],
      holds: [{ id: 'hold-1', reason: 'half of the catalog vanished', openedHour: '2026-12-10T09' as const }],
      signalsAccepted: 5,
      itemsRejected: 1,
      degradations: [degradation],
      gitCommit: 'abc1234',
    };
    await system.run({ facts });
    const health = HealthSchema.parse(await system.published.getHealth());
    expect(health.runs.map((run) => [run.startedAt, run.exitCode, run.durationMs, run.hoursSimulated])).toEqual([
      ['2026-12-10T11:07:00.000Z', 2, 42_000, 3],
      ['2026-12-10T10:07:00.000Z', 0, 42_000, 1],
      ['2026-12-09T11:07:00.000Z', 0, 42_000, 1],
    ]);
    expect(health.feeds).toEqual(facts.feeds);
    expect(health.models).toEqual(facts.models);
    expect(health.holds).toEqual([{ id: 'hold-1', reason: 'half of the catalog vanished', openedAt: '2026-12-10T09:00:00.000Z' }]);
    // Only the runs of the last 24 hours count, and this run with them.
    expect(health.intake).toMatchObject({ acceptedLast24h: 8, rejectedLast24h: 5 });
    expect(health.degradations).toEqual([
      { dependency: 'feeds', reason: 'hackernews: http_503', count: 6, lastAt: '2026-12-10T12:07:00.000Z' },
      { dependency: 'model', reason: 'fake/model: http_429', count: 1, lastAt: '2026-12-10T11:07:42.000Z' },
    ]);
    expect(health.versions.gitCommit).toBe('abc1234');
    expect(health.publishedAt).toBe('2026-12-10T12:07:00.000Z');
  });

  it('publishes hours that do not follow one another from the state each begins with', async () => {
    const system = await founded();
    await system.town.liveMissingHours(system.context());
    await system.broadcast.broadcast(system.context(), { hours: ['2026-12-10T14', '2026-12-10T12', '2026-12-10T14'], paused: false });
    expect(await system.published.countHours()).toBe(2);
    const whole = await founded();
    await whole.run();
    expect(await hourOf(system, '2026-12-10T14')).toEqual(await hourOf(whole, '2026-12-10T14'));
    expect(await stateOf(system, '2026-12-10T14')).toEqual(await stateOf(whole, '2026-12-10T14'));
    expect((await system.published.getDay('2026-12-10'))?.hours).toEqual([{ hourId: '2026-12-10T12', rev: 1 }, { hourId: '2026-12-10T14', rev: 1 }]);
  });

  it('refuses to publish an hour from before the village existed', async () => {
    const system = new TownSystem();
    await expect(system.broadcast.republishHour(system.context(), '2026-12-10T12')).rejects.toThrow(InvariantError);
  });
});

describe('redaction (S5.6, 15.4)', () => {
  async function withScene(): Promise<{ system: TownSystem; scene: Extract<StoredEvent, { type: 'scene.narrated' }> }> {
    const system = await founded();
    await system.run();
    const scene = (await sceneEvents(system, '2026-12-10T13', '2026-12-10T13'))[0];
    if (scene === undefined) throw new Error('the hour has no scene');
    return { system, scene };
  }

  it('appends moderation.redacted, republishes the hour and bumps its rev', async () => {
    const { system, scene } = await withScene();
    const before = await hourOf(system, scene.hourId);
    const stored = (await system.eventLog.readAfter(0, 100_000)).length;

    const result = await system.broadcast.redact(system.context(), { eventId: scene.id, reason: 'reads as a claim about a real product', lineIndex: 1 });
    expect(result).toEqual({ hourId: '2026-12-10T13', rev: 2 });

    const all = await system.eventLog.readAfter(0, 100_000);
    expect(all).toHaveLength(stored + 1);
    expect(all.at(-1)).toMatchObject({
      type: 'moderation.redacted',
      hourId: scene.hourId,
      causes: [scene.id],
      payload: { targetEventId: scene.id, lineIndex: 1, reason: 'reads as a claim about a real product', replacement: REDACTED_LINE },
    });
    // History is not rewritten: the scene is stored as it was.
    expect(await system.eventLog.getEvent(scene.id)).toEqual(scene);

    const after = await hourOf(system, scene.hourId);
    expect(after.rev).toBe(2);
    const lines = after.scenes.find((published) => published.id === scene.id)?.lines;
    expect(lines).toEqual([{ speakerId: scene.payload.lines[0]?.speakerId, text: scene.payload.lines[0]?.text }, { speakerId: scene.payload.lines[1]?.speakerId, text: REDACTED_LINE }]);
    // Nothing else in the hour changed.
    expect({ ...after, rev: 1, scenes: after.scenes.filter((published) => published.id !== scene.id) }).toEqual({ ...before, scenes: before.scenes.filter((published) => published.id !== scene.id) });
    expect((await system.published.getDay('2026-12-10'))?.hours).toEqual([{ hourId: '2026-12-10T12', rev: 1 }, { hourId: '2026-12-10T13', rev: 2 }, { hourId: '2026-12-10T14', rev: 1 }]);
    expect((await system.town.verifyReplay()).mismatches).toEqual([]);
  });

  it('withdraws every line of the scene when no line is named', async () => {
    const { system, scene } = await withScene();
    await system.broadcast.redact(system.context(), { eventId: scene.id, reason: 'withdrawn' });
    const lines = (await hourOf(system, scene.hourId)).scenes.find((published) => published.id === scene.id)?.lines ?? [];
    expect(lines).toHaveLength(scene.payload.lines.length);
    expect(lines.every((line) => line.text === REDACTED_LINE)).toBe(true);
    expect(lines.map((line) => line.speakerId)).toEqual(scene.payload.lines.map((line) => line.speakerId));
  });

  it('bumps the rev again for a second redaction, and not at all when nothing changes', async () => {
    const { system, scene } = await withScene();
    expect((await system.broadcast.redact(system.context(), { eventId: scene.id, reason: 'first', lineIndex: 0 })).rev).toBe(2);
    expect(await system.broadcast.republishHour(system.context(), scene.hourId)).toEqual({ rev: 2 });
    expect((await system.broadcast.redact(system.context(), { eventId: scene.id, reason: 'second', lineIndex: 1 })).rev).toBe(3);
    const lines = (await hourOf(system, scene.hourId)).scenes.find((published) => published.id === scene.id)?.lines ?? [];
    expect(lines.map((line) => line.text)).toEqual([REDACTED_LINE, REDACTED_LINE]);
  });

  it('stays withdrawn in the recap and in whatever is published later', async () => {
    const { system } = await withScene();
    const shown = (await system.published.getRecap())?.highlights[0];
    if (shown === undefined) throw new Error('the recap shows no scene');
    await system.broadcast.redact(system.context(), { eventId: shown.id, reason: 'withdrawn' });
    const inRecap = (await system.published.getRecap())?.highlights.find((scene) => scene.id === shown.id);
    expect(inRecap?.lines.every((line) => line.text === REDACTED_LINE)).toBe(true);
    system.wait(1);
    await system.run();
    await system.broadcast.broadcast(system.context(), { hours: [shown.hourId], paused: false });
    const later = (await system.published.getRecap())?.highlights.find((scene) => scene.id === shown.id);
    expect(later?.lines.every((line) => line.text === REDACTED_LINE)).toBe(true);
    expect((await hourOf(system, shown.hourId)).rev).toBe(2);
  });

  it('refuses what cannot be redacted', async () => {
    const { system, scene } = await withScene();
    const action = (await system.eventLog.readByHourRange(scene.hourId, scene.hourId)).find((event) => event.type === 'action.performed');
    const context = system.context();
    await expect(system.broadcast.redact(context, { eventId: 'f'.repeat(32), reason: 'x' })).rejects.toThrow(InvariantError);
    await expect(system.broadcast.redact(context, { eventId: action?.id ?? '', reason: 'x' })).rejects.toThrow(/only the lines of a narrated scene/);
    // Each is refused before anything is written, so they are tried at the same time.
    await Promise.all([-1, 2, 1.5, Number.NaN].map((lineIndex) => expect(system.broadcast.redact(context, { eventId: scene.id, reason: 'x', lineIndex })).rejects.toThrow(/no line with this index/)));
    expect((await hourOf(system, scene.hourId)).rev).toBe(1);
    expect(await system.eventLog.readByType('moderation.redacted', '2026-12-10T12', '2026-12-10T14')).toEqual([]);
  });
});

describe('what the viewer is told about an hour (9.4, 10.2)', () => {
  it('names the part of the day by the hours of the calendar rules', () => {
    const phases = Array.from({ length: 24 }, (_unused, hour) => phaseOf(rules, `2026-12-10T${String(hour).padStart(2, '0')}`));
    expect(phases.slice(0, 5)).toEqual(['night', 'night', 'night', 'night', 'night']);
    expect(phases.slice(5, 7)).toEqual(['dawn', 'dawn']);
    expect(phases[7]).toBe('day');
    expect(phases[17]).toBe('day');
    expect(phases.slice(18, 20)).toEqual(['dusk', 'dusk']);
    expect(phases.slice(20, 22)).toEqual(['evening', 'evening']);
    expect(phases.slice(22)).toEqual(['night', 'night']);
  });

  it('names the season by the month', () => {
    expect(['2026-01-15T12', '2026-04-15T12', '2026-07-15T12', '2026-10-15T12', '2026-12-15T12'].map((hourId) => seasonOf(rules, hourId))).toEqual(['winter', 'spring', 'summer', 'autumn', 'winter']);
  });

  it('gives each citizen one of four bodies, for life', () => {
    const variants = Array.from({ length: 200 }, (_unused, index) => bodyVariantOf(`house.line.${String(index)}`));
    expect(new Set(variants)).toEqual(new Set([0, 1, 2, 3]));
    expect(bodyVariantOf('oakhouse.ember.1')).toBe(bodyVariantOf('oakhouse.ember.1'));
  });
});
