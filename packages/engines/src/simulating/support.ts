/**
 * Small helpers shared by the Simulating engine. Nothing here reads a clock, a file or the network
 * (R4): the engine may import only `contracts` and the seeded random helper.
 */
import { compareText } from '@modelora/utilities/random';

/** A bug inside the Simulating engine or in the data it was handed. It aborts the tick (12.1). */
export class SimulationError extends Error {
  override readonly name = 'SimulationError';
}

/** The value, or a `SimulationError` naming what is missing. Never a default that hides missing data. */
export function need<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) throw new SimulationError(`missing ${what}`);
  return value;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Two decimals: enough for every quantity in the village, and short in the log. */
export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Several loudnesses together. Loudness is kept to hundredths (6.5), so it is added in hundredths:
 * the total is exact, and the same whatever order the news arrived in. Added as they come,
 * 0.3 + 0.3 + 2.4 is 3 and 2.4 + 0.3 + 0.3 is a hair under it, which would decide an admission (P3).
 */
export function totalLoudness(loudnesses: Iterable<number>): number {
  let hundredths = 0;
  for (const loudness of loudnesses) hundredths += Math.round(loudness * 100);
  return hundredths / 100;
}

/** Ids in ascending order. The engine walks every collection in this order, so output never depends on insertion order (P1, P3). */
export function sortedKeys(record: Readonly<Record<string, unknown>>): string[] {
  return Object.keys(record).sort(compareText);
}

/** The order of ids and names, by UTF-16 code units: one definition for the whole Town System. */
export { compareText };

/** The key of an unordered pair of ids. */
export function pairKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

/** Fills the `{slot}` marks of a template. A slot without a value is a bug in the caller. */
export function fillTemplate(template: string, slots: Readonly<Record<string, string>>): string {
  return template.replace(/\{([a-z]+)\}/g, (_mark, slot: string) => need(slots[slot], `value for the template slot {${slot}}`));
}

/** Text cut to a length, ending in an ellipsis when something was removed. */
export function truncate(text: string, maxChars: number): string {
  return text.length <= maxChars ? text : `${text.slice(0, maxChars - 1).trimEnd()}…`;
}
