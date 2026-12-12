import { describe, expect, it } from 'vitest';

import { ExternalError, InvariantError } from '../errors/index.ts';
import { compareText } from '../random/index.ts';
import { REDACTED, createLogger, createMemoryLogger, redact } from './index.ts';

// A fake value, used only to prove it never reaches the output.
const FAKE_KEY = 'fake-llm-value-AAAA1111';

describe('logger (S2.9)', () => {
  it('writes one JSON object per line with the standard fields', () => {
    const { logger, lines, text } = createMemoryLogger({ runId: 'run-1', component: 'job' });
    logger.info('tick.completed', { hourId: '2026-12-22T14', durationMs: 412, events: 180 });
    logger.warn('feed.degraded', { sourceId: 'hackernews' });

    expect(text().endsWith('\n')).toBe(true);
    expect(text().trimEnd().split('\n')).toHaveLength(2);
    const [first, second] = lines();
    expect(first).toMatchObject({
      level: 'info',
      runId: 'run-1',
      component: 'job',
      event: 'tick.completed',
      hourId: '2026-12-22T14',
      durationMs: 412,
      events: 180,
    });
    expect(first?.time).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    expect(Object.keys(first ?? {}).sort(compareText)).toEqual(['component', 'durationMs', 'event', 'events', 'hourId', 'level', 'runId', 'time']);
    expect(second).toMatchObject({ level: 'warn', event: 'feed.degraded', sourceId: 'hackernews' });
  });

  it('redacts a secret logged under its variable name', () => {
    const { logger, lines, text } = createMemoryLogger();
    logger.info('doctor.environment', { LLM_API_KEY: FAKE_KEY, nested: { TURSO_AUTH_TOKEN: FAKE_KEY, list: [{ clientSecret: FAKE_KEY }] } });
    expect(text()).not.toContain(FAKE_KEY);
    expect(lines()[0]).toMatchObject({
      LLM_API_KEY: REDACTED,
      nested: { TURSO_AUTH_TOKEN: REDACTED, list: [{ clientSecret: REDACTED }] },
    });
  });

  it.each(['LLM_API_KEY', 'apiKey', 'TURSO_AUTH_TOKEN', 'accessToken', 'client_secret', 'Authorization', 'authorization', 'password', 'x-api-key'])(
    'redacts a string under the key %s',
    (key) => {
      const { logger, text, lines } = createMemoryLogger();
      logger.info('probe', { [key]: FAKE_KEY, headers: { [key]: [FAKE_KEY] } });
      expect(text()).not.toContain(FAKE_KEY);
      expect(lines()[0]?.[key]).toBe(REDACTED);
      expect(lines()[0]?.headers).toEqual({ [key]: REDACTED });
    },
  );

  it('keeps counts under token-like keys, because a number is not a credential', () => {
    const { logger, lines } = createMemoryLogger();
    logger.info('model.usage', { tokens: 1200, promptTokens: 900, tokenBudgetLeft: 0, hasKey: true, apiKey: null });
    expect(lines()[0]).toMatchObject({ tokens: 1200, promptTokens: 900, tokenBudgetLeft: 0, hasKey: true, apiKey: null });
  });

  it('cuts known secret values out of every string, wherever they appear', () => {
    const { logger, text, lines } = createMemoryLogger({ scrub: [FAKE_KEY, 'abc'] });
    const error = new ExternalError('model', `request to https://api.example.invalid/?k=${FAKE_KEY} failed`, {
      retryable: true,
      context: { url: `https://api.example.invalid/?k=${FAKE_KEY}` },
      cause: new Error(`inner ${FAKE_KEY}`),
    });
    logger.error(`model.failed ${FAKE_KEY}`, { error, note: `twice ${FAKE_KEY} ${FAKE_KEY}`, short: 'abc stays' });
    logger.child({ origin: `bound ${FAKE_KEY}` }).info('child.line');
    expect(text()).not.toContain(FAKE_KEY);
    const [line, childLine] = lines();
    expect(line?.event).toBe(`model.failed ${REDACTED}`);
    expect(line?.note).toBe(`twice ${REDACTED} ${REDACTED}`);
    expect(line?.short).toBe('abc stays');
    expect(childLine?.origin).toBe(`bound ${REDACTED}`);
  });

  it('writes a thrown error with its name, message, context, stack and cause', () => {
    const { logger, lines } = createMemoryLogger();
    const cause = new Error('row 4 is malformed');
    logger.error('tick.aborted', { error: new InvariantError('need out of range', { citizenId: 'a.b.1' }, { cause }) });
    const logged = lines()[0]?.error as Record<string, unknown>;
    expect(logged).toMatchObject({
      name: 'InvariantError',
      message: 'need out of range',
      context: { citizenId: 'a.b.1' },
      cause: { name: 'Error', message: 'row 4 is malformed' },
    });
    expect(logged.stack).toContain('InvariantError: need out of range');
    expect(lines()[0]?.level).toBe('error');
  });

  it('adds the bindings of a child to every line, and children of children too', () => {
    const { logger, lines } = createMemoryLogger({ runId: 'run-9', component: 'job' });
    const tick = logger.child({ component: 'town', hourId: '2026-12-22T14' });
    tick.info('tick.started');
    tick.child({ engine: 'simulating' }).debug('hour.simulated', { events: 3 });
    logger.info('run.finished');
    expect(lines()[0]).toMatchObject({ runId: 'run-9', component: 'town', hourId: '2026-12-22T14', event: 'tick.started' });
    expect(lines()[1]).toMatchObject({ runId: 'run-9', component: 'town', hourId: '2026-12-22T14', engine: 'simulating', events: 3, level: 'debug' });
    expect(lines()[2]).toMatchObject({ component: 'job', event: 'run.finished' });
    expect(lines()[2]).not.toHaveProperty('hourId');
  });

  it('writes each level under its name and respects the minimum level', () => {
    const all = createMemoryLogger({ level: 'debug' });
    all.logger.debug('a');
    all.logger.info('b');
    all.logger.warn('c');
    all.logger.error('d');
    all.logger.fatal('e');
    expect(all.lines().map((line) => line.level)).toEqual(['debug', 'info', 'warn', 'error', 'fatal']);
    expect(all.lines().map((line) => line.event)).toEqual(['a', 'b', 'c', 'd', 'e']);

    const quiet = createMemoryLogger({ level: 'warn' });
    quiet.logger.debug('a');
    quiet.logger.info('b');
    quiet.logger.warn('c');
    quiet.logger.error('d');
    expect(quiet.lines().map((line) => line.event)).toEqual(['c', 'd']);
  });

  it('defaults to level info', () => {
    const written: string[] = [];
    const logger = createLogger({ runId: 'r', component: 'c', sink: { write: (line) => void written.push(line) } });
    logger.debug('hidden');
    logger.info('shown');
    expect(written).toHaveLength(1);
    expect(JSON.parse(written[0] ?? '{}')).toMatchObject({ event: 'shown', runId: 'r', component: 'c' });
  });

  it('never lets a field overwrite time, level or event', () => {
    const { logger, lines } = createMemoryLogger();
    logger.info('real.event', { event: 'spoofed', level: 'fatal', time: 'never' });
    expect(lines()[0]).toMatchObject({
      event: 'real.event',
      level: 'info',
      field_event: 'spoofed',
      field_level: 'fatal',
      field_time: 'never',
    });
    expect(lines()[0]?.time).not.toBe('never');
  });
});

