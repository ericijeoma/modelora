// S5.8: degradations are accounted for in the run record, the village keeps living, and the exit
// code calls for the owner exactly when 12.2 says so.
import { ManualClock, loadConfig, mapInOrder } from '@modelora/utilities';
import { cannedReply, repoPath, sampleCatalog, shippedRules } from '@modelora/testkit';
import { describe, expect, it } from 'vitest';

import { composeFake } from './composition.ts';
import type { FakeAccess, TownSystem } from './composition.ts';
import { hourlyRun, mergeDegradations, runIdOf } from './run.ts';
import type { RunOutcome } from './run.ts';

const HOUR_MS = 3_600_000;
const config = loadConfig(repoPath('config'));

type Village = { system: TownSystem<FakeAccess>; clock: ManualClock; run: (options?: Parameters<typeof hourlyRun>[2]) => Promise<RunOutcome>; nextHour: () => void };

async function village(start = '2026-12-10T12:07:00.000Z', catalog: (now: Date) => ReturnType<typeof sampleCatalog> = () => sampleCatalog(12)): Promise<Village> {
  const clock = new ManualClock(start);
  const system = composeFake({ clock, config, rules: shippedRules(), feeds: { catalogSourceId: 'openrouter', headlineSourceId: 'hackernews', catalog, headlines: () => [], storyCounts: {} }, reply: cannedReply() });
  const context = { runId: 'found', now: clock.now() };
  const { cast } = await system.news.proposeFoundingCast(context);
  await system.town.found(context, { cast, seed: 'run-test' });
  let runs = 0;
  const run: Village['run'] = (options) => {
    runs += 1;
    return hourlyRun(system, { runId: runIdOf(clock.now(), `tick${String(runs)}`), now: clock.now() }, options);
  };
  return { system, clock, run, nextHour: () => { clock.advance(HOUR_MS); } };
}

