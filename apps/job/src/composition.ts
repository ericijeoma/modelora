/**
 * The composition root (MODELORA.md 4.2, R7): the only place where resource access is constructed
 * and handed to the engines and managers that use it. Everything else receives what it needs.
 */
import { readFileSync } from 'node:fs';

import type {
  CatalogEntry,
  BroadcastManager,
  BudgetsConfig,
  Config,
  EventLogAccess,
  FeedsAccess,
  FeedsConfig,
  InterpretingEngine,
  ModelAccess,
  NarratingEngine,
  NewsManager,
  PublishedAccess,
  RegistryAccess,
  Rules,
  RulesAccess,
  SimulatingEngine,
  TownConfig,
  TownManager,
} from '@modelora/contracts';
import { createInterpretingEngine, createNarratingEngine, createSimulatingEngine } from '@modelora/engines';
import { broadcastManager, newsManager, townManager } from '@modelora/managers';
import {
  FakeEventLog,
  FakeFeeds,
  FakeModel,
  FakePublished,
  FakeRegistry,
  FileRules,
  HttpFeeds,
  HttpModel,
  SqlEventLog,
  SqlPublished,
  SqlRegistry,
  migrate,
  openDatabase,
  parseOpenRouterCatalog,
  readMigrations,
  schemaVersion,
} from '@modelora/resource-access';
import type { Database, FakeReply, FeedScript, MigrationReport } from '@modelora/resource-access';
import { ConfigError } from '@modelora/utilities';
import type { Clock, Logger } from '@modelora/utilities';

/** A catalog saved from the live source (a fixture), read as the live source's answer would be. */
export function savedCatalog(path: string): CatalogEntry[] {
  let body: unknown;
  try {
    body = JSON.parse(readFileSync(path, 'utf8'));
  } catch (cause) {
    throw new ConfigError(path, 'file', 'cannot be read as JSON', { cause });
  }
  return parseOpenRouterCatalog('openrouter', body);
}

// What a scripted run needs to say what the fakes answer. It comes from here, because this file
// alone may reach resource access (R7).
export { cannedReply } from '@modelora/resource-access';
export type { Database, FakeModelMode, FakeReply, FeedScript, MigrationReport } from '@modelora/resource-access';

type Access = { feeds: FeedsAccess; model: ModelAccess; registry: RegistryAccess; eventLog: EventLogAccess; published: PublishedAccess; rules: RulesAccess };
export type JobConfig = { feeds: FeedsConfig; town: TownConfig; budgets: BudgetsConfig };

/** The Town System, wired: what a command of the job works with. */
export type TownSystem<A extends Access = Access> = A & {
  clock: Clock;
  config: JobConfig;
  simulating: SimulatingEngine;
  interpreting: InterpretingEngine;
  narrating: NarratingEngine;
  news: NewsManager;
  town: TownManager;
  broadcast: BroadcastManager;
};

/** Wires the engines and managers onto the given resource access, following the chains of 4.3. */
function compose<A extends Access>(access: A, config: JobConfig, clock: Clock): TownSystem<A> {
  const simulating = createSimulatingEngine();
  const interpreting = createInterpretingEngine({ model: access.model, registry: access.registry });
  const narrating = createNarratingEngine({ model: access.model });
  return {
    ...access,
    clock,
    config,
    simulating,
    interpreting,
    narrating,
    news: newsManager(config.feeds)({ feeds: access.feeds, interpreting, eventLog: access.eventLog, rules: access.rules }),
    town: townManager(config.town)({ eventLog: access.eventLog, rules: access.rules, simulating, narrating }),
    broadcast: broadcastManager({ villageName: config.town.villageName, monthlyRowWriteAllowance: config.town.storage.monthlyRowWriteAllowance })({
      eventLog: access.eventLog,
      published: access.published,
      rules: access.rules,
      simulating,
    }),
  };
}

/** Rules held in memory that can be replaced between runs, as an owner editing `rules/` does. */
export class HeldRules implements RulesAccess {
  #rules: Rules;

  constructor(rules: Rules) {
    this.#rules = structuredClone(rules);
  }

