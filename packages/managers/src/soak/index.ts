/**
 * The soak (MODELORA.md 11.5): a village lived for a simulated year on rules alone, fed by a seeded
 * generator of made-up news, to show that it neither freezes nor drifts to an extreme (7.7).
 *
 * It follows the steps of "Live an hour" without the log and without narration: a year of events
 * is measured as it passes, not stored. Nothing here is read by the hourly job.
 */
import { EMOTIONS, TOWN_MOODS, VERBS, VillageStateSchema, addHours, hourOfDay } from '@modelora/contracts';
import type { DueSignal, Emotion, Founding, HourId, NewEvent, Rules, SimulatingEngine, TownMood, Verb, VillageState } from '@modelora/contracts';

import { managerEvent, seedOfHour } from '../village.ts';

import { FIRST_HOUR, OutsideWorld } from './outside.ts';
import type { Rates } from './outside.ts';

export type SoakSettings = {
  days: number;
  seed: string;
  /** The size of the founding cast. The bands of 11.5 are stated for 60. */
  citizens?: number;
  /** Chances per hour that replace the generator's own, for a test that wants everything to happen soon. */
  rates?: Partial<Rates>;
};

export type SoakReport = {
  days: number;
  seed: string;
  hours: number;
  events: number;
  moodHours: Record<TownMood, number>;
  /** Directed relationship pairs between the living, at the end of the worst month. */
  pairs: { total: number; extreme: number; share: number };
  /** The longest run of waking hours in which one citizen did one verb at one spot. */
  longestStreak: { citizenId: string; verb: Verb; placeId: string; spotId: string; hours: number } | null;
  maxEventsPerDay: number;
  /** Distinct verbs used in each whole week, in order. */
  verbsPerWeek: number[];
  /** How often each verb was used in the whole run. */
  verbs: Record<Verb, number>;
  /** The largest share of the living who felt each emotion strongly at once: what town mood is made of (7.6). */
  peakShare: Record<Emotion, number>;
  population: { least: number; most: number; atEnd: number; arrivals: number; deaths: number };
  /** States that did not fit the state contract, by the day they were found on. */
  violations: string[];
  /** The hash of the final state: the same seed gives the same year. */
  stateHash: string;
};

const DEFAULT_CITIZENS = 60;
const EXTREME_AFFINITY = 90;
const HOURS_PER_WEEK = 168;
const SAMPLE_PAIRS_EVERY_DAYS = 30;

/** What the soak keeps between hours besides the report: runs of one verb at one spot, the verbs of this week, the events of today. */
type Tally = { streaks: Map<string, { hours: number; last: number }>; weekVerbs: Set<Verb>; dayEvents: number };

/** One hour as the soak measures it: `received` is how many signals came in, `events` what the hour did. */
type MeasuredHour = { index: number; hourId: HourId; state: VillageState; received: number; events: readonly NewEvent[] };

type ActionPayload = Extract<NewEvent, { type: 'action.performed' }>['payload'];

function emptyReport(settings: SoakSettings): SoakReport {
  return {
    days: settings.days,
    seed: settings.seed,
    hours: 0,
    events: 0,
    moodHours: Object.fromEntries(TOWN_MOODS.map((mood) => [mood, 0])) as Record<TownMood, number>,
    pairs: { total: 0, extreme: 0, share: 0 },
    longestStreak: null,
    maxEventsPerDay: 0,
    verbsPerWeek: [],
    verbs: Object.fromEntries(VERBS.map((verb) => [verb, 0])) as Record<Verb, number>,
    peakShare: Object.fromEntries(EMOTIONS.map((emotion) => [emotion, 0])) as Record<Emotion, number>,
    population: { least: Number.POSITIVE_INFINITY, most: 0, atEnd: 0, arrivals: 0, deaths: 0 },
    violations: [],
    stateHash: '',
  };
}

/** How many of the living live in town. */
function livingInTown(state: VillageState): number {
  return Object.values(state.citizens).filter((citizen) => citizen.status !== 'dead' && citizen.residence === 'town').length;
}

/** The directed relationship pairs between the living, and how many of them sit at an extreme affinity. */
function relationshipPairs(state: VillageState): { total: number; extreme: number } {
  let total = 0;
  let extreme = 0;
  for (const citizen of Object.values(state.citizens)) {
    if (citizen.status === 'dead') continue;
    for (const [otherId, relationship] of Object.entries(citizen.relationships)) {
      if (state.citizens[otherId]?.status === 'dead') continue;
      total += 1;
      if (Math.abs(relationship.affinity) >= EXTREME_AFFINITY) extreme += 1;
    }
  }
  return { total, extreme };
}

