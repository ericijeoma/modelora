// S7.9: every art key of Section 10.2 resolves, and each yields a picture.
import { EMBLEMS, EMOTIONS, PLACE_STATES, PLACE_TYPES, VERBS } from '@modelora/contracts/published';
import { describe, expect, it } from 'vitest';

import { compareText } from '../order.ts';
import { COLOURS, EYE_WHITE, HOUSE_COLOURS, mix, shade } from '../theme/tokens.ts';
import { BODY_VARIANTS, EXTRA_KEYS, FURNITURE, FX_KEYS, PROP_KEYS, ROOM_TYPES, TILE_KEYS, TILE_VARIANTS, allArtKeys, buildingKey, characterKey, emblemKey, iconKey, tileKey } from './keys.ts';
import { GENERATORS, UnknownArtKeyError, artCacheKey, resolveArt } from './manifest.ts';
import { chimneyTop, shapeOf } from './generators/buildings.ts';
import { HEAD_ROOM, LOOKS, PORTRAIT_SIZE, lookOf, poseOf } from './generators/people.ts';
import { DOOR_SHARES, type ArtOptions, type Doorway, type Drawing, type Painter } from './painter.ts';

/** A painter that draws nothing and writes down everything it was asked to draw. */
function recorder(): { painter: Painter; calls: string[]; fills: string[] } {
  const calls: string[] = [];
  const fills: string[] = [];
  const state = { fillStyle: '' as Painter['fillStyle'], strokeStyle: '' as Painter['strokeStyle'], lineWidth: 1, globalAlpha: 1, lineCap: 'butt' as CanvasLineCap };
  const note = (name: string) => (...args: unknown[]): void => {
    // Where and how big, rounded, so that two pictures that differ only in a limb are told apart.
    calls.push(`${name}(${args.map((arg) => (typeof arg === 'number' ? String(Math.round(arg * 10) / 10) : '')).join(' ')})`);
    if ((name === 'fill' || name === 'fillRect') && typeof state.fillStyle === 'string') fills.push(state.fillStyle);
  };
  const painter: Painter = Object.assign(state, {
    beginPath: note('beginPath'), moveTo: note('moveTo'), lineTo: note('lineTo'), quadraticCurveTo: note('quadraticCurveTo'), bezierCurveTo: note('bezierCurveTo'), closePath: note('closePath'), fill: note('fill'), stroke: note('stroke'), arc: note('arc'), ellipse: note('ellipse'), rect: note('rect'), fillRect: note('fillRect'), save: note('save'), restore: note('restore'), translate: note('translate'), rotate: note('rotate'), scale: note('scale'),
  });
  return { painter, calls, fills };
}

function painted(key: string, options: ArtOptions = {}): { drawing: Drawing; calls: string[]; fills: string[] } {
  const source = resolveArt(key, options);
  if (source.kind !== 'generator') throw new Error(`${key} was expected to come from a generator`);
  const { painter, calls, fills } = recorder();
  source.drawing.paint(painter);
  return { drawing: source.drawing, calls, fills };
}

