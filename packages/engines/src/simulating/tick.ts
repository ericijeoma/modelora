/**
 * One tick in progress: the state so far, the events so far, and the one way to add an event.
 *
 * `emit` builds the envelope and folds the event into the working state at once. The state the
 * engine returns is therefore the fold of the events it returns, by construction (P2).
 */
import { EVENT_SCHEMA_VERSION, dateOfHour, dayNumber, hourOfDay, mayHaveNoCause, townTime } from '@modelora/contracts';
import type { Citizen, EventType, NewEvent, NewEventOf, PayloadOf, PlaceType, Rules, Tile, Verb, VillageState } from '@modelora/contracts';
import { createRandom, hashValue } from '@modelora/utilities/random';
import type { Random } from '@modelora/utilities/random';

import { advanceClock, applyEvent } from './fold.ts';
import { generateMap, placeGeometry } from './map.ts';
import type { PlaceGeometry, TownMap, TownSpot } from './map.ts';
import { SimulationError, need } from './support.ts';
import { residentsByHome, townsfolkOf } from './world.ts';

/** One scene candidate: a group of actions at one place and time that could be narrated. */
export type SceneDraft = {
  sceneKey: string;
  placeId: string;
  verb: Verb;
  atMinute: number;
  participantIds: string[];
  loudness: number;
  score: number;
  /** The news the scene is about, when it is about news. */
  signalId: string | null;
  causes: string[];
};

/**
 * The kinds of event that cannot change who lives in town or which bed is whose. They are nearly
 * all of an hour's events, so what a tick has worked out about homes is kept across them.
 */
const LEAVES_HOMES_ALONE: ReadonlySet<EventType> = new Set<EventType>(['action.performed', 'mood.changed', 'relationship.changed', 'memory.formed', 'gossip.spread', 'citizen.standing_changed']);

export class Tick {
  #state: VillageState;
  readonly events: NewEvent[] = [];
  readonly rules: Rules;
  readonly hourId: string;
  readonly map: TownMap;
  readonly random: Random;
  /** 0 to 23. */
  readonly hour: number;
  readonly date: string;
  /** The town day number of this hour. */
  readonly day: number;
  /** True once this tick has opened a new town day. */
  dayStarted = false;
  /** Scene candidates gathered while the hour is simulated (7.8). */
  readonly scenes: SceneDraft[] = [];
  /** Storylines whose stage changed in this tick, for the scene score (7.8). */
  readonly stageChanges = new Set<string>();
  /** Citizens admitted in this tick. They are never the ones moved out to make room. */
  readonly admitted = new Set<string>();
  readonly #geometry = new Map<string, PlaceGeometry>();
  readonly #beds = new Map<string, { homeId: string | null; bed: { placeId: string; spot: TownSpot } }>();
  #residents: Map<string, string[]> | null = null;
  #townIds: string[] | null = null;
  #townsfolk: { of: VillageState['citizens']; list: Citizen[] } | null = null;

  constructor(state: VillageState, rules: Rules, hourId: string, seed: string) {
    this.#state = advanceClock(state, hourId);
    this.rules = rules;
    this.hourId = hourId;
    this.map = generateMap(rules.map);
    this.random = createRandom(seed);
    this.hour = hourOfDay(hourId);
    this.date = dateOfHour(hourId);
    this.day = dayNumber(state.clock.foundingHour, hourId);
  }

  /** Appends an event at a minute of this hour and folds it into the working state. */
  emit<T extends EventType>(type: T, payload: PayloadOf<T>, options: { causes: readonly string[]; minute?: number }): NewEventOf<T> {
    const causes = [...new Set(options.causes)];
    const event = {
      id: hashValue([this.hourId, type, payload, this.events.length]),
      hourId: this.hourId,
      at: townTime(this.hourId, options.minute ?? 0),
      type,
      schemaVersion: EVENT_SCHEMA_VERSION,
      rulesVersion: this.rules.version,
      causes,
      payload,
    } as NewEventOf<T>;
    if (causes.length === 0 && !mayHaveNoCause(event)) throw new SimulationError(`a ${type} event needs a cause`);
    this.events.push(event as NewEvent);
    this.#state = applyEvent(this.#state, event as NewEvent);
    if (!LEAVES_HOMES_ALONE.has(type)) this.#forgetHomes();
    return event;
  }

