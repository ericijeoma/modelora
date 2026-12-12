/**
 * The scene (MODELORA.md 10.6 to 10.9): everything to draw for one frame, as plain data in the
 * order to draw it. Nothing here touches the renderer, so all of it is tested without one.
 */
import type { PublishedCitizenSummary, PublishedHouse, PublishedMap, PublishedPlaceGeometry, PublishedState, PlaceState, PlaceType, TownMood } from '@modelora/contracts/published';

import { BODY_VARIANTS, buildingKey, characterKey, emblemKey, furnitureKey, iconKey, roomKeys, tileKey, type TileKey } from '../art/keys.ts';
import type { ArtOptions } from '../art/painter.ts';
import { shownPlaceState, type Ambience } from '../env/ambience.ts';
import type { Point } from '../iso/projection.ts';
import { compareText } from '../order.ts';
import type { Pose, Track } from '../playback/timeline.ts';
import { directionOf, poseAt } from '../playback/timeline.ts';
import { COLOURS, mix } from '../theme/tokens.ts';
import { inDrawOrder, type Drawable } from './depth.ts';
import { inwardShare, onFloor, roomOf, wayIn, type Room } from './interiors.ts';
import { hashOf } from './random.ts';
import type { Townsperson } from './townsfolk.ts';

/** A mood icon is shown only for an emotion at least this strong (10.8). */
export const MOOD_ICON_THRESHOLD = 30;
/** A lantern stands every this many tiles of the main street. */
export const LANTERN_SPACING = 6;

export type SceneKind = 'building' | 'landmark' | 'prop' | 'noticeboard' | 'headstone' | 'citizen' | 'folk';

export type SceneItem = {
  /** The same thing has the same id from frame to frame, so its picture can be kept. */
  id: string;
  kind: SceneKind;
  art: string;
  options: ArtOptions;
  /** Where it stands, in tiles. */
  at: Point;
  /** The tiles a building covers. */
  footprint?: { x: number; y: number; width: number; height: number };
  citizenId?: string;
  placeId?: string;
  /** A name: a citizen's, or the words on a headstone. */
  label?: string;
  /** The mood icon above a citizen's head. */
  icon?: string;
  emblem?: string;
  /** Lit from 18 to 06. */
  glows?: boolean;
  /** Drawn as the floor and back walls of a room: before everyone on its floor (HG-3). */
  layer?: 'room';
  /** Swaying in the wind, flickering, smoking: how the stage brings it to life (HG-3). */
  motion?: 'sway' | 'flutter' | 'breathe';
};

export type GroundTile = { x: number; y: number; art: string; options: ArtOptions };

const TILE_OF: Readonly<Record<string, TileKey>> = { g: 'tile.grass', p: 'tile.path', w: 'tile.water', z: 'tile.plaza', f: 'tile.field', o: 'tile.plot', b: 'tile.plot' };

/** The ground, one tile at a time, back to front. Grass takes the season's tint, or snow. */
export function groundOf(map: PublishedMap, ambience: Pick<Ambience, 'grass' | 'snowCover'>): GroundTile[] {
  const grass = ambience.snowCover ? mix(ambience.grass, COLOURS.parchment, 0.8) : ambience.grass;
  const tiles: GroundTile[] = [];
  map.rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x += 1) {
      const key = TILE_OF[row.charAt(x)] ?? 'tile.grass';
      tiles.push({ x, y, art: tileKey(key, hashOf(`${String(x)},${String(y)}`)), options: key === 'tile.grass' ? { tint: grass } : {} });
    }
  });
  return tiles;
}

export type PlaceView = { id: string; type: PlaceType; state: PlaceState; houseId: string | null; geometry: PublishedPlaceGeometry };

/** Every place with its geometry: the fixed ones from the map, and the buildings a state adds on plots. */
export function placesOf(map: PublishedMap, state: Pick<PublishedState, 'places'>): PlaceView[] {
  const fixed = new Map(map.places.map((place) => [place.id, place]));
  const views: PlaceView[] = [];
  const seen = new Set<string>();
  for (const place of state.places) {
    const geometry = place.geometry ?? fixed.get(place.id);
    if (geometry === undefined) continue;
    seen.add(place.id);
    views.push({ id: place.id, type: place.type, state: place.state, houseId: place.houseId, geometry });
  }
  // A fixed place the state does not mention is drawn open.
  for (const place of map.places) if (!seen.has(place.id)) views.push({ id: place.id, type: place.type, state: 'open', houseId: null, geometry: place });
  return views;
}

