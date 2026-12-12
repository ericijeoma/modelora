/**
 * What makes a citizen: temperament, abilities, job, home and ambition (MODELORA.md 5.2, 5.5, 5.6, 5.8).
 * Every function here is a pure reading of the rules and the state.
 */
import { AMBITIONS, AMBITION_METRICS, BOUNDS, EMOTIONS, FACULTIES, JOBS, STANDINGS, TRAITS } from '@modelora/contracts';
import type {
  Abilities,
  Ambition,
  AmbitionMetric,
  AmbitionState,
  Citizen,
  Emotions,
  FeaturesRules,
  Job,
  MapRules,
  ModelPortrait,
  Position,
  Rules,
  Standing,
  Temperament,
  TemperamentRules,
  VillageState,
} from '@modelora/contracts';
import { createRandom } from '@modelora/utilities/random';

import { isInTown } from './fold.ts';
import { placeGeometry, quarterPlaceIds } from './map.ts';
import type { TownMap } from './map.ts';
import { clamp, compareText, need, round2, sortedKeys } from './support.ts';

const NEUTRAL_TRAIT = 0.5;

/** Temperament: a hash of the citizen id blended with the bias of the house. Fixed for life (5.2). */
export function temperamentOf(citizenId: string, houseId: string, rules: TemperamentRules): Temperament {
  const own = createRandom(`temperament:${citizenId}`);
  const bias = rules.houses[houseId];
  const traits = {} as Temperament;
  for (const trait of TRAITS) {
    const fromId = own.fork(trait).next();
    const blended = (1 - rules.houseBlend) * fromId + rules.houseBlend * (bias?.[trait] ?? NEUTRAL_TRAIT);
    traits[trait] = Math.round(clamp(blended, BOUNDS.trait.min, BOUNDS.trait.max) * 1000) / 1000;
  }
  return traits;
}

/** Whether a capability key is on the list of keys that are not faculties. A trailing `*` matches any ending. */
export function isIgnoredCapability(capability: string, features: FeaturesRules): boolean {
  return features.ignore.some((pattern) => (pattern.endsWith('*') ? capability.startsWith(pattern.slice(0, -1)) : capability === pattern));
}

/** The faculties a set of capabilities grants, and the capabilities the feature table has no row for (5.5). */
export function abilitiesFor(capabilities: readonly string[], features: FeaturesRules): { abilities: Abilities; unmapped: string[] } {
  const abilities: Abilities = {};
  const unmapped: string[] = [];
  for (const capability of capabilities) {
    const rows = features.rows.filter((row) => row.capability === capability);
    for (const row of rows) abilities[row.faculty] = Math.max(abilities[row.faculty] ?? 0, row.level);
    if (rows.length === 0 && !isIgnoredCapability(capability, features)) unmapped.push(capability);
  }
  return { abilities, unmapped: unmapped.toSorted(compareText) };
}

function abilityLevels(abilities: Abilities): number {
  return FACULTIES.reduce((sum, faculty) => sum + (abilities[faculty] ?? 0), 0);
}

/** How well a job suits a citizen (5.6). */
export function jobScore(job: Job, abilities: Abilities, standing: Standing, rules: Rules): number {
  const rule = rules.jobs.jobs[job];
  let score = rule.base;
  for (const faculty of FACULTIES) score += (rule.abilities[faculty] ?? 0) * (abilities[faculty] ?? 0);
  for (const field of STANDINGS) score += ((rule.standing[field] ?? 0) * standing[field]) / 100;
  return score;
}

export type Employment = { job: Job; workplaceId: string; workSpotId: string };

/**
 * The highest-scoring job with a free workplace (5.6). Jobs that score the same are taken in the
 * order of the job list. Null when every position in the village is filled.
 */
export function chooseJob(
  citizen: { id: string; abilities: Abilities; standing: Standing },
  state: VillageState,
  rules: Rules,
  map: TownMap,
): Employment | null {
  const others = sortedKeys(state.citizens)
    .map((id) => need(state.citizens[id], 'citizen'))
    .filter((other) => other.id !== citizen.id && isInTown(other));
  const ranked = JOBS.map((job, order) => ({ job, order, score: jobScore(job, citizen.abilities, citizen.standing, rules) })).sort(
    (a, b) => b.score - a.score || a.order - b.order,
  );
  for (const { job } of ranked) {
    const rule = rules.jobs.jobs[job];
    if (others.filter((other) => other.job === job).length >= rule.positions) continue;
    const workplace = map.places.find((place) => place.type === rule.workplace);
    if (workplace === undefined) continue;
    const taken = new Set(others.filter((other) => other.workplaceId === workplace.id).map((other) => other.workSpotId));
    const spot = workplace.spots.find((candidate) => candidate.kind === 'work' && !taken.has(candidate.id));
    if (spot !== undefined) return { job, workplaceId: workplace.id, workSpotId: spot.id };
  }
  return null;
}

