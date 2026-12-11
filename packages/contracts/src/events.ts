/**
 * The event log contract (MODELORA.md Section 9.1 and 9.2).
 *
 * An event is an immutable record of something that happened in the village. There are exactly 43
 * event types. Each payload below documents how the fold applies it, because the fold is the only
 * way state changes.
 *
 * Changing any payload shape requires a new `schemaVersion` and an upcaster (9.1).
 */
import { z } from 'zod';

import {
  AffinitySchema,
  CitizenIdSchema,
  CountSchema,
  DateIdSchema,
  EntityIdSchema,
  HashSchema,
  HourIdSchema,
  HouseIdSchema,
  LoudnessSchema,
  MinuteSchema,
  PercentSchema,
  PlaceIdSchema,
  SpotIdSchema,
  TileSchema,
  TownTimeSchema,
} from './primitives.ts';
import { SignalSchema } from './signal.ts';
import {
  AbilityLevelSchema,
  AmbitionStateSchema,
  CitizenSchema,
  EmotionsSchema,
  HouseSchema,
  IllnessCauseSchema,
  LawsSchema,
  MemorySchema,
  PlaceSchema,
  RumorSchema,
  StorylineSchema,
} from './state.ts';
import {
  BOUNDS,
  CalendarEventKindSchema,
  EmotionSchema,
  FacultySchema,
  JobSchema,
  NeedSchema,
  PlaceStateSchema,
  RelationshipLabelSchema,
  SeasonSchema,
  TownMoodSchema,
  VerbSchema,
  WeatherSchema,
  WeekdaySchema,
} from './vocab.ts';

export const EVENT_SCHEMA_VERSION = 1;

/**
 * Numeric side effects carried by an event. The fold adds each delta and clamps to the bounds in
 * `BOUNDS`. Carrying the numbers in the log keeps the fold independent of the rules files.
 */
export const EffectsSchema = z.strictObject({
  needs: z.array(z.strictObject({ citizenId: CitizenIdSchema, need: NeedSchema, delta: z.number() })),
  emotions: z.array(z.strictObject({ citizenId: CitizenIdSchema, emotion: EmotionSchema, delta: z.number() })),
  /** How `fromId` regards `toId`. Creates the relationship when it does not exist yet. */
  relations: z.array(
    z.strictObject({
      fromId: CitizenIdSchema,
      toId: CitizenIdSchema,
      affinity: z.number(),
      trust: z.number(),
    }),
  ),
});
export type Effects = z.infer<typeof EffectsSchema>;

export const NO_EFFECTS: Effects = { needs: [], emotions: [], relations: [] };

const SceneLineSchema = z.strictObject({
  speakerId: CitizenIdSchema,
  text: z.string().min(1).max(BOUNDS.lineChars),
});
export type SceneLine = z.infer<typeof SceneLineSchema>;

const TextSourceSchema = z.enum(['model', 'template']);

