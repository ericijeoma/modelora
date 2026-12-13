/**
 * The 30-day scenario (MODELORA.md 11.4, Appendix A): the real managers and engines, on fakes,
 * living 720 hours of scripted feeds, and the assertions that must hold at the end. The assertions
 * are about structure, never about who wins.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { CatalogEntrySchema, DateIdSchema, FacultySchema, JobSchema, PlaceTypeSchema, TextSignalKindSchema, addHours, dateOfHour, dayNumber, hourOfDate } from '@modelora/contracts';
import type { CatalogEntry, FeedItem, Founding, HeadlineRecord, HourId, ReplayReport, Rules, RunContext, StoredEvent, VillageState } from '@modelora/contracts';
import { ConfigError, InvariantError, ManualClock, eachInOrder, hashValue } from '@modelora/utilities';
import { z } from 'zod';

import { cannedReply, composeFake } from '../composition.ts';
import type { FakeAccess, FakeModelMode, FakeReply, FeedScript, JobConfig, TownSystem } from '../composition.ts';
import { hourlyRun } from '../run.ts';

const HOUR_MS = 3_600_000;

const ReadingSchema = z.strictObject({
  /** A citizen id, a house id, or `unknown`. */
  subject: z.string().min(1),
  house: z.string().nullable(),
  kind: TextSignalKindSchema,
  valence: z.number().min(-1).max(1),
  featureKeyword: z.string().optional(),
  effectiveDate: DateIdSchema.optional(),
  unknownName: z.string().optional(),
  summary: z.string().min(1),
});

/** One hour of fake feeds: what changes in the catalog and what headlines appear. */
const HourFixtureSchema = z.strictObject({
  catalog: z
    .strictObject({
      add: z.array(CatalogEntrySchema).optional(),
      remove: z.array(z.string()).optional(),
      change: z.array(CatalogEntrySchema.partial().required({ id: true })).optional(),
      /** Entries absent from this one observation only: a glitch. */
      missing: z.array(z.string()).optional(),
    })
    .optional(),
  headlines: z
    .array(z.strictObject({ id: z.string().min(1), minute: z.number().int().min(0).max(59), title: z.string().min(1), domain: z.string().min(1), points: z.number().int().min(0), comments: z.number().int().min(0), reading: ReadingSchema }))
    .optional(),
});
type HourFixture = z.infer<typeof HourFixtureSchema>;

const StartSchema = z.strictObject({
  startsAt: z.iso.datetime(),
  days: z.number().int().min(1).max(60),
  seed: z.string().min(1),
  foundersPerHouse: z.number().int().min(1),
  catalog: z.array(CatalogEntrySchema).min(1),
  storyCounts: z.record(z.string(), z.number().int().min(0)),
  elder: z.strictObject({ citizenId: z.string(), job: JobSchema, heldDearBy: z.array(z.string()), affinity: z.number().min(-100).max(100), trust: z.number().min(0).max(100) }),
  featureRow: z.strictObject({
    day: z.number().int().min(1),
    row: z.strictObject({ id: z.string(), capability: z.string(), keywords: z.array(z.string()), faculty: FacultySchema, level: z.number().int().min(1).max(3), place: PlaceTypeSchema, textKey: z.string() }),
  }),
  roles: z.strictObject({
    mayor: z.string(),
    elder: z.string(),
    heir: z.string(),
    arrivals: z.array(z.string()),
    rumoredName: z.string(),
    unmappedCapability: z.string(),
    quietDays: z.array(z.number().int().min(1)),
  }),
});
type ThirtyDaysStart = z.infer<typeof StartSchema>;
export type ThirtyDaysFixtures = { start: ThirtyDaysStart; hours: HourFixture[] };

function readFixture<T>(path: string, schema: z.ZodType<T>): T {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'));
  } catch (cause) {
    throw new ConfigError(path, 'file', 'cannot be read as JSON', { cause });
  }
  const checked = schema.safeParse(parsed);
  if (!checked.success) throw new ConfigError(path, checked.error.issues[0]?.path.join('.') ?? 'file', `does not match the form of a scenario fixture: ${z.prettifyError(checked.error)}`);
  return checked.data;
}

