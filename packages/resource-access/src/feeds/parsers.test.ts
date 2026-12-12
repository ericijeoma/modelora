// S3.5: the parsers, on the saved real responses.
import { CatalogEntrySchema, FeedItemSchema } from '@modelora/contracts';
import { compareText, ExternalError } from '@modelora/utilities';
import { readRepoJson, readRepoText } from '@modelora/testkit';
import { describe, expect, it } from 'vitest';

import { parseHnSearch, parseOpenRouterCatalog, parseRss } from './parsers.ts';

const FETCHED = new Date('2026-12-10T12:00:00.000Z');

describe('parseOpenRouterCatalog (S3.5)', () => {
  const saved = readRepoJson('scenarios/fixtures/openrouter-models.json');

  it('parses every entry of the saved real catalog', () => {
    const entries = parseOpenRouterCatalog('openrouter', saved);
    expect(entries).toHaveLength(474);
    for (const entry of entries) expect(CatalogEntrySchema.safeParse(entry).success).toBe(true);
    expect(entries.map((entry) => entry.id)).toEqual(entries.map((entry) => entry.id).sort(compareText));
  });

  it('reads the fields the village uses, with prices per million tokens', () => {
    const entry = parseOpenRouterCatalog('openrouter', saved).find((candidate) => candidate.id === 'google/gemini-nano-banana-3');
    expect(entry).toEqual({
      id: 'google/gemini-nano-banana-3',
      name: 'Google: Nano Banana 3',
      createdAt: 1796749366,
      contextLength: 131072,
      inputModalities: ['image', 'text'],
      outputModalities: ['image', 'text'],
      supportedParameters: [
        'include_reasoning',
        'max_tokens',
        'reasoning',
        'reasoning_effort',
        'response_format',
        'seed',
        'structured_outputs',
        'temperature',
        'tool_choice',
        'tools',
        'top_p',
      ],
      endpoints: ['/api/v1/chat/completions', '/api/v1/completions', '/api/v1/images', '/api/v1/messages', '/api/v1/responses'],
      promptPrice: 1.5,
      completionPrice: 7.5,
      expirationDate: null,
    });
  });

  it('keeps an announced expiration date, and reads a router price of -1 as 0', () => {
    const entries = parseOpenRouterCatalog('openrouter', saved);
    expect(entries.find((entry) => entry.id === 'openai/gpt-5-pro')?.expirationDate).toBe('2026-12-11');
    expect(entries.find((entry) => entry.id === 'openrouter/auto')).toMatchObject({ promptPrice: 0, completionPrice: 0 });
    expect(entries.every((entry) => entry.promptPrice >= 0 && entry.completionPrice >= 0)).toBe(true);
  });

  const model = {
    id: 'oakhouse/ember-2',
    name: 'Oakhouse: Ember 2',
    created: 1790000000.7,
    context_length: null,
    architecture: { input_modalities: ['text'], output_modalities: ['text'] },
    supported_parameters: [],
    pricing: { prompt: '0.000003', completion: '0.000015' },
  };

  it('accepts an entry without optional fields', () => {
    expect(parseOpenRouterCatalog('openrouter', { data: [model] })).toEqual([
      {
        id: 'oakhouse/ember-2',
        name: 'Oakhouse: Ember 2',
        createdAt: 1790000000,
        contextLength: 0,
        inputModalities: ['text'],
        outputModalities: ['text'],
        supportedParameters: [],
        endpoints: [],
        promptPrice: 3,
        completionPrice: 15,
        expirationDate: null,
      },
    ]);
    expect(parseOpenRouterCatalog('openrouter', { data: [] })).toEqual([]);
  });

  it.each([
    ['not an object', 'nope'],
    ['no data list', { models: [] }],
    ['an entry without an id', { data: [{ ...model, id: '' }] }],
    ['an entry without pricing', { data: [{ ...model, pricing: undefined }] }],
    ['a price that is not a number', { data: [{ ...model, pricing: { prompt: 'free', completion: '0' } }] }],
    ['an expiration that is not a date', { data: [{ ...model, expiration_date: 'soon' }] }],
    ['the same id twice', { data: [model, model] }],
  ])('refuses %s as an ExternalError that is not worth retrying', (_name, body) => {
    const failure = (() => {
      try {
        parseOpenRouterCatalog('openrouter', body);
        return null;
      } catch (error) {
        if (!(error instanceof ExternalError)) throw error;
        return error;
      }
    })();
    expect(failure).toBeInstanceOf(ExternalError);
    expect(failure?.dependency).toBe('feeds');
    expect(failure?.retryable).toBe(false);
    expect(failure?.message).toContain('openrouter answered with');
  });
});

