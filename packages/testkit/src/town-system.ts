/**
 * The whole Town System on fakes: the three real managers and the three real engines, with every
 * resource access replaced by its in-memory fake and time moved by hand. Manager tests and the
 * thirty-day scenario are built on it.
 */
import { FeedsConfigSchema, TownConfigSchema } from '@modelora/contracts';
import type {
  BroadcastManager,
  BroadcastReport,
  CatalogEntry,
  FeedItem,
  FeedsConfig,
  Founding,
  InterpretingEngine,
  NarratingEngine,
  NewsManager,
  NewsReport,
  Rules,
  RulesAccess,
  RunContext,
  RunFacts,
  SimulatingEngine,
  TownConfig,
  TownManager,
  TownReport,
} from '@modelora/contracts';
import { createInterpretingEngine, createNarratingEngine, createSimulatingEngine } from '@modelora/engines';
import { broadcastManager, newsManager, townManager } from '@modelora/managers';
import { FakeEventLog, FakeFeeds, FakeModel, FakePublished, FakeRegistry, cannedReply } from '@modelora/resource-access';
import type { CannedScript } from '@modelora/resource-access';
import { ManualClock, mapInOrder } from '@modelora/utilities';

import { readRepoJson } from './repo.ts';
import { sampleCatalogEntry } from './samples.ts';
import { shippedRules } from './village.ts';

const HOUR_MS = 3_600_000;

/** The real time of the first run of a test village: seven minutes past, as the schedule runs. */
export const SYSTEM_START = '2026-12-10T12:07:00.000Z';

export function shippedFeedsConfig(): FeedsConfig {
  return FeedsConfigSchema.parse(readRepoJson('config/feeds.json'));
}

export function shippedTownConfig(): TownConfig {
  return TownConfigSchema.parse(readRepoJson('config/town.json'));
}

const SYSTEM_HOUSES = ['oakhouse', 'riverhall', 'stoneyard', 'windmere'] as const;
const SYSTEM_LINES = ['ember', 'willow', 'flint', 'heron', 'tallow', 'bramble', 'quill', 'marrow', 'sorrel', 'thistle', 'gorse', 'linden', 'osier'] as const;

/**
 * A catalog of made-up models, `size` of them, spread evenly over four houses. Ids read as
 * `house/line-generation`; the first fifty-two are each the only one of their line.
 */
export function sampleCatalog(size: number): CatalogEntry[] {
  return Array.from({ length: size }, (_unused, index) => {
    const house = SYSTEM_HOUSES[index % SYSTEM_HOUSES.length] ?? SYSTEM_HOUSES[0];
    const line = SYSTEM_LINES[index % SYSTEM_LINES.length] ?? SYSTEM_LINES[0];
    const generation = String(1 + Math.floor(index / (SYSTEM_HOUSES.length * SYSTEM_LINES.length)));
    const id = `${house}/${line}-${generation}`;
    return sampleCatalogEntry({ id, name: id, createdAt: 1_790_000_000 + index, endpoints: ['/api/v1/chat/completions'], promptPrice: 1 + (index % 7), completionPrice: 5 + (index % 11) });
  });
}

/** Rules that can be replaced between runs, as an owner editing `rules/` does. */
export class ChangingRules implements RulesAccess {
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

export type TownSystemOptions = {
  /** The real time of the first run. */
  start?: string;
  rules?: Rules;
  /** The catalog as it is at a time. Default: twelve made-up models, always the same. */
  catalog?: (now: Date) => CatalogEntry[];
  /** Every headline that exists at a time. Default: none. */
  headlines?: (now: Date) => FeedItem[];
  /** Stories per search term, for ranking the founding cast. */
  storyCounts?: Record<string, number>;
  town?: Partial<Pick<TownConfig, 'leadHours' | 'maxCatchUpHoursPerRun' | 'longSleepAfterHours'>>;
  script?: CannedScript;
};

export type SystemRun = { context: RunContext; news: NewsReport; town: TownReport; broadcast: BroadcastReport };

export class TownSystem {
  readonly clock: ManualClock;
  readonly feedsConfig: FeedsConfig;
  readonly townConfig: TownConfig;
  readonly rules: ChangingRules;
  readonly feeds: FakeFeeds;
  readonly model: FakeModel;
  readonly registry: FakeRegistry;
  readonly eventLog: FakeEventLog;
  readonly published: FakePublished;
  readonly simulating: SimulatingEngine;
  readonly interpreting: InterpretingEngine;
  readonly narrating: NarratingEngine;
  readonly news: NewsManager;
  readonly town: TownManager;
  readonly broadcast: BroadcastManager;
  #runs = 0;

