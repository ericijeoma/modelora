/**
 * Parsers for the three feed formats (MODELORA.md 6.1). Each turns an outside response into our
 * own shapes and keeps only the fields the village uses: never an article body.
 *
 * Feed responses are untrusted. A response that does not have the expected shape is an
 * `ExternalError` (12.2), not a bug of ours.
 */
import { CatalogEntrySchema, FeedItemSchema } from '@modelora/contracts';
import type { CatalogEntry, FeedItem } from '@modelora/contracts';
import { compareText, ExternalError, hashText } from '@modelora/utilities';
import { XMLParser } from 'fast-xml-parser';
import { z } from 'zod';

const MAX_TITLE = 500;
const MAX_URL = 2000;
const HN_DOMAIN = 'news.ycombinator.com';

function malformed(sourceId: string, what: string, error: z.ZodError | null): ExternalError {
  const [issue] = error?.issues ?? [];
  const detail = issue === undefined ? '' : `: ${issue.path.map(String).join('.')}: ${issue.message}`;
  return new ExternalError('feeds', `${sourceId} answered with ${what}${detail}`, { retryable: false, context: { sourceId } });
}

/** A value that passed the outside schema must also pass ours; if not, the feed sent something we cannot represent. */
function conform<S extends z.ZodType>(sourceId: string, what: string, schema: S, value: unknown): z.infer<S> {
  const result = schema.safeParse(value);
  if (!result.success) throw malformed(sourceId, what, result.error);
  return result.data;
}

/** The host of a URL without `www.`. Null when the text is not an http(s) URL. */
function domainOf(url: string): string | null {
  if (!URL.canParse(url)) return null;
  const parsed = new URL(url);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  return parsed.hostname.replace(/^www\./, '').toLowerCase();
}

// ---- OpenRouter catalog ---------------------------------------------------------------------

const OpenRouterModel = z.object({
  id: z.string().min(1),
  name: z.string(),
  created: z.number(),
  context_length: z.number().nullable(),
  architecture: z.object({ input_modalities: z.array(z.string()), output_modalities: z.array(z.string()) }),
  supported_parameters: z.array(z.string()),
  endpoints: z.array(z.string()).optional(),
  pricing: z.object({ prompt: z.string(), completion: z.string() }),
  expiration_date: z.string().nullable().optional(),
});
const OpenRouterCatalog = z.object({ data: z.array(OpenRouterModel) });

/**
 * US dollars per token, as text, to US dollars per million tokens. Routers list a price of `-1`,
 * meaning "it varies": that is kept as 0, and such entries are not citizens anyway (6.2).
 */
function pricePerMillion(perToken: string): number | null {
  const value = Number(perToken);
  if (!Number.isFinite(value)) return null;
  return value < 0 ? 0 : Math.round(value * 1e12) / 1e6;
}

/** `GET https://openrouter.ai/api/v1/models` to catalog entries, sorted by id. */
export function parseOpenRouterCatalog(sourceId: string, body: unknown): CatalogEntry[] {
  const catalog = OpenRouterCatalog.safeParse(body);
  if (!catalog.success) throw malformed(sourceId, 'a malformed catalog', catalog.error);
  const entries = catalog.data.data.map((model) =>
    conform(sourceId, `a catalog entry we cannot represent (${model.id.slice(0, 80)})`, CatalogEntrySchema, {
      id: model.id,
      name: model.name,
      createdAt: Math.trunc(model.created),
      contextLength: Math.trunc(model.context_length ?? 0),
      inputModalities: [...model.architecture.input_modalities].sort(compareText),
      outputModalities: [...model.architecture.output_modalities].sort(compareText),
      supportedParameters: [...model.supported_parameters].sort(compareText),
      endpoints: [...(model.endpoints ?? [])].sort(compareText),
      promptPrice: pricePerMillion(model.pricing.prompt),
      completionPrice: pricePerMillion(model.pricing.completion),
      expirationDate: model.expiration_date ?? null,
    }),
  );
  const ids = new Set(entries.map((entry) => entry.id));
  if (ids.size !== entries.length) throw malformed(sourceId, 'a catalog that lists the same id twice', null);
  return entries.sort((a, b) => (a.id < b.id ? -1 : 1));
}

// ---- Hacker News search ---------------------------------------------------------------------

const HnHit = z.object({
  objectID: z.string().min(1),
  title: z.string().nullable().optional(),
  url: z.string().nullable().optional(),
  points: z.number().nullable().optional(),
  num_comments: z.number().nullable().optional(),
  created_at_i: z.number(),
});
const HnSearch = z.object({ hits: z.array(HnHit), nbHits: z.number() });

/**
 * `GET https://hn.algolia.com/api/v1/search_by_date` to feed items. The story text and comments
 * are dropped. A hit without a title is not a story and is skipped.
 */
