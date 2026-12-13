// S3.6: the feeds access against a local stub server: polite, bounded, and every failure an ExternalError.
import type { FeedsConfig } from '@modelora/contracts';
import { compareText, ExternalError, InvariantError, ManualClock, createMemoryLogger } from '@modelora/utilities';
import { memoryDatabase, readRepoJson, readRepoText, sampleCatalogEntry, sampleFeedItem, startStubServer } from '@modelora/testkit';
import type { StubReply, StubRequest, StubServer } from '@modelora/testkit';
import { afterEach, describe, expect, it } from 'vitest';

import type { Database } from '../db/index.ts';

import { FakeFeeds } from './fake.ts';
import { backoffMs } from './http.ts';
import { HttpFeeds, selectTerms } from './index.ts';

const NOW = new Date('2026-12-22T14:07:00.000Z');
const SINCE = new Date('2026-12-21T14:00:00.000Z');
const USER_AGENT = 'modelora-tests/1.0 (unit test stub)';

const savedCatalog = readRepoJson('scenarios/fixtures/openrouter-models.json');
const savedSearch = readRepoJson('scenarios/fixtures/hn-search.json');

let server: StubServer | undefined;
const opened: Database[] = [];

afterEach(async () => {
  await server?.close();
  server = undefined;
  for (const database of opened.splice(0)) database.close();
});

type Harness = { feeds: HttpFeeds; clock: ManualClock; requests: StubRequest[]; database: Database; tablePrefix: string; logText: () => string };

async function harness(reply: (request: StubRequest, index: number) => StubReply, overrides: Partial<FeedsConfig> = {}): Promise<Harness> {
  server = await startStubServer(reply);
  const { database, tablePrefix } = await memoryDatabase();
  opened.push(database);
  const config: FeedsConfig = {
    userAgent: USER_AGENT,
    timeoutSeconds: 5,
    maxRetries: 2,
    maxHeadlinesPerRun: 20,
    sources: [
      { id: 'openrouter', kind: 'data', format: 'openrouter-catalog', url: `${server.url}/api/v1/models`, pollIntervalMinutes: 55, enabled: true },
      {
        id: 'hackernews',
        kind: 'text',
        format: 'hn-search',
        url: `${server.url}/api/v1/search_by_date`,
        pollIntervalMinutes: 55,
        enabled: true,
        maxQueriesPerRun: 3,
        coverEveryHours: 3,
        hitsPerQuery: 20,
      },
      { id: 'blog', kind: 'text', format: 'rss', url: `${server.url}/rss`, pollIntervalMinutes: 120, enabled: true },
      { id: 'off', kind: 'text', format: 'rss', url: `${server.url}/off`, pollIntervalMinutes: 120, enabled: false },
    ],
    ...overrides,
  };
  const clock = new ManualClock(NOW);
  const memory = createMemoryLogger();
  return { feeds: new HttpFeeds({ config, database, clock, logger: memory.logger, tablePrefix }), clock, requests: server.requests, database, tablePrefix, logText: memory.text };
}

async function failureOf(work: Promise<unknown>): Promise<ExternalError> {
  const outcome = await work.then(
    () => null,
    (error: unknown) => error,
  );
  if (!(outcome instanceof ExternalError)) throw new Error(`expected an ExternalError, got ${String(outcome)}`);
  return outcome;
}

