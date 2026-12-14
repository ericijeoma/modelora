/**
 * The forms the viewer is given, built from states and events (MODELORA.md 9.4). Everything here is
 * pure: the Broadcast manager reads the log and writes the result.
 *
 * Nothing published holds a headline, a feed URL or a feed item id: only what the rules wrote, what
 * the narrator wrote and the filter passed, the interpreter's checked one-line summaries of the news
 * (the notice board's, and since D-074 what a scene, an item or a rumor is about), and numbers.
 */
import { DAY_PHASES, SEASONS, dateOfHour, dayNumber, daysBetween, hourOfDay, monthOf } from '@modelora/contracts';
import type { Citizen, Founding, HourId, Place, Rules, SimulatingEngine, StoredEvent, VillageState } from '@modelora/contracts';
import type {
  DayPhase,
  PublishedAction,
  PublishedAmbient,
  PublishedCitizenProfile,
  PublishedCitizenSummary,
  PublishedHint,
  PublishedHour,
  PublishedScene,
  PublishedState,
  PublishedStoryline,
  Season,
} from '@modelora/contracts/published';
import { compareText, hashValue, InvariantError } from '@modelora/utilities';

import { Teller, fillSlots } from '../telling.ts';
import { chatterOf, outdoorPlaces } from './chatter.ts';
import { causedBy, newsOf, sceneNews } from './news.ts';
import type { Telling } from '../telling.ts';

const FESTIVE = new Set(['festival', 'founders_festival', 'feast']);
const PROFILE_EVENTS = 50;
const BIOGRAPHY_CHARS = 900;
const TEXT_CHARS = 200;

/** The part of the day an hour falls in, by the hours of `rules/calendar.json`: the latest phase that has begun. */
export function phaseOf(rules: Rules, hourId: HourId): DayPhase {
  const hour = hourOfDay(hourId);
  const begun = DAY_PHASES.filter((phase) => rules.calendar.phaseStartHour[phase] <= hour).sort((a, b) => rules.calendar.phaseStartHour[b] - rules.calendar.phaseStartHour[a]);
  // Before the first phase of the day begins, it is still night.
  return begun[0] ?? 'night';
}

export function seasonOf(rules: Rules, hourId: HourId): Season {
  const month = monthOf(dateOfHour(hourId));
  const season = SEASONS.find((candidate) => rules.calendar.seasons[candidate].includes(month));
  if (season === undefined) throw new InvariantError('no season holds this month', { month });
  return season;
}

/** Which of the four bodies the viewer draws for a citizen (10.2): fixed by the id, so stable for life. */
export function bodyVariantOf(citizenId: string): number {
  return Number.parseInt(hashValue(citizenId).slice(0, 2), 16) % 4;
}

function shownEmotion(citizen: Citizen): Pick<PublishedCitizenSummary, 'dominantEmotion' | 'emotionStrength'> {
  const { dominant, emotions } = citizen.shownMood;
  return { dominantEmotion: dominant, emotionStrength: dominant === null ? 0 : emotions[dominant] };
}

/** A storyline as the viewer shows it. A rumor's carries the name of the stranger it is about and the news behind it (D-074), while the rumor goes round. */
export function publishedStoryline(storyline: VillageState['storylines'][string], rumors: VillageState['rumors']): PublishedStoryline {
  const rumor = storyline.type === 'rumor' && storyline.anchorId !== null ? rumors[storyline.anchorId] : undefined;
  const stranger = rumor?.stranger ?? null;
  return {
    id: storyline.id,
    type: storyline.type,
    stage: storyline.stage,
    tension: storyline.tension,
    subjectIds: storyline.subjectIds,
    openedHour: storyline.openedHour,
    ...(stranger === null ? {} : { stranger: { id: stranger.id, name: stranger.name } }),
    ...(rumor === undefined ? {} : { about: rumor.summary }),
  };
}

