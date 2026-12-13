/**
 * Schemas for the thirteen files in `rules/` (MODELORA.md R10: behaviour lives in data).
 *
 * Every object is strict, so a misspelt key fails validation with its name in the message.
 * Records keyed by a fixed vocabulary must list every member, so adding a verb or a signal kind
 * without its rules fails at start-up rather than in the middle of a tick.
 */
import { z } from 'zod';

import type { EventType } from './events.ts';
import { EntityIdSchema, HexColourSchema, HouseIdSchema } from './primitives.ts';
import { SIGNAL_KINDS } from './signal.ts';
import {
  AMBITIONS,
  CalendarEventKindSchema,
  DAY_PHASES,
  DayPhaseSchema,
  EmblemSchema,
  EMOTIONS,
  FACULTIES,
  FacultySchema,
  InstitutionKindSchema,
  JOBS,
  NEEDS,
  PlaceTypeSchema,
  RELATIONSHIP_LABELS,
  SEASONS,
  SpotKindSchema,
  STANDINGS,
  STORYLINE_TYPES,
  StorylineTypeSchema,
  TEMPLATE_MOODS,
  TOWN_MOODS,
  TRAITS,
  VERBS,
  VerbSchema,
  WEATHERS,
  WeekdaySchema,
} from './vocab.ts';

/** A strict object that must have exactly the given keys. */
const total = <K extends string, V extends z.ZodType>(keys: readonly K[], value: V) =>
  z.strictObject(Object.fromEntries(keys.map((key) => [key, value])) as Record<K, V>);

/** A strict object that may have any subset of the given keys. */
const partial = <K extends string, V extends z.ZodType>(keys: readonly K[], value: V) =>
  z.strictObject(Object.fromEntries(keys.map((key) => [key, value.optional()])) as Record<K, z.ZodOptional<V>>);

const hour = z.number().int().min(0).max(23);
const unit = z.number().min(0).max(1);
const regexSource = z.string().min(1).max(200).refine(
  (source) => {
    try {
      new RegExp(source);
      return true;
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      return false;
    }
  },
  { error: 'must be a valid regular expression' },
);

// ---------------------------------------------------------------------------------------------
// rulebook.json (7.2): what each kind of news does to the village.
// ---------------------------------------------------------------------------------------------

/** A change to a 0-to-100 value: `flat + perLoudness * loudness`, added to it or replacing it. */
const ChangeSchema = z.strictObject({
  mode: z.enum(['add', 'set']),
  flat: z.number(),
  perLoudness: z.number(),
});
export type RuleChange = z.infer<typeof ChangeSchema>;

const FollowUpSchema = z.strictObject({
  event: CalendarEventKindSchema,
  /** Town days after the signal is applied. 0 means the same day. */
  afterDays: z.number().int().min(0),
  /** UTC hour the event starts. Null starts it in the tick the signal is applied. */
  atHour: hour.nullable(),
  durationHours: z.number().int().min(1).max(48),
  place: PlaceTypeSchema,
});

const RulebookEntrySchema = z.strictObject({
  /** Lower numbers are applied first within a tick (7.1 step 2). */
  priority: z.number().int().min(0),
  /** Where the town event happens. `house_hall` and `home` mean the subject's own. */
  place: PlaceTypeSchema,
  spot: SpotKindSchema,
  /** Fixed valence for data signals. Null takes the valence the interpreter gave. */
  valence: z.number().min(-1).max(1).nullable(),
  /** Starting loudness for data signals (6.5). Null takes the computed loudness. */
  baseLoudness: z.number().min(0).max(10).nullable(),
  subject: total(STANDINGS, ChangeSchema),
  house: ChangeSchema,
  /** A festival is called when loudness reaches this. Null never calls one. */
  festivalAtLoudness: z.number().min(0).max(10).nullable(),
  followUps: z.array(FollowUpSchema),
  opensStoryline: StorylineTypeSchema.nullable(),
}).refine((entry) => entry.opensStoryline !== null || entry.followUps.every((followUp) => followUp.afterDays === 0 && followUp.atHour === null), {
  error: 'a follow-up on a later hour needs a storyline to carry its due hour: set opensStoryline',
});
export type RulebookEntry = z.infer<typeof RulebookEntrySchema>;

