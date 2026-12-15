// S7.10, S7.11: what is drawn, and in which order.
import type { PublishedAction, PublishedCitizenSummary, PublishedHouse, PublishedMap, PublishedState } from '@modelora/contracts/published';
import { describe, expect, it } from 'vitest';

import { ambienceOf } from '../env/ambience.ts';
import { buildTrack, type Track } from '../playback/timeline.ts';
import { COLOURS, HOUSE_COLOURS } from '../theme/tokens.ts';
import { BODY_VARIANTS } from '../art/keys.ts';
import { compareText } from '../order.ts';
import { COUNTRYSIDE, LANTERN_SPACING, MOOD_ICON_THRESHOLD, PERSONAL_SPACE, backdropOf, citizenItem, frameOf, groundOf, type FrameInput, lookOfCitizen, moodIconOf, placesOf, roomsOf, sceneryOf, spreadOut, withOpenRooms } from './scene.ts';

const MAP: PublishedMap = {
  width: 12,
  height: 12,
  tilesPerMinute: 10,
  rows: ['gggggggggggg', 'gggggggggggg', 'gggggggggggg', 'gggggggggggg', 'pppppppppppp', 'gggzzzzggggg', 'gggzzzzggooo', 'gggzzzzggooo', 'gggggggggwww', 'ggffgggggggg', 'ggffgggggggg', 'gggggggggggg'],
  places: [
    { id: 'square', type: 'square', x: 3, y: 5, width: 4, height: 3, form: 'ground', spots: [{ id: 'notice-1', kind: 'notice', x: 3, y: 5 }, { id: 'stage-1', kind: 'stage', x: 6, y: 5 }, { id: 'seat-1', kind: 'seat', x: 4, y: 7 }, { id: 'gather-1', kind: 'gather', x: 5, y: 6 }] },
    { id: 'tavern', type: 'tavern', x: 0, y: 0, width: 3, height: 2, form: 'building', spots: [{ id: 'entrance', kind: 'entrance', x: 1, y: 2 }] },
    { id: 'market', type: 'market', x: 8, y: 0, width: 3, height: 3, form: 'ground', spots: [{ id: 'work-1', kind: 'work', x: 8, y: 1 }] },
    { id: 'graveyard', type: 'graveyard', x: 0, y: 9, width: 2, height: 2, form: 'ground', spots: [{ id: 'grave-1', kind: 'grave', x: 0, y: 9 }, { id: 'grave-2', kind: 'grave', x: 1, y: 9 }] },
    { id: 'gate', type: 'gate', x: 5, y: 11, width: 1, height: 1, form: 'ground', spots: [] },
  ],
  mainStreet: [[0, 4], [11, 4]],
};

const HOUSE: PublishedHouse = { id: 'oak', name: 'House Oak', emblem: 'wave', colour: HOUSE_COLOURS.wave, standing: 50, wealth: 40 };

function state(over: Partial<PublishedState> = {}): PublishedState {
  return {
    hourId: '2026-12-22T14',
    day: 12,
    weather: 'clear',
    mood: 'calm',
    mayorId: null,
    citizens: [],
    houses: [HOUSE],
    places: [
      { id: 'tavern', type: 'tavern', state: 'open', houseId: null, geometry: null },
      { id: 'market', type: 'market', state: 'open', houseId: null, geometry: null },
      { id: 'home-oak', type: 'home', state: 'construction2', houseId: 'oak', geometry: { id: 'home-oak', type: 'home', x: 9, y: 6, width: 3, height: 2, form: 'building', spots: [] } },
    ],
    storylines: [],
    headstones: [{ citizenId: 'oak.ash.1', name: 'Ash', houseId: 'oak', bornHour: '2026-12-11T00', diedHour: '2026-12-20T09' }],
    notices: [],
    ...over,
  };
}

function citizen(over: Partial<PublishedCitizenSummary> = {}): PublishedCitizenSummary {
  return { id: 'oak.ember.1', name: 'Ember', houseId: 'oak', job: 'builder', status: 'alive', residence: 'town', bornHour: '2026-12-11T00', position: { placeId: 'square', spotId: 'gather-1', x: 5, y: 6 }, dominantEmotion: 'joy', emotionStrength: 60, bodyVariant: 2, ...over };
}

