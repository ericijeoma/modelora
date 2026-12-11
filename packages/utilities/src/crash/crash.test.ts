import { describe, expect, it } from 'vitest';

import { InvariantError } from '../errors/index.ts';
import { createMemoryLogger } from '../logging/index.ts';
import { EXIT_BUG, installCrashHandlers } from './index.ts';

/** A stand-in for `process` that records what was installed and what exit code was asked for. */
function fakeProcess(): {
  target: Pick<NodeJS.Process, 'on' | 'exit'>;
  emit: (name: string, value: unknown) => void;
  exits: number[];
} {
  const handlers = new Map<string, (value: unknown) => void>();
  const exits: number[] = [];
  const target = {
    on(name: string, handler: (value: unknown) => void) {
      handlers.set(name, handler);
      return target;
    },
    exit(code?: number) {
      exits.push(code ?? 0);
      return undefined as never;
    },
  } as unknown as Pick<NodeJS.Process, 'on' | 'exit'>;
  return {
    target,
    exits,
    emit: (name, value) => {
      const handler = handlers.get(name);
      if (handler === undefined) throw new Error(`no handler installed for ${name}`);
      handler(value);
    },
  };
}

describe('installCrashHandlers', () => {
  it('exit code for a bug is 1', () => {
    expect(EXIT_BUG).toBe(1);
  });

  it('logs an uncaught exception as fatal and exits with code 1', () => {
    const { logger, lines } = createMemoryLogger();
    const fake = fakeProcess();
    installCrashHandlers(logger, fake.target);
    fake.emit('uncaughtException', new InvariantError('state is corrupt', { hourId: '2026-12-22T14' }));
    expect(fake.exits).toEqual([1]);
    expect(lines()).toHaveLength(1);
    expect(lines()[0]).toMatchObject({
      level: 'fatal',
      event: 'process.uncaught_exception',
      error: { name: 'InvariantError', message: 'state is corrupt', context: { hourId: '2026-12-22T14' } },
    });
  });

  it('logs an unhandled rejection as fatal and exits with code 1, whatever was rejected', () => {
    const { logger, lines } = createMemoryLogger();
    const fake = fakeProcess();
    installCrashHandlers(logger, fake.target);
    fake.emit('unhandledRejection', 'a rejected string');
    expect(fake.exits).toEqual([1]);
    expect(lines()[0]).toMatchObject({
      level: 'fatal',
      event: 'process.unhandled_rejection',
      error: { name: 'NonError', message: 'a rejected string' },
    });
  });
});
