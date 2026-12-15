// S7.14: townsfolk are drawn from the published crowd counts.
import type { PublishedPlaceGeometry } from '@modelora/contracts/published';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { hashOf, randomOf } from './random.ts';
import { MAX_TOWNSFOLK, TOWNSFOLK_VARIANTS, allotCrowds, townsfolkNear, townsfolkOf } from './townsfolk.ts';

const place = (id: string, over: Partial<PublishedPlaceGeometry> = {}): PublishedPlaceGeometry => ({ id, type: 'square', x: 20, y: 30, width: 10, height: 8, form: 'ground', spots: [], ...over });
const PLACES = [place('square'), place('market', { type: 'market', x: 37, y: 34, width: 9, height: 6 }), place('tavern', { type: 'tavern', x: 9, y: 38, width: 7, height: 4, form: 'building' })];

describe('townsfolk (S7.14, 10.9)', () => {
  it('draws as many at each place as the crowd counts say', () => {
    const folk = townsfolkOf([{ placeId: 'square', count: 12 }, { placeId: 'market', count: 5 }, { placeId: 'tavern', count: 3 }], PLACES, '2026-12-22T14');
    expect(folk).toHaveLength(20);
    expect(folk.filter((person) => person.placeId === 'square')).toHaveLength(12);
    expect(folk.filter((person) => person.placeId === 'market')).toHaveLength(5);
    expect(folk.filter((person) => person.placeId === 'tavern')).toHaveLength(3);
    expect(new Set(folk.map((person) => person.id)).size).toBe(20);
  });

  it('draws nobody where the count is zero, and nobody at a place it does not know', () => {
    expect(townsfolkOf([{ placeId: 'square', count: 0 }, { placeId: 'atlantis', count: 9 }], PLACES, 'seed')).toEqual([]);
    expect(townsfolkOf([], PLACES, 'seed')).toEqual([]);
  });

  it('stands them on open ground inside the place, and in front of a building, never inside it', () => {
    const folk = townsfolkOf([{ placeId: 'square', count: 40 }, { placeId: 'tavern', count: 40 }], PLACES, 'seed');
    for (const person of folk.filter((found) => found.placeId === 'square')) {
      expect(person.x).toBeGreaterThanOrEqual(20);
      expect(person.x).toBeLessThanOrEqual(29);
      expect(person.y).toBeGreaterThanOrEqual(30);
      expect(person.y).toBeLessThanOrEqual(37);
    }
    for (const person of folk.filter((found) => found.placeId === 'tavern')) {
      expect(person.x).toBeGreaterThanOrEqual(9);
      expect(person.x).toBeLessThanOrEqual(15);
      // The row in front of the tavern's south wall.
      expect(person.y).toBeGreaterThanOrEqual(42);
      expect(person.y).toBeLessThan(43);
    }
  });

  it('shows the same crowd for the same hour, and another for another hour', () => {
    const crowds = [{ placeId: 'square', count: 15 }];
    expect(townsfolkOf(crowds, PLACES, '2026-12-22T14')).toEqual(townsfolkOf(crowds, PLACES, '2026-12-22T14'));
    expect(townsfolkOf(crowds, PLACES, '2026-12-22T15')).not.toEqual(townsfolkOf(crowds, PLACES, '2026-12-22T14'));
    for (const person of townsfolkOf(crowds, PLACES, 'seed')) {
      expect(Number.isInteger(person.variant)).toBe(true);
      expect(person.variant).toBeGreaterThanOrEqual(0);
      expect(person.variant).toBeLessThan(TOWNSFOLK_VARIANTS);
      expect(person.phase).toBeGreaterThanOrEqual(0);
      expect(person.phase).toBeLessThan(1);
    }
  });

  it('adds the crowd a mood brings', () => {
    const folk = townsfolkOf([{ placeId: 'square', count: 4 }], PLACES, 'seed', new Map([['square', 24], ['market', 2]]));
    expect(folk.filter((person) => person.placeId === 'square')).toHaveLength(28);
    expect(folk.filter((person) => person.placeId === 'market')).toHaveLength(2);
  });

  it('never draws more than 200 in all, and shares the limit by the size of the crowds', () => {
    expect(MAX_TOWNSFOLK).toBe(200);
    const folk = townsfolkOf([{ placeId: 'square', count: 300 }, { placeId: 'market', count: 100 }], PLACES, 'seed');
    expect(folk).toHaveLength(200);
    expect(folk.filter((person) => person.placeId === 'square')).toHaveLength(150);
    expect(folk.filter((person) => person.placeId === 'market')).toHaveLength(50);
  });

  it('allots crowds so that none gets more than its count and the limit is used in full', () => {
    expect(allotCrowds([{ placeId: 'a', count: 3 }, { placeId: 'b', count: 4 }])).toEqual(new Map([['a', 3], ['b', 4]]));
    expect(allotCrowds([{ placeId: 'a', count: 2 }, { placeId: 'a', count: 5 }])).toEqual(new Map([['a', 7]]));
    // Rounding leaves one over; it goes to the largest crowd.
    expect(allotCrowds([{ placeId: 'a', count: 5 }, { placeId: 'b', count: 5 }, { placeId: 'c', count: 5 }], 10)).toEqual(new Map([['a', 4], ['b', 3], ['c', 3]]));
    fc.assert(
      fc.property(fc.array(fc.integer({ min: 0, max: 500 }), { maxLength: 12 }), fc.integer({ min: 0, max: 300 }), (counts, limit) => {
        const crowds = counts.map((count, index) => ({ placeId: `p${String(index)}`, count }));
        const allotted = allotCrowds(crowds, limit);
        const total = counts.reduce((sum, count) => sum + count, 0);
        expect([...allotted.values()].reduce((sum, count) => sum + count, 0)).toBe(Math.min(total, limit));
        for (const crowd of crowds) expect(allotted.get(crowd.placeId) ?? 0).toBeLessThanOrEqual(crowd.count);
      }),
    );
  });

  it('counts the townsfolk near a place on the map', () => {
    const folk = townsfolkOf([{ placeId: 'square', count: 30 }, { placeId: 'market', count: 10 }], PLACES, 'seed');
    expect(townsfolkNear(folk, { x: 24.5, y: 33.5 }, 12)).toBe(30);
    expect(townsfolkNear(folk, { x: 24.5, y: 33.5 }, 40)).toBe(40);
    expect(townsfolkNear(folk, { x: 0, y: 0 }, 5)).toBe(0);
  });
});

