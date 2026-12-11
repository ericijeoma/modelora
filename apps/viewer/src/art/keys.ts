/**
 * Every art key of MODELORA.md 10.2. A drawable is always asked for by key, so real art can take
 * the place of a generator later without a change to the code that draws.
 */
import { EMBLEMS, EMOTIONS, PLACE_STATES, PLACE_TYPES, VERBS, type Emblem, type Emotion, type PlaceState, type PlaceType, type Verb } from '@modelora/contracts/published';

import { DIRECTIONS, WALK_FRAMES, type Direction } from '../playback/timeline.ts';
import { ROOM_TYPES } from './generators/buildings.ts';
import { FURNITURE, type Furniture } from './generators/furniture.ts';

export type RoomType = (typeof ROOM_TYPES)[number];
export { FURNITURE, ROOM_TYPES };

export const TILE_KEYS = ['tile.grass', 'tile.path', 'tile.water', 'tile.plaza', 'tile.field', 'tile.plot'] as const;
export type TileKey = (typeof TILE_KEYS)[number];
export const TILE_VARIANTS = 3;
export const PROP_KEYS = ['prop.lantern', 'prop.banner', 'prop.noticeboard', 'prop.headstone', 'prop.stall', 'prop.tree', 'prop.well', 'prop.stage', 'prop.bench'] as const;
export const FX_KEYS = ['fx.rain', 'fx.snow', 'fx.fog', 'fx.leaves', 'fx.confetti', 'fx.smoke'] as const;
/** Twelve looks (HG-3): more than the four of 10.2, so that a crowd is a crowd of different people. */
export const BODY_VARIANTS = 12;
const ICON_INDIFFERENT = 'icon.indifferent';
/** Beyond the minimum of 10.2: the glow of a lantern or a window, the black banner of mourning, and a townsperson. */
export const EXTRA_KEYS = ['fx.glow', 'fx.bird-0', 'fx.bird-1', 'fx.cloud', 'fx.firefly', 'fx.glint', 'prop.banner.black', ...Array.from({ length: BODY_VARIANTS }, (_unused, look) => `folk.${String(look)}`), ...Array.from({ length: BODY_VARIANTS }, (_unused, look) => `portrait.${String(look)}`)] as const;

/** A tile's picture: the plain key is the first of its three variants. */
export function tileKey(key: TileKey, variant: number): string {
  const which = ((variant % TILE_VARIANTS) + TILE_VARIANTS) % TILE_VARIANTS;
  return which === 0 ? key : `${key}.${String(which)}`;
}

export function buildingKey(type: PlaceType, state: PlaceState): string {
  return `building.${type}.${state}`;
}

/** A building seen inside (HG-3): its floor and back walls, and the stub of its front walls. */
export function roomKeys(type: RoomType): { interior: string; front: string } {
  return { interior: `building.${type}.interior`, front: `building.${type}.front` };
}

export function furnitureKey(name: Furniture): string {
  return `furn.${name}`;
}

export function characterKey(bodyVariant: number, verb: Verb, direction: Direction, frame: number): string {
  return `char.${String(bodyVariant)}.${verb}.${direction}.${String(frame)}`;
}

export function iconKey(emotion: Emotion | null): string {
  return emotion === null ? ICON_INDIFFERENT : `icon.${emotion}`;
}

export function emblemKey(emblem: Emblem): string {
  return `emblem.${emblem}`;
}

/** Every key the viewer can ask for. */
export function allArtKeys(): string[] {
  const keys: string[] = [];
  for (const key of TILE_KEYS) for (let variant = 0; variant < TILE_VARIANTS; variant += 1) keys.push(tileKey(key, variant));
  for (const type of PLACE_TYPES) for (const state of PLACE_STATES) keys.push(buildingKey(type, state));
  keys.push(...PROP_KEYS);
  for (let body = 0; body < BODY_VARIANTS; body += 1) {
    for (const verb of VERBS) for (const direction of DIRECTIONS) for (let frame = 0; frame < WALK_FRAMES; frame += 1) keys.push(characterKey(body, verb, direction, frame));
  }
  for (const emotion of EMOTIONS) keys.push(iconKey(emotion));
  keys.push(ICON_INDIFFERENT);
  for (const emblem of EMBLEMS) keys.push(emblemKey(emblem));
  keys.push(...FX_KEYS, ...EXTRA_KEYS);
  for (const type of ROOM_TYPES) keys.push(roomKeys(type).interior, roomKeys(type).front);
  keys.push(...FURNITURE.map(furnitureKey));
  return keys;
}
