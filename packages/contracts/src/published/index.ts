/**
 * The published contract (MODELORA.md Section 9.4): the only link between the Town System and the
 * Viewer. Versioned under `/api/v1`. The viewer imports nothing else from the Town System (R8).
 *
 * Published data never contains article text, raw headlines, secrets, or feed item ids.
 */
import { z } from 'zod';

import {
  CitizenIdSchema,
  CountSchema,
  DateIdSchema,
  EntityIdSchema,
  HashSchema,
  HexColourSchema,
  HourIdSchema,
  HouseIdSchema,
  MinuteSchema,
  PercentSchema,
  PlaceIdSchema,
  SpotIdSchema,
  TileSchema,
} from '../primitives.ts';
import {
  AmbitionSchema,
  BOUNDS,
  CitizenStatusSchema,
  DayPhaseSchema,
  EmblemSchema,
  EmotionSchema,
  FacultySchema,
  JobSchema,
  PlaceStateSchema,
  PlaceTypeSchema,
  RelationshipLabelSchema,
  ResidenceSchema,
  SeasonSchema,
  SpotKindSchema,
  StorylineTypeSchema,
  TownMoodSchema,
  VerbSchema,
  VillageStatusSchema,
  WeatherSchema,
  WeekdaySchema,
} from '../vocab.ts';

export * from '../vocab.ts';
export { isDateId, isHourId, type DateId, type HourId, type Tile } from '../primitives.ts';

export const PUBLISHED_SCHEMA_VERSION = 1;
export const API_PREFIX = '/api/v1';

const text = (max: number) => z.string().min(1).max(max);

// ---- Shared pieces --------------------------------------------------------------------------

export const PublishedSpotSchema = z.strictObject({
  id: SpotIdSchema,
  kind: SpotKindSchema,
  x: z.number().int().min(0),
  y: z.number().int().min(0),
});
export type PublishedSpot = z.infer<typeof PublishedSpotSchema>;

/** The geometry of one place: where it stands and its named spots. */
export const PublishedPlaceGeometrySchema = z.strictObject({
  id: PlaceIdSchema,
  type: PlaceTypeSchema,
  x: z.number().int().min(0),
  y: z.number().int().min(0),
  width: z.number().int().min(1),
  height: z.number().int().min(1),
  form: z.enum(['ground', 'building']),
  spots: z.array(PublishedSpotSchema),
});
export type PublishedPlaceGeometry = z.infer<typeof PublishedPlaceGeometrySchema>;

/**
 * The map (5.4). `rows` holds one string per tile row, one character per tile:
 * `g` grass, `p` path, `w` water, `z` plaza, `f` field, `o` plot, `b` building.
 */
export const PublishedMapSchema = z.strictObject({
  width: z.number().int().min(1),
  height: z.number().int().min(1),
  tilesPerMinute: z.number().positive(),
  rows: z.array(z.string().regex(/^[gpwzfob]+$/)),
  /** The fixed places. Buildings on plots arrive with each state snapshot. */
  places: z.array(PublishedPlaceGeometrySchema),
  /** The main street's centre line, for the director's fallback pan (10.7). */
  mainStreet: z.array(TileSchema).min(2),
});
export type PublishedMap = z.infer<typeof PublishedMapSchema>;

export const PublishedSceneLineSchema = z.strictObject({
  speakerId: CitizenIdSchema,
  text: text(BOUNDS.lineChars),
});

export const PublishedSceneSchema = z.strictObject({
  /** The `scene.narrated` event id. `pnpm job redact` takes this id. */
  id: HashSchema,
  hourId: HourIdSchema,
  atMinute: MinuteSchema,
  placeId: PlaceIdSchema,
  participantIds: z.array(CitizenIdSchema).min(1),
  lines: z.array(PublishedSceneLineSchema).min(1).max(4),
  score: z.number(),
  /** The real news the speakers were passing on, as its one-line summary (D-074). Scenes about no news, and those published before, have none. */
  about: text(BOUNDS.summaryChars).optional(),
});
export type PublishedScene = z.infer<typeof PublishedSceneSchema>;

