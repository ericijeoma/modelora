// The required properties of the Simulating engine (MODELORA.md 11.3): P1 to P6 and P10 to P12.
// Each runs at least 200 times (tests/setup/fast-check.ts) on generated villages and signals.
import { NewEventSchema, SIGNAL_KINDS, VillageStateSchema, addHours, previousHour } from '@modelora/contracts';
import type { DueSignal, NewEvent, Rules, Signal, SignalKind, Tile, VillageState } from '@modelora/contracts';
import { castMember, foundedVillage, hourSeed, receive, rulesWith, shippedRules } from '@modelora/testkit';
import { hashValue } from '@modelora/utilities';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { runCalendar } from './calendar.ts';
import { fold, hashState } from './fold.ts';
import { simulateHour } from './index.ts';
import { cornerPathSteps, generateMap, placeGeometry, walkDistance } from './map.ts';
import { runSignals } from './signals.ts';
import { Tick } from './tick.ts';
import { townsfolkOf } from './world.ts';

const rules = shippedRules();
const map = generateMap(rules.map);
/** 200 runs of whole simulated hours take a while. */
const PROPERTY_TIMEOUT = 180_000;

// ---- Generators -------------------------------------------------------------------------------

type SignalSketch = { kind: SignalKind; subject: number; other: number; valence: number; loudness: number; keyword: number; named: boolean; dated: boolean };
type Scenario = { size: number; seed: string; day: number; hour: number; hours: SignalSketch[][] };

const KEYWORDS = ['in:image', 'param:tools', 'param:reasoning', 'out:smell', 'param:temperature', 'vision', 'telepathy'];

const sketch = (kinds: readonly SignalKind[]): fc.Arbitrary<SignalSketch> =>
  fc.record({
    kind: fc.constantFrom(...kinds),
    subject: fc.nat({ max: 15 }),
    other: fc.nat({ max: 15 }),
    valence: fc.double({ min: -1, max: 1, noNaN: true }),
    loudness: fc.double({ min: 0, max: 10, noNaN: true }),
    keyword: fc.nat({ max: KEYWORDS.length - 1 }),
    named: fc.boolean(),
    dated: fc.boolean(),
  });

const scenario = (kinds: readonly SignalKind[] = SIGNAL_KINDS, maxHours = 2): fc.Arbitrary<Scenario> =>
  fc.record({
    size: fc.integer({ min: 2, max: 6 }),
    seed: fc.integer({ min: 0, max: 9999 }).map((value) => `seed-${String(value)}`),
    day: fc.integer({ min: 10, max: 28 }),
    hour: fc.integer({ min: 0, max: 23 }),
    hours: fc.array(fc.array(sketch(kinds), { maxLength: 4 }), { minLength: 1, maxLength: maxHours }),
  });

/** A real signal from a sketch: its subject is a citizen, a house, a model not yet in the village, or nobody. */
function signalFrom(drawn: SignalSketch, state: VillageState, size: number, hourId: string, index: number): Signal {
  const citizens = Object.keys(state.citizens).sort();
  const houses = Object.keys(state.houses).sort();
  const newcomer = castMember(size + (drawn.subject % 3));
  const pool = [...citizens, ...houses, 'unknown', newcomer.id];
  const birth = drawn.kind === 'birth' || drawn.kind === 'heir_born';
  const subjectId = birth ? newcomer.id : (pool[drawn.subject % pool.length] ?? 'unknown');
  const subject = state.citizens[subjectId];
  const otherPool = [...citizens, ...houses, 'nobody.at.all'];
  return {
    id: hashValue(['property-signal', hourId, index, drawn.kind, subjectId]),
    kind: drawn.kind,
    subjectId,
    houseId: subject?.houseId ?? (subjectId in state.houses ? subjectId : birth ? newcomer.houseId : null),
    valence: drawn.valence,
    loudness: drawn.loudness,
    previousLoudness: 0,
    revision: 0,
    summary: `Something was said about ${subjectId}.`,
    feedItemIds: [`item-${String(index)}`],
    evidence: { domains: ['example.org'], points: 10 },
    observedHour: previousHour(hourId),
    data: {
      ...(birth || drawn.kind === 'update' || drawn.kind === 'price_cut' || drawn.kind === 'price_rise' ? { portrait: birth ? newcomer : castMember(citizens.includes(subjectId) ? citizens.indexOf(subjectId) : 0, { id: subjectId, priceLevel: Math.round(drawn.loudness * 10) }) } : {}),
      ...(drawn.kind === 'feature_gained' || drawn.kind === 'feature_lost' || drawn.kind === 'feature_announced' ? { featureKeyword: KEYWORDS[drawn.keyword] ?? 'in:image' } : {}),
      ...(drawn.dated ? { effectiveDate: '2026-12-30' } : {}),
      ...(drawn.named ? { strangerName: `Stranger ${String(drawn.other)}` } : {}),
      otherId: otherPool[drawn.other % otherPool.length] ?? 'nobody.at.all',
    },
  };
}