function lanternsAlong(mainStreet: PublishedMap['mainStreet']): Point[] {
  const lanterns: Point[] = [];
  let carried = 0;
  for (let index = 1; index < mainStreet.length; index += 1) {
    const from = mainStreet[index - 1];
    const to = mainStreet[index];
    if (from === undefined || to === undefined) continue;
    const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
    if (length === 0) continue;
    const unit = { x: (to[0] - from[0]) / length, y: (to[1] - from[1]) / length };
    for (let along = LANTERN_SPACING - carried; along <= length; along += LANTERN_SPACING) {
      // Beside the street, not in it.
      lanterns.push({ x: from[0] + unit.x * along - unit.y * 1.5, y: from[1] + unit.y * along + unit.x * 1.5 });
    }
    carried = (carried + length) % LANTERN_SPACING;
  }
  return lanterns;
}

function treesOn(map: PublishedMap): Point[] {
  const trees: Point[] = [];
  const grass = (x: number, y: number): boolean => map.rows[y]?.charAt(x) === 'g';
  map.rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x += 1) {
      if (hashOf(`tree:${String(x)},${String(y)}`) % 23 !== 0) continue;
      // Only where grass lies all around, so no tree stands in a street or against a wall.
      if ([-1, 0, 1].every((dy) => [-1, 0, 1].every((dx) => grass(x + dx, y + dy)))) trees.push({ x, y });
    }
  });
  return trees;
}

export type SceneryInput = {
  map: PublishedMap;
  state: Pick<PublishedState, 'places' | 'houses' | 'headstones'>;
  mood: TownMood;
  ambience: Pick<Ambience, 'tree' | 'banners'>;
};

/** Everything that stands still for the hour: buildings, landmarks, props, headstones. */
export function sceneryOf(input: SceneryInput): SceneItem[] {
  const { map, state, mood, ambience } = input;
  const houses = new Map(state.houses.map((house) => [house.id, house]));
  const items: SceneItem[] = [];

  for (const place of placesOf(map, state)) {
    const { geometry } = place;
    const shown = shownPlaceState(place.type, place.state, mood);
    const colour = place.houseId === null ? undefined : houses.get(place.houseId)?.colour;
    if (geometry.form === 'building') {
      const footprint = { x: geometry.x, y: geometry.y, width: geometry.width, height: geometry.height };
      items.push({
        id: `place:${place.id}`,
        kind: 'building',
        art: buildingKey(place.type, shown),
        options: { footprint: { width: geometry.width, height: geometry.height }, ...(colour === undefined ? {} : { colour }) },
        at: { x: geometry.x, y: geometry.y },
        footprint,
        placeId: place.id,
        glows: shown === 'open' || shown === 'crowded' || shown === 'decorated',
      });
      continue;
    }
    // Open ground: a landmark for the gate, the market and the fields, and props at the named spots.
    if (place.type === 'gate' || place.type === 'market' || place.type === 'fields') {
      const at = { x: geometry.x + Math.floor((geometry.width - 1) / 2), y: geometry.y + Math.floor((geometry.height - 1) / 2) };
      items.push({ id: `place:${place.id}`, kind: 'landmark', art: buildingKey(place.type, shown), options: { footprint: { width: 1, height: 1 } }, at, placeId: place.id });
    }
    let graves = 0;
    for (const spot of geometry.spots) {
      const at = { x: spot.x, y: spot.y };
      const id = `prop:${place.id}:${spot.id}`;
      if (spot.kind === 'notice') items.push({ id, kind: 'noticeboard', art: 'prop.noticeboard', options: {}, at, placeId: place.id });
      else if (spot.kind === 'stage') items.push({ id, kind: 'prop', art: 'prop.stage', options: {}, at });
      else if (spot.kind === 'seat' && place.type === 'square') items.push({ id, kind: 'prop', art: 'prop.bench', options: {}, at });
      else if (spot.kind === 'work' && place.type === 'market' && shown !== 'shuttered') items.push({ id, kind: 'prop', art: 'prop.stall', options: {}, at });
      else if (spot.kind === 'grave') {
        const stone = state.headstones[graves];
        graves += 1;
        if (stone !== undefined) {
          items.push({ id: `headstone:${stone.citizenId}`, kind: 'headstone', art: 'prop.headstone', options: {}, at, citizenId: stone.citizenId, label: `${stone.name} · ${stone.bornHour.slice(0, 10)} to ${stone.diedHour.slice(0, 10)}` });
        }
      }
    }
    if (place.type === 'square') {
      items.push({ id: `prop:${place.id}:well`, kind: 'prop', art: 'prop.well', options: {}, at: { x: geometry.x + geometry.width / 2, y: geometry.y + geometry.height / 2 } });
      if (ambience.banners !== null) {
        const art = ambience.banners === 'black' ? 'prop.banner.black' : 'prop.banner';
        for (const [index, corner] of [[0, 0], [geometry.width - 1, 0], [0, geometry.height - 1], [geometry.width - 1, geometry.height - 1]].entries()) {
          items.push({ id: `prop:${place.id}:banner-${String(index)}`, kind: 'prop', art, options: {}, at: { x: geometry.x + (corner[0] ?? 0), y: geometry.y + (corner[1] ?? 0) }, motion: 'flutter' });
        }
      }
    }
  }

  lanternsAlong(map.mainStreet).forEach((at, index) => items.push({ id: `lantern:${String(index)}`, kind: 'prop', art: 'prop.lantern', options: {}, at, glows: true }));
  treesOn(map).forEach((at) => items.push({ id: `tree:${String(at.x)},${String(at.y)}`, kind: 'prop', art: 'prop.tree', options: { tint: ambience.tree }, at, motion: 'sway' }));
  return items;
}

