// S4.13: all eleven storyline types open, advance and close. Also the feud stabiliser of S4.7.
import { STORYLINE_TYPES, addHours, dayNumber, previousHour } from '@modelora/contracts';
import type { Citizen, NewEvent, PayloadOf, Rules, Storyline, StorylineType, VillageState } from '@modelora/contracts';
import { castMember, foundedVillage, receive, rulesWith, sampleActionEvent, sampleHash, sampleSignal, shippedRules } from '@modelora/testkit';
import { describe, expect, it } from 'vitest';

import { updateAmbitions, updateRelationshipLabels } from './aftermath.ts';
import { runCalendar } from './calendar.ts';
import { closeStoryline, openStoryline } from './happenings.ts';
import { runSignals } from './signals.ts';
import { endingOf, gainTension, openEmergentStorylines, relatedEvents, runStorylineClock } from './storylines.ts';
import { compareText } from './support.ts';
import { Tick } from './tick.ts';

const rules = shippedRules();
const DAY_EVENT = sampleHash(0xda);
const HOUR = '2026-12-14T10'; // a Monday morning
const HERO = 'stonegate.ember.1'; // a builder
const RIVAL = 'windmere.flint.1'; // the other builder
const OTHER = 'riverhall.ember.1';

function withCitizen(state: VillageState, id: string, change: Partial<Citizen>): VillageState {
  return { ...state, citizens: { ...state.citizens, [id]: { ...state.citizens[id]!, ...change } } };
}

function story(type: StorylineType, overrides: Partial<Storyline> = {}): Storyline {
  const rule = rules.storylines.types[type];
  return { id: `s-${type}`, type, stage: rule.stages[0]!.name, tension: rule.openTension, subjectIds: [HERO], openedHour: previousHour(HOUR), stageHour: previousHour(HOUR), tensionGainHour: previousHour(HOUR), dueHour: null, anchorId: null, ...overrides };
}

function stage(change: (state: VillageState) => VillageState = (state) => state, hourId = HOUR, using: Rules = rules): Tick {
  const village = foundedVillage(8);
  const last = previousHour(hourId);
  const tick = new Tick(change({ ...village, clock: { ...village.clock, hourId: last, day: dayNumber(village.clock.foundingHour, last), dayEventId: DAY_EVENT } }), using, hourId, 'seed');
  runCalendar(tick);
  return tick;
}

const withStory = (storyline: Storyline, more: (state: VillageState) => VillageState = (state) => state) => (state: VillageState): VillageState => more({ ...state, storylines: { ...state.storylines, [storyline.id]: storyline } });

/** Runs the storyline clock and returns the storyline events it produced. */
function clock(tick: Tick): { type: string; payload: unknown }[] {
  const from = tick.events.length;
  runStorylineClock(tick);
  return tick.events.slice(from).filter((event) => event.type.startsWith('storyline.')).map((event) => ({ type: event.type, payload: event.payload }));
}

/** The stage a storyline is in after its clock has run with the stage entered so many hours ago. */
function after(type: StorylineType, stageName: string, hoursInStage: number, overrides: Partial<Storyline> = {}, more: (state: VillageState) => VillageState = (state) => state): string {
  const tick = stage(withStory(story(type, { stage: stageName, stageHour: addHours(HOUR, -hoursInStage), ...overrides }), more));
  const events = clock(tick);
  const closed = events.find((event) => event.type === 'storyline.closed');
  if (closed !== undefined) return `closed:${(closed.payload as PayloadOf<'storyline.closed'>).outcome}`;
  return tick.state.storylines[`s-${type}`]?.stage ?? 'gone';
}

const action = (citizenId: string, verb: PayloadOf<'action.performed'>['verb'], partnerId: string | null = null, driver: 'need' | 'event' = 'need'): NewEvent =>
  sampleActionEvent({ hourId: HOUR, at: `${HOUR}:05Z`, payload: { ...sampleActionEvent().payload, citizenId, verb, partnerId, driver, effects: { needs: [], emotions: [], relations: [] } } });

