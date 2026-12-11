// `pnpm bench:simulate` (S4.20): simulateHour with 100 citizens must average under 250 ms.
//
// It founds a village of 100 (with the population cap raised so all of them are simulated in
// detail), lives one full day, and times only the calls to simulateHour.
import { resolve } from 'node:path';

import { addHours } from '@modelora/contracts';
import { foundVillage, simulateHour } from '@modelora/engines';
import type { ModelPortrait } from '@modelora/contracts';
import { hashValue, loadRules } from '@modelora/utilities';

const CITIZENS = 100;
const HOURS = 24;
const LIMIT_MS = 250;
const FOUNDING_HOUR = '2026-12-10T00';

/** A made-up cast: four houses, varied abilities. The test helpers are for tests only (R12). */
function benchmarkCast(size: number): ModelPortrait[] {
  const houses = ['oakhouse', 'riverhall', 'stonegate', 'windmere'];
  const abilities = [['base:chat'], ['base:chat', 'in:image'], ['base:chat', 'param:tools'], ['base:chat', 'param:reasoning', 'ctx:long'], ['base:chat', 'in:audio', 'out:audio']];
  return Array.from({ length: size }, (_unused, index) => {
    const houseId = houses[index % houses.length] ?? 'oakhouse';
    const line = `line${String(Math.floor(index / houses.length))}`;
    return {
      id: `${houseId}.${line}.1`,
      houseId,
      houseName: `${houseId.charAt(0).toUpperCase()}${houseId.slice(1)}`,
      lineId: `${houseId}.${line}`,
      generation: '1',
      displayName: `Citizen ${String(index + 1)}`,
      parentId: null,
      capabilities: [...(abilities[index % abilities.length] ?? ['base:chat'])],
      contextLength: 200_000,
      priceLevel: (index * 17) % 100,
      createdAt: 1_796_000_000 + index,
    };
  });
}

const shipped = loadRules(resolve(import.meta.dirname, '..', 'rules'));
const rules = { ...shipped, admission: { ...shipped.admission, populationCap: CITIZENS } };
let state = foundVillage({ cast: benchmarkCast(CITIZENS), rules, foundingHour: FOUNDING_HOUR, seed: 'benchmark' });

// One hour to warm up caches and the JIT, not counted.
state = simulateHour(state, [], rules, FOUNDING_HOUR, hashValue(['benchmark', FOUNDING_HOUR])).state;

let total = 0;
let slowest = 0;
let events = 0;
let fewest = CITIZENS;
for (let hour = 1; hour <= HOURS; hour += 1) {
  const hourId = addHours(FOUNDING_HOUR, hour);
  const before = performance.now();
  const result = simulateHour(state, [], rules, hourId, hashValue(['benchmark', hourId]));
  const took = performance.now() - before;
  total += took;
  slowest = Math.max(slowest, took);
  events += result.events.length;
  state = result.state;
  fewest = Math.min(fewest, Object.values(state.citizens).filter((citizen) => citizen.status !== 'dead' && citizen.residence === 'town').length);
}

const average = total / HOURS;
process.stdout.write(
  `bench:simulate: ${String(fewest)} citizens in town, ${String(HOURS)} hours, average ${average.toFixed(1)} ms per hour ` +
    `(slowest ${slowest.toFixed(1)} ms, ${String(events)} events), limit ${String(LIMIT_MS)} ms\n`,
);
if (fewest < CITIZENS) {
  process.stderr.write(`bench:simulate FAILED: only ${String(fewest)} of ${String(CITIZENS)} citizens were simulated\n`);
  process.exit(1);
}
if (average >= LIMIT_MS) {
  process.stderr.write(`bench:simulate FAILED: the average is not under ${String(LIMIT_MS)} ms\n`);
  process.exit(1);
}
