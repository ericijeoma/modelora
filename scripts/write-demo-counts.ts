/**
 * Writes `scenarios/demo/story-counts.json`: for each model line in the saved catalog
 * (`scenarios/fixtures/openrouter-models.json`), how many Hacker News stories mentioned it in the
 * 30 days before the counts were taken. `pnpm job demo-seed` ranks its founding cast with them,
 * exactly as the live founding ranks it with counts it takes itself (6.2). The counts are real
 * and dated; run this again to refresh them:
 *
 *   node scripts/write-demo-counts.ts
 *
 * It sends one request per line, one a second, with the User-Agent of config/feeds.json.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { FeedsConfigSchema, IdentityRulesSchema } from '@modelora/contracts';
import { parseCatalogId } from '@modelora/engines';
import { compareText } from '@modelora/utilities';

const ROOT = resolve(import.meta.dirname, '..');
const WINDOW_DAYS = 30;
const SEARCH = 'https://hn.algolia.com/api/v1/search_by_date';

type Raw = { data: { id: string }[] };
const catalog = JSON.parse(readFileSync(join(ROOT, 'scenarios', 'fixtures', 'openrouter-models.json'), 'utf8')) as Raw;
const identity = IdentityRulesSchema.parse(JSON.parse(readFileSync(join(ROOT, 'rules', 'identity.json'), 'utf8')));
const feeds = FeedsConfigSchema.parse(JSON.parse(readFileSync(join(ROOT, 'config', 'feeds.json'), 'utf8')));

// The search term of a line is its slug in words, as the News manager searches it (lineTerm).
const terms = new Set<string>();
for (const entry of catalog.data) {
  const parsed = parseCatalogId(entry.id, identity);
  if (parsed.ok) terms.add(parsed.parsed.lineSlug.replaceAll('-', ' '));
}

const takenAt = new Date();
const since = Math.floor(takenAt.getTime() / 1000) - WINDOW_DAYS * 86_400;
const counts: Record<string, number> = {};
for (const term of [...terms].sort(compareText)) {
  const url = new URL(SEARCH);
  url.searchParams.set('tags', 'story');
  url.searchParams.set('query', term);
  url.searchParams.set('numericFilters', `created_at_i>${String(since)}`);
  url.searchParams.set('hitsPerPage', '0');
  let hits: number | null = null;
  // A dropped request is asked again; three failures leave the term out.
  for (let attempt = 0; attempt < 3 && hits === null; attempt += 1) {
    const [answer] = await Promise.allSettled([fetch(url, { headers: { 'user-agent': feeds.userAgent }, signal: AbortSignal.timeout(15_000) }).then(async (response) => (response.ok ? ((await response.json()) as { nbHits: number }).nbHits : null))]);
    if (answer.status === 'fulfilled') hits = answer.value;
    await new Promise((done) => setTimeout(done, 1000));
  }
  if (hits !== null) counts[term] = hits;
  process.stdout.write(`${term}: ${hits === null ? 'failed' : String(hits)}\n`);
}

writeFileSync(
  join(ROOT, 'scenarios', 'demo', 'story-counts.json'),
  `${JSON.stringify({ source: SEARCH, takenAt: takenAt.toISOString(), windowDays: WINDOW_DAYS, counts }, null, 2)}\n`,
);
process.stdout.write(`write-demo-counts: ${String(Object.keys(counts).length)} of ${String(terms.size)} lines counted\n`);
