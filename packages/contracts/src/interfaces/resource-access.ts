/**
 * Interfaces of the six resource access components (MODELORA.md 4.1).
 *
 * Each encapsulates how one outside resource is reached. Engines and managers depend on these
 * types only; implementations are constructed by the job's composition file alone (R7).
 *
 * Failure contract (12.2): a method that reaches the outside world throws `ExternalError` when the
 * resource fails. A method that finds our own stored data malformed throws `ContractError`, which
 * is a bug and aborts the tick.
 */
import type { z } from 'zod';

import type { NewEvent, StoredEvent, EventType } from '../events.ts';
import type { DateId, HourId } from '../primitives.ts';
import type {
  Health,
  Manifest,
  PublishedCitizenProfile,
  PublishedDay,
  PublishedHour,
  PublishedState,
  Recap,
} from '../published/index.ts';
import type { Observation, RegistryAlias, RegistryEntity, RegistryHold, Sighting } from '../registry.ts';
import type { Rules } from '../rules.ts';
import type { CatalogEntry, FeedItem } from '../signal.ts';
import type { VillageState } from '../state.ts';
import type { Dependency, ModelTask } from '../vocab.ts';

/** One failure of an outside dependency, recorded in `runs.degradations` (12.2). */
export type Degradation = {
  dependency: Dependency;
  /** Which part failed: a feed source id or a model id. */
  target: string;
  reason: string;
  count: number;
};

// ---- Feeds ----------------------------------------------------------------------------------

/** The result of polling one source. `polled` is false when the poll interval has not elapsed. */
export type FeedBatch<T> = {
  sourceId: string;
  polled: boolean;
  items: T[];
  /** Queries that failed while others succeeded. The caller records them as a degradation (12.2). */
  failedQueries: number;
};

export interface FeedsAccess {
  /** Fetches the model catalog of a `data` source. */
  fetchCatalog(sourceId: string, now: Date): Promise<FeedBatch<CatalogEntry>>;
  /**
   * Searches a `text` source for stories mentioning each term, newer than `since`.
   * Returns only items not seen before, and remembers them.
   */
  fetchHeadlines(sourceId: string, request: { terms: string[]; since: Date; now: Date }): Promise<FeedBatch<FeedItem>>;
  /** How many stories mention a term since a date. Used once, to rank the founding cast (6.2). */
  countStories(sourceId: string, request: { term: string; since: Date }): Promise<number>;
  /** When each source last answered, and how many items it gave in the last 24 hours (13.3). */
  status(now: Date): Promise<{ sourceId: string; lastSuccessAt: string | null; itemsLast24h: number }[]>;
}

// ---- Model ----------------------------------------------------------------------------------

export type ChatMessage = { role: 'system' | 'user'; content: string };

/** The form a reply must take. The same schema is sent to the provider and checked locally (8.3). */
export type ModelForm<T> = { name: string; schema: z.ZodType<T> };

export type ModelUsage = { promptTokens: number; completionTokens: number; totalTokens: number };

/**
 * The outcome of one `complete` call. A failure is a value, not an exception, because falling back
 * to a non-model path is normal operation (8.3 step 6).
 */
export type ModelOutcome<T> =
  | { ok: true; value: T; modelId: string; usage: ModelUsage; degradations: Degradation[]; retired: string[] }
  | { ok: false; reason: 'budget' | 'chain_exhausted'; degradations: Degradation[]; retired: string[] };

export type ModelUsageRow = {
  modelId: string;
  /** UTC day. */
  date: DateId;
  requests: number;
  tokens: number;
  fallbacks: number;
};

export interface ModelAccess {
  /** The single way to reach the language model (8.1). Follows the procedure of Section 8.3. */
  complete<T>(task: ModelTask, messages: ChatMessage[], form: ModelForm<T>): Promise<ModelOutcome<T>>;
  /** Requests and tokens per model for one UTC day (8.5). */
  usage(date: DateId): Promise<ModelUsageRow[]>;
  /** Models marked retired after a "not found" or "decommissioned" answer (8.6). */
  retiredModels(): Promise<string[]>;
}

// ---- Registry -------------------------------------------------------------------------------

export interface RegistryAccess {
  listEntities(): Promise<RegistryEntity[]>;
  getEntity(id: string): Promise<RegistryEntity | null>;
  upsertEntities(entities: RegistryEntity[]): Promise<void>;
  listAliases(): Promise<RegistryAlias[]>;
  upsertAliases(aliases: RegistryAlias[]): Promise<void>;
  /** The running record of every catalog id seen so far. */
  listSightings(): Promise<Sighting[]>;
  latestObservation(): Promise<Observation | null>;
  /** Records one observation and the sightings it changed, in one transaction. */
  saveObservation(observation: Observation, changed: Sighting[]): Promise<void>;
  openHold(hold: RegistryHold): Promise<void>;
  getHold(id: string): Promise<RegistryHold | null>;
  listHolds(status: RegistryHold['status']): Promise<RegistryHold[]>;
  resolveHold(id: string, status: 'released' | 'superseded', hourId: HourId): Promise<void>;
}

