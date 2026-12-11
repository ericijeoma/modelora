// S5.8: one test per alert condition of 12.2, and the exit code that follows (12.3).
import type { Degradation } from '@modelora/contracts';
import { describe, expect, it } from 'vitest';

import { ALERT_CONDITIONS, alertsOf, exitCodeOf } from './alerts.ts';
import type { AlertInput } from './alerts.ts';

const feeds = (target = 'hackernews', reason = 'http_503'): Degradation => ({ dependency: 'feeds', target, reason, count: 1 });
const model = (reason: string, target = 'small/model'): Degradation => ({ dependency: 'model', target, reason, count: 1 });
const run = (...degradations: Degradation[]): { degradations: Degradation[] } => ({ degradations });

const input = (overrides: Partial<AlertInput> = {}): AlertInput => ({ now: new Date('2026-12-10T12:07:00.000Z'), degradations: [], earlierRuns: [], holdsOpen: 0, exhaustedBeforeHourAlerts: 20, ...overrides });
const conditions = (overrides: Partial<AlertInput>): string[] => alertsOf(input(overrides)).map((alert) => alert.condition);

describe('alert conditions (S5.8, 12.2)', () => {
  it('a quiet run alerts nobody and exits 0', () => {
    expect(alertsOf(input())).toEqual([]);
    expect(exitCodeOf([])).toBe(0);
    // A single degraded run is ordinary life: the fallback was used and the village went on.
    expect(alertsOf(input({ degradations: [feeds(), model('http_429')] }))).toEqual([]);
  });

  it('a dependency degraded for three runs in a row', () => {
    const three = alertsOf(input({ degradations: [feeds()], earlierRuns: [run(feeds('openrouter', 'timeout')), run(feeds())] }));
    expect(three).toEqual([{ condition: 'dependency_degraded', detail: 'feeds has been degraded for 3 runs in a row' }]);
    expect(exitCodeOf(three)).toBe(2);

    // Two in a row is not three; neither is three with a clean run among them, or with this run clean.
    expect(conditions({ degradations: [feeds()], earlierRuns: [run(feeds())] })).toEqual([]);
    expect(conditions({ degradations: [feeds()], earlierRuns: [run(), run(feeds())] })).toEqual([]);
    expect(conditions({ degradations: [feeds()], earlierRuns: [run(feeds()), run()] })).toEqual([]);
    expect(conditions({ degradations: [], earlierRuns: [run(feeds()), run(feeds())] })).toEqual([]);
    // It must be the same dependency all three times.
    expect(conditions({ degradations: [feeds()], earlierRuns: [run(model('timeout')), run(feeds())] })).toEqual([]);
    // Only the two runs just before count, however many are handed over.
    expect(conditions({ degradations: [feeds()], earlierRuns: [run(feeds()), run(), run(feeds()), run(feeds())] })).toEqual([]);
    expect(conditions({ degradations: [feeds()], earlierRuns: [run(feeds()), run(feeds()), run()] })).toEqual(['dependency_degraded']);
  });

  it('names each dependency that stayed degraded, once', () => {
    const both = [feeds(), feeds('openrouter'), model('timeout')];
    expect(alertsOf(input({ degradations: both, earlierRuns: [run(...both), run(...both)] })).map((alert) => alert.detail)).toEqual([
      'feeds has been degraded for 3 runs in a row',
      'model has been degraded for 3 runs in a row',
    ]);
  });

  it('a model newly marked retired', () => {
    const alerts = alertsOf(input({ degradations: [model('retired'), model('retired'), model('retired', 'other/model'), model('http_500', 'third/model')] }));
    expect(alerts).toEqual([
      { condition: 'model_retired', detail: 'other/model was marked retired' },
      { condition: 'model_retired', detail: 'small/model was marked retired' },
    ]);
    expect(exitCodeOf(alerts)).toBe(2);
    // A feed whose reason happens to read the same is not a model.
    expect(conditions({ degradations: [feeds('hackernews', 'retired')] })).toEqual([]);
  });

  it('a hold waiting for the owner', () => {
    expect(alertsOf(input({ holdsOpen: 1 }))).toEqual([{ condition: 'hold_waiting', detail: '1 hold waiting for the owner' }]);
    expect(alertsOf(input({ holdsOpen: 3 }))).toEqual([{ condition: 'hold_waiting', detail: '3 holds waiting for the owner' }]);
    expect(exitCodeOf(alertsOf(input({ holdsOpen: 1 })))).toBe(2);
    expect(conditions({ holdsOpen: 0 })).toEqual([]);
  });

  it('the budget exhausted before hour 20 UTC', () => {
    const spent = [model('budget:requests_per_day'), model('budget:tokens_per_day', 'large/model'), model('budget:requests_per_day')];
    const early = alertsOf(input({ now: new Date('2026-12-10T19:59:59.000Z'), degradations: spent }));
    expect(early).toEqual([{ condition: 'budget_exhausted_early', detail: 'the budget of large/model, small/model ran out before 20:00 UTC' }]);
    expect(exitCodeOf(early)).toBe(2);
    // From 20:00 UTC on, running out is expected: the day is nearly over.
    expect(conditions({ now: new Date('2026-12-10T20:00:00.000Z'), degradations: spent })).toEqual([]);
    expect(conditions({ now: new Date('2026-12-10T23:07:00.000Z'), degradations: spent })).toEqual([]);
    expect(conditions({ now: new Date('2026-12-10T00:07:00.000Z'), degradations: spent })).toEqual(['budget_exhausted_early']);
    expect(conditions({ now: new Date('2026-12-10T12:07:00.000Z'), degradations: spent, exhaustedBeforeHourAlerts: 12 })).toEqual([]);
    // Other trouble with the model is not the budget.
    expect(conditions({ degradations: [model('http_429'), feeds('hackernews', 'budget:requests_per_day')] })).toEqual([]);
  });

  it('reports every condition that holds, in a fixed order', () => {
    const everything = [feeds(), model('retired'), model('budget:requests_per_day')];
    expect(conditions({ degradations: everything, earlierRuns: [run(feeds()), run(feeds())], holdsOpen: 2 })).toEqual([...ALERT_CONDITIONS]);
  });
});
