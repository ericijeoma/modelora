// S7.7: the data client validates every response and computes the clock offset.
import type { Manifest } from '@modelora/contracts/published';
import { describe, expect, it } from 'vitest';

import { need } from '../ui/dom.ts';
import { clearProblem, showProblem } from '../ui/problem.ts';
import { DataClient, DataError, KEPT, failureMessage, type FetchLike } from './client.ts';

const MANIFEST: Manifest = {
  schemaVersion: 1,
  villageName: 'Modelora',
  foundingHour: '2026-12-11T00',
  status: 'live',
  latestHour: '2026-12-22T14',
  currentDay: 12,
  publishedAt: '2026-12-22T14:05:00.000Z',
  map: { width: 2, height: 2, tilesPerMinute: 10, rows: ['gp', 'pg'], places: [], mainStreet: [[0, 0], [1, 0]] },
};

type Canned = { status?: number; body: unknown; headers?: Record<string, string>; raw?: string };

/** A fetch that answers from a table, and remembers what it was asked. */
function server(table: Record<string, Canned | (() => Canned)>): { fetch: FetchLike; asked: string[] } {
  const asked: string[] = [];
  const fetch: FetchLike = (input) => {
    asked.push(input);
    const found = table[input];
    if (found === undefined) return Promise.reject(new TypeError('Failed to fetch'));
    const canned = typeof found === 'function' ? found() : found;
    return Promise.resolve(new Response(canned.raw ?? JSON.stringify(canned.body), { status: canned.status ?? 200, headers: { 'content-type': 'application/json', ...canned.headers } }));
  };
  return { fetch, asked };
}

const failureOf = async (promise: Promise<unknown>): Promise<DataError> => {
  const [outcome] = await Promise.allSettled([promise]);
  if (outcome.status === 'fulfilled') throw new Error('the request was expected to fail');
  if (!(outcome.reason instanceof DataError)) throw new Error('the failure was expected to be a DataError');
  return outcome.reason;
};