  constructor(options: TownSystemOptions = {}) {
    this.clock = new ManualClock(options.start ?? SYSTEM_START);
    // The fake world plays the catalog and Hacker News only: the other shipped sources do not exist in it.
    const shipped = shippedFeedsConfig();
    this.feedsConfig = { ...shipped, sources: shipped.sources.filter((source) => source.id === 'openrouter' || source.id === 'hackernews') };
    this.townConfig = { ...shippedTownConfig(), ...options.town };
    this.rules = new ChangingRules(options.rules ?? shippedRules());
    const fixed = sampleCatalog(12);
    this.feeds = new FakeFeeds({
      catalogSourceId: 'openrouter',
      headlineSourceId: 'hackernews',
      catalog: options.catalog ?? (() => fixed),
      headlines: options.headlines ?? (() => []),
      storyCounts: options.storyCounts ?? {},
    });
    this.model = new FakeModel({ clock: this.clock, reply: cannedReply(options.script) });
    this.registry = new FakeRegistry();
    this.eventLog = new FakeEventLog(this.clock);
    this.published = new FakePublished();
    this.simulating = createSimulatingEngine();
    this.interpreting = createInterpretingEngine({ model: this.model, registry: this.registry });
    this.narrating = createNarratingEngine({ model: this.model });
    this.news = newsManager(this.feedsConfig)({ feeds: this.feeds, interpreting: this.interpreting, eventLog: this.eventLog, rules: this.rules });
    this.town = townManager(this.townConfig)({ eventLog: this.eventLog, rules: this.rules, simulating: this.simulating, narrating: this.narrating });
    this.broadcast = broadcastManager({ villageName: this.townConfig.villageName, monthlyRowWriteAllowance: this.townConfig.storage.monthlyRowWriteAllowance })({
      eventLog: this.eventLog,
      published: this.published,
      rules: this.rules,
      simulating: this.simulating,
    });
  }

  /** The context of a run that starts now. */
  context(): RunContext {
    this.#runs += 1;
    return { runId: `run-${String(this.#runs)}`, now: this.clock.now() };
  }

  /** Founds the village as `pnpm job found` does: the cast the News manager proposes, handed to the Town manager. */
  async found(seed = 'test-village'): Promise<Founding> {
    const context = this.context();
    const { cast } = await this.news.proposeFoundingCast(context);
    return this.town.found(context, { cast, seed });
  }

  /** One scheduled run: reflect the world, live the missing hours, broadcast them. */
  async run(options: { useModel?: boolean; facts?: RunFacts } = {}): Promise<SystemRun> {
    const context = this.context();
    const news = await this.news.reflectTheWorld(context);
    const town = await this.town.liveMissingHours(context, options.useModel === undefined ? undefined : { useModel: options.useModel });
    const broadcast = await this.broadcast.broadcast(context, { hours: town.hours, paused: await this.eventLog.isPaused(), ...(options.facts === undefined ? {} : { facts: options.facts }) });
    return { context, news, town, broadcast };
  }

  /** Moves the real clock on by whole hours. */
  wait(hours: number): void {
    this.clock.advance(hours * HOUR_MS);
  }

  /** A run every hour for a number of hours, the clock moving on one hour after each. */
  async runHourly(times: number, options: { useModel?: boolean } = {}): Promise<SystemRun[]> {
    // Each run starts from the village and the clock the run before it left.
    return mapInOrder(Array.from({ length: times }), async () => {
      const run = await this.run(options);
      this.wait(1);
      return run;
    });
  }
}

/**
 * The same object with some of its members replaced, for a test that must make one call misbehave.
 * Every other member is the original's, bound to it.
 */
export function overriding<T extends object>(target: T, overrides: Partial<T>): T {
  return new Proxy(target, {
    get(original, key): unknown {
      if (key in overrides) return Reflect.get(overrides, key);
      const member: unknown = Reflect.get(original, key);
      return typeof member === 'function' ? (member as (...parts: unknown[]) => unknown).bind(original) : member;
    },
  });
}
