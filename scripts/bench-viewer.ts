// `pnpm bench:viewer` (S7.33, MODELORA.md 10.12): the viewer's update loop must average under
// 4 ms a frame with 100 citizens and 200 townsfolk.
//
// It takes one published hour of the demo village, multiplies its citizens to 100 and its crowds
// to the limit of 200 townsfolk, and plays that hour frame by frame through everything the page
// works out before it draws: where everyone is and how they stand, the draw order, the camera,
// the speech bubbles and the sound cues. Drawing itself is the graphics card's work and is not
// counted here; the first-frame test covers the page as a whole.
import { ManifestSchema, PublishedHourSchema, PublishedStateSchema, type PublishedAction, type PublishedHour, type PublishedMap, type PublishedState } from '@modelora/contracts/published';
import { createLogger } from '@modelora/utilities';
import { createHandler, openReader } from '@modelora/viewer-api';

import { hourSceneOf } from '../apps/viewer/src/app/hour-scene.ts';
import { cuesBetween } from '../apps/viewer/src/audio/cues.ts';
import { crowdLevel } from '../apps/viewer/src/audio/manifest.ts';
import { crowdsOf, talkOf, whereNowOf } from '../apps/viewer/src/camera/cues.ts';
import { Director } from '../apps/viewer/src/camera/director.ts';
import { boundView, lookAt, mapToViewport } from '../apps/viewer/src/camera/view.ts';
import { screenToTilePoint, tileToScreen } from '../apps/viewer/src/iso/projection.ts';
import { BubbleQueue } from '../apps/viewer/src/playback/bubbles.ts';
import { buildTracks, spotFinder } from '../apps/viewer/src/playback/timeline.ts';
import { frameOf, withOpenRooms } from '../apps/viewer/src/world/scene.ts';
import { MAX_TOWNSFOLK, townsfolkNear } from '../apps/viewer/src/world/townsfolk.ts';
import { demoDatabase } from '../tests/setup/demo-db.ts';

const CITIZENS = 100;
const LIMIT_MS = 4;
const HOUR_ID = '2026-12-10T12';
/** One town hour at sixty frames a second would be 216,000 frames; every hundredth of a minute is enough to pass through all of it. */
const FRAMES = 6000;
const WARM_UP = 300;
const SCREEN = { width: 1280, height: 720 };

const opened = openReader({ url: demoDatabase() });
const handler = createHandler({ reader: opened.reader, logger: createLogger({ runId: 'bench-viewer', component: 'bench', level: 'fatal' }) });
const get = async (path: string): Promise<unknown> => (await handler(new Request(`http://bench.invalid/api/v1${path}`))).json();
const manifest = ManifestSchema.parse(await get('/manifest'));
if (manifest.map === null) throw new Error('the demo village has no map');
const map: PublishedMap = manifest.map;
const state: PublishedState = PublishedStateSchema.parse(await get(`/states/${HOUR_ID}`));
const hour: PublishedHour = PublishedHourSchema.parse(await get(`/hours/${HOUR_ID}`));
opened.close();

// ---- a hundred citizens: the real ones, and copies of them walking beside them -----------------
const real = state.citizens.filter((citizen) => citizen.status !== 'dead' && citizen.position !== null);
if (real.length === 0) throw new Error('the demo village has nobody to copy');
const inside = (x: number, y: number): [number, number] => [Math.min(map.width - 1, Math.max(0, x)), Math.min(map.height - 1, Math.max(0, y))];
const citizens = [...real];
const actions: PublishedAction[] = [...hour.actions];
// Round after round of copies of every real citizen, the last one cut short at a hundred.
const rounds = Math.ceil((CITIZENS - real.length) / real.length);
for (let copy = 1; copy <= rounds; copy += 1) {
  for (const citizen of real) {
    if (citizens.length >= CITIZENS) break;
    const id = `${citizen.id}-copy${String(copy)}`;
    const [dx, dy] = [(copy % 5) - 2, Math.floor(copy / 5) - 1];
    const position = citizen.position === null ? null : { ...citizen.position, x: inside(citizen.position.x + dx, 0)[0], y: inside(0, citizen.position.y + dy)[1] };
    citizens.push({ ...citizen, id, position });
    for (const action of hour.actions.filter((found) => found.citizenId === citizen.id)) {
      actions.push({ ...action, id: `${action.id.slice(0, -4)}${String(copy).padStart(4, '0')}`, citizenId: id, path: action.path.map(([x, y]) => inside(x + dx, y + dy)) });
    }
  }
}
// ---- two hundred townsfolk: every place as crowded as the limit allows -------------------------
const crowds = map.places.map((place) => ({ placeId: place.id, count: MAX_TOWNSFOLK }));
const crowded: PublishedHour = { ...hour, actions, ambient: { ...hour.ambient, crowds } };
const busy: PublishedState = { ...state, citizens };

