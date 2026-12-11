/**
 * Schemas for the four files in `config/` (MODELORA.md 3.3, 6.1, 8.5).
 *
 * Config holds deployment facts: names, limits, model ids, feed URLs. Behaviour lives in `rules/`.
 * Every object is strict, so a misspelt key fails validation with its name in the message.
 */
import { z } from 'zod';

import { EntityIdSchema } from './primitives.ts';
import { MODEL_TASKS } from './vocab.ts';

/** `config/town.json` */
export const TownConfigSchema = z.strictObject({
  villageName: z.string().min(1).max(40),
  /** Hours simulated ahead of the real clock, so the viewer always has a script (3.5). */
  leadHours: z.number().int().min(0).max(12),
  /** Most hours simulated in one run while catching up (7.9). */
  maxCatchUpHoursPerRun: z.number().int().min(1).max(48),
  /** Behind by more than this many hours, the village takes the long sleep (7.9). */
  longSleepAfterHours: z.number().int().min(1),
  /** Free-plan allowance of database row writes per month, for the storage tile (13.3). */
  storage: z.strictObject({
    monthlyRowWriteAllowance: z.number().int().min(1),
  }),
});
export type TownConfig = z.infer<typeof TownConfigSchema>;

/** `config/budgets.json` (8.5). These are the binding numbers for every model call. */
export const BudgetsConfigSchema = z.strictObject({
  requestsPerModelPerDay: z.number().int().min(0),
  tokensPerModelPerDay: z.number().int().min(0),
  tokensPerRequest: z.number().int().min(1),
  minSecondsBetweenRequests: z.number().min(0),
  requestTimeoutSeconds: z.number().min(1).max(120),
  /** Characters per token used for the estimate before a call: `ceil(characters / 3.5)`. */
  charsPerToken: z.number().min(1).max(10),
  /** The run alerts when the budget is exhausted before this UTC hour (12.2). */
  exhaustedBeforeHourAlerts: z.number().int().min(0).max(23),
});
export type BudgetsConfig = z.infer<typeof BudgetsConfigSchema>;

const ModelChainSchema = z.array(z.string().min(1).max(100)).min(1);

/** `config/models.json` (3.3, 8.6). Model ids live here, never in code. */
export const ModelsConfigSchema = z.strictObject({
  /** `low`, `medium`, or `high` for the gpt-oss models (DECISIONS.md V-3.3). */
  reasoningEffort: z.enum(['low', 'medium', 'high']),
  /** Cap on output tokens per request, including hidden reasoning. */
  maxCompletionTokens: z.strictObject(
    Object.fromEntries(MODEL_TASKS.map((task) => [task, z.number().int().min(64).max(8192)])) as Record<
      (typeof MODEL_TASKS)[number],
      z.ZodNumber
    >,
  ),
  /** The ordered fallback chain for each task. */
  chains: z.strictObject(
    Object.fromEntries(MODEL_TASKS.map((task) => [task, ModelChainSchema])) as Record<
      (typeof MODEL_TASKS)[number],
      typeof ModelChainSchema
    >,
  ),
});
export type ModelsConfig = z.infer<typeof ModelsConfigSchema>;

const FeedSourceBase = {
  id: EntityIdSchema,
  url: z.url({ protocol: /^https$/ }),
  /** Never poll a source more often than this (6.1). */
  pollIntervalMinutes: z.number().int().min(1),
  enabled: z.boolean(),
};

export const FeedSourceSchema = z.discriminatedUnion('format', [
  z.strictObject({ ...FeedSourceBase, kind: z.literal('data'), format: z.literal('openrouter-catalog') }),
  z.strictObject({
    ...FeedSourceBase,
    kind: z.literal('text'),
    format: z.literal('hn-search'),
    /** Most queries sent in one run (6.1). */
    maxQueriesPerRun: z.number().int().min(1).max(100),
    /** Every term is covered at least once in this many hours (6.1). */
    coverEveryHours: z.number().int().min(1).max(24),
    hitsPerQuery: z.number().int().min(1).max(100),
  }),
  z.strictObject({ ...FeedSourceBase, kind: z.literal('text'), format: z.literal('rss') }),
]);
export type FeedSource = z.infer<typeof FeedSourceSchema>;

/** `config/feeds.json` (6.1). */
export const FeedsConfigSchema = z
  .strictObject({
    /** Sent with every request so the source can identify the client (6.1). */
    userAgent: z.string().min(10).max(200),
    timeoutSeconds: z.number().min(1).max(60),
    maxRetries: z.number().int().min(0).max(5),
    /** Most headlines sent to the interpreter in one request (8.2). */
    maxHeadlinesPerRun: z.number().int().min(1).max(20),
    sources: z.array(FeedSourceSchema).min(1),
  })
  .superRefine((config, ctx) => {
    const seen = new Set<string>();
    config.sources.forEach((source, index) => {
      if (seen.has(source.id)) {
        ctx.addIssue({ code: 'custom', path: ['sources', index, 'id'], message: `duplicate source id "${source.id}"` });
      }
      seen.add(source.id);
    });
  });
export type FeedsConfig = z.infer<typeof FeedsConfigSchema>;

/** File name to schema, for `pnpm config:validate` and the config loader. */
export const CONFIG_SCHEMAS = {
  'town.json': TownConfigSchema,
  'budgets.json': BudgetsConfigSchema,
  'models.json': ModelsConfigSchema,
  'feeds.json': FeedsConfigSchema,
} as const;
export type ConfigFileName = keyof typeof CONFIG_SCHEMAS;
export const CONFIG_FILE_NAMES = Object.keys(CONFIG_SCHEMAS) as ConfigFileName[];

export type Config = {
  town: TownConfig;
  budgets: BudgetsConfig;
  models: ModelsConfig;
  feeds: FeedsConfig;
};