describe('the art manifest (S7.9, 10.2)', () => {
  it('lists every key of Section 10.2', () => {
    const keys = allArtKeys();
    expect(new Set(keys).size).toBe(keys.length);
    // Ground tiles: 6, each in 3 seeded variants.
    for (const tile of ['tile.grass', 'tile.path', 'tile.water', 'tile.plaza', 'tile.field', 'tile.plot']) expect(keys).toContain(tile);
    expect(keys.filter((key) => key.startsWith('tile.'))).toHaveLength(TILE_KEYS.length * TILE_VARIANTS);
    // Buildings: every place type in every state.
    expect(PLACE_STATES).toEqual(['open', 'closed', 'crowded', 'shuttered', 'decorated', 'construction1', 'construction2', 'construction3', 'construction4']);
    // ...and, since HG-3, each building one can look into as its room and its front walls.
    expect(keys.filter((key) => key.startsWith('building.'))).toHaveLength(PLACE_TYPES.length * PLACE_STATES.length + ROOM_TYPES.length * 2);
    for (const type of ROOM_TYPES) expect(keys).toEqual(expect.arrayContaining([`building.${type}.interior`, `building.${type}.front`]));
    for (const piece of FURNITURE) expect(keys).toContain(`furn.${piece}`);
    for (const type of PLACE_TYPES) for (const state of PLACE_STATES) expect(keys).toContain(`building.${type}.${state}`);
    // Props.
    for (const prop of ['prop.lantern', 'prop.banner', 'prop.noticeboard', 'prop.headstone', 'prop.stall', 'prop.tree', 'prop.well', 'prop.stage', 'prop.bench']) expect(keys).toContain(prop);
    // Characters: 12 looks (at least the 4 body variants of 10.2), all 16 verbs, 4 directions, 4 frames.
    expect(keys.filter((key) => key.startsWith('char.'))).toHaveLength(12 * 16 * 4 * 4);
    expect([BODY_VARIANTS, VERBS.length]).toEqual([12, 16]);
    // Mood icons: the 8 emotions and "indifferent". Emblems: the 8 house shapes.
    for (const emotion of EMOTIONS) expect(keys).toContain(`icon.${emotion}`);
    expect(keys).toContain('icon.indifferent');
    for (const emblem of EMBLEMS) expect(keys).toContain(`emblem.${emblem}`);
    // Weather.
    for (const fx of ['fx.rain', 'fx.snow', 'fx.fog', 'fx.leaves', 'fx.confetti', 'fx.smoke']) expect(keys).toContain(fx);
    expect(keys).toHaveLength(18 + 135 + PROP_KEYS.length + 3072 + 9 + 8 + FX_KEYS.length + EXTRA_KEYS.length + ROOM_TYPES.length * 2 + FURNITURE.length);
  });

  it('makes a picture for every key: a size, an anchor inside it, and something drawn', () => {
    for (const key of allArtKeys()) {
      const { drawing, calls } = painted(key, { colour: HOUSE_COLOURS.sun, footprint: { width: 3, height: 2 }, job: 'builder' });
      expect(drawing.width, key).toBeGreaterThan(0);
      expect(drawing.height, key).toBeGreaterThan(0);
      expect(Number.isFinite(drawing.width) && Number.isFinite(drawing.height), key).toBe(true);
      expect(drawing.anchor.x, key).toBeGreaterThanOrEqual(0);
      expect(drawing.anchor.x, key).toBeLessThanOrEqual(drawing.width);
      expect(drawing.anchor.y, key).toBeGreaterThanOrEqual(0);
      expect(drawing.anchor.y, key).toBeLessThanOrEqual(drawing.height);
      expect(calls.some((call) => call.startsWith('fill') || call.startsWith('stroke')), key).toBe(true);
    }
  });

  it('draws every key without any option, too', () => {
    for (const key of allArtKeys()) expect(painted(key).calls.length, key).toBeGreaterThan(0);
  });

  it('draws a ground tile as a 64 by 32 diamond, three variants of each', () => {
    for (const tile of TILE_KEYS) {
      const variants = [0, 1, 2].map((variant) => painted(tileKey(tile, variant)));
      for (const { drawing } of variants) expect([drawing.width, drawing.height]).toEqual([64, 32]);
      // The variants are not the same picture.
      expect(new Set(variants.map((variant) => variant.calls.join(','))).size + new Set(variants.map((variant) => variant.fills.join(','))).size).toBeGreaterThan(2);
    }
    expect(tileKey('tile.grass', 0)).toBe('tile.grass');
    expect(tileKey('tile.grass', 4)).toBe('tile.grass.1');
    expect(tileKey('tile.grass', -1)).toBe('tile.grass.2');
  });

  it('gives a building the house colour on its roof, and a size by its footprint', () => {
    const owned = painted(buildingKey('home', 'open'), { colour: HOUSE_COLOURS.wave, footprint: { width: 7, height: 5 } });
    const other = painted(buildingKey('home', 'open'), { colour: HOUSE_COLOURS.flame, footprint: { width: 7, height: 5 } });
    expect(owned.fills).toContain(HOUSE_COLOURS.wave);
    expect(other.fills).toContain(HOUSE_COLOURS.flame);
    expect(other.fills).not.toContain(HOUSE_COLOURS.wave);
    const small = painted(buildingKey('home', 'open'), { footprint: { width: 2, height: 2 } });
    expect(owned.drawing.width).toBeGreaterThan(small.drawing.width);
  });

  it('draws each state of a building differently', () => {
    const pictures = PLACE_STATES.map((state) => {
      const { calls, fills } = painted(buildingKey('tavern', state), { footprint: { width: 7, height: 4 } });
      return `${calls.join(',')}|${fills.join(',')}`;
    });
    expect(new Set(pictures).size).toBe(PLACE_STATES.length);
  });

  it('prefers a file to a generator when one is listed', () => {
    expect(resolveArt('prop.tree', {}, { 'prop.tree': 'kenney/tree.png' })).toEqual({ kind: 'file', url: '/art/kenney/tree.png' });
    expect(resolveArt('prop.tree', {}, { 'prop.well': 'kenney/well.png' }).kind).toBe('generator');
    expect(resolveArt('prop.tree').kind).toBe('generator');
  });

  it('refuses a key of a family it does not know', () => {
    for (const key of ['dragon.red', '', 'Tile.grass', 'sound.bell']) expect(() => resolveArt(key)).toThrow(UnknownArtKeyError);
    expect(Object.keys(GENERATORS).toSorted(compareText)).toEqual(['building', 'char', 'emblem', 'folk', 'furn', 'fx', 'icon', 'portrait', 'prop', 'tile']);
  });

  it('tells made pictures apart by key and by what they were drawn with', () => {
    expect(artCacheKey('prop.tree')).toBe('prop.tree|||||');
    expect(artCacheKey('building.home.open', { door: { wall: 'ws', share: 0.5 } })).not.toBe(artCacheKey('building.home.open', { door: { wall: 'se', share: 0.5 } }));
    expect(artCacheKey('building.home.open', { door: { wall: 'ws', share: 0.5 } })).not.toBe(artCacheKey('building.home.open', { door: { wall: 'ws', share: 0.3 } }));
    expect(artCacheKey('char.0.walk.se.0', { colour: HOUSE_COLOURS.sun, job: 'bard' })).not.toBe(artCacheKey('char.0.walk.se.0', { colour: HOUSE_COLOURS.sun, job: 'scribe' }));
    expect(artCacheKey('building.home.open', { footprint: { width: 7, height: 5 } })).not.toBe(artCacheKey('building.home.open', { footprint: { width: 5, height: 7 } }));
    expect(artCacheKey('tile.grass', { tint: HOUSE_COLOURS.leaf })).not.toBe(artCacheKey('tile.grass'));
    expect(artCacheKey('prop.tree', { job: null })).toBe(artCacheKey('prop.tree'));
  });

  it('names keys the way Section 10.2 writes them', () => {
    expect(buildingKey('tavern', 'construction3')).toBe('building.tavern.construction3');
    expect(characterKey(2, 'celebrate', 'nw', 3)).toBe('char.2.celebrate.nw.3');
    expect(iconKey('joy')).toBe('icon.joy');
    expect(iconKey(null)).toBe('icon.indifferent');
    expect(emblemKey('anvil')).toBe('emblem.anvil');
  });
});

