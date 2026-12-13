// S4.8 (choosing and scheduling actions), S4.9 (gossip), S4.11 (the economy), and the
// repetition stabiliser of S4.7.
import { EMOTIONS, VERBS, dayNumber, previousHour } from '@modelora/contracts';
import type { CalendarEvent, Citizen, Emotion, NewsItem, PayloadOf, Rules, Verb, VillageState } from '@modelora/contracts';
import { foundedVillage, rulesWith, sampleHash, shippedRules } from '@modelora/testkit';
import { describe, expect, it } from 'vitest';

import { chooseAmong, customersServed, fitsCalendar, runActions, runningStreak, temperedAffinity, utilityOf, verbAllowedNow } from './actions.ts';
import { runCalendar } from './calendar.ts';
import { cornerPathSteps } from './map.ts';
import { compareText } from './support.ts';
import { Tick } from './tick.ts';

const rules = shippedRules();
const DAY_EVENT = sampleHash(0xda);
const HOUR = '2026-12-11T10'; // a Friday morning
const HERO = 'stonegate.ember.1'; // a builder at workshop-row/work-1
const RIVAL = 'windmere.flint.1'; // the other builder
const OTHER = 'riverhall.ember.1';
const CALM = { joy: 0, pride: 0, envy: 0, fear: 0, sadness: 0, anger: 0, shame: 0, grief: 0 };
const SATED = { energy: 100, income: 100, company: 100, respect: 100, purpose: 100 };
/** No weather keeps anyone in or out: for tests of something else, whatever weather the seed draws. */
const NO_WEATHER = { clear: 0, cloudy: 0, fog: 0, rain: 0, snow: 0 };

type Action = PayloadOf<'action.performed'>;

function withCitizen(state: VillageState, id: string, change: Partial<Citizen>): VillageState {
  return { ...state, citizens: { ...state.citizens, [id]: { ...state.citizens[id]!, ...change } } };
}

function everyone(state: VillageState, change: Partial<Citizen>): VillageState {
  let changed = state;
  for (const id of Object.keys(state.citizens)) changed = withCitizen(changed, id, change);
  return changed;
}

/** A tick whose calendar step has run, on a village that lived up to the hour before. */
function stage(options: { change?: (state: VillageState) => VillageState; hourId?: string; using?: Rules; size?: number } = {}): Tick {
  const hourId = options.hourId ?? HOUR;
  const village = foundedVillage(options.size ?? 8);
  const last = previousHour(hourId);
  const lived = { ...village, clock: { ...village.clock, hourId: last, day: dayNumber(village.clock.foundingHour, last), dayEventId: DAY_EVENT } };
  const tick = new Tick((options.change ?? ((state) => state))(lived), options.using ?? rules, hourId, 'seed');
  runCalendar(tick);
  return tick;
}

function act(tick: Tick): Action[] {
  const from = tick.events.length;
  runActions(tick);
  return tick.events.slice(from).filter((event) => event.type === 'action.performed').map((event) => event.payload);
}

const by = (actions: Action[], citizenId: string): Action[] => actions.filter((action) => action.citizenId === citizenId);

/** Rules under which the best candidate is always chosen, and changed as asked. */
function sure(change: (rules: Rules) => void = () => undefined): Rules {
  return rulesWith((changed) => {
    changed.behavior.choice.temperature = 0.0001;
    change(changed);
  });
}

/** Rules under which one verb is always the best thing to do, when it can be done at all. */
const favouring = (verb: Verb, amount = 20): Rules => sure((changed) => (changed.behavior.verbs[verb].base += amount));

const event = (kind: CalendarEvent['kind'], placeId: string | null, subjectIds: string[] = []): CalendarEvent => ({ id: `e-${kind}`, kind, placeId, subjectIds, startedHour: previousHour(HOUR), endsAt: '2026-12-12T20' });


/** The part of the day an hour falls in, as the rules name them. */
function partOfDay(hour: number): 'night' | 'dawn' | 'day' | 'dusk' | 'evening' {
  if (hour >= 22 || hour < 5) return 'night';
  if (hour < 7) return 'dawn';
  if (hour < 18) return 'day';
  if (hour < 20) return 'dusk';
  return 'evening';
}

describe('a scheduled hour (S4.8)', () => {
  it('gives every citizen in town one to three actions', () => {
    const tick = stage();
    const actions = act(tick);
    for (const citizen of tick.townsfolk()) {
      const own = by(actions, citizen.id);
      expect(own.length, citizen.id).toBeGreaterThanOrEqual(1);
      expect(own.length, citizen.id).toBeLessThanOrEqual(3);
    }
    expect(new Set(actions.map((action) => action.citizenId)).size).toBe(8);
  });

  it('never overlaps one citizen\'s actions, and keeps each inside the hour and at least ten minutes long', () => {
    const tick = stage();
    const actions = act(tick);
    for (const citizen of tick.townsfolk()) {
      let free = 0;
      for (const action of by(actions, citizen.id)) {
        expect(action.startMinute, `${citizen.id} ${action.verb}`).toBeGreaterThanOrEqual(free);
        expect(action.durationMinutes).toBeGreaterThanOrEqual(10);
        free = action.startMinute + Math.ceil(action.walkMinutes) + action.durationMinutes;
        expect(free).toBeLessThanOrEqual(60);
      }
    }
  });

  it('targets an existing spot, and walks there from where the citizen stood at 10 tiles a minute', () => {
    const tick = stage();
    const actions = act(tick);
    const start = stage().state;
    for (const citizen of tick.townsfolk()) {
      let at: [number, number] = [start.citizens[citizen.id]!.position!.x, start.citizens[citizen.id]!.position!.y];
      for (const action of by(actions, citizen.id)) {
        const spot = tick.spot(action.placeId, action.spotId);
        expect(action.walkMinutes).toBe(cornerPathSteps(action.path) / 10);
        if (action.path.length > 0) {
          expect(action.path[0]).toEqual(at);
          expect(action.path.at(-1)).toEqual([spot.x, spot.y]);
          action.path.forEach((tile, index) => {
            const previous = action.path[index - 1];
            // Corner tiles: each leg runs along a row or a column.
            if (previous !== undefined) expect(tile[0] === previous[0] || tile[1] === previous[1]).toBe(true);
          });
        } else {
          expect([spot.x, spot.y]).toEqual(at);
        }
        at = [spot.x, spot.y];
      }
      expect(tick.citizen(citizen.id).position).toMatchObject({ x: at[0], y: at[1] });
    }
  });

  it('is the same every time for the same seed, and differs with another seed', () => {
    const tick = stage();
    const actions = act(tick);
    expect(act(stage())).toEqual(actions);
    const other = new Tick(stage().state, rules, HOUR, 'another seed');
    other.state = stage().state;
    // The calendar already ran in the state; only the dice differ.
    expect(act(other)).not.toEqual(actions);
  });

  it('pairs every shared action: the partner acts at the same place and time, as part of the same scene', () => {
    const tick = stage();
    const actions = act(tick);
    const shared = actions.filter((action) => action.partnerId !== null);
    expect(shared.length).toBeGreaterThan(0);
    for (const action of shared) {
      const mirror = actions.find((other) => other.citizenId === action.partnerId && other.partnerId === action.citizenId && other.sceneKey === action.sceneKey);
      expect(mirror, `${action.citizenId} ${action.verb}`).toBeDefined();
      expect(mirror?.placeId).toBe(action.placeId);
      expect(mirror?.durationMinutes).toBe(action.durationMinutes);
      expect(mirror!.startMinute + Math.ceil(mirror!.walkMinutes)).toBe(action.startMinute + Math.ceil(action.walkMinutes));
      expect(action.sceneKey).not.toBeNull();
    }
  });
});

