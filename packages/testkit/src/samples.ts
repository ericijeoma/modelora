/**
 * Small, valid sample values of every contract, for tests. Each builder takes overrides so a test
 * states only what it cares about.
 */
import type {
  CatalogEntry,
  Citizen,
  FeedItem,
  House,
  Laws,
  Memory,
  ModelPortrait,
  NewEventOf,
  Observation,
  Place,
  RegistryEntity,
  RegistryHold,
  Sighting,
  Signal,
  Storyline,
  VillageState,
} from '@modelora/contracts';
import type {
  Health,
  Manifest,
  PublishedCitizenProfile,
  PublishedDay,
  PublishedHour,
  PublishedMap,
  PublishedScene,
  PublishedState,
  Recap,
} from '@modelora/contracts/published';

export const SAMPLE_HOUR = '2026-12-22T14';
export const SAMPLE_DATE = '2026-12-22';
export const SAMPLE_RULES_VERSION = 'f00dfeedf00dfeedf00dfeedf00d';

/** A deterministic, valid hash for tests: the given hex character repeated. */
export function sampleHash(seed: number): string {
  return seed.toString(16).padStart(4, '0').repeat(7);
}

export function sampleLaws(overrides: Partial<Laws> = {}): Laws {
  return {
    needDecayPerHour: { energy: 3.5, income: 3, company: 3, respect: 1.5, purpose: 2 },
    emotionRetentionPerHour: {
      joy: 0.9715319411536059,
      pride: 0.9856632240112396,
      envy: 0.9904194430179774,
      fear: 0.9809298385643335,
      sadness: 0.9904194430179774,
      anger: 0.9856632240112396,
      shame: 0.9904194430179774,
      grief: 0.9971160696435408,
    },
    affinityDriftPerDay: 1,
    tensionDecayPerDay: 4,
    newsRetentionDays: 14,
    attentionWindowDays: 7,
    ...overrides,
  };
}

export function samplePortrait(overrides: Partial<ModelPortrait> = {}): ModelPortrait {
  return {
    id: 'oakhouse.ember.2',
    houseId: 'oakhouse',
    houseName: 'Oakhouse',
    lineId: 'oakhouse.ember',
    generation: '2',
    displayName: 'Ember 2',
    parentId: null,
    capabilities: ['base:chat', 'in:image', 'param:tools'],
    contextLength: 200_000,
    priceLevel: 40,
    createdAt: 1_796_000_000,
    ...overrides,
  };
}

export function sampleMemory(overrides: Partial<Memory> = {}): Memory {
  return {
    id: sampleHash(0x11),
    kind: 'event',
    what: 'Saw for themselves: a newcomer arrived at the gate.',
    aboutId: null,
    hourId: SAMPLE_HOUR,
    strength: 40,
    signalId: null,
    ...overrides,
  };
}

export function sampleCitizen(overrides: Partial<Citizen> = {}): Citizen {
  const emotions = { joy: 10, pride: 0, envy: 0, fear: 0, sadness: 0, anger: 0, shame: 0, grief: 0 };
  return {
    id: 'oakhouse.ember.2',
    displayName: 'Ember 2',
    houseId: 'oakhouse',
    lineId: 'oakhouse.ember',
    generation: '2',
    parentId: null,
    bornHour: '2026-12-10T12',
    diedHour: null,
    status: 'alive',
    residence: 'town',
    illness: null,
    standing: { skill: 55, wealth: 40, fame: 30 },
    abilities: { knowing: 1, seeing: 1, acting: 1 },
    capabilities: ['base:chat', 'in:image', 'param:tools'],
    unmappedCapabilities: [],
    job: 'builder',
    workplaceId: 'workshop-row',
    workSpotId: 'work-1',
    priceLevel: 40,
    homeId: 'oakhouse-home-1',
    temperament: { openness: 0.6, conscientiousness: 0.7, extraversion: 0.5, agreeableness: 0.6, neuroticism: 0.4 },
    needs: { energy: 80, income: 60, company: 60, respect: 60, purpose: 70 },
    emotions,
    shownMood: { dominant: null, emotions },
    relationships: {},
    memories: [],
    ambition: { kind: 'master_the_craft', progress: 20, targetId: null },
    knowledge: [],
    position: { placeId: 'workshop-row', spotId: 'work-1', x: 9, y: 50 },
    tallies: {
      hoursWorked: 12,
      contestsWon: 0,
      visitsMade: 1,
      thingsStudied: 2,
      placesVisited: ['gate', 'square', 'workshop-row'],
      customersToday: 3,
      customersYesterday: 9,
      streaks: [{ verb: 'work', placeId: 'workshop-row', spotId: 'work-1', hours: 2, lastHour: SAMPLE_HOUR }],
    },
    ...overrides,
  };
}

