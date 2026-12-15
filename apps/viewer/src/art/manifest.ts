/**
 * The art manifest (MODELORA.md 10.2): each key leads to a generator, or to a file under
 * `public/art/`. A file wins over a generator when one is listed.
 */
import { buildingGenerator } from './generators/buildings.ts';
import { characterGenerator, folkGenerator, portraitGenerator } from './generators/people.ts';
import { furnitureGenerator } from './generators/furniture.ts';
import { emblemGenerator, iconGenerator } from './generators/glyphs.ts';
import { propGenerator } from './generators/props.ts';
import { tileGenerator } from './generators/tiles.ts';
import { fxGenerator } from './generators/weather.ts';
import type { ArtOptions, Drawing, Generator } from './painter.ts';

/** One generator per family, by the first part of the key. */
export const GENERATORS: Readonly<Record<string, Generator>> = {
  tile: tileGenerator,
  building: buildingGenerator,
  prop: propGenerator,
  char: characterGenerator,
  folk: folkGenerator,
  portrait: portraitGenerator,
  furn: furnitureGenerator,
  icon: iconGenerator,
  emblem: emblemGenerator,
  fx: fxGenerator,
};

/**
 * Files that take the place of a generator: key to a path under `public/art/`. Empty in
 * version 1. A pack dropped in later is listed here and credited in `docs/CREDITS.md`.
 */
export const FILE_OVERRIDES: Readonly<Record<string, string>> = {};

export type ArtSource = { kind: 'file'; url: string } | { kind: 'generator'; drawing: Drawing };

export class UnknownArtKeyError extends Error {
  override readonly name = 'UnknownArtKeyError';
}

/** Where the picture for a key comes from. */
export function resolveArt(key: string, options: ArtOptions = {}, overrides: Readonly<Record<string, string>> = FILE_OVERRIDES): ArtSource {
  const file = overrides[key];
  if (file !== undefined) return { kind: 'file', url: `/art/${file}` };
  const [family, ...parts] = key.split('.');
  const generator = family === undefined ? undefined : GENERATORS[family];
  if (generator === undefined) throw new UnknownArtKeyError(`no art for the key "${key}"`);
  return { kind: 'generator', drawing: generator(parts, options) };
}

/** What tells one made picture from another: the key and whatever it was drawn with. */
export function artCacheKey(key: string, options: ArtOptions = {}): string {
  const footprint = options.footprint === undefined ? '' : `${String(options.footprint.width)}x${String(options.footprint.height)}`;
  const door = options.door === undefined ? '' : `${options.door.wall}@${String(options.door.share)}`;
  return [key, options.colour ?? '', footprint, options.job ?? '', options.tint ?? '', door].join('|');
}
