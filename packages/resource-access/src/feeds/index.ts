/**
 * Feeds access (MODELORA.md 4.1, 6.1): the model catalog and the headline sources.
 *
 * Polite and bounded: a descriptive User-Agent, a timeout, few retries, and never more often than
 * a source's poll interval. Every failure is an `ExternalError`; the caller degrades (12.2).
 * Only item ids and metadata are stored, for de-duplication. Article bodies are never read.
 */
import type { CatalogEntry, FeedBatch, FeedItem, FeedSource, FeedsAccess, FeedsConfig } from '@modelora/contracts';
import { compareText, ExternalError, InvariantError, mapInOrder } from '@modelora/utilities';
import type { Clock, Logger } from '@modelora/utilities';
import { z } from 'zod';

import { integerColumn, parseStored, readFlag, tables, textColumn, withDatabase, writeFlag } from '../db/index.ts';
import type { Database, Tables } from '../db/index.ts';

import { politeGet, politeGetJson } from './http.ts';
import type { FetchFunction } from './http.ts';
import { parseHnSearch, parseOpenRouterCatalog, parseRss } from './parsers.ts';

const MS_PER_MINUTE = 60_000;
const MS_PER_DAY = 86_400_000;

/** What is remembered about one source between runs, in the `kv` table. */
const SourceStateSchema = z.strictObject({
  lastAttemptAt: z.iso.datetime().nullable(),
  lastSuccessAt: z.iso.datetime().nullable(),
  /** How many items the last successful poll listed. */
  lastItemCount: z.number().int().min(0),
  /** Where the rotation through search terms continues (6.1). */
  cursor: z.number().int().min(0),
});
type SourceState = z.infer<typeof SourceStateSchema>;

const NEVER_POLLED: SourceState = { lastAttemptAt: null, lastSuccessAt: null, lastItemCount: 0, cursor: 0 };

type SearchSource = Extract<FeedSource, { format: 'hn-search' }>;
type HeadlinesRequest = { terms: string[]; since: Date; now: Date };
type SourceStatus = { sourceId: string; lastSuccessAt: string | null; itemsLast24h: number };
/** What one poll of a headline source brought: the items, the queries that failed, and where the rotation continues. */
type Fetched = { fetched: FeedItem[]; failedQueries: number; cursor: number };

/** The items a data source's last successful poll listed, if that poll was at or after `since`; else 0. */
function countedSince(state: SourceState, since: string): number {
  return state.lastSuccessAt !== null && state.lastSuccessAt >= since ? state.lastItemCount : 0;
}

/**
 * The terms to search this run (6.1): at most `max`, continuing where the last run stopped, so
 * every term comes round. Terms are de-duplicated and sorted, so the rotation is stable.
 */
export function selectTerms(terms: readonly string[], cursor: number, max: number): { selected: string[]; nextCursor: number } {
  const all = [...new Set(terms.map((term) => term.trim()).filter((term) => term !== ''))].sort(compareText);
  if (all.length <= max) return { selected: all, nextCursor: 0 };
  const start = cursor % all.length;
  const selected = Array.from({ length: max }, (_, index) => all[(start + index) % all.length] ?? '');
  return { selected, nextCursor: (start + max) % all.length };
}

export type HttpFeedsOptions = {
  config: FeedsConfig;
  database: Database;
  clock: Clock;
  logger: Logger;
  fetch?: FetchFunction;
  tablePrefix?: string;
};

export class HttpFeeds implements FeedsAccess {
  readonly #config: FeedsConfig;
  readonly #database: Database;
  readonly #clock: Clock;
  readonly #logger: Logger;
  readonly #fetch: FetchFunction;
  readonly #t: Tables;

  constructor(options: HttpFeedsOptions) {
    this.#config = options.config;
    this.#database = options.database;
    this.#clock = options.clock;
    this.#logger = options.logger.child({ component: 'feeds' });
    this.#fetch = options.fetch ?? globalThis.fetch;
    this.#t = tables(options.tablePrefix);
  }

