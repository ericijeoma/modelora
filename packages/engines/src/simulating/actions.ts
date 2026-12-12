/**
 * Steps 6 and 7 of a tick (MODELORA.md 7.4, 7.5): each citizen, in id order, chooses and schedules
 * one to three actions for the hour; citizens who meet talk, and gossip spreads.
 *
 * A citizen's actions never overlap, each lasts at least ten minutes, each targets an existing
 * spot, and walking is inserted before an action at a different place (P6).
 */
import { EMOTIONS, NEEDS, VERBS } from '@modelora/contracts';
import type { CalendarEvent, Citizen, DayPhase, Effects, Emotion, Need, PlaceType, Rules, SpotKind, Tile, Verb } from '@modelora/contracts';

import { setStanding } from './happenings.ts';
import { cornerPathSteps, corners, shortestPath, walkDistance } from './map.ts';
import type { TownSpot } from './map.ts';
import { feel, gossipToShare, slots, tell } from './news.ts';
import { sceneFor } from './scenes.ts';
import { compareText, fillTemplate, need, round2, sortedKeys } from './support.ts';
import type { Tick } from './tick.ts';
import { calendarEventsOf, dayPhase, isUsable, perPart, placeIdsOf, placeName, storylinesOf } from './world.ts';

const HOUR_MINUTES = 60;
/** What the partner of an action does: the same, except that someone visited simply talks. */
const PARTNER_VERB: Partial<Record<Verb, Verb>> = { visit: 'talk' };
/** Verbs that people gathered at one place perform as one scene. */
const GROUP_VERBS: ReadonlySet<Verb> = new Set(['celebrate', 'mourn', 'protest']);
/** Verbs an ill citizen may choose (7.4). They may also receive a visit. */
const ILL_VERBS: ReadonlySet<Verb> = new Set(['rest', 'talk']);
const FESTIVE: ReadonlySet<CalendarEvent['kind']> = new Set(['festival', 'founders_festival', 'feast', 'birthday']);
const SOLEMN: ReadonlySet<CalendarEvent['kind']> = new Set(['funeral', 'vigil']);

/** The calendar events a verb is also held at: a celebration at a festival, a mourning at a funeral. */
function occasionsOf(verb: string): ReadonlySet<CalendarEvent['kind']> | null {
  if (verb === 'celebrate') return FESTIVE;
  if (verb === 'mourn') return SOLEMN;
  return null;
}

type Plan = { freeAt: number; tile: Tile; placeId: string; spotId: string; known: boolean; actions: number };

type Candidate = {
  verb: Verb;
  placeId: string;
  spot: TownSpot;
  partnerId: string | null;
  partnerSpot: TownSpot | null;
  steps: number;
  partnerSteps: number;
  /** The minute the walking starts for whoever sets out first. */
  start: number;
  /** Minutes left for the verb itself once everyone has arrived. */
  room: number;
  utility: number;
};

/** `usage`: how many actions were placed at each spot this hour, by place and then by spot. */
type Schedule = { plans: Map<string, Plan>; usage: Map<string, Map<string, number>> };

function events(tick: Tick): CalendarEvent[] {
  return calendarEventsOf(tick.state);
}

/** Whether a citizen has reason to take part in a calendar event about someone. */
function caresAbout(citizen: Citizen, tick: Tick, subjectIds: readonly string[]): boolean {
  if (subjectIds.length === 0) return true;
  return subjectIds.some((id) => {
    const subject = tick.state.citizens[id];
    return id === citizen.id || subject?.houseId === citizen.houseId || (citizen.relationships[id]?.affinity ?? 0) > 0;
  });
}

/** Whether doing a verb at a place, perhaps with a partner, answers an event on the calendar (7.4). */
export function fitsCalendar(tick: Tick, citizen: Citizen, verb: Verb, placeId: string, partnerId: string | null): boolean {
  return events(tick).some((event) => {
    switch (event.kind) {
      case 'market_day':
        return verb === 'trade' && placeId === event.placeId;
      case 'rest_day':
        return verb === 'walk' || verb === 'visit';
      case 'founders_festival':
      case 'festival':
      case 'feast':
        return verb === 'celebrate' && placeId === event.placeId;
      case 'birthday':
        return verb === 'celebrate' && placeId === event.placeId && caresAbout(citizen, tick, event.subjectIds);
      case 'funeral':
      case 'vigil':
        return verb === 'mourn' && placeId === event.placeId && (caresAbout(citizen, tick, event.subjectIds) || citizen.emotions.grief > 0);
      case 'election':
        return (verb === 'talk' || verb === 'perform') && placeId === event.placeId;
      case 'contest':
        return (verb === 'compete' || verb === 'perform') && placeId === event.placeId;
      case 'introductions':
        return verb === 'talk' && (event.subjectIds.includes(citizen.id) || (partnerId !== null && event.subjectIds.includes(partnerId)));
    }
  });
}

