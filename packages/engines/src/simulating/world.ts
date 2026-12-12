/**
 * Readings of the village: pure functions of the state and the rules, used by every step of a tick.
 */
import { DAY_PHASES, EMOTIONS, SEASONS, hoursBetween, monthOf } from '@modelora/contracts';
import type {
  BehaviorRules,
  CalendarRules,
  Citizen,
  DayPhase,
  Emotion,
  Emotions,
  NewsItem,
  Place,
  PlaceState,
  RelationshipLabel,
  Rules,
  Season,
  Storyline,
  TownMood,
  VillageState,
} from '@modelora/contracts';

import { isInTown } from './fold.ts';
import { need, sortedKeys, totalLoudness } from './support.ts';

/** The phase of the day an hour falls in (5.3). */
export function dayPhase(calendar: CalendarRules, hour: number): DayPhase {
  let latest: DayPhase | null = null;
  let latestStart = -1;
  let last: DayPhase = 'night';
  let lastStart = -1;
  for (const phase of DAY_PHASES) {
    const start = calendar.phaseStartHour[phase];
    if (start <= hour && start > latestStart) {
      latest = phase;
      latestStart = start;
    }
    if (start > lastStart) {
      last = phase;
      lastStart = start;
    }
  }
  // Before the first phase of the day begins, the last phase of the day before is still running.
  return latest ?? last;
}

export function seasonOf(calendar: CalendarRules, date: string): Season {
  const month = monthOf(date);
  return need(
    SEASONS.find((season) => calendar.seasons[season].includes(month)),
    `a season for month ${String(month)}`,
  );
}

/** The valence the village gives a piece of news: fixed by the rulebook for data signals (7.2). */
export function newsValence(item: Pick<NewsItem, 'kind' | 'valence'>, rules: Rules): number {
  return rules.rulebook.signals[item.kind].valence ?? item.valence;
}

/**
 * How much has been heard about a subject lately: the loudness of the news about it in a window of
 * days. Rumors are left out: a rumor changes only what citizens say and believe, never fame,
 * attention or who lives in the village (6.6).
 */
export function recentLoudness(state: VillageState, subjectId: string, hourId: string, windowDays: number): number {
  const heard: number[] = [];
  for (const item of newsBySubject(state).get(subjectId) ?? NO_NEWS) {
    const age = hoursBetween(item.applyAt, hourId);
    if (item.kind !== 'rumor' && age >= 0 && age < windowDays * 24) heard.push(item.loudness);
  }
  return totalLoudness(heard);
}

/** The strongest emotion and its strength. Null when none reaches the level at which it shows. */
export function dominantEmotion(emotions: Emotions, showsAt: number): Emotion | null {
  let best: Emotion | null = null;
  let strength = -1;
  for (const emotion of EMOTIONS) {
    if (emotions[emotion] >= showsAt && emotions[emotion] > strength) {
      best = emotion;
      strength = emotions[emotion];
    }
  }
  return best;
}

export function strongestEmotion(emotions: Emotions): number {
  return Math.max(...EMOTIONS.map((emotion) => emotions[emotion]));
}

/** The label of how one citizen regards another, from affinity and circumstance (5.2). */
export function relationshipLabel(
  relationship: { affinity: number; met: boolean },
  circumstance: { sameHouse: boolean; role: 'mentor' | 'apprentice' | null },
  rules: BehaviorRules['relationships'],
): RelationshipLabel {
  const { affinity, met } = relationship;
  if (affinity <= rules.enemyAt) return 'enemy';
  if (affinity <= rules.rivalAt) return 'rival';
  if (circumstance.role !== null) return circumstance.role;
  if (circumstance.sameHouse) return 'kin';
  if (affinity >= rules.closeFriendAt) return 'close_friend';
  if (affinity >= rules.friendAt) return 'friend';
  if (met || affinity >= rules.acquaintanceAt) return 'acquaintance';
  return 'stranger';
}

/** The role `other` plays for `citizen` in an open mentorship: the first subject is the mentor. */
export function mentorshipRole(state: VillageState, citizenId: string, otherId: string): 'mentor' | 'apprentice' | null {
  for (const storyline of storylinesOf(state, citizenId)) {
    if (storyline.type !== 'mentorship') continue;
    const [mentorId, apprenticeId] = storyline.subjectIds;
    if (mentorId === otherId && apprenticeId === citizenId) return 'mentor';
    if (mentorId === citizenId && apprenticeId === otherId) return 'apprentice';
  }
  return null;
}

/** The town mood from the citizens' emotions (7.6). The first matching row of the table wins. */
export function townMoodOf(
  citizens: readonly Citizen[],
  festivalActive: boolean,
  rules: BehaviorRules['townMood'],
): { mood: TownMood; fractions: Record<'grief' | 'anger' | 'fear' | 'joy' | 'envy', number> } {
  const living = citizens.filter((citizen) => citizen.status !== 'dead');
  const fraction = (emotion: Emotion): number =>
    living.length === 0 ? 0 : living.filter((citizen) => citizen.emotions[emotion] >= rules.emotionAt).length / living.length;
  const fractions = { grief: fraction('grief'), anger: fraction('anger'), fear: fraction('fear'), joy: fraction('joy'), envy: fraction('envy') };
  let mood: TownMood = 'calm';
  if (fractions.grief >= rules.mourningGrief) mood = 'mourning';
  else if (fractions.anger + fractions.fear >= rules.unrestAngerFear) mood = 'unrest';
  else if (fractions.joy >= rules.festiveJoy || festivalActive) mood = 'festive';
  else if (fractions.envy + fractions.fear + fractions.anger >= rules.tenseEnvyFearAnger) mood = 'tense';
  return { mood, fractions };
}