describe('HttpFeeds.fetchCatalog (S3.6)', () => {
  it('succeeds: one GET with the descriptive User-Agent, parsed into catalog entries', async () => {
    const { feeds, requests } = await harness(() => ({ body: savedCatalog }));
    const batch = await feeds.fetchCatalog('openrouter', NOW);
    expect(batch.polled).toBe(true);
    expect(batch.failedQueries).toBe(0);
    expect(batch.items).toHaveLength(474);
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ method: 'GET', path: '/api/v1/models' });
    expect(requests[0]?.headers['user-agent']).toBe(USER_AGENT);
    expect(requests[0]?.headers.accept).toBe('application/json');
  });

  it('respects the poll interval: no request before it has passed, whether the last poll worked or not', async () => {
    let fail = false;
    const { feeds, requests } = await harness(() => (fail ? { status: 404, body: 'gone' } : { body: { data: [] } }));
    await feeds.fetchCatalog('openrouter', NOW);
    expect(await feeds.fetchCatalog('openrouter', new Date(NOW.getTime() + 54 * 60_000))).toEqual({ sourceId: 'openrouter', polled: false, items: [], failedQueries: 0 });
    expect(requests).toHaveLength(1);

    fail = true;
    await failureOf(feeds.fetchCatalog('openrouter', new Date(NOW.getTime() + 55 * 60_000)));
    expect(requests).toHaveLength(2);
    expect((await feeds.fetchCatalog('openrouter', new Date(NOW.getTime() + 100 * 60_000))).polled).toBe(false);
    expect(requests).toHaveLength(2);

    fail = false;
    expect((await feeds.fetchCatalog('openrouter', new Date(NOW.getTime() + 110 * 60_000))).polled).toBe(true);
    expect(requests).toHaveLength(3);
  });

  it('maps a 500 to a retryable ExternalError after 1 try and 2 retries with growing waits', async () => {
    const { feeds, requests, clock } = await harness(() => ({ status: 500, body: 'oops' }));
    const failure = await failureOf(feeds.fetchCatalog('openrouter', NOW));
    expect(failure.dependency).toBe('feeds');
    expect(failure.retryable).toBe(true);
    expect(failure.context).toMatchObject({ sourceId: 'openrouter', reason: 'http_500' });
    expect(requests).toHaveLength(3);
    // Up to 0.5 s, then up to 1 s, each at least half of that: taken from the clock rather than really waited.
    const url = `${server?.url ?? ''}${requests[0]?.path ?? ''}`;
    expect(clock.now().getTime() - NOW.getTime()).toBe(backoffMs(url, 0) + backoffMs(url, 1));
  });

  it('spreads the waits: half fixed, half drawn for each URL and retry, the same on every run', () => {
    for (const retriesDone of [0, 1, 2]) {
      const step = 500 * 2 ** retriesDone;
      for (const url of ['https://a.example/x', 'https://b.example/y']) {
        expect(backoffMs(url, retriesDone)).toBeGreaterThanOrEqual(step / 2);
        expect(backoffMs(url, retriesDone)).toBeLessThanOrEqual(step);
        expect(backoffMs(url, retriesDone)).toBe(backoffMs(url, retriesDone));
      }
    }
    // Two sources failing together do not retry in step.
    const waits = new Set(['https://a.example/x', 'https://b.example/y', 'https://c.example/z'].map((url) => backoffMs(url, 1)));
    expect(waits.size).toBeGreaterThan(1);
  });

  it('recovers when a retry succeeds', async () => {
    const { feeds, requests } = await harness((_request, index) => (index < 2 ? { status: 503, body: '' } : { body: { data: [] } }));
    expect((await feeds.fetchCatalog('openrouter', NOW)).polled).toBe(true);
    expect(requests).toHaveLength(3);
  });

  it('retries a 429, and does not retry a 404', async () => {
    const limited = await harness(() => ({ status: 429, body: '' }));
    expect((await failureOf(limited.feeds.fetchCatalog('openrouter', NOW))).context).toMatchObject({ reason: 'http_429' });
    expect(limited.requests).toHaveLength(3);
    await server?.close();

    const missing = await harness(() => ({ status: 404, body: '' }));
    const failure = await failureOf(missing.feeds.fetchCatalog('openrouter', NOW));
    expect(failure.retryable).toBe(false);
    expect(missing.requests).toHaveLength(1);
  });

  it('maps a timeout to a retryable ExternalError, bounded by the retries', async () => {
    const { feeds, requests } = await harness(() => ({ delayMs: 2000, body: { data: [] } }), { timeoutSeconds: 0.15, maxRetries: 1 });
    const failure = await failureOf(feeds.fetchCatalog('openrouter', NOW));
    expect(failure.retryable).toBe(true);
    expect(failure.context).toMatchObject({ reason: 'timeout' });
    expect(requests).toHaveLength(2);
  });

  it('maps a refused connection to a retryable ExternalError', async () => {
    const { feeds } = await harness(() => ({ body: {} }), { maxRetries: 0 });
    await server?.close();
    server = undefined;
    const failure = await failureOf(feeds.fetchCatalog('openrouter', NOW));
    expect(failure.context).toMatchObject({ reason: 'network_error' });
    expect(failure.retryable).toBe(true);
  });

  it('maps a body that is not JSON, and JSON of the wrong shape, to an ExternalError without retrying', async () => {
    const notJson = await harness(() => ({ body: '<html>maintenance</html>' }));
    const first = await failureOf(notJson.feeds.fetchCatalog('openrouter', NOW));
    expect(first.context).toMatchObject({ reason: 'malformed_body' });
    expect(first.retryable).toBe(false);
    expect(notJson.requests).toHaveLength(1);
    await server?.close();

    const wrongShape = await harness(() => ({ body: { data: [{ id: 'a/b' }] } }));
    const second = await failureOf(wrongShape.feeds.fetchCatalog('openrouter', NOW));
    expect(second.message).toContain('openrouter answered with a malformed catalog');
    expect(wrongShape.requests).toHaveLength(1);
  });

  it('refuses a source that is unknown, disabled or of the wrong kind as a bug of the caller', async () => {
    const { feeds, requests } = await harness(() => ({ body: {} }));
    await expect(feeds.fetchCatalog('nowhere', NOW)).rejects.toThrow(InvariantError);
    await expect(feeds.fetchCatalog('hackernews', NOW)).rejects.toThrow('this source is not a model catalog');
    await expect(feeds.fetchHeadlines('off', { terms: [], since: SINCE, now: NOW })).rejects.toThrow('this feed source is disabled');
    await expect(feeds.fetchHeadlines('openrouter', { terms: [], since: SINCE, now: NOW })).rejects.toThrow(InvariantError);
    await expect(feeds.countStories('blog', { term: 'x', since: SINCE })).rejects.toThrow(InvariantError);
    expect(requests).toHaveLength(0);
  });
});