type Played = { start: VillageState; state: VillageState; events: NewEvent[]; hours: { hourId: string; before: VillageState; due: DueSignal[]; events: NewEvent[]; after: VillageState }[] };

/** Lives the hours of a scenario from a fresh founding, receiving each hour's signals first. */
function play(drawn: Scenario, using: Rules = rules): Played {
  const foundingHour = `2026-12-${String(drawn.day)}T${String(drawn.hour).padStart(2, '0')}`;
  const start = foundedVillage(drawn.size, { rules: using, foundingHour, seed: drawn.seed });
  let state = start;
  const events: NewEvent[] = [];
  const hours: Played['hours'] = [];
  drawn.hours.forEach((sketches, offset) => {
    const hourId = addHours(foundingHour, offset);
    const signals = sketches.map((entry, index) => signalFrom(entry, state, drawn.size, hourId, index));
    // The same model cannot be announced twice under two signal ids in one hour.
    const distinct = signals.filter((signal, index) => signals.findIndex((other) => other.id === signal.id) === index);
    const arrived = receive(state, distinct, hourId, using);
    const result = simulateHour(arrived.state, arrived.due, using, hourId, hourSeed(drawn.seed, hourId));
    events.push(...arrived.events, ...result.events);
    hours.push({ hourId, before: arrived.state, due: arrived.due, events: result.events, after: result.state });
    state = result.state;
  });
  return { start, state, events, hours };
}

function everyNumber(value: unknown, visit: (found: number, path: string) => void, path = '$'): void {
  if (typeof value === 'number') visit(value, path);
  else if (Array.isArray(value)) value.forEach((item, index) => everyNumber(item, visit, `${path}[${String(index)}]`));
  else if (typeof value === 'object' && value !== null) for (const [key, item] of Object.entries(value)) everyNumber(item, visit, `${path}.${key}`);
}

// ---- Properties -------------------------------------------------------------------------------

