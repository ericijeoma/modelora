/**
 * The contract of the Event log access (MODELORA.md 11.1): one suite, run against the real
 * implementation and its fake twin, so the two are proved to behave the same.
 */
import type { EventLogAccess, HourId, NewEvent, RunRecord, StoredEvent } from '@modelora/contracts';
import { ContractError, InvariantError } from '@modelora/utilities';
import type { ManualClock } from '@modelora/utilities';
import { describe, expect, it } from 'vitest';

import { sampleActionEvent, sampleHash, sampleState } from '../samples.ts';

export type EventLogHarness = { log: EventLogAccess; clock: ManualClock };

const HOUR_1: HourId = '2026-12-22T14';
const HOUR_2: HourId = '2026-12-22T15';
const HOUR_3: HourId = '2026-12-22T16';

function event(hourId: HourId, index: number): NewEvent {
  return sampleActionEvent({
    id: sampleHash(0x1000 + Number(hourId.slice(-2)) * 16 + index),
    hourId,
    at: `${hourId}:${String(index).padStart(2, '0')}Z`,
  });
}

/** What the assertions compare of a stored event: its id, its hour, its sequence number, or the event as it was written. */
const idOf = (item: { id: string }): string => item.id;
const hourIdOf = (item: { hourId: HourId }): HourId => item.hourId;
const seqOf = (item: { seq: number }): number => item.seq;
const asWritten = ({ seq: _seq, ...rest }: StoredEvent): NewEvent => rest;
const ascending = (a: number, b: number): number => a - b;

function run(id: string, startedAt: string): RunRecord {
  return {
    id,
    startedAt,
    endedAt: startedAt,
    hoursSimulated: 1,
    feedItems: { hackernews: 12 },
    signalsByKind: { praise: 2 },
    itemsRejected: 1,
    holds: 0,
    eventsWritten: 40,
    modelUsage: { 'openai/gpt-oss-20b': { requests: 1, tokens: 900 } },
    degradations: [{ dependency: 'feeds', target: 'hackernews', reason: 'timeout', count: 1 }],
    exitCode: 0,
    gitCommit: null,
  };
}

