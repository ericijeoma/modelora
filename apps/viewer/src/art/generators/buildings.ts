/**
 * Buildings (MODELORA.md 10.2, redrawn at HG-3): an extruded box with a pitched roof. The roof
 * takes the house colour where the building is owned. Each type has its own sign; each state its
 * own look.
 *
 * Walls stand on a stone footing and are framed in timber; roofs are shingled; windows have frames
 * and are lit when the place is open. A building under construction goes up by stages: a plot
 * pegged out with lumber waiting, a stone foundation with its floor joists, a timber frame in its
 * scaffold, and walls with the rafters of the roof.
 *
 * `building.<type>.interior` is the same building with its roof and front walls taken away: the
 * floor, and the two back walls with what hangs on them. `building.<type>.front` is the stub of
 * the front walls, drawn in front of whoever is inside.
 *
 * The door is where people go in and out (D-075): on a front wall it is drawn on the building, in
 * the gap of the stub, and in the light that spills from a crowded place; on a back wall, which
 * the viewer sees only from inside, it is a doorway in that wall of the room.
 */
import { COLOURS, mix, shade } from '../../theme/tokens.ts';
import { DOOR_SHARES, disc, line, polygon, type Doorway, type Drawing, type Generator, type Painter, type Wall } from '../painter.ts';

type Shape = { wall: number; roof: number; walls: string; chimney: boolean };

/** Walls are drawn taller than a person (about 41 pixels): a doorway stands above them. */
const SHAPES: Readonly<Record<string, Shape>> = {
  tavern: { wall: 54, roof: 28, walls: mix(COLOURS.timber, COLOURS.parchment, 0.35), chimney: true },
  library: { wall: 60, roof: 26, walls: mix(COLOURS.stone, COLOURS.parchment, 0.3), chimney: false },
  school: { wall: 54, roof: 28, walls: mix(COLOURS.ember, COLOURS.parchment, 0.55), chimney: true },
  studio: { wall: 52, roof: 30, walls: mix(COLOURS.parchment, COLOURS.water, 0.2), chimney: false },
  workshop: { wall: 46, roof: 22, walls: mix(COLOURS.timber, COLOURS.stone, 0.4), chimney: true },
  infirmary: { wall: 54, roof: 26, walls: shade(COLOURS.parchment, 0.3), chimney: true },
  town_hall: { wall: 70, roof: 32, walls: mix(COLOURS.stone, COLOURS.parchment, 0.55), chimney: false },
  house_hall: { wall: 54, roof: 30, walls: mix(COLOURS.timber, COLOURS.parchment, 0.5), chimney: true },
  home: { wall: 46, roof: 26, walls: mix(COLOURS.parchment, COLOURS.path, 0.4), chimney: true },
  // Open ground has no walls: its landmark is a low structure.
  gate: { wall: 48, roof: 10, walls: COLOURS.stone, chimney: false },
  main_street: { wall: 10, roof: 0, walls: COLOURS.timber, chimney: false },
  square: { wall: 12, roof: 6, walls: COLOURS.stone, chimney: false },
  market: { wall: 22, roof: 12, walls: COLOURS.timber, chimney: false },
  graveyard: { wall: 8, roof: 0, walls: COLOURS.stone, chimney: false },
  fields: { wall: 14, roof: 8, walls: mix(COLOURS.path, COLOURS.timber, 0.3), chimney: false },
};

/** The place types that are buildings one can look inside (5.1): every other type is open ground. */
export const ROOM_TYPES = ['tavern', 'library', 'school', 'studio', 'workshop', 'infirmary', 'town_hall', 'house_hall', 'home'] as const;

const DEFAULT_ROOF = mix(COLOURS.timber, COLOURS.ember, 0.35);
const FOOTING = 4;
/** How high the front walls of a building seen inside are left standing. */
const STUB = 9;

type Pt = readonly [number, number];
type Corners = { n: Pt; e: Pt; s: Pt; w: Pt };

/** The four corners of a footprint on the ground, as pixels from the centre of its first tile. */
function corners(width: number, height: number): Corners {
  return { n: [0, -16], e: [width * 32, (width - 1) * 16], s: [(width - height) * 32, (width + height - 1) * 16], w: [-height * 32, (height - 1) * 16] };
}

/** The door of a building drawn without one given: in the middle of the right front wall. */
const DEFAULT_DOOR: Doorway = { wall: 'se', share: 0.51 };
/** Half the width of a door, and of the gap left around it, as shares of its wall. */
const DOOR_HALF = 0.07;
const DOOR_ROOM = 0.09;

/** The two corners a wall runs between, in the order its share is measured. */
const WALL_ENDS: Readonly<Record<Wall, (c: Corners) => [Pt, Pt]>> = {
  ws: (c) => [c.w, c.s],
  se: (c) => [c.s, c.e],
  wn: (c) => [c.w, c.n],
  ne: (c) => [c.n, c.e],
};

const facesViewer = (wall: Wall): boolean => wall === 'ws' || wall === 'se';

/** Whether a patch of a wall, from one share to another, would be over the door or right beside it. */
function byTheDoor(door: Doorway, wall: Wall, from: number, to: number): boolean {
  return door.wall === wall && from < door.share + DOOR_ROOM && to > door.share - DOOR_ROOM;
}

