/**
 * The News manager: use case "Reflect the world" (MODELORA.md 4.3).
 *
 *   Job -> News manager -> Feeds access -> Interpreting engine (-> Model access, Registry access)
 *       -> Event log access
 *
 * It holds the order of the steps: poll each source, have the engine read what came, and append
 * what the village is to hear as `signal.received` events. A source that fails is a degradation,
 * not a failure of the run (12.2).
 */
import { hourIndex, hoursBetween, nextHour, addHours } from '@modelora/contracts';
import type {
  CastProposal,
  CatalogEntry,
  Degradation,
  EventLogAccess,
  FeedBatch,
  FeedItem,
  FeedsAccess,
  FeedsConfig,
  Founding,
  HourId,
  ModelPortrait,
  InterpretingEngine,
  NewEvent,
  NewsManager,
  NewsReport,
  ReflectTheWorldChain,
  Rules,
  RunContext,
  Signal,
  VillageState,
} from '@modelora/contracts';
import { compareText, eachInOrder, ExternalError, hourIdOf, InvariantError, mapInOrder, searchPhraseOf } from '@modelora/utilities';

import { genesisHour, managerEvent } from '../village.ts';

export type NewsSettings = Pick<FeedsConfig, 'sources' | 'maxHeadlinesPerRun'>;

/** How far back a headline search reaches. Stories already seen are never returned twice. */
const SEARCH_BACK_HOURS = 24;
/** The founding cast is ranked by the stories of this many days (6.2). */
const FOUNDING_WINDOW_DAYS = 30;
/** Signals this recent are handed to the engine, which merges new items into them (6.5). */
const RECENT_SIGNAL_HOURS = 48;
const HOUR_MS = 3_600_000;

// A model is searched for by its name (searchPhraseOf), not by the name of its line alone, which for
// many models is a common word ("step", "sonar", "phi") and would count every story using it (D-065).

/** What the village is searched for (6.1): each house name and each living citizen's line name, in order, once each. */
export function searchTerms(state: Pick<VillageState, 'houses' | 'citizens'>): string[] {
  const living = Object.values(state.citizens).filter((citizen) => citizen.status !== 'dead');
  const houses = new Set(living.map((citizen) => citizen.houseId));
  const terms = [...Object.values(state.houses).flatMap((house) => (houses.has(house.id) ? [house.name.toLowerCase()] : [])), ...living.map((citizen) => searchPhraseOf(citizen.displayName, state.houses[citizen.houseId]?.name ?? citizen.houseId))];
  return [...new Set(terms)].sort(compareText);
}

/**
 * The terms searched in one hour: all of them when they fit, else a window that moves on by its own
 * width every hour, so that every term is covered once every `ceil(terms / maxQueries)` hours (6.1).
 */
export function termsForHour(terms: readonly string[], hour: number, maxQueries: number): string[] {
  if (terms.length <= maxQueries) return [...terms];
  const start = (((hour * maxQueries) % terms.length) + terms.length) % terms.length;
  return Array.from({ length: maxQueries }, (_unused, index) => terms[(start + index) % terms.length] ?? '').filter((term) => term.length > 0);
}

/** The hour signals arriving now take effect in: the next hour the village has yet to live, and never one that is past. */
export function hourToApplyAt(input: { now: HourId; foundingHour: HourId; lastTick: HourId | null }): HourId {
  const firstMissing = input.lastTick === null ? input.foundingHour : nextHour(input.lastTick);
  return hoursBetween(firstMissing, input.now) > 0 ? input.now : firstMissing;
}

function degraded(sourceId: string, reason: string, count = 1): Degradation {
  return { dependency: 'feeds', target: sourceId, reason: reason.slice(0, 200), count };
}

/** One poll of one source. A source that is down gives a degradation and no batch. */
async function poll<T>(sourceId: string, fetch: () => Promise<FeedBatch<T>>, degradations: Degradation[]): Promise<FeedBatch<T> | null> {
  try {
    const batch = await fetch();
    if (batch.failedQueries > 0) degradations.push(degraded(sourceId, 'some searches failed while others succeeded', batch.failedQueries));
    return batch.polled ? batch : null;
  } catch (error) {
    if (!(error instanceof ExternalError)) throw error;
    degradations.push(degraded(sourceId, error.message));
    return null;
  }
}

