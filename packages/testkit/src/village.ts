/**
 * A small village to test with: the shipped rules, a cast of made-up models, and helpers that do
 * what the managers do around the Simulating engine (receive signals, run hours).
 */
import { EVENT_SCHEMA_VERSION, addHours, townTime } from '@modelora/contracts';
import type { CatalogEntry, DueSignal, FeedItem, ModelPortrait, NewEvent, NewEventOf, Rules, Signal, SimulationResult, VillageState } from '@modelora/contracts';
import { applyEvent, foundVillage, simulateHour } from '@modelora/engines';
import { FakeFeeds } from '@modelora/resource-access';
import { hashValue, loadRules } from '@modelora/utilities';

import { readRepoJson, repoPath } from './repo.ts';

let cachedRules: Rules | undefined;

/** The rules shipped in `rules/`, loaded once. Treat as read-only. */
export function shippedRules(): Rules {
  cachedRules ??= loadRules(repoPath('rules'));
  return cachedRules;
}

/** A deep copy of the shipped rules with changes applied, and a version of its own. */
export function rulesWith(change: (rules: Rules) => void): Rules {
  const copy = structuredClone(shippedRules());
  change(copy);
  return { ...copy, version: hashValue(copy) };
}

const HOUSES = [
  ['oakhouse', 'Oakhouse'],
  ['riverhall', 'Riverhall'],
  ['stonegate', 'Stonegate'],
  ['windmere', 'Windmere'],
] as const;
const LINES = ['ember', 'flint', 'wren', 'moss', 'slate', 'heron', 'birch', 'tarn', 'gale'] as const;
const CAPABILITY_SETS = [
  ['base:chat'],
  ['base:chat', 'in:image'],
  ['base:chat', 'param:tools'],
  ['base:chat', 'param:reasoning', 'ctx:long'],
  ['base:chat', 'out:image', 'in:image'],
  ['base:chat', 'in:audio', 'out:audio'],
  ['base:chat', 'param:web_search_options'],
  ['base:chat', 'param:tools', 'param:parallel_tool_calls'],
] as const;

/** A portrait of a made-up model. Names, houses and abilities vary with the index, always the same way. */
export function castMember(index: number, overrides: Partial<ModelPortrait> = {}): ModelPortrait {
  const [houseId, houseName] = HOUSES[index % HOUSES.length] ?? HOUSES[0];
  const line = LINES[Math.floor(index / HOUSES.length) % LINES.length] ?? LINES[0];
  const generation = String(1 + Math.floor(index / (HOUSES.length * LINES.length)));
  return {
    id: `${houseId}.${line}.${generation}`,
    houseId,
    houseName,
    lineId: `${houseId}.${line}`,
    generation,
    displayName: `${line.charAt(0).toUpperCase()}${line.slice(1)} ${generation}`,
    parentId: null,
    capabilities: [...(CAPABILITY_SETS[index % CAPABILITY_SETS.length] ?? CAPABILITY_SETS[0])],
    contextLength: 200_000,
    priceLevel: (index * 17) % 100,
    createdAt: 1_796_000_000 + index,
    ...overrides,
  };
}

/** A founding cast of made-up models in four houses, most talked-about first. */
export function sampleCast(size: number): ModelPortrait[] {
  return Array.from({ length: size }, (_unused, index) => castMember(index));
}

export const VILLAGE_FOUNDING_HOUR = '2026-12-10T12';
export const VILLAGE_SEED = 'test-village';

/** A village at its Founding Hour. */
export function foundedVillage(size = 8, options: { rules?: Rules; foundingHour?: string; seed?: string } = {}): VillageState {
  return foundVillage({
    cast: sampleCast(size),
    rules: options.rules ?? shippedRules(),
    foundingHour: options.foundingHour ?? VILLAGE_FOUNDING_HOUR,
    seed: options.seed ?? VILLAGE_SEED,
  });
}

/** The seed of an hour, as the Town manager derives it (7). */
export function hourSeed(foundingSeed: string, hourId: string): string {
  return hashValue([foundingSeed, hourId]);
}

/** The `signal.received` event the News manager would append for a signal due at an hour. */
export function receivedEvent(signal: Signal, applyAt: string, rules: Rules = shippedRules()): NewEventOf<'signal.received'> {
  const payload = { signal, applyAt };
  return {
    id: hashValue(['signal.received', signal.id, signal.revision, applyAt]),
    hourId: signal.observedHour,
    at: townTime(signal.observedHour, 0),
    type: 'signal.received',
    schemaVersion: EVENT_SCHEMA_VERSION,
    rulesVersion: rules.version,
    causes: [],
    payload,
  };
}

/** Folds the arrival of signals into a state, and gives them back as the engine wants them. */
export function receive(state: VillageState, signals: readonly Signal[], applyAt: string, rules: Rules = shippedRules()): { state: VillageState; due: DueSignal[]; events: NewEvent[] } {
  let current = state;
  const due: DueSignal[] = [];
  const events: NewEvent[] = [];
  for (const signal of signals) {
    const event = receivedEvent(signal, applyAt, rules);
    current = applyEvent(current, event);
    due.push({ signal, eventId: event.id });
    events.push(event);
  }
  return { state: current, due, events };
}

export type VillageRun = { state: VillageState; events: NewEvent[]; hours: { hourId: string; result: SimulationResult }[] };

/**
 * Lives a number of hours, starting with the hour after the state's clock (or at the founding
 * hour for a village that has never ticked). `signalsAt` gives the signals due in an hour.
 */
export function liveHours(
  state: VillageState,
  hours: number,
  options: { rules?: Rules; seed?: string; signalsAt?: (hourId: string) => Signal[] } = {},
): VillageRun {
  const rules = options.rules ?? shippedRules();
  const seed = options.seed ?? VILLAGE_SEED;
  let current = state;
  const events: NewEvent[] = [];
  const lived: VillageRun['hours'] = [];
  let hourId = state.clock.dayEventId === null ? state.clock.hourId : addHours(state.clock.hourId, 1);
  for (let count = 0; count < hours; count += 1) {
    const arrived = receive(current, options.signalsAt?.(hourId) ?? [], hourId, rules);
    events.push(...arrived.events);
    const result = simulateHour(arrived.state, arrived.due, rules, hourId, hourSeed(seed, hourId));
    events.push(...result.events);
    lived.push({ hourId, result });
    current = result.state;
    hourId = addHours(hourId, 1);
  }
  return { state: current, events, hours: lived };
}

const SAVED_AT = new Date('2026-12-10T12:00:00.000Z');

function savedFeeds(): FakeFeeds {
  return FakeFeeds.fromSavedResponses({
    catalogSourceId: 'openrouter',
    catalog: readRepoJson('scenarios/fixtures/openrouter-models.json'),
    headlineSourceId: 'hackernews',
    search: readRepoJson('scenarios/fixtures/hn-search.json'),
    fetchedAt: SAVED_AT,
  });
}

/** The saved real model catalog, parsed by the real parser (474 entries). */
export async function savedCatalog(): Promise<CatalogEntry[]> {
  return (await savedFeeds().fetchCatalog('openrouter', SAVED_AT)).items;
}

/** The saved real headline search, parsed by the real parser. */
export async function savedHeadlines(): Promise<FeedItem[]> {
  return (await savedFeeds().fetchHeadlines('hackernews', { terms: ['Claude'], since: new Date(0), now: SAVED_AT })).items;
}