/** One payload schema per event type. The keys of this object are the 43 event types. */
export const EVENT_PAYLOADS = {
  // ---- Intake -------------------------------------------------------------------------------
  /** Appended by the News manager. Fold: stores the news item; records attention for a candidate. */
  'signal.received': z.strictObject({
    signal: SignalSchema,
    /** The tick in which the village reacts. Always later than the latest completed tick. */
    applyAt: HourIdSchema,
  }),
  /** Fold: removes the candidate; a returning citizen moves back from the outskirts into town. */
  'registry.admitted': z.strictObject({
    citizenId: CitizenIdSchema,
    reason: z.enum(['attention', 'heir', 'rumor_confirmed', 'returned']),
    attention: z.number().min(0),
  }),
  /** Fold: residence becomes `outskirts`; job, workplace, and position are cleared. */
  'registry.moved_to_outskirts': z.strictObject({
    citizenId: CitizenIdSchema,
    attention: z.number().min(0),
  }),
  /** Fold: for a citizen, remembers the capability so it is re-checked on every tick (5.5). */
  'feature.unmapped': z.strictObject({
    citizenId: CitizenIdSchema.nullable(),
    keyword: z.string().min(1).max(60),
    source: z.enum(['catalog', 'text']),
  }),
  /** Appended by the News manager. Fold: no state change. Listed on the status page. */
  'identity.unclassified': z.strictObject({
    catalogId: z.string().min(1).max(200),
    reason: z.string().min(1).max(200),
  }),

  // ---- Citizens -----------------------------------------------------------------------------
  /** Fold: adds the citizen. */
  'citizen.arrived': z.strictObject({
    citizen: CitizenSchema,
    /** The rumor this arrival confirms, when there was one (6.6). */
    rumorId: HashSchema.nullable(),
  }),
  /** Fold: adds the citizen, whose `parentId` names the previous generation. */
  'citizen.heir_born': z.strictObject({
    citizen: CitizenSchema,
    parentId: CitizenIdSchema,
  }),
  /** Fold: replaces the listed identity fields. Standing changes travel separately. */
  'citizen.updated': z.strictObject({
    citizenId: CitizenIdSchema,
    displayName: z.string().min(1).max(80),
    priceLevel: PercentSchema,
    capabilities: z.array(z.string().min(1).max(60)),
    placeId: PlaceIdSchema.nullable(),
    reason: z.enum(['catalog_update', 'price_cut', 'price_rise']),
  }),
  /** Fold: sets the faculty to `level` and forgets the capability as unmapped. */
  'citizen.ability_gained': z.strictObject({
    citizenId: CitizenIdSchema,
    faculty: FacultySchema,
    level: AbilityLevelSchema,
    capability: z.string().min(1).max(60),
    placeId: PlaceIdSchema,
  }),
  /** Fold: sets the faculty to `level`, or removes it when `level` is 0. */
  'citizen.ability_lost': z.strictObject({
    citizenId: CitizenIdSchema,
    faculty: FacultySchema,
    level: z.number().int().min(0).max(3),
    capability: z.string().min(1).max(60),
    placeId: PlaceIdSchema,
  }),
  /** Fold: replaces the three standing values with these absolute values. */
  'citizen.standing_changed': z.strictObject({
    citizenId: CitizenIdSchema,
    skill: PercentSchema,
    wealth: PercentSchema,
    fame: PercentSchema,
    reason: z.enum(['news', 'contest', 'work', 'drift', 'ability', 'price']),
  }),
  /** Fold: status `ill` with the illness recorded. */
  'citizen.fell_ill': z.strictObject({
    citizenId: CitizenIdSchema,
    cause: IllnessCauseSchema,
    untilHour: HourIdSchema.nullable(),
    retirementDate: DateIdSchema.nullable(),
  }),
  /** Fold: status `alive`, illness cleared. */
  'citizen.recovered': z.strictObject({ citizenId: CitizenIdSchema }),
  /** Fold: status `dead`; job, workplace, and position cleared; a headstone is added. */
  'citizen.died': z.strictObject({
    citizenId: CitizenIdSchema,
    cause: z.enum(['retired', 'vanished']),
    /** The funeral is held the next day at 15:00 (7.2). */
    funeralHour: HourIdSchema,
  }),
  /** Fold: replaces job, workplace, and work spot. */
  'citizen.job_changed': z.strictObject({
    citizenId: CitizenIdSchema,
    job: JobSchema.nullable(),
    previousJob: JobSchema.nullable(),
    workplaceId: PlaceIdSchema.nullable(),
    workSpotId: SpotIdSchema.nullable(),
  }),
  /** Fold: replaces the ambition. Also used for progress steps, so progress is never implicit. */
  'citizen.ambition_set': z.strictObject({
    citizenId: CitizenIdSchema,
    ambition: AmbitionStateSchema,
    reason: z.enum(['assigned', 'progress', 'achieved', 'impossible']),
  }),

  // ---- Houses and places --------------------------------------------------------------------
  /** Fold: adds the house. */
  'house.founded': z.strictObject({ house: HouseSchema }),
  /** Fold: replaces standing and wealth; replaces the listed house-to-house affinities. */
  'house.standing_changed': z.strictObject({
    houseId: HouseIdSchema,
    standing: PercentSchema,
    wealth: PercentSchema,
    relations: z.array(z.strictObject({ houseId: HouseIdSchema, affinity: AffinitySchema })),
    reason: z.enum(['news', 'alliance', 'drift', 'members']),
  }),
  /** Fold: adds the place at stage 1, then replaces its stage and state as it goes up (5.4). */
  'place.construction_advanced': z.strictObject({ place: PlaceSchema }),
  /** Fold: replaces the place state. */
  'place.state_changed': z.strictObject({
    placeId: PlaceIdSchema,
    state: PlaceStateSchema,
    previous: PlaceStateSchema,
    reason: z.enum(['hours', 'crowd', 'mood', 'calendar', 'weather']),
  }),

  // ---- Daily life ---------------------------------------------------------------------------
  /**
   * One scheduled action (7.4). The citizen walks `path` for `walkMinutes` starting at
   * `startMinute`, then performs the verb at the spot for `durationMinutes`.
   * Fold: moves the citizen to the spot, applies `effects`, and updates their tallies.
   */
  'action.performed': z.strictObject({
    citizenId: CitizenIdSchema,
    verb: VerbSchema,
    placeId: PlaceIdSchema,
    spotId: SpotIdSchema,
    startMinute: MinuteSchema,
    /** Tiles walked divided by walking speed. 0 when the citizen is already at the spot. */
    walkMinutes: z.number().min(0),
    durationMinutes: z.number().int().min(10).max(60),
    /**
     * The walk as its corner tiles: the start, every turn, and the spot. Consecutive tiles share a
     * row or a column. Empty when the citizen is already at the spot.
     */
    path: z.array(TileSchema),
    partnerId: CitizenIdSchema.nullable(),
    /** `need`: from the citizen's own needs, routine, or ambition. `event`: caused by an event. */
    driver: z.enum(['need', 'event']),
    /** Customers served, for work and trade (5.6). */
    customers: CountSchema,
    effects: EffectsSchema,
    /** Groups the actions of one scene candidate. Null when the action is not part of one (7.8). */
    sceneKey: HashSchema.nullable(),
    /** The scene score, published as a director hint (7.8). */
    score: z.number(),
  }),
  /** Emitted only when the dominant emotion changes or an emotion moves by 10 or more (9.2). */
  'mood.changed': z.strictObject({
    citizenId: CitizenIdSchema,
    dominant: EmotionSchema.nullable(),
    emotions: EmotionsSchema,
  }),
  /** Emitted only when the label changes (9.2). Fold: replaces the label. */
  'relationship.changed': z.strictObject({
    fromId: CitizenIdSchema,
    toId: CitizenIdSchema,
    label: RelationshipLabelSchema,
    previous: RelationshipLabelSchema,
  }),
  /**
   * An appraisal that was not met with indifference (7.3).
   * Fold: adds the memory and applies the emotion changes in `effects`.
   */
  'memory.formed': z.strictObject({
    citizenId: CitizenIdSchema,
    memory: MemorySchema,
    hearing: z.enum(['witnessed', 'heard', 'lived']),
    effects: EffectsSchema,
  }),
  /** Fold: removes the listed memories and adds the summary in their place (5.2). */
  'memory.merged': z.strictObject({
    citizenId: CitizenIdSchema,
    removedIds: z.array(HashSchema).min(1),
    summary: MemorySchema,
  }),
  /**
   * News reaching citizens (7.5). `fromId` is null when they learned it first-hand as witnesses.
   * Fold: adds the signal to each listener's knowledge.
   */
  'gossip.spread': z.strictObject({
    signalId: HashSchema,
    fromId: CitizenIdSchema.nullable(),
    toIds: z.array(CitizenIdSchema),
    placeId: PlaceIdSchema,
  }),

  // ---- Story --------------------------------------------------------------------------------
  /** Fold: adds the rumor. A rumor never changes standing, abilities, wealth, or population (6.6). */
  'rumor.started': z.strictObject({ rumor: RumorSchema, placeId: PlaceIdSchema }),
  /** Fold: removes the rumor and applies `effects` (believers gain pride). */
  'rumor.resolved': z.strictObject({
    rumorId: HashSchema,
    citizenId: CitizenIdSchema,
    believerIds: z.array(CitizenIdSchema),
    effects: EffectsSchema,
  }),
  /** Fold: removes the rumor. */
  'rumor.faded': z.strictObject({ rumorId: HashSchema }),
  /** Fold: adds the storyline. */
  'storyline.opened': z.strictObject({ storyline: StorylineSchema }),
  /** Fold: replaces stage, tension, and due hour. Also used for tension steps without a new stage. */
  'storyline.advanced': z.strictObject({
    storylineId: HashSchema,
    stage: z.string().min(1).max(40),
    previousStage: z.string().min(1).max(40),
    tension: PercentSchema,
    dueHour: HourIdSchema.nullable(),
  }),
  /** Fold: removes the storyline. */
  'storyline.closed': z.strictObject({
    storylineId: HashSchema,
    outcome: z.string().min(1).max(60),
  }),
  /** Fold: records the election in progress and the day it was called. */
  'election.called': z.strictObject({
    electionId: HashSchema,
    candidateIds: z.array(CitizenIdSchema).min(1),
    decidesAt: HourIdSchema,
  }),
  /** Fold: sets the mayor and clears the election. */
  'election.decided': z.strictObject({
    electionId: HashSchema,
    winnerId: CitizenIdSchema,
    previousMayorId: CitizenIdSchema.nullable(),
    tally: z.array(z.strictObject({ citizenId: CitizenIdSchema, votes: z.number().min(0) })),
  }),

  // ---- World --------------------------------------------------------------------------------
  /**
   * The first event of every town day. Fold: sets the day number and the laws in force, resets the
   * day's tallies, forgets news older than the retention period.
   */
  'calendar.day_started': z.strictObject({
    date: DateIdSchema,
    day: z.number().int().min(1),
    weekday: WeekdaySchema,
    season: SeasonSchema,
    laws: LawsSchema,
  }),
  /** Fold: adds the calendar event. */
  'calendar.event_started': z.strictObject({
    eventId: HashSchema,
    kind: CalendarEventKindSchema,
    placeId: PlaceIdSchema.nullable(),
    subjectIds: z.array(EntityIdSchema),
    endsAt: HourIdSchema,
  }),
  /** Fold: removes the calendar event. */
  'calendar.event_ended': z.strictObject({ eventId: HashSchema, kind: CalendarEventKindSchema }),
  /** Fold: replaces the weather. */
  'weather.changed': z.strictObject({ weather: WeatherSchema, previous: WeatherSchema }),
  /** Fold: replaces the town mood (7.6). */
  'town.mood_changed': z.strictObject({
    mood: TownMoodSchema,
    previous: TownMoodSchema,
    /** The fractions of living citizens with each emotion at 60 or more, as the rule saw them. */
    fractions: z.strictObject({
      grief: z.number().min(0).max(1),
      anger: z.number().min(0).max(1),
      fear: z.number().min(0).max(1),
      joy: z.number().min(0).max(1),
      envy: z.number().min(0).max(1),
    }),
  }),
  /**
   * The long sleep (7.9): the village was not simulated between the two hours.
   * Fold: sends every citizen in town home; time itself passes through the envelope's hour.
   */
  'world.time_skipped': z.strictObject({
    /** The first hour that was skipped. */
    fromHour: HourIdSchema,
    /** The hour at which the village resumes. */
    toHour: HourIdSchema,
    hours: z.number().int().min(1),
  }),

  // ---- Telling ------------------------------------------------------------------------------
  /** Fold: counts the narrated pairs for today's scene scoring (7.8). */
  'scene.narrated': z.strictObject({
    sceneKey: HashSchema,
    placeId: PlaceIdSchema,
    atMinute: MinuteSchema,
    participantIds: z.array(CitizenIdSchema).min(1),
    lines: z.array(SceneLineSchema).min(1).max(4),
    source: TextSourceSchema,
    /** The model that wrote the lines. Null for template lines. */
    modelId: z.string().max(100).nullable(),
    score: z.number(),
    loudness: LoudnessSchema,
  }),
  /** One town day closed (5.9). Fold: no state change. */
  'episode.closed': z.strictObject({
    date: DateIdSchema,
    day: z.number().int().min(1),
    title: z.string().min(1).max(80),
    summary: z.string().min(1).max(900),
    /** Up to five `scene.narrated` event ids. */
    highlightSceneIds: z.array(HashSchema).max(5),
    cliffhanger: z.strictObject({
      storylineId: HashSchema.nullable(),
      text: z.string().min(1).max(240),
    }),
    source: TextSourceSchema,
    modelId: z.string().max(100).nullable(),
  }),

  // ---- Moderation ---------------------------------------------------------------------------
  /** Hides a published line without rewriting history (15.4). Fold: no state change. */
  'moderation.redacted': z.strictObject({
    targetEventId: HashSchema,
    /** The line within a scene to hide. Null hides the whole event's text. */
    lineIndex: z.number().int().min(0).nullable(),
    reason: z.string().min(1).max(300),
    replacement: z.string().min(1).max(BOUNDS.lineChars),
  }),
} as const;

