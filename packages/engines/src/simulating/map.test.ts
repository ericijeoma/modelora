// S4.2 and S4.3: the map generator and path-finding.
import type { MapRules, Tile } from '@modelora/contracts';
import { foundedVillage, shippedRules } from '@modelora/testkit';
import { describe, expect, it } from 'vitest';

import { cornerPathSteps, corners, distancesFrom, frontSpots, generateMap, groundSpots, hallId, placeGeometry, quarterPlaceIds, shortestPath, walkDistance } from './map.ts';
import type { TownMap } from './map.ts';
import { SimulationError, compareText } from './support.ts';

const rules = shippedRules();
/** A map generated for this test alone, not taken from the cache. */
const fresh = (): TownMap => generateMap(structuredClone(rules.map));

/** A hand-made map: `.` can be walked on, `#` cannot. */
function grid(lines: string[]): TownMap {
  const width = lines[0]?.length ?? 0;
  const walkable = new Uint8Array(width * lines.length);
  lines.forEach((line, y) => line.split('').forEach((kind, x) => (walkable[y * width + x] = kind === '.' ? 1 : 0)));
  return { width, height: lines.length, tilesPerMinute: 10, rows: lines.map((line) => line.replaceAll('.', 'g').replaceAll('#', 'b')), places: [], plots: [], mainStreet: [], walkable };
}

function mapRules(change: (rules: MapRules) => void): MapRules {
  const copy = structuredClone(rules.map);
  change(copy);
  return copy;
}

/** So many gathering spots, numbered from 0. */
function gatherSpots(count: number): { id: string; kind: 'gather' }[] {
  return Array.from({ length: count }, (_spot, index) => ({ id: `gather-${String(index)}`, kind: 'gather' as const }));
}