/** Reads `start.json` and the hour files, one per hour of the scenario (Appendix A). */
export function loadThirtyDays(directory: string): ThirtyDaysFixtures {
  const start = readFixture(join(directory, 'start.json'), StartSchema);
  const hours: HourFixture[] = [];
  for (let day = 1; day <= start.days; day += 1) {
    for (let hour = 0; hour < 24; hour += 1) {
      hours.push(readFixture(join(directory, 'hours', `day-${String(day).padStart(2, '0')}-hour-${String(hour).padStart(2, '0')}.json`), HourFixtureSchema));
    }
  }
  return { start, hours };
}

/** The catalog as each hour's observation finds it. */
function catalogsOf(fixtures: ThirtyDaysFixtures): CatalogEntry[][] {
  let listed = new Map(fixtures.start.catalog.map((entry) => [entry.id, entry]));
  return fixtures.hours.map(({ catalog }) => {
    if (catalog !== undefined && (catalog.add ?? catalog.remove ?? catalog.change) !== undefined) {
      listed = new Map(listed);
      for (const entry of catalog.add ?? []) listed.set(entry.id, entry);
      for (const id of catalog.remove ?? []) listed.delete(id);
      for (const change of catalog.change ?? []) {
        const known = listed.get(change.id);
        if (known === undefined) throw new ConfigError('scenarios/thirty-days', change.id, 'the scenario changes an entry the catalog does not list');
        // Only the fields the fixture names change.
        listed.set(change.id, CatalogEntrySchema.parse({ ...known, ...Object.fromEntries(Object.entries(change).filter(([, value]) => value !== undefined)) }));
      }
    }
    const missing = new Set(catalog?.missing ?? []);
    return [...listed.values()].filter((entry) => !missing.has(entry.id));
  });
}

/** Rules as an owner's edit leaves them: changed data, and a version that says so. */
function editedRules(rules: Rules, label: string, edit: (rules: Rules) => void): Rules {
  const edited = structuredClone(rules);
  edit(edited);
  return { ...edited, version: hashValue([rules.version, label]) };
}

export type ThirtyDaysRun = {
  system: TownSystem<FakeAccess>;
  fixtures: ThirtyDaysFixtures;
  founding: Founding;
  /** The hours lived, in order. */
  hours: HourId[];
  exitCodes: number[];
  holdsOpened: number;
  /** The hash of the village after the last hour, as the last run reported it. */
  finalStateHash: string | null;
};

export type ThirtyDaysInput = { fixtures: ThirtyDaysFixtures; config: JobConfig; rules: Rules; modelMode?: FakeModelMode };

/**
 * The fake world the fixtures describe, with its first hour at `startsAt`: what the feeds show at
 * each hour, and a model that reads each headline as its fixture says a model would.
 */
export function scriptedWorld(fixtures: ThirtyDaysFixtures, startsAt: Date): { feeds: FeedScript; reply: FakeReply } {
  const { start } = fixtures;
  const firstHour = startsAt.getTime() - (startsAt.getTime() % HOUR_MS);
  const hourIndexAt = (now: Date): number => Math.floor((now.getTime() - firstHour) / HOUR_MS);
  const lastHour = fixtures.hours.length - 1;
  const catalogs = catalogsOf(fixtures);

  const readings = new Map(fixtures.hours.flatMap((hour) => (hour.headlines ?? []).map((headline) => [headline.title, headline.reading] as const)));
  const reply = cannedReply({
    // The fake model reads each headline as its fixture says a model would, and may only name what it was shown.
    records: (headlines, subjects): HeadlineRecord[] =>
      headlines.flatMap((headline) => {
        const reading = readings.get(headline.title);
        if (reading === undefined) return [];
        const known = subjects.some((subject) => subject.id === reading.subject);
        return [
          {
            key: headline.key,
            subjectId: known ? reading.subject : 'unknown',
            houseId: known && reading.house !== null && subjects.some((subject) => subject.id === reading.house) ? reading.house : null,
            kind: reading.kind,
            valence: reading.valence,
            featureKeyword: reading.featureKeyword ?? null,
            effectiveDate: reading.effectiveDate ?? null,
            unknownName: known ? null : (reading.unknownName ?? reading.subject),
            summary: reading.summary,
          },
        ];
      }),
  });

  const feeds: FeedScript = {
    catalogSourceId: 'openrouter',
    headlineSourceId: 'hackernews',
    catalog: (now) => catalogs[Math.min(lastHour, Math.max(0, hourIndexAt(now)))] ?? [],
    headlines: (now) =>
      fixtures.hours.slice(0, Math.min(lastHour, hourIndexAt(now)) + 1).flatMap((hour, index) =>
        (hour.headlines ?? []).map(
          (headline): FeedItem => ({
            id: headline.id,
            sourceId: 'hackernews',
            title: headline.title,
            url: `https://${headline.domain}/${headline.id.replace(':', '-')}`,
            domain: headline.domain,
            points: headline.points,
            comments: headline.comments,
            createdAt: new Date(firstHour + index * HOUR_MS + headline.minute * 60_000).toISOString(),
            fetchedAt: now.toISOString(),
          }),
        ),
      ),
    storyCounts: start.storyCounts,
  };
  return { feeds, reply };
}