/** Samples the relationship pairs, keeping the sample with the largest share of extreme ones (a later one among equals). */
function samplePairs(report: SoakReport, state: VillageState): void {
  const { total, extreme } = relationshipPairs(state);
  const share = total === 0 ? 0 : extreme / total;
  if (share >= report.pairs.share) report.pairs = { total, extreme, share };
}

function countPopulationChange(population: SoakReport['population'], event: NewEvent): void {
  if (event.type === 'citizen.arrived' || event.type === 'citizen.heir_born') population.arrivals += 1;
  if (event.type === 'citizen.died') population.deaths += 1;
}

/** Counts an action's verb, and carries on the run of hours its citizen has done it at one spot. `done` holds the runs already carried on this hour. */
function countAction(report: SoakReport, tally: Tally, action: ActionPayload, index: number, done: Set<string>): void {
  const { citizenId, verb, placeId, spotId } = action;
  tally.weekVerbs.add(verb);
  report.verbs[verb] += 1;
  // Sleep is excepted (7.7): a night in one's own bed is not a repeated action.
  if (verb === 'rest' && spotId.startsWith('bed')) return;
  const key = `${citizenId}|${verb}|${placeId}|${spotId}`;
  if (done.has(key)) return;
  done.add(key);
  const known = tally.streaks.get(key);
  const hours = known?.last === index - 1 ? known.hours + 1 : 1;
  tally.streaks.set(key, { hours, last: index });
  if (hours > (report.longestStreak?.hours ?? 0)) report.longestStreak = { citizenId, verb, placeId, spotId, hours };
}

function countEvents(report: SoakReport, tally: Tally, events: readonly NewEvent[], index: number): void {
  const done = new Set<string>();
  for (const event of events) {
    countPopulationChange(report.population, event);
    if (event.type === 'action.performed') countAction(report, tally, event.payload, index, done);
  }
}

/** Keeps, for each emotion, the largest share of the living who feel it strongly at once. */
function measureEmotions(peakShare: SoakReport['peakShare'], state: VillageState, rules: Rules): void {
  const living = Object.values(state.citizens).filter((citizen) => citizen.status !== 'dead');
  for (const emotion of EMOTIONS) {
    const share = living.filter((citizen) => citizen.emotions[emotion] >= rules.behavior.townMood.emotionAt).length / Math.max(1, living.length);
    if (share > peakShare[emotion]) peakShare[emotion] = share;
  }
}

/** Streaks that ended before the hour before `index` are forgotten. */
function forgetEndedStreaks(streaks: Tally['streaks'], index: number): void {
  for (const [key, streak] of streaks) if (streak.last < index - 1) streaks.delete(key);
}

/** What is measured when the last hour of a day has been lived. */
function endDay(report: SoakReport, tally: Tally, state: VillageState, index: number): void {
  const day = (index + 1) / 24;
  report.maxEventsPerDay = Math.max(report.maxEventsPerDay, tally.dayEvents);
  tally.dayEvents = 0;
  const town = livingInTown(state);
  report.population.least = Math.min(report.population.least, town);
  report.population.most = Math.max(report.population.most, town);
  const checked = VillageStateSchema.safeParse(state);
  if (!checked.success) report.violations.push(`day ${String(day)}: ${checked.error.issues[0]?.path.join('.') ?? 'state'}: ${checked.error.issues[0]?.message ?? 'invalid'}`);
  if (day % SAMPLE_PAIRS_EVERY_DAYS === 0) samplePairs(report, state);
  if (day % 7 === 0) forgetEndedStreaks(tally.streaks, index);
}

function endWeek(report: SoakReport, tally: Tally): void {
  report.verbsPerWeek.push(tally.weekVerbs.size);
  tally.weekVerbs = new Set<Verb>();
}

/** Everything one hour adds to the report, in the order it is measured. */
function measureHour(report: SoakReport, tally: Tally, hour: MeasuredHour, rules: Rules): void {
  report.hours += 1;
  report.events += hour.received + hour.events.length;
  report.moodHours[hour.state.townMood] += 1;
  tally.dayEvents += hour.received + hour.events.length;
  countEvents(report, tally, hour.events, hour.index);
  measureEmotions(report.peakShare, hour.state, rules);
  if (hourOfDay(hour.hourId) === 23) endDay(report, tally, hour.state, hour.index);
  if ((hour.index + 1) % HOURS_PER_WEEK === 0) endWeek(report, tally);
}