describe('generateMap (S4.2)', () => {
  it('gives the identical map for the same input, and the same object for the same rules object', () => {
    const map = generateMap(rules.map);
    const again = generateMap(structuredClone(rules.map));
    expect(again).not.toBe(map);
    expect({ ...again, walkable: [...again.walkable] }).toEqual({ ...map, walkable: [...map.walkable] });
    expect(generateMap(rules.map)).toBe(map);
  });

  it('is a 64 by 64 grid of known tile kinds', () => {
    const map = fresh();
    expect(map.rows).toHaveLength(64);
    for (const row of map.rows) expect(row).toMatch(/^[gpwzfob]{64}$/);
    expect(map.walkable).toHaveLength(64 * 64);
    expect(map.tilesPerMinute).toBe(10);
  });

  it('has the thirteen fixed places of Section 5.4', () => {
    const map = fresh();
    expect(map.places.map((place) => place.type).sort(compareText)).toEqual(
      ['fields', 'gate', 'graveyard', 'infirmary', 'library', 'main_street', 'market', 'school', 'square', 'studio', 'tavern', 'town_hall', 'workshop'].sort(compareText),
    );
  });

  it('runs the main street from the gate in the south-west to the town hall in the north-east', () => {
    const map = fresh();
    const gate = map.places.find((place) => place.type === 'gate');
    const hall = map.places.find((place) => place.type === 'town_hall');
    const [first, last] = [map.mainStreet[0], map.mainStreet.at(-1)];
    expect(first).toEqual([5, 59]);
    expect(last).toEqual([50, 9]);
    expect(first![1]).toBe(gate!.y - 1);
    expect(last![1]).toBeLessThan(first![1]);
    expect(last![0]).toBeGreaterThan(first![0]);
    expect(Math.abs(last![1] - (hall!.y + hall!.height))).toBeLessThanOrEqual(4);
    for (const [x, y] of map.mainStreet) expect(map.rows[y]?.[x]).toMatch(/[pz]/);
    // Consecutive tiles of the centre line touch.
    map.mainStreet.forEach(([x, y], index) => {
      const before = map.mainStreet[index - 1];
      if (before !== undefined) expect(Math.abs(x - before[0]) + Math.abs(y - before[1])).toBe(1);
    });
  });

  it('puts every spot on a walkable tile inside the map, no two spots of a place on one tile', () => {
    const map = fresh();
    for (const place of map.places) {
      const tiles = new Set(place.spots.map((spot) => `${String(spot.x)},${String(spot.y)}`));
      expect(tiles.size).toBe(place.spots.length);
      for (const spot of place.spots) expect(map.walkable[spot.y * map.width + spot.x]).toBe(1);
    }
  });

  it('blocks water and buildings, and the building rows of every plot, but not its yard', () => {
    const map = fresh();
    expect(map.rows[10]?.[0]).toBe('w');
    expect(walkDistance(map, [5, 59], [0, 10])).toBeNull();
    const tavern = map.places.find((place) => place.id === 'tavern');
    expect(map.rows[tavern!.y]?.[tavern!.x]).toBe('b');
    expect(map.walkable[tavern!.y * map.width + tavern!.x]).toBe(0);
    const [plotX, plotY] = map.plots[0]!;
    expect(map.rows[plotY]?.[plotX]).toBe('o');
    expect(map.walkable[plotY * map.width + plotX]).toBe(0);
    expect(map.walkable[(plotY + 1) * map.width + plotX + 6]).toBe(0);
    expect(map.walkable[(plotY + 2) * map.width + plotX]).toBe(1);
    expect(map.walkable[(plotY + 4) * map.width + plotX + 6]).toBe(1);
  });

  it('makes every spot reachable from the gate: the fixed places and the quarter of every plot', () => {
    const map = fresh();
    const gate = map.places.find((place) => place.type === 'gate')!.spots.find((spot) => spot.kind === 'entrance')!;
    const from: Tile = [gate.x, gate.y];
    let spots = 0;
    for (const place of map.places) {
      for (const spot of place.spots) {
        expect(walkDistance(map, from, [spot.x, spot.y]), `${place.id}/${spot.id}`).not.toBeNull();
        spots += 1;
      }
    }
    map.plots.forEach((_plot, plotIndex) => {
      for (const building of quarterPlaceIds(rules.map, 'h')) {
        const geometry = placeGeometry(rules.map, map, { id: building.id, type: building.type, houseId: 'h', plotIndex });
        for (const spot of geometry.spots) {
          expect(walkDistance(map, from, [spot.x, spot.y]), `plot ${String(plotIndex)} ${building.id}/${spot.id}`).not.toBeNull();
          spots += 1;
        }
      }
    });
    expect(spots).toBeGreaterThan(500);
  });

  it('leaves at least 12 empty plots at founding', () => {
    const map = fresh();
    expect(map.plots).toHaveLength(34);
    const village = foundedVillage(35);
    const taken = Object.values(village.houses).filter((house) => house.plotIndex !== null).length;
    expect(taken).toBeGreaterThan(0);
    expect(map.plots.length - taken).toBeGreaterThanOrEqual(12);
  });

  it('fails loudly on rules it cannot build', () => {
    expect(() => generateMap(mapRules((bad) => (bad.lanes = [[[1, 40], [3, 44]]])))).toThrow('is not in line with');
    expect(() => generateMap(mapRules((bad) => (bad.water = [[60, 60, 10, 2]])))).toThrow(SimulationError);
    expect(() => generateMap(mapRules((bad) => (bad.places[1]!.spots = gatherSpots(21))))).toThrow('21 spots do not fit on 20 tiles');
    // A building pushed against the edge has nowhere to put the spots along its front.
    expect(() => generateMap(mapRules((bad) => Object.assign(bad.places[4]!, { x: 30, y: 60, front: 'south' })))).toThrow('lies outside the map');
    // A spot that lands in the water cannot be stood on.
    expect(() => generateMap(mapRules((bad) => Object.assign(bad.places[4]!, { x: 51, y: 40, front: 'east' })))).toThrow('cannot be walked on');
  });

  it('paints a lane as path', () => {
    const map = fresh();
    const withLane = generateMap(mapRules((changed) => (changed.lanes = [[[30, 62], [33, 62]]])));
    expect(withLane.rows[62]?.slice(30, 34)).toBe('pppp');
    expect(map.rows[62]?.slice(30, 34)).toBe('gggg');
  });
});

