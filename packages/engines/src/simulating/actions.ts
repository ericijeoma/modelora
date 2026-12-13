/**
 * Steps 6 and 7 of a tick (MODELORA.md 7.4, 7.5): each citizen, in id order, chooses and schedules
 * one to three actions for the hour; citizens who meet talk, and gossip spreads.
 *
 * A citizen's actions never overlap, each lasts at least ten minutes, each targets an existing
 * spot, and walking is inserted before an action at a different place (P6).
 */
import { EMOTIONS, NEEDS, VERBS } from '@modelora/contracts';
import type { CalendarEvent, Citizen, DayPhase, Effects, Emotion, Need, PlaceType, Rules, SpotKind, Tile, Verb } from '@modelora/contracts';
import type { Random } from '@modelora/utilities/random';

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

/** The partner of a candidate action, and the spot they would take. */
type Pairing = { id: string; spot: TownSpot };

type Candidate = {
  verb: Verb;
  placeId: string;
  spot: TownSpot;
  partner: Pairing | null;
  steps: number;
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

/** Whether the tavern is still open after nightfall: the one place where night-time talk goes on. */
function tavernOpenLate(tick: Tick): boolean {
  return tick.hour < tick.rules.calendar.tavernUntilHour && tick.hour >= tick.rules.calendar.phaseStartHour.night;
}

/** Whether this hour falls within the working hours of the citizen's job. False for someone without one. */
function onShift(tick: Tick, citizen: Citizen): boolean {
  if (citizen.job === null) return false;
  const hours = tick.rules.jobs.jobs[citizen.job];
  return tick.hour >= hours.startHour && tick.hour < hours.endHour;
}

/** Whether an action is a night's sleep: rest in a bed, which nothing cuts short and no streak forbids. */
function sleeps(verb: Verb, spot: TownSpot): boolean {
  return verb === 'rest' && spot.kind === 'bed';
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
  if (place?.type === 'tavern' && tavernOpenLate(tick)) {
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

/** How much less work draws people on a rest day: the rules' factor while one is on the calendar, else 1. */
function restDayWorkFactor(tick: Tick): number {
  return events(tick).some((event) => event.kind === 'rest_day') ? tick.rules.calendar.restDayWorkFactor : 1;
}

/** How much less work draws people while the town mourns: the rules' factor in mourning, else 1. */
function mourningWorkFactor(tick: Tick): number {
  return tick.state.townMood === 'mourning' ? tick.rules.behavior.townMood.mourningWorkFactor : 1;
}

/** The utility of a candidate action for a citizen (7.4). */
export function utilityOf(tick: Tick, citizen: Citizen, option: { verb: Verb; placeId: string; spotId: string; partnerId: string | null; steps: number }): number {
  const { behavior } = tick.rules;
  const rule = behavior.verbs[option.verb];
  let utility = rule.base;
  const pull = pullsOf(behavior)[option.verb];
  for (const { name, weight, satisfies } of pull.needs) utility += weight * ((100 - citizen.needs[name]) / 100) * satisfies;
  for (const { emotion, bias } of pull.moods) utility += (bias * citizen.emotions[emotion]) / 100;

  const { choice } = behavior;
  const ambition = citizen.ambition;
  if (ambition !== null && behavior.ambitions[ambition.kind].verbs.includes(option.verb)) utility += choice.ambitionBonus;
  if (option.verb === 'work' && onShift(tick, citizen)) utility += choice.jobScheduleBonus * restDayWorkFactor(tick) * mourningWorkFactor(tick);
  if (fitsCalendar(tick, citizen, option.verb, option.placeId, option.partnerId)) utility += choice.calendarBonus;
  if (option.partnerId !== null && sharesStoryline(tick, citizen.id, option.partnerId)) utility += choice.storylineBonus;
  if (option.verb === 'celebrate' && tick.state.townMood === 'festive') utility += choice.festiveCelebrateBonus;
  if (tick.geometry(option.placeId).form === 'ground') utility -= choice.weatherOutdoorCost[tick.state.weather];
  utility -= choice.walkingCostPerTile * option.steps;
  utility -= choice.repetitionPenalty * runningStreak(citizen, option.verb, option.placeId, option.spotId);
  return utility;
}

/** A cheap sign that two citizens have something to tell each other: they have not heard the same things. */
function hasNews(citizen: Citizen, other: Citizen): boolean {
  return citizen.knowledge.length !== other.knowledge.length || citizen.knowledge.at(-1) !== other.knowledge.at(-1);
}

/** The verbs that are done with a partner one seeks out (7.4). */
const PARTNER_VERBS = ['talk', 'argue', 'compete', 'visit'] as const;
type PartnerVerb = (typeof PARTNER_VERBS)[number];

/** How a citizen sees someone they might seek out: the terms every appeal below is made of. */
type Prospect = {
  tick: Tick;
  citizen: Citizen;
  other: Citizen;
  affinity: number;
  /** 1 when the two share a storyline, else 0. */
  story: number;
  /** 1 when the other is at the citizen's place, else 0. */
  near: number;
  /** Whether an introduction on the calendar is for the other. */
  introduced: boolean;
  /** The type of the place where the other is, if it still exists. */
  placeType: PlaceType | undefined;
};

/**
 * How much a citizen would like to do each verb with someone, or null when that someone does not
 * suit the verb. The ill may be talked with and visited, but are left out of quarrels and contests.
 */
const APPEAL: Record<PartnerVerb, (prospect: Prospect) => number | null> = {
  talk: ({ tick, citizen, other, affinity, story, near, introduced }) => {
    if (affinity > tick.rules.behavior.relationships.enemyAt) return (introduced ? 3 : 0) + 2 * story + near + affinity / 100 + (hasNews(citizen, other) ? 0.5 : 0);
    return null;
  },
  argue: ({ other, affinity, story, near }) => {
    if (other.status === 'alive' && (affinity < 0 || story === 1)) return -affinity / 100 + story + near / 2;
    return null;
  },
  compete: ({ citizen, other, story }) => {
    if (other.status === 'alive' && citizen.job !== null && other.job === citizen.job) {
      return (citizen.ambition?.targetId === other.id ? 2 : 0) + story - Math.abs(other.standing.fame - citizen.standing.fame) / 100;
    }
    return null;
  },
  visit: ({ tick, citizen, other, affinity, story, placeType }) => {
    const welcome = other.status === 'ill' || affinity >= tick.rules.behavior.relationships.friendAt || other.houseId === citizen.houseId;
    const visitable = placeType !== undefined && tick.rules.behavior.verbs.visit.places.includes(placeType);
    if (welcome && visitable) return (other.status === 'ill' ? 2 : 0) + story + affinity / 100;
    return null;
  },
};

/** The one with the most appeal for each verb, without the appeal. */
function winnersOf(best: Partial<Record<PartnerVerb, { other: Citizen; appeal: number }>>): Partial<Record<PartnerVerb, Citizen>> {
  const partners: Partial<Record<PartnerVerb, Citizen>> = {};
  for (const verb of PARTNER_VERBS) {
    const found = best[verb];
    if (found !== undefined) partners[verb] = found.other;
  }
  return partners;
}

/**
 * The partner a citizen would seek for each verb that needs one, among those still free this hour:
 * the one with the most appeal, and the first in id order among equals. A verb nobody suits is absent.
 * Everyone is weighed once for all four verbs, because this is asked for every citizen, every round.
 */
function partnersFor(tick: Tick, citizen: Citizen, pool: readonly Citizen[]): Partial<Record<PartnerVerb, Citizen>> {
  const here = tick.whereabouts(citizen).placeId;
  const introduced = introducedOf(tick.state);
  const inStory = new Set(storylinesOf(tick.state, citizen.id).flatMap((storyline) => storyline.subjectIds));
  const best: Partial<Record<PartnerVerb, { other: Citizen; appeal: number }>> = {};
  for (const other of pool) {
    const where = other.position?.placeId ?? tick.whereabouts(other).placeId;
    const prospect: Prospect = {
      tick,
      citizen,
      other,
      affinity: citizen.relationships[other.id]?.affinity ?? 0,
      story: inStory.has(other.id) ? 1 : 0,
      near: where === here ? 1 : 0,
      introduced: introduced.has(other.id),
      placeType: tick.state.places[where]?.type,
    };
    for (const verb of PARTNER_VERBS) {
      const appeal = APPEAL[verb](prospect);
      const known = best[verb];
      if (appeal !== null && (known === undefined || appeal > known.appeal)) best[verb] = { other, appeal };
    }
  }
  return winnersOf(best);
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

/** What a citizen weighs their options with, gathered once per choice. */
type Chooser = {
  tick: Tick;
  citizen: Citizen;
  schedule: Schedule;
  phase: DayPhase;
  plan: Plan;
  /** Everyone else who still has an action to spare this hour, and so can be sought out. */
  pool: readonly Citizen[];
  /** The partner sought for each verb, worked out the first time a verb done in company is weighed. */
  partners?: Partial<Record<PartnerVerb, Citizen>>;
};

/** Where the partner of an action would stand, how far they would walk, and from when they are free. */
type PartnerLeg = { pairing: Pairing | null; steps: number; freeAt: number };

/** The partner's side of an action: null when they cannot join it at this place. */
function partnerLeg(chooser: Chooser, verb: Verb, placeId: string, spot: TownSpot, partner: Citizen): PartnerLeg | null {
  const { tick, schedule } = chooser;
  const { behavior } = tick.rules;
  const partnerPlan = need(schedule.plans.get(partner.id), 'plan');
  const partnerVerb = PARTNER_VERB[verb] ?? verb;
  const partnerRule = behavior.verbs[partnerVerb];
  const { spots } = tick.geometry(placeId);
  // A partner already standing at a suitable spot of the place stays there.
  const standing = partnerPlan.placeId === placeId ? spots.find((candidate) => candidate.id === partnerPlan.spotId && partnerRule.spots.includes(candidate.kind) && candidate.id !== spot.id) : undefined;
  const partnerSpot = standing ?? spots.find((candidate) => partnerRule.spots.includes(candidate.kind) && candidate.id !== spot.id) ?? spot;
  // The stabiliser of 7.7 holds for both of a pair: nobody is kept at one thing in one spot hour after hour.
  if (runningStreak(partner, partnerVerb, placeId, partnerSpot.id) >= behavior.stabilisers.maxSameActionHours) return null;
  const steps = walkDistance(tick.map, partnerPlan.tile, [partnerSpot.x, partnerSpot.y]);
  if (steps === null) return null;
  return { pairing: { id: partner.id, spot: partnerSpot }, steps, freeAt: partnerPlan.freeAt };
}

/**
 * The candidate of doing a verb at a spot, perhaps with a partner: none when there is no spot, no
 * way there, too little of the hour left once everyone has arrived, or the stabiliser forbids it.
 */
function offer(chooser: Chooser, verb: Verb, placeId: string, spot: TownSpot | null, partner: Citizen | null): Candidate[] {
  if (spot === null) return [];
  const { tick, citizen, plan } = chooser;
  const { behavior } = tick.rules;
  const steps = walkDistance(tick.map, plan.tile, [spot.x, spot.y]);
  if (steps === null) return [];
  const leg = partner === null ? { pairing: null, steps: 0, freeAt: plan.freeAt } : partnerLeg(chooser, verb, placeId, spot, partner);
  if (leg === null) return [];
  const start = Math.max(plan.freeAt, leg.freeAt);
  const speed = tick.map.tilesPerMinute;
  const walking = Math.max(Math.ceil(steps / speed), Math.ceil(leg.steps / speed));
  const room = HOUR_MINUTES - start - walking;
  if (room < behavior.verbs[verb].minMinutes) return [];
  if (!sleeps(verb, spot) && runningStreak(citizen, verb, placeId, spot.id) >= behavior.stabilisers.maxSameActionHours) return [];
  const partnerId = partner?.id ?? null;
  return [{ verb, placeId, spot, partner: leg.pairing, steps, start, room, utility: utilityOf(tick, citizen, { verb, placeId, spotId: spot.id, partnerId, steps }) }];
}

/** Rest in bed (the retiring lie in the infirmary, everyone else at home) and, by day, on a seat where one is. */
function restOptions(chooser: Chooser): Candidate[] {
  const { tick, citizen, schedule, plan } = chooser;
  const sickbed = citizen.illness?.cause === 'retirement' ? pickSpot(tick, schedule, tick.fixedPlace('infirmary'), ['bed']) : null;
  const bed = tick.bed(citizen);
  const lying = sickbed === null ? offer(chooser, 'rest', bed.placeId, bed.spot, null) : offer(chooser, 'rest', tick.fixedPlace('infirmary'), sickbed, null);
  if (chooser.phase === 'night' || citizen.status === 'ill') return lying;
  const here = need(tick.state.places[plan.placeId], 'place');
  if (!isUsable(here)) return lying;
  return [...lying, ...offer(chooser, 'rest', plan.placeId, pickSpot(tick, schedule, plan.placeId, ['seat']), null)];
}

/** Work at one's own spot, during the job's hours, while the workplace can be used. */
function workOptions(chooser: Chooser): Candidate[] {
  const { tick, citizen, phase } = chooser;
  const workplace = citizen.workplaceId === null ? undefined : tick.state.places[citizen.workplaceId];
  if (citizen.workSpotId === null || workplace === undefined || !isUsable(workplace)) return [];
  if (!onShift(tick, citizen) || !verbAllowedNow(tick, 'work', workplace.id, phase)) return [];
  return offer(chooser, 'work', workplace.id, tick.spot(workplace.id, citizen.workSpotId), null);
}

/** A verb done in company, with the partner sought for it, where the two would meet. */
function partnerOptions(chooser: Chooser, verb: Verb): Candidate[] {
  const { tick, citizen, schedule, phase } = chooser;
  const rule = tick.rules.behavior.verbs[verb];
  // Out of its hours a verb done in company is possible only as talk in the tavern, before it closes.
  if (!rule.phases.includes(phase) && !(verb === 'talk' && tavernOpenLate(tick))) return [];
  chooser.partners ??= partnersFor(tick, citizen, chooser.pool);
  const partner = isPartnerVerb(verb) ? chooser.partners[verb] : undefined;
  if (partner === undefined) return [];
  const placeId = meetingPlace(tick, verb, partner);
  if (!verbAllowedNow(tick, verb, placeId, phase)) return [];
  return offer(chooser, verb, placeId, pickSpot(tick, schedule, placeId, rule.spots), partner);
}

/** Building work, which exists only where something is going up (5.4). */
function buildOptions(chooser: Chooser): Candidate[] {
  const { tick, schedule, phase } = chooser;
  const { spots } = tick.rules.behavior.verbs.build;
  return buildingSitesOf(tick.state).flatMap((placeId) => (verbAllowedNow(tick, 'build', placeId, phase) ? offer(chooser, 'build', placeId, pickSpot(tick, schedule, placeId, spots), null) : []));
}

/** A verb done alone at the usual places for it; a celebration or a mourning also where the calendar puts one. */
function placeOptions(chooser: Chooser, verb: Verb): Candidate[] {
  const { tick, citizen, schedule, phase } = chooser;
  const rule = tick.rules.behavior.verbs[verb];
  const occasions = occasionsOf(verb);
  const eventPlaces = events(tick).flatMap((event) => (occasions?.has(event.kind) === true && event.placeId !== null ? [event.placeId] : []));
  const usual = placesOfTypes(tick, rule.places, citizen.houseId);
  const placeIds = eventPlaces.length === 0 ? usual : [...new Set([...usual, ...eventPlaces])];
  return placeIds.flatMap((placeId) => {
    const place = need(tick.state.places[placeId], 'place');
    return isUsable(place) && verbAllowedNow(tick, verb, placeId, phase) ? offer(chooser, verb, placeId, pickSpot(tick, schedule, placeId, rule.spots), null) : [];
  });
}

/** Whether a citizen may choose a verb at all: it must be selectable, and the ill only rest and talk (7.4). */
function mayChoose(tick: Tick, citizen: Citizen, verb: Verb): boolean {
  if (!tick.rules.behavior.verbs[verb].selectable) return false;
  return citizen.status !== 'ill' || ILL_VERBS.has(verb);
}

/** The candidates of one verb, by how that verb is done. */
function optionsFor(chooser: Chooser, verb: Verb): Candidate[] {
  if (verb === 'rest') return restOptions(chooser);
  if (verb === 'work') return workOptions(chooser);
  if (chooser.tick.rules.behavior.verbs[verb].partner === 'required') return partnerOptions(chooser, verb);
  if (verb === 'build') return buildOptions(chooser);
  return placeOptions(chooser, verb);
}

/** Every action a citizen could take next, each with its utility, verb by verb in the order of the rules. */
function candidatesFor(tick: Tick, citizen: Citizen, schedule: Schedule, phase: DayPhase): Candidate[] {
  const maxActions = tick.rules.behavior.choice.maxActionsPerHour;
  const chooser: Chooser = {
    tick,
    citizen,
    schedule,
    phase,
    plan: need(schedule.plans.get(citizen.id), 'plan'),
    pool: tick.townsfolk().filter((other) => other.id !== citizen.id && need(schedule.plans.get(other.id), 'plan').actions < maxActions),
  };
  return VERBS.filter((verb) => mayChoose(tick, citizen, verb)).flatMap((verb) => optionsFor(chooser, verb));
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

type Walk = { path: Tile[]; walkMinutes: number; whole: number };

function walkOf(tick: Tick, plan: Plan, spot: TownSpot): Walk {
  const full = shortestPath(tick.map, plan.tile, [spot.x, spot.y]);
  // Someone with no recorded position starts from their bed, so the walk always says where they stand.
  const path = full.length === 1 && plan.known ? [] : corners(full);
  const steps = cornerPathSteps(path);
  return { path, walkMinutes: round2(steps / tick.map.tilesPerMinute), whole: Math.ceil(steps / tick.map.tilesPerMinute) };
}

/** The partner of a chosen action as it is performed: who they are, their plan, the spot they take and their walk there. */
type Company = { partner: Citizen; plan: Plan; spot: TownSpot; walk: Walk };

function companyOf(tick: Tick, schedule: Schedule, pairing: Pairing): Company {
  const partner = tick.citizen(pairing.id);
  const plan = need(schedule.plans.get(partner.id), 'plan');
  return { partner, plan, spot: pairing.spot, walk: walkOf(tick, plan, pairing.spot) };
}

/** Verbs whose partners talk, and so tell each other what they have heard (7.5). */
const CHATTY: ReadonlySet<Verb> = new Set(['talk', 'visit']);

/** The customers a worker serves in the minutes worked, and the income and respect they bring (5.6). */
function earnings(tick: Tick, worker: Citizen, minutes: number): { customers: number; needs: Effects['needs'] } {
  const customers = customersServed(tick, worker, minutes);
  const { incomePerCustomer, respectPerCustomer } = tick.rules.jobs.economy;
  if (customers > 0) {
    return {
      customers,
      needs: [
        { citizenId: worker.id, need: 'income', delta: round2(incomePerCustomer * customers) },
        { citizenId: worker.id, need: 'respect', delta: round2(respectPerCustomer * customers) },
      ],
    };
  }
  return { customers, needs: [] };
}

/** How one of a pair comes to regard the other after doing a verb together; a first meeting brings the welcome of 5.2. */
function regardAfter(tick: Tick, from: Citizen, to: Citizen, verb: Verb): Effects['relations'][number] {
  const { relationships } = tick.rules.behavior;
  const rule = tick.rules.behavior.verbs[verb];
  const kin = from.houseId === to.houseId;
  const known = from.relationships[to.id];
  const firstAffinity = kin ? relationships.kinAffinity : 0;
  const firstTrust = kin ? relationships.kinTrust : relationships.startTrust;
  const welcome = known?.met === true ? { affinity: 0, trust: 0 } : { affinity: firstAffinity, trust: firstTrust - (known?.trust ?? 0) };
  return {
    fromId: from.id,
    toId: to.id,
    affinity: round2(welcome.affinity + temperedAffinity((known?.affinity ?? 0) + welcome.affinity, rule.affinity)),
    trust: round2(welcome.trust + rule.trust),
  };
}

/**
 * What doing a verb together does to a pair: how they regard each other, the anger of a quarrel,
 * and for a contest the winner, decided by skill and two seeded draws of luck.
 */
function pairEffects(tick: Tick, citizen: Citizen, partner: Citizen, verb: Verb, luck: Random): Pick<Effects, 'emotions' | 'relations'> & { winnerId: string | null } {
  const { anger } = tick.rules.appraisal;
  const relations = [regardAfter(tick, citizen, partner, verb), regardAfter(tick, partner, citizen, verb)];
  if (verb === 'argue') return { emotions: [{ citizenId: partner.id, emotion: 'anger', delta: anger.arguedWith }], relations, winnerId: null };
  if (verb !== 'compete') return { emotions: [], relations, winnerId: null };
  const { luck: spread } = tick.rules.behavior.contest;
  const own = citizen.standing.skill + luck.float(0, spread);
  const theirs = partner.standing.skill + luck.float(0, spread);
  const [winner, loser] = own >= theirs ? [citizen, partner] : [partner, citizen];
  return {
    emotions: [{ citizenId: loser.id, emotion: 'anger', delta: anger.lostContest }],
    relations: [...relations, { fromId: loser.id, toId: winner.id, affinity: -anger.affinityLoss, trust: 0 }],
    winnerId: winner.id,
  };
}

type Topic = { loudness: number; signalId: string };

/** What a pair talks about: for those who talk, the loudest thing either has to tell the other. */
function conversationTopic(tick: Tick, verb: Verb, citizenId: string, partnerId: string): Topic | undefined {
  if (!CHATTY.has(verb)) return undefined;
  const shared = [...gossipToShare(tick, citizenId, partnerId), ...gossipToShare(tick, partnerId, citizenId)];
  return shared.toSorted((a, b) => b.loudness - a.loudness || compareText(a.signalId, b.signalId))[0];
}

/** What a gathering at a festival or a funeral is about: the first news, in id order, of whom the occasion is for. */
function gatheringTopic(tick: Tick, placeId: string): Topic | undefined {
  const about = events(tick).find((event) => event.placeId === placeId && (FESTIVE.has(event.kind) || SOLEMN.has(event.kind)));
  if (about === undefined) return undefined;
  return sortedKeys(tick.state.news)
    .map((id) => need(tick.state.news[id], 'news item'))
    .find((item) => about.subjectIds.includes(item.subjectId));
}

/** The scene an action makes (7.8): one for every pair, and one for a gathering; none for someone alone. */
function sceneOfAction(tick: Tick, citizen: Citizen, partner: Citizen | null, chosen: Candidate, meet: number, firstMeeting: boolean): { sceneKey: string; score: number } | null {
  const gathering = partner === null && GROUP_VERBS.has(chosen.verb);
  if (partner === null && !gathering) return null;
  // Past the line above, someone without a partner is at a gathering.
  const about = partner === null ? gatheringTopic(tick, chosen.placeId) : conversationTopic(tick, chosen.verb, citizen.id, partner.id);
  return sceneFor(tick, {
    placeId: chosen.placeId,
    verb: chosen.verb,
    atMinute: meet,
    participantIds: partner === null ? [citizen.id] : [citizen.id, partner.id],
    loudness: about?.loudness ?? 0,
    signalId: about?.signalId ?? null,
    firstMeeting,
    causes: [],
    group: gathering,
  });
}

/** Writes a citizen's next free minute, place and spot into the schedule, and counts the spot as used. */
function occupy(schedule: Schedule, citizenId: string, previous: Plan, placeId: string, spot: TownSpot, freeAt: number): void {
  schedule.plans.set(citizenId, { freeAt, tile: [spot.x, spot.y], placeId, spotId: spot.id, known: true, actions: previous.actions + 1 });
  noteUse(schedule, placeId, spot.id);
}

/** Two who meet for the first time each remember the encounter. */
function rememberMeeting(tick: Tick, citizen: Citizen, partner: Citizen, placeId: string, causeId: string, meet: number): void {
  const place = placeName(tick.state, placeId);
  for (const [from, to] of [[citizen, partner], [partner, citizen]] as const) {
    const what = fillTemplate(tick.rules.templates.memories.encounter, slots({ partner: to.displayName, place, actor: from.displayName }));
    feel(tick, from.id, { key: `met:${to.id}`, kind: 'encounter', what, aboutId: to.id, signalId: null, strength: tick.rules.behavior.memory.encounterStrength }, { emotions: [], relations: [] }, [causeId], meet);
  }
}

/** Gossip (7.5): each tells the other what they have not heard. Bad news about the listener, told to their face, stings. */
function exchangeGossip(tick: Tick, citizen: Citizen, partner: Citizen, placeId: string, meet: number): void {
  const { anger } = tick.rules.appraisal;
  for (const [speaker, listener] of [[citizen, partner], [partner, citizen]] as const) {
    for (const item of gossipToShare(tick, speaker.id, listener.id)) {
      const insult = item.subjectId === listener.id && (tick.rules.rulebook.signals[item.kind].valence ?? item.valence) < 0;
      const sting = { extraFor: () => ({ emotions: [{ emotion: 'anger' as const, delta: anger.insultedInGossip }], relations: [{ fromId: listener.id, toId: speaker.id, affinity: -anger.affinityLoss, trust: 0 }] }) };
      tell(tick, item.signalId, [listener.id], { id: speaker.id, placeId }, { minute: meet, ...(insult ? sting : {}) });
    }
  }
}

function perform(tick: Tick, citizen: Citizen, chosen: Candidate, schedule: Schedule, round: number): void {
  const rule = tick.rules.behavior.verbs[chosen.verb];
  const plan = need(schedule.plans.get(citizen.id), 'plan');
  const luck = tick.random.fork(`action:${citizen.id}:${String(round)}`);
  const longest = Math.min(rule.maxMinutes, chosen.room);
  const minutes = sleeps(chosen.verb, chosen.spot) ? longest : luck.int(rule.minMinutes, longest);
  const walk = walkOf(tick, plan, chosen.spot);

  const company = chosen.partner === null ? null : companyOf(tick, schedule, chosen.partner);
  const partner = company?.partner ?? null;
  const meet = chosen.start + Math.max(walk.whole, company?.walk.whole ?? 0);
  const firstMeeting = partner !== null && citizen.relationships[partner.id]?.met !== true;

  const earned = chosen.verb === 'work' ? earnings(tick, citizen, minutes) : { customers: 0, needs: [] };
  const paired = partner === null ? { emotions: [], relations: [], winnerId: null } : pairEffects(tick, citizen, partner, chosen.verb, luck);
  const effects: Effects = { needs: [...needEffects(citizen.id, chosen.verb, minutes, tick), ...earned.needs], emotions: paired.emotions, relations: paired.relations };
  const scene = sceneOfAction(tick, citizen, partner, chosen, meet, firstMeeting);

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
      partnerId: chosen.partner?.id ?? null,
      driver: 'need',
      customers: earned.customers,
      effects,
      sceneKey: scene?.sceneKey ?? null,
      score: scene?.score ?? 0,
    },
    { causes: [], minute: meet - walk.whole },
  );
  occupy(schedule, citizen.id, plan, chosen.placeId, chosen.spot, meet + minutes);

  if (company === null) return;
  const partnerVerb = PARTNER_VERB[chosen.verb] ?? chosen.verb;
  tick.emit(
    'action.performed',
    {
      citizenId: company.partner.id,
      verb: partnerVerb,
      placeId: chosen.placeId,
      spotId: company.spot.id,
      startMinute: meet - company.walk.whole,
      walkMinutes: company.walk.walkMinutes,
      durationMinutes: minutes,
      path: company.walk.path,
      partnerId: citizen.id,
      driver: 'event',
      customers: 0,
      effects: { needs: needEffects(company.partner.id, partnerVerb, minutes, tick), emotions: [], relations: [] },
      sceneKey: scene?.sceneKey ?? null,
      score: scene?.score ?? 0,
    },
    { causes: [acted.id], minute: meet - company.walk.whole },
  );
  occupy(schedule, company.partner.id, company.plan, chosen.placeId, company.spot, meet + minutes);

  if (paired.winnerId !== null) {
    setStanding(tick, paired.winnerId, { fame: tick.citizen(paired.winnerId).standing.fame + tick.rules.behavior.contest.winnerFame }, 'contest', [acted.id]);
  }
  if (firstMeeting) rememberMeeting(tick, citizen, company.partner, chosen.placeId, acted.id, meet);
  if (CHATTY.has(chosen.verb)) exchangeGossip(tick, citizen, company.partner, chosen.placeId, meet);
}

/**
 * The schedule as the hour starts: everyone in town free from minute 0 where they stand, except
 * for what the rules already made someone do this hour (an arrival, say).
 */
function startingSchedule(tick: Tick, townsfolk: readonly Citizen[]): Schedule {
  const schedule: Schedule = { plans: new Map(), usage: new Map() };
  for (const citizen of townsfolk) {
    const where = tick.whereabouts(citizen);
    schedule.plans.set(citizen.id, { freeAt: 0, tile: where.tile, placeId: where.placeId, spotId: where.spotId, known: where.known, actions: 0 });
  }
  for (const event of tick.events) {
    if (event.type !== 'action.performed') continue;
    const plan = schedule.plans.get(event.payload.citizenId);
    if (plan === undefined) continue;
    const end = event.payload.startMinute + Math.ceil(event.payload.walkMinutes) + event.payload.durationMinutes;
    schedule.plans.set(event.payload.citizenId, { ...plan, freeAt: Math.max(plan.freeAt, end), actions: plan.actions + 1 });
  }
  return schedule;
}

/** One citizen's turn in a round: unless they have already acted this round or have too little of the hour left, they choose and act. */
function takeTurn(tick: Tick, schedule: Schedule, id: string, round: number, phase: DayPhase, shortest: number): void {
  const plan = need(schedule.plans.get(id), 'plan');
  if (plan.actions > round || HOUR_MINUTES - plan.freeAt < shortest) return;
  const citizen = tick.citizen(id);
  const chosen = chooseAmong(candidatesFor(tick, citizen, schedule, phase), (option) => `${option.verb}/${option.placeId}/${option.spot.id}/${option.partner?.id ?? ''}`, tick, `choice:${id}:${String(round)}`);
  if (chosen !== null) perform(tick, citizen, chosen, schedule, round);
}

/** Steps 6 and 7: every citizen in town schedules their hour, round after round, in the order they are listed. */
export function runActions(tick: Tick): void {
  const townsfolk = tick.townsfolk();
  const schedule = startingSchedule(tick, townsfolk);
  // Turns go to the townsfolk the schedule was made for, in that order: acting changes their plans, never who they are.
  const turnOrder = townsfolk.map((citizen) => citizen.id);
  const phase = dayPhase(tick.rules.calendar, tick.hour);
  // Someone with less of the hour left than the shortest action takes has nothing to weigh.
  const shortest = Math.min(...VERBS.flatMap((verb) => (tick.rules.behavior.verbs[verb].selectable ? [tick.rules.behavior.verbs[verb].minMinutes] : [])));
  for (let round = 0; round < tick.rules.behavior.choice.maxActionsPerHour; round += 1) {
    for (const id of turnOrder) takeTurn(tick, schedule, id, round, phase, shortest);
  }
}