/** Whether a verb can be done at this hour of the day, by the rules of 5.3 and 7.6. */
export function verbAllowedNow(tick: Tick, verb: Verb, placeId: string, phase: DayPhase): boolean {
  const rule = tick.rules.behavior.verbs[verb];
  if (rule.moods.length > 0 && !rule.moods.includes(tick.state.townMood)) return false;
  if (rule.phases.includes(phase)) return true;
  // Night-time exceptions: the tavern stays lively until its hour, and vigils, festivals and unrest keep people up.
  const place = tick.state.places[placeId];
  if (place?.type === 'tavern' && tick.hour < tick.rules.calendar.tavernUntilHour && tick.hour >= tick.rules.calendar.phaseStartHour.night) {
    return verb === 'talk' || verb === 'celebrate' || verb === 'perform';
  }
  if (verb === 'mourn') return events(tick).some((event) => SOLEMN.has(event.kind) && event.placeId === placeId);
  if (verb === 'celebrate') return events(tick).some((event) => FESTIVE.has(event.kind) && event.placeId === placeId);
  return verb === 'protest' && tick.state.townMood === 'unrest';
}

function noteUse(schedule: Schedule, placeId: string, spotId: string): void {
  const used = schedule.usage.get(placeId) ?? new Map<string, number>();
  used.set(spotId, (used.get(spotId) ?? 0) + 1);
  schedule.usage.set(placeId, used);
}

/** The least used spot of the wanted kinds at a place this hour; the first listed among equals. */
function pickSpot(tick: Tick, schedule: Schedule, placeId: string, kinds: readonly SpotKind[]): TownSpot | null {
  const used = schedule.usage.get(placeId);
  let best: TownSpot | null = null;
  let bestUse = Infinity;
  for (const spot of tick.geometry(placeId).spots) {
    if (!kinds.includes(spot.kind)) continue;
    const use = used?.get(spot.id) ?? 0;
    // Nothing is used less than not at all, so the first free spot listed is the one.
    if (use === 0) return spot;
    if (use < bestUse) {
      best = spot;
      bestUse = use;
    }
  }
  return best;
}

/**
 * The places of some types that a member of a house may use. Every citizen asks this for every
 * verb, every hour, and the answer changes only when a place does: it is kept per list of types
 * (the lists are those of the rules) and per house, for as long as the places stay as they are.
 */
const placesByTypes = perPart(
  (state) => state.places,
  () => new Map<readonly PlaceType[], Map<string, string[]>>(),
);

function placesOfTypes(tick: Tick, types: readonly PlaceType[], ownHouseId: string): string[] {
  const byTypes = placesByTypes(tick.state);
  const byHouse = byTypes.get(types) ?? new Map<string, string[]>();
  byTypes.set(types, byHouse);
  let places = byHouse.get(ownHouseId);
  if (places === undefined) {
    places = placeIdsOf(tick.state).filter((id) => {
      const place = need(tick.state.places[id], 'place');
      if (types.length > 0 && !types.includes(place.type)) return false;
      // The halls and homes of other houses are for visits only.
      return place.houseId === null || place.houseId === ownHouseId;
    });
    byHouse.set(ownHouseId, places);
  }
  return places;
}

function sharesStoryline(tick: Tick, citizenId: string, otherId: string): boolean {
  return storylinesOf(tick.state, citizenId).some((storyline) => storyline.subjectIds.includes(otherId));
}

/** Everyone an introduction on the calendar is for. */
const introducedOf = perPart(
  (state) => state.calendarEvents,
  (events) => new Set(Object.values(events).flatMap((event) => (event.kind === 'introductions' ? event.subjectIds : []))),
);

/** How many hours in a row the citizen has done this verb at this spot, counting only a streak still running. */
export function runningStreak(citizen: Citizen, verb: Verb, placeId: string, spotId: string): number {
  return citizen.tallies.streaks.find((streak) => streak.verb === verb && streak.placeId === placeId && streak.spotId === spotId)?.hours ?? 0;
}