/** The rules the scenario runs on: the shipped ones, with the founding cast the fixtures need. */
function scenarioRules(rules: Rules, fixtures: ThirtyDaysFixtures): Rules {
  return editedRules(rules, 'thirty-days', (edited) => {
    edited.admission.foundingCast.maxPerHouse = fixtures.start.foundersPerHouse;
  });
}

/** Founds the starting village of the fixtures (Appendix A): their cast, and an elder many hold dear. */
async function foundScripted(system: Pick<TownSystem, 'news' | 'town'>, fixtures: ThirtyDaysFixtures, context: RunContext): Promise<Founding> {
  const { start } = fixtures;
  const { cast } = await system.news.proposeFoundingCast(context);
  return system.town.found(context, {
    cast,
    seed: start.seed,
    prepare: (genesis: VillageState): VillageState => {
      const elder = genesis.citizens[start.elder.citizenId];
      if (elder?.job !== start.elder.job) throw new InvariantError('the scenario fixtures no longer fit the rules: the elder is not founded with the job the script needs', { elder: start.elder.citizenId, job: elder?.job ?? null });
      const citizens = { ...genesis.citizens };
      for (const friendId of start.elder.heldDearBy) {
        const friend = citizens[friendId];
        if (friend === undefined) throw new InvariantError('the scenario fixtures name a friend of the elder who is not in the cast', { friendId });
        citizens[friendId] = { ...friend, relationships: { ...friend.relationships, [elder.id]: { affinity: start.elder.affinity, trust: start.elder.trust, label: 'friend', met: true } } };
      }
      return { ...genesis, citizens };
    },
  });
}

/** The scenario's village, founded and waiting for its first hour. */
type ThirtyDaysStage = {
  system: TownSystem<FakeAccess>;
  clock: ManualClock;
  founding: Founding;
  /** What the owner does before the run of an hour of the script: on day 14, the missing feature row. */
  beforeHour: (index: number) => void;
};

/** Builds the fake world of the fixtures and founds the starting village (Appendix A). */
async function stageThirtyDays(input: ThirtyDaysInput): Promise<ThirtyDaysStage> {
  const { fixtures } = input;
  const { start } = fixtures;
  const startsAt = new Date(start.startsAt);
  const clock = new ManualClock(startsAt);
  const rules = scenarioRules(input.rules, fixtures);
  const system = composeFake({ clock, config: input.config, rules, ...scriptedWorld(fixtures, startsAt) });
  if (input.modelMode !== undefined) system.model.setMode(input.modelMode);
  const founding = await foundScripted(system, fixtures, { runId: 'thirty-days-founding', now: clock.now() });

  const beforeHour = (index: number): void => {
    if (index !== (start.featureRow.day - 1) * 24) return;
    system.rules.replace(
      editedRules(rules, `feature-row-${start.featureRow.row.id}`, (edited) => {
        edited.features.rows.push(start.featureRow.row);
      }),
    );
  };
  return { system, clock, founding, beforeHour };
}

