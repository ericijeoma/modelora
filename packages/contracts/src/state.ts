/**
 * The village state (MODELORA.md Section 5).
 *
 * State is never edited directly. It is the fold of the event log over a genesis state:
 * `nextState = fold(state, events)` (Section 7). Everything here must therefore be reproducible
 * from event payloads alone, without the rules files, so that tuning rules never breaks replay.
 * The few constants the fold needs for the passage of time are recorded in the log as `laws`.
 */
import { z } from 'zod';

import {
  AffinitySchema,
  CitizenIdSchema,
  CountSchema,
  DateIdSchema,
  EntityIdSchema,
  HashSchema,
  HexColourSchema,
  HourIdSchema,
  HouseIdSchema,
  LoudnessSchema,
  PercentSchema,
  PlaceIdSchema,
  SpotIdSchema,
  SubjectIdSchema,
  TraitValueSchema,
  ValenceSchema,
} from './primitives.ts';
import { ModelPortraitSchema, SignalKindSchema } from './signal.ts';
import {
  AmbitionSchema,
  BOUNDS,
  CalendarEventKindSchema,
  CitizenStatusSchema,
  EmblemSchema,
  EMOTIONS,
  EmotionSchema,
  FacultySchema,
  InstitutionKindSchema,
  JobSchema,
  NEEDS,
  PlaceStateSchema,
  PlaceTypeSchema,
  RelationshipLabelSchema,
  ResidenceSchema,
  STANDINGS,
  StorylineTypeSchema,
  TownMoodSchema,
  TRAITS,
  VerbSchema,
  WeatherSchema,
} from './vocab.ts';

const recordOf = <K extends string, V extends z.ZodType>(keys: readonly K[], value: V) =>
  z.strictObject(Object.fromEntries(keys.map((key) => [key, value])) as Record<K, V>);

export const NeedsSchema = recordOf(NEEDS, PercentSchema);
export type Needs = z.infer<typeof NeedsSchema>;

export const EmotionsSchema = recordOf(EMOTIONS, PercentSchema);
export type Emotions = z.infer<typeof EmotionsSchema>;

export const TemperamentSchema = recordOf(TRAITS, TraitValueSchema);
export type Temperament = z.infer<typeof TemperamentSchema>;

export const StandingSchema = recordOf(STANDINGS, PercentSchema);
export type Standing = z.infer<typeof StandingSchema>;

/** Faculty levels held by a citizen: 1 (has it), 2 (strong), 3 (exceptional). Absent means none. */
export const AbilityLevelSchema = z.number().int().min(1).max(3);
export const AbilitiesSchema = z.partialRecord(FacultySchema, AbilityLevelSchema);
export type Abilities = z.infer<typeof AbilitiesSchema>;

/** How one citizen regards another. Sparse: only citizens they have met or heard of (5.2). */
export const RelationshipSchema = z.strictObject({
  affinity: AffinitySchema,
  trust: PercentSchema,
  label: RelationshipLabelSchema,
  /** False while the other is known only by hearsay. Drives the "first interaction" scene bonus (7.8). */
  met: z.boolean(),
});
export type Relationship = z.infer<typeof RelationshipSchema>;

export const MemoryKindSchema = z.enum(['event', 'encounter', 'news', 'summary']);

/** One memory (5.2). A citizen keeps at most 40; the weakest merge into summaries first. */
export const MemorySchema = z.strictObject({
  id: HashSchema,
  kind: MemoryKindSchema,
  /** One neutral sentence written by rules. Never a raw headline. */
  what: z.string().min(1).max(200),
  /** The citizen or house the memory is about, when there is one. */
  aboutId: EntityIdSchema.nullable(),
  hourId: HourIdSchema,
  strength: PercentSchema,
  /** The signal this memory came from, when it came from news. */
  signalId: HashSchema.nullable(),
});
export type Memory = z.infer<typeof MemorySchema>;

export const AmbitionStateSchema = z.strictObject({
  kind: AmbitionSchema,
  progress: PercentSchema,
  /** The rival to outdo, when the ambition has one. */
  targetId: CitizenIdSchema.nullable(),
});
export type AmbitionState = z.infer<typeof AmbitionStateSchema>;

export const PositionSchema = z.strictObject({
  placeId: PlaceIdSchema,
  spotId: SpotIdSchema,
  x: z.number().int().min(0),
  y: z.number().int().min(0),
});
export type Position = z.infer<typeof PositionSchema>;