describe('night and day (5.3)', () => {
  it('sends everyone to bed at night: one hour of rest at their own bed', () => {
    const tick = stage({ hourId: '2026-12-11T02' });
    const actions = act(tick);
    expect(actions).toHaveLength(8);
    for (const action of actions) {
      expect(action).toMatchObject({ verb: 'rest', durationMinutes: 60, startMinute: 0, walkMinutes: 0, path: [], partnerId: null, driver: 'need', sceneKey: null, score: 0 });
      expect(action.placeId).toBe(tick.citizen(action.citizenId).homeId);
      expect(tick.spot(action.placeId, action.spotId).kind).toBe('bed');
      // Ten minutes of rest restores 2.5 energy.
      expect(action.effects).toEqual({ needs: [{ citizenId: action.citizenId, need: 'energy', delta: 15 }], emotions: [], relations: [] });
    }
  });

  it('gives a citizen with no recorded position a walk that starts at their bed', () => {
    const tick = stage({ hourId: '2026-12-11T02', change: (state) => withCitizen(state, HERO, { position: null }) });
    const [rest] = by(act(tick), HERO);
    const bed = tick.bed(tick.citizen(HERO)).spot;
    expect(rest).toMatchObject({ verb: 'rest', path: [[bed.x, bed.y]], walkMinutes: 0 });
    expect(tick.citizen(HERO).position).toEqual({ placeId: 'stonegate-home-1', spotId: bed.id, x: bed.x, y: bed.y });
  });

  it('keeps the dead and those on the outskirts out of the hour altogether', () => {
    const tick = stage({ change: (state) => withCitizen(withCitizen(state, HERO, { status: 'dead', position: null }), RIVAL, { residence: 'outskirts', position: null }) });
    const actions = act(tick);
    expect(by(actions, HERO)).toEqual([]);
    expect(by(actions, RIVAL)).toEqual([]);
    expect(actions.some((action) => action.partnerId === HERO || action.partnerId === RIVAL)).toBe(false);
    expect(new Set(actions.map((action) => action.citizenId)).size).toBe(6);
  });

  it('says which verbs can be done at which hour', () => {
    const allowed = (verb: Verb, placeId: string, hourId: string, change?: (state: VillageState) => VillageState) => {
      const tick = stage(change === undefined ? { hourId } : { hourId, change });
      return verbAllowedNow(tick, verb, placeId, partOfDay(tick.hour));
    };
    expect(allowed('work', 'workshop-row', '2026-12-11T10')).toBe(true);
    expect(allowed('work', 'workshop-row', '2026-12-11T21')).toBe(false);
    expect(allowed('talk', 'square', '2026-12-11T21')).toBe(true);
    expect(allowed('talk', 'square', '2026-12-11T22')).toBe(false);
    expect(allowed('rest', 'square', '2026-12-11T03')).toBe(true);
    // The tavern stays lively until 23.
    expect(allowed('talk', 'tavern', '2026-12-11T22')).toBe(true);
    expect(allowed('celebrate', 'tavern', '2026-12-11T22')).toBe(true);
    expect(allowed('perform', 'tavern', '2026-12-11T22')).toBe(true);
    expect(allowed('argue', 'tavern', '2026-12-11T22')).toBe(false);
    expect(allowed('talk', 'tavern', '2026-12-11T23')).toBe(false);
    expect(allowed('talk', 'tavern', '2026-12-11T04')).toBe(false);
    // A vigil keeps mourners up, and a festival keeps revellers up, at their own place only.
    const vigil = (state: VillageState): VillageState => ({ ...state, calendarEvents: { v: event('vigil', 'stonegate-hall', [HERO]), f: event('festival', 'square') } });
    expect(allowed('mourn', 'stonegate-hall', '2026-12-11T23', vigil)).toBe(true);
    expect(allowed('mourn', 'graveyard', '2026-12-11T23', vigil)).toBe(false);
    expect(allowed('mourn', 'graveyard', '2026-12-11T23')).toBe(false);
    expect(allowed('celebrate', 'square', '2026-12-11T23', vigil)).toBe(true);
    expect(allowed('celebrate', 'stonegate-hall', '2026-12-11T23', vigil)).toBe(false);
    // Protest exists only in unrest, and then by night as well.
    const unrest = (state: VillageState): VillageState => ({ ...state, townMood: 'unrest' });
    expect(allowed('protest', 'square', '2026-12-11T10')).toBe(false);
    expect(allowed('protest', 'square', '2026-12-11T10', unrest)).toBe(true);
    expect(allowed('protest', 'square', '2026-12-11T23', unrest)).toBe(true);
    expect(allowed('talk', 'square', '2026-12-11T23', unrest)).toBe(false);
  });
});

describe('mood bias (S4.8): each emotion changes the chosen verb', () => {
  // Needs are met and every bonus is off, so only the mood speaks. A stroll is the default.
  const moody = sure((changed) => {
    for (const verb of VERBS) changed.behavior.verbs[verb].base = verb === 'walk' ? 0.1 : 0;
    Object.assign(changed.behavior.choice, { ambitionBonus: 0, jobScheduleBonus: 0, calendarBonus: 0, storylineBonus: 0, festiveCelebrateBonus: 0, walkingCostPerTile: 0, repetitionPenalty: 0, weatherOutdoorCost: NO_WEATHER });
    for (const need of Object.keys(changed.behavior.needs.weight) as (keyof typeof SATED)[]) changed.behavior.needs.weight[need] = 0;
  });
  const first = (emotions: Partial<typeof CALM>, more: (state: VillageState) => VillageState = (state) => state): Verb | undefined =>
    by(act(stage({ using: moody, change: (state) => more(withCitizen(everyone(state, { emotions: CALM }), HERO, { emotions: { ...CALM, ...emotions }, relationships: { [OTHER]: { affinity: -40, trust: 10, label: 'rival', met: true } } })) })), HERO)[0]?.verb;

  it('a calm citizen goes for a stroll', () => {
    expect(first({})).toBe('walk');
  });

  it.each([
    ['joy', 'celebrate'],
    ['pride', 'perform'],
    ['envy', 'compete'],
    ['fear', 'work'],
    ['sadness', 'rest'],
    ['anger', 'argue'],
    ['shame', 'rest'],
    ['grief', 'mourn'],
  ] as [Emotion, Verb][])('%s favours %s', (emotion, verb) => {
    expect(first({ [emotion]: 100 })).toBe(verb);
    expect(first({ [emotion]: 100 })).not.toBe(first({}));
  });

  it('anger favours protest once the town is in unrest', () => {
    expect(first({ anger: 100 }, (state) => ({ ...state, townMood: 'unrest' }))).toBe('protest');
  });

  it('adds moodBias[emotion][verb] * emotion / 100 to the utility, for every pair in the rules', () => {
    const tick = stage({ change: (state) => everyone(state, { emotions: CALM }) });
    const calm = tick.citizen(HERO);
    let pairs = 0;
    for (const emotion of EMOTIONS) {
      for (const verb of VERBS) {
        const bias = rules.behavior.moodBias[emotion][verb];
        if (bias === undefined) continue;
        const option = { verb, placeId: 'square', spotId: 'gather-1', partnerId: null, steps: 0 };
        const moved = { ...calm, emotions: { ...CALM, [emotion]: 50 } };
        expect(utilityOf(tick, moved, option) - utilityOf(tick, calm, option)).toBeCloseTo(bias * 0.5, 10);
        pairs += 1;
      }
    }
    expect(pairs).toBeGreaterThan(20);
  });
});