/** Customers a worker serves (5.6): by fame, price, town mood, time worked, and a more famous rival in the same job. */
export function customersServed(tick: Tick, worker: Citizen, minutes: number): number {
  const { economy } = tick.rules.jobs;
  const outdone = tick.townsfolk().some((other) => other.id !== worker.id && other.job === worker.job && other.status === 'alive' && other.standing.fame > worker.standing.fame);
  const flow =
    economy.customersAtFullFame *
    (worker.standing.fame / 100) *
    (1 / (1 + (economy.priceSensitivity * worker.priceLevel) / 100)) *
    tick.rules.behavior.townMood.customerFactor[tick.state.townMood] *
    (minutes / HOUR_MINUTES) *
    (outdone ? 1 - economy.rivalShare : 1);
  return Math.round(flow);
}

type Pull = { needs: { name: Need; weight: number; satisfies: number }[]; moods: { emotion: Emotion; bias: number }[] };

/** For each verb, the needs it answers and the emotions that favour it: the terms of 7.4 that are not zero. */
const pullsOf = (() => {
  const known = new WeakMap<Rules['behavior'], Record<Verb, Pull>>();
  return (behavior: Rules['behavior']): Record<Verb, Pull> => {
    let pulls = known.get(behavior);
    if (pulls === undefined) {
      pulls = Object.fromEntries(
        VERBS.map((verb) => [
          verb,
          {
            needs: NEEDS.flatMap((name) => ((behavior.verbs[verb].satisfies[name] ?? 0) === 0 ? [] : [{ name, weight: behavior.needs.weight[name], satisfies: behavior.verbs[verb].satisfies[name] ?? 0 }])),
            moods: EMOTIONS.flatMap((emotion) => ((behavior.moodBias[emotion][verb] ?? 0) === 0 ? [] : [{ emotion, bias: behavior.moodBias[emotion][verb] ?? 0 }])),
          },
        ]),
      ) as Record<Verb, Pull>;
      known.set(behavior, pulls);
    }
    return pulls;
  };
})();

/** The utility of a candidate action for a citizen (7.4). */
export function utilityOf(tick: Tick, citizen: Citizen, option: { verb: Verb; placeId: string; spotId: string; partnerId: string | null; steps: number }): number {
  const { behavior, calendar } = tick.rules;
  const rule = behavior.verbs[option.verb];
  let utility = rule.base;
  const pull = pullsOf(behavior)[option.verb];
  for (const { name, weight, satisfies } of pull.needs) utility += weight * ((100 - citizen.needs[name]) / 100) * satisfies;
  for (const { emotion, bias } of pull.moods) utility += (bias * citizen.emotions[emotion]) / 100;

  const { choice } = behavior;
  const ambition = citizen.ambition;
  if (ambition !== null && behavior.ambitions[ambition.kind].verbs.includes(option.verb)) utility += choice.ambitionBonus;
  if (option.verb === 'work' && citizen.job !== null) {
    const hours = tick.rules.jobs.jobs[citizen.job];
    if (tick.hour >= hours.startHour && tick.hour < hours.endHour) {
      const restDay = events(tick).some((event) => event.kind === 'rest_day') ? calendar.restDayWorkFactor : 1;
      const mourning = tick.state.townMood === 'mourning' ? behavior.townMood.mourningWorkFactor : 1;
      utility += choice.jobScheduleBonus * restDay * mourning;
    }
  }
  if (fitsCalendar(tick, citizen, option.verb, option.placeId, option.partnerId)) utility += choice.calendarBonus;
  if (option.partnerId !== null && sharesStoryline(tick, citizen.id, option.partnerId)) utility += choice.storylineBonus;
  if (option.verb === 'celebrate' && tick.state.townMood === 'festive') utility += choice.festiveCelebrateBonus;
  utility -= choice.walkingCostPerTile * option.steps;
  utility -= choice.repetitionPenalty * runningStreak(citizen, option.verb, option.placeId, option.spotId);
  return utility;
}

/** A cheap sign that two citizens have something to tell each other: they have not heard the same things. */
function hasNews(citizen: Citizen, other: Citizen): boolean {
  return citizen.knowledge.length !== other.knowledge.length || citizen.knowledge.at(-1) !== other.knowledge.at(-1);
}

/** The verbs that are done with a partner one seeks out (7.4). */
type PartnerVerb = 'talk' | 'argue' | 'compete' | 'visit';

/**
 * The partner a citizen would seek for each verb that needs one, among those still free this hour:
 * the one with the most appeal, and the first in id order among equals. A verb nobody suits is absent.
 * Everyone is weighed once for all four verbs, because this is asked for every citizen, every round.
 */