export type EventType = keyof typeof EVENT_PAYLOADS;
export const EVENT_TYPES = Object.keys(EVENT_PAYLOADS) as EventType[];
export const EventTypeSchema = z.enum(EVENT_TYPES as [EventType, ...EventType[]]);

export type PayloadOf<T extends EventType> = z.infer<(typeof EVENT_PAYLOADS)[T]>;

/** Event types grouped as in Section 9.2. */
export const EVENT_GROUPS = {
  intake: ['signal.received', 'registry.admitted', 'registry.moved_to_outskirts', 'feature.unmapped', 'identity.unclassified'],
  citizens: [
    'citizen.arrived',
    'citizen.heir_born',
    'citizen.updated',
    'citizen.ability_gained',
    'citizen.ability_lost',
    'citizen.standing_changed',
    'citizen.fell_ill',
    'citizen.recovered',
    'citizen.died',
    'citizen.job_changed',
    'citizen.ambition_set',
  ],
  housesAndPlaces: ['house.founded', 'house.standing_changed', 'place.construction_advanced', 'place.state_changed'],
  dailyLife: ['action.performed', 'mood.changed', 'relationship.changed', 'memory.formed', 'memory.merged', 'gossip.spread'],
  story: [
    'rumor.started',
    'rumor.resolved',
    'rumor.faded',
    'storyline.opened',
    'storyline.advanced',
    'storyline.closed',
    'election.called',
    'election.decided',
  ],
  world: [
    'calendar.day_started',
    'calendar.event_started',
    'calendar.event_ended',
    'weather.changed',
    'town.mood_changed',
    'world.time_skipped',
  ],
  telling: ['scene.narrated', 'episode.closed'],
  moderation: ['moderation.redacted'],
} as const satisfies Record<string, readonly EventType[]>;

