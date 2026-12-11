/**
 * @modelora/engines: the three engines of the Town System (MODELORA.md 4.1). An engine
 * encapsulates how an activity is performed. Engines never import each other (R3).
 */
export { SimulationError, applyEvent, createSimulatingEngine, fold, foundVillage, generateMap, hashState, placeGeometry, simulateHour, skipTime } from './simulating/index.ts';
export type { PlaceGeometry, TownMap, TownSpot } from './simulating/index.ts';
export { chooseFoundingCast, classifyId, createInterpretingEngine, loudnessOf, parseCatalogId, portraitOf, viewOf } from './interpreting/index.ts';
export { createNarratingEngine, filterLine, templateLines } from './narrating/index.ts';

import type { LiveAnHourChain, ReflectTheWorldChain } from '@modelora/contracts';

import { createInterpretingEngine as interpreting } from './interpreting/index.ts';
import { createNarratingEngine as narrating } from './narrating/index.ts';
import { createSimulatingEngine as simulating } from './simulating/index.ts';

/**
 * The three engine factories, typed by the use-case chains of `contracts/trace.ts` (4.3): a
 * factory that reached for an access outside its chain would not compile.
 */
export const ENGINE_FACTORIES = { interpreting, simulating, narrating } satisfies {
  interpreting: ReflectTheWorldChain['engine'];
  simulating: LiveAnHourChain['simulating'];
  narrating: LiveAnHourChain['narrating'];
};