describe('utility (7.4)', () => {
  const needs = { energy: 50, income: 40, company: 60, respect: 60, purpose: 50 };
  const work = { verb: 'work' as const, placeId: 'workshop-row', spotId: 'work-1', partnerId: null, steps: 0 };
  const dry = rulesWith((changed) => {
    changed.behavior.choice.weatherOutdoorCost = NO_WEATHER;
  });

  it('sums need weight * deficit * satisfaction, plus the job bonus in working hours', () => {
    const tick = stage({ using: dry, change: (state) => everyone(state, { emotions: CALM }) });
    const hero: Citizen = { ...tick.citizen(HERO), needs, ambition: null };
    // income 1 * 0.6 * 1.2 + purpose 0.8 * 0.5 * 0.8 + energy 1.2 * 0.5 * -0.4 = 0.72 + 0.32 - 0.24 = 0.8; job bonus 0.45.
    expect(utilityOf(tick, hero, work)).toBeCloseTo(1.25, 10);
    // talk: company 0.9 * 0.4 * 3 + respect 0.7 * 0.4 * 0.4 = 1.08 + 0.112
    expect(utilityOf(tick, hero, { verb: 'talk', placeId: 'square', spotId: 'seat-1', partnerId: OTHER, steps: 0 })).toBeCloseTo(1.192, 10);
    // argue carries a base of -0.25: company 0.9 * 0.4 * 0.5 + respect 0.7 * 0.4 * 0.8 + energy 1.2 * 0.5 * -1 = -0.196
    expect(utilityOf(tick, hero, { verb: 'argue', placeId: 'square', spotId: 'seat-1', partnerId: OTHER, steps: 0 })).toBeCloseTo(-0.446, 10);
    // Needs fully met leave only the bonus.
    expect(utilityOf(tick, { ...hero, needs: SATED }, work)).toBeCloseTo(0.45, 10);
  });

  it('takes the cost of the weather off an option open to the sky, and nothing off one under a roof (D-066)', () => {
    // A different cost for every weather, so the check holds whatever weather the seed draws for the hour.
    const costs = { clear: 0.01, cloudy: 0.02, fog: 0.03, rain: 0.04, snow: 0.05 };
    const priced = rulesWith((changed) => {
      changed.behavior.choice.weatherOutdoorCost = costs;
    });
    const calm = (state: VillageState): VillageState => everyone(state, { emotions: CALM });
    const [withCost, without] = [stage({ using: priced, change: calm }), stage({ using: dry, change: calm })];
    const hero: Citizen = { ...without.citizen(HERO), needs, ambition: null };
    const square = { verb: 'talk' as const, placeId: 'square', spotId: 'seat-1', partnerId: OTHER, steps: 0 };
    expect(withCost.geometry('square').form).toBe('ground');
    expect(withCost.geometry('workshop-row').form).toBe('building');
    expect(utilityOf(withCost, hero, square) - utilityOf(without, hero, square)).toBeCloseTo(-costs[withCost.state.weather], 10);
    expect(utilityOf(withCost, hero, work)).toBeCloseTo(utilityOf(without, hero, work), 10);
  });

  it('subtracts the cost of walking and the penalty for repeating', () => {
    const tick = stage({ change: (state) => everyone(state, { emotions: CALM }) });
    const hero: Citizen = { ...tick.citizen(HERO), needs, ambition: null };
    expect(utilityOf(tick, hero, { ...work, steps: 50 })).toBeCloseTo(1.25 - 0.2, 10);
    const streak = { verb: 'work' as const, placeId: 'workshop-row', spotId: 'work-1', hours: 3, lastHour: previousHour(HOUR) };
    const repeating = { ...hero, tallies: { ...hero.tallies, streaks: [streak] } };
    expect(utilityOf(tick, repeating, work)).toBeCloseTo(1.25 - 0.75, 10);
    expect(utilityOf(tick, repeating, { ...work, spotId: 'work-2' })).toBeCloseTo(1.25, 10);
    expect(runningStreak(repeating, 'work', 'workshop-row', 'work-1')).toBe(3);
    expect(runningStreak(repeating, 'work', 'workshop-row', 'work-2')).toBe(0);
    expect(runningStreak(repeating, 'build', 'workshop-row', 'work-1')).toBe(0);
    expect(runningStreak(repeating, 'work', 'library', 'work-1')).toBe(0);
  });

  it('adds the ambition bonus for a verb that advances the ambition', () => {
    const tick = stage({ change: (state) => everyone(state, { emotions: CALM }) });
    const hero: Citizen = { ...tick.citizen(HERO), needs, ambition: null };
    const striving = { ...hero, ambition: { kind: 'master_the_craft' as const, progress: 10, targetId: null } };
    expect(utilityOf(tick, striving, work) - utilityOf(tick, hero, work)).toBeCloseTo(0.2, 10);
    const walk = { verb: 'walk' as const, placeId: 'square', spotId: 'gather-1', partnerId: null, steps: 0 };
    expect(utilityOf(tick, striving, walk)).toBe(utilityOf(tick, hero, walk));
  });

  it('gives the job bonus only in working hours, less on the rest day and in mourning', () => {
    const at = (hourId: string, change: (state: VillageState) => VillageState = (state) => state): number => {
      const other = stage({ hourId, change: (state) => change(everyone(state, { emotions: CALM })) });
      return utilityOf(other, { ...other.citizen(HERO), needs: SATED, ambition: null }, work);
    };
    // A builder works from 7 to 17.
    expect(at('2026-12-11T06')).toBeCloseTo(0, 10);
    expect(at('2026-12-11T07')).toBeCloseTo(0.45, 10);
    expect(at('2026-12-11T16')).toBeCloseTo(0.45, 10);
    expect(at('2026-12-11T17')).toBeCloseTo(0, 10);
    // Sunday is rest day: 0.4 of the bonus. In mourning: 0.6. Both: 0.24.
    expect(at('2026-12-13T10')).toBeCloseTo(0.18, 10);
    expect(at('2026-12-11T10', (state) => ({ ...state, townMood: 'mourning' }))).toBeCloseTo(0.27, 10);
    expect(at('2026-12-13T10', (state) => ({ ...state, townMood: 'mourning' }))).toBeCloseTo(0.108, 10);
    const other = stage();
    expect(utilityOf(other, { ...other.citizen(HERO), needs: SATED, ambition: null, job: null }, work)).toBeCloseTo(0, 10);
  });

  it('adds the storyline bonus for acting with someone from a shared storyline, and the festive bonus for celebrating', () => {
    const tick = stage({ change: (state) => everyone(state, { emotions: CALM }) });
    const talk = { verb: 'talk' as const, placeId: 'square', spotId: 'seat-1', partnerId: RIVAL, steps: 0 };
    const storied = stage({
      change: (state) => ({ ...everyone(state, { emotions: CALM }), storylines: { s: { id: 's', type: 'rivalry', stage: 'noticing', tension: 30, subjectIds: [HERO, RIVAL], openedHour: HOUR, stageHour: HOUR, tensionGainHour: HOUR, dueHour: null, anchorId: null } } }),
    });
    const sated = (from: Tick): Citizen => ({ ...from.citizen(HERO), needs: SATED, ambition: null });
    expect(utilityOf(storied, sated(storied), talk) - utilityOf(tick, sated(tick), talk)).toBeCloseTo(0.3, 10);
    expect(utilityOf(storied, sated(storied), { ...talk, partnerId: OTHER })).toBe(utilityOf(tick, sated(tick), { ...talk, partnerId: OTHER }));
    const festive = stage({ change: (state) => ({ ...everyone(state, { emotions: CALM }), townMood: 'festive' }) });
    const celebrate = { verb: 'celebrate' as const, placeId: 'square', spotId: 'gather-1', partnerId: null, steps: 0 };
    expect(utilityOf(festive, sated(festive), celebrate) - utilityOf(tick, sated(tick), celebrate)).toBeCloseTo(0.4, 10);
    expect(utilityOf(festive, sated(festive), talk)).toBe(utilityOf(tick, sated(tick), talk));
  });
});

