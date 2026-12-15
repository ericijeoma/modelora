/**
 * What stands in the way (D-076): the things the viewer puts on the map, which the engine's paths
 * know nothing of, as circles on the ground; how a walk steps round them; and how someone standing
 * still is kept off them.
 *
 * The engine walks from the middle of a tile to the middle of the next over every walkable tile
 * (MODELORA.md 5.4), and the viewer stands its trees, lanterns, benches, stalls, stage, well,
 * notice boards, headstones and landmarks on the middles of tiles; so walks went straight through
 * them. A walk here keeps its corners and its timing, and only bends to the left or the right,
 * where the way is clear, wherever it would pass through something. What a walk sets out from or
 * goes to is left in its way: whoever walks to a bench sits on it.
 */
import type { Point } from '../iso/projection.ts';

/** Something on the ground that nobody walks through: a circle, in tiles. */
export type Obstacle = { x: number; y: number; r: number };

/** Where a person may not be: inside a building they are not in, or in the water. */
export type Blocked = (point: Point) => boolean;

/** Half the width of a person's feet on the ground, in tiles. */
export const BODY = 0.15;
/** Room to spare between a person and what they pass. */
const MARGIN = 0.05;
/** How far along a walk stepping aside, or back, takes, in tiles. */
const RAMP = 0.5;
/** How far from a walk anything is looked at: as far as a step aside can take it, and more. */
const LOOK_ROUND = 2;
/** How finely a way is looked along for anything in its way, in tiles. */
const SAMPLE = 0.1;

/** The ground each prop stands on, as a radius in tiles: its foot, not its canopy or its sign. */
const FOOTPRINTS: Readonly<Record<string, number>> = {
  'prop.tree': 0.3,
  'prop.lantern': 0.1,
  'prop.banner': 0.1,
  'prop.banner.black': 0.1,
  'prop.noticeboard': 0.3,
  'prop.headstone': 0.15,
  // A counter between two posts.
  'prop.stall': 0.35,
  'prop.well': 0.35,
  'prop.stage': 0.65,
  'prop.bench': 0.3,
};
const FURNITURE = 0.3;
const LANDMARK = 0.45;
/** The posts of the market's open canopy, which people walk under. */
const POST = 0.08;

/** What `obstaclesOf` needs of a thing drawn. */
export type Placed = { kind: string; art: string; at: Point };

/** The ground a thing drawn takes: none for what is walked over or through (the gate, the ground itself, people). */
function footprintOf(item: Placed): Obstacle[] {
  const { x, y } = item.at;
  const prop = FOOTPRINTS[item.art];
  if (prop !== undefined) return [{ x, y, r: prop }];
  if (item.art.startsWith('furn.')) return [{ x, y, r: FURNITURE }];
  if (item.kind !== 'landmark' || item.art.startsWith('building.gate.')) return [];
  // The market's canopy stands on a post at each corner of its tile; the fields' haystack is solid.
  if (item.art.startsWith('building.market.')) return [[-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5]].map(([dx = 0, dy = 0]) => ({ x: x + dx, y: y + dy, r: POST }));
  return [{ x, y, r: LANDMARK }];
}

/** The obstacles among the things drawn: props, the furniture of rooms seen inside, the market's posts and the fields' haystack. */
export function obstaclesOf(items: readonly Placed[]): Obstacle[] {
  return items.flatMap(footprintOf);
}

/** How near the middle of an obstacle a person's own middle may come, with `spare` room to spare. */
export function clearanceOf(obstacle: Obstacle, spare = MARGIN): number {
  return obstacle.r + BODY + spare;
}

const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);
const inside = (point: Point, obstacle: Obstacle, slack = 0): boolean => distance(point, obstacle) < clearanceOf(obstacle) - slack;

/** Whether a person at `point` would stand in anything (with `spare` room to spare): an obstacle, a wall, the water. */
function inTheWay(point: Point, obstacles: readonly Obstacle[], blocked: Blocked, spare: number): boolean {
  // A hair of slack, so that a way laid exactly along an obstacle's edge counts as clear.
  return blocked(point) || obstacles.some((obstacle) => distance(point, obstacle) < clearanceOf(obstacle, spare) - 1e-6);
}

