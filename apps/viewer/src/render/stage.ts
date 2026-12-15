/**
 * The stage: the one module that talks to the renderer (PixiJS). It is told what to draw, as
 * plain data, and draws it. All the deciding is done elsewhere, where it can be tested without a
 * graphics card.
 *
 * At HG-3 the owner asked that the "fiction" mark be taken off the canvas (the disclaimer stays
 * under the title) and that the village be animated as much as possible: trees sway, banners
 * flutter, people breathe, lamps flicker, chimneys smoke, water glints, birds cross the sky, the
 * shadows of clouds drift over the ground and fireflies come out on warm nights. All of it is
 * worked out from the time alone (env/life.ts), and none of it runs under reduced motion.
 */
// The site forbids eval (vercel.json): this swaps PixiJS's generated shader and uniform code for
// versions that need none, and removes its check, which would otherwise throw under the policy.
import 'pixi.js/unsafe-eval';
import { Application, Assets, ColorMatrixFilter, Container, Graphics, Sprite, Texture } from 'pixi.js';

import { chimneyTop } from '../art/generators/buildings.ts';
import { HEAD_ROOM } from '../art/generators/people.ts';
import { FILE_OVERRIDES, artCacheKey, resolveArt } from '../art/manifest.ts';
import type { ArtOptions } from '../art/painter.ts';
import type { Size, View } from '../camera/view.ts';
import type { ParticleKey } from '../env/ambience.ts';
import type { Overlay } from '../env/daylight.ts';
import { birdsOf, breathOf, cloudsOf, firefliesOf, flickerOf, flutterOf, glintOf, smokeOf, swayOf } from '../env/life.ts';
import { particlesAt } from '../env/particles.ts';
import { tileToScreen, type Point } from '../iso/projection.ts';
import { COLOURS, numberOf } from '../theme/tokens.ts';
import type { Box } from '../world/pick.ts';
import type { GroundTile, SceneItem } from '../world/scene.ts';

/** Pictures are made at twice their size, so they stay sharp when the visitor zooms in. */
const ART_SCALE = 2;
/** Water tiles that may glint: no more than this many are watched. */
const MAX_GLINTS = 160;

/** Which of the village's motions the moment calls for (HG-3). */
export type Life = {
  /** Birds cross the sky by day, when it is not raining or snowing. */
  birds: boolean;
  /** The shadows of clouds drift over the ground on a cloudy or a fine day. */
  clouds: boolean;
  /** Fireflies on a warm, dry night. */
  fireflies: boolean;
  /** How hard the wind blows the trees: 1 is a breeze. */
  wind: number;
};

export const STILL: Life = { birds: false, clouds: false, fireflies: false, wind: 0 };

export type StageFrame = {
  view: View;
  /** Everything to draw, farthest first. */
  items: readonly SceneItem[];
  /** The day-and-night overlay. */
  overlay: Overlay;
  /** The colour a town mood lays over the picture. */
  tint: Overlay | null;
  /** 0 to 1. */
  desaturation: number;
  /** Lanterns and windows are lit. */
  glow: boolean;
  particles: readonly ParticleKey[];
  /** Where confetti falls, in tiles. Null when there is nowhere. */
  confettiAt: Point | null;
  realMs: number;
  /** Reduced motion: nothing sways, smokes, flies or flickers (10.12). */
  calm: boolean;
  life: Life;
};

type Made = { texture: Texture; width: number; height: number; anchor: Point };
type Shown = { sprite: Sprite; key: string; made: Made };

const CONFETTI_AREA = { width: 640, height: 360 };
/** The map is drawn within this box of world pixels; cloud shadows drift across it. */
const CLOUD_AREA = { left: -2100, top: -40, width: 4200, height: 2100 };

export class Stage {
  readonly #app: Application;
  readonly #canvas: HTMLCanvasElement;
  readonly #world = new Container();
  readonly #ground = new Container();
  readonly #glints = new Container();
  readonly #things = new Container();
  readonly #smoke = new Container();
  readonly #clouds = new Container();
  readonly #overhead = new Container();
  readonly #lights = new Container();
  readonly #birds = new Container();
  readonly #veil = new Graphics();
  readonly #weather = new Container();
  readonly #fireflies = new Container();
  readonly #confetti = new Container();
  readonly #grey = new ColorMatrixFilter();
  readonly #textures = new Map<string, Made>();
  readonly #shown = new Map<string, Shown>();
  readonly #pools = new Map<Container, Sprite[]>();
  #water: Point[] = [];
  #groundKey = '';
  #frames = 0;
  /** Art keys drawn from picture files instead of by code (`FILE_OVERRIDES` unless a test gives its own). */
  readonly #files: Readonly<Record<string, string>>;

