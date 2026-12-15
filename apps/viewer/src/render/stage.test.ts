// The stage is the one module that talks to the renderer. Here the renderer is a stand-in that
// only remembers what it was told, so what the stage asks of it can be read back (10.2, 10.7,
// 10.8, 15.3). What the pictures look like is judged by the end-to-end snapshots (S7.32).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PLACE_STATES, PLACE_TYPES, VERBS } from '@modelora/contracts/published';

import { CHARACTER_HEIGHT, HEAD_ROOM } from '../art/generators/people.ts';
import { buildingKey, characterKey } from '../art/keys.ts';
import { FILE_OVERRIDES } from '../art/manifest.ts';
import type { View } from '../camera/view.ts';
import { particlesAt } from '../env/particles.ts';
import { tileToScreen } from '../iso/projection.ts';
import { COLOURS, numberOf } from '../theme/tokens.ts';
import type { SceneItem } from '../world/scene.ts';
import { STILL, Stage, type StageFrame } from './stage.ts';

type FakePoint = { x: number; y: number };
type FakeNode = {
  children: FakeNode[];
  position: FakePoint;
  scale: FakePoint;
  skew: FakePoint;
  anchor: FakePoint;
  filters: unknown[];
  visible: boolean;
  alpha: number;
  rotation: number;
  zIndex: number;
  label: string;
  blendMode: string;
  destroyed: boolean;
  sortableChildren: boolean;
  texture: FakeTexture | null;
  calls: unknown[][];
  saturation: number | null;
};
type FakeTexture = { source: unknown; width: number; height: number };
type FakeApp = {
  stage: FakeNode;
  options: Record<string, unknown>;
  rendered: number;
  resized: [number, number][];
  destroyedWith: unknown[] | null;
  renderer: { background: { color: number } };
};

const pixi = vi.hoisted(() => ({
  apps: [] as unknown[],
  textures: [] as unknown[],
  loaded: [] as string[][],
}));

vi.mock('pixi.js', () => {
  class Vector {
    x = 0;
    y = 0;
    set(x: number, y: number = x): void {
      this.x = x;
      this.y = y;
    }
    copyFrom(other: { x: number; y: number }): void {
      this.x = other.x;
      this.y = other.y;
    }
  }
  class Container {
    children: Container[] = [];
    parent: Container | null = null;
    position = new Vector();
    scale = new Vector();
    skew = new Vector();
    anchor = new Vector();
    filters: unknown[] = [];
    visible = true;
    alpha = 1;
    rotation = 0;
    zIndex = 0;
    label = '';
    blendMode = 'normal';
    destroyed = false;
    sortableChildren = false;
    constructor() {
      this.scale.set(1);
    }
    get x(): number {
      return this.position.x;
    }
    get y(): number {
      return this.position.y;
    }
    addChild(...added: Container[]): Container | undefined {
      for (const child of added) {
        child.parent = this;
        this.children.push(child);
      }
      return added[0];
    }
    removeChildren(): Container[] {
      const all = this.children;
      this.children = [];
      for (const child of all) child.parent = null;
      return all;
    }
    destroy(): void {
      this.destroyed = true;
      if (this.parent !== null) this.parent.children = this.parent.children.filter((child) => child !== this);
      this.parent = null;
    }
  }
  class Sprite extends Container {
    texture: unknown = null;
  }
  class Graphics extends Container {
    calls: unknown[][] = [];
    clear(): this {
      this.calls = [];
      return this;
    }
    rect(...box: number[]): this {
      this.calls.push(['rect', ...box]);
      return this;
    }
    fill(style: unknown): this {
      this.calls.push(['fill', style]);
      return this;
    }
  }
  class Text extends Container {
    text: string;
    style: unknown;
    constructor(options: { text: string; style: unknown }) {
      super();
      this.text = options.text;
      this.style = options.style;
    }
  }
  class Texture {
    source: unknown;
    width: number;
    height: number;
    constructor(source: unknown) {
      this.source = source;
      const sized = typeof source === 'object' && source !== null ? (source as { width?: number; height?: number }) : {};
      this.width = sized.width ?? 40;
      this.height = sized.height ?? 20;
    }
    static from(source: unknown): Texture {
      const texture = new Texture(source);
      pixi.textures.push(texture);
      return texture;
    }
  }
  class ColorMatrixFilter {
    saturation: number | null = null;
    saturate(amount: number): void {
      this.saturation = amount;
    }
  }
  class Application {
    stage = new Container();
    options: Record<string, unknown> = {};
    rendered = 0;
    resized: [number, number][] = [];
    destroyedWith: unknown[] | null = null;
    // As PixiJS 8 keeps them: the screen in CSS pixels; the resolution multiplies only the canvas's own pixels.
    renderer = {
      screen: { width: 0, height: 0 },
      resolution: 1,
      background: { color: 0 },
      resize: (width: number, height: number): void => {
        this.resized.push([width, height]);
        this.renderer.screen = { width, height };
      },
    };
    init(options: { width: number; height: number; resolution: number }): Promise<void> {
      this.options = options;
      this.renderer.resolution = options.resolution;
      this.renderer.screen = { width: options.width, height: options.height };
      pixi.apps.push(this);
      return Promise.resolve();
    }
    render(): void {
      this.rendered += 1;
    }
    destroy(...how: unknown[]): void {
      this.destroyedWith = how;
    }
  }
  const Assets = {
    load: (files: string[]): Promise<void> => {
      pixi.loaded.push(files);
      return Promise.resolve();
    },
  };
  return { Application, Assets, ColorMatrixFilter, Container, Graphics, Sprite, Text, Texture };
});

