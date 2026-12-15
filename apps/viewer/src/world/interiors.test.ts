// HG-3: scenes inside the buildings. Which places have a room, what is in it, and the way in.
import { describe, expect, it } from 'vitest';

import { ROOM_TYPES } from '../art/keys.ts';
import type { Point } from '../iso/projection.ts';
import { DOOR_SHARES, type Wall } from '../art/painter.ts';
import { DOORWAY_MINUTES, doorwayOf, inwardShare, isRoomType, onFloor, roomOf, thresholdOf, wayIn, type Room, type RoomPlace } from './interiors.ts';

const place = (type: string, over: Partial<RoomPlace> = {}): RoomPlace => ({
  id: `${type}-1`,
  type: type as RoomPlace['type'],
  state: 'open',
  geometry: {
    x: 10,
    y: 20,
    width: 6,
    height: 4,
    form: 'building',
    spots: [
      { id: 'entrance', kind: 'entrance', x: 10, y: 24 },
      { id: 'work-1', kind: 'work', x: 11, y: 24 },
      { id: 'seat-1', kind: 'seat', x: 12, y: 24 },
      { id: 'seat-2', kind: 'seat', x: 13, y: 24 },
      { id: 'stage', kind: 'stage', x: 14, y: 24 },
      { id: 'gather-1', kind: 'gather', x: 15, y: 25 },
    ],
  },
  ...over,
});

describe('rooms (HG-3)', () => {
  it('gives a room to every finished building, and none to open ground or a building going up', () => {
    for (const type of ROOM_TYPES) expect(roomOf(place(type)), type).not.toBeNull();
    expect(isRoomType('market')).toBe(false);
    expect(roomOf(place('market'))).toBeNull();
    expect(roomOf(place('tavern', { geometry: { ...place('tavern').geometry, form: 'ground' } }))).toBeNull();
    expect(roomOf(place('home', { state: 'construction3' }))).toBeNull();
  });

  it('furnishes a room by its type, and keeps every place to stand on its floor', () => {
    const tavern = roomOf(place('tavern'));
    const library = roomOf(place('library'));
    if (tavern === null || library === null) throw new Error('no room');
    expect(new Set(tavern.furniture.map((piece) => piece.name))).toEqual(new Set(['table', 'counter', 'barrel']));
    expect(new Set(library.furniture.map((piece) => piece.name))).toEqual(new Set(['desk', 'chest']));
    for (const piece of tavern.furniture) expect(onFloor(tavern, piece.at), JSON.stringify(piece)).toBe(true);
    for (const slot of tavern.slots) expect(onFloor(tavern, slot), JSON.stringify(slot)).toBe(true);
    expect(onFloor(tavern, tavern.door)).toBe(true);
    expect(onFloor(tavern, tavern.outside)).toBe(false);
    // The entrance is at the corner of the front wall: the door is as near it as a whole door can be.
    expect(tavern.doorway).toEqual({ wall: 'ws', share: DOOR_SHARES.min });
    expect(tavern.outside.x).toBeCloseTo(10.28, 9);
    expect(tavern.outside.y).toBeCloseTo(23.9, 9);
  });

  it('takes the work, the seats and the stage indoors, and leaves the entrance and the gathering outside', () => {
    const room = roomOf(place('school'));
    if (room === null) throw new Error('no room');
    expect([...room.indoor.keys()]).toEqual(['work-1', 'seat-1', 'seat-2', 'stage']);
    // Each leads to its own place inside while there are places enough.
    expect(new Set([...room.indoor.values()].map((slot) => `${String(slot.x)},${String(slot.y)}`)).size).toBe(4);
  });

  it('even a one-tile building has a room with a place in it', () => {
    const room = roomOf(place('home', { geometry: { ...place('home').geometry, width: 1, height: 1, spots: [{ id: 'bed-1', kind: 'bed', x: 10, y: 21 }] } }));
    expect(room?.slots.length).toBeGreaterThan(0);
    expect(room?.indoor.get('bed-1')).toBeDefined();
    // With no entrance, the door is in the middle of the left front wall.
    expect(room?.doorway).toEqual({ wall: 'ws', share: 0.5 });
    expect(room?.outside.x).toBeCloseTo(10, 9);
    expect(room?.outside.y).toBeCloseTo(20.9, 9);
  });
});

