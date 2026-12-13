// The limits of the contract schemas: for every bounded field, the edge that is accepted and the
// first value beyond it that is not. A schema that silently widened or narrowed would change what
// the log, the registry or the model forms may hold.
import {
  SAMPLE_HOUR,
  sampleActionEvent,
  sampleCatalogEntry,
  sampleCitizen,
  sampleFeedItem,
  sampleHash,
  sampleHold,
  sampleMemory,
  sampleObservation,
  samplePlace,
  samplePortrait,
  sampleRegistryEntity,
  sampleSighting,
  sampleSignal,
  sampleState,
  sampleStoryline,
} from '@modelora/testkit';
import { compareText } from '@modelora/utilities';
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';

import {
  EVENT_PAYLOADS,
  EVENT_TYPES,
  EffectsSchema,
  NO_EFFECTS,
  NewEventSchema,
  StoredEventSchema,
  isEventOfType,
  mayHaveNoCause,
} from './events.ts';
import { EpisodeReplySchema, HeadlineInputSchema, HeadlineRecordSchema, InterpretingReplySchema, NarratingReplySchema, SceneBriefSchema, SceneLineFormSchema, SceneSpeakerSchema, SubjectInputSchema } from './forms.ts';
import {
  AffinitySchema,
  CountSchema,
  DateIdSchema,
  EntityIdSchema,
  HashSchema,
  HexColourSchema,
  HourIdSchema,
  ID_SEGMENT_PATTERN,
  LoudnessSchema,
  MinuteSchema,
  PercentSchema,
  SubjectIdSchema,
  TileSchema,
  TownTimeSchema,
  TraitValueSchema,
  UNKNOWN_SUBJECT,
  ValenceSchema,
  isDateId,
  isHourId,
} from './primitives.ts';
import { IdentitySchema, ObservationSchema, RegistryAliasSchema, RegistryEntityKindSchema, RegistryEntitySchema, RegistryHoldSchema, SightingSchema } from './registry.ts';
import { CatalogEntrySchema, FeedItemSchema, ModelPortraitSchema, SignalDataSchema, SignalEvidenceSchema, SignalSchema, isDataSignalKind, isTextSignalKind } from './signal.ts';
import {
  AbilityLevelSchema,
  ActionStreakSchema,
  CalendarEventSchema,
  CandidateSchema,
  CitizenSchema,
  ElectionSchema,
  HeadstoneSchema,
  HouseSchema,
  IllnessCauseSchema,
  IllnessSchema,
  MemoryKindSchema,
  MemorySchema,
  NewsItemSchema,
  PlaceSchema,
  RelationshipSchema,
  RumorSchema,
  StorylineSchema,
  StrangerSchema,
  VillageStateSchema,
} from './state.ts';

type Path = (string | number)[];

/** A deep copy of a value with the value at a path replaced, or removed when `value` is REMOVE. */
const REMOVE = Symbol('remove');
function withAt(base: unknown, path: Path, value: unknown): unknown {
  const copy = structuredClone(base) as Record<string | number, unknown>;
  let target = copy;
  for (const key of path.slice(0, -1)) target = target[key] as Record<string | number, unknown>;
  const last = path.at(-1);
  if (last === undefined) return value;
  if (value === REMOVE) Reflect.deleteProperty(target, last);
  else target[last] = value;
  return copy;
}

/**
 * Checks a strict object schema: the sample is valid, every key is required, an unknown key is
 * refused, and each listed value is accepted or refused at its path.
 */
function limits(schema: z.ZodType, sample: Record<string, unknown>, cases: { accept?: [Path, unknown][]; reject?: [Path, unknown][]; optional?: string[] }): void {
  expect(schema.safeParse(sample).error?.issues, 'the sample').toBeUndefined();
  expect(schema.safeParse({}).success, 'an empty object').toBe(false);
  expect(schema.safeParse({ ...sample, unexpectedKey: 1 }).success, 'an unknown key').toBe(false);
  for (const key of Object.keys(sample)) {
    if (cases.optional?.includes(key) === true) continue;
    expect(schema.safeParse(withAt(sample, [key], REMOVE)).success, `without ${key}`).toBe(false);
  }
  for (const [path, value] of cases.accept ?? []) expect(schema.safeParse(withAt(sample, path, value)).error?.issues, `accept ${path.join('.')} = ${JSON.stringify(value).slice(0, 40)}`).toBeUndefined();
  for (const [path, value] of cases.reject ?? []) expect(schema.safeParse(withAt(sample, path, value)).success, `reject ${path.join('.')} = ${JSON.stringify(value).slice(0, 40)}`).toBe(false);
}

const text = (length: number): string => 'x'.repeat(length);
const accepts = (schema: z.ZodType, values: unknown[]): void => {
  for (const value of values) expect(schema.safeParse(value).success, `accept ${JSON.stringify(value)}`).toBe(true);
};
const rejects = (schema: z.ZodType, values: unknown[]): void => {
  for (const value of values) expect(schema.safeParse(value).success, `reject ${JSON.stringify(value)}`).toBe(false);
};
const GENERATIONS_OK = ['0', '4', '4.8', '4.20', '3.1.2', '10'];
const GENERATIONS_BAD = ['', 'v4', '4.', '.4', '4..8', '4.8-beta', 'x4.8', '4.8x', ' 4', '4 '];