export const RulebookRulesSchema = z.strictObject({
  signals: total(SIGNAL_KINDS, RulebookEntrySchema),
  festival: z.strictObject({ durationHours: z.number().int().min(1).max(48) }),
  /** Pride a parent gains when an heir is born (7.2). */
  heirParentPride: z.number().min(0).max(100),
  /** Pride believers gain when a rumor is confirmed (6.6). */
  rumorBelieverPride: z.number().min(0).max(100),
  /** House-to-house affinity gained by an alliance, per point of loudness (7.2). */
  allianceAffinityPerLoudness: z.number().min(0),
});
export type RulebookRules = z.infer<typeof RulebookRulesSchema>;

// ---------------------------------------------------------------------------------------------
// features.json (5.5): real capabilities to faculties.
// ---------------------------------------------------------------------------------------------

const FeatureRowSchema = z
  .strictObject({
    id: EntityIdSchema,
    /** An exact catalog capability key, for example `in:image`. */
    capability: z.string().min(1).max(60).nullable(),
    /** Lowercase words that match a feature keyword read from a headline. */
    keywords: z.array(z.string().min(1).max(40)),
    faculty: FacultySchema,
    level: z.number().int().min(1).max(3),
    /** Where the citizen shows the new faculty. */
    place: PlaceTypeSchema,
    /** Key into `templates.json` `features` for the arrival text. */
    textKey: z.string().min(1).max(40),
  })
  .refine((row) => row.capability !== null || row.keywords.length > 0, {
    error: 'a feature row needs a capability or at least one keyword',
  });

export const FeaturesRulesSchema = z
  .strictObject({
    rows: z.array(FeatureRowSchema).min(1),
    /** Capability keys that are not faculties. A trailing `*` matches any ending. */
    ignore: z.array(z.string().min(1).max(60)),
  })
  .superRefine((rules, ctx) => {
    const ids = new Set<string>();
    rules.rows.forEach((row, index) => {
      if (ids.has(row.id)) ctx.addIssue({ code: 'custom', path: ['rows', index, 'id'], message: `duplicate row id "${row.id}"` });
      ids.add(row.id);
    });
    for (const faculty of FACULTIES) {
      if (!rules.rows.some((row) => row.faculty === faculty)) {
        ctx.addIssue({ code: 'custom', path: ['rows'], message: `no row grants the faculty "${faculty}"` });
      }
    }
  });
export type FeaturesRules = z.infer<typeof FeaturesRulesSchema>;

// ---------------------------------------------------------------------------------------------
// appraisal.json (7.3): how news becomes emotion.
// ---------------------------------------------------------------------------------------------

export const AppraisalRulesSchema = z.strictObject({
  /** `I = intensityScale * loudness * |valence| * hearing`. */
  intensityScale: z.number().min(0),
  hearing: z.strictObject({ witnessed: unit, heard: unit }),
  /** Added to affinity when observer and subject share a house. */
  sameHouseBonus: z.number(),
  /** Below this total change the observer is indifferent and no memory forms. */
  indifferenceBelow: z.number().min(0),
  selfGood: z.strictObject({ joy: z.number(), pride: z.number() }),
  selfBad: z.strictObject({ sadness: z.number(), shame: z.number() }),
  likedGood: z.strictObject({ joy: z.number() }),
  rivalGood: z.strictObject({
    envy: z.number(),
    envyBase: z.number(),
    envySameJob: z.number(),
    /** How far a same-job rival counts as disliked even when liked: `max(rivalry * k - a, 0)`. */
    rivalry: z.number(),
    neuroticismBase: z.number(),
    agreeablenessDamping: z.number(),
    fear: z.number(),
  }),
  likedBad: z.strictObject({ sadness: z.number(), agreeablenessBase: z.number() }),
  dislikedBad: z.strictObject({ joy: z.number() }),
  houseBad: z.strictObject({ fear: z.number() }),
  death: z.strictObject({ grief: z.number(), sadness: z.number() }),
  /** Half-life of each emotion in hours. */
  halfLifeHours: total(EMOTIONS, z.number().positive()),
  /** Anger comes from actions, not news. */
  anger: z.strictObject({
    arguedWith: z.number().min(0),
    insultedInGossip: z.number().min(0),
    lostContest: z.number().min(0),
    affinityLoss: z.number().min(0),
  }),
});
export type AppraisalRules = z.infer<typeof AppraisalRulesSchema>;

// ---------------------------------------------------------------------------------------------
// behavior.json (7.4 to 7.8, 5.8): how citizens choose what to do.
// ---------------------------------------------------------------------------------------------

