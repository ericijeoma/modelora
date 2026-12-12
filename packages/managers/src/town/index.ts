/**
 * The Town manager: use case "Live an hour" (MODELORA.md 4.3).
 *
 *   Job -> Town manager -> Event log access, Rules access -> Simulating engine
 *       -> Narrating engine (-> Model access) -> Event log access
 *
 * It holds the order of the steps and nothing else: which hours are missing, what is due in each,
 * what is narrated, and that each tick is written whole or not at all (7.9, 12.1).
 */
import { addHours, dateOfHour, dayNumber, hourOfDate, hourOfDay, hourRange, hoursBetween, isDataSignalKind, nextHour, previousHour } from '@modelora/contracts';
import type {
  Degradation,
  DueSignal,
  EventLogAccess,
  Founding,
  HourId,
  LiveAnHourChain,
  NarratingEngine,
  NewEvent,
  ReplayReport,
  Rules,
  SimulatingEngine,
  SimulationResult,
  StoredEvent,
  Storyline,
  TownConfig,
  TownManager,
  TownReport,
  VillageState,
} from '@modelora/contracts';
import { InvariantError, eachInOrder, foldInOrder, hourIdOf } from '@modelora/utilities';

import { Teller, happeningsOf } from '../telling.ts';
import { genesisHour, loadVillage, managerEvent, seedOfHour } from '../village.ts';

export type TownSettings = Pick<TownConfig, 'leadHours' | 'maxCatchUpHoursPerRun' | 'longSleepAfterHours'>;

/** How many happenings of a day the writer of its episode is told. */
const HAPPENINGS = 12;
const HIGHLIGHTS = 5;

type Scene = SimulationResult['scenes'][number];

/**
 * The hours one run lives (7.9): every missing hour up to the lead, at most so many per run; or,
 * after more than the long-sleep limit, only the hours from now on.
 */
export function hoursToLive(input: { firstMissing: HourId; now: HourId; hasLived: boolean }, settings: TownSettings): { hours: HourId[]; resumeAt: HourId | null; behind: boolean } {
  const target = addHours(input.now, settings.leadHours);
  if (hoursBetween(input.firstMissing, target) < 0) return { hours: [], resumeAt: null, behind: false };
  // A village that has never lived an hour has nothing to sleep through: it starts at its founding.
  const asleep = input.hasLived && hoursBetween(input.firstMissing, input.now) > settings.longSleepAfterHours;
  const missing = hourRange(asleep ? input.now : input.firstMissing, target);
  const hours = missing.slice(0, settings.maxCatchUpHoursPerRun);
  return { hours, resumeAt: asleep ? input.now : null, behind: hours.length < missing.length };
}

/**
 * The scenes sent to the narrator (8.4): the best few by score, fewer at night, and any scene loud
 * enough whatever the hour; never more than a day's number. `scenes` come highest score first.
 */
export function scenesToNarrate<T extends { loudness: number }>(scenes: readonly T[], rules: Rules, hourId: HourId): T[] {
  const { scenesByDay, scenesByNight, alwaysAtLoudness } = rules.behavior.scene;
  const { night, dawn } = rules.calendar.phaseStartHour;
  const hour = hourOfDay(hourId);
  const limit = hour >= night || hour < dawn ? scenesByNight : scenesByDay;
  return scenes.filter((scene, index) => index < limit || scene.loudness >= alwaysAtLoudness).slice(0, scenesByDay);
}

/** The open storyline with the highest tension, for the cliffhanger; the first by id among equals. */
export function tensestStoryline(state: VillageState): Storyline | null {
  const ranked = Object.values(state.storylines).sort((a, b) => b.tension - a.tension || (a.id < b.id ? -1 : 1));
  return ranked[0] ?? null;
}

/**
 * The signals that fall due in an hour, from what the log holds for it. On waking, what the catalog
 * showed while the village slept is applied at once; the talk of those days is stale (7.9).
 */
function dueSignals(intake: readonly StoredEvent[], hourId: HourId, waking: boolean): DueSignal[] {
  return intake.flatMap((event) => (event.type === 'signal.received' && (event.payload.applyAt === hourId || (waking && isDataSignalKind(event.payload.signal.kind))) ? [{ signal: event.payload.signal, eventId: event.id }] : []));
}

/** What every hour of one run shares: where the run starts, what it lives by, and the degradations it gathers. */
type RunOfHours = { founding: Founding; rules: Rules; now: HourId; firstMissing: HourId; resumeAt: HourId | null; useModel: boolean; degradations: Degradation[] };

/** The village after an hour, and how many events the hour wrote: none when another run had already lived it. */
type HourLived = { state: VillageState; eventsWritten: number | null };

/** How far a run has come: the state it left the village in, the hours it lived and the events they wrote. */
type Progress = { state: VillageState; lived: HourId[]; eventsWritten: number };

const NOTHING: TownReport = { hours: [], eventsWritten: 0, timeSkipped: false, behind: false, stateHash: null, degradations: [] };