/** A drawing surface that accepts whatever is drawn on it. */
function surface(): CanvasRenderingContext2D {
  const anything: unknown = new Proxy(() => undefined, { get: () => anything, set: () => true, apply: () => anything });
  return anything as CanvasRenderingContext2D;
}

function canvasOf(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  Object.defineProperty(canvas, 'clientWidth', { value: width, configurable: true });
  Object.defineProperty(canvas, 'clientHeight', { value: height, configurable: true });
  return canvas;
}

const [VERB] = VERBS;
const CHARACTER = characterKey(0, VERB, 'se', 0);
const OTHER_CHARACTER = characterKey(1, VERB, 'sw', 1);
const BUILDING = buildingKey(PLACE_TYPES[0], PLACE_STATES[0]);
const VIEW: View = { centre: { x: 100, y: 50 }, zoom: 2 };

const citizen = (id: string, x: number, y: number, over: Partial<SceneItem> = {}): SceneItem => ({ id, kind: 'citizen', art: CHARACTER, options: {}, at: { x, y }, citizenId: id, label: id, ...over });
const frameOf = (over: Partial<StageFrame> = {}): StageFrame => ({ view: VIEW, items: [], overlay: { colour: COLOURS.night, opacity: 0 }, tint: null, desaturation: 0, glow: false, particles: [], confettiAt: null, realMs: 1000, calm: false, life: STILL, ...over });

async function staged(width = 800, height = 600, files?: Readonly<Record<string, string>>): Promise<{ stage: Stage; app: FakeApp; canvas: HTMLCanvasElement; layers: Record<'world' | 'birds' | 'veil' | 'lights' | 'weather' | 'fireflies' | 'ground' | 'glints' | 'things' | 'smoke' | 'clouds' | 'overhead' | 'confetti', FakeNode> }> {
  const canvas = canvasOf(width, height);
  const stage = await Stage.create(canvas, files);
  const app = pixi.apps.at(-1) as FakeApp;
  const [world, birds, veil, lights, weather, fireflies] = app.stage.children as [FakeNode, FakeNode, FakeNode, FakeNode, FakeNode, FakeNode];
  const [ground, glints, things, smoke, clouds, overhead, confetti] = world.children as [FakeNode, FakeNode, FakeNode, FakeNode, FakeNode, FakeNode, FakeNode];
  return { stage, app, canvas, layers: { world, birds, veil, lights, weather, fireflies, ground, glints, things, smoke, clouds, overhead, confetti } };
}

const shownOf = (layer: FakeNode): FakeNode[] => layer.children.filter((child) => child.visible);