/** `states/{hourId}`: the village as the hour begins (9.4). `state` is the state after the hour before. */
export function publishedState(input: { hourId: HourId; state: VillageState; founding: Founding; rules: Rules; simulating: SimulatingEngine }): PublishedState {
  const { hourId, state, rules } = input;
  const names = new Teller(rules, state);
  const byId = <T extends { id: string }>(a: T, b: T): number => (a.id < b.id ? -1 : 1);
  const geometryOf = (place: Place): PublishedState['places'][number]['geometry'] => (place.plotIndex === null ? null : input.simulating.describePlace(rules, place));
  return {
    hourId,
    day: Math.max(1, dayNumber(input.founding.hour, hourId)),
    weather: state.weather,
    mood: state.townMood,
    mayorId: state.mayorId,
    citizens: Object.values(state.citizens)
      .filter((citizen) => citizen.status !== 'dead')
      .sort(byId)
      .map((citizen) => ({
        id: citizen.id,
        name: citizen.displayName,
        houseId: citizen.houseId,
        job: citizen.job,
        status: citizen.status,
        residence: citizen.residence,
        bornHour: citizen.bornHour,
        position: citizen.residence === 'town' ? citizen.position : null,
        ...shownEmotion(citizen),
        bodyVariant: bodyVariantOf(citizen.id),
      })),
    houses: Object.values(state.houses)
      .sort(byId)
      .map((house) => ({ id: house.id, name: house.name, emblem: house.emblem, colour: house.colour, standing: house.standing, wealth: house.wealth })),
    places: Object.values(state.places)
      .sort(byId)
      .map((place) => ({ id: place.id, type: place.type, state: place.state, houseId: place.houseId, geometry: geometryOf(place) })),
    storylines: Object.values(state.storylines)
      .sort(byId)
      .map((storyline) => publishedStoryline(storyline, state.rumors)),
    headstones: state.graveyard.map((stone) => ({ citizenId: stone.citizenId, name: stone.name, houseId: stone.houseId, bornHour: stone.bornHour, diedHour: stone.diedHour })),
    notices: [
      ...Object.values(state.rumors)
        .sort(byId)
        .map((rumor) => ({ kind: 'rumor' as const, text: rumor.summary.slice(0, TEXT_CHARS), sinceHour: rumor.startedHour })),
      ...Object.values(state.calendarEvents)
        .sort(byId)
        .map((event) => ({ kind: 'announcement' as const, text: `${event.kind.replaceAll('_', ' ')} at ${names.placeName(event.placeId)}`.slice(0, TEXT_CHARS), sinceHour: event.startedHour })),
    ],
  };
}

/** The lines of a scene with every redaction applied (15.4). */
function redactedLines(scene: Extract<StoredEvent, { type: 'scene.narrated' }>, events: readonly StoredEvent[]): PublishedScene['lines'] {
  let lines = scene.payload.lines.map((line) => ({ speakerId: line.speakerId, text: line.text }));
  for (const event of events) {
    if (event.type !== 'moderation.redacted' || event.payload.targetEventId !== scene.id) continue;
    const { lineIndex, replacement } = event.payload;
    lines = lines.map((line, index) => (lineIndex === null || lineIndex === index ? { ...line, text: replacement } : line));
  }
  return lines;
}

/** A told scene as published. `news` is the news the village held around its hour, to say what the scene is about (D-074). */
export function publishedScene(scene: Extract<StoredEvent, { type: 'scene.narrated' }>, events: readonly StoredEvent[], news: VillageState['news']): PublishedScene {
  const { payload } = scene;
  const about = sceneNews(scene, events, news);
  return {
    id: scene.id,
    hourId: scene.hourId,
    atMinute: payload.atMinute,
    placeId: payload.placeId,
    participantIds: payload.participantIds,
    lines: redactedLines(scene, events),
    score: payload.score,
    ...(about === undefined ? {} : { about }),
  };
}

function ambientOf(after: VillageState, rules: Rules, hourId: HourId): PublishedAmbient {
  const crowds = new Map<string, number>();
  for (const citizen of Object.values(after.citizens)) {
    if (citizen.status === 'dead' || citizen.residence !== 'town' || citizen.position === null) continue;
    crowds.set(citizen.position.placeId, (crowds.get(citizen.position.placeId) ?? 0) + 1);
  }
  return {
    weather: after.weather,
    mood: after.townMood,
    phase: phaseOf(rules, hourId),
    season: seasonOf(rules, hourId),
    festival: Object.values(after.calendarEvents).some((event) => FESTIVE.has(event.kind)),
    crowds: [...crowds].sort(([a], [b]) => (a < b ? -1 : 1)).map(([placeId, count]) => ({ placeId, count })),
  };
}

type ActionEvent = Extract<StoredEvent, { type: 'action.performed' }>;
type Point = { x: number; y: number };