/** The rooms of the village: every finished building one can look into, by place. */
export function roomsOf(map: PublishedMap, state: Pick<PublishedState, 'places'>): Map<string, Room> {
  const rooms = new Map<string, Room>();
  for (const place of placesOf(map, state)) {
    const room = roomOf({ id: place.id, type: place.type, state: place.state, geometry: place.geometry });
    if (room !== null) rooms.set(place.id, room);
  }
  return rooms;
}

/**
 * The scenery with some buildings open to view (HG-3): each open building is drawn as its room,
 * the furniture on its floor, and the stub of its front walls, instead of its walls and roof.
 */
export function withOpenRooms(scenery: readonly SceneItem[], rooms: ReadonlyMap<string, Room>, open: ReadonlySet<string>): SceneItem[] {
  if (open.size === 0) return [...scenery];
  return scenery.flatMap((item): SceneItem[] => {
    const room = item.kind === 'building' && item.placeId !== undefined && open.has(item.placeId) ? rooms.get(item.placeId) : undefined;
    if (room === undefined || item.footprint === undefined) return [item];
    const keys = roomKeys(room.type);
    const size = { width: item.footprint.width, height: item.footprint.height };
    return [
      { ...item, id: `${item.id}:room`, art: keys.interior, options: { footprint: size }, layer: 'room', glows: true },
      ...room.furniture.map((piece, index): SceneItem => ({ id: `${item.id}:furn-${String(index)}`, kind: 'prop', art: furnitureKey(piece.name), options: {}, at: piece.at })),
      { ...item, id: `${item.id}:front`, art: keys.front, options: { footprint: size }, glows: false },
    ];
  });
}

const looks = new Map<string, number>();

/** Which of the looks a citizen has: their published body variant, and a little of their id, so that a crowd varies. */
export function lookOfCitizen(citizen: Pick<PublishedCitizenSummary, 'id' | 'bodyVariant'>): number {
  const key = `${citizen.id}|${String(citizen.bodyVariant)}`;
  const known = looks.get(key);
  if (known !== undefined) return known;
  const look = (citizen.bodyVariant * 3 + (hashOf(`look:${citizen.id}`) % 3)) % BODY_VARIANTS;
  looks.set(key, look);
  return look;
}