describe('the calendar bonus (7.4)', () => {
  const fits = (kind: CalendarEvent['kind'], placeId: string | null, subjectIds: string[], verb: Verb, at: string, partnerId: string | null = null, change: Partial<Citizen> = {}): boolean => {
    const tick = stage({ change: (state) => withCitizen({ ...state, calendarEvents: { e: event(kind, placeId, subjectIds) } }, HERO, change) });
    return fitsCalendar(tick, tick.citizen(HERO), verb, at, partnerId);
  };

  it('answers market day by trading at the market', () => {
    expect(fits('market_day', 'market', [], 'trade', 'market')).toBe(true);
    expect(fits('market_day', 'market', [], 'talk', 'market')).toBe(false);
    expect(fits('market_day', 'market', [], 'trade', 'square')).toBe(false);
  });

  it('answers rest day by strolling and visiting', () => {
    expect(fits('rest_day', null, [], 'walk', 'fields')).toBe(true);
    expect(fits('rest_day', null, [], 'visit', 'oakhouse-hall')).toBe(true);
    expect(fits('rest_day', null, [], 'work', 'workshop-row')).toBe(false);
  });

  it('answers a festival, a feast and a birthday by celebrating at its place', () => {
    for (const kind of ['festival', 'founders_festival', 'feast'] as const) {
      expect(fits(kind, 'square', [], 'celebrate', 'square')).toBe(true);
      expect(fits(kind, 'square', [], 'celebrate', 'tavern')).toBe(false);
      expect(fits(kind, 'square', [], 'talk', 'square')).toBe(false);
    }
    // A birthday is for those who care about the one whose day it is: themselves, their house, their friends.
    expect(fits('birthday', 'stonegate-hall', [HERO], 'celebrate', 'stonegate-hall')).toBe(true);
    expect(fits('birthday', 'stonegate-hall', ['stonegate.flint.1'], 'celebrate', 'stonegate-hall')).toBe(true);
    expect(fits('birthday', 'riverhall-hall', [OTHER], 'celebrate', 'riverhall-hall')).toBe(false);
    expect(fits('birthday', 'riverhall-hall', [OTHER], 'celebrate', 'riverhall-hall', null, { relationships: { [OTHER]: { affinity: 5, trust: 5, label: 'acquaintance', met: true } } })).toBe(true);
    expect(fits('birthday', 'stonegate-hall', [HERO], 'celebrate', 'square')).toBe(false);
  });

  it('answers a funeral and a vigil by mourning there, for those who cared or grieve', () => {
    for (const kind of ['funeral', 'vigil'] as const) {
      expect(fits(kind, 'graveyard', ['stonegate.flint.1'], 'mourn', 'graveyard')).toBe(true);
      expect(fits(kind, 'graveyard', [OTHER], 'mourn', 'graveyard')).toBe(false);
      expect(fits(kind, 'graveyard', [OTHER], 'mourn', 'graveyard', null, { emotions: { ...CALM, grief: 20 } })).toBe(true);
      expect(fits(kind, 'graveyard', ['stonegate.flint.1'], 'mourn', 'stonegate-hall')).toBe(false);
      expect(fits(kind, 'graveyard', ['stonegate.flint.1'], 'rest', 'graveyard')).toBe(false);
    }
  });

  it('answers an election and a contest on the square, and introductions by talking with the newcomer', () => {
    expect(fits('election', 'square', [], 'talk', 'square')).toBe(true);
    expect(fits('election', 'square', [], 'perform', 'square')).toBe(true);
    expect(fits('election', 'square', [], 'walk', 'square')).toBe(false);
    expect(fits('election', 'square', [], 'talk', 'tavern')).toBe(false);
    expect(fits('contest', 'square', [], 'compete', 'square')).toBe(true);
    expect(fits('contest', 'square', [], 'perform', 'square')).toBe(true);
    expect(fits('contest', 'square', [], 'talk', 'square')).toBe(false);
    expect(fits('contest', 'square', [], 'compete', 'tavern')).toBe(false);
    expect(fits('introductions', 'square', [OTHER], 'talk', 'tavern', OTHER)).toBe(true);
    expect(fits('introductions', 'square', [HERO], 'talk', 'tavern', RIVAL)).toBe(true);
    expect(fits('introductions', 'square', [OTHER], 'talk', 'square', RIVAL)).toBe(false);
    expect(fits('introductions', 'square', [OTHER], 'talk', 'square', null)).toBe(false);
    expect(fits('introductions', 'square', [OTHER], 'argue', 'square', OTHER)).toBe(false);
  });

  it('is worth the calendar bonus, and nothing when no event is on', () => {
    const quiet = stage();
    expect(fitsCalendar(quiet, quiet.citizen(HERO), 'celebrate', 'square', null)).toBe(false);
    const festival = stage({ change: (state) => ({ ...state, calendarEvents: { e: event('festival', 'square') } }) });
    const option = { verb: 'celebrate' as const, placeId: 'square', spotId: 'gather-1', partnerId: null, steps: 0 };
    expect(utilityOf(festival, festival.citizen(HERO), option) - utilityOf(quiet, quiet.citizen(HERO), option)).toBeCloseTo(0.5, 10);
  });
});

