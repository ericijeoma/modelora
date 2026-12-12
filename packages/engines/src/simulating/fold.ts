/**
 * The fold (MODELORA.md 7, DECISIONS.md D-010): `state = fold(genesis state, events)`.
 *
 * This is the only way the village changes. Every number that changes state arrives in an event,
 * and the constants that act as time passes arrive as `laws`, so the fold never reads the rules
 * files and a replay gives the same state after the rules have been retuned (P2).
 */
import { BOUNDS, EMOTIONS, NEEDS, hoursBetween } from '@modelora/contracts';
import type { Citizen, Effects, Emotions, EventType, Needs, NewEvent, NewEventOf, Relationship, Storyline, VillageState } from '@modelora/contracts';
import { hashValue } from '@modelora/utilities/random';

import { SimulationError, clamp, compareText, need, pairKey } from './support.ts';

/** Events written outside a tick. They carry news into the state and never move the clock. */
const OUTSIDE_TICK = new Set<NewEvent['type']>(['signal.received', 'identity.unclassified', 'moderation.redacted']);

/** An emotion this faint has passed. */
const FAINT = 0.05;

const NEW_RELATIONSHIP: Relationship = { affinity: 0, trust: 0, label: 'stranger', met: false };

/** A model the village counts as a candidate for admission. */
type Candidate = VillageState['candidates'][string];

function mapCitizens(state: VillageState, change: (citizen: Citizen) => Citizen): VillageState {
  const citizens: Record<string, Citizen> = {};
  for (const [id, citizen] of Object.entries(state.citizens)) citizens[id] = change(citizen);
  return { ...state, citizens };
}

function withCitizen(state: VillageState, id: string, change: (citizen: Citizen) => Citizen): VillageState {
  const citizen = need(state.citizens[id], `citizen "${id}" named by an event`);
  return { ...state, citizens: { ...state.citizens, [id]: change(citizen) } };
}

function without<T>(record: Readonly<Record<string, T>>, key: string): Record<string, T> {
  return Object.fromEntries(Object.entries(record).filter(([id]) => id !== key));
}

function insertSorted(list: readonly string[], value: string): string[] {
  return list.includes(value) ? [...list] : [...list, value].sort(compareText);
}

/** Whether a citizen is being simulated in detail: alive or ill, and living in town. */
export function isInTown(citizen: Citizen): boolean {
  return citizen.status !== 'dead' && citizen.residence === 'town';
}

/**
 * Lets time pass up to an hour: needs fall and emotions fade, by the laws in force.
 * Does nothing when the state is already at or past that hour.
 */
export function advanceClock(state: VillageState, hourId: string, options?: { needsDecay: boolean }): VillageState {
  const hours = hoursBetween(state.clock.hourId, hourId);
  if (hours <= 0) return state;
  const { needDecayPerHour, emotionRetentionPerHour } = state.laws;
  const aged = mapCitizens(state, (citizen) => {
    if (!isInTown(citizen)) return citizen;
    const needs = { ...citizen.needs };
    if (options?.needsDecay ?? true) {
      for (const name of NEEDS) needs[name] = clamp(needs[name] - needDecayPerHour[name] * hours, BOUNDS.need.min, BOUNDS.need.max);
    }
    const emotions = { ...citizen.emotions };
    for (const name of EMOTIONS) {
      const faded = emotions[name] * emotionRetentionPerHour[name] ** hours;
      emotions[name] = faded < FAINT ? 0 : faded;
    }
    return { ...citizen, needs, emotions };
  });
  return { ...aged, clock: { ...aged.clock, hourId } };
}

/**
 * Adds the deltas of an event to needs, emotions and relationships, clamped to their bounds.
 * `already` is a citizen the event has changed in another way: the effects are added to that, and
 * the village is copied once for both.
 */