/** The height of a door in a wall of this height. */
const doorHeight = (shape: Shape): number => Math.min(40, shape.wall - 8);

const lift = (point: Pt, by: number): [number, number] => [point[0], point[1] - by];
const between = (a: Pt, b: Pt, share = 0.5): [number, number] => [a[0] + (b[0] - a[0]) * share, a[1] + (b[1] - a[1]) * share];

export function shapeOf(type: string): Shape {
  return SHAPES[type] ?? { wall: 46, roof: 26, walls: COLOURS.parchment, chimney: false };
}

/** Where the top of a building's chimney is, in pixels from the centre of its first tile, or null when it has none. */
export function chimneyTop(type: string, footprint: { width: number; height: number }): [number, number] | null {
  const shape = shapeOf(type);
  if (!shape.chimney) return null;
  const { n, w } = corners(footprint.width, footprint.height);
  const base = between(between(n, w, 0.5), lift(between(n, w, 0.5), 0), 0);
  return lift([base[0] + 14, base[1] + 6], shape.wall + shape.roof * 0.75 + 12);
}

function sign(painter: Painter, type: string, at: [number, number]): void {
  const [x, y] = at;
  const ink = COLOURS.ink;
  // A hanging board on a short bracket, then the picture of the trade.
  polygon(painter, [[x - 7, y - 7], [x + 7, y - 7], [x + 7, y + 7], [x - 7, y + 7]], shade(COLOURS.parchment, -0.05), shade(COLOURS.timber, -0.3));
  switch (type) {
    case 'tavern':
      polygon(painter, [[x - 3, y - 4], [x + 2, y - 4], [x + 2, y + 4], [x - 3, y + 4]], COLOURS.lantern, ink);
      line(painter, [x + 2, y - 2], [x + 4, y - 1], ink);
      line(painter, [x + 4, y - 1], [x + 4, y + 2], ink);
      line(painter, [x + 4, y + 2], [x + 2, y + 2], ink);
      break;
    case 'library':
      polygon(painter, [[x - 5, y - 3], [x, y - 1], [x + 5, y - 3], [x + 5, y + 3], [x, y + 5], [x - 5, y + 3]], COLOURS.parchment, ink);
      line(painter, [x, y - 1], [x, y + 5], ink, 0.6);
      break;
    case 'school':
      polygon(painter, [[x, y - 5], [x + 4, y + 3], [x - 4, y + 3]], COLOURS.lantern, ink);
      disc(painter, x, y + 4, 1.2, ink);
      break;
    case 'studio':
      disc(painter, x, y, 5, COLOURS.parchment);
      disc(painter, x - 2, y - 1, 1.2, COLOURS.ember);
      disc(painter, x + 2, y - 1, 1.2, COLOURS.water);
      disc(painter, x, y + 2, 1.2, COLOURS.moss);
      break;
    case 'workshop':
      line(painter, [x - 4, y + 4], [x + 3, y - 3], COLOURS.timber, 2);
      polygon(painter, [[x + 1, y - 6], [x + 6, y - 1], [x + 4, y + 1], [x - 1, y - 4]], COLOURS.stone, ink);
      break;
    case 'infirmary':
      polygon(painter, [[x - 1.5, y - 5], [x + 1.5, y - 5], [x + 1.5, y - 1.5], [x + 5, y - 1.5], [x + 5, y + 1.5], [x + 1.5, y + 1.5], [x + 1.5, y + 5], [x - 1.5, y + 5], [x - 1.5, y + 1.5], [x - 5, y + 1.5], [x - 5, y - 1.5], [x - 1.5, y - 1.5]], COLOURS.ember);
      break;
    case 'town_hall':
      disc(painter, x, y, 5, COLOURS.parchment);
      line(painter, [x, y], [x, y - 3], ink);
      line(painter, [x, y], [x + 2, y + 1], ink);
      break;
    case 'house_hall':
      polygon(painter, [[x - 4, y - 5], [x + 4, y - 5], [x + 4, y + 2], [x, y + 6], [x - 4, y + 2]], COLOURS.ember, ink);
      break;
    default:
      disc(painter, x, y, 3, COLOURS.timber);
      break;
  }
}

/** A patch of the wall from `a` to `b`: between two shares of its length and two heights. */
type WallPatch = { a: Pt; b: Pt; from: number; to: number; bottom: number; top: number };

/** A window or a door filling a patch of a wall, with its frame. */
function opening(painter: Painter, patch: WallPatch, fill: string, frame = shade(COLOURS.timber, -0.25)): void {
  const { a, b, bottom, top } = patch;
  const low = between(a, b, patch.from);
  const high = between(a, b, patch.to);
  polygon(painter, [lift(low, bottom), lift(high, bottom), lift(high, top), lift(low, top)], fill, frame);
}