describe('spots', () => {
  const box = { x: 10, y: 20, width: 3, height: 2 };
  const five = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id, kind: 'seat' as const }));

  it('lines the spots of a building up outside its front, row after row', () => {
    expect(frontSpots(box, 'south', five).map((spot) => [spot.x, spot.y])).toEqual([[10, 22], [11, 22], [12, 22], [10, 23], [11, 23]]);
    expect(frontSpots(box, 'north', five).map((spot) => [spot.x, spot.y])).toEqual([[10, 19], [11, 19], [12, 19], [10, 18], [11, 18]]);
    expect(frontSpots(box, 'east', five).map((spot) => [spot.x, spot.y])).toEqual([[13, 20], [13, 21], [14, 20], [14, 21], [15, 20]]);
    expect(frontSpots(box, 'west', five).map((spot) => [spot.x, spot.y])).toEqual([[9, 20], [9, 21], [8, 20], [8, 21], [7, 20]]);
    expect(frontSpots(box, 'south', five)[4]).toEqual({ id: 'e', kind: 'seat', x: 11, y: 23 });
  });

  it('spreads the spots of an open place evenly over its own tiles', () => {
    const spread = groundSpots(box, five.slice(0, 3));
    expect(spread.map((spot) => [spot.x, spot.y])).toEqual([[11, 20], [10, 21], [12, 21]]);
    expect(groundSpots(box, [...five, { id: 'f', kind: 'seat' }])).toHaveLength(6);
    expect(() => groundSpots(box, [...five, ...five])).toThrow('10 spots do not fit on 6 tiles');
  });

  it('names and places the buildings of a house quarter on its plot', () => {
    const map = fresh();
    expect(hallId('oakhouse')).toBe('oakhouse-hall');
    expect(quarterPlaceIds(rules.map, 'oakhouse')).toEqual([
      { id: 'oakhouse-hall', type: 'house_hall' },
      { id: 'oakhouse-home-1', type: 'home' },
      { id: 'oakhouse-home-2', type: 'home' },
    ]);
    const [plotX, plotY] = map.plots[3]!;
    const home = placeGeometry(rules.map, map, { id: 'oakhouse-home-2', type: 'home', houseId: 'oakhouse', plotIndex: 3 });
    expect(home).toMatchObject({ id: 'oakhouse-home-2', type: 'home', x: plotX + 5, y: plotY, width: 2, height: 2, form: 'building' });
    expect(home.spots.map((spot) => [spot.id, spot.x, spot.y])).toEqual([
      ['bed-1', plotX + 5, plotY + 2],
      ['bed-2', plotX + 6, plotY + 2],
      ['bed-3', plotX + 5, plotY + 3],
      ['bed-4', plotX + 6, plotY + 3],
    ]);
    expect(placeGeometry(rules.map, map, { id: 'square', type: 'square', houseId: null, plotIndex: null })).toBe(map.places.find((place) => place.id === 'square'));
    expect(() => placeGeometry(rules.map, map, { id: 'nowhere', type: 'square', houseId: null, plotIndex: null })).toThrow('missing map place "nowhere"');
    expect(() => placeGeometry(rules.map, map, { id: 'oakhouse-hall', type: 'house_hall', houseId: 'oakhouse', plotIndex: 99 })).toThrow('missing plot 99');
    expect(() => placeGeometry(rules.map, map, { id: 'oakhouse-shed', type: 'home', houseId: 'oakhouse', plotIndex: 0 })).toThrow('missing quarter building');
  });
});