function applyEffects(state: VillageState, effects: Effects, metInPerson: boolean, already?: Citizen): VillageState {
  if (already === undefined && effects.needs.length === 0 && effects.emotions.length === 0 && effects.relations.length === 0) return state;
  const changed = new Map<string, Citizen>();
  if (already !== undefined) changed.set(already.id, already);
  const edit = (id: string): Citizen => changed.get(id) ?? need(state.citizens[id], `citizen "${id}" named by an effect`);

  for (const { citizenId, need: name, delta } of effects.needs) {
    const citizen = edit(citizenId);
    const needs: Needs = { ...citizen.needs, [name]: clamp(citizen.needs[name] + delta, BOUNDS.need.min, BOUNDS.need.max) };
    changed.set(citizenId, { ...citizen, needs });
  }
  for (const { citizenId, emotion, delta } of effects.emotions) {
    const citizen = edit(citizenId);
    const emotions: Emotions = { ...citizen.emotions, [emotion]: clamp(citizen.emotions[emotion] + delta, BOUNDS.emotion.min, BOUNDS.emotion.max) };
    changed.set(citizenId, { ...citizen, emotions });
  }
  for (const { fromId, toId, affinity, trust } of effects.relations) {
    const citizen = edit(fromId);
    const before = citizen.relationships[toId] ?? NEW_RELATIONSHIP;
    const after: Relationship = {
      ...before,
      affinity: clamp(before.affinity + affinity, BOUNDS.affinity.min, BOUNDS.affinity.max),
      trust: clamp(before.trust + trust, BOUNDS.trust.min, BOUNDS.trust.max),
      met: before.met || metInPerson,
    };
    changed.set(fromId, { ...citizen, relationships: { ...citizen.relationships, [toId]: after } });
  }
  const citizens = { ...state.citizens };
  for (const [id, citizen] of changed) citizens[id] = citizen;
  return { ...state, citizens };
}

function towardZero(value: number, step: number): number {
  if (value > 0) return Math.max(0, value - step);
  return Math.min(0, value + step);
}

function startDay(state: VillageState, event: NewEventOf<'calendar.day_started'>): VillageState {
  const { laws } = event.payload;
  const news: VillageState['news'] = {};
  for (const [id, item] of Object.entries(state.news)) {
    if (hoursBetween(item.applyAt, event.hourId) < laws.newsRetentionDays * 24) news[id] = item;
  }
  const candidates: VillageState['candidates'] = {};
  for (const [id, candidate] of Object.entries(state.candidates)) {
    const attention = candidate.attention.filter((entry) => hoursBetween(entry.hourId, event.hourId) < laws.attentionWindowDays * 24);
    candidates[id] = { ...candidate, attention };
  }
  const storylines: Record<string, Storyline> = {};
  for (const [id, storyline] of Object.entries(state.storylines)) {
    storylines[id] = { ...storyline, tension: Math.max(BOUNDS.tension.min, storyline.tension - laws.tensionDecayPerDay) };
  }
  const aged = mapCitizens(state, (citizen) => {
    if (citizen.status === 'dead') return citizen;
    const relationships: Record<string, Relationship> = {};
    for (const [otherId, relationship] of Object.entries(citizen.relationships)) {
      relationships[otherId] = { ...relationship, affinity: towardZero(relationship.affinity, laws.affinityDriftPerDay) };
    }
    return {
      ...citizen,
      relationships,
      knowledge: citizen.knowledge.filter((signalId) => signalId in news),
      tallies: { ...citizen.tallies, customersYesterday: citizen.tallies.customersToday, customersToday: 0 },
    };
  });
  return {
    ...aged,
    clock: { ...aged.clock, day: event.payload.day, dayEventId: event.id },
    laws,
    news,
    candidates,
    storylines,
    narratedPairsToday: {},
  };
}

/** The portrait a signal carries of its own subject, if it carries one. */
type PortraitOf = NonNullable<NewEventOf<'signal.received'>['payload']['signal']['data']['portrait']>;

/**
 * The candidates once a signal about a model the village already counts as a candidate has
 * arrived: a death removes it; anything else adds to its attention, and the newer portrait is kept.
 */
function heardOfCandidate(state: VillageState, known: Candidate, event: NewEventOf<'signal.received'>, heard: number, portrait: PortraitOf | undefined): VillageState['candidates'] {
  const { signal, applyAt } = event.payload;
  if (signal.kind === 'death') return without(state.candidates, signal.subjectId);
  const newer = portrait !== undefined && (applyAt > known.portraitHour || (applyAt === known.portraitHour && hashValue(portrait) > hashValue(known.portrait)));
  const candidate = {
    portrait: newer ? portrait : known.portrait,
    portraitHour: newer ? applyAt : known.portraitHour,
    attention: [...known.attention, { hourId: applyAt, loudness: heard }],
  };
  return { ...state.candidates, [signal.subjectId]: candidate };
}