/** One test per storyline type. A type without a test fails the check below. */
const TYPES: Record<StorylineType, () => void> = {
  newcomer: () => {
    // Opens when a newcomer arrives (the rulebook's birth entry).
    const portrait = castMember(9);
    const birth = sampleSignal({ id: sampleHash(0x7b0), kind: 'birth', subjectId: portrait.id, houseId: portrait.houseId, loudness: 4, data: { portrait } });
    const base = stage();
    const arrived = receive(base.state, [birth], HOUR);
    const tick = new Tick(arrived.state, rules, HOUR, 'seed');
    runSignals(tick, arrived.due);
    const opened = Object.values(tick.state.storylines).find((storyline) => storyline.type === 'newcomer');
    expect(opened).toMatchObject({ stage: 'arrival', tension: 40, subjectIds: [portrait.id], anchorId: birth.id });
    // Advances by time alone: arrival 1h, introductions 6h, first work 24h, settled 48h, then it has run its course.
    expect(after('newcomer', 'arrival', 0)).toBe('arrival');
    expect(after('newcomer', 'arrival', 1)).toBe('introductions');
    expect(after('newcomer', 'introductions', 5)).toBe('introductions');
    expect(after('newcomer', 'introductions', 6)).toBe('first_work');
    expect(after('newcomer', 'first_work', 24)).toBe('settled');
    expect(after('newcomer', 'settled', 47)).toBe('settled');
    expect(after('newcomer', 'settled', 48)).toBe('closed:ran_its_course');
    // It ends when the newcomer leaves town or dies.
    expect(after('newcomer', 'arrival', 0, {}, (state) => withCitizen(state, HERO, { residence: 'outskirts' }))).toBe('closed:left');
    expect(after('newcomer', 'arrival', 0, {}, (state) => withCitizen(state, HERO, { status: 'dead' }))).toBe('closed:left');
    // Tension rises when people engage the newcomer.
    const quiet = stage(withStory(story('newcomer')));
    expect(relatedEvents(quiet, story('newcomer'), [action(OTHER, 'talk', HERO), action(HERO, 'talk', OTHER, 'event'), action(HERO, 'visit', RIVAL), action(HERO, 'work'), action(OTHER, 'talk', RIVAL)])).toBe(2);
  },
  rivalry: () => {
    // Opens between two of the same trade who are close in fame and not fond of each other.
    const close = (state: VillageState): VillageState => withCitizen(withCitizen(state, HERO, { standing: { skill: 50, wealth: 50, fame: 50 } }), RIVAL, { standing: { skill: 50, wealth: 50, fame: 58 } });
    const tick = stage(close);
    openEmergentStorylines(tick);
    const rivalries = Object.values(tick.state.storylines).filter((storyline) => storyline.type === 'rivalry');
    expect(rivalries).toMatchObject([{ stage: 'noticing', tension: 35, subjectIds: [HERO, RIVAL], anchorId: null }]);
    const open = (change: (state: VillageState) => VillageState): number => {
      const other = stage((state) => change(close(state)));
      openEmergentStorylines(other);
      return Object.values(other.state.storylines).filter((storyline) => storyline.type === 'rivalry').length;
    };
    // Not when fame is further apart than 10, when they like each other, or when one is ill.
    expect(open((state) => withCitizen(state, RIVAL, { standing: { skill: 50, wealth: 50, fame: 60.5 } }))).toBe(0);
    expect(open((state) => withCitizen(state, RIVAL, { standing: { skill: 50, wealth: 50, fame: 60 } }))).toBe(1);
    expect(open((state) => withCitizen(state, HERO, { relationships: { [RIVAL]: { affinity: 10, trust: 50, label: 'acquaintance', met: true } } }))).toBe(0);
    expect(open((state) => withCitizen(state, RIVAL, { relationships: { [HERO]: { affinity: 10, trust: 50, label: 'acquaintance', met: true } } }))).toBe(0);
    expect(open((state) => withCitizen(state, HERO, { relationships: { [RIVAL]: { affinity: 9, trust: 50, label: 'acquaintance', met: true } } }))).toBe(1);
    expect(open((state) => withCitizen(state, RIVAL, { status: 'ill' }))).toBe(0);
    expect(open((state) => withCitizen(state, RIVAL, { job: 'bard' }))).toBe(0);
    // Advances after 24 hours, or early at tension 55; competing lasts 48 hours or until 75; then the showdown.
    const pair = { subjectIds: [HERO, RIVAL] };
    expect(after('rivalry', 'noticing', 23, pair)).toBe('noticing');
    expect(after('rivalry', 'noticing', 24, pair)).toBe('competing');
    expect(after('rivalry', 'noticing', 1, { ...pair, tension: 55 })).toBe('competing');
    expect(after('rivalry', 'noticing', 1, { ...pair, tension: 54.9 })).toBe('noticing');
    expect(after('rivalry', 'competing', 1, { ...pair, tension: 75 })).toBe('showdown');
    expect(after('rivalry', 'showdown', 24, pair)).toBe('closed:ran_its_course');
    // Closes when it cools to 10, when one changes trade, or when one leaves.
    expect(after('rivalry', 'noticing', 1, { ...pair, tension: 10 })).toBe('closed:cooled');
    expect(after('rivalry', 'noticing', 1, { ...pair, tension: 10.1 })).toBe('noticing');
    expect(after('rivalry', 'noticing', 1, pair, (state) => withCitizen(state, RIVAL, { job: 'bard' }))).toBe('closed:parted');
    expect(after('rivalry', 'noticing', 1, pair, (state) => withCitizen(state, RIVAL, { status: 'dead' }))).toBe('closed:left');
    // Tension rises when the two act together.
    const quiet = stage(withStory(story('rivalry', pair)));
    expect(relatedEvents(quiet, story('rivalry', pair), [action(HERO, 'compete', RIVAL), action(RIVAL, 'compete', HERO, 'event'), action(HERO, 'talk', OTHER), action(RIVAL, 'argue', HERO), action(HERO, 'work')])).toBe(2);
  },
  feud: () => {
    // Opens when one citizen's affinity for another falls to -60.
    const hate = (affinity: number) => (state: VillageState): VillageState => withCitizen(state, HERO, { relationships: { [OTHER]: { affinity, trust: 5, label: 'enemy', met: true } } });
    const tick = stage(hate(-60));
    openEmergentStorylines(tick);
    expect(Object.values(tick.state.storylines).filter((storyline) => storyline.type === 'feud')).toMatchObject([{ stage: 'quarrel', tension: 50, subjectIds: [OTHER, HERO] }]);
    const mild = stage(hate(-59.9));
    openEmergentStorylines(mild);
    expect(Object.values(mild.state.storylines).filter((storyline) => storyline.type === 'feud')).toEqual([]);
    const pair = { subjectIds: [OTHER, HERO] };
    // A quarrel becomes an open feud after a day, or at tension 60.
    expect(after('feud', 'quarrel', 24, pair)).toBe('open_feud');
    expect(after('feud', 'quarrel', 1, { ...pair, tension: 60 })).toBe('open_feud');
    // An open feud does not end by time: only a climax (tension 85) or 21 quiet days bring reconciliation (7.7).
    expect(after('feud', 'open_feud', 500, { ...pair, tensionGainHour: addHours(HOUR, -100) })).toBe('open_feud');
    expect(after('feud', 'open_feud', 1, { ...pair, tension: 85 })).toBe('reconciliation');
    expect(after('feud', 'open_feud', 600, { ...pair, tensionGainHour: addHours(HOUR, -21 * 24 + 1) })).toBe('open_feud');
    expect(after('feud', 'open_feud', 600, { ...pair, tensionGainHour: addHours(HOUR, -21 * 24) })).toBe('reconciliation');
    expect(after('feud', 'reconciliation', 47, pair)).toBe('reconciliation');
    expect(after('feud', 'reconciliation', 48, pair)).toBe('closed:ran_its_course');
    expect(after('feud', 'quarrel', 1, { ...pair, tension: 5 })).toBe('closed:cooled');
    // The length of the quiet comes from the rules.
    const quick = rulesWith((changed) => (changed.behavior.stabilisers.feudReconcileDays = 2));
    const settled = stage(withStory(story('feud', { ...pair, stage: 'open_feud', tensionGainHour: addHours(HOUR, -48) })), HOUR, quick);
    clock(settled);
    expect(settled.state.storylines['s-feud']?.stage).toBe('reconciliation');
  },
  illness: () => {
    // Opens when a retirement is announced.
    const signal = sampleSignal({ id: sampleHash(0x7b1), kind: 'retirement_announced', subjectId: HERO, houseId: 'stonegate', valence: -0.5, data: { effectiveDate: '2026-12-20' } });
    const base = stage();
    const arrived = receive(base.state, [signal], HOUR);
    const tick = new Tick(arrived.state, rules, HOUR, 'seed');
    runSignals(tick, arrived.due);
    expect(Object.values(tick.state.storylines).find((storyline) => storyline.type === 'illness')).toMatchObject({ stage: 'diagnosis', tension: 55, subjectIds: [HERO] });
    // While the subject is ill it advances by time; it never runs out on its own before they die.
    const ill = (state: VillageState): VillageState => withCitizen(state, HERO, { status: 'ill', illness: { cause: 'retirement', sinceHour: HOUR, untilHour: null, retirementDate: null } });
    expect(after('illness', 'diagnosis', 5, {}, ill)).toBe('diagnosis');
    expect(after('illness', 'diagnosis', 6, {}, ill)).toBe('decline');
    expect(after('illness', 'decline', 48, {}, ill)).toBe('last_days');
    // It ends with death, or with recovery.
    expect(after('illness', 'decline', 1, {}, (state) => withCitizen(state, HERO, { status: 'dead' }))).toBe('closed:died');
    expect(after('illness', 'decline', 1)).toBe('closed:recovered');
    // Tension rises with every visit.
    const quiet = stage(withStory(story('illness'), ill));
    expect(relatedEvents(quiet, story('illness'), [action(OTHER, 'visit', HERO), action(HERO, 'talk', OTHER, 'event'), action(OTHER, 'work')])).toBe(1);
  },
  ambition: () => {
    // Opens when a citizen's ambition is well under way (progress 30 or more).
    const striving = (progress: number) => (state: VillageState): VillageState => withCitizen(state, HERO, { ambition: { kind: 'restore_the_house', progress, targetId: null } });
    const fallen = (standing: number) => (state: VillageState): VillageState => ({ ...state, houses: { ...state.houses, stonegate: { ...state.houses.stonegate!, standing } } });
    const tick = stage((state) => fallen(24)(striving(30)(state)));
    updateAmbitions(tick);
    expect(Object.values(tick.state.storylines).filter((storyline) => storyline.subjectIds[0] === HERO)).toMatchObject([{ type: 'ambition', stage: 'dreaming', tension: 25, anchorId: 'restore_the_house' }]);
    const early = stage((state) => fallen(20)(striving(25)(state)));
    updateAmbitions(early);
    expect(Object.values(early.state.storylines).filter((storyline) => storyline.subjectIds[0] === HERO)).toEqual([]);
    // Advances after two days, or early at tension 50; closes when the citizen moves on to another ambition.
    const held = { anchorId: 'restore_the_house' };
    const holding = striving(40);
    expect(after('ambition', 'dreaming', 47, held, holding)).toBe('dreaming');
    expect(after('ambition', 'dreaming', 48, held, holding)).toBe('striving');
    expect(after('ambition', 'dreaming', 1, { ...held, tension: 50 }, holding)).toBe('striving');
    expect(after('ambition', 'striving', 1, { ...held, tension: 80 }, holding)).toBe('within_reach');
    expect(after('ambition', 'within_reach', 48, held, holding)).toBe('closed:ran_its_course');
    expect(after('ambition', 'dreaming', 1, { anchorId: 'be_loved' }, holding)).toBe('closed:moved_on');
    // Tension rises when the citizen does what the ambition calls for.
    const quiet = stage(withStory(story('ambition', held), holding));
    expect(relatedEvents(quiet, story('ambition', held), [action(HERO, 'work'), action(HERO, 'perform'), action(HERO, 'rest'), action(OTHER, 'work')])).toBe(2);
  },
  election: () => {
    // Opens when an election is called, with the candidates as its subjects.
    const village = foundedVillage(8);
    const electionDay = '2027-01-08T08';
    const called = new Tick({ ...village, clock: { ...village.clock, hourId: previousHour(electionDay), day: 30, dayEventId: DAY_EVENT } }, rules, electionDay, 'seed');
    runCalendar(called);
    const opened = Object.values(called.state.storylines).find((storyline) => storyline.type === 'election');
    expect(opened).toMatchObject({ stage: 'called', tension: 60, anchorId: called.state.election?.id });
    expect(opened?.subjectIds).toEqual(called.state.election?.candidateIds);
    // While the vote is pending it moves from called to campaign.
    const pending = (state: VillageState): VillageState => ({ ...state, election: { id: 'e1', candidateIds: [HERO, OTHER], calledHour: previousHour(HOUR), decidesAt: addHours(HOUR, 30) } });
    const during = { anchorId: 'e1', subjectIds: [HERO, OTHER] };
    expect(after('election', 'called', 1, during, pending)).toBe('called');
    expect(after('election', 'called', 2, during, pending)).toBe('campaign');
    // Once the vote is over it goes straight to its last stage, and closes six hours later.
    expect(after('election', 'called', 0, during)).toBe('decided');
    expect(after('election', 'campaign', 1, during)).toBe('decided');
    expect(after('election', 'decided', 5, during)).toBe('decided');
    expect(after('election', 'decided', 6, during)).toBe('closed:ran_its_course');
    // A candidate who dies does not end the story of the election.
    expect(after('election', 'called', 1, during, (state) => withCitizen(pending(state), OTHER, { status: 'dead' }))).toBe('called');
    // Tension rises as candidates talk and perform.
    const quiet = stage(withStory(story('election', during), pending));
    expect(relatedEvents(quiet, story('election', during), [action(HERO, 'talk', RIVAL), action(OTHER, 'perform'), action(HERO, 'work'), action(RIVAL, 'talk', HERO, 'event'), action(RIVAL, 'perform')])).toBe(2);
  },
  rumor: () => {
    // Opens with a rumor (the rulebook's rumor entry).
    const signal = sampleSignal({ id: sampleHash(0x7b2), kind: 'rumor', subjectId: 'unknown', houseId: null, data: { strangerName: 'Moth' } });
    const base = stage();
    const arrived = receive(base.state, [signal], HOUR);
    const tick = new Tick(arrived.state, rules, HOUR, 'seed');
    runSignals(tick, arrived.due);
    const rumorId = Object.keys(tick.state.rumors)[0]!;
    expect(Object.values(tick.state.storylines).find((storyline) => storyline.type === 'rumor')).toMatchObject({ stage: 'whispers', tension: 30, subjectIds: ['stranger.moth'], anchorId: rumorId });
    // While the rumor lives the story advances by time; when the rumor is gone, so is the story.
    const alive = (state: VillageState): VillageState => ({ ...state, rumors: { r1: { id: 'r1', signalId: 'sig', stranger: null, summary: 'x', startedHour: HOUR, fadesAt: addHours(HOUR, 300) } } });
    const anchored = { anchorId: 'r1', subjectIds: ['stranger.moth'] };
    expect(after('rumor', 'whispers', 23, anchored, alive)).toBe('whispers');
    expect(after('rumor', 'whispers', 24, anchored, alive)).toBe('talk_of_the_town');
    expect(after('rumor', 'talk_of_the_town', 96, anchored, alive)).toBe('fading');
    expect(after('rumor', 'whispers', 1, anchored)).toBe('closed:faded');
    expect(after('rumor', 'whispers', 1, { ...anchored, anchorId: null }, alive)).toBe('closed:faded');
    // Tension rises every time the rumor is passed on.
    const quiet = stage(withStory(story('rumor', anchored), alive));
    const spread = (signalId: string): NewEvent => ({ ...action(HERO, 'talk'), type: 'gossip.spread', payload: { signalId, fromId: HERO, toIds: [OTHER], placeId: 'tavern' } });
    expect(relatedEvents(quiet, story('rumor', anchored), [spread('sig'), spread('other'), spread('sig'), action(HERO, 'talk', OTHER)])).toBe(2);
  },
  mentorship: () => {
    // Opens between two of the same trade, far apart in skill, who like each other. The more skilled is the mentor.
    const fond = { affinity: 40, trust: 60, label: 'friend' as const, met: true };
    const bond = (state: VillageState): VillageState =>
      withCitizen(withCitizen(state, HERO, { standing: { skill: 80, wealth: 50, fame: 80 }, relationships: { [RIVAL]: fond } }), RIVAL, { standing: { skill: 50, wealth: 50, fame: 20 }, relationships: { [HERO]: fond } });
    const tick = stage(bond);
    openEmergentStorylines(tick);
    expect(Object.values(tick.state.storylines).filter((storyline) => storyline.type === 'mentorship')).toMatchObject([{ stage: 'first_lessons', tension: 20, subjectIds: [HERO, RIVAL] }]);
    // Each then regards the other by their part in it.
    updateRelationshipLabels(tick);
    expect(tick.citizen(RIVAL).relationships[HERO]?.label).toBe('mentor');
    expect(tick.citizen(HERO).relationships[RIVAL]?.label).toBe('apprentice');
    const opens = (change: (state: VillageState) => VillageState): number => {
      const other = stage((state) => change(bond(state)));
      openEmergentStorylines(other);
      return Object.values(other.state.storylines).filter((storyline) => storyline.type === 'mentorship').length;
    };
    expect(opens((state) => withCitizen(state, RIVAL, { standing: { skill: 55.1, wealth: 50, fame: 20 } }))).toBe(0);
    expect(opens((state) => withCitizen(state, RIVAL, { standing: { skill: 55, wealth: 50, fame: 20 } }))).toBe(1);
    expect(opens((state) => withCitizen(state, RIVAL, { relationships: { [HERO]: { ...fond, affinity: 29 } } }))).toBe(0);
    expect(opens((state) => withCitizen(state, HERO, { relationships: { [RIVAL]: { ...fond, affinity: 29 } } }))).toBe(0);
    expect(opens((state) => withCitizen(state, RIVAL, { job: 'bard' }))).toBe(0);
    // With the skills the other way round, so are the parts.
    const reversed = stage((state) => withCitizen(withCitizen(bond(state), HERO, { standing: { skill: 20, wealth: 50, fame: 80 } }), RIVAL, { standing: { skill: 50, wealth: 50, fame: 20 }, relationships: { [HERO]: fond } }));
    openEmergentStorylines(reversed);
    expect(Object.values(reversed.state.storylines).find((storyline) => storyline.type === 'mentorship')?.subjectIds).toEqual([RIVAL, HERO]);
    // Advances by time, and closes after graduation or when they part.
    const pair = { subjectIds: [HERO, RIVAL] };
    expect(after('mentorship', 'first_lessons', 48, pair)).toBe('apprenticeship');
    expect(after('mentorship', 'apprenticeship', 120, pair)).toBe('graduation');
    expect(after('mentorship', 'graduation', 24, pair)).toBe('closed:ran_its_course');
    expect(after('mentorship', 'first_lessons', 1, pair, (state) => withCitizen(state, RIVAL, { job: 'bard' }))).toBe('closed:parted');
  },
  decline: () => {
    // Opens for a citizen whose fame stands well above what recent talk implies: nobody speaks of them any more.
    const tick = stage();
    openEmergentStorylines(tick);
    const declines = Object.values(tick.state.storylines).filter((storyline) => storyline.type === 'decline');
    // At most four are open at once: the four who have fallen furthest.
    expect(declines.map((storyline) => storyline.subjectIds[0])).toEqual(['oakhouse.ember.1', OTHER, HERO, 'windmere.ember.1']);
    expect(declines[0]).toMatchObject({ stage: 'slipping', tension: 30 });
    // Not for someone still talked about, nor for someone who never had much fame to lose.
    const talked = stage((state) => ({ ...state, news: { n: { signalId: 'n', eventId: 'e', kind: 'praise', subjectId: 'oakhouse.ember.1', houseId: 'oakhouse', valence: 0.5, loudness: 10, heard: 10, summary: 's', applyAt: previousHour(HOUR) } } }));
    openEmergentStorylines(talked);
    expect(Object.values(talked.state.storylines).filter((storyline) => storyline.type === 'decline').map((storyline) => storyline.subjectIds[0])).not.toContain('oakhouse.ember.1');
    const modest = stage((state) => withCitizen(state, HERO, { standing: { skill: 50, wealth: 50, fame: 14.9 } }));
    openEmergentStorylines(modest);
    expect(Object.values(modest.state.storylines).filter((storyline) => storyline.type === 'decline').map((storyline) => storyline.subjectIds[0])).not.toContain(HERO);
    // Slipping turns to forgotten after two days or at tension 50; it closes when it cools to 5.
    expect(after('decline', 'slipping', 48)).toBe('forgotten');
    expect(after('decline', 'slipping', 1, { tension: 50 })).toBe('forgotten');
    expect(after('decline', 'forgotten', 120)).toBe('comeback');
    expect(after('decline', 'comeback', 48)).toBe('closed:ran_its_course');
    expect(after('decline', 'slipping', 1, { tension: 5 })).toBe('closed:cooled');
    // Tension rises when the subject's standing changes, not when they have company.
    const quiet = stage(withStory(story('decline')));
    const standing = (citizenId: string): NewEvent => ({ ...action(HERO, 'talk'), type: 'citizen.standing_changed', payload: { citizenId, skill: 1, wealth: 1, fame: 1, reason: 'drift' } });
    expect(relatedEvents(quiet, story('decline'), [standing(HERO), standing(OTHER), action(OTHER, 'talk', HERO), action(HERO, 'work')])).toBe(1);
    expect(relatedEvents(quiet, story('rivalry', { subjectIds: [HERO, RIVAL] }), [standing(HERO)])).toBe(0);
  },
  festival: () => {
    // Opens with a festival called for a loud arrival.
    const portrait = castMember(9);
    const birth = sampleSignal({ id: sampleHash(0x7b3), kind: 'birth', subjectId: portrait.id, houseId: portrait.houseId, loudness: 8, data: { portrait } });
    const base = stage();
    const arrived = receive(base.state, [birth], HOUR);
    const tick = new Tick(arrived.state, rules, HOUR, 'seed');
    runSignals(tick, arrived.due);
    expect(Object.values(tick.state.storylines).find((storyline) => storyline.type === 'festival')).toMatchObject({ stage: 'preparations', tension: 45, subjectIds: [portrait.id] });
    // Preparations, revelry, the morning after, and then it is over.
    expect(after('festival', 'preparations', 1)).toBe('revelry');
    expect(after('festival', 'revelry', 3)).toBe('revelry');
    expect(after('festival', 'revelry', 4)).toBe('morning_after');
    expect(after('festival', 'morning_after', 12)).toBe('closed:ran_its_course');
    // A festival outlives a subject who leaves.
    expect(after('festival', 'revelry', 1, {}, (state) => withCitizen(state, HERO, { residence: 'outskirts' }))).toBe('revelry');
    const quiet = stage(withStory(story('festival')));
    expect(relatedEvents(quiet, story('festival'), [action(OTHER, 'celebrate'), action(RIVAL, 'celebrate'), action(HERO, 'talk', OTHER)])).toBe(2);
  },
  mourning: () => {
    // Opens with a death, carrying the hour of the funeral.
    const death = sampleSignal({ id: sampleHash(0x7b4), kind: 'death', subjectId: HERO, houseId: 'stonegate', loudness: 6, valence: -1 });
    const base = stage();
    const arrived = receive(base.state, [death], HOUR);
    const died = new Tick(arrived.state, rules, HOUR, 'seed');
    runSignals(died, arrived.due);
    const opened = Object.values(died.state.storylines).find((storyline) => storyline.type === 'mourning');
    expect(opened).toMatchObject({ stage: 'shock', tension: 80, subjectIds: [HERO], anchorId: death.id, dueHour: '2026-12-15T15' });

    // At that hour the funeral begins at the graveyard, the whole town learns of the death, and nothing more is due.
    const funeralHour = '2026-12-15T15';
    const atFuneral = new Tick({ ...died.state, clock: { ...died.state.clock, hourId: previousHour(funeralHour), day: 6 } }, rules, funeralHour, 'seed');
    const before = atFuneral.events.length;
    runStorylineClock(atFuneral);
    const events = atFuneral.events.slice(before);
    expect(events.find((event) => event.type === 'calendar.event_started')?.payload).toMatchObject({ kind: 'funeral', placeId: 'graveyard', subjectIds: [HERO], endsAt: '2026-12-15T17' });
    expect(atFuneral.state.storylines[opened!.id]?.dueHour).toBeNull();
    const told = events.find((event) => event.type === 'gossip.spread')?.payload as PayloadOf<'gossip.spread'>;
    expect(told).toMatchObject({ signalId: death.id, fromId: null, placeId: 'graveyard' });
    // Everyone alive who had not heard now has: seven living, of whom the housemate already knew.
    expect(told.toIds).toHaveLength(6);
    expect(atFuneral.townsfolk().every((citizen) => citizen.knowledge.includes(death.id))).toBe(true);
    // The vigil of the day before is long over and is not started again.
    expect(events.filter((event) => event.type === 'calendar.event_started')).toHaveLength(1);

    // Shock, vigil, funeral, remembrance: by time alone, though its subject is dead.
    const dead = (state: VillageState): VillageState => withCitizen(state, HERO, { status: 'dead', position: null, job: null });
    expect(after('mourning', 'shock', 2, {}, dead)).toBe('shock');
    expect(after('mourning', 'shock', 3, {}, dead)).toBe('vigil');
    expect(after('mourning', 'vigil', 12, {}, dead)).toBe('funeral');
    expect(after('mourning', 'funeral', 24, {}, dead)).toBe('remembrance');
    expect(after('mourning', 'remembrance', 71, {}, dead)).toBe('remembrance');
    expect(after('mourning', 'remembrance', 72, {}, dead)).toBe('closed:ran_its_course');
    const quiet = stage(withStory(story('mourning'), dead));
    expect(relatedEvents(quiet, story('mourning'), [action(OTHER, 'mourn'), action(RIVAL, 'mourn'), action(OTHER, 'rest')])).toBe(2);
  },
};