function partnersFor(tick: Tick, citizen: Citizen, pool: readonly Citizen[]): Partial<Record<PartnerVerb, Citizen>> {
  const { relationships } = tick.rules.behavior;
  const here = tick.whereabouts(citizen).placeId;
  const introduced = introducedOf(tick.state);
  const inStory = new Set(storylinesOf(tick.state, citizen.id).flatMap((storyline) => storyline.subjectIds));
  const visitable = tick.rules.behavior.verbs.visit.places;
  const best: Partial<Record<PartnerVerb, { other: Citizen; appeal: number }>> = {};
  const offer = (verb: PartnerVerb, other: Citizen, appeal: number): void => {
    const known = best[verb];
    if (known === undefined || appeal > known.appeal) best[verb] = { other, appeal };
  };
  for (const other of pool) {
    const affinity = citizen.relationships[other.id]?.affinity ?? 0;
    const story = inStory.has(other.id) ? 1 : 0;
    const where = other.position?.placeId ?? tick.whereabouts(other).placeId;
    const near = where === here ? 1 : 0;
    // The ill may be talked with and visited, but are left out of quarrels and contests.
    const well = other.status === 'alive';

    if (affinity > relationships.enemyAt) offer('talk', other, (introduced.has(other.id) ? 3 : 0) + 2 * story + near + affinity / 100 + (hasNews(citizen, other) ? 0.5 : 0));
    if (well && (affinity < 0 || story === 1)) offer('argue', other, -affinity / 100 + story + near / 2);
    if (well && citizen.job !== null && other.job === citizen.job) {
      offer('compete', other, (citizen.ambition?.targetId === other.id ? 2 : 0) + story - Math.abs(other.standing.fame - citizen.standing.fame) / 100);
    }
    const welcome = other.status === 'ill' || affinity >= relationships.friendAt || other.houseId === citizen.houseId;
    const placeType = tick.state.places[where]?.type;
    if (welcome && placeType !== undefined && visitable.includes(placeType)) offer('visit', other, (other.status === 'ill' ? 2 : 0) + story + affinity / 100);
  }
  return { ...(best.talk && { talk: best.talk.other }), ...(best.argue && { argue: best.argue.other }), ...(best.compete && { compete: best.compete.other }), ...(best.visit && { visit: best.visit.other }) };
}

const isPartnerVerb = (verb: Verb): verb is PartnerVerb => verb === 'talk' || verb === 'argue' || verb === 'compete' || verb === 'visit';

/** Places where something is still going up (5.4), in id order. */
const buildingSitesOf = perPart(
  (state) => state.places,
  (places) => sortedKeys(places).filter((id) => need(places[id], 'place').constructionStage < 4),
);

/** Where a pair meets: where the partner is if the verb can be done there, else the square. */
function meetingPlace(tick: Tick, verb: Verb, partner: Citizen): string {
  const rule = tick.rules.behavior.verbs[verb];
  const placeId = tick.whereabouts(partner).placeId;
  const place = need(tick.state.places[placeId], `place "${placeId}"`);
  const suits = (rule.places.length === 0 || rule.places.includes(place.type)) && isUsable(place) && tick.geometry(placeId).spots.some((spot) => rule.spots.includes(spot.kind));
  // A home is no place for a talk or a quarrel: only a visit goes there.
  return suits && (verb === 'visit' || place.type !== 'home') ? placeId : tick.fixedPlace('square');
}