/** Runs the scenario: founds the village of the fixtures, then one run of the job every hour. */
export async function runThirtyDays(input: ThirtyDaysInput): Promise<ThirtyDaysRun> {
  const { fixtures } = input;
  const { system, clock, founding, beforeHour } = await stageThirtyDays(input);
  const run: ThirtyDaysRun = { system, fixtures, founding, hours: [], exitCodes: [], holdsOpened: 0, finalStateHash: null };
  // Hour by hour, in order: each run lives on from the village the run before it left.
  await eachInOrder(fixtures.hours, async (_hour, index) => {
    beforeHour(index);
    const outcome = await hourlyRun(system, { runId: `thirty-days-${String(index).padStart(3, '0')}`, now: clock.now() });
    run.hours.push(...outcome.town.hours);
    run.exitCodes.push(outcome.exitCode);
    run.holdsOpened += outcome.news.holdsOpened;
    run.finalStateHash = outcome.town.stateHash ?? run.finalStateHash;
    clock.advance(HOUR_MS);
  });
  return run;
}

// ---- The assertions of 11.4 -------------------------------------------------------------------

type Check = { name: string; passed: boolean; detail: string };
export type ThirtyDaysVerdict = { checks: Check[]; passed: boolean; digest: string[] };

const VOLATILE = new Set(['unrest', 'tense']);

type EventOf<T extends StoredEvent['type']> = Extract<StoredEvent, { type: T }>;
const ofType = <T extends StoredEvent['type']>(events: readonly StoredEvent[], type: T): EventOf<T>[] => events.flatMap((event) => (event.type === type ? [event as EventOf<T>] : []));

const check = (name: string, passed: boolean, detail: string): Check => ({ name, passed, detail });

/** What the checks read: the run, its whole log, the published mood of each day, and the day of an hour. */
type Evidence = {
  run: ThirtyDaysRun;
  events: StoredEvent[];
  /** The mood of the town after each hour, by day. */
  moods: Map<number, string[]>;
  dayOf: (hourId: HourId) => number;
  onDay: (day: number) => StoredEvent[];
};

/** The mood of the town after each hour of days 1 to `days`, as published, by day. */
async function publishedMoods(system: TownSystem<FakeAccess>, founding: Founding, days: number): Promise<Map<number, string[]>> {
  const numbers = Array.from({ length: days }, (_unused, index) => index + 1);
  // Reads only, none depending on another, so they run at the same time.
  const published = await Promise.all(numbers.map((day) => system.published.getDay(dateOfHour(addHours(founding.hour, (day - 1) * 24)))));
  return new Map(numbers.map((day, index) => [day, (published[index]?.moodTimeline ?? []).map((entry) => entry.mood)]));
}

function moodsOn(moods: Map<number, string[]>, from: number, to: number): string[] {
  return [...moods].filter(([day]) => day >= from && day <= to).flatMap(([, list]) => list);
}

/** The living population, the arrivals, births, gains and deaths, and the glitch that kills no one. */
function populationChecks({ run, events, dayOf }: Evidence, population: number | undefined): Check[] {
  const { roles } = run.fixtures.start;
  const arrived = ofType(events, 'citizen.arrived');
  const heirs = ofType(events, 'citizen.heir_born');
  const gained = ofType(events, 'citizen.ability_gained');
  const died = ofType(events, 'citizen.died');
  const arrivals = arrived.map((event) => `${event.payload.citizen.id} on day ${String(dayOf(event.hourId))}`).join(', ');
  const births = heirs.map((event) => `${event.payload.citizen.id} on day ${String(dayOf(event.hourId))}`).join(', ');
  const gains = gained.map((event) => `${event.payload.citizenId} ${event.payload.capability} on day ${String(dayOf(event.hourId))}`).join(', ');
  const deaths = died.map((event) => `${event.payload.citizenId} (${event.payload.cause}) on day ${String(dayOf(event.hourId))}`).join(', ');
  return [
    check('final living population is 39', population === 39, `population ${String(population ?? 'unknown')}`),
    check('exactly 4 citizen.arrived', arrived.length === 4, `${String(arrived.length)}: ${arrivals}`),
    check('exactly 1 citizen.heir_born', heirs.length === 1, `${String(heirs.length)}: ${births}`),
    check('exactly 3 citizen.ability_gained', gained.length === 3, `${String(gained.length)}: ${gains}`),
    check('exactly 1 citizen.died', died.length === 1, `${String(died.length)}: ${deaths}`),
    check('the glitch produces a hold and zero deaths', run.holdsOpened >= 1 && died.every((event) => event.payload.citizenId === roles.elder), `${String(run.holdsOpened)} hold(s) opened; deaths: ${died.map((event) => event.payload.citizenId).join(', ') || 'none'}`),
  ];
}