/**
 * The candidates once a signal about a model the village has not heard of has arrived. A
 * registered model becomes a candidate when it is first spoken of: at its birth, or later for those
 * that were in the catalog before the founding (6.2).
 */
function heardOfNewcomer(state: VillageState, event: NewEventOf<'signal.received'>, heard: number, portrait: PortraitOf | undefined): VillageState['candidates'] {
  const { signal, applyAt } = event.payload;
  if (portrait === undefined || signal.kind === 'death') return state.candidates;
  // What already arrived about this model for the same hour, while nobody knew who it was.
  const earlier = Object.values(state.news).filter((item) => item.subjectId === signal.subjectId && item.applyAt === applyAt && item.signalId !== signal.id && item.kind !== 'rumor');
  if (earlier.some((item) => item.kind === 'death')) return state.candidates;
  const attention = [...earlier.map((item) => ({ hourId: applyAt, loudness: item.heard })), { hourId: applyAt, loudness: heard }];
  return { ...state.candidates, [signal.subjectId]: { portrait, portraitHour: applyAt, attention } };
}

/**
 * The arrival of a signal. What it does to a model's standing as a candidate depends only on which
 * signals apply in the hour, never on the order they arrived in (property P3):
 *
 * - a model is registered by any signal that carries its portrait, and everything else heard about
 *   it for the same hour counts toward its attention, whether it arrived before or after;
 * - a death in the hour outweighs everything else in the hour;
 * - of two portraits for the same hour, the one whose content hashes higher is kept.
 */
function receiveSignal(state: VillageState, event: NewEventOf<'signal.received'>): VillageState {
  const { signal, applyAt } = event.payload;
  const heard = Math.max(0, signal.loudness - signal.previousLoudness);
  const news = {
    ...state.news,
    [signal.id]: {
      signalId: signal.id,
      eventId: event.id,
      kind: signal.kind,
      subjectId: signal.subjectId,
      houseId: signal.houseId,
      valence: signal.valence,
      loudness: signal.loudness,
      heard,
      summary: signal.summary,
      applyAt,
    },
  };
  const known = state.candidates[signal.subjectId];
  const portrait = signal.data.portrait?.id === signal.subjectId ? signal.data.portrait : undefined;
  // A rumor is only talk: it draws no attention to a model and registers nobody (6.6).
  if (signal.kind === 'rumor' || signal.subjectId in state.citizens) return { ...state, news };
  const candidates = known === undefined ? heardOfNewcomer(state, event, heard, portrait) : heardOfCandidate(state, known, event, heard, portrait);
  return { ...state, news, candidates };
}

function performAction(state: VillageState, event: NewEventOf<'action.performed'>): VillageState {
  const { citizenId, verb, placeId, spotId, path, customers } = event.payload;
  const moved = ((citizen: Citizen): Citizen => {
    const end = path.at(-1);
    const x = end?.[0] ?? need(citizen.position, `position of "${citizenId}", who acts without walking`).x;
    const y = end?.[1] ?? need(citizen.position, `position of "${citizenId}", who acts without walking`).y;
    const { tallies } = citizen;
    const streaks = tallies.streaks
      .filter((streak) => hoursBetween(streak.lastHour, event.hourId) <= 1)
      .map((streak) => {
        if (streak.verb !== verb || streak.placeId !== placeId || streak.spotId !== spotId || streak.lastHour === event.hourId) return streak;
        return { ...streak, hours: streak.hours + 1, lastHour: event.hourId };
      });
    if (!streaks.some((streak) => streak.verb === verb && streak.placeId === placeId && streak.spotId === spotId)) {
      streaks.push({ verb, placeId, spotId, hours: 1, lastHour: event.hourId });
    }
    return {
      ...citizen,
      position: { placeId, spotId, x, y },
      tallies: {
        ...tallies,
        hoursWorked: tallies.hoursWorked + (verb === 'work' ? 1 : 0),
        visitsMade: tallies.visitsMade + (verb === 'visit' ? 1 : 0),
        thingsStudied: tallies.thingsStudied + (verb === 'study' ? 1 : 0),
        placesVisited: insertSorted(tallies.placesVisited, placeId),
        customersToday: tallies.customersToday + customers,
        streaks,
      },
    };
  })(need(state.citizens[citizenId], `citizen "${citizenId}" named by an event`));
  return applyEffects(state, event.payload.effects, true, moved);
}