  /** The village as it stands, every event of the tick so far folded in. */
  get state(): VillageState {
    return this.#state;
  }

  /** Replacing the state by hand, as tests do, also drops what the tick had worked out from the old one. */
  set state(state: VillageState) {
    this.#state = state;
    this.#forgetHomes();
  }

  #forgetHomes(): void {
    this.#townIds = null;
    this.#residents = null;
    this.#beds.clear();
  }

  /** The cause of changes that come from time passing: today's `calendar.day_started`. */
  get dayCause(): string {
    return need(this.state.clock.dayEventId, 'the day event: the calendar step must run first');
  }

  citizen(id: string): Citizen {
    const citizen = this.state.citizens[id];
    if (citizen === undefined) throw new SimulationError(`missing citizen "${id}"`);
    return citizen;
  }

  /** Citizens who are simulated in detail, in id order. */
  townsfolk(): Citizen[] {
    const citizens = this.state.citizens;
    if (this.#townsfolk?.of === citizens) return this.#townsfolk.list;
    this.#townIds ??= townsfolkOf(this.state).map((citizen) => citizen.id);
    const list = this.#townIds.map((id) => this.citizen(id));
    this.#townsfolk = { of: citizens, list };
    return list;
  }

  geometry(placeId: string): PlaceGeometry {
    const known = this.#geometry.get(placeId);
    if (known !== undefined) return known;
    const geometry = placeGeometry(this.rules.map, this.map, need(this.state.places[placeId], `place "${placeId}"`));
    this.#geometry.set(placeId, geometry);
    return geometry;
  }

  spot(placeId: string, spotId: string): TownSpot {
    return need(
      this.geometry(placeId).spots.find((spot) => spot.id === spotId),
      `spot "${spotId}" of "${placeId}"`,
    );
  }

  /** The id of the fixed place of a type, for example the square. */
  fixedPlace(type: PlaceType): string {
    return need(
      this.map.places.find((place) => place.type === type),
      `a fixed place of type "${type}"`,
    ).id;
  }

  /** The bed of a citizen: their share of the beds of their home, by id order of its residents. */
  bed(citizen: Citizen): { placeId: string; spot: TownSpot } {
    const known = this.#beds.get(citizen.id);
    if (known?.homeId === citizen.homeId) return known.bed;
    const bed = this.#bedOf(citizen);
    this.#beds.set(citizen.id, { homeId: citizen.homeId, bed });
    return bed;
  }

  #bedOf(citizen: Citizen): { placeId: string; spot: TownSpot } {
    if (citizen.homeId === null) {
      // A citizen whose house has no quarter lodges at the tavern.
      const tavern = this.fixedPlace('tavern');
      return { placeId: tavern, spot: need(this.geometry(tavern).spots.find((spot) => spot.kind === 'seat'), 'a seat in the tavern') };
    }
    const placeId = citizen.homeId;
    const beds = this.geometry(placeId).spots.filter((spot) => spot.kind === 'bed');
    this.#residents ??= residentsByHome(this.state);
    const residents = this.#residents.get(placeId) ?? [];
    const spot = need(beds[Math.max(0, residents.indexOf(citizen.id)) % Math.max(1, beds.length)], `a bed in "${placeId}"`);
    return { placeId, spot };
  }

  /** Where a citizen is. A citizen in town with no recorded position is at home in bed. */
  whereabouts(citizen: Citizen): { placeId: string; spotId: string; tile: Tile; known: boolean } {
    if (citizen.position !== null) {
      const { placeId, spotId, x, y } = citizen.position;
      return { placeId, spotId, tile: [x, y], known: true };
    }
    const { placeId, spot } = this.bed(citizen);
    return { placeId, spotId: spot.id, tile: [spot.x, spot.y], known: false };
  }
}