/** Every action a citizen could take next, each with its utility. */
function candidatesFor(tick: Tick, citizen: Citizen, schedule: Schedule, phase: DayPhase): Candidate[] {
  const plan = need(schedule.plans.get(citizen.id), 'plan');
  const { behavior } = tick.rules;
  const speed = tick.map.tilesPerMinute;
  const options: Candidate[] = [];
  const maxActions = behavior.choice.maxActionsPerHour;
  const pool = tick
    .townsfolk()
    .filter((other) => other.id !== citizen.id && need(schedule.plans.get(other.id), 'plan').actions < maxActions);

  const consider = (verb: Verb, placeId: string, spot: TownSpot | null, partner: Citizen | null): void => {
    if (spot === null) return;
    const rule = behavior.verbs[verb];
    const steps = walkDistance(tick.map, plan.tile, [spot.x, spot.y]);
    if (steps === null) return;
    let start = plan.freeAt;
    let partnerSpot: TownSpot | null = null;
    let partnerSteps = 0;
    if (partner !== null) {
      const partnerPlan = need(schedule.plans.get(partner.id), 'plan');
      const partnerRule = behavior.verbs[PARTNER_VERB[verb] ?? verb];
      // A partner already standing at a suitable spot of the place stays there.
      const standing = partnerPlan.placeId === placeId ? tick.geometry(placeId).spots.find((candidate) => candidate.id === partnerPlan.spotId && partnerRule.spots.includes(candidate.kind) && candidate.id !== spot.id) : undefined;
      partnerSpot = standing ?? tick.geometry(placeId).spots.find((candidate) => partnerRule.spots.includes(candidate.kind) && candidate.id !== spot.id) ?? spot;
      // The stabiliser of 7.7 holds for both of a pair: nobody is kept at one thing in one spot hour after hour.
      if (runningStreak(partner, PARTNER_VERB[verb] ?? verb, placeId, partnerSpot.id) >= behavior.stabilisers.maxSameActionHours) return;
      const walk = walkDistance(tick.map, partnerPlan.tile, [partnerSpot.x, partnerSpot.y]);
      if (walk === null) return;
      partnerSteps = walk;
      start = Math.max(start, partnerPlan.freeAt);
    }
    const walking = Math.max(Math.ceil(steps / speed), Math.ceil(partnerSteps / speed));
    const room = HOUR_MINUTES - start - walking;
    if (room < rule.minMinutes) return;
    const sleeping = verb === 'rest' && spot.kind === 'bed';
    if (!sleeping && runningStreak(citizen, verb, placeId, spot.id) >= behavior.stabilisers.maxSameActionHours) return;
    options.push({
      verb,
      placeId,
      spot,
      partnerId: partner?.id ?? null,
      partnerSpot,
      steps,
      partnerSteps,
      start,
      room,
      utility: utilityOf(tick, citizen, { verb, placeId, spotId: spot.id, partnerId: partner?.id ?? null, steps }),
    });
  };

  const ill = citizen.status === 'ill';
  let partners: Partial<Record<PartnerVerb, Citizen>> | undefined;
  for (const verb of VERBS) {
    const rule = behavior.verbs[verb];
    if (!rule.selectable || (ill && !ILL_VERBS.has(verb))) continue;

    if (verb === 'rest') {
      // The retiring lie in the infirmary; everyone else has a bed at home.
      const sickbed = citizen.illness?.cause === 'retirement' ? pickSpot(tick, schedule, tick.fixedPlace('infirmary'), ['bed']) : null;
      const bed = tick.bed(citizen);
      if (sickbed !== null) consider(verb, tick.fixedPlace('infirmary'), sickbed, null);
      else consider(verb, bed.placeId, bed.spot, null);
      if (phase !== 'night' && !ill) {
        const here = need(tick.state.places[plan.placeId], 'place');
        if (isUsable(here)) consider(verb, plan.placeId, pickSpot(tick, schedule, plan.placeId, ['seat']), null);
      }
      continue;
    }
    if (verb === 'work') {
      const workplace = citizen.workplaceId === null ? undefined : tick.state.places[citizen.workplaceId];
      if (citizen.job === null || citizen.workSpotId === null || workplace === undefined || !isUsable(workplace)) continue;
      const hours = tick.rules.jobs.jobs[citizen.job];
      if (tick.hour < hours.startHour || tick.hour >= hours.endHour || !verbAllowedNow(tick, verb, workplace.id, phase)) continue;
      consider(verb, workplace.id, tick.spot(workplace.id, citizen.workSpotId), null);
      continue;
    }
    if (rule.partner === 'required') {
      // Out of its hours a verb done in company is possible only as talk in the tavern, before it closes.
      if (!rule.phases.includes(phase) && !(verb === 'talk' && tick.hour < tick.rules.calendar.tavernUntilHour && tick.hour >= tick.rules.calendar.phaseStartHour.night)) continue;
      partners ??= partnersFor(tick, citizen, pool);
      const partner = isPartnerVerb(verb) ? partners[verb] : undefined;
      if (partner === undefined) continue;
      const placeId = meetingPlace(tick, verb, partner);
      if (!verbAllowedNow(tick, verb, placeId, phase)) continue;
      consider(verb, placeId, pickSpot(tick, schedule, placeId, rule.spots), partner);
      continue;
    }
    if (verb === 'build') {
      // Building work exists only where something is going up (5.4).
      for (const placeId of buildingSitesOf(tick.state)) {
        if (verbAllowedNow(tick, verb, placeId, phase)) consider(verb, placeId, pickSpot(tick, schedule, placeId, rule.spots), null);
      }
      continue;
    }
    // A celebration or a mourning is also held where the calendar puts one.
    const occasions = occasionsOf(verb);
    const eventPlaces = events(tick).flatMap((event) => (occasions?.has(event.kind) === true && event.placeId !== null ? [event.placeId] : []));
    const usual = placesOfTypes(tick, rule.places, citizen.houseId);
    for (const placeId of eventPlaces.length === 0 ? usual : new Set([...usual, ...eventPlaces])) {
      const place = need(tick.state.places[placeId], 'place');
      if (!isUsable(place) || !verbAllowedNow(tick, verb, placeId, phase)) continue;
      consider(verb, placeId, pickSpot(tick, schedule, placeId, rule.spots), null);
    }
  }
  return options;
}