const VerbRuleSchema = z.strictObject({
  /** Points of each need restored by ten minutes of this verb. */
  satisfies: partial(NEEDS, z.number()),
  /** Spot kinds the verb can be performed at. */
  spots: z.array(SpotKindSchema).min(1),
  /** Place types the verb can be performed in. Empty means any place with a suitable spot. */
  places: z.array(PlaceTypeSchema),
  minMinutes: z.number().int().min(10).max(60),
  maxMinutes: z.number().int().min(10).max(60),
  partner: z.enum(['none', 'optional', 'required']),
  /** Day phases in which the verb is available. */
  phases: z.array(DayPhaseSchema).min(1),
  /** Town moods in which the verb is available. Empty means all. */
  moods: z.array(z.enum(TOWN_MOODS)),
  /** A constant added to the verb's utility. */
  base: z.number(),
  /** False for verbs that only rules schedule, never a citizen's own choice (arrive, depart). */
  selectable: z.boolean(),
  /** Affinity and trust each side gains toward the partner. */
  affinity: z.number(),
  trust: z.number(),
});

/** What an ambition's progress is measured from (5.8). */
export const AMBITION_METRICS = [
  'fame',
  'skill',
  'hoursWorked',
  'contestsWon',
  'customerLead',
  'friends',
  'visitsMade',
  'placesVisited',
  'thingsStudied',
  'houseStanding',
  'isMayor',
] as const;
export type AmbitionMetric = (typeof AMBITION_METRICS)[number];

const AmbitionRuleSchema = z.strictObject({
  /** Fit score: `base + traits . temperament + standing . standing / 100`. The best fit is assigned. */
  base: z.number(),
  traits: partial(TRAITS, z.number()),
  standing: partial(STANDINGS, z.number()),
  /** Verbs that advance the ambition and earn the ambition bonus. */
  verbs: z.array(VerbSchema).min(1),
  /** Progress, 0 to 100: the sum of each listed measure times its weight. */
  progress: partial(AMBITION_METRICS, z.number()),
});

export const BehaviorRulesSchema = z.strictObject({
  needs: z.strictObject({
    decayPerHour: total(NEEDS, z.number().min(0)),
    weight: total(NEEDS, z.number().min(0)),
    /** Values a newcomer starts with. */
    start: total(NEEDS, z.number().min(0).max(100)),
  }),
  verbs: total(VERBS, VerbRuleSchema),
  /** `moodBias[emotion][verb] * emotion / 100` is added to a verb's utility (7.4). */
  moodBias: total(EMOTIONS, partial(VERBS, z.number())),
  choice: z.strictObject({
    topK: z.number().int().min(1).max(16),
    temperature: z.number().positive(),
    maxActionsPerHour: z.number().int().min(1).max(3),
    walkingCostPerTile: z.number().min(0),
    repetitionPenalty: z.number().min(0),
    ambitionBonus: z.number().min(0),
    jobScheduleBonus: z.number().min(0),
    calendarBonus: z.number().min(0),
    storylineBonus: z.number().min(0),
    festiveCelebrateBonus: z.number().min(0),
    /** Taken off an option in a place open to the sky, by the weather of the hour (D-066): people keep out of the rain. */
    weatherOutdoorCost: total(WEATHERS, z.number().min(0)),
  }),
  ambitions: total(AMBITIONS, AmbitionRuleSchema),
  /** Progress is announced when it has moved by at least this much. */
  ambitionProgressStep: z.number().min(1).max(100),
  relationships: z.strictObject({
    /** Affinity at or above which the label applies. */
    acquaintanceAt: z.number(),
    friendAt: z.number(),
    closeFriendAt: z.number(),
    /** Affinity at or below which the label applies. */
    rivalAt: z.number(),
    enemyAt: z.number(),
    /** Affinity and trust between members of one house when they first meet. */
    kinAffinity: z.number(),
    kinTrust: z.number().min(0).max(100),
    startTrust: z.number().min(0).max(100),
  }),
  gossip: z.strictObject({
    itemsPerTalk: z.number().int().min(0).max(5),
    /** When fewer than two citizens witness a piece of news, this many couriers carry it in. */
    couriers: z.number().int().min(0).max(10),
    /** A speaker with this much anger or envy passes on bad news about someone they dislike first (7.5). */
    spiteAt: z.number().min(0).max(100),
  }),
  memory: z.strictObject({
    /** How many of the weakest memories merge into one summary when the cap is reached. */
    mergeCount: z.number().int().min(2).max(10),
    /** Strength of the memory of a first meeting. */
    encounterStrength: z.number().min(0).max(100),
  }),
  /** A contest between two citizens (verb `compete`). */
  contest: z.strictObject({
    /** The seeded luck added to each side's skill, from 0 to this. */
    luck: z.number().min(0),
    /** Fame the winner gains. */
    winnerFame: z.number().min(0),
  }),
  stabilisers: z.strictObject({
    affinityDriftPerDay: z.number().min(0),
    fameDriftPerDay: z.number().min(0),
    /** Loudness heard over this many days sets the fame a citizen drifts toward. */
    fameWindowDays: z.number().int().min(1),
    famePerLoudness: z.number().min(0),
    feudReconcileDays: z.number().int().min(1),
    maxSameActionHours: z.number().int().min(1),
    tensionDecayPerDay: z.number().min(0),
    newsRetentionDays: z.number().int().min(1),
  }),
  moodReport: z.strictObject({
    /** An emotion that moved by this much is announced (9.2). */
    minChange: z.number().min(1),
    /** The dominant emotion counts only at or above this level. */
    dominantAt: z.number().min(0).max(100),
  }),
  /** Scene scoring weights and narration limits (7.8, 8.4). */
  scene: z.strictObject({
    loudness: z.number(),
    maxEmotion: z.number(),
    tension: z.number(),
    firstMeeting: z.number(),
    stageChange: z.number(),
    repeatPenalty: z.number(),
    scenesByDay: z.number().int().min(0).max(8),
    scenesByNight: z.number().int().min(0).max(8),
    /** A scene this loud is narrated regardless of the night limit. */
    alwaysAtLoudness: z.number().min(0).max(10),
  }),
  townMood: z.strictObject({
    /** An emotion counts toward the town mood at or above this level (7.6). */
    emotionAt: z.number().min(0).max(100),
    /** The fractions of living citizens at which each mood applies. The first match wins. */
    mourningGrief: unit,
    unrestAngerFear: unit,
    festiveJoy: unit,
    tenseEnvyFearAnger: unit,
    /** Places that close in unrest. */
    unrestCloses: z.array(PlaceTypeSchema),
    /** Share of normal working hours kept in mourning. */
    mourningWorkFactor: unit,
    /** Customer flow multiplier by town mood (5.6). */
    customerFactor: total(TOWN_MOODS, z.number().min(0)),
  }),
});
export type BehaviorRules = z.infer<typeof BehaviorRulesSchema>;