export const PublishedStorylineSchema = z.strictObject({
  id: HashSchema,
  type: StorylineTypeSchema,
  stage: text(40),
  tension: PercentSchema,
  subjectIds: z.array(EntityIdSchema).min(1),
  openedHour: HourIdSchema,
  /** For a rumor about someone not in the village: which subject they are, and the name the news gave them (D-074). */
  stranger: z.strictObject({ id: EntityIdSchema, name: text(80) }).optional(),
  /** For a rumor: the real news behind it, as its one-line summary (D-074). */
  about: text(BOUNDS.summaryChars).optional(),
});
export type PublishedStoryline = z.infer<typeof PublishedStorylineSchema>;

export const PublishedEpisodeSchema = z.strictObject({
  date: DateIdSchema,
  day: z.number().int().min(1),
  title: text(80),
  summary: text(900),
  highlightSceneIds: z.array(HashSchema).max(5),
  cliffhanger: text(240),
});
export type PublishedEpisode = z.infer<typeof PublishedEpisodeSchema>;

// ---- GET /api/v1/manifest -------------------------------------------------------------------

export const ManifestSchema = z.strictObject({
  schemaVersion: z.literal(PUBLISHED_SCHEMA_VERSION),
  villageName: text(40),
  /** Null until the village is founded. */
  foundingHour: HourIdSchema.nullable(),
  status: VillageStatusSchema,
  latestHour: HourIdSchema.nullable(),
  /** Town day number of the latest published hour. 0 before founding. */
  currentDay: CountSchema,
  /** When this manifest was written, in UTC. */
  publishedAt: z.iso.datetime(),
  map: PublishedMapSchema.nullable(),
});
export type Manifest = z.infer<typeof ManifestSchema>;

// ---- GET /api/v1/days/{date} ----------------------------------------------------------------

export const PublishedDaySchema = z.strictObject({
  date: DateIdSchema,
  day: z.number().int().min(1),
  weekday: WeekdaySchema,
  season: SeasonSchema,
  /** True once the day's episode is closed. A closed day is cached for one day. */
  closed: z.boolean(),
  hours: z.array(z.strictObject({ hourId: HourIdSchema, rev: z.number().int().min(1) })),
  moodTimeline: z.array(z.strictObject({ hourId: HourIdSchema, mood: TownMoodSchema })),
  weatherTimeline: z.array(z.strictObject({ hourId: HourIdSchema, weather: WeatherSchema })),
  episode: PublishedEpisodeSchema.nullable(),
});
export type PublishedDay = z.infer<typeof PublishedDaySchema>;

// ---- GET /api/v1/hours/{hourId}?rev={n} -----------------------------------------------------

export const PublishedActionSchema = z.strictObject({
  /** The `action.performed` event id. */
  id: HashSchema,
  citizenId: CitizenIdSchema,
  verb: VerbSchema,
  placeId: PlaceIdSchema,
  spotId: SpotIdSchema,
  startMinute: MinuteSchema,
  walkMinutes: z.number().min(0),
  durationMinutes: z.number().int().min(10).max(60),
  path: z.array(TileSchema),
  partnerId: CitizenIdSchema.nullable(),
  /** True when the citizen must appear at the spot without walking there (10.6). */
  teleport: z.boolean(),
  caption: text(200),
  /** What the citizen says during the action, when it is not part of a told scene (D-067). Hours published before have none. */
  says: text(BOUNDS.lineChars).optional(),
});
export type PublishedAction = z.infer<typeof PublishedActionSchema>;

export const PublishedTickerItemSchema = z.strictObject({
  /** The id of the event the item describes. */
  id: HashSchema,
  atMinute: MinuteSchema,
  kind: text(40),
  text: text(200),
  placeId: PlaceIdSchema.nullable(),
  citizenIds: z.array(CitizenIdSchema),
  /** The real news the item follows from, as its one-line summary (D-074). Items that follow from no news have none. */
  about: text(BOUNDS.summaryChars).optional(),
});
export type PublishedTickerItem = z.infer<typeof PublishedTickerItemSchema>;

