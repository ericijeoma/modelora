/**
 * Work that must be done one item at a time, in order: each step starts only after the step
 * before it has finished, and a step that fails stops the rest (D-064).
 *
 * Use these where the order is the point: an hour lived from the state the hour before left, events
 * written in the order a replay reads them, calls held one at a time to stay inside a rate limit, a
 * chain of fallbacks tried until one answers. Where the items do not depend on one another, use
 * `Promise.all` instead, so they run at the same time.
 */

/** Folds `items` in order: each step is given what the step before returned, and `initial` first. */
export function foldInOrder<T, A>(items: Iterable<T>, initial: A, step: (accumulated: A, item: T, index: number) => Promise<A>): Promise<A> {
  return Array.from(items).reduce<Promise<A>>((previous, item, index) => previous.then((accumulated) => step(accumulated, item, index)), Promise.resolve(initial));
}

/** Runs `step` on each item in order and gives back the results, in the order of `items`. */
export async function mapInOrder<T, R>(items: Iterable<T>, step: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  await eachInOrder(items, async (item, index) => {
    results.push(await step(item, index));
  });
  return results;
}

/** Runs `step` on each item in order. */
export async function eachInOrder<T>(items: Iterable<T>, step: (item: T, index: number) => Promise<unknown>): Promise<void> {
  await foldInOrder<T, undefined>(items, undefined, async (_, item, index) => {
    await step(item, index);
    return undefined;
  });
}

/**
 * Tries the items in order and gives back the first result that is not `undefined`, without
 * starting the steps after it; `undefined` if no step gave one.
 */
export async function firstInOrder<T, R>(items: readonly T[], step: (item: T, index: number) => Promise<R | undefined>, from = 0): Promise<R | undefined> {
  if (from >= items.length) return undefined;
  const result = await step(items[from] as T, from);
  return result === undefined ? firstInOrder(items, step, from + 1) : result;
}