export const IllnessCauseSchema = z.enum(['retirement', 'outage']);
export const IllnessSchema = z.strictObject({
  cause: IllnessCauseSchema,
  sinceHour: HourIdSchema,
  /** When an outage ends. Null for a retirement, which ends in death. */
  untilHour: HourIdSchema.nullable(),
  /** The announced last day of a retirement. */
  retirementDate: DateIdSchema.nullable(),
});
export type Illness = z.infer<typeof IllnessSchema>;

/** The mood last announced with `mood.changed`: the baseline for the "moved by 10" rule (9.2). */
export const ShownMoodSchema = z.strictObject({
  dominant: EmotionSchema.nullable(),
  emotions: EmotionsSchema,
});
export type ShownMood = z.infer<typeof ShownMoodSchema>;

export const ActionStreakSchema = z.strictObject({
  verb: VerbSchema,
  placeId: PlaceIdSchema,
  spotId: SpotIdSchema,
  hours: z.number().int().min(1),
  lastHour: HourIdSchema,
});
export type ActionStreak = z.infer<typeof ActionStreakSchema>;

/** Running tallies the ambition and stabiliser rules read (5.8, 7.7). */
export const CitizenTalliesSchema = z.strictObject({
  /** Work actions performed. Each lasts at least half an hour. */
  hoursWorked: CountSchema,
  contestsWon: CountSchema,
  visitsMade: CountSchema,
  thingsStudied: CountSchema,
  placesVisited: z.array(PlaceIdSchema),
  /** Customers served so far today, and yesterday's total for comparing with rivals (5.6). */
  customersToday: CountSchema,
  customersYesterday: CountSchema,
  /**
   * Each verb and spot performed in the latest hour the citizen acted, with the number of hours in
   * a row it has been performed (7.7). An entry is dropped once an acting hour passes without it.
   */
  streaks: z.array(ActionStreakSchema).max(12),
});
export type CitizenTallies = z.infer<typeof CitizenTalliesSchema>;

/** The citizen sheet (5.2). */
export const CitizenSchema = z.strictObject({
  // Identity
  id: CitizenIdSchema,
  displayName: z.string().min(1).max(80),
  houseId: HouseIdSchema,
  lineId: EntityIdSchema,
  generation: z.string().regex(/^\d+(?:\.\d+)*$/),
  parentId: CitizenIdSchema.nullable(),
  bornHour: HourIdSchema,
  diedHour: HourIdSchema.nullable(),
  status: CitizenStatusSchema,
  residence: ResidenceSchema,
  illness: IllnessSchema.nullable(),
  // Standing and abilities
  standing: StandingSchema,
  abilities: AbilitiesSchema,
  /** Catalog capability keys the citizen's model has, mapped or not. */
  capabilities: z.array(z.string().min(1).max(60)),
  /** Capability keys with no row in the feature table yet. Re-checked on every tick (5.5). */
  unmappedCapabilities: z.array(z.string().min(1).max(60)),
  // Work
  job: JobSchema.nullable(),
  workplaceId: PlaceIdSchema.nullable(),
  workSpotId: SpotIdSchema.nullable(),
  priceLevel: PercentSchema,
  homeId: PlaceIdSchema.nullable(),
  // Inner life
  temperament: TemperamentSchema,
  needs: NeedsSchema,
  emotions: EmotionsSchema,
  shownMood: ShownMoodSchema,
  relationships: z.record(CitizenIdSchema, RelationshipSchema),
  memories: z.array(MemorySchema).max(BOUNDS.memories),
  ambition: AmbitionStateSchema.nullable(),
  /** Signal ids the citizen has heard (5.2). Sorted, no duplicates. */
  knowledge: z.array(HashSchema),
  // Where they are. Null for the dead and for citizens on the outskirts.
  position: PositionSchema.nullable(),
  tallies: CitizenTalliesSchema,
});
export type Citizen = z.infer<typeof CitizenSchema>;

/** A house: the family of citizens standing for one maker (5.1). */
export const HouseSchema = z.strictObject({
  id: HouseIdSchema,
  name: z.string().min(1).max(80),
  emblem: EmblemSchema,
  colour: HexColourSchema,
  standing: PercentSchema,
  wealth: PercentSchema,
  foundedHour: HourIdSchema,
  /** Index of the reserved plot holding the house quarter. Null until one is assigned. */
  plotIndex: z.number().int().min(0).nullable(),
  hallId: PlaceIdSchema.nullable(),
  /** Affinity toward other houses, changed by alliances (7.2). Sparse. */
  relations: z.record(HouseIdSchema, AffinitySchema),
});
export type House = z.infer<typeof HouseSchema>;