/** How the fold applies one type of event. */
type Reducer<T extends EventType> = (state: VillageState, event: NewEventOf<T>) => VillageState;

/** Events that are kept in the log but change nothing in the state. */
const unchanged = (state: VillageState): VillageState => state;

function addCitizen(state: VillageState, event: NewEventOf<'citizen.arrived' | 'citizen.heir_born'>): VillageState {
  const { citizen } = event.payload;
  if (citizen.id in state.citizens) throw new SimulationError(`citizen "${citizen.id}" arrived twice`);
  return { ...state, citizens: { ...state.citizens, [citizen.id]: citizen } };
}

function buryCitizen(state: VillageState, event: NewEventOf<'citizen.died'>): VillageState {
  const { citizenId } = event.payload;
  const buried = withCitizen(state, citizenId, (citizen) => ({
    ...citizen,
    status: 'dead',
    diedHour: event.hourId,
    illness: null,
    job: null,
    workplaceId: null,
    workSpotId: null,
    position: null,
  }));
  const dead = need(buried.citizens[citizenId], `citizen "${citizenId}"`);
  return {
    ...buried,
    mayorId: buried.mayorId === citizenId ? null : buried.mayorId,
    graveyard: [...buried.graveyard, { citizenId, name: dead.displayName, houseId: dead.houseId, bornHour: dead.bornHour, diedHour: event.hourId }],
  };
}

function formMemory(state: VillageState, event: NewEventOf<'memory.formed'>): VillageState {
  const { citizenId, memory, effects } = event.payload;
  const citizen = need(state.citizens[citizenId], `citizen "${citizenId}" named by an event`);
  if (citizen.memories.length >= BOUNDS.memories) throw new SimulationError(`citizen "${citizenId}" has no room for another memory`);
  return applyEffects(state, effects, false, { ...citizen, memories: [...citizen.memories, memory] });
}

function advanceStoryline(state: VillageState, event: NewEventOf<'storyline.advanced'>): VillageState {
  const { storylineId, stage, tension, dueHour } = event.payload;
  const storyline = need(state.storylines[storylineId], `storyline "${storylineId}" named by an event`);
  const advanced: Storyline = {
    ...storyline,
    stage,
    tension,
    dueHour,
    stageHour: stage === storyline.stage ? storyline.stageHour : event.hourId,
    tensionGainHour: tension > storyline.tension ? event.hourId : storyline.tensionGainHour,
  };
  return { ...state, storylines: { ...state.storylines, [storylineId]: advanced } };
}

function spreadGossip(state: VillageState, event: NewEventOf<'gossip.spread'>): VillageState {
  let spread = state;
  for (const listenerId of event.payload.toIds) {
    spread = withCitizen(spread, listenerId, (citizen) => ({ ...citizen, knowledge: insertSorted(citizen.knowledge, event.payload.signalId) }));
  }
  return spread;
}

function countNarratedPairs(state: VillageState, event: NewEventOf<'scene.narrated'>): VillageState {
  const counts = { ...state.narratedPairsToday };
  const ids = event.payload.participantIds;
  ids.forEach((first, index) => {
    for (const second of ids.slice(index + 1)) counts[pairKey(first, second)] = (counts[pairKey(first, second)] ?? 0) + 1;
  });
  return { ...state, narratedPairsToday: counts };
}