describe('the data client (S7.7, 9.4)', () => {
  it('asks the versioned API and gives back what the contract allows', async () => {
    const { fetch, asked } = server({ '/api/v1/manifest': { body: MANIFEST } });
    const client = new DataClient({ fetch, now: () => 0 });
    expect(await client.manifest()).toEqual(MANIFEST);
    expect(asked).toEqual(['/api/v1/manifest']);
  });

  it('puts a base address before the path when it is given one', async () => {
    const { fetch, asked } = server({ 'https://example.test/api/v1/manifest': { body: MANIFEST } });
    await new DataClient({ fetch, now: () => 0, base: 'https://example.test' }).manifest();
    expect(asked).toEqual(['https://example.test/api/v1/manifest']);
  });

  it.each([
    ['a field of the wrong type', { ...MANIFEST, currentDay: 'twelve' }, 'currentDay'],
    ['a field too many', { ...MANIFEST, secret: 'x' }, 'does not match the published contract'],
    ['a missing field', { villageName: 'Modelora' }, 'does not match the published contract'],
    ['not an object at all', 'hello', 'does not match the published contract'],
  ])('refuses a response with %s', async (_name, body, said) => {
    const { fetch } = server({ '/api/v1/manifest': { body } });
    const error = await failureOf(new DataClient({ fetch, now: () => 0 }).manifest());
    expect(error.failure).toBe('invalid');
    expect(error.path).toBe('/manifest');
    expect(error.message).toContain(said);
  });

  it('refuses a response that is not JSON', async () => {
    const { fetch } = server({ '/api/v1/manifest': { body: null, raw: '<html>gateway</html>' } });
    const error = await failureOf(new DataClient({ fetch, now: () => 0 }).manifest());
    expect(error.failure).toBe('invalid');
    expect(error.message).toBe('/manifest did not answer with JSON');
  });

  it('validates every kind of response, not only the manifest', async () => {
    const wrong = { body: { nonsense: true } };
    const { fetch } = server({ '/api/v1/days/2026-12-22': wrong, '/api/v1/hours/2026-12-22T14': wrong, '/api/v1/hours/2026-12-22T14?rev=2': wrong, '/api/v1/states/2026-12-22T14': wrong, '/api/v1/citizens/oak.ember.1': wrong, '/api/v1/recap': wrong, '/api/v1/health': wrong });
    const client = new DataClient({ fetch, now: () => 0 });
    const requests = [client.day('2026-12-22'), client.hour('2026-12-22T14'), client.hour('2026-12-22T14', 2), client.state('2026-12-22T14'), client.citizen('oak.ember.1'), client.recap(), client.health()];
    const failures = await Promise.all(requests.map((request) => failureOf(request)));
    expect(failures.map((error) => error.failure)).toEqual(requests.map(() => 'invalid'));
  });

  it('tells apart what is missing, what is unavailable and what is unreachable', async () => {
    const { fetch } = server({
      '/api/v1/days/2026-12-22': { status: 404, body: { error: { code: 'not_found', message: 'day 2026-12-22 is not published' } } },
      '/api/v1/recap': { status: 503, body: { error: { code: 'unavailable', message: 'the village records cannot be read just now' } } },
      '/api/v1/health': { status: 400, body: { error: { code: 'bad_request', message: 'no' } } },
      '/api/v1/states/2026-12-22T14': { status: 502, body: null, raw: 'Bad Gateway' },
    });
    const client = new DataClient({ fetch, now: () => 0 });
    expect(await failureOf(client.day('2026-12-22'))).toMatchObject({ failure: 'not_found', message: 'day 2026-12-22 is not published' });
    expect(await failureOf(client.recap())).toMatchObject({ failure: 'unavailable', message: 'the village records cannot be read just now' });
    expect(await failureOf(client.health())).toMatchObject({ failure: 'invalid' });
    expect(await failureOf(client.state('2026-12-22T14'))).toMatchObject({ failure: 'unavailable', message: '/states/2026-12-22T14 answered 502' });
    const unreachable = await failureOf(client.manifest());
    expect(unreachable).toMatchObject({ failure: 'network', name: 'DataError' });
    expect(unreachable.cause).toBeInstanceOf(TypeError);
  });

  it('works out the clock offset once, from the first manifest', async () => {
    // The visitor's clock is 10 minutes behind the server's.
    const serverTime = Date.parse('2026-12-22T14:05:00Z');
    let now = serverTime - 600_000;
    const { fetch } = server({ '/api/v1/manifest': () => ({ body: MANIFEST, headers: { date: new Date(serverTime).toUTCString() } }) });
    const client = new DataClient({ fetch, now: () => now });
    expect(client.clockOffsetMs).toBeNull();
    await client.manifest();
    expect(client.clockOffsetMs).toBe(600_000);
    // A later manifest does not move it, whatever the clocks say by then.
    now += 5_000_000;
    await client.manifest();
    expect(client.clockOffsetMs).toBe(600_000);
  });

  it('allows for the age of a cached manifest, and trusts the visitor when no time is given', async () => {
    const serverTime = Date.parse('2026-12-22T14:05:00Z');
    const aged = server({ '/api/v1/manifest': { body: MANIFEST, headers: { date: new Date(serverTime).toUTCString(), age: '40' } } });
    const client = new DataClient({ fetch: aged.fetch, now: () => serverTime - 600_000 });
    await client.manifest();
    // Ten minutes behind: put right to the nearer end of what the server's time can be, which is `Date`.
    expect(client.clockOffsetMs).toBe(600_000);
    // Ten minutes ahead: the nearer end is `Date` plus the forty seconds the answer waited.
    const ahead = new DataClient({ fetch: aged.fetch, now: () => serverTime + 600_000 });
    await ahead.manifest();
    expect(ahead.clockOffsetMs).toBe(-560_000);

    const silent = new DataClient({ fetch: server({ '/api/v1/manifest': { body: MANIFEST } }).fetch, now: () => 0 });
    await silent.manifest();
    expect(silent.clockOffsetMs).toBeNull();
  });

  it('asks for an hour by its rev, and for a citizen by an escaped id', async () => {
    const { fetch, asked } = server({});
    const client = new DataClient({ fetch, now: () => 0 });
    await failureOf(client.hour('2026-12-22T14', 3));
    await failureOf(client.hour('2026-12-22T14'));
    await failureOf(client.citizen('a/b c'));
    expect(asked).toEqual(['/api/v1/hours/2026-12-22T14?rev=3', '/api/v1/hours/2026-12-22T14', '/api/v1/citizens/a%2Fb%20c']);
  });

  it('asks once for an hour it already holds, and again after a failure', async () => {
    let fails = true;
    const { fetch, asked } = server({ '/api/v1/states/2026-12-22T14': () => (fails ? { status: 503, body: {} } : { body: { nonsense: true } }) });
    const client = new DataClient({ fetch, now: () => 0 });
    const first = client.state('2026-12-22T14');
    // The same request while the first is on its way is the same promise.
    expect(client.state('2026-12-22T14')).toBe(first);
    expect((await failureOf(first)).failure).toBe('unavailable');
    fails = false;
    expect((await failureOf(client.state('2026-12-22T14'))).failure).toBe('invalid');
    expect(asked).toHaveLength(2);
  });

  it(`keeps no more than ${String(KEPT)} hours`, () => {
    const asked: string[] = [];
    const hours = Array.from({ length: KEPT + 1 }, (_unused, index) => `2026-12-22T${String(index).padStart(2, '0')}`);
    // Requests that never settle stay held, so the limit is what lets the oldest go.
    const pending = new DataClient({ fetch: (input) => { asked.push(input); return new Promise<Response>(() => undefined); }, now: () => 0 });
    for (const hour of hours) void pending.hour(hour);
    void pending.hour(hours[0] ?? '');
    expect(asked.filter((address) => address.endsWith(hours[0] ?? ''))).toHaveLength(2);
    void pending.hour(hours.at(-1) ?? '');
    expect(asked.filter((address) => address.endsWith(hours.at(-1) ?? ''))).toHaveLength(1);
  });
});