/** Lives `days` town days on rules alone and reports what the bands of 11.5 are measured on. */
export function soak(parts: { simulating: SimulatingEngine; rules: Rules }, settings: SoakSettings): SoakReport {
  const { simulating, rules } = parts;
  const founding: Founding = { hour: FIRST_HOUR, seed: settings.seed };
  const outside = new OutsideWorld(rules, settings.seed, settings.rates);
  let state = simulating.foundVillage({ cast: outside.cast(settings.citizens ?? DEFAULT_CITIZENS), rules, foundingHour: founding.hour, seed: founding.seed });
  const report = emptyReport(settings);
  const tally: Tally = { streaks: new Map(), weekVerbs: new Set<Verb>(), dayEvents: 0 };

  const totalHours = settings.days * 24;
  for (let index = 0; index < totalHours; index += 1) {
    const hourId = addHours(FIRST_HOUR, index);
    const received: NewEvent[] = outside.signalsFor(hourId, state).map((signal) => managerEvent('signal.received', { signal, applyAt: hourId }, { hourId, salt: signal.id, causes: [], rules }));
    const due: DueSignal[] = received.flatMap((event) => (event.type === 'signal.received' ? [{ signal: event.payload.signal, eventId: event.id }] : []));
    const result = simulating.simulateHour(simulating.fold(state, received), due, rules, hourId, seedOfHour(founding, hourId));
    state = result.state;
    measureHour(report, tally, { index, hourId, state, received: received.length, events: result.events }, rules);
  }
  samplePairs(report, state);
  report.population.atEnd = livingInTown(state);
  if (!Number.isFinite(report.population.least)) report.population.least = report.population.atEnd;
  report.stateHash = simulating.hashState(state);
  return report;
}

// ---- The bands of 11.5 --------------------------------------------------------------------------

export const SOAK_BANDS = { calmAtLeast: 0.4, calmAtMost: 0.85, extremePairsAtMost: 0.2, sameActionHoursAtMost: 6, eventsPerDayBelow: 8000, verbsPerWeekAtLeast: 12 } as const;

/** The assertions of 11.5 that a soak does not meet, in words. Empty when it meets them all. */
export function soakFailures(report: SoakReport): string[] {
  const failures: string[] = [...report.violations.map((violation) => `invariant violated on ${violation}`)];
  const calm = report.hours === 0 ? 0 : report.moodHours.calm / report.hours;
  const percent = (share: number): string => `${(share * 100).toFixed(1)} percent`;
  if (calm < SOAK_BANDS.calmAtLeast || calm > SOAK_BANDS.calmAtMost) failures.push(`town mood is calm ${percent(calm)} of hours, outside 40 to 85 percent`);
  for (const mood of TOWN_MOODS) if (mood !== 'calm' && report.moodHours[mood] === 0) failures.push(`town mood was never ${mood}`);
  if (report.pairs.share > SOAK_BANDS.extremePairsAtMost) failures.push(`${percent(report.pairs.share)} of relationship pairs sit at an affinity of 90 or more, above 20 percent`);
  if ((report.longestStreak?.hours ?? 0) > SOAK_BANDS.sameActionHoursAtMost) {
    const streak = report.longestStreak;
    failures.push(`${streak?.citizenId ?? 'someone'} repeated ${streak?.verb ?? 'a verb'} at ${streak?.placeId ?? 'a place'}/${streak?.spotId ?? 'a spot'} for ${String(streak?.hours ?? 0)} waking hours in a row, more than 6`);
  }
  if (report.maxEventsPerDay >= SOAK_BANDS.eventsPerDayBelow) failures.push(`${String(report.maxEventsPerDay)} events in one day, not under 8,000`);
  const fewest = Math.min(...report.verbsPerWeek, VERBS.length);
  if (fewest < SOAK_BANDS.verbsPerWeekAtLeast) {
    failures.push(`only ${String(fewest)} of the ${String(VERBS.length)} verbs were used in week ${String(report.verbsPerWeek.indexOf(fewest) + 1)}, fewer than 12`);
  }
  return failures;
}
