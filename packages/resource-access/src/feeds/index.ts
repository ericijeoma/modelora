/**
 * Feeds access (MODELORA.md 4.1, 6.1): the model catalog and the headline sources.
 *
 * Polite and bounded: a descriptive User-Agent, a timeout, few retries, and never more often than
 * a source's poll interval. Every failure is an `ExternalError`; the caller degrades (12.2).
 * Only item ids and metadata are stored, for de-duplication. Article bodies are never read.
 */
import type { CatalogEntry, FeedBatch, FeedItem, FeedSource, FeedsAccess, FeedsConfig } from '@modelora/contracts';
import { compareText, ExternalError, InvariantError } from '@modelora/utilities';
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

  async fetchHeadlines(sourceId: string, request: { terms: string[]; since: Date; now: Date }): Promise<FeedBatch<FeedItem>> {
    const source = this.#source(sourceId);
    if (source.kind !== 'text') throw new InvariantError('this source does not give headlines', { sourceId, format: source.format });
    const state = await this.#state(sourceId);
    if (!this.#due(source, state, request.now)) return { sourceId, polled: false, items: [], failedQueries: 0 };
    await this.#save(sourceId, { ...state, lastAttemptAt: request.now.toISOString() }, request.now);

    let fetched: FeedItem[];
    let failedQueries = 0;
    let cursor = state.cursor;
    if (source.format === 'rss') {
      const document = await politeGet(this.#fetch, this.#clock, source.url, { ...this.#get(sourceId), accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml' });
      const parsed = parseRss(sourceId, document, request.now);
      if (parsed.skipped > 0) this.#logger.warn('feed.items_skipped', { sourceId, skipped: parsed.skipped });
      fetched = parsed.items.filter((item) => Date.parse(item.createdAt) > request.since.getTime());
    } else {
      const rotation = selectTerms(request.terms, state.cursor, source.maxQueriesPerRun);
      const distinctTerms = new Set(request.terms.map((term) => term.trim()).filter((term) => term !== '')).size;
      if (distinctTerms > source.maxQueriesPerRun * source.coverEveryHours) {
        this.#logger.warn('feed.terms_exceed_coverage', { sourceId, terms: distinctTerms, coveredPerCycle: source.maxQueriesPerRun * source.coverEveryHours });
      }
      cursor = rotation.nextCursor;
      fetched = [];
      let lastFailure: ExternalError | null = null;
      for (const term of rotation.selected) {
        try {
          const body = await politeGetJson(this.#fetch, this.#clock, this.#searchUrl(source.url, term, request.since, source.hitsPerQuery), this.#get(sourceId));
          fetched.push(...parseHnSearch(sourceId, body, request.now).items);
        } catch (error) {
          if (!(error instanceof ExternalError)) throw error;
          failedQueries += 1;
          lastFailure = error;
          this.#logger.warn('feed.query_failed', { sourceId, error });
        }
      }
      // When every query failed, the source itself is down: that is the caller's degradation.
      if (lastFailure !== null && failedQueries === rotation.selected.length) throw lastFailure;
    }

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

  async status(now: Date): Promise<{ sourceId: string; lastSuccessAt: string | null; itemsLast24h: number }[]> {
    const dayAgo = new Date(now.getTime() - MS_PER_DAY).toISOString();
    const result: { sourceId: string; lastSuccessAt: string | null; itemsLast24h: number }[] = [];
    for (const source of this.#config.sources.filter((candidate) => candidate.enabled)) {
      const state = await this.#state(source.id);
      let itemsLast24h: number;
      if (source.kind === 'data') {
        itemsLast24h = state.lastSuccessAt !== null && state.lastSuccessAt >= dayAgo ? state.lastItemCount : 0;
      } else {
        itemsLast24h = await withDatabase('counting feed items', async () => {
          const counted = await this.#database.execute({
            sql: `SELECT COUNT(*) AS items FROM ${this.#t.feedItems} WHERE source_id = ? AND first_seen_at >= ?`,
            args: [source.id, dayAgo],
          });
          const [row] = counted.rows;
          return row === undefined ? 0 : integerColumn(row, 'items');
        });
      }
      result.push({ sourceId: source.id, lastSuccessAt: state.lastSuccessAt, itemsLast24h });
    }
    return result;
  }

  // ---- Private ------------------------------------------------------------------------------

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
