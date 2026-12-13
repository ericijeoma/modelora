// S7.4: the seven endpoints, their cache headers, and proper 400 and 404 replies.
import { ApiErrorSchema } from '@modelora/contracts/published';
import type { LogFields, Logger } from '@modelora/utilities';
import { describe, expect, it } from 'vitest';

import { NOT_FOUND_CACHE_SECONDS, UNPINNED_CACHE_SECONDS, cacheControl, createHandler, routeOf } from './handler.ts';
import type { PublishedReader } from './reader.ts';

const BODY = (name: string): string => JSON.stringify({ stored: name });

function reader(over: Partial<PublishedReader> = {}): { reader: PublishedReader; asked: string[] } {
  const asked: string[] = [];
  const note = <T,>(what: string, value: T): Promise<T> => {
    asked.push(what);
    return Promise.resolve(value);
  };
  const days = new Map([
    ['2026-12-22', { body: BODY('open day'), closed: false }],
    ['2026-12-21', { body: BODY('closed day'), closed: true }],
  ]);
  const base: PublishedReader = {
    manifest: () => note('manifest', { body: BODY('manifest') }),
    day: (date) => note(`day ${date}`, days.get(date) ?? null),
    hour: (hourId) => note(`hour ${hourId}`, hourId === '2026-12-22T14' ? { body: BODY('hour'), rev: 3 } : null),
    state: (hourId) => note(`state ${hourId}`, hourId === '2026-12-22T14' ? { body: BODY('state') } : null),
    citizen: (id) => note(`citizen ${id}`, id === 'oak.ember.1' ? { body: BODY('citizen') } : null),
    recap: () => note('recap', { body: BODY('recap') }),
    health: () => note('health', { body: BODY('health') }),
  };
  return { reader: { ...base, ...over }, asked };
}

function logger(): { logger: Logger; errors: { event: string; fields: LogFields | undefined }[] } {
  const errors: { event: string; fields: LogFields | undefined }[] = [];
  const quiet = (): void => undefined;
  const made: Logger = { debug: quiet, info: quiet, warn: quiet, fatal: quiet, error: (event, fields) => errors.push({ event, fields }), child: () => made };
  return { logger: made, errors };
}

async function ask(path: string, options: { method?: string; reader?: Partial<PublishedReader> } = {}) {
  const fake = reader(options.reader);
  const log = logger();
  const response = await createHandler({ reader: fake.reader, logger: log.logger })(new Request(`https://village.example${path}`, { method: options.method ?? 'GET' }));
  const text = await response.text();
  return { status: response.status, cache: response.headers.get('cache-control'), type: response.headers.get('content-type'), headers: response.headers, text, json: text === '' ? null : (JSON.parse(text) as unknown), asked: fake.asked, errors: log.errors };
}

const YEAR = 31_536_000;

describe('the seven endpoints and their cache headers (S7.4, 9.4)', () => {
  it.each([
    ['/api/v1/manifest', 'manifest', 'public, max-age=0, s-maxage=60'],
    ['/api/v1/days/2026-12-22', 'open day', 'public, max-age=0, s-maxage=60'],
    ['/api/v1/days/2026-12-21', 'closed day', 'public, max-age=0, s-maxage=86400'],
    ['/api/v1/hours/2026-12-22T14?rev=3', 'hour', `public, max-age=${String(YEAR)}, s-maxage=${String(YEAR)}, immutable`],
    ['/api/v1/states/2026-12-22T14', 'state', `public, max-age=${String(YEAR)}, s-maxage=${String(YEAR)}, immutable`],
    ['/api/v1/citizens/oak.ember.1', 'citizen', 'public, max-age=0, s-maxage=300'],
    ['/api/v1/recap', 'recap', 'public, max-age=0, s-maxage=300'],
    ['/api/v1/health', 'health', 'public, max-age=0, s-maxage=60'],
  ])('GET %s answers the stored %s', async (path, name, cache) => {
    const answer = await ask(path);
    expect(answer.status).toBe(200);
    expect(answer.json).toEqual({ stored: name });
    expect(answer.cache).toBe(cache);
    expect(answer.type).toBe('application/json; charset=utf-8');
    expect(answer.headers.get('x-content-type-options')).toBe('nosniff');
  });

  it('hands the stored text on unchanged', async () => {
    const stored = '{"b":1,  "a":[2, 3]}';
    expect((await ask('/api/v1/recap', { reader: { recap: () => Promise.resolve({ body: stored }) } })).text).toBe(stored);
  });

  it('makes an hour immutable only under the address that names its current rev', async () => {
    const short = `public, max-age=0, s-maxage=${String(UNPINNED_CACHE_SECONDS)}`;
    expect(UNPINNED_CACHE_SECONDS).toBe(60);
    // No rev, or a rev that a redaction has left behind: a short life, so the old text is never pinned.
    expect((await ask('/api/v1/hours/2026-12-22T14')).cache).toBe(short);
    expect((await ask('/api/v1/hours/2026-12-22T14?rev=2')).cache).toBe(short);
    expect((await ask('/api/v1/hours/2026-12-22T14?rev=4')).cache).toBe(short);
    expect((await ask('/api/v1/hours/2026-12-22T14?rev=3')).cache).toContain('immutable');
    // Either way the answer is the current hour.
    expect((await ask('/api/v1/hours/2026-12-22T14?rev=2')).json).toEqual({ stored: 'hour' });
  });

  it('answers HEAD with the headers of GET and no body', async () => {
    const head = await ask('/api/v1/manifest', { method: 'HEAD' });
    expect([head.status, head.text, head.cache]).toEqual([200, '', 'public, max-age=0, s-maxage=60']);
    const missing = await ask('/api/v1/hours/2026-12-22T09', { method: 'HEAD' });
    expect([missing.status, missing.text, missing.cache]).toEqual([404, '', `public, max-age=0, s-maxage=${String(NOT_FOUND_CACHE_SECONDS)}`]);
  });

  it('spells out a cache lifetime', () => {
    expect(cacheControl(60)).toBe('public, max-age=0, s-maxage=60');
    expect(cacheControl(86_400, true)).toBe('public, max-age=86400, s-maxage=86400, immutable');
  });
});

