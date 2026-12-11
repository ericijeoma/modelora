/**
 * Fixed vocabularies. Each list is defined exactly once, here.
 *
 * These lists are part of the contract between the Town System and the Viewer. Adding a verb or a
 * faculty crosses rules, engine, and viewer and needs a recorded decision (MODELORA.md 5.7, 19).
 */
import { z } from 'zod';

/** The sixteen verbs (5.7). The viewer has one animation per verb. */
export const VERBS = [
  'walk',
  'arrive',
  'depart',
  'work',
  'build',
  'trade',
  'talk',
  'argue',
  'study',
  'perform',
  'rest',
  'celebrate',
  'mourn',
  'protest',
  'compete',
  'visit',
] as const;
export const VerbSchema = z.enum(VERBS);
export type Verb = z.infer<typeof VerbSchema>;

/** The nine faculties (5.5). Every real-world capability is expressed as one of them. */
export const FACULTIES = [
  'knowing',
  'learning',
  'seeing',
  'voice',
  'making',
  'acting',
  'thinking',
  'remembering',
  'collaborating',
] as const;
export const FacultySchema = z.enum(FACULTIES);
export type Faculty = z.infer<typeof FacultySchema>;

/** The eight emotions (5.2, 7.3). */
export const EMOTIONS = ['joy', 'pride', 'envy', 'fear', 'sadness', 'anger', 'shame', 'grief'] as const;
export const EmotionSchema = z.enum(EMOTIONS);
export type Emotion = z.infer<typeof EmotionSchema>;

/** A scene or template mood: one of the eight emotions, or none strong enough to show. */
export const TEMPLATE_MOODS = [...EMOTIONS, 'neutral'] as const;
export const TemplateMoodSchema = z.enum(TEMPLATE_MOODS);
export type TemplateMood = z.infer<typeof TemplateMoodSchema>;

/** The five needs (5.2). */
export const NEEDS = ['energy', 'income', 'company', 'respect', 'purpose'] as const;
export const NeedSchema = z.enum(NEEDS);
export type Need = z.infer<typeof NeedSchema>;

/** The five town moods (7.6), in the priority order of the table: the first match wins. */
export const TOWN_MOODS = ['mourning', 'unrest', 'festive', 'tense', 'calm'] as const;
export const TownMoodSchema = z.enum(TOWN_MOODS);
export type TownMood = z.infer<typeof TownMoodSchema>;

/** The ten jobs (5.6). */
export const JOBS = [
  'builder',
  'scholar',
  'teacher',
  'painter',
  'bard',
  'courier',
  'merchant',
  'scribe',
  'healer',
  'clerk',
] as const;
export const JobSchema = z.enum(JOBS);
export type Job = z.infer<typeof JobSchema>;

/** The eleven storyline types (5.9). */
export const STORYLINE_TYPES = [
  'newcomer',
  'rivalry',
  'feud',
  'illness',
  'ambition',
  'election',
  'rumor',
  'mentorship',
  'decline',
  'festival',
  'mourning',
] as const;
export const StorylineTypeSchema = z.enum(STORYLINE_TYPES);
export type StorylineType = z.infer<typeof StorylineTypeSchema>;

/** The six ambitions (5.8). */
export const AMBITIONS = [
  'become_mayor',
  'master_the_craft',
  'outdo_a_rival',
  'be_loved',
  'see_everything',
  'restore_the_house',
] as const;
export const AmbitionSchema = z.enum(AMBITIONS);
export type Ambition = z.infer<typeof AmbitionSchema>;

/** The five temperament traits (5.2), each 0 to 1 and fixed for life. */
export const TRAITS = ['openness', 'conscientiousness', 'extraversion', 'agreeableness', 'neuroticism'] as const;
export const TraitSchema = z.enum(TRAITS);
export type Trait = z.infer<typeof TraitSchema>;

/** Standing fields (5.2), each 0 to 100. */
export const STANDINGS = ['skill', 'wealth', 'fame'] as const;
export const StandingFieldSchema = z.enum(STANDINGS);
export type StandingField = z.infer<typeof StandingFieldSchema>;

/** Citizen life status (5.2). */
export const CITIZEN_STATUSES = ['alive', 'ill', 'dead'] as const;
export const CitizenStatusSchema = z.enum(CITIZEN_STATUSES);
export type CitizenStatus = z.infer<typeof CitizenStatusSchema>;

/** Where a living citizen is simulated (6.2): in town in detail, or on the outskirts in name only. */
export const RESIDENCES = ['town', 'outskirts'] as const;
export const ResidenceSchema = z.enum(RESIDENCES);
export type Residence = z.infer<typeof ResidenceSchema>;

/** Weather kinds (5.3). Snow occurs in winter only. */
export const WEATHERS = ['clear', 'cloudy', 'rain', 'fog', 'snow'] as const;
export const WeatherSchema = z.enum(WEATHERS);
export type Weather = z.infer<typeof WeatherSchema>;

/** Seasons (3.5), following real months. */
export const SEASONS = ['winter', 'spring', 'summer', 'autumn'] as const;
export const SeasonSchema = z.enum(SEASONS);
export type Season = z.infer<typeof SeasonSchema>;

