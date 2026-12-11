import { describe, expect, it } from 'vitest';

import {
  BudgetError,
  ConfigError,
  ContractError,
  ExternalError,
  HeldError,
  InvariantError,
  ModeloraError,
  describeError,
  isExternalFailure,
} from './index.ts';

describe('the six typed errors', () => {
  it('names each error after its class and keeps its context', () => {
    const errors = [
      new InvariantError('needs out of range', { citizenId: 'a.b.1' }),
      new ContractError('stored event is malformed', { seq: 4 }),
      new ConfigError('config/budgets.json', 'tokensPerRequest', 'must be a number'),
      new ExternalError('model', 'timed out', { retryable: true }),
      new BudgetError('some/model', 'requests_per_day'),
      new HeldError('hold-1', 'too many deaths'),
    ];
    expect(errors.map((error) => error.name)).toEqual([
      'InvariantError',
      'ContractError',
      'ConfigError',
      'ExternalError',
      'BudgetError',
      'HeldError',
    ]);
    for (const error of errors) {
      expect(error).toBeInstanceOf(ModeloraError);
      expect(error).toBeInstanceOf(Error);
    }
    expect(errors[0]?.context).toEqual({ citizenId: 'a.b.1' });
    expect(errors[1]?.context).toEqual({ seq: 4 });
  });

  it('has an empty context and no cause unless given one', () => {
    const error = new InvariantError('plain');
    expect(error.context).toEqual({});
    expect('cause' in error).toBe(false);
  });

  it('ConfigError names the file and the key in its message', () => {
    const error = new ConfigError('config/budgets.json', 'tokensPerRequest', 'must be a number');
    expect(error.message).toBe('config/budgets.json: tokensPerRequest: must be a number');
    expect(error.file).toBe('config/budgets.json');
    expect(error.key).toBe('tokensPerRequest');
    expect(error.context).toEqual({ file: 'config/budgets.json', key: 'tokensPerRequest' });
    expect(error.problems).toEqual([]);
    expect(new ConfigError('f', 'k', 'p', { problems: ['f: k: p', 'f: j: q'] }).problems).toEqual(['f: k: p', 'f: j: q']);
  });

  it('ExternalError carries the dependency and whether a retry could help', () => {
    const cause = new Error('socket hang up');
    const error = new ExternalError('feeds', 'fetch failed', { retryable: false, context: { status: 404 }, cause });
    expect(error.dependency).toBe('feeds');
    expect(error.retryable).toBe(false);
    expect(error.context).toEqual({ status: 404, dependency: 'feeds', retryable: false });
    expect(error.cause).toBe(cause);
    expect(new ExternalError('model', 'slow', { retryable: true }).retryable).toBe(true);
    expect('cause' in new ExternalError('model', 'slow', { retryable: true })).toBe(false);
  });

  it('BudgetError and HeldError say what was hit', () => {
    const budget = new BudgetError('some/model', 'tokens_per_day', { estimatedTokens: 900 });
    expect(budget.message).toBe('budget for some/model would be exceeded: tokens_per_day');
    expect(budget.modelId).toBe('some/model');
    expect(budget.limit).toBe('tokens_per_day');
    expect(budget.context).toEqual({ estimatedTokens: 900, modelId: 'some/model', limit: 'tokens_per_day' });

    const held = new HeldError('hold-7', 'too many deaths', { deaths: 5 });
    expect(held.message).toBe('hold hold-7: too many deaths');
    expect(held.holdId).toBe('hold-7');
    expect(held.context).toEqual({ deaths: 5, holdId: 'hold-7' });
  });
});

describe('describeError', () => {
  it('describes a typed error with its context, stack and cause chain', () => {
    const root = new Error('root cause');
    const error = new ContractError('bad row', { table: 'events' }, { cause: root });
    const description = describeError(error);
    expect(description.name).toBe('ContractError');
    expect(description.message).toBe('bad row');
    expect(description.context).toEqual({ table: 'events' });
    expect(description.stack).toContain('ContractError: bad row');
    expect(description.cause).toMatchObject({ name: 'Error', message: 'root cause' });
    expect(description.cause?.context).toBeUndefined();
  });

  it('leaves out an empty context and a missing cause', () => {
    const description = describeError(new InvariantError('plain'));
    expect('context' in description).toBe(false);
    expect('cause' in description).toBe(false);
  });

  it('leaves out a missing stack', () => {
    const error = new Error('no stack');
    delete error.stack;
    expect('stack' in describeError(error)).toBe(false);
  });

  it('describes things that are not errors without throwing', () => {
    expect(describeError('just text')).toEqual({ name: 'NonError', message: 'just text' });
    expect(describeError({ code: 7 })).toEqual({ name: 'NonError', message: '{"code":7}' });
    expect(describeError(undefined)).toEqual({ name: 'NonError', message: 'undefined' });
    expect(describeError(null)).toEqual({ name: 'NonError', message: 'null' });
  });

  it('stops following causes after five levels', () => {
    let error = new Error('level 0');
    for (let level = 1; level <= 8; level += 1) error = new Error(`level ${String(level)}`, { cause: error });
    let description = describeError(error);
    let depth = 0;
    while (description.cause !== undefined) {
      description = description.cause;
      depth += 1;
    }
    expect(depth).toBe(5);
  });
});

describe('isExternalFailure', () => {
  it('is true only for failures of the outside world', () => {
    expect(isExternalFailure(new ExternalError('model', 'x', { retryable: true }))).toBe(true);
    expect(isExternalFailure(new BudgetError('m', 'requests_per_day'))).toBe(true);
    expect(isExternalFailure(new HeldError('h', 'r'))).toBe(true);
    expect(isExternalFailure(new InvariantError('bug'))).toBe(false);
    expect(isExternalFailure(new ContractError('bug'))).toBe(false);
    expect(isExternalFailure(new ConfigError('f', 'k', 'p'))).toBe(false);
    expect(isExternalFailure(new Error('unknown'))).toBe(false);
    expect(isExternalFailure('text')).toBe(false);
  });
});
