// Stage 1 checks S1.5 to S1.9: the contracts say what MODELORA.md says. The expected lists below
// are typed out from the specification on purpose, so a change to a contract has to be made twice.
import {
  DATA_SIGNAL_KINDS,
  EMOTIONS,
  EVENT_GROUPS,
  EVENT_PAYLOADS,
  EVENT_TYPES,
  FACULTIES,
  JOBS,
  NEEDS,
  NewEventSchema,
  SIGNAL_KINDS,
  STORYLINE_TYPES,
  SignalSchema,
  StoredEventSchema,
  TEXT_SIGNAL_KINDS,
  TOWN_MOODS,
  VERBS,
  VillageStateSchema,
} from '@modelora/contracts';
import { PUBLISHED_ENDPOINTS } from '@modelora/contracts/published';
import {
  sampleActionEvent,
  sampleCitizenProfile,
  sampleHealth,
  sampleManifest,
  samplePublishedDay,
  samplePublishedHour,
  samplePublishedState,
  sampleRecap,
  sampleSignal,
  sampleState,
} from '@modelora/testkit';
import { compareText } from '@modelora/utilities';
import { describe, expect, it } from 'vitest';

const sorted = (values: readonly string[]): string[] => [...values].sort(compareText);

describe('signal kinds (S1.5, Section 6.4)', () => {
  const fromData = ['birth', 'heir_born', 'update', 'feature_gained', 'feature_lost', 'price_cut', 'price_rise', 'death'];
  const fromText = [
    'praise',
    'criticism',
    'contest_win',
    'contest_loss',
    'feature_announced',
    'retirement_announced',
    'outage',
    'house_good_news',
    'house_bad_news',
    'alliance',
    'rumor',
    'other',
  ];

  it('has exactly the 20 kinds of Section 6.4', () => {
    expect(SIGNAL_KINDS).toHaveLength(20);
    expect(new Set(SIGNAL_KINDS).size).toBe(20);
    expect(sorted(SIGNAL_KINDS)).toEqual(sorted([...fromData, ...fromText]));
    expect(sorted(DATA_SIGNAL_KINDS)).toEqual(sorted(fromData));
    expect(sorted(TEXT_SIGNAL_KINDS)).toEqual(sorted(fromText));
  });

  it('accepts a sample signal and rejects an unknown kind and a long summary', () => {
    expect(SignalSchema.safeParse(sampleSignal()).success).toBe(true);
    expect(SignalSchema.safeParse({ ...sampleSignal(), kind: 'scandal' }).success).toBe(false);
    expect(SignalSchema.safeParse(sampleSignal({ summary: 'x'.repeat(141) })).success).toBe(false);
  });
});

describe('event types (S1.6, Sections 9.1 and 9.2)', () => {
  const expected: Record<string, string[]> = {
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
  };
  const expectedTypes = Object.values(expected).flat();

  it('has one payload schema for each of the 43 event types', () => {
    expect(expectedTypes).toHaveLength(43);
    expect(EVENT_TYPES).toHaveLength(43);
    expect(sorted(EVENT_TYPES)).toEqual(sorted(expectedTypes));
    expect(sorted(Object.keys(EVENT_PAYLOADS))).toEqual(sorted(expectedTypes));
  });

  it('groups the types as Section 9.2 does', () => {
    expect(sorted(Object.values(EVENT_GROUPS).flat())).toEqual(sorted(expectedTypes));
    expect(Object.values(EVENT_GROUPS).map((group) => sorted(group))).toEqual(
      expect.arrayContaining(Object.values(expected).map((group) => sorted(group))),
    );
  });

  it('has exactly the envelope fields of Section 9.1', () => {
    const stored = { ...sampleActionEvent(), seq: 1 };
    expect(sorted(Object.keys(stored))).toEqual(
      sorted(['seq', 'id', 'hourId', 'at', 'type', 'schemaVersion', 'rulesVersion', 'causes', 'payload']),
    );
    expect(StoredEventSchema.safeParse(stored).success).toBe(true);
    expect(StoredEventSchema.safeParse({ ...stored, extra: true }).success).toBe(false);
    expect(StoredEventSchema.safeParse(sampleActionEvent()).success).toBe(false);
  });

  it('allows an empty cause list only where Section 9.1 allows it', () => {
    const needDriven = sampleActionEvent();
    expect(NewEventSchema.safeParse(needDriven).success).toBe(true);

    const ruleDriven = sampleActionEvent();
    ruleDriven.payload = { ...ruleDriven.payload, driver: 'event' };
    expect(NewEventSchema.safeParse(ruleDriven).success).toBe(false);
    expect(NewEventSchema.safeParse({ ...ruleDriven, causes: ['0'.repeat(28)] }).success).toBe(true);
  });

  it('rejects an event whose time is outside its hour, and one that causes itself', () => {
    expect(NewEventSchema.safeParse(sampleActionEvent({ at: '2026-12-22T15:05Z' })).success).toBe(false);
    const event = sampleActionEvent();
    expect(NewEventSchema.safeParse({ ...event, causes: [event.id] }).success).toBe(false);
  });
});