// ---------------------------------------------------------------------------------------------
// admission.json (6.2, 6.3, 6.6): who gets in, and protection against bad data.
// ---------------------------------------------------------------------------------------------

export const AdmissionRulesSchema = z.strictObject({
  foundingCast: z.strictObject({
    size: z.number().int().min(1),
    maxPerHouse: z.number().int().min(1),
    lookbackDays: z.number().int().min(1),
    /** Fame of the most and the least talked-about founder. The rest lie evenly between. */
    fameTop: z.number().min(0).max(100),
    fameBottom: z.number().min(0).max(100),
  }),
  /** Standing a citizen starts with: `base + perAbilityLevel * levels`, and wealth from the price level. */
  newcomer: z.strictObject({
    skillBase: z.number().min(0).max(100),
    skillPerAbilityLevel: z.number().min(0),
    wealthBase: z.number().min(0).max(100),
    wealthPerPriceLevel: z.number().min(0),
  }),
  /** Standing and wealth a new house starts with. */
  newHouse: z.strictObject({ standing: z.number().min(0).max(100), wealth: z.number().min(0).max(100) }),
  /** Loudness over the window at which a registered model becomes a citizen. */
  threshold: z.number().min(0),
  windowDays: z.number().int().min(1),
  populationCap: z.number().int().min(1),
  /** Consecutive observations needed before a change is believed (6.3). */
  persistence: z.strictObject({
    birth: z.number().int().min(1),
    change: z.number().int().min(1),
    removal: z.number().int().min(1),
  }),
  /** Above any of these, nothing from the diff is applied and a hold is written (6.3). */
  quarantine: z.strictObject({
    maxBirths: z.number().int().min(0),
    maxDeaths: z.number().int().min(0),
    maxCatalogChangeFraction: unit,
  }),
  rumorFadeDays: z.number().int().min(1),
});
export type AdmissionRules = z.infer<typeof AdmissionRulesSchema>;

// ---------------------------------------------------------------------------------------------
// identity.json (6.2): who is who.
// ---------------------------------------------------------------------------------------------