describe('work and the economy (S4.11)', () => {
  it('serves customers by fame, price, mood and time worked', () => {
    const tick = stage({ change: (state) => withCitizen(state, HERO, { standing: { skill: 50, wealth: 50, fame: 60 }, priceLevel: 34 }) });
    const hero = tick.citizen(HERO);
    // 12 * 0.6 * 1 / (1 + 1.5 * 0.34) = 4.77 for a full hour in a calm town.
    expect(customersServed(tick, hero, 60)).toBe(5);
    expect(customersServed(tick, hero, 30)).toBe(2);
    expect(customersServed(tick, { ...hero, priceLevel: 0 }, 60)).toBe(7);
    expect(customersServed(tick, { ...hero, priceLevel: 100 }, 60)).toBe(3);
    expect(customersServed(tick, { ...hero, standing: { ...hero.standing, fame: 100 }, priceLevel: 0 }, 60)).toBe(12);
    expect(customersServed(tick, { ...hero, standing: { ...hero.standing, fame: 0 } }, 60)).toBe(0);
    const moods = (mood: VillageState['townMood']): number => {
      const other = stage({ change: (state) => ({ ...withCitizen(state, HERO, { standing: { skill: 50, wealth: 50, fame: 60 }, priceLevel: 34 }), townMood: mood }) });
      return customersServed(other, other.citizen(HERO), 60);
    };
    // Mood factors: festive 1.3, tense 0.9, mourning 0.6, unrest 0.4.
    expect([moods('festive'), moods('tense'), moods('mourning'), moods('unrest')]).toEqual([6, 4, 3, 2]);
  });

  it('a same-job newcomer with higher fame reduces a rival\'s customers', () => {
    const famous = (fame: number, change: Partial<Citizen> = {}) => (state: VillageState): VillageState =>
      withCitizen(withCitizen(state, HERO, { standing: { skill: 50, wealth: 50, fame: 60 }, priceLevel: 34 }), RIVAL, { standing: { skill: 50, wealth: 50, fame }, ...change });
    const served = (change: (state: VillageState) => VillageState): number => {
      const tick = stage({ change });
      return customersServed(tick, tick.citizen(HERO), 60);
    };
    expect(served(famous(20))).toBe(5);
    // 4.77 * (1 - 0.3) = 3.34
    expect(served(famous(61))).toBe(3);
    expect(served(famous(60))).toBe(5);
    // A rival in another trade, one who is ill, or one who has left draws nobody away.
    expect(served(famous(90, { job: 'bard' }))).toBe(5);
    expect(served(famous(90, { status: 'ill' }))).toBe(5);
    expect(served(famous(90, { residence: 'outskirts' }))).toBe(5);
    expect(served(famous(90, { status: 'dead' }))).toBe(5);
  });

  it('works at the citizen\'s own spot in working hours: customers restore income and nudge respect', () => {
    const working = favouring('work');
    const tick = stage({ using: working, change: (state) => withCitizen(state, HERO, { standing: { skill: 50, wealth: 50, fame: 60 }, priceLevel: 34 }) });
    const [work] = by(act(tick), HERO);
    expect(work).toMatchObject({ verb: 'work', placeId: 'workshop-row', spotId: 'work-1', partnerId: null, sceneKey: null });
    const minutes = work!.durationMinutes;
    expect(minutes).toBeGreaterThanOrEqual(30);
    const customers = Math.round(4.768 * (minutes / 60));
    expect(work?.customers).toBe(customers);
    const round = (value: number): number => Math.round(value * 100) / 100;
    expect(work?.effects.needs).toEqual([
      { citizenId: HERO, need: 'energy', delta: round((-0.4 * minutes) / 10) },
      { citizenId: HERO, need: 'income', delta: round((1.2 * minutes) / 10) },
      { citizenId: HERO, need: 'purpose', delta: round((0.8 * minutes) / 10) },
      { citizenId: HERO, need: 'income', delta: round(1.5 * customers) },
      { citizenId: HERO, need: 'respect', delta: round(0.4 * customers) },
    ]);
    expect(tick.citizen(HERO).tallies).toMatchObject({ hoursWorked: 1, customersToday: customers });
  });

  it('does no work outside working hours, without a job, or when the workplace is shut', () => {
    const working = favouring('work');
    const verbs = (options: Parameters<typeof stage>[0]): Verb[] => by(act(stage({ using: working, ...options })), HERO).map((action) => action.verb);
    expect(verbs({})).toContain('work');
    expect(verbs({ hourId: '2026-12-11T17' })).not.toContain('work');
    expect(verbs({ hourId: '2026-12-11T06' })).not.toContain('work');
    expect(verbs({ change: (state) => withCitizen(state, HERO, { job: null, workplaceId: null, workSpotId: null }) })).not.toContain('work');
    expect(verbs({ change: (state) => ({ ...state, places: { ...state.places, 'workshop-row': { ...state.places['workshop-row']!, state: 'closed' } } }) })).not.toContain('work');
    // A citizen with no customers still earns the wage of the hours, but no more.
    const unknown = stage({ using: working, change: (state) => withCitizen(state, HERO, { standing: { skill: 50, wealth: 50, fame: 0 } }) });
    const [quiet] = by(act(unknown), HERO);
    expect(quiet?.customers).toBe(0);
    expect(quiet?.effects.needs).toHaveLength(3);
  });
});

describe('the repetition stabiliser (S4.7)', () => {
  const working = favouring('work');
  const streak = (hours: number, lastHour = previousHour(HOUR)) => (state: VillageState): VillageState =>
    withCitizen(state, HERO, { tallies: { ...state.citizens[HERO]!.tallies, streaks: [{ verb: 'work', placeId: 'workshop-row', spotId: 'work-1', hours, lastHour }] } });

  it('lets a citizen do the same thing at the same spot for six hours in a row, and not a seventh', () => {
    expect(by(act(stage({ using: working, change: streak(5) })), HERO).map((action) => action.verb)).toContain('work');
    const sixth = stage({ using: working, change: streak(5) });
    act(sixth);
    expect(runningStreak(sixth.citizen(HERO), 'work', 'workshop-row', 'work-1')).toBe(6);
    const seventh = by(act(stage({ using: working, change: streak(6) })), HERO);
    expect(seventh.length).toBeGreaterThan(0);
    expect(seventh.map((action) => action.verb)).not.toContain('work');
  });

  it('excepts sleep', () => {
    const sleepy = (state: VillageState): VillageState => {
      const bed = state.citizens[HERO]!.position!;
      return withCitizen(state, HERO, { tallies: { ...state.citizens[HERO]!.tallies, streaks: [{ verb: 'rest', placeId: bed.placeId, spotId: bed.spotId, hours: 9, lastHour: '2026-12-11T01' }] } });
    };
    expect(by(act(stage({ hourId: '2026-12-11T02', change: sleepy })), HERO)).toMatchObject([{ verb: 'rest', durationMinutes: 60 }]);
  });
});