describe('404 replies (S7.4)', () => {
  it.each([
    ['/api/v1/hours/2026-12-22T09', 'hour 2026-12-22T09 is not published'],
    ['/api/v1/states/2026-12-22T09', 'the state of hour 2026-12-22T09 is not published'],
    ['/api/v1/days/2026-12-25', 'day 2026-12-25 is not published'],
    ['/api/v1/citizens/elm.rook.1', 'that citizen is not published'],
  ])('%s is not published', async (path, message) => {
    const answer = await ask(path);
    expect(answer.status).toBe(404);
    expect(ApiErrorSchema.parse(answer.json)).toEqual({ error: { code: 'not_found', message } });
    // What is missing now is usually about to be published: its absence is kept only briefly.
    expect(answer.cache).toBe(`public, max-age=0, s-maxage=${String(NOT_FOUND_CACHE_SECONDS)}`);
  });

  it('says so when nothing at all is published yet', async () => {
    const empty = { manifest: () => Promise.resolve(null), recap: () => Promise.resolve(null), health: () => Promise.resolve(null) };
    const cases = [['/api/v1/manifest', 'the manifest'], ['/api/v1/recap', 'the recap'], ['/api/v1/health', 'the health report']] as const;
    // Each request gets its own handler and reader, so they are asked at the same time.
    const answers = await Promise.all(cases.map(([path]) => ask(path, { reader: empty })));
    expect(answers.map((answer) => [answer.status, ApiErrorSchema.parse(answer.json).error.message])).toEqual(cases.map(([, what]) => [404, `${what} is not published`]));
  });

  it.each(['/api/v1', '/api/v1/', '/api/v1/unknown', '/api/v1/manifest/extra', '/api/v1/recap/1', '/api/v1/health/x', '/api/v1/days', '/api/v1/hours', '/api/v1/states', '/api/v1/citizens', '/api/v1/hours/2026-12-22T14/actions', '/api/v2/manifest', '/', '/api/v1x/manifest'])('%s is no endpoint', async (path) => {
    const answer = await ask(path);
    expect(answer.status).toBe(404);
    expect(ApiErrorSchema.parse(answer.json)).toEqual({ error: { code: 'not_found', message: 'no such endpoint' } });
    expect(answer.cache).toBe('no-store');
    // Nothing was read for an address that names nothing.
    expect(answer.asked).toEqual([]);
  });
});

describe('400 replies (S7.4)', () => {
  it.each([
    ['/api/v1/days/2026-13-01', 'the date must have the form YYYY-MM-DD'],
    ['/api/v1/days/yesterday', 'the date must have the form YYYY-MM-DD'],
    ['/api/v1/days/2026-12-22T14', 'the date must have the form YYYY-MM-DD'],
    ['/api/v1/hours/2026-12-22', 'the hour must have the form YYYY-MM-DDTHH'],
    ['/api/v1/hours/2026-12-22T24', 'the hour must have the form YYYY-MM-DDTHH'],
    ['/api/v1/hours/2026-12-22T14:00', 'the hour must have the form YYYY-MM-DDTHH'],
    ['/api/v1/states/now', 'the hour must have the form YYYY-MM-DDTHH'],
    ['/api/v1/hours/2026-12-22T14?rev=0', 'rev must be a whole number of 1 or more'],
    ['/api/v1/hours/2026-12-22T14?rev=-1', 'rev must be a whole number of 1 or more'],
    ['/api/v1/hours/2026-12-22T14?rev=1.5', 'rev must be a whole number of 1 or more'],
    ['/api/v1/hours/2026-12-22T14?rev=abc', 'rev must be a whole number of 1 or more'],
    ['/api/v1/hours/2026-12-22T14?rev=', 'rev must be a whole number of 1 or more'],
    ['/api/v1/hours/2026-12-22T14?rev=1234567890', 'rev must be a whole number of 1 or more'],
    ['/api/v1/citizens/Not%20An%20Id', 'that is not a citizen id'],
    ['/api/v1/citizens/%27%3B%20DROP%20TABLE%20events%3B--', 'that is not a citizen id'],
  ])('%s is a bad request', async (path, message) => {
    const answer = await ask(path);
    expect(answer.status).toBe(400);
    expect(ApiErrorSchema.parse(answer.json)).toEqual({ error: { code: 'bad_request', message } });
    expect(answer.cache).toBe('no-store');
    // A malformed id never reaches the database.
    expect(answer.asked).toEqual([]);
  });
});