/** Envelope fields every event has, apart from the database sequence number (9.1). */
const envelopeShape = {
  /** Deterministic: hash of hour id, type, canonical payload, and index within the tick. */
  id: HashSchema,
  /** The tick that produced it. */
  hourId: HourIdSchema,
  /** Town time at minute precision, inside `hourId`. */
  at: TownTimeSchema,
  schemaVersion: z.number().int().min(1),
  /** Hash of the `rules/` directory used. */
  rulesVersion: HashSchema,
  /** Ids of earlier events that caused this one. */
  causes: z.array(HashSchema),
};

type EnvelopeFields = {
  id: string;
  hourId: string;
  at: string;
  schemaVersion: number;
  rulesVersion: string;
  causes: string[];
};

/** An event as an engine or manager produces it, before the database assigns `seq`. */
export type NewEventOf<T extends EventType> = EnvelopeFields & { type: T; payload: PayloadOf<T> };
export type NewEvent = { [T in EventType]: NewEventOf<T> }[EventType];

/** An event as stored: `seq` is assigned by the database and strictly increases. */
export type StoredEventOf<T extends EventType> = NewEventOf<T> & { seq: number };
export type StoredEvent = { [T in EventType]: StoredEventOf<T> }[EventType];

/** `causes` may be empty only for these types, and for need-driven actions (9.1). */
export function mayHaveNoCause(event: { type: EventType; payload: unknown }): boolean {
  // What comes in from outside has no cause in the log.
  if (event.type === 'signal.received' || event.type === 'identity.unclassified' || event.type === 'weather.changed') return true;
  if (event.type.startsWith('calendar.')) return true;
  if (event.type === 'action.performed') {
    return (event.payload as PayloadOf<'action.performed'>).driver === 'need';
  }
  return false;
}