describe('fixed vocabularies (S1.7)', () => {
  it.each([
    ['verbs', VERBS, 16],
    ['faculties', FACULTIES, 9],
    ['emotions', EMOTIONS, 8],
    ['needs', NEEDS, 5],
    ['town moods', TOWN_MOODS, 5],
    ['jobs', JOBS, 10],
    ['storyline types', STORYLINE_TYPES, 11],
  ] as const)('has the right number of %s, with no repeats', (_name, values, count) => {
    expect(values).toHaveLength(count);
    expect(new Set<string>(values).size).toBe(count);
  });

  it('has the verbs of Section 7.4', () => {
    expect(sorted(VERBS)).toEqual(
      sorted([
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
      ]),
    );
  });
});

describe('village state (S1.8, Section 5.2)', () => {
  it('validates a sample state', () => {
    const result = VillageStateSchema.safeParse(sampleState());
    expect(result.error?.issues ?? []).toEqual([]);
  });

  it('rejects unknown keys and out-of-range values', () => {
    expect(VillageStateSchema.safeParse({ ...sampleState(), surprise: 1 }).success).toBe(false);
    const state = sampleState();
    const [first] = Object.values(state.citizens);
    if (first === undefined) throw new Error('the sample state has no citizens');
    first.needs = { ...first.needs, energy: 101 };
    expect(VillageStateSchema.safeParse(state).success).toBe(false);
  });
});

describe('published contract (S1.9, Section 9.4)', () => {
  const samples = {
    manifest: sampleManifest(),
    day: samplePublishedDay(),
    hour: samplePublishedHour(),
    state: samplePublishedState(),
    citizen: sampleCitizenProfile(),
    recap: sampleRecap(),
    health: sampleHealth(),
  } satisfies Record<keyof typeof PUBLISHED_ENDPOINTS, unknown>;

  it('has exactly the 7 endpoints', () => {
    expect(sorted(Object.values(PUBLISHED_ENDPOINTS).map((endpoint) => endpoint.path))).toEqual(
      sorted(['/manifest', '/days/{date}', '/hours/{hourId}', '/states/{hourId}', '/citizens/{id}', '/recap', '/health']),
    );
  });

  it.each(Object.keys(samples) as (keyof typeof samples)[])('validates a sample of %s', (name) => {
    const result = PUBLISHED_ENDPOINTS[name].schema.safeParse(samples[name]);
    expect(result.error?.issues ?? []).toEqual([]);
  });

  it.each(Object.keys(samples) as (keyof typeof samples)[])('rejects an unknown key in %s', (name) => {
    expect(PUBLISHED_ENDPOINTS[name].schema.safeParse({ ...samples[name], surprise: 1 }).success).toBe(false);
  });
});
