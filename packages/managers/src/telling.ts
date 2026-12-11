/**
 * Rule-written sentences for the things worth telling: the ticker of an hour, the happenings of a
 * day, and the history on a citizen's page. Every sentence is a template of `rules/templates.json`
 * with names put in; nothing here is written by a model, and no headline is ever quoted.
 */
import { TICKER_EVENT_TYPES } from '@modelora/contracts';
import type { HourId, NewEvent, NewEventOf, Place, Rules, VillageState } from '@modelora/contracts';
import { InvariantError } from '@modelora/utilities';

export type TickerType = (typeof TICKER_EVENT_TYPES)[number];

/** One thing worth telling, as a sentence. */
export type Telling = {
  /** The id of the event it tells of. */
  id: string;
  hourId: HourId;
  atMinute: number;
  kind: TickerType;
  text: string;
  placeId: string | null;
  citizenIds: string[];
};

type Slots = Partial<Record<'subject' | 'house' | 'place' | 'count' | 'name', string>>;
type Told = { slots: Slots; placeId?: string | null; citizenIds?: string[] };

const SOMEONE = 'someone';
const SLOT = /\{([a-z]+)\}/g;

/** A template with its slots filled. A slot the caller gave no value for is a bug in the caller. */
export function fillSlots(template: string, slots: Readonly<Record<string, string | undefined>>): string {
  return template.replace(SLOT, (_mark, slot: string) => {
    const value = slots[slot];
    if (value === undefined) throw new InvariantError('a template uses a slot that was given no value', { slot, template });
    return value;
  });
}

/** The minute of the hour an event happened at. */
export function minuteOf(event: Pick<NewEvent, 'at'>): number {
  return Number(event.at.slice(14, 16));
}

const readable = (id: string): string => id.replaceAll(/[-_]/g, ' ');

/** A readable name for a place, the same way the engine names one in a caption. */
export function placeNameOf(place: Pick<Place, 'id' | 'type'>, houseName: string | null): string {
  if (houseName !== null) return place.type === 'house_hall' ? `the hall of ${houseName}` : `a home of ${houseName}`;
  return `the ${readable(place.id)}`;
}

const isTickerType = (type: NewEvent['type']): type is TickerType => (TICKER_EVENT_TYPES as readonly string[]).includes(type);

/** The order in which the happenings of a day are worth telling, most notable first. */
const NOTABLE: readonly TickerType[] = [
  'citizen.died',
  'citizen.arrived',
  'citizen.heir_born',
  'election.decided',
  'house.founded',
  'rumor.resolved',
  'citizen.fell_ill',
  'citizen.recovered',
  'world.time_skipped',
  'election.called',
  'citizen.ability_gained',
  'citizen.ability_lost',
  'storyline.closed',
  'registry.moved_to_outskirts',
  'town.mood_changed',
  'calendar.event_started',
  'storyline.opened',
  'rumor.started',
  'citizen.job_changed',
  'citizen.updated',
  'rumor.faded',
];

/**
 * Tells events in the order they happened. It starts from the village as it was before the first
 * of them, and learns from each event the names later ones will need: a newcomer, a new house, a
 * storyline that has just opened.
 */
export class Teller {
  readonly #rules: Rules;
  readonly #names = new Map<string, string>();
  readonly #houses = new Map<string, string>();
  readonly #places = new Map<string, Place>();
  readonly #storylines = new Map<string, readonly string[]>();

  constructor(rules: Rules, state: VillageState) {
    this.#rules = rules;
    for (const candidate of Object.values(state.candidates)) this.#names.set(candidate.portrait.id, candidate.portrait.displayName);
    for (const rumor of Object.values(state.rumors)) if (rumor.stranger !== null) this.#names.set(rumor.stranger.id, rumor.stranger.name);
    for (const citizen of Object.values(state.citizens)) this.#names.set(citizen.id, citizen.displayName);
    for (const house of Object.values(state.houses)) this.#houses.set(house.id, house.name);
    for (const place of Object.values(state.places)) this.#places.set(place.id, place);
    for (const storyline of Object.values(state.storylines)) this.#storylines.set(storyline.id, storyline.subjectIds);
  }

  /** The name of a citizen, a house, or someone the village has only heard of. */
  nameOf(id: string | null): string {
    if (id === null) return SOMEONE;
    return this.#names.get(id) ?? this.#houses.get(id) ?? SOMEONE;
  }

  houseName(houseId: string | null): string {
    return (houseId === null ? undefined : this.#houses.get(houseId)) ?? 'a house';
  }

  placeName(placeId: string | null): string {
    const place = placeId === null ? undefined : this.#places.get(placeId);
    if (place === undefined) return 'the village';
    return placeNameOf(place, place.houseId === null ? null : this.houseName(place.houseId));
  }

  #subjects(ids: readonly string[]): string {
    const names = ids.map((id) => this.nameOf(id)).filter((name) => name !== SOMEONE);
    return names.length === 0 ? SOMEONE : names.join(' and ');
  }