describe('acting together', () => {
  const pair = (favoured: Rules, change: (state: VillageState) => VillageState = (state) => state) => {
    // One action an hour, so the state afterwards shows the effects of exactly one meeting.
    const using = { ...favoured, behavior: { ...favoured.behavior, choice: { ...favoured.behavior.choice, maxActionsPerHour: 1 } } };
    const tick = stage({ using, size: 2, change });
    const actions = act(tick);
    return { tick, actions, first: actions[0]!, second: actions[1]! };
  };
  const A = 'oakhouse.ember.1';
  const B = 'riverhall.ember.1';

  it('talk: both walk to the square, meet at the same minute, and come to know each other', () => {
    const { tick, first, second } = pair(favouring('talk'));
    expect(first).toMatchObject({ citizenId: A, verb: 'talk', placeId: 'square', partnerId: B, driver: 'need' });
    expect(second).toMatchObject({ citizenId: B, verb: 'talk', placeId: 'square', partnerId: A, driver: 'event', sceneKey: first.sceneKey, score: first.score, durationMinutes: first.durationMinutes });
    expect(first.spotId).not.toBe(second.spotId);
    expect(first.startMinute + Math.ceil(first.walkMinutes)).toBe(second.startMinute + Math.ceil(second.walkMinutes));
    expect(Math.min(first.startMinute, second.startMinute)).toBe(0);
    // Strangers from different houses: trust starts at 40; talking adds affinity 2 and trust 1.5, each way.
    expect(first.effects.relations).toEqual([
      { fromId: A, toId: B, affinity: 2, trust: 41.5 },
      { fromId: B, toId: A, affinity: 2, trust: 41.5 },
    ]);
    expect(second.effects.relations).toEqual([]);
    expect(tick.citizen(A).relationships[B]).toMatchObject({ affinity: 2, trust: 41.5, met: true });
    expect(tick.citizen(B).relationships[A]).toMatchObject({ affinity: 2, trust: 41.5, met: true });
    // Each keeps a memory of the first meeting.
    const memories = tick.events.filter((entry) => entry.type === 'memory.formed').map((entry) => entry.payload);
    expect(memories.map((memory) => [memory.citizenId, memory.memory.kind, memory.memory.what, memory.memory.strength])).toEqual([
      [A, 'encounter', 'Spent time with Ember 1 at the square.', 20],
      [B, 'encounter', 'Spent time with Ember 1 at the square.', 20],
    ]);
    // The partner's action cites the action that drew them in.
    const [firstEvent, secondEvent] = tick.events.filter((entry) => entry.type === 'action.performed');
    expect(secondEvent?.causes).toEqual([firstEvent?.id]);
    expect(firstEvent?.causes).toEqual([]);
    // The scene scores the first meeting: +5.
    expect(tick.scenes[0]).toMatchObject({ verb: 'talk', placeId: 'square', participantIds: [A, B], loudness: 0, signalId: null });
    expect(tick.scenes[0]?.score).toBeGreaterThanOrEqual(5);
  });

  it('greets kin with kin affinity and trust at a first meeting, and nobody twice', () => {
    const kin = pair(favouring('talk'), (state) => withCitizen(state, B, { houseId: 'oakhouse' }));
    // Kin start at affinity 25 and trust 60; the talk then adds 2 * (1 - 0.25) = 1.5 and 1.5.
    expect(kin.first.effects.relations).toEqual([
      { fromId: A, toId: B, affinity: 26.5, trust: 61.5 },
      { fromId: B, toId: A, affinity: 26.5, trust: 61.5 },
    ]);
    const met = { affinity: 50, trust: 70, label: 'friend' as const, met: true };
    const old = pair(favouring('talk'), (state) => withCitizen(withCitizen(state, A, { relationships: { [B]: met } }), B, { relationships: { [A]: met } }));
    // Friends already: affinity grows more slowly the higher it is. 2 * (1 - 0.5) = 1.
    expect(old.first.effects.relations).toEqual([
      { fromId: A, toId: B, affinity: 1, trust: 1.5 },
      { fromId: B, toId: A, affinity: 1, trust: 1.5 },
    ]);
    expect(old.tick.events.some((entry) => entry.type === 'memory.formed')).toBe(false);
    // Someone only heard of gets the welcome at the first meeting in person.
    const heard = pair(favouring('talk'), (state) => withCitizen(state, A, { relationships: { [B]: { affinity: 10, trust: 5, label: 'stranger', met: false } } }));
    expect(heard.first.effects.relations[0]).toEqual({ fromId: A, toId: B, affinity: 1.8, trust: 36.5 });
  });

  it('tempers a change of affinity by how far the relationship already leans that way', () => {
    expect(temperedAffinity(0, 2)).toBe(2);
    expect(temperedAffinity(50, 2)).toBe(1);
    expect(temperedAffinity(100, 2)).toBe(0);
    expect(temperedAffinity(-50, 2)).toBe(2);
    expect(temperedAffinity(-40, -6)).toBeCloseTo(-3.6, 12);
    expect(temperedAffinity(40, -6)).toBe(-6);
    expect(temperedAffinity(-100, -6)).toBe(-0);
  });

  it('argue: the one argued with grows angry, and both like each other less', () => {
    const cross = { affinity: -40, trust: 30, label: 'rival' as const, met: true };
    const { tick, first, second } = pair(favouring('argue'), (state) => withCitizen(everyone(state, { emotions: CALM }), A, { relationships: { [B]: cross } }));
    expect(first).toMatchObject({ citizenId: A, verb: 'argue', partnerId: B });
    expect(second).toMatchObject({ citizenId: B, verb: 'argue', partnerId: A });
    expect(first.effects.emotions).toEqual([{ citizenId: B, emotion: 'anger', delta: 12 }]);
    // A already dislikes B at -40: -6 * 0.6 = -3.6. B meets A for the first time: trust 40 - 4.
    expect(first.effects.relations).toEqual([
      { fromId: A, toId: B, affinity: -3.6, trust: -4 },
      { fromId: B, toId: A, affinity: -6, trust: 36 },
    ]);
    expect(tick.citizen(B).emotions.anger).toBe(12);
    expect(tick.citizen(A).relationships[B]?.affinity).toBeCloseTo(-43.6, 10);
  });

  it('does not argue with someone it has nothing against', () => {
    const { actions } = pair(favouring('argue'), (state) => everyone(state, { emotions: CALM }));
    expect(actions.map((action) => action.verb)).not.toContain('argue');
  });

  it('compete: the winner gains fame and a contest won; the loser is angry and likes the winner less', () => {
    const sameTrade = (state: VillageState): VillageState =>
      withCitizen(withCitizen(everyone(state, { emotions: CALM, job: 'bard' }), A, { standing: { skill: 90, wealth: 50, fame: 50 } }), B, { standing: { skill: 10, wealth: 50, fame: 52 } });
    const { tick, first } = pair(favouring('compete'), sameTrade);
    expect(first).toMatchObject({ citizenId: A, verb: 'compete', placeId: 'square', partnerId: B });
    // Skill 90 against 10, with at most 30 of luck each: A wins.
    expect(first.effects.emotions).toEqual([{ citizenId: B, emotion: 'anger', delta: 15 }]);
    expect(first.effects.relations.at(-1)).toEqual({ fromId: B, toId: A, affinity: -6, trust: 0 });
    const won = tick.events.find((entry) => entry.type === 'citizen.standing_changed');
    expect(won?.payload).toEqual({ citizenId: A, skill: 90, wealth: 50, fame: 51, reason: 'contest' });
    expect(won?.causes).toEqual([tick.events.find((entry) => entry.type === 'action.performed')?.id]);
    expect(tick.citizen(A).tallies.contestsWon).toBe(1);
    expect(tick.citizen(B).tallies.contestsWon).toBe(0);
    // With the skills the other way round, the challenger loses.
    const reversed = pair(favouring('compete'), (state) => withCitizen(withCitizen(sameTrade(state), A, { standing: { skill: 10, wealth: 50, fame: 50 } }), B, { standing: { skill: 90, wealth: 50, fame: 52 } }));
    expect(reversed.first.effects.emotions).toEqual([{ citizenId: A, emotion: 'anger', delta: 15 }]);
    expect(reversed.tick.citizen(B).tallies.contestsWon).toBe(1);
  });

  it('competes only with someone of the same trade', () => {
    const { actions } = pair(favouring('compete'), (state) => everyone(state, { emotions: CALM }));
    expect(actions.map((action) => action.verb)).not.toContain('compete');
  });

  it('visit: the visitor goes to the home of someone ill, who simply talks', () => {
    const ill = { status: 'ill' as const, illness: { cause: 'outage' as const, sinceHour: previousHour(HOUR), untilHour: '2026-12-12T00', retirementDate: null } };
    const { tick, first, second } = pair(favouring('visit'), (state) => withCitizen(state, B, ill));
    expect(first).toMatchObject({ citizenId: A, verb: 'visit', placeId: 'riverhall-home-1', partnerId: B });
    expect(second).toMatchObject({ citizenId: B, verb: 'talk', placeId: 'riverhall-home-1', partnerId: A, walkMinutes: 0 });
    // Visiting restores company for the visitor (2.5 per ten minutes); the host gets what a talk gives (3).
    expect(first.effects.needs).toContainEqual({ citizenId: A, need: 'company', delta: Math.round(2.5 * first.durationMinutes * 10) / 100 });
    expect(second.effects.needs).toContainEqual({ citizenId: B, need: 'company', delta: Math.round(3 * second.durationMinutes * 10) / 100 });
    expect(tick.citizen(A).tallies.visitsMade).toBe(1);
    expect(tick.citizen(B).tallies.visitsMade).toBe(0);
    // Nobody visits a healthy stranger at home.
    expect(pair(favouring('visit')).actions.map((action) => action.verb)).not.toContain('visit');
  });

  it('lets the ill only rest and talk, in bed at home or, when retiring, in the infirmary', () => {
    const outage = { status: 'ill' as const, illness: { cause: 'outage' as const, sinceHour: previousHour(HOUR), untilHour: '2026-12-12T00', retirementDate: null } };
    // However much work is favoured, someone with an outage does none.
    const unwell = by(act(stage({ using: favouring('work'), change: (state) => withCitizen(state, HERO, outage) })), HERO);
    expect(unwell.length).toBeGreaterThan(0);
    for (const action of unwell) expect(['rest', 'talk']).toContain(action.verb);
    const atHome = by(act(stage({ using: favouring('rest'), change: (state) => withCitizen(state, HERO, outage) })), HERO);
    expect(atHome[0]).toMatchObject({ verb: 'rest', placeId: 'stonegate-home-1' });
    const retiring = { status: 'ill' as const, illness: { ...outage.illness, cause: 'retirement' as const, untilHour: null } };
    const inInfirmary = by(act(stage({ using: favouring('rest'), change: (state) => withCitizen(state, HERO, retiring) })), HERO);
    expect(inInfirmary[0]).toMatchObject({ verb: 'rest', placeId: 'infirmary', spotId: 'bed-1' });
    // The ill are not drawn into quarrels or contests.
    const quarrelsome = act(stage({ using: favouring('argue'), change: (state) => withCitizen(everyone(state, { relationships: { [HERO]: { affinity: -50, trust: 10, label: 'rival', met: true } } }), HERO, outage) }));
    expect(quarrelsome.filter((action) => action.verb === 'argue' && (action.citizenId === HERO || action.partnerId === HERO))).toEqual([]);
  });

  it('gathers those who celebrate at one place into one scene', () => {
    const festive = (state: VillageState): VillageState => ({ ...state, calendarEvents: { e: event('festival', 'square') } });
    const tick = stage({ using: favouring('celebrate'), change: festive });
    const celebrations = act(tick).filter((action) => action.verb === 'celebrate' && action.placeId === 'square');
    expect(celebrations.length).toBeGreaterThanOrEqual(8);
    expect(new Set(celebrations.map((action) => action.sceneKey)).size).toBe(1);
    const scene = tick.scenes.find((draft) => draft.sceneKey === celebrations[0]?.sceneKey);
    expect(scene?.participantIds).toHaveLength(8);
    expect(scene?.verb).toBe('celebrate');
    // Solo work, study and rest are no scene.
    const working = act(stage({ using: favouring('work') })).filter((action) => action.verb === 'work');
    expect(working.every((action) => action.sceneKey === null && action.score === 0)).toBe(true);
  });

  it('builds only where something is going up', () => {
    const building = favouring('build');
    expect(act(stage({ using: building })).map((action) => action.verb)).not.toContain('build');
    const site = { id: 'newhouse-hall', type: 'house_hall' as const, state: 'construction1' as const, constructionStage: 1, houseId: 'newhouse', plotIndex: 9 };
    const builders = act(stage({ using: building, change: (state) => ({ ...state, places: { ...state.places, [site.id]: site } }) })).filter((action) => action.verb === 'build');
    expect(builders.length).toBeGreaterThan(0);
    expect(builders.every((action) => action.placeId === 'newhouse-hall')).toBe(true);
  });

  it('keeps citizens out of places that are shut, and out of other houses\' halls', () => {
    const shut = (state: VillageState): VillageState => ({ ...state, places: { ...state.places, library: { ...state.places.library!, state: 'closed' }, school: { ...state.places.school!, state: 'shuttered' } } });
    expect(act(stage({ using: favouring('study'), change: shut })).map((action) => action.verb)).not.toContain('study');
    expect(act(stage({ using: favouring('study') })).map((action) => action.verb)).toContain('study');
    const halls = act(stage({ using: favouring('celebrate') })).filter((action) => action.verb === 'celebrate' && action.placeId.endsWith('-hall'));
    for (const action of halls) expect(action.placeId).toBe(`${action.citizenId.split('.')[0] ?? ''}-hall`);
  });
});