beforeEach(() => {
  pixi.apps.length = 0;
  pixi.textures.length = 0;
  pixi.loaded.length = 0;
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => surface());
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('starting the stage (10.1, 15.3)', () => {
  it('starts the renderer on the canvas, at the size the page gives it', async () => {
    const { app, canvas, stage } = await staged(800, 600);
    expect(app.options).toMatchObject({ canvas, width: 800, height: 600, preference: 'webgl', autoStart: false, backgroundColor: numberOf(COLOURS.night) });
    expect(stage.screen).toEqual({ width: 800, height: 600 });
    expect(stage.framesDrawn).toBe(0);
  });

  it('gives a canvas that has no size yet one pixel, never none', async () => {
    const { stage } = await staged(0, 0);
    expect(stage.screen).toEqual({ width: 1, height: 1 });
  });

  it('writes no word on the canvas: the "fiction" mark was taken off at HG-3', async () => {
    const { stage, app } = await staged(800, 600);
    stage.draw(frameOf());
    const words = (node: FakeNode & { text?: unknown }): unknown[] => [...(node.text === undefined ? [] : [node.text]), ...node.children.flatMap((child) => words(child))];
    expect(words(app.stage)).toEqual([]);
  });

  it('fetches no picture files while every picture is drawn by the page itself', async () => {
    await staged();
    expect(pixi.loaded).toEqual([]);
  });

  it('fetches the pictures that come from files before the first frame, and draws with them', async () => {
    const { stage, layers } = await staged(800, 600, { [CHARACTER]: 'pack/walker.png' });
    expect(pixi.loaded).toEqual([['/art/pack/walker.png']]);
    const one = citizen('a', 3, 4);
    stage.draw(frameOf({ items: [one] }));
    const [sprite] = layers.things.children;
    expect(sprite?.texture?.source).toBe('/art/pack/walker.png');
    // A picture from a file stands on the middle of its lower edge.
    expect(sprite?.anchor).toMatchObject({ x: 0.5, y: 1 });
    expect(stage.boxOf(one, VIEW)).toMatchObject({ width: 80, height: 40 });
    // The shared table of file pictures is left as it was.
    expect(FILE_OVERRIDES).toEqual({});
  });

  it('says so when the browser gives nothing to draw the pictures on', async () => {
    const { stage } = await staged();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => null);
    expect(() => {
      stage.draw(frameOf({ items: [citizen('a', 1, 1)] }));
    }).toThrow('this browser gives no 2D canvas to draw the pictures on');
  });
});

describe('following the page (10.1)', () => {
  it('changes size only when the canvas has', async () => {
    const { stage, app, canvas } = await staged(800, 600);
    stage.resize();
    expect(app.resized).toEqual([]);
    Object.defineProperty(canvas, 'clientWidth', { value: 1024.4, configurable: true });
    stage.resize();
    stage.resize();
    expect(app.resized).toEqual([[1024, 600]]);
    expect(stage.screen).toEqual({ width: 1024, height: 600 });
  });

  it('hands the renderer back when it is done with', async () => {
    const { stage, app } = await staged();
    stage.destroy();
    expect(app.destroyedWith).toEqual([false, { children: true, texture: true }]);
  });
});

describe('the ground (10.2)', () => {
  it('colours the land beyond the ground as it is told, and keeps the colour it has when told none (D-078)', async () => {
    const { stage, app } = await staged();
    stage.setGround('summer', () => [{ x: 0, y: 0, art: 'tile.grass', options: {} }], COLOURS.moss);
    expect(app.renderer.background.color).toBe(numberOf(COLOURS.moss));
    stage.setGround('autumn', () => [{ x: 0, y: 0, art: 'tile.grass', options: {} }]);
    expect(app.renderer.background.color).toBe(numberOf(COLOURS.moss));
  });

  it('lays each tile where it belongs, once for the same ground', async () => {
    const { stage, layers } = await staged();
    let asked = 0;
    const tiles = (): { x: number; y: number; art: string; options: object }[] => {
      asked += 1;
      return [
        { x: 0, y: 0, art: 'tile.grass', options: {} },
        { x: 2, y: 1, art: 'tile.path', options: {} },
      ];
    };
    stage.setGround('winter', tiles);
    stage.setGround('winter', tiles);
    expect(asked).toBe(1);
    expect(layers.ground.children.map((sprite) => ({ ...sprite.position }))).toEqual([tileToScreen({ x: 0, y: 0 }), tileToScreen({ x: 2, y: 1 })]);
  });

  it('takes the old ground up when another is laid', async () => {
    const { stage, layers } = await staged();
    stage.setGround('winter', () => [{ x: 0, y: 0, art: 'tile.grass', options: {} }]);
    const [old] = layers.ground.children;
    stage.setGround('spring', () => [{ x: 0, y: 0, art: 'tile.grass', options: { tint: COLOURS.parchment } }, { x: 1, y: 0, art: 'tile.water', options: {} }]);
    expect(old?.destroyed).toBe(true);
    expect(layers.ground.children).toHaveLength(2);
  });
});