  async fetchCatalog(sourceId: string, now: Date): Promise<FeedBatch<CatalogEntry>> {
    const source = this.#source(sourceId);
    if (source.format !== 'openrouter-catalog') throw new InvariantError('this source is not a model catalog', { sourceId, format: source.format });
    const state = await this.#state(sourceId);
    if (!this.#due(source, state, now)) return { sourceId, polled: false, items: [], failedQueries: 0 };

    await this.#save(sourceId, { ...state, lastAttemptAt: now.toISOString() }, now);
    const items = parseOpenRouterCatalog(sourceId, await politeGetJson(this.#fetch, this.#clock, source.url, this.#get(sourceId)));
    await this.#save(sourceId, { ...state, lastAttemptAt: now.toISOString(), lastSuccessAt: now.toISOString(), lastItemCount: items.length }, now);
    this.#logger.info('feed.polled', { sourceId, items: items.length });
    return { sourceId, polled: true, items, failedQueries: 0 };
  }

  async fetchHeadlines(sourceId: string, request: HeadlinesRequest): Promise<FeedBatch<FeedItem>> {
    const source = this.#source(sourceId);
    if (source.kind !== 'text') throw new InvariantError('this source does not give headlines', { sourceId, format: source.format });
    const state = await this.#state(sourceId);
    if (!this.#due(source, state, request.now)) return { sourceId, polled: false, items: [], failedQueries: 0 };
    await this.#save(sourceId, { ...state, lastAttemptAt: request.now.toISOString() }, request.now);

    const { fetched, failedQueries, cursor } =
      source.format === 'rss' ? await this.#fetchRss(source, request, state.cursor) : await this.#fetchSearch(source, request, state.cursor);

    const items = await this.#keepNew(fetched, request.now);
    await this.#save(
      sourceId,
      { lastAttemptAt: request.now.toISOString(), lastSuccessAt: request.now.toISOString(), lastItemCount: items.length, cursor },
      request.now,
    );
    this.#logger.info('feed.polled', { sourceId, fetched: fetched.length, items: items.length, failedQueries });
    return { sourceId, polled: true, items, failedQueries };
  }

  async countStories(sourceId: string, request: { term: string; since: Date }): Promise<number> {
    const source = this.#source(sourceId);
    if (source.format !== 'hn-search') throw new InvariantError('this source cannot count stories', { sourceId, format: source.format });
    const body = await politeGetJson(this.#fetch, this.#clock, this.#searchUrl(source.url, request.term, request.since, 0), this.#get(sourceId));
    return parseHnSearch(sourceId, body, this.#clock.now()).totalHits;
  }

  async status(now: Date): Promise<SourceStatus[]> {
    const dayAgo = new Date(now.getTime() - MS_PER_DAY).toISOString();
    // Each source's status is read on its own, and nothing is written: they are read at the same time.
    return Promise.all(this.#config.sources.filter((candidate) => candidate.enabled).map((source) => this.#sourceStatus(source, dayAgo)));
  }

  // ---- Private ------------------------------------------------------------------------------

  /** One source's line of `status`. */
  async #sourceStatus(source: FeedSource, dayAgo: string): Promise<SourceStatus> {
    const state = await this.#state(source.id);
    // A data source keeps no items, only the count of its last successful poll.
    const itemsLast24h = source.kind === 'data' ? countedSince(state, dayAgo) : await this.#countItemsSince(source.id, dayAgo);
    return { sourceId: source.id, lastSuccessAt: state.lastSuccessAt, itemsLast24h };
  }

  async #countItemsSince(sourceId: string, since: string): Promise<number> {
    return withDatabase('counting feed items', async () => {
      const counted = await this.#database.execute({
        sql: `SELECT COUNT(*) AS items FROM ${this.#t.feedItems} WHERE source_id = ? AND first_seen_at >= ?`,
        args: [sourceId, since],
      });
      const [row] = counted.rows;
      return row === undefined ? 0 : integerColumn(row, 'items');
    });
  }

  /** The new items of an RSS or Atom feed: one request, filtered to the items since `request.since`. */
  async #fetchRss(source: FeedSource, request: HeadlinesRequest, cursor: number): Promise<Fetched> {
    const document = await politeGet(this.#fetch, this.#clock, source.url, { ...this.#get(source.id), accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml' });
    const parsed = parseRss(source.id, document, request.now);
    if (parsed.skipped > 0) this.#logger.warn('feed.items_skipped', { sourceId: source.id, skipped: parsed.skipped });
    const fetched = parsed.items.filter((item) => Date.parse(item.createdAt) > request.since.getTime());
    return { fetched, failedQueries: 0, cursor };
  }

  /**
   * The items of this run's search terms, continuing the rotation at `cursor` (6.1). A failed query
   * is counted and skipped; when every query failed, the source itself is down, and that is thrown
   * for the caller's degradation.
   */
  async #fetchSearch(source: SearchSource, request: HeadlinesRequest, cursor: number): Promise<Fetched> {
    const rotation = selectTerms(request.terms, cursor, source.maxQueriesPerRun);
    this.#warnIfTermsExceedCoverage(source, request.terms);
    // One query at a time: a source is asked politely, never with requests in parallel (6.1).
    const answers = await mapInOrder(rotation.selected, (term) => this.#search(source, term, request));
    const failures = answers.filter((answer) => answer instanceof ExternalError);
    const lastFailure = failures.at(-1);
    if (lastFailure !== undefined && failures.length === rotation.selected.length) throw lastFailure;
    const fetched = answers.flatMap((answer) => (answer instanceof ExternalError ? [] : answer));
    return { fetched, failedQueries: failures.length, cursor: rotation.nextCursor };
  }

  #warnIfTermsExceedCoverage(source: SearchSource, terms: readonly string[]): void {
    const distinctTerms = new Set(terms.map((term) => term.trim()).filter((term) => term !== '')).size;
    const coveredPerCycle = source.maxQueriesPerRun * source.coverEveryHours;
    if (distinctTerms > coveredPerCycle) this.#logger.warn('feed.terms_exceed_coverage', { sourceId: source.id, terms: distinctTerms, coveredPerCycle });
  }

  /** One search query: its items, or the outside failure that stopped it (logged). Anything else is thrown. */
  async #search(source: SearchSource, term: string, request: HeadlinesRequest): Promise<FeedItem[] | ExternalError> {
    try {
      const body = await politeGetJson(this.#fetch, this.#clock, this.#searchUrl(source.url, term, request.since, source.hitsPerQuery), this.#get(source.id));
      return parseHnSearch(source.id, body, request.now).items;
    } catch (error) {
      if (!(error instanceof ExternalError)) throw error;
      this.#logger.warn('feed.query_failed', { sourceId: source.id, error });
      return error;
    }
  }

  #source(sourceId: string): FeedSource {
    const source = this.#config.sources.find((candidate) => candidate.id === sourceId);
    if (source === undefined) throw new InvariantError('no feed source has this id', { sourceId });
    if (!source.enabled) throw new InvariantError('this feed source is disabled', { sourceId });
    return source;
  }

