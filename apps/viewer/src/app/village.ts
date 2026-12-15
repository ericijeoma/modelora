/**
 * The village page: wires the data, the clock, the camera, the stage, the panels and the sound
 * together, and runs the frame loop. Everything that decides something lives in the modules this
 * one calls; this one only passes things along.
 */
import type { DateId, Manifest, PublishedCitizenSummary, PublishedEpisode, PublishedMap, PublishedScene, TownMood } from '@modelora/contracts/published';

import { cuesBetween, moodCue } from '../audio/cues.ts';
import { SoundEngine, ambientLevels } from '../audio/engine.ts';
import { crowdLevel, musicFor } from '../audio/manifest.ts';
import { loadSound, loadVolumes, saveSound, saveVolumes, type Volumes } from '../audio/settings.ts';
import { crowdsOf, talkOf, whereNowOf } from '../camera/cues.ts';
import { Director, type Shot } from '../camera/director.ts';
import { approach, nextMode, showsResume, type CameraIntent, type CameraMode } from '../camera/modes.ts';
import { boundView, isCameraKey, keyMove, lookAt, mapToViewport, panBy, pinchFactor, zoomAbout, type Size, type View } from '../camera/view.ts';
import { badgeOf } from '../clock/badge.ts';
import { PlaybackClock, nextReplaySpeed, scrubberFraction, scrubberInstant, type ClockReading } from '../clock/replay.ts';
import { DAY_MS, dateIdAt, dateStartMs, formatTownClock, hourOfDay, hourStartMs, localTimeTooltip } from '../clock/town-time.ts';
import { DataClient, DataError, type FetchLike } from '../data/client.ts';
import { glowsAt, overlayAt } from '../env/daylight.ts';
import { screenToTilePoint, tileToScreen, type Point } from '../iso/projection.ts';
import { BubbleQueue, bubbleSize, type Bubble } from '../playback/bubbles.ts';
import { Player, quietSinceMs, type LoadedHour, type PlayerView } from '../playback/player.ts';
import { poseAt } from '../playback/timeline.ts';
import { Stage, type Life } from '../render/stage.ts';
import { readStored, writeStored, type StorageSource } from '../storage/safe-storage.ts';
import { CONTACT_ADDRESS, DISCLAIMER_FIRST_SENTENCE, aboutPanel } from '../ui/about.ts';
import { citizenCard } from '../ui/card.ts';
import { contactPanel } from '../ui/contact.ts';
import { portraitCanvas } from '../ui/portrait.ts';
import { ChronicleView, chronicleEntries, type ChronicleEntry } from '../ui/chronicle.ts';
import { el, need, needOf } from '../ui/dom.ts';
import { episodesPanel } from '../ui/episodes.ts';
import { followList, noticeList } from '../ui/lists.ts';
import { Panel } from '../ui/panel.ts';
import { clearProblem, showProblem } from '../ui/problem.ts';
import { RECAP_SCENE_MS, markRecapSeen, recapIsDue, recapTour } from '../ui/recap.ts';
import { soundPanel } from '../ui/sound-panel.ts';
import { renderStorylines } from '../ui/storylines.ts';
import { sceneSummary } from '../ui/summary.ts';
import { pickAt } from '../world/pick.ts';
import { frameOf, lookOfCitizen, withOpenRooms, type Frame, type SceneItem } from '../world/scene.ts';
import { townsfolkNear } from '../world/townsfolk.ts';
import { DayHours } from './day-hours.ts';
import { hourSceneOf, summaryOfProfile, type HourScene } from './hour-scene.ts';
import { LEAD_IN_MS, tourOf, tourStepAt, type Tour } from './tour.ts';
import { compareText } from '../order.ts';

export type VillageDeps = {
  fetch: FetchLike;
  /** The visitor's clock. */
  now: () => number;
  storage: StorageSource;
  reducedMotion: boolean;
  createAudioContext: () => AudioContext;
  random: () => number;
};

/** What the page tells its end-to-end tests about itself, as it is at the moment of asking. */
export type VillageProbe = {
  ready: boolean;
  frames: number;
  mode: string;
  zoom: number;
  sound: boolean;
  /** The places whose building is open to view: seen inside (HG-3). */
  open: string[];
  /** The buildings in sight, each with a point on its roof to click (HG-3: a click looks inside). */
  roofs: { placeId: string; x: number; y: number }[];
  /** Who is inside a building just now, and which: citizen id to place id. */
  inside: Record<string, string>;
  /** Whether the sound is to be on (HG-3: by default), and the music that is playing. */
  soundOn: boolean;
  music: string | null;
  /** The particle effects that are running. */
  particles: string[];
  /** Where each citizen in sight is on the canvas, in CSS pixels. */
  citizens: { id: string; name: string; x: number; y: number }[];
  board: Point | null;
};

/** The manifest is asked for again this often, to learn of newly published hours. */
const MANIFEST_EVERY_MS = 60_000;
/** The words on the page are brought up to date this often; the picture every frame. */
const HUD_EVERY_MS = 250;
const SUMMARY_EVERY_MS = 5000;
/** A press that moves less than this is a click, not a drag. */
const DRAG_THRESHOLD = 5;
/** The place a director's shot is at, when it is at one: the building to look inside. */
function placeOfShot(shot: Shot | null): string | null {
  if (shot === null || shot.kind === 'pan') return null;
  return shot.kind === 'scene' ? shot.hint.placeId : shot.placeId;
}

/** The zoom a tour looks at its scenes with. */
const TOUR_ZOOM = 1.4;
const WHEEL_STEP = 1.1;
/** A scene is offered to the bubbles for this many minutes after it begins. */
const SCENE_WINDOW_MINUTES = 2;
/** How far from the middle of the picture, in tiles, townsfolk still count as near (10.3). */
const CROWD_RADIUS = 9;
/** From this close, every building in sight is seen inside, like a dolls' house (HG-3). */
const DOLLHOUSE_ZOOM = 1.4;
/** A Chronicle entry this recent is shown by moving the camera; an older one by replaying it. */
const RECENT_MS = 5 * 60_000;
const EPISODES_PER_PAGE = 7;
/** Remembers that the visitor hid the tips on how to look around. */
const HINT_HIDDEN_KEY = 'modelora.hint.hidden.v1';
const FIRST_FRAME_MARK = 'modelora-first-frame';