/** A window: frame, glass and a cross of glazing bars. */
function windowIn(painter: Painter, patch: WallPatch, glass: string): void {
  const { a, b, from, to, bottom, top } = patch;
  opening(painter, { a, b, from: from - 0.015, to: to + 0.015, bottom: bottom - 2, top: top + 2 }, shade(COLOURS.timber, -0.1), shade(COLOURS.timber, -0.4));
  opening(painter, patch, glass, shade(COLOURS.timber, -0.4));
  const mid = (from + to) / 2;
  line(painter, lift(between(a, b, mid), bottom), lift(between(a, b, mid), top), shade(COLOURS.timber, -0.3), 1);
  line(painter, lift(between(a, b, from), (bottom + top) / 2), lift(between(a, b, to), (bottom + top) / 2), shade(COLOURS.timber, -0.3), 1);
  // The sill.
  line(painter, lift(between(a, b, from - 0.02), bottom - 2), lift(between(a, b, to + 0.02), bottom - 2), shade(COLOURS.stone, -0.2), 2);
}

/** A wall from `a` to `b`: the plaster, the stone footing, and the timbers of its frame. */
function wallFace(painter: Painter, a: Pt, b: Pt, height: number, colour: string, framed: boolean): void {
  polygon(painter, [a, b, lift(b, height), lift(a, height)], colour, shade(colour, -0.35));
  polygon(painter, [a, b, lift(b, FOOTING), lift(a, FOOTING)], shade(COLOURS.stone, -0.1), shade(COLOURS.stone, -0.4));
  if (!framed || height < 20) return;
  const beam = shade(COLOURS.timber, -0.2);
  line(painter, lift(a, height - 1), lift(b, height - 1), beam, 2);
  line(painter, lift(a, height * 0.5), lift(b, height * 0.5), beam, 1.4);
  for (const share of [0, 1]) line(painter, lift(between(a, b, share), FOOTING), lift(between(a, b, share), height), beam, 2);
}

/** Lumber stacked on the ground at a point, and a few stones. */
function lumber(painter: Painter, at: Pt): void {
  for (let plank = 0; plank < 4; plank += 1) {
    const y = at[1] - plank * 2.2;
    polygon(painter, [[at[0] - 12, y], [at[0] + 8, y - 6], [at[0] + 10, y - 5], [at[0] - 10, y + 1]], shade(COLOURS.timber, plank % 2 === 0 ? 0.15 : 0), shade(COLOURS.timber, -0.4));
  }
  for (const [dx, dy] of [[16, 4], [20, 1], [18, -2]] as const) disc(painter, at[0] + dx, at[1] + dy, 2.6, shade(COLOURS.stone, -0.1));
}

/** The timber frame of a building going up, to a height. */
function timberFrame(painter: Painter, c: Corners, height: number): void {
  const post = shade(COLOURS.timber, -0.15);
  for (const corner of [c.n, c.e, c.s, c.w]) line(painter, corner, lift(corner, height), post, 2.4);
  for (const [a, b] of [[c.w, c.s], [c.s, c.e], [c.w, c.n], [c.n, c.e]] as const) {
    for (const share of [0.33, 0.66]) line(painter, between(a, b, share), lift(between(a, b, share), height), post, 1.8);
    line(painter, lift(a, height), lift(b, height), post, 2.2);
    line(painter, lift(a, height * 0.5), lift(b, height * 0.5), post, 1.4);
  }
}

/** Scaffold poles before the two front walls of a building going up, with a plank walk and cross braces. */
function scaffold(painter: Painter, c: Corners, height: number): void {
  const pole = mix(COLOURS.timber, COLOURS.path, 0.5);
  for (const [a, b] of [[c.w, c.s], [c.s, c.e]] as const) {
    const out: Pt = [0, 10];
    const a2: Pt = [a[0] + out[0], a[1] + out[1]];
    const b2: Pt = [b[0] + out[0], b[1] + out[1]];
    for (const share of [0.1, 0.5, 0.9]) line(painter, between(a2, b2, share), lift(between(a2, b2, share), height + 4), pole, 1.4);
    line(painter, lift(a2, height * 0.55), lift(b2, height * 0.55), pole, 2.6);
    line(painter, lift(between(a2, b2, 0.1), 2), lift(between(a2, b2, 0.5), height * 0.55), pole, 1);
    line(painter, lift(between(a2, b2, 0.5), 2), lift(between(a2, b2, 0.9), height * 0.55), pole, 1);
  }
}

/** The pitched roof: shingled slopes, the ridge the length of the building, and a gable at the near end. */
function roofOf(painter: Painter, c: Corners, wall: number, roof: number, colour: string, walls: string): void {
  const ridgeA = lift(between(c.n, c.w), wall + roof);
  const ridgeB = lift(between(c.e, c.s), wall + roof);
  const back = shade(colour, -0.25);
  polygon(painter, [lift(c.n, wall), lift(c.e, wall), ridgeB, ridgeA], back, shade(colour, -0.5));
  polygon(painter, [lift(c.w, wall), lift(c.s, wall), ridgeB, ridgeA], colour, shade(colour, -0.5));
  // Rows of shingles across the near slope.
  for (const share of [0.2, 0.4, 0.6, 0.8]) {
    line(painter, between(lift(c.w, wall), ridgeA, share), between(lift(c.s, wall), ridgeB, share), shade(colour, -0.18), 1);
  }
  line(painter, ridgeA, ridgeB, shade(colour, -0.45), 2.4);
  polygon(painter, [lift(c.s, wall), lift(c.e, wall), ridgeB], shade(walls, 0.08), shade(walls, -0.35));
  // A small round window in the gable.
  const gable = between(between(lift(c.s, wall), lift(c.e, wall)), ridgeB, 0.45);
  disc(painter, gable[0], gable[1], 3, shade(COLOURS.dusk, -0.1));
}