describe('primitive values', () => {
  it('hour ids are real UTC hours of the form YYYY-MM-DDTHH', () => {
    accepts(HourIdSchema, ['2026-12-22T14', '2026-01-01T00', '2026-12-31T23', '2028-02-29T12']);
    rejects(HourIdSchema, ['2026-12-22T24', '2026-12-22T1', '2026-12-22 14', '2026-13-01T00', '2026-02-30T00', '2027-02-29T12', '2026-00-10T00', '2026-12-00T00', 'x2026-12-22T14', '2026-12-22T14x', '2026-12-22T14:00', '26-12-22T14', '2026-1-22T14', '2026-12-2T14', '', 14]);
    expect(isHourId('2026-12-22T14')).toBe(true);
    expect(isHourId('nonsense')).toBe(false);
    expect(isHourId('2026-12-22')).toBe(false);
    expect(HourIdSchema.safeParse('nope').error?.issues[0]?.message).toBe('must be an hour id of the form YYYY-MM-DDTHH (UTC)');
  });

  it('date ids are real UTC dates of the form YYYY-MM-DD', () => {
    accepts(DateIdSchema, ['2026-12-22', '2028-02-29', '2026-01-31']);
    rejects(DateIdSchema, ['2026-12-32', '2026-13-01', '2027-02-29', '2026-04-31', '2026-12-22T14', 'x2026-12-22', '2026-12-22x', '2026-12-2', '26-12-22', '2026/12/22', '']);
    expect(isDateId('2026-12-22')).toBe(true);
    expect(isDateId('2026-12-22T14')).toBe(false);
    expect(isDateId('later')).toBe(false);
    expect(DateIdSchema.safeParse('nope').error?.issues[0]?.message).toBe('must be a date of the form YYYY-MM-DD (UTC)');
  });

  it('town time is a real minute of a real hour, in UTC', () => {
    accepts(TownTimeSchema, ['2026-12-22T14:05Z', '2026-12-22T00:00Z', '2026-12-22T23:59Z']);
    rejects(TownTimeSchema, ['2026-12-22T14:60Z', '2026-12-22T24:00Z', '2026-12-22T14:05', '2026-12-22T14:5Z', '2026-02-30T14:05Z', 'x2026-12-22T14:05Z', '2026-12-22T14:05Zx', '2026-12-22T14:05:00Z', '2026-12-22 14:05Z', '']);
    expect(TownTimeSchema.safeParse('nope').error?.issues[0]?.message).toBe('must be town time of the form YYYY-MM-DDTHH:MMZ');
    expect(TownTimeSchema.safeParse('2026-02-30T14:05Z').error?.issues[0]?.message).toBe('must be a real UTC date and time');
  });

  it('entity ids are lowercase segments of letters, digits and dashes, joined by dots, at most 120 long', () => {
    accepts(EntityIdSchema, ['anthropic', 'anthropic.claude-opus', 'anthropic.claude-opus.4-8', 'x-ai', 'a', '9', `a.${text(118)}`]);
    rejects(EntityIdSchema, ['', 'Anthropic', 'a..b', '.a', 'a.', 'a-', '-a', 'a--b', 'a b', 'a_b', 'a/b', 'a.b-', 'a.-b', `a.${text(119)}`, 'café']);
    expect(EntityIdSchema.safeParse('Bad Id').error?.issues[0]?.message).toBe('must be lowercase segments of letters, digits, and dashes joined by dots');
    expect(ID_SEGMENT_PATTERN.test('claude-opus')).toBe(true);
    for (const bad of ['claude.opus', 'claude-', '-claude', 'Claude', 'claude--opus', '']) expect(ID_SEGMENT_PATTERN.test(bad), bad).toBe(false);
  });

  it('the subject of a signal is an entity id or "unknown"', () => {
    expect(UNKNOWN_SUBJECT).toBe('unknown');
    accepts(SubjectIdSchema, ['unknown', 'anthropic', 'anthropic.claude-opus.4-8']);
    rejects(SubjectIdSchema, ['', 'Unknown Thing', null]);
  });

  it('hashes are 16 to 64 lowercase hex characters', () => {
    accepts(HashSchema, ['0123456789abcdef', 'f'.repeat(64), 'a'.repeat(32)]);
    rejects(HashSchema, ['0123456789abcde', 'f'.repeat(65), '0123456789ABCDEF', '0123456789abcdeg', 'x0123456789abcdef', '0123456789abcdefx', '']);
    expect(HashSchema.safeParse('nope').error?.issues[0]?.message).toBe('must be a lowercase hex hash');
  });

  it('colours are six hex digits after a hash sign', () => {
    accepts(HexColourSchema, ['#A1B2C3', '#a1b2c3', '#000000', '#FFFFFF']);
    rejects(HexColourSchema, ['A1B2C3', '#A1B2C', '#A1B2C3D', '#G1B2C3', 'x#A1B2C3', '#A1B2C3x', '']);
    expect(HexColourSchema.safeParse('red').error?.issues[0]?.message).toBe('must be a colour like #A1B2C3');
  });

  it('bounded numbers keep to their bounds', () => {
    accepts(PercentSchema, [0, 100, 50.5]);
    rejects(PercentSchema, [-0.01, 100.01, Number.NaN, '50']);
    accepts(AffinitySchema, [-100, 100, 0]);
    rejects(AffinitySchema, [-100.01, 100.01]);
    accepts(TraitValueSchema, [0, 1, 0.5]);
    rejects(TraitValueSchema, [-0.01, 1.01]);
    accepts(LoudnessSchema, [0, 10]);
    rejects(LoudnessSchema, [-0.01, 10.01]);
    accepts(ValenceSchema, [-1, 1, 0]);
    rejects(ValenceSchema, [-1.01, 1.01]);
    accepts(CountSchema, [0, 7]);
    rejects(CountSchema, [-1, 1.5]);
    accepts(MinuteSchema, [0, 59]);
    rejects(MinuteSchema, [-1, 60, 1.5]);
    accepts(TileSchema, [[0, 0], [63, 63]]);
    rejects(TileSchema, [[-1, 0], [0, -1], [0.5, 0], [0], [0, 0, 0], 'tile']);
    accepts(AbilityLevelSchema, [1, 2, 3]);
    rejects(AbilityLevelSchema, [0, 4, 1.5]);
  });
});