describe('storylines (S4.13)', () => {
  it('has a test for each of the 11 types', () => {
    expect(Object.keys(TYPES).sort(compareText)).toEqual([...STORYLINE_TYPES].sort(compareText));
    expect(STORYLINE_TYPES).toHaveLength(11);
  });

  it.each(STORYLINE_TYPES)('%s opens, advances and closes', (type) => {
    TYPES[type]();
  });
});

describe('the storyline clock', () => {
  it('records a change of stage, with the stage before, and remembers it for the scenes of the hour', () => {
    const tick = stage(withStory(story('newcomer', { stageHour: addHours(HOUR, -1), tension: 44, dueHour: '2026-12-20T10' })));
    expect(clock(tick)).toEqual([{ type: 'storyline.advanced', payload: { storylineId: 's-newcomer', stage: 'introductions', previousStage: 'arrival', tension: 44, dueHour: '2026-12-20T10' } }]);
    expect(tick.stageChanges.has('s-newcomer')).toBe(true);
    expect(tick.state.storylines['s-newcomer']).toMatchObject({ stage: 'introductions', stageHour: HOUR });
    expect(tick.events.at(-1)?.causes).toEqual([DAY_EVENT]);
    const still = stage(withStory(story('newcomer', { stageHour: HOUR })));
    expect(clock(still)).toEqual([]);
    expect(still.stageChanges.size).toBe(0);
  });

  it('treats a stage the rules no longer name as the last one', () => {
    expect(after('newcomer', 'renamed_stage', 47)).toBe('renamed_stage');
    expect(after('newcomer', 'renamed_stage', 48)).toBe('closed:ran_its_course');
  });

  it('handles every open storyline in one pass, in id order', () => {
    const both = (state: VillageState): VillageState => ({ ...state, storylines: { b: story('festival', { id: 'b', stageHour: addHours(HOUR, -1) }), a: story('newcomer', { id: 'a', stageHour: addHours(HOUR, -1) }) } });
    const tick = stage(both);
    expect(clock(tick).map((event) => (event.payload as PayloadOf<'storyline.advanced'>).storylineId)).toEqual(['a', 'b']);
  });

  it('starts a due follow-up from the rules even when the news that opened the story is forgotten', () => {
    const due = story('mourning', { dueHour: HOUR, openedHour: '2026-12-13T09', anchorId: 'forgotten-signal', stageHour: HOUR });
    const tick = stage(withStory(due, (state) => withCitizen(state, HERO, { status: 'dead', position: null })));
    const from = tick.events.length;
    runStorylineClock(tick);
    const started = tick.events.slice(from).filter((event) => event.type === 'calendar.event_started').map((event) => event.payload);
    // The funeral of a death applied on the 13th falls on the 14th at 15:00: not yet, at 10:00, so it stays due.
    expect(started).toEqual([]);
    expect(tick.state.storylines['s-mourning']?.dueHour).toBe('2026-12-14T15');
    expect(tick.events.slice(from).some((event) => event.type === 'gossip.spread')).toBe(false);
  });

  it('clears a due hour that nothing in the rules answers to', () => {
    const tick = stage(withStory(story('decline', { dueHour: HOUR, stageHour: HOUR })));
    clock(tick);
    expect(tick.state.storylines['s-decline']?.dueHour).toBeNull();
  });
});

