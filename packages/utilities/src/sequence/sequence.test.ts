import { describe, expect, it } from 'vitest';
import { eachInOrder, firstInOrder, foldInOrder, mapInOrder } from './index.ts';

/** A step whose finish the test controls, recording when each step starts and ends. */
function recorder() {
  const log: string[] = [];
  const releases: (() => void)[] = [];
  const step = (name: string): Promise<string> => {
    log.push(`start ${name}`);
    return new Promise((resolve) => {
      releases.push(() => {
        log.push(`end ${name}`);
        resolve(name);
      });
    });
  };
  return { log, releases, step };
}

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

/** `value`, after `delay` milliseconds. */
const later = <T>(value: T, delay: number): Promise<T> => new Promise((resolve) => setTimeout(() => resolve(value), delay));

describe('the steps run one at a time, in order', () => {
  it('starts a step only after the one before it has finished', async () => {
    const { log, releases, step } = recorder();
    const done = eachInOrder(['a', 'b', 'c'], step);
    await settle();
    expect(log).toEqual(['start a']);
    releases[0]?.();
    await settle();
    expect(log).toEqual(['start a', 'end a', 'start b']);
    releases[1]?.();
    await settle();
    releases[2]?.();
    await done;
    expect(log).toEqual(['start a', 'end a', 'start b', 'end b', 'start c', 'end c']);
  });

  it('gives each step its index', async () => {
    const seen: [string, number][] = [];
    await eachInOrder(['x', 'y'], async (item, index) => {
      seen.push([item, index]);
      await settle();
    });
    expect(seen).toEqual([['x', 0], ['y', 1]]);
  });

  it('maps in the order of the items, even when later steps would finish sooner', async () => {
    const delays = [30, 0, 10];
    const results = await mapInOrder(delays, (delay, index) => later(`${String(index)}:${String(delay)}`, delay));
    expect(results).toEqual(['0:30', '1:0', '2:10']);
  });

  it('folds each step on the result of the step before', async () => {
    const trail = await foldInOrder(['a', 'b', 'c'], 'start', (accumulated, item, index) => Promise.resolve(`${accumulated}>${item}${String(index)}`));
    expect(trail).toBe('start>a0>b1>c2');
  });

  it('does nothing for no items', async () => {
    let calls = 0;
    const step = (): Promise<number> => {
      calls += 1;
      return Promise.resolve(calls);
    };
    await eachInOrder([], step);
    expect(await mapInOrder([], step)).toEqual([]);
    expect(await foldInOrder([], 7, step)).toBe(7);
    expect(await firstInOrder([], step)).toBeUndefined();
    expect(calls).toBe(0);
  });

  it('accepts any iterable, read once', async () => {
    const results = await mapInOrder(new Set([3, 1, 2]), (item) => Promise.resolve(item * 2));
    expect(results).toEqual([6, 2, 4]);
  });
});

describe('a failing step stops the rest', () => {
  it('rejects with the failure and starts no later step', async () => {
    const started: number[] = [];
    const failing = eachInOrder([1, 2, 3], (item) => {
      started.push(item);
      return item === 2 ? Promise.reject(new Error('step 2 failed')) : Promise.resolve();
    });
    await expect(failing).rejects.toThrow('step 2 failed');
    expect(started).toEqual([1, 2]);
  });

  it('turns a step that throws at once into a rejection', async () => {
    const throwing = mapInOrder([1], () => {
      throw new Error('thrown at once');
    });
    await expect(throwing).rejects.toThrow('thrown at once');
  });
});

describe('firstInOrder', () => {
  it('gives the first answer and does not try the items after it', async () => {
    const tried: string[] = [];
    const answer = await firstInOrder(['busy', 'gone', 'here', 'later'], (name) => {
      tried.push(name);
      return Promise.resolve(name === 'here' || name === 'later' ? `answered by ${name}` : undefined);
    });
    expect(answer).toBe('answered by here');
    expect(tried).toEqual(['busy', 'gone', 'here']);
  });

  it('gives undefined when no item answers, after trying every one', async () => {
    const tried: number[] = [];
    const answer = await firstInOrder([1, 2, 3], (item, index) => {
      tried.push(index);
      return Promise.resolve(item > 5 ? item : undefined);
    });
    expect(answer).toBeUndefined();
    expect(tried).toEqual([0, 1, 2]);
  });

  it('counts a falsy answer as an answer', async () => {
    expect(await firstInOrder([0, 1], (item) => Promise.resolve(item))).toBe(0);
    expect(await firstInOrder(['', 'x'], (item) => Promise.resolve(item))).toBe('');
  });

  it('starts from the given index', async () => {
    expect(await firstInOrder([1, 2, 3], (item) => Promise.resolve(item), 1)).toBe(2);
  });
});