/** Seeded softmax over the best few candidates (7.4). */
export function chooseAmong<T extends { utility: number }>(options: readonly T[], key: (option: T) => string, tick: Tick, label: string): T | null {
  const { topK, temperature } = tick.rules.behavior.choice;
  const ranked = [...options].sort((a, b) => b.utility - a.utility || compareText(key(a), key(b))).slice(0, topK);
  const best = ranked[0];
  if (best === undefined) return null;
  return tick.random.fork(label).weighted(ranked, (option) => Math.exp((option.utility - best.utility) / temperature));
}

/** A gain or loss of affinity, smaller the further the relationship already leans that way. */
export function temperedAffinity(current: number, change: number): number {
  const lean = change > 0 ? Math.max(0, current) : Math.max(0, -current);
  return round2(change * (1 - lean / 100));
}

function needEffects(citizenId: string, verb: Verb, minutes: number, tick: Tick): Effects['needs'] {
  const rule = tick.rules.behavior.verbs[verb];
  return NEEDS.filter((name) => (rule.satisfies[name] ?? 0) !== 0).map((name) => ({ citizenId, need: name, delta: round2(((rule.satisfies[name] ?? 0) * minutes) / 10) }));
}

function walkOf(tick: Tick, plan: Plan, spot: TownSpot): { path: Tile[]; walkMinutes: number; whole: number } {
  const full = shortestPath(tick.map, plan.tile, [spot.x, spot.y]);
  // Someone with no recorded position starts from their bed, so the walk always says where they stand.
  const path = full.length === 1 && plan.known ? [] : corners(full);
  const steps = cornerPathSteps(path);
  return { path, walkMinutes: round2(steps / tick.map.tilesPerMinute), whole: Math.ceil(steps / tick.map.tilesPerMinute) };
}