function chimneyOn(painter: Painter, at: [number, number], height: number): void {
  const [x, y] = at;
  polygon(painter, [[x - 4, y + height], [x + 4, y + height], [x + 4, y], [x - 4, y]], shade(COLOURS.stone, -0.05), shade(COLOURS.stone, -0.45));
  polygon(painter, [[x - 5, y], [x + 5, y], [x + 5, y - 3], [x - 5, y - 3]], shade(COLOURS.stone, -0.25), shade(COLOURS.stone, -0.5));
}

/** What hangs on the back walls of a room, by the type of building. */
function backWallThings(painter: Painter, type: string, c: Corners, wall: number): void {
  const nw = (share: number, up: number): [number, number] => lift(between(c.w, c.n, share), up);
  const ne = (share: number, up: number): [number, number] => lift(between(c.n, c.e, share), up);
  const shelf = (at: (share: number, up: number) => [number, number], from: number, to: number, rows: number): void => {
    for (let row = 0; row < rows; row += 1) {
      const up = 10 + row * 11;
      polygon(painter, [at(from, up), at(to, up), at(to, up + 10), at(from, up + 10)], shade(COLOURS.timber, -0.25), shade(COLOURS.timber, -0.5));
      // Books of every colour, or bottles, standing on the shelf.
      for (let item = 0; item < 9; item += 1) {
        const share = from + ((to - from) * (item + 0.5)) / 9;
        const colour = [COLOURS.ember, COLOURS.dusk, COLOURS.moss, COLOURS.lantern, COLOURS.water][(item + row) % 5] ?? COLOURS.ember;
        line(painter, at(share, up + 1), at(share, up + 8 - ((item * 3) % 3)), colour, 2.2);
      }
    }
  };
  switch (type) {
    case 'library':
      shelf(nw, 0.08, 0.92, 4);
      shelf(ne, 0.08, 0.92, 4);
      break;
    case 'tavern':
      shelf(ne, 0.1, 0.6, 2);
      // A hearth with its fire, and a painted board.
      polygon(painter, [nw(0.3, 0), nw(0.55, 0), nw(0.55, 24), nw(0.3, 24)], shade(COLOURS.stone, -0.15), shade(COLOURS.stone, -0.5));
      polygon(painter, [nw(0.35, 2), nw(0.5, 2), nw(0.5, 14), nw(0.35, 14)], shade(COLOURS.ink, 0.1));
      disc(painter, nw(0.42, 6)[0], nw(0.42, 6)[1], 3.4, COLOURS.ember);
      disc(painter, nw(0.42, 7)[0], nw(0.42, 7)[1], 2, COLOURS.lantern);
      polygon(painter, [ne(0.68, 26), ne(0.9, 26), ne(0.9, 38), ne(0.68, 38)], COLOURS.parchment, COLOURS.timber);
      break;
    case 'school':
      polygon(painter, [ne(0.15, 18), ne(0.85, 18), ne(0.85, 40), ne(0.15, 40)], shade(COLOURS.moss, -0.45), COLOURS.timber);
      line(painter, ne(0.25, 32), ne(0.5, 30), COLOURS.parchment, 0.8);
      line(painter, ne(0.25, 26), ne(0.6, 24), COLOURS.parchment, 0.8);
      shelf(nw, 0.15, 0.7, 2);
      break;
    case 'studio':
      for (const [from, colour] of [[0.15, COLOURS.water], [0.55, COLOURS.ember]] as const) {
        polygon(painter, [nw(from, 20), nw(from + 0.25, 20), nw(from + 0.25, 38), nw(from, 38)], COLOURS.parchment, COLOURS.timber);
        disc(painter, nw(from + 0.12, 29)[0], nw(from + 0.12, 29)[1], 4, colour);
      }
      polygon(painter, [ne(0.3, 22), ne(0.7, 22), ne(0.7, 42), ne(0.3, 42)], COLOURS.parchment, COLOURS.timber);
      disc(painter, ne(0.5, 34)[0], ne(0.5, 34)[1], 5, COLOURS.lantern);
      break;
    case 'workshop':
      for (let tool = 0; tool < 6; tool += 1) {
        const share = 0.15 + tool * 0.12;
        line(painter, nw(share, 18), nw(share, 34), tool % 2 === 0 ? COLOURS.timber : shade(COLOURS.stone, -0.3), 2);
      }
      line(painter, ne(0.1, 30), ne(0.9, 30), shade(COLOURS.timber, -0.3), 3);
      break;
    case 'infirmary':
      polygon(painter, [ne(0.4, 26), ne(0.6, 26), ne(0.6, 40), ne(0.4, 40)], COLOURS.parchment, shade(COLOURS.parchment, -0.3));
      line(painter, ne(0.5, 29), ne(0.5, 37), COLOURS.ember, 2);
      line(painter, ne(0.45, 33), ne(0.55, 33), COLOURS.ember, 2);
      shelf(nw, 0.2, 0.8, 2);
      break;
    case 'town_hall':
    case 'house_hall':
      for (const share of [0.2, 0.5, 0.8]) {
        const top = nw(share, wall - 10);
        polygon(painter, [[top[0] - 6, top[1]], [top[0] + 6, top[1] - 3], [top[0] + 6, top[1] + 22], [top[0], top[1] + 28], [top[0] - 6, top[1] + 25]], type === 'town_hall' ? COLOURS.dusk : COLOURS.ember, shade(COLOURS.ink, 0.2));
      }
      polygon(painter, [ne(0.35, 22), ne(0.65, 22), ne(0.65, 44), ne(0.35, 44)], COLOURS.parchment, COLOURS.timber);
      break;
    default:
      // A home: a hearth and a shelf of crockery.
      polygon(painter, [nw(0.35, 0), nw(0.65, 0), nw(0.65, 22), nw(0.35, 22)], shade(COLOURS.stone, -0.15), shade(COLOURS.stone, -0.5));
      disc(painter, nw(0.5, 6)[0], nw(0.5, 6)[1], 3.2, COLOURS.ember);
      shelf(ne, 0.2, 0.7, 1);
      break;
  }
}

