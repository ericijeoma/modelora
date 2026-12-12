/**
 * The Broadcast manager: use case "Broadcast" (MODELORA.md 4.3).
 *
 *   Job -> Broadcast manager -> Event log access -> Published access
 *
 * It turns what the log holds into what the viewer is given (9.4): the hours just lived, the state
 * at the start of each, the days they belong to, the citizens' pages, the recap, the manifest and
 * the health of the system. It never changes the village.
 */
import { addHours, dateOfHour, dayNumber, hourOfDate, hoursBetween, nextHour, previousHour, weekdayOf } from '@modelora/contracts';
import type {
  BroadcastChain,
  BroadcastManager,
  BroadcastReport,
  DateId,
  EventLogAccess,
  Founding,
  HourId,
  PublishedAccess,
  Rules,
  RunContext,
  RunFacts,
  SimulatingEngine,
  StoredEvent,
  TownConfig,
  VillageState,
} from '@modelora/contracts';
import { PUBLISHED_SCHEMA_VERSION } from '@modelora/contracts/published';
import type { Health, PublishedDay, PublishedEpisode, PublishedScene, Recap, VillageStatus } from '@modelora/contracts/published';
import { compareText, hourIdOf, InvariantError, startOfHour } from '@modelora/utilities';

import { Teller } from '../telling.ts';
import type { Telling } from '../telling.ts';
import { loadVillage, managerEvent } from '../village.ts';
import { citizenProfile, publishedHour, publishedScene, publishedState, publishedStoryline, seasonOf } from './publish.ts';

export type BroadcastSettings = { villageName: TownConfig['villageName']; monthlyRowWriteAllowance: number };

/** What a redacted line reads as. */
export const REDACTED_LINE = '(These words have been withdrawn.)';

const RECAP_STORYLINES = 5;
const RECAP_HIGHLIGHTS = 8;
const DAY_HOURS = 24;
const STATUS_RUNS = 24;
const UNCLASSIFIED_DAYS = 7;
const LIST_LIMIT = 100;

type EpisodeEvent = Extract<StoredEvent, { type: 'episode.closed' }>;

function publishedEpisode(event: EpisodeEvent): PublishedEpisode {
  const { date, day, title, summary, highlightSceneIds, cliffhanger } = event.payload;
  return { date, day, title, summary, highlightSceneIds, cliffhanger: cliffhanger.text };
}

/** A list of entries by hour, with newer entries replacing older ones of the same hour, in hour order. */
function mergeByHour<T extends { hourId: HourId }>(earlier: readonly T[], fresh: readonly T[]): T[] {
  const byHour = new Map<HourId, T>([...earlier, ...fresh].map((entry) => [entry.hourId, entry]));
  return [...byHour.values()].sort((a, b) => (a.hourId < b.hourId ? -1 : 1));
}

/** Use with the parts of the chain: `broadcastManager(settings)({ eventLog, published, rules, simulating })`. */
export function broadcastManager(settings: BroadcastSettings): BroadcastChain['manager'] {
  return (parts) => createBroadcastManager(parts, settings);
}