export const PublishedHintSchema = z.strictObject({
  fromMinute: MinuteSchema,
  toMinute: z.number().int().min(0).max(60),
  placeId: PlaceIdSchema,
  x: z.number().int().min(0),
  y: z.number().int().min(0),
  score: z.number(),
  citizenIds: z.array(CitizenIdSchema),
  sceneId: HashSchema.nullable(),
});
export type PublishedHint = z.infer<typeof PublishedHintSchema>;

export const PublishedAmbientSchema = z.strictObject({
  weather: WeatherSchema,
  mood: TownMoodSchema,
  phase: DayPhaseSchema,
  season: SeasonSchema,
  festival: z.boolean(),
  /** Townsfolk present at each place this hour (5.1). */
  crowds: z.array(z.strictObject({ placeId: PlaceIdSchema, count: CountSchema })),
});
export type PublishedAmbient = z.infer<typeof PublishedAmbientSchema>;

export const PublishedHourSchema = z.strictObject({
  hourId: HourIdSchema,
  /** Raised whenever the content changes, for example by a redaction, so caches are bypassed. */
  rev: z.number().int().min(1),
  day: z.number().int().min(1),
  actions: z.array(PublishedActionSchema),
  scenes: z.array(PublishedSceneSchema),
  ticker: z.array(PublishedTickerItemSchema),
  ambient: PublishedAmbientSchema,
  hints: z.array(PublishedHintSchema),
});
export type PublishedHour = z.infer<typeof PublishedHourSchema>;

// ---- GET /api/v1/states/{hourId} ------------------------------------------------------------

export const PublishedHouseSchema = z.strictObject({
  id: HouseIdSchema,
  name: text(80),
  emblem: EmblemSchema,
  colour: HexColourSchema,
  standing: PercentSchema,
  wealth: PercentSchema,
});
export type PublishedHouse = z.infer<typeof PublishedHouseSchema>;

/** A citizen as the village scene needs them. The full profile is a separate endpoint. */
export const PublishedCitizenSummarySchema = z.strictObject({
  id: CitizenIdSchema,
  name: text(80),
  houseId: HouseIdSchema,
  job: JobSchema.nullable(),
  status: CitizenStatusSchema,
  residence: ResidenceSchema,
  bornHour: HourIdSchema,
  /** Null for the dead and for citizens on the outskirts. */
  position: z.strictObject({ placeId: PlaceIdSchema, spotId: SpotIdSchema, x: z.number().int().min(0), y: z.number().int().min(0) }).nullable(),
  dominantEmotion: EmotionSchema.nullable(),
  emotionStrength: PercentSchema,
  /** 0 to 3: which of the four body variants the viewer draws (10.2). Stable for life. */
  bodyVariant: z.number().int().min(0).max(3),
});
export type PublishedCitizenSummary = z.infer<typeof PublishedCitizenSummarySchema>;

export const PublishedPlaceSchema = z.strictObject({
  id: PlaceIdSchema,
  type: PlaceTypeSchema,
  state: PlaceStateSchema,
  houseId: HouseIdSchema.nullable(),
  /** Present for buildings on plots, whose geometry is not part of the fixed map. */
  geometry: PublishedPlaceGeometrySchema.nullable(),
});
export type PublishedPlace = z.infer<typeof PublishedPlaceSchema>;

export const PublishedHeadstoneSchema = z.strictObject({
  citizenId: CitizenIdSchema,
  name: text(80),
  houseId: HouseIdSchema,
  bornHour: HourIdSchema,
  diedHour: HourIdSchema,
});

export const PublishedNoticeSchema = z.strictObject({
  kind: z.enum(['rumor', 'announcement']),
  text: text(200),
  sinceHour: HourIdSchema,
});

