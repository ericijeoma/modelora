// 10.10: the hours of a day, kept for the Chronicle.
import type { PublishedHour } from '@modelora/contracts/published';
import { describe, expect, it } from 'vitest';

import { DayHours } from './day-hours.ts';

function hour(hourId: string, rev = 1, sceneId: string | null = null): PublishedHour {
  return {
    hourId,
    rev,
    day: 12,
    actions: [],
    scenes: sceneId === null ? [] : [{ id: sceneId, hourId, atMinute: 5, placeId: 'square', participantIds: ['oak.ember.1'], lines: [{ speakerId: 'oak.ember.1', text: 'Well.' }], score: 9 }],
    ticker: [],
    ambient: { weather: 'clear', mood: 'calm', phase: 'day', season: 'winter', festival: false, crowds: [] },
    hints: [],
  };
}

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe('the hours of a day (10.10)', () => {
  it('fetches each hour once, by its rev, and gives them in order', async () => {
    const asked: string[] = [];
    const store = new DayHours((hourId, rev) => {
      asked.push(`${hourId}@${String(rev)}`);
      return Promise.resolve(hour(hourId, rev));
    });
    const day = { hours: [{ hourId: '2026-12-22T01', rev: 1 }, { hourId: '2026-12-22T00', rev: 1 }] };
    store.want(day);
    store.want(day);
    expect(asked).toEqual(['2026-12-22T01@1', '2026-12-22T00@1']);
    expect(store.hoursOf('2026-12-22')).toEqual([]);
    expect(store.version).toBe(0);
    await settle();
    expect(store.version).toBe(2);
    expect(store.hoursOf('2026-12-22').map((found) => found.hourId)).toEqual(['2026-12-22T00', '2026-12-22T01']);
    expect(store.hoursOf('2026-12-23')).toEqual([]);
  });

  it('fetches an hour again when its rev goes up, and keeps the newer one', async () => {
    const store = new DayHours((hourId, rev) => Promise.resolve(hour(hourId, rev)));
    store.want({ hours: [{ hourId: '2026-12-22T00', rev: 1 }] });
    await settle();
    store.want({ hours: [{ hourId: '2026-12-22T00', rev: 2 }] });
    await settle();
    expect(store.hoursOf('2026-12-22').map((found) => found.rev)).toEqual([2]);
    expect(store.version).toBe(2);
  });

  it('never lets an older rev that arrives late replace a newer one', async () => {
    const waiting = new Map<number, (found: PublishedHour) => void>();
    const store = new DayHours((_hourId, rev) => new Promise((resolve) => { waiting.set(rev, resolve); }));
    store.want({ hours: [{ hourId: '2026-12-22T00', rev: 1 }] });
    store.want({ hours: [{ hourId: '2026-12-22T00', rev: 2 }] });
    waiting.get(2)?.(hour('2026-12-22T00', 2));
    await settle();
    waiting.get(1)?.(hour('2026-12-22T00', 1));
    await settle();
    expect(store.hoursOf('2026-12-22').map((found) => found.rev)).toEqual([2]);
    expect(store.version).toBe(1);
  });

  it('asks again for an hour that failed', async () => {
    let fail = true;
    let asked = 0;
    const store = new DayHours((hourId, rev) => {
      asked += 1;
      return fail ? Promise.reject(new Error('offline')) : Promise.resolve(hour(hourId, rev));
    });
    const day = { hours: [{ hourId: '2026-12-22T00', rev: 1 }] };
    store.want(day);
    await settle();
    expect(store.hoursOf('2026-12-22')).toEqual([]);
    fail = false;
    store.want(day);
    await settle();
    expect(asked).toBe(2);
    expect(store.hoursOf('2026-12-22')).toHaveLength(1);
  });

  it('finds a scene of a day by its id', async () => {
    const store = new DayHours((hourId, rev) => Promise.resolve(hour(hourId, rev, hourId.endsWith('01') ? 'b'.repeat(16) : 'a'.repeat(16))));
    store.want({ hours: [{ hourId: '2026-12-22T00', rev: 1 }, { hourId: '2026-12-22T01', rev: 1 }] });
    await settle();
    expect(store.sceneOf('2026-12-22', 'b'.repeat(16))?.hourId).toBe('2026-12-22T01');
    expect(store.sceneOf('2026-12-22', 'c'.repeat(16))).toBeNull();
    expect(store.sceneOf('2026-12-23', 'b'.repeat(16))).toBeNull();
  });
});