export function sampleHouse(overrides: Partial<House> = {}): House {
  return {
    id: 'oakhouse',
    name: 'Oakhouse',
    emblem: 'leaf',
    colour: '#009E73',
    standing: 50,
    wealth: 50,
    foundedHour: '2026-12-10T12',
    plotIndex: 0,
    hallId: 'oakhouse-hall',
    relations: {},
    ...overrides,
  };
}

export function samplePlace(overrides: Partial<Place> = {}): Place {
  return { id: 'square', type: 'square', state: 'open', constructionStage: 4, houseId: null, plotIndex: null, ...overrides };
}

export function sampleStoryline(overrides: Partial<Storyline> = {}): Storyline {
  return {
    id: sampleHash(0x51),
    type: 'newcomer',
    stage: 'arrival',
    tension: 40,
    subjectIds: ['oakhouse.ember.2'],
    openedHour: SAMPLE_HOUR,
    stageHour: SAMPLE_HOUR,
    tensionGainHour: SAMPLE_HOUR,
    dueHour: null,
    anchorId: null,
    ...overrides,
  };
}

export function sampleSignal(overrides: Partial<Signal> = {}): Signal {
  return {
    id: sampleHash(0x71),
    kind: 'praise',
    subjectId: 'oakhouse.ember.2',
    houseId: 'oakhouse',
    valence: 0.6,
    loudness: 4,
    previousLoudness: 0,
    revision: 0,
    summary: 'Ember 2 is being praised for careful, patient work.',
    feedItemIds: ['hackernews:1001'],
    evidence: { domains: ['example.org'], points: 120 },
    observedHour: SAMPLE_HOUR,
    data: {},
    ...overrides,
  };
}

// ---- Feeds and registry ---------------------------------------------------------------------

export function sampleCatalogEntry(overrides: Partial<CatalogEntry> = {}): CatalogEntry {
  return {
    id: 'oakhouse/ember-2',
    name: 'Oakhouse: Ember 2',
    createdAt: 1_790_000_000,
    contextLength: 200_000,
    inputModalities: ['text', 'image'],
    outputModalities: ['text'],
    supportedParameters: ['tools', 'structured_outputs'],
    endpoints: [],
    promptPrice: 3,
    completionPrice: 15,
    expirationDate: null,
    ...overrides,
  };
}

export function sampleFeedItem(overrides: Partial<FeedItem> = {}): FeedItem {
  return {
    id: 'hackernews:1001',
    sourceId: 'hackernews',
    title: 'Ember 2 is surprisingly good at careful refactoring',
    url: 'https://example.org/posts/ember-2',
    domain: 'example.org',
    points: 120,
    comments: 45,
    createdAt: '2026-12-22T13:40:00.000Z',
    fetchedAt: '2026-12-22T14:07:00.000Z',
    ...overrides,
  };
}

export function sampleSighting(overrides: Partial<Sighting> = {}): Sighting {
  return {
    catalogId: 'oakhouse/ember-2',
    present: true,
    sinceSeq: 1,
    entry: sampleCatalogEntry(),
    pendingEntry: null,
    pendingSinceSeq: null,
    announced: false,
    ...overrides,
  };
}

export function sampleObservation(overrides: Partial<Observation> = {}): Observation {
  return { seq: 1, hourId: SAMPLE_HOUR, size: 474, ...overrides };
}

export function sampleRegistryEntity(overrides: Partial<RegistryEntity> = {}): RegistryEntity {
  return {
    id: 'oakhouse.ember.2',
    kind: 'model',
    name: 'Ember 2',
    houseId: 'oakhouse',
    lineId: 'oakhouse.ember',
    generation: '2',
    institutionKind: null,
    portrait: samplePortrait(),
    status: 'registered',
    firstSeenHour: SAMPLE_HOUR,
    retirementDate: null,
    ...overrides,
  };
}

