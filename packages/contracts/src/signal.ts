/**
 * Feed items and signals (MODELORA.md Section 6).
 *
 * A feed item is a raw thing fetched from outside. A signal is a structured fact extracted from feed
 * items. Raw titles stop at the Interpreting engine: only signals travel further.
 */
import { z } from 'zod';

import {
  CountSchema,
  DateIdSchema,
  EntityIdSchema,
  HashSchema,
  HourIdSchema,
  HouseIdSchema,
  LoudnessSchema,
  PercentSchema,
  SubjectIdSchema,
  ValenceSchema,
} from './primitives.ts';
import { BOUNDS } from './vocab.ts';

/** Signal kinds derived from catalog data. They need no model (6.4). */
export const DATA_SIGNAL_KINDS = [
  'birth',
  'heir_born',
  'update',
  'feature_gained',
  'feature_lost',
  'price_cut',
  'price_rise',
  'death',
] as const;

/** Signal kinds read from headlines by the model (6.4). */
export const TEXT_SIGNAL_KINDS = [
  'praise',
  'criticism',
  'contest_win',
  'contest_loss',
  'feature_announced',
  'retirement_announced',
  'outage',
  'house_good_news',
  'house_bad_news',
  'alliance',
  'rumor',
  'other',
] as const;

/** The twenty signal kinds. A fixed list: adding one crosses contracts, rulebook, and prompt (19). */
export const SIGNAL_KINDS = [...DATA_SIGNAL_KINDS, ...TEXT_SIGNAL_KINDS] as const;

export const DataSignalKindSchema = z.enum(DATA_SIGNAL_KINDS);
export const TextSignalKindSchema = z.enum(TEXT_SIGNAL_KINDS);
export const SignalKindSchema = z.enum(SIGNAL_KINDS);
export type DataSignalKind = z.infer<typeof DataSignalKindSchema>;
export type TextSignalKind = z.infer<typeof TextSignalKindSchema>;
export type SignalKind = z.infer<typeof SignalKindSchema>;

/**
 * One model as the catalog lists it, reduced to the fields the village uses (6.1).
 * Prices are in US dollars per million tokens.
 */
export const CatalogEntrySchema = z.strictObject({
  id: z.string().min(1).max(200),
  name: z.string().max(300),
  createdAt: z.number().int().min(0),
  contextLength: z.number().int().min(0),
  inputModalities: z.array(z.string()),
  outputModalities: z.array(z.string()),
  supportedParameters: z.array(z.string()),
  endpoints: z.array(z.string()),
  promptPrice: z.number().min(0),
  completionPrice: z.number().min(0),
  expirationDate: DateIdSchema.nullable(),
});
export type CatalogEntry = z.infer<typeof CatalogEntrySchema>;

/**
 * One headline. Only the id, source, title, URL, numeric fields, and fetch time are kept (6.1).
 * Article bodies are never stored or published.
 */
export const FeedItemSchema = z.strictObject({
  id: z.string().min(1).max(200),
  sourceId: EntityIdSchema,
  title: z.string().max(500),
  url: z.string().max(2000).nullable(),
  domain: z.string().max(253),
  points: CountSchema,
  comments: CountSchema,
  createdAt: z.iso.datetime(),
  fetchedAt: z.iso.datetime(),
});
export type FeedItem = z.infer<typeof FeedItemSchema>;

/**
 * The portrait of one model: everything the registry knows that the village needs in order to
 * create or update a citizen. Built from catalog data by the identity rules (6.2).
 */
export const ModelPortraitSchema = z.strictObject({
  /** Citizen id: house, line, and generation. */
  id: EntityIdSchema,
  houseId: HouseIdSchema,
  houseName: z.string().min(1).max(80),
  lineId: EntityIdSchema,
  /** Version number as published, for example `4.8`. `0` when the name carries no version. */
  generation: z.string().regex(/^\d+(?:\.\d+)*$/),
  displayName: z.string().min(1).max(80),
  /** The previous generation of the same line, when one is registered. */
  parentId: EntityIdSchema.nullable(),
  /** Normalised capability keys, for example `in:image` or `param:tools` (5.5). */
  capabilities: z.array(z.string().min(1).max(60)),
  contextLength: z.number().int().min(0),
  /** 0 (cheapest) to 100 (dearest), from real prices (5.6). */
  priceLevel: PercentSchema,
  createdAt: z.number().int().min(0),
});
export type ModelPortrait = z.infer<typeof ModelPortraitSchema>;

/** What a signal's loudness was computed from (6.5). */
export const SignalEvidenceSchema = z.strictObject({
  /** Distinct source domains among the merged feed items. */
  domains: z.array(z.string().max(253)),
  /** Sum of Hacker News points among the merged feed items. */
  points: CountSchema,
});
export type SignalEvidence = z.infer<typeof SignalEvidenceSchema>;

/** Extra facts some signal kinds carry. Every field is optional and absent unless it applies. */
export const SignalDataSchema = z.strictObject({
  /** `feature_*`: the catalog capability key, or the keyword the interpreter read from a headline. */
  featureKeyword: z.string().min(1).max(60).optional(),
  /** `retirement_announced`: the announced last day. */
  effectiveDate: DateIdSchema.optional(),
  /** Any signal about a registered model: its current portrait. */
  portrait: ModelPortraitSchema.optional(),
  /** `price_cut` and `price_rise`: the price level before the change. */
  previousPriceLevel: PercentSchema.optional(),
  /** `contest_*`: the opponent. `alliance`: the other house. */
  otherId: EntityIdSchema.optional(),
  /** `rumor` about a model nobody knows: the name as it was heard. */
  strangerName: z.string().min(1).max(80).optional(),
});
export type SignalData = z.infer<typeof SignalDataSchema>;

/** A signal (6.4). */
export const SignalSchema = z.strictObject({
  /** Stable across merges: derived from kind, subject, and the day it was first observed. */
  id: HashSchema,
  kind: SignalKindSchema,
  /** A citizen id, a house id, or `unknown`. */
  subjectId: SubjectIdSchema,
  /** The house concerned, when known. For a citizen subject this is the citizen's house. */
  houseId: HouseIdSchema.nullable(),
  valence: ValenceSchema,
  /** Computed, never guessed by the model (6.5). */
  loudness: LoudnessSchema,
  /** Loudness before this revision: 0 for a new signal, the earlier value after a merge. */
  previousLoudness: LoudnessSchema,
  /** 0 for a new signal. Raised by one each time later feed items merge into it (6.5). */
  revision: CountSchema,
  /** Written fresh by the interpreter or by rules. Never a raw headline. No URL. */
  summary: z.string().min(1).max(BOUNDS.summaryChars),
  feedItemIds: z.array(z.string().min(1).max(200)),
  evidence: SignalEvidenceSchema,
  observedHour: HourIdSchema,
  data: SignalDataSchema,
});
export type Signal = z.infer<typeof SignalSchema>;

export function isDataSignalKind(kind: SignalKind): kind is DataSignalKind {
  return (DATA_SIGNAL_KINDS as readonly string[]).includes(kind);
}

export function isTextSignalKind(kind: SignalKind): kind is TextSignalKind {
  return (TEXT_SIGNAL_KINDS as readonly string[]).includes(kind);
}