describe('one run of the job (S5.8)', () => {
  it('reflects, lives and broadcasts, records the run and exits 0 when nothing is wrong', async () => {
    const { system, run } = await village();
    const outcome = await run({ gitCommit: 'abc1234' });
    expect(outcome.exitCode).toBe(0);
    expect(outcome.alerts).toEqual([]);
    expect(outcome.town.hours).toEqual(['2026-12-10T12', '2026-12-10T13', '2026-12-10T14']);
    expect(outcome.broadcast).toEqual({ hoursPublished: outcome.town.hours, status: 'live' });
    expect(outcome.record).toMatchObject({
      id: `tick1-2026-12-10T12-${String(Date.parse('2026-12-10T12:07:00.000Z'))}`,
      startedAt: '2026-12-10T12:07:00.000Z',
      hoursSimulated: 3,
      feedItems: { openrouter: 12, hackernews: 0 },
      holds: 0,
      eventsWritten: outcome.town.eventsWritten,
      degradations: [],
      exitCode: 0,
      gitCommit: 'abc1234',
    });
    expect(outcome.record.modelUsage['fake/model']?.requests).toBeGreaterThan(0);
    expect(await system.eventLog.recentRuns(5)).toEqual([outcome.record]);
    const health = await system.published.getHealth();
    expect(health?.models).toEqual([expect.objectContaining({ modelId: 'fake/model', requestBudget: config.budgets.requestsPerModelPerDay, tokenBudget: config.budgets.tokensPerModelPerDay, retired: false })]);
    expect(health?.feeds.map((feed) => feed.sourceId)).toEqual(['openrouter', 'hackernews']);
    expect(health?.versions.gitCommit).toBe('abc1234');
  });

  it('keeps the village living while a feed is down, and calls for the owner on the third run in a row', async () => {
    const { system, run, nextHour } = await village();
    system.feeds.fail('hackernews');
    // Four runs one after another, an hour apart: the third in a row is the one that calls for the owner.
    const codes = await mapInOrder([1, 2, 3, 4], async () => {
      const outcome = await run();
      // The tick is written whatever the feed does (12.2).
      expect(outcome.town.hours.length).toBeGreaterThan(0);
      expect(outcome.record.degradations).toEqual([{ dependency: 'feeds', target: 'hackernews', reason: expect.any(String) as string, count: 1 }]);
      nextHour();
      return outcome.exitCode;
    });
    expect(codes).toEqual([0, 0, 2, 2]);
    expect((await system.eventLog.recentRuns(1))[0]?.exitCode).toBe(2);
    // The status page shows the degradation (12.2).
    expect((await system.published.getHealth())?.degradations).toEqual([expect.objectContaining({ dependency: 'feeds', count: 4 })]);

    system.feeds.fail('hackernews', false);
    const recovered = await run();
    expect(recovered).toMatchObject({ exitCode: 0, alerts: [] });
    expect(recovered.record.degradations).toEqual([]);
  });

  it('exits 2 when the model budget runs out before 20:00 UTC, and 0 when it runs out later', async () => {
    const early = await village('2026-12-10T12:07:00.000Z');
    early.system.model.setMode('budget');
    const outcome = await early.run();
    expect(outcome.exitCode).toBe(2);
    expect(outcome.alerts.map((alert) => alert.condition)).toEqual(['budget_exhausted_early']);
    expect(outcome.town.hours).toHaveLength(3);
    expect(outcome.record.degradations).toEqual([{ dependency: 'model', target: 'fake/model', reason: 'budget:requests_per_day', count: expect.any(Number) as number }]);
    expect(outcome.record.degradations[0]?.count).toBeGreaterThan(1);

    const late = await village('2026-12-10T20:07:00.000Z');
    late.system.model.setMode('budget');
    expect(await late.run()).toMatchObject({ exitCode: 0, alerts: [] });
  });

  it('exits 2 while a hold waits for the owner', async () => {
    // Most of the catalog vanishes at 14:00: a glitch until the owner says otherwise.
    const { system, run, nextHour } = await village('2026-12-10T12:07:00.000Z', (now) => (now.toISOString() >= '2026-12-10T14:00' ? sampleCatalog(40).slice(0, 12) : sampleCatalog(40)));
    expect((await run()).exitCode).toBe(0);
    nextHour();
    expect((await run()).exitCode).toBe(0);
    nextHour();
    const held = await run();
    expect(held.exitCode).toBe(2);
    expect(held.alerts).toEqual([{ condition: 'hold_waiting', detail: '1 hold waiting for the owner' }]);
    expect(held.record.holds).toBe(1);
    expect(held.town.hours).toHaveLength(1);
    expect((await system.published.getHealth())?.holds).toHaveLength(1);
    // Nobody died of it.
    expect(await system.eventLog.readByType('citizen.died', '2026-12-10T12', '2026-12-10T20')).toEqual([]);
  });

  it('with --paused simulates nothing, fetches nothing and publishes the status paused', async () => {
    const { system, run } = await village();
    await run();
    const before = await system.eventLog.readAfter(0, 100_000);
    const calls = system.model.calls.length;
    const outcome = await run({ paused: true });
    expect(outcome).toMatchObject({ exitCode: 0, town: { hours: [] }, news: { feedItems: {} }, broadcast: { hoursPublished: [], status: 'paused' } });
    expect(await system.eventLog.readAfter(0, 100_000)).toEqual(before);
    expect(system.model.calls).toHaveLength(calls);
    expect((await system.published.getManifest())?.status).toBe('paused');
    expect(outcome.record).toMatchObject({ hoursSimulated: 0, eventsWritten: 0 });
  });

  it('honours the pause flag stored in the database as well', async () => {
    const { system, run } = await village();
    await system.eventLog.setPaused(true);
    expect(await run()).toMatchObject({ town: { hours: [] }, broadcast: { status: 'paused' } });
    await system.eventLog.setPaused(false);
    expect((await run()).broadcast.status).toBe('live');
  });

  it('tells every hour from templates when told not to use the model', async () => {
    const { system, run } = await village();
    await run({ useModel: false });
    expect(system.model.calls).toEqual([]);
  });
});

describe('degradation accounting', () => {
  it('counts the same trouble together and keeps different trouble apart', () => {
    const a = { dependency: 'model' as const, target: 'm', reason: 'http_429', count: 2 };
    const b = { dependency: 'feeds' as const, target: 'hackernews', reason: 'timeout', count: 1 };
    expect(mergeDegradations([[a, b], [a], [{ ...a, reason: 'timeout' }], []])).toEqual([{ ...a, count: 4 }, b, { ...a, reason: 'timeout' }]);
    expect(mergeDegradations([])).toEqual([]);
    expect(a.count).toBe(2);
  });
});