describe('characters (S7.11, 10.2, 10.8)', () => {
  it('draws the body in the house colour', () => {
    for (const colour of Object.values(HOUSE_COLOURS)) expect(painted(characterKey(0, 'walk', 'se', 0), { colour }).fills).toContain(colour);
  });

  it('changes the picture with the frame, the verb, the direction and the body', () => {
    const picture = (key: string, options: ArtOptions = { colour: HOUSE_COLOURS.sun }): string => {
      const { calls, fills } = painted(key, options);
      return `${calls.join(',')}|${fills.join(',')}`;
    };
    const base = picture(characterKey(0, 'walk', 'se', 0));
    expect(picture(characterKey(0, 'walk', 'se', 0))).toBe(base);
    // The four frames of a walk are four pictures: limbs and tilt move.
    expect(new Set([0, 1, 2, 3].map((frame) => picture(characterKey(0, 'walk', 'se', frame)))).size).toBe(4);
    // Every verb has its own animation.
    expect(new Set(VERBS.map((verb) => [0, 1, 2, 3].map((frame) => picture(characterKey(0, verb, 'se', frame))).join('#'))).size).toBe(VERBS.length);
    expect(new Set(['se', 'sw', 'nw', 'ne'].map((direction) => picture(`char.0.walk.${direction}.1`))).size).toBe(4);
    expect(new Set(Array.from({ length: BODY_VARIANTS }, (_unused, body) => picture(characterKey(body, 'walk', 'se', 1)))).size).toBe(BODY_VARIANTS);
    // The job is seen in what they carry.
    expect(picture(characterKey(0, 'walk', 'se', 0), { colour: HOUSE_COLOURS.sun, job: 'builder' })).not.toBe(picture(characterKey(0, 'walk', 'se', 0), { colour: HOUSE_COLOURS.sun, job: null }));
  });

  it('draws mood icons 16 pixels and emblems 24 pixels', () => {
    for (const emotion of EMOTIONS) expect([painted(iconKey(emotion)).drawing.width, painted(iconKey(emotion)).drawing.height]).toEqual([16, 16]);
    expect(painted('icon.indifferent').drawing.width).toBe(16);
    for (const emblem of EMBLEMS) expect([painted(emblemKey(emblem)).drawing.width, painted(emblemKey(emblem)).drawing.height]).toEqual([24, 24]);
  });

  it('draws each emblem as its own shape, so colour is never the only cue', () => {
    const shapes = EMBLEMS.map((emblem) => painted(emblemKey(emblem)).calls.join(','));
    expect(new Set(shapes).size).toBe(EMBLEMS.length);
  });
});