describe('path-finding (S4.3)', () => {
  const open = grid(['.....', '.....', '.....', '.....', '.....']);
  const walled = grid(['.....', '.###.', '.#...', '.#.#.', '...#.']);
  const split = grid(['..#..', '..#..', '..#..']);

  it('finds the straight way on open ground', () => {
    expect(walkDistance(open, [0, 0], [4, 0])).toBe(4);
    expect(shortestPath(open, [0, 0], [4, 0])).toEqual([[0, 0], [1, 0], [2, 0], [3, 0], [4, 0]]);
    expect(shortestPath(open, [2, 4], [2, 1])).toEqual([[2, 4], [2, 3], [2, 2], [2, 1]]);
    expect(walkDistance(open, [0, 0], [4, 4])).toBe(8);
  });

  it('walks around walls by the shortest way', () => {
    expect(walkDistance(walled, [0, 4], [4, 4])).toBe(8);
    expect(shortestPath(walled, [0, 4], [4, 4])).toEqual([[0, 4], [1, 4], [2, 4], [2, 3], [2, 2], [3, 2], [4, 2], [4, 3], [4, 4]]);
    expect(walkDistance(walled, [2, 3], [0, 0])).toBe(7);
  });

  it('gives a path whose tiles touch, start and end included, as long as the distance', () => {
    for (const [from, to] of [[[0, 4], [4, 0]], [[2, 2], [0, 2]], [[4, 4], [0, 0]]] as [Tile, Tile][]) {
      const path = shortestPath(walled, from, to);
      expect(path[0]).toEqual(from);
      expect(path.at(-1)).toEqual(to);
      expect(path.length - 1).toBe(walkDistance(walled, from, to));
      path.forEach(([x, y], index) => {
        expect(walled.walkable[y * walled.width + x]).toBe(1);
        const before = path[index - 1];
        if (before !== undefined) expect(Math.abs(x - before[0]) + Math.abs(y - before[1])).toBe(1);
      });
    }
  });

  it('always takes the same one of several equally short ways, with as few turns as it can', () => {
    const path = shortestPath(open, [0, 0], [4, 4]);
    expect(path).toEqual(shortestPath(open, [0, 0], [4, 4]));
    expect(corners(path)).toHaveLength(3);
    expect(corners(shortestPath(open, [4, 4], [1, 2]))).toHaveLength(3);
  });

  it('stays put when asked to go nowhere', () => {
    expect(walkDistance(open, [3, 3], [3, 3])).toBe(0);
    expect(shortestPath(open, [3, 3], [3, 3])).toEqual([[3, 3]]);
    expect(corners([[3, 3]])).toEqual([[3, 3]]);
    expect(cornerPathSteps([[3, 3]])).toBe(0);
    expect(cornerPathSteps([])).toBe(0);
  });

  it('says there is no way when there is none', () => {
    expect(walkDistance(split, [0, 0], [4, 2])).toBeNull();
    expect(() => shortestPath(split, [0, 0], [4, 2])).toThrow('no walkable way from 0,0 to 4,2');
    expect(walkDistance(split, [0, 0], [1, 2])).toBe(3);
  });

  it('does not wrap around the edges of the map', () => {
    // Without the edge check, tile (4,0) and tile (0,1) would be neighbours in the flat array.
    const rows = grid(['.....', '####.', '.....']);
    expect(walkDistance(rows, [0, 0], [0, 2])).toBe(10);
    const columns = grid(['.#.', '.#.', '.#.']);
    expect(walkDistance(columns, [0, 0], [2, 0])).toBeNull();
    expect(walkDistance(columns, [0, 2], [2, 0])).toBeNull();
  });

  it('refuses tiles outside the map', () => {
    expect(() => walkDistance(open, [0, 0], [5, 0])).toThrow('tile 5,0 lies outside the map');
    expect(() => distancesFrom(open, -1, 0)).toThrow(SimulationError);
    expect(() => distancesFrom(open, 0, 5)).toThrow(SimulationError);
    expect(() => distancesFrom(open, 0, -1)).toThrow(SimulationError);
  });

  it('measures every reachable tile from a source, and remembers the answer', () => {
    const distances = distancesFrom(walled, 0, 0);
    expect(distances).toBe(distancesFrom(walled, 0, 0));
    expect(distances[0]).toBe(0);
    expect(distances[4 * 5 + 4]).toBe(8);
    expect(distances[1 * 5 + 1]).toBe(0xffff);
  });

  it('reduces a walk to its corners, and the corners add up to the same number of tiles', () => {
    const path = shortestPath(walled, [0, 4], [4, 4]);
    expect(corners(path)).toEqual([[0, 4], [2, 4], [2, 2], [4, 2], [4, 4]]);
    expect(cornerPathSteps(corners(path))).toBe(path.length - 1);
    expect(corners([[0, 0], [1, 0]])).toEqual([[0, 0], [1, 0]]);
    expect(corners([[0, 0], [0, 1], [0, 2], [1, 2]])).toEqual([[0, 0], [0, 2], [1, 2]]);
  });

  it('takes path length divided by 10 tiles per minute to walk', () => {
    const map = fresh();
    const gate = map.places.find((place) => place.type === 'gate')!.spots[0]!;
    const stage = map.places.find((place) => place.type === 'square')!.spots[0]!;
    const steps = walkDistance(map, [gate.x, gate.y], [stage.x, stage.y]);
    expect(steps).toBeGreaterThan(30);
    expect(cornerPathSteps(corners(shortestPath(map, [gate.x, gate.y], [stage.x, stage.y]))) / map.tilesPerMinute).toBe(steps! / 10);
  });
});
