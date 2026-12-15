/**
 * The scene (MODELORA.md 10.6 to 10.9): everything to draw for one frame, as plain data in the
 * order to draw it. Nothing here touches the renderer, so all of it is tested without one.
 */
import type { PublishedCitizenSummary, PublishedHouse, PublishedMap, PublishedPlaceGeometry, PublishedSpot, PublishedState, PlaceState, PlaceType, TownMood } from '@modelora/contracts/published';

import { BODY_VARIANTS, buildingKey, characterKey, emblemKey, furnitureKey, iconKey, roomKeys, tileKey, type TileKey } from '../art/keys.ts';
import type { ArtOptions } from '../art/painter.ts';
import { shownPlaceState, type Ambience } from '../env/ambience.ts';
import type { Point } from '../iso/projection.ts';
import { compareText } from '../order.ts';
import type { Avoid, Pose, Track } from '../playback/timeline.ts';
import { directionOf, poseAt } from '../playback/timeline.ts';
import { COLOURS, mix } from '../theme/tokens.ts';
import { drawOrderFor, type Drawable } from './depth.ts';
import { doorwayOf, inwardShare, onFloor, roomOf, wayIn, type Room } from './interiors.ts';
import { BODY, aroundObstacles, nearIndex, obstaclesOf, standClear, type Blocked, type Near, type Obstacle } from './obstacles.ts';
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

/**
 * How many tiles of countryside are drawn round the map on every side (D-078), so that the village
 * lies in its land rather than on the edge of nothing. Nobody goes there: it is only to be seen.
 */
export const COUNTRYSIDE = 6;

/** The grass of the season, or snow over it. */
function grassOf(ambience: Pick<Ambience, 'grass' | 'snowCover'>): string {
  return ambience.snowCover ? mix(ambience.grass, COLOURS.parchment, 0.8) : ambience.grass;
}

/** The widest a river is where it runs off the map: water further along an edge is a river running beside it, not off it. */
const RIVER_WIDTH = 4;
const mouthsOfMap = new WeakMap<PublishedMap, ReadonlySet<string>>();

/** Where a river runs off the map: the edge tiles of each short run of water along an edge, as `side:index`. */
function mouthsOf(map: PublishedMap): ReadonlySet<string> {
  const known = mouthsOfMap.get(map);
  if (known !== undefined) return known;
  const edges: Record<string, string> = {
    top: map.rows[0] ?? '',
    bottom: map.rows[map.height - 1] ?? '',
    left: map.rows.map((row) => row.charAt(0)).join(''),
    right: map.rows.map((row) => row.charAt(map.width - 1)).join(''),
  };
  const mouths = new Set<string>();
  for (const [side, edge] of Object.entries(edges)) {
    for (const run of edge.matchAll(/w+/g)) {
      if (run[0].length > RIVER_WIDTH) continue;
      for (let index = run.index; index < run.index + run[0].length; index += 1) mouths.add(`${side}:${String(index)}`);
    }
  }
  mouthsOfMap.set(map, mouths);
  return mouths;
}

/**
 * What lies at a point of the countryside (D-078): a river that runs off the map runs on, straight
 * out from the edge; everything else is grass, the far bank of a river that runs beside the map
 * included.
 */
function countrysideKind(map: PublishedMap, x: number, y: number): 'w' | 'g' {
  const across = x >= 0 && x < map.width;
  const down = y >= 0 && y < map.height;
  let side: string | null = null;
  if (across && y < 0) side = `top:${String(x)}`;
  else if (across && y >= map.height) side = `bottom:${String(x)}`;
  else if (down && x < 0) side = `left:${String(y)}`;
  else if (down && x >= map.width) side = `right:${String(y)}`;
  return side !== null && mouthsOf(map).has(side) ? 'w' : 'g';
}

const onMap = (map: PublishedMap, x: number, y: number): boolean => x >= 0 && y >= 0 && x < map.width && y < map.height;