/** A building seen inside: the floor, and its two back walls. One looks inside only while it is in use, so its windows are lit. */
function interior(painter: Painter, type: string, c: Corners, shape: Shape, door: Doorway): void {
  const floor = mix(COLOURS.timber, COLOURS.path, 0.55);
  polygon(painter, [c.n, c.e, c.s, c.w], floor, shade(floor, -0.3));
  // Floorboards along the length of the room.
  for (let board = 1; board < 10; board += 1) line(painter, between(c.w, c.s, board / 10), between(c.n, c.e, board / 10), shade(floor, -0.12), 0.8);
  const inside = mix(shape.walls, COLOURS.parchment, 0.35);
  wallFace(painter, c.w, c.n, shape.wall, shade(inside, -0.06), false);
  wallFace(painter, c.n, c.e, shape.wall, shade(inside, -0.16), false);
  // The thickness of the walls, seen from above.
  line(painter, lift(c.w, shape.wall), lift(c.n, shape.wall), shade(shape.walls, -0.2), 3);
  line(painter, lift(c.n, shape.wall), lift(c.e, shape.wall), shade(shape.walls, -0.2), 3);
  if (!byTheDoor(door, 'wn', 0.72, 0.86)) windowIn(painter, { a: c.w, b: c.n, from: 0.72, to: 0.86, bottom: shape.wall * 0.45, top: shape.wall * 0.75 }, COLOURS.lantern);
  if (!byTheDoor(door, 'ne', 0.86, 0.95)) windowIn(painter, { a: c.n, b: c.e, from: 0.86, to: 0.95, bottom: shape.wall * 0.45, top: shape.wall * 0.75 }, COLOURS.lantern);
  backWallThings(painter, type, c, shape.wall);
  if (!facesViewer(door.wall)) backDoorway(painter, c, shape, door);
}

/** A doorway in a back wall of a room, with the day outside showing through it. */
function backDoorway(painter: Painter, c: Corners, shape: Shape, door: Doorway): void {
  const [a, b] = WALL_ENDS[door.wall](c);
  const height = doorHeight(shape);
  opening(painter, { a, b, from: door.share - DOOR_HALF, to: door.share + DOOR_HALF, bottom: -1, top: height + 2 }, shade(COLOURS.timber, -0.2), shade(COLOURS.timber, -0.5));
  opening(painter, { a, b, from: door.share - DOOR_HALF + 0.015, to: door.share + DOOR_HALF - 0.015, bottom: 0, top: height }, mix(COLOURS.moss, COLOURS.parchment, 0.45), shade(COLOURS.timber, -0.5));
}

/** One front wall of a room cut down to a stub: whole, or in two pieces either side of the door. */
function stubWall(painter: Painter, ends: [Pt, Pt], fill: string, edge: string, gap: [number, number] | null): void {
  const [a, b] = ends;
  const pieces: [Pt, Pt][] = gap === null ? [[a, b]] : [[a, between(a, b, gap[0])], [between(a, b, gap[1]), b]];
  for (const [from, to] of pieces) polygon(painter, [from, to, lift(to, STUB), lift(from, STUB)], fill, shade(edge, -0.35));
  // The cut top of the wall.
  for (const [from, to] of pieces) line(painter, lift(from, STUB), lift(to, STUB), shade(edge, 0.2), 3);
}

/** The front walls of a building seen inside, cut down to a stub, with the gap of the door when it is in one of them. */
function frontStub(painter: Painter, c: Corners, shape: Shape, door: Doorway): void {
  const colour = shape.walls;
  const gapIn = (wall: Wall): [number, number] | null => (door.wall === wall ? [door.share - DOOR_ROOM, door.share + DOOR_ROOM] : null);
  stubWall(painter, WALL_ENDS.ws(c), shade(colour, -0.12), colour, gapIn('ws'));
  stubWall(painter, WALL_ENDS.se(c), colour, colour, gapIn('se'));
}

/** The colours a landmark takes: the owning house's, and its canopy's (grey while the place is shut). */
type LandmarkColours = { house: string; canopy: string };
type LandmarkPainter = (painter: Painter, c: Corners, shape: Shape, colours: LandmarkColours) => void;

