/**
 * The Simulating engine (MODELORA.md 7): a pure function from a state, the signals due, the rules,
 * an hour and a seed to the events of that hour.
 *
 *   simulateHour(state, signals, rules, hourId, seed) -> events[]
 *   nextState = fold(state, events)
 *
 * It imports only `contracts` and the seeded random helper, reads no clock, and performs no input
 * or output (R4). The same inputs always give byte-identical output (P1).
 */
import { hoursBetween, nextHour, townTime, EVENT_SCHEMA_VERSION } from '@modelora/contracts';
import type { DueSignal, NewEventOf, Rules, SimulatingEngine, SimulationResult, VillageState } from '@modelora/contracts';
import { hashValue } from '@modelora/utilities/random';

import { runActions } from './actions.ts';
import { fillVacancies, updateAmbitions, updateRelationshipLabels, updateShownMoods, updateTownMood } from './aftermath.ts';
import { runCalendar } from './calendar.ts';
import { applyEvent, fold, hashState } from './fold.ts';
import { foundVillage } from './found.ts';
import { generateMap, placeGeometry } from './map.ts';
import { buildScenes } from './scenes.ts';
import { runSignals } from './signals.ts';
import { gainTension, openEmergentStorylines, runStorylineClock } from './storylines.ts';
import { SimulationError, need } from './support.ts';
import { Tick } from './tick.ts';

/** One tick, in the order of Section 7.1. */
export function simulateHour(state: VillageState, signals: readonly DueSignal[], rules: Rules, hourId: string, seed: string): SimulationResult {
  if (hoursBetween(state.clock.hourId, hourId) < 0) throw new SimulationError(`cannot simulate ${hourId}: the village is already at ${state.clock.hourId}`);
  const tick = new Tick(state, rules, hourId, seed);

  runCalendar(tick); // step 1
  runSignals(tick, signals); // steps 2 to 4
  if (tick.dayStarted) {
    fillVacancies(tick);
    openEmergentStorylines(tick);
  }
  runStorylineClock(tick); // step 9, the part that depends on time (step 5 happened when the clock advanced)
  const before = tick.events.length;
  runActions(tick); // steps 6 and 7
  updateRelationshipLabels(tick); // step 8
  gainTension(tick, tick.events.slice(before)); // step 9, the part that depends on what citizens did
  updateAmbitions(tick);
  updateShownMoods(tick);
  updateTownMood(tick); // step 10

  // The state returned is the fold of the events returned (P2). With no events, nothing happened.
  return { events: tick.events, state: tick.events.length === 0 ? state : tick.state, scenes: buildScenes(tick) }; // step 11
}

/** The long sleep (7.9): the event that covers a gap, to be written as the first event of the resuming tick. */
export function skipTime(state: VillageState, rules: Rules, toHour: string): NewEventOf<'world.time_skipped'> {
  const hours = hoursBetween(state.clock.hourId, toHour) - 1;
  if (hours < 1) throw new SimulationError(`there is no gap to skip between ${state.clock.hourId} and ${toHour}`);
  const cause = need(state.clock.dayEventId, 'a first tick: time cannot be skipped before the village has lived an hour');
  const payload = { fromHour: nextHour(state.clock.hourId), toHour, hours };
  return {
    id: hashValue([toHour, 'world.time_skipped', payload, 'skip']),
    hourId: toHour,
    at: townTime(toHour, 0),
    type: 'world.time_skipped',
    schemaVersion: EVENT_SCHEMA_VERSION,
    rulesVersion: rules.version,
    causes: [cause],
    payload,
  };
}

/** The Simulating engine. It is constructed from nothing: it holds no resource (R4, R5). */
export function createSimulatingEngine(): SimulatingEngine {
  return {
    simulateHour: (state, signals, rules, hourId, seed) => simulateHour(state, signals, rules, hourId, seed),
    applyEvent,
    fold,
    foundVillage,
    skipTime,
    hashState,
    describeMap: (rules) => {
      const { width, height, tilesPerMinute, rows, places, mainStreet } = generateMap(rules.map);
      return { width, height, tilesPerMinute, rows, places, mainStreet };
    },
    describePlace: (rules, place) => placeGeometry(rules.map, generateMap(rules.map), place),
  };
}

export { applyEvent, fold, foundVillage, hashState, generateMap, placeGeometry };
export type { PlaceGeometry, TownMap, TownSpot } from './map.ts';
export { SimulationError } from './support.ts';