  private constructor(app: Application, canvas: HTMLCanvasElement, files: Readonly<Record<string, string>>) {
    this.#app = app;
    this.#canvas = canvas;
    this.#files = files;
    this.#things.sortableChildren = true;
    this.#world.addChild(this.#ground, this.#glints, this.#things, this.#smoke, this.#clouds, this.#overhead, this.#confetti);
    app.stage.addChild(this.#world, this.#birds, this.#veil, this.#lights, this.#weather, this.#fireflies);
  }

  /** Starts the renderer on a canvas. WebGL is asked for by name: it is what the tests run on. */
  static async create(canvas: HTMLCanvasElement, files: Readonly<Record<string, string>> = FILE_OVERRIDES): Promise<Stage> {
    const app = new Application();
    const size = sizeOf(canvas);
    await app.init({ canvas, width: size.width, height: size.height, preference: 'webgl', antialias: true, autoStart: false, autoDensity: false, resolution: Math.min(2, globalThis.devicePixelRatio), backgroundColor: numberOf(COLOURS.night) });
    // Pictures that come from files are fetched before the first frame; the drawn ones are made as they are needed.
    const urls = Object.values(files).map((file) => `/art/${file}`);
    if (urls.length > 0) await Assets.load(urls);
    return new Stage(app, canvas, files);
  }

  /**
   * The size of the canvas on the page, in CSS pixels. PixiJS keeps the screen in CSS pixels and
   * multiplies by the resolution only for the pixels of the canvas, so it is read as it is: dividing
   * by the resolution again drew the veil, the weather and the camera's centre over two thirds of
   * the canvas on a screen of pixel ratio 1.5.
   */
  get screen(): Size {
    const { width, height } = this.#app.renderer.screen;
    return { width, height };
  }

  get framesDrawn(): number {
    return this.#frames;
  }

  /** Follows the canvas when the page changes its size. */
  resize(): void {
    const size = sizeOf(this.#canvas);
    const now = this.screen;
    if (size.width !== now.width || size.height !== now.height) this.#app.renderer.resize(size.width, size.height);
  }

  /** Lays the ground, and the colour of the land beyond it. `key` names what it was made from, so the same ground is not laid twice. */
  setGround(key: string, tiles: () => readonly GroundTile[], backdrop?: string): void {
    if (key === this.#groundKey) return;
    this.#groundKey = key;
    // Beyond the ground, the land goes on in its colour, not the dark of the night sky (D-078).
    if (backdrop !== undefined) this.#app.renderer.background.color = numberOf(backdrop);
    for (const child of this.#ground.removeChildren()) child.destroy();
    const water: Point[] = [];
    for (const tile of tiles()) {
      const sprite = this.#sprite(tile.art, tile.options);
      const at = tileToScreen(tile);
      sprite.position.set(at.x, at.y);
      this.#ground.addChild(sprite);
      if (tile.art.startsWith('tile.water')) water.push(at);
    }
    // Every few tiles of water may glint: enough to see, not so many as to cost.
    const every = Math.max(1, Math.ceil(water.length / MAX_GLINTS));
    this.#water = water.filter((_at, index) => index % every === 0);
  }

  draw(frame: StageFrame): void {
    const screen = this.screen;
    const life = frame.calm ? STILL : frame.life;
    this.#world.scale.set(frame.view.zoom);
    this.#world.position.set(screen.width / 2 - frame.view.centre.x * frame.view.zoom, screen.height / 2 - frame.view.centre.y * frame.view.zoom);
    this.#lights.scale.copyFrom(this.#world.scale);
    this.#lights.position.copyFrom(this.#world.position);

    this.#drawThings(frame.items, frame.realMs, frame.calm, life.wind);
    this.#drawOverhead(frame.items);
    this.#drawLights(frame.glow ? frame.items.filter((item) => item.glows === true) : [], frame.realMs, frame.calm);
    this.#drawSmoke(frame.calm ? [] : frame.items, frame.realMs);
    this.#drawGlints(frame.calm || frame.glow ? [] : this.#water, frame.realMs);

    this.#drawSky(life, frame.realMs, screen);
    this.#drawVeil(frame, screen);
    this.#drawWeather(frame, screen);

    this.#app.render();
    this.#frames += 1;
  }

  /** The shadows of clouds over the ground, birds across the sky, and fireflies, as the moment calls for them. */
  #drawSky(life: Life, realMs: number, screen: Size): void {
    const clouds = life.clouds ? cloudsOf(realMs, CLOUD_AREA) : [];
    this.#place(this.#clouds, 'fx.cloud', clouds.map((cloud) => ({ x: CLOUD_AREA.left + cloud.x, y: CLOUD_AREA.top + cloud.y, scale: cloud.scale })));
    const birds = life.birds ? birdsOf(realMs, screen) : [];
    this.#place(this.#birds, null, birds.map((bird) => ({ x: bird.x, y: bird.y, scale: bird.scale, art: `fx.bird-${String(bird.wings)}` })));
    const flies = life.fireflies ? firefliesOf(realMs, screen) : [];
    this.#place(this.#fireflies, 'fx.firefly', flies.map((fly) => ({ x: fly.x, y: fly.y, alpha: fly.alpha, add: true })));
  }

  /** The colours laid over the whole picture: the light of the hour, the tint of the town's mood, and its greying. */
  #drawVeil(frame: StageFrame, screen: Size): void {
    this.#veil.clear();
    if (frame.overlay.opacity > 0) this.#veil.rect(0, 0, screen.width, screen.height).fill({ color: numberOf(frame.overlay.colour), alpha: frame.overlay.opacity });
    if (frame.tint !== null) this.#veil.rect(0, 0, screen.width, screen.height).fill({ color: numberOf(frame.tint.colour), alpha: frame.tint.opacity });
    if (frame.desaturation > 0) {
      this.#grey.saturate(-frame.desaturation, false);
      this.#world.filters = [this.#grey];
    } else {
      this.#world.filters = [];
    }
  }

  /** The weather over the whole screen, and confetti over the square when it falls. */
  #drawWeather(frame: StageFrame, screen: Size): void {
    const weather = frame.particles.filter((key) => key !== 'fx.confetti');
    this.#drawParticles(this.#weather, weather, frame.realMs, screen, { x: 0, y: 0 });
    const square = frame.confettiAt === null ? null : tileToScreen(frame.confettiAt);
    this.#drawParticles(this.#confetti, square !== null && frame.particles.includes('fx.confetti') ? ['fx.confetti'] : [], frame.realMs, CONFETTI_AREA, square === null ? { x: 0, y: 0 } : { x: square.x - CONFETTI_AREA.width / 2, y: square.y - CONFETTI_AREA.height });
  }

  /** The box a drawn thing covers on the page, in CSS pixels from the top left of the canvas. */
  boxOf(item: SceneItem, view: View): Box | null {
    const shown = this.#shown.get(item.id);
    if (shown === undefined) return null;
    const screen = this.screen;
    const at = tileToScreen(item.at);
    return {
      left: screen.width / 2 + (at.x - shown.made.anchor.x - view.centre.x) * view.zoom,
      top: screen.height / 2 + (at.y - shown.made.anchor.y - view.centre.y) * view.zoom,
      width: shown.made.width * view.zoom,
      height: shown.made.height * view.zoom,
    };
  }

  destroy(): void {
    this.#app.destroy(false, { children: true, texture: true });
  }

  #made(art: string, options: ArtOptions): Made {
    const key = artCacheKey(art, options);
    const known = this.#textures.get(key);
    if (known !== undefined) return known;
    const source = resolveArt(art, options, this.#files);
    let made: Made;
    if (source.kind === 'file') {
      const texture = Texture.from(source.url);
      made = { texture, width: texture.width, height: texture.height, anchor: { x: texture.width / 2, y: texture.height } };
    } else {
      const { drawing } = source;
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(drawing.width * ART_SCALE);
      canvas.height = Math.ceil(drawing.height * ART_SCALE);
      const context = canvas.getContext('2d');
      if (context === null) throw new Error('this browser gives no 2D canvas to draw the pictures on');
      context.scale(ART_SCALE, ART_SCALE);
      drawing.paint(context);
      made = { texture: Texture.from(canvas), width: drawing.width, height: drawing.height, anchor: drawing.anchor };
    }
    this.#textures.set(key, made);
    return made;
  }

  #dress(sprite: Sprite, made: Made): void {
    sprite.texture = made.texture;
    sprite.anchor.set(made.anchor.x / made.width, made.anchor.y / made.height);
    sprite.scale.set(made.width / made.texture.width);
  }

