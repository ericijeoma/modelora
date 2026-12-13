/**
 * The fake twin of the feeds access (MODELORA.md 11.2): plays prepared data, or saved real
 * responses through the real parsers. It never touches the network.
 */
import type { CatalogEntry, FeedBatch, FeedItem, FeedsAccess } from '@modelora/contracts';
import { ExternalError } from '@modelora/utilities';

import { parseHnSearch, parseOpenRouterCatalog } from './parsers.ts';

const MS_PER_DAY = 86_400_000;

/** What the fake plays. Each function is asked once per call, with the time of the call. */
export type FeedScript = {
  catalogSourceId: string;
  headlineSourceId: string;
  /** The whole catalog as it is at that time. */
  catalog: (now: Date) => CatalogEntry[];
  /** Every headline that exists at that time. The fake returns only those not returned before. */
  headlines: (now: Date) => FeedItem[];
  /** Stories per search term, for ranking the founding cast. A missing term counts 0. */
  storyCounts: Readonly<Record<string, number>>;
};

export class FakeFeeds implements FeedsAccess {
  readonly #script: FeedScript;
  readonly #seen = new Map<string, number>();
  readonly #failing = new Set<string>();
  readonly #lastSuccess = new Map<string, { at: Date; items: number }>();

  constructor(script: FeedScript) {
    this.#script = script;
  }

  /**
   * Plays one saved catalog response and one saved search response, parsed by the real parsers,
   * the same at every hour.
   */
  static fromSavedResponses(saved: { catalogSourceId: string; catalog: unknown; headlineSourceId: string; search: unknown; fetchedAt: Date }): FakeFeeds {
    const catalog = parseOpenRouterCatalog(saved.catalogSourceId, saved.catalog);
    const headlines = parseHnSearch(saved.headlineSourceId, saved.search, saved.fetchedAt).items;
    return new FakeFeeds({
      catalogSourceId: saved.catalogSourceId,
      headlineSourceId: saved.headlineSourceId,
      catalog: () => catalog,
      headlines: () => headlines,
      storyCounts: {},
    });
  }

  /** Makes a source fail with an `ExternalError`, as a real source that is down does, until `recover`. */
  fail(sourceId: string): void {
    this.#failing.add(sourceId);
  }

  /** Makes a source that `fail` broke answer again. */
  recover(sourceId: string): void {
    this.#failing.delete(sourceId);
  }

  fetchCatalog(sourceId: string, now: Date): Promise<FeedBatch<CatalogEntry>> {
    return this.#play(sourceId, this.#script.catalogSourceId, now, () => structuredClone(this.#script.catalog(now)));
  }

  fetchHeadlines(sourceId: string, request: { terms: string[]; since: Date; now: Date }): Promise<FeedBatch<FeedItem>> {
    return this.#play(sourceId, this.#script.headlineSourceId, request.now, () => {
      const fresh = this.#script
        .headlines(request.now)
        .filter((item) => !this.#seen.has(item.id) && Date.parse(item.createdAt) > request.since.getTime());
      for (const item of fresh) this.#seen.set(item.id, request.now.getTime());
      return structuredClone(fresh);
    });
  }

  countStories(sourceId: string, request: { term: string; since: Date }): Promise<number> {
    return new Promise((resolve) => {
      this.#check(sourceId, this.#script.headlineSourceId);
      resolve(this.#script.storyCounts[request.term] ?? 0);
    });
  }

  status(now: Date): Promise<{ sourceId: string; lastSuccessAt: string | null; itemsLast24h: number }[]> {
    const dayAgo = now.getTime() - MS_PER_DAY;
    const catalog = this.#lastSuccess.get(this.#script.catalogSourceId);
    const headlines = this.#lastSuccess.get(this.#script.headlineSourceId);
    return Promise.resolve([
      {
        sourceId: this.#script.catalogSourceId,
        lastSuccessAt: catalog?.at.toISOString() ?? null,
        itemsLast24h: catalog !== undefined && catalog.at.getTime() >= dayAgo ? catalog.items : 0,
      },
      {
        sourceId: this.#script.headlineSourceId,
        lastSuccessAt: headlines?.at.toISOString() ?? null,
        itemsLast24h: [...this.#seen.values()].filter((seenAt) => seenAt >= dayAgo).length,
      },
    ]);
  }

  #check(sourceId: string, expected: string): void {
    if (sourceId !== expected) throw new ExternalError('feeds', `${sourceId}: the fake has no such source`, { retryable: false, context: { sourceId } });
    if (this.#failing.has(sourceId)) throw new ExternalError('feeds', `${sourceId}: http_503`, { retryable: true, context: { sourceId, reason: 'http_503' } });
  }

  #play<T>(sourceId: string, expected: string, now: Date, items: () => T[]): Promise<FeedBatch<T>> {
    return new Promise((resolve) => {
      this.#check(sourceId, expected);
      const played = items();
      this.#lastSuccess.set(sourceId, { at: now, items: played.length });
      resolve({ sourceId, polled: true, items: played, failedQueries: 0 });
    });
  }
}