describe('a frame (10.2, 10.7)', () => {
  it('puts the camera where the view says', async () => {
    const { stage, app, layers } = await staged(800, 600);
    stage.draw(frameOf());
    expect(layers.world.scale).toMatchObject({ x: 2, y: 2 });
    expect(layers.world.position).toMatchObject({ x: 400 - 100 * 2, y: 300 - 50 * 2 });
    // The lights lie over the world, so they move with it.
    expect(layers.lights.scale).toMatchObject({ x: 2, y: 2 });
    expect(layers.lights.position).toMatchObject({ x: 200, y: 200 });
    expect(app.rendered).toBe(1);
    expect(stage.framesDrawn).toBe(1);
  });

  it('draws each thing where it stands, the farthest first', async () => {
    const { stage, layers } = await staged();
    stage.draw(frameOf({ items: [citizen('far', 1, 1), citizen('near', 5, 6)] }));
    expect(layers.things.sortableChildren).toBe(true);
    expect(layers.things.children.map((sprite) => [sprite.position.x, sprite.position.y, sprite.zIndex])).toEqual([
      [tileToScreen({ x: 1, y: 1 }).x, tileToScreen({ x: 1, y: 1 }).y, 0],
      [tileToScreen({ x: 5, y: 6 }).x, tileToScreen({ x: 5, y: 6 }).y, 1],
    ]);
  });

  it('keeps a thing\'s picture from frame to frame, and makes each picture once', async () => {
    const { stage, layers } = await staged();
    stage.draw(frameOf({ items: [citizen('a', 1, 1), citizen('b', 2, 2)] }));
    const [first] = layers.things.children;
    const made = pixi.textures.length;
    // Two citizens who look the same share one picture.
    expect(layers.things.children[1]?.texture).toBe(first?.texture);
    stage.draw(frameOf({ items: [citizen('a', 1.5, 1), citizen('b', 2, 2)] }));
    expect(layers.things.children[0]).toBe(first);
    expect(first?.position).toMatchObject(tileToScreen({ x: 1.5, y: 1 }));
    expect(pixi.textures).toHaveLength(made);
  });

  it('changes a thing\'s picture when it changes what it does', async () => {
    const { stage, layers } = await staged();
    stage.draw(frameOf({ items: [citizen('a', 1, 1)] }));
    const [sprite] = layers.things.children;
    const before = sprite?.texture;
    stage.draw(frameOf({ items: [citizen('a', 1, 1, { art: OTHER_CHARACTER })] }));
    expect(layers.things.children).toEqual([sprite]);
    expect(sprite?.texture).not.toBe(before);
  });

  it('takes away what is no longer there', async () => {
    const { stage, layers } = await staged();
    const gone = citizen('gone', 1, 1);
    stage.draw(frameOf({ items: [gone, citizen('stays', 2, 2)] }));
    const [first] = layers.things.children;
    stage.draw(frameOf({ items: [citizen('stays', 2, 2)] }));
    expect(first?.destroyed).toBe(true);
    expect(layers.things.children).toHaveLength(1);
    expect(stage.boxOf(gone, VIEW)).toBeNull();
  });

  it('tells where on the page a drawn thing is', async () => {
    const { stage, layers } = await staged(800, 600);
    const one = citizen('a', 3, 4);
    expect(stage.boxOf(one, VIEW)).toBeNull();
    stage.draw(frameOf({ items: [one] }));
    const box = stage.boxOf(one, VIEW);
    const [sprite] = layers.things.children;
    const at = tileToScreen(one.at);
    if (box === null || sprite === undefined) throw new Error('the citizen was not drawn');
    // The box is the picture, as large as the zoom makes it, standing on its anchor.
    expect(box.height).toBe(CHARACTER_HEIGHT * VIEW.zoom);
    expect(box.left + sprite.anchor.x * box.width).toBeCloseTo(400 + (at.x - VIEW.centre.x) * VIEW.zoom, 6);
    expect(box.top + sprite.anchor.y * box.height).toBeCloseTo(300 + (at.y - VIEW.centre.y) * VIEW.zoom, 6);
  });
});