/** A non-citizen entity standing for something that is not a single model (5.1). */
export const InstitutionSchema = z.strictObject({
  id: EntityIdSchema,
  name: z.string().min(1).max(80),
  kind: InstitutionKindSchema,
  houseId: HouseIdSchema.nullable(),
  placeId: PlaceIdSchema.nullable(),
});
export type Institution = z.infer<typeof InstitutionSchema>;

/**
 * The changing part of a place. Geometry (tiles and spots) is not state: it is generated from
 * `rules/map.json` plus the plot a building stands on (5.4).
 */
export const PlaceSchema = z.strictObject({
  id: PlaceIdSchema,
  type: PlaceTypeSchema,
  state: PlaceStateSchema,
  /** 0 before work begins, 1 to 3 while building, 4 when complete (5.4). */
  constructionStage: z.number().int().min(0).max(4),
  houseId: HouseIdSchema.nullable(),
  plotIndex: z.number().int().min(0).nullable(),
});
export type Place = z.infer<typeof PlaceSchema>;

/** A piece of news the village can talk about: the village's copy of one signal (7.5). */
export const NewsItemSchema = z.strictObject({
  signalId: HashSchema,
  /** The `signal.received` event, cited as the cause of everything that follows from it. */
  eventId: HashSchema,
  kind: SignalKindSchema,
  subjectId: SubjectIdSchema,
  houseId: HouseIdSchema.nullable(),
  valence: ValenceSchema,
  loudness: LoudnessSchema,
  /**
   * How much of the loudness is new since the signal's last revision (6.5). This, not the whole
   * loudness, is what counts toward the attention of a model that is not a citizen yet (6.2).
   */
  heard: LoudnessSchema,
  summary: z.string().min(1).max(BOUNDS.summaryChars),
  /** The tick in which the village first reacts to it. */
  applyAt: HourIdSchema,
});
export type NewsItem = z.infer<typeof NewsItemSchema>;

/** A registered model that is not a citizen (yet). Admission watches its attention (6.2). */
export const CandidateSchema = z.strictObject({
  portrait: ModelPortraitSchema,
  /**
   * The hour of the news the portrait came with. News for a later hour replaces the portrait; two
   * portraits for the same hour are settled by their content, never by which arrived first (P3).
   */
  portraitHour: HourIdSchema,
  /** Loudness heard about this model, by hour, kept for the admission window. */
  attention: z.array(z.strictObject({ hourId: HourIdSchema, loudness: LoudnessSchema })),
});
export type Candidate = z.infer<typeof CandidateSchema>;

/** Someone the village has only heard of: an unknown model of a known or unknown maker (6.4). */
export const StrangerSchema = z.strictObject({
  id: EntityIdSchema,
  name: z.string().min(1).max(80),
  houseId: HouseIdSchema.nullable(),
});
export type Stranger = z.infer<typeof StrangerSchema>;

export const RumorSchema = z.strictObject({
  id: HashSchema,
  signalId: HashSchema,
  stranger: StrangerSchema.nullable(),
  summary: z.string().min(1).max(BOUNDS.summaryChars),
  startedHour: HourIdSchema,
  /** A rumor fades after 14 town days without confirmation (6.6). */
  fadesAt: HourIdSchema,
});
export type Rumor = z.infer<typeof RumorSchema>;

/** A tracked story thread (5.9). */
export const StorylineSchema = z.strictObject({
  id: HashSchema,
  type: StorylineTypeSchema,
  /** A stage name defined for this type in `rules/storylines.json`. */
  stage: z.string().min(1).max(40),
  tension: PercentSchema,
  /** Citizens and houses involved. The first is the protagonist. */
  subjectIds: z.array(EntityIdSchema).min(1),
  openedHour: HourIdSchema,
  /** When the stage last changed. */
  stageHour: HourIdSchema,
  /** When tension last rose. A feud with no gain for 21 town days reconciles (7.7). */
  tensionGainHour: HourIdSchema,
  /** When a paced follow-up falls due, for example a funeral (7.2). */
  dueHour: HourIdSchema.nullable(),
  /** What the storyline hangs on, when it has an anchor: a signal, a rumor, an election, an event. */
  anchorId: z.string().max(120).nullable(),
});
export type Storyline = z.infer<typeof StorylineSchema>;