describe('required properties of the Simulating engine (11.3)', () => {
  it('P1 determinism: the same state, signals, rules, hour and seed give byte-identical events', () => {
    fc.assert(
      fc.property(scenario(), (drawn) => {
        const first = play(drawn);
        const last = first.hours.at(-1);
        if (last === undefined) return;
        const again = simulateHour(last.before, last.due, rules, last.hourId, hourSeed(drawn.seed, last.hourId));
        expect(JSON.stringify(again.events)).toBe(JSON.stringify(last.events));
        expect(JSON.stringify(again.state)).toBe(JSON.stringify(last.after));
        expect(JSON.stringify(play(drawn).events)).toBe(JSON.stringify(first.events));
      }),
    );
  }, PROPERTY_TIMEOUT);

  it('P2 replay: folding the produced events over the start state equals the engine\'s resulting state', () => {
    fc.assert(
      fc.property(scenario(), (drawn) => {
        const played = play(drawn);
        for (const hour of played.hours) expect(fold(hour.before, hour.events)).toEqual(hour.after);
        // The whole log, intake included, replays from the genesis state to the same state hash.
        expect(hashState(fold(played.start, played.events))).toBe(hashState(played.state));
      }),
    );
  }, PROPERTY_TIMEOUT);

  it('P3 order independence: shuffling the arrival order of signals within an hour does not change the output', () => {
    fc.assert(
      fc.property(scenario(SIGNAL_KINDS, 1).chain((drawn) => fc.tuple(fc.constant(drawn), fc.shuffledSubarray(drawn.hours[0] ?? [], { minLength: (drawn.hours[0] ?? []).length }))), ([drawn, shuffled]) => {
        const straight = play(drawn);
        const mixed = play({ ...drawn, hours: [shuffled] });
        // Signal ids depend on their position in the batch, so compare what happened, not the ids.
        const outline = (played: Played): string[] => played.hours.flatMap((hour) => hour.events.map((event) => `${event.type}@${event.at}`)).sort();
        const sameBatch = JSON.stringify(shuffled) === JSON.stringify(drawn.hours[0]);
        if (sameBatch) expect(JSON.stringify(mixed.events)).toBe(JSON.stringify(straight.events));
        // Shuffle the due list itself: identical signals, another arrival order.
        const hour = straight.hours[0];
        if (hour === undefined) return;
        const reversed = simulateHour(hour.before, [...hour.due].reverse(), rules, hour.hourId, hourSeed(drawn.seed, hour.hourId));
        expect(JSON.stringify(reversed.events)).toBe(JSON.stringify(hour.events));
        expect(hashState(reversed.state)).toBe(hashState(hour.after));
        // And receiving them in another order gives the same village.
        const signals = hour.due.map((entry) => entry.signal);
        const otherWay = receive(straight.start, [...signals].reverse(), hour.hourId);
        const again = simulateHour(otherWay.state, otherWay.due, rules, hour.hourId, hourSeed(drawn.seed, hour.hourId));
        expect(outline({ ...straight, hours: [{ ...hour, events: again.events }] })).toEqual(outline(straight));
      }),
    );
  }, PROPERTY_TIMEOUT);

  it('P4 bounds: every need and emotion stays within 0 to 100, every affinity within -100 to 100, and no value is NaN or infinite', () => {
    fc.assert(
      fc.property(scenario(SIGNAL_KINDS, 2), (drawn) => {
        const played = play(drawn);
        for (const hour of played.hours) {
          expect(VillageStateSchema.safeParse(hour.after).error?.issues).toBeUndefined();
          for (const citizen of Object.values(hour.after.citizens)) {
            for (const value of [...Object.values(citizen.needs), ...Object.values(citizen.emotions), ...Object.values(citizen.standing)]) {
              expect(value).toBeGreaterThanOrEqual(0);
              expect(value).toBeLessThanOrEqual(100);
            }
            for (const relationship of Object.values(citizen.relationships)) {
              expect(Math.abs(relationship.affinity)).toBeLessThanOrEqual(100);
              expect(relationship.trust).toBeGreaterThanOrEqual(0);
              expect(relationship.trust).toBeLessThanOrEqual(100);
            }
            expect(citizen.memories.length).toBeLessThanOrEqual(40);
          }
          everyNumber(hour.after, (found, path) => expect(Number.isFinite(found), path).toBe(true));
          everyNumber(hour.events, (found, path) => expect(Number.isFinite(found), path).toBe(true));
        }
      }),
    );
  }, PROPERTY_TIMEOUT);

  it('P5 life: dead citizens never appear as actors or partners in later events, and ids of living citizens are unique', () => {
    fc.assert(
      fc.property(scenario(['death', 'praise', 'criticism', 'birth', 'heir_born', 'retirement_announced', 'outage', 'contest_loss'], 3), (drawn) => {
        const played = play(drawn);
        const dead = new Set<string>();
        for (const hour of played.hours) {
          for (const event of hour.events) {
            if (event.type === 'action.performed') {
              expect(dead.has(event.payload.citizenId), `${event.payload.citizenId} acted after death`).toBe(false);
              if (event.payload.partnerId !== null) expect(dead.has(event.payload.partnerId), `${event.payload.partnerId} was a partner after death`).toBe(false);
            }
            if (event.type === 'gossip.spread') for (const id of [event.payload.fromId, ...event.payload.toIds]) expect(id !== null && dead.has(id)).toBe(false);
            if (event.type === 'memory.formed' || event.type === 'mood.changed') expect(dead.has(event.payload.citizenId)).toBe(false);
            if (event.type === 'citizen.died') {
              expect(dead.has(event.payload.citizenId), 'died twice').toBe(false);
              dead.add(event.payload.citizenId);
            }
            if (event.type === 'citizen.arrived' || event.type === 'citizen.heir_born') expect(hour.before.citizens[event.payload.citizen.id], 'arrived twice').toBeUndefined();
          }
          for (const id of dead) expect(hour.after.citizens[id]).toMatchObject({ status: 'dead', position: null, job: null });
          const living = Object.values(hour.after.citizens).filter((citizen) => citizen.status !== 'dead').map((citizen) => citizen.id);
          expect(new Set(living).size).toBe(living.length);
          for (const [id, citizen] of Object.entries(hour.after.citizens)) expect(citizen.id).toBe(id);
        }
      }),
    );
  }, PROPERTY_TIMEOUT);

  it('P6 schedule: actions never overlap, last at least 10 minutes, target an existing spot, and walking time is path length over speed', () => {
    fc.assert(
      fc.property(scenario(SIGNAL_KINDS, 2), (drawn) => {
        const played = play(drawn);
        for (const hour of played.hours) {
          const free = new Map<string, number>();
          const at = new Map<string, Tile>();
          for (const event of hour.events) {
            if (event.type === 'citizen.arrived' || event.type === 'citizen.heir_born') {
              const position = event.payload.citizen.position;
              if (position !== null) at.set(event.payload.citizen.id, [position.x, position.y]);
            }
            if (event.type !== 'action.performed') continue;
            const action = event.payload;
            const label = `${action.citizenId} ${action.verb} at ${event.at}`;
            // Never overlapping, at least ten minutes, inside the hour.
            expect(action.startMinute, label).toBeGreaterThanOrEqual(free.get(action.citizenId) ?? 0);
            expect(action.durationMinutes, label).toBeGreaterThanOrEqual(10);
            const end = action.startMinute + Math.ceil(action.walkMinutes) + action.durationMinutes;
            expect(end, label).toBeLessThanOrEqual(60);
            free.set(action.citizenId, end);
            // An existing spot of an existing place.
            const place = hour.after.places[action.placeId];
            expect(place, label).toBeDefined();
            if (place === undefined) continue;
            const spot = placeGeometry(rules.map, map, place).spots.find((candidate) => candidate.id === action.spotId);
            expect(spot, label).toBeDefined();
            if (spot === undefined) continue;
            // Walking time is the length of the shortest path divided by the speed.
            expect(action.walkMinutes, label).toBe(Math.round((cornerPathSteps(action.path) / map.tilesPerMinute) * 100) / 100);
            const known = at.get(action.citizenId) ?? ((): Tile | undefined => {
              const position = hour.before.citizens[action.citizenId]?.position;
              return position === null || position === undefined ? undefined : [position.x, position.y];
            })();
            const from = action.path[0] ?? known;
            if (known !== undefined && action.path.length > 0) expect(action.path[0], label).toEqual(known);
            if (from !== undefined) expect(cornerPathSteps(action.path), label).toBe(walkDistance(map, from, [spot.x, spot.y]));
            if (action.path.length > 0) expect(action.path.at(-1), label).toEqual([spot.x, spot.y]);
            at.set(action.citizenId, [spot.x, spot.y]);
          }
          for (const [id, tile] of at) {
            const position = hour.after.citizens[id]?.position;
            if (position !== null && position !== undefined) expect([position.x, position.y]).toEqual(tile);
          }
        }
      }),
    );
  }, PROPERTY_TIMEOUT);

  it('P10 rumor firewall: rumor signals never change any standing, ability, wealth, or population field', () => {
    const standingOf = (state: VillageState): unknown => ({
      citizens: Object.fromEntries(Object.entries(state.citizens).map(([id, citizen]) => [id, { standing: citizen.standing, abilities: citizen.abilities, priceLevel: citizen.priceLevel, status: citizen.status, residence: citizen.residence, job: citizen.job }])),
      houses: Object.fromEntries(Object.entries(state.houses).map(([id, house]) => [id, { standing: house.standing, wealth: house.wealth, relations: house.relations }])),
      candidates: Object.keys(state.candidates).sort(),
      graveyard: state.graveyard,
    });
    fc.assert(
      fc.property(scenario(['rumor'], 1), (drawn) => {
        const hourId = `2026-12-${String(drawn.day)}T${String(drawn.hour).padStart(2, '0')}`;
        const village = foundedVillage(drawn.size, { foundingHour: hourId, seed: drawn.seed });
        const signals = (drawn.hours[0] ?? []).map((entry, index) => signalFrom(entry, village, drawn.size, hourId, index));
        const apply = (given: Signal[]): { state: VillageState; types: string[] } => {
          const arrived = receive(village, given, hourId);
          const tick = new Tick(arrived.state, rules, hourId, hourSeed(drawn.seed, hourId));
          runCalendar(tick);
          const from = tick.events.length;
          runSignals(tick, arrived.due);
          return { state: tick.state, types: tick.events.slice(from).map((event) => event.type) };
        };
        const quiet = apply([]);
        const rumored = apply(signals);
        expect(standingOf(rumored.state)).toEqual(standingOf(quiet.state));
        const allowed = new Set(['rumor.started', 'storyline.opened', 'gossip.spread', 'memory.formed', 'memory.merged', ...quiet.types]);
        for (const type of rumored.types) expect(allowed.has(type), type).toBe(true);
        // The whole hour, citizens' doings included, still creates and kills nobody.
        const lived = play(drawn);
        expect(Object.keys(lived.state.citizens).sort()).toEqual(Object.keys(village.citizens).sort());
        expect(lived.state.graveyard).toEqual([]);
      }),
    );
  }, PROPERTY_TIMEOUT);

  it('P11 envelope: every event validates, ids are unique, and every id in causes refers to an earlier event', () => {
    fc.assert(
      fc.property(scenario(SIGNAL_KINDS, 3), (drawn) => {
        const played = play(drawn);
        const seen = new Set<string>();
        for (const event of played.events) {
          const parsed = NewEventSchema.safeParse(event);
          expect(parsed.error?.issues, event.type).toBeUndefined();
          expect(seen.has(event.id), `duplicate id of a ${event.type}`).toBe(false);
          for (const cause of event.causes) expect(seen.has(cause), `${event.type} cites ${cause}, which is not an earlier event`).toBe(true);
          seen.add(event.id);
        }
      }),
    );
  }, PROPERTY_TIMEOUT);

  it('P12 admission: population never exceeds the cap, and raising a model\'s loudness never removes it from the admitted set', () => {
    const births = fc.record({
      size: fc.integer({ min: 2, max: 5 }),
      cap: fc.integer({ min: 1, max: 8 }),
      seed: fc.integer({ min: 0, max: 999 }).map((value) => `seed-${String(value)}`),
      loudness: fc.array(fc.double({ min: 0, max: 10, noNaN: true }), { minLength: 1, maxLength: 5 }),
      raised: fc.nat({ max: 4 }),
      by: fc.double({ min: 0, max: 10, noNaN: true }),
    });
    fc.assert(
      fc.property(births, (drawn) => {
        const hourId = '2026-12-14T10';
        const capped = rulesWith((changed) => (changed.admission.populationCap = drawn.cap));
        const village = foundedVillage(drawn.size, { rules: capped, foundingHour: hourId, seed: drawn.seed });
        const admittedWith = (loudness: number[]): Set<string> => {
          const signals = loudness.map((value, index): Signal => {
            const portrait = castMember(drawn.size + index);
            return { ...signalFrom({ kind: 'birth', subject: 0, other: 0, valence: 0.6, loudness: Math.min(10, value), keyword: 0, named: false, dated: false }, village, drawn.size, hourId, index), id: hashValue(['birth', index]), subjectId: portrait.id, houseId: portrait.houseId, data: { portrait } };
          });
          const arrived = receive(village, signals, hourId, capped);
          let state = arrived.state;
          let due = arrived.due;
          // Two hours: the cap must hold after each.
          for (const hour of [hourId, addHours(hourId, 1)]) {
            state = simulateHour(state, due, capped, hour, hourSeed(drawn.seed, hour)).state;
            due = [];
            expect(townsfolkOf(state).length).toBeLessThanOrEqual(drawn.cap);
          }
          return new Set(townsfolkOf(state).map((citizen) => citizen.id));
        };
        const before = admittedWith(drawn.loudness);
        const index = drawn.raised % drawn.loudness.length;
        const louder = drawn.loudness.map((value, at) => (at === index ? value + drawn.by : value));
        const after = admittedWith(louder);
        const raisedId = castMember(drawn.size + index).id;
        if (before.has(raisedId)) expect(after.has(raisedId), `${raisedId} was admitted at ${String(drawn.loudness[index])} but not at ${String(louder[index])}`).toBe(true);
      }),
    );
  }, PROPERTY_TIMEOUT);
});