/** The capability with no feature row is reported unmapped, then gained once the row is added. */
function unmappedFeatureCheck({ run, events, dayOf }: Evidence): Check {
  const { roles, featureRow } = run.fixtures.start;
  const unmapped = ofType(events, 'feature.unmapped').find((event) => event.payload.keyword === roles.unmappedCapability);
  const mappedLater = ofType(events, 'citizen.ability_gained').find((event) => event.payload.capability === roles.unmappedCapability);
  const unmappedOn = unmapped === undefined ? 'missing' : `on day ${String(dayOf(unmapped.hourId))}`;
  const gainedOn = mappedLater === undefined ? 'missing' : `on day ${String(dayOf(mappedLater.hourId))}`;
  return check(
    'the unmapped feature produces feature.unmapped, then citizen.ability_gained once the row is added',
    unmapped !== undefined && mappedLater !== undefined && unmapped.seq < mappedLater.seq && dayOf(unmapped.hourId) < featureRow.day && dayOf(mappedLater.hourId) >= featureRow.day,
    `feature.unmapped ${unmappedOn}; ability gained ${gainedOn}`,
  );
}

function moodChecks({ moods }: Evidence): Check[] {
  const volatile = moodsOn(moods, 17, 19).filter((mood) => VOLATILE.has(mood)).length;
  const mourning = moodsOn(moods, 24, 25).filter((mood) => mood === 'mourning').length;
  return [
    check('town mood is unrest or tense for at least one hour between days 17 and 19', volatile >= 1, `${String(volatile)} hour(s)`),
    check('town mood is mourning for at least one hour on days 24 to 25', mourning >= 1, `${String(mourning)} hour(s)`),
  ];
}

/** Citizens who mourned at the place of the funeral while it lasted. */
function mournersAt(events: readonly StoredEvent[], funeral: EventOf<'calendar.event_started'>): EventOf<'action.performed'>[] {
  return ofType(events, 'action.performed').filter((event) => event.payload.verb === 'mourn' && event.payload.placeId === funeral.payload.placeId && event.hourId >= funeral.hourId && event.hourId <= funeral.payload.endsAt);
}

function funeralCheck({ events, dayOf, onDay }: Evidence): Check {
  const [death] = ofType(events, 'citizen.died');
  const funeralDay = death === undefined ? null : dayOf(death.hourId) + 1;
  const funeral = funeralDay === null ? undefined : ofType(onDay(funeralDay), 'calendar.event_started').find((event) => event.payload.kind === 'funeral');
  const mourners = funeral === undefined ? [] : mournersAt(events, funeral);
  const mournerCount = new Set(mourners.map((event) => event.payload.citizenId)).size;
  return check('a funeral action group occurs the day after the death', mournerCount >= 2, `death on day ${death === undefined ? 'none' : String(dayOf(death.hourId))}; ${String(mournerCount)} mourner(s) at the funeral`);
}

/** Whether exactly one rumor was resolved: the arrival's own, in the arrival's hour. */
function resolvedBy(resolved: readonly EventOf<'rumor.resolved'>[], arrival: EventOf<'citizen.arrived'>): boolean {
  const [only] = resolved;
  if (resolved.length !== 1 || only === undefined) return false;
  return only.payload.rumorId === arrival.payload.rumorId && only.hourId === arrival.hourId;
}

function rumorCheck({ events, dayOf }: Evidence): Check {
  const rumoredArrival = ofType(events, 'citizen.arrived').find((event) => event.payload.rumorId !== null);
  const resolved = ofType(events, 'rumor.resolved');
  const arrival = rumoredArrival === undefined ? 'missing' : `of ${rumoredArrival.payload.citizen.id} on day ${String(dayOf(rumoredArrival.hourId))}`;
  return check(
    'the rumor resolves on the arrival day',
    rumoredArrival !== undefined && resolvedBy(resolved, rumoredArrival),
    `${String(resolved.length)} rumor.resolved; arrival ${arrival}`,
  );
}

