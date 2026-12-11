// S3.13: each enabled feed answers with the expected shape. Real requests, with the configured
// User-Agent, timeout and retries; at most one request per source.
import { CatalogEntrySchema, FeedItemSchema } from '@modelora/contracts';
import { HttpFeeds } from '@modelora/resource-access';
import { memoryDatabase, repoPath } from '@modelora/testkit';
import { createMemoryLogger, loadConfig, systemClock } from '@modelora/utilities';
import { describe, expect, it } from 'vitest';

const config = loadConfig(repoPath('config'));
const enabled = config.feeds.sources.filter((source) => source.enabled);

describe('live feeds (S3.13)', () => {
  it('has at least one enabled data source and one enabled text source', () => {
    expect(enabled.some((source) => source.kind === 'data')).toBe(true);
    expect(enabled.some((source) => source.kind === 'text')).toBe(true);
  });

  it.each(enabled.map((source) => [source.id, source] as const))('%s answers with the expected shape', async (_id, source) => {
    const { database, tablePrefix } = await memoryDatabase();
    try {
      const feeds = new HttpFeeds({ config: config.feeds, database, clock: systemClock, logger: createMemoryLogger().logger, tablePrefix });
      const now = new Date();
      if (source.kind === 'data') {
        const batch = await feeds.fetchCatalog(source.id, now);
        expect(batch.polled).toBe(true);
        expect(batch.items.length).toBeGreaterThan(50);
        for (const entry of batch.items) expect(CatalogEntrySchema.safeParse(entry).success).toBe(true);
        expect(batch.items.some((entry) => entry.id.includes('/'))).toBe(true);
      } else {
        const since = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
        const batch = await feeds.fetchHeadlines(source.id, { terms: ['Claude'], since, now });
        expect(batch.polled).toBe(true);
        expect(batch.failedQueries).toBe(0);
        expect(batch.items.length).toBeGreaterThan(0);
        for (const item of batch.items) {
          expect(FeedItemSchema.safeParse(item).success).toBe(true);
          expect(Date.parse(item.createdAt)).toBeGreaterThan(since.getTime());
        }
      }
      const status = await feeds.status(now);
      expect(status.find((entry) => entry.sourceId === source.id)?.lastSuccessAt).toBe(now.toISOString());
    } finally {
      database.close();
    }
  });
});