describe('endings', () => {
  it('names why a storyline is over, or says it goes on', () => {
    const tick = stage();
    expect(endingOf(tick, story('rivalry', { subjectIds: [HERO, RIVAL] }))).toBeNull();
    expect(endingOf(tick, story('newcomer', { subjectIds: ['nobody.at.all'] }))).toBe('left');
    expect(endingOf(tick, story('illness', { subjectIds: ['nobody.at.all'] }))).toBe('died');
    expect(endingOf(tick, story('mourning', { subjectIds: ['nobody.at.all'] }))).toBeNull();
    expect(endingOf(tick, story('festival', { subjectIds: ['nobody.at.all'] }))).toBeNull();
    expect(endingOf(tick, story('rivalry', { subjectIds: [HERO, OTHER] }))).toBe('parted');
    expect(endingOf(tick, story('ambition', { anchorId: tick.citizen(HERO).ambition?.kind ?? null }))).toBeNull();
    expect(endingOf(tick, story('ambition', { anchorId: 'see_everything' }))).toBe('moved_on');
  });
});

describe('tension', () => {
  const pair = { subjectIds: [HERO, RIVAL] };

  it('rises by the gain of the type for each related event, when the rise is large enough to tell', () => {
    const tick = stage(withStory(story('rivalry', pair)));
    const from = tick.events.length;
    gainTension(tick, [action(HERO, 'compete', RIVAL)]);
    // One event of a rivalry gains 8, which is the step: it is recorded.
    expect(tick.events.slice(from).map((event) => event.payload)).toEqual([{ storylineId: 's-rivalry', stage: 'noticing', previousStage: 'noticing', tension: 43, dueHour: null }]);
    expect(tick.state.storylines['s-rivalry']).toMatchObject({ tension: 43, tensionGainHour: HOUR, stageHour: previousHour(HOUR) });
    expect(tick.stageChanges.size).toBe(0);
  });

  it('lets a small rise pass unrecorded, unless it carries the story over the threshold of its stage', () => {
    // An ambition gains 5 per event, under the step of 8.
    const held = { anchorId: 'become_mayor' };
    const one = stage(withStory(story('ambition', held), (state) => withCitizen(state, HERO, { ambition: { kind: 'become_mayor', progress: 40, targetId: null } })));
    const from = one.events.length;
    gainTension(one, [action(HERO, 'talk', OTHER)]);
    expect(one.events).toHaveLength(from);
    gainTension(one, [action(HERO, 'talk', OTHER), action(HERO, 'perform')]);
    expect(one.state.storylines['s-ambition']?.tension).toBe(35);
    // At 46, one event reaches the threshold of 50 for the stage "dreaming".
    const near = stage(withStory(story('ambition', { ...held, tension: 46 }), (state) => withCitizen(state, HERO, { ambition: { kind: 'become_mayor', progress: 40, targetId: null } })));
    gainTension(near, [action(HERO, 'talk', OTHER)]);
    expect(near.state.storylines['s-ambition']?.tension).toBe(51);
    const below = stage(withStory(story('ambition', { ...held, tension: 44 }), (state) => withCitizen(state, HERO, { ambition: { kind: 'become_mayor', progress: 40, targetId: null } })));
    gainTension(below, [action(HERO, 'talk', OTHER)]);
    expect(below.state.storylines['s-ambition']?.tension).toBe(44);
  });

  it('never passes 100, records the last step to the ceiling however small, and nothing when nothing happened', () => {
    const tick = stage(withStory(story('rivalry', { ...pair, tension: 95 })));
    gainTension(tick, [action(HERO, 'compete', RIVAL), action(HERO, 'argue', RIVAL)]);
    expect(tick.state.storylines['s-rivalry']?.tension).toBe(100);
    const from = tick.events.length;
    gainTension(tick, [action(HERO, 'compete', RIVAL)]);
    gainTension(tick, []);
    expect(tick.events).toHaveLength(from);
  });
});