describe('the forms exchanged with the model', () => {
  const record = { key: 'h1', subjectId: 'oakhouse.ember.2', houseId: 'oakhouse', kind: 'praise', valence: 0.5, featureKeyword: 'vision', effectiveDate: '2027-01-15', unknownName: 'Moth', summary: 'People speak well of it.' };

  it('a headline goes out under a key h1 to h99, with a title and a domain', () => {
    limits(HeadlineInputSchema, { key: 'h1', title: 'A title', domain: 'example.org' }, {
      accept: [[['key'], 'h20'], [['key'], 'h99'], [['title'], text(500)], [['title'], ''], [['domain'], text(253)], [['domain'], '']],
      reject: [[['key'], 'h'], [['key'], 'h100'], [['key'], 'xh1'], [['key'], 'h1x'], [['key'], 'hx'], [['key'], '1'], [['title'], text(501)], [['domain'], text(254)]],
    });
  });

  it('a subject on offer has an id and at least one name of 1 to 80 characters', () => {
    limits(SubjectInputSchema, { id: 'oakhouse.ember.2', names: ['Ember 2'] }, {
      accept: [[['id'], 'unknown'], [['names'], [text(80), 'b']], [['names', 0], 'x']],
      reject: [[['id'], 'Not An Id'], [['names'], []], [['names', 0], ''], [['names', 0], text(81)]],
    });
  });

  it('a headline record is bounded field by field', () => {
    limits(HeadlineRecordSchema, record, {
      accept: [
        [['key'], 'h99'],
        [['subjectId'], 'unknown'],
        [['houseId'], null],
        [['houseId'], 'unknown'],
        [['valence'], -1],
        [['valence'], 1],
        [['featureKeyword'], null],
        [['featureKeyword'], text(60)],
        [['featureKeyword'], 'x'],
        [['effectiveDate'], null],
        [['unknownName'], null],
        [['unknownName'], text(80)],
        [['unknownName'], 'x'],
        [['summary'], text(140)],
        [['summary'], 'x'],
        [['summary'], 'Wwwanted: a new roof.'],
        [['kind'], 'other'],
      ],
      reject: [
        [['key'], 'xh1'],
        [['key'], 'h1x'],
        [['key'], 'hh'],
        [['key'], 'h100'],
        [['subjectId'], 'Not An Id'],
        [['houseId'], 'Not An Id'],
        [['kind'], 'birth'],
        [['valence'], 1.01],
        [['valence'], -1.01],
        [['featureKeyword'], ''],
        [['featureKeyword'], text(61)],
        [['effectiveDate'], '2027-02-30'],
        [['unknownName'], ''],
        [['unknownName'], text(81)],
        [['summary'], ''],
        [['summary'], text(141)],
        [['summary'], 'See http://x.example'],
        [['summary'], 'See https://x.example'],
        [['summary'], 'See HTTPS://X.EXAMPLE'],
        [['summary'], 'See www.x.example'],
      ],
    });
    expect(HeadlineRecordSchema.safeParse({ ...record, summary: 'see http://x' }).error?.issues[0]?.message).toBe('must not contain a URL');
    limits(InterpretingReplySchema, { records: [record] }, { accept: [[['records'], []]], reject: [[['records', 0, 'summary'], ''], [['records'], 'none']] });
  });

  it('a scene brief has one to four speakers, each bounded', () => {
    const speaker = { id: 'oakhouse.ember.2', name: 'Ember 2', house: 'Oakhouse', job: 'builder', emotion: 'joy', emotionStrength: 50, relationship: 'kin', memory: 'A memory.' };
    limits(SceneSpeakerSchema, speaker, {
      accept: [[['name'], text(80)], [['name'], 'x'], [['house'], text(80)], [['house'], 'x'], [['job'], null], [['emotion'], null], [['emotionStrength'], 0], [['emotionStrength'], 100], [['relationship'], null], [['memory'], null], [['memory'], text(200)], [['memory'], '']],
      reject: [[['name'], ''], [['name'], text(81)], [['house'], ''], [['house'], text(81)], [['job'], 'wizard'], [['emotion'], 'boredom'], [['emotionStrength'], -0.1], [['emotionStrength'], 100.1], [['relationship'], 'nemesis'], [['memory'], text(201)], [['id'], 'Bad Id']],
    });
    const brief = { sceneKey: sampleHash(0x81), place: 'the square', verb: 'talk', speakers: [speaker], cause: 'Something happened.', hour: 14, weather: 'rain', outdoors: true };
    limits(SceneBriefSchema, brief, {
      accept: [[['place'], text(80)], [['place'], 'x'], [['speakers'], [speaker, speaker, speaker, speaker]], [['cause'], text(300)], [['cause'], 'x'], [['hour'], 0], [['hour'], 23], [['weather'], 'snow'], [['outdoors'], false]],
      reject: [[['sceneKey'], 'short'], [['place'], ''], [['place'], text(81)], [['verb'], 'dance'], [['speakers'], []], [['speakers'], [speaker, speaker, speaker, speaker, speaker]], [['cause'], ''], [['cause'], text(301)], [['hour'], -1], [['hour'], 24], [['hour'], 1.5], [['weather'], 'hail'], [['outdoors'], 'yes']],
    });
  });

  it('a narrated scene has two to four lines of 1 to 160 characters', () => {
    const line = { speakerId: 'oakhouse.ember.2', text: 'Good morning.' };
    limits(SceneLineFormSchema, line, { accept: [[['text'], text(160)], [['text'], 'x']], reject: [[['text'], ''], [['text'], text(161)], [['speakerId'], 'Bad Id']] });
    const scene = { sceneKey: sampleHash(0x81), lines: [line, line] };
    limits(NarratingReplySchema, { scenes: [scene] }, {
      accept: [[['scenes'], []], [['scenes', 0, 'lines'], [line, line, line, line]]],
      reject: [[['scenes', 0, 'lines'], [line]], [['scenes', 0, 'lines'], [line, line, line, line, line]], [['scenes', 0, 'sceneKey'], 'short'], [['scenes', 0], {}], [['scenes', 0], { ...scene, extra: 1 }], [['scenes', 0], { sceneKey: scene.sceneKey }]],
    });
  });

  it('an episode has a title, a summary and a cliffhanger, each bounded', () => {
    limits(EpisodeReplySchema, { title: 'A day', summary: 'Things happened.', cliffhanger: 'What next?' }, {
      accept: [[['title'], text(80)], [['title'], 'x'], [['summary'], text(900)], [['summary'], 'x'], [['cliffhanger'], text(240)], [['cliffhanger'], 'x']],
      reject: [[['title'], ''], [['title'], text(81)], [['summary'], ''], [['summary'], text(901)], [['cliffhanger'], ''], [['cliffhanger'], text(241)]],
    });
  });
});