const loaded = { hourId: HOUR_ID, state: busy, hour: crowded, tracks: buildTracks(busy, crowded, spotFinder(map.places)) };
const scene = hourSceneOf(map, loaded, false);
const director = new Director();
const bubbles = new BubbleQueue();
const jobs = new Map(scene.citizens.map((citizen) => [citizen.id, citizen.job]));
// The heaviest case since HG-3: every building seen inside at once, as when the visitor zooms right in.
const open = new Set(scene.rooms.keys());
const scenery = withOpenRooms(scene.scenery, scene.rooms, open);

let view = boundView(lookAt({ x: map.width / 2, y: map.height / 2 }, 1), map);
let drawnCitizens = 0;
let drawnFolk = 0;
let items = 0;
let lastMinute = 0;

/** Everything the page works out for one frame, in the order the page does it. */
function frameAt(index: number): void {
  const minute = (index / FRAMES) * 60;
  const realMs = index * (1000 / 60);
  const frame = frameOf({ scenery, citizens: scene.citizens, houses: scene.houses, tracks: loaded.tracks, minute, townsfolk: scene.townsfolk, rooms: scene.rooms, open });

  const onCanvas = (citizenId: string): { x: number; y: number } | null => {
    const at = frame.positions.get(citizenId);
    if (at === undefined) return null;
    const point = mapToViewport(view, SCREEN, tileToScreen(at));
    return point.x >= 0 && point.y >= 0 && point.x <= SCREEN.width && point.y <= SCREEN.height ? point : null;
  };
  // The director is told what is said, where people are, and how many are in the shot (D-077).
  const { positions } = frame;
  const target = director.update({
    realMs,
    minute,
    hints: crowded.hints,
    mainStreet: map.mainStreet,
    whereNow: whereNowOf(positions),
    talk: talkOf(bubbles.pending(), positions),
    crowds: crowdsOf(positions, frame.indoors),
    seen: [...positions.keys()].filter((citizenId) => onCanvas(citizenId) !== null).length,
  });
  view = boundView(lookAt(target, view.zoom), map);
  for (const told of crowded.scenes) if (told.atMinute <= minute && minute - told.atMinute < 2) bubbles.offer(told);
  bubbles.update({ realMs, screen: SCREEN, anchorOf: onCanvas, measure: (text) => ({ width: Math.min(220, 24 + text.length * 6.4), height: 46 }) });

  crowdLevel(townsfolkNear(scene.townsfolk, screenToTilePoint(view.centre), 9));
  cuesBetween({ tracks: loaded.tracks, fromMinute: lastMinute, toMinute: minute, inView: (citizenId) => onCanvas(citizenId) !== null, jobOf: (citizenId) => jobs.get(citizenId) ?? null });
  lastMinute = minute;

  drawnCitizens = Math.max(drawnCitizens, frame.positions.size);
  drawnFolk = Math.max(drawnFolk, frame.items.filter((item) => item.kind === 'folk').length);
  items = Math.max(items, frame.items.length);
}

for (let index = 0; index < WARM_UP; index += 1) frameAt(index);

let slowest = 0;
const started = performance.now();
for (let index = 0; index < FRAMES; index += 1) {
  const before = performance.now();
  frameAt(index);
  slowest = Math.max(slowest, performance.now() - before);
}
const average = (performance.now() - started) / FRAMES;

const enough = drawnCitizens >= CITIZENS && drawnFolk >= MAX_TOWNSFOLK;
const fast = average < LIMIT_MS;
process.stdout.write(`bench:viewer: ${String(FRAMES)} frames of hour ${HOUR_ID}: up to ${String(drawnCitizens)} citizens, ${String(drawnFolk)} townsfolk and ${String(items)} things in a frame\n`);
const shortOf = enough ? '' : `FAILED: ${String(CITIZENS)} citizens and ${String(MAX_TOWNSFOLK)} townsfolk are needed. `;
process.stdout.write(`bench:viewer: ${shortOf}average ${average.toFixed(3)} ms a frame, slowest ${slowest.toFixed(2)} ms (limit ${String(LIMIT_MS)} ms average)${fast ? '' : ' FAILED: too slow'}\n`);
process.exit(enough && fast ? 0 : 1);
