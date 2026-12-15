// S7.12: playback turns actions into walks and animations.
import type { PublishedAction, Tile } from '@modelora/contracts/published';
import { describe, expect, it } from 'vitest';

import { compareText } from '../order.ts';
import { MAX_TILES_PER_MINUTE, buildTrack, buildTracks, directionOf, endPositions, poseAt, positionAt, spotFinder } from './timeline.ts';

function action(over: Partial<PublishedAction>): PublishedAction {
  return { id: 'a'.repeat(16), citizenId: 'oak.ember.1', verb: 'work', placeId: 'workshop', spotId: 'work-1', startMinute: 0, walkMinutes: 0, durationMinutes: 20, path: [], partnerId: null, teleport: false, caption: 'Ember works.', ...over };
}

const path = (...tiles: Tile[]): Tile[] => tiles;

describe('a track (S7.12, 10.6)', () => {
  it('walks the published path in the stated time, then performs the verb for the stated duration', () => {
    // Ten tiles east, then five south: 15 tiles in 1.5 minutes.
    const walk = action({ startMinute: 10, walkMinutes: 1.5, durationMinutes: 20, path: path([4, 4], [14, 4], [14, 9]) });
    const track = buildTrack('oak.ember.1', { x: 4, y: 4 }, [walk]);

    expect(poseAt(track, 0)).toMatchObject({ x: 4, y: 4, verb: 'walk', moving: false, action: null });
    expect(poseAt(track, 9.99)).toMatchObject({ x: 4, y: 4, moving: false });
    // Half a minute in: five tiles along the first stretch, facing the way they go.
    expect(poseAt(track, 10.5)).toMatchObject({ x: 9, y: 4, verb: 'walk', moving: true, direction: 'se', action: walk });
    expect(poseAt(track, 11)).toMatchObject({ x: 14, y: 4 });
    expect(poseAt(track, 11.25)).toMatchObject({ x: 14, y: 6.5, direction: 'sw', moving: true });
    // Arrived: the verb's animation at the spot, facing the way they came.
    expect(poseAt(track, 11.5)).toMatchObject({ x: 14, y: 9, verb: 'work', moving: false, direction: 'sw', action: walk });
    expect(poseAt(track, 31.49)).toMatchObject({ x: 14, y: 9, verb: 'work' });
    // Done: idle where they stand.
    expect(poseAt(track, 31.5)).toMatchObject({ x: 14, y: 9, verb: 'walk', moving: false, action: null });
    expect(poseAt(track, 60)).toMatchObject({ x: 14, y: 9 });
    expect(track.activities).toEqual([{ startMinute: 10, arriveMinute: 11.5, endMinute: 31.5, action: walk }]);
  });

  it('steps through the four frames of a cycle, and half as fast for the ill', () => {
    const walk = action({ startMinute: 0, walkMinutes: 6, path: path([0, 0], [60, 0]) });
    const track = buildTrack('c', { x: 0, y: 0 }, [walk]);
    // Six steps a second: a new frame every sixth of a second.
    const frames = [0, 1, 2, 3, 4].map((step) => poseAt(track, (step + 0.5) / 6 / 60)?.frame);
    expect(frames).toEqual([0, 1, 2, 3, 0]);
    const slow = [0, 1, 2, 3, 4].map((step) => poseAt(track, (step + 0.5) / 6 / 60, true)?.frame);
    expect(slow).toEqual([0, 0, 1, 1, 2]);
    // Standing idle, the body is still.
    expect(poseAt(buildTrack('c', { x: 0, y: 0 }, []), 30.3)?.frame).toBe(0);
  });

  it('carries on from wherever the citizen stands when the path begins elsewhere', () => {
    // Not flagged as a teleport, yet the path starts four tiles away: they walk there first.
    const track = buildTrack('c', { x: 0, y: 0 }, [action({ startMinute: 0, walkMinutes: 1, path: path([4, 0], [8, 0]) })]);
    expect(poseAt(track, 0.5)).toMatchObject({ x: 4, y: 0, moving: true });
    expect(poseAt(track, 1)).toMatchObject({ x: 8, y: 0, moving: false });
  });

  it('never walks faster than the limit, and arrives late instead', () => {
    // 270 tiles in a stated tenth of a minute: at the limit it takes ten minutes.
    const rushed = action({ startMinute: 0, walkMinutes: 0.1, durationMinutes: 10, path: path([0, 0], [270, 0]) });
    const track = buildTrack('c', { x: 0, y: 0 }, [rushed]);
    expect(track.activities[0]).toMatchObject({ arriveMinute: 270 / MAX_TILES_PER_MINUTE, endMinute: 270 / MAX_TILES_PER_MINUTE + 10 });
    expect(poseAt(track, 5)).toMatchObject({ x: 135, y: 0, moving: true });
  });

  it('puts a citizen at the start of the path at once when the action is flagged teleport', () => {
    const jump = action({ startMinute: 20, walkMinutes: 0.5, teleport: true, path: path([40, 40], [45, 40]) });
    const track = buildTrack('c', { x: 2, y: 2 }, [jump]);
    expect(poseAt(track, 19.999)).toMatchObject({ x: 2, y: 2 });
    expect(poseAt(track, 20)).toMatchObject({ x: 40, y: 40 });
    expect(poseAt(track, 20.25)).toMatchObject({ x: 42.5, y: 40, moving: true });
  });

  it('brings in someone who was not to be seen, at the start of their path', () => {
    const arrival = action({ verb: 'arrive', startMinute: 30, walkMinutes: 1, path: path([3, 60], [3, 50]) });
    const track = buildTrack('new.comer.1', null, [arrival]);
    expect(poseAt(track, 29.9)).toBeNull();
    expect(poseAt(track, 30)).toMatchObject({ x: 3, y: 60, moving: true, direction: 'ne' });
    expect(poseAt(track, 31)).toMatchObject({ x: 3, y: 50, verb: 'arrive' });
    // Somebody with no place and nothing to do is never seen.
    expect(poseAt(buildTrack('nobody', null, []), 30)).toBeNull();
  });

  it('uses the spot of an action that comes without a path', () => {
    const places = [{ id: 'workshop', spots: [{ id: 'work-1', x: 6, y: 2 }] }];
    const spotOf = spotFinder(places);
    const there = buildTrack('c', { x: 6, y: 2 }, [action({ startMinute: 5 })], spotOf);
    expect(poseAt(there, 5)).toMatchObject({ x: 6, y: 2, verb: 'work', moving: false });
    // From elsewhere, they walk to the spot.
    const elsewhere = buildTrack('c', { x: 0, y: 2 }, [action({ startMinute: 5, walkMinutes: 1 })], spotOf);
    expect(poseAt(elsewhere, 5.5)).toMatchObject({ x: 3, y: 2, moving: true });
    // Someone out of sight appears at the spot.
    expect(poseAt(buildTrack('c', null, [action({ startMinute: 5 })], spotOf), 5)).toMatchObject({ x: 6, y: 2 });
    // An unknown spot moves nobody.
    expect(poseAt(buildTrack('c', { x: 1, y: 1 }, [action({ spotId: 'nowhere' })], spotOf), 5)).toMatchObject({ x: 1, y: 1, verb: 'work' });
    expect(spotOf(action({ placeId: 'elsewhere' }))).toBeNull();
  });

  it('plays actions in order of their start, and cuts a walk short when the next begins', () => {
    const first = action({ id: 'b'.repeat(16), startMinute: 0, walkMinutes: 2, durationMinutes: 10, path: path([0, 0], [20, 0]) });
    const second = action({ id: 'c'.repeat(16), verb: 'talk', startMinute: 1, walkMinutes: 1, durationMinutes: 10, path: path([10, 0], [10, 10]) });
    // Given out of order.
    const track = buildTrack('c', { x: 0, y: 0 }, [second, first]);
    expect(track.activities.map((activity) => activity.action.verb)).toEqual(['work', 'talk']);
    // At minute 1 they are half-way along the first walk, and turn off down the second path.
    expect(poseAt(track, 1)).toMatchObject({ x: 10, y: 0 });
    expect(poseAt(track, 1.5)).toMatchObject({ x: 10, y: 5, direction: 'sw', moving: true, action: second });
    expect(poseAt(track, 2)).toMatchObject({ x: 10, y: 10, verb: 'talk' });
  });

  it('faces the way of the longer stride', () => {
    expect(directionOf(1, 0)).toBe('se');
    expect(directionOf(-1, 0)).toBe('nw');
    expect(directionOf(0, 1)).toBe('sw');
    expect(directionOf(0, -1)).toBe('ne');
    expect(directionOf(2, 1)).toBe('se');
    expect(directionOf(1, -2)).toBe('ne');
    expect(directionOf(1, 1)).toBe('se');
    expect(directionOf(0, 0)).toBe('se');
    expect(directionOf(0, 0, 'nw')).toBe('nw');
  });

  it('finds the place on a way through the hour', () => {
    const steps = [{ minute: 10, x: 0, y: 0 }, { minute: 20, x: 10, y: 0 }, { minute: 20, x: 50, y: 50 }, { minute: 30, x: 50, y: 60 }];
    expect(positionAt(steps, 9)).toBeNull();
    expect(positionAt(steps, 10)).toEqual({ x: 0, y: 0 });
    expect(positionAt(steps, 15)).toEqual({ x: 5, y: 0 });
    // Two steps at the same minute are a jump: from then on, the second.
    expect(positionAt(steps, 20)).toEqual({ x: 50, y: 50 });
    expect(positionAt(steps, 25)).toEqual({ x: 50, y: 55 });
    expect(positionAt(steps, 99)).toEqual({ x: 50, y: 60 });
    expect(positionAt([], 5)).toBeNull();
  });
});