describe('above the heads (10.8)', () => {
  it('shows the emblem of the house and the mood, side by side', async () => {
    const { stage, layers } = await staged();
    const at = tileToScreen({ x: 4, y: 4 });
    stage.draw(frameOf({ items: [citizen('a', 4, 4, { emblem: 'emblem.oak', icon: 'icon.indifferent', options: { colour: COLOURS.ink } })] }));
    const marks = shownOf(layers.overhead);
    expect(marks.map((mark) => [mark.position.x, mark.position.y])).toEqual([
      [at.x - 8, at.y - HEAD_ROOM - 4],
      [at.x + 8, at.y - HEAD_ROOM - 4],
    ]);
    expect(marks.every((mark) => mark.anchor.x === 0.5 && mark.anchor.y === 1)).toBe(true);
  });

  it('centres one mark when there is only one, and marks nothing but citizens', async () => {
    const { stage, layers } = await staged();
    const at = tileToScreen({ x: 4, y: 4 });
    const building: SceneItem = { id: 'hall', kind: 'building', art: BUILDING, options: {}, at: { x: 9, y: 9 }, emblem: 'emblem.oak' };
    stage.draw(frameOf({ items: [building, citizen('a', 4, 4, { icon: 'icon.indifferent' }), citizen('b', 6, 6, { emblem: 'emblem.oak' })] }));
    expect(shownOf(layers.overhead).map((mark) => mark.position.x)).toEqual([at.x, tileToScreen({ x: 6, y: 6 }).x]);
  });

  it('hides the marks nobody needs any more, and uses them again', async () => {
    const { stage, layers } = await staged();
    stage.draw(frameOf({ items: [citizen('a', 4, 4, { emblem: 'emblem.oak', icon: 'icon.indifferent' })] }));
    stage.draw(frameOf({ items: [citizen('a', 4, 4)] }));
    expect(layers.overhead.children).toHaveLength(2);
    expect(shownOf(layers.overhead)).toHaveLength(0);
    stage.draw(frameOf({ items: [citizen('a', 4, 4, { icon: 'icon.indifferent' })] }));
    expect(layers.overhead.children).toHaveLength(2);
    expect(shownOf(layers.overhead)).toHaveLength(1);
  });
});

