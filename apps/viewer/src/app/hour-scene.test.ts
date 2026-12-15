// What is worked out once for each loaded hour.
import type { PublishedCitizenProfile, PublishedHour, PublishedMap, PublishedState } from '@modelora/contracts/published';
import { describe, expect, it } from 'vitest';

import { UNREST_CROWD } from '../env/ambience.ts';
import { compareText } from '../order.ts';
import { buildTracks } from '../playback/timeline.ts';
import { HOUSE_COLOURS } from '../theme/tokens.ts';
import { hourSceneOf, nameFromId, summaryOfProfile } from './hour-scene.ts';

const MAP: PublishedMap = {
  width: 8,
  height: 8,
  tilesPerMinute: 10,
  rows: ['gggggggg', 'gggggggg', 'pppppppp', 'ggzzzzgg', 'ggzzzzgg', 'gggggggg', 'gggggggg', 'gggggggg'],
  places: [{ id: 'square', type: 'square', x: 2, y: 3, width: 4, height: 2, form: 'ground', spots: [] }, { id: 'tavern', type: 'tavern', x: 0, y: 0, width: 2, height: 2, form: 'building', spots: [] }],
  mainStreet: [[0, 2], [7, 2]],
};

function loaded(mood: PublishedHour['ambient']['mood'] = 'calm', weather: PublishedHour['ambient']['weather'] = 'clear') {
  const state: PublishedState = {
    hourId: '2026-12-22T14',
    day: 12,
    weather,
    mood,
    mayorId: null,
    citizens: [{ id: 'oak.ember.1', name: 'Ember', houseId: 'oak', job: 'builder', status: 'alive', residence: 'town', bornHour: '2026-12-11T00', position: { placeId: 'square', spotId: 'gather-1', x: 3, y: 3 }, dominantEmotion: null, emotionStrength: 0, bodyVariant: 1 }],
    houses: [{ id: 'oak', name: 'House Oak', emblem: 'wave', colour: HOUSE_COLOURS.wave, standing: 50, wealth: 50 }],
    places: [],
    storylines: [],
    headstones: [{ citizenId: 'oak.ash.1', name: 'Ash', houseId: 'oak', bornHour: '2026-12-11T00', diedHour: '2026-12-20T09' }],
    notices: [],
  };
  const hour: PublishedHour = { hourId: '2026-12-22T14', rev: 1, day: 12, actions: [], scenes: [], ticker: [], ambient: { weather, mood, phase: 'day', season: 'winter', festival: false, crowds: [{ placeId: 'square', count: 6 }] }, hints: [] };
  return { hourId: '2026-12-22T14' as const, state, hour, tracks: buildTracks(state, hour) };
}

const PROFILE: PublishedCitizenProfile = {
  id: 'elm.rook.1', name: 'Rook', houseId: 'elm', houseName: 'House Elm', job: 'scribe', status: 'alive', residence: 'town', bornHour: '2026-12-22T14', diedHour: null, ageDays: 0, faculties: [],
  standing: { skill: 10, wealth: 10, fame: 10 }, dominantEmotion: 'joy', emotionStrength: 44, ambition: null, family: { parentId: null, heirIds: [], siblingIds: [] }, relationships: [], biography: 'New.', events: [],
};

describe('the scene of an hour', () => {
  it('works out the ambience, the scenery and the townsfolk of the hour', () => {
    const scene = hourSceneOf(MAP, loaded(), false);
    expect(scene.ambience).toMatchObject({ snowCover: false, particles: [], banners: null });
    expect(scene.scenery.some((item) => item.id === 'place:tavern')).toBe(true);
    expect(scene.townsfolk).toHaveLength(6);
    expect(scene.places.map((place) => place.id).toSorted(compareText)).toEqual(['square', 'tavern']);
    expect(scene.square).toEqual({ x: 3.5, y: 3.5 });
    expect(scene.ground().filter((tile) => tile.x >= 0 && tile.y >= 0 && tile.x < 8 && tile.y < 8)).toHaveLength(64);
    expect(scene.backdrop).toMatch(/^#[0-9A-F]{6}$/i);
  });

  it('names the ground by what it is made from, so a change of season or snow lays it anew', () => {
    const clear = hourSceneOf(MAP, loaded(), false);
    const snow = hourSceneOf(MAP, loaded('calm', 'snow'), false);
    expect(clear.groundKey).not.toBe(snow.groundKey);
    expect(hourSceneOf(MAP, loaded('tense'), false).groundKey).toBe(clear.groundKey);
    expect(snow.ambience).toMatchObject({ snowCover: true, particles: ['fx.snow'] });
    // Under reduced motion nothing falls, and the snow still lies.
    expect(hourSceneOf(MAP, loaded('calm', 'snow'), true).ambience).toMatchObject({ snowCover: true, particles: [] });
  });

  it('gathers a crowd in the square in unrest', () => {
    expect(hourSceneOf(MAP, loaded('unrest'), false).townsfolk).toHaveLength(6 + UNREST_CROWD);
  });

  it('knows the names of citizens, the dead and houses, and makes a name of an id it does not know', () => {
    const scene = hourSceneOf(MAP, loaded(), false);
    expect([scene.nameOf('oak.ember.1'), scene.nameOf('oak.ash.1'), scene.nameOf('oak'), scene.nameOf('elm.rook.1')]).toEqual(['Ember', 'Ash', 'House Oak', 'Rook']);
    expect(nameFromId('acme/great-model:2')).toBe('Great model');
    expect(nameFromId('elm')).toBe('Elm');
    expect(nameFromId('42')).toBe('42');
  });

  it('finds the middle of a place', () => {
    const scene = hourSceneOf(MAP, loaded(), false);
    expect(scene.placeCentre('tavern')).toEqual({ x: 0.5, y: 0.5 });
    expect(scene.placeCentre('nowhere')).toBeNull();
    expect(hourSceneOf({ ...MAP, places: [] }, loaded(), false).square).toBeNull();
  });

  it('adds a newcomer who walked in before any state lists them, once', () => {
    const newcomer = summaryOfProfile(PROFILE);
    expect(newcomer).toMatchObject({ id: 'elm.rook.1', name: 'Rook', houseId: 'elm', job: 'scribe', status: 'alive', residence: 'town', position: null, dominantEmotion: 'joy', emotionStrength: 44 });
    expect([0, 1, 2, 3]).toContain(newcomer.bodyVariant);
    expect(summaryOfProfile(PROFILE).bodyVariant).toBe(newcomer.bodyVariant);
    const scene = hourSceneOf(MAP, loaded(), false, [newcomer, { ...newcomer, id: 'oak.ember.1', name: 'Impostor' }]);
    expect(scene.citizens.map((citizen) => citizen.name)).toEqual(['Ember', 'Rook']);
    expect(scene.nameOf('elm.rook.1')).toBe('Rook');
    expect(scene.nameOf('oak.ember.1')).toBe('Ember');
  });
});