/** What is wrong with where people stand in a room: a place off the floor, or one on a piece of furniture where there is floor to spare. */
function standingFaults(room: Room, label: string): string[] {
  const faults = room.slots.filter((slot) => !onFloor(room, slot)).map((slot) => `${label}: ${JSON.stringify(slot)} off the floor`);
  if (room.footprint.width * room.footprint.height === 1) return faults;
  for (const slot of room.slots) {
    const on = room.furniture.filter((piece) => Math.hypot(slot.x - piece.at.x, slot.y - piece.at.y) < 0.45 - 1e-9);
    faults.push(...on.map((piece) => `${label}: ${JSON.stringify(slot)} on the ${piece.name}`));
  }
  return faults;
}

/** What is wrong with the walk from the yard through the door to a place: a step off the floor or through a piece of furniture. */
function walkingFaults(room: Room, slot: Point, label: string): string[] {
  const yard = { x: room.outside.x, y: room.outside.y + 1 };
  const faults: string[] = [];
  for (let step = 0; step <= 150; step += 1) {
    const at = wayIn(room, yard, slot, 2 / 3 + step / 450);
    if (!onFloor(room, at)) faults.push(`${label}: off the floor at ${JSON.stringify(at)}`);
    const through = room.furniture.find((piece) => Math.hypot(at.x - piece.at.x, at.y - piece.at.y) < 0.45 - 1e-6);
    if (through !== undefined) faults.push(`${label}: through the ${through.name}`);
  }
  return faults;
}

describe('room to stand and walk in (D-076)', () => {
  it('puts nobody on a piece of furniture, in any room of any size', () => {
    const faults: string[] = [];
    for (const type of ROOM_TYPES) {
      for (const [width, height] of [[1, 1], [2, 2], [3, 2], [5, 4], [9, 3]] as const) {
        const room = roomOf(place(type, { geometry: { ...place(type).geometry, width, height } }));
        if (room === null) throw new Error('no room');
        if (room.slots.length === 0) faults.push(`${type} ${String(width)}x${String(height)}: nowhere to stand`);
        faults.push(...standingFaults(room, `${type} ${String(width)}x${String(height)}`));
      }
    }
    expect(faults.slice(0, 5)).toEqual([]);
  });

  it('walks from the door to each place round the furniture, never through a wall', () => {
    const faults: string[] = [];
    for (const type of ROOM_TYPES) {
      const room = roomOf(place(type));
      if (room === null) throw new Error('no room');
      for (const slot of room.slots) faults.push(...walkingFaults(room, slot, `${type} to ${JSON.stringify(slot)}`));
    }
    expect(faults.slice(0, 5)).toEqual([]);
  });
});

