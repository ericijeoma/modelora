/**
 * Furniture (HG-3: "scenes where we can see inside some of the buildings"): what stands on the
 * floor of a room when its building is seen inside. `furn.<name>`. Each piece is an isometric box
 * or two, standing on the middle of its tile.
 */
import { COLOURS, mix, shade } from '../../theme/tokens.ts';
import { disc, line, polygon, type Drawing, type Generator, type Painter } from '../painter.ts';

export const FURNITURE = ['table', 'desk', 'longtable', 'counter', 'barrel', 'bed', 'easel', 'workbench', 'anvil', 'chest'] as const;
export type Furniture = (typeof FURNITURE)[number];

const WIDTH = 72;
const HEIGHT = 64;
/** The middle of the tile the piece stands on. */
const BASE = { x: WIDTH / 2, y: HEIGHT - 20 } as const;

type Pt = [number, number];

/** A box on the floor, `across` tiles along x and `deep` along y, `tall` pixels high, its base centred on `at`. */
function box(painter: Painter, at: Pt, across: number, deep: number, tall: number, colour: string, lifted = 0): { top: Pt[] } {
  const along = (x: number, y: number): Pt => [at[0] + x * 32 - y * 32, at[1] + x * 16 + y * 16 - lifted];
  const n = along(-across / 2, -deep / 2);
  const e = along(across / 2, -deep / 2);
  const s = along(across / 2, deep / 2);
  const w = along(-across / 2, deep / 2);
  const up = (point: Pt): Pt => [point[0], point[1] - tall];
  polygon(painter, [w, s, up(s), up(w)], shade(colour, -0.18), shade(colour, -0.45));
  polygon(painter, [s, e, up(e), up(s)], shade(colour, -0.06), shade(colour, -0.45));
  const top = [up(n), up(e), up(s), up(w)];
  polygon(painter, top, shade(colour, 0.12), shade(colour, -0.45));
  return { top };
}

/** Thin legs under a top. */
function legs(painter: Painter, at: Pt, across: number, deep: number, tall: number, colour: string): void {
  for (const [x, y] of [[-1, 1], [1, 1], [1, -1]] as const) {
    const foot: Pt = [at[0] + ((x * across) / 2) * 32 * 0.9 - ((y * deep) / 2) * 32 * 0.9, at[1] + ((x * across) / 2) * 16 * 0.9 + ((y * deep) / 2) * 16 * 0.9];
    line(painter, foot, [foot[0], foot[1] - tall], shade(colour, -0.35), 1.6);
  }
}

const WOOD = mix(COLOURS.timber, COLOURS.path, 0.25);