describe('opening and closing', () => {
  it('opens a storyline at the first stage and opening tension of its type', () => {
    const tick = stage();
    const opened = openStoryline(tick, { type: 'feud', subjectIds: [HERO, OTHER], anchorId: null }, [DAY_EVENT]);
    expect(opened).toEqual({ id: opened?.id, type: 'feud', stage: 'quarrel', tension: 50, subjectIds: [HERO, OTHER], openedHour: HOUR, stageHour: HOUR, tensionGainHour: HOUR, dueHour: null, anchorId: null });
    expect(tick.state.storylines[opened!.id]).toEqual(opened);
    expect(tick.events.at(-1)).toMatchObject({ type: 'storyline.opened', causes: [DAY_EVENT] });
    expect(openStoryline(tick, { type: 'mourning', subjectIds: [HERO], anchorId: 'x', dueHour: '2026-12-15T15' }, [DAY_EVENT])?.dueHour).toBe('2026-12-15T15');
  });

  it('does not open the same storyline twice, whatever order its subjects are given in', () => {
    const tick = stage();
    openStoryline(tick, { type: 'feud', subjectIds: [HERO, OTHER], anchorId: null }, [DAY_EVENT]);
    const from = tick.events.length;
    expect(openStoryline(tick, { type: 'feud', subjectIds: [OTHER, HERO], anchorId: null }, [DAY_EVENT])).toBeNull();
    expect(tick.events).toHaveLength(from);
    // Another anchor, another pair, or another type is another story.
    expect(openStoryline(tick, { type: 'feud', subjectIds: [HERO, OTHER], anchorId: 'x' }, [DAY_EVENT])).not.toBeNull();
    expect(openStoryline(tick, { type: 'feud', subjectIds: [HERO, RIVAL], anchorId: null }, [DAY_EVENT])).not.toBeNull();
    expect(openStoryline(tick, { type: 'rivalry', subjectIds: [HERO, OTHER], anchorId: null }, [DAY_EVENT])).not.toBeNull();
  });

  it('keeps at most four of each emergent type open, and does not limit the types that news opens', () => {
    const tick = stage();
    const ids = Object.keys(tick.state.citizens);
    const opened = ids.slice(1, 7).map((id) => openStoryline(tick, { type: 'feud', subjectIds: [ids[0]!, id], anchorId: null }, [DAY_EVENT]));
    expect(opened.filter((storyline) => storyline !== null)).toHaveLength(4);
    const mournings = ids.slice(0, 6).map((id) => openStoryline(tick, { type: 'mourning', subjectIds: [id], anchorId: id }, [DAY_EVENT]));
    expect(mournings.filter((storyline) => storyline !== null)).toHaveLength(6);
    const two = rulesWith((changed) => (changed.storylines.maxOpenPerType = 2));
    const limited = stage((state) => state, HOUR, two);
    expect(ids.slice(1, 7).map((id) => openStoryline(limited, { type: 'rivalry', subjectIds: [ids[0]!, id], anchorId: null }, [DAY_EVENT])).filter((storyline) => storyline !== null)).toHaveLength(2);
  });

  it('closes a storyline once', () => {
    const tick = stage(withStory(story('feud')));
    closeStoryline(tick, 's-feud', 'reconciled', [DAY_EVENT]);
    expect(tick.events.at(-1)).toMatchObject({ type: 'storyline.closed', payload: { storylineId: 's-feud', outcome: 'reconciled' } });
    const from = tick.events.length;
    closeStoryline(tick, 's-feud', 'reconciled', [DAY_EVENT]);
    expect(tick.events).toHaveLength(from);
  });

  it('opens the closest rivalries first', () => {
    const fame = (value: number) => ({ job: 'bard' as const, standing: { skill: 50, wealth: 50, fame: value } });
    const one = rulesWith((changed) => (changed.storylines.maxOpenPerType = 1));
    const tick = stage((state) => withCitizen(withCitizen(withCitizen(state, HERO, fame(50)), RIVAL, fame(57)), OTHER, fame(52)), HOUR, one);
    openEmergentStorylines(tick);
    expect(Object.values(tick.state.storylines).filter((storyline) => storyline.type === 'rivalry').map((storyline) => storyline.subjectIds)).toEqual([[OTHER, HERO]]);
  });
});