/** Two stone pillars and the beam between them, with the village's name board. */
function gate(painter: Painter, c: Corners, shape: Shape): void {
  const middle = between(c.n, c.s);
  for (const corner of [c.w, c.e]) {
    const foot = between(corner, middle, 0.25);
    polygon(painter, [[foot[0] - 5, foot[1]], [foot[0] + 5, foot[1]], [foot[0] + 5, foot[1] - shape.wall], [foot[0] - 5, foot[1] - shape.wall]], COLOURS.stone, shade(COLOURS.stone, -0.45));
    polygon(painter, [[foot[0] - 7, foot[1] - shape.wall], [foot[0] + 7, foot[1] - shape.wall], [foot[0] + 5, foot[1] - shape.wall - 5], [foot[0] - 5, foot[1] - shape.wall - 5]], shade(COLOURS.stone, -0.2));
  }
  const left = lift(between(c.w, middle, 0.25), shape.wall - 6);
  const right = lift(between(c.e, middle, 0.25), shape.wall - 6);
  line(painter, left, right, COLOURS.timber, 5);
  polygon(painter, [between(left, right, 0.3), between(left, right, 0.7), lift(between(left, right, 0.7), -9), lift(between(left, right, 0.3), -9)], COLOURS.parchment, COLOURS.timber);
}

/** A striped canopy on four posts over a counter. */
function market(painter: Painter, c: Corners, shape: Shape, colours: LandmarkColours): void {
  const middle = between(c.n, c.s);
  for (const corner of [c.n, c.e, c.s, c.w]) line(painter, corner, lift(corner, shape.wall), COLOURS.timber, 2);
  polygon(painter, [lift(c.w, 6), lift(c.s, 6), lift(c.e, 6), lift(c.e, 10), lift(c.s, 10), lift(c.w, 10)], shade(COLOURS.timber, 0.1), shade(COLOURS.timber, -0.4));
  const peak = lift(middle, shape.wall + shape.roof);
  for (const [a, b, stripe] of [[c.w, c.s, 0], [c.s, c.e, 1]] as const) {
    for (let piece = 0; piece < 4; piece += 1) {
      const from = lift(between(a, b, piece / 4), shape.wall);
      const to = lift(between(a, b, (piece + 1) / 4), shape.wall);
      polygon(painter, [from, to, peak], (piece + stripe) % 2 === 0 ? colours.canopy : COLOURS.parchment, shade(COLOURS.ember, -0.4));
    }
  }
}

/** A haystack, and a scarecrow in the house colour. */
function fields(painter: Painter, c: Corners, _shape: Shape, colours: LandmarkColours): void {
  const middle = between(c.n, c.s);
  painter.beginPath();
  painter.ellipse(c.w[0] * 0.4 + middle[0] * 0.6, middle[1] + 2, 12, 6, 0, 0, Math.PI * 2);
  painter.fillStyle = mix(COLOURS.lantern, COLOURS.path, 0.5);
  painter.fill();
  polygon(painter, [[middle[0] - 16, middle[1] + 2], [middle[0] - 2, middle[1] + 2], [middle[0] - 6, middle[1] - 14], [middle[0] - 12, middle[1] - 14]], mix(COLOURS.lantern, COLOURS.path, 0.4), shade(COLOURS.path, -0.4));
  const pole = [middle[0] + 10, middle[1] + 4] as const;
  line(painter, pole, lift(pole, 26), COLOURS.timber, 2);
  line(painter, lift(pole, 20), [pole[0] + 8, pole[1] - 22], COLOURS.timber, 1.6);
  line(painter, lift(pole, 20), [pole[0] - 8, pole[1] - 18], COLOURS.timber, 1.6);
  polygon(painter, [[pole[0] - 4, pole[1] - 20], [pole[0] + 4, pole[1] - 20], [pole[0] + 3, pole[1] - 8], [pole[0] - 3, pole[1] - 8]], colours.house);
  disc(painter, pole[0], pole[1] - 24, 3, mix(COLOURS.path, COLOURS.parchment, 0.5));
  polygon(painter, [[pole[0] - 5, pole[1] - 26], [pole[0] + 5, pole[1] - 26], [pole[0], pole[1] - 31]], shade(COLOURS.timber, -0.2));
}

/** Any other open ground: a low block of its own walls. */
function lowBlock(painter: Painter, c: Corners, shape: Shape): void {
  polygon(painter, [c.w, c.s, lift(c.s, shape.wall), lift(c.w, shape.wall)], shade(shape.walls, -0.12), shade(shape.walls, -0.35));
  polygon(painter, [c.s, c.e, lift(c.e, shape.wall), lift(c.s, shape.wall)], shape.walls, shade(shape.walls, -0.35));
  polygon(painter, [lift(c.n, shape.wall), lift(c.e, shape.wall), lift(c.s, shape.wall), lift(c.w, shape.wall)], shade(shape.walls, 0.2), shade(shape.walls, -0.35));
}

const LANDMARKS: Readonly<Record<string, LandmarkPainter>> = { gate, market, fields };