describe('parseHnSearch (S3.5)', () => {
  const saved = readRepoJson('scenarios/fixtures/hn-search.json');

  it('parses every hit of the saved real search result, keeping no story text', () => {
    const { items, totalHits } = parseHnSearch('hackernews', saved, FETCHED);
    expect(items).toHaveLength(20);
    expect(totalHits).toBe(1053);
    for (const item of items) {
      expect(FeedItemSchema.safeParse(item).success).toBe(true);
      expect(Object.keys(item).sort(compareText)).toEqual(['comments', 'createdAt', 'domain', 'fetchedAt', 'id', 'points', 'sourceId', 'title', 'url']);
    }
    expect(JSON.stringify(items)).not.toContain('classic text adventure');
  });

  it('reads the title, link, numbers and times of a story', () => {
    const [first] = parseHnSearch('hackernews', saved, FETCHED).items;
    expect(first).toEqual({
      id: 'hackernews:50836529',
      sourceId: 'hackernews',
      title: 'Show HN: BlaZer, a player for z-machine text games with "vibe" emulation',
      url: 'https://getblazer.neocities.org/',
      domain: 'getblazer.neocities.org',
      points: 2,
      comments: 1,
      createdAt: '2026-12-10T11:06:36.000Z',
      fetchedAt: '2026-12-10T12:00:00.000Z',
    });
  });

  it('gives a story without a link the Hacker News domain, and skips hits without a title', () => {
    const hit = { objectID: '7', title: '  Ask HN: Is Ember any good?  ', url: null, points: null, num_comments: null, created_at_i: 1796900796 };
    const { items } = parseHnSearch(
      'hackernews',
      { nbHits: 4, hits: [hit, { ...hit, objectID: '8', title: null }, { ...hit, objectID: '9', title: '   ' }, { ...hit, objectID: '10', url: 'https://www.Example.org/a?b=1' }, { ...hit, objectID: '11', url: 'javascript:alert(1)' }] },
      FETCHED,
    );
    expect(items.map((item) => [item.id, item.title, item.url, item.domain, item.points, item.comments])).toEqual([
      ['hackernews:7', 'Ask HN: Is Ember any good?', null, 'news.ycombinator.com', 0, 0],
      ['hackernews:10', 'Ask HN: Is Ember any good?', 'https://www.Example.org/a?b=1', 'example.org', 0, 0],
      ['hackernews:11', 'Ask HN: Is Ember any good?', null, 'news.ycombinator.com', 0, 0],
    ]);
  });

  it('cuts an over-long title and drops an over-long link', () => {
    const { items } = parseHnSearch(
      'hackernews',
      { nbHits: 1, hits: [{ objectID: '1', title: 'x'.repeat(600), url: `https://example.org/${'a'.repeat(2100)}`, points: 3.9, num_comments: 2, created_at_i: 1796900796 }] },
      FETCHED,
    );
    expect(items[0]?.title).toHaveLength(500);
    expect(items[0]?.url).toBeNull();
    expect(items[0]?.points).toBe(3);
  });

  it.each([
    ['not an object', 42],
    ['no hits', { nbHits: 0 }],
    ['a hit without an id', { nbHits: 1, hits: [{ title: 't', created_at_i: 1 }] }],
    ['a hit without a time', { nbHits: 1, hits: [{ objectID: '1', title: 't' }] }],
  ])('refuses %s as an ExternalError', (_name, body) => {
    expect(() => parseHnSearch('hackernews', body, FETCHED)).toThrow(ExternalError);
    expect(() => parseHnSearch('hackernews', body, FETCHED)).toThrow('hackernews answered with a malformed search result');
  });
});