describe('a walk round what stands in its way (D-076)', () => {
  // A step aside at the middle of the walk, as the scene's obstacles would ask for.
  const aside = (way: readonly { x: number; y: number }[]): { x: number; y: number }[] => [way[0] ?? { x: 0, y: 0 }, { x: 7, y: 5 }, way.at(-1) ?? { x: 0, y: 0 }];

  it('walks the way it is given round them, setting off and arriving when the script says', () => {
    const walk = action({ startMinute: 10, walkMinutes: 1, durationMinutes: 20, path: path([4, 4], [10, 4]) });
    const track = buildTrack('oak.ember.1', { x: 4, y: 4 }, [walk], () => null, aside);
    // Standing until minute 10, then the walk round.
    expect(track.steps.map(({ minute, x, y }) => [minute, x, y])).toEqual([[0, 4, 4], [10, 4, 4], [expect.closeTo(10.5, 9), 7, 5], [expect.closeTo(11, 9), 10, 4]]);
    expect(poseAt(track, 30)).toMatchObject({ x: 10, y: 4, verb: 'work', moving: false });
  });

  it('passes the same way round to every walk of an hour', () => {
    const state = { citizens: [{ id: 'oak.ember.1', status: 'alive', position: { placeId: 'workshop', spotId: 'work-1', x: 4, y: 4 } }] } as unknown as Parameters<typeof buildTracks>[0];
    const tracks = buildTracks(state, { actions: [action({ walkMinutes: 1, path: path([4, 4], [10, 4]) })] }, () => null, new Map(), aside);
    expect(tracks.get('oak.ember.1')?.steps.map(({ x, y }) => [x, y])).toEqual([[4, 4], [7, 5], [10, 4]]);
  });
});