/** How hard the wind blows the trees and banners: hardest in rain, a little in snow. */
function windOf(weather: string): number {
  if (weather === 'rain') return 1.8;
  if (weather === 'snow') return 1.3;
  return 1;
}

/** The motions the hour calls for (HG-3): birds by day, cloud shadows, fireflies on warm nights, the wind. */
function lifeOf(hour: number, ambient: { weather: string; season: string }): Life {
  const day = hour >= 6 && hour < 19;
  const wet = ambient.weather === 'rain' || ambient.weather === 'snow';
  return {
    birds: day && !wet && ambient.weather !== 'fog',
    clouds: day && (ambient.weather === 'cloudy' || ambient.weather === 'clear'),
    fireflies: !day && !wet && (ambient.season === 'summer' || ambient.season === 'spring'),
    wind: windOf(ambient.weather),
  };
}

function onScreen(point: Point, screen: Size): boolean {
  return point.x >= 0 && point.y >= 0 && point.x <= screen.width && point.y <= screen.height;
}

/** How far outside the picture, in pixels, the middle of a building may be and its rooms still be seen. */
const ROOM_SIGHT_MARGIN = 80;
/** Whether a point is on the picture or within the margin around it. */
function nearScreen(point: Point, screen: Size): boolean {
  return point.x > -ROOM_SIGHT_MARGIN && point.y > -ROOM_SIGHT_MARGIN && point.x < screen.width + ROOM_SIGHT_MARGIN && point.y < screen.height + ROOM_SIGHT_MARGIN;
}

/** The middle tile of a footprint. */
function middleOf(footprint: { x: number; y: number; width: number; height: number }): Point {
  return { x: footprint.x + (footprint.width - 1) / 2, y: footprint.y + (footprint.height - 1) / 2 };
}

/** Starts the page. Resolves once the village is being drawn; rejects when it cannot be. */
export async function startVillage(deps: VillageDeps): Promise<() => VillageProbe> {
  need('disclaimer').textContent = DISCLAIMER_FIRST_SENTENCE;
  const client = new DataClient({ fetch: deps.fetch, now: deps.now });
  const manifest = await client.manifest();
  // Before the founding there is no village to draw: the manifest has no founding hour (9.4). The
  // broadcast may publish the map already, since it comes from the rules alone.
  if (manifest.foundingHour === null || manifest.map === null) throw new DataError('unfounded', '/manifest', 'the manifest has no founding hour or no map: the village is not founded');
  const stage = await Stage.create(needOf('stage', HTMLCanvasElement));
  const village = new Village(deps, client, manifest, manifest.map, stage);
  village.start();
  return () => village.probe();
}

class Village {
  readonly #deps: VillageDeps;
  readonly #client: DataClient;
  readonly #stage: Stage;
  /** The map the page was opened with. The village's map never changes (5.1). */
  readonly #villageMap: PublishedMap;
  readonly #clock: PlaybackClock;
  readonly #player: Player;
  readonly #director = new Director();
  readonly #bubbles = new BubbleQueue();
  readonly #dayHours: DayHours;
  readonly #sound: SoundEngine;
  readonly #panel: Panel;
  readonly #chronicle: ChronicleView;
  /** Citizens who act in an hour before any state lists them. Null while their profile is on its way. */
  readonly #newcomers = new Map<string, PublishedCitizenSummary | null>();
  readonly #bubbleElements = new Map<string, HTMLElement>();
  readonly #map: Size;

  #manifest: Manifest;
  #mode: CameraMode = { kind: 'director' };
  #view: View;
  #scene: HourScene | null = null;
  #frame: Frame = { items: [], positions: new Map(), indoors: new Map(), hidden: new Set() };
  /** Buildings the visitor has opened by clicking them, by place. */
  readonly #openedByHand = new Set<string>();
  #open: ReadonlySet<string> = new Set();
  #lastScenery: { of: readonly SceneItem[]; openKey: string; items: SceneItem[] } | null = null;
  /** Whether the camera is looking at someone inside a building: the music goes indoors with it. */
  #lookingIndoors = false;
  /** The visitor's choice: sound on (the default, HG-3) or off. */
  #soundOn = true;
  #reading: ClockReading = { mode: 'live', townMs: 0, speed: 1, replayDate: null };
  #playerView: PlayerView | null = null;
  #volumes: Volumes;
  #tour: { tour: Tour; startedAt: number; step: number; afterwards: () => void } | null = null;
  #lastFrameAt = 0;
  #lastHud = 0;
  #lastSummary = 0;
  #lastMinute: { hourId: string; minute: number } | null = null;
  #lastMood: TownMood | null = null;
  #lastHourId: string | null = null;
  #chronicleKey = '';
  #storyVersion = -1;
  #storylinesKey = '';
  #dayAsked = { date: '', at: 0 };
  #hovered: SceneItem | null = null;
  #recapChecked = false;
  #ready = false;

