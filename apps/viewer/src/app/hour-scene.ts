/**
 * Everything about one loaded hour that stays the same from frame to frame: its ambience, the
 * scenery, the townsfolk, and the names of things. Worked out once when the hour is loaded.
 */
import type { PublishedCitizenProfile, PublishedCitizenSummary, PublishedHouse, PublishedMap } from '@modelora/contracts/published';

import { ambienceOf, type Ambience } from '../env/ambience.ts';
import type { Point } from '../iso/projection.ts';
import type { LoadedHour } from '../playback/player.ts';
import { hashOf } from '../world/random.ts';
import type { Room } from '../world/interiors.ts';
import { backdropOf, groundOf, placesOf, roomsOf, sceneryOf, standable, type GroundTile, type PlaceView, type SceneItem } from '../world/scene.ts';
import { townsfolkOf, type Townsperson } from '../world/townsfolk.ts';
/** Body variants as published (5.2): 0 to 3. The viewer draws more looks than that (lookOfCitizen). */
const PUBLISHED_BODY_VARIANTS = 4;

export type HourScene = {
  loaded: LoadedHour;
  ambience: Ambience;
  /** Names what the ground was made from, so the same ground is laid only once. */
  groundKey: string;
  ground: () => GroundTile[];
  /** The colour of the land beyond what is drawn (D-078). */
  backdrop: string;
  scenery: SceneItem[];
  townsfolk: Townsperson[];
  citizens: PublishedCitizenSummary[];
  houses: readonly PublishedHouse[];
  places: PlaceView[];
  /** The buildings one can look into, by place (HG-3). */
  rooms: Map<string, Room>;
  /** The middle of the square, in tiles. Null on a map without one. */
  square: Point | null;
  /** The name of a citizen or a house, by id. */
  nameOf: (id: string) => string;
  /** The middle of a place, in tiles. */
  placeCentre: (placeId: string) => Point | null;
};

/** A citizen who walked in this hour, before any state lists them: drawn from their profile. */
export function summaryOfProfile(profile: PublishedCitizenProfile): PublishedCitizenSummary {
  return {
    id: profile.id,
    name: profile.name,
    houseId: profile.houseId,
    job: profile.job,
    status: profile.status,
    residence: profile.residence,
    bornHour: profile.bornHour,
    position: null,
    dominantEmotion: profile.dominantEmotion,
    emotionStrength: profile.emotionStrength,
    bodyVariant: hashOf(profile.id) % PUBLISHED_BODY_VARIANTS,
  };
}

/** A name for an id nobody has told us the name of: the id itself, made readable. */
export function nameFromId(id: string): string {
  const parts = id.split(/[./:]/).filter((part) => part.length > 0 && !/^\d+$/.test(part));
  const word = parts.at(-1) ?? id;
  return word.charAt(0).toUpperCase() + word.slice(1).replaceAll('-', ' ');
}

export function hourSceneOf(map: PublishedMap, loaded: LoadedHour, reducedMotion: boolean, newcomers: readonly PublishedCitizenSummary[] = []): HourScene {
  const { state, hour } = loaded;
  const ambient = hour.ambient;
  const ambience = ambienceOf({ weather: ambient.weather, mood: ambient.mood, season: ambient.season, festival: ambient.festival, reducedMotion });
  const places = placesOf(map, state);
  const byId = new Map(places.map((place) => [place.id, place]));
  const square = places.find((place) => place.type === 'square') ?? null;
  const centreOf = (place: PlaceView): Point => ({ x: place.geometry.x + (place.geometry.width - 1) / 2, y: place.geometry.y + (place.geometry.height - 1) / 2 });

  const known = new Set(state.citizens.map((citizen) => citizen.id));
  const citizens = [...state.citizens, ...newcomers.filter((citizen) => !known.has(citizen.id))];
  const names = new Map<string, string>();
  for (const stone of state.headstones) names.set(stone.citizenId, stone.name);
  for (const house of state.houses) names.set(house.id, house.name);
  for (const citizen of citizens) names.set(citizen.id, citizen.name);

  const extra = new Map<string, number>();
  if (square !== null && ambience.squareCrowd > 0) extra.set(square.id, ambience.squareCrowd);

  return {
    loaded,
    ambience,
    groundKey: `${ambience.grass}|${String(ambience.snowCover)}`,
    ground: () => groundOf(map, ambience),
    backdrop: backdropOf(ambience),
    scenery: sceneryOf({ map, state, mood: ambient.mood, ambience }),
    townsfolk: townsfolkOf(ambient.crowds, places.map((place) => place.geometry), loaded.hourId, extra, standable(map, state)),
    citizens,
    houses: state.houses,
    places,
    rooms: roomsOf(map, state),
    square: square === null ? null : centreOf(square),
    nameOf: (id) => names.get(id) ?? nameFromId(id),
    placeCentre: (placeId) => {
      const place = byId.get(placeId);
      return place === undefined ? null : centreOf(place);
    },
  };
}