describe('parseRss (S3.5)', () => {
  it('parses every item of the saved real feed', () => {
    const { items, skipped } = parseRss('google-ai-blog', readRepoText('scenarios/fixtures/rss-google-ai.xml'), FETCHED);
    expect(skipped).toBe(0);
    expect(items).toHaveLength(20);
    for (const item of items) expect(FeedItemSchema.safeParse(item).success).toBe(true);
    expect(items[0]).toEqual({
      id: expect.stringMatching(/^google-ai-blog:[0-9a-f]{32}$/) as string,
      sourceId: 'google-ai-blog',
      title: 'Try your Google AI Ultra plan in eligible coding agents',
      url: 'https://blog.google/innovation-and-ai/technology/developers-tools/google-ai-ultra-eligible-coding-agents/',
      domain: 'blog.google',
      points: 0,
      comments: 0,
      createdAt: '2026-12-09T22:30:00.000Z',
      fetchedAt: '2026-12-10T12:00:00.000Z',
    });
    expect(new Set(items.map((item) => item.id)).size).toBe(20);
  });

  it('parses an Atom feed, choosing the alternate link', () => {
    const atom = `<?xml version="1.0" encoding="utf-8"?>
      <feed xmlns="http://www.w3.org/2005/Atom">
        <title>Oakhouse changelog</title>
        <entry>
          <title type="html">Ember 2 &amp; friends</title>
          <link rel="self" href="https://oakhouse.example/feed/1.atom"/>
          <link rel="alternate" href="https://oakhouse.example/changelog/ember-2"/>
          <id>tag:oakhouse.example,2026:1</id>
          <updated>2026-12-09T10:00:00Z</updated>
          <content type="html">A long article body that must never be kept.</content>
        </entry>
        <entry>
          <title>Flint 1</title>
          <link href="https://oakhouse.example/changelog/flint-1"/>
          <id>tag:oakhouse.example,2026:2</id>
          <published>2026-12-08T10:00:00Z</published>
          <updated>2026-12-09T11:00:00Z</updated>
        </entry>
      </feed>`;
    const { items, skipped } = parseRss('oakhouse', atom, FETCHED);
    expect(skipped).toBe(0);
    expect(items.map((item) => [item.title, item.url, item.createdAt])).toEqual([
      ['Ember 2 & friends', 'https://oakhouse.example/changelog/ember-2', '2026-12-09T10:00:00.000Z'],
      ['Flint 1', 'https://oakhouse.example/changelog/flint-1', '2026-12-08T10:00:00.000Z'],
    ]);
    expect(JSON.stringify(items)).not.toContain('article body');
  });

  it('skips and counts items without a title, a usable link or a readable date, and repeated items', () => {
    const rss = `<rss version="2.0"><channel><title>t</title>
      <item><title>Good</title><link>https://example.org/1</link><guid>g1</guid><pubDate>Wed, 09 Dec 2026 22:30:00 +0000</pubDate></item>
      <item><title>Good again</title><link>https://example.org/1b</link><guid>g1</guid><pubDate>Wed, 09 Dec 2026 22:30:00 +0000</pubDate></item>
      <item><title></title><link>https://example.org/2</link><pubDate>Wed, 09 Dec 2026 22:30:00 +0000</pubDate></item>
      <item><title>No link</title><pubDate>Wed, 09 Dec 2026 22:30:00 +0000</pubDate></item>
      <item><title>Bad link</title><link>ftp://example.org/3</link><pubDate>Wed, 09 Dec 2026 22:30:00 +0000</pubDate></item>
      <item><title>No date</title><link>https://example.org/4</link></item>
      <item><title>Bad date</title><link>https://example.org/5</link><pubDate>the other day</pubDate></item>
    </channel></rss>`;
    const { items, skipped } = parseRss('blog', rss, FETCHED);
    expect(items.map((item) => item.title)).toEqual(['Good']);
    expect(skipped).toBe(6);
  });

  it('accepts a feed with one item and a feed with none', () => {
    const one = '<rss><channel><item><title>Only</title><link>https://example.org/1</link><pubDate>Wed, 09 Dec 2026 22:30:00 +0000</pubDate></item></channel></rss>';
    expect(parseRss('blog', one, FETCHED).items).toHaveLength(1);
    expect(parseRss('blog', '<rss><channel><title>empty</title></channel></rss>', FETCHED)).toEqual({ items: [], skipped: 0 });
    expect(parseRss('blog', '<feed xmlns="http://www.w3.org/2005/Atom"></feed>', FETCHED)).toEqual({ items: [], skipped: 0 });
  });

  it.each([
    ['a web page', '<html><body>Not found</body></html>'],
    ['JSON', '{"error":"not found"}'],
    ['nothing', ''],
  ])('refuses %s as an ExternalError', (_name, document) => {
    expect(() => parseRss('blog', document, FETCHED)).toThrow(ExternalError);
  });
});