/** The home of a house with the fewest residents. Null when the house has no quarter. */
export function chooseHome(houseId: string, state: VillageState, mapRules: MapRules): string | null {
  const homes = quarterPlaceIds(mapRules, houseId)
    .filter((place) => place.type === 'home' && place.id in state.places)
    .map((place) => place.id);
  const residents = (homeId: string): number => Object.values(state.citizens).filter((citizen) => citizen.homeId === homeId && citizen.status !== 'dead').length;
  let best: string | null = null;
  for (const homeId of homes) if (best === null || residents(homeId) < residents(best)) best = homeId;
  return best;
}

/** The numbers an ambition's progress is measured from (5.8). */
export function ambitionMetrics(citizen: Citizen, targetId: string | null, state: VillageState): Record<AmbitionMetric, number> {
  const target = targetId === null ? undefined : state.citizens[targetId];
  const friends = Object.values(citizen.relationships).filter((relationship) => relationship.label === 'friend' || relationship.label === 'close_friend').length;
  return {
    fame: citizen.standing.fame,
    skill: citizen.standing.skill,
    hoursWorked: citizen.tallies.hoursWorked,
    contestsWon: citizen.tallies.contestsWon,
    customerLead: target === undefined ? 0 : Math.max(0, citizen.tallies.customersYesterday - target.tallies.customersYesterday),
    friends,
    visitsMade: citizen.tallies.visitsMade,
    placesVisited: citizen.tallies.placesVisited.length,
    thingsStudied: citizen.tallies.thingsStudied,
    houseStanding: state.houses[citizen.houseId]?.standing ?? 0,
    isMayor: state.mayorId === citizen.id ? 1 : 0,
  };
}

export function ambitionProgress(citizen: Citizen, ambition: { kind: Ambition; targetId: string | null }, state: VillageState, rules: Rules): number {
  const metrics = ambitionMetrics(citizen, ambition.targetId, state);
  const weights = rules.behavior.ambitions[ambition.kind].progress;
  let progress = 0;
  for (const metric of AMBITION_METRICS) progress += (weights[metric] ?? 0) * metrics[metric];
  return clamp(round2(progress), BOUNDS.progress.min, BOUNDS.progress.max);
}

/** The same-job citizen to outdo: the one just ahead in fame, or failing that the closest behind. */
export function chooseRival(citizen: Citizen, state: VillageState): string | null {
  if (citizen.job === null) return null;
  const rivals = sortedKeys(state.citizens)
    .map((id) => need(state.citizens[id], 'citizen'))
    .filter((other) => other.id !== citizen.id && isInTown(other) && other.job === citizen.job);
  const rank = (other: Citizen): [number, number] => [other.standing.fame >= citizen.standing.fame ? 0 : 1, Math.abs(other.standing.fame - citizen.standing.fame)];
  rivals.sort((a, b) => rank(a)[0] - rank(b)[0] || rank(a)[1] - rank(b)[1]);
  return rivals[0]?.id ?? null;
}

/** Why an ambition cannot be held by a citizen right now. Null when it can. */
export function ambitionObstacle(citizen: Citizen, kind: Ambition, targetId: string | null, state: VillageState, rules: Rules): string | null {
  switch (kind) {
    case 'become_mayor':
      return null;
    case 'outdo_a_rival': {
      const target = targetId === null ? undefined : state.citizens[targetId];
      return target !== undefined && isInTown(target) && target.job === citizen.job && citizen.job !== null ? null : 'no rival';
    }
    case 'restore_the_house':
      return (state.houses[citizen.houseId]?.standing ?? 0) < rules.admission.newHouse.standing ? null : 'the house stands well';
    case 'master_the_craft':
    case 'be_loved':
    case 'see_everything':
      return null;
  }
}

/** How well an ambition fits a citizen (5.8): its base, plus its weights on their traits and standing. */
function ambitionFit(citizen: Citizen, rule: Rules['behavior']['ambitions'][Ambition]): number {
  let fit = rule.base;
  for (const trait of TRAITS) fit += (rule.traits[trait] ?? 0) * citizen.temperament[trait];
  for (const field of STANDINGS) fit += ((rule.standing[field] ?? 0) * citizen.standing[field]) / 100;
  return fit;
}