describe('the tracks of an hour (S7.12, 10.6)', () => {
  const citizen = (id: string, over: object = {}) => ({ id, name: id, houseId: 'oak', job: null, status: 'alive' as const, residence: 'town' as const, bornHour: '2026-12-01T00', position: { placeId: 'square', spotId: 'gather-1', x: 5, y: 5 }, dominantEmotion: null, emotionStrength: 0, bodyVariant: 0, ...over });

  it('starts everyone where the state puts them, and leaves out the dead and the absent', () => {
    const state = { citizens: [citizen('a'), citizen('dead', { status: 'dead' as const, position: null }), citizen('away', { residence: 'outskirts' as const, position: null })] };
    const tracks = buildTracks(state, { actions: [action({ citizenId: 'a', startMinute: 0, walkMinutes: 1, path: path([5, 5], [15, 5]) })] });
    expect([...tracks.keys()].sort(compareText)).toEqual(['a', 'away']);
    expect(poseAt(tracks.get('a') ?? buildTrack('x', null, []), 0.5)).toMatchObject({ x: 10, y: 5 });
    expect(poseAt(tracks.get('away') ?? buildTrack('x', null, []), 30)).toBeNull();
  });

  it('carries positions over from the hour before, so nobody jumps at the turn of the hour', () => {
    const state = { citizens: [citizen('a')] };
    const carried = new Map([['a', { x: 7.5, y: 5 }]]);
    const tracks = buildTracks(state, { actions: [] }, undefined, carried);
    expect(poseAt(tracks.get('a') ?? buildTrack('x', null, []), 0)).toMatchObject({ x: 7.5, y: 5 });
    expect(endPositions(tracks)).toEqual(new Map([['a', { x: 7.5, y: 5 }]]));
  });

  it('gives a track to a newcomer who acts before any state knows them', () => {
    const tracks = buildTracks({ citizens: [citizen('a')] }, { actions: [action({ citizenId: 'new', verb: 'arrive', startMinute: 12, walkMinutes: 1, path: path([3, 60], [3, 50]) })] });
    expect(poseAt(tracks.get('new') ?? buildTrack('x', null, []), 12.5)).toMatchObject({ x: 3, y: 55 });
    expect(endPositions(tracks).get('new')).toEqual({ x: 3, y: 50 });
  });
});