describe('the registry', () => {
  it('an identity names its parts, or says why it has none', () => {
    const identity = { catalogId: 'anthropic/claude-opus-4.8', category: 'heir', houseId: 'anthropic', lineId: 'anthropic.claude-opus', generation: '4.8', citizenId: 'anthropic.claude-opus.4-8', reason: null };
    limits(IdentitySchema, identity, {
      accept: [[['catalogId'], text(200)], [['catalogId'], 'x'], [['houseId'], null], [['lineId'], null], [['generation'], null], [['citizenId'], null], [['reason'], text(200)], [['reason'], ''], ...GENERATIONS_OK.map((generation): [Path, unknown] => [['generation'], generation])],
      reject: [[['catalogId'], ''], [['catalogId'], text(201)], [['category'], 'cousin'], [['reason'], text(201)], ...GENERATIONS_BAD.map((generation): [Path, unknown] => [['generation'], generation])],
    });
  });

  it('an entity is a house, a model or an institution, with a status', () => {
    accepts(RegistryEntityKindSchema, ['house', 'model', 'institution']);
    rejects(RegistryEntityKindSchema, ['', 'citizen', 'House']);
    limits(RegistryEntitySchema, sampleRegistryEntity(), {
      accept: [[['name'], text(80)], [['name'], 'x'], [['status'], 'registered'], [['status'], 'citizen'], [['status'], 'retired'], [['houseId'], null], [['portrait'], null], [['retirementDate'], '2027-01-15'], [['institutionKind'], 'guild'], ...GENERATIONS_OK.map((generation): [Path, unknown] => [['generation'], generation])],
      reject: [[['name'], ''], [['name'], text(81)], [['status'], ''], [['status'], 'gone'], [['kind'], 'citizen'], [['firstSeenHour'], '2026-12-22'], [['institutionKind'], 'bank'], ...GENERATIONS_BAD.map((generation): [Path, unknown] => [['generation'], generation])],
    });
  });

  it('an alias has a source and a name of 1 to 200 characters', () => {
    limits(RegistryAliasSchema, { alias: 'anthropic/claude-opus-4.8', entityId: 'anthropic.claude-opus.4-8', source: 'catalog' }, {
      accept: [[['alias'], text(200)], [['alias'], 'x'], [['source'], 'rules'], [['source'], 'name']],
      reject: [[['alias'], ''], [['alias'], text(201)], [['source'], ''], [['source'], 'guess'], [['entityId'], 'Bad Id']],
    });
  });

  it('a sighting and an observation count from 1', () => {
    limits(SightingSchema, sampleSighting(), {
      accept: [[['catalogId'], text(200)], [['catalogId'], 'x'], [['sinceSeq'], 1], [['pendingSinceSeq'], 1], [['pendingEntry'], sampleCatalogEntry()]],
      reject: [[['catalogId'], ''], [['catalogId'], text(201)], [['sinceSeq'], 0], [['sinceSeq'], 1.5], [['pendingSinceSeq'], 0], [['pendingSinceSeq'], 1.5], [['present'], 'yes'], [['announced'], 1]],
    });
    limits(ObservationSchema, sampleObservation(), { accept: [[['seq'], 1], [['size'], 0]], reject: [[['seq'], 0], [['seq'], 1.5], [['size'], -1], [['size'], 0.5], [['hourId'], 'now']] });
  });

  it('a hold carries its reason, its status and its counts', () => {
    limits(RegistryHoldSchema, sampleHold(), {
      accept: [[['reason'], text(300)], [['reason'], 'x'], [['status'], 'open'], [['status'], 'released'], [['status'], 'superseded'], [['resolvedHour'], SAMPLE_HOUR], [['counts'], { births: 0, deaths: 0, sizeChangeFraction: 0 }], [['counts', 'sizeChangeFraction'], 7.5]],
      reject: [[['reason'], ''], [['reason'], text(301)], [['status'], ''], [['status'], 'closed'], [['counts', 'births'], -1], [['counts', 'births'], 0.5], [['counts', 'deaths'], -1], [['counts', 'deaths'], 0.5], [['counts', 'sizeChangeFraction'], -0.1], [['counts'], {}], [['id'], 'short']],
    });
  });
});

