/**
 * Step 1 of a tick (MODELORA.md 7.1, 5.3): the calendar. Opens the day, changes the weather,
 * starts and ends recurring events, and runs elections.
 */
import { EMOTIONS, WEATHERS, addDays, addHours, hourOfDate, hoursBetween, weekdayOf } from '@modelora/contracts';
import type { Citizen, Laws, Rules, Weather } from '@modelora/contracts';
import { hashValue } from '@modelora/utilities/random';

import { isInTown } from './fold.ts';
import { openStoryline, resolvePlace, setStanding, startCalendarEvent } from './happenings.ts';
import { compareText, need, sortedKeys } from './support.ts';
import type { Tick } from './tick.ts';
import { recentLoudness, seasonOf } from './world.ts';

/** The state of a building at a stage of construction: open from stage 4. */
function constructionState(stage: number): 'open' | 'construction3' | 'construction2' | 'construction1' {
  if (stage >= 4) return 'open';
  if (stage === 3) return 'construction3';
  if (stage === 2) return 'construction2';
  return 'construction1';
}

/** The constants the fold needs to let time pass, copied from the rules into the log every day (D-010). */
export function lawsOf(rules: Rules): Laws {
  const retention = {} as Laws['emotionRetentionPerHour'];
  for (const emotion of EMOTIONS) retention[emotion] = 0.5 ** (1 / rules.appraisal.halfLifeHours[emotion]);
  const { stabilisers } = rules.behavior;
  return {
    needDecayPerHour: { ...rules.behavior.needs.decayPerHour },
    emotionRetentionPerHour: retention,
    affinityDriftPerDay: stabilisers.affinityDriftPerDay,
    tensionDecayPerDay: stabilisers.tensionDecayPerDay,
    newsRetentionDays: stabilisers.newsRetentionDays,
    attentionWindowDays: rules.admission.windowDays,
  };
}

/** Whether two dates are the same day of the year, in different years. */
export function isAnniversary(date: string, of: string): boolean {
  return date.slice(5) === of.slice(5) && date.slice(0, 4) !== of.slice(0, 4);
}

/** The fame a citizen drifts toward: what the recent talk about them implies (7.7). */
export function impliedFame(tick: Tick, citizenId: string): number {
  const { fameWindowDays, famePerLoudness } = tick.rules.behavior.stabilisers;
  return Math.min(100, famePerLoudness * recentLoudness(tick.state, citizenId, tick.hourId, fameWindowDays));
}

function startDay(tick: Tick): void {
  const { rules } = tick;
  const season = seasonOf(rules.calendar, tick.date);
  tick.emit('calendar.day_started', { date: tick.date, day: tick.day, weekday: weekdayOf(tick.date), season, laws: lawsOf(rules) }, { causes: [] });
  tick.dayStarted = true;

  const weights = rules.calendar.weather[season];
  const weather: Weather = tick.random.fork('weather').weighted(WEATHERS, (kind) => weights[kind]);
  if (weather !== tick.state.weather) tick.emit('weather.changed', { weather, previous: tick.state.weather }, { causes: [] });

  // Fame drifts toward what recent talk implies (7.7).
  const step = rules.behavior.stabilisers.fameDriftPerDay;
  for (const citizen of tick.townsfolk()) {
    const target = impliedFame(tick, citizen.id);
    const { fame } = citizen.standing;
    const drifted = fame > target ? Math.max(target, fame - step) : Math.min(target, fame + step);
    setStanding(tick, citizen.id, { fame: drifted }, 'drift', [tick.dayCause]);
  }

  // Buildings go up one stage per town day (5.4); `constructionState` names each stage.
  for (const placeId of sortedKeys(tick.state.places)) {
    const place = need(tick.state.places[placeId], 'place');
    if (place.constructionStage >= 4) continue;
    const stage = place.constructionStage + 1;
    const state = constructionState(stage);
    tick.emit('place.construction_advanced', { place: { ...place, constructionStage: stage, state } }, { causes: [tick.dayCause] });
  }
}

function recurringEvents(tick: Tick): void {
  const { calendar } = tick.rules;
  const weekday = weekdayOf(tick.date);
  const within = (startHour: number, durationHours: number): string | null => {
    const start = hourOfDate(tick.date, startHour);
    const end = addHours(start, durationHours);
    return hoursBetween(start, tick.hourId) >= 0 && hoursBetween(tick.hourId, end) > 0 ? end : null;
  };

  if (weekday === calendar.restDay) {
    startCalendarEvent(tick, { kind: 'rest_day', placeId: null, subjectIds: [], endsAt: hourOfDate(addDays(tick.date, 1), 0) }, []);
  }
  if (weekday === calendar.marketDay && tick.hour >= calendar.marketHours.startHour && tick.hour < calendar.marketHours.endHour) {
    startCalendarEvent(tick, { kind: 'market_day', placeId: tick.fixedPlace('market'), subjectIds: [], endsAt: hourOfDate(tick.date, calendar.marketHours.endHour) }, []);
  }
  const founding = tick.state.clock.foundingHour.slice(0, 10);
  const festivalEnd = within(calendar.foundersFestival.startHour, calendar.foundersFestival.durationHours);
  if (isAnniversary(tick.date, founding) && festivalEnd !== null) {
    startCalendarEvent(tick, { kind: 'founders_festival', placeId: tick.fixedPlace('square'), subjectIds: [], endsAt: festivalEnd }, []);
  }
  const birthdayEnd = within(calendar.birthday.startHour, calendar.birthday.durationHours);
  if (birthdayEnd !== null) {
    for (const citizen of tick.townsfolk()) {
      if (!isAnniversary(tick.date, citizen.bornHour.slice(0, 10))) continue;
      const placeId = resolvePlace(tick, 'house_hall', citizen);
      startCalendarEvent(tick, { kind: 'birthday', placeId, subjectIds: [citizen.id], endsAt: birthdayEnd }, []);
    }
  }
}