  constructor(deps: VillageDeps, client: DataClient, manifest: Manifest, map: PublishedMap, stage: Stage) {
    this.#deps = deps;
    this.#client = client;
    this.#manifest = manifest;
    this.#stage = stage;
    this.#villageMap = map;
    this.#map = { width: map.width, height: map.height };
    this.#clock = new PlaybackClock(client.clockOffsetMs ?? 0);
    this.#player = new Player({
      data: { day: (date) => client.day(date), hour: (hourId, rev) => client.hour(hourId, rev), state: (hourId) => client.state(hourId) },
      map,
      latestHour: manifest.latestHour,
      foundingHour: manifest.foundingHour,
      now: deps.now,
    });
    this.#dayHours = new DayHours((hourId, rev) => client.hour(hourId, rev));
    this.#volumes = loadVolumes(deps.storage);
    this.#soundOn = loadSound(deps.storage) === 'on';
    this.#sound = new SoundEngine({ createContext: deps.createAudioContext, fetch: (url) => deps.fetch(url), random: deps.random }, this.#volumes);
    this.#panel = new Panel({
      onOpen: () => {
        this.#sound.play('sfx.ui.open');
      },
      onClose: () => {
        this.#sound.play('sfx.ui.close');
      },
    });
    this.#chronicle = new ChronicleView(need('chronicle'), (entry) => {
      this.#showEntry(entry);
    });
    const [first] = map.mainStreet;
    this.#view = lookAt(first === undefined ? { x: this.#map.width / 2, y: this.#map.height / 2 } : { x: first[0], y: first[1] }, 1);
  }

  probe(): VillageProbe {
    const centreOf = (item: SceneItem): Point | null => {
      const box = this.#stage.boxOf(item, this.#view);
      return box === null ? null : { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    };
    const board = this.#frame.items.find((item) => item.kind === 'noticeboard');
    return {
      ready: this.#ready,
      frames: this.#stage.framesDrawn,
      mode: this.#mode.kind,
      zoom: this.#view.zoom,
      sound: this.#sound.enabled,
      soundOn: this.#soundOn,
      music: this.#sound.music,
      open: [...this.#open].sort(compareText),
      roofs: this.#frame.items.flatMap((item) => {
        const box = item.kind === 'building' && item.placeId !== undefined && item.layer === undefined ? this.#stage.boxOf(item, this.#view) : null;
        if (box === null || item.placeId === undefined) return [];
        // On a roof, a third of the way down; on the low front walls of an open room, their middle.
        const point = { x: box.left + box.width / 2, y: box.top + box.height * (this.#open.has(item.placeId) ? 0.5 : 0.3) };
        return onScreen(point, this.#stage.screen) ? [{ placeId: item.placeId, x: point.x, y: point.y }] : [];
      }),
      inside: Object.fromEntries(this.#frame.indoors),
      particles: [...(this.#scene?.ambience.particles ?? [])],
      citizens: this.#frame.items.flatMap((item) => {
        const at = item.kind === 'citizen' ? centreOf(item) : null;
        return at === null || item.citizenId === undefined || !onScreen(at, this.#stage.screen) ? [] : [{ id: item.citizenId, name: item.label ?? '', x: at.x, y: at.y }];
      }),
      board: board === undefined ? null : centreOf(board),
    };
  }

  start(): void {
    this.#bindControls();
    this.#bindCanvas();
    setInterval(() => {
      void this.#client.manifest().then(
        (manifest) => {
          this.#manifest = manifest;
          this.#player.setLatestHour(manifest.latestHour);
        },
        () => undefined,
      );
    }, MANIFEST_EVERY_MS);
    const loop = (): void => {
      this.#tick();
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  // ---------------------------------------------------------------- the frame

  #tick(): void {
    const realMs = this.#deps.now();
    const elapsed = this.#lastFrameAt === 0 ? 0 : realMs - this.#lastFrameAt;
    this.#lastFrameAt = realMs;
    this.#stage.resize();
    this.#stepTour(realMs);

    const reading = this.#clock.read(realMs);
    this.#reading = reading;
    const view = this.#player.view(reading.townMs);
    this.#playerView = view;
    const { loaded } = view;
    if (loaded === null) {
      this.#showWaiting(view);
      this.#hud(realMs);
      return;
    }
    clearProblem(need('problem'));
    need('loading').hidden = true;

    const scene = this.#sceneOf(loaded, view);
    const open = this.#openRooms(scene, realMs);
    this.#open = open;
    const frame = frameOf({ scenery: this.#sceneryWith(scene, open), citizens: scene.citizens, houses: scene.houses, tracks: loaded.tracks, minute: view.minute, townsfolk: scene.townsfolk, rooms: scene.rooms, open });
    this.#frame = frame;
    this.#aim(realMs, elapsed, view, scene, frame);
    this.#speak(realMs, view, scene, frame);
    this.#sounds(view, scene, frame);

    const hour = hourOfDay(reading.townMs);
    this.#stage.setGround(scene.groundKey, scene.ground, scene.backdrop);
    this.#stage.draw({
      view: this.#view,
      items: frame.items,
      overlay: overlayAt(hour),
      tint: scene.ambience.tint,
      desaturation: scene.ambience.desaturation,
      glow: glowsAt(hour),
      particles: scene.ambience.particles,
      confettiAt: scene.square,
      realMs,
      calm: this.#deps.reducedMotion,
      life: lifeOf(hour, scene.loaded.hour.ambient),
    });
    if (!this.#ready) {
      this.#ready = true;
      // Read by the first-frame check (10.12).
      performance.mark(FIRST_FRAME_MARK);
    }
    this.#nameTag();
    this.#hud(realMs);
  }

  /** The hour's scene, made again only when another hour is loaded or a newcomer's profile arrives. */
  #sceneOf(loaded: LoadedHour, view: PlayerView): HourScene {
    const listed = new Set(loaded.state.citizens.map((citizen) => citizen.id));
    const strangers = [...loaded.tracks.keys()].filter((id) => !listed.has(id));
    for (const id of strangers) {
      if (this.#newcomers.has(id)) continue;
      this.#newcomers.set(id, null);
      void this.#client.citizen(id).then(
        (profile) => {
          this.#newcomers.set(id, summaryOfProfile(profile));
        },
        () => undefined,
      );
    }
    const known = strangers.flatMap((id) => this.#newcomers.get(id) ?? []);
    const current = this.#scene;
    if (current !== null && current.loaded === loaded && current.citizens.length === loaded.state.citizens.length + known.length) return current;

    const scene = hourSceneOf(this.#villageMap, loaded, this.#deps.reducedMotion, known);
    this.#scene = scene;
    // Another hour has other words: the page is brought up to date at once, whatever the visitor's clock does.
    this.#lastHud = 0;
    if (this.#lastHourId !== loaded.hourId) {
      // Each town hour is struck on the bell; a change of mood has its jingle (10.3).
      if (this.#lastHourId !== null && view.hourId === loaded.hourId) this.#sound.play('sfx.bell.hour');
      const jingle = moodCue(this.#lastMood, loaded.hour.ambient.mood);
      if (jingle !== null) this.#sound.play(jingle);
      this.#lastMood = loaded.hour.ambient.mood;
      this.#lastHourId = loaded.hourId;
    }
    return scene;
  }

  /** Points the camera, by its mode. */
  #aim(realMs: number, elapsed: number, view: PlayerView, scene: HourScene, frame: Frame): void {
    const step = this.#tour === null ? null : tourStepAt(this.#tour.tour, realMs - this.#tour.startedAt);
    if (step !== null) {
      const at = scene.placeCentre(step.scene.placeId);
      if (at !== null) this.#view = boundView(lookAt(at, TOUR_ZOOM), this.#map);
      return;
    }
    if (this.#mode.kind === 'director') {
      this.#aimDirector(realMs, view, scene, frame);
      return;
    }
    if (this.#mode.kind === 'follow') {
      const at = frame.positions.get(this.#mode.citizenId);
      if (at === undefined) {
        this.#intend({ type: 'lost', citizenId: this.#mode.citizenId });
        return;
      }
      const target = tileToScreen(at);
      const centre = this.#deps.reducedMotion ? target : approach(this.#view.centre, target, elapsed);
      this.#view = boundView({ centre, zoom: this.#view.zoom }, this.#map);
    }
  }
  /** The director's shot this frame: told what is said, where people are, and how many are in the shot now (D-077). */
  #aimDirector(realMs: number, view: PlayerView, scene: HourScene, frame: Frame): void {
    const { positions } = frame;
    const eased = this.#director.update({
      realMs,
      minute: view.minute,
      hints: view.outOfScript ? [] : scene.loaded.hour.hints,
      mainStreet: this.#villageMap.mainStreet,
      whereNow: whereNowOf(positions),
      talk: view.outOfScript ? [] : talkOf(this.#bubbles.pending(), positions),
      crowds: crowdsOf(positions, frame.indoors),
      seen: [...positions.keys()].filter((citizenId) => this.#onCanvas(frame, citizenId) !== null).length,
    });
    const shot = this.#director.shot;
    // Under reduced motion the camera cuts to a shot instead of easing to it (10.12); the street is still panned.
    const target = this.#deps.reducedMotion && shot !== null && shot.kind !== 'pan' ? shot.target : eased;
    this.#view = boundView(lookAt(target, this.#view.zoom), this.#map);
  }


  /**
   * The buildings seen inside this frame (HG-3): those the visitor opened, the one where the
   * director's scene is, the one the citizen followed is in, and the one a tour is looking at.
   */
  #openRooms(scene: HourScene, realMs: number): Set<string> {
    const open = new Set<string>();
    for (const placeId of this.#openedByHand) if (scene.rooms.has(placeId)) open.add(placeId);
    if (this.#view.zoom >= DOLLHOUSE_ZOOM) for (const placeId of this.#roomsInSight(scene)) open.add(placeId);
    const lookedInto = this.#roomsLookedInto(scene, realMs);
    for (const placeId of lookedInto) open.add(placeId);
    this.#lookingIndoors = lookedInto.length > 0;
    return open;
  }

  /** The buildings whose middle is in sight, in the order of the scene's rooms. */
  #roomsInSight(scene: HourScene): string[] {
    const screen = this.#stage.screen;
    const inSight: string[] = [];
    for (const room of scene.rooms.values()) {
      if (nearScreen(mapToViewport(this.#view, screen, tileToScreen(middleOf(room.footprint))), screen)) inSight.push(room.placeId);
    }
    return inSight;
  }

  /**
   * The scenery with these rooms open: the same list as the frame before while the hour and the open
   * rooms are the same, so that what a frame works out from its scenery is worked out once (D-077).
   */
  #sceneryWith(scene: HourScene, open: ReadonlySet<string>): SceneItem[] {
    const openKey = [...open].sort(compareText).join('|');
    const last = this.#lastScenery;
    if (last?.of === scene.scenery && last.openKey === openKey) return last.items;
    const items = withOpenRooms(scene.scenery, scene.rooms, open);
    this.#lastScenery = { of: scene.scenery, openKey, items };
    return items;
  }

  /** The buildings the camera is looking inside: the one a tour is at, the director's scene, the one the citizen followed is in. */
  #roomsLookedInto(scene: HourScene, realMs: number): string[] {
    const looked: string[] = [];
    const step = this.#tour === null ? null : tourStepAt(this.#tour.tour, realMs - this.#tour.startedAt);
    if (step !== null && scene.rooms.has(step.scene.placeId)) looked.push(step.scene.placeId);
    // The director looks inside the building its shot is in: its scene's, the told scene's, the gathering's.
    const shotPlace = placeOfShot(this.#director.shot);
    if (this.#mode.kind === 'director' && shotPlace !== null && scene.rooms.has(shotPlace)) looked.push(shotPlace);
    const inside = this.#mode.kind === 'follow' ? this.#frame.indoors.get(this.#mode.citizenId) : undefined;
    if (inside !== undefined) looked.push(inside);
    return looked;
  }

  /** Where a citizen is on the canvas. Null when they are not in sight, or inside a building seen from outside. */
  #onCanvas(frame: Frame, citizenId: string): Point | null {
    if (frame.hidden.has(citizenId)) return null;
    const at = frame.positions.get(citizenId);
    if (at === undefined) return null;
    const screen = this.#stage.screen;
    const point = mapToViewport(this.#view, screen, tileToScreen(at));
    return onScreen(point, screen) ? point : null;
  }

  /** Offers the scenes, and the small talk (D-067), whose moment has come. */
  #offerSpeech(view: PlayerView, scene: HourScene, frame: Frame): void {
    if (view.outOfScript || scene.loaded.hourId !== view.hourId) return;
    const due = (minute: number): boolean => minute <= view.minute && view.minute - minute < SCENE_WINDOW_MINUTES;
    for (const told of scene.loaded.hour.scenes) {
      if (due(told.atMinute)) this.#bubbles.offer(told);
    }
    // A citizen's small talk comes when they reach the spot of their action, and only while they are in
    // sight: lines nobody could see would fill the queue and push out the lines of those on screen.
    for (const action of scene.loaded.hour.actions) {
      if (action.says === undefined || !due(action.startMinute + Math.ceil(action.walkMinutes))) continue;
      if (this.#onCanvas(frame, action.citizenId) !== null) this.#bubbles.say({ id: `say:${action.id}`, speakerId: action.citizenId, text: action.says });
    }
  }

  /** Offers what is due to be said, and puts its bubbles on the page. */
  #speak(realMs: number, view: PlayerView, scene: HourScene, frame: Frame): void {
    this.#offerSpeech(view, scene, frame);
    const bubbles = this.#bubbles.update({ realMs, screen: this.#stage.screen, anchorOf: (citizenId) => this.#onCanvas(frame, citizenId), measure: (text, speakerId) => bubbleSize(text, scene.nameOf(speakerId)) });
    this.#showBubbles(bubbles, scene);
  }

  #showBubbles(bubbles: readonly Bubble[], scene: HourScene): void {
    const layer = need('bubbles');
    const seen = new Set<string>();
    for (const bubble of bubbles) {
      const key = `${bubble.sceneId}:${bubble.speakerId}:${bubble.text}`;
      seen.add(key);
      let element = this.#bubbleElements.get(key);
      if (element === undefined) {
        // The model's words go in as text, never as markup (S7.31).
        const chatter = bubble.kind === 'chatter';
        element = el('div', { class: chatter ? 'bubble chatter' : 'bubble', attrs: chatter ? { 'data-say': bubble.sceneId } : { 'data-scene': bubble.sceneId } }, [el('div', { class: 'speaker', text: scene.nameOf(bubble.speakerId) }), el('div', { class: 'line', text: bubble.text })]);
        this.#bubbleElements.set(key, element);
        layer.appendChild(element);
      }
      element.style.left = `${String(Math.round(bubble.rect.x))}px`;
      element.style.top = `${String(Math.round(bubble.rect.y))}px`;
      element.style.width = `${String(Math.round(bubble.rect.width))}px`;
      element.style.height = `${String(Math.round(bubble.rect.height))}px`;
    }
    for (const [key, element] of this.#bubbleElements) {
      if (seen.has(key)) continue;
      element.remove();
      this.#bubbleElements.delete(key);
    }
  }

  #sounds(view: PlayerView, scene: HourScene, frame: Frame): void {
    const middle = screenToTilePoint(this.#view.centre);
    const hour = hourOfDay(this.#reading.townMs);
    this.#sound.setAmbient(ambientLevels({ night: glowsAt(hour), rain: scene.loaded.hour.ambient.weather === 'rain', crowd: crowdLevel(townsfolkNear(scene.townsfolk, middle, CROWD_RADIUS)) }));
    const { ambient } = scene.loaded.hour;
    this.#sound.setMusic(musicFor({ mood: ambient.mood, festival: ambient.festival, night: glowsAt(hour), indoors: this.#lookingIndoors }));
    const last = this.#lastMinute;
    this.#lastMinute = { hourId: view.hourId, minute: view.minute };
    if (!this.#sound.enabled || last?.hourId !== view.hourId || view.outOfScript) return;
    const jobs = new Map(scene.citizens.map((citizen) => [citizen.id, citizen.job]));
    const cues = cuesBetween({
      tracks: scene.loaded.tracks,
      fromMinute: last.minute,
      toMinute: view.minute,
      inView: (citizenId) => this.#onCanvas(frame, citizenId) !== null,
      jobOf: (citizenId) => jobs.get(citizenId) ?? null,
    });
    for (const cue of cues) this.#sound.play(cue);
  }

  /** Nothing can be drawn yet: say why, where the village would be. */
  #showWaiting(view: PlayerView): void {
    const problem = need('problem');
    const loading = need('loading');
    if (view.failure !== null) {
      loading.hidden = true;
      if (problem.hidden) {
        showProblem(problem, view.failure, () => {
          clearProblem(problem);
          loading.hidden = false;
          this.#player.retry();
        });
      }
      return;
    }
    if (view.outOfScript && this.#manifest.latestHour === null) loading.textContent = 'The village has not been founded yet. Come back soon.';
  }

  // ------------------------------------------------------------- the words

  #hud(realMs: number): void {
    // The words are brought up to date a few times a second, and at once when more of the day's story has arrived.
    const news = this.#dayHours.version !== this.#storyVersion;
    if (!news && this.#lastHud !== 0 && realMs - this.#lastHud < HUD_EVERY_MS) return;
    this.#storyVersion = this.#dayHours.version;
    this.#lastHud = realMs;
    const reading = this.#reading;
    const scene = this.#scene;

    const text = this.#showClock(reading.townMs);
    this.#showBadge(reading);

    const mood = scene === null ? '' : `mood: ${scene.loaded.hour.ambient.mood}`;
    const moodElement = need('mood');
    if (moodElement.textContent !== mood) moodElement.textContent = mood;

    this.#showControls(reading, text);

    if (scene === null) return;
    this.#story(realMs, reading, scene);
    if (this.#lastSummary === 0 || realMs - this.#lastSummary >= SUMMARY_EVERY_MS) {
      this.#lastSummary = realMs;
      need('scene-summary').textContent = this.#summary(text, scene);
    }
    // The recap plays by itself on the first visit of a town day (10.10).
    if (!this.#recapChecked) {
      this.#recapChecked = true;
      this.#startRecap(false);
    }
  }

  /** Puts the town's time on the clock, with the visitor's own time beside it. Gives back the clock's text. */
  #showClock(townMs: number): string {
    const clock = need('clock');
    const text = formatTownClock(townMs, this.#manifest.foundingHour);
    if (clock.textContent !== text) {
      clock.textContent = text;
      const local = localTimeTooltip(townMs);
      clock.title = local;
      clock.setAttribute('aria-label', `${text}. ${local}`);
      need('clock-local').textContent = local;
    }
    return text;
  }

  /** The badge that says whether the village is live, catching up or replayed, and the banner under it. */
  #showBadge(reading: ClockReading): void {
    const badge = badgeOf({ mode: reading.mode, nowMs: reading.townMs, latestHour: this.#manifest.latestHour, status: this.#manifest.status, replayDate: reading.replayDate });
    const badgeElement = need('badge');
    if (badgeElement.textContent !== badge.text) badgeElement.textContent = badge.text;
    badgeElement.dataset.kind = badge.kind;
    const banner = need('banner');
    banner.hidden = badge.banner === null;
    if (badge.banner !== null && banner.textContent !== badge.banner) banner.textContent = badge.banner;
  }

  /** The replay bar and the state of the camera and sound buttons. `clockText` is what the clock says. */
  #showControls(reading: ClockReading, clockText: string): void {
    const touring = this.#tour !== null;
    need('replay-bar').hidden = reading.mode !== 'replay' || touring;
    if (reading.replayDate !== null) {
      need('replay-speed').textContent = `${String(reading.speed)}x`;
      const scrubber = needOf('scrubber', HTMLInputElement);
      if (document.activeElement !== scrubber) scrubber.value = String(Math.round(scrubberFraction(reading.replayDate, reading.townMs) * 1000));
      scrubber.setAttribute('aria-valuetext', clockText);
    }
    need('resume-director').hidden = !showsResume(this.#mode) || touring;
    for (const kind of ['director', 'follow', 'free'] as const) need(`mode-${kind}`).setAttribute('aria-pressed', String(this.#mode.kind === kind));
    need('open-sound').setAttribute('aria-pressed', String(this.#soundOn));
  }

  #summary(clock: string, scene: HourScene): string {
    const screen = this.#stage.screen;
    const view = this.#playerView;
    const minute = view?.minute ?? 0;
    const inSight = scene.citizens.flatMap((citizen) => {
      const point = this.#onCanvas(this.#frame, citizen.id);
      if (point === null) return [];
      const track = scene.loaded.tracks.get(citizen.id);
      const pose = track === undefined ? null : poseAt(track, minute);
      return [{ name: citizen.name, verb: pose?.action ? pose.verb : null, away: Math.hypot(point.x - screen.width / 2, point.y - screen.height / 2) }];
    });
    inSight.sort((a, b) => a.away - b.away);
    return sceneSummary({
      clock,
      mood: scene.loaded.hour.ambient.mood,
      weather: scene.loaded.hour.ambient.weather,
      inSight,
      townsfolk: townsfolkNear(scene.townsfolk, screenToTilePoint(this.#view.centre), CROWD_RADIUS),
      quiet: view !== null && quietSinceMs(view) !== null,
    });
  }

  /** The Chronicle and the Storylines. */
  #story(realMs: number, reading: ClockReading, scene: HourScene): void {
    const date = dateIdAt(reading.townMs);
    // No day before the founding day was ever published: it is not asked for (it would answer 404).
    const founding = this.#manifest.foundingHour;
    const beforeFounding = founding !== null && date < dateIdAt(hourStartMs(founding));
    if (!beforeFounding && (this.#dayAsked.date !== date || realMs - this.#dayAsked.at > MANIFEST_EVERY_MS)) {
      this.#dayAsked = { date, at: realMs };
      void this.#client.day(date).then(
        (day) => {
          this.#dayHours.want(day);
        },
        () => undefined,
      );
    }
    const key = `${date}|${String(this.#dayHours.version)}|${String(Math.floor(reading.townMs / 60_000))}`;
    if (key !== this.#chronicleKey) {
      this.#chronicleKey = key;
      this.#chronicle.render(chronicleEntries(this.#dayHours.hoursOf(date), reading.townMs, scene.nameOf));
    }
    if (this.#storylinesKey !== scene.loaded.hourId) {
      this.#storylinesKey = scene.loaded.hourId;
      renderStorylines(need('storylines'), scene.loaded.state.storylines, {
        nameOf: scene.nameOf,
        canMeet: (subjectId) => scene.citizens.some((citizen) => citizen.id === subjectId),
        meet: (citizenId) => {
          this.#openCard(citizenId);
        },
      });
    }
  }

  /** The name over whoever the pointer is on, or whoever is followed (10.8). */
  #nameTag(): void {
    const tag = need('name-tag');
    const mode = this.#mode;
    const followed = mode.kind === 'follow' ? this.#frame.items.find((item) => item.kind === 'citizen' && item.citizenId === mode.citizenId) : undefined;
    const wanted = this.#hovered ?? followed;
    const current = wanted === undefined ? undefined : this.#frame.items.find((item) => item.id === wanted.id);
    const box = current === undefined ? null : this.#stage.boxOf(current, this.#view);
    if (current?.label === undefined || box === null) {
      tag.hidden = true;
      return;
    }
    if (tag.textContent !== current.label) tag.textContent = current.label;
    tag.style.left = `${String(Math.round(box.left + box.width / 2))}px`;
    tag.style.top = `${String(Math.round(box.top - 18))}px`;
    tag.hidden = false;
  }

  // ----------------------------------------------------- camera and controls

  #intend(intent: CameraIntent): void {
    const before = this.#mode;
    this.#mode = nextMode(before, intent);
    if (this.#mode.kind === 'director' && before.kind !== 'director') this.#director.reset();
    this.#lastHud = 0;
  }

  /** The visitor moves the camera by hand: the mode becomes Free. */
  #manual(move: (view: View) => View): void {
    if (this.#tour !== null) return;
    this.#intend({ type: 'manual' });
    this.#view = move(this.#view);
  }

  /** Moves the time: to an instant in the past, or, with null, to live. */
  #seek(townMs: number | null): void {
    if (townMs === null) this.#clock.goLive();
    else this.#clock.replayFrom(townMs, this.#deps.now());
    this.#director.reset();
    this.#bubbles.clear();
    this.#lastMinute = null;
    this.#lastHud = 0;
  }

  #bindControls(): void {
    const click = (id: string, action: () => void): void => {
      need(id).addEventListener('click', () => {
        this.#sound.play('sfx.ui.click');
        action();
      });
    };
    click('mode-director', () => {
      this.#intend({ type: 'resume-director' });
    });
    click('resume-director', () => {
      this.#intend({ type: 'resume-director' });
    });
    click('mode-free', () => {
      this.#intend({ type: 'manual' });
    });
    click('mode-follow', () => {
      this.#openFollowList();
    });
    click('open-about', () => {
      this.#panel.show('about', 'About Modelora', [
        aboutPanel(CONTACT_ADDRESS, () => {
          this.#panel.show('contact', 'Write to the maintainer', [contactPanel({ send: (message) => this.#client.contact(message) })]);
        }),
      ]);
    });
    click('open-sound', () => {
      this.#lastHud = 0;
      this.#openSound();
    });
    this.#armSound();
    click('open-episodes', () => {
      this.#openEpisodes(EPISODES_PER_PAGE);
    });
    click('open-recap', () => {
      this.#startRecap(true);
    });
    // The visitor's own time, shown beside the town's for as long as the clock is left pressed.
    const clock = need('clock');
    const localTime = need('clock-local');
    click('clock', () => {
      localTime.hidden = !localTime.hidden;
      clock.setAttribute('aria-expanded', String(!localTime.hidden));
    });
    click('go-live', () => {
      this.#seek(null);
    });
    click('replay-speed', () => {
      this.#clock.setSpeed(nextReplaySpeed(this.#reading.speed), this.#deps.now());
      this.#lastHud = 0;
    });
    // How to look around (HG-3): shown until the visitor hides it, and to be had again from the "?".
    const hint = need('hint');
    const reopen = need('hint-open');
    const showHint = (shown: boolean): void => {
      hint.hidden = !shown;
      reopen.hidden = shown;
    };
    showHint(readStored(this.#deps.storage, HINT_HIDDEN_KEY) !== 'yes');
    click('hint-close', () => {
      showHint(false);
      writeStored(this.#deps.storage, HINT_HIDDEN_KEY, 'yes');
    });
    click('hint-open', () => {
      showHint(true);
      writeStored(this.#deps.storage, HINT_HIDDEN_KEY, 'no');
    });
    const scrubber = needOf('scrubber', HTMLInputElement);
    scrubber.addEventListener('input', () => {
      const date = this.#reading.replayDate;
      if (date !== null) this.#seek(scrubberInstant(date, Number(scrubber.value) / 1000));
    });
  }

  #bindCanvas(): void {
    const canvas = needOf('stage', HTMLCanvasElement);
    const pointers = new Map<number, Point>();
    let pressedAt: Point | null = null;
    let dragged = false;
    let pinchStart: number | null = null;
    const local = (event: MouseEvent): Point => {
      const bounds = canvas.getBoundingClientRect();
      return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
    };
    const spread = (): number => {
      const [a, b] = [...pointers.values()];
      return a === undefined || b === undefined ? 0 : Math.hypot(a.x - b.x, a.y - b.y);
    };

    canvas.addEventListener('pointerdown', (event) => {
      canvas.setPointerCapture(event.pointerId);
      pointers.set(event.pointerId, local(event));
      pressedAt = local(event);
      dragged = false;
      pinchStart = pointers.size === 2 ? spread() : null;
    });
    canvas.addEventListener('pointermove', (event) => {
      const at = local(event);
      const before = pointers.get(event.pointerId);
      if (before === undefined) {
        this.#hovered = pickAt(this.#frame.items, (item) => this.#stage.boxOf(item, this.#view), at);
        canvas.style.cursor = this.#hovered === null ? 'grab' : 'pointer';
        return;
      }
      if (pointers.size === 2 && pinchStart !== null) {
        pointers.set(event.pointerId, at);
        const now = spread();
        const factor = pinchFactor(pinchStart, now);
        pinchStart = now;
        dragged = true;
        this.#manual((view) => zoomAbout(view, this.#map, this.#stage.screen, factor));
        return;
      }
      if (pressedAt !== null && !dragged && Math.hypot(at.x - pressedAt.x, at.y - pressedAt.y) < DRAG_THRESHOLD) return;
      pointers.set(event.pointerId, at);
      dragged = true;
      this.#manual((view) => panBy(view, this.#map, at.x - before.x, at.y - before.y));
    });
    const release = (event: PointerEvent): void => {
      const clicked = event.type === 'pointerup' && pointers.has(event.pointerId) && pointers.size === 1 && !dragged;
      pointers.delete(event.pointerId);
      pinchStart = null;
      if (clicked) this.#pick(local(event));
    };
    canvas.addEventListener('pointerup', release);
    canvas.addEventListener('pointercancel', release);
    canvas.addEventListener('pointerleave', () => {
      this.#hovered = null;
    });
    canvas.addEventListener(
      'wheel',
      (event) => {
        event.preventDefault();
        this.#manual((view) => zoomAbout(view, this.#map, this.#stage.screen, event.deltaY < 0 ? WHEEL_STEP : 1 / WHEEL_STEP, local(event)));
      },
      { passive: false },
    );
    canvas.addEventListener('keydown', (event) => {
      const { key } = event;
      if (!isCameraKey(key)) return;
      event.preventDefault();
      this.#manual((view) => keyMove(view, this.#map, this.#stage.screen, key));
    });
  }

  #pick(at: Point): void {
    const item = pickAt(this.#frame.items, (found) => this.#stage.boxOf(found, this.#view), at);
    if (item === null) return;
    this.#sound.play('sfx.ui.click');
    if (item.kind === 'citizen' && item.citizenId !== undefined) this.#openCard(item.citizenId);
    else if (item.kind === 'noticeboard') this.#panel.show('notices', 'Notice board', [noticeList(this.#scene?.loaded.state.notices ?? [])]);
    else if (item.kind === 'headstone') this.#panel.show('headstone', 'In memory', [el('p', { text: item.label ?? '' })]);
    else if (item.kind === 'building' && item.placeId !== undefined) {
      // A click on a building lifts its roof, and a second puts it back (HG-3).
      if (this.#openedByHand.has(item.placeId)) this.#openedByHand.delete(item.placeId);
      else this.#openedByHand.add(item.placeId);
    }
  }

  // ------------------------------------------------------------- the panels

  #openCard(citizenId: string): void {
    const following = (): boolean => this.#mode.kind === 'follow' && this.#mode.citizenId === citizenId;
    const name = this.#scene?.nameOf(citizenId) ?? 'Citizen';
    this.#panel.show('card', name, [el('p', { class: 'soft', text: 'Fetching their story…' })]);
    void this.#client.citizen(citizenId).then(
      (profile) => {
        // Their picture: the same person the village draws, in the colour of their house (HG-3).
        const summary = this.#scene?.citizens.find((citizen) => citizen.id === citizenId);
        const house = this.#scene?.houses.find((one) => one.id === profile.houseId);
        const portrait = portraitCanvas(lookOfCitizen({ id: citizenId, bodyVariant: summary?.bodyVariant ?? 0 }), house?.colour, profile.name);
        const show = (): void => {
          this.#panel.show('card', profile.name, [
            citizenCard(profile, {
              portrait,
              following: following(),
              onFollow: () => {
                this.#intend(following() ? { type: 'unfollow' } : { type: 'follow', citizenId });
                show();
              },
            }),
          ]);
        };
        if (this.#panel.name === 'card') show();
      },
      (error: unknown) => {
        const box = el('div', {});
        showProblem(box, error, null);
        if (this.#panel.name === 'card') this.#panel.show('card', name, [box]);
      },
    );
  }

  #openFollowList(): void {
    const scene = this.#scene;
    this.#panel.show('follow', 'Follow a citizen', [
      followList(scene?.citizens ?? [], scene?.houses ?? [], (citizenId) => {
        this.#intend({ type: 'follow', citizenId });
        this.#openCard(citizenId);
      }),
    ]);
  }

  /**
   * Sound on by default (HG-3), as far as browsers allow: no page may make a sound before the
   * visitor has clicked or pressed a key on it, so the sound starts inside their first click or
   * key press, wherever it is. Not if they have turned it off before.
   */
  #armSound(): void {
    const kinds = ['pointerdown', 'keydown', 'click', 'touchend'] as const;
    const start = (): void => {
      for (const kind of kinds) document.removeEventListener(kind, start, true);
      if (this.#soundOn) this.#sound.enable();
      this.#lastHud = 0;
    };
    for (const kind of kinds) document.addEventListener(kind, start, true);
  }

  #openSound(): void {
    this.#panel.show('sound', 'Sound', [
      soundPanel({
        on: this.#soundOn,
        volumes: this.#volumes,
        onToggle: () => {
          this.#soundOn = !this.#soundOn;
          if (this.#soundOn) this.#sound.enable();
          else this.#sound.disable();
          saveSound(this.#deps.storage, this.#soundOn ? 'on' : 'off');
          this.#lastHud = 0;
          this.#openSound();
        },
        onVolumes: (volumes) => {
          this.#volumes = volumes;
          this.#sound.setVolumes(volumes);
          saveVolumes(this.#deps.storage, volumes);
        },
      }),
    ]);
  }

  /** The closed days, newest first, as far back as `count` days. */
  #openEpisodes(count: number): void {
    this.#panel.show('episodes', 'Episodes', [el('p', { class: 'soft', text: 'Fetching the episodes…' })]);
    const founding = this.#manifest.foundingHour;
    const today = dateStartMs(dateIdAt(this.#clock.liveMs(this.#deps.now())));
    const first = founding === null ? null : dateIdAt(hourStartMs(founding));
    const dates: DateId[] = [];
    // Each step adds one date or stops, so `back` counts the dates: at most `count` of them.
    for (let back = 1; first !== null && back <= count; back += 1) {
      const date = dateIdAt(today - back * DAY_MS);
      if (date < first) break;
      dates.push(date);
    }
    const oldest = dates.at(-1);
    const more = first !== null && oldest !== undefined && dates.length === count && oldest > first;
    void Promise.allSettled(dates.map((date) => this.#client.day(date))).then((days) => {
      if (this.#panel.name !== 'episodes') return;
      const episodes = days.flatMap((day) => (day.status === 'fulfilled' && day.value.episode !== null ? [day.value.episode] : []));
      this.#panel.show('episodes', 'Episodes', [
        episodesPanel(episodes, {
          onPick: (episode) => {
            this.#replayEpisode(episode);
          },
          more: more
            ? () => {
                this.#openEpisodes(count + EPISODES_PER_PAGE);
              }
            : null,
        }),
      ]);
    });
  }

  /** Replays a closed day: its highlights first, then the day from its beginning (10.10). */
  #replayEpisode(episode: PublishedEpisode): void {
    this.#panel.close();
    const fromStart = (): void => {
      this.#intend({ type: 'resume-director' });
      this.#seek(dateStartMs(episode.date));
    };
    const wanted = new Set(episode.highlightSceneIds);
    void this.#client
      .day(episode.date)
      .then((day) => Promise.allSettled(day.hours.map((entry) => this.#client.hour(entry.hourId, entry.rev))))
      .then((hours) => {
        const scenes: PublishedScene[] = hours.flatMap((hour) => (hour.status === 'fulfilled' ? hour.value.scenes.filter((scene) => wanted.has(scene.id)) : []));
        const tour = tourOf(`Day ${String(episode.day)}: ${episode.title}`, scenes, RECAP_SCENE_MS, wanted.size);
        if (tour.steps.length === 0) fromStart();
        else this.#startTour(tour, fromStart);
      }, fromStart);
  }

  // --------------------------------------------------------------- tours

  /** Plays the recap. Unasked, only when it is due: on the first visit of a town day. */
  #startRecap(asked: boolean): void {
    void this.#client.recap().then(
      (recap) => {
        const tour = recapTour(recap);
        const today = dateIdAt(this.#clock.liveMs(this.#deps.now()));
        if (tour === null) {
          if (asked) this.#panel.show('recap', 'Recap', [el('p', { text: 'No day has closed yet, so there is nothing to recap.' })]);
          return;
        }
        if (!asked && !recapIsDue(this.#deps.storage, today, tour)) return;
        markRecapSeen(this.#deps.storage, today);
        this.#panel.close();
        this.#sound.play('jingle.episode');
        this.#startTour(tour, () => {
          this.#seek(null);
        });
      },
      () => undefined,
    );
  }

  #startTour(tour: Tour, afterwards: () => void): void {
    this.#tour = { tour, startedAt: this.#deps.now(), step: -1, afterwards };
    const bar = need('recap');
    bar.replaceChildren(
      el('strong', { id: 'recap-title', text: tour.title }),
      el('button', {
        id: 'recap-skip',
        text: 'Skip',
        attrs: { type: 'button' },
        on: {
          click: () => {
            this.#endTour();
          },
        },
      }),
    );
    bar.hidden = false;
    this.#lastHud = 0;
  }

  #stepTour(realMs: number): void {
    const playing = this.#tour;
    if (playing === null) return;
    const elapsed = realMs - playing.startedAt;
    if (elapsed >= playing.tour.totalMs) {
      this.#endTour();
      return;
    }
    const step = tourStepAt(playing.tour, elapsed);
    const index = step === null ? -1 : playing.tour.steps.indexOf(step);
    if (step !== null && index !== playing.step) {
      playing.step = index;
      this.#seek(step.townMs);
    }
  }

  #endTour(): void {
    const playing = this.#tour;
    if (playing === null) return;
    this.#tour = null;
    need('recap').hidden = true;
    playing.afterwards();
  }

  /** A Chronicle entry: the camera goes there if it has only just happened; otherwise it is replayed. */
  #showEntry(entry: ChronicleEntry): void {
    const age = this.#reading.townMs - entry.atMs;
    if (age < 0 || age >= RECENT_MS) {
      this.#intend({ type: 'resume-director' });
      this.#seek(entry.atMs - LEAD_IN_MS);
      return;
    }
    const place = entry.placeId === null ? null : (this.#scene?.placeCentre(entry.placeId) ?? null);
    const target = place ?? entry.citizenIds.map((id) => this.#frame.positions.get(id)).find((found) => found !== undefined) ?? null;
    if (target === null) return;
    this.#manual(() => boundView(lookAt(target, this.#view.zoom), this.#map));
  }
}
