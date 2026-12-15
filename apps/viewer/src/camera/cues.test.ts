// D-077: what the director is told besides the hints.
import type { PublishedHint, PublishedScene } from '@modelora/contracts/published';
import { describe, expect, it } from 'vitest';

import { CROWD_RADIUS, crowdsOf, middleOf, talkOf, whereNowOf } from './cues.ts';

const told = (id: string, participantIds: string[], over: Partial<PublishedScene> = {}): PublishedScene => ({
  id: id.padEnd(16, '0'),
  hourId: '2026-12-22T14',
  atMinute: 10,
  placeId: 'tavern',
  participantIds,
  lines: [{ speakerId: participantIds[0] ?? 'a.b.1', text: 'Good day.' }],
  score: 7,
  ...over,
});

const positions = new Map([
  ['oak.ash.1', { x: 10, y: 10 }],
  ['oak.ember.1', { x: 12, y: 10 }],
  ['elm.rook.1', { x: 11, y: 13 }],
]);

describe('where the director should look (D-077)', () => {
  it('finds the middle of whoever is to be found', () => {
    expect(middleOf(['oak.ash.1', 'oak.ember.1'], positions)).toEqual({ x: 11, y: 10 });
    expect(middleOf(['oak.ash.1', 'gone.away.1'], positions)).toEqual({ x: 10, y: 10 });
    expect(middleOf(['gone.away.1'], positions)).toBeNull();
  });

  it('offers the told scenes in the order given, where their people are now, and none whose people are all gone', () => {
    const pending = [
      { scene: told('a', ['oak.ash.1', 'oak.ember.1']), speaking: true },
      { scene: told('b', ['gone.away.1']), speaking: false },
      { scene: told('c', ['elm.rook.1'], { placeId: 'square', score: 3 }), speaking: false },
    ];
    expect(talkOf(pending, positions)).toEqual([
      { sceneId: 'a'.padEnd(16, '0'), score: 7, placeId: 'tavern', target: { x: 11, y: 10 }, speaking: true },
      { sceneId: 'c'.padEnd(16, '0'), score: 3, placeId: 'square', target: { x: 11, y: 13 }, speaking: false },
    ]);
  });

  it('says where the people of a hint are now', () => {
    const hint: PublishedHint = { fromMinute: 0, toMinute: 30, placeId: 'square', x: 40, y: 40, score: 9, citizenIds: ['oak.ash.1', 'elm.rook.1'], sceneId: null };
    expect(whereNowOf(positions)(hint)).toEqual({ x: 10.5, y: 11.5 });
    expect(whereNowOf(new Map())(hint)).toBeNull();
  });

  it('finds where people are gathered, most first, each gathering once', () => {
    const far = new Map([...positions, ['oak.wren.1', { x: 50, y: 50 }]]);
    const crowds = crowdsOf(far);
    expect(crowds.map((crowd) => [crowd.key, crowd.count])).toEqual([['elm.rook.1', 3], ['oak.wren.1', 1]]);
    expect(crowds[0]?.target).toEqual({ x: 11, y: 11 });
    // Those beyond the radius of a gathering are not in it.
    const apart = crowdsOf(new Map([['a.a.1', { x: 0, y: 0 }], ['b.b.1', { x: CROWD_RADIUS + 0.5, y: 0 }]]));
    expect(apart.map((crowd) => crowd.count)).toEqual([1, 1]);
  });

  it('names a gathering by the first by id of those it could be named by, so it keeps its name', () => {
    const pair = new Map([['b.b.1', { x: 0, y: 0 }], ['a.a.1', { x: 1, y: 0 }]]);
    expect(crowdsOf(pair).map((crowd) => crowd.key)).toEqual(['a.a.1']);
  });

  it('gives a gathering the building most of it is in, so the camera can look inside', () => {
    const indoors = new Map([['oak.ash.1', 'workshop'], ['oak.ember.1', 'workshop']]);
    expect(crowdsOf(positions, indoors)[0]?.placeId).toBe('workshop');
    // Half is not most.
    expect(crowdsOf(positions, new Map([['oak.ash.1', 'workshop']]))[0]?.placeId).toBeNull();
    expect(crowdsOf(positions)[0]?.placeId).toBeNull();
  });

  it('offers no more than five gatherings, and none where nobody is', () => {
    const scattered = new Map(Array.from({ length: 9 }, (_, index) => [`p.p.${String(index)}`, { x: index * 20, y: 0 }] as const));
    expect(crowdsOf(scattered)).toHaveLength(5);
    expect(crowdsOf(new Map())).toEqual([]);
  });
});