  readonly #tellers: { [T in TickerType]: (event: NewEventOf<T>) => Told } = {
    'citizen.arrived': ({ payload }) => {
      this.#names.set(payload.citizen.id, payload.citizen.displayName);
      return { slots: { subject: payload.citizen.displayName, house: this.houseName(payload.citizen.houseId) }, citizenIds: [payload.citizen.id] };
    },
    'citizen.heir_born': ({ payload }) => {
      this.#names.set(payload.citizen.id, payload.citizen.displayName);
      return { slots: { subject: payload.citizen.displayName, house: this.houseName(payload.citizen.houseId) }, citizenIds: [payload.citizen.id, payload.parentId] };
    },
    'citizen.updated': ({ payload }) => {
      this.#names.set(payload.citizenId, payload.displayName);
      return { slots: { subject: payload.displayName }, placeId: payload.placeId, citizenIds: [payload.citizenId] };
    },
    'citizen.ability_gained': ({ payload }) => ({ slots: { subject: this.nameOf(payload.citizenId) }, placeId: payload.placeId, citizenIds: [payload.citizenId] }),
    'citizen.ability_lost': ({ payload }) => ({ slots: { subject: this.nameOf(payload.citizenId) }, placeId: payload.placeId, citizenIds: [payload.citizenId] }),
    'citizen.fell_ill': ({ payload }) => ({ slots: { subject: this.nameOf(payload.citizenId) }, citizenIds: [payload.citizenId] }),
    'citizen.recovered': ({ payload }) => ({ slots: { subject: this.nameOf(payload.citizenId) }, citizenIds: [payload.citizenId] }),
    'citizen.died': ({ payload }) => ({ slots: { subject: this.nameOf(payload.citizenId) }, citizenIds: [payload.citizenId] }),
    'citizen.job_changed': ({ payload }) => ({ slots: { subject: this.nameOf(payload.citizenId) }, placeId: payload.workplaceId, citizenIds: [payload.citizenId] }),
    'house.founded': ({ payload }) => {
      this.#houses.set(payload.house.id, payload.house.name);
      return { slots: { house: payload.house.name } };
    },
    'house.standing_changed': ({ payload }) => ({ slots: { house: this.houseName(payload.houseId) } }),
    'place.construction_advanced': ({ payload }) => {
      this.#places.set(payload.place.id, payload.place);
      return { slots: { place: this.placeName(payload.place.id) }, placeId: payload.place.id };
    },
    'rumor.started': ({ payload }) => {
      if (payload.rumor.stranger !== null) this.#names.set(payload.rumor.stranger.id, payload.rumor.stranger.name);
      return { slots: {}, placeId: payload.placeId };
    },
    'rumor.resolved': ({ payload }) => ({ slots: { subject: this.nameOf(payload.citizenId) }, citizenIds: [payload.citizenId] }),
    'rumor.faded': () => ({ slots: {} }),
    'storyline.opened': ({ payload }) => {
      this.#storylines.set(payload.storyline.id, payload.storyline.subjectIds);
      return { slots: { subject: this.#subjects(payload.storyline.subjectIds) }, citizenIds: payload.storyline.subjectIds.filter((id) => this.#names.has(id)) };
    },
    'storyline.closed': ({ payload }) => {
      const subjects = this.#storylines.get(payload.storylineId) ?? [];
      return { slots: { subject: this.#subjects(subjects) }, citizenIds: subjects.filter((id) => this.#names.has(id)) };
    },
    'election.called': ({ payload }) => ({ slots: { count: String(payload.candidateIds.length) }, citizenIds: payload.candidateIds }),
    'election.decided': ({ payload }) => ({ slots: { subject: this.nameOf(payload.winnerId) }, citizenIds: [payload.winnerId] }),
    'calendar.event_started': ({ payload }) => ({
      slots: { name: `${readable(payload.kind).charAt(0).toUpperCase()}${readable(payload.kind).slice(1)}`, place: this.placeName(payload.placeId) },
      placeId: payload.placeId,
      citizenIds: payload.subjectIds.filter((id) => this.#names.has(id)),
    }),
    'weather.changed': ({ payload }) => ({ slots: { name: payload.weather } }),
    'town.mood_changed': ({ payload }) => ({ slots: { name: payload.mood } }),
    'world.time_skipped': ({ payload }) => ({ slots: { count: String(payload.hours) } }),
    'registry.moved_to_outskirts': ({ payload }) => ({ slots: { subject: this.nameOf(payload.citizenId) }, citizenIds: [payload.citizenId] }),
  };

  /** The sentence for an event, or null for an event that is not told on the ticker. */
  tell(event: NewEvent): Telling | null {
    if (!isTickerType(event.type)) return null;
    const kind = event.type;
    const teller = this.#tellers[kind] as (told: NewEvent) => Told;
    const told = teller(event);
    return {
      id: event.id,
      hourId: event.hourId,
      atMinute: minuteOf(event),
      kind,
      text: fillSlots(this.#rules.templates.ticker[kind], told.slots).slice(0, 200),
      placeId: told.placeId ?? null,
      citizenIds: [...new Set(told.citizenIds ?? [])],
    };
  }

  /** Tells every event of a list that is worth telling, in order. */
  tellAll(events: readonly NewEvent[]): Telling[] {
    return events.flatMap((event) => this.tell(event) ?? []);
  }
}

/** The happenings of a day for its episode (5.9): the most notable first, then in the order they happened. */
export function happeningsOf(tellings: readonly Telling[], limit: number): string[] {
  return tellings
    .map((telling, index) => ({ telling, index, rank: NOTABLE.indexOf(telling.kind) }))
    .filter((entry) => entry.rank >= 0)
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .slice(0, limit)
    .map((entry) => entry.telling.text);
}
