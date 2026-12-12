import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { canonicalJson, compareText, createRandom, hashText, hashValue } from './index.ts';

const first = (seed: string, count: number): number[] => {
  const random = createRandom(seed);
  return Array.from({ length: count }, () => random.next());
};

describe('createRandom (S2.10)', () => {
  it('gives the same first 1,000 values for the same seed', () => {
    expect(first('founding-seed', 1000)).toEqual(first('founding-seed', 1000));
  });

  it('gives different values for different seeds', () => {
    expect(first('seed-a', 20)).not.toEqual(first('seed-b', 20));
  });

  it('gives known values for a known seed, on every machine and version', () => {
    // Pinned on purpose: event ids and replay depend on this exact sequence.
    expect(first('modelora', 3).map((value) => value.toFixed(12))).toMatchInlineSnapshot(`
      [
        "0.234378287103",
        "0.289014252834",
        "0.940577776171",
      ]
    `);
  });

  it('holds no global state: two generators do not disturb each other', () => {
    const alone = first('shared', 50);
    const a = createRandom('shared');
    const b = createRandom('other');
    const interleaved: number[] = [];
    for (let index = 0; index < 50; index += 1) {
      interleaved.push(a.next());
      b.next();
    }
    expect(interleaved).toEqual(alone);
  });

  it('keeps every value in [0, 1) and inside the asked range', () => {
    fc.assert(
      fc.property(fc.string(), fc.integer({ min: -1000, max: 1000 }), fc.integer({ min: 0, max: 1000 }), (seed, min, span) => {
        const random = createRandom(seed);
        for (let index = 0; index < 50; index += 1) {
          const unit = random.next();
          expect(unit).toBeGreaterThanOrEqual(0);
          expect(unit).toBeLessThan(1);
          const whole = random.int(min, min + span);
          expect(Number.isInteger(whole)).toBe(true);
          expect(whole).toBeGreaterThanOrEqual(min);
          expect(whole).toBeLessThanOrEqual(min + span);
          const real = random.float(min, min + span);
          expect(real).toBeGreaterThanOrEqual(min);
          expect(real).toBeLessThanOrEqual(min + span);
          if (span > 0) expect(real).toBeLessThan(min + span);
        }
      }),
    );
  });

  it('spreads values evenly enough to be useful', () => {
    const random = createRandom('spread');
    const buckets = Array.from({ length: 10 }, () => 0);
    for (let index = 0; index < 20_000; index += 1) {
      const bucket = Math.floor(random.next() * 10);
      buckets[bucket] = (buckets[bucket] ?? 0) + 1;
    }
    for (const count of buckets) {
      expect(count).toBeGreaterThan(1800);
      expect(count).toBeLessThan(2200);
    }
  });

  it('int reaches both ends of its range', () => {
    const random = createRandom('ends');
    const seen = new Set<number>();
    for (let index = 0; index < 500; index += 1) seen.add(random.int(3, 6));
    expect([...seen].sort((a, b) => a - b)).toEqual([3, 4, 5, 6]);
    expect(random.int(7, 7)).toBe(7);
  });

  it('rejects ranges that make no sense', () => {
    const random = createRandom('bad');
    expect(() => random.int(2, 1)).toThrow(RangeError);
    expect(() => random.int(0.5, 2)).toThrow(RangeError);
    expect(() => random.int(0, 2.5)).toThrow(RangeError);
    expect(() => random.float(2, 1)).toThrow(RangeError);
    expect(() => random.float(Number.NaN, 1)).toThrow(RangeError);
    expect(() => random.float(0, Number.POSITIVE_INFINITY)).toThrow(RangeError);
    expect(random.float(4, 4)).toBe(4);
    expect(() => random.pick([])).toThrow(RangeError);
    expect(() => random.chance(Number.NaN)).toThrow(RangeError);
  });

  it('chance follows its probability', () => {
    const random = createRandom('coin');
    expect(random.chance(0)).toBe(false);
    expect(random.chance(1)).toBe(true);
    expect(random.chance(-1)).toBe(false);
    expect(random.chance(2)).toBe(true);
    let hits = 0;
    for (let index = 0; index < 10_000; index += 1) if (random.chance(0.25)) hits += 1;
    expect(hits).toBeGreaterThan(2300);
    expect(hits).toBeLessThan(2700);
  });

  it('pick returns items of the list and reaches all of them', () => {
    const random = createRandom('pick');
    const items = ['a', 'b', 'c'] as const;
    const seen = new Set<string>();
    for (let index = 0; index < 200; index += 1) seen.add(random.pick(items));
    expect([...seen].sort(compareText)).toEqual(['a', 'b', 'c']);
  });

  it('weighted follows the weights and never picks a zero weight', () => {
    const random = createRandom('weights');
    const counts = { rare: 0, common: 0, never: 0 };
    const items = [
      { name: 'never', weight: 0 },
      { name: 'rare', weight: 1 },
      { name: 'common', weight: 9 },
      { name: 'never', weight: 0 },
    ] as const;
    for (let index = 0; index < 10_000; index += 1) counts[random.weighted(items, (item) => item.weight).name] += 1;
    expect(counts.never).toBe(0);
    expect(counts.rare).toBeGreaterThan(800);
    expect(counts.rare).toBeLessThan(1200);
    expect(counts.common).toBe(10_000 - counts.rare);
  });

  it('weighted rejects weights it cannot use', () => {
    const random = createRandom('bad-weights');
    expect(() => random.weighted(['a'], () => -1)).toThrow(RangeError);
    expect(() => random.weighted(['a'], () => Number.NaN)).toThrow(RangeError);
    expect(() => random.weighted(['a'], () => Number.POSITIVE_INFINITY)).toThrow(RangeError);
    expect(() => random.weighted(['a', 'b'], () => 0)).toThrow(RangeError);
    expect(() => random.weighted([], () => 1)).toThrow(RangeError);
    expect(random.weighted(['only'], () => 0.001)).toBe('only');
  });

  it('shuffle keeps every item, changes the order, and leaves the input alone', () => {
    fc.assert(
      fc.property(fc.string(), fc.array(fc.integer()), (seed, items) => {
        const before = [...items];
        const shuffled = createRandom(seed).shuffle(items);
        expect(items).toEqual(before);
        expect([...shuffled].sort((a, b) => a - b)).toEqual([...items].sort((a, b) => a - b));
      }),
    );
    const ordered = Array.from({ length: 30 }, (_, index) => index);
    expect(createRandom('mix').shuffle(ordered)).not.toEqual(ordered);
    expect(createRandom('mix').shuffle(ordered)).toEqual(createRandom('mix').shuffle(ordered));
  });

  it('shuffle can put any item first', () => {
    const firsts = new Set<number>();
    for (let seed = 0; seed < 200; seed += 1) firsts.add(createRandom(`s${String(seed)}`).shuffle([1, 2, 3])[0] ?? 0);
    expect([...firsts].sort((a, b) => a - b)).toEqual([1, 2, 3]);
  });

  it('fork gives an independent stream that depends only on the seed and the label', () => {
    const parent = createRandom('parent');
    const before = createRandom('parent').fork('citizen-a').next();
    parent.next();
    parent.next();
    expect(parent.fork('citizen-a').next()).toBe(before);
    expect(parent.fork('citizen-b').next()).not.toBe(before);
    expect(createRandom('other').fork('citizen-a').next()).not.toBe(before);

    const untouched = createRandom('parent');
    const forked = createRandom('parent');
    forked.fork('x').next();
    expect(forked.next()).toBe(untouched.next());
  });

  it('nested forks differ from flat ones with a joined label', () => {
    const root = createRandom('root');
    expect(root.fork('a').fork('b').next()).not.toBe(root.fork('ab').next());
    expect(root.fork('a').fork('b').next()).toBe(createRandom('root').fork('a').fork('b').next());
  });
});