describe('the door (D-075)', () => {
  /** A 6 by 4 building at (10, 20) whose entrance and yard are at `entrance`, beyond one of its walls. */
  const facing = (entrance: { x: number; y: number }, yard: { x: number; y: number }): RoomPlace =>
    place('school', { geometry: { ...place('school').geometry, spots: [{ id: 'entrance', kind: 'entrance', ...entrance }, { id: 'work-1', kind: 'work', ...yard }] } });
  const SIDES: readonly { wall: Wall; entrance: { x: number; y: number }; yard: { x: number; y: number } }[] = [
    { wall: 'ws', entrance: { x: 13, y: 24 }, yard: { x: 11, y: 25 } },
    { wall: 'se', entrance: { x: 16, y: 21 }, yard: { x: 17, y: 23 } },
    { wall: 'ne', entrance: { x: 12, y: 19 }, yard: { x: 15, y: 18 } },
    { wall: 'wn', entrance: { x: 9, y: 22 }, yard: { x: 8, y: 20 } },
  ];

  it('is in the wall the entrance is beyond, as near the entrance as a whole door can be', () => {
    for (const { wall, entrance, yard } of SIDES) expect(doorwayOf(facing(entrance, yard).geometry).wall, wall).toBe(wall);
    // Along a wall from the first corner of its name: the left front wall runs from the west corner.
    expect(doorwayOf(facing({ x: 13, y: 24 }, { x: 11, y: 25 }).geometry).share).toBeCloseTo(0.58, 9);
    // The right front wall runs from the south corner, so up the map.
    expect(doorwayOf(facing({ x: 16, y: 23 }, { x: 17, y: 23 }).geometry).share).toBeCloseTo(DOOR_SHARES.min, 9);
    // An entrance past a corner is brought back onto the wall.
    expect(doorwayOf(facing({ x: 30, y: 24 }, { x: 11, y: 25 }).geometry)).toEqual({ wall: 'ws', share: DOOR_SHARES.max });
    // An entrance on the footprint itself, which no map makes, still gets a door at the front.
    expect(doorwayOf(facing({ x: 12, y: 21 }, { x: 11, y: 25 }).geometry).wall).toBe('ws');
  });

  it('has its threshold either side of its wall, at the same point along it', () => {
    const box = { x: 10, y: 20, width: 6, height: 4 };
    const floor = { footprint: box };
    for (const wall of ['ws', 'se', 'ne', 'wn'] as const) {
      const { door, outside } = thresholdOf(box, { wall, share: 0.5 });
      expect(onFloor(floor, door), wall).toBe(true);
      expect(onFloor(floor, outside), wall).toBe(false);
      // Straight through the wall: the two points differ in one direction only.
      expect(Math.min(Math.abs(door.x - outside.x), Math.abs(door.y - outside.y)), wall).toBeLessThan(1e-9);
    }
  });

  it('is the only way through the walls: walking in from the yard and out again never crosses a wall anywhere else', () => {
    for (const { wall, entrance, yard } of SIDES) {
      const room: Room | null = roomOf(facing(entrance, yard));
      if (room === null) throw new Error('no room');
      const slot = room.indoor.get('work-1') ?? room.door;
      const { door, outside } = room;
      let before = wayIn(room, yard, slot, 0);
      for (let step = 1; step <= 600; step += 1) {
        const now = wayIn(room, yard, slot, step / 600);
        // Stepping onto the floor happens only between the two points of the threshold.
        if (!onFloor(room, before) && onFloor(room, now)) {
          const between = Math.min(door.x, outside.x) - 0.01 <= now.x && now.x <= Math.max(door.x, outside.x) + 0.01 && Math.min(door.y, outside.y) - 0.01 <= now.y && now.y <= Math.max(door.y, outside.y) + 0.01;
          expect(between, `${wall}: onto the floor at ${JSON.stringify(now)}`).toBe(true);
        }
        before = now;
      }
    }
  });
});

describe('the way in and out (HG-3)', () => {
  it('goes from the yard to the entrance, through the door, and across the floor', () => {
    const room = roomOf(place('tavern'));
    if (room === null) throw new Error('no room');
    const from = { x: 13, y: 25 };
    const slot = room.slots[0] ?? room.door;
    expect(wayIn(room, from, slot, 0)).toEqual(from);
    expect(wayIn(room, from, slot, 1 / 3)).toEqual(room.outside);
    expect(wayIn(room, from, slot, 2 / 3)).toEqual(room.door);
    expect(wayIn(room, from, slot, 1)).toEqual(slot);
    expect(wayIn(room, from, slot, 7)).toEqual(slot);
    expect(wayIn(room, from, slot, -1)).toEqual(from);
  });

  it('is inside for the action, walking in at its start and out at its end', () => {
    expect(inwardShare(4, 5, 30)).toBe(0);
    expect(inwardShare(5, 5, 30)).toBe(0);
    expect(inwardShare(5 + DOORWAY_MINUTES / 2, 5, 30)).toBeCloseTo(0.5, 9);
    expect(inwardShare(15, 5, 30)).toBe(1);
    expect(inwardShare(30 - DOORWAY_MINUTES / 4, 5, 30)).toBeCloseTo(0.25, 9);
    expect(inwardShare(30, 5, 30)).toBe(0);
    // An action shorter than the doorway is never all the way in.
    expect(inwardShare(5.2, 5, 5.4)).toBeLessThan(1);
  });
});