/** Who a citizen votes for: the candidate with the best mix of fame and the voter's own liking (5.3). */
export function voteOf(voter: Citizen, candidates: readonly Citizen[], rules: Rules['calendar']['election']): string {
  let choice: { id: string; appeal: number } | null = null;
  for (const candidate of candidates) {
    const liking = candidate.id === voter.id ? 100 : (voter.relationships[candidate.id]?.affinity ?? 0);
    const appeal = candidate.standing.fame * rules.fameWeight + liking * rules.affinityWeight;
    if (choice === null || appeal > choice.appeal) choice = { id: candidate.id, appeal };
  }
  return need(choice, 'a candidate to vote for').id;
}

function elections(tick: Tick): void {
  const rules = tick.rules.calendar.election;
  const { state } = tick;
  const eligible = tick.townsfolk().filter((citizen) => citizen.status === 'alive');

  if (state.election === null && tick.day - state.lastElectionDay >= rules.everyDays && tick.hour >= rules.calledAtHour && eligible.length > 0) {
    const candidateIds = [...eligible]
      .sort((a, b) => b.standing.fame - a.standing.fame || compareText(a.id, b.id))
      .slice(0, rules.maxCandidates)
      .map((citizen) => citizen.id)
      .sort(compareText);
    const planned = hourOfDate(tick.date, rules.decidedAtHour);
    const decidesAt = hoursBetween(tick.hourId, planned) > 0 ? planned : addHours(tick.hourId, 1);
    const electionId = hashValue(['election', tick.day]);
    const called = tick.emit('election.called', { electionId, candidateIds, decidesAt }, { causes: [tick.dayCause] });
    startCalendarEvent(tick, { kind: 'election', placeId: tick.fixedPlace('square'), subjectIds: candidateIds, endsAt: decidesAt }, [called.id]);
    openStoryline(tick, { type: 'election', subjectIds: candidateIds, anchorId: electionId }, [called.id]);
    return;
  }

  const election = tick.state.election;
  if (election === null || hoursBetween(election.decidesAt, tick.hourId) < 0) return;
  const voters = tick.townsfolk();
  const standing = election.candidateIds.map((id) => tick.citizen(id)).filter(isInTown);
  // If every candidate is gone, the town chooses among everyone.
  const candidates = standing.length > 0 ? standing : voters;
  if (candidates.length === 0) return;
  const votes = new Map<string, number>(candidates.map((candidate) => [candidate.id, 0]));
  for (const voter of voters) {
    const choice = voteOf(voter, candidates, rules);
    votes.set(choice, (votes.get(choice) ?? 0) + 1);
  }
  const winner = [...candidates].sort(
    (a, b) => (votes.get(b.id) ?? 0) - (votes.get(a.id) ?? 0) || b.standing.fame - a.standing.fame || compareText(a.id, b.id),
  )[0];
  tick.emit(
    'election.decided',
    {
      electionId: election.id,
      winnerId: need(winner, 'an election winner').id,
      previousMayorId: tick.state.mayorId,
      tally: candidates.map((candidate) => ({ citizenId: candidate.id, votes: votes.get(candidate.id) ?? 0 })).sort((a, b) => compareText(a.citizenId, b.citizenId)),
    },
    { causes: [tick.dayCause] },
  );
}

export function runCalendar(tick: Tick): void {
  if (tick.state.clock.dayEventId === null || tick.state.clock.day !== tick.day) startDay(tick);

  for (const eventId of sortedKeys(tick.state.calendarEvents)) {
    const event = need(tick.state.calendarEvents[eventId], 'calendar event');
    if (hoursBetween(event.endsAt, tick.hourId) >= 0) tick.emit('calendar.event_ended', { eventId, kind: event.kind }, { causes: [] });
  }
  recurringEvents(tick);

  // An outage lasts the day (7.2).
  for (const citizen of tick.townsfolk()) {
    const until = citizen.illness?.cause === 'outage' ? citizen.illness.untilHour : null;
    if (until !== null && hoursBetween(until, tick.hourId) >= 0) tick.emit('citizen.recovered', { citizenId: citizen.id }, { causes: [tick.dayCause] });
  }
  // A rumor fades when nothing confirms it in time (6.6).
  for (const rumorId of sortedKeys(tick.state.rumors)) {
    const rumor = need(tick.state.rumors[rumorId], 'rumor');
    if (hoursBetween(rumor.fadesAt, tick.hourId) >= 0) tick.emit('rumor.faded', { rumorId }, { causes: [tick.dayCause] });
  }
  elections(tick);
}