const IdentityPatternSchema = z.strictObject({
  /** A regular expression tested against the whole catalog id. */
  pattern: regexSource,
  reason: z.string().min(1).max(80),
});

export const IdentityRulesSchema = z.strictObject({
  /** Words removed from a slug before it is split (preview, latest, beta, exp, and others). */
  noise: z.array(z.string().min(1).max(30)).min(1),
  /** Words that name a tier within a family (mini, small, large, pro, flash, and others). */
  tiers: z.array(z.string().min(1).max(30)).min(1),
  /** Entries that are not a single chat-capable model. They are never admitted. */
  ignore: z.array(IdentityPatternSchema),
  /** Entries that become an institution instead of a citizen. */
  institutions: z.array(
    z.strictObject({
      pattern: regexSource,
      kind: InstitutionKindSchema,
      reason: z.string().min(1).max(80),
    }),
  ),
  /** The endpoint a model must offer to count as chat-capable. */
  chatEndpoint: z.string().min(1).max(100),
  /** Display names for makers. A maker not listed is shown with its slug in title case. */
  houseNames: z.record(HouseIdSchema, z.string().min(1).max(80)),
  /** Hand corrections for ids the rules cannot parse: catalog id to its parts. */
  overrides: z.record(
    z.string().min(1).max(200),
    z.strictObject({
      family: z.string().min(1).max(60),
      generation: z.string().regex(/^\d+(?:\.\d+)*$/),
    }),
  ),
  /** Context lengths that count as a capability: at least `minTokens` grants the key. */
  contextCapabilities: z.array(z.strictObject({ key: z.string().min(1).max(60), minTokens: z.number().int().min(1) })),
  /** Completion price in US dollars per million tokens mapped to price level 0 and 100, on a log scale. */
  priceLevel: z.strictObject({ floorPrice: z.number().positive(), ceilingPrice: z.number().positive() }),
});
export type IdentityRules = z.infer<typeof IdentityRulesSchema>;

// ---------------------------------------------------------------------------------------------
// calendar.json (5.3): time, recurring events, weather.
// ---------------------------------------------------------------------------------------------

export const CalendarRulesSchema = z.strictObject({
  /** First hour of each day phase. Each phase runs until the next begins. */
  phaseStartHour: total(DAY_PHASES, hour),
  marketDay: WeekdaySchema,
  restDay: WeekdaySchema,
  /** Share of normal work kept on the rest day. */
  restDayWorkFactor: unit,
  /** Citizens may stay at the tavern until this hour before going home. */
  tavernUntilHour: hour,
  election: z.strictObject({
    everyDays: z.number().int().min(1),
    /** The hour of election day at which it is called, and at which it is decided. */
    calledAtHour: hour,
    decidedAtHour: hour,
    maxCandidates: z.number().int().min(1),
    /** A vote is `fame * fameWeight + affinity toward the candidate * affinityWeight`. */
    fameWeight: z.number().min(0),
    affinityWeight: z.number().min(0),
  }),
  foundersFestival: z.strictObject({ startHour: hour, durationHours: z.number().int().min(1).max(24) }),
  birthday: z.strictObject({ startHour: hour, durationHours: z.number().int().min(1).max(24) }),
  marketHours: z.strictObject({ startHour: hour, endHour: hour }),
  funeral: z.strictObject({ hour: hour, durationHours: z.number().int().min(1).max(12) }),
  /** Months (1 to 12) of each season (3.5). */
  seasons: total(SEASONS, z.array(z.number().int().min(1).max(12)).length(3)),
  /** Relative chance of each weather by season. Snow must be 0 outside winter. */
  weather: total(SEASONS, total(WEATHERS, z.number().min(0))),
});
export type CalendarRules = z.infer<typeof CalendarRulesSchema>;

// ---------------------------------------------------------------------------------------------
// jobs.json (5.6): jobs and the economy.
// ---------------------------------------------------------------------------------------------

const JobRuleSchema = z.strictObject({
  workplace: PlaceTypeSchema,
  /** How many citizens can hold the job at once: the number of work spots. */
  positions: z.number().int().min(1),
  startHour: hour,
  endHour: hour,
  /** Score: `base + abilities . levels + standing . standing / 100`. Highest score wins (5.6). */
  base: z.number(),
  abilities: partial(FACULTIES, z.number()),
  standing: partial(STANDINGS, z.number()),
});

