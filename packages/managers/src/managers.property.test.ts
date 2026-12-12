// The required properties of the Town manager (MODELORA.md 11.3): P7 and P8.
// Each runs at least 200 times (tests/setup/fast-check.ts).
import type { StoredEvent } from '@modelora/contracts';
import { TownSystem, sampleCatalog } from '@modelora/testkit';
import { eachInOrder } from '@modelora/utilities';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { townManager } from './town/index.ts';

const PROPERTY_TIMEOUT = 300_000;

/** A small village keeps a run of the property short; the managers do the same work whatever its size. */
function village(size: number, town: { maxCatchUpHoursPerRun: number } = { maxCatchUpHoursPerRun: 6 }): TownSystem {
  const catalog = sampleCatalog(size);
  return new TownSystem({ catalog: () => catalog, town });
}

/** What an event is, without the order number the log gave it. */
const told = (events: readonly StoredEvent[]): unknown[] => events.map(({ id, hourId, at, type, causes, payload }) => ({ id, hourId, at, type, causes, payload }));

const villages = fc.record({
  size: fc.integer({ min: 3, max: 8 }),
  seed: fc.string({ minLength: 1, maxLength: 12 }),
});

describe('required properties of the Town manager (11.3)', () => {
  it(
    'P7 idempotent tick: running the Town manager twice for the same hour appends events once',
    async () => {
      await fc.assert(
        // Up to three hours late, one run lives every missing hour: a second run has nothing left to do.
        fc.asyncProperty(villages, fc.integer({ min: 0, max: 3 }), fc.boolean(), async ({ size, seed }, hoursLate, useModel) => {
          const system = village(size);
          await system.found(seed);
          system.wait(hoursLate);
          const context = system.context();

          const first = await system.town.liveMissingHours(context, { useModel });
          expect(first.hours).toHaveLength(hoursLate + 3);
          const events = await system.eventLog.readAfter(0, 1_000_000);
          const checkpoints = await system.eventLog.listCheckpoints();
          expect(events).toHaveLength(first.eventsWritten);

          // The same run again, and the same hours asked of a manager that knows nothing of the first.
          const again = await system.town.liveMissingHours(context, { useModel });
          const other = townManager(system.townConfig)({ eventLog: system.eventLog, rules: system.rules, simulating: system.simulating, narrating: system.narrating });
          const third = await other.liveMissingHours(context, { useModel });
          for (const report of [again, third]) expect(report).toMatchObject({ hours: [], eventsWritten: 0 });
          expect(await system.eventLog.readAfter(0, 1_000_000)).toEqual(events);
          expect(await system.eventLog.listCheckpoints()).toEqual(checkpoints);
          const ticks = await Promise.all(first.hours.map((hourId) => system.eventLog.getTick(hourId)));
          for (const [index, hourId] of first.hours.entries()) {
            const hour = events.filter((event) => event.hourId === hourId);
            expect(ticks[index]).toMatchObject({ status: 'completed', eventCount: hour.length });
            expect(new Set(hour.map((event) => event.id)).size).toBe(hour.length);
          }
        }),
      );
    },
    PROPERTY_TIMEOUT,
  );

  it(
    'P8 catch-up equivalence: simulating hours A to B in one run equals simulating them in separate runs',
    async () => {
      // How long each run comes after the one before, in hours.
      const gaps = fc.array(fc.integer({ min: 1, max: 4 }), { minLength: 1, maxLength: 4 });
      await fc.assert(
        fc.asyncProperty(villages, gaps, async ({ size, seed }, waits) => {
          const total = waits.reduce((sum, hours) => sum + hours, 0);
          // Templates alone tell the hours in both: which hours a model would tell depends on when the run is.
          const options = { useModel: false };

          const atOnce = village(size, { maxCatchUpHoursPerRun: 48 });
          await atOnce.found(seed);
          atOnce.wait(total);
          const one = await atOnce.town.liveMissingHours(atOnce.context(), options);

          const inRuns = village(size, { maxCatchUpHoursPerRun: 48 });
          await inRuns.found(seed);
          const hours = [...(await inRuns.town.liveMissingHours(inRuns.context(), options)).hours];
          // Each run comes after the one before it and lives from the village that run left.
          await eachInOrder(waits, async (wait) => {
            inRuns.wait(wait);
            hours.push(...(await inRuns.town.liveMissingHours(inRuns.context(), options)).hours);
          });

          expect(one.hours).toHaveLength(total + 3);
          expect(hours).toEqual(one.hours);
          expect(told(await inRuns.eventLog.readAfter(0, 1_000_000))).toEqual(told(await atOnce.eventLog.readAfter(0, 1_000_000)));
          expect(await inRuns.eventLog.listCheckpoints()).toEqual(await atOnce.eventLog.listCheckpoints());
          const replay = await inRuns.town.verifyReplay();
          expect(replay.mismatches).toEqual([]);
          expect(replay).toEqual(await atOnce.town.verifyReplay());
        }),
      );
    },
    PROPERTY_TIMEOUT,
  );
});