describe('light and weather (10.7)', () => {
  const lantern: SceneItem = { id: 'lamp', kind: 'prop', art: 'prop.lantern', options: {}, at: { x: 2, y: 3 }, glows: true };
  const hall: SceneItem = { id: 'hall', kind: 'building', art: BUILDING, options: {}, at: { x: 10, y: 10 }, footprint: { x: 10, y: 10, width: 4, height: 6 }, glows: true };
  const dark: SceneItem = { id: 'tree', kind: 'prop', art: 'prop.tree', options: {}, at: { x: 1, y: 1 } };

  it('lights nothing by day', async () => {
    const { stage, layers } = await staged();
    stage.draw(frameOf({ items: [lantern, hall, dark], glow: false }));
    expect(shownOf(layers.lights)).toHaveLength(0);
  });

  it('lights the lanterns and the windows at night, a building about its middle and more widely', async () => {
    const { stage, layers } = await staged();
    stage.draw(frameOf({ items: [lantern, hall, dark], glow: true }));
    const [lamp, windows] = shownOf(layers.lights);
    if (lamp === undefined || windows === undefined) throw new Error('nothing was lit');
    expect(shownOf(layers.lights)).toHaveLength(2);
    expect(lamp.blendMode).toBe('add');
    expect(lamp.position).toMatchObject({ x: tileToScreen(lantern.at).x, y: tileToScreen(lantern.at).y - 26 });
    expect(windows.position).toMatchObject({ x: tileToScreen({ x: 12, y: 13 }).x, y: tileToScreen({ x: 12, y: 13 }).y - 26 });
    expect(windows.scale.x / lamp.scale.x).toBeCloseTo((1.4 + 10 / 5) / 1.6, 6);
  });

  it('lays the veil over the whole canvas on a screen of pixel ratio 1.5, and does not resize it every frame', async () => {
    vi.stubGlobal('devicePixelRatio', 1.5);
    const { stage, layers, app } = await staged(960, 480);
    expect(app.options).toMatchObject({ resolution: 1.5 });
    expect(stage.screen).toEqual({ width: 960, height: 480 });
    stage.resize();
    expect(app.resized).toEqual([]);
    stage.draw(frameOf({ overlay: { colour: COLOURS.night, opacity: 0.45 } }));
    expect(layers.veil.calls[0]).toEqual(['rect', 0, 0, 960, 480]);
    vi.unstubAllGlobals();
  });

  it('lays the colour of the hour over the picture, and the colour of the mood over that', async () => {
    const { stage, layers } = await staged(800, 600);
    stage.draw(frameOf());
    expect(layers.veil.calls).toEqual([]);
    stage.draw(frameOf({ overlay: { colour: COLOURS.night, opacity: 0.45 }, tint: { colour: COLOURS.ink, opacity: 0.12 } }));
    expect(layers.veil.calls).toEqual([
      ['rect', 0, 0, 800, 600],
      ['fill', { color: numberOf(COLOURS.night), alpha: 0.45 }],
      ['rect', 0, 0, 800, 600],
      ['fill', { color: numberOf(COLOURS.ink), alpha: 0.12 }],
    ]);
    // The veil of one frame does not stay for the next.
    stage.draw(frameOf());
    expect(layers.veil.calls).toEqual([]);
  });

  it('drains the colour from a village in mourning, and gives it back', async () => {
    const { stage, layers } = await staged();
    stage.draw(frameOf({ desaturation: 0.6 }));
    expect(layers.world.filters).toHaveLength(1);
    expect((layers.world.filters[0] as FakeNode).saturation).toBeCloseTo(-0.6, 12);
    stage.draw(frameOf());
    expect(layers.world.filters).toEqual([]);
  });

  it('lets the weather fall over the whole picture', async () => {
    const { stage, layers } = await staged(800, 600);
    const expected = particlesAt('fx.snow', 1000, { width: 800, height: 600 });
    stage.draw(frameOf({ particles: ['fx.snow'] }));
    const flakes = shownOf(layers.weather);
    expect(expected.length).toBeGreaterThan(0);
    expect(flakes.map((flake) => [flake.position.x, flake.position.y, flake.rotation, flake.alpha])).toEqual(expected.map((particle) => [particle.x, particle.y, particle.rotation, particle.alpha]));
    stage.draw(frameOf());
    expect(shownOf(layers.weather)).toHaveLength(0);
  });

  it('lets confetti fall on the square, and only there', async () => {
    const { stage, layers } = await staged(800, 600);
    stage.draw(frameOf({ particles: ['fx.confetti'], confettiAt: null }));
    expect(shownOf(layers.confetti)).toHaveLength(0);
    expect(shownOf(layers.weather)).toHaveLength(0);

    const square = tileToScreen({ x: 30, y: 32 });
    const expected = particlesAt('fx.confetti', 1000, { width: 640, height: 360 });
    stage.draw(frameOf({ particles: ['fx.confetti'], confettiAt: { x: 30, y: 32 } }));
    const pieces = shownOf(layers.confetti);
    expect(pieces).toHaveLength(expected.length);
    expect(pieces[0]?.position).toMatchObject({ x: square.x - 320 + (expected[0]?.x ?? 0), y: square.y - 360 + (expected[0]?.y ?? 0) });
    // Confetti is part of the world: it stays on the square when the camera moves.
    expect(layers.world.children).toContain(layers.confetti);
    expect(shownOf(layers.weather)).toHaveLength(0);
  });
});