function perform(tick: Tick, citizen: Citizen, chosen: Candidate, schedule: Schedule, round: number): void {
  const { behavior, appraisal } = tick.rules;
  const rule = behavior.verbs[chosen.verb];
  const plan = need(schedule.plans.get(citizen.id), 'plan');
  const luck = tick.random.fork(`action:${citizen.id}:${String(round)}`);
  const longest = Math.min(rule.maxMinutes, chosen.room);
  const sleeping = chosen.verb === 'rest' && chosen.spot.kind === 'bed';
  const minutes = sleeping ? longest : luck.int(rule.minMinutes, longest);
  const walk = walkOf(tick, plan, chosen.spot);

  const partner = chosen.partnerId === null ? null : tick.citizen(chosen.partnerId);
  const partnerPlan = partner === null ? null : need(schedule.plans.get(partner.id), 'plan');
  const partnerWalk = partnerPlan === null || chosen.partnerSpot === null ? null : walkOf(tick, partnerPlan, chosen.partnerSpot);
  const meet = chosen.start + Math.max(walk.whole, partnerWalk?.whole ?? 0);
  const firstMeeting = partner !== null && citizen.relationships[partner.id]?.met !== true;

  const effects: Effects = { needs: needEffects(citizen.id, chosen.verb, minutes, tick), emotions: [], relations: [] };
  let customers = 0;
  if (chosen.verb === 'work') {
    customers = customersServed(tick, citizen, minutes);
    const { incomePerCustomer, respectPerCustomer } = tick.rules.jobs.economy;
    if (customers > 0) {
      effects.needs.push({ citizenId: citizen.id, need: 'income', delta: round2(incomePerCustomer * customers) }, { citizenId: citizen.id, need: 'respect', delta: round2(respectPerCustomer * customers) });
    }
  }

  let winnerId: string | null = null;
  if (partner !== null) {
    const kin = partner.houseId === citizen.houseId;
    for (const [from, to] of [[citizen, partner], [partner, citizen]] as const) {
      const known = from.relationships[to.id];
      const firstAffinity = kin ? behavior.relationships.kinAffinity : 0;
      const firstTrust = kin ? behavior.relationships.kinTrust : behavior.relationships.startTrust;
      const welcome = known?.met === true ? { affinity: 0, trust: 0 } : { affinity: firstAffinity, trust: firstTrust - (known?.trust ?? 0) };
      effects.relations.push({
        fromId: from.id,
        toId: to.id,
        affinity: round2(welcome.affinity + temperedAffinity((known?.affinity ?? 0) + welcome.affinity, rule.affinity)),
        trust: round2(welcome.trust + rule.trust),
      });
    }
    if (chosen.verb === 'argue') effects.emotions.push({ citizenId: partner.id, emotion: 'anger', delta: appraisal.anger.arguedWith });
    if (chosen.verb === 'compete') {
      const own = citizen.standing.skill + luck.float(0, behavior.contest.luck);
      const theirs = partner.standing.skill + luck.float(0, behavior.contest.luck);
      const loser = own >= theirs ? partner : citizen;
      winnerId = own >= theirs ? citizen.id : partner.id;
      effects.emotions.push({ citizenId: loser.id, emotion: 'anger', delta: appraisal.anger.lostContest });
      effects.relations.push({ fromId: loser.id, toId: winnerId, affinity: -appraisal.anger.affinityLoss, trust: 0 });
    }
  }

  const shared = partner === null || (chosen.verb !== 'talk' && chosen.verb !== 'visit') ? [] : [...gossipToShare(tick, citizen.id, partner.id), ...gossipToShare(tick, partner.id, citizen.id)];
  const loudest = [...shared].sort((a, b) => b.loudness - a.loudness || compareText(a.signalId, b.signalId))[0];
  const gathering = partner === null && GROUP_VERBS.has(chosen.verb);
  const about = gathering ? events(tick).find((event) => event.placeId === chosen.placeId && (FESTIVE.has(event.kind) || SOLEMN.has(event.kind))) : undefined;
  const eventNews = about === undefined ? undefined : sortedKeys(tick.state.news).map((id) => need(tick.state.news[id], 'news item')).find((item) => about.subjectIds.includes(item.subjectId));
  const topic = loudest ?? eventNews;
  const participantIds = partner === null ? [citizen.id] : [citizen.id, partner.id];
  const scene =
    partner !== null || gathering
      ? sceneFor(tick, {
          placeId: chosen.placeId,
          verb: chosen.verb,
          atMinute: meet,
          participantIds,
          loudness: topic?.loudness ?? 0,
          signalId: topic?.signalId ?? null,
          firstMeeting,
          causes: [],
          group: gathering,
        })
      : null;

  const acted = tick.emit(
    'action.performed',
    {
      citizenId: citizen.id,
      verb: chosen.verb,
      placeId: chosen.placeId,
      spotId: chosen.spot.id,
      startMinute: meet - walk.whole,
      walkMinutes: walk.walkMinutes,
      durationMinutes: minutes,
      path: walk.path,
      partnerId: chosen.partnerId,
      driver: 'need',
      customers,
      effects,
      sceneKey: scene?.sceneKey ?? null,
      score: scene?.score ?? 0,
    },
    { causes: [], minute: meet - walk.whole },
  );
  schedule.plans.set(citizen.id, { freeAt: meet + minutes, tile: [chosen.spot.x, chosen.spot.y], placeId: chosen.placeId, spotId: chosen.spot.id, known: true, actions: plan.actions + 1 });
  noteUse(schedule, chosen.placeId, chosen.spot.id);

  if (partner === null || partnerPlan === null || partnerWalk === null || chosen.partnerSpot === null) return;
  const partnerVerb = PARTNER_VERB[chosen.verb] ?? chosen.verb;
  tick.emit(
    'action.performed',
    {
      citizenId: partner.id,
      verb: partnerVerb,
      placeId: chosen.placeId,
      spotId: chosen.partnerSpot.id,
      startMinute: meet - partnerWalk.whole,
      walkMinutes: partnerWalk.walkMinutes,
      durationMinutes: minutes,
      path: partnerWalk.path,
      partnerId: citizen.id,
      driver: 'event',
      customers: 0,
      effects: { needs: needEffects(partner.id, partnerVerb, minutes, tick), emotions: [], relations: [] },
      sceneKey: scene?.sceneKey ?? null,
      score: scene?.score ?? 0,
    },
    { causes: [acted.id], minute: meet - partnerWalk.whole },
  );
  schedule.plans.set(partner.id, { freeAt: meet + minutes, tile: [chosen.partnerSpot.x, chosen.partnerSpot.y], placeId: chosen.placeId, spotId: chosen.partnerSpot.id, known: true, actions: partnerPlan.actions + 1 });
  noteUse(schedule, chosen.placeId, chosen.partnerSpot.id);

  if (winnerId !== null) {
    setStanding(tick, winnerId, { fame: tick.citizen(winnerId).standing.fame + behavior.contest.winnerFame }, 'contest', [acted.id]);
  }
  if (firstMeeting) {
    const place = placeName(tick.state, chosen.placeId);
    for (const [from, to] of [[citizen, partner], [partner, citizen]] as const) {
      const what = fillTemplate(tick.rules.templates.memories.encounter, slots({ partner: to.displayName, place, actor: from.displayName }));
      feel(tick, from.id, { key: `met:${to.id}`, kind: 'encounter', what, aboutId: to.id, signalId: null, strength: behavior.memory.encounterStrength }, { emotions: [], relations: [] }, [acted.id], meet);
    }
  }
  // Gossip (7.5): each tells the other what they have not heard. Bad news about the listener, told to their face, stings.
  for (const [speaker, listener] of [[citizen, partner], [partner, citizen]] as const) {
    if (chosen.verb !== 'talk' && chosen.verb !== 'visit') break;
    for (const item of gossipToShare(tick, speaker.id, listener.id)) {
      const insult = item.subjectId === listener.id && (tick.rules.rulebook.signals[item.kind].valence ?? item.valence) < 0;
      tell(tick, item.signalId, [listener.id], { id: speaker.id, placeId: chosen.placeId }, {
        minute: meet,
        ...(insult
          ? { extraFor: () => ({ emotions: [{ emotion: 'anger' as const, delta: appraisal.anger.insultedInGossip }], relations: [{ fromId: listener.id, toId: speaker.id, affinity: -appraisal.anger.affinityLoss, trust: 0 }] }) }
          : {}),
      });
    }
  }
}