describe('the art asked for at HG-3', () => {
  it('draws twelve different looks: six skin tones, hair of many colours and styles, skirts and trousers', () => {
    expect(LOOKS).toHaveLength(BODY_VARIANTS);
    expect(new Set(LOOKS.map((look) => look.skin)).size).toBe(6);
    expect(new Set(LOOKS.map((look) => look.style)).size).toBe(8);
    expect(new Set(LOOKS.map((look) => look.skirt))).toEqual(new Set([true, false]));
    expect(new Set(LOOKS.map((look) => `${look.skin}|${look.hair}|${look.style}|${String(look.build)}`)).size).toBe(LOOKS.length);
    // Any number picks a look, the same one each time.
    expect(lookOf(-1)).toBe(lookOf(BODY_VARIANTS - 1));
    expect(lookOf(BODY_VARIANTS + 2)).toBe(lookOf(2));
  });

  it('draws a face only on someone facing the viewer, and hair over the whole head of someone facing away', () => {
    const eyes = (direction: string): number => painted(`char.0.talk.${direction}.0`, { colour: HOUSE_COLOURS.sun }).fills.filter((fill) => fill === EYE_WHITE).length;
    expect(eyes('se')).toBe(2);
    expect(eyes('sw')).toBe(2);
    expect(eyes('ne')).toBe(0);
    expect(eyes('nw')).toBe(0);
  });

  it('seats whoever studies or rests on a stool, lower than when standing', () => {
    expect(poseOf('study', 0).sitting).toBe(true);
    expect(poseOf('rest', 2).sitting).toBe(true);
    expect(poseOf('walk', 1).sitting).toBe(false);
    const stool = (verb: string): number => painted(characterKey(0, verb as (typeof VERBS)[number], 'se', 0)).fills.filter((fill) => fill === COLOURS.timber).length;
    expect(stool('rest')).toBeGreaterThan(stool('walk'));
  });

  it('gives each verb a pose of its own: a hammer up then down, hands up to celebrate, the head bowed to mourn', () => {
    expect(poseOf('build', 0).nearHand[1]).toBeLessThan(0);
    expect(poseOf('build', 3).nearHand[1]).toBeGreaterThan(0);
    expect(poseOf('celebrate', 1).nearHand[1]).toBeLessThan(-5);
    expect(poseOf('mourn', 0).bow).toBe(1);
    expect(poseOf('talk', 0).mouthOpen).toBe(true);
    expect(poseOf('compete', 1).nearFoot[0]).toBeGreaterThan(poseOf('walk', 1).nearFoot[0]);
  });

  it('keeps a person shorter than a doorway, and puts the marks above their head', () => {
    expect(HEAD_ROOM).toBeGreaterThan(36);
    expect(HEAD_ROOM).toBeLessThan(46);
    for (const type of ROOM_TYPES) expect(shapeOf(type).wall, type).toBeGreaterThan(HEAD_ROOM);
  });

  it('draws every building one can look into as a room with furniture, and its front walls apart', () => {
    for (const type of ROOM_TYPES) {
      const room = painted(`building.${type}.interior`, { footprint: { width: 5, height: 4 } });
      const front = painted(`building.${type}.front`, { footprint: { width: 5, height: 4 } });
      // The room stands as tall as the walls; the front is a low stub.
      expect(room.drawing.height, type).toBeGreaterThan(front.drawing.height + 30);
      expect(room.calls.length, type).toBeGreaterThan(front.calls.length);
    }
    for (const piece of FURNITURE) expect(painted(`furn.${piece}`).calls.length, piece).toBeGreaterThan(5);
    // A library is lined with books; a school has its blackboard.
    expect(painted('building.library.interior', { footprint: { width: 5, height: 4 } }).calls.length).toBeGreaterThan(painted('building.home.interior', { footprint: { width: 5, height: 4 } }).calls.length);
  });

  it('draws the door on the wall it is given, where people go in and out (D-075)', () => {
    const footprint = { width: 4, height: 2 };
    const at = (state: string, door: Doorway): ReturnType<typeof painted> => painted(`building.tavern.${state}`, { footprint, door });
    const openDoor = shade(COLOURS.timber, -0.45);
    const outdoors = mix(COLOURS.moss, COLOURS.parchment, 0.45);
    // A door in a front wall is drawn on the building; one in a back wall is not seen from outside.
    expect(at('open', { wall: 'ws', share: 0.5 }).fills).toContain(openDoor);
    expect(at('open', { wall: 'se', share: 0.5 }).fills).toContain(openDoor);
    expect(at('open', { wall: 'wn', share: 0.5 }).fills).not.toContain(openDoor);
    expect(at('open', { wall: 'ne', share: 0.5 }).fills).not.toContain(openDoor);
    // It moves with its wall, and along it.
    expect(at('open', { wall: 'ws', share: 0.5 }).calls).not.toEqual(at('open', { wall: 'se', share: 0.5 }).calls);
    expect(at('open', { wall: 'ws', share: 0.3 }).calls).not.toEqual(at('open', { wall: 'ws', share: 0.6 }).calls);
    // Seen inside, a door in a back wall is a doorway in that wall, with the day showing through.
    expect(at('interior', { wall: 'wn', share: 0.5 }).fills).toContain(outdoors);
    expect(at('interior', { wall: 'ne', share: 0.5 }).fills).toContain(outdoors);
    expect(at('interior', { wall: 'ws', share: 0.5 }).fills).not.toContain(outdoors);
    // The stub of the front walls leaves a gap for a front door, and stands whole when the door is at the back.
    const pieces = (door: Doorway): number => at('front', door).calls.filter((call) => call === 'fill()').length;
    expect(pieces({ wall: 'ws', share: 0.5 })).toBe(3);
    expect(pieces({ wall: 'se', share: 0.5 })).toBe(3);
    expect(pieces({ wall: 'wn', share: 0.5 })).toBe(2);
    // A door asked for at a corner is drawn whole on its wall.
    expect(at('open', { wall: 'ws', share: 0 }).calls).toEqual(at('open', { wall: 'ws', share: DOOR_SHARES.min }).calls);
    expect(at('open', { wall: 'ws', share: 1 }).calls).toEqual(at('open', { wall: 'ws', share: DOOR_SHARES.max }).calls);
    // Drawn with no door given, the door is in the middle of the right front wall.
    expect(painted('building.tavern.open', { footprint }).calls).toEqual(at('open', { wall: 'se', share: 0.51 }).calls);
  });

  it('puts up a building by stages: a pegged plot, foundations, a frame in its scaffold, walls under rafters', () => {
    const stages = [1, 2, 3, 4].map((stage) => painted(`building.home.construction${String(stage)}`, { footprint: { width: 3, height: 3 } }).calls.length);
    // Each stage adds to the one before: never a bare slab.
    for (let index = 1; index < stages.length; index += 1) expect(stages[index]).toBeGreaterThan(stages[index - 1] ?? 0);
  });

  it('gives a chimney only to the buildings where a fire is kept', () => {
    expect(chimneyTop('tavern', { width: 5, height: 4 })).not.toBeNull();
    expect(chimneyTop('home', { width: 3, height: 3 })).not.toBeNull();
    expect(chimneyTop('library', { width: 5, height: 4 })).toBeNull();
    expect(chimneyTop('market', { width: 1, height: 1 })).toBeNull();
  });

  it('draws a portrait for the card: head and shoulders on the colour of the house', () => {
    const portrait = painted('portrait.3', { colour: HOUSE_COLOURS.leaf });
    expect([portrait.drawing.width, portrait.drawing.height]).toEqual([PORTRAIT_SIZE, PORTRAIT_SIZE]);
    expect(portrait.fills).toContain(HOUSE_COLOURS.leaf);
    expect(painted('portrait.3', { colour: HOUSE_COLOURS.leaf }).calls).not.toEqual(painted('portrait.4', { colour: HOUSE_COLOURS.leaf }).calls);
  });
});
