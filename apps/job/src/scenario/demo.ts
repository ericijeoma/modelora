/**
 * The demo village of `pnpm job demo-seed` (14.1): the real model catalog as it was saved on
 * 2026-12-10, its founding cast ranked by real Hacker News story counts (scenarios/demo), and no
 * news at all: the demo invents nothing about any real model or maker. The village lives, talks
 * and keeps its days with the lines the village itself falls back on when no model writes them
 * (rules/templates.json), so the demo needs no model and no network.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { ConfigError } from '@modelora/utilities';
import { z } from 'zod';

import { savedCatalog } from '../composition.ts';
import type { FakeReply, FeedScript } from '../composition.ts';

const CountsSchema = z.strictObject({ source: z.url(), takenAt: z.iso.datetime(), windowDays: z.number().int().min(1), counts: z.record(z.string(), z.number().int().min(0)) });

/** The founding seed of the demo village. */
export const DEMO_SEED = 'demo';

/**
 * A model that leaves every word to the village's own templates: it reads no headline as being
 * about anyone, writes no line (each scene is then told from rules/templates.json), and answers
 * the close of a day with a summary the narrator turns down for its template. Nothing it answers
 * counts as a failure, so the demo's status page shows no degradation of its own making.
 */
export const templateNarrator: FakeReply = ({ task }) => {
  switch (task) {
    case 'interpreting':
      return { records: [] };
    case 'narrating':
      return { scenes: [] };
    case 'episode':
      return { title: 'Untold', summary: 'Untold.', cliffhanger: 'Untold.' };
  }
};

/** The feeds of the demo: the saved catalog, every hour the same, and no headlines. */
export function demoFeeds(root: string): FeedScript {
  const catalog = savedCatalog(join(root, 'scenarios', 'fixtures', 'openrouter-models.json'));
  const path = join(root, 'scenarios', 'demo', 'story-counts.json');
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'));
  } catch (cause) {
    throw new ConfigError(path, 'file', 'cannot be read as JSON: make it with node scripts/write-demo-counts.ts', { cause });
  }
  const counts = CountsSchema.safeParse(raw);
  if (!counts.success) throw new ConfigError(path, counts.error.issues[0]?.path.join('.') ?? 'file', 'does not have the form write-demo-counts.ts writes');
  return { catalogSourceId: 'openrouter', headlineSourceId: 'hackernews', catalog: () => catalog, headlines: () => [], storyCounts: counts.data.counts };
}