/** Steps 6 and 7: every citizen in town schedules their hour. */
export function runActions(tick: Tick): void {
  const schedule: Schedule = { plans: new Map(), usage: new Map() };
  for (const citizen of tick.townsfolk()) {
    const where = tick.whereabouts(citizen);
    schedule.plans.set(citizen.id, { freeAt: 0, tile: where.tile, placeId: where.placeId, spotId: where.spotId, known: where.known, actions: 0 });
  }
  // What the rules already made someone do this hour (an arrival, say) is part of their schedule.
  for (const event of tick.events) {
    if (event.type !== 'action.performed') continue;
    const plan = schedule.plans.get(event.payload.citizenId);
    if (plan === undefined) continue;
    const end = event.payload.startMinute + Math.ceil(event.payload.walkMinutes) + event.payload.durationMinutes;
    schedule.plans.set(event.payload.citizenId, { ...plan, freeAt: Math.max(plan.freeAt, end), actions: plan.actions + 1 });
  }
  const phase = dayPhase(tick.rules.calendar, tick.hour);
  // Someone with less of the hour left than the shortest action takes has nothing to weigh.
  const shortest = Math.min(...VERBS.flatMap((verb) => (tick.rules.behavior.verbs[verb].selectable ? [tick.rules.behavior.verbs[verb].minMinutes] : [])));
  for (let round = 0; round < tick.rules.behavior.choice.maxActionsPerHour; round += 1) {
    // A copy of the keys, taken before the round: performing an action can add plans, and they wait for the next round.
    for (const id of [...schedule.plans.keys()]) { // NOSONAR
      const plan = need(schedule.plans.get(id), 'plan');
      if (plan.actions > round || HOUR_MINUTES - plan.freeAt < shortest) continue;
      const citizen = tick.citizen(id);
      const chosen = chooseAmong(candidatesFor(tick, citizen, schedule, phase), (option) => `${option.verb}/${option.placeId}/${option.spot.id}/${option.partnerId ?? ''}`, tick, `choice:${id}:${String(round)}`);
      if (chosen !== null) perform(tick, citizen, chosen, schedule, round);
    }
  }
}