export const CalendarEventSchema = z.strictObject({
  id: HashSchema,
  kind: CalendarEventKindSchema,
  placeId: PlaceIdSchema.nullable(),
  subjectIds: z.array(EntityIdSchema),
  startedHour: HourIdSchema,
  /** The first hour in which the event is over. */
  endsAt: HourIdSchema,
});
export type CalendarEvent = z.infer<typeof CalendarEventSchema>;

export const ElectionSchema = z.strictObject({
  id: HashSchema,
  candidateIds: z.array(CitizenIdSchema).min(1),
  calledHour: HourIdSchema,
  decidesAt: HourIdSchema,
});
export type Election = z.infer<typeof ElectionSchema>;

export const HeadstoneSchema = z.strictObject({
  citizenId: CitizenIdSchema,
  name: z.string().min(1).max(80),
  houseId: HouseIdSchema,
  bornHour: HourIdSchema,
  diedHour: HourIdSchema,
});
export type Headstone = z.infer<typeof HeadstoneSchema>;

/**
 * The constants the fold needs to let time pass. They are copied from the rules into the log at the
 * start of every town day (`calendar.day_started`), so replay never depends on today's rules files.
 */
export const LawsSchema = z.strictObject({
  /** Points each need loses per hour (5.2). */
  needDecayPerHour: NeedsSchema,
  /** The share of each emotion that remains after one hour: 0.5 ^ (1 / half-life in hours) (7.3). */
  emotionRetentionPerHour: recordOf(EMOTIONS, z.number().min(0).max(1)),
  /** Points of affinity lost toward 0 per town day unless reinforced (7.7). */
  affinityDriftPerDay: z.number().min(0),
  /** Points of storyline tension lost per town day (5.9). */
  tensionDecayPerDay: z.number().min(0),
  /** Town days a piece of news stays talked about before the village forgets it. */
  newsRetentionDays: z.number().int().min(1),
  /** Town days of attention kept for admission (6.2). */
  attentionWindowDays: z.number().int().min(1),
});
export type Laws = z.infer<typeof LawsSchema>;

export const ClockSchema = z.strictObject({
  /** The hour of the latest event folded in. Equals `foundingHour` in the genesis state. */
  hourId: HourIdSchema,
  foundingHour: HourIdSchema,
  /** Town day number. Day 1 is the UTC date of Founding Hour (3.5). */
  day: z.number().int().min(1),
  /**
   * The `calendar.day_started` event of the current day: the cause cited by changes that come from
   * time passing rather than from news. Null only in the genesis state, before the first tick.
   */
  dayEventId: HashSchema.nullable(),
});
export type Clock = z.infer<typeof ClockSchema>;

export const STATE_SCHEMA_VERSION = 1;

/** The whole village at one moment. */
export const VillageStateSchema = z.strictObject({
  schemaVersion: z.literal(STATE_SCHEMA_VERSION),
  clock: ClockSchema,
  laws: LawsSchema,
  weather: WeatherSchema,
  townMood: TownMoodSchema,
  mayorId: CitizenIdSchema.nullable(),
  houses: z.record(HouseIdSchema, HouseSchema),
  citizens: z.record(CitizenIdSchema, CitizenSchema),
  institutions: z.record(EntityIdSchema, InstitutionSchema),
  places: z.record(PlaceIdSchema, PlaceSchema),
  news: z.record(HashSchema, NewsItemSchema),
  candidates: z.record(EntityIdSchema, CandidateSchema),
  rumors: z.record(HashSchema, RumorSchema),
  storylines: z.record(HashSchema, StorylineSchema),
  calendarEvents: z.record(HashSchema, CalendarEventSchema),
  election: ElectionSchema.nullable(),
  /** Town day of the latest election called, for the 30-day cycle (5.3). 0 before the first. */
  lastElectionDay: CountSchema,
  graveyard: z.array(HeadstoneSchema),
  /** How often each pair was narrated today, keyed `a|b` with ids in order (7.8). */
  narratedPairsToday: z.record(z.string(), CountSchema),
});
export type VillageState = z.infer<typeof VillageStateSchema>;