export const JobsRulesSchema = z.strictObject({
  jobs: total(JOBS, JobRuleSchema),
  economy: z.strictObject({
    /** Customers per hour for a worker with fame 100 at the lowest price, in a calm town. */
    customersAtFullFame: z.number().min(0),
    /** How strongly a higher price lowers customer flow: `1 / (1 + priceSensitivity * priceLevel / 100)`. */
    priceSensitivity: z.number().min(0),
    /** Share of a workplace's customers a same-job rival with more fame draws away. */
    rivalShare: unit,
    incomePerCustomer: z.number().min(0),
    respectPerCustomer: z.number().min(0),
    /** Townsfolk present per customer served, for crowd counts. */
    crowdPerCustomer: z.number().min(0),
  }),
});
export type JobsRules = z.infer<typeof JobsRulesSchema>;

// ---------------------------------------------------------------------------------------------
// temperament.json (5.2): temperament from the citizen id blended with a house bias.
// ---------------------------------------------------------------------------------------------

export const TemperamentRulesSchema = z.strictObject({
  /** 0 uses the id hash alone; 1 uses the house bias alone. */
  houseBlend: unit,
  houses: z.record(HouseIdSchema, total(TRAITS, unit)),
});
export type TemperamentRules = z.infer<typeof TemperamentRulesSchema>;

// ---------------------------------------------------------------------------------------------
// storylines.json (5.9): stages and the conditions that open, advance, and close each type.
// ---------------------------------------------------------------------------------------------

const StorylineStageSchema = z.strictObject({
  name: z.string().min(1).max(40),
  /** Hours the storyline stays in this stage before it may advance. */
  minHours: z.number().int().min(0),
  /** Tension at which it advances early. Null advances on time alone. */
  advanceAtTension: z.number().min(0).max(100).nullable(),
});

const StorylineRuleSchema = z
  .strictObject({
    stages: z.array(StorylineStageSchema).min(2),
    openTension: z.number().min(0).max(100),
    /** Tension gained for each related event. */
    gainPerEvent: z.number().min(0),
    /** The storyline closes when tension falls to this. Null closes only after the last stage. */
    closeAtTension: z.number().min(0).max(100).nullable(),
    /** Thresholds for the conditions that open this type. Their meaning is fixed per type. */
    opensWhen: z.record(z.string().min(1).max(40), z.number()),
  })
  .refine((rule) => new Set(rule.stages.map((stage) => stage.name)).size === rule.stages.length, {
    error: 'stage names must be unique within a storyline type',
  });

export const StorylinesRulesSchema = z.strictObject({
  types: total(STORYLINE_TYPES, StorylineRuleSchema),
  /** Tension is announced when it has moved by at least this much without a stage change. */
  tensionStep: z.number().min(1).max(100),
  /** The most storylines of one type open at once. */
  maxOpenPerType: z.number().int().min(1),
});
export type StorylinesRules = z.infer<typeof StorylinesRulesSchema>;

// ---------------------------------------------------------------------------------------------
// templates.json (8.4): the final fallback for narration, and all captions.
// ---------------------------------------------------------------------------------------------

/** Slots a template may use. */
export const TEMPLATE_SLOTS = ['actor', 'partner', 'place', 'subject', 'house', 'summary', 'day', 'count', 'name'] as const;

const templateText = (maxChars: number) =>
  z
    .string()
    .min(1)
    .max(maxChars)
    .refine((text) => !/[<>]/.test(text) && !/https?:/i.test(text), { error: 'must not contain markup or a URL' })
    .refine(
      (text) => [...text.matchAll(/\{([^{}]*)\}/g)].every((match) => (TEMPLATE_SLOTS as readonly string[]).includes(match[1] ?? '')),
      { error: `may only use the slots ${TEMPLATE_SLOTS.map((slot) => '{' + slot + '}').join(' ')}` },
    );

/** Event types that appear on the ticker. */
export const TICKER_EVENT_TYPES = [
  'citizen.arrived',
  'citizen.heir_born',
  'citizen.updated',
  'citizen.ability_gained',
  'citizen.ability_lost',
  'citizen.fell_ill',
  'citizen.recovered',
  'citizen.died',
  'citizen.job_changed',
  'house.founded',
  'house.standing_changed',
  'place.construction_advanced',
  'rumor.started',
  'rumor.resolved',
  'rumor.faded',
  'storyline.opened',
  'storyline.closed',
  'election.called',
  'election.decided',
  'calendar.event_started',
  'weather.changed',
  'town.mood_changed',
  'world.time_skipped',
  'registry.moved_to_outskirts',
] as const satisfies readonly EventType[];