/** Day phases (5.3). */
export const DAY_PHASES = ['dawn', 'day', 'dusk', 'evening', 'night'] as const;
export const DayPhaseSchema = z.enum(DAY_PHASES);
export type DayPhase = z.infer<typeof DayPhaseSchema>;

/** Days of the week, Monday first. Saturday is market day and Sunday is rest day (5.3). */
export const WEEKDAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'] as const;
export const WeekdaySchema = z.enum(WEEKDAYS);
export type Weekday = z.infer<typeof WeekdaySchema>;

/** Place types (5.4): the thirteen fixed places plus the buildings of a house quarter. */
export const PLACE_TYPES = [
  'gate',
  'main_street',
  'square',
  'market',
  'tavern',
  'library',
  'school',
  'studio',
  'workshop',
  'infirmary',
  'town_hall',
  'graveyard',
  'fields',
  'house_hall',
  'home',
] as const;
export const PlaceTypeSchema = z.enum(PLACE_TYPES);
export type PlaceType = z.infer<typeof PlaceTypeSchema>;

/** Building states the viewer has art for (10.2). */
export const PLACE_STATES = [
  'open',
  'closed',
  'crowded',
  'shuttered',
  'decorated',
  'construction1',
  'construction2',
  'construction3',
  'construction4',
] as const;
export const PlaceStateSchema = z.enum(PLACE_STATES);
export type PlaceState = z.infer<typeof PlaceStateSchema>;

/** What a named spot inside a place is for (5.4). An action always targets a spot. */
export const SPOT_KINDS = ['entrance', 'work', 'seat', 'stage', 'gather', 'bed', 'notice', 'grave'] as const;
export const SpotKindSchema = z.enum(SPOT_KINDS);
export type SpotKind = z.infer<typeof SpotKindSchema>;

/** Ground tile kinds (10.2). */
export const TILE_KINDS = ['grass', 'path', 'water', 'plaza', 'field', 'plot', 'building'] as const;
export const TileKindSchema = z.enum(TILE_KINDS);
export type TileKind = z.infer<typeof TileKindSchema>;

/** House emblem shapes (10.1). Colour is never the only cue. */
export const EMBLEMS = ['sun', 'wave', 'leaf', 'star', 'tower', 'flame', 'rose', 'anvil'] as const;
export const EmblemSchema = z.enum(EMBLEMS);
export type Emblem = z.infer<typeof EmblemSchema>;

/** Institution kinds (5.1). */
export const INSTITUTION_KINDS = ['guild', 'shop', 'school'] as const;
export const InstitutionKindSchema = z.enum(INSTITUTION_KINDS);
export type InstitutionKind = z.infer<typeof InstitutionKindSchema>;

/** Relationship labels (5.2). A `relationship.changed` event is emitted only when the label changes. */
export const RELATIONSHIP_LABELS = [
  'stranger',
  'acquaintance',
  'friend',
  'close_friend',
  'rival',
  'enemy',
  'kin',
  'mentor',
  'apprentice',
] as const;
export const RelationshipLabelSchema = z.enum(RELATIONSHIP_LABELS);
export type RelationshipLabel = z.infer<typeof RelationshipLabelSchema>;

/** Calendar event kinds (5.3, 7.2). */
export const CALENDAR_EVENT_KINDS = [
  'market_day',
  'rest_day',
  'founders_festival',
  'festival',
  'election',
  'birthday',
  'funeral',
  'vigil',
  'contest',
  'feast',
  'introductions',
] as const;
export const CalendarEventKindSchema = z.enum(CALENDAR_EVENT_KINDS);
export type CalendarEventKind = z.infer<typeof CalendarEventKindSchema>;

/** Village status shown by the viewer (9.4). */
export const VILLAGE_STATUSES = ['live', 'asleep', 'paused'] as const;
export const VillageStatusSchema = z.enum(VILLAGE_STATUSES);
export type VillageStatus = z.infer<typeof VillageStatusSchema>;

/** The three model tasks (3.3). Each has its own model chain in `config/models.json`. */
export const MODEL_TASKS = ['interpreting', 'narrating', 'episode'] as const;
export const ModelTaskSchema = z.enum(MODEL_TASKS);
export type ModelTask = z.infer<typeof ModelTaskSchema>;

/** Outside dependencies whose failures are recorded as degradations (12.2). */
export const DEPENDENCIES = ['feeds', 'model', 'database'] as const;
export const DependencySchema = z.enum(DEPENDENCIES);
export type Dependency = z.infer<typeof DependencySchema>;

/** Numeric bounds shared by the engine, the fold, and the tests (property P4). */
export const BOUNDS = {
  need: { min: 0, max: 100 },
  emotion: { min: 0, max: 100 },
  standing: { min: 0, max: 100 },
  affinity: { min: -100, max: 100 },
  trust: { min: 0, max: 100 },
  trait: { min: 0, max: 1 },
  tension: { min: 0, max: 100 },
  progress: { min: 0, max: 100 },
  loudness: { min: 0, max: 10 },
  valence: { min: -1, max: 1 },
  /** A citizen keeps at most this many memories (5.2). */
  memories: 40,
  /** Longest signal summary and narration line, in characters (6.4, 8.4). */
  summaryChars: 140,
  lineChars: 160,
} as const;
