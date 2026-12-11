/**
 * Ground tiles (MODELORA.md 10.2): a 64 by 32 pixel diamond with a darker edge one pixel wide, in
 * three seeded variants each.
 */
import { TILE_HEIGHT, TILE_WIDTH } from '../../iso/projection.ts';
import { COLOURS, mix, shade } from '../../theme/tokens.ts';
import { randomOf } from '../../world/random.ts';
import { disc, line, polygon, type Drawing, type Generator } from '../painter.ts';

const BASE: Readonly<Record<string, string>> = {
  grass: COLOURS.meadow,
  path: COLOURS.path,
  water: COLOURS.water,
  plaza: mix(COLOURS.stone, COLOURS.parchment, 0.45),
  field: mix(COLOURS.path, COLOURS.timber, 0.35),
  plot: mix(COLOURS.meadow, COLOURS.path, 0.55),
};

const DIAMOND = [[TILE_WIDTH / 2, 0.5], [TILE_WIDTH - 0.5, TILE_HEIGHT / 2], [TILE_WIDTH / 2, TILE_HEIGHT - 0.5], [0.5, TILE_HEIGHT / 2]] as const;

export const tileGenerator: Generator = (parts, options): Drawing => {
  const [kind = 'grass', variant = '0'] = parts;
  // Only grass takes the tint of the season.
  const base = kind === 'grass' && options.tint !== undefined ? options.tint : (BASE[kind] ?? COLOURS.meadow);
  return {
    width: TILE_WIDTH,
    height: TILE_HEIGHT,
    anchor: { x: TILE_WIDTH / 2, y: TILE_HEIGHT / 2 },
    paint: (painter) => {
      polygon(painter, DIAMOND, base, shade(base, -0.18));
      const random = randomOf(`tile:${kind}:${variant}`);
      // A few marks inside the diamond tell the variants apart: tufts, pebbles, ripples, furrows.
      for (let mark = 0; mark < 7; mark += 1) {
        const across = (random() - 0.5) * 0.7;
        const down = (random() - 0.5) * 0.7 * (1 - Math.abs(across) * 1.2);
        const x = TILE_WIDTH / 2 + across * TILE_WIDTH;
        const y = TILE_HEIGHT / 2 + down * TILE_HEIGHT;
        if (kind === 'water') line(painter, [x - 3, y], [x + 3, y], shade(base, 0.25));
        else if (kind === 'field') line(painter, [x - 4, y - 2], [x + 4, y + 2], shade(base, -0.15));
        else disc(painter, x, y, kind === 'grass' ? 1 : 0.8, shade(base, random() < 0.5 ? -0.1 : 0.12));
      }
    },
  };
};