export function sampleHold(overrides: Partial<RegistryHold> = {}): RegistryHold {
  return {
    id: sampleHash(0x401d),
    openedHour: SAMPLE_HOUR,
    reason: 'the catalog shrank by 31 percent in one observation',
    status: 'open',
    resolvedHour: null,
    observation: sampleObservation({ seq: 2 }),
    sightings: [sampleSighting({ present: false, sinceSeq: 2 })],
    signals: [],
    counts: { births: 0, deaths: 0, sizeChangeFraction: 0.31 },
    ...overrides,
  };
}

/** A village state with one house, two citizens who know each other, and one of each collection. */
export function sampleState(overrides: Partial<VillageState> = {}): VillageState {
  const ember = sampleCitizen({
    relationships: { 'oakhouse.flint.1': { affinity: 35, trust: 60, label: 'kin', met: true } },
    memories: [sampleMemory()],
    knowledge: [sampleHash(0x71)],
  });
  const flint = sampleCitizen({
    id: 'oakhouse.flint.1',
    displayName: 'Flint',
    lineId: 'oakhouse.flint',
    generation: '1',
    job: 'teacher',
    workplaceId: 'school',
    workSpotId: 'work-1',
    position: { placeId: 'school', spotId: 'work-1', x: 38, y: 20 },
    relationships: { 'oakhouse.ember.2': { affinity: 30, trust: 60, label: 'kin', met: true } },
  });
  const signal = sampleSignal();
  return {
    schemaVersion: 1,
    clock: { hourId: SAMPLE_HOUR, foundingHour: '2026-12-10T12', day: 13, dayEventId: sampleHash(0x01) },
    laws: sampleLaws(),
    weather: 'clear',
    townMood: 'calm',
    mayorId: null,
    houses: { oakhouse: sampleHouse() },
    citizens: { [ember.id]: ember, [flint.id]: flint },
    institutions: {
      'guild-of-routes': { id: 'guild-of-routes', name: 'Guild of Routes', kind: 'guild', houseId: null, placeId: 'gate' },
    },
    places: {
      square: samplePlace(),
      'oakhouse-hall': samplePlace({ id: 'oakhouse-hall', type: 'house_hall', houseId: 'oakhouse', plotIndex: 0 }),
    },
    news: {
      [signal.id]: {
        signalId: signal.id,
        eventId: sampleHash(0x72),
        kind: signal.kind,
        subjectId: signal.subjectId,
        houseId: signal.houseId,
        valence: signal.valence,
        loudness: signal.loudness,
        heard: signal.loudness,
        summary: signal.summary,
        applyAt: SAMPLE_HOUR,
      },
    },
    candidates: {
      'oakhouse.ember.3': {
        portrait: samplePortrait({ id: 'oakhouse.ember.3', generation: '3', displayName: 'Ember 3', parentId: 'oakhouse.ember.2' }),
        portraitHour: SAMPLE_HOUR,
        attention: [{ hourId: SAMPLE_HOUR, loudness: 2 }],
      },
    },
    rumors: {
      [sampleHash(0x61)]: {
        id: sampleHash(0x61),
        signalId: sampleHash(0x62),
        stranger: { id: 'stranger.wren', name: 'Wren', houseId: null },
        summary: 'A stranger named Wren is said to be on the road to the village.',
        startedHour: SAMPLE_HOUR,
        fadesAt: '2027-01-05T14',
      },
    },
    storylines: { [sampleHash(0x51)]: sampleStoryline() },
    calendarEvents: {
      [sampleHash(0x41)]: {
        id: sampleHash(0x41),
        kind: 'market_day',
        placeId: 'market',
        subjectIds: [],
        startedHour: '2026-12-22T08',
        endsAt: '2026-12-22T16',
      },
    },
    election: null,
    lastElectionDay: 0,
    graveyard: [],
    narratedPairsToday: { 'oakhouse.ember.2|oakhouse.flint.1': 1 },
    ...overrides,
  };
}

/** A valid `action.performed` event. */
export function sampleActionEvent(overrides: Partial<NewEventOf<'action.performed'>> = {}): NewEventOf<'action.performed'> {
  return {
    id: sampleHash(0x91),
    hourId: SAMPLE_HOUR,
    at: `${SAMPLE_HOUR}:05Z`,
    type: 'action.performed',
    schemaVersion: 1,
    rulesVersion: SAMPLE_RULES_VERSION,
    causes: [],
    payload: {
      citizenId: 'oakhouse.ember.2',
      verb: 'work',
      placeId: 'workshop-row',
      spotId: 'work-1',
      startMinute: 5,
      walkMinutes: 0.3,
      durationMinutes: 40,
      path: [
        [9, 47],
        [9, 48],
        [9, 49],
        [9, 50],
      ],
      partnerId: null,
      driver: 'need',
      customers: 3,
      effects: { needs: [{ citizenId: 'oakhouse.ember.2', need: 'income', delta: 6 }], emotions: [], relations: [] },
      sceneKey: null,
      score: 0,
    },
    ...overrides,
  };
}

