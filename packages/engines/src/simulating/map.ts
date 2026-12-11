/**
 * The map (MODELORA.md 5.4): generated from `rules/map.json`, never edited by hand.
 *
 * Walkability is fixed by the rules alone, so the engine and the viewer always agree on paths:
 * water and buildings block; grass, paths, plazas and fields can be walked on. The top rows of
 * every plot are reserved for its buildings, whether or not they have been built yet, and the rest
 * of the plot is a yard.
 */
import type { MapRules, Place, PlaceType, SpotKind, Tile } from '@modelora/contracts';

import { SimulationError, need } from './support.ts';

export type TownSpot = { id: string; kind: SpotKind; x: number; y: number };

export type PlaceGeometry = {
  id: string;
  type: PlaceType;
  x: number;
  y: number;
  width: number;
  height: number;
  form: 'ground' | 'building';
  spots: TownSpot[];
};

export type TownMap = {
  width: number;
  height: number;
  tilesPerMinute: number;
  /** One string per row, one character per tile: g grass, p path, w water, z plaza, f field, o plot, b building. */
  rows: string[];
  /** The fixed places, in the order of the rules file. */
  places: PlaceGeometry[];
  /** Top-left tile of each reserved plot, in the order plots are taken. */
  plots: Tile[];
  /** The main street's centre line, tile by tile, from the gate to the town hall. */
  mainStreet: Tile[];
  /** 1 where a tile can be walked on, indexed `y * width + x`. */
  walkable: Uint8Array;
};

const GROUND_CHAR = { grass: 'g', path: 'p', plaza: 'z', field: 'f' } as const;
const BLOCKED = new Set(['w', 'b']);

type Side = 'north' | 'east' | 'south' | 'west';

/** Every tile on the straight lines between consecutive corner points. */
function tilesAlong(points: readonly (readonly [number, number])[]): Tile[] {
  const tiles: Tile[] = [];
  points.forEach(([x, y], index) => {
    const previous = points[index - 1];
    if (previous === undefined) {
      tiles.push([x, y]);
      return;
    }
    const [fromX, fromY] = previous;
    if (fromX !== x && fromY !== y) throw new SimulationError(`map: street corner ${String(index)} is not in line with the one before it`);
    const steps = Math.abs(x - fromX) + Math.abs(y - fromY);
    for (let step = 1; step <= steps; step += 1) {
      tiles.push([fromX + Math.sign(x - fromX) * step, fromY + Math.sign(y - fromY) * step]);
    }
  });
  return tiles;
}

/**
 * Where the spots of a solid building stand: on the tiles just outside its front, row after row
 * outward, as many rows as the spots need.
 */
export function frontSpots(
  box: { x: number; y: number; width: number; height: number },
  front: Side,
  spots: readonly { id: string; kind: SpotKind }[],
): TownSpot[] {
  const along = front === 'north' || front === 'south' ? box.width : box.height;
  return spots.map((spot, index) => {
    const row = Math.floor(index / along) + 1;
    const column = index % along;
    switch (front) {
      case 'south':
        return { ...spot, x: box.x + column, y: box.y + box.height - 1 + row };
      case 'north':
        return { ...spot, x: box.x + column, y: box.y - row };
      case 'east':
        return { ...spot, x: box.x + box.width - 1 + row, y: box.y + column };
      case 'west':
        return { ...spot, x: box.x - row, y: box.y + column };
    }
  });
}

/** Where the spots of an open place stand: spread evenly over its own tiles, one spot per tile. */
export function groundSpots(
  box: { x: number; y: number; width: number; height: number },
  spots: readonly { id: string; kind: SpotKind }[],
): TownSpot[] {
  const area = box.width * box.height;
  if (spots.length > area) throw new SimulationError(`map: ${String(spots.length)} spots do not fit on ${String(area)} tiles`);
  return spots.map((spot, index) => {
    const tile = Math.floor(((index + 0.5) * area) / spots.length);
    return { ...spot, x: box.x + (tile % box.width), y: box.y + Math.floor(tile / box.width) };
  });
}

/** How many plot rows, from the top, are reserved for buildings. */
function buildingRows(rules: MapRules): number {
  return Math.max(...rules.quarter.map((building) => building.dy + building.height));
}

const cache = new WeakMap<MapRules, TownMap>();

