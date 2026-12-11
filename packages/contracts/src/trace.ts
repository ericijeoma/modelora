/**
 * The three core use cases as wiring types (MODELORA.md 4.3, checklist S1.10).
 *
 * Each chain names who is constructed from whom, top to bottom. The real factories in `engines`,
 * `managers`, and the job's composition file are typed by these, so a factory that reaches for a
 * component outside its chain does not compile.
 *
 *   Reflect the world  Job -> News manager -> Feeds access -> Interpreting engine
 *                      (-> Model access, Registry access) -> Event log access
 *   Live an hour       Job -> Town manager -> Event log access, Rules access -> Simulating engine
 *                      -> Narrating engine (-> Model access) -> Event log access
 *   Broadcast          Job -> Broadcast manager -> Event log access -> Published access
 */
import type { InterpretingEngine, NarratingEngine, SimulatingEngine } from './interfaces/engines.ts';
import type { BroadcastManager, NewsManager, RunContext, TownManager } from './interfaces/managers.ts';
import type {
  EventLogAccess,
  FeedsAccess,
  ModelAccess,
  PublishedAccess,
  RegistryAccess,
  RulesAccess,
} from './interfaces/resource-access.ts';

/** Use case 1: reflect the world. */
export type ReflectTheWorldChain = {
  /** Engine level: the Interpreting engine may use Model access and Registry access (R5). */
  engine: (access: { model: ModelAccess; registry: RegistryAccess }) => InterpretingEngine;
  /** Manager level: the News manager orders feeds, interpreting, and the event log. */
  manager: (parts: {
    feeds: FeedsAccess;
    interpreting: InterpretingEngine;
    eventLog: EventLogAccess;
    rules: RulesAccess;
  }) => NewsManager;
  /** Client level: the job triggers the use case. */
  client: (news: NewsManager, context: RunContext) => ReturnType<NewsManager['reflectTheWorld']>;
};

/** Use case 2: live an hour. */
export type LiveAnHourChain = {
  /** Engine level: the Simulating engine is pure and is constructed from nothing (R4). */
  simulating: () => SimulatingEngine;
  /** Engine level: the Narrating engine may use Model access only (R5). */
  narrating: (access: { model: ModelAccess }) => NarratingEngine;
  /** Manager level: the Town manager orders the event log, rules, simulating, and narrating. */
  manager: (parts: {
    eventLog: EventLogAccess;
    rules: RulesAccess;
    simulating: SimulatingEngine;
    narrating: NarratingEngine;
  }) => TownManager;
  client: (town: TownManager, context: RunContext) => ReturnType<TownManager['liveMissingHours']>;
};

/** Use case 3: broadcast. */
export type BroadcastChain = {
  /** Manager level: the Broadcast manager reads the event log and writes the published data. */
  manager: (parts: {
    eventLog: EventLogAccess;
    published: PublishedAccess;
    rules: RulesAccess;
    simulating: SimulatingEngine;
  }) => BroadcastManager;
  client: (
    broadcast: BroadcastManager,
    context: RunContext,
    input: Parameters<BroadcastManager['broadcast']>[1],
  ) => ReturnType<BroadcastManager['broadcast']>;
};

/** The whole Town System: what the job's composition file must construct, and nothing more (R7). */
export type TownSystem = {
  resourceAccess: {
    feeds: FeedsAccess;
    model: ModelAccess;
    registry: RegistryAccess;
    eventLog: EventLogAccess;
    rules: RulesAccess;
    published: PublishedAccess;
  };
  managers: {
    news: NewsManager;
    town: TownManager;
    broadcast: BroadcastManager;
  };
};

/**
 * One run of the hourly job, as a type: the three use cases in order. The job's `tick` command
 * implements exactly this shape.
 */
export type HourlyRun = (
  system: TownSystem['managers'],
  context: RunContext,
) => Promise<{
  news: Awaited<ReturnType<ReflectTheWorldChain['client']>>;
  town: Awaited<ReturnType<LiveAnHourChain['client']>>;
  broadcast: Awaited<ReturnType<BroadcastChain['client']>>;
}>;
