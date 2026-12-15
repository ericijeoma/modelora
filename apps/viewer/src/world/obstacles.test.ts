// D-076: nobody walks or stands through what stands on the ground.
import { describe, expect, it } from 'vitest';

import type { Point } from '../iso/projection.ts';
import { BODY, aroundObstacles, clearanceOf, nearIndex, obstaclesOf, standClear, type Blocked, type Obstacle } from './obstacles.ts';

const tree = (x: number, y: number): Obstacle => ({ x, y, r: 0.3 });
const open: Blocked = () => false;

/** Every point of a way, a twentieth of a tile apart. */
function walked(way: readonly Point[]): Point[] {
  const points: Point[] = [];
  for (let index = 1; index < way.length; index += 1) {
    const [from, to] = [way[index - 1], way[index]];
    if (from === undefined || to === undefined) continue;
    const steps = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) * 20));
    for (let step = 0; step <= steps; step += 1) points.push({ x: from.x + ((to.x - from.x) * step) / steps, y: from.y + ((to.y - from.y) * step) / steps });
  }
  return points;
}

/** How near a way comes to an obstacle's middle, less what a body needs: below 0, someone walked into it. */
const spare = (way: readonly Point[], obstacle: Obstacle): number => Math.min(...walked(way).map((point) => Math.hypot(point.x - obstacle.x, point.y - obstacle.y))) - (obstacle.r + BODY);