describe('feed items and signals', () => {
  it('a catalog entry has an id, non-negative numbers and lists', () => {
    limits(CatalogEntrySchema, sampleCatalogEntry(), {
      accept: [[['id'], text(200)], [['id'], 'x'], [['name'], text(300)], [['name'], ''], [['createdAt'], 0], [['contextLength'], 0], [['promptPrice'], 0], [['completionPrice'], 0], [['promptPrice'], 0.25], [['expirationDate'], '2027-01-15']],
      reject: [[['id'], ''], [['id'], text(201)], [['name'], text(301)], [['createdAt'], -1], [['createdAt'], 1.5], [['contextLength'], -1], [['contextLength'], 1.5], [['promptPrice'], -0.01], [['completionPrice'], -0.01], [['expirationDate'], 'soon'], [['endpoints'], 'all']],
    });
  });

  it('a feed item keeps only its id, source, title, URL, domain, numbers and times', () => {
    limits(FeedItemSchema, sampleFeedItem(), {
      accept: [[['id'], text(200)], [['id'], 'x'], [['title'], text(500)], [['title'], ''], [['url'], null], [['url'], text(2000)], [['domain'], text(253)], [['domain'], ''], [['points'], 0], [['comments'], 0]],
      reject: [[['id'], ''], [['id'], text(201)], [['title'], text(501)], [['url'], text(2001)], [['domain'], text(254)], [['points'], -1], [['comments'], 1.5], [['createdAt'], 'yesterday'], [['fetchedAt'], '2026-12-22']],
    });
  });

  it('a portrait and the extra facts of a signal are bounded', () => {
    limits(ModelPortraitSchema, samplePortrait(), {
      accept: [[['houseName'], text(80)], [['displayName'], text(80)], [['parentId'], 'oakhouse.ember.1'], [['capabilities'], [text(60), 'x']], [['priceLevel'], 0], [['priceLevel'], 100], [['contextLength'], 0], [['createdAt'], 0], ...GENERATIONS_OK.map((generation): [Path, unknown] => [['generation'], generation])],
      reject: [[['houseName'], ''], [['houseName'], text(81)], [['displayName'], ''], [['displayName'], text(81)], [['capabilities'], ['']], [['capabilities'], [text(61)]], [['priceLevel'], 101], [['priceLevel'], -1], [['contextLength'], -1], [['createdAt'], -1], ...GENERATIONS_BAD.map((generation): [Path, unknown] => [['generation'], generation])],
    });
    accepts(SignalDataSchema, [{}, { featureKeyword: 'x' }, { featureKeyword: text(60) }, { strangerName: 'x' }, { strangerName: text(80) }, { effectiveDate: '2027-01-15', previousPriceLevel: 0, otherId: 'oakhouse' }, { portrait: samplePortrait() }]);
    rejects(SignalDataSchema, [{ featureKeyword: '' }, { featureKeyword: text(61) }, { strangerName: '' }, { strangerName: text(81) }, { effectiveDate: 'soon' }, { previousPriceLevel: 101 }, { otherId: 'Bad Id' }, { somethingElse: 1 }]);
    limits(SignalEvidenceSchema, { domains: ['example.org'], points: 5 }, { accept: [[['domains'], []], [['domains'], [text(253)]], [['points'], 0]], reject: [[['domains'], [text(254)]], [['points'], -1], [['points'], 0.5]] });
  });

  it('a signal is bounded, and its kind is either from data or from text', () => {
    limits(SignalSchema, sampleSignal(), {
      accept: [[['subjectId'], 'unknown'], [['houseId'], null], [['valence'], -1], [['loudness'], 10], [['previousLoudness'], 0], [['revision'], 0], [['summary'], text(140)], [['summary'], 'x'], [['feedItemIds'], []], [['feedItemIds'], [text(200)]]],
      reject: [[['kind'], 'gossip'], [['valence'], 1.1], [['loudness'], 10.1], [['previousLoudness'], -1], [['revision'], -1], [['revision'], 0.5], [['summary'], ''], [['summary'], text(141)], [['feedItemIds'], ['']], [['feedItemIds'], [text(201)]], [['id'], 'short'], [['observedHour'], 'now']],
    });
    expect(isDataSignalKind('birth')).toBe(true);
    expect(isDataSignalKind('praise')).toBe(false);
    expect(isTextSignalKind('praise')).toBe(true);
    expect(isTextSignalKind('death')).toBe(false);
  });
});