export const TemplatesRulesSchema = z.strictObject({
  /** Spoken lines by verb and mood: at least three for each of the 144 combinations. */
  lines: total(VERBS, total(TEMPLATE_MOODS, z.array(templateText(160)).min(3))),
  /** Captions for actions that are not narrated. */
  captions: total(VERBS, z.array(templateText(160)).min(1)),
  /**
   * Small talk (D-067): one line a citizen says during an action that is not part of a told scene.
   * By verb; in rain, snow or fog, outdoors or under a roof; to a rival or a friend; and gossip
   * about good or bad news they have heard.
   */
  chatter: z.strictObject({
    verbs: total(VERBS, z.array(templateText(160)).min(3)),
    weather: z.strictObject({
      rain: z.strictObject({ outdoors: z.array(templateText(160)).min(3), indoors: z.array(templateText(160)).min(3) }),
      snow: z.strictObject({ outdoors: z.array(templateText(160)).min(3), indoors: z.array(templateText(160)).min(3) }),
      fog: z.strictObject({ outdoors: z.array(templateText(160)).min(3), indoors: z.array(templateText(160)).min(3) }),
    }),
    partners: z.strictObject({ rival: z.array(templateText(160)).min(3), friend: z.array(templateText(160)).min(3) }),
    gossip: z.strictObject({ good: z.array(templateText(160)).min(3), bad: z.array(templateText(160)).min(3) }),
  }),
  /** The cause of a scene in one neutral sentence, by signal kind (8.4). */
  causes: total(SIGNAL_KINDS, templateText(240)),
  /** Ticker text by event type. */
  ticker: total(TICKER_EVENT_TYPES, templateText(200)),
  /** Arrival text for a newly shown faculty, keyed by a feature row's `textKey`. */
  features: z.record(z.string().min(1).max(40), templateText(200)),
  /** What a memory says, by how it was formed. */
  memories: z.strictObject({
    witnessed: templateText(200),
    heard: templateText(200),
    lived: templateText(200),
    encounter: templateText(200),
    summary: templateText(200),
  }),
  /** The daily episode when no model is available (5.9). */
  episode: z.strictObject({
    titles: z.array(templateText(80)).min(3),
    quietSummary: templateText(400),
    summaryLead: templateText(200),
    cliffhangers: total(STORYLINE_TYPES, z.array(templateText(240)).min(1)),
    quietCliffhanger: z.array(templateText(240)).min(1),
  }),
  /** Biography sentences for the citizen profile (9.4). */
  biography: z.strictObject({
    arrived: templateText(200),
    heir: templateText(200),
    job: templateText(200),
    ambition: total(AMBITIONS, templateText(200)),
    relationship: total(RELATIONSHIP_LABELS, templateText(200)),
  }),
});
export type TemplatesRules = z.infer<typeof TemplatesRulesSchema>;

// ---------------------------------------------------------------------------------------------
// map.json (5.4): the declarative input of the map generator.
// ---------------------------------------------------------------------------------------------

const tileCoordinate = z.number().int().min(0).max(255);
const SideSchema = z.enum(['north', 'east', 'south', 'west']);

const MapSpotSchema = z.strictObject({
  id: EntityIdSchema,
  kind: SpotKindSchema,
});

const MapPlaceSchema = z.strictObject({
  id: EntityIdSchema,
  type: PlaceTypeSchema,
  /** Top-left tile and size of the footprint. */
  x: tileCoordinate,
  y: tileCoordinate,
  width: z.number().int().min(1).max(64),
  height: z.number().int().min(1).max(64),
  /** `ground` can be walked on (square, fields). `building` is solid, with spots along its front. */
  form: z.enum(['ground', 'building']),
  /** The side its entrance and spots face. */
  front: SideSchema,
  /** The ground tile kind drawn under a `ground` place. */
  ground: z.enum(['grass', 'path', 'plaza', 'field']),
  spots: z.array(MapSpotSchema).min(1),
});

const QuarterBuildingSchema = z.strictObject({
  type: z.enum(['house_hall', 'home']),
  /** Offset inside the plot, and size. */
  dx: tileCoordinate,
  dy: tileCoordinate,
  width: z.number().int().min(1).max(16),
  height: z.number().int().min(1).max(16),
  spots: z.array(MapSpotSchema).min(1),
});