/** The landmark of an open-ground place. */
function landmark(painter: Painter, type: string, c: Corners, shape: Shape, colours: LandmarkColours): void {
  (LANDMARKS[type] ?? lowBlock)(painter, c, shape, colours);
}

/** Stage 1 of a building going up: the plot pegged out with string. */
function pegs(painter: Painter, c: Corners): void {
  for (const corner of [c.n, c.e, c.s, c.w]) line(painter, corner, lift(corner, 6), COLOURS.timber, 1.6);
  for (const [a, b] of [[c.n, c.e], [c.e, c.s], [c.s, c.w], [c.w, c.n]] as const) line(painter, lift(a, 4), lift(b, 4), COLOURS.parchment, 0.6);
}

/** Stage 2: the stone foundation and the joists of the floor. */
function foundation(painter: Painter, c: Corners): void {
  polygon(painter, [c.w, c.s, lift(c.s, 6), lift(c.w, 6)], shade(COLOURS.stone, -0.1), shade(COLOURS.stone, -0.45));
  polygon(painter, [c.s, c.e, lift(c.e, 6), lift(c.s, 6)], COLOURS.stone, shade(COLOURS.stone, -0.45));
  polygon(painter, [lift(c.n, 6), lift(c.e, 6), lift(c.s, 6), lift(c.w, 6)], mix(COLOURS.timber, COLOURS.path, 0.5), shade(COLOURS.timber, -0.4));
  for (let joist = 1; joist < 8; joist += 1) line(painter, lift(between(c.w, c.s, joist / 8), 6), lift(between(c.n, c.e, joist / 8), 6), shade(COLOURS.timber, -0.2), 1.2);
}

/** Stage 4: the two front walls, and the rafters of the roof up to its ridge. */
function wallsAndRafters(painter: Painter, c: Corners, shape: Shape): void {
  wallFace(painter, c.w, c.s, shape.wall, shade(shape.walls, -0.12), true);
  wallFace(painter, c.s, c.e, shape.wall, shape.walls, true);
  const ridgeA = lift(between(c.n, c.w), shape.wall + shape.roof);
  const ridgeB = lift(between(c.e, c.s), shape.wall + shape.roof);
  for (const share of [0, 0.25, 0.5, 0.75, 1]) {
    const ridge = between(ridgeA, ridgeB, share);
    line(painter, lift(between(c.w, c.s, share), shape.wall), ridge, COLOURS.timber, 2);
    line(painter, lift(between(c.n, c.e, share), shape.wall), ridge, COLOURS.timber, 2);
  }
  line(painter, ridgeA, ridgeB, COLOURS.timber, 2.4);
}

/** A building going up, at a stage from 1 to 4: each stage drawn on what the stages before it left. */
function construction(painter: Painter, c: Corners, shape: Shape, stage: number): void {
  pegs(painter, c);
  if (stage >= 2) foundation(painter, c);
  if (stage === 3) {
    timberFrame(painter, c, shape.wall);
    scaffold(painter, c, shape.wall);
  }
  if (stage === 4) {
    wallsAndRafters(painter, c, shape);
    timberFrame(painter, c, 0);
    scaffold(painter, c, 0);
  }
  // Lumber waits on the plot until the frame goes up.
  if (stage <= 2) lumber(painter, [c.s[0] + 18, c.s[1] + 4]);
}

/** The windows of the front walls, by wall: where each begins along it, and how wide it is. */
const FRONT_WINDOWS: readonly (readonly [Wall, number, number])[] = [
  ['se', 0.1, 0.14],
  ['se', 0.74, 0.14],
  ['ws', 0.18, 0.18],
  ['ws', 0.62, 0.18],
];

/** A door in a front wall, with its frame and handle; boarded up when the place is shuttered. */
function frontDoor(painter: Painter, c: Corners, shape: Shape, door: Doorway, state: string): void {
  const [a, b] = WALL_ENDS[door.wall](c);
  const height = doorHeight(shape);
  const shut = state === 'closed' || state === 'shuttered';
  opening(painter, { a, b, from: door.share - DOOR_HALF, to: door.share + DOOR_HALF, bottom: FOOTING - 1, top: height + 2 }, shade(COLOURS.timber, -0.2), shade(COLOURS.timber, -0.5));
  opening(painter, { a, b, from: door.share - 0.055, to: door.share + 0.055, bottom: FOOTING, top: height }, shut ? COLOURS.timber : shade(COLOURS.timber, -0.45));
  const handle = between(a, b, door.share + 0.03);
  disc(painter, handle[0], handle[1] - height * 0.45, 0.9, COLOURS.lantern);
  if (state !== 'shuttered') return;
  // Boards across the door.
  const low = between(a, b, door.share - 0.06);
  const high = between(a, b, door.share + 0.06);
  line(painter, lift(low, 4), lift(high, height - 2), COLOURS.ink, 2);
  line(painter, lift(low, height - 2), lift(high, 4), COLOURS.ink, 2);
}