describe('gossip (S4.9)', () => {
  const A = 'oakhouse.ember.1';
  const B = 'riverhall.ember.1';
  const C = 'stonegate.ember.1';
  const news: NewsItem = { signalId: sampleHash(0x7a), eventId: sampleHash(0x7b), kind: 'praise', subjectId: 'unknown', houseId: null, valence: 0.5, loudness: 6, heard: 6, summary: 'A fine harvest is expected.', applyAt: previousHour(HOUR) };
  const enemy = { affinity: -100, trust: 0, label: 'enemy' as const, met: true };

  it('carries news to a third citizen through two conversations', () => {
    // A knows. A and C cannot stand each other, so the news can only reach C through B.
    const setup = (state: VillageState): VillageState =>
      withCitizen(withCitizen({ ...everyone(state, { emotions: CALM }), news: { [news.signalId]: news } }, A, { knowledge: [news.signalId], relationships: { [C]: enemy } }), C, { relationships: { [A]: enemy } });
    const tick = stage({ using: favouring('talk'), size: 3, change: setup });
    act(tick);
    const spreads = tick.events.filter((entry) => entry.type === 'gossip.spread').map((entry) => entry.payload);
    expect(spreads).toEqual([
      { signalId: news.signalId, fromId: A, toIds: [B], placeId: 'square' },
      { signalId: news.signalId, fromId: B, toIds: [C], placeId: 'square' },
    ]);
    expect(tick.citizen(B).knowledge).toEqual([news.signalId]);
    expect(tick.citizen(C).knowledge).toEqual([news.signalId]);
    // The scene of the conversation is about the news that was told.
    expect(tick.scenes[0]).toMatchObject({ loudness: 6, signalId: news.signalId });
    // The telling is timed at the moment they meet, and cites the arrival of the signal.
    const told = tick.events.find((entry) => entry.type === 'gossip.spread');
    expect(told?.causes).toEqual([news.eventId]);
  });

  it('is appraised second-hand by the listener', () => {
    const about = { ...news, subjectId: B, houseId: 'riverhall', valence: 0.8, loudness: 5 };
    const setup = (state: VillageState): VillageState => withCitizen({ ...everyone(state, { emotions: CALM }), news: { [about.signalId]: about } }, A, { knowledge: [about.signalId] });
    const tick = stage({ using: favouring('talk'), size: 2, change: setup });
    act(tick);
    // B hears good news about themselves from A: 0.6 * (10 * 5 * 0.8 * 0.7) = 16.8 joy and pride.
    const memory = tick.events.filter((entry) => entry.type === 'memory.formed').map((entry) => entry.payload).find((entry) => entry.memory.kind === 'news');
    expect(memory).toMatchObject({ citizenId: B, hearing: 'heard', memory: { what: 'Heard from Ember 1: A fine harvest is expected.' }, effects: { emotions: [{ emotion: 'joy', delta: 16.8 }, { emotion: 'pride', delta: 16.8 }] } });
  });

  it('stings when bad news about the listener is told to their face', () => {
    const slur = { ...news, kind: 'criticism' as const, subjectId: B, houseId: 'riverhall', valence: -0.8, loudness: 5 };
    const setup = (state: VillageState): VillageState => withCitizen({ ...everyone(state, { emotions: CALM }), news: { [slur.signalId]: slur } }, A, { knowledge: [slur.signalId] });
    const tick = stage({ using: favouring('talk'), size: 2, change: setup });
    act(tick);
    const memory = tick.events.filter((entry) => entry.type === 'memory.formed').map((entry) => entry.payload).find((entry) => entry.memory.kind === 'news');
    // Being insulted in gossip raises anger toward the speaker and lowers affinity (7.3).
    expect(memory?.effects.emotions).toContainEqual({ citizenId: B, emotion: 'anger', delta: 8 });
    expect(memory?.effects.relations).toEqual([{ fromId: B, toId: A, affinity: -6, trust: 0 }]);
    // Good news about the listener is no insult.
    const kind = { ...slur, kind: 'praise' as const, valence: 0.8 };
    const pleasant = stage({ using: favouring('talk'), size: 2, change: (state) => withCitizen({ ...everyone(state, { emotions: CALM }), news: { [kind.signalId]: kind } }, A, { knowledge: [kind.signalId] }) });
    act(pleasant);
    const heard = pleasant.events.filter((entry) => entry.type === 'memory.formed').map((entry) => entry.payload).find((entry) => entry.memory.kind === 'news');
    expect(heard?.effects.emotions.some((entry) => entry.emotion === 'anger')).toBe(false);
    expect(heard?.effects.relations).toEqual([]);
  });

  it('is not passed on in a quarrel or a contest', () => {
    const cross = { affinity: -40, trust: 30, label: 'rival' as const, met: true };
    const setup = (state: VillageState): VillageState => withCitizen({ ...everyone(state, { emotions: CALM }), news: { [news.signalId]: news } }, A, { knowledge: [news.signalId], relationships: { [B]: cross } });
    const tick = stage({ using: favouring('argue'), size: 2, change: setup });
    const actions = act(tick);
    expect(actions[0]?.verb).toBe('argue');
    expect(tick.events.some((entry) => entry.type === 'gossip.spread')).toBe(false);
    expect(tick.scenes[0]).toMatchObject({ loudness: 0, signalId: null });
  });
});