  load(): Promise<Rules> {
    return Promise.resolve(structuredClone(this.#rules));
  }

  replace(rules: Rules): void {
    this.#rules = structuredClone(rules);
  }
}

export type FakeAccess = { feeds: FakeFeeds; model: FakeModel; registry: FakeRegistry; eventLog: FakeEventLog; published: FakePublished; rules: HeldRules };

/**
 * The Town System on in-memory fakes: nothing leaves the process. Scenarios and the soak run on
 * it; the feeds play a script and the model answers from a reply function.
 */
/**
 * The feed configuration of a scripted world: only the sources its script plays. The script stands
 * for the catalog and for one headline source; any other configured source does not exist there,
 * and asking it would be a failure the script never meant.
 */
function scriptedFeedsConfig<C extends { feeds: FeedsConfig }>(config: C, script: Pick<FeedScript, 'catalogSourceId' | 'headlineSourceId'>): C {
  const played = new Set([script.catalogSourceId, script.headlineSourceId]);
  return { ...config, feeds: { ...config.feeds, sources: config.feeds.sources.filter((source) => played.has(source.id)) } };
}

export function composeFake(input: { clock: Clock; config: JobConfig; rules: Rules; feeds: FeedScript; reply: FakeReply }): TownSystem<FakeAccess> {
  const access: FakeAccess = {
    feeds: new FakeFeeds(input.feeds),
    model: new FakeModel({ clock: input.clock, reply: input.reply }),
    registry: new FakeRegistry(),
    eventLog: new FakeEventLog(input.clock),
    published: new FakePublished(),
    rules: new HeldRules(input.rules),
  };
  return compose(access, scriptedFeedsConfig(input.config, input.feeds), input.clock);
}

// ---- The stored Town System: a real database, and the outside world or a script of it ---------

/** Where the village is kept: a local file, or the production database with its write token. */
export type StoreTarget = { url: string; authToken?: string };

export function openStore(target: StoreTarget): Database {
  return openDatabase(target);
}

/** Applies every pending migration of the directory (9.3). */
export function migrateStore(database: Database, migrationsDirectory: string, now: Date): Promise<MigrationReport> {
  return migrate(database, migrationsDirectory, now);
}

/** The schema version the database is at, and the one this code expects. */
/** The schema version this code needs: the number of its newest migration. */
export function neededSchemaVersion(migrationsDirectory: string): number {
  return Math.max(0, ...readMigrations(migrationsDirectory).map((migration) => migration.version));
}

export async function storeVersions(database: Database, migrationsDirectory: string): Promise<{ applied: number; expected: number }> {
  return { applied: await schemaVersion(database), expected: neededSchemaVersion(migrationsDirectory) };
}

/** The rules as they are in a directory right now, read again by every run (R10). */
export function fileRules(directory: string): RulesAccess {
  return new FileRules(directory);
}

/** The feeds a stored system listens to: the real ones, or a script played by the fake. */
export type FeedsChoice = { kind: 'live' } | { kind: 'scripted'; script: FeedScript };
/** The model a stored system asks: the real one, or the fake answering from a reply function. */
export type ModelChoice = { kind: 'live'; apiKey: string; baseUrl: string } | { kind: 'fake'; reply: FakeReply };

export type StoredInput = {
  database: Database;
  clock: Clock;
  logger: Logger;
  config: Config;
  rules: RulesAccess;
  feeds: FeedsChoice;
  model: ModelChoice;
};

/**
 * The Town System on a real database. The event log, the registry and what is published are
 * always stored; the feeds and the model are the real ones or their fakes, as the command asks.
 */
export function composeStored(input: StoredInput): TownSystem {
  const { database, clock, logger } = input;
  const config = input.feeds.kind === 'scripted' ? scriptedFeedsConfig(input.config, input.feeds.script) : input.config;
  const access: Access = {
    feeds: input.feeds.kind === 'live' ? new HttpFeeds({ config: config.feeds, database, clock, logger }) : new FakeFeeds(input.feeds.script),
    model:
      input.model.kind === 'live'
        ? new HttpModel({ models: config.models, budgets: config.budgets, baseUrl: input.model.baseUrl, apiKey: input.model.apiKey, database, clock, logger })
        : new FakeModel({ clock, reply: input.model.reply }),
    registry: new SqlRegistry(database, clock),
    eventLog: new SqlEventLog(database, clock),
    published: new SqlPublished(database, clock),
    rules: input.rules,
  };
  return compose(access, config, clock);
}