describe('hashText', () => {
  it('is 32 lowercase hex characters and stable', () => {
    expect(hashText('')).toMatch(/^[0-9a-f]{32}$/);
    expect(hashText('modelora')).toBe(hashText('modelora'));
    // Pinned on purpose: every stored event id depends on this function.
    expect([hashText(''), hashText('modelora'), hashText('2026-12-22T14')]).toMatchInlineSnapshot(`
      [
        "027ae52ecfc796215593990d4b41437c",
        "749442f57301b94850aef7860e1742bd",
        "010343ab4734d053ab19bb3803255e5c",
      ]
    `);
  });

  it('changes when one character changes', () => {
    expect(hashText('modelora')).not.toBe(hashText('modelorb'));
    expect(hashText('ab')).not.toBe(hashText('ba'));
    expect(hashText('a')).not.toBe(hashText('a '));
  });

  it('rarely collides', () => {
    const seen = new Set<string>();
    for (let index = 0; index < 20_000; index += 1) seen.add(hashText(`event-${String(index)}`));
    expect(seen.size).toBe(20_000);
  });

  it('always has the right shape', () => {
    fc.assert(
      fc.property(fc.string(), (text) => {
        expect(hashText(text)).toMatch(/^[0-9a-f]{32}$/);
      }),
    );
  });
});