export const MapRulesSchema = z
  .strictObject({
    width: z.number().int().min(16).max(128),
    height: z.number().int().min(16).max(128),
    /** Walking speed in tiles per town minute (5.4). */
    tilesPerMinute: z.number().positive(),
    /** The main street runs from the gate to the town hall. Listed as corner tiles of its centre line. */
    mainStreet: z.strictObject({
      width: z.number().int().min(1).max(4),
      points: z.array(z.tuple([tileCoordinate, tileCoordinate])).min(2),
    }),
    /** Side streets, as corner tiles of their centre lines. */
    lanes: z.array(z.array(z.tuple([tileCoordinate, tileCoordinate])).min(2)),
    /** Water rectangles: x, y, width, height. */
    water: z.array(z.tuple([tileCoordinate, tileCoordinate, tileCoordinate, tileCoordinate])),
    places: z.array(MapPlaceSchema).min(1),
    /** Reserved plots for house quarters and new buildings, in the order they are taken. */
    plots: z.strictObject({
      width: z.number().int().min(4).max(24),
      height: z.number().int().min(4).max(24),
      front: SideSchema,
      origins: z.array(z.tuple([tileCoordinate, tileCoordinate])).min(1),
    }),
    /** What is built on a plot for a house: one hall plus homes. */
    quarter: z.array(QuarterBuildingSchema).min(2),
    /** Colours and emblems handed to houses in order (10.1). */
    houseStyles: z.array(z.strictObject({ colour: HexColourSchema, emblem: EmblemSchema })).min(8),
    /** Days of construction: one stage per town day (5.4). */
    constructionStages: z.literal(4),
  })
  .superRefine((rules, ctx) => {
    const ids = new Set<string>();
    rules.places.forEach((place, index) => {
      if (ids.has(place.id)) ctx.addIssue({ code: 'custom', path: ['places', index, 'id'], message: `duplicate place id "${place.id}"` });
      ids.add(place.id);
      if (place.x + place.width > rules.width || place.y + place.height > rules.height) {
        ctx.addIssue({ code: 'custom', path: ['places', index], message: `place "${place.id}" lies outside the map` });
      }
    });
  });
export type MapRules = z.infer<typeof MapRulesSchema>;

// ---------------------------------------------------------------------------------------------
// safety.json (8.4): narration rules and the output filter's lists.
// ---------------------------------------------------------------------------------------------

export const SafetyRulesSchema = z.strictObject({
  /** Sent with every narration request. */
  narrationRules: z.array(z.string().min(1).max(300)).min(1),
  /** A line containing any of these, as whole words and ignoring case, is rejected. */
  blockedTerms: z.array(z.string().min(1).max(60)),
  /** Names of real people. A line containing any of them is rejected. */
  realPeople: z.array(z.string().min(1).max(80)),
});
export type SafetyRules = z.infer<typeof SafetyRulesSchema>;

// ---------------------------------------------------------------------------------------------

/** File name to schema, for `pnpm rules:validate` and the rules loader. */
export const RULES_SCHEMAS = {
  'rulebook.json': RulebookRulesSchema,
  'features.json': FeaturesRulesSchema,
  'appraisal.json': AppraisalRulesSchema,
  'behavior.json': BehaviorRulesSchema,
  'admission.json': AdmissionRulesSchema,
  'identity.json': IdentityRulesSchema,
  'calendar.json': CalendarRulesSchema,
  'jobs.json': JobsRulesSchema,
  'temperament.json': TemperamentRulesSchema,
  'storylines.json': StorylinesRulesSchema,
  'templates.json': TemplatesRulesSchema,
  'map.json': MapRulesSchema,
  'safety.json': SafetyRulesSchema,
} as const;
export type RulesFileName = keyof typeof RULES_SCHEMAS;
export const RULES_FILE_NAMES = Object.keys(RULES_SCHEMAS) as RulesFileName[];

/** All rules, validated, with the hash of the directory they came from. */
export type Rules = {
  /** Hash of the `rules/` directory. Stamped on every event as `rulesVersion` (9.1). */
  version: string;
  rulebook: RulebookRules;
  features: FeaturesRules;
  appraisal: AppraisalRules;
  behavior: BehaviorRules;
  admission: AdmissionRules;
  identity: IdentityRules;
  calendar: CalendarRules;
  jobs: JobsRules;
  temperament: TemperamentRules;
  storylines: StorylinesRules;
  templates: TemplatesRules;
  map: MapRules;
  safety: SafetyRules;
};
