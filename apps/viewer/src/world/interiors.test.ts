// HG-3: scenes inside the buildings. Which places have a room, what is in it, and the way in.
import { describe, expect, it } from 'vitest';

import { ROOM_TYPES } from '../art/keys.ts';
import { DOORWAY_MINUTES, inwardShare, isRoomType, onFloor, roomOf, wayIn, type RoomPlace } from './interiors.ts';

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
    expect(tavern.outside).toEqual({ x: 10, y: 24 });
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
    // With no entrance, the door is on the near side.
    expect(room?.outside).toEqual({ x: 10.5, y: 21 });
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