/** Use with the parts of the chain: `townManager(config.town)({ eventLog, rules, simulating, narrating })`. */
export function townManager(settings: TownSettings): LiveAnHourChain['manager'] {
  return (parts) => createTownManager(parts, settings);
}

function createTownManager(parts: { eventLog: EventLogAccess; rules: { load(): Promise<Rules> }; simulating: SimulatingEngine; narrating: NarratingEngine }, settings: TownSettings): TownManager {
  const { eventLog, simulating, narrating } = parts;

  /** `scene.narrated` for the scenes of an hour that are told, in the order they are told. */
  async function narrate(input: { hourId: HourId; result: SimulationResult; rules: Rules; seed: string; useModel: boolean; degradations: Degradation[] }): Promise<NewEvent[]> {
    const { hourId, result, rules } = input;
    const chosen = scenesToNarrate(result.scenes, rules, hourId);
    if (chosen.length === 0) return [];
    const narration = await narrating.narrateScenes({ hourId, briefs: chosen.map((scene) => scene.brief), rules, seed: input.seed, useModel: input.useModel });
    input.degradations.push(...narration.degradations);
    const sceneOf = new Map<string, Scene>(chosen.map((scene) => [scene.brief.sceneKey, scene]));
    return narration.scenes.map((narrated, index) => {
      const scene = sceneOf.get(narrated.sceneKey);
      if (scene === undefined) throw new InvariantError('the narrator returned a scene it was not sent', { hourId, sceneKey: narrated.sceneKey });
      // A scene is caused by the actions it is made of.
      const actions = result.events.flatMap((event) => (event.type === 'action.performed' && event.payload.sceneKey === narrated.sceneKey ? [event.id] : []));
      return managerEvent(
        'scene.narrated',
        {
          sceneKey: narrated.sceneKey,
          placeId: scene.placeId,
          atMinute: scene.atMinute,
          participantIds: scene.participantIds,
          lines: narrated.lines,
          source: narrated.source,
          modelId: narrated.modelId,
          score: scene.score,
          loudness: scene.loudness,
        },
        { hourId, minute: scene.atMinute, salt: result.events.length + index, causes: [...scene.causes, ...actions], rules },
      );
    });
  }

  /** `episode.closed` for the day that ended when this hour began (5.9). Null when the village did not live that day. */
  async function closeEpisode(input: { hourId: HourId; founding: Founding; dayStartedId: string; before: VillageState; after: VillageState; rules: Rules; seed: string; salt: number; useModel: boolean; degradations: Degradation[] }): Promise<NewEvent | null> {
    const { hourId, founding, rules } = input;
    const lastHourOfDay = previousHour(hourId);
    const date = dateOfHour(lastHourOfDay);
    const day = dayNumber(founding.hour, lastHourOfDay);
    if (day < 1) return null;
    const events: StoredEvent[] = await eventLog.readByHourRange(hourOfDate(date, 0), lastHourOfDay);
    if (!events.some((event) => event.type === 'calendar.day_started')) return null;

    // The day is told from the village as it was the evening before, name by name.
    const startOfDay = (await loadVillage(eventLog, simulating, previousHour(hourOfDate(date, 0))))?.state ?? input.before;
    const happenings = happeningsOf(new Teller(rules, startOfDay).tellAll(events), HAPPENINGS);
    const scenes = events.flatMap((event) => (event.type === 'scene.narrated' ? [event] : []));
    const highlightSceneIds = [...scenes].sort((a, b) => b.payload.score - a.payload.score || a.seq - b.seq).slice(0, HIGHLIGHTS).map((event) => event.id);
    const storyline = tensestStoryline(input.after);
    const names = new Teller(rules, input.after);
    const storylineNames = storyline === null ? [] : storyline.subjectIds.map((id) => names.nameOf(id)).filter((name) => name !== 'someone');
    const text = await narrating.closeEpisode({ date, day, happenings, storyline, storylineNames, rules, seed: input.seed, useModel: input.useModel });
    input.degradations.push(...text.degradations);
    return managerEvent(
      'episode.closed',
      { date, day, title: text.title, summary: text.summary, highlightSceneIds, cliffhanger: { storylineId: storyline?.id ?? null, text: text.cliffhanger }, source: text.source, modelId: text.modelId },
      { hourId, salt: input.salt, causes: [input.dayStartedId], rules },
    );
  }

  /**
   * Lives one hour from the state the hour before left (7.9): begin the tick, read what was stored for
   * it, simulate, narrate, and write the tick whole, then take the day's checkpoint after its last hour.
   */
  async function liveHour(run: RunOfHours, state: VillageState, hourId: HourId): Promise<HourLived> {
    const { founding, rules, degradations } = run;
    const seed = seedOfHour(founding, hourId);
    await eventLog.beginTick({ hourId, seed });
    const waking = hourId === run.resumeAt;
    // What the News manager stored for this hour; after a long sleep, for every hour slept through.
    const intake = await eventLog.readByHourRange(waking ? run.firstMissing : hourId, hourId);
    const before = simulating.fold(state, intake);
    const due = dueSignals(intake, hourId, waking);

    const skipped = waking ? [simulating.skipTime(before, rules, hourId)] : [];
    const result = simulating.simulateHour(simulating.fold(before, skipped), due, rules, hourId, seed);
    const simulated: NewEvent[] = [...skipped, ...result.events];
    // Hours already in the past are told from templates: nobody is watching them live. The waking hour is not told at all.
    const useModel = run.useModel && hoursBetween(run.now, hourId) >= 0;
    const scenes = waking ? [] : await narrate({ hourId, result, rules, seed, useModel, degradations });
    const dayStarted = result.events.find((event) => event.type === 'calendar.day_started');
    const episode =
      hourOfDay(hourId) === 0 && dayStarted !== undefined
        ? await closeEpisode({ hourId, founding, dayStartedId: dayStarted.id, before, after: result.state, rules, seed, salt: simulated.length + scenes.length, useModel, degradations })
        : null;
    const told = [...scenes, ...(episode === null ? [] : [episode])];
    const events = [...simulated, ...told];

    const { written } = await eventLog.writeTick({ hourId, seed, events });
    if (!written) {
      // Another run has already lived this hour (7.9): what it wrote stands.
      return { state: (await loadVillage(eventLog, simulating, hourId))?.state ?? state, eventsWritten: null };
    }
    const after = simulating.fold(result.state, told);
    // One checkpoint per town day, taken when its last hour has been lived (9.3).
    if (hourOfDay(hourId) === 23) await eventLog.saveCheckpoint({ hourId, state: after, stateHash: simulating.hashState(after) });
    return { state: after, eventsWritten: events.length };
  }

  return {
    async liveMissingHours(context, options): Promise<TownReport> {
      const village = await loadVillage(eventLog, simulating);
      if (village === null || (await eventLog.isPaused())) return NOTHING;
      const { founding } = village;
      const rules = await parts.rules.load();
      const now = hourIdOf(context.now);
      const firstMissing = village.lastHour === null ? founding.hour : nextHour(village.lastHour);
      const plan = hoursToLive({ firstMissing, now, hasLived: village.lastHour !== null }, settings);

      const degradations: Degradation[] = [];
      const run: RunOfHours = { founding, rules, now, firstMissing, resumeAt: plan.resumeAt, useModel: options?.useModel ?? true, degradations };
      // Each hour is lived from the state the hour before it left, and its tick is written in hour order.
      const { state, lived, eventsWritten } = await foldInOrder<HourId, Progress>(plan.hours, { state: village.state, lived: [], eventsWritten: 0 }, async (progress, hourId) => {
        const hour = await liveHour(run, progress.state, hourId);
        if (hour.eventsWritten === null) return { ...progress, state: hour.state };
        return { state: hour.state, lived: [...progress.lived, hourId], eventsWritten: progress.eventsWritten + hour.eventsWritten };
      });
      return { hours: lived, eventsWritten, timeSkipped: plan.resumeAt !== null && lived.includes(plan.resumeAt), behind: plan.behind, stateHash: lived.length === 0 ? null : simulating.hashState(state), degradations };
    },

    async found(context, { cast, seed, prepare }): Promise<Founding> {
      const rules = await parts.rules.load();
      const founding: Founding = { hour: hourIdOf(context.now), seed };
      const founded = simulating.foundVillage({ cast, rules, foundingHour: founding.hour, seed });
      const state = prepare === undefined ? founded : prepare(founded);
      // The log refuses a second founding (S5.5).
      await eventLog.found(founding, { hourId: genesisHour(founding), state, stateHash: simulating.hashState(state) });
      return founding;
    },

    async verifyReplay(): Promise<ReplayReport> {
      const founding = await eventLog.getFounding();
      if (founding === null) return { checkpoints: 0, mismatches: [], eventsReplayed: 0, stateHash: null };
      const first = genesisHour(founding);
      const genesis = await eventLog.loadCheckpoint(first);
      if (genesis?.hourId !== first) throw new InvariantError('the genesis checkpoint is missing', { hourId: first });

      const mismatches: HourId[] = [];
      let state = genesis.state;
      let reached = first;
      let eventsReplayed = 0;
      const checkpoints = await eventLog.listCheckpoints();
      const advanceTo = async (hourId: HourId): Promise<void> => {
        if (hoursBetween(reached, hourId) <= 0) return;
        const events = await eventLog.readByHourRange(nextHour(reached), hourId);
        state = simulating.fold(state, events);
        eventsReplayed += events.length;
        reached = hourId;
      };
      // In hour order: each checkpoint is reached from the state the one before it was checked at.
      await eachInOrder(checkpoints, async (checkpoint) => {
        await advanceTo(checkpoint.hourId);
        if (simulating.hashState(state) !== checkpoint.stateHash) mismatches.push(checkpoint.hourId);
      });
      const latest = await eventLog.latestCompletedTick();
      if (latest !== null) await advanceTo(latest.hourId);
      return { checkpoints: checkpoints.length, mismatches, eventsReplayed, stateHash: simulating.hashState(state) };
    },
  };
}
