import type { BudgetsConfig } from '@modelora/contracts';
import { describe, expect, it } from 'vitest';

import { BudgetError, InvariantError } from '../errors/index.ts';
import { BudgetGuard, estimateTokens } from './index.ts';

const LIMITS: BudgetsConfig = {
  requestsPerModelPerDay: 3,
  tokensPerModelPerDay: 2500,
  tokensPerRequest: 1000,
  minSecondsBetweenRequests: 30,
  requestTimeoutSeconds: 30,
  charsPerToken: 3.5,
  exhaustedBeforeHourAlerts: 20,
};
const DAY_MS = 86_400_000;
const NOON = Date.UTC(2026, 11, 22, 12);
const MODEL = 'provider/model-a';

describe('estimateTokens', () => {
  it('is the ceiling of characters over characters per token (8.5)', () => {
    expect(estimateTokens('', 3.5)).toBe(0);
    expect(estimateTokens('a', 3.5)).toBe(1);
    expect(estimateTokens('a'.repeat(7), 3.5)).toBe(2);
    expect(estimateTokens('a'.repeat(8), 3.5)).toBe(3);
    expect(estimateTokens('a'.repeat(21_000), 3.5)).toBe(6000);
    expect(estimateTokens('a'.repeat(10), 2)).toBe(5);
  });
});