describe('HttpFeeds.fetchHeadlines (S3.6)', () => {
  it('sends one search per term with the documented parameters, and returns each new story once', async () => {
    const { feeds, requests } = await harness(() => ({ body: savedSearch }));
    const batch = await feeds.fetchHeadlines('hackernews', { terms: ['Claude', 'Gemini'], since: SINCE, now: NOW });
    expect(batch.polled).toBe(true);
    expect(batch.failedQueries).toBe(0);
    // Both searches returned the same 20 stories.
    expect(batch.items).toHaveLength(20);
    expect(requests).toHaveLength(2);
    const query = new URL(`http://stub${requests[0]?.path ?? ''}`).searchParams;
    expect(Object.fromEntries(query)).toEqual({
      tags: 'story',
      query: 'Claude',
      typoTolerance: 'false',
      numericFilters: `created_at_i>${String(SINCE.getTime() / 1000)}`,
      hitsPerPage: '20',
    });
    expect(requests[1]?.path).toContain('query=Gemini');
    expect(requests[0]?.headers['user-agent']).toBe(USER_AGENT);
  });

  it('remembers stories across runs and stores only ids and metadata', async () => {
    const { feeds, database, tablePrefix } = await harness(() => ({ body: savedSearch }));
    await feeds.fetchHeadlines('hackernews', { terms: ['Claude'], since: SINCE, now: NOW });
    const later = new Date(NOW.getTime() + 60 * 60_000);
    const again = await feeds.fetchHeadlines('hackernews', { terms: ['Claude'], since: SINCE, now: later });
    expect(again).toEqual({ sourceId: 'hackernews', polled: true, items: [], failedQueries: 0 });

    const stored = await database.execute(`SELECT * FROM ${tablePrefix}feed_items ORDER BY id`);
    expect(stored.rows).toHaveLength(20);
    expect(stored.columns.toSorted(compareText)).toEqual(['domain', 'first_seen_at', 'id', 'points', 'published_at', 'source_id', 'title', 'url']);
    expect(JSON.stringify(stored.rows)).not.toContain('classic text adventure');
  });

  it('rotates through the terms, at most the configured number per run', async () => {
    const { feeds, requests } = await harness(() => ({ body: { nbHits: 0, hits: [] } }));
    const terms = ['e', 'a', 'c', 'b', 'd', 'a'];
    const queried = (): string[] => requests.splice(0).map((request) => new URL(`http://stub${request.path}`).searchParams.get('query') ?? '');
    await feeds.fetchHeadlines('hackernews', { terms, since: SINCE, now: NOW });
    expect(queried()).toEqual(['a', 'b', 'c']);
    await feeds.fetchHeadlines('hackernews', { terms, since: SINCE, now: new Date(NOW.getTime() + 60 * 60_000) });
    expect(queried()).toEqual(['d', 'e', 'a']);
    await feeds.fetchHeadlines('hackernews', { terms, since: SINCE, now: new Date(NOW.getTime() + 120 * 60_000) });
    expect(queried()).toEqual(['b', 'c', 'd']);
  });

  it('warns when there are more terms than can be covered in time', async () => {
    const { feeds, logText } = await harness(() => ({ body: { nbHits: 0, hits: [] } }));
    await feeds.fetchHeadlines('hackernews', { terms: Array.from({ length: 10 }, (_, index) => `term${String(index)}`), since: SINCE, now: NOW });
    expect(logText()).toContain('feed.terms_exceed_coverage');
  });

  it('keeps what worked when some searches fail, and counts the failures', async () => {
    const { feeds, requests, logText } = await harness((request) => (request.path.includes('query=b') ? { status: 404, body: '' } : { body: savedSearch }));
    const batch = await feeds.fetchHeadlines('hackernews', { terms: ['a', 'b', 'c'], since: SINCE, now: NOW });
    expect(batch.items).toHaveLength(20);
    expect(batch.failedQueries).toBe(1);
    expect(requests).toHaveLength(3);
    expect(logText()).toContain('feed.query_failed');
  });

  it('fails as an ExternalError when every search fails, and tries the same terms next time', async () => {
    let down = true;
    const { feeds, requests } = await harness(() => (down ? { status: 404, body: '' } : { body: { nbHits: 0, hits: [] } }));
    const failure = await failureOf(feeds.fetchHeadlines('hackernews', { terms: ['a', 'b', 'c', 'd'], since: SINCE, now: NOW }));
    expect(failure.context).toMatchObject({ reason: 'http_404' });
    down = false;
    requests.splice(0);
    await feeds.fetchHeadlines('hackernews', { terms: ['a', 'b', 'c', 'd'], since: SINCE, now: new Date(NOW.getTime() + 60 * 60_000) });
    expect(requests.map((request) => new URL(`http://stub${request.path}`).searchParams.get('query'))).toEqual(['a', 'b', 'c']);
  });

  it('sends no request when there are no terms', async () => {
    const { feeds, requests } = await harness(() => ({ body: {} }));
    expect(await feeds.fetchHeadlines('hackernews', { terms: ['', '  '], since: SINCE, now: NOW })).toEqual({ sourceId: 'hackernews', polled: true, items: [], failedQueries: 0 });
    expect(requests).toHaveLength(0);
  });

  it('reads an RSS source: items newer than the given time, each once', async () => {
    const { feeds, requests, logText } = await harness(() => ({ body: readRepoText('scenarios/fixtures/rss-google-ai.xml'), headers: { 'content-type': 'application/rss+xml' } }));
    const since = new Date('2026-12-08T00:00:00.000Z');
    const batch = await feeds.fetchHeadlines('blog', { terms: ['ignored'], since, now: NOW });
    expect(batch.polled).toBe(true);
    expect(batch.items.length).toBeGreaterThan(0);
    expect(batch.items.length).toBeLessThan(20);
    expect(batch.items.every((item) => Date.parse(item.createdAt) > since.getTime())).toBe(true);
    expect(requests).toHaveLength(1);
    expect(requests[0]?.headers.accept).toContain('application/rss+xml');
    expect(logText()).not.toContain('feed.items_skipped');

    const again = await feeds.fetchHeadlines('blog', { terms: [], since, now: new Date(NOW.getTime() + 121 * 60_000) });
    expect(again.items).toEqual([]);
  });

  it('maps an RSS body that is not a feed to an ExternalError', async () => {
    const { feeds } = await harness(() => ({ body: '<html>404</html>' }));
    const failure = await failureOf(feeds.fetchHeadlines('blog', { terms: [], since: SINCE, now: NOW }));
    expect(failure.message).toContain('blog answered with a document that is neither RSS nor Atom');
  });
});