/** Registers the suite. `make` returns a fresh, empty log and the clock it reads. */
export function eventLogContract(name: string, make: () => Promise<EventLogHarness>): void {
  /** A log holding three hours: two events, one, and two. */
  async function filled(): Promise<EventLogAccess> {
    const { log } = await make();
    await log.writeTick({ hourId: HOUR_1, seed: 's1', events: [event(HOUR_1, 0), event(HOUR_1, 1)] });
    await log.writeTick({ hourId: HOUR_2, seed: 's2', events: [event(HOUR_2, 0)] });
    await log.writeTick({ hourId: HOUR_3, seed: 's3', events: [event(HOUR_3, 0), event(HOUR_3, 1)] });
    return log;
  }

  describe(`event log contract: ${name}`, () => {
    describe('ticks', () => {
      it('writes a tick whole: its events in order with rising sequence numbers, and its completed row', async () => {
        const { log, clock } = await make();
        const events = [event(HOUR_1, 0), event(HOUR_1, 1), event(HOUR_1, 2)];
        expect(await log.writeTick({ hourId: HOUR_1, seed: 'seed-1', events })).toEqual({ written: true, eventCount: 3 });

        const stored = await log.readByHourRange(HOUR_1, HOUR_1);
        expect(stored.map(idOf)).toEqual(events.map(idOf));
        expect(stored.map(asWritten)).toEqual(events);
        const sequence = stored.map(seqOf);
        expect(sequence).toEqual([...sequence].sort(ascending));
        expect(new Set(sequence).size).toBe(3);

        expect(await log.getTick(HOUR_1)).toEqual({
          hourId: HOUR_1,
          status: 'completed',
          seed: 'seed-1',
          eventCount: 3,
          startedAt: clock.now().toISOString(),
          completedAt: clock.now().toISOString(),
        });
      });

      it('writes the same tick once, however often it is written (S3.2)', async () => {
        const { log } = await make();
        const tick = { hourId: HOUR_1, seed: 'seed-1', events: [event(HOUR_1, 0), event(HOUR_1, 1)] };
        expect(await log.writeTick(tick)).toEqual({ written: true, eventCount: 2 });
        expect(await log.writeTick(tick)).toEqual({ written: false, eventCount: 2 });
        expect(await log.writeTick({ ...tick, events: [event(HOUR_1, 5)] })).toEqual({ written: false, eventCount: 2 });
        expect(await log.readByHourRange(HOUR_1, HOUR_1)).toHaveLength(2);
        expect((await log.counts('2026-12')).eventRows).toBe(2);
      });

      it('begins a tick, then completes it, keeping the time it began', async () => {
        const { log, clock } = await make();
        const begunAt = clock.now().toISOString();
        expect(await log.beginTick({ hourId: HOUR_1, seed: 'seed-1' })).toEqual({
          hourId: HOUR_1,
          status: 'started',
          seed: 'seed-1',
          eventCount: 0,
          startedAt: begunAt,
          completedAt: null,
        });
        expect(await log.latestCompletedTick()).toBeNull();

        clock.advance(90_000);
        expect((await log.beginTick({ hourId: HOUR_1, seed: 'seed-1' })).startedAt).toBe(begunAt);

        await log.writeTick({ hourId: HOUR_1, seed: 'seed-1', events: [event(HOUR_1, 0)] });
        expect(await log.getTick(HOUR_1)).toEqual({
          hourId: HOUR_1,
          status: 'completed',
          seed: 'seed-1',
          eventCount: 1,
          startedAt: begunAt,
          completedAt: clock.now().toISOString(),
        });
        expect((await log.beginTick({ hourId: HOUR_1, seed: 'seed-1' })).status).toBe('completed');
      });

      it('refuses a different seed for a tick that already has one', async () => {
        const { log } = await make();
        await log.beginTick({ hourId: HOUR_1, seed: 'seed-1' });
        await expect(log.beginTick({ hourId: HOUR_1, seed: 'other' })).rejects.toThrow(InvariantError);
        await expect(log.writeTick({ hourId: HOUR_1, seed: 'other', events: [] })).rejects.toThrow(InvariantError);
        expect((await log.getTick(HOUR_1))?.status).toBe('started');
      });

      it('stores nothing of a tick when one of its events is invalid or belongs to another hour', async () => {
        const { log } = await make();
        const invalid: NewEvent = { ...event(HOUR_1, 1), causes: ['not-a-hash'] };
        await expect(log.writeTick({ hourId: HOUR_1, seed: 's', events: [event(HOUR_1, 0), invalid] })).rejects.toThrow(ContractError);
        await expect(log.writeTick({ hourId: HOUR_1, seed: 's', events: [event(HOUR_1, 0), event(HOUR_2, 1)] })).rejects.toThrow(InvariantError);
        await expect(log.writeTick({ hourId: HOUR_1, seed: 's', events: [event(HOUR_1, 0), event(HOUR_1, 0)] })).rejects.toThrow(InvariantError);
        expect(await log.readByHourRange(HOUR_1, HOUR_2)).toEqual([]);
        expect(await log.getTick(HOUR_1)).toBeNull();
      });

      it('stores nothing of a tick when one of its events is already in the log', async () => {
        const { log } = await make();
        await log.appendOutsideTick([event(HOUR_1, 3)]);
        await expect(log.writeTick({ hourId: HOUR_1, seed: 's', events: [event(HOUR_1, 0), event(HOUR_1, 3)] })).rejects.toThrow(ContractError);
        expect((await log.readByHourRange(HOUR_1, HOUR_1)).map(idOf)).toEqual([event(HOUR_1, 3).id]);
        expect(await log.getTick(HOUR_1)).toBeNull();
      });

      it('reports the newest completed tick', async () => {
        const { log } = await make();
        expect(await log.latestCompletedTick()).toBeNull();
        await log.writeTick({ hourId: HOUR_2, seed: 's2', events: [] });
        await log.writeTick({ hourId: HOUR_1, seed: 's1', events: [] });
        await log.beginTick({ hourId: HOUR_3, seed: 's3' });
        expect((await log.latestCompletedTick())?.hourId).toBe(HOUR_2);
        expect(await log.getTick('2026-12-23T00')).toBeNull();
      });
    });

    describe('events outside a tick', () => {
      it('appends once, skipping events that are already stored', async () => {
        const { log } = await make();
        expect(await log.appendOutsideTick([])).toEqual({ appended: 0 });
        expect(await log.appendOutsideTick([event(HOUR_1, 0), event(HOUR_1, 1)])).toEqual({ appended: 2 });
        expect(await log.appendOutsideTick([event(HOUR_1, 1), event(HOUR_1, 2)])).toEqual({ appended: 1 });
        expect(await log.readByHourRange(HOUR_1, HOUR_1)).toHaveLength(3);
      });

      it('refuses an invalid event and a batch that repeats an id', async () => {
        const { log } = await make();
        await expect(log.appendOutsideTick([{ ...event(HOUR_1, 0), schemaVersion: 0 }])).rejects.toThrow(ContractError);
        await expect(log.appendOutsideTick([event(HOUR_1, 0), event(HOUR_1, 0)])).rejects.toThrow(InvariantError);
        expect(await log.readByHourRange(HOUR_1, HOUR_1)).toEqual([]);
      });
    });

    describe('reading', () => {
      it('reads by hour range, both ends included, in log order', async () => {
        const log = await filled();
        expect((await log.readByHourRange(HOUR_1, HOUR_3)).map(hourIdOf)).toEqual([HOUR_1, HOUR_1, HOUR_2, HOUR_3, HOUR_3]);
        expect((await log.readByHourRange(HOUR_2, HOUR_3)).map(hourIdOf)).toEqual([HOUR_2, HOUR_3, HOUR_3]);
        expect((await log.readByHourRange(HOUR_2, HOUR_2)).map(idOf)).toEqual([event(HOUR_2, 0).id]);
        expect(await log.readByHourRange(HOUR_3, HOUR_1)).toEqual([]);
        expect(await log.readByHourRange('2027-01-01T00', '2027-01-02T00')).toEqual([]);
      });

      it('reads after a sequence number, up to a limit', async () => {
        const log = await filled();
        const all = await log.readAfter(0, 100);
        expect(all).toHaveLength(5);
        const third = all[2];
        if (third === undefined) throw new Error('expected five events');
        expect((await log.readAfter(third.seq, 100)).map(idOf)).toEqual(all.slice(3).map(idOf));
        expect((await log.readAfter(0, 2)).map(idOf)).toEqual(all.slice(0, 2).map(idOf));
        expect(await log.readAfter(0, 0)).toEqual([]);
        expect(await log.readAfter(all.at(-1)?.seq ?? 0, 10)).toEqual([]);
        await expect(log.readAfter(0, -1)).rejects.toThrow(InvariantError);
        await expect(log.readAfter(0, 1.5)).rejects.toThrow(InvariantError);
      });

      it('reads by type and by id', async () => {
        const log = await filled();
        expect(await log.readByType('action.performed', HOUR_1, HOUR_2)).toHaveLength(3);
        expect(await log.readByType('citizen.died', HOUR_1, HOUR_3)).toEqual([]);
        const found = await log.getEvent(event(HOUR_2, 0).id);
        expect(found?.hourId).toBe(HOUR_2);
        expect(found?.payload).toEqual(event(HOUR_2, 0).payload);
        expect(await log.getEvent(sampleHash(0xdead))).toBeNull();
      });

      it('counts rows in the log and rows written in a month', async () => {
        const log = await filled();
        await log.recordRun(run('run-1', '2026-12-22T14:07:00.000Z'));
        // 5 events, 3 ticks and 1 run were written in December 2026.
        expect(await log.counts('2026-12')).toEqual({ eventRows: 5, rowsWrittenThisMonth: 9 });
        expect(await log.counts('2026-11')).toEqual({ eventRows: 5, rowsWrittenThisMonth: 0 });
        await expect(log.counts('2026-13')).rejects.toThrow(ContractError);
      });
    });

    describe('founding, flags and checkpoints', () => {
      it('founds the village once, with the genesis state as the first checkpoint', async () => {
        const { log } = await make();
        expect(await log.getFounding()).toBeNull();
        const genesis = { hourId: HOUR_1, state: sampleState(), stateHash: sampleHash(0xa1) };
        await log.found({ hour: HOUR_1, seed: 'founding-seed' }, genesis);
        expect(await log.getFounding()).toEqual({ hour: HOUR_1, seed: 'founding-seed' });
        expect(await log.loadCheckpoint(HOUR_1)).toEqual(genesis);

        await expect(log.found({ hour: HOUR_2, seed: 'again' }, { ...genesis, hourId: HOUR_2 })).rejects.toThrow(InvariantError);
        expect(await log.getFounding()).toEqual({ hour: HOUR_1, seed: 'founding-seed' });
        expect(await log.listCheckpoints()).toEqual([{ hourId: HOUR_1, stateHash: sampleHash(0xa1) }]);
      });

      it('refuses a founding whose genesis state is not a valid state', async () => {
        const { log } = await make();
        const broken = { hourId: HOUR_1, state: { ...sampleState(), citizens: 'none' }, stateHash: sampleHash(0xa1) };
        await expect(log.found({ hour: HOUR_1, seed: 's' }, broken as never)).rejects.toThrow(ContractError);
        expect(await log.getFounding()).toBeNull();
        expect(await log.listCheckpoints()).toEqual([]);
      });

      it('remembers the paused flag', async () => {
        const { log } = await make();
        expect(await log.isPaused()).toBe(false);
        await log.setPaused(true);
        expect(await log.isPaused()).toBe(true);
        await log.setPaused(false);
        expect(await log.isPaused()).toBe(false);
      });

      it('saves checkpoints and loads the newest at or before an hour', async () => {
        const { log } = await make();
        expect(await log.loadCheckpoint(HOUR_3)).toBeNull();
        const first = { hourId: HOUR_1, state: sampleState(), stateHash: sampleHash(0xb1) };
        const third = { hourId: HOUR_3, state: sampleState({ townMood: 'festive' }), stateHash: sampleHash(0xb3) };
        await log.saveCheckpoint(third);
        await log.saveCheckpoint(first);

        expect(await log.loadCheckpoint(HOUR_1)).toEqual(first);
        expect(await log.loadCheckpoint(HOUR_2)).toEqual(first);
        expect(await log.loadCheckpoint(HOUR_3)).toEqual(third);
        expect(await log.loadCheckpoint('2027-01-01T00')).toEqual(third);
        expect(await log.loadCheckpoint('2026-12-22T13')).toBeNull();
        expect(await log.listCheckpoints()).toEqual([
          { hourId: HOUR_1, stateHash: sampleHash(0xb1) },
          { hourId: HOUR_3, stateHash: sampleHash(0xb3) },
        ]);
      });

      it('accepts the same checkpoint twice, and refuses a different state for the same hour', async () => {
        const { log } = await make();
        const checkpoint = { hourId: HOUR_1, state: sampleState(), stateHash: sampleHash(0xb1) };
        await log.saveCheckpoint(checkpoint);
        await log.saveCheckpoint(checkpoint);
        await expect(log.saveCheckpoint({ ...checkpoint, stateHash: sampleHash(0xb2) })).rejects.toThrow(InvariantError);
        await expect(log.saveCheckpoint({ ...checkpoint, hourId: 'yesterday' })).rejects.toThrow(ContractError);
        expect(await log.listCheckpoints()).toEqual([{ hourId: HOUR_1, stateHash: sampleHash(0xb1) }]);
      });
    });

    describe('run records', () => {
      it('records runs and returns the newest first, up to a limit', async () => {
        const { log } = await make();
        expect(await log.recentRuns(24)).toEqual([]);
        const first = run('run-a', '2026-12-22T14:07:00.000Z');
        const second = { ...run('run-b', '2026-12-22T15:07:00.000Z'), exitCode: 2 as const, gitCommit: 'abc1234' };
        const third = run('run-c', '2026-12-22T16:07:00.000Z');
        await log.recordRun(second);
        await log.recordRun(first);
        await log.recordRun(third);

        expect(await log.recentRuns(24)).toEqual([third, second, first]);
        expect(await log.recentRuns(2)).toEqual([third, second]);
        expect(await log.recentRuns(0)).toEqual([]);
        await expect(log.recentRuns(-1)).rejects.toThrow(InvariantError);
      });

      it('refuses the same run id twice and a malformed record', async () => {
        const { log } = await make();
        await log.recordRun(run('run-a', '2026-12-22T14:07:00.000Z'));
        await expect(log.recordRun(run('run-a', '2026-12-22T15:07:00.000Z'))).rejects.toThrow(ContractError);
        await expect(log.recordRun({ ...run('run-b', '2026-12-22T15:07:00.000Z'), exitCode: 3 as never })).rejects.toThrow(ContractError);
        expect(await log.recentRuns(24)).toHaveLength(1);
      });
    });
  });
}
