/**
 * Founding (MODELORA.md 6.2, DECISIONS.md D-011): the genesis state for a founding cast, built by
 * a pure function. It is stored as the first checkpoint; no founding events are written.
 */
import { STATE_SCHEMA_VERSION, WEATHERS } from '@modelora/contracts';
import type { Citizen, ModelPortrait, Place, Rules, VillageState } from '@modelora/contracts';
import { createRandom } from '@modelora/utilities/random';

import { lawsOf } from './calendar.ts';
import { createCitizen, positionAt } from './citizens.ts';
import { generateMap, hallId, quarterPlaceIds } from './map.ts';
import { SimulationError, compareText, need } from './support.ts';
import { seasonOf } from './world.ts';

/** How many plots must still be empty once the founders have their quarters (5.4). */
const EMPTY_PLOTS_AT_FOUNDING = 12;

/**
 * Builds the village as it stands at Founding Hour. The cast is given most talked-about first:
 * fame runs evenly from the top value to the bottom one, and the most famous founder is mayor.
 */
export function foundVillage(input: { cast: readonly ModelPortrait[]; rules: Rules; foundingHour: string; seed: string }): VillageState {
  const { cast, rules, foundingHour, seed } = input;
  const map = generateMap(rules.map);
  if (new Set(cast.map((portrait) => portrait.id)).size !== cast.length) throw new SimulationError('the founding cast names a model twice');

  const houseIds = [...new Set(cast.map((portrait) => portrait.houseId))].sort(compareText);
  if (houseIds.length > map.plots.length - EMPTY_PLOTS_AT_FOUNDING) {
    throw new SimulationError(`the founding cast has ${String(houseIds.length)} houses, but only ${String(map.plots.length - EMPTY_PLOTS_AT_FOUNDING)} plots may be taken at founding`);
  }

  const places: Record<string, Place> = {};
  for (const place of map.places) places[place.id] = { id: place.id, type: place.type, state: 'open', constructionStage: 4, houseId: null, plotIndex: null };
  const houses: VillageState['houses'] = {};
  houseIds.forEach((houseId, plotIndex) => {
    const style = need(rules.map.houseStyles[plotIndex % rules.map.houseStyles.length], 'a house style');
    const name = need(cast.find((portrait) => portrait.houseId === houseId), 'a founder of the house').houseName;
    houses[houseId] = {
      id: houseId,
      name,
      emblem: style.emblem,
      colour: style.colour,
      standing: rules.admission.newHouse.standing,
      wealth: rules.admission.newHouse.wealth,
      foundedHour: foundingHour,
      plotIndex,
      hallId: hallId(houseId),
      relations: {},
    };
    for (const building of quarterPlaceIds(rules.map, houseId)) {
      places[building.id] = { id: building.id, type: building.type, state: 'open', constructionStage: 4, houseId, plotIndex };
    }
  });

  const season = seasonOf(rules.calendar, foundingHour.slice(0, 10));
  let state: VillageState = {
    schemaVersion: STATE_SCHEMA_VERSION,
    clock: { hourId: foundingHour, foundingHour, day: 1, dayEventId: null },
    laws: lawsOf(rules),
    weather: createRandom(seed).fork('founding-weather').weighted(WEATHERS, (kind) => rules.calendar.weather[season][kind]),
    townMood: 'calm',
    // The most talked-about founder is the first mayor. It is known before anyone chooses an ambition.
    mayorId: cast[0]?.id ?? null,
    houses,
    citizens: {},
    institutions: {},
    places,
    news: {},
    candidates: {},
    rumors: {},
    storylines: {},
    calendarEvents: {},
    election: null,
    lastElectionDay: 0,
    graveyard: [],
    narratedPairsToday: {},
  };

  // Founders take jobs and homes in id order, each seeing those settled before them.
  const { fameTop, fameBottom } = rules.admission.foundingCast;
  const fameOf = new Map(cast.map((portrait, rank) => [portrait.id, cast.length === 1 ? fameTop : fameTop - ((fameTop - fameBottom) * rank) / (cast.length - 1)]));
  for (const portrait of [...cast].sort((a, b) => compareText(a.id, b.id))) {
    const settled: Citizen = createCitizen(portrait, { fame: need(fameOf.get(portrait.id), 'founder fame'), hourId: foundingHour, position: null }, state, rules, map);
    state = { ...state, citizens: { ...state.citizens, [settled.id]: settled } };
  }

  // Everyone wakes up at home, and housemates already know each other as kin.
  const { kinAffinity, kinTrust } = rules.behavior.relationships;
  const citizens: Record<string, Citizen> = {};
  for (const citizen of Object.values(state.citizens)) {
    const relationships: Citizen['relationships'] = {};
    for (const other of Object.values(state.citizens)) {
      if (other.id !== citizen.id && other.houseId === citizen.houseId) relationships[other.id] = { affinity: kinAffinity, trust: kinTrust, label: 'kin', met: true };
    }
    const position = citizen.homeId === null ? null : positionAt(state, rules, map, citizen.homeId, 'bed');
    citizens[citizen.id] = { ...citizen, relationships, position };
  }
  return { ...state, citizens };
}