/** Builds the map. The same rules always give the identical map; the result is cached per rules object. */
export function generateMap(rules: MapRules): TownMap {
  const cached = cache.get(rules);
  if (cached !== undefined) return cached;

  const { width, height } = rules;
  const grid: string[][] = Array.from({ length: height }, () => Array.from({ length: width }, () => 'g'));
  const paint = (x: number, y: number, kind: string, what: string): void => {
    const row = grid[y];
    if (row === undefined || x < 0 || x >= width) throw new SimulationError(`map: ${what} lies outside the map at ${String(x)},${String(y)}`);
    row[x] = kind;
  };
  const paintBox = (box: { x: number; y: number; width: number; height: number }, kind: string, what: string): void => {
    for (let y = box.y; y < box.y + box.height; y += 1) for (let x = box.x; x < box.x + box.width; x += 1) paint(x, y, kind, what);
  };

  for (const [x, y, boxWidth, boxHeight] of rules.water) paintBox({ x, y, width: boxWidth, height: boxHeight }, 'w', 'water');

  const mainStreet = tilesAlong(rules.mainStreet.points);
  for (const [x, y] of mainStreet) {
    // The street is widened toward the south and east of its centre line.
    for (let offset = 0; offset < rules.mainStreet.width; offset += 1) {
      if (x + offset < width) paint(x + offset, y, 'p', 'the main street');
      if (y + offset < height) paint(x, y + offset, 'p', 'the main street');
    }
  }
  for (const lane of rules.lanes) for (const [x, y] of tilesAlong(lane)) paint(x, y, 'p', 'a lane');

  const reserved = buildingRows(rules);
  const plots: Tile[] = rules.plots.origins.map(([x, y]) => [x, y]);
  for (const [x, y] of plots) {
    paintBox({ x, y, width: rules.plots.width, height: rules.plots.height }, 'o', 'a plot');
  }

  const places: PlaceGeometry[] = rules.places.map((place) => {
    const box = { x: place.x, y: place.y, width: place.width, height: place.height };
    if (place.form === 'ground') {
      paintBox(box, GROUND_CHAR[place.ground], place.id);
      return { id: place.id, type: place.type, ...box, form: place.form, spots: groundSpots(box, place.spots) };
    }
    paintBox(box, 'b', place.id);
    const spots = frontSpots(box, place.front, place.spots);
    for (const spot of spots) {
      const kind = grid[spot.y]?.[spot.x];
      if (kind === undefined) throw new SimulationError(`map: spot ${spot.id} of ${place.id} lies outside the map`);
      if (kind === 'g') paint(spot.x, spot.y, 'p', place.id);
    }
    return { id: place.id, type: place.type, ...box, form: place.form, spots };
  });

  const walkable = new Uint8Array(width * height);
  grid.forEach((row, y) => {
    row.forEach((kind, x) => {
      walkable[y * width + x] = BLOCKED.has(kind) ? 0 : 1;
    });
  });
  // The building rows of every plot are closed, built or not.
  for (const [plotX, plotY] of plots) {
    for (let y = plotY; y < plotY + reserved; y += 1) for (let x = plotX; x < plotX + rules.plots.width; x += 1) walkable[y * width + x] = 0;
  }

  const map: TownMap = {
    width,
    height,
    tilesPerMinute: rules.tilesPerMinute,
    rows: grid.map((row) => row.join('')),
    places,
    plots,
    mainStreet,
    walkable,
  };
  for (const place of places) {
    for (const spot of place.spots) {
      if (walkable[spot.y * width + spot.x] !== 1) throw new SimulationError(`map: spot ${spot.id} of ${place.id} stands on a tile that cannot be walked on`);
    }
  }
  cache.set(rules, map);
  return map;
}

/** The id of the hall of a house quarter. */
export function hallId(houseId: string): string {
  return `${houseId}-hall`;
}

/** The ids of the buildings of a house quarter, in the order of `rules/map.json` `quarter`. */
export function quarterPlaceIds(rules: MapRules, houseId: string): { id: string; type: 'house_hall' | 'home' }[] {
  let homes = 0;
  return rules.quarter.map((building) => {
    if (building.type === 'house_hall') return { id: hallId(houseId), type: building.type };
    homes += 1;
    return { id: `${houseId}-home-${String(homes)}`, type: building.type };
  });
}

/**
 * The geometry of a place of the village: a fixed place from the map, or a quarter building on its
 * plot. Throws when the place is neither, which would be a bug in the state.
 */
export function placeGeometry(rules: MapRules, map: TownMap, place: Pick<Place, 'id' | 'type' | 'houseId' | 'plotIndex'>): PlaceGeometry {
  if (place.plotIndex === null || place.houseId === null) {
    return need(
      map.places.find((candidate) => candidate.id === place.id),
      `map place "${place.id}"`,
    );
  }
  const [plotX, plotY] = need(map.plots[place.plotIndex], `plot ${String(place.plotIndex)} for "${place.id}"`);
  const index = quarterPlaceIds(rules, place.houseId).findIndex((candidate) => candidate.id === place.id);
  const building = need(rules.quarter[index], `quarter building for "${place.id}"`);
  const box = { x: plotX + building.dx, y: plotY + building.dy, width: building.width, height: building.height };
  return { id: place.id, type: building.type, ...box, form: 'building', spots: frontSpots(box, rules.plots.front, building.spots) };
}