describe('other replies (9.4)', () => {
  it.each(['POST', 'PUT', 'PATCH', 'DELETE'])('refuses %s: the API is read-only', async (method) => {
    const answer = await ask('/api/v1/manifest', { method });
    expect(answer.status).toBe(405);
    expect(answer.headers.get('allow')).toBe('GET, HEAD');
    expect(ApiErrorSchema.parse(answer.json).error).toEqual({ code: 'bad_request', message: 'only GET is supported' });
    expect(answer.asked).toEqual([]);
  });

  it('answers 503 when the records cannot be read, and tells the visitor nothing of the cause', async () => {
    const cause = new Error('connection refused at libsql://secret-host.example with token abc');
    const answer = await ask('/api/v1/manifest', { reader: { manifest: () => Promise.reject(cause) } });
    expect(answer.status).toBe(503);
    expect(ApiErrorSchema.parse(answer.json)).toEqual({ error: { code: 'unavailable', message: 'the village records cannot be read just now' } });
    expect(answer.cache).toBe('no-store');
    expect(answer.headers.get('retry-after')).toBe('30');
    expect(answer.text).not.toContain('secret-host');
    // The cause goes to the log.
    expect(answer.errors).toEqual([{ event: 'viewer-api.failed', fields: { error: cause, path: '/api/v1/manifest' } }]);
  });

  it('answers 503 to HEAD too, with no body', async () => {
    const answer = await ask('/api/v1/health', { method: 'HEAD', reader: { health: () => Promise.reject(new Error('down')) } });
    expect([answer.status, answer.text]).toEqual([503, '']);
  });
});

describe('routing by pathname (14.3)', () => {
  const route = (address: string): string[] | null => routeOf(new URL(address, 'https://village.example'));

  it('reads the parts of the path below the prefix', () => {
    expect(route('/api/v1/manifest')).toEqual(['manifest']);
    expect(route('/api/v1/hours/2026-12-22T14?rev=3')).toEqual(['hours', '2026-12-22T14']);
    expect(route('/api/v1/citizens/oak.ember.1/')).toEqual(['citizens', 'oak.ember.1']);
    expect(route('/api/v1')).toEqual([]);
    expect(route('/api/v1//manifest')).toEqual(['manifest']);
  });

  it('takes the path from a `path` parameter when the address was rewritten', () => {
    expect(route('/api/index?path=hours/2026-12-22T14&rev=3')).toEqual(['hours', '2026-12-22T14']);
    expect(route('/api/index?path=/manifest')).toEqual(['manifest']);
    // The pathname wins when it is already under the prefix.
    expect(route('/api/v1/recap?path=health')).toEqual(['recap']);
  });

  it('knows nothing of addresses outside the prefix', () => {
    expect(route('/')).toBeNull();
    expect(route('/api/v2/manifest')).toBeNull();
    expect(route('/api/v1x/manifest')).toBeNull();
    expect(route('/status')).toBeNull();
  });

  it('passes each part on as it is written, so that an escaped one can never be taken for an id', async () => {
    expect(route('/api/v1/citizens/a%20b')).toEqual(['citizens', 'a%20b']);
    expect(route('/api/v1/citizens/%E0%A4')).toEqual(['citizens', '%E0%A4']);
    expect(route('/api/index?path=citizens/%25zz')).toEqual(['citizens', '%zz']);
    expect(route('/api/index?path=citizens/100%')).toEqual(['citizens', '100%']);
    // None of them gets past the handler, and none breaks it.
    const paths = ['/api/v1/citizens/a%20b', '/api/v1/citizens/%E0%A4', '/api/v1/days/%32026-12-22', '/api/index?path=citizens/%25zz', '/api/index?path=citizens/%E0%A4%A', '/api/index?path=hours/100%'];
    const answers = await Promise.all(paths.map((path) => ask(path)));
    expect(answers.map((answer, index) => [paths[index], answer.status, answer.asked, answer.errors])).toEqual(paths.map((path) => [path, 400, [], []]));
  });

  it('serves a rewritten address like a plain one', async () => {
    const answer = await ask('/api/index?path=hours/2026-12-22T14&rev=3');
    expect([answer.status, answer.json]).toEqual([200, { stored: 'hour' }]);
    expect(answer.cache).toContain('immutable');
  });
});