function envelopeRules(event: EnvelopeFields & { type: EventType; payload: unknown }, ctx: z.RefinementCtx): void {
  if (!event.at.startsWith(event.hourId)) {
    ctx.addIssue({ code: 'custom', path: ['at'], message: `must fall inside hour ${event.hourId}` });
  }
  if (event.causes.length === 0 && !mayHaveNoCause(event)) {
    ctx.addIssue({ code: 'custom', path: ['causes'], message: `must not be empty for ${event.type}` });
  }
  if (event.causes.includes(event.id)) {
    ctx.addIssue({ code: 'custom', path: ['causes'], message: 'an event cannot cause itself' });
  }
}

const newEventVariants = EVENT_TYPES.map((type) =>
  z.strictObject({ ...envelopeShape, type: z.literal(type), payload: EVENT_PAYLOADS[type] }),
);
const storedEventVariants = EVENT_TYPES.map((type) =>
  z.strictObject({
    ...envelopeShape,
    seq: z.number().int().min(1),
    type: z.literal(type),
    payload: EVENT_PAYLOADS[type],
  }),
);

type Variants<T> = [T, T, ...T[]];

export const NewEventSchema = z
  .discriminatedUnion('type', newEventVariants as unknown as Variants<(typeof newEventVariants)[number]>)
  .superRefine(envelopeRules) as unknown as z.ZodType<NewEvent>;

export const StoredEventSchema = z
  .discriminatedUnion('type', storedEventVariants as unknown as Variants<(typeof storedEventVariants)[number]>)
  .superRefine(envelopeRules) as unknown as z.ZodType<StoredEvent>;

/** Narrows an event to one type. */
export function isEventOfType<T extends EventType>(
  event: { type: EventType },
  type: T,
): event is Extract<NewEvent, { type: T }> | Extract<StoredEvent, { type: T }> {
  return event.type === type;
}