/** Every point of a way, a step apart: what someone walking it passes through. */
function samplesOf(way: readonly Point[]): Point[] {
  const points: Point[] = [];
  for (let index = 1; index < way.length; index += 1) {
    const from = way[index - 1];
    const to = way[index];
    if (from === undefined || to === undefined) continue;
    const steps = Math.max(1, Math.ceil(distance(from, to) / SAMPLE));
    for (let step = 0; step <= steps; step += 1) points.push({ x: from.x + ((to.x - from.x) * step) / steps, y: from.y + ((to.y - from.y) * step) / steps });
  }
  return points;
}

/** Where on a stretch from `a` along `d` (with `n` to its left) a point `along` it and `aside` from it is. */
type Frame = { a: Point; d: Point; n: Point };
const pointIn = (frame: Frame, along: number, aside: number): Point => ({ x: frame.a.x + frame.d.x * along + frame.n.x * aside, y: frame.a.y + frame.d.y * along + frame.n.y * aside });

/** An obstacle as a stretch meets it: how far along, how far to the left, and how near it may be passed. */
type Hit = { along: number; aside: number; clearance: number };

/** The obstacles a stretch of `length` passes through (with `spare` room to spare), in the order it meets them. */
function hitsOn(frame: Frame, length: number, obstacles: readonly Obstacle[], spare: number): Hit[] {
  return obstacles
    .map((obstacle) => {
      const ox = obstacle.x - frame.a.x;
      const oy = obstacle.y - frame.a.y;
      return { along: ox * frame.d.x + oy * frame.d.y, aside: ox * frame.n.x + oy * frame.n.y, clearance: clearanceOf(obstacle, spare) };
    })
    .filter((hit) => Math.abs(hit.aside) < hit.clearance && hit.along > -hit.clearance && hit.along < length + hit.clearance)
    .sort((a, b) => a.along - b.along);
}

/** Obstacles near enough together to be passed in one step aside. */
function groupsOf(hits: readonly Hit[]): Hit[][] {
  const groups: Hit[][] = [];
  for (const hit of hits) {
    const group = groups.at(-1);
    const last = group?.at(-1);
    if (group !== undefined && last !== undefined && hit.along - hit.clearance - RAMP < last.along + last.clearance + RAMP) group.push(hit);
    else groups.push([hit]);
  }
  return groups;
}

/**
 * The ways round a group of obstacles on a stretch: aside to the left or to the right, the nearer
 * first, each as the points of the step aside, the walk past and the step back.
 */
function waysRound(frame: Frame, length: number, group: readonly Hit[]): Point[][] {
  const first = group[0];
  const last = group.at(-1);
  if (first === undefined || last === undefined) return [];
  const left = Math.max(...group.map((hit) => hit.aside + hit.clearance));
  const right = Math.min(...group.map((hit) => hit.aside - hit.clearance));
  const passFrom = Math.max(0, first.along - first.clearance);
  const passTo = Math.min(length, last.along + last.clearance);
  const asides = Math.abs(left) <= Math.abs(right) ? [left, right] : [right, left];
  return asides.map((aside) => [
    pointIn(frame, Math.max(0, passFrom - RAMP), 0),
    pointIn(frame, passFrom, aside),
    pointIn(frame, passTo, aside),
    pointIn(frame, Math.min(length, passTo + RAMP), 0),
  ]);
}

/** The way round a group of obstacles: with room to spare if there is room, else brushing past them. Null when neither side is clear. */
function wayRound(frame: Frame, length: number, group: readonly Hit[], clear: (way: readonly Point[], spare: number) => boolean): Point[] | null {
  for (const spare of [MARGIN, 0]) {
    const tight = group.map((hit) => ({ ...hit, clearance: hit.clearance - MARGIN + spare }));
    // The nearer side if it is clear, else the other.
    const way = waysRound(frame, length, tight).find((candidate) => clear(candidate, spare));
    if (way !== undefined) return way;
  }
  return null;
}

/** The points a stretch walks through after its start, `b` last; `stuck` when something in its way could not be stepped round. */
type Stepped = { points: Point[]; stuck: boolean };