describe('HttpFeeds.countStories and status', () => {
  it('counts the stories for a term without fetching any', async () => {
    const { feeds, requests } = await harness(() => ({ body: { nbHits: 1053, hits: [] } }));
    expect(await feeds.countStories('hackernews', { term: 'Claude Opus', since: SINCE })).toBe(1053);
    const query = new URL(`http://stub${requests[0]?.path ?? ''}`).searchParams;
    expect(query.get('hitsPerPage')).toBe('0');
    expect(query.get('query')).toBe('Claude Opus');
  });

  it('reports the last success and the items of the last 24 hours for each enabled source', async () => {
    const { feeds } = await harness((request) => (request.path.startsWith('/api/v1/models') ? { body: savedCatalog } : { body: savedSearch }));
    expect(await feeds.status(NOW)).toEqual([
      { sourceId: 'openrouter', lastSuccessAt: null, itemsLast24h: 0 },
      { sourceId: 'hackernews', lastSuccessAt: null, itemsLast24h: 0 },
      { sourceId: 'blog', lastSuccessAt: null, itemsLast24h: 0 },
    ]);
    await feeds.fetchCatalog('openrouter', NOW);
    await feeds.fetchHeadlines('hackernews', { terms: ['Claude'], since: SINCE, now: NOW });
    const hourLater = new Date(NOW.getTime() + 60 * 60_000);
    expect(await feeds.status(hourLater)).toEqual([
      { sourceId: 'openrouter', lastSuccessAt: NOW.toISOString(), itemsLast24h: 474 },
      { sourceId: 'hackernews', lastSuccessAt: NOW.toISOString(), itemsLast24h: 20 },
      { sourceId: 'blog', lastSuccessAt: null, itemsLast24h: 0 },
    ]);
    const twoDaysLater = new Date(NOW.getTime() + 48 * 60 * 60_000);
    expect((await feeds.status(twoDaysLater)).map((source) => source.itemsLast24h)).toEqual([0, 0, 0]);
  });
});

