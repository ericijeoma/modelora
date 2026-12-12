/**
 * Things several steps of a tick make happen: calendar events, storylines, and changes of
 * standing. Each helper emits at most one event and says whether it did.
 */
import { BOUNDS, addDays, addHours, dateOfHour, hourOfDate, hourOfDay, hoursBetween } from '@modelora/contracts';
import type { CalendarEventKind, NewEventOf, PlaceType, RuleChange, RulebookEntry, Standing, Storyline, StorylineType } from '@modelora/contracts';
import { hashValue } from '@modelora/utilities/random';

import { hallId } from './map.ts';
import { clamp, compareText, need, round2, sortedKeys } from './support.ts';
import type { Tick } from './tick.ts';

type FollowUp = RulebookEntry['followUps'][number];

/** Storyline types that open from the villagers' own doings, and are therefore limited in number. */
const EMERGENT: ReadonlySet<StorylineType> = new Set(['rivalry', 'feud', 'ambition', 'mentorship', 'decline']);

/** The place a rule names by type, for a subject: `house_hall` and `home` mean the subject's own. */
export function resolvePlace(tick: Tick, type: PlaceType, subject: { houseId: string | null; homeId: string | null }): string {
  const square = tick.fixedPlace('square');
  if (type === 'house_hall' || type === 'home') {
    const hall = subject.houseId === null ? null : hallId(subject.houseId);
    const own = type === 'home' ? (subject.homeId ?? hall) : hall;
    const place = own === null ? undefined : tick.state.places[own];
    // A hall still going up cannot hold a gathering: the square stands in.
    return place === undefined || (type === 'house_hall' && place.constructionStage < 4) ? square : place.id;
  }
  return tick.fixedPlace(type);
}

/** Starts a calendar event unless the same one is already running. Returns the event, or null. */
export function startCalendarEvent(
  tick: Tick,
  event: { kind: CalendarEventKind; placeId: string | null; subjectIds: readonly string[]; endsAt: string },
  causes: readonly string[],
): NewEventOf<'calendar.event_started'> | null {
  const subjectIds = [...event.subjectIds].sort(compareText);
  const running = Object.values(tick.state.calendarEvents).some(
    (other) => other.kind === event.kind && other.placeId === event.placeId && other.subjectIds.join('|') === subjectIds.join('|'),
  );
  if (running || hoursBetween(tick.hourId, event.endsAt) <= 0) return null;
  const eventId = hashValue(['calendar', event.kind, event.placeId, subjectIds, tick.hourId]);
  return tick.emit('calendar.event_started', { eventId, kind: event.kind, placeId: event.placeId, subjectIds, endsAt: event.endsAt }, { causes });
}

/** The hour a follow-up starts, for a signal applied at an hour (7.2). */
export function followUpHour(followUp: Pick<FollowUp, 'afterDays' | 'atHour'>, appliedHour: string): string {
  if (followUp.afterDays === 0 && followUp.atHour === null) return appliedHour;
  const at = hourOfDate(addDays(dateOfHour(appliedHour), followUp.afterDays), followUp.atHour ?? hourOfDay(appliedHour));
  // A time of day that has already passed today falls in the next hour instead.
  return hoursBetween(appliedHour, at) > 0 ? at : addHours(appliedHour, 1);
}

/** Starts the follow-ups of a rulebook entry that begin at this hour. Returns the next later start, or null. */
export function startFollowUps(
  tick: Tick,
  followUps: readonly FollowUp[],
  appliedHour: string,
  subject: { ids: readonly string[]; houseId: string | null; homeId: string | null },
  causes: readonly string[],
): string | null {
  let next: string | null = null;
  for (const followUp of followUps) {
    const start = followUpHour(followUp, appliedHour);
    const wait = hoursBetween(tick.hourId, start);
    if (wait > 0) {
      if (next === null || hoursBetween(start, next) > 0) next = start;
      continue;
    }
    startCalendarEvent(
      tick,
      { kind: followUp.event, placeId: resolvePlace(tick, followUp.place, subject), subjectIds: subject.ids, endsAt: addHours(start, followUp.durationHours) },
      causes,
    );
  }
  return next;
}

/**
 * Opens a storyline unless the same one is open already, or its type is an emergent one that has
 * reached the limit. Returns the storyline, or null.
 */
export function openStoryline(
  tick: Tick,
  storyline: { type: StorylineType; subjectIds: readonly string[]; anchorId: string | null; dueHour?: string | null },
  causes: readonly string[],
): Storyline | null {
  const open = sortedKeys(tick.state.storylines).map((id) => need(tick.state.storylines[id], 'storyline'));
  const sameType = open.filter((other) => other.type === storyline.type);
  const subjects = [...storyline.subjectIds].sort(compareText).join('|');
  if (sameType.some((other) => [...other.subjectIds].sort(compareText).join('|') === subjects && other.anchorId === storyline.anchorId)) return null;
  if (EMERGENT.has(storyline.type) && sameType.length >= tick.rules.storylines.maxOpenPerType) return null;
  const rule = tick.rules.storylines.types[storyline.type];
  const opened: Storyline = {
    id: hashValue(['storyline', storyline.type, storyline.subjectIds, storyline.anchorId, tick.hourId]),
    type: storyline.type,
    stage: need(rule.stages[0], `a first stage for ${storyline.type} storylines`).name,
    tension: rule.openTension,
    subjectIds: [...storyline.subjectIds],
    openedHour: tick.hourId,
    stageHour: tick.hourId,
    tensionGainHour: tick.hourId,
    dueHour: storyline.dueHour ?? null,
    anchorId: storyline.anchorId,
  };
  tick.emit('storyline.opened', { storyline: opened }, { causes });
  return opened;
}

export function closeStoryline(tick: Tick, storylineId: string, outcome: string, causes: readonly string[]): void {
  if (storylineId in tick.state.storylines) tick.emit('storyline.closed', { storylineId, outcome }, { causes });
}

/** The value after a rulebook change: `flat + perLoudness * loudness`, added to it or replacing it. */
export function changedValue(current: number, change: RuleChange, loudness: number): number {
  const amount = change.flat + change.perLoudness * loudness;
  return clamp(round2(change.mode === 'set' ? amount : current + amount), BOUNDS.standing.min, BOUNDS.standing.max);
}

/** Records a new standing for a citizen when it differs from the present one. */
export function setStanding(
  tick: Tick,
  citizenId: string,
  standing: Partial<Standing>,
  reason: NewEventOf<'citizen.standing_changed'>['payload']['reason'],
  causes: readonly string[],
): boolean {
  const current = tick.citizen(citizenId).standing;
  const bounded = (value: number): number => clamp(round2(value), BOUNDS.standing.min, BOUNDS.standing.max);
  const next = {
    skill: bounded(standing.skill ?? current.skill),
    wealth: bounded(standing.wealth ?? current.wealth),
    fame: bounded(standing.fame ?? current.fame),
  };
  if (next.skill === current.skill && next.wealth === current.wealth && next.fame === current.fame) return false;
  tick.emit('citizen.standing_changed', { citizenId, ...next, reason }, { causes });
  return true;
}