/**
 * The ambition that fits a citizen best by temperament and standing (5.8), among those they can
 * hold and have not already fulfilled. Null when none is left.
 */
export function chooseAmbition(citizen: Citizen, state: VillageState, rules: Rules, exclude: Ambition | null = null): AmbitionState | null {
  let best: { ambition: AmbitionState; fit: number } | null = null;
  for (const kind of AMBITIONS) {
    if (kind === exclude) continue;
    const targetId = kind === 'outdo_a_rival' ? chooseRival(citizen, state) : null;
    if (ambitionObstacle(citizen, kind, targetId, state, rules) !== null) continue;
    const progress = ambitionProgress(citizen, { kind, targetId }, state, rules);
    if (progress >= BOUNDS.progress.max) continue;
    const fit = ambitionFit(citizen, rules.behavior.ambitions[kind]);
    if (best === null || fit > best.fit) best = { ambition: { kind, progress, targetId }, fit };
  }
  return best?.ambition ?? null;
}

const NO_EMOTIONS: Emotions = Object.fromEntries(EMOTIONS.map((emotion) => [emotion, 0])) as Emotions;

/**
 * A new citizen from a model's portrait: sheet filled in, job and home found, ambition chosen.
 * The state is the village they join; it is only read.
 */
export function createCitizen(
  portrait: ModelPortrait,
  details: { fame: number; hourId: string; position: Position | null },
  state: VillageState,
  rules: Rules,
  map: TownMap,
): Citizen {
  const { abilities, unmapped } = abilitiesFor(portrait.capabilities, rules.features);
  const { newcomer } = rules.admission;
  const standing: Standing = {
    skill: clamp(round2(newcomer.skillBase + newcomer.skillPerAbilityLevel * abilityLevels(abilities)), BOUNDS.standing.min, BOUNDS.standing.max),
    wealth: clamp(round2(newcomer.wealthBase + newcomer.wealthPerPriceLevel * portrait.priceLevel), BOUNDS.standing.min, BOUNDS.standing.max),
    fame: clamp(round2(details.fame), BOUNDS.standing.min, BOUNDS.standing.max),
  };
  const employment = chooseJob({ id: portrait.id, abilities, standing }, state, rules, map);
  const citizen: Citizen = {
    id: portrait.id,
    displayName: portrait.displayName,
    houseId: portrait.houseId,
    lineId: portrait.lineId,
    generation: portrait.generation,
    parentId: portrait.parentId !== null && portrait.parentId in state.citizens ? portrait.parentId : null,
    bornHour: details.hourId,
    diedHour: null,
    status: 'alive',
    residence: 'town',
    illness: null,
    standing,
    abilities,
    capabilities: [...portrait.capabilities],
    unmappedCapabilities: unmapped,
    job: employment?.job ?? null,
    workplaceId: employment?.workplaceId ?? null,
    workSpotId: employment?.workSpotId ?? null,
    priceLevel: portrait.priceLevel,
    homeId: chooseHome(portrait.houseId, state, rules.map),
    temperament: temperamentOf(portrait.id, portrait.houseId, rules.temperament),
    needs: { ...rules.behavior.needs.start },
    emotions: { ...NO_EMOTIONS },
    shownMood: { dominant: null, emotions: { ...NO_EMOTIONS } },
    relationships: {},
    memories: [],
    ambition: null,
    knowledge: [],
    position: details.position,
    tallies: {
      hoursWorked: 0,
      contestsWon: 0,
      visitsMade: 0,
      thingsStudied: 0,
      placesVisited: [],
      customersToday: 0,
      customersYesterday: 0,
      streaks: [],
    },
  };
  return { ...citizen, ambition: chooseAmbition(citizen, state, rules) };
}

/** The tile of a spot of a place of the state, for placing a citizen. */
export function positionAt(state: VillageState, rules: Rules, map: TownMap, placeId: string, spotKind: string): Position {
  const geometry = placeGeometry(rules.map, map, need(state.places[placeId], `place "${placeId}"`));
  const spot = need(geometry.spots.find((candidate) => candidate.kind === spotKind) ?? geometry.spots[0], `a spot in "${placeId}"`);
  return { placeId, spotId: spot.id, x: spot.x, y: spot.y };
}