export const PublishedStateSchema = z.strictObject({
  hourId: HourIdSchema,
  day: z.number().int().min(1),
  weather: WeatherSchema,
  mood: TownMoodSchema,
  mayorId: CitizenIdSchema.nullable(),
  citizens: z.array(PublishedCitizenSummarySchema),
  houses: z.array(PublishedHouseSchema),
  places: z.array(PublishedPlaceSchema),
  storylines: z.array(PublishedStorylineSchema),
  headstones: z.array(PublishedHeadstoneSchema),
  /** What the notice board shows (10.9). */
  notices: z.array(PublishedNoticeSchema),
});
export type PublishedState = z.infer<typeof PublishedStateSchema>;

// ---- GET /api/v1/citizens/{id} --------------------------------------------------------------

export const PublishedCitizenProfileSchema = z.strictObject({
  id: CitizenIdSchema,
  name: text(80),
  houseId: HouseIdSchema,
  houseName: text(80),
  job: JobSchema.nullable(),
  status: CitizenStatusSchema,
  residence: ResidenceSchema,
  bornHour: HourIdSchema,
  diedHour: HourIdSchema.nullable(),
  /** Age in town days. */
  ageDays: CountSchema,
  faculties: z.array(z.strictObject({ faculty: FacultySchema, level: z.number().int().min(1).max(3) })),
  standing: z.strictObject({ skill: PercentSchema, wealth: PercentSchema, fame: PercentSchema }),
  dominantEmotion: EmotionSchema.nullable(),
  emotionStrength: PercentSchema,
  ambition: z.strictObject({ kind: AmbitionSchema, progress: PercentSchema }).nullable(),
  family: z.strictObject({
    parentId: CitizenIdSchema.nullable(),
    heirIds: z.array(CitizenIdSchema),
    siblingIds: z.array(CitizenIdSchema),
  }),
  /** The three strongest relationships, by absolute affinity. */
  relationships: z
    .array(z.strictObject({ citizenId: CitizenIdSchema, name: text(80), label: RelationshipLabelSchema, affinity: z.number().min(-100).max(100) }))
    .max(3),
  biography: text(900),
  /** The last 50 notable events, newest first. */
  events: z.array(z.strictObject({ id: HashSchema, hourId: HourIdSchema, kind: text(40), text: text(200) })).max(50),
});
export type PublishedCitizenProfile = z.infer<typeof PublishedCitizenProfileSchema>;

// ---- GET /api/v1/recap ----------------------------------------------------------------------

export const RecapSchema = z.strictObject({
  /** The last closed episode. Null before the first day closes. */
  episode: PublishedEpisodeSchema.nullable(),
  /** The five open storylines with the highest tension. */
  storylines: z.array(PublishedStorylineSchema).max(5),
  /** Up to eight highlight scenes. */
  highlights: z.array(PublishedSceneSchema).max(8),
});
export type Recap = z.infer<typeof RecapSchema>;

// ---- GET /api/v1/health ---------------------------------------------------------------------

/** Operations data for the status page (13.3). Public, so it carries no secrets. */
export const HealthSchema = z.strictObject({
  publishedAt: z.iso.datetime(),
  heartbeat: z.strictObject({
    lastSuccessfulTickAt: z.iso.datetime().nullable(),
    latestSimulatedHour: HourIdSchema.nullable(),
    /** Hours the latest simulated hour is ahead of the real clock. Negative means behind. */
    leadHours: z.number(),
  }),
  runs: z
    .array(
      z.strictObject({
        startedAt: z.iso.datetime(),
        exitCode: z.number().int().min(0).max(2),
        durationMs: CountSchema,
        hoursSimulated: CountSchema,
      }),
    )
    .max(24),
  feeds: z.array(
    z.strictObject({
      sourceId: EntityIdSchema,
      lastSuccessAt: z.iso.datetime().nullable(),
      itemsLast24h: CountSchema,
    }),
  ),
  models: z.array(
    z.strictObject({
      modelId: text(100),
      requestsToday: CountSchema,
      requestBudget: CountSchema,
      tokensToday: CountSchema,
      tokenBudget: CountSchema,
      retired: z.boolean(),
      fallbacksToday: CountSchema,
    }),
  ),
  intake: z.strictObject({
    signalsLast24h: z.array(z.strictObject({ kind: text(40), count: CountSchema })),
    acceptedLast24h: CountSchema,
    rejectedLast24h: CountSchema,
    unmappedKeywords: z.array(text(60)),
    unclassifiedIds: z.array(text(200)),
  }),
  holds: z.array(z.strictObject({ id: text(80), reason: text(300), openedAt: z.iso.datetime() })),
  village: z.strictObject({
    population: CountSchema,
    houses: CountSchema,
    mood: TownMoodSchema.nullable(),
    openStorylines: CountSchema,
    eventsLast24h: CountSchema,
    eventsLast3h: CountSchema,
  }),
  storage: z.strictObject({
    eventRows: CountSchema,
    rowsWrittenThisMonth: CountSchema,
    monthlyAllowance: CountSchema,
  }),
  degradations: z.array(
    z.strictObject({ dependency: text(40), reason: text(200), count: CountSchema, lastAt: z.iso.datetime() }),
  ),
  versions: z.strictObject({
    schemaVersion: z.number().int().min(1),
    rulesVersion: z.string().max(64).nullable(),
    gitCommit: z.string().max(64).nullable(),
  }),
});
export type Health = z.infer<typeof HealthSchema>;

