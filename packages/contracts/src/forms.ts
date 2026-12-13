/**
 * The forms exchanged with the language model (MODELORA.md Section 8).
 *
 * The model never decides what happens. It fills in these forms, and every reply is validated
 * against them locally before anything is used (8.3). The limits here are the local limits; the
 * model access sends the provider a schema reduced to what its strict mode supports.
 */
import { z } from 'zod';

import { CitizenIdSchema, DateIdSchema, HashSchema, SubjectIdSchema, ValenceSchema } from './primitives.ts';
import { TextSignalKindSchema } from './signal.ts';
import { BOUNDS, EmotionSchema, JobSchema, RelationshipLabelSchema, VerbSchema, WeatherSchema } from './vocab.ts';

const noUrl = (value: string): boolean => !/https?:\/\/|www\./i.test(value);

// ---- Interpreting (8.2) ---------------------------------------------------------------------

/** One headline as sent: a short local key, the title, and the domain. */
export const HeadlineInputSchema = z.strictObject({
  key: z.string().regex(/^h\d{1,2}$/),
  title: z.string().max(500),
  domain: z.string().max(253),
});
export type HeadlineInput = z.infer<typeof HeadlineInputSchema>;

/** A subject the model may choose: its id and the names it goes by. */
export const SubjectInputSchema = z.strictObject({
  id: SubjectIdSchema,
  names: z.array(z.string().min(1).max(80)).min(1),
});
export type SubjectInput = z.infer<typeof SubjectInputSchema>;

/**
 * One record per headline. Section 8.2 lists key, subjectId, houseId, kind, valence,
 * featureKeyword, and summary. Two nullable fields are added because the rulebook needs them:
 * `effectiveDate` (the announced last day of a retirement, 7.2) and `unknownName` (the name of a
 * model nobody knows, for a stranger, 6.4). See DECISIONS.md D-008.
 */
export const HeadlineRecordSchema = z.strictObject({
  key: z.string().regex(/^h\d{1,2}$/),
  subjectId: SubjectIdSchema,
  houseId: SubjectIdSchema.nullable(),
  kind: TextSignalKindSchema,
  valence: ValenceSchema,
  featureKeyword: z.string().min(1).max(60).nullable(),
  effectiveDate: DateIdSchema.nullable(),
  unknownName: z.string().min(1).max(80).nullable(),
  summary: z.string().min(1).max(BOUNDS.summaryChars).refine(noUrl, { error: 'must not contain a URL' }),
});
export type HeadlineRecord = z.infer<typeof HeadlineRecordSchema>;

export const InterpretingReplySchema = z.strictObject({
  records: z.array(HeadlineRecordSchema),
});
export type InterpretingReply = z.infer<typeof InterpretingReplySchema>;

// ---- Narrating (8.4) ------------------------------------------------------------------------

/** One speaker in a scene, described only by rule-written fields. */
export const SceneSpeakerSchema = z.strictObject({
  id: CitizenIdSchema,
  name: z.string().min(1).max(80),
  house: z.string().min(1).max(80),
  job: JobSchema.nullable(),
  emotion: EmotionSchema.nullable(),
  emotionStrength: z.number().min(0).max(100),
  /** How this speaker regards the first other speaker. Null when alone. */
  relationship: RelationshipLabelSchema.nullable(),
  /** One relevant memory, as a rule-written sentence. */
  memory: z.string().max(200).nullable(),
});
export type SceneSpeaker = z.infer<typeof SceneSpeakerSchema>;

/** Everything the narrator is told about one scene. No raw feed title ever appears here (S4.31). */
export const SceneBriefSchema = z.strictObject({
  sceneKey: HashSchema,
  place: z.string().min(1).max(80),
  verb: VerbSchema,
  speakers: z.array(SceneSpeakerSchema).min(1).max(4),
  /** The cause in one neutral sentence, written by rules from the signal summary. */
  cause: z.string().min(1).max(300),
  /** The setting, so the lines can fit it (D-066): the hour of the day, the weather, and whether the place is open to the sky. */
  hour: z.number().int().min(0).max(23),
  weather: WeatherSchema,
  outdoors: z.boolean(),
});
export type SceneBrief = z.infer<typeof SceneBriefSchema>;

export const SceneLineFormSchema = z.strictObject({
  speakerId: CitizenIdSchema,
  text: z.string().min(1).max(BOUNDS.lineChars),
});

export const NarratingReplySchema = z.strictObject({
  scenes: z.array(
    z.strictObject({
      sceneKey: HashSchema,
      lines: z.array(SceneLineFormSchema).min(2).max(4),
    }),
  ),
});
export type NarratingReply = z.infer<typeof NarratingReplySchema>;

// ---- Episode (5.9, Appendix B) --------------------------------------------------------------

export const EpisodeReplySchema = z.strictObject({
  /** At most 8 words. */
  title: z.string().min(1).max(80),
  /** Exactly 5 sentences. */
  summary: z.string().min(1).max(900),
  /** One closing sentence that leaves the open storyline unresolved. */
  cliffhanger: z.string().min(1).max(240),
});
export type EpisodeReply = z.infer<typeof EpisodeReplySchema>;
