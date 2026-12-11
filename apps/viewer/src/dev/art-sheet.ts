/**
 * The art sheet: every picture of one family drawn side by side, larger than in the village, for
 * a person to look at. It is a development page only (`pnpm viewer:art`), never part of the
 * build. `?group=` names the family.
 */
import { PLACE_STATES, PLACE_TYPES, VERBS } from '@modelora/contracts/published';

import { BODY_VARIANTS, EXTRA_KEYS, FURNITURE, FX_KEYS, PROP_KEYS, ROOM_TYPES, TILE_KEYS, TILE_VARIANTS, buildingKey, characterKey, furnitureKey, roomKeys, tileKey } from '../art/keys.ts';
import { resolveArt } from '../art/manifest.ts';
import type { ArtOptions } from '../art/painter.ts';
import { DIRECTIONS, WALK_FRAMES } from '../playback/timeline.ts';
import { COLOURS } from '../theme/tokens.ts';

type Cell = { key: string; options?: ArtOptions; label?: string };

const HOUSE_COLOURS = [COLOURS.ember, COLOURS.moss, COLOURS.dusk, COLOURS.lantern];

function groupOf(name: string): { cells: Cell[]; scale: number } {
  switch (name) {
    case 'buildings':
      return { scale: 1, cells: PLACE_TYPES.flatMap((type) => PLACE_STATES.map((state) => ({ key: buildingKey(type, state), options: { footprint: { width: 5, height: 4 }, colour: COLOURS.ember } }))) };
    case 'people':
      return {
        scale: 3,
        cells: Array.from({ length: BODY_VARIANTS }, (_unused, variant) => DIRECTIONS.map((direction) => ({ key: characterKey(variant, 'walk', direction, 1), options: { colour: HOUSE_COLOURS[variant % HOUSE_COLOURS.length] ?? COLOURS.ember, job: 'merchant' } }))).flat(),
      };
    case 'verbs':
      return { scale: 3, cells: VERBS.flatMap((verb) => Array.from({ length: WALK_FRAMES }, (_unused, frame) => ({ key: characterKey(1, verb, 'se', frame), options: { colour: COLOURS.moss, job: 'bard' }, label: `${verb} ${String(frame)}` }))) };
    case 'rooms':
      return {
        scale: 1,
        cells: [
          ...ROOM_TYPES.flatMap((type) => [
            { key: buildingKey(type, 'open'), options: { footprint: { width: 5, height: 4 }, colour: COLOURS.ember } },
            { key: roomKeys(type).interior, options: { footprint: { width: 5, height: 4 } } },
            { key: roomKeys(type).front, options: { footprint: { width: 5, height: 4 } } },
          ]),
          ...FURNITURE.map((name) => ({ key: furnitureKey(name) })),
        ],
      };
    case 'portraits':
      return { scale: 2, cells: Array.from({ length: BODY_VARIANTS }, (_unused, look) => ({ key: `portrait.${String(look)}`, options: { colour: HOUSE_COLOURS[look % HOUSE_COLOURS.length] ?? COLOURS.ember } })) };
    case 'props':
      return { scale: 2, cells: [...PROP_KEYS, ...EXTRA_KEYS].map((key) => ({ key })) };
    case 'tiles':
      return { scale: 2, cells: TILE_KEYS.flatMap((key) => Array.from({ length: TILE_VARIANTS }, (_unused, variant) => ({ key: tileKey(key, variant) }))) };
    case 'fx':
      return { scale: 3, cells: FX_KEYS.map((key) => ({ key })) };
    default:
      throw new Error(`no art group called "${name}"`);
  }
}

const group = new URLSearchParams(window.location.search).get('group') ?? 'buildings';
const { cells, scale } = groupOf(group);
const sheet = document.getElementById('sheet');
if (sheet === null) throw new Error('the art sheet has no #sheet');
sheet.style.cssText = `display:flex;flex-wrap:wrap;gap:8px;padding:8px;background:${COLOURS.parchment};font:11px sans-serif;color:${COLOURS.ink}`;
for (const cell of cells) {
  const source = resolveArt(cell.key, cell.options ?? {});
  if (source.kind !== 'generator') continue;
  const { drawing } = source;
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(drawing.width * scale);
  canvas.height = Math.ceil(drawing.height * scale);
  canvas.style.cssText = `background:${COLOURS.meadow};outline:1px dashed ${COLOURS.stone}`;
  const context = canvas.getContext('2d');
  if (context === null) throw new Error('no 2D canvas');
  context.scale(scale, scale);
  drawing.paint(context);
  const figure = document.createElement('figure');
  figure.style.cssText = 'margin:0;display:flex;flex-direction:column;align-items:center';
  const caption = document.createElement('figcaption');
  caption.textContent = cell.label ?? cell.key;
  figure.append(canvas, caption);
  sheet.append(figure);
}
document.body.dataset.done = 'true';