describe('what stands in the way (D-076)', () => {
  it('takes the foot of each thing drawn, and nothing for what is walked through', () => {
    const at = { x: 4, y: 5 };
    expect(obstaclesOf([{ kind: 'prop', art: 'prop.tree', at }])).toEqual([{ x: 4, y: 5, r: 0.3 }]);
    expect(obstaclesOf([{ kind: 'prop', art: 'prop.stall', at }])).toEqual([{ x: 4, y: 5, r: 0.35 }]);
    expect(obstaclesOf([{ kind: 'prop', art: 'furn.table', at }])).toEqual([{ x: 4, y: 5, r: 0.3 }]);
    expect(obstaclesOf([{ kind: 'landmark', art: 'building.fields.open', at }])).toEqual([{ x: 4, y: 5, r: 0.45 }]);
    // The market's canopy is walked under: only its four posts stand in the way.
    expect(obstaclesOf([{ kind: 'landmark', art: 'building.market.open', at }]).map((post) => [post.x, post.y])).toEqual([[3.5, 4.5], [4.5, 4.5], [3.5, 5.5], [4.5, 5.5]]);
    // The gate is walked through; buildings, people and the ground are not obstacles here.
    for (const [kind, art] of [['landmark', 'building.gate.open'], ['building', 'building.tavern.open'], ['citizen', 'char.0.walk.se.0'], ['tile', 'tile.grass.0']]) expect(obstaclesOf([{ kind: kind ?? '', art: art ?? '', at }])).toEqual([]);
  });

  it('steps round a tree on its way, to one side and back, and keeps its ends and its other corners', () => {
    const way = [{ x: 0, y: 5 }, { x: 10, y: 5 }, { x: 10, y: 9 }];
    const round = aroundObstacles(way, [tree(4, 5)], open);
    expect(spare(way, tree(4, 5))).toBeLessThan(0);
    expect(spare(round, tree(4, 5))).toBeGreaterThanOrEqual(0);
    expect(round[0]).toEqual(way[0]);
    expect(round.at(-1)).toEqual(way.at(-1));
    expect(round).toContainEqual({ x: 10, y: 5 });
    // It goes back to its line: past the tree it walks where it walked before.
    expect(walked(round).filter((point) => point.x > 5.5 && point.x < 9.5).every((point) => Math.abs(point.y - 5) < 1e-9)).toBe(true);
  });

  it('passes a tree off its line on the side away from it', () => {
    const above = aroundObstacles([{ x: 0, y: 5 }, { x: 10, y: 5 }], [tree(4, 4.8)], open);
    const below = aroundObstacles([{ x: 0, y: 5 }, { x: 10, y: 5 }], [tree(4, 5.2)], open);
    expect(Math.max(...walked(above).map((point) => point.y))).toBeGreaterThan(5);
    expect(Math.min(...walked(below).map((point) => point.y))).toBeLessThan(5);
  });

  it('takes the other side when the nearer one is walled or in the water', () => {
    const wall: Blocked = (point) => point.y > 5.05;
    const round = aroundObstacles([{ x: 0, y: 5 }, { x: 10, y: 5 }], [tree(4, 5.2)], wall);
    expect(spare(round, tree(4, 5.2))).toBeGreaterThanOrEqual(0);
    expect(walked(round).every((point) => !wall(point))).toBe(true);
  });

  it('leaves in its way what it sets out from or goes to: whoever walks to a bench sits on it', () => {
    const bench = { x: 10, y: 5, r: 0.3 };
    const way = [{ x: 0, y: 5 }, { x: 10, y: 5 }];
    expect(aroundObstacles(way, [bench], open)).toEqual(way);
    expect(aroundObstacles([...way].reverse(), [bench], open)).toEqual([...way].reverse());
  });

  it('moves a corner that stands in something out of it first', () => {
    const way = [{ x: 0, y: 5 }, { x: 6, y: 5 }, { x: 6, y: 10 }];
    const round = aroundObstacles(way, [tree(6, 5)], open);
    expect(spare(round, tree(6, 5))).toBeGreaterThanOrEqual(0);
    expect(round.at(-1)).toEqual({ x: 6, y: 10 });
  });

  it('plans a way again round a crowd it cannot step aside from, and keeps clear of every one', () => {
    // A row of stalls across the way, a tile apart: no step aside clears them all.
    const stalls = [3, 4, 5, 6, 7].map((y) => ({ x: 5, y, r: 0.35 }));
    const way = [{ x: 0, y: 5 }, { x: 10, y: 5 }];
    const round = aroundObstacles(way, stalls, open);
    for (const stall of stalls) expect(spare(round, stall), JSON.stringify(stall)).toBeGreaterThanOrEqual(-1e-6);
    expect(round[0]).toEqual(way[0]);
    expect(round.at(-1)).toEqual(way.at(-1));
  });

  it('walks on as it was when there is no way round at all', () => {
    // A wall right across the map, with a tree on the way.
    const across: Blocked = (point) => Math.abs(point.x - 5) < 0.6 && Math.abs(point.y - 5) > 0.05;
    const way = [{ x: 0, y: 5 }, { x: 10, y: 5 }];
    expect(aroundObstacles(way, [tree(5, 5)], across)).toEqual(way);
  });

  it('leaves a way with nothing in it as it is', () => {
    const way = [{ x: 0, y: 5 }, { x: 10, y: 5 }];
    expect(aroundObstacles(way, [tree(4, 7)], open)).toEqual(way);
    expect(aroundObstacles(way, [], open)).toEqual(way);
    expect(aroundObstacles([{ x: 1, y: 1 }], [tree(1, 1)], open)).toEqual([{ x: 1, y: 1 }]);
  });

  it('keeps whoever stands still out of what they have not come to use, touching it at most', () => {
    const well = { x: 5, y: 5, r: 0.35 };
    const folk = { at: { x: 5.1, y: 5 }, anchor: null, still: true };
    const user = { at: { x: 5, y: 5 }, anchor: { x: 5, y: 5 }, still: true };
    const passer = { at: { x: 5.1, y: 5 }, anchor: { x: 5.1, y: 5 }, still: false };
    const leaning = { at: { x: 5, y: 5.5 }, anchor: { x: 5, y: 5.5 }, still: true };
    standClear([folk, user, passer, leaning], nearIndex([well]), () => false);
    expect(Math.hypot(folk.at.x - 5, folk.at.y - 5)).toBeCloseTo(well.r + BODY, 9);
    // Moved straight out, the way they already stood from it.
    expect(folk.at.y).toBeCloseTo(5, 9);
    expect(user.at).toEqual({ x: 5, y: 5 });
    expect(passer.at).toEqual({ x: 5.1, y: 5 });
    // Standing against it is standing, not standing in it.
    expect(leaning.at).toEqual({ x: 5, y: 5.5 });
  });

  it('never moves anyone through a wall to keep them clear', () => {
    const person = { at: { x: 5.1, y: 5 }, anchor: null, still: true };
    standClear([person], nearIndex([{ x: 5, y: 5, r: 0.35 }]), () => true);
    expect(person.at).toEqual({ x: 5.1, y: 5 });
  });

  it('finds every obstacle near a point that could reach it, and none far off', () => {
    const obstacles = [tree(5, 5), { x: 6.4, y: 5, r: 0.65 }, tree(9, 9), tree(-3, 2)];
    const near = nearIndex(obstacles);
    const reaching = (point: Point): Obstacle[] => obstacles.filter((obstacle) => Math.hypot(point.x - obstacle.x, point.y - obstacle.y) < clearanceOf(obstacle));
    for (const point of [{ x: 5.3, y: 5.2 }, { x: 5.6, y: 4.6 }, { x: 9, y: 8.4 }, { x: -2.6, y: 2 }, { x: 20, y: 20 }]) {
      for (const obstacle of reaching(point)) expect(near(point), JSON.stringify(point)).toContainEqual(obstacle);
    }
    expect(near({ x: 20, y: 20 })).toEqual([]);
    expect(nearIndex([])({ x: 0, y: 0 })).toEqual([]);
  });

  it('asks walkers for room to spare, beyond what a body needs', () => {
    expect(clearanceOf(tree(0, 0))).toBeGreaterThan(0.3 + BODY);
    expect(clearanceOf(tree(0, 0), 0)).toBeCloseTo(0.3 + BODY, 9);
  });
});