const PIECES: Readonly<Record<Furniture, (painter: Painter) => void>> = {
  table: (painter) => {
    const at: Pt = [BASE.x, BASE.y];
    legs(painter, at, 0.7, 0.7, 12, WOOD);
    box(painter, at, 0.7, 0.7, 3, WOOD, 12);
    // A jug and two mugs.
    disc(painter, at[0] - 4, at[1] - 17, 2.2, COLOURS.parchment);
    disc(painter, at[0] + 5, at[1] - 16, 1.6, COLOURS.lantern);
    disc(painter, at[0] + 1, at[1] - 13, 1.6, COLOURS.lantern);
  },
  desk: (painter) => {
    const at: Pt = [BASE.x, BASE.y];
    legs(painter, at, 0.8, 0.5, 13, WOOD);
    box(painter, at, 0.8, 0.5, 3, WOOD, 13);
    polygon(painter, [[at[0] - 6, at[1] - 17], [at[0] + 2, at[1] - 19], [at[0] + 6, at[1] - 17], [at[0] - 2, at[1] - 15]], COLOURS.parchment, shade(COLOURS.parchment, -0.3));
  },
  longtable: (painter) => {
    const at: Pt = [BASE.x, BASE.y];
    legs(painter, at, 1.6, 0.6, 12, WOOD);
    box(painter, at, 1.6, 0.6, 3, WOOD, 12);
    for (const share of [-0.5, 0, 0.5]) disc(painter, at[0] + share * 40, at[1] - 16 + share * 18, 1.8, COLOURS.parchment);
  },
  counter: (painter) => {
    const at: Pt = [BASE.x, BASE.y];
    box(painter, at, 1.6, 0.5, 18, shade(COLOURS.timber, -0.1));
    for (const share of [-0.4, -0.1, 0.25]) disc(painter, at[0] + share * 40, at[1] - 22 + share * 18, 1.8, COLOURS.lantern);
  },
  barrel: (painter) => {
    for (const [dx, dy] of [[-8, -2], [8, 2]] as const) {
      const x = BASE.x + dx;
      const y = BASE.y + dy;
      polygon(painter, [[x - 7, y], [x + 7, y], [x + 7, y - 16], [x - 7, y - 16]], WOOD, shade(WOOD, -0.45));
      painter.beginPath();
      painter.ellipse(x, y - 16, 7, 3, 0, 0, Math.PI * 2);
      painter.fillStyle = shade(WOOD, 0.1);
      painter.fill();
      for (const up of [3, 12]) line(painter, [x - 7, y - up], [x + 7, y - up], shade(COLOURS.stone, -0.45), 1.2);
    }
  },
  bed: (painter) => {
    const at: Pt = [BASE.x, BASE.y];
    box(painter, at, 0.6, 1.2, 8, WOOD);
    box(painter, [at[0] + 2, at[1] - 1], 0.5, 1.05, 3, COLOURS.parchment, 8);
    box(painter, [at[0] + 14, at[1] - 9], 0.45, 0.3, 3, shade(COLOURS.parchment, 0.2), 10);
    box(painter, [at[0] - 6, at[1] + 2], 0.52, 0.6, 2, COLOURS.ember, 10);
  },
  easel: (painter) => {
    const x = BASE.x;
    const y = BASE.y;
    line(painter, [x - 7, y], [x - 1, y - 32], WOOD, 1.6);
    line(painter, [x + 7, y], [x + 1, y - 32], WOOD, 1.6);
    line(painter, [x, y - 4], [x, y - 30], WOOD, 1.4);
    polygon(painter, [[x - 10, y - 28], [x + 10, y - 31], [x + 10, y - 14], [x - 10, y - 11]], COLOURS.parchment, shade(COLOURS.timber, -0.3));
    disc(painter, x - 3, y - 21, 3, COLOURS.water);
    disc(painter, x + 4, y - 22, 2.4, COLOURS.ember);
  },
  workbench: (painter) => {
    const at: Pt = [BASE.x, BASE.y];
    legs(painter, at, 1.4, 0.6, 12, WOOD);
    box(painter, at, 1.4, 0.6, 4, shade(WOOD, -0.08), 12);
    line(painter, [at[0] - 10, at[1] - 20], [at[0] + 2, at[1] - 22], shade(COLOURS.stone, -0.3), 2);
    polygon(painter, [[at[0] + 8, at[1] - 20], [at[0] + 16, at[1] - 22], [at[0] + 16, at[1] - 18], [at[0] + 8, at[1] - 16]], COLOURS.timber);
  },
  anvil: (painter) => {
    const at: Pt = [BASE.x, BASE.y];
    box(painter, at, 0.35, 0.35, 10, WOOD);
    box(painter, at, 0.5, 0.25, 6, shade(COLOURS.stone, -0.35), 10);
  },
  chest: (painter) => {
    const at: Pt = [BASE.x, BASE.y];
    box(painter, at, 0.6, 0.4, 10, WOOD);
    line(painter, [at[0] - 9, at[1] - 7], [at[0] + 9, at[1] - 2], shade(COLOURS.stone, -0.4), 1.4);
  },
};

export const furnitureGenerator: Generator = (parts): Drawing => {
  const [name = 'table'] = parts;
  const paint = (FURNITURE as readonly string[]).includes(name) ? PIECES[name as Furniture] : PIECES.table;
  return { width: WIDTH, height: HEIGHT, anchor: { x: BASE.x, y: BASE.y }, paint };
};