const calm = ambienceOf({ weather: 'clear', mood: 'calm', season: 'summer', festival: false, reducedMotion: false });
const scenery = (mood: 'calm' | 'festive' | 'unrest' | 'mourning' = 'calm', over: Partial<PublishedState> = {}) =>
  sceneryOf({ map: MAP, state: state(over), mood, ambience: ambienceOf({ weather: 'clear', mood, season: 'summer', festival: false, reducedMotion: false }) });
const idle = (id: string, at: { x: number; y: number }): [string, Track] => [id, buildTrack(id, at, [])];

/** The picture drawn at a minute of citizen `x`, walking from (0, 4) by `walk`. */
function walkerArtAt(base: Omit<FrameInput, 'citizens' | 'tracks' | 'minute'>, walk: PublishedAction, status: 'alive' | 'ill', minute: number): string {
  const tracks = new Map([['x', buildTrack('x', { x: 0, y: 4 }, [walk])]]);
  const frame = frameOf({ ...base, citizens: [citizen({ id: 'x', status })], tracks, minute });
  return frame.items.find((item) => item.kind === 'citizen')?.art ?? '';
}

describe('the ground (S7.10)', () => {
  it('lays one tile for each letter of the map, and the countryside round it, back to front', () => {
    const tiles = groundOf(MAP, calm);
    const side = 12 + 2 * COUNTRYSIDE;
    expect(tiles).toHaveLength(side * side);
    expect(tiles.filter((tile) => tile.x >= 0 && tile.y >= 0 && tile.x < 12 && tile.y < 12)).toHaveLength(144);
    expect(tiles[0]).toMatchObject({ x: -COUNTRYSIDE, y: -COUNTRYSIDE });
    expect(tiles.at(-1)).toMatchObject({ x: 11 + COUNTRYSIDE, y: 11 + COUNTRYSIDE });
    const artAt = (x: number, y: number): string => tiles.find((tile) => tile.x === x && tile.y === y)?.art.split('.').slice(0, 2).join('.') ?? '';
    expect([artAt(0, 0), artAt(0, 4), artAt(3, 5), artAt(9, 8), artAt(2, 9), artAt(9, 6)]).toEqual(['tile.grass', 'tile.path', 'tile.plaza', 'tile.water', 'tile.field', 'tile.plot']);
  });

  it('runs a river on out of the map, and lays grass of the season everywhere else beyond it (D-078)', () => {
    const tiles = groundOf(MAP, calm);
    const kindAt = (x: number, y: number): string => tiles.find((tile) => tile.x === x && tile.y === y)?.art.split('.').slice(0, 2).join('.') ?? '';
    // The water at the east edge of row 8 goes on east; the path of row 4 does not: nobody leaves by it.
    expect([kindAt(12, 8), kindAt(12 + COUNTRYSIDE - 1, 8), kindAt(12, 4), kindAt(-1, 4), kindAt(-3, -3)]).toEqual(['tile.water', 'tile.water', 'tile.grass', 'tile.grass', 'tile.grass']);
    for (const tile of tiles.filter((found) => found.art.startsWith('tile.grass'))) expect(tile.options).toEqual({ tint: COLOURS.meadow });
  });

  it("colours the land beyond the countryside as the season's grass, further off, and never the night", () => {
    const snow = ambienceOf({ weather: 'snow', mood: 'calm', season: 'winter', festival: false, reducedMotion: false });
    expect(backdropOf(calm)).toMatch(/^#[0-9A-F]{6}$/i);
    expect(backdropOf(calm)).not.toBe(COLOURS.meadow);
    expect(backdropOf(calm)).not.toBe(COLOURS.night);
    expect(backdropOf(snow)).not.toBe(backdropOf(calm));
  });

  it('tints grass by the season, and whitens it under snow', () => {
    const summer = groundOf(MAP, calm).find((tile) => tile.art.startsWith('tile.grass'));
    expect(summer?.options).toEqual({ tint: COLOURS.meadow });
    const snow = groundOf(MAP, ambienceOf({ weather: 'snow', mood: 'calm', season: 'winter', festival: false, reducedMotion: false })).find((tile) => tile.art.startsWith('tile.grass'));
    expect(snow?.options.tint).not.toBe(COLOURS.meadow);
    expect(snow?.options.tint).toMatch(/^#[0-9A-F]{6}$/i);
    // Only grass is tinted.
    expect(groundOf(MAP, calm).find((tile) => tile.art.startsWith('tile.path'))?.options).toEqual({});
    // The same tile is the same variant every time.
    expect(groundOf(MAP, calm)).toEqual(groundOf(MAP, calm));
  });
});

describe('places and scenery (S7.10, 10.9)', () => {
  it('joins the fixed places of the map with the buildings a state adds', () => {
    const places = placesOf(MAP, state());
    expect(places.map((place) => place.id).sort(compareText)).toEqual(['gate', 'graveyard', 'home-oak', 'market', 'square', 'tavern']);
    expect(places.find((place) => place.id === 'home-oak')).toMatchObject({ state: 'construction2', houseId: 'oak', geometry: { x: 9, y: 6 } });
    // A fixed place the state does not mention is open.
    expect(places.find((place) => place.id === 'square')).toMatchObject({ state: 'open', houseId: null });
    // A place with no geometry anywhere cannot be drawn.
    expect(placesOf(MAP, { places: [{ id: 'ghost', type: 'home', state: 'open', houseId: null, geometry: null }] }).some((place) => place.id === 'ghost')).toBe(false);
  });

  it('swaps the picture of a building by its state, and roofs an owned one in the house colour', () => {
    const items = scenery();
    expect(items.find((item) => item.id === 'place:tavern')).toMatchObject({ kind: 'building', art: 'building.tavern.open', footprint: { x: 0, y: 0, width: 3, height: 2 }, glows: true, options: { footprint: { width: 3, height: 2 } } });
    expect(items.find((item) => item.id === 'place:home-oak')).toMatchObject({ art: 'building.home.construction2', glows: false, options: { colour: HOUSE_COLOURS.wave } });
    expect(scenery('calm', { places: [{ id: 'tavern', type: 'tavern', state: 'closed', houseId: null, geometry: null }] }).find((item) => item.id === 'place:tavern')).toMatchObject({ art: 'building.tavern.closed', glows: false });
  });

  it('puts the props of the square where its spots are, with the notice board and the well', () => {
    const items = scenery();
    expect(items.find((item) => item.kind === 'noticeboard')).toMatchObject({ art: 'prop.noticeboard', at: { x: 3, y: 5 }, placeId: 'square' });
    expect(items.find((item) => item.art === 'prop.stage')?.at).toEqual({ x: 6, y: 5 });
    expect(items.find((item) => item.art === 'prop.bench')?.at).toEqual({ x: 4, y: 7 });
    expect(items.find((item) => item.art === 'prop.well')?.at).toEqual({ x: 5, y: 6.5 });
    expect(items.find((item) => item.id === 'place:gate')).toMatchObject({ kind: 'landmark', art: 'building.gate.open' });
  });

  it('carves a name and dates on a headstone for each of the dead', () => {
    const stones = scenery().filter((item) => item.kind === 'headstone');
    expect(stones).toEqual([expect.objectContaining({ id: 'headstone:oak.ash.1', art: 'prop.headstone', at: { x: 0, y: 9 }, citizenId: 'oak.ash.1', label: 'Ash · 2026-12-11 to 2026-12-20' })]);
    expect(scenery('calm', { headstones: [] }).some((item) => item.kind === 'headstone')).toBe(false);
  });

  it('opens the market stalls, and shutters them in unrest', () => {
    expect(scenery().some((item) => item.art === 'prop.stall')).toBe(true);
    expect(scenery().find((item) => item.id === 'place:market')?.art).toBe('building.market.open');
    expect(scenery('unrest').some((item) => item.art === 'prop.stall')).toBe(false);
    expect(scenery('unrest').find((item) => item.id === 'place:market')?.art).toBe('building.market.shuttered');
  });

  it('hangs banners in the square when festive, and black ones in mourning', () => {
    expect(scenery().some((item) => item.art.startsWith('prop.banner'))).toBe(false);
    expect(scenery('festive').filter((item) => item.art === 'prop.banner').map((item) => item.at)).toEqual([{ x: 3, y: 5 }, { x: 6, y: 5 }, { x: 3, y: 7 }, { x: 6, y: 7 }]);
    expect(scenery('mourning').filter((item) => item.art === 'prop.banner.black')).toHaveLength(4);
  });

  it('stands lanterns along the main street, lit at night, and trees on open grass', () => {
    const items = scenery();
    const lanterns = items.filter((item) => item.art === 'prop.lantern');
    expect(lanterns).toHaveLength(Math.floor(11 / LANTERN_SPACING));
    expect(lanterns[0]).toMatchObject({ at: { x: 6, y: 5.5 }, glows: true });
    const trees = items.filter((item) => item.art === 'prop.tree');
    const ground = groundOf(MAP, calm);
    for (const tree of trees) {
      const onTheMap = tree.at.x >= 0 && tree.at.y >= 0 && tree.at.x < 12 && tree.at.y < 12;
      if (onTheMap) expect(MAP.rows[tree.at.y]?.charAt(tree.at.x)).toBe('g');
      // The woods round the village stand on grass, a tile clear of the map at least.
      else expect(ground.find((tile) => tile.x === tree.at.x && tile.y === tree.at.y)?.art.startsWith('tile.grass')).toBe(true);
      if (!onTheMap) expect(Math.max(-tree.at.x, -tree.at.y, tree.at.x - 11, tree.at.y - 11)).toBeGreaterThanOrEqual(2);
      expect(tree.options).toEqual({ tint: calm.tree });
    }
    // More trees the further out: the village stands in a clearing.
    const ring = (out: number): number => trees.filter((tree) => Math.max(-tree.at.x, -tree.at.y, tree.at.x - 11, tree.at.y - 11) === out).length;
    expect(ring(COUNTRYSIDE)).toBeGreaterThan(ring(2));
    expect(new Set(items.map((item) => item.id)).size).toBe(items.length);
  });
});

describe('citizens (S7.11, 10.8)', () => {
  it('shows a mood icon only for an emotion of 30 or more', () => {
    expect(MOOD_ICON_THRESHOLD).toBe(30);
    expect(moodIconOf({ dominantEmotion: 'joy', emotionStrength: 30 })).toBe('icon.joy');
    expect(moodIconOf({ dominantEmotion: 'joy', emotionStrength: 29.9 })).toBeNull();
    expect(moodIconOf({ dominantEmotion: 'grief', emotionStrength: 100 })).toBe('icon.grief');
    expect(moodIconOf({ dominantEmotion: null, emotionStrength: 80 })).toBeNull();
  });

  it('draws a citizen with the house colour, the emblem, the animation of the verb and the mood icon', () => {
    const pose = { x: 5.5, y: 6, verb: 'work' as const, direction: 'nw' as const, frame: 3, moving: false, action: null };
    expect(citizenItem(citizen(), HOUSE, pose)).toEqual({
      id: 'citizen:oak.ember.1',
      kind: 'citizen',
      art: `char.${String(lookOfCitizen(citizen()))}.work.nw.3`,
      options: { job: 'builder', colour: HOUSE_COLOURS.wave },
      at: { x: 5.5, y: 6 },
      citizenId: 'oak.ember.1',
      label: 'Ember',
      icon: 'icon.joy',
      emblem: 'emblem.wave',
    });
    // Below 30 the icon is hidden; without a house there is no colour and no emblem.
    const plain = citizenItem(citizen({ emotionStrength: 10 }), undefined, pose);
    expect(plain.icon).toBeUndefined();
    expect(plain.emblem).toBeUndefined();
    expect(plain.options).toEqual({ job: 'builder' });
  });
});

describe('a frame (S7.10, S7.11, 10.8)', () => {
  const base = { scenery: scenery(), houses: [HOUSE], townsfolk: [], minute: 10 };

  it('never draws the dead, nor anyone who is not to be seen', () => {
    const citizens = [citizen(), citizen({ id: 'oak.ash.1', name: 'Ash', status: 'dead', position: null }), citizen({ id: 'oak.far.1', name: 'Far', residence: 'outskirts', position: null })];
    const tracks = new Map([idle('oak.ember.1', { x: 5, y: 6 }), idle('oak.ash.1', { x: 5, y: 7 }), ['oak.far.1', buildTrack('oak.far.1', null, [])]]);
    const frame = frameOf({ ...base, citizens, tracks });
    expect(frame.items.filter((item) => item.kind === 'citizen').map((item) => item.citizenId)).toEqual(['oak.ember.1']);
    expect([...frame.positions.keys()]).toEqual(['oak.ember.1']);
    expect(frame.positions.get('oak.ember.1')).toEqual({ x: 5, y: 6 });
  });

  it('puts whoever stands in front of a building after it, and whoever stands behind before', () => {
    const citizens = [citizen({ id: 'front', name: 'Front' }), citizen({ id: 'behind', name: 'Behind' })];
    // The home stands on tiles (9..11, 6..7).
    const tracks = new Map([idle('front', { x: 10, y: 8 }), idle('behind', { x: 10, y: 5 })]);
    const order = frameOf({ ...base, citizens, tracks }).items.map((item) => item.id);
    expect(order.indexOf('citizen:behind')).toBeLessThan(order.indexOf('place:home-oak'));
    expect(order.indexOf('place:home-oak')).toBeLessThan(order.indexOf('citizen:front'));
  });

  it('draws the townsfolk, small and nameless', () => {
    const townsfolk = [{ id: 'square:0', placeId: 'square', x: 4.5, y: 6.2, variant: 3, phase: 0.4 }];
    const folk = frameOf({ ...base, citizens: [], tracks: new Map(), townsfolk }).items.filter((item) => item.kind === 'folk');
    expect(folk).toEqual([{ id: 'folk:square:0', kind: 'folk', art: 'folk.3', options: {}, at: { x: 4.5, y: 6.2 }, motion: 'breathe' }]);
  });

  it('walks the ill at half the pace of the well', () => {
    const walk = { id: 'a'.repeat(16), citizenId: 'x', verb: 'walk' as const, placeId: 'square', spotId: 'gather-1', startMinute: 0, walkMinutes: 6, durationMinutes: 10, path: [[0, 4], [11, 4]] as [number, number][], partnerId: null, teleport: false, caption: 'Walking.' };
    const frames = (status: 'alive' | 'ill'): string[] => [0, 1, 2, 3].map((step) => walkerArtAt(base, walk, status, (step + 0.5) / 360));
    const look = String(lookOfCitizen(citizen({ id: 'x' })));
    expect(frames('alive')).toEqual([0, 1, 2, 3].map((frame) => `char.${look}.walk.se.${String(frame)}`));
    expect(frames('ill')).toEqual([0, 0, 1, 1].map((frame) => `char.${look}.walk.se.${String(frame)}`));
  });
});

describe('people at their ease (HG-3)', () => {
  it('gives each citizen one of the twelve looks: their body variant, and a little of their id', () => {
    const looks = Array.from({ length: 60 }, (_unused, index) => lookOfCitizen({ id: `house.line.${String(index)}`, bodyVariant: index % 4 }));
    for (const look of looks) expect(look).toBeGreaterThanOrEqual(0);
    for (const look of looks) expect(look).toBeLessThan(BODY_VARIANTS);
    expect(new Set(looks).size).toBe(BODY_VARIANTS);
    expect(lookOfCitizen({ id: 'oak.ember.1', bodyVariant: 2 })).toBe(lookOfCitizen({ id: 'oak.ember.1', bodyVariant: 2 }));
  });

  it('keeps people who stand still apart, and lets walkers pass', () => {
    const people = [
      { id: 'a', at: { x: 3, y: 3 }, still: true },
      { id: 'b', at: { x: 3, y: 3 }, still: true },
      { id: 'c', at: { x: 3.1, y: 3 }, still: true },
      { id: 'walker', at: { x: 3, y: 3 }, still: false },
      { id: 'far', at: { x: 9, y: 9 }, still: true },
    ];
    spreadOut(people);
    const still = people.filter((person) => person.still);
    for (const one of still) {
      for (const other of still) {
        if (one === other) continue;
        // A little give: three passes settle a crowd of three to within a hair of the space.
        expect(Math.hypot(one.at.x - other.at.x, one.at.y - other.at.y), `${one.id}-${other.id}`).toBeGreaterThan(PERSONAL_SPACE * 0.8);
      }
    }
    expect(people.find((person) => person.id === 'walker')?.at).toEqual({ x: 3, y: 3 });
    expect(people.find((person) => person.id === 'far')?.at).toEqual({ x: 9, y: 9 });
    // The same people part the same way every time.
    const again = [{ id: 'a', at: { x: 3, y: 3 }, still: true }, { id: 'b', at: { x: 3, y: 3 }, still: true }];
    const twice = [{ id: 'a', at: { x: 3, y: 3 }, still: true }, { id: 'b', at: { x: 3, y: 3 }, still: true }];
    spreadOut(again);
    spreadOut(twice);
    expect(again).toEqual(twice);
  });
});

describe('inside the buildings (HG-3)', () => {
  const ROOM_MAP: PublishedMap = {
    ...MAP,
    places: MAP.places.map((place) =>
      place.id === 'tavern'
        ? { ...place, x: 0, y: 0, width: 4, height: 3, spots: [{ id: 'entrance', kind: 'entrance', x: 1, y: 3 }, { id: 'seat-1', kind: 'seat', x: 2, y: 3 }, { id: 'gather-1', kind: 'gather', x: 3, y: 3 }] }
        : place,
    ),
  };
  const rooms = roomsOf(ROOM_MAP, state());
  const seat = { id: 'b'.repeat(16), citizenId: 'x', verb: 'talk' as const, placeId: 'tavern', spotId: 'seat-1', startMinute: 0, walkMinutes: 2, durationMinutes: 20, path: [[2, 6], [2, 3]] as [number, number][], partnerId: null, teleport: false, caption: 'talks' };
  const at = (minute: number, open: ReadonlySet<string>): ReturnType<typeof frameOf> =>
    frameOf({ scenery: withOpenRooms(sceneryOf({ map: ROOM_MAP, state: state(), mood: 'calm', ambience: ambienceOf({ weather: 'clear', mood: 'calm', season: 'summer', festival: false, reducedMotion: false }) }), rooms, open), citizens: [citizen({ id: 'x' })], houses: [HOUSE], tracks: new Map([['x', buildTrack('x', { x: 2, y: 6 }, [seat])]]), minute, townsfolk: [], rooms, open });

  it('finds the rooms of the village: finished buildings one can look into', () => {
    expect([...rooms.keys()]).toEqual(['tavern']);
    const tavern = rooms.get('tavern');
    expect(tavern?.indoor.has('seat-1')).toBe(true);
    expect(tavern?.indoor.has('gather-1')).toBe(false);
    expect(tavern?.indoor.has('entrance')).toBe(false);
  });

  it('walks a citizen at a seat in through the door, and keeps them out of sight while the roof is on', () => {
    // On the way to the spot: outside, walking.
    expect(at(1, new Set()).hidden.has('x')).toBe(false);
    // Settled inside: their place is a room, and with its roof on nobody sees them.
    const shut = at(10, new Set());
    expect(shut.indoors.get('x')).toBe('tavern');
    expect(shut.hidden.has('x')).toBe(true);
    expect(shut.items.some((item) => item.kind === 'citizen')).toBe(false);
    const inside = shut.positions.get('x');
    expect(inside?.y).toBeLessThan(3);
    // The roof lifted: the room, its furniture and its front walls are drawn, and so are they.
    const open = at(10, new Set(['tavern']));
    expect(open.hidden.size).toBe(0);
    const kinds = open.items.map((item) => item.id.startsWith('place:tavern') ? item.id : item.kind);
    const room = kinds.indexOf('place:tavern:room');
    const person = kinds.indexOf('citizen');
    const front = kinds.indexOf('place:tavern:front');
    expect([room >= 0, person > room, front > person]).toEqual([true, true, true]);
    expect(open.items.some((item) => item.art.startsWith('furn.'))).toBe(true);
    // At the end of the action they walk out the way they came.
    expect(at(21.9, new Set()).hidden.has('x')).toBe(false);
  });

  it('shows a building with its roof on unless it is open', () => {
    const scenery = sceneryOf({ map: ROOM_MAP, state: state(), mood: 'calm', ambience: ambienceOf({ weather: 'clear', mood: 'calm', season: 'summer', festival: false, reducedMotion: false }) });
    expect(withOpenRooms(scenery, rooms, new Set())).toEqual(scenery);
    expect(withOpenRooms(scenery, rooms, new Set(['market'])).map((item) => item.id)).toEqual(scenery.map((item) => item.id));
  });
});