// ---- The seven endpoints --------------------------------------------------------------------

/** One entry per endpoint of Section 9.4: its schema and its CDN cache lifetime in seconds. */
export const PUBLISHED_ENDPOINTS = {
  manifest: { path: '/manifest', schema: ManifestSchema, cacheSeconds: 60 },
  day: { path: '/days/{date}', schema: PublishedDaySchema, cacheSeconds: 60, closedCacheSeconds: 86_400 },
  hour: { path: '/hours/{hourId}', schema: PublishedHourSchema, cacheSeconds: 31_536_000, immutable: true },
  state: { path: '/states/{hourId}', schema: PublishedStateSchema, cacheSeconds: 31_536_000, immutable: true },
  citizen: { path: '/citizens/{id}', schema: PublishedCitizenProfileSchema, cacheSeconds: 300 },
  recap: { path: '/recap', schema: RecapSchema, cacheSeconds: 300 },
  health: { path: '/health', schema: HealthSchema, cacheSeconds: 60 },
} as const;
export type PublishedEndpointName = keyof typeof PUBLISHED_ENDPOINTS;

/** The body every endpoint returns for a 400 or a 404. */
export const ApiErrorSchema = z.strictObject({
  error: z.strictObject({ code: z.enum(['bad_request', 'not_found', 'unavailable', 'rate_limited']), message: text(200) }),
});
export type ApiError = z.infer<typeof ApiErrorSchema>;

// ---- The contact form (D-073) ---------------------------------------------------------------

/**
 * `POST ${API_PREFIX}/contact`: a visitor's message, emailed to the maintainer. Nothing is stored.
 * The only endpoint that is not a read of the published tables; it never touches the database.
 */
export const CONTACT_PATH = '/contact';
export const CONTACT_KINDS = ['problem', 'idea', 'other'] as const;
export type ContactKind = (typeof CONTACT_KINDS)[number];
export const CONTACT_LIMITS = { messageMin: 10, messageMax: 4000, name: 100, email: 200, website: 200 } as const;

export const ContactMessageSchema = z.strictObject({
  kind: z.enum(CONTACT_KINDS),
  message: z.string().trim().min(CONTACT_LIMITS.messageMin).max(CONTACT_LIMITS.messageMax),
  /** Optional: how to address the sender. */
  name: z.string().trim().max(CONTACT_LIMITS.name),
  /** Optional: where a reply may go. Empty when the sender gives none. */
  email: z.union([z.literal(''), z.email().max(CONTACT_LIMITS.email)]),
  /** A field people never see and leave empty; a robot that fills in every field fills this one too. */
  website: z.string().max(CONTACT_LIMITS.website),
});
export type ContactMessage = z.infer<typeof ContactMessageSchema>;

export const ContactReceiptSchema = z.strictObject({ sent: z.literal(true) });
export type ContactReceipt = z.infer<typeof ContactReceiptSchema>;