describe('where townsfolk stand (D-076)', () => {
  it('gathers them outside the wall a building has its door in, where its yard is', () => {
    // The workshop row's entrance is behind it: its yard is on the far side.
    const row = place('workshop-row', { type: 'workshop', x: 10, y: 20, width: 9, height: 3, form: 'building', spots: [{ id: 'entrance', kind: 'entrance', x: 12, y: 19 }] });
    const folk = townsfolkOf([{ placeId: 'workshop-row', count: 20 }], [row], 'seed');
    expect(folk).toHaveLength(20);
    for (const person of folk) expect(person.y).toBeLessThan(20 - 0.5);
  });

  it('offers someone another place when the first is not clear, and leaves out one who finds none', () => {
    const crowds = [{ placeId: 'square', count: 30 }];
    // Half the square has been built on since.
    const clear = (point: { x: number; y: number }): boolean => point.x < 25;
    const folk = townsfolkOf(crowds, PLACES, 'seed', new Map(), clear);
    expect(folk.length).toBeGreaterThan(20);
    expect(folk.every(clear)).toBe(true);
    expect(townsfolkOf(crowds, PLACES, 'seed', new Map(), () => false)).toEqual([]);
  });

  it('keeps whoever stood clear exactly where they always stood', () => {
    const crowds = [{ placeId: 'square', count: 30 }, { placeId: 'tavern', count: 10 }];
    expect(townsfolkOf(crowds, PLACES, 'seed', new Map(), () => true)).toEqual(townsfolkOf(crowds, PLACES, 'seed'));
  });
});

describe('seeded randomness', () => {
  it('draws the same numbers from the same seed, all from 0 up to 1', () => {
    const a = randomOf('seed');
    const b = randomOf('seed');
    const drawn = Array.from({ length: 500 }, () => a());
    expect(drawn).toEqual(Array.from({ length: 500 }, () => b()));
    expect(Math.min(...drawn)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...drawn)).toBeLessThan(1);
    // Spread over the whole range, not bunched.
    expect(drawn.filter((value) => value < 0.5).length).toBeGreaterThan(200);
    expect(drawn.filter((value) => value < 0.5).length).toBeLessThan(300);
    expect(randomOf('other')()).not.toBe(randomOf('seed')());
    expect(randomOf(7)()).toBe(randomOf(7)());
  });

  it('hashes text to the same whole number everywhere', () => {
    expect(hashOf('')).toBe(0x811c9dc5);
    expect(hashOf('a')).toBe(0xe40c292c);
    expect(hashOf('modelora')).toBe(hashOf('modelora'));
    expect(hashOf('ab')).not.toBe(hashOf('ba'));
    expect(Number.isInteger(hashOf('anything'))).toBe(true);
    expect(hashOf('anything')).toBeGreaterThanOrEqual(0);
  });
});