describe('the village state', () => {
  it('validates the sample state, and the sheet of a citizen field by field', () => {
    expect(VillageStateSchema.safeParse(sampleState()).error?.issues).toBeUndefined();
    limits(CitizenSchema, sampleCitizen(), {
      accept: [[['displayName'], text(80)], [['unmappedCapabilities'], [text(60), 'x']], [['capabilities'], [text(60)]], [['memories'], Array.from({ length: 40 }, () => sampleMemory())], [['job'], null], [['position'], null], [['ambition'], null], [['parentId'], 'oakhouse.ember.1'], ...GENERATIONS_OK.map((generation): [Path, unknown] => [['generation'], generation])],
      reject: [
        [['displayName'], ''],
        [['displayName'], text(81)],
        [['unmappedCapabilities'], ['']],
        [['unmappedCapabilities'], [text(61)]],
        [['capabilities'], ['']],
        [['capabilities'], [text(61)]],
        [['memories'], Array.from({ length: 41 }, () => sampleMemory())],
        [['status'], 'asleep'],
        [['residence'], 'abroad'],
        [['needs', 'energy'], 101],
        [['emotions', 'joy'], -1],
        [['temperament', 'openness'], 1.1],
        [['standing', 'fame'], 101],
        [['abilities'], { seeing: 4 }],
        [['abilities'], { flying: 1 }],
        [['priceLevel'], 101],
        [['position'], { placeId: 'square', spotId: 'stage', x: -1, y: 0 }],
        [['position'], { placeId: 'square', spotId: 'stage', x: 0.5, y: 0 }],
        [['position'], { placeId: 'square', spotId: 'stage', x: 0, y: -1 }],
        ...GENERATIONS_BAD.map((generation): [Path, unknown] => [['generation'], generation]),
      ],
    });
  });

  it('bounds relationships, memories, streaks and illness', () => {
    limits(RelationshipSchema, { affinity: 10, trust: 50, label: 'friend', met: true }, { accept: [[['affinity'], -100], [['affinity'], 100], [['trust'], 0], [['trust'], 100]], reject: [[['affinity'], 101], [['affinity'], -101], [['trust'], -1], [['trust'], 101], [['label'], 'nemesis'], [['met'], 'yes']] });
    accepts(MemoryKindSchema, ['event', 'encounter', 'news', 'summary']);
    rejects(MemoryKindSchema, ['', 'dream']);
    limits(MemorySchema, sampleMemory(), { accept: [[['what'], text(200)], [['what'], 'x'], [['aboutId'], 'oakhouse'], [['strength'], 0], [['strength'], 100], [['signalId'], sampleHash(0x70)]], reject: [[['what'], ''], [['what'], text(201)], [['kind'], 'dream'], [['strength'], 101], [['strength'], -1], [['id'], 'short'], [['hourId'], 'now']] });
    limits(ActionStreakSchema, { verb: 'work', placeId: 'workshop-row', spotId: 'work-1', hours: 1, lastHour: SAMPLE_HOUR }, { accept: [[['hours'], 30]], reject: [[['hours'], 0], [['hours'], 1.5], [['verb'], 'dance'], [['lastHour'], 'now'], [['placeId'], 'Bad Id']] });
    accepts(IllnessCauseSchema, ['retirement', 'outage']);
    rejects(IllnessCauseSchema, ['', 'cold']);
    limits(IllnessSchema, { cause: 'outage', sinceHour: SAMPLE_HOUR, untilHour: SAMPLE_HOUR, retirementDate: '2027-01-15' }, { accept: [[['untilHour'], null], [['retirementDate'], null], [['cause'], 'retirement']], reject: [[['cause'], 'cold'], [['sinceHour'], 'now'], [['untilHour'], 'later'], [['retirementDate'], 'soon']] });
  });

  it('bounds houses, places, news, candidates and strangers', () => {
    limits(HouseSchema, sampleState().houses.oakhouse as Record<string, unknown>, { accept: [[['name'], text(80)], [['plotIndex'], null], [['plotIndex'], 0], [['hallId'], null], [['relations'], { riverhall: -100 }]], reject: [[['name'], ''], [['name'], text(81)], [['plotIndex'], -1], [['plotIndex'], 0.5], [['standing'], 101], [['wealth'], -1], [['colour'], 'green'], [['emblem'], 'skull'], [['relations'], { riverhall: 101 }]] });
    limits(PlaceSchema, samplePlace(), { accept: [[['constructionStage'], 0], [['constructionStage'], 4], [['plotIndex'], 0], [['houseId'], 'oakhouse']], reject: [[['constructionStage'], -1], [['constructionStage'], 5], [['constructionStage'], 1.5], [['plotIndex'], -1], [['plotIndex'], 0.5], [['state'], 'haunted'], [['type'], 'castle']] });
    const news = Object.values(sampleState().news)[0] as Record<string, unknown>;
    limits(NewsItemSchema, news, { accept: [[['summary'], text(140)], [['summary'], 'x'], [['subjectId'], 'unknown'], [['houseId'], null]], reject: [[['summary'], ''], [['summary'], text(141)], [['loudness'], 11], [['valence'], 2], [['kind'], 'gossip'], [['applyAt'], 'now']] });
    limits(CandidateSchema, { portrait: samplePortrait(), portraitHour: SAMPLE_HOUR, attention: [{ hourId: SAMPLE_HOUR, loudness: 2 }] }, { accept: [[['attention'], []]], reject: [[['portraitHour'], 'now'], [['attention', 0, 'loudness'], 11], [['attention', 0, 'hourId'], 'now'], [['attention', 0], {}], [['attention', 0], { hourId: SAMPLE_HOUR, loudness: 1, extra: 1 }]] });
    limits(StrangerSchema, { id: 'stranger.wren', name: 'Wren', houseId: null }, { accept: [[['name'], text(80)], [['name'], 'x'], [['houseId'], 'oakhouse']], reject: [[['name'], ''], [['name'], text(81)], [['id'], 'Bad Id']] });
    const rumor = Object.values(sampleState().rumors)[0] as Record<string, unknown>;
    limits(RumorSchema, rumor, { accept: [[['stranger'], null], [['summary'], text(140)], [['summary'], 'x']], reject: [[['summary'], ''], [['summary'], text(141)], [['fadesAt'], 'later'], [['id'], 'short']] });
  });

  it('bounds storylines, calendar events, elections and headstones', () => {
    limits(StorylineSchema, sampleStoryline(), { accept: [[['stage'], text(40)], [['stage'], 'x'], [['tension'], 0], [['tension'], 100], [['subjectIds'], ['a', 'b']], [['dueHour'], SAMPLE_HOUR], [['anchorId'], text(120)], [['anchorId'], '']], reject: [[['stage'], ''], [['stage'], text(41)], [['tension'], 101], [['subjectIds'], []], [['anchorId'], text(121)], [['type'], 'romance'], [['dueHour'], 'later']] });
    const calendar = Object.values(sampleState().calendarEvents)[0] as Record<string, unknown>;
    limits(CalendarEventSchema, calendar, { accept: [[['placeId'], null], [['subjectIds'], ['oakhouse']]], reject: [[['kind'], 'carnival'], [['endsAt'], 'later'], [['subjectIds'], ['Bad Id']], [['id'], 'short']] });
    limits(ElectionSchema, { id: sampleHash(0x31), candidateIds: ['oakhouse.ember.2'], calledHour: SAMPLE_HOUR, decidesAt: SAMPLE_HOUR }, { accept: [[['candidateIds'], ['a', 'b', 'c']]], reject: [[['candidateIds'], []], [['candidateIds'], ['Bad Id']], [['calledHour'], 'now'], [['decidesAt'], 'later'], [['id'], 'short']] });
    limits(HeadstoneSchema, { citizenId: 'oakhouse.ember.2', name: 'Ember 2', houseId: 'oakhouse', bornHour: SAMPLE_HOUR, diedHour: SAMPLE_HOUR }, { accept: [[['name'], text(80)], [['name'], 'x']], reject: [[['name'], ''], [['name'], text(81)], [['bornHour'], 'then'], [['diedHour'], 'now'], [['citizenId'], 'Bad Id']] });
  });
});