// ---- Published samples, one per endpoint (9.4) ----------------------------------------------

export function sampleMap(): PublishedMap {
  return {
    width: 4,
    height: 3,
    tilesPerMinute: 10,
    rows: ['gppg', 'gzzg', 'gbbg'],
    places: [
      {
        id: 'square',
        type: 'square',
        x: 1,
        y: 1,
        width: 2,
        height: 1,
        form: 'ground',
        spots: [{ id: 'stage', kind: 'stage', x: 1, y: 1 }],
      },
    ],
    mainStreet: [
      [1, 0],
      [2, 0],
    ],
  };
}

export function sampleScene(overrides: Partial<PublishedScene> = {}): PublishedScene {
  return {
    id: sampleHash(0xa1),
    hourId: SAMPLE_HOUR,
    atMinute: 12,
    placeId: 'square',
    participantIds: ['oakhouse.ember.2', 'oakhouse.flint.1'],
    lines: [
      { speakerId: 'oakhouse.ember.2', text: 'Good day, Flint. What news?' },
      { speakerId: 'oakhouse.flint.1', text: 'Much the same as ever. And you?' },
    ],
    score: 9.5,
    ...overrides,
  };
}

export function sampleManifest(overrides: Partial<Manifest> = {}): Manifest {
  return {
    schemaVersion: 1,
    villageName: 'Modelora',
    foundingHour: '2026-12-10T12',
    status: 'live',
    latestHour: SAMPLE_HOUR,
    currentDay: 13,
    publishedAt: '2026-12-22T12:07:31.000Z',
    map: sampleMap(),
    ...overrides,
  };
}

export function samplePublishedDay(overrides: Partial<PublishedDay> = {}): PublishedDay {
  return {
    date: SAMPLE_DATE,
    day: 13,
    weekday: 'tuesday',
    season: 'winter',
    closed: false,
    hours: [{ hourId: SAMPLE_HOUR, rev: 1 }],
    moodTimeline: [{ hourId: SAMPLE_HOUR, mood: 'calm' }],
    weatherTimeline: [{ hourId: SAMPLE_HOUR, weather: 'clear' }],
    episode: null,
    ...overrides,
  };
}

export function samplePublishedHour(overrides: Partial<PublishedHour> = {}): PublishedHour {
  return {
    hourId: SAMPLE_HOUR,
    rev: 1,
    day: 13,
    actions: [
      {
        id: sampleHash(0x91),
        citizenId: 'oakhouse.ember.2',
        verb: 'work',
        placeId: 'workshop-row',
        spotId: 'work-1',
        startMinute: 5,
        walkMinutes: 0.3,
        durationMinutes: 40,
        path: [
          [9, 47],
          [9, 48],
          [9, 49],
          [9, 50],
        ],
        partnerId: null,
        teleport: false,
        caption: 'Ember 2 is at work in the workshop row.',
      },
    ],
    scenes: [sampleScene()],
    ticker: [
      { id: sampleHash(0xb1), atMinute: 0, kind: 'weather.changed', text: 'The weather turned: clear.', placeId: null, citizenIds: [] },
    ],
    ambient: {
      weather: 'clear',
      mood: 'calm',
      phase: 'day',
      season: 'winter',
      festival: false,
      crowds: [{ placeId: 'market', count: 6 }],
    },
    hints: [
      {
        fromMinute: 12,
        toMinute: 30,
        placeId: 'square',
        x: 28,
        y: 37,
        score: 9.5,
        citizenIds: ['oakhouse.ember.2', 'oakhouse.flint.1'],
        sceneId: sampleHash(0xa1),
      },
    ],
    ...overrides,
  };
}