// ---- Path-finding -----------------------------------------------------------------------------

const UNREACHED = 0xffff;
const distanceCache = new WeakMap<TownMap, Map<number, Uint16Array>>();

function tileIndex(map: TownMap, x: number, y: number): number {
  if (x < 0 || y < 0 || x >= map.width || y >= map.height) throw new SimulationError(`tile ${String(x)},${String(y)} lies outside the map`);
  return y * map.width + x;
}

/** Steps from one tile to every tile it can reach, by breadth-first search over the four neighbours. */
export function distancesFrom(map: TownMap, x: number, y: number): Uint16Array {
  const source = tileIndex(map, x, y);
  let perMap = distanceCache.get(map);
  if (perMap === undefined) {
    perMap = new Map();
    distanceCache.set(map, perMap);
  }
  const known = perMap.get(source);
  if (known !== undefined) return known;

  const distances = new Uint16Array(map.width * map.height).fill(UNREACHED);
  const queue = new Int32Array(map.width * map.height);
  let head = 0;
  let tail = 0;
  distances[source] = 0;
  queue[tail++] = source;
  while (head < tail) {
    const current = need(queue[head++], 'queued tile');
    const currentX = current % map.width;
    const next = need(distances[current], 'tile distance') + 1;
    // East, west, south, north: a fixed order.
    const neighbours = [currentX + 1 < map.width ? current + 1 : -1, currentX > 0 ? current - 1 : -1, current + map.width, current - map.width];
    for (const neighbour of neighbours) {
      if (neighbour < 0 || neighbour >= distances.length) continue;
      if (map.walkable[neighbour] !== 1 || distances[neighbour] !== UNREACHED) continue;
      distances[neighbour] = next;
      queue[tail++] = neighbour;
    }
  }
  perMap.set(source, distances);
  return distances;
}

/** Steps along the shortest walk between two tiles. Null when there is no way. */
export function walkDistance(map: TownMap, from: Tile, to: Tile): number | null {
  const steps = need(distancesFrom(map, from[0], from[1])[tileIndex(map, to[0], to[1])], 'tile distance');
  return steps === UNREACHED ? null : steps;
}

/**
 * The shortest walk between two tiles, tile by tile, both ends included. Among equally short walks
 * the same one is always chosen. Throws when there is no way, because every spot must be reachable.
 */
export function shortestPath(map: TownMap, from: Tile, to: Tile): Tile[] {
  // Distances are measured from the destination, so the walk can be read off going downhill.
  const distances = distancesFrom(map, to[0], to[1]);
  let current = tileIndex(map, from[0], from[1]);
  let remaining = need(distances[current], 'tile distance');
  if (remaining === UNREACHED) throw new SimulationError(`no walkable way from ${String(from[0])},${String(from[1])} to ${String(to[0])},${String(to[1])}`);
  const path: Tile[] = [[from[0], from[1]]];
  let heading = 0;
  while (remaining > 0) {
    const x = current % map.width;
    const steps = [x + 1 < map.width ? 1 : 0, x > 0 ? -1 : 0, map.width, -map.width];
    // Keep going straight while that is still a shortest way, so walks have few corners.
    const ordered = heading === 0 ? steps : [heading, ...steps.filter((step) => step !== heading)];
    const step = need(
      ordered.find((candidate) => candidate !== 0 && distances[current + candidate] === remaining - 1),
      'a downhill step on a shortest path',
    );
    current += step;
    heading = step;
    remaining -= 1;
    path.push([current % map.width, Math.floor(current / map.width)]);
  }
  return path;
}

/** A walk reduced to its corners: the start, every turn, and the end. A single tile stays as it is. */
export function corners(path: readonly Tile[]): Tile[] {
  return path.filter((tile, index) => {
    const before = path[index - 1];
    const after = path[index + 1];
    if (before === undefined || after === undefined) return true;
    return (tile[0] - before[0] !== after[0] - tile[0]) || (tile[1] - before[1] !== after[1] - tile[1]);
  });
}

/** Tiles walked along a corner path. */
export function cornerPathSteps(path: readonly Tile[]): number {
  let steps = 0;
  path.forEach((tile, index) => {
    const before = path[index - 1];
    if (before !== undefined) steps += Math.abs(tile[0] - before[0]) + Math.abs(tile[1] - before[1]);
  });
  return steps;
}