describe('canonicalJson', () => {
  it('sorts object keys at every depth and writes no whitespace', () => {
    expect(canonicalJson({ b: 1, a: { d: [3, { z: 1, y: 2 }], c: 'x' } })).toBe('{"a":{"c":"x","d":[3,{"y":2,"z":1}]},"b":1}');
  });

  it('writes the same text whatever order the keys were added in', () => {
    fc.assert(
      fc.property(fc.dictionary(fc.string(), fc.jsonValue()), (record) => {
        const reversed = Object.fromEntries(Object.entries(record).reverse());
        expect(canonicalJson(reversed)).toBe(canonicalJson(record));
      }),
    );
  });

  it('agrees with JSON.parse: the text reads back to an equal value', () => {
    fc.assert(
      fc.property(fc.jsonValue(), (value) => {
        expect(JSON.parse(canonicalJson(value))).toEqual(JSON.parse(JSON.stringify(value)));
      }),
    );
  });

  it('writes primitives as JSON does, and negative zero as zero', () => {
    expect(canonicalJson(null)).toBe('null');
    expect(canonicalJson(true)).toBe('true');
    expect(canonicalJson(false)).toBe('false');
    expect(canonicalJson(1.5)).toBe('1.5');
    expect(canonicalJson(-0)).toBe('0');
    expect(canonicalJson('a"b')).toBe('"a\\"b"');
    expect(canonicalJson([])).toBe('[]');
    expect(canonicalJson({})).toBe('{}');
    expect(canonicalJson([1, 'two', null])).toBe('[1,"two",null]');
  });

  it('leaves out properties that are undefined', () => {
    expect(canonicalJson({ a: 1, b: undefined })).toBe('{"a":1}');
  });

  it.each([
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['a nested NaN', { a: [Number.NaN] }],
    ['undefined', undefined],
    ['undefined in an array', [undefined]],
    ['a bigint', 1n],
    ['a function', () => 1],
    ['a symbol', Symbol('x')],
  ])('refuses %s', (_name, value) => {
    expect(() => canonicalJson(value)).toThrow(TypeError);
  });
});

describe('hashValue', () => {
  it('is the hash of the canonical JSON, so key order does not matter', () => {
    expect(hashValue({ a: 1, b: 2 })).toBe(hashValue({ b: 2, a: 1 }));
    expect(hashValue({ a: 1, b: 2 })).toBe(hashText('{"a":1,"b":2}'));
    expect(hashValue({ a: 1 })).not.toBe(hashValue({ a: 2 }));
  });
});
