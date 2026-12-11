/**
 * The Budget guard (MODELORA.md 8.5): the binding limits on model use.
 *
 * Usage is counted per model per UTC day. A request is admitted only if, after it, the day's
 * requests and tokens cannot exceed the configured limits, and only once the minimum gap since the
 * last request to the same model has passed. Because tokens are known only when the reply arrives,
 * admission reserves the per-request ceiling; the reply then replaces the reservation with the
 * real count.
 *
 * The guard is plain arithmetic over numbers it is given: it reads no clock and stores nothing.
 * The Model access loads it from `llm_usage`, and saves what it records.
 */
import type { BudgetsConfig } from '@modelora/contracts';

import { BudgetError } from '../errors/index.ts';
import { invariant } from '../invariant/index.ts';

const MS_PER_DAY = 86_400_000;

export type BudgetLimitName = 'requests_per_day' | 'tokens_per_day' | 'tokens_per_request';

export type BudgetVerdict =
  /** The request may be sent after waiting `waitMs` (0 when it may go now). */
  | { allowed: true; waitMs: number }
  | { allowed: false; limit: BudgetLimitName };

/** What one model has used in one UTC day. */
export type DayUsage = { requests: number; tokens: number };

/** Proof that a request was admitted. Hand it back with the real token count. */
export type Reservation = { readonly modelId: string; readonly day: number; readonly reservedTokens: number };

type ModelDay = DayUsage & { reservedTokens: number };

/** The token estimate used before a call: `ceil(characters / charsPerToken)` (8.5). */
export function estimateTokens(text: string, charsPerToken: number): number {
  return Math.ceil(text.length / charsPerToken);
}

/** The UTC day number of an instant given in milliseconds. */
function dayOf(nowMs: number): number {
  return Math.floor(nowMs / MS_PER_DAY);
}

export class BudgetGuard {
  readonly #limits: BudgetsConfig;
  readonly #days = new Map<string, ModelDay>();
  readonly #lastRequestMs = new Map<string, number>();

  constructor(limits: BudgetsConfig) {
    this.#limits = limits;
  }

  /** Loads what was already used, for example from `llm_usage` at the start of a run. */
  restore(modelId: string, atMs: number, usage: DayUsage, lastRequestMs: number | null): void {
    invariant(Number.isInteger(usage.requests) && usage.requests >= 0, 'restored requests must be a count', { modelId });
    invariant(Number.isInteger(usage.tokens) && usage.tokens >= 0, 'restored tokens must be a count', { modelId });
    this.#days.set(this.#key(modelId, dayOf(atMs)), { ...usage, reservedTokens: 0 });
    if (lastRequestMs !== null) this.#lastRequestMs.set(modelId, lastRequestMs);
  }

  /** Whether a request of the estimated size may be sent now. Changes nothing. */
  check(modelId: string, estimatedTokens: number, nowMs: number): BudgetVerdict {
    invariant(Number.isFinite(estimatedTokens) && estimatedTokens >= 0, 'the token estimate must be a finite count', {
      modelId,
    });
    if (estimatedTokens > this.#limits.tokensPerRequest) return { allowed: false, limit: 'tokens_per_request' };
    const used = this.#day(modelId, dayOf(nowMs));
    if (used.requests + 1 > this.#limits.requestsPerModelPerDay) return { allowed: false, limit: 'requests_per_day' };
    if (used.tokens + used.reservedTokens + this.#limits.tokensPerRequest > this.#limits.tokensPerModelPerDay) {
      return { allowed: false, limit: 'tokens_per_day' };
    }
    const last = this.#lastRequestMs.get(modelId);
    const gapMs = this.#limits.minSecondsBetweenRequests * 1000;
    const waitMs = last === undefined ? 0 : Math.max(0, last + gapMs - nowMs);
    return { allowed: true, waitMs };
  }

  /**
   * Counts a request that is about to be sent. Throws `BudgetError` if `check` would refuse it or
   * the minimum gap has not passed: sending anyway would break a binding limit.
   */
  begin(modelId: string, estimatedTokens: number, nowMs: number): Reservation {
    const verdict = this.check(modelId, estimatedTokens, nowMs);
    if (!verdict.allowed) throw new BudgetError(modelId, verdict.limit, { estimatedTokens });
    if (verdict.waitMs > 0) throw new BudgetError(modelId, 'min_gap', { waitMs: verdict.waitMs });
    const day = dayOf(nowMs);
    const used = this.#day(modelId, day);
    const reservedTokens = this.#limits.tokensPerRequest;
    this.#days.set(this.#key(modelId, day), {
      requests: used.requests + 1,
      tokens: used.tokens,
      reservedTokens: used.reservedTokens + reservedTokens,
    });
    this.#lastRequestMs.set(modelId, nowMs);
    return { modelId, day, reservedTokens };
  }

  /**
   * Records what a request really used (0 when it failed before any reply). The tokens count
   * against the day the request began. Returns `overrun: true` when the provider reported more
   * than the per-request ceiling: the truth is still recorded, and the caller reports it.
   */
  settle(reservation: Reservation, actualTokens: number): { overrun: boolean } {
    invariant(Number.isInteger(actualTokens) && actualTokens >= 0, 'actual tokens must be a count', {
      modelId: reservation.modelId,
    });
    const key = this.#key(reservation.modelId, reservation.day);
    const used = this.#days.get(key);
    invariant(used !== undefined && used.reservedTokens >= reservation.reservedTokens, 'a reservation can be settled once', {
      modelId: reservation.modelId,
    });
    this.#days.set(key, {
      requests: used.requests,
      tokens: used.tokens + actualTokens,
      reservedTokens: used.reservedTokens - reservation.reservedTokens,
    });
    return { overrun: actualTokens > this.#limits.tokensPerRequest };
  }

  /** What a model has used in the UTC day of the given instant. */
  usage(modelId: string, nowMs: number): DayUsage {
    const { requests, tokens } = this.#day(modelId, dayOf(nowMs));
    return { requests, tokens };
  }

  /** True when no further request to this model can be admitted today, whatever its size. */
  exhausted(modelId: string, nowMs: number): boolean {
    const verdict = this.check(modelId, 0, nowMs);
    return !verdict.allowed;
  }

  #key(modelId: string, day: number): string {
    return `${String(day)}\u001f${modelId}`;
  }

  #day(modelId: string, day: number): ModelDay {
    return this.#days.get(this.#key(modelId, day)) ?? { requests: 0, tokens: 0, reservedTokens: 0 };
  }
}