/** One action as the viewer plays it: `from` is where the viewer last saw the citizen. */
function publishedAction(event: ActionEvent, from: Point | null, names: Teller, rules: Rules, says: string | undefined): PublishedAction {
  const { payload } = event;
  const start = payload.path[0];
  const captions = rules.templates.captions[payload.verb];
  const caption = captions[Number.parseInt(event.id.slice(0, 8), 16) % captions.length] ?? '';
  const actor = names.nameOf(payload.citizenId);
  return {
    id: event.id,
    citizenId: payload.citizenId,
    verb: payload.verb,
    placeId: payload.placeId,
    spotId: payload.spotId,
    startMinute: payload.startMinute,
    walkMinutes: payload.walkMinutes,
    durationMinutes: payload.durationMinutes,
    path: payload.path,
    partnerId: payload.partnerId,
    // The walk begins somewhere other than where the viewer last saw them: they must be put there (10.6).
    teleport: start !== undefined && (from?.x !== start[0] || from.y !== start[1]),
    caption: fillSlots(caption, { actor, partner: names.nameOf(payload.partnerId), place: names.placeName(payload.placeId), subject: actor, house: 'a house', summary: 'something happened', day: '1', count: '1', name: actor }).slice(0, TEXT_CHARS),
    ...(says === undefined ? {} : { says }),
  };
}

/** Adds an action of the scene `sceneKey` to the hint for that scene: when it is played, where (`at`, where the action ends), how good, and who is in it. */
function addToHint(hints: Map<string, PublishedHint>, sceneKey: string, payload: ActionEvent['payload'], at: Point, sceneId: string | null): void {
  const until = Math.min(60, payload.startMinute + Math.ceil(payload.walkMinutes) + payload.durationMinutes);
  const known = hints.get(sceneKey);
  if (known === undefined) {
    hints.set(sceneKey, { fromMinute: payload.startMinute, toMinute: until, placeId: payload.placeId, x: at.x, y: at.y, score: payload.score, citizenIds: [payload.citizenId], sceneId });
    return;
  }
  known.fromMinute = Math.min(known.fromMinute, payload.startMinute);
  known.toMinute = Math.max(known.toMinute, until);
  known.score = Math.max(known.score, payload.score);
  if (!known.citizenIds.includes(payload.citizenId)) known.citizenIds.push(payload.citizenId);
}

/**
 * `hours/{hourId}`: the script of one hour (9.4). `before` is the village as the hour began and
 * `after` as it ended; `events` are everything stored for the hour, in order.
 */
export function publishedHour(input: { hourId: HourId; founding: Founding; before: VillageState; after: VillageState; events: readonly StoredEvent[]; rules: Rules }): PublishedHour {
  const { hourId, before, after, events, rules } = input;
  const names = new Teller(rules, after);
  const news = newsOf(before, after);
  const newsBehind = causedBy(news);
  const byId = new Map(events.map((event) => [event.id, event] as const));
  const where = new Map<string, Point | null>(Object.values(before.citizens).map((citizen) => [citizen.id, citizen.residence === 'town' ? citizen.position : null]));
  const sceneIdOf = new Map<string, string>();
  for (const event of events) if (event.type === 'scene.narrated') sceneIdOf.set(event.payload.sceneKey, event.id);

  const actions: PublishedAction[] = [];
  const hints = new Map<string, PublishedHint>();
  const outdoors = outdoorPlaces(rules);
  for (const event of events) {
    if (event.type !== 'action.performed') continue;
    const { payload } = event;
    const from = where.get(payload.citizenId) ?? null;
    const end = payload.path.at(-1);
    const to = end === undefined ? from : { x: end[0], y: end[1] };
    where.set(payload.citizenId, to);
    // Who speaks in a told scene says its lines there, not small talk as well.
    const told = payload.sceneKey !== null && sceneIdOf.has(payload.sceneKey);
    const says = chatterOf({ event, state: after, rules, names, told, outdoors: outdoors.has(payload.placeId) });
    actions.push(publishedAction(event, from, names, rules, says));
    const { sceneKey } = payload;
    if (sceneKey !== null && to !== null) addToHint(hints, sceneKey, payload, to, sceneIdOf.get(sceneKey) ?? null);
  }

  return {
    hourId,
    rev: 1,
    day: Math.max(1, dayNumber(input.founding.hour, hourId)),
    actions,
    scenes: events.flatMap((event) => (event.type === 'scene.narrated' ? [publishedScene(event, events, news)] : [])),
    ticker: new Teller(rules, before).tellAll(events).map(({ id, atMinute, kind, text, placeId, citizenIds }) => {
      const told = byId.get(id);
      const about = told === undefined ? undefined : newsBehind(told);
      return { id, atMinute, kind, text, placeId, citizenIds, ...(about === undefined ? {} : { about }) };
    }),
    ambient: ambientOf(after, rules, hourId),
    hints: [...hints.values()].sort((a, b) => a.fromMinute - b.fromMinute || b.score - a.score || (a.placeId < b.placeId ? -1 : 1)),
  };
}