export function samplePublishedState(overrides: Partial<PublishedState> = {}): PublishedState {
  return {
    hourId: SAMPLE_HOUR,
    day: 13,
    weather: 'clear',
    mood: 'calm',
    mayorId: null,
    citizens: [
      {
        id: 'oakhouse.ember.2',
        name: 'Ember 2',
        houseId: 'oakhouse',
        job: 'builder',
        status: 'alive',
        residence: 'town',
        bornHour: '2026-12-10T12',
        position: { placeId: 'workshop-row', spotId: 'work-1', x: 9, y: 50 },
        dominantEmotion: null,
        emotionStrength: 10,
        bodyVariant: 2,
      },
    ],
    houses: [{ id: 'oakhouse', name: 'Oakhouse', emblem: 'leaf', colour: '#009E73', standing: 50, wealth: 50 }],
    places: [{ id: 'square', type: 'square', state: 'open', houseId: null, geometry: null }],
    storylines: [
      { id: sampleHash(0x51), type: 'newcomer', stage: 'arrival', tension: 40, subjectIds: ['oakhouse.ember.2'], openedHour: SAMPLE_HOUR },
    ],
    headstones: [],
    notices: [{ kind: 'rumor', text: 'A stranger named Wren is said to be on the road.', sinceHour: SAMPLE_HOUR }],
    ...overrides,
  };
}

export function sampleCitizenProfile(overrides: Partial<PublishedCitizenProfile> = {}): PublishedCitizenProfile {
  return {
    id: 'oakhouse.ember.2',
    name: 'Ember 2',
    houseId: 'oakhouse',
    houseName: 'Oakhouse',
    job: 'builder',
    status: 'alive',
    residence: 'town',
    bornHour: '2026-12-10T12',
    diedHour: null,
    ageDays: 12,
    faculties: [
      { faculty: 'knowing', level: 1 },
      { faculty: 'acting', level: 1 },
    ],
    standing: { skill: 55, wealth: 40, fame: 30 },
    dominantEmotion: null,
    emotionStrength: 10,
    ambition: { kind: 'master_the_craft', progress: 20 },
    family: { parentId: null, heirIds: [], siblingIds: ['oakhouse.flint.1'] },
    relationships: [{ citizenId: 'oakhouse.flint.1', name: 'Flint', label: 'kin', affinity: 35 }],
    biography: 'Ember 2 came to Modelora through the gate on day 1 and joined the house of Oakhouse.',
    events: [{ id: sampleHash(0xb2), hourId: SAMPLE_HOUR, kind: 'citizen.job_changed', text: 'Ember 2 took up new work.' }],
    ...overrides,
  };
}

export function sampleRecap(overrides: Partial<Recap> = {}): Recap {
  return {
    episode: {
      date: '2026-12-21',
      day: 12,
      title: 'A quiet day in Modelora',
      summary: 'Day 12 passed quietly in Modelora. The villagers kept to their work.',
      highlightSceneIds: [sampleHash(0xa1)],
      cliffhanger: 'All is calm tonight. It rarely stays that way.',
    },
    storylines: [
      { id: sampleHash(0x51), type: 'newcomer', stage: 'arrival', tension: 40, subjectIds: ['oakhouse.ember.2'], openedHour: SAMPLE_HOUR },
    ],
    highlights: [sampleScene()],
    ...overrides,
  };
}

export function sampleHealth(overrides: Partial<Health> = {}): Health {
  return {
    publishedAt: '2026-12-22T12:07:31.000Z',
    heartbeat: { lastSuccessfulTickAt: '2026-12-22T12:07:30.000Z', latestSimulatedHour: SAMPLE_HOUR, leadHours: 2 },
    runs: [{ startedAt: '2026-12-22T12:07:02.000Z', exitCode: 0, durationMs: 28_500, hoursSimulated: 1 }],
    feeds: [{ sourceId: 'openrouter', lastSuccessAt: '2026-12-22T12:07:05.000Z', itemsLast24h: 474 }],
    models: [
      { modelId: 'openai/gpt-oss-20b', requestsToday: 12, requestBudget: 90, tokensToday: 21_000, tokenBudget: 150_000, retired: false, fallbacksToday: 0 },
    ],
    intake: {
      signalsLast24h: [{ kind: 'praise', count: 3 }],
      acceptedLast24h: 9,
      rejectedLast24h: 1,
      unmappedKeywords: [],
      unclassifiedIds: [],
    },
    holds: [],
    village: { population: 35, houses: 4, mood: 'calm', openStorylines: 3, eventsLast24h: 4100, eventsLast3h: 510 },
    storage: { eventRows: 52_000, rowsWrittenThisMonth: 61_000, monthlyAllowance: 10_000_000 },
    degradations: [],
    versions: { schemaVersion: 1, rulesVersion: SAMPLE_RULES_VERSION, gitCommit: null },
    ...overrides,
  };
}