function createBroadcastManager(parts: { eventLog: EventLogAccess; published: PublishedAccess; rules: { load(): Promise<Rules> }; simulating: SimulatingEngine }, settings: BroadcastSettings): BroadcastManager {
  const { eventLog, published, simulating } = parts;

  async function stateBefore(hourId: HourId): Promise<{ founding: Founding; state: VillageState }> {
    const village = await loadVillage(eventLog, simulating, previousHour(hourId));
    if (village === null) throw new InvariantError('an hour cannot be published before the village is founded', { hourId });
    return village;
  }

  /** Publishes one hour and the state it begins from. Returns what the days, pages and recap are built from. */
  async function publishHour(hourId: HourId, founding: Founding, before: VillageState, rules: Rules): Promise<{ rev: number; after: VillageState; events: StoredEvent[] }> {
    const events = await eventLog.readByHourRange(hourId, hourId);
    const after = simulating.fold(before, events);
    const { rev } = await published.putHour(publishedHour({ hourId, founding, before, after, events, rules }));
    await published.putState(publishedState({ hourId, state: before, founding, rules, simulating }));
    return { rev, after, events };
  }

  async function publishDay(date: DateId, founding: Founding, rules: Rules, fresh: { hourId: HourId; rev: number; after: VillageState }[], episode: PublishedEpisode | null): Promise<void> {
    const earlier = await published.getDay(date);
    const closing = episode ?? earlier?.episode ?? null;
    const day: PublishedDay = {
      date,
      day: Math.max(1, dayNumber(founding.hour, hourOfDate(date, 0))),
      weekday: weekdayOf(date),
      season: seasonOf(rules, hourOfDate(date, 12)),
      closed: closing !== null,
      hours: mergeByHour(earlier?.hours ?? [], fresh.map(({ hourId, rev }) => ({ hourId, rev }))),
      moodTimeline: mergeByHour(earlier?.moodTimeline ?? [], fresh.map(({ hourId, after }) => ({ hourId, mood: after.townMood }))),
      weatherTimeline: mergeByHour(earlier?.weatherTimeline ?? [], fresh.map(({ hourId, after }) => ({ hourId, weather: after.weather }))),
      episode: closing,
    };
    await published.putDay(day);
  }

  /** The recap (9.4): the last closed episode with its highlight scenes, then the best scenes since, and the tensest storylines. */
  async function publishRecap(state: VillageState, closed: EpisodeEvent | null, scenes: readonly PublishedScene[]): Promise<void> {
    const earlier = await published.getRecap();
    let episode = earlier?.episode ?? null;
    let ofEpisode = (earlier?.highlights ?? []).filter((scene) => episode?.highlightSceneIds.includes(scene.id) === true);
    let since = (earlier?.highlights ?? []).filter((scene) => !ofEpisode.includes(scene));
    if (closed !== null) {
      episode = publishedEpisode(closed);
      const dayEvents = await eventLog.readByHourRange(hourOfDate(closed.payload.date, 0), hourOfDate(closed.payload.date, DAY_HOURS - 1));
      const wanted = new Set(closed.payload.highlightSceneIds);
      ofEpisode = dayEvents.flatMap((event) => (event.type === 'scene.narrated' && wanted.has(event.id) ? [publishedScene(event, dayEvents)] : []));
      // What was a highlight of the day now closed makes room for the new day.
      since = [];
    }
    const taken = new Set(ofEpisode.map((scene) => scene.id));
    const fresh = [...scenes, ...since.filter((scene) => !scenes.some((other) => other.id === scene.id))]
      .filter((scene) => !taken.has(scene.id))
      .sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1))
      .slice(0, Math.max(0, RECAP_HIGHLIGHTS - ofEpisode.length));
    const recap: Recap = {
      episode,
      storylines: Object.values(state.storylines)
        .sort((a, b) => b.tension - a.tension || (a.id < b.id ? -1 : 1))
        .slice(0, RECAP_STORYLINES)
        .map(publishedStoryline),
      highlights: [...ofEpisode, ...fresh],
    };
    await published.putRecap(recap);
  }

  async function publishHealth(context: RunContext, input: { rules: Rules; state: VillageState | null; latestHour: HourId | null; lastTickAt: string | null; facts: RunFacts | undefined }): Promise<void> {
    const now = hourIdOf(context.now);
    const { state, latestHour, facts } = input;
    const dayAgo = new Date(context.now.getTime() - DAY_HOURS * 3_600_000).toISOString();
    const runs = await eventLog.recentRuns(STATUS_RUNS);
    const recent = runs.filter((run) => run.startedAt >= dayAgo);
    const upTo = latestHour ?? now;
    const signals = await eventLog.readByType('signal.received', addHours(now, -(DAY_HOURS - 1)), hoursBetween(now, upTo) > 0 ? nextHour(upTo) : nextHour(now));
    const byKind = new Map<string, number>();
    for (const event of signals) byKind.set(event.payload.signal.kind, (byKind.get(event.payload.signal.kind) ?? 0) + 1);
    const unclassified = await eventLog.readByType('identity.unclassified', addHours(now, -UNCLASSIFIED_DAYS * DAY_HOURS), now);
    let eventsLast24h = 0;
    let eventsLast3h = 0;
    if (latestHour !== null) {
      for (let back = 0; back < DAY_HOURS; back += 1) {
        const count = (await eventLog.getTick(addHours(latestHour, -back)))?.eventCount ?? 0;
        eventsLast24h += count;
        if (back < 3) eventsLast3h += count;
      }
    }
    const storage = await eventLog.counts(context.now.toISOString().slice(0, 7));
    const degradations = new Map<string, Health['degradations'][number]>();
    for (const [at, list] of [...recent.map((run) => [run.endedAt, run.degradations] as const).reverse(), [context.now.toISOString(), facts?.degradations ?? []] as const]) {
      for (const degradation of list) {
        const key = `${degradation.dependency}/${degradation.target}/${degradation.reason}`;
        const known = degradations.get(key);
        degradations.set(key, { dependency: degradation.dependency, reason: `${degradation.target}: ${degradation.reason}`.slice(0, 200), count: (known?.count ?? 0) + degradation.count, lastAt: at });
      }
    }
    const living = state === null ? [] : Object.values(state.citizens).filter((citizen) => citizen.status !== 'dead');
    const health: Health = {
      publishedAt: context.now.toISOString(),
      heartbeat: { lastSuccessfulTickAt: input.lastTickAt, latestSimulatedHour: latestHour, leadHours: latestHour === null ? 0 : hoursBetween(now, latestHour) },
      runs: runs.map((run) => ({ startedAt: run.startedAt, exitCode: run.exitCode, durationMs: Math.max(0, Date.parse(run.endedAt) - Date.parse(run.startedAt)), hoursSimulated: run.hoursSimulated })),
      feeds: facts?.feeds ?? [],
      models: facts?.models ?? [],
      intake: {
        signalsLast24h: [...byKind].sort(([a], [b]) => (a < b ? -1 : 1)).map(([kind, count]) => ({ kind, count })),
        acceptedLast24h: recent.reduce((sum, run) => sum + Object.values(run.signalsByKind).reduce((total, count) => total + count, 0), facts?.signalsAccepted ?? 0),
        rejectedLast24h: recent.reduce((sum, run) => sum + run.itemsRejected, facts?.itemsRejected ?? 0),
        unmappedKeywords: [...new Set(living.flatMap((citizen) => citizen.unmappedCapabilities))].sort(compareText).slice(0, LIST_LIMIT),
        unclassifiedIds: [...new Set(unclassified.map((event) => event.payload.catalogId))].sort(compareText).slice(0, LIST_LIMIT),
      },
      holds: (facts?.holds ?? []).map((hold) => ({ id: hold.id, reason: hold.reason, openedAt: startOfHour(hold.openedHour).toISOString() })),
      village: {
        population: living.length,
        houses: state === null ? 0 : Object.keys(state.houses).length,
        mood: state?.townMood ?? null,
        openStorylines: state === null ? 0 : Object.keys(state.storylines).length,
        eventsLast24h,
        eventsLast3h,
      },
      storage: { eventRows: storage.eventRows, rowsWrittenThisMonth: storage.rowsWrittenThisMonth, monthlyAllowance: settings.monthlyRowWriteAllowance },
      degradations: [...degradations.values()],
      versions: { schemaVersion: PUBLISHED_SCHEMA_VERSION, rulesVersion: input.rules.version, gitCommit: facts?.gitCommit ?? null },
    };
    await published.putHealth(health);
  }

  /** Publishes hours in order and returns what was learned on the way. */
  async function publishHours(hours: readonly HourId[], rules: Rules): Promise<{ founding: Founding; state: VillageState; tellings: Telling[]; scenes: PublishedScene[]; closed: EpisodeEvent | null }> {
    const first = hours[0];
    if (first === undefined) throw new InvariantError('there are no hours to publish');
    let { founding, state } = await stateBefore(first);
    const tellings: Telling[] = [];
    const scenes: PublishedScene[] = [];
    const days = new Map<DateId, { hourId: HourId; rev: number; after: VillageState }[]>();
    const episodes = new Map<DateId, EpisodeEvent>();
    let reached: HourId | null = null;
    for (const hourId of hours) {
      // Hours are told one after the other; after a gap the state is read again from the log.
      if (reached !== null && hourId !== nextHour(reached)) ({ founding, state } = await stateBefore(hourId));
      const { rev, after, events } = await publishHour(hourId, founding, state, rules);
      tellings.push(...new Teller(rules, state).tellAll(events));
      for (const event of events) {
        if (event.type === 'scene.narrated') scenes.push(publishedScene(event, events));
        if (event.type === 'episode.closed') episodes.set(event.payload.date, event);
      }
      days.set(dateOfHour(hourId), [...(days.get(dateOfHour(hourId)) ?? []), { hourId, rev, after }]);
      state = after;
      reached = hourId;
    }
    for (const date of new Set([...days.keys(), ...episodes.keys()])) {
      const closing = episodes.get(date);
      await publishDay(date, founding, rules, days.get(date) ?? [], closing === undefined ? null : publishedEpisode(closing));
    }
    const closed = [...episodes.values()].sort((a, b) => (a.payload.date < b.payload.date ? 1 : -1))[0] ?? null;
    return { founding, state, tellings, scenes, closed };
  }

  const manager: BroadcastManager = {
    async broadcast(context, input): Promise<BroadcastReport> {
      const rules = await parts.rules.load();
      const now = hourIdOf(context.now);
      const founding = await eventLog.getFounding();
      const latest = await eventLog.latestCompletedTick();
      const latestHour = latest?.hourId ?? null;
      let status: VillageStatus = 'asleep';
      if (input.paused) status = 'paused';
      else if (latestHour !== null && hoursBetween(now, latestHour) >= 0) status = 'live';
      const hours = [...new Set(input.hours)].sort(compareText);

      let state: VillageState | null = null;
      if (founding !== null) {
        if (hours.length > 0) {
          const told = await publishHours(hours, rules);
          state = told.state;
          const reached = hours.at(-1) ?? founding.hour;
          for (const citizen of Object.values(state.citizens)) {
            // The page of someone long dead stays as it was; everyone else's is brought up to date.
            if (citizen.status === 'dead' && !told.tellings.some((telling) => telling.citizenIds.includes(citizen.id))) continue;
            const earlier = (await published.getCitizen(citizen.id))?.events ?? [];
            await published.putCitizen(citizenProfile({ citizen, state, founding, hourId: reached, rules, earlier, tellings: told.tellings }));
          }
          await publishRecap(state, told.closed, told.scenes);
        } else {
          state = (await loadVillage(eventLog, simulating))?.state ?? null;
        }
      }

      await published.putManifest({
        schemaVersion: PUBLISHED_SCHEMA_VERSION,
        villageName: settings.villageName,
        foundingHour: founding?.hour ?? null,
        status,
        latestHour,
        currentDay: founding === null || latestHour === null ? 0 : Math.max(1, dayNumber(founding.hour, latestHour)),
        publishedAt: context.now.toISOString(),
        map: simulating.describeMap(rules),
      });
      await publishHealth(context, { rules, state, latestHour, lastTickAt: latest?.completedAt ?? null, facts: input.facts });
      return { hoursPublished: founding === null ? [] : hours, status };
    },

    async republishHour(_context, hourId): Promise<{ rev: number }> {
      const rules = await parts.rules.load();
      const { founding, state } = await stateBefore(hourId);
      const { rev, after, events } = await publishHour(hourId, founding, state, rules);
      await publishDay(dateOfHour(hourId), founding, rules, [{ hourId, rev, after }], null);
      // A scene of this hour that the recap shows is shown there as it now reads.
      const recap = await published.getRecap();
      if (recap?.highlights.some((scene) => scene.hourId === hourId) === true) {
        const current = new Map(events.flatMap((event) => (event.type === 'scene.narrated' ? [[event.id, publishedScene(event, events)] as const] : [])));
        await published.putRecap({ ...recap, highlights: recap.highlights.map((scene) => current.get(scene.id) ?? scene) });
      }
      return { rev };
    },

    async redact(context, input): Promise<{ hourId: HourId; rev: number }> {
      const target = await eventLog.getEvent(input.eventId);
      if (target === null) throw new InvariantError('there is no event with this id to redact', { eventId: input.eventId });
      if (target.type !== 'scene.narrated') throw new InvariantError('only the lines of a narrated scene can be redacted', { eventId: input.eventId, type: target.type });
      const lineIndex = input.lineIndex ?? null;
      if (lineIndex !== null && (!Number.isInteger(lineIndex) || lineIndex < 0 || lineIndex >= target.payload.lines.length)) {
        throw new InvariantError('the scene has no line with this index', { eventId: input.eventId, lineIndex, lines: target.payload.lines.length });
      }
      const rules = await parts.rules.load();
      const redaction = managerEvent(
        'moderation.redacted',
        { targetEventId: target.id, lineIndex, reason: input.reason, replacement: REDACTED_LINE },
        { hourId: target.hourId, minute: target.payload.atMinute, salt: `${target.id}:${String(lineIndex)}`, causes: [target.id], rules },
      );
      await eventLog.appendOutsideTick([redaction]);
      const { rev } = await manager.republishHour(context, target.hourId);
      return { hourId: target.hourId, rev };
    },
  };
  return manager;
}
