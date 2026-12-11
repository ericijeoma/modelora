// 10.3: which effects the minutes just played call for.
import type { PublishedAction, Verb } from '@modelora/contracts/published';
import { describe, expect, it } from 'vitest';

import { buildTrack, type Track } from '../playback/timeline.ts';
import { MAX_CUES, cuesBetween, moodCue } from './cues.ts';

function track(citizenId: string, verb: Verb, startMinute: number, walkMinutes = 0): Track {
  const action: PublishedAction = { id: 'a'.repeat(16), citizenId, verb, placeId: 'square', spotId: 'gather-1', startMinute, walkMinutes, durationMinutes: 10, path: walkMinutes === 0 ? [] : [[0, 0], [10, 0]], partnerId: null, teleport: false, caption: 'It happens.' };
  return buildTrack(citizenId, { x: 0, y: 0 }, [action]);
}

const tracks = (...list: Track[]): Map<string, Track> => new Map(list.map((found) => [found.citizenId, found]));
const everyone = { inView: () => true, jobOf: () => 'builder' as const };

describe('sound cues (10.3)', () => {
  it('sounds the work of a job as it begins at its spot, in view', () => {
    const working = tracks(track('a', 'work', 10, 1));
    // They arrive at minute 11: that is when the work is heard.
    expect(cuesBetween({ tracks: working, fromMinute: 9.9, toMinute: 10.1, ...everyone })).toEqual([]);
    expect(cuesBetween({ tracks: working, fromMinute: 10.9, toMinute: 11, ...everyone })).toEqual(['sfx.work.builder']);
    expect(cuesBetween({ tracks: working, fromMinute: 11, toMinute: 11.1, ...everyone })).toEqual([]);
    expect(cuesBetween({ tracks: working, fromMinute: 10.9, toMinute: 11, inView: () => false, jobOf: () => 'builder' })).toEqual([]);
    expect(cuesBetween({ tracks: working, fromMinute: 10.9, toMinute: 11, inView: () => true, jobOf: () => null })).toEqual([]);
    expect(cuesBetween({ tracks: working, fromMinute: 10.9, toMinute: 11, inView: () => true, jobOf: () => 'bard' })).toEqual(['sfx.work.bard']);
  });

  it.each<[Verb, string]>([['celebrate', 'sfx.cheer'], ['argue', 'sfx.argue']])('sounds %s in view as %s', (verb, cue) => {
    const happening = tracks(track('a', verb, 5));
    expect(cuesBetween({ tracks: happening, fromMinute: 4.99, toMinute: 5, ...everyone })).toEqual([cue]);
    expect(cuesBetween({ tracks: happening, fromMinute: 4.99, toMinute: 5, inView: () => false, jobOf: () => null })).toEqual([]);
  });

  it('sounds an arrival as the newcomer comes in, and the funeral bell, wherever the camera looks', () => {
    const away = { inView: () => false, jobOf: () => null };
    expect(cuesBetween({ tracks: tracks(track('a', 'arrive', 20, 2)), fromMinute: 19.9, toMinute: 20, ...away })).toEqual(['sfx.arrive']);
    expect(cuesBetween({ tracks: tracks(track('a', 'arrive', 20, 2)), fromMinute: 21.9, toMinute: 22, ...away })).toEqual([]);
    expect(cuesBetween({ tracks: tracks(track('a', 'mourn', 30)), fromMinute: 29.9, toMinute: 30, ...away })).toEqual(['sfx.bell.funeral']);
  });

  it('is silent for verbs that have no sound', () => {
    for (const verb of ['walk', 'talk', 'rest', 'study', 'visit', 'trade', 'build', 'perform', 'protest', 'compete', 'depart'] as const) {
      expect(cuesBetween({ tracks: tracks(track('a', verb, 5)), fromMinute: 4.9, toMinute: 5, ...everyone })).toEqual([]);
    }
  });

  it('sounds nothing when the time stands still, runs backwards, or jumps', () => {
    const working = tracks(track('a', 'work', 10));
    expect(cuesBetween({ tracks: working, fromMinute: 10, toMinute: 10, ...everyone })).toEqual([]);
    expect(cuesBetween({ tracks: working, fromMinute: 12, toMinute: 9, ...everyone })).toEqual([]);
    expect(cuesBetween({ tracks: working, fromMinute: 5, toMinute: 30, ...everyone })).toEqual([]);
    // A step of two minutes is still playback, at 60 times the speed on a slow machine.
    expect(cuesBetween({ tracks: working, fromMinute: 8.5, toMinute: 10.5, ...everyone })).toEqual(['sfx.work.builder']);
  });

  it('sounds the same thing once, and no more than three things in a frame', () => {
    const crowd = tracks(track('a', 'celebrate', 5), track('b', 'celebrate', 5), track('c', 'argue', 5), track('d', 'mourn', 5), track('e', 'work', 5));
    const cues = cuesBetween({ tracks: crowd, fromMinute: 4.9, toMinute: 5, ...everyone });
    expect(cues).toEqual(['sfx.cheer', 'sfx.argue', 'sfx.bell.funeral']);
    expect(cues).toHaveLength(MAX_CUES);
  });

  it('plays the jingle of a mood only when the mood changes', () => {
    expect(moodCue(null, 'festive')).toBeNull();
    expect(moodCue('calm', 'calm')).toBeNull();
    expect(moodCue('calm', 'festive')).toBe('jingle.festive');
    expect(moodCue('festive', 'mourning')).toBe('jingle.mourning');
  });
});