describe('the error state (S7.7)', () => {
  it('says something a visitor can act on for each kind of failure', () => {
    expect(failureMessage(new DataError('network', '/manifest', 'x'))).toBe('The village cannot be reached. Check your connection and try again.');
    expect(failureMessage(new DataError('unavailable', '/manifest', 'x'))).toBe('The village records cannot be read just now. Try again in a minute.');
    expect(failureMessage(new DataError('invalid', '/manifest', 'x'))).toContain('does not understand');
    expect(failureMessage(new DataError('not_found', '/manifest', 'x'))).toBe('That part of the story has not been written.');
    expect(failureMessage(new DataError('unfounded', '/manifest', 'x'))).toBe('The village has not been founded yet. Come back soon.');
    expect(failureMessage(new Error('boom'))).toBe('Something went wrong while drawing the village.');
    expect(failureMessage('boom')).toBe('Something went wrong while drawing the village.');
  });

  it('shows an invalid response as a visible error, with a way to try again', async () => {
    document.body.innerHTML = '<div id="problem" role="alert" hidden></div>';
    const box = need('problem');
    const { fetch } = server({ '/api/v1/manifest': { body: { ...MANIFEST, status: 'haunted' } } });
    const error = await failureOf(new DataClient({ fetch, now: () => 0 }).manifest());
    let retried = 0;
    showProblem(box, error, () => { retried += 1; });

    expect(box.hidden).toBe(false);
    expect(box.getAttribute('role')).toBe('alert');
    expect(box.querySelector('p')?.textContent).toBe('The village sent something this page does not understand. Reload the page; if it stays, the page is out of date.');
    const retry = box.querySelector('button');
    expect(retry?.textContent).toBe('Try again');
    retry?.click();
    expect(retried).toBe(1);

    clearProblem(box);
    expect(box.hidden).toBe(true);
    expect(box.childElementCount).toBe(0);
    // Clearing what is already clear changes nothing.
    clearProblem(box);
    expect(box.hidden).toBe(true);
  });

  it('shows a problem without a retry button when there is nothing to retry', () => {
    document.body.innerHTML = '<div id="problem" hidden></div>';
    const box = need('problem');
    showProblem(box, new DataError('not_found', '/citizens/x', 'x'), null);
    expect(box.querySelector('button')).toBeNull();
    expect(box.textContent).toBe('That part of the story has not been written.');
  });
});