/** The mood icon above a citizen: their dominant emotion, when it is strong enough to show (10.8). */
export function moodIconOf(citizen: Pick<PublishedCitizenSummary, 'dominantEmotion' | 'emotionStrength'>): string | null {
  return citizen.dominantEmotion !== null && citizen.emotionStrength >= MOOD_ICON_THRESHOLD ? iconKey(citizen.dominantEmotion) : null;
}

/** One citizen as drawn: body in the house colour, emblem, the verb's animation, and the mood icon. */
export function citizenItem(citizen: PublishedCitizenSummary, house: PublishedHouse | undefined, pose: Pose): SceneItem {
  const icon = moodIconOf(citizen);
  return {
    id: `citizen:${citizen.id}`,
    kind: 'citizen',
    art: characterKey(lookOfCitizen(citizen), pose.verb, pose.direction, pose.frame),
    options: { job: citizen.job, ...(house === undefined ? {} : { colour: house.colour }) },
    at: { x: pose.x, y: pose.y },
    citizenId: citizen.id,
    label: citizen.name,
    ...(icon === null ? {} : { icon }),
    ...(house === undefined ? {} : { emblem: emblemKey(house.emblem) }),
  };
}

export type FrameInput = {
  scenery: readonly SceneItem[];
  citizens: readonly PublishedCitizenSummary[];
  houses: readonly PublishedHouse[];
  tracks: ReadonlyMap<string, Track>;
  /** Minutes into the hour, with the fraction. */
  minute: number;
  townsfolk: readonly Townsperson[];
  /** The rooms of the village, by place (HG-3). */
  rooms?: ReadonlyMap<string, Room>;
  /** The places whose building is open to view this frame. */
  open?: ReadonlySet<string>;
};

export type Frame = {
  /** Everything to draw, farthest first. */
  items: SceneItem[];
  /** Where each citizen in sight stands, in tiles. */
  positions: Map<string, Point>;
  /** The place whose building each citizen inside one is in. */
  indoors: Map<string, string>;
  /** Citizens inside a building that is not open to view: not drawn, not seen. */
  hidden: Set<string>;
};

/** Two people standing still are kept at least this far apart, in tiles (HG-3: nobody stands in anybody). */
export const PERSONAL_SPACE = 0.42;

/** Moves apart whoever stands too close to someone else, the same way every frame. Walkers pass freely. */
export function spreadOut(people: { id: string; at: Point; still: boolean }[], space = PERSONAL_SPACE): void {
  const still = people.filter((person) => person.still).sort((a, b) => compareText(a.id, b.id));
  const cells = new Map<number, typeof still>();
  // A cell of the grid as one number: rows of a million cells are more than any map holds.
  const cellKey = (cx: number, cy: number): number => cx * 1_000_003 + cy;
  for (let pass = 0; pass < 3; pass += 1) {
    cells.clear();
    for (const person of still) {
      const key = cellKey(Math.floor(person.at.x / space), Math.floor(person.at.y / space));
      const cell = cells.get(key);
      if (cell === undefined) cells.set(key, [person]);
      else cell.push(person);
    }
    let moved = false;
    const room = space * space;
    for (const person of still) {
      const cx = Math.floor(person.at.x / space);
      const cy = Math.floor(person.at.y / space);
      for (let dx = -1; dx <= 1; dx += 1) {
        for (let dy = -1; dy <= 1; dy += 1) {
          const cell = cells.get(cellKey(cx + dx, cy + dy));
          if (cell === undefined) continue;
          for (const other of cell) {
            if (other.id <= person.id) continue;
            let ox = other.at.x - person.at.x;
            let oy = other.at.y - person.at.y;
            const squared = ox * ox + oy * oy;
            if (squared >= room) continue;
            let apart = Math.sqrt(squared);
            if (apart < 1e-6) {
              // Two people on the very same point part along a direction their ids choose.
              const angle = ((hashOf(`${person.id}|${other.id}`) % 360) * Math.PI) / 180;
              ox = Math.cos(angle);
              oy = Math.sin(angle);
              apart = 1;
            }
            const push = (space - Math.sqrt(squared)) / 2 / apart;
            person.at = { x: person.at.x - ox * push, y: person.at.y - oy * push };
            other.at = { x: other.at.x + ox * push, y: other.at.y + oy * push };
            moved = true;
          }
        }
      }
    }
    if (!moved) return;
  }
}

