// S7.24, 10.10: tours of highlight scenes, and the recap.
import type { PublishedScene, Recap } from '@modelora/contracts/published';
import { describe, expect, it } from 'vitest';

import type { StorageSource } from '../storage/safe-storage.ts';
import { RECAP_MAX_SCENES, RECAP_SCENE_MS, RECAP_SEEN_KEY, RECAP_TOTAL_MS, markRecapSeen, recapIsDue, recapTour } from '../ui/recap.ts';
import { LEAD_IN_MS, sceneInstant, tourOf, tourStepAt } from './tour.ts';

function scene(id: string, hourId: string, atMinute: number): PublishedScene {
  return { id: id.padEnd(16, '0'), hourId, atMinute, placeId: 'square', participantIds: ['oak.ember.1'], lines: [{ speakerId: 'oak.ember.1', text: 'Well.' }], score: 9 };
}

const EPISODE = { date: '2026-12-21', day: 11, title: 'The long night', summary: 'Much happened.', highlightSceneIds: [], cliffhanger: 'And then?' };

function storage(initial: Record<string, string> = {}): { source: StorageSource; kept: Map<string, string> } {
  const kept = new Map(Object.entries(initial));
  return { source: () => ({ getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => { kept.set(key, value); } }), kept };
}

describe('a tour (10.10)', () => {
  it('shows the scenes in the order they happened, each for its share of the time', () => {
    const tour = tourOf('A day', [scene('c', '2026-12-21T20', 5), scene('a', '2026-12-21T08', 30), scene('b', '2026-12-21T08', 31)], 5000, 8);
    expect(tour.title).toBe('A day');
    expect(tour.steps.map((step) => step.scene.id.charAt(0))).toEqual(['a', 'b', 'c']);
    expect(tour.steps.map((step) => [step.fromMs, step.untilMs])).toEqual([[0, 5000], [5000, 10_000], [10_000, 15_000]]);
    expect(tour.totalMs).toBe(15_000);
    // Each scene is entered a moment before it begins.
    expect(tour.steps[0]?.townMs).toBe(Date.parse('2026-12-21T08:30:00Z') - LEAD_IN_MS);
    expect(sceneInstant({ hourId: '2026-12-21T08', atMinute: 30 })).toBe(Date.parse('2026-12-21T08:30:00Z'));
  });

  it('orders scenes of the same instant by id, and takes no more than it is told to', () => {
    const tour = tourOf('t', [scene('b', '2026-12-21T08', 5), scene('a', '2026-12-21T08', 5), scene('c', '2026-12-21T09', 5)], 1000, 2);
    expect(tour.steps.map((step) => step.scene.id.charAt(0))).toEqual(['a', 'b']);
    expect(tour.totalMs).toBe(2000);
    expect(tourOf('t', [], 1000, 8)).toEqual({ title: 't', steps: [], totalMs: 0 });
  });

  it('knows which step is on, and that it is over at the end', () => {
    const tour = tourOf('t', [scene('a', '2026-12-21T08', 5), scene('b', '2026-12-21T09', 5)], 1000, 8);
    expect(tourStepAt(tour, 0)?.scene.id.charAt(0)).toBe('a');
    expect(tourStepAt(tour, 999)?.scene.id.charAt(0)).toBe('a');
    expect(tourStepAt(tour, 1000)?.scene.id.charAt(0)).toBe('b');
    expect(tourStepAt(tour, 1999)?.scene.id.charAt(0)).toBe('b');
    expect(tourStepAt(tour, 2000)).toBeNull();
    expect(tourStepAt(tour, -1)).toBeNull();
  });
});

describe('the recap (S7.24, 10.10)', () => {
  const highlights = Array.from({ length: 8 }, (_unused, index) => scene(String.fromCharCode(97 + index), '2026-12-21T10', index * 5));
  const recap: Recap = { episode: EPISODE, storylines: [], highlights };

  it('plays up to 8 highlight scenes in about 60 seconds', () => {
    expect([RECAP_TOTAL_MS, RECAP_MAX_SCENES, RECAP_SCENE_MS]).toEqual([60_000, 8, 7500]);
    const tour = recapTour(recap);
    expect(tour?.title).toBe('Previously on Modelora: The long night');
    expect(tour?.steps).toHaveLength(8);
    expect(tour?.totalMs).toBe(60_000);
    // A shorter recap is shorter, not slower.
    expect(recapTour({ ...recap, highlights: highlights.slice(0, 3) })?.totalMs).toBe(22_500);
  });

  it('has nothing to show before the first day closes, or without highlights', () => {
    expect(recapTour({ episode: null, storylines: [], highlights })).toBeNull();
    expect(recapTour({ episode: EPISODE, storylines: [], highlights: [] })).toBeNull();
  });

  it('is due on the first visit of a town day, and not again that day', () => {
    const { source, kept } = storage();
    const tour = recapTour(recap);
    expect(recapIsDue(source, '2026-12-22', tour)).toBe(true);
    expect(markRecapSeen(source, '2026-12-22')).toBe(true);
    expect(kept.get(RECAP_SEEN_KEY)).toBe('2026-12-22');
    expect(recapIsDue(source, '2026-12-22', tour)).toBe(false);
    // The next day it is due again.
    expect(recapIsDue(source, '2026-12-23', tour)).toBe(true);
    // With nothing to show it is never due.
    expect(recapIsDue(storage().source, '2026-12-22', null)).toBe(false);
  });

  it('plays, and does not break, when storage is forbidden', () => {
    const forbidden: StorageSource = () => {
      throw new DOMException('denied', 'SecurityError');
    };
    expect(recapIsDue(forbidden, '2026-12-22', recapTour(recap))).toBe(true);
    expect(markRecapSeen(forbidden, '2026-12-22')).toBe(false);
  });
});