describe('BudgetGuard (8.5)', () => {
  it('allows a first request at once and counts it', () => {
    const guard = new BudgetGuard(LIMITS);
    expect(guard.check(MODEL, 400, NOON)).toEqual({ allowed: true, waitMs: 0 });
    expect(guard.usage(MODEL, NOON)).toEqual({ requests: 0, tokens: 0 });
    const reservation = guard.begin(MODEL, 400, NOON);
    expect(reservation).toEqual({ modelId: MODEL, day: Math.floor(NOON / DAY_MS), reservedTokens: 1000 });
    expect(guard.usage(MODEL, NOON)).toEqual({ requests: 1, tokens: 0 });
    expect(guard.settle(reservation, 650)).toEqual({ overrun: false });
    expect(guard.usage(MODEL, NOON)).toEqual({ requests: 1, tokens: 650 });
  });

  it('refuses an estimate above the per-request ceiling, and allows one exactly at it', () => {
    const guard = new BudgetGuard(LIMITS);
    expect(guard.check(MODEL, 1001, NOON)).toEqual({ allowed: false, limit: 'tokens_per_request' });
    expect(guard.check(MODEL, 1000, NOON)).toEqual({ allowed: true, waitMs: 0 });
  });

  it('makes the caller wait out the minimum gap to the same model only', () => {
    const guard = new BudgetGuard(LIMITS);
    guard.settle(guard.begin(MODEL, 100, NOON), 100);
    expect(guard.check(MODEL, 100, NOON)).toEqual({ allowed: true, waitMs: 30_000 });
    expect(guard.check(MODEL, 100, NOON + 12_000)).toEqual({ allowed: true, waitMs: 18_000 });
    expect(guard.check(MODEL, 100, NOON + 29_999)).toEqual({ allowed: true, waitMs: 1 });
    expect(guard.check(MODEL, 100, NOON + 30_000)).toEqual({ allowed: true, waitMs: 0 });
    expect(guard.check(MODEL, 100, NOON + 90_000)).toEqual({ allowed: true, waitMs: 0 });
    expect(guard.check('provider/model-b', 100, NOON)).toEqual({ allowed: true, waitMs: 0 });
  });

  it('throws BudgetError from begin when the gap has not passed', () => {
    const guard = new BudgetGuard(LIMITS);
    guard.settle(guard.begin(MODEL, 100, NOON), 100);
    try {
      guard.begin(MODEL, 100, NOON + 1000);
      expect.unreachable();
    } catch (error) {
      if (!(error instanceof BudgetError)) throw error;
      expect(error.limit).toBe('min_gap');
      expect(error.modelId).toBe(MODEL);
      expect(error.context).toMatchObject({ waitMs: 29_000 });
    }
    expect(guard.usage(MODEL, NOON)).toEqual({ requests: 1, tokens: 100 });
  });

  it('refuses the request after the daily request limit, and says which limit', () => {
    const guard = new BudgetGuard({ ...LIMITS, tokensPerModelPerDay: 1_000_000 });
    for (let index = 0; index < 3; index += 1) {
      const at = NOON + index * 30_000;
      expect(guard.check(MODEL, 10, at)).toEqual({ allowed: true, waitMs: 0 });
      guard.settle(guard.begin(MODEL, 10, at), 10);
    }
    const later = NOON + 600_000;
    expect(guard.check(MODEL, 10, later)).toEqual({ allowed: false, limit: 'requests_per_day' });
    expect(guard.exhausted(MODEL, later)).toBe(true);
    try {
      guard.begin(MODEL, 10, later);
      expect.unreachable();
    } catch (error) {
      if (!(error instanceof BudgetError)) throw error;
      expect(error.limit).toBe('requests_per_day');
      expect(error.context).toMatchObject({ estimatedTokens: 10 });
    }
    expect(guard.usage(MODEL, later)).toEqual({ requests: 3, tokens: 30 });
  });

  it('refuses a request that could push the day past its token limit', () => {
    const guard = new BudgetGuard({ ...LIMITS, requestsPerModelPerDay: 100 });
    guard.settle(guard.begin(MODEL, 10, NOON), 900);
    guard.settle(guard.begin(MODEL, 10, NOON + 30_000), 600);
    // 1500 used: one more request could use up to 1000, and 2500 is still inside the limit.
    expect(guard.check(MODEL, 10, NOON + 60_000)).toEqual({ allowed: true, waitMs: 0 });
    guard.settle(guard.begin(MODEL, 10, NOON + 60_000), 1);
    // 1501 used: one more could reach 2501.
    expect(guard.check(MODEL, 10, NOON + 90_000)).toEqual({ allowed: false, limit: 'tokens_per_day' });
    expect(guard.exhausted(MODEL, NOON + 90_000)).toBe(true);
    expect(guard.exhausted('provider/model-b', NOON + 90_000)).toBe(false);
  });

  it('counts tokens still in flight as if they will use the full ceiling', () => {
    const guard = new BudgetGuard({ ...LIMITS, requestsPerModelPerDay: 100, minSecondsBetweenRequests: 0 });
    const first = guard.begin(MODEL, 10, NOON);
    const second = guard.begin(MODEL, 10, NOON);
    expect(guard.check(MODEL, 10, NOON)).toEqual({ allowed: false, limit: 'tokens_per_day' });
    guard.settle(first, 200);
    expect(guard.check(MODEL, 10, NOON)).toEqual({ allowed: true, waitMs: 0 });
    guard.settle(second, 200);
    expect(guard.usage(MODEL, NOON)).toEqual({ requests: 2, tokens: 400 });
  });

  it('starts a fresh count on the next UTC day, and keeps days apart', () => {
    const guard = new BudgetGuard(LIMITS);
    const lateNight = Date.UTC(2026, 11, 22, 23, 59, 50);
    const reservation = guard.begin(MODEL, 10, lateNight);
    const nextDay = Date.UTC(2026, 11, 23, 0, 0, 20);
    guard.settle(reservation, 700);
    expect(guard.usage(MODEL, lateNight)).toEqual({ requests: 1, tokens: 700 });
    expect(guard.usage(MODEL, nextDay)).toEqual({ requests: 0, tokens: 0 });
    // The gap still applies across midnight.
    expect(guard.check(MODEL, 10, nextDay)).toEqual({ allowed: true, waitMs: 0 });
    expect(guard.check(MODEL, 10, Date.UTC(2026, 11, 23, 0, 0, 5))).toEqual({ allowed: true, waitMs: 15_000 });
    expect(guard.usage(MODEL, Date.UTC(2026, 11, 22, 0, 0, 0))).toEqual({ requests: 1, tokens: 700 });
    expect(guard.usage(MODEL, Date.UTC(2026, 11, 21, 23, 59, 59, 999))).toEqual({ requests: 0, tokens: 0 });
  });

  it('records the truth and reports an overrun when the provider used more than the ceiling', () => {
    const guard = new BudgetGuard(LIMITS);
    expect(guard.settle(guard.begin(MODEL, 10, NOON), 1000)).toEqual({ overrun: false });
    expect(guard.settle(guard.begin(MODEL, 10, NOON + 30_000), 1001)).toEqual({ overrun: true });
    expect(guard.usage(MODEL, NOON)).toEqual({ requests: 2, tokens: 2001 });
  });

  it('counts a request that failed before any reply as a request with no tokens', () => {
    const guard = new BudgetGuard(LIMITS);
    guard.settle(guard.begin(MODEL, 10, NOON), 0);
    expect(guard.usage(MODEL, NOON)).toEqual({ requests: 1, tokens: 0 });
  });

  it('continues from usage restored from storage', () => {
    const guard = new BudgetGuard(LIMITS);
    guard.restore(MODEL, NOON, { requests: 2, tokens: 1400 }, NOON - 10_000);
    expect(guard.usage(MODEL, NOON)).toEqual({ requests: 2, tokens: 1400 });
    expect(guard.check(MODEL, 10, NOON)).toEqual({ allowed: true, waitMs: 20_000 });
    guard.settle(guard.begin(MODEL, 10, NOON + 20_000), 100);
    expect(guard.check(MODEL, 10, NOON + 60_000)).toEqual({ allowed: false, limit: 'requests_per_day' });

    const noGap = new BudgetGuard(LIMITS);
    noGap.restore(MODEL, NOON, { requests: 1, tokens: 0 }, null);
    expect(noGap.check(MODEL, 10, NOON)).toEqual({ allowed: true, waitMs: 0 });
  });

  it('treats misuse as a bug', () => {
    const guard = new BudgetGuard(LIMITS);
    const reservation = guard.begin(MODEL, 10, NOON);
    expect(() => guard.settle(reservation, -1)).toThrow(InvariantError);
    expect(() => guard.settle(reservation, 1.5)).toThrow(InvariantError);
    guard.settle(reservation, 5);
    expect(() => guard.settle(reservation, 5)).toThrow('a reservation can be settled once');
    expect(() => guard.settle({ modelId: 'never/begun', day: 1, reservedTokens: 1000 }, 5)).toThrow(InvariantError);
    expect(() => guard.check(MODEL, Number.NaN, NOON)).toThrow(InvariantError);
    expect(() => guard.check(MODEL, -1, NOON)).toThrow(InvariantError);
    expect(() => guard.restore(MODEL, NOON, { requests: -1, tokens: 0 }, null)).toThrow(InvariantError);
    expect(() => guard.restore(MODEL, NOON, { requests: 1.5, tokens: 0 }, null)).toThrow(InvariantError);
    expect(() => guard.restore(MODEL, NOON, { requests: 0, tokens: -1 }, null)).toThrow(InvariantError);
    expect(() => guard.restore(MODEL, NOON, { requests: 0, tokens: 0.5 }, null)).toThrow(InvariantError);
    expect(guard.usage(MODEL, NOON)).toEqual({ requests: 1, tokens: 5 });
  });

  it('allows nothing when a limit is zero', () => {
    expect(new BudgetGuard({ ...LIMITS, requestsPerModelPerDay: 0 }).check(MODEL, 1, NOON)).toEqual({ allowed: false, limit: 'requests_per_day' });
    expect(new BudgetGuard({ ...LIMITS, tokensPerModelPerDay: 0 }).check(MODEL, 1, NOON)).toEqual({ allowed: false, limit: 'tokens_per_day' });
  });
});