/**
 * Where a citizen is this minute, and how they are drawn: on the script's path outdoors, or, at
 * an indoor spot of a building, walking in through its door and staying inside (HG-3).
 */
function staged(pose: Pose, rooms: ReadonlyMap<string, Room>, minute: number): { pose: Pose; room: Room | null } {
  const action = pose.action;
  if (action === null || pose.moving) return { pose, room: null };
  const room = rooms.get(action.placeId);
  const slot = room?.indoor.get(action.spotId);
  if (room === undefined || slot === undefined) return { pose, room: null };
  const arrive = action.startMinute + action.walkMinutes;
  const share = inwardShare(minute, arrive, arrive + action.durationMinutes);
  const spot = { x: pose.x, y: pose.y };
  const at = wayIn(room, spot, slot, share);
  if (share >= 1) return { pose: { ...pose, x: at.x, y: at.y }, room };
  // On the way in or out: walking, facing where the next step goes.
  const ahead = wayIn(room, spot, slot, Math.min(1, share + 0.05));
  const outward = minute - arrive > action.durationMinutes / 2;
  const facing = outward ? directionOf(at.x - ahead.x, at.y - ahead.y, pose.direction) : directionOf(ahead.x - at.x, ahead.y - at.y, pose.direction);
  return { pose: { ...pose, x: at.x, y: at.y, verb: 'walk', moving: true, direction: facing }, room: onFloor(room, at) ? room : null };
}

/** One frame: the scenery, the citizens where the script puts them this minute, and the townsfolk. */
export function frameOf(input: FrameInput): Frame {
  const houses = new Map(input.houses.map((house) => [house.id, house]));
  const rooms = input.rooms ?? new Map<string, Room>();
  const open = input.open ?? new Set<string>();
  const positions = new Map<string, Point>();
  const indoors = new Map<string, string>();
  const hidden = new Set<string>();
  const drawables: Drawable<SceneItem>[] = input.scenery.map((item) => {
    if (item.footprint === undefined) return { kind: 'point', at: item.at, item };
    return item.layer === 'room' ? { kind: 'room', footprint: item.footprint, item } : { kind: 'box', footprint: item.footprint, item };
  });

  const people: { id: string; at: Point; still: boolean; item: SceneItem; citizenId: string | null }[] = [];
  for (const citizen of input.citizens) {
    // The dead are never drawn (10.8); their headstone is part of the scenery.
    if (citizen.status === 'dead') continue;
    const track = input.tracks.get(citizen.id);
    const scripted = track === undefined ? null : poseAt(track, input.minute, citizen.status === 'ill');
    if (scripted === null) continue;
    const { pose, room } = staged(scripted, rooms, input.minute);
    const item = citizenItem(citizen, houses.get(citizen.houseId), pose);
    if (room !== null) {
      indoors.set(citizen.id, room.placeId);
      if (!open.has(room.placeId)) hidden.add(citizen.id);
    }
    people.push({ id: item.id, at: item.at, still: !pose.moving, item, citizenId: citizen.id });
  }
  for (const person of input.townsfolk) {
    // At a building seen inside, every other townsperson is in the room; the street keeps the rest, and all of them while it is shut.
    const room = open.has(person.placeId) ? rooms.get(person.placeId) : undefined;
    // Their phase, already drawn at random for the hour, decides: half go in, each to a place of their own.
    const inside = room !== undefined && room.slots.length > 0 && person.phase < 0.5;
    const at = inside ? (room.slots[Math.floor(person.phase * 2 * 997) % room.slots.length] ?? room.door) : { x: person.x, y: person.y };
    const item: SceneItem = { id: `folk:${person.id}`, kind: 'folk', art: `folk.${String(person.variant)}`, options: {}, at, motion: 'breathe' };
    people.push({ id: item.id, at, still: true, item, citizenId: null });
  }

  spreadOut(people);
  for (const person of people) {
    const item = { ...person.item, at: person.at };
    if (person.citizenId !== null) positions.set(person.citizenId, item.at);
    if (person.citizenId !== null && hidden.has(person.citizenId)) continue;
    drawables.push({ kind: 'point', at: item.at, item });
  }
  return { items: inDrawOrder(drawables), positions, indoors, hidden };
}