describe('seeded choice (7.4)', () => {
  const options = [
    { name: 'a', utility: 1 },
    { name: 'b', utility: 0.9 },
    { name: 'c', utility: 0.8 },
    { name: 'd', utility: 0.7 },
    { name: 'e', utility: 0.6 },
    { name: 'f', utility: 0.55 },
    { name: 'g', utility: 5 },
  ];
  const key = (option: { name: string }): string => option.name;

  it('picks by softmax over the top five, the same way for the same label', () => {
    const tick = stage();
    const counts: Record<string, number> = {};
    for (let index = 0; index < 400; index += 1) {
      const choice = chooseAmong(options.slice(0, 6), key, tick, `label-${String(index)}`);
      counts[choice!.name] = (counts[choice!.name] ?? 0) + 1;
      expect(chooseAmong(options.slice(0, 6), key, tick, `label-${String(index)}`)).toBe(choice);
    }
    // The sixth is never chosen; better options are chosen more often.
    expect(counts.f).toBeUndefined();
    expect(Object.keys(counts).sort(compareText)).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(counts.a!).toBeGreaterThan(counts.c!);
    expect(counts.c!).toBeGreaterThan(counts.e!);
    // With temperature 0.15, a is e^(0.4 / 0.15) = 14 times as likely as e.
    expect(counts.a! / counts.e!).toBeGreaterThan(5);
  });

  it('takes a clearly better option nearly always, and has nothing to pick from nothing', () => {
    const tick = stage();
    for (let index = 0; index < 100; index += 1) expect(chooseAmong(options, key, tick, `l${String(index)}`)?.name).toBe('g');
    expect(chooseAmong([], key, tick, 'x')).toBeNull();
    expect(chooseAmong([options[3]!], key, tick, 'x')).toBe(options[3]);
  });

  it('breaks ties by key, so the order options arrive in does not matter', () => {
    const tick = stage({ using: sure() });
    const tied = [
      { name: 'm', utility: 1 },
      { name: 'k', utility: 1 },
      { name: 'z', utility: 1 },
    ];
    const narrow = new Tick(tick.state, rulesWith((changed) => Object.assign(changed.behavior.choice, { topK: 1 })), HOUR, 'seed');
    expect(chooseAmong(tied, key, narrow, 'x')?.name).toBe('k');
    expect(chooseAmong([...tied].reverse(), key, narrow, 'x')?.name).toBe('k');
  });
});