describe('redact', () => {
  it('copies instead of changing its input', () => {
    const input = { apiKey: FAKE_KEY, list: [{ token: FAKE_KEY }] };
    const output = redact(input);
    expect(input).toEqual({ apiKey: FAKE_KEY, list: [{ token: FAKE_KEY }] });
    expect(output).toEqual({ apiKey: REDACTED, list: [{ token: REDACTED }] });
  });

  it('redacts whole objects and arrays stored under a secret-looking key', () => {
    expect(redact({ secrets: { a: FAKE_KEY }, tokens: [FAKE_KEY], keyCount: 2 })).toEqual({ secrets: REDACTED, tokens: REDACTED, keyCount: 2 });
  });

  it('handles values JSON cannot hold', () => {
    const circular: Record<string, unknown> = { name: 'loop' };
    circular.self = circular;
    expect(redact(circular)).toEqual({ name: 'loop', self: '[circular]' });
    expect(redact({ big: 10n, when: new Date('2026-12-22T14:00:00Z'), bad: new Date(Number.NaN), fn: () => 1, sym: Symbol('s'), none: undefined, nil: null })).toEqual({
      big: '10',
      when: '2026-12-22T14:00:00.000Z',
      bad: 'Invalid Date',
      fn: '[function]',
      sym: '[symbol]',
      none: undefined,
      nil: null,
    });
  });

  it('writes the same object twice when it is shared but not circular', () => {
    const shared = { n: 1 };
    expect(redact([shared, { again: shared }])).toEqual([{ n: 1 }, { again: '[circular]' }]);
  });

  it('stops at eight levels of nesting', () => {
    let deep: unknown = 'bottom';
    for (let level = 0; level < 12; level += 1) deep = { next: deep };
    let cursor = redact(deep);
    let depth = 0;
    while (typeof cursor === 'object' && cursor !== null) {
      cursor = (cursor as { next: unknown }).next;
      depth += 1;
    }
    expect(depth).toBe(8);
    expect(cursor).toBe('[too deep]');
  });

  it('uses toJSON when a value has one, and still redacts the result', () => {
    expect(redact({ thing: { toJSON: () => ({ token: FAKE_KEY, kept: 1 }) } })).toEqual({ thing: { token: REDACTED, kept: 1 } });
    expect(redact({ thing: { toJSON: () => `text ${FAKE_KEY}` } }, [FAKE_KEY])).toEqual({ thing: `text ${REDACTED}` });
    expect(redact({ thing: { toJSON: 'not a function', n: 1 } })).toEqual({ thing: { toJSON: 'not a function', n: 1 } });
  });

  it('ignores scrub values too short to be credentials', () => {
    expect(redact('abcde and abcdef', ['abcde'])).toBe('abcde and abcdef');
    expect(redact('abcde and abcdef', ['abcdef'])).toBe(`abcde and ${REDACTED}`);
    expect(redact(42, ['abcdef'])).toBe(42);
  });
});