  #sprite(art: string, options: ArtOptions): Sprite {
    const sprite = new Sprite();
    this.#dress(sprite, this.#made(art, options));
    return sprite;
  }

  #drawThings(items: readonly SceneItem[], realMs: number, calm: boolean, wind: number): void {
    const seen = new Set<string>();
    items.forEach((item, index) => {
      seen.add(item.id);
      const key = artCacheKey(item.art, item.options);
      let shown = this.#shown.get(item.id);
      if (shown === undefined) {
        const made = this.#made(item.art, item.options);
        shown = { sprite: new Sprite(), key, made };
        this.#dress(shown.sprite, made);
        this.#shown.set(item.id, shown);
        this.#things.addChild(shown.sprite);
      } else if (shown.key !== key) {
        shown.made = this.#made(item.art, item.options);
        shown.key = key;
        this.#dress(shown.sprite, shown.made);
      }
      const at = tileToScreen(item.at);
      shown.sprite.position.set(at.x, at.y);
      shown.sprite.zIndex = index;
      // The life in things: a sway, a flutter, a breath. At rest under reduced motion.
      const base = shown.made.width / shown.made.texture.width;
      const motion = item.motion ?? (item.kind === 'citizen' ? 'breathe' : undefined);
      shown.sprite.skew.x = !calm && motion === 'sway' ? swayOf(item.id, realMs, wind) : 0;
      const across = !calm && motion === 'flutter' ? flutterOf(item.id, realMs) : 1;
      const up = !calm && motion === 'breathe' ? breathOf(item.id, realMs) : 1;
      shown.sprite.scale.set(base * across, base * up);
    });
    for (const [id, shown] of this.#shown) {
      if (seen.has(id)) continue;
      shown.sprite.destroy();
      this.#shown.delete(id);
    }
  }

  /** Sprites of a layer, as many as asked for, kept from frame to frame. */
  #pool(layer: Container, count: number): Sprite[] {
    const pool = this.#pools.get(layer) ?? [];
    this.#pools.set(layer, pool);
    while (pool.length < count) {
      const sprite = new Sprite();
      pool.push(sprite);
      layer.addChild(sprite);
    }
    pool.forEach((sprite, index) => {
      sprite.visible = index < count;
    });
    return pool;
  }

  /** Places copies of a picture: each at a point, at a size, as bright as asked. */
  #place(layer: Container, art: string | null, spots: readonly { x: number; y: number; scale?: number; alpha?: number; art?: string; add?: boolean }[]): void {
    const pool = this.#pool(layer, spots.length);
    spots.forEach((spot, index) => {
      const sprite = pool[index];
      const key = spot.art ?? art;
      if (sprite === undefined || key === null) return;
      const made = this.#made(key, {});
      this.#dress(sprite, made);
      sprite.scale.set((made.width / made.texture.width) * (spot.scale ?? 1));
      sprite.position.set(spot.x, spot.y);
      sprite.alpha = spot.alpha ?? 1;
      sprite.blendMode = spot.add === true ? 'add' : 'normal';
    });
  }

  /** The emblem of the house and the mood icon, above each citizen's head (10.8). */
  #drawOverhead(items: readonly SceneItem[]): void {
    const marks = items.flatMap((item) => overheadMarksOf(item));
    const pool = this.#pool(this.#overhead, marks.length);
    marks.forEach((mark, index) => {
      const sprite = pool[index];
      if (sprite === undefined) return;
      const made = this.#made(mark.art, mark.options);
      sprite.texture = made.texture;
      sprite.anchor.set(0.5, 1);
      sprite.scale.set(mark.size / made.texture.width);
      sprite.position.set(mark.at.x, mark.at.y);
    });
  }

  #drawLights(items: readonly SceneItem[], realMs: number, calm: boolean): void {
    const pool = this.#pool(this.#lights, items.length);
    const made = this.#made('fx.glow', {});
    items.forEach((item, index) => {
      const sprite = pool[index];
      if (sprite === undefined) return;
      // A building is lit about its middle; a lantern at its lamp.
      const middle = item.footprint === undefined ? item.at : { x: item.at.x + item.footprint.width / 2, y: item.at.y + item.footprint.height / 2 };
      const at = tileToScreen(middle);
      const reach = item.footprint === undefined ? 1.6 : 1.4 + (item.footprint.width + item.footprint.height) / 5;
      sprite.texture = made.texture;
      sprite.anchor.set(0.5);
      sprite.blendMode = 'add';
      sprite.scale.set((made.width / made.texture.width) * reach);
      sprite.position.set(at.x, at.y - 26);
      sprite.alpha = calm ? 1 : flickerOf(item.id, realMs);
    });
  }

  /** Smoke from the chimney of every building that has one, while it stands finished. */
  #drawSmoke(items: readonly SceneItem[], realMs: number): void {
    const puffs: { x: number; y: number; scale: number; alpha: number }[] = [];
    for (const item of items) {
      if (item.kind !== 'building' || item.footprint === undefined || item.layer === 'room') continue;
      const [, type = '', state = ''] = item.art.split('.');
      if (state.startsWith('construction') || state === 'front' || state === 'shuttered') continue;
      const top = chimneyTop(type, item.footprint);
      if (top === null) continue;
      const at = tileToScreen(item.at);
      for (const puff of smokeOf(item.id, realMs)) puffs.push({ x: at.x + top[0] + puff.x, y: at.y + top[1] + puff.y, scale: puff.scale, alpha: puff.alpha });
    }
    this.#place(this.#smoke, 'fx.smoke', puffs);
  }

  #drawGlints(water: readonly Point[], realMs: number): void {
    const glints = water.flatMap((at, index) => {
      const shine = glintOf(`water:${String(index)}`, realMs);
      return shine > 0 ? [{ x: at.x, y: at.y, alpha: shine }] : [];
    });
    this.#place(this.#glints, 'fx.glint', glints);
  }

  #drawParticles(layer: Container, keys: readonly ParticleKey[], realMs: number, area: Size, origin: Point): void {
    const all = keys.flatMap((key) => {
      const made = this.#made(key, {});
      return particlesAt(key, realMs, area).map((particle) => ({ particle, made }));
    });
    const pool = this.#pool(layer, all.length);
    all.forEach(({ particle, made }, index) => {
      const sprite = pool[index];
      if (sprite === undefined) return;
      this.#dress(sprite, made);
      sprite.position.set(origin.x + particle.x, origin.y + particle.y);
      sprite.rotation = particle.rotation;
      sprite.alpha = particle.alpha;
    });
  }
}

/** A mark drawn above a citizen's head, in world pixels. */
type OverheadMark = { art: string; options: ArtOptions; at: Point; size: number };

/** The marks above a citizen's head: the house emblem and the mood icon side by side, or whichever they have alone in the middle. */
function overheadMarksOf(item: SceneItem): OverheadMark[] {
  if (item.kind !== 'citizen') return [];
  const at = tileToScreen(item.at);
  const top = at.y - HEAD_ROOM - 4;
  const both = item.emblem !== undefined && item.icon !== undefined;
  const marks: OverheadMark[] = [];
  if (item.emblem !== undefined) marks.push({ art: item.emblem, options: item.options.colour === undefined ? {} : { colour: item.options.colour }, at: { x: at.x - (both ? 8 : 0), y: top }, size: 14 });
  if (item.icon !== undefined) marks.push({ art: item.icon, options: {}, at: { x: at.x + (both ? 8 : 0), y: top }, size: 14 });
  return marks;
}

function sizeOf(canvas: HTMLCanvasElement): Size {
  return { width: Math.max(1, Math.round(canvas.clientWidth)), height: Math.max(1, Math.round(canvas.clientHeight)) };
}
