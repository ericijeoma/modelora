/**
 * Registry contracts (MODELORA.md 6.2, 6.3): the list of known makers, model lines, generations,
 * and nicknames, the catalog sightings that feed it, and quarantine holds.
 */
import { z } from 'zod';

import { EntityIdSchema, HashSchema, HourIdSchema, HouseIdSchema } from './primitives.ts';
import { CatalogEntrySchema, ModelPortraitSchema, SignalSchema } from './signal.ts';
import { InstitutionKindSchema } from './vocab.ts';

/**
 * The outcome of classifying one catalog id against the registry (6.2).
 *
 * The six situations of the table in Section 6.2 map to: `same_citizen`, `heir`, `sibling`,
 * `new_house`, `ignored` or `institution`, and `unclassified`. Two more are needed in practice:
 * `new_line` (a new family in a known house) and `ancestor` (a lower generation of a known line,
 * which is registered but can never be an heir).
 */
export const IDENTITY_CATEGORIES = [
  'same_citizen',
  'heir',
  'sibling',
  'new_line',
  'new_house',
  'ancestor',
  'ignored',
  'institution',
  'unclassified',
] as const;
export const IdentityCategorySchema = z.enum(IDENTITY_CATEGORIES);
export type IdentityCategory = z.infer<typeof IdentityCategorySchema>;

/** The parts the identity rules read out of a catalog id. Null parts could not be read. */
export const IdentitySchema = z.strictObject({
  catalogId: z.string().min(1).max(200),
  category: IdentityCategorySchema,
  houseId: HouseIdSchema.nullable(),
  lineId: EntityIdSchema.nullable(),
  generation: z.string().regex(/^\d+(?:\.\d+)*$/).nullable(),
  /** The citizen id this catalog id belongs to: house, line, and generation. */
  citizenId: EntityIdSchema.nullable(),
  /** Why it was ignored, made an institution, or could not be classified. */
  reason: z.string().max(200).nullable(),
});
export type Identity = z.infer<typeof IdentitySchema>;

export const RegistryEntityKindSchema = z.enum(['house', 'model', 'institution']);

/** One registered maker, model, or institution. */
export const RegistryEntitySchema = z.strictObject({
  id: EntityIdSchema,
  kind: RegistryEntityKindSchema,
  name: z.string().min(1).max(80),
  houseId: HouseIdSchema.nullable(),
  lineId: EntityIdSchema.nullable(),
  generation: z.string().regex(/^\d+(?:\.\d+)*$/).nullable(),
  institutionKind: InstitutionKindSchema.nullable(),
  /** For a model: its portrait as last confirmed from the catalog. */
  portrait: ModelPortraitSchema.nullable(),
  /** `registered`: known by name. `citizen`: admitted to the village. `retired`: gone from the catalog. */
  status: z.enum(['registered', 'citizen', 'retired']),
  firstSeenHour: HourIdSchema,
  /** The announced last day, when a retirement has been announced for this model. */
  retirementDate: z.string().nullable(),
});
export type RegistryEntity = z.infer<typeof RegistryEntitySchema>;

/** A name the registry answers to: a catalog id, a variant, or a nickname. */
export const RegistryAliasSchema = z.strictObject({
  alias: z.string().min(1).max(200),
  entityId: EntityIdSchema,
  source: z.enum(['catalog', 'rules', 'name']),
});
export type RegistryAlias = z.infer<typeof RegistryAliasSchema>;

/**
 * The running record of one catalog id across hourly observations (6.3). Streaks are counted in
 * observations, by comparing the observation numbers stored here with the latest one.
 */
export const SightingSchema = z.strictObject({
  catalogId: z.string().min(1).max(200),
  present: z.boolean(),
  /** The observation at which it became present or absent, whichever it now is. */
  sinceSeq: z.number().int().min(1),
  /** The confirmed catalog entry. */
  entry: CatalogEntrySchema,
  /** A changed entry waiting out the persistence window, and the observation it first appeared in. */
  pendingEntry: CatalogEntrySchema.nullable(),
  pendingSinceSeq: z.number().int().min(1).nullable(),
  /** True once a birth has been confirmed and announced for this id. */
  announced: z.boolean(),
});
export type Sighting = z.infer<typeof SightingSchema>;

export const ObservationSchema = z.strictObject({
  seq: z.number().int().min(1),
  hourId: HourIdSchema,
  /** How many entries the catalog listed. */
  size: z.number().int().min(0),
});
export type Observation = z.infer<typeof ObservationSchema>;

/** A quarantined catalog diff awaiting release (6.3). Nothing in it has been applied. */
export const RegistryHoldSchema = z.strictObject({
  id: HashSchema,
  openedHour: HourIdSchema,
  reason: z.string().min(1).max(300),
  status: z.enum(['open', 'released', 'superseded']),
  resolvedHour: HourIdSchema.nullable(),
  /** The observation that was held back, complete enough to apply later. */
  observation: ObservationSchema,
  sightings: z.array(SightingSchema),
  signals: z.array(SignalSchema),
  counts: z.strictObject({
    births: z.number().int().min(0),
    deaths: z.number().int().min(0),
    sizeChangeFraction: z.number().min(0),
  }),
});
export type RegistryHold = z.infer<typeof RegistryHoldSchema>;

/** `scenarios/fixtures/identity-expected.json`: hand-labelled expectations for the identity rules. */
export const IdentityExpectationsSchema = z.strictObject({
  note: z.string().min(1),
  entries: z
    .array(
      z.strictObject({
        catalogId: z.string().min(1).max(200),
        category: IdentityCategorySchema,
        houseId: HouseIdSchema.nullable(),
        lineId: EntityIdSchema.nullable(),
        generation: z.string().regex(/^\d+(?:\.\d+)*$/).nullable(),
      }),
    )
    .length(40),
});
export type IdentityExpectations = z.infer<typeof IdentityExpectationsSchema>;

/** The six situations of the table in Section 6.2, each as the categories that realise it. */
export const SECTION_6_2_SITUATIONS = {
  sameCitizen: ['same_citizen'],
  heir: ['heir'],
  sibling: ['sibling'],
  newHouse: ['new_house'],
  notASingleModel: ['ignored', 'institution'],
  cannotParse: ['unclassified'],
} as const satisfies Record<string, readonly IdentityCategory[]>;
