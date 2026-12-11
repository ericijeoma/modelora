/**
 * The soak (MODELORA.md 11.5): a village lived for a simulated year on rules alone, fed by a seeded
 * generator of made-up news, to show that it neither freezes nor drifts to an extreme (7.7).
 *
 * It follows the steps of "Live an hour" without the log and without narration: a year of events
 * is measured as it passes, not stored. Nothing here is read by the hourly job.
 */
import { EMOTIONS, TOWN_MOODS, VERBS, VillageStateSchema, addHours, hourOfDay } from '@modelora/contracts';
import type { DueSignal, Emotion, Founding, NewEvent, Rules, SimulatingEngine, TownMood, Verb } from '@modelora/contracts';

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

/** Lives `days` town days on rules alone and reports what the bands of 11.5 are measured on. */
export function soak(parts: { simulating: SimulatingEngine; rules: Rules }, settings: SoakSettings): SoakReport {
  const { simulating, rules } = parts;
  const founding: Founding = { hour: FIRST_HOUR, seed: settings.seed };
  const outside = new OutsideWorld(rules, settings.seed, settings.rates);
  let state = simulating.foundVillage({ cast: outside.cast(settings.citizens ?? DEFAULT_CITIZENS), rules, foundingHour: founding.hour, seed: founding.seed });

  const report: SoakReport = {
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
  const streaks = new Map<string, { hours: number; last: number }>();
  let weekVerbs = new Set<Verb>();
  let dayEvents = 0;

  const samplePairs = (): void => {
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
    const share = total === 0 ? 0 : extreme / total;
    if (share >= report.pairs.share) report.pairs = { total, extreme, share };
  };

  const totalHours = settings.days * 24;
  for (let index = 0; index < totalHours; index += 1) {
    const hourId = addHours(FIRST_HOUR, index);
    const received: NewEvent[] = outside.signalsFor(hourId, state).map((signal) => managerEvent('signal.received', { signal, applyAt: hourId }, { hourId, salt: signal.id, causes: [], rules }));
    const due: DueSignal[] = received.flatMap((event) => (event.type === 'signal.received' ? [{ signal: event.payload.signal, eventId: event.id }] : []));
    const result = simulating.simulateHour(simulating.fold(state, received), due, rules, hourId, seedOfHour(founding, hourId));
    state = result.state;

    report.hours += 1;
    report.events += received.length + result.events.length;
    report.moodHours[state.townMood] += 1;
    dayEvents += received.length + result.events.length;
    const done = new Set<string>();
    for (const event of result.events) {
      if (event.type === 'citizen.arrived' || event.type === 'citizen.heir_born') report.population.arrivals += 1;
      if (event.type === 'citizen.died') report.population.deaths += 1;
      if (event.type !== 'action.performed') continue;
      const { citizenId, verb, placeId, spotId } = event.payload;
      weekVerbs.add(verb);
      report.verbs[verb] += 1;
      // Sleep is excepted (7.7): a night in one's own bed is not a repeated action.
      if (verb === 'rest' && spotId.startsWith('bed')) continue;
      const key = `${citizenId}|${verb}|${placeId}|${spotId}`;
      if (done.has(key)) continue;
      done.add(key);
      const known = streaks.get(key);
      const hours = known?.last === index - 1 ? known.hours + 1 : 1;
      streaks.set(key, { hours, last: index });
      if (hours > (report.longestStreak?.hours ?? 0)) report.longestStreak = { citizenId, verb, placeId, spotId, hours };
    }

    const living = Object.values(state.citizens).filter((citizen) => citizen.status !== 'dead');
    for (const emotion of EMOTIONS) {
      const share = living.filter((citizen) => citizen.emotions[emotion] >= rules.behavior.townMood.emotionAt).length / Math.max(1, living.length);
      if (share > report.peakShare[emotion]) report.peakShare[emotion] = share;
    }

    const lastHourOfDay = hourOfDay(hourId) === 23;
    if (lastHourOfDay) {
      const day = (index + 1) / 24;
      report.maxEventsPerDay = Math.max(report.maxEventsPerDay, dayEvents);
      dayEvents = 0;
      const town = Object.values(state.citizens).filter((citizen) => citizen.status !== 'dead' && citizen.residence === 'town').length;
      report.population.least = Math.min(report.population.least, town);
      report.population.most = Math.max(report.population.most, town);
      const checked = VillageStateSchema.safeParse(state);
      if (!checked.success) report.violations.push(`day ${String(day)}: ${checked.error.issues[0]?.path.join('.') ?? 'state'}: ${checked.error.issues[0]?.message ?? 'invalid'}`);
      if (day % SAMPLE_PAIRS_EVERY_DAYS === 0) samplePairs();
      // Streaks that ended long ago are forgotten.
      if (day % 7 === 0) for (const [key, streak] of streaks) if (streak.last < index - 1) streaks.delete(key);
    }
    if ((index + 1) % HOURS_PER_WEEK === 0) {
      report.verbsPerWeek.push(weekVerbs.size);
      weekVerbs = new Set<Verb>();
    }
  }
  samplePairs();
  report.population.atEnd = Object.values(state.citizens).filter((citizen) => citizen.status !== 'dead' && citizen.residence === 'town').length;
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