/** The door and the windows of the front walls: lit while the place is open, boarded up when it is shuttered. A door at the back is not seen from outside. */
function doorAndWindows(painter: Painter, c: Corners, shape: Shape, state: string, door: Doorway): void {
  const lit = state === 'open' || state === 'crowded' || state === 'decorated';
  const glass = lit ? COLOURS.lantern : shade(COLOURS.dusk, -0.2);
  const windowGlass = state === 'shuttered' ? COLOURS.timber : glass;
  for (const [wall, from, width] of FRONT_WINDOWS) {
    if (byTheDoor(door, wall, from, from + width)) continue;
    const [a, b] = WALL_ENDS[wall](c);
    windowIn(painter, { a, b, from, to: from + width, bottom: shape.wall * 0.42, top: shape.wall * 0.72 }, windowGlass);
  }
  if (facesViewer(door.wall)) frontDoor(painter, c, shape, door, state);
}

/** Bunting along the eaves, for a festival. */
function bunting(painter: Painter, c: Corners, shape: Shape): void {
  for (let flag = 0; flag < 10; flag += 1) {
    const at = lift(between(c.w, c.s, (flag + 0.5) / 10), shape.wall - 1);
    polygon(painter, [[at[0] - 3, at[1]], [at[0] + 3, at[1]], [at[0], at[1] + 6]], [COLOURS.ember, COLOURS.lantern, COLOURS.water, COLOURS.moss][flag % 4] ?? COLOURS.ember);
  }
}

/** Light and voices spilling from the open door of a crowded place, when the door faces the viewer. */
function spill(painter: Painter, c: Corners, door: Doorway): void {
  if (!facesViewer(door.wall)) return;
  const [a, b] = WALL_ENDS[door.wall](c);
  painter.globalAlpha = 0.5;
  const doorway = between(a, b, door.share);
  painter.beginPath();
  painter.ellipse(doorway[0] + 4, doorway[1] + 5, 12, 4, 0, 0, Math.PI * 2);
  painter.fillStyle = COLOURS.lantern;
  painter.fill();
  painter.globalAlpha = 1;
}

/** What a building generator was asked for: its type, its state, its shape and footprint, and its roof colour. */
type BuildingLook = { type: string; state: string; shape: Shape; c: Corners; footprint: { width: number; height: number }; roofColour: string; door: Doorway };

/** A finished building: its front walls with door and windows, its roof and chimney, its sign, and how its state dresses it. */
function finished(painter: Painter, look: BuildingLook): void {
  const { type, state, shape, c, door } = look;
  // The two walls that face the viewer.
  wallFace(painter, c.w, c.s, shape.wall, shade(shape.walls, -0.12), true);
  wallFace(painter, c.s, c.e, shape.wall, shape.walls, true);
  doorAndWindows(painter, c, shape, state, door);
  roofOf(painter, c, shape.wall, shape.roof, look.roofColour, shape.walls);
  const stack = chimneyTop(type, look.footprint);
  if (stack !== null) chimneyOn(painter, stack, 16);
  // The sign hangs on the right front wall, unless the door is where it would hang.
  const signAt = byTheDoor(door, 'se', 0.22, 0.38) ? between(c.w, c.s, 0.45) : between(c.s, c.e, 0.3);
  sign(painter, type, lift(signAt, shape.wall * 0.62));
  if (state === 'decorated') bunting(painter, c, shape);
  if (state === 'crowded') spill(painter, c, door);
}

/** The construction stage (1 to 4) a state names, or null for a building that stands finished. */
function stageOf(state: string): number | null {
  return state.startsWith('construction') ? Number(state.slice(-1)) : null;
}

/** Draws whatever a building's state calls for: its room, the stub of its front, a landmark, the works, or the building itself. */
function paintBuilding(painter: Painter, look: BuildingLook): void {
  const { type, state, shape, c, door } = look;
  const stage = stageOf(state);
  if (state === 'interior') interior(painter, type, c, shape, door);
  else if (state === 'front') frontStub(painter, c, shape, door);
  else if (!(ROOM_TYPES as readonly string[]).includes(type)) landmark(painter, type, c, shape, { house: look.roofColour, canopy: state === 'closed' || state === 'shuttered' ? COLOURS.stone : COLOURS.ember });
  else if (stage === null) finished(painter, look);
  else construction(painter, c, shape, stage);
}

export const buildingGenerator: Generator = (parts, options): Drawing => {
  const [type = 'home', state = 'open'] = parts;
  const shape = shapeOf(type);
  const { width, height } = options.footprint ?? { width: 2, height: 2 };
  const room = state === 'interior' || state === 'front';
  const roomTop = state === 'front' ? STUB : shape.wall;
  const chimney = shape.chimney ? 18 : 0;
  const top = room ? roomTop : shape.wall + shape.roof + chimney;
  const door = options.door ?? DEFAULT_DOOR;
  // A door is kept whole on its wall, clear of the corners.
  const share = Math.min(DOOR_SHARES.max, Math.max(DOOR_SHARES.min, door.share));
  const look: BuildingLook = { type, state, shape, c: corners(width, height), footprint: { width, height }, roofColour: options.colour ?? DEFAULT_ROOF, door: { wall: door.wall, share } };

  return {
    width: (width + height) * 32 + 8,
    height: (width + height) * 16 + top + 8,
    anchor: { x: height * 32 + 4, y: 16 + top },
    paint: (painter) => {
      painter.save();
      painter.translate(height * 32 + 4, 16 + top);
      paintBuilding(painter, look);
      painter.restore();
    },
  };
};