describe('events', () => {
  const action = sampleActionEvent();

  it('carry their effects as lists of deltas', () => {
    expect(NO_EFFECTS).toEqual({ needs: [], emotions: [], relations: [] });
    limits(EffectsSchema, { needs: [{ citizenId: 'a', need: 'energy', delta: 1 }], emotions: [{ citizenId: 'a', emotion: 'joy', delta: -2 }], relations: [{ fromId: 'a', toId: 'b', affinity: 1, trust: -1 }] }, {
      accept: [[['needs'], []], [['emotions'], []], [['relations'], []]],
      reject: [[['needs', 0, 'need'], 'thirst'], [['needs', 0], {}], [['needs', 0], { citizenId: 'a', need: 'energy', delta: 1, extra: 1 }], [['emotions', 0, 'emotion'], 'boredom'], [['emotions', 0], {}], [['emotions', 0], { citizenId: 'a', emotion: 'joy', delta: 1, extra: 1 }], [['relations', 0], {}], [['relations', 0], { fromId: 'a', toId: 'b', affinity: 1 }], [['relations', 0], { fromId: 'a', toId: 'b', affinity: 1, trust: 1, extra: 1 }], [['relations', 0, 'fromId'], 'Bad Id']],
    });
  });

  it('have one payload schema for each of the 43 types', () => {
    expect(EVENT_TYPES).toHaveLength(43);
    expect(Object.keys(EVENT_PAYLOADS)).toEqual(EVENT_TYPES);
    for (const type of EVENT_TYPES) expect(EVENT_PAYLOADS[type].safeParse({ notAField: true }).success, type).toBe(false);
  });

  it('validate the envelope: version, sequence number, and the hour the time falls in', () => {
    expect(NewEventSchema.safeParse(action).error?.issues).toBeUndefined();
    expect(NewEventSchema.safeParse({ ...action, schemaVersion: 0 }).success).toBe(false);
    expect(NewEventSchema.safeParse({ ...action, schemaVersion: 1.5 }).success).toBe(false);
    expect(NewEventSchema.safeParse({ ...action, schemaVersion: 2 }).success).toBe(true);
    expect(NewEventSchema.safeParse({ ...action, seq: 1 }).success).toBe(false);
    expect(StoredEventSchema.safeParse({ ...action, seq: 1 }).error?.issues).toBeUndefined();
    expect(StoredEventSchema.safeParse({ ...action, seq: 0 }).success).toBe(false);
    expect(StoredEventSchema.safeParse({ ...action, seq: 1.5 }).success).toBe(false);
    expect(StoredEventSchema.safeParse(action).success).toBe(false);
    const wrongHour = NewEventSchema.safeParse({ ...action, at: '2026-12-22T15:05Z' });
    expect(wrongHour.error?.issues).toMatchObject([{ path: ['at'], message: `must fall inside hour ${SAMPLE_HOUR}` }]);
    expect(NewEventSchema.safeParse({ ...action, type: 'nothing.happened' }).success).toBe(false);
  });

  it('require a cause, except for the types that may have none', () => {
    const caused = { ...action, payload: { ...action.payload, driver: 'event' as const } };
    expect(NewEventSchema.safeParse(caused).error?.issues).toMatchObject([{ path: ['causes'], message: 'must not be empty for action.performed' }]);
    expect(NewEventSchema.safeParse({ ...caused, causes: [sampleHash(0x01)] }).success).toBe(true);
    expect(NewEventSchema.safeParse({ ...action, causes: [action.id] }).error?.issues).toMatchObject([{ path: ['causes'], message: 'an event cannot cause itself' }]);
    expect(StoredEventSchema.safeParse({ ...caused, seq: 3 }).success).toBe(false);
    // 9.1: only signal.received, calendar.*, weather.changed and need-driven actions; and a catalog id
    // that could not be read, which comes from outside like a signal (D-050).
    const free = EVENT_TYPES.filter((type) => mayHaveNoCause({ type, payload: { driver: 'need' } }));
    expect(free.toSorted(compareText)).toEqual(['action.performed', 'calendar.day_started', 'calendar.event_ended', 'calendar.event_started', 'identity.unclassified', 'signal.received', 'weather.changed']);
    expect(mayHaveNoCause({ type: 'action.performed', payload: { driver: 'event' } })).toBe(false);
    expect(mayHaveNoCause({ type: 'citizen.died', payload: {} })).toBe(false);
  });

  it('can be narrowed by type', () => {
    expect(isEventOfType(action, 'action.performed')).toBe(true);
    expect(isEventOfType(action, 'citizen.died')).toBe(false);
  });

  it('bound the lines of a narrated scene and the text of a redaction', () => {
    const scene = { sceneKey: sampleHash(0x81), placeId: 'square', atMinute: 5, participantIds: ['oakhouse.ember.2'], lines: [{ speakerId: 'oakhouse.ember.2', text: 'Good morning.' }], source: 'template', modelId: null, score: 1, loudness: 0 };
    limits(EVENT_PAYLOADS['scene.narrated'], scene, {
      accept: [[['lines', 0, 'text'], text(160)], [['lines', 0, 'text'], 'x'], [['source'], 'model'], [['modelId'], text(100)], [['atMinute'], 59], [['loudness'], 10]],
      reject: [[['lines', 0, 'text'], ''], [['lines', 0, 'text'], text(161)], [['lines'], []], [['lines'], Array.from({ length: 5 }, () => ({ speakerId: 'a', text: 'x' }))], [['lines', 0], {}], [['lines', 0], { speakerId: 'a', text: 'x', extra: 1 }], [['source'], ''], [['source'], 'human'], [['modelId'], text(101)], [['participantIds'], []], [['atMinute'], 60], [['loudness'], 11]],
    });
    limits(EVENT_PAYLOADS['moderation.redacted'], { targetEventId: sampleHash(0x91), lineIndex: 0, reason: 'unkind', replacement: 'A quiet word.' }, {
      accept: [[['lineIndex'], null], [['reason'], text(300)], [['replacement'], text(160)]],
      reject: [[['lineIndex'], -1], [['lineIndex'], 0.5], [['reason'], ''], [['reason'], text(301)], [['replacement'], ''], [['replacement'], text(161)]],
    });
    limits(EVENT_PAYLOADS['action.performed'], action.payload, {
      accept: [[['durationMinutes'], 10], [['durationMinutes'], 60], [['walkMinutes'], 0], [['startMinute'], 59], [['customers'], 0], [['partnerId'], 'oakhouse.flint.1'], [['sceneKey'], sampleHash(0x81)], [['path'], []]],
      reject: [[['durationMinutes'], 9], [['durationMinutes'], 61], [['durationMinutes'], 20.5], [['walkMinutes'], -0.1], [['startMinute'], 60], [['customers'], -1], [['driver'], 'whim'], [['verb'], 'dance'], [['path'], [[-1, 0]]], [['sceneKey'], 'short']],
    });
  });
});
