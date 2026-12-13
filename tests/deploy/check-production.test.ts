// The rules of scripts/check-production.ts: seven days unattended (S11.1) and sustainable storage (S11.3).
import { describe, expect, it } from 'vitest';

import { MAX_GAP_MS, PUBLISHED_ROWS_PER_RUN, WINDOW_HOURS, hourIdOf, projectedWrites, uptimeProblems, writesSoFar, type Run } from '../../scripts/check-production.ts';

const NOW = new Date('2026-12-20T13:30:00.000Z');
const HOUR_MS = 3_600_000;

/** The 168 hour ids that end with the current hour. */
function window(now = NOW): Set<string> {
  return new Set(Array.from({ length: WINDOW_HOURS }, (_unused, back) => hourIdOf(new Date(now.getTime() - back * HOUR_MS))));
}

/** A run at minute 7 of every hour of the window, each exiting 0. */
function hourlyRuns(now = NOW): Run[] {
  return Array.from({ length: WINDOW_HOURS }, (_unused, back) => ({ startedAt: `${hourIdOf(new Date(now.getTime() - back * HOUR_MS))}:07:00.000Z`, exitCode: 0 })).filter((run) => Date.parse(run.startedAt) <= now.getTime());
}

describe('seven days unattended (S11.1)', () => {
  it('passes a week of hours, all published, with a run every hour', () => {
    expect(uptimeProblems({ now: NOW, foundingHour: '2026-12-13T13', publishedHours: window(), runs: hourlyRuns() })).toEqual([]);
  });

  it('waits until the village is a week old', () => {
    expect(uptimeProblems({ now: new Date('2026-12-14T13:30:00.000Z'), foundingHour: '2026-12-13T13', publishedHours: new Set(), runs: [] })).toEqual(['the village is 24 hours old; 168 are needed']);
    expect(uptimeProblems({ now: NOW, foundingHour: null, publishedHours: new Set(), runs: [] })).toEqual(['the village is not founded']);
  });

  it('names an hour of the window that is not published', () => {
    const hours = window();
    hours.delete('2026-12-18T04');
    expect(uptimeProblems({ now: NOW, foundingHour: '2026-12-01T00', publishedHours: hours, runs: hourlyRuns() })).toEqual(['1 hour(s) of the window are not published, the first 2026-12-18T04']);
  });

  it('fails a run that exited 1, and allows one that exited 2', () => {
    const exitCodes: Readonly<Record<string, number>> = { '2026-12-17T09': 1, '2026-12-17T10': 2 };
    const runs = hourlyRuns().map((run) => ({ ...run, exitCode: exitCodes[run.startedAt.slice(0, 13)] ?? run.exitCode }));
    expect(uptimeProblems({ now: NOW, foundingHour: '2026-12-01T00', publishedHours: window(), runs })).toEqual(['1 run(s) exited 1, the first at 2026-12-17T09:07:00.000Z']);
  });

  it('fails a gap of over three hours between completed runs, and allows one of exactly three', () => {
    const without = (hours: readonly string[]): Run[] => hourlyRuns().filter((run) => !hours.some((hour) => run.startedAt.startsWith(hour)));
    expect(uptimeProblems({ now: NOW, foundingHour: '2026-12-01T00', publishedHours: window(), runs: without(['2026-12-16T03', '2026-12-16T04']) })).toEqual([]);
    expect(MAX_GAP_MS).toBe(3 * HOUR_MS);
    expect(uptimeProblems({ now: NOW, foundingHour: '2026-12-01T00', publishedHours: window(), runs: without(['2026-12-16T03', '2026-12-16T04', '2026-12-16T05']) })).toEqual([
      'the longest time without a completed run is 4.0 hours, over 3',
    ]);
  });

  it('counts a run that crashed as no run at all for the gaps', () => {
    const runs = hourlyRuns().map((run) => (['2026-12-16T03', '2026-12-16T04', '2026-12-16T05'].some((hour) => run.startedAt.startsWith(hour)) ? { ...run, exitCode: 1 } : run));
    expect(uptimeProblems({ now: NOW, foundingHour: '2026-12-01T00', publishedHours: window(), runs })).toEqual([
      '3 run(s) exited 1, the first at 2026-12-16T03:07:00.000Z',
      'the longest time without a completed run is 4.0 hours, over 3',
    ]);
  });

  it('fails a village whose runs stopped before now', () => {
    const runs = hourlyRuns().filter((run) => Date.parse(run.startedAt) < NOW.getTime() - 4 * HOUR_MS);
    expect(uptimeProblems({ now: NOW, foundingHour: '2026-12-01T00', publishedHours: window(), runs })).toEqual(['the longest time without a completed run is 4.4 hours, over 3']);
  });
});

describe('sustainable storage (S11.3)', () => {
  it('adds the exact counts to an upper bound for every table that is not counted exactly', () => {
    const month = { exact: 1000, runs: 10, hours: 12, modelRequests: 30, kvRows: 20, registryRows: 500 };
    expect(writesSoFar(month)).toBe(1000 + 10 * (PUBLISHED_ROWS_PER_RUN + 20) + 2 * 12 + 2 * 30 + 500);
  });

  it('projects the month from the share of it that has passed', () => {
    // Ten days of December's thirty-one have passed.
    expect(projectedWrites(1000, new Date('2026-12-11T00:00:00.000Z'))).toBe(3100);
    expect(projectedWrites(1000, new Date('2026-12-31T23:59:59.999Z'))).toBe(1001);
    // In the first minutes of a month, at least an hour is taken as passed, so nothing divides by nought.
    expect(projectedWrites(10, new Date('2026-12-01T00:00:01.000Z'))).toBe(7440);
  });
});