/** `identity.unclassified` for catalog ids seen for the first time that the rules cannot read (6.2). */
function unclassifiedEvents(unclassified: readonly { catalogId: string; reason: string }[], hourId: HourId, rules: Rules): NewEvent[] {
  return unclassified.map(({ catalogId, reason }) => managerEvent('identity.unclassified', { catalogId, reason: reason.slice(0, 200) }, { hourId, salt: catalogId, causes: [], rules }));
}

/** Use with the parts of the chain: `newsManager(config.feeds)({ feeds, interpreting, eventLog, rules })`. */
export function newsManager(settings: NewsSettings): ReflectTheWorldChain['manager'] {
  return (parts) => createNewsManager(parts, settings);
}

function createNewsManager(parts: { feeds: FeedsAccess; interpreting: InterpretingEngine; eventLog: EventLogAccess; rules: { load(): Promise<Rules> } }, settings: NewsSettings): NewsManager {
  const { feeds, interpreting, eventLog } = parts;
  const sources = settings.sources.filter((source) => source.enabled);

  /** The catalog: data signals, with no model (6.3, 6.4), and `identity.unclassified` for what the rules cannot read. */
  async function readCatalog(context: RunContext, rules: Rules, report: NewsReport): Promise<{ signals: Signal[]; unclassified: NewEvent[] }> {
    const now = hourIdOf(context.now);
    const signals: Signal[] = [];
    const unclassified: NewEvent[] = [];
    // One source at a time: feed calls are rate-limited.
    await eachInOrder(
      sources.filter((source) => source.kind === 'data'),
      async (source) => {
        const batch = await poll<CatalogEntry>(source.id, () => feeds.fetchCatalog(source.id, context.now), report.degradations);
        if (batch === null) return;
        report.feedItems[source.id] = batch.items.length;
        const read = await interpreting.interpretCatalog({ hourId: now, entries: batch.items, rules });
        signals.push(...read.signals);
        unclassified.push(...unclassifiedEvents(read.unclassified, now, rules));
        if (read.hold !== null) report.holdsOpened += 1;
      },
    );
    return { signals, unclassified };
  }

  /** The headlines of every text source that answered, the most discussed first. */
  async function fetchHeadlines(context: RunContext, terms: readonly string[], report: NewsReport): Promise<FeedItem[]> {
    const now = hourIdOf(context.now);
    // One source at a time: feed calls are rate-limited.
    const batches = await mapInOrder(
      sources.filter((source) => source.kind === 'text'),
      async (source) => {
        const asked = source.format === 'hn-search' ? termsForHour(terms, hourIndex(now), source.maxQueriesPerRun) : [];
        const request = { terms: asked, since: new Date(context.now.getTime() - SEARCH_BACK_HOURS * HOUR_MS), now: context.now };
        const batch = await poll<FeedItem>(source.id, () => feeds.fetchHeadlines(source.id, request), report.degradations);
        if (batch === null) return [];
        report.feedItems[source.id] = batch.items.length;
        return batch.items;
      },
    );
    // When there are more than one request may hold, the most discussed are the ones read.
    return batches.flat().sort((a, b) => b.points - a.points || (a.id < b.id ? -1 : 1));
  }

  /** Headlines: text signals, read by the model, searched for by the names of the founded village; and the hour they apply at. */
  async function readHeadlines(context: RunContext, input: { founding: Founding; lastTick: HourId | null; rules: Rules }, report: NewsReport): Promise<{ signals: Signal[]; applyAt: HourId }> {
    const { founding, lastTick, rules } = input;
    const now = hourIdOf(context.now);
    const village = (await eventLog.loadCheckpoint(lastTick ?? genesisHour(founding)))?.state;
    if (village === undefined) throw new InvariantError('the village is founded but has no checkpoint', { hourId: lastTick ?? genesisHour(founding) });
    const items = await fetchHeadlines(context, searchTerms(village), report);
    const applyAt = hourToApplyAt({ now, foundingHour: founding.hour, lastTick });
    const recent = await eventLog.readByType('signal.received', addHours(now, -RECENT_SIGNAL_HOURS), applyAt);
    const read = await interpreting.interpretHeadlines({ hourId: now, items, recentSignals: recent.map((event) => event.payload.signal), rules });
    report.itemsRejected += read.rejected.length;
    report.degradations.push(...read.degradations);
    return { signals: read.signals, applyAt };
  }

  return {
    async reflectTheWorld(context): Promise<NewsReport> {
      const report: NewsReport = { feedItems: {}, signalsByKind: {}, itemsRejected: 0, holdsOpened: 0, holdsOpen: 0, eventsWritten: 0, degradations: [] };
      if (await eventLog.isPaused()) return report;
      const rules = await parts.rules.load();
      const founding = await eventLog.getFounding();
      const lastTick = (await eventLog.latestCompletedTick())?.hourId ?? null;
      const catalog = await readCatalog(context, rules, report);
      const events: NewEvent[] = [...catalog.unclassified];

      // Only a founded village is searched for by name, and only a founded village hears what was read.
      if (founding !== null) {
        const headlines = await readHeadlines(context, { founding, lastTick, rules }, report);
        const { applyAt } = headlines;
        for (const signal of [...catalog.signals, ...headlines.signals]) {
          events.push(managerEvent('signal.received', { signal, applyAt }, { hourId: applyAt, salt: `${signal.id}:${String(signal.revision)}`, causes: [], rules }));
          report.signalsByKind[signal.kind] = (report.signalsByKind[signal.kind] ?? 0) + 1;
        }
      }

      report.eventsWritten = events.length === 0 ? 0 : (await eventLog.appendOutsideTick(events)).appended;
      report.holdsOpen = (await interpreting.openHolds()).length;
      return report;
    },

    async proposeFoundingCast(context): Promise<CastProposal> {
      const rules = await parts.rules.load();
      const now = hourIdOf(context.now);
      // The first look at the catalog is the baseline: everything listed is registered, nothing is announced (D-048).
      // One source at a time: feed calls are rate-limited, and what each source shows is logged in order.
      await eachInOrder(
        sources.filter((source) => source.kind === 'data'),
        async (source) => {
          const batch = await feeds.fetchCatalog(source.id, context.now);
          if (!batch.polled) return;
          const read = await interpreting.interpretCatalog({ hourId: now, entries: batch.items, rules });
          const events = unclassifiedEvents(read.unclassified, now, rules);
          if (events.length > 0) await eventLog.appendOutsideTick(events);
        },
      );
      const models = await interpreting.registeredModels();
      const counting = sources.find((source) => source.kind === 'text' && source.format === 'hn-search');
      if (counting === undefined) throw new InvariantError('no enabled headline search to count stories with: the founding cast cannot be ranked', { sources: sources.map((source) => source.id) });

      const since = new Date(context.now.getTime() - FOUNDING_WINDOW_DAYS * 24 * HOUR_MS);
      // Each model is counted by its own name; a line then ranks by the most told of its models.
      const termOf = (portrait: ModelPortrait): string => searchPhraseOf(portrait.displayName, portrait.houseName);
      const storiesOfTerm = new Map<string, number>();
      // One count at a time: feed calls are rate-limited.
      await eachInOrder([...new Set(models.map(termOf))].sort(compareText), async (term) => {
        storiesOfTerm.set(term, await feeds.countStories(counting.id, { term, since }));
      });
      const candidates = models.map((portrait) => ({ portrait, stories: storiesOfTerm.get(termOf(portrait)) ?? 0 }));
      const cast = interpreting.chooseFoundingCast({ candidates, rules });
      const storiesOfLine = new Map<string, number>();
      for (const { portrait, stories } of candidates) storiesOfLine.set(portrait.lineId, Math.max(storiesOfLine.get(portrait.lineId) ?? 0, stories));
      return { cast, linesConsidered: storiesOfLine.size, stories: cast.map((portrait) => storiesOfLine.get(portrait.lineId) ?? 0) };
    },

    releaseHold: (context, holdId) => interpreting.releaseHold({ holdId, hourId: hourIdOf(context.now) }),
  };
}
