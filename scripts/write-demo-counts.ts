/**
 * Writes `scenarios/demo/story-counts.json`: for each model in the saved catalog
 * (`scenarios/fixtures/openrouter-models.json`), how many Hacker News stories named it, as one exact
 * phrase, in the 30 days before the counts were taken (D-065). `pnpm job demo-seed` ranks its founding cast with them,
 * exactly as the live founding ranks it with counts it takes itself (6.2). The counts are real
 * and dated; run this again to refresh them:
 *
 *   node scripts/write-demo-counts.ts
 *
 * It sends one request per model name, one a second, with the User-Agent of config/feeds.json.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { FeedsConfigSchema, IdentityRulesSchema } from '@modelora/contracts';
import { parseCatalogId, portraitOf, viewOf } from '@modelora/engines';
import { parseOpenRouterCatalog } from '@modelora/resource-access';
import { compareText, eachInOrder, searchPhraseOf } from '@modelora/utilities';

const ROOT = resolve(import.meta.dirname, '..');
const WINDOW_DAYS = 30;
const SEARCH = 'https://hn.algolia.com/api/v1/search_by_date';
/** Requests for one term before it is left out. */
const ATTEMPTS = 3;

const catalog = parseOpenRouterCatalog('openrouter', JSON.parse(readFileSync(join(ROOT, 'scenarios', 'fixtures', 'openrouter-models.json'), 'utf8')));
const identity = IdentityRulesSchema.parse(JSON.parse(readFileSync(join(ROOT, 'rules', 'identity.json'), 'utf8')));
const feeds = FeedsConfigSchema.parse(JSON.parse(readFileSync(join(ROOT, 'config', 'feeds.json'), 'utf8')));

// Each model is searched for as the News manager searches it (searchPhraseOf).
const view = viewOf([], identity);
const terms = new Set<string>();
for (const entry of catalog) {
  const parsed = parseCatalogId(entry.id, identity);
  if (!parsed.ok) continue;
  const portrait = portraitOf(entry, parsed.parsed, view, identity);
  terms.add(searchPhraseOf(portrait.displayName, portrait.houseName));
}

const takenAt = new Date();
const since = Math.floor(takenAt.getTime() / 1000) - WINDOW_DAYS * 86_400;

/**
 * How many stories of the window mention a term. A dropped request is asked again; after three
 * failures it gives null. Every request is followed by a second's wait, so they go one a second.
 */
async function storyCount(url: URL, attempt = 1): Promise<number | null> {
  const [answer] = await Promise.allSettled([fetch(url, { headers: { 'user-agent': feeds.userAgent }, signal: AbortSignal.timeout(15_000) }).then(async (response) => (response.ok ? ((await response.json()) as { nbHits: number }).nbHits : null))]);
  await new Promise((done) => setTimeout(done, 1000));
  const hits = answer.status === 'fulfilled' ? answer.value : null;
  if (hits !== null || attempt >= ATTEMPTS) return hits;
  return storyCount(url, attempt + 1);
}

const counts: Record<string, number> = {};
// One term at a time, never two requests at once: the search is asked one request a second.
await eachInOrder([...terms].sort(compareText), async (term) => {
  const url = new URL(SEARCH);
  url.searchParams.set('tags', 'story');
  url.searchParams.set('query', term);
  url.searchParams.set('typoTolerance', 'false');
  url.searchParams.set('numericFilters', `created_at_i>${String(since)}`);
  url.searchParams.set('hitsPerPage', '0');
  const hits = await storyCount(url);
  if (hits !== null) counts[term] = hits;
  process.stdout.write(`${term}: ${hits === null ? 'failed' : String(hits)}\n`);
});

writeFileSync(
  join(ROOT, 'scenarios', 'demo', 'story-counts.json'),
  `${JSON.stringify({ source: SEARCH, takenAt: takenAt.toISOString(), windowDays: WINDOW_DAYS, counts }, null, 2)}\n`,
);
process.stdout.write(`write-demo-counts: ${String(Object.keys(counts).length)} of ${String(terms.size)} models counted\n`);