/**
 * The ground, one tile at a time, back to front: the map, and the countryside round it (D-078).
 * Grass takes the season's tint, or snow.
 */
export function groundOf(map: PublishedMap, ambience: Pick<Ambience, 'grass' | 'snowCover'>): GroundTile[] {
  const grass = grassOf(ambience);
  const tiles: GroundTile[] = [];
  for (let y = -COUNTRYSIDE; y < map.height + COUNTRYSIDE; y += 1) {
    for (let x = -COUNTRYSIDE; x < map.width + COUNTRYSIDE; x += 1) {
      const kind = onMap(map, x, y) ? map.rows[y]?.charAt(x) : countrysideKind(map, x, y);
      const key = TILE_OF[kind ?? 'g'] ?? 'tile.grass';
      tiles.push({ x, y, art: tileKey(key, hashOf(`${String(x)},${String(y)}`)), options: key === 'tile.grass' ? { tint: grass } : {} });
    }
  }
  return tiles;
}

/** The colour of the land beyond the countryside (D-078): woodland in the season's leaf, snowy under snow, darker for being far away. */
export function backdropOf(ambience: Pick<Ambience, 'tree' | 'snowCover'>): string {
  const leaf = ambience.snowCover ? mix(ambience.tree, COLOURS.parchment, 0.55) : ambience.tree;
  return mix(leaf, COLOURS.night, 0.25);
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

/**
 * The woods round the village (D-078): trees on the grass of the countryside, few near the map and
 * more further out, so that the village stands in a clearing and the land fades into woodland.
 */
function woodsAround(map: PublishedMap): Point[] {
  const trees: Point[] = [];
  for (let y = -COUNTRYSIDE; y < map.height + COUNTRYSIDE; y += 1) {
    for (let x = -COUNTRYSIDE; x < map.width + COUNTRYSIDE; x += 1) {
      if (onMap(map, x, y) || countrysideKind(map, x, y) === 'w') continue;
      const out = Math.max(-x, -y, x - (map.width - 1), y - (map.height - 1));
      // A tile clear of the map first; then one tree in five, in three, in two as the land runs out.
      const every = [0, 0, 5, 3, 3, 2, 2][Math.min(out, COUNTRYSIDE)] ?? 2;
      if (every > 0 && hashOf(`wood:${String(x)},${String(y)}`) % every === 0) trees.push({ x, y });
    }
  }
  return trees;
}

export type SceneryInput = {
  map: PublishedMap;
  state: Pick<PublishedState, 'places' | 'houses' | 'headstones'>;
  mood: TownMood;
  ambience: Pick<Ambience, 'tree' | 'banners'>;
};

type Headstone = PublishedState['headstones'][number];

/** Lit from 18 to 06 only while the building is in use. */
const GLOWING_STATES: ReadonlySet<PlaceState> = new Set<PlaceState>(['open', 'crowded', 'decorated']);
/** The open-ground places marked by a landmark at their middle. */
const LANDMARK_PLACES: ReadonlySet<PlaceType> = new Set<PlaceType>(['gate', 'market', 'fields']);

function buildingItem(place: PlaceView, shown: PlaceState, colour: string | undefined): SceneItem {
  const { geometry } = place;
  return {
    id: `place:${place.id}`,
    kind: 'building',
    art: buildingKey(place.type, shown),
    options: { footprint: { width: geometry.width, height: geometry.height }, door: doorwayOf(geometry), ...(colour === undefined ? {} : { colour }) },
    at: { x: geometry.x, y: geometry.y },
    footprint: { x: geometry.x, y: geometry.y, width: geometry.width, height: geometry.height },
    placeId: place.id,
    glows: GLOWING_STATES.has(shown),
  };
}

function landmarkItem(place: PlaceView, shown: PlaceState): SceneItem {
  const { geometry } = place;
  const at = { x: geometry.x + Math.floor((geometry.width - 1) / 2), y: geometry.y + Math.floor((geometry.height - 1) / 2) };
  return { id: `place:${place.id}`, kind: 'landmark', art: buildingKey(place.type, shown), options: { footprint: { width: 1, height: 1 } }, at, placeId: place.id };
}

function headstoneItem(stone: Headstone, at: Point): SceneItem {
  return { id: `headstone:${stone.citizenId}`, kind: 'headstone', art: 'prop.headstone', options: {}, at, citizenId: stone.citizenId, label: `${stone.name} · ${stone.bornHour.slice(0, 10)} to ${stone.diedHour.slice(0, 10)}` };
}

/** The prop standing at a spot, if it has one: a bench only on the square, a stall only at an open market. */
function propAtSpot(place: PlaceView, spot: PublishedSpot, shown: PlaceState): SceneItem | null {
  const at = { x: spot.x, y: spot.y };
  const id = `prop:${place.id}:${spot.id}`;
  switch (spot.kind) {
    case 'notice':
      return { id, kind: 'noticeboard', art: 'prop.noticeboard', options: {}, at, placeId: place.id };
    case 'stage':
      return { id, kind: 'prop', art: 'prop.stage', options: {}, at };
    case 'seat':
      return place.type === 'square' ? { id, kind: 'prop', art: 'prop.bench', options: {}, at } : null;
    case 'work':
      return place.type === 'market' && shown !== 'shuttered' ? { id, kind: 'prop', art: 'prop.stall', options: {}, at } : null;
    // A grave takes a headstone instead (see `spotItems`); the other spots have nothing standing on them.
    case 'grave':
    case 'bed':
    case 'entrance':
    case 'gather':
      return null;
  }
}

/** The props at a place's named spots, in the order of its spots. Its graves take the headstones in turn. */
function spotItems(place: PlaceView, shown: PlaceState, headstones: readonly Headstone[]): SceneItem[] {
  const items: SceneItem[] = [];
  let graves = 0;
  for (const spot of place.geometry.spots) {
    if (spot.kind === 'grave') {
      const stone = headstones[graves];
      graves += 1;
      if (stone !== undefined) items.push(headstoneItem(stone, { x: spot.x, y: spot.y }));
      continue;
    }
    const prop = propAtSpot(place, spot, shown);
    if (prop !== null) items.push(prop);
  }
  return items;
}

/** The well in the middle of the square, and a banner at each corner while the town flies them. */
function squareItems(place: PlaceView, banners: Ambience['banners']): SceneItem[] {
  const { geometry } = place;
  const items: SceneItem[] = [{ id: `prop:${place.id}:well`, kind: 'prop', art: 'prop.well', options: {}, at: { x: geometry.x + geometry.width / 2, y: geometry.y + geometry.height / 2 } }];
  if (banners === null) return items;
  const art = banners === 'black' ? 'prop.banner.black' : 'prop.banner';
  const corners = [[0, 0], [geometry.width - 1, 0], [0, geometry.height - 1], [geometry.width - 1, geometry.height - 1]];
  for (const [index, corner] of corners.entries()) {
    items.push({ id: `prop:${place.id}:banner-${String(index)}`, kind: 'prop', art, options: {}, at: { x: geometry.x + (corner[0] ?? 0), y: geometry.y + (corner[1] ?? 0) }, motion: 'flutter' });
  }
  return items;
}

/** Open ground: a landmark for the gate, the market and the fields, the props at its named spots, and the square's well and banners. */
function groundItems(place: PlaceView, shown: PlaceState, state: SceneryInput['state'], ambience: SceneryInput['ambience']): SceneItem[] {
  return [
    ...(LANDMARK_PLACES.has(place.type) ? [landmarkItem(place, shown)] : []),
    ...spotItems(place, shown, state.headstones),
    ...(place.type === 'square' ? squareItems(place, ambience.banners) : []),
  ];
}

/** Everything that stands still for the hour: buildings, landmarks, props, headstones. */
export function sceneryOf(input: SceneryInput): SceneItem[] {
  const { map, state, mood, ambience } = input;
  const houses = new Map(state.houses.map((house) => [house.id, house]));
  const items: SceneItem[] = [];

  for (const place of placesOf(map, state)) {
    const shown = shownPlaceState(place.type, place.state, mood);
    if (place.geometry.form === 'building') {
      const colour = place.houseId === null ? undefined : houses.get(place.houseId)?.colour;
      items.push(buildingItem(place, shown, colour));
    } else {
      items.push(...groundItems(place, shown, state, ambience));
    }
  }

  lanternsAlong(map.mainStreet).forEach((at, index) => items.push({ id: `lantern:${String(index)}`, kind: 'prop', art: 'prop.lantern', options: {}, at, glows: true }));
  [...treesOn(map), ...woodsAround(map)].forEach((at) => items.push({ id: `tree:${String(at.x)},${String(at.y)}`, kind: 'prop', art: 'prop.tree', options: { tint: ambience.tree }, at, motion: 'sway' }));
  return items;
}

/** Whether a point is inside the footprint of one of these buildings (or within `pad` tiles of its walls), and which. */
function buildingAt(boxes: readonly { id: string; x: number; y: number; width: number; height: number }[], point: Point, pad = 0): string | null {
  const edge = 0.5 + pad;
  return boxes.find((box) => point.x > box.x - edge && point.x < box.x + box.width - 1 + edge && point.y > box.y - edge && point.y < box.y + box.height - 1 + edge)?.id ?? null;
}

/** What of a state the ground of the village is made from. */
type GroundState = Pick<PublishedState, 'places' | 'houses' | 'headstones'>;

/**
 * How the walks of an hour step round what stands in their way (D-076): the props, landmarks and
 * headstones of the village as it is drawn (banners aside, which come and go with the mood), never
 * into a building or the water.
 */
export function walkingRound(map: PublishedMap, state: GroundState): Avoid {
  const { obstacles, blocked } = groundRules(map, state);
  return (way) => aroundObstacles(way, obstacles, blocked);
}

/** What stands on the ground (banners aside, which come and go with the mood), and where nobody may be: off the map, in a building (with a body's width to spare), in the water. */
function groundRules(map: PublishedMap, state: GroundState): { obstacles: Obstacle[]; blocked: Blocked } {
  const obstacles = obstaclesOf(sceneryOf({ map, state, mood: 'calm', ambience: { tree: COLOURS.moss, banners: null } }));
  const buildings = placesOf(map, state)
    .filter((place) => place.geometry.form === 'building')
    .map((place) => ({ id: place.id, x: place.geometry.x, y: place.geometry.y, width: place.geometry.width, height: place.geometry.height }));
  const offMap = (point: Point): boolean => point.x < -0.5 || point.y < -0.5 || point.x > map.width - 0.5 || point.y > map.height - 0.5;
  const blocked: Blocked = (point) => offMap(point) || buildingAt(buildings, point, BODY) !== null || map.rows[Math.round(point.y)]?.charAt(Math.round(point.x)) === 'w';
  return { obstacles, blocked };
}

/** Whether someone may stand at a point (D-076): not where nobody may be, and not in anything that stands on the ground. */
export function standable(map: PublishedMap, state: GroundState): (point: Point) => boolean {
  const { obstacles, blocked } = groundRules(map, state);
  return (point) => !blocked(point) && obstacles.every((obstacle) => Math.hypot(point.x - obstacle.x, point.y - obstacle.y) >= obstacle.r + BODY);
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
      { ...item, id: `${item.id}:room`, art: keys.interior, options: { footprint: size, door: room.doorway }, layer: 'room', glows: true },
      ...room.furniture.map((piece, index): SceneItem => ({ id: `${item.id}:furn-${String(index)}`, kind: 'prop', art: furnitureKey(piece.name), options: {}, at: piece.at })),
      { ...item, id: `${item.id}:front`, art: keys.front, options: { footprint: size, door: room.doorway }, glows: false },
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

/** Someone who may be moved apart from the others. */
type Spaced = { id: string; at: Point; still: boolean };

/** A cell of the grid as one number: rows of a million cells are more than any map holds. */
function cellKey(cx: number, cy: number): number {
  return cx * 1_000_003 + cy;
}

/** Everyone by the cell of the grid (cells `space` tiles wide) they stand in. */
function gridOf(people: readonly Spaced[], space: number): Map<number, Spaced[]> {
  const cells = new Map<number, Spaced[]>();
  for (const person of people) {
    const key = cellKey(Math.floor(person.at.x / space), Math.floor(person.at.y / space));
    const cell = cells.get(key);
    if (cell === undefined) cells.set(key, [person]);
    else cell.push(person);
  }
  return cells;
}

/** The occupied cells around a point, its own included: the only ones that can hold someone too close. */
function cellsAround(cells: ReadonlyMap<number, Spaced[]>, at: Point, space: number): Spaced[][] {
  const cx = Math.floor(at.x / space);
  const cy = Math.floor(at.y / space);
  const around: Spaced[][] = [];
  for (let dx = -1; dx <= 1; dx += 1) {
    for (let dy = -1; dy <= 1; dy += 1) {
      const cell = cells.get(cellKey(cx + dx, cy + dy));
      if (cell !== undefined) around.push(cell);
    }
  }
  return around;
}

/** Pushes two people apart, half each, if they stand closer than `space`; whether they did. */
function pushApart(person: Spaced, other: Spaced, space: number): boolean {
  let ox = other.at.x - person.at.x;
  let oy = other.at.y - person.at.y;
  const squared = ox * ox + oy * oy;
  if (squared >= space * space) return false;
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
  return true;
}

/** One pass over everyone standing still, each pair looked at once (by id); whether anyone moved. */
function spreadPass(still: readonly Spaced[], space: number): boolean {
  const cells = gridOf(still, space);
  let moved = false;
  for (const person of still) {
    for (const cell of cellsAround(cells, person.at, space)) {
      for (const other of cell) {
        if (other.id > person.id && pushApart(person, other, space)) moved = true;
      }
    }
  }
  return moved;
}

/** Two people standing still are kept at least this far apart, in tiles (HG-3: nobody stands in anybody). */
export const PERSONAL_SPACE = 0.42;

/** Moves apart whoever stands too close to someone else, the same way every frame. Walkers pass freely. */
export function spreadOut(people: Spaced[], space = PERSONAL_SPACE): void {
  const still = people.filter((person) => person.still).sort((a, b) => compareText(a.id, b.id));
  for (let pass = 0; pass < 3; pass += 1) {
    if (!spreadPass(still, space)) return;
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

/** How a piece of scenery is ordered for drawing: by its point, its room floor, or its building's box. */
function drawableOf(item: SceneItem): Drawable<SceneItem> {
  if (item.footprint === undefined) return { kind: 'point', at: item.at, item };
  return item.layer === 'room' ? { kind: 'room', footprint: item.footprint, item } : { kind: 'box', footprint: item.footprint, item };
}

/** Someone drawn this frame, before they are moved apart: a citizen, or one of the townsfolk (`citizenId` null). */
type Person = Spaced & { item: SceneItem; citizenId: string | null };

/** Where the citizens are this minute, and which of them are indoors and out of sight. */
type Placing = { people: Person[]; indoors: Map<string, string>; hidden: Set<string> };

function placeCitizens(input: FrameInput, rooms: ReadonlyMap<string, Room>, open: ReadonlySet<string>): Placing {
  const houses = new Map(input.houses.map((house) => [house.id, house]));
  const placing: Placing = { people: [], indoors: new Map(), hidden: new Set() };
  for (const citizen of input.citizens) {
    // The dead are never drawn (10.8); their headstone is part of the scenery.
    if (citizen.status === 'dead') continue;
    const track = input.tracks.get(citizen.id);
    const scripted = track === undefined ? null : poseAt(track, input.minute, citizen.status === 'ill');
    if (scripted === null) continue;
    const { pose, room } = staged(scripted, rooms, input.minute);
    const item = citizenItem(citizen, houses.get(citizen.houseId), pose);
    if (room !== null) {
      placing.indoors.set(citizen.id, room.placeId);
      if (!open.has(room.placeId)) placing.hidden.add(citizen.id);
    }
    placing.people.push({ id: item.id, at: item.at, still: !pose.moving, item, citizenId: citizen.id });
  }
  return placing;
}

/** Where a townsperson stands: in the room of a building seen inside, or in the street. */
function townspersonAt(person: Townsperson, rooms: ReadonlyMap<string, Room>, open: ReadonlySet<string>): Point {
  // At a building seen inside, every other townsperson is in the room; the street keeps the rest, and all of them while it is shut.
  const room = open.has(person.placeId) ? rooms.get(person.placeId) : undefined;
  // Their phase, already drawn at random for the hour, decides: half go in, each to a place of their own.
  const inside = room !== undefined && room.slots.length > 0 && person.phase < 0.5;
  return inside ? (room.slots[Math.floor(person.phase * 2 * 997) % room.slots.length] ?? room.door) : { x: person.x, y: person.y };
}

function townsperson(person: Townsperson, rooms: ReadonlyMap<string, Room>, open: ReadonlySet<string>): Person {
  const at = townspersonAt(person, rooms, open);
  const item: SceneItem = { id: `folk:${person.id}`, kind: 'folk', art: `folk.${String(person.variant)}`, options: {}, at, motion: 'breathe' };
  return { id: item.id, at, still: true, item, citizenId: null };
}

/** What a frame needs of its scenery, worked out once for as long as the scenery is the same (D-077). */
type Prepared = { order: (movers: readonly (Drawable<SceneItem> & { kind: 'point' })[]) => SceneItem[]; near: Near; boxes: { id: string; x: number; y: number; width: number; height: number }[] };
const preparedScenery = new WeakMap<readonly SceneItem[], Prepared>();

function prepared(scenery: readonly SceneItem[]): Prepared {
  const known = preparedScenery.get(scenery);
  if (known !== undefined) return known;
  const made: Prepared = {
    order: drawOrderFor(scenery.map(drawableOf)),
    near: nearIndex(obstaclesOf(scenery)),
    boxes: scenery.flatMap((item) => (item.kind === 'building' && item.footprint !== undefined ? [{ id: item.id.replace(/:room$|:front$/, ''), ...item.footprint }] : [])),
  };
  preparedScenery.set(scenery, made);
  return made;
}

/** One frame: the scenery, the citizens where the script puts them this minute, and the townsfolk. */
export function frameOf(input: FrameInput): Frame {
  const rooms = input.rooms ?? new Map<string, Room>();
  const open = input.open ?? new Set<string>();
  const positions = new Map<string, Point>();
  const scenery = prepared(input.scenery);
  const movers: (Drawable<SceneItem> & { kind: 'point' })[] = [];
  const { people, indoors, hidden } = placeCitizens(input, rooms, open);
  for (const person of input.townsfolk) people.push(townsperson(person, rooms, open));

  // Nobody stands in anybody, nor in anything they have not come to use (D-076); nobody is moved through a wall.
  const standing = people.map((person) => ({ person, at: person.at, anchor: person.citizenId === null ? null : person.at, still: person.still }));
  spreadOut(standing.map((entry) => entry.person));
  for (const entry of standing) entry.at = entry.person.at;
  standClear(standing, scenery.near, (from, to) => buildingAt(scenery.boxes, from) !== buildingAt(scenery.boxes, to));
  for (const entry of standing) entry.person.at = entry.at;
  for (const person of people) {
    const item = { ...person.item, at: person.at };
    if (person.citizenId !== null) positions.set(person.citizenId, item.at);
    // A citizen inside a building that is not open to view is placed but not drawn.
    if (person.citizenId === null || !hidden.has(person.citizenId)) movers.push({ kind: 'point', at: item.at, item });
  }
  return { items: scenery.order(movers), positions, indoors, hidden };
}