/** How the fold applies each of the event types: exhaustive by type, so a new type cannot be forgotten. */
const REDUCERS: { [T in EventType]: Reducer<T> } = {
  // ---- Intake -----------------------------------------------------------------------------
  'signal.received': receiveSignal,
  'registry.admitted': (state, event) => {
    const { citizenId } = event.payload;
    const admitted = { ...state, candidates: without(state.candidates, citizenId) };
    if (!(citizenId in state.citizens)) return admitted;
    return withCitizen(admitted, citizenId, (citizen) => ({ ...citizen, residence: 'town' }));
  },
  'registry.moved_to_outskirts': (state, event) =>
    withCitizen(state, event.payload.citizenId, (citizen) => ({
      ...citizen,
      residence: 'outskirts',
      job: null,
      workplaceId: null,
      workSpotId: null,
      position: null,
    })),
  'feature.unmapped': (state, event) => {
    const { citizenId, keyword } = event.payload;
    if (citizenId === null) return state;
    return withCitizen(state, citizenId, (citizen) => ({ ...citizen, unmappedCapabilities: insertSorted(citizen.unmappedCapabilities, keyword) }));
  },
  'identity.unclassified': unchanged,

  // ---- Citizens ---------------------------------------------------------------------------
  'citizen.arrived': addCitizen,
  'citizen.heir_born': addCitizen,
  'citizen.updated': (state, event) => {
    const { citizenId, displayName, priceLevel, capabilities } = event.payload;
    return withCitizen(state, citizenId, (citizen) => ({
      ...citizen,
      displayName,
      priceLevel,
      capabilities,
      unmappedCapabilities: citizen.unmappedCapabilities.filter((capability) => capabilities.includes(capability)),
    }));
  },
  'citizen.ability_gained': (state, event) => {
    const { citizenId, faculty, level, capability } = event.payload;
    return withCitizen(state, citizenId, (citizen) => ({
      ...citizen,
      abilities: { ...citizen.abilities, [faculty]: level },
      unmappedCapabilities: citizen.unmappedCapabilities.filter((entry) => entry !== capability),
    }));
  },
  'citizen.ability_lost': (state, event) => {
    const { citizenId, faculty, level } = event.payload;
    return withCitizen(state, citizenId, (citizen) => {
      const abilities = Object.fromEntries(Object.entries(citizen.abilities).filter(([held]) => held !== faculty)) as Citizen['abilities'];
      if (level > 0) abilities[faculty] = level;
      return { ...citizen, abilities };
    });
  },
  'citizen.standing_changed': (state, event) => {
    const { citizenId, skill, wealth, fame, reason } = event.payload;
    return withCitizen(state, citizenId, (citizen) => {
      const won = reason === 'contest' && (fame > citizen.standing.fame || skill > citizen.standing.skill);
      return {
        ...citizen,
        standing: { skill, wealth, fame },
        tallies: won ? { ...citizen.tallies, contestsWon: citizen.tallies.contestsWon + 1 } : citizen.tallies,
      };
    });
  },
  'citizen.fell_ill': (state, event) => {
    const { citizenId, cause, untilHour, retirementDate } = event.payload;
    return withCitizen(state, citizenId, (citizen) => ({
      ...citizen,
      status: 'ill',
      illness: { cause, sinceHour: event.hourId, untilHour, retirementDate },
    }));
  },
  'citizen.recovered': (state, event) => withCitizen(state, event.payload.citizenId, (citizen) => ({ ...citizen, status: 'alive', illness: null })),
  'citizen.died': buryCitizen,
  'citizen.job_changed': (state, event) => {
    const { citizenId, job, workplaceId, workSpotId } = event.payload;
    return withCitizen(state, citizenId, (citizen) => ({ ...citizen, job, workplaceId, workSpotId }));
  },
  'citizen.ambition_set': (state, event) => withCitizen(state, event.payload.citizenId, (citizen) => ({ ...citizen, ambition: event.payload.ambition })),

  // ---- Houses and places ------------------------------------------------------------------
  'house.founded': (state, event) => ({ ...state, houses: { ...state.houses, [event.payload.house.id]: event.payload.house } }),
  'house.standing_changed': (state, event) => {
    const { houseId, standing, wealth, relations } = event.payload;
    const house = need(state.houses[houseId], `house "${houseId}" named by an event`);
    const merged = { ...house.relations };
    for (const relation of relations) merged[relation.houseId] = relation.affinity;
    return { ...state, houses: { ...state.houses, [houseId]: { ...house, standing, wealth, relations: merged } } };
  },
  'place.construction_advanced': (state, event) => ({ ...state, places: { ...state.places, [event.payload.place.id]: event.payload.place } }),
  'place.state_changed': (state, event) => {
    const place = need(state.places[event.payload.placeId], `place "${event.payload.placeId}" named by an event`);
    return { ...state, places: { ...state.places, [place.id]: { ...place, state: event.payload.state } } };
  },

  // ---- Daily life -------------------------------------------------------------------------
  'action.performed': performAction,
  'mood.changed': (state, event) => {
    const { citizenId, dominant, emotions } = event.payload;
    return withCitizen(state, citizenId, (citizen) => ({ ...citizen, shownMood: { dominant, emotions } }));
  },
  'relationship.changed': (state, event) => {
    const { fromId, toId, label } = event.payload;
    return withCitizen(state, fromId, (citizen) => {
      const relationship = need(citizen.relationships[toId], `relationship of "${fromId}" with "${toId}"`);
      return { ...citizen, relationships: { ...citizen.relationships, [toId]: { ...relationship, label } } };
    });
  },
  'memory.formed': formMemory,
  'memory.merged': (state, event) => {
    const { citizenId, removedIds, summary } = event.payload;
    return withCitizen(state, citizenId, (citizen) => ({
      ...citizen,
      memories: [...citizen.memories.filter((memory) => !removedIds.includes(memory.id)), summary],
    }));
  },
  'gossip.spread': spreadGossip,

  // ---- Story ------------------------------------------------------------------------------
  'rumor.started': (state, event) => ({ ...state, rumors: { ...state.rumors, [event.payload.rumor.id]: event.payload.rumor } }),
  'rumor.resolved': (state, event) => applyEffects({ ...state, rumors: without(state.rumors, event.payload.rumorId) }, event.payload.effects, false),
  'rumor.faded': (state, event) => ({ ...state, rumors: without(state.rumors, event.payload.rumorId) }),
  'storyline.opened': (state, event) => ({ ...state, storylines: { ...state.storylines, [event.payload.storyline.id]: event.payload.storyline } }),
  'storyline.advanced': advanceStoryline,
  'storyline.closed': (state, event) => ({ ...state, storylines: without(state.storylines, event.payload.storylineId) }),
  'election.called': (state, event) => {
    const { electionId, candidateIds, decidesAt } = event.payload;
    return {
      ...state,
      election: { id: electionId, candidateIds, calledHour: event.hourId, decidesAt },
      lastElectionDay: state.clock.day,
    };
  },
  'election.decided': (state, event) => ({ ...state, mayorId: event.payload.winnerId, election: null }),

  // ---- World ------------------------------------------------------------------------------
  'calendar.day_started': startDay,
  'calendar.event_started': (state, event) => {
    const { eventId, kind, placeId, subjectIds, endsAt } = event.payload;
    const started = { id: eventId, kind, placeId, subjectIds, startedHour: event.hourId, endsAt };
    return { ...state, calendarEvents: { ...state.calendarEvents, [eventId]: started } };
  },
  'calendar.event_ended': (state, event) => ({ ...state, calendarEvents: without(state.calendarEvents, event.payload.eventId) }),
  'weather.changed': (state, event) => ({ ...state, weather: event.payload.weather }),
  'town.mood_changed': (state, event) => ({ ...state, townMood: event.payload.mood }),
  // Everyone is taken to be at home. The engine reads a missing position as "in bed".
  'world.time_skipped': (state) => mapCitizens(state, (citizen) => (isInTown(citizen) ? { ...citizen, position: null } : citizen)),

  // ---- Telling and moderation -------------------------------------------------------------
  'scene.narrated': countNarratedPairs,
  'episode.closed': unchanged,
  'moderation.redacted': unchanged,
};

function reduce<T extends EventType>(state: VillageState, event: NewEventOf<T>): VillageState {
  const reducer: Reducer<T> = REDUCERS[event.type];
  return reducer(state, event);
}

/** The fold: applies one event to a state. Exhaustive over the 43 event types. Never changes its input. */
export function applyEvent(state: VillageState, event: NewEvent): VillageState {
  if (OUTSIDE_TICK.has(event.type)) return reduce(state, event);
  // The long sleep: emotions cool over the gap, but nobody went hungry while the village was not simulated.
  const timed = advanceClock(state, event.hourId, { needsDecay: event.type !== 'world.time_skipped' });
  return reduce(timed, event);
}

export function fold(state: VillageState, events: readonly NewEvent[]): VillageState {
  let current = state;
  for (const event of events) current = applyEvent(current, event);
  return current;
}

/** A deterministic hash of a state, for checkpoints and replay verification. */
export function hashState(state: VillageState): string {
  return hashValue(state);
}