const FESTIVE_KINDS = new Set(['festival', 'founders_festival']);

export function festivalActive(state: VillageState): boolean {
  return Object.values(state.calendarEvents).some((event) => FESTIVE_KINDS.has(event.kind));
}

/** The state a place should show right now, and why (7.1 step 3, 7.6). */
export function desiredPlaceState(place: Place, state: VillageState, rules: Rules, hour: number): { state: PlaceState; reason: 'hours' | 'mood' | 'calendar' } | null {
  // A building going up is shown by its construction events alone.
  if (place.constructionStage < 4) return null;
  if (state.townMood === 'unrest' && rules.behavior.townMood.unrestCloses.includes(place.type)) return { state: 'shuttered', reason: 'mood' };
  const decorated = Object.values(state.calendarEvents).some((event) => event.placeId === place.id && (FESTIVE_KINDS.has(event.kind) || event.kind === 'feast'));
  if (decorated) return { state: 'decorated', reason: 'calendar' };
  if (place.type === 'market') {
    const { startHour, endHour } = rules.calendar.marketHours;
    if (hour < startHour || hour >= endHour) return { state: 'closed', reason: 'hours' };
  }
  if (place.state === 'shuttered') return { state: 'open', reason: 'mood' };
  if (place.state === 'decorated') return { state: 'open', reason: 'calendar' };
  return { state: 'open', reason: 'hours' };
}

/** Whether citizens can act at a place: it is finished and not closed. A home is always usable by its own. */
export function isUsable(place: Place): boolean {
  if (place.type === 'home') return true;
  return place.constructionStage >= 4 && place.state !== 'closed' && place.state !== 'shuttered';
}

/**
 * A reading of one part of a state, computed once for each object that part has been. No part of a
 * state is ever changed in place, so a reading stays true for as long as its part exists; and a
 * part that an event did not touch is the same object after it, so its reading is not made again.
 */
export function perPart<P extends object, T>(part: (state: VillageState) => P, compute: (part: P) => T): (state: VillageState) => T {
  const known = new WeakMap<P, T>();
  return (state) => {
    const key = part(state);
    let value = known.get(key);
    if (value === undefined) {
      value = compute(key);
      known.set(key, value);
    }
    return value;
  };
}

const NO_STORYLINES: Storyline[] = [];
const NO_NEWS: NewsItem[] = [];

/** The news about each subject, in id order: asked of every citizen every hour, so it is sorted out once per state of the news. */
const newsBySubject = perPart(
  (state) => state.news,
  (news) => {
    const index = new Map<string, NewsItem[]>();
    for (const id of sortedKeys(news)) {
      const item = need(news[id], 'news item');
      const known = index.get(item.subjectId);
      if (known === undefined) index.set(item.subjectId, [item]);
      else known.push(item);
    }
    return index;
  },
);

const storylinesBySubject = perPart(
  (state) => state.storylines,
  (storylines) => {
  const index = new Map<string, Storyline[]>();
  for (const id of sortedKeys(storylines)) {
    const storyline = need(storylines[id], 'storyline');
    for (const subjectId of storyline.subjectIds) index.set(subjectId, [...(index.get(subjectId) ?? []), storyline]);
  }
  return index;
  },
);

/** Open storylines a citizen or house is a subject of, in id order. */
export function storylinesOf(state: VillageState, subjectId: string): Storyline[] {
  return storylinesBySubject(state).get(subjectId) ?? NO_STORYLINES;
}

/** The living residents of each home, in id order. Asked for everyone, every hour, so it is worked out once per state. */
export const residentsByHome = perPart(
  (state) => state.citizens,
  (citizens) => {
    const homes = new Map<string, string[]>();
    for (const id of sortedKeys(citizens)) {
      const citizen = need(citizens[id], 'citizen');
      if (citizen.homeId === null || citizen.status === 'dead') continue;
      const residents = homes.get(citizen.homeId);
      if (residents === undefined) homes.set(citizen.homeId, [id]);
      else residents.push(id);
    }
    return homes;
  },
);

/** Citizens who are simulated in detail, in id order. */
export const townsfolkOf = perPart(
  (state) => state.citizens,
  (citizens) =>
    sortedKeys(citizens)
      .map((id) => need(citizens[id], 'citizen'))
      .filter(isInTown),
);

/** The calendar events running now, in id order. */
export const calendarEventsOf = perPart(
  (state) => state.calendarEvents,
  (events) => sortedKeys(events).map((id) => need(events[id], 'calendar event')),
);

/** Place ids in order. */
export const placeIdsOf = perPart(
  (state) => state.places,
  (places) => sortedKeys(places),
);

/** A readable name for a place, for briefs and captions. */
export function placeName(state: VillageState, placeId: string): string {
  const place = need(state.places[placeId], `place "${placeId}"`);
  if (place.houseId !== null) {
    const house = need(state.houses[place.houseId], `house "${place.houseId}"`);
    return place.type === 'house_hall' ? `the hall of ${house.name}` : `a home of ${house.name}`;
  }
  return `the ${placeId.replaceAll('-', ' ')}`;
}

/** Citizens who are at a place right now, in id order. Someone with no recorded position is at home. */
export function presentAt(state: VillageState, placeId: string): Citizen[] {
  return sortedKeys(state.citizens)
    .map((id) => need(state.citizens[id], 'citizen'))
    .filter((citizen) => isInTown(citizen) && (citizen.position?.placeId ?? citizen.homeId) === placeId);
}