  #get(sourceId: string): { sourceId: string; userAgent: string; timeoutSeconds: number; maxRetries: number } {
    return { sourceId, userAgent: this.#config.userAgent, timeoutSeconds: this.#config.timeoutSeconds, maxRetries: this.#config.maxRetries };
  }

  /** `search_by_date?tags=story&query=<term>&numericFilters=created_at_i><unix>` (6.1). */
  #searchUrl(base: string, term: string, since: Date, hitsPerPage: number): string {
    const url = new URL(base);
    url.searchParams.set('tags', 'story');
    url.searchParams.set('query', term);
    // Words as written: no typo tolerance, so "Step 5" does not match "steps" (D-065).
    url.searchParams.set('typoTolerance', 'false');
    url.searchParams.set('numericFilters', `created_at_i>${String(Math.floor(since.getTime() / 1000))}`);
    url.searchParams.set('hitsPerPage', String(hitsPerPage));
    return url.toString();
  }

  /** Never poll a source more often than its interval, whether the last poll worked or not (6.1). */
  #due(source: FeedSource, state: SourceState, now: Date): boolean {
    if (state.lastAttemptAt === null) return true;
    return now.getTime() - Date.parse(state.lastAttemptAt) >= source.pollIntervalMinutes * MS_PER_MINUTE;
  }

  async #state(sourceId: string): Promise<SourceState> {
    return withDatabase('reading feed state', async () => {
      const stored = await readFlag(this.#database, this.#t.kv, `feeds.${sourceId}`);
      return stored === null ? NEVER_POLLED : parseStored(`the stored state of feed ${sourceId}`, SourceStateSchema, stored);
    });
  }

  async #save(sourceId: string, state: SourceState, now: Date): Promise<void> {
    await withDatabase('saving feed state', () => this.#database.execute(writeFlag(this.#t.kv, `feeds.${sourceId}`, JSON.stringify(state), now)));
  }

  /** Stores the items not seen before and returns exactly those, in the order they were fetched. */
  async #keepNew(fetched: readonly FeedItem[], now: Date): Promise<FeedItem[]> {
    const distinct = [...new Map(fetched.map((item) => [item.id, item])).values()];
    if (distinct.length === 0) return [];
    return withDatabase('storing feed items', async () => {
      const results = await this.#database.batch(
        distinct.map((item) => ({
          sql: `INSERT INTO ${this.#t.feedItems} (id, source_id, title, url, domain, points, published_at, first_seen_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING RETURNING id`,
          args: [item.id, item.sourceId, item.title, item.url, item.domain, item.points, item.createdAt, now.toISOString()],
        })),
        'write',
      );
      const stored = new Set(results.flatMap((result) => result.rows.map((row) => textColumn(row, 'id'))));
      return distinct.filter((item) => stored.has(item.id));
    });
  }
}