/** The points a stretch from `a` to `b` walks through after `a`, stepping round what is in its way; `b` last. */
function stepAside(a: Point, b: Point, obstacles: readonly Obstacle[], blocked: Blocked): Stepped {
  const length = distance(a, b);
  if (length < 1e-9) return { points: [b], stuck: false };
  const d = { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
  const frame: Frame = { a, d, n: { x: -d.y, y: d.x } };
  const clear = (way: readonly Point[], spare: number): boolean => samplesOf(way).every((point) => !inTheWay(point, obstacles, blocked, spare));
  const points: Point[] = [];
  let stuck = false;
  // Obstacles only brushed in passing need no step aside.
  for (const group of groupsOf(hitsOn(frame, length, obstacles, 0))) {
    const way = wayRound(frame, length, group.map((hit) => ({ ...hit, clearance: hit.clearance + MARGIN })), clear);
    if (way === null) stuck = true;
    else points.push(...way);
  }
  points.push(b);
  // A point the walk is already at adds nothing.
  return { points: points.filter((point, index) => distance(point, points[index - 1] ?? a) > 1e-9), stuck };
}

/** How fine the grid a stuck walk is planned again on is, and how far round its ends it may go, in tiles. */
const CELL = 0.25;
const ROOM_AROUND = 3;
/** The eight ways from a cell to the next, with the length of each in cells. */
const MOVES: readonly (readonly [number, number, number])[] = [
  [1, 0, 1],
  [-1, 0, 1],
  [0, 1, 1],
  [0, -1, 1],
  [1, 1, Math.SQRT2],
  [1, -1, Math.SQRT2],
  [-1, 1, Math.SQRT2],
  [-1, -1, Math.SQRT2],
];

/** The cells of a grid laid over the ground round two points. */
type Grid = { left: number; top: number; width: number; height: number };

function gridRound(a: Point, b: Point): Grid {
  const left = Math.min(a.x, b.x) - ROOM_AROUND;
  const top = Math.min(a.y, b.y) - ROOM_AROUND;
  return { left, top, width: Math.ceil((Math.abs(a.x - b.x) + 2 * ROOM_AROUND) / CELL) + 1, height: Math.ceil((Math.abs(a.y - b.y) + 2 * ROOM_AROUND) / CELL) + 1 };
}

const pointOfCell = (grid: Grid, cell: number): Point => ({ x: grid.left + (cell % grid.width) * CELL, y: grid.top + Math.floor(cell / grid.width) * CELL });
const cellOfPoint = (grid: Grid, point: Point): number => Math.round((point.y - grid.top) / CELL) * grid.width + Math.round((point.x - grid.left) / CELL);

/** A queue that always gives back the cell of least cost first. */
class Cheapest {
  readonly #heap: [number, number][] = [];

  get size(): number {
    return this.#heap.length;
  }

  push(cost: number, cell: number): void {
    const heap = this.#heap;
    heap.push([cost, cell]);
    for (let index = heap.length - 1; index > 0; ) {
      const parent = (index - 1) >> 1;
      const [above, here] = [heap[parent], heap[index]];
      if (above === undefined || here === undefined || above[0] <= here[0]) break;
      [heap[parent], heap[index]] = [here, above];
      index = parent;
    }
  }

  pop(): number {
    const heap = this.#heap;
    const top = heap[0];
    const last = heap.pop();
    if (top === undefined || last === undefined) return -1;
    if (heap.length === 0) return top[1];
    heap[0] = last;
    for (let index = 0; ; ) {
      const [left, right] = [2 * index + 1, 2 * index + 2];
      let least = index;
      if ((heap[left]?.[0] ?? Infinity) < (heap[least]?.[0] ?? Infinity)) least = left;
      if ((heap[right]?.[0] ?? Infinity) < (heap[least]?.[0] ?? Infinity)) least = right;
      const [here, there] = [heap[index], heap[least]];
      if (least === index || here === undefined || there === undefined) break;
      [heap[index], heap[least]] = [there, here];
      index = least;
    }
    return top[1];
  }
}

/** The cells of the cheapest walk from one cell to another over the free cells (A*); null when there is none. */
function cheapestWalk(grid: Grid, from: number, to: number, free: (cell: number) => boolean): number[] | null {
  const cost = new Float64Array(grid.width * grid.height).fill(Infinity);
  const came = new Int32Array(grid.width * grid.height).fill(-1);
  const goal = pointOfCell(grid, to);
  const guess = (cell: number): number => distance(pointOfCell(grid, cell), goal) / CELL;
  const queue = new Cheapest();
  cost[from] = 0;
  queue.push(guess(from), from);
  while (queue.size > 0) {
    const cell = queue.pop();
    if (cell === to) break;
    const [x, y] = [cell % grid.width, Math.floor(cell / grid.width)];
    for (const [dx, dy, step] of MOVES) {
      const [nx, ny] = [x + dx, y + dy];
      const next = ny * grid.width + nx;
      // No cutting a corner past something in the way.
      const open = nx >= 0 && ny >= 0 && nx < grid.width && ny < grid.height && free(next) && free(y * grid.width + nx) && free(ny * grid.width + x);
      const through = (cost[cell] ?? Infinity) + step;
      if (!open || through >= (cost[next] ?? Infinity)) continue;
      cost[next] = through;
      came[next] = cell;
      queue.push(through + guess(next), next);
    }
  }
  if (from !== to && came[to] === -1) return null;
  const cells = [to];
  while ((cells.at(-1) ?? from) !== from) cells.push(came[cells.at(-1) ?? from] ?? from);
  return cells.reverse();
}

/** A way through points with every corner taken out that a straight line can do without. */
function straightened(points: readonly Point[], clearLine: (a: Point, b: Point) => boolean): Point[] {
  const first = points[0];
  if (first === undefined) return [];
  const kept = [first];
  for (let from = 0; from < points.length - 1; ) {
    let to = points.length - 1;
    while (to > from + 1 && !clearLine(points[from] ?? first, points[to] ?? first)) to -= 1;
    kept.push(points[to] ?? first);
    from = to;
  }
  return kept;
}

/**
 * A walk planned again from its start to its end, round everything (D-076), for one whose path is
 * too crowded to step aside from: the cheapest way over a grid a quarter of a tile fine, with room
 * to spare where there is room, then straightened. Null when there is no way at all.
 */
function replanned(start: Point, end: Point, obstacles: readonly Obstacle[], blocked: Blocked): Point[] | null {
  const grid = gridRound(start, end);
  const [from, to] = [cellOfPoint(grid, start), cellOfPoint(grid, end)];
  for (const spare of [MARGIN, 0]) {
    const known = new Map<number, boolean>();
    const free = (cell: number): boolean => {
      if (cell === from || cell === to) return true;
      const seen = known.get(cell);
      if (seen !== undefined) return seen;
      const clear = !inTheWay(pointOfCell(grid, cell), obstacles, blocked, spare);
      known.set(cell, clear);
      return clear;
    };
    const cells = cheapestWalk(grid, from, to, free);
    if (cells === null) continue;
    const points = [start, ...cells.slice(1, -1).map((cell) => pointOfCell(grid, cell)), end];
    return straightened(points, (a, b) => samplesOf([a, b]).every((point) => !inTheWay(point, obstacles, blocked, spare)));
  }
  return null;
}

/** A corner of a walk that is itself inside an obstacle, moved out to its edge where that is clear. */
function clearCorner(corner: Point, obstacles: readonly Obstacle[], blocked: Blocked): Point {
  const obstacle = obstacles.find((candidate) => inside(corner, candidate));
  if (obstacle === undefined) return corner;
  const away = distance(corner, obstacle);
  const ways = away > 1e-9 ? [{ x: (corner.x - obstacle.x) / away, y: (corner.y - obstacle.y) / away }] : [];
  // A corner on the very middle of the obstacle may leave it on any diagonal.
  ways.push(...[[1, 1], [-1, 1], [1, -1], [-1, -1]].map(([dx = 0, dy = 0]) => ({ x: dx / Math.SQRT2, y: dy / Math.SQRT2 })));
  const reach = clearanceOf(obstacle);
  const moved = ways.map((way) => ({ x: obstacle.x + way.x * reach, y: obstacle.y + way.y * reach })).find((point) => !inTheWay(point, obstacles, blocked, MARGIN));
  return moved ?? corner;
}

/** The obstacles within `reach` tiles of a box round some points. */
function nearPoints(points: readonly Point[], obstacles: readonly Obstacle[], reach: number): Obstacle[] {
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  const [minX, maxX, minY, maxY] = [Math.min(...xs) - reach, Math.max(...xs) + reach, Math.min(...ys) - reach, Math.max(...ys) + reach];
  return obstacles.filter((obstacle) => obstacle.x > minX - obstacle.r && obstacle.x < maxX + obstacle.r && obstacle.y > minY - obstacle.r && obstacle.y < maxY + obstacle.r);
}

/**
 * A walk that steps round every obstacle it would pass through: aside to the left or the right where
 * it can, and planned again round everything where its way is too crowded for that. The obstacles
 * at either end of the walk are left in its way, since it sets out from or goes to them.
 */
export function aroundObstacles(way: readonly Point[], obstacles: readonly Obstacle[], blocked: Blocked): Point[] {
  const start = way[0];
  const end = way.at(-1);
  if (start === undefined || end === undefined || way.length < 2) return [...way];
  const others = obstacles.filter((obstacle) => !inside(start, obstacle) && !inside(end, obstacle));
  // Whatever a step aside could bring the walk to is looked at, not only what is on its line.
  const near = nearPoints(way, others, LOOK_ROUND);
  if (!near.some((obstacle) => samplesOf(way).some((point) => inside(point, obstacle)))) return [...way];
  const corners = way.map((point, index) => (index === 0 || index === way.length - 1 ? point : clearCorner(point, near, blocked)));
  let stuck = corners.some((corner, index) => index > 0 && index < corners.length - 1 && near.some((obstacle) => inside(corner, obstacle, MARGIN)));
  const walked: Point[] = [start];
  for (let index = 1; index < corners.length; index += 1) {
    const to = corners[index];
    if (to === undefined) continue;
    const stepped = stepAside(walked.at(-1) ?? start, to, near, blocked);
    stuck ||= stepped.stuck;
    walked.push(...stepped.points);
  }
  if (!stuck) return walked;
  return replanned(start, end, nearPoints([start, end], others, ROOM_AROUND + BODY + MARGIN), blocked) ?? walked;
}

/** The obstacles near a point: those whose clearance could reach it. */
export type Near = (point: Point) => readonly Obstacle[];

/**
 * An index of obstacles by the tile they stand on, so that what is near a point is found without
 * looking at every one (D-077): the scenery of the village and its woods run to hundreds, and
 * whoever stands still is looked at every frame.
 */
export function nearIndex(obstacles: readonly Obstacle[]): Near {
  const reach = Math.max(0, ...obstacles.map((obstacle) => clearanceOf(obstacle)));
  const cells = new Map<number, Obstacle[]>();
  for (const obstacle of obstacles) {
    const key = cellKey(Math.round(obstacle.x), Math.round(obstacle.y));
    const cell = cells.get(key);
    if (cell === undefined) cells.set(key, [obstacle]);
    else cell.push(obstacle);
  }
  // A point and an obstacle each lie within half a tile of their tile's middle: tiles this far apart can be in reach.
  const span = Math.floor(reach + 1);
  return (point) => {
    const [cx, cy] = [Math.round(point.x), Math.round(point.y)];
    const found: Obstacle[] = [];
    for (let dx = -span; dx <= span; dx += 1) {
      for (let dy = -span; dy <= span; dy += 1) {
        const cell = cells.get(cellKey(cx + dx, cy + dy));
        if (cell !== undefined) found.push(...cell);
      }
    }
    return found;
  };
}

/** A tile as one number: maps of a few hundred tiles, with a margin on every side, never collide. */
const cellKey = (x: number, y: number): number => (x + 4096) * 8192 + (y + 4096);

/**
 * Someone standing still: where they are now, and where the script put them (their spot, or their
 * place in a room); null for the townsfolk, who use nothing they stand by.
 */
export type Standing = { at: Point; anchor: Point | null; still: boolean };

/**
 * Moves whoever stands still inside an obstacle out to its edge, unless it is what they came to use
 * (where they meant to stand is on it: a bench, a stall, the stage). Standing against something is
 * fine; standing in it is not, so the room to spare kept by walkers is not asked of them. They are
 * never moved through a wall (`crosses`).
 */
export function standClear(people: readonly Standing[], near: Near, crosses: (from: Point, to: Point) => boolean): void {
  for (const person of people) {
    if (!person.still) continue;
    const { anchor } = person;
    const obstacle = near(person.at).find((candidate) => inside(person.at, candidate, MARGIN + 1e-9) && (anchor === null || distance(anchor, candidate) > candidate.r));
    if (obstacle === undefined) continue;
    const away = distance(person.at, obstacle);
    const from = away > 1e-9 || anchor === null ? person.at : anchor;
    const reach = Math.max(1e-9, distance(from, obstacle));
    const edge = obstacle.r + BODY;
    const out = { x: obstacle.x + ((from.x - obstacle.x) / reach) * edge, y: obstacle.y + ((from.y - obstacle.y) / reach) * edge };
    if (reach > 1e-9 && !crosses(person.at, out)) person.at = out;
  }
}