describe('selectTerms', () => {
  it('returns every term, sorted and distinct, when they fit in one run', () => {
    expect(selectTerms(['b', 'a', 'b', ' ', 'c '], 7, 3)).toEqual({ selected: ['a', 'b', 'c'], nextCursor: 0 });
    expect(selectTerms([], 0, 3)).toEqual({ selected: [], nextCursor: 0 });
  });

  it('covers every term within ceil(terms / max) runs, wrapping round', () => {
    const terms = Array.from({ length: 80 }, (_, index) => `term-${String(index).padStart(2, '0')}`);
    const covered = new Set<string>();
    let cursor = 0;
    for (let run = 0; run < 3; run += 1) {
      const { selected, nextCursor } = selectTerms(terms, cursor, 30);
      expect(selected).toHaveLength(30);
      expect(new Set(selected).size).toBe(30);
      for (const term of selected) covered.add(term);
      cursor = nextCursor;
    }
    expect(covered.size).toBe(80);
    expect(selectTerms(terms, 75, 30).selected.slice(0, 6)).toEqual(['term-75', 'term-76', 'term-77', 'term-78', 'term-79', 'term-00']);
    expect(selectTerms(terms, 80 + 5, 30).selected[0]).toBe('term-05');
  });
});

describe('FakeFeeds', () => {
  it('plays saved real responses through the real parsers, each story once', async () => {
    const feeds = FakeFeeds.fromSavedResponses({ catalogSourceId: 'openrouter', catalog: savedCatalog, headlineSourceId: 'hackernews', search: savedSearch, fetchedAt: NOW });
    expect((await feeds.fetchCatalog('openrouter', NOW)).items).toHaveLength(474);
    const since = new Date('2026-11-01T00:00:00.000Z');
    const first = await feeds.fetchHeadlines('hackernews', { terms: [], since, now: NOW });
    expect(first).toMatchObject({ polled: true, failedQueries: 0 });
    expect(first.items).toHaveLength(20);
    expect((await feeds.fetchHeadlines('hackernews', { terms: [], since, now: NOW })).items).toEqual([]);
    expect(await feeds.countStories('hackernews', { term: 'anything', since })).toBe(0);
  });

  it('plays a script that changes with time, and reports status like the real one', async () => {
    const early = sampleFeedItem({ id: 'hackernews:1', createdAt: '2026-12-22T13:00:00.000Z' });
    const late = sampleFeedItem({ id: 'hackernews:2', createdAt: '2026-12-22T14:30:00.000Z' });
    const old = sampleFeedItem({ id: 'hackernews:0', createdAt: '2026-12-01T00:00:00.000Z' });
    const feeds = new FakeFeeds({
      catalogSourceId: 'openrouter',
      headlineSourceId: 'hackernews',
      catalog: (now) => (now.getTime() > NOW.getTime() ? [sampleCatalogEntry(), sampleCatalogEntry({ id: 'oakhouse/flint-1' })] : [sampleCatalogEntry()]),
      headlines: (now) => (now.getTime() > NOW.getTime() ? [old, early, late] : [old, early]),
      storyCounts: { Ember: 12 },
    });
    expect(await feeds.status(NOW)).toEqual([
      { sourceId: 'openrouter', lastSuccessAt: null, itemsLast24h: 0 },
      { sourceId: 'hackernews', lastSuccessAt: null, itemsLast24h: 0 },
    ]);
    const hourLater = new Date(NOW.getTime() + 60 * 60_000);
    expect((await feeds.fetchCatalog('openrouter', NOW)).items).toHaveLength(1);
    expect((await feeds.fetchCatalog('openrouter', hourLater)).items).toHaveLength(2);
    expect((await feeds.fetchHeadlines('hackernews', { terms: [], since: SINCE, now: NOW })).items).toEqual([early]);
    expect((await feeds.fetchHeadlines('hackernews', { terms: [], since: SINCE, now: hourLater })).items).toEqual([late]);
    expect(await feeds.countStories('hackernews', { term: 'Ember', since: SINCE })).toBe(12);
    expect(await feeds.status(hourLater)).toEqual([
      { sourceId: 'openrouter', lastSuccessAt: hourLater.toISOString(), itemsLast24h: 2 },
      { sourceId: 'hackernews', lastSuccessAt: hourLater.toISOString(), itemsLast24h: 2 },
    ]);
  });

  it('fails like a source that is down when told to, and for a source it does not have', async () => {
    const feeds = new FakeFeeds({ catalogSourceId: 'openrouter', headlineSourceId: 'hackernews', catalog: () => [], headlines: () => [], storyCounts: {} });
    feeds.fail('openrouter');
    await expect(feeds.fetchCatalog('openrouter', NOW)).rejects.toThrow(ExternalError);
    await expect(feeds.fetchCatalog('hackernews', NOW)).rejects.toThrow('the fake has no such source');
    await expect(feeds.countStories('openrouter', { term: 'x', since: SINCE })).rejects.toThrow(ExternalError);
    expect((await feeds.fetchHeadlines('hackernews', { terms: [], since: SINCE, now: NOW })).polled).toBe(true);
    feeds.recover('openrouter');
    expect((await feeds.fetchCatalog('openrouter', NOW)).polled).toBe(true);
  });
});
