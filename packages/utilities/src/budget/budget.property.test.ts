// P17 (MODELORA.md 11.3): for any sequence of requests, recorded usage never exceeds the configured limits.
import type { BudgetsConfig } from '@modelora/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { BudgetError } from '../errors/index.ts';
import { BudgetGuard } from './index.ts';

const DAY_MS = 86_400_000;
const MODELS = ['provider/small', 'provider/large'] as const;

const limits = fc.record({
  requestsPerModelPerDay: fc.integer({ min: 0, max: 12 }),
  tokensPerModelPerDay: fc.integer({ min: 0, max: 20_000 }),
  tokensPerRequest: fc.integer({ min: 1, max: 6000 }),
  minSecondsBetweenRequests: fc.integer({ min: 0, max: 120 }),
  requestTimeoutSeconds: fc.constant(30),
  charsPerToken: fc.constant(3.5),
  exhaustedBeforeHourAlerts: fc.constant(20),
}) satisfies fc.Arbitrary<BudgetsConfig>;

const step = fc.record({
  model: fc.constantFrom(...MODELS),
  /** Time that passes before this request is attempted. Sometimes long enough to cross midnight. */
  elapsedMs: fc.oneof(fc.integer({ min: 0, max: 200_000 }), fc.integer({ min: 0, max: 2 * DAY_MS })),
  estimatedTokens: fc.integer({ min: 0, max: 7000 }),
  /** What the provider reports, as a fraction of the per-request ceiling. */
  actualShare: fc.double({ min: 0, max: 1, noNaN: true }),
  /** An impatient caller that does not wait for the gap. */
  skipsWait: fc.boolean(),
});

describe('P17: the budget guard', () => {
  it('never records usage above the limits, and never lets two requests to a model be closer than the gap', () => {
    fc.assert(
      fc.property(limits, fc.array(step, { maxLength: 80 }), (config, steps) => {
        const guard = new BudgetGuard(config);
        const sentAt = new Map<string, number[]>();
        let now = Date.UTC(2026, 11, 22, 9);

        for (const request of steps) {
          now += request.elapsedMs;
          const verdict = guard.check(request.model, request.estimatedTokens, now);

          if (!verdict.allowed || (verdict.waitMs > 0 && request.skipsWait)) {
            // Sending anyway must be impossible.
            const before = guard.usage(request.model, now);
            expect(() => guard.begin(request.model, request.estimatedTokens, now)).toThrow(BudgetError);
            expect(guard.usage(request.model, now)).toEqual(before);
          } else {
            now += verdict.waitMs;
            const reservation = guard.begin(request.model, request.estimatedTokens, now);
            sentAt.set(request.model, [...(sentAt.get(request.model) ?? []), now]);
            const actual = Math.floor(request.actualShare * config.tokensPerRequest);
            expect(guard.settle(reservation, actual)).toEqual({ overrun: false });
          }

          for (const model of MODELS) {
            const used = guard.usage(model, now);
            expect(used.requests).toBeLessThanOrEqual(config.requestsPerModelPerDay);
            expect(used.tokens).toBeLessThanOrEqual(config.tokensPerModelPerDay);
          }
        }

        for (const times of sentAt.values()) {
          for (let index = 1; index < times.length; index += 1) {
            const gap = (times[index] ?? 0) - (times[index - 1] ?? 0);
            expect(gap).toBeGreaterThanOrEqual(config.minSecondsBetweenRequests * 1000);
          }
          // Requests per UTC day, counted independently of the guard.
          const perDay = new Map<number, number>();
          for (const time of times) perDay.set(Math.floor(time / DAY_MS), (perDay.get(Math.floor(time / DAY_MS)) ?? 0) + 1);
          for (const count of perDay.values()) expect(count).toBeLessThanOrEqual(config.requestsPerModelPerDay);
        }
      }),
    );
  });

  it('admits every request the limits leave room for', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 20 }), fc.integer({ min: 1, max: 500 }), (requests, tokensEach) => {
        const guard = new BudgetGuard({
          requestsPerModelPerDay: requests,
          tokensPerModelPerDay: requests * 500,
          tokensPerRequest: 500,
          minSecondsBetweenRequests: 30,
          requestTimeoutSeconds: 30,
          charsPerToken: 3.5,
          exhaustedBeforeHourAlerts: 20,
        });
        let now = Date.UTC(2026, 11, 22, 0);
        for (let index = 0; index < requests; index += 1) {
          const verdict = guard.check('provider/small', tokensEach, now);
          expect(verdict).toEqual({ allowed: true, waitMs: index === 0 ? 0 : 30_000 });
          now += index === 0 ? 0 : 30_000;
          guard.settle(guard.begin('provider/small', tokensEach, now), tokensEach);
        }
        expect(guard.usage('provider/small', now)).toEqual({ requests, tokens: requests * tokensEach });
        expect(guard.check('provider/small', tokensEach, now + 30_000)).toEqual({ allowed: false, limit: 'requests_per_day' });
      }),
    );
  });
});