describe('the life of the village (HG-3)', () => {
  const tree: SceneItem = { id: 'tree:1,1', kind: 'prop', art: 'prop.tree', options: {}, at: { x: 1, y: 1 }, motion: 'sway' };
  const flag: SceneItem = { id: 'banner', kind: 'prop', art: 'prop.banner', options: {}, at: { x: 2, y: 2 }, motion: 'flutter' };
  const home: SceneItem = { id: 'place:home-1', kind: 'building', art: 'building.home.open', options: { footprint: { width: 3, height: 3 } }, at: { x: 6, y: 6 }, footprint: { x: 6, y: 6, width: 3, height: 3 }, placeId: 'home-1' };
  const LIVELY = { birds: true, clouds: true, fireflies: true, wind: 1 };

  it('sways the trees, flutters the flags and lets people breathe, and holds all still under reduced motion', async () => {
    const { stage, layers } = await staged();
    const moving = (calm: boolean): { skew: number; across: number; up: number } => {
      stage.draw(frameOf({ items: [tree, flag, citizen('a', 4, 4)], realMs: 2345, calm, life: LIVELY }));
      const [treeSprite, flagSprite, person] = layers.things.children;
      return { skew: treeSprite?.skew.x ?? 0, across: (flagSprite?.scale.x ?? 0) / (flagSprite?.scale.y ?? 1), up: (person?.scale.y ?? 0) / (person?.scale.x ?? 1) };
    };
    const lively = moving(false);
    expect(lively.skew).not.toBe(0);
    expect(lively.across).not.toBe(1);
    expect(lively.up).not.toBe(1);
    expect(moving(true)).toEqual({ skew: 0, across: 1, up: 1 });
  });

  it('sends smoke up from the chimney of a home, and none from a building going up', async () => {
    const { stage, layers } = await staged();
    stage.draw(frameOf({ items: [home], realMs: 5000 }));
    expect(shownOf(layers.smoke).length).toBeGreaterThan(0);
    stage.draw(frameOf({ items: [{ ...home, art: 'building.home.construction2' }], realMs: 5000 }));
    expect(shownOf(layers.smoke)).toHaveLength(0);
    stage.draw(frameOf({ items: [home], realMs: 5000, calm: true }));
    expect(shownOf(layers.smoke)).toHaveLength(0);
  });

  it('flies birds and drifts cloud shadows by day, and lights fireflies by night, when the moment asks', async () => {
    const { stage, layers } = await staged();
    stage.draw(frameOf({ life: LIVELY }));
    expect(shownOf(layers.birds).length).toBeGreaterThan(0);
    expect(shownOf(layers.clouds).length).toBeGreaterThan(0);
    expect(shownOf(layers.fireflies).length).toBeGreaterThan(0);
    expect(shownOf(layers.fireflies).every((fly) => fly.blendMode === 'add')).toBe(true);
    stage.draw(frameOf({ life: LIVELY, calm: true }));
    expect([shownOf(layers.birds), shownOf(layers.clouds), shownOf(layers.fireflies)].map((shown) => shown.length)).toEqual([0, 0, 0]);
  });

  it('lets the water glint by day, and makes lit lamps flicker', async () => {
    const { stage, layers } = await staged();
    stage.setGround('lake', () => Array.from({ length: 40 }, (_unused, index) => ({ x: index, y: 0, art: 'tile.water', options: {} })));
    const glinting = Array.from({ length: 60 }, (_unused, step) => {
      stage.draw(frameOf({ realMs: step * 100 }));
      return shownOf(layers.glints).length;
    });
    expect(Math.max(...glinting)).toBeGreaterThan(0);
    const lamp: SceneItem = { id: 'lamp', kind: 'prop', art: 'prop.lantern', options: {}, at: { x: 2, y: 3 }, glows: true };
    const brightness = [100, 400, 900].map((realMs) => {
      stage.draw(frameOf({ items: [lamp], glow: true, realMs }));
      return shownOf(layers.lights)[0]?.alpha ?? 0;
    });
    expect(new Set(brightness).size).toBeGreaterThan(1);
    stage.draw(frameOf({ items: [lamp], glow: true, calm: true }));
    expect(shownOf(layers.lights)[0]?.alpha).toBe(1);
  });
});