function electionAndEpisodeChecks({ events, dayOf }: Evidence): Check[] {
  const decided = ofType(events, 'election.decided');
  const closed = events.filter((event) => event.type === 'episode.closed').length;
  return [
    check('an election.decided event exists on day 30', decided.some((event) => dayOf(event.hourId) === 30), `decided on day(s) ${decided.map((event) => String(dayOf(event.hourId))).join(', ') || 'none'}`),
    check('thirty episode.closed events exist', closed === 30, String(closed)),
  ];
}

/** On every day without news the village still acts and its storylines move. */
function quietDayChecks({ run, onDay }: Evidence): Check[] {
  return run.fixtures.start.roles.quietDays.map((day) => {
    const ofDay = onDay(day);
    const verbs = new Set(ofType(ofDay, 'action.performed').map((event) => event.payload.verb));
    const advanced = ofType(ofDay, 'storyline.advanced').length;
    return check(`no-news day ${String(day)}: at least 6 distinct verbs and at least 1 storyline advances`, verbs.size >= 6 && advanced >= 1, `${String(verbs.size)} verbs, ${String(advanced)} storyline(s) advanced`);
  });
}

function replayCheck(replay: ReplayReport, finalStateHash: string | null): Check {
  return check(
    'replaying the full log reproduces the final state hash',
    replay.mismatches.length === 0 && replay.stateHash !== null && replay.stateHash === finalStateHash,
    `${String(replay.checkpoints)} checkpoints, ${String(replay.mismatches.length)} mismatch(es), ${String(replay.eventsReplayed)} events replayed`,
  );
}

const NOTABLE: StoredEvent['type'][] = ['citizen.arrived', 'citizen.heir_born', 'citizen.ability_gained', 'citizen.died', 'feature.unmapped', 'rumor.started', 'rumor.resolved', 'rumor.faded', 'election.called', 'election.decided', 'house.founded'];

/** One line of the digest: what happened on a day. */
function digestLine({ moods, onDay }: Evidence, day: number): string {
  const ofDay = onDay(day);
  const notable = NOTABLE.flatMap((type) => {
    const number = ofDay.filter((event) => event.type === type).length;
    if (number === 0) return [];
    return [number > 1 ? `${type} x${String(number)}` : type];
  });
  const dayMoods = [...new Set(moods.get(day) ?? [])].join('/');
  const noted = notable.length > 0 ? `; ${notable.join(', ')}` : '';
  return `day ${String(day).padStart(2)}: ${String(ofDay.length).padStart(5)} events, ${String(new Set(ofType(ofDay, 'action.performed').map((event) => event.payload.verb)).size).padStart(2)} verbs, ${String(ofType(ofDay, 'storyline.advanced').length).padStart(2)} advanced, mood ${dayMoods || 'unknown'}${noted}`;
}

export async function checkThirtyDays(run: ThirtyDaysRun): Promise<ThirtyDaysVerdict> {
  const { system, founding, fixtures } = run;
  const events = await system.eventLog.readAfter(0, 10_000_000);
  const dayOf = (hourId: HourId): number => dayNumber(founding.hour, hourId);
  const evidence: Evidence = {
    run,
    events,
    moods: await publishedMoods(system, founding, fixtures.start.days),
    dayOf,
    onDay: (day) => events.filter((event) => dayOf(event.hourId) === day),
  };
  const health = await system.published.getHealth();
  const checks: Check[] = [
    ...populationChecks(evidence, health?.village.population),
    unmappedFeatureCheck(evidence),
    ...moodChecks(evidence),
    funeralCheck(evidence),
    rumorCheck(evidence),
    ...electionAndEpisodeChecks(evidence),
    ...quietDayChecks(evidence),
    replayCheck(await system.town.verifyReplay(), run.finalStateHash),
  ];

  // What happened, day by day: for the owner reading the report, not for the assertions.
  const lastDay = dayOf(hourOfDate(dateOfHour(run.hours.at(-1) ?? founding.hour), 0));
  const digest = Array.from({ length: Math.max(0, lastDay) }, (_unused, index) => digestLine(evidence, index + 1));
  return { checks, passed: checks.every((entry) => entry.passed), digest };
}