export function parseHnSearch(sourceId: string, body: unknown, fetchedAt: Date): { items: FeedItem[]; totalHits: number } {
  const search = HnSearch.safeParse(body);
  if (!search.success) throw malformed(sourceId, 'a malformed search result', search.error);
  const items: FeedItem[] = [];
  for (const hit of search.data.hits) {
    const title = (hit.title ?? '').trim();
    if (title === '') continue;
    const url = hit.url !== null && hit.url !== undefined && hit.url.length <= MAX_URL && domainOf(hit.url) !== null ? hit.url : null;
    items.push(
      conform(sourceId, `a story we cannot represent (${hit.objectID.slice(0, 40)})`, FeedItemSchema, {
        id: `${sourceId}:${hit.objectID}`,
        sourceId,
        title: title.slice(0, MAX_TITLE),
        url,
        domain: url === null ? HN_DOMAIN : domainOf(url),
        points: Math.max(0, Math.trunc(hit.points ?? 0)),
        comments: Math.max(0, Math.trunc(hit.num_comments ?? 0)),
        createdAt: new Date(hit.created_at_i * 1000).toISOString(),
        fetchedAt: fetchedAt.toISOString(),
      }),
    );
  }
  return { items, totalHits: Math.max(0, Math.trunc(search.data.nbHits)) };
}

// ---- RSS and Atom ---------------------------------------------------------------------------

const xml = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@',
  textNodeName: '#text',
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: true,
  // One item must still be a list.
  isArray: (tagName) => tagName === 'item' || tagName === 'entry' || tagName === 'link',
});

/** The text of an element, whether it parsed to plain text or to an object with attributes. */
function textOf(node: unknown): string {
  if (typeof node === 'string') return node.trim();
  if (typeof node === 'number') return String(node);
  if (Array.isArray(node)) return textOf(node[0]);
  if (typeof node === 'object' && node !== null && '#text' in node) return textOf(node['#text']);
  return '';
}

function recordOf(node: unknown): Record<string, unknown> | null {
  return typeof node === 'object' && node !== null && !Array.isArray(node) ? (node as Record<string, unknown>) : null;
}

function listOf(node: unknown): unknown[] {
  if (Array.isArray(node)) return node;
  return node === undefined || node === null ? [] : [node];
}

/** The page an Atom entry points to: the `alternate` link, or the first link with an address. */
function atomLink(entry: Record<string, unknown>): string {
  const links = listOf(entry.link).map(recordOf);
  const chosen = links.find((link) => link?.['@rel'] === 'alternate') ?? links.find((link) => typeof link?.['@href'] === 'string');
  return typeof chosen?.['@href'] === 'string' ? chosen['@href'].trim() : '';
}

/**
 * An RSS 2.0 or Atom document to feed items. Only the title, link and date of each item are read:
 * descriptions and content are never kept. An item without a title, a usable link or a readable
 * date is skipped and counted.
 */
export function parseRss(sourceId: string, document: string, fetchedAt: Date): { items: FeedItem[]; skipped: number } {
  let root: Record<string, unknown> | null;
  try {
    root = recordOf(xml.parse(document));
  } catch (cause) {
    throw new ExternalError('feeds', `${sourceId} answered with a document that is not XML`, { retryable: false, context: { sourceId }, cause });
  }
  const channel = recordOf(recordOf(root?.rss)?.channel);
  const feed = recordOf(root?.feed);
  if (channel === null && feed === null) throw malformed(sourceId, 'a document that is neither RSS nor Atom', null);

  const raw =
    channel !== null
      ? listOf(channel.item).map((node) => {
          const item = recordOf(node) ?? {};
          const link = textOf(listOf(item.link)[0]);
          return { title: textOf(item.title), link, key: textOf(item.guid) || link, date: textOf(item.pubDate) || textOf(item['dc:date']) };
        })
      : listOf(feed?.entry).map((node) => {
          const entry = recordOf(node) ?? {};
          const link = atomLink(entry);
          return { title: textOf(entry.title), link, key: textOf(entry.id) || link, date: textOf(entry.published) || textOf(entry.updated) };
        });

  const items: FeedItem[] = [];
  const seen = new Set<string>();
  let skipped = 0;
  for (const entry of raw) {
    const domain = entry.link.length <= MAX_URL ? domainOf(entry.link) : null;
    const created = Date.parse(entry.date);
    if (entry.title === '' || domain === null || Number.isNaN(created) || seen.has(entry.key)) {
      skipped += 1;
      continue;
    }
    seen.add(entry.key);
    items.push(
      conform(sourceId, 'a feed item we cannot represent', FeedItemSchema, {
        id: `${sourceId}:${hashText(entry.key)}`,
        sourceId,
        title: entry.title.slice(0, MAX_TITLE),
        url: entry.link,
        domain,
        points: 0,
        comments: 0,
        createdAt: new Date(created).toISOString(),
        fetchedAt: fetchedAt.toISOString(),
      }),
    );
  }
  return { items, skipped };
}
