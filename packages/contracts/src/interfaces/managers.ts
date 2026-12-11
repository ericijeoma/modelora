/**
 * Interfaces of the three managers (MODELORA.md 4.1). A manager encapsulates the order of steps in
 * one use case. Managers never import each other: they hand off through the event log (R2).
 */
import type { HourId } from '../primitives.ts';
import type { RegistryHold } from '../registry.ts';
import type { ModelPortrait } from '../signal.ts';
import type { VillageState } from '../state.ts';
import type { VillageStatus } from '../vocab.ts';
import type { Degradation, Founding } from './resource-access.ts';

/** What every manager is told about the run it is part of. */
export type RunContext = {
  runId: string;
  /** The real time of the run. Managers never read a clock themselves. */
  now: Date;
};

export type NewsReport = {
  /** Feed items fetched, by source id. */
  feedItems: Record<string, number>;
  signalsByKind: Record<string, number>;
  itemsRejected: number;
  /** Holds opened by this run. */
  holdsOpened: number;
  /** Holds still waiting for the owner, including earlier ones. */
  holdsOpen: number;
  eventsWritten: number;
  degradations: Degradation[];
};

/** Use case "Reflect the world" (4.3). */
export type CastProposal = {
  /** The founding cast, most talked-about first. */
  cast: ModelPortrait[];
  /** How many lines were weighed. */
  linesConsidered: number;
  /** Stories counted for each member of the cast, in the same order. */
  stories: number[];
};

export interface NewsManager {
  reflectTheWorld(context: RunContext): Promise<NewsReport>;
  /**
   * Computes the founding cast by Section 6.2 from the catalog and the story counts of the last
   * 30 days. It registers what the catalog lists and changes nothing else.
   */
  proposeFoundingCast(context: RunContext): Promise<CastProposal>;
  /** Releases a quarantined diff (6.3), for `pnpm job release-hold`. */
  releaseHold(context: RunContext, holdId: string): Promise<RegistryHold>;
}

export type TownReport = {
  /** Hours simulated by this run, in order. */
  hours: HourId[];
  eventsWritten: number;
  /** True when the run took the long sleep (7.9). */
  timeSkipped: boolean;
  /** True when hours remain to be simulated after this run's catch-up limit. */
  behind: boolean;
  /** The hash of the village after the last hour this run lived. Null when it lived none. */
  stateHash: string | null;
  degradations: Degradation[];
};

/** The outcome of rebuilding the state from the log (S5.7). */
export type ReplayReport = {
  /** Checkpoints compared, the genesis included. */
  checkpoints: number;
  /** Hours whose checkpoint does not match the state rebuilt from the log. Empty when all is well. */
  mismatches: HourId[];
  eventsReplayed: number;
  /** The hash of the state after the last event. Null before founding. */
  stateHash: string | null;
};

export type TownOptions = {
  /** False for rules-only narration: every scene is written from templates. */
  useModel: boolean;
};

/** Use case "Live an hour" (4.3). */
export interface TownManager {
  /** Simulates every missing hour up to the lead, within the catch-up limit (7.9). */
  liveMissingHours(context: RunContext, options?: TownOptions): Promise<TownReport>;
  /**
   * Records the Founding Hour, once and for ever (HG-5): the hour of `context.now`, with the genesis
   * state of the cast. A second attempt fails with `InvariantError`.
   *
   * `prepare` changes the genesis state before it is stored. It exists for scenarios whose fixtures
   * fix the village they start from (Appendix A); a real founding never passes it.
   */
  found(context: RunContext, input: { cast: ModelPortrait[]; seed: string; prepare?: (genesis: VillageState) => VillageState }): Promise<Founding>;
  /** Rebuilds the state from the log and compares it with every checkpoint. */
  verifyReplay(): Promise<ReplayReport>;
}

export type BroadcastReport = {
  hoursPublished: HourId[];
  status: VillageStatus;
};

/** What only the run knows and the status page shows (13.3). The Broadcast manager reads the rest from the log. */
export type RunFacts = {
  feeds: { sourceId: string; lastSuccessAt: string | null; itemsLast24h: number }[];
  models: { modelId: string; requestsToday: number; requestBudget: number; tokensToday: number; tokenBudget: number; retired: boolean; fallbacksToday: number }[];
  holds: { id: string; reason: string; openedHour: HourId }[];
  /** What this run took in, which no run record holds yet. */
  signalsAccepted: number;
  itemsRejected: number;
  degradations: Degradation[];
  gitCommit: string | null;
};

/** Use case "Broadcast" (4.3). */
export interface BroadcastManager {
  /** Publishes the given hours and refreshes the manifest, day, citizens, recap, and health. */
  broadcast(context: RunContext, input: { hours: HourId[]; paused: boolean; facts?: RunFacts }): Promise<BroadcastReport>;
  /** Republishes one hour after a redaction, raising its `rev` (9.4). */
  republishHour(context: RunContext, hourId: HourId): Promise<{ rev: number }>;
  /**
   * Hides the text of a published scene (15.4): appends `moderation.redacted` and republishes the
   * hour with a new `rev`. Nothing is removed from the log.
   */
  redact(context: RunContext, input: { eventId: string; reason: string; lineIndex?: number }): Promise<{ hourId: HourId; rev: number }>;
}