// ---- Event log ------------------------------------------------------------------------------

export type TickRecord = {
  hourId: HourId;
  status: 'started' | 'completed';
  seed: string;
  eventCount: number;
  startedAt: string;
  completedAt: string | null;
};

export type Checkpoint = {
  hourId: HourId;
  /** The state after every event up to and including this hour. */
  state: VillageState;
  stateHash: string;
};

export type Founding = { hour: HourId; seed: string };

/** One row of the `runs` table (13.2). */
export type RunRecord = {
  id: string;
  startedAt: string;
  endedAt: string;
  hoursSimulated: number;
  feedItems: Record<string, number>;
  signalsByKind: Record<string, number>;
  itemsRejected: number;
  holds: number;
  eventsWritten: number;
  modelUsage: Record<string, { requests: number; tokens: number }>;
  degradations: Degradation[];
  exitCode: 0 | 1 | 2;
  gitCommit: string | null;
};

export interface EventLogAccess {
  /** The founding hour and seed. Null before the village is founded. */
  getFounding(): Promise<Founding | null>;
  /** Records the founding once, with the genesis state as the first checkpoint. Fails if already founded. */
  found(founding: Founding, genesis: Checkpoint): Promise<void>;
  isPaused(): Promise<boolean>;
  setPaused(paused: boolean): Promise<void>;

  latestCompletedTick(): Promise<TickRecord | null>;
  getTick(hourId: HourId): Promise<TickRecord | null>;
  /**
   * Marks a tick as started, so a run that dies half way leaves a trace. Beginning a tick that
   * already has a row changes nothing and returns the row as it is.
   */
  beginTick(tick: { hourId: HourId; seed: string }): Promise<TickRecord>;
  /**
   * Writes one tick in a single transaction: its events and its `completed` row.
   * A tick that is already complete is left untouched and `written` is false (7.9).
   */
  writeTick(tick: { hourId: HourId; seed: string; events: NewEvent[] }): Promise<{ written: boolean; eventCount: number }>;
  /**
   * Appends events that are not part of a tick: intake from the News manager, and redactions.
   * Events whose id is already stored are skipped, so a retried run appends once.
   */
  appendOutsideTick(events: NewEvent[]): Promise<{ appended: number }>;

  readByHourRange(from: HourId, to: HourId): Promise<StoredEvent[]>;
  readAfter(seq: number, limit: number): Promise<StoredEvent[]>;
  readByType<T extends EventType>(type: T, from: HourId, to: HourId): Promise<Extract<StoredEvent, { type: T }>[]>;
  getEvent(id: string): Promise<StoredEvent | null>;
  /** Totals for the status page: rows in the log, and rows written in a UTC month (13.3). */
  counts(month: string): Promise<{ eventRows: number; rowsWrittenThisMonth: number }>;

  saveCheckpoint(checkpoint: Checkpoint): Promise<void>;
  /** The newest checkpoint at or before the hour. */
  loadCheckpoint(atOrBefore: HourId): Promise<Checkpoint | null>;
  listCheckpoints(): Promise<{ hourId: HourId; stateHash: string }[]>;

  recordRun(run: RunRecord): Promise<void>;
  recentRuns(limit: number): Promise<RunRecord[]>;
}

// ---- Rules ----------------------------------------------------------------------------------

export interface RulesAccess {
  /** Loads and validates every rules file and computes the `rulesVersion` hash (R10). */
  load(): Promise<Rules>;
}

// ---- Published ------------------------------------------------------------------------------

/**
 * Writes the viewer's data (9.4). Every method validates before writing. Writing an hour whose
 * content differs from what is stored raises its `rev`; writing identical content changes nothing.
 */
export interface PublishedAccess {
  putManifest(manifest: Manifest): Promise<void>;
  putDay(day: PublishedDay): Promise<void>;
  /** `rev` in the argument is ignored: the stored revision is returned. */
  putHour(hour: PublishedHour): Promise<{ rev: number; changed: boolean }>;
  putState(state: PublishedState): Promise<void>;
  putCitizen(profile: PublishedCitizenProfile): Promise<void>;
  putRecap(recap: Recap): Promise<void>;
  putHealth(health: Health): Promise<void>;

  getManifest(): Promise<Manifest | null>;
  getDay(date: DateId): Promise<PublishedDay | null>;
  getHour(hourId: HourId): Promise<PublishedHour | null>;
  getState(hourId: HourId): Promise<PublishedState | null>;
  getCitizen(id: string): Promise<PublishedCitizenProfile | null>;
  getRecap(): Promise<Recap | null>;
  getHealth(): Promise<Health | null>;
  /** How many hours are published. */
  countHours(): Promise<number>;
}
