import { describe, expect, it } from 'vitest';

import { InvariantError } from '../errors/index.ts';
import { inRange, invariant, must, unreachable } from './index.ts';

describe('invariant', () => {
  it('does nothing when the condition holds', () => {
    expect(() => invariant(true, 'never shown')).not.toThrow();
  });

  it('throws InvariantError with the message and context when it does not', () => {
    const attempt = (): void => invariant(false, 'energy below zero', { citizenId: 'a.b.1', energy: -3 });
    expect(attempt).toThrow(InvariantError);
    expect(attempt).toThrow('energy below zero');
    try {
      attempt();
      expect.unreachable();
    } catch (error) {
      if (!(error instanceof InvariantError)) throw error;
      expect(error.context).toEqual({ citizenId: 'a.b.1', energy: -3 });
    }
  });
});

describe('must', () => {
  it('returns values that are present, including falsy ones', () => {
    expect(must(0, 'missing')).toBe(0);
    expect(must('', 'missing')).toBe('');
    expect(must(false, 'missing')).toBe(false);
  });

  it('throws InvariantError with context for null and undefined', () => {
    expect(() => must(null, 'no home', { citizenId: 'x' })).toThrow('no home');
    expect(() => must(undefined, 'no home')).toThrow(InvariantError);
    try {
      must(null, 'no home', { citizenId: 'x' });
      expect.unreachable();
    } catch (error) {
      if (!(error instanceof InvariantError)) throw error;
      expect(error.context).toEqual({ citizenId: 'x' });
    }
  });
});

describe('unreachable', () => {
  it('throws InvariantError naming what was unexpected and its value', () => {
    const value = 'teleport' as never;
    try {
      unreachable(value, 'verb');
      expect.unreachable();
    } catch (error) {
      if (!(error instanceof InvariantError)) throw error;
      expect(error.message).toBe('unexpected verb');
      expect(error.context).toEqual({ value: 'teleport' });
    }
  });
});

describe('inRange', () => {
  it('returns a number inside the range, bounds included', () => {
    expect(inRange(0, 0, 100, 'need')).toBe(0);
    expect(inRange(100, 0, 100, 'need')).toBe(100);
    expect(inRange(42.5, 0, 100, 'need')).toBe(42.5);
  });

  it.each([-0.001, 100.001, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])(
    'throws InvariantError for %d',
    (value) => {
      try {
        inRange(value, 0, 100, 'need', { citizenId: 'x' });
        expect.unreachable();
      } catch (error) {
        if (!(error instanceof InvariantError)) throw error;
        expect(error.message).toBe('need is outside 0 to 100');
        expect(error.context).toEqual({ citizenId: 'x', value: String(value) });
      }
    },
  );
});
