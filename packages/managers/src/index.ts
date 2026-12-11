/**
 * @modelora/managers: the three managers of the Town System (MODELORA.md 4.1). A manager holds the
 * order of the steps of one use case. Managers never import each other: they hand off through the
 * event log (R2).
 */
import type { BroadcastChain, LiveAnHourChain, ReflectTheWorldChain } from '@modelora/contracts';

import { broadcastManager } from './broadcast/index.ts';
import type { BroadcastSettings } from './broadcast/index.ts';
import { newsManager } from './news/index.ts';
import type { NewsSettings } from './news/index.ts';
import { townManager } from './town/index.ts';
import type { TownSettings } from './town/index.ts';

export { broadcastManager, newsManager, townManager };
export type { BroadcastSettings, NewsSettings, TownSettings };
export { REDACTED_LINE } from './broadcast/index.ts';
export { SOAK_BANDS, soak, soakFailures } from './soak/index.ts';
export type { SoakReport, SoakSettings } from './soak/index.ts';

/**
 * The three manager factories, typed by the use-case chains of `contracts/trace.ts` (4.3): given
 * its settings, each is built from the parts of its chain and from nothing else.
 */
export const MANAGER_FACTORIES = { news: newsManager, town: townManager, broadcast: broadcastManager } satisfies {
  news: (settings: NewsSettings) => ReflectTheWorldChain['manager'];
  town: (settings: TownSettings) => LiveAnHourChain['manager'];
  broadcast: (settings: BroadcastSettings) => BroadcastChain['manager'];
};