/** The first word of a line's name: lines of one house that share it are of one family (6.2). */
const familyOf = (lineId: string): string => (lineId.split('.').at(-1) ?? lineId).split('-')[0] ?? lineId;

function biographyOf(citizen: Citizen, state: VillageState, founding: Founding, rules: Rules, names: Teller): string {
  const { biography } = rules.templates;
  const strongest = Object.entries(citizen.relationships)
    .filter(([, relationship]) => relationship.met)
    .sort(([a, x], [b, y]) => Math.abs(y.affinity) - Math.abs(x.affinity) || (a < b ? -1 : 1))[0];
  const base = { name: citizen.displayName, house: names.houseName(citizen.houseId), day: String(Math.max(1, dayNumber(founding.hour, citizen.bornHour))), place: names.placeName(citizen.workplaceId), actor: citizen.displayName, partner: 'someone', summary: 'something happened', count: '1' };
  const sentences = [
    fillSlots(citizen.parentId === null ? biography.arrived : biography.heir, { ...base, subject: names.nameOf(citizen.parentId) }),
    ...(citizen.workplaceId === null ? [] : [fillSlots(biography.job, { ...base, subject: citizen.displayName })]),
    ...(citizen.ambition === null ? [] : [fillSlots(biography.ambition[citizen.ambition.kind], { ...base, subject: names.nameOf(citizen.ambition.targetId) })]),
    ...(strongest === undefined ? [] : [fillSlots(biography.relationship[strongest[1].label], { ...base, subject: names.nameOf(strongest[0]) })]),
  ];
  return sentences.join(' ').slice(0, BIOGRAPHY_CHARS);
}

/**
 * `citizens/{id}`: one citizen's page (9.4). `earlier` are the events already on the page and
 * `tellings` what has been told since; the page keeps the newest fifty.
 */
export function citizenProfile(input: { citizen: Citizen; state: VillageState; founding: Founding; hourId: HourId; rules: Rules; earlier: PublishedCitizenProfile['events']; tellings: readonly Telling[] }): PublishedCitizenProfile {
  const { citizen, state, rules } = input;
  const names = new Teller(rules, state);
  const others = Object.values(state.citizens).filter((other) => other.id !== citizen.id);
  const fresh = input.tellings.filter((telling) => telling.citizenIds.includes(citizen.id)).map(({ id, hourId, kind, text }) => ({ id, hourId, kind, text }));
  const seen = new Set<string>();
  const events = [...fresh.toReversed(), ...input.earlier].filter((event) => !seen.has(event.id) && seen.add(event.id).size > 0).slice(0, PROFILE_EVENTS);
  return {
    id: citizen.id,
    name: citizen.displayName,
    houseId: citizen.houseId,
    houseName: names.houseName(citizen.houseId),
    job: citizen.job,
    status: citizen.status,
    residence: citizen.residence,
    bornHour: citizen.bornHour,
    diedHour: citizen.diedHour,
    ageDays: Math.max(0, daysBetween(dateOfHour(citizen.bornHour), dateOfHour(citizen.diedHour ?? input.hourId))),
    faculties: Object.entries(citizen.abilities)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([faculty, level]) => ({ faculty: faculty as keyof Citizen['abilities'], level })),
    standing: { skill: citizen.standing.skill, wealth: citizen.standing.wealth, fame: citizen.standing.fame },
    ...shownEmotion(citizen),
    ambition: citizen.ambition === null ? null : { kind: citizen.ambition.kind, progress: citizen.ambition.progress },
    family: {
      parentId: citizen.parentId,
      heirIds: others.filter((other) => other.parentId === citizen.id).map((other) => other.id).sort(compareText),
      siblingIds: others
        .filter((other) => other.houseId === citizen.houseId && other.lineId !== citizen.lineId && familyOf(other.lineId) === familyOf(citizen.lineId))
        .map((other) => other.id)
        .sort(compareText),
    },
    relationships: Object.entries(citizen.relationships)
      .filter(([, relationship]) => relationship.met)
      .sort(([a, x], [b, y]) => Math.abs(y.affinity) - Math.abs(x.affinity) || (a < b ? -1 : 1))
      .slice(0, 3)
      .map(([citizenId, relationship]) => ({ citizenId, name: names.nameOf(citizenId), label: relationship.label, affinity: relationship.affinity })),
    biography: biographyOf(citizen, state, input.founding, rules, names),
    events,
  };
}
