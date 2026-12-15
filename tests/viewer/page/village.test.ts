// The village page as a whole, without a browser: the page's own markup, the page's own code, and
// the real viewer API reading the demo village. Only the renderer is a stand-in, because there is
// no graphics card here; what it is asked to draw is read back. The same things are then checked
// in a real browser by the end-to-end tests in tests/e2e.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { PublishedHourSchema, type PublishedHour } from '@modelora/contracts/published';
import { createMemoryLogger } from '@modelora/utilities';
import { createHandler, openReader, type Handler } from '@modelora/viewer-api';

import { startVillage, type VillageProbe } from '../../../apps/viewer/src/app/village.ts';
import { SOUND_STORAGE_KEY, VOLUME_STORAGE_KEY } from '../../../apps/viewer/src/audio/settings.ts';
import { PAUSED_BANNER } from '../../../apps/viewer/src/clock/badge.ts';
import type { StageFrame } from '../../../apps/viewer/src/render/stage.ts';
import { COUNTRYSIDE } from '../../../apps/viewer/src/world/scene.ts';
import { DISCLAIMER, DISCLAIMER_FIRST_SENTENCE } from '../../../apps/viewer/src/ui/about.ts';
import { RECAP_SEEN_KEY, RECAP_TOTAL_MS } from '../../../apps/viewer/src/ui/recap.ts';
import { demoDatabase } from '../../setup/demo-db.ts';

type FakeStage = { screen: { width: number; height: number }; framesDrawn: number; last: StageFrame | null; grounds: string[]; tiles: number };

const made = vi.hoisted(() => ({ stages: [] as unknown[] }));

vi.mock('../../../apps/viewer/src/render/stage.ts', async () => {
  const projection = await import('../../../apps/viewer/src/iso/projection.ts');
  type Item = { id: string; at: { x: number; y: number } };
  type View = { centre: { x: number; y: number }; zoom: number };
  /** Remembers what it is told to draw, and says where a drawn thing would be: every picture 24 by 40, standing on the middle of its lower edge. */
  class Stage {
    screen = { width: 1280, height: 720 };
    framesDrawn = 0;
    last: { items: readonly Item[] } | null = null;
    grounds: string[] = [];
    tiles = 0;
    static create(): Promise<Stage> {
      const stage = new Stage();
      made.stages.push(stage);
      return Promise.resolve(stage);
    }
    resize(): void {
      // The page's size does not change here.
    }
    setGround(key: string, tiles: () => readonly unknown[]): void {
      if (this.grounds.at(-1) === key) return;
      this.grounds.push(key);
      this.tiles = tiles().length;
    }
    draw(frame: { items: readonly Item[] }): void {
      this.last = frame;
      this.framesDrawn += 1;
    }
    boxOf(item: Item, view: View): { left: number; top: number; width: number; height: number } | null {
      if (this.last?.items.some((drawn) => drawn.id === item.id) !== true) return null;
      const at = projection.tileToScreen(item.at);
      return { left: 640 + (at.x - 12 - view.centre.x) * view.zoom, top: 360 + (at.y - 40 - view.centre.y) * view.zoom, width: 24 * view.zoom, height: 40 * view.zoom };
    }
  }
  return { Stage };
});

const NOON = '2026-12-10T12:20:00Z';
const TODAY = '2026-12-10';
/** The places open to the sky, read from the map rules (`form: ground`). */
const OPEN_PLACES: readonly string[] = (JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', '..', 'rules', 'map.json'), 'utf8')) as { places: { id: string; form: string }[] }).places
  .filter((place) => place.form === 'ground')
  .map((place) => place.id);
const PAGE = /<body>([\s\S]*)<\/body>/.exec(readFileSync(join(import.meta.dirname, '..', '..', '..', 'apps', 'viewer', 'index.html'), 'utf8'))?.[1]?.replace(/<script[\s\S]*?<\/script>/g, '') ?? '';

// A page takes a moment to fetch what it draws, and some of these tests watch a minute of it go by.
vi.setConfig({ testTimeout: 60_000 });

let handler: Handler;
let closeReader: () => void = () => undefined;
let hour12: PublishedHour;
/** The title of the episode of 9 December, the day before the held instant. */
let yesterday = '';

let nowMs = 0;
let frames: FrameRequestCallback[] = [];
let everyMinute: (() => void)[] = [];
let asked: string[] = [];
let contexts = 0;

type Patch = (path: string, body: Record<string, unknown>) => Record<string, unknown> | undefined;
type Opened = { probe: () => VillageProbe; stage: FakeStage; stored: Map<string, string>; failing: { paths: RegExp | null } };

/** One frame of the page, `ms` of the visitor's time after the last. */
function step(ms = 16): void {
  nowMs += ms;
  const due = frames;
  frames = [];
  for (const frame of due) frame(nowMs);
}

const pause = (ms = 3): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Lets the page run, frame after frame, until something is so. */
async function until(what: string, holds: () => boolean, frameMs = 16): Promise<void> {
  const MOST_TRIES = 1500;
  // A frame, then a pause for what it asked for to arrive, until it holds or the tries run out.
  const attempt = async (tries: number): Promise<void> => {
    if (tries >= MOST_TRIES) throw new Error(`the page never came to this: ${what}`);
    if (holds()) return;
    step(frameMs);
    await pause();
    await attempt(tries + 1);
  };
  await attempt(0);
}

/** Lets what has been asked for arrive, with the page drawing meanwhile. */
async function settle(rounds = 12): Promise<void> {
  if (rounds <= 0) return;
  // Frame after frame: each one draws what arrived during the pause before it.
  step();
  await pause();
  await settle(rounds - 1);
}

function fakeAudioContext(): AudioContext {
  contexts += 1;
  const param = (): object => ({ value: 0, cancelScheduledValues: () => undefined, linearRampToValueAtTime: () => undefined, setValueAtTime: () => undefined });
  const node = (extra: object = {}): object => ({ ...extra, connect: <N>(next: N): N => next });
  const context = {
    sampleRate: 100,
    currentTime: 0,
    destination: {},
    createGain: () => node({ gain: param() }),
    createBuffer: (_channels: number, length: number) => ({ getChannelData: () => new Float32Array(length), length }),
    createBufferSource: () => node({ buffer: null, loop: false, playbackRate: param(), start: () => undefined, stop: () => undefined }),
    createBiquadFilter: () => node({ type: '', frequency: param(), Q: param() }),
    createOscillator: () => node({ type: '', frequency: param(), start: () => undefined, stop: () => undefined }),
    createMediaElementSource: () => node({}),
    decodeAudioData: () => Promise.resolve({}),
    resume: () => Promise.resolve(),
    close: () => Promise.resolve(),
  };
  return context as unknown as AudioContext;
}

async function open(options: { at?: string; reducedMotion?: boolean; patch?: Patch; recapSeen?: boolean; stored?: Map<string, string> } = {}): Promise<Opened> {
  document.body.innerHTML = PAGE;
  frames = [];
  everyMinute = [];
  asked = [];
  nowMs = Date.parse(options.at ?? NOON);
  const stored = options.stored ?? new Map<string, string>();
  if (options.recapSeen !== false) stored.set(RECAP_SEEN_KEY, TODAY);
  const failing: Opened['failing'] = { paths: null };
  const probe = await startVillage({
    fetch: async (input) => {
      asked.push(input);
      if (!input.startsWith('/api/v1/')) return new Response(new ArrayBuffer(8), { status: 200 });
      if (failing.paths?.test(input) === true) throw new TypeError('the line is down');
      const response = await handler(new Request(`https://village.example${input}`));
      if (options.patch === undefined || response.status !== 200) return response;
      const patched = options.patch(input.slice('/api/v1'.length), (await response.clone().json()) as Record<string, unknown>);
      return patched === undefined ? response : new Response(JSON.stringify(patched), { status: 200, headers: response.headers });
    },
    now: () => nowMs,
    storage: () => ({
      getItem: (key) => stored.get(key) ?? null,
      setItem: (key, value) => {
        stored.set(key, value);
      },
    }),
    reducedMotion: options.reducedMotion ?? false,
    createAudioContext: fakeAudioContext,
    random: () => 0.5,
  });
  return { probe, stage: made.stages.at(-1) as FakeStage, stored, failing };
}

/** Opens the page and waits for the village to be drawn. */
async function village(options: Parameters<typeof open>[0] = {}): Promise<Opened> {
  const opened = await open(options);
  await until('the village is drawn', () => opened.probe().ready);
  return opened;
}

const byId = (id: string): HTMLElement => {
  const found = document.getElementById(id);
  if (found === null) throw new Error(`the page has no #${id}`);
  return found;
};
const text = (id: string): string => byId(id).textContent;
const click = (target: string | Element): void => {
  (typeof target === 'string' ? byId(target) : target).dispatchEvent(new MouseEvent('click', { bubbles: true }));
};
const panel = (): { name: string | undefined; open: boolean; title: string; body: HTMLElement } => {
  const dialog = byId('panel') as HTMLDialogElement;
  return { name: dialog.dataset.panel, open: dialog.open, title: text('panel-title'), body: byId('panel-body') };
};
const pointer = (type: string, x: number, y: number, pointerId = 1): void => {
  byId('stage').dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, pointerId, bubbles: true }));
};
const press = (x: number, y: number): void => {
  pointer('pointerdown', x, y);
  pointer('pointerup', x, y);
};
const key = (name: string): KeyboardEvent => {
  const event = new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true });
  byId('stage').dispatchEvent(event);
  return event;
};
const viewOf = (opened: Opened): StageFrame['view'] => {
  if (opened.stage.last === null) throw new Error('nothing has been drawn');
  return opened.stage.last.view;
};
const citizenAt = (opened: Opened, id: string): { x: number; y: number } | undefined => opened.probe().citizens.find((citizen) => citizen.id === id);

beforeAll(async () => {
  const opened = openReader({ url: demoDatabase() });
  closeReader = opened.close;
  handler = createHandler({ reader: opened.reader, logger: createMemoryLogger().logger });
  hour12 = PublishedHourSchema.parse(await (await handler(new Request('https://village.example/api/v1/hours/2026-12-10T12'))).json());
  const day = (await (await handler(new Request('https://village.example/api/v1/days/2026-12-09'))).json()) as { episode: { title: string } };
  yesterday = day.episode.title;
}, 600_000);

afterAll(() => {
  closeReader();
});

beforeEach(() => {
  contexts = 0;
  vi.stubGlobal('requestAnimationFrame', (frame: FrameRequestCallback): number => frames.push(frame));
  const realInterval = globalThis.setInterval;
  vi.stubGlobal('setInterval', (run: () => void, ms?: number, ...rest: unknown[]) => {
    // The page asks for the manifest again every minute; here that minute comes when the test says.
    if (ms === 60_000) return everyMinute.push(run);
    return realInterval(run, ms, ...rest);
  });
});

afterEach(async () => {
  // Whatever the page still waits for arrives before the next page is opened.
  frames = [];
  await pause(20);
  vi.unstubAllGlobals();
});

describe('opening the page (S7.7, S7.25, S7.34)', () => {
  it('refuses to draw a village that has not been founded', async () => {
    const opening = open({ patch: (path, body) => (path === '/manifest' ? { ...body, map: null, foundingHour: null, latestHour: null, currentDay: 0 } : undefined) });
    await expect(opening).rejects.toMatchObject({ failure: 'unfounded' });
    expect(text('disclaimer')).toBe(DISCLAIMER_FIRST_SENTENCE);
  });

  it('refuses a village that has a map but no founding hour, as the broadcast publishes before the founding, and asks for no day', async () => {
    const opening = open({ patch: (path, body) => (path === '/manifest' ? { ...body, foundingHour: null, latestHour: null, currentDay: 0, status: 'asleep' } : undefined) });
    await expect(opening).rejects.toMatchObject({ failure: 'unfounded' });
    expect(asked).toEqual(['/api/v1/manifest']);
  });

  it('draws the village as it is at this minute', async () => {
    const opened = await village();
    expect(text('clock')).toBe('Day 4 · Thu 10 Dec · 12:20 · Winter');
    expect(byId('clock').getAttribute('aria-label')).toContain('Day 4 · Thu 10 Dec · 12:20 · Winter. ');
    expect(text('badge')).toBe('LIVE');
    expect(byId('badge').dataset.kind).toBe('live');
    expect(text('mood')).toBe('mood: calm');
    expect(byId('banner').hidden).toBe(true);
    expect(byId('loading').hidden).toBe(true);
    expect(byId('problem').hidden).toBe(true);
    expect(text('disclaimer')).toBe(DISCLAIMER_FIRST_SENTENCE);
    expect(performance.getEntriesByName('modelora-first-frame').length).toBeGreaterThan(0);

    const { last } = opened.stage;
    // Some are out in the street; the rest are inside buildings with their roofs on, out of sight (HG-3).
    expect(last?.items.filter((item) => item.kind === 'citizen').length).toBeGreaterThan(2);
    expect(Object.keys(opened.probe().inside).length).toBeGreaterThan(0);
    expect(last?.items.some((item) => item.kind === 'building')).toBe(true);
    // Noon in winter: no lamps are lit, and the ground was laid once.
    expect(last?.glow).toBe(false);
    expect(opened.stage.grounds).toHaveLength(1);
    // The map, and the countryside round it (D-078).
    expect(opened.stage.tiles).toBe((64 + 2 * COUNTRYSIDE) * (64 + 2 * COUNTRYSIDE));
    expect(opened.probe()).toMatchObject({ ready: true, mode: 'director', zoom: 1, sound: false, soundOn: true, music: null });
    // The look-around tips stand where the "fiction" mark was (HG-3).
    expect(byId('hint').hidden).toBe(false);
    expect(text('hint')).toContain('drag to move');
    expect(opened.probe().citizens.length).toBeGreaterThan(0);
    expect(opened.probe().board).not.toBeNull();
  });

  it('tells the visitor their own time when the clock is pressed, and hides it when pressed again (10.5, 10.12)', async () => {
    await village();
    const clock = byId('clock');
    const local = byId('clock-local');
    expect([clock.tagName, local.hidden, clock.getAttribute('aria-expanded')]).toEqual(['BUTTON', true, 'false']);
    click('clock');
    expect([local.hidden, clock.getAttribute('aria-expanded')]).toEqual([false, 'true']);
    expect(local.textContent).toMatch(/^Your time: /);
    expect(clock.title).toBe(local.textContent);
    click('clock');
    expect([local.hidden, clock.getAttribute('aria-expanded')]).toEqual([true, 'false']);
  });

  it('tells in words what the picture shows, and tells the story beside it (10.12)', async () => {
    await village();
    await until('the Chronicle has entries', () => document.querySelectorAll('#chronicle [data-entry]').length > 0);
    expect(text('scene-summary')).toContain('12:20');
    expect(document.querySelectorAll('#storylines li').length).toBeGreaterThan(0);
    expect(byId('chronicle').getAttribute('aria-live')).toBe('polite');
  });

  it('fills the Chronicle as soon as the day\'s story arrives, even when the visitor\'s clock stands still', async () => {
    await village();
    // Frames are drawn, but no time passes between them.
    await until('the Chronicle has entries', () => document.querySelectorAll('#chronicle [data-entry]').length > 0, 0);
    expect(text('clock')).toBe('Day 4 · Thu 10 Dec · 12:20 · Winter');
  });

  it('lights the lamps at night', async () => {
    const opened = await village({ at: '2026-12-10T02:20:00Z' });
    expect(opened.stage.last?.glow).toBe(true);
    expect(opened.stage.last?.overlay.opacity).toBeGreaterThan(0);
    expect(text('clock')).toBe('Day 4 · Thu 10 Dec · 02:20 · Winter');
  });

  it('says that the village rests when it is paused, and learns of it within a minute', async () => {
    let paused = false;
    await village({ patch: (path, body) => (path === '/manifest' && paused ? { ...body, status: 'paused' } : undefined) });
    expect(byId('banner').hidden).toBe(true);
    paused = true;
    // The manifest is cached for a minute by the page as by the network.
    nowMs += 61_000;
    for (const run of everyMinute) run();
    await until('the banner is shown', () => !byId('banner').hidden, 1);
    expect(text('banner')).toBe(PAUSED_BANNER);
    expect(text('badge')).toBe('PAUSED');
  });

  it('waits, in words, for a village that has published nothing yet', async () => {
    const opened = await open({
      patch: (path, body) => {
        if (path === '/manifest') return { ...body, latestHour: null };
        return path.startsWith('/days/') ? { ...body, hours: [], episode: null } : undefined;
      },
    });
    await until('the page says that it waits', () => text('loading') !== 'Walking to the village…');
    expect(opened.probe().ready).toBe(false);
    expect(text('loading')).toBe('The village has not been founded yet. Come back soon.');
    expect(text('badge')).toBe('ASLEEP');
  });

  it('says what is wrong when the village cannot be reached, and tries again when asked', async () => {
    const opened = await open();
    opened.failing.paths = /\/hours\/|\/states\/|\/days\//;
    await until('the problem is told', () => !byId('problem').hidden);
    expect(text('problem')).toContain('The village cannot be reached. Check your connection and try again.');
    expect(byId('loading').hidden).toBe(true);
    expect(opened.probe().ready).toBe(false);

    opened.failing.paths = null;
    const again = byId('problem').querySelector('button');
    if (again === null) throw new Error('there is nothing to press to try again');
    click(again);
    expect(byId('problem').hidden).toBe(true);
    expect(byId('loading').hidden).toBe(false);
    await until('the village is drawn', () => opened.probe().ready);
    expect(byId('loading').hidden).toBe(true);
  });

  it('draws a citizen who acts before any list names them, once their story has been fetched', async () => {
    const [stranger] = [...new Set(hour12.actions.map((action) => action.citizenId))];
    if (stranger === undefined) throw new Error('nobody acts in the demo hour');
    const opened = await village({
      patch: (path, body) => (path.startsWith('/states/') ? { ...body, citizens: (body.citizens as { id: string }[]).filter((citizen) => citizen.id !== stranger) } : undefined),
    });
    // Drawn in the street, or inside a building, where they are out of sight until it is opened (HG-3).
    await until('the stranger is in the village', () => opened.stage.last?.items.some((item) => item.citizenId === stranger) === true || opened.probe().inside[stranger] !== undefined);
    expect(asked).toContain(`/api/v1/citizens/${stranger}`);
  });
});

describe('the camera (S7.19, S7.20)', () => {
  it('goes free when the visitor zooms with the wheel, and back to the director when asked', async () => {
    const opened = await village();
    expect(byId('resume-director').hidden).toBe(true);
    const wheel = new WheelEvent('wheel', { deltaY: -120, clientX: 640, clientY: 360, bubbles: true, cancelable: true });
    byId('stage').dispatchEvent(wheel);
    expect(wheel.defaultPrevented).toBe(true);
    step();
    expect(opened.probe().mode).toBe('free');
    expect(opened.probe().zoom).toBeCloseTo(1.1, 6);
    expect(byId('resume-director').hidden).toBe(false);
    expect(byId('mode-free').getAttribute('aria-pressed')).toBe('true');
    expect(byId('mode-director').getAttribute('aria-pressed')).toBe('false');

    byId('stage').dispatchEvent(new WheelEvent('wheel', { deltaY: 120, clientX: 640, clientY: 360, bubbles: true, cancelable: true }));
    expect(opened.probe().zoom).toBeCloseTo(1, 6);

    click('resume-director');
    step();
    expect(opened.probe().mode).toBe('director');
    expect(byId('resume-director').hidden).toBe(true);
    expect(byId('mode-director').getAttribute('aria-pressed')).toBe('true');
  });

  it('is moved with the keys, and leaves other keys alone', async () => {
    const opened = await village();
    expect(key('a').defaultPrevented).toBe(false);
    expect(opened.probe().mode).toBe('director');

    const before = viewOf(opened).centre;
    expect(key('ArrowRight').defaultPrevented).toBe(true);
    step();
    expect(opened.probe().mode).toBe('free');
    expect(viewOf(opened).centre.x).toBeGreaterThan(before.x);
    key('+');
    expect(opened.probe().zoom).toBeGreaterThan(1);

    click('mode-director');
    expect(opened.probe().mode).toBe('director');
    click('mode-free');
    expect(opened.probe().mode).toBe('free');
  });

  it('is dragged with the pointer, but not by a press that barely moves', async () => {
    const opened = await village();
    pointer('pointerdown', 600, 300);
    pointer('pointermove', 602, 301);
    step();
    expect(opened.probe().mode).toBe('director');
    const before = viewOf(opened).centre;

    pointer('pointermove', 540, 270);
    step();
    expect(opened.probe().mode).toBe('free');
    // The village moves with the hand: the camera goes the other way.
    expect(viewOf(opened).centre.x - before.x).toBeCloseTo(60, 6);
    expect(viewOf(opened).centre.y - before.y).toBeCloseTo(30, 6);
    // Letting go after a drag is not a click.
    pointer('pointerup', 540, 270);
    expect(panel().open).toBe(false);
  });

  it('is zoomed by two fingers moving apart', async () => {
    const opened = await village();
    pointer('pointerdown', 600, 360, 1);
    pointer('pointerdown', 700, 360, 2);
    pointer('pointermove', 800, 360, 2);
    step();
    expect(opened.probe().mode).toBe('free');
    expect(opened.probe().zoom).toBeCloseTo(2, 6);
    pointer('pointercancel', 800, 360, 2);
    pointer('pointerup', 600, 360, 1);
    expect(panel().open).toBe(false);
  });

  it('names whoever the pointer is on', async () => {
    const opened = await village();
    const [someone] = opened.probe().citizens;
    if (someone === undefined) throw new Error('nobody is in the village');
    pointer('pointermove', someone.x, someone.y);
    step();
    expect(byId('stage').style.cursor).toBe('pointer');
    expect(byId('name-tag').hidden).toBe(false);
    expect(opened.probe().citizens.map((citizen) => citizen.name)).toContain(text('name-tag'));

    pointer('pointermove', -5000, -5000);
    expect(byId('stage').style.cursor).toBe('grab');
    step();
    expect(byId('name-tag').hidden).toBe(true);

    pointer('pointermove', someone.x, someone.y);
    pointer('pointerleave', someone.x, someone.y);
    step();
    expect(byId('name-tag').hidden).toBe(true);
  });

  it('follows a citizen picked from the list, and keeps their name over them', async () => {
    const opened = await village({ reducedMotion: true });
    click('mode-follow');
    expect(panel()).toMatchObject({ name: 'follow', open: true, title: 'Follow a citizen' });
    const names = [...panel().body.querySelectorAll('button[data-citizen]')].map((button) => button.textContent);
    expect(names.length).toBeGreaterThan(10);
    expect([...names].sort((a, b) => a.localeCompare(b, 'en'))).toEqual(names);

    const [someone] = opened.probe().citizens;
    if (someone === undefined) throw new Error('nobody is in sight');
    const chosen = panel().body.querySelector(`button[data-citizen="${someone.id}"]`);
    if (chosen === null) throw new Error(`${someone.name} is not in the list`);
    click(chosen);
    expect(opened.probe().mode).toBe('follow');
    expect(panel()).toMatchObject({ name: 'card', title: someone.name });
    step();
    // Under reduced motion the camera is on them at once (10.12).
    const at = citizenAt(opened, someone.id);
    expect(at?.x).toBeCloseTo(640, 0);
    expect(byId('mode-follow').getAttribute('aria-pressed')).toBe('true');
    expect(byId('name-tag').hidden).toBe(false);
    expect(text('name-tag')).toBe(someone.name);

    await until('the card is filled in', () => panel().body.querySelector('[data-field="follow"]') !== null);
    const follow = (): Element => {
      const button = panel().body.querySelector('[data-field="follow"]');
      if (button === null) throw new Error('the card has no follow button');
      return button;
    };
    expect(follow().textContent).toBe('Stop following');
    expect(follow().getAttribute('aria-pressed')).toBe('true');
    click(follow());
    expect(opened.probe().mode).toBe('director');
    expect(follow().textContent).toBe('Follow');
    click(follow());
    expect(opened.probe().mode).toBe('follow');
  });

  it('eases towards the citizen it follows', async () => {
    const opened = await village();
    click('mode-follow');
    const [someone] = opened.probe().citizens;
    if (someone === undefined) throw new Error('nobody is in sight');
    const chosen = panel().body.querySelector(`button[data-citizen="${someone.id}"]`);
    if (chosen === null) throw new Error(`${someone.name} is not in the list`);
    click(chosen);
    await until('the camera is on them', () => Math.abs((citizenAt(opened, someone.id)?.x ?? 0) - 640) < 1);
    expect(opened.probe().mode).toBe('follow');
  });

  it('goes back to the director when the citizen it follows is no longer in the village', async () => {
    // Whoever is in sight just before the hour turns.
    const [first] = (await village({ at: '2026-12-10T12:59:40Z', reducedMotion: true })).probe().citizens;
    if (first === undefined) throw new Error('nobody is in sight');
    const leaver = first.id;
    const without = (path: string, body: Record<string, unknown>): Record<string, unknown> | undefined => {
      if (path.startsWith('/states/2026-12-10T13')) return { ...body, citizens: (body.citizens as { id: string }[]).filter((citizen) => citizen.id !== leaver) };
      if (!path.startsWith('/hours/2026-12-10T13')) return undefined;
      const hour = body as unknown as PublishedHour;
      return {
        ...body,
        actions: hour.actions.filter((action) => action.citizenId !== leaver && action.partnerId !== leaver),
        scenes: hour.scenes.filter((scene) => !scene.participantIds.includes(leaver)),
        hints: [],
      };
    };
    const opened = await village({ at: '2026-12-10T12:59:40Z', reducedMotion: true, patch: without });
    click('mode-follow');
    const button = panel().body.querySelector(`button[data-citizen="${leaver}"]`);
    if (button === null) throw new Error(`${first.name} is not in the list`);
    click(button);
    click('panel-close');
    expect(opened.probe().mode).toBe('follow');
    await until('the hour has turned and the camera is the director\'s again', () => text('clock').includes('13:0') && opened.probe().mode === 'director', 500);
    expect(citizenAt(opened, leaver)).toBeUndefined();
  });
});

describe('what a click on the village opens (S7.15, 10.8)', () => {
  it('opens the card of the citizen who is clicked', async () => {
    const opened = await village();
    const [someone] = opened.probe().citizens;
    if (someone === undefined) throw new Error('nobody is in the village');
    press(someone.x, someone.y);
    expect(panel()).toMatchObject({ name: 'card', open: true });
    await until('the card is filled in', () => panel().body.querySelector('[data-field="follow"]') !== null);
    expect(opened.probe().citizens.map((citizen) => citizen.name)).toContain(panel().title);
    click('panel-close');
    expect(panel().open).toBe(false);
  });

  it('says so on the card when the citizen\'s story cannot be fetched', async () => {
    const opened = await village();
    const [someone] = opened.probe().citizens;
    if (someone === undefined) throw new Error('nobody is in the village');
    opened.failing.paths = /\/citizens\//;
    press(someone.x, someone.y);
    await until('the card says what is wrong', () => panel().body.textContent.includes('The village cannot be reached.'));
    expect(panel().name).toBe('card');
  });

  it('opens the notice board', async () => {
    const opened = await village();
    const board = opened.probe().board;
    if (board === null) throw new Error('the village has no notice board');
    press(board.x, board.y);
    expect(panel()).toMatchObject({ name: 'notices', open: true, title: 'Notice board' });
    expect(panel().body.textContent).toBe('The board is bare.');
  });

  it('opens nothing for a click on the grass', async () => {
    await village();
    press(-5000, -5000);
    expect(panel().open).toBe(false);
  });
});

describe('the panels and the sound (S7.23, S7.27, S7.29)', () => {
  it('shows the whole disclaimer and the way to the status page', async () => {
    await village();
    click('open-about');
    expect(panel()).toMatchObject({ name: 'about', open: true, title: 'About Modelora' });
    for (const sentence of DISCLAIMER) expect(panel().body.textContent).toContain(sentence);
    expect(panel().body.querySelector('a[href="/status/"]')).not.toBeNull();
  });

  it('has the sound on by default, starting at the first click or key press, never before (HG-3)', async () => {
    const opened = await village();
    await settle();
    // Browsers let no page make a sound before the visitor's first gesture: no audio context yet.
    expect(contexts).toBe(0);
    expect(asked.filter((address) => address.startsWith('/audio/'))).toEqual([]);
    expect(opened.probe()).toMatchObject({ sound: false, soundOn: true });
    expect(byId('open-sound').getAttribute('aria-pressed')).toBe('true');

    // Any key press on the page starts it, and the music of the moment with it.
    key('a');
    expect(contexts).toBe(1);
    step();
    expect(opened.probe()).toMatchObject({ sound: true, music: 'music.day' });

    click('open-sound');
    expect(contexts).toBe(1);
    expect(panel()).toMatchObject({ name: 'sound', open: true });
    expect(panel().body.querySelector('#sound-state')?.textContent).toBe('Sound is on.');

    // Turned off, it stays off, on this visit and the next.
    const toggle = panel().body.querySelector('#sound-toggle');
    if (toggle === null) throw new Error('the sound panel has no switch');
    click(toggle);
    step();
    expect(opened.probe()).toMatchObject({ sound: false, soundOn: false });
    expect(panel().body.querySelector('#sound-state')?.textContent).toBe('Sound is off.');
    expect(byId('open-sound').getAttribute('aria-pressed')).toBe('false');
    expect(opened.stored.get(SOUND_STORAGE_KEY)).toBe('off');

    const next = await village({ stored: opened.stored });
    click('mode-free');
    expect(contexts).toBe(1);
    expect(next.probe()).toMatchObject({ sound: false, soundOn: false });
    click('open-sound');
    const again = panel().body.querySelector('#sound-toggle');
    if (again === null) throw new Error('the sound panel has no switch');
    click(again);
    expect(contexts).toBe(2);
    expect(next.probe()).toMatchObject({ sound: true, soundOn: true });
  });

  it('keeps the look-around tips hidden once the visitor hides them, and brings them back on asking (HG-3)', async () => {
    const opened = await village();
    expect([byId('hint').hidden, byId('hint-open').hidden]).toEqual([false, true]);
    click('hint-close');
    expect([byId('hint').hidden, byId('hint-open').hidden]).toEqual([true, false]);
    await village({ stored: opened.stored });
    expect(byId('hint').hidden).toBe(true);
    click('hint-open');
    expect([byId('hint').hidden, byId('hint-open').hidden]).toEqual([false, true]);
  });

  it('remembers the volumes the visitor sets', async () => {
    const opened = await village();
    click('open-sound');
    const master = panel().body.querySelector<HTMLInputElement>('#volume-master');
    if (master === null) throw new Error('the sound panel has no master volume');
    master.value = '30';
    master.dispatchEvent(new Event('input', { bubbles: true }));
    expect(JSON.parse(opened.stored.get(VOLUME_STORAGE_KEY) ?? '{}')).toMatchObject({ master: 0.3 });

    // The next visit begins with them.
    const next = await village({ stored: opened.stored });
    click('open-sound');
    expect(panel().body.querySelector<HTMLInputElement>('#volume-master')?.value).toBe('30');
    expect(next.probe().sound).toBe(true);
  });

  it('strikes the bell when the town hour turns', async () => {
    await village({ at: '2026-12-10T12:59:50Z' });
    click('open-sound');
    click('panel-close');
    await until('the bell is fetched', () => asked.some((address) => address.includes('bong_001')), 500);
    expect(text('clock')).toContain('13:0');
  });
});

describe('the past (S7.18, S7.23, S7.24)', () => {
  it('lists the closed days, newest first, and replays one from its highlights to its beginning', async () => {
    const opened = await village();
    click('open-episodes');
    expect(panel()).toMatchObject({ name: 'episodes', open: true });
    await until('the episodes are listed', () => panel().body.querySelectorAll('[data-episode]').length > 0);
    expect([...panel().body.querySelectorAll<HTMLElement>('[data-episode]')].map((episode) => episode.dataset.episode)).toEqual(['2026-12-09', '2026-12-08', '2026-12-07']);
    // The village is three days old: there is nothing older to show.
    expect(panel().body.querySelector('button.more')).toBeNull();

    const replay = panel().body.querySelector('[data-episode="2026-12-09"] button');
    if (replay === null) throw new Error('the episode cannot be replayed');
    click(replay);
    expect(panel().open).toBe(false);
    await until('the highlights begin', () => !byId('recap').hidden);
    expect(text('recap-title')).toBe(`Day 3: ${yesterday}`);
    step();
    // While the highlights play, the replay controls stay out of the way.
    expect(byId('replay-bar').hidden).toBe(true);
    expect(text('badge')).toBe('REPLAY 2026-12-09');

    click('recap-skip');
    expect(byId('recap').hidden).toBe(true);
    await until('the day begins again', () => /^Day 3 · Wed 0?9 Dec · 00:0/.test(text('clock')));
    expect(byId('replay-bar').hidden).toBe(false);
    expect(opened.probe().mode).toBe('director');
  });

  it('replays faster, jumps where the scrubber is put, and comes back to live', async () => {
    await village();
    click('open-episodes');
    await until('the episodes are listed', () => panel().body.querySelectorAll('[data-episode]').length > 0);
    const replay = panel().body.querySelector('[data-episode="2026-12-08"] button');
    if (replay === null) throw new Error('the episode cannot be replayed');
    click(replay);
    await until('the highlights begin', () => !byId('recap').hidden);
    click('recap-skip');
    await until('the day begins again', () => /^Day 2 · Tue 0?8 Dec · 00:0/.test(text('clock')));

    expect(text('replay-speed')).toBe('1x');
    click('replay-speed');
    step();
    expect(text('replay-speed')).toBe('4x');

    const scrubber = byId('scrubber') as HTMLInputElement;
    scrubber.value = '500';
    scrubber.dispatchEvent(new Event('input', { bubbles: true }));
    await until('the replay is at noon', () => /^Day 2 · Tue 0?8 Dec · 12:0/.test(text('clock')));
    expect(scrubber.getAttribute('aria-valuetext')).toBe(text('clock'));
    expect(text('badge')).toBe('REPLAY 2026-12-08');

    click('go-live');
    await until('the page is live again', () => text('badge') === 'LIVE');
    expect(text('clock')).toContain('Day 4 · Thu 10 Dec · 12:2');
    expect(byId('replay-bar').hidden).toBe(true);
  });

  it('plays the recap by itself on the first visit of a town day, and not on the second', async () => {
    const opened = await village({ recapSeen: false });
    await until('the recap begins', () => !byId('recap').hidden);
    expect(text('recap-title')).toBe(`Previously on Modelora: ${yesterday}`);
    expect(opened.stored.get(RECAP_SEEN_KEY)).toBe(TODAY);
    await until('the recap shows the past', () => text('badge').startsWith('REPLAY'));

    // It runs its course within a minute and hands the page back to the present (10.10).
    const began = nowMs;
    await until('the recap ends', () => byId('recap').hidden === true, 500);
    expect(nowMs - began).toBeLessThanOrEqual(RECAP_TOTAL_MS + 1000);
    await until('the page is live again', () => text('badge') === 'LIVE');

    await village({ stored: opened.stored, recapSeen: false });
    await settle();
    expect(byId('recap').hidden).toBe(true);
  });

  it('plays the recap whenever the visitor asks for it, and can be skipped', async () => {
    await village();
    await settle();
    expect(byId('recap').hidden).toBe(true);
    click('open-recap');
    await until('the recap begins', () => !byId('recap').hidden);
    click('recap-skip');
    expect(byId('recap').hidden).toBe(true);
    await until('the page is live again', () => text('badge') === 'LIVE');
  });

  it('says so when there is no day to recap yet', async () => {
    await village({ recapSeen: false, patch: (path, body) => (path === '/recap' ? { ...body, episode: null, highlights: [] } : undefined) });
    await settle();
    expect(byId('recap').hidden).toBe(true);
    click('open-recap');
    await until('the panel says so', () => panel().open);
    expect(panel()).toMatchObject({ name: 'recap' });
    expect(panel().body.textContent).toBe('No day has closed yet, so there is nothing to recap.');
  });

  it('replays an older entry of the Chronicle from just before it happened', async () => {
    await village();
    await until('the Chronicle has entries', () => document.querySelectorAll('#chronicle [data-entry]').length > 0);
    const oldest = [...document.querySelectorAll('#chronicle [data-entry] button.entry-pick')].at(-1);
    if (oldest === undefined) throw new Error('the Chronicle has nothing to pick');
    click(oldest);
    await until('the past is replayed', () => text('badge') === `REPLAY ${TODAY}`);
    expect(byId('replay-bar').hidden).toBe(false);
    expect(text('clock')).not.toContain('12:20');
  });

  it('turns the camera to an entry of the Chronicle that has only just happened', async () => {
    const opened = await village({ at: '2026-12-10T12:40:30Z' });
    await until('the Chronicle has entries', () => document.querySelectorAll('#chronicle [data-entry]').length > 0);
    const newest = document.querySelector('#chronicle [data-entry] button.entry-pick');
    if (newest === null) throw new Error('the Chronicle has nothing to pick');
    click(newest);
    step();
    expect(text('badge')).toBe('LIVE');
    expect(opened.probe().mode).toBe('free');
  });
});

/** The scenes of an hour with every line of the scene `sceneId` changed to say `text`. */
function scenesSaying(scenes: PublishedHour['scenes'], sceneId: string, text: string): PublishedHour['scenes'] {
  return scenes.map((one) => (one.id === sceneId ? { ...one, lines: one.lines.map((line) => ({ ...line, text })) } : one));
}

describe('what the citizens say (S7.13, S7.31)', () => {
  // The earliest scene of the demo hour that somebody speaks, whatever the demo village holds.
  const scene = (): PublishedHour['scenes'][number] => {
    const found = hour12.scenes.filter((told) => told.participantIds.length > 0).toSorted((a, b) => a.atMinute - b.atMinute)[0];
    if (found === undefined) throw new Error('nobody speaks in the demo hour');
    return found;
  };
  /** Five seconds into the minute a scene begins. */
  const startOf = (told: PublishedHour['scenes'][number]): string => `2026-12-10T12:${String(told.atMinute).padStart(2, '0')}:05Z`;

  it('shows a scene as speech over the speakers, as text and never as markup', async () => {
    const told = scene();
    const [speaker] = told.participantIds;
    const markup = '<img src=x onerror="document.title=1"> said <b>plainly</b>';
    const opened = await village({
      at: startOf(told),
      reducedMotion: true,
      patch: (path, body) => (path.startsWith('/hours/2026-12-10T12') ? { ...body, scenes: scenesSaying(body.scenes as PublishedHour['scenes'], told.id, markup) } : undefined),
    });
    click('mode-follow');
    const button = panel().body.querySelector(`button[data-citizen="${speaker ?? ''}"]`);
    if (button === null) throw new Error('the speaker is not in the village');
    click(button);
    click('panel-close');

    await until('somebody speaks', () => document.querySelector('#bubbles .bubble') !== null, 100);
    const bubble = document.querySelector<HTMLElement>(`#bubbles .bubble[data-scene="${told.id}"]`);
    if (bubble === null) throw new Error('the scene is not spoken');
    expect(bubble.querySelector('.line')?.textContent).toBe(markup);
    expect(bubble.querySelector('img, b')).toBeNull();
    expect(bubble.querySelector('.speaker')?.textContent).not.toBe('');
    expect(bubble.style.left).toMatch(/^-?\d+px$/);
    expect(opened.probe().mode).toBe('follow');

    // Speech does not stay on the page for ever.
    await until('the speech is over', () => document.querySelector('#bubbles .bubble') === null, 1000);
  });
  it('shows small talk over a citizen as a lighter bubble, as text, when they reach their spot (D-067)', async () => {
    // Someone out in the open, so they can be seen; inside a house they would be hidden, and say nothing.
    const told = new Set(hour12.scenes.flatMap((spoken) => spoken.participantIds));
    const open = new Set(OPEN_PLACES);
    const action = hour12.actions.find((candidate) => candidate.says !== undefined && open.has(candidate.placeId) && !told.has(candidate.citizenId) && candidate.startMinute + Math.ceil(candidate.walkMinutes) <= 55);
    if (action?.says === undefined) throw new Error('nobody makes small talk in the demo hour');
    const reached = action.startMinute + Math.ceil(action.walkMinutes);
    await village({ at: `2026-12-10T12:${String(reached).padStart(2, '0')}:05Z`, reducedMotion: true });
    click('mode-follow');
    const button = panel().body.querySelector(`button[data-citizen="${action.citizenId}"]`);
    if (button === null) throw new Error('the citizen is not in the village');
    click(button);
    click('panel-close');

    await until('the small talk is said', () => document.querySelector(`#bubbles .bubble.chatter[data-say="say:${action.id}"]`) !== null, 200);
    const bubble = document.querySelector<HTMLElement>(`#bubbles .bubble.chatter[data-say="say:${action.id}"]`);
    expect(bubble?.querySelector('.line')?.textContent).toBe(action.says);
    expect(bubble?.querySelector('.speaker')?.textContent).not.toBe('');
    expect(bubble?.hasAttribute('data-scene')).toBe(false);
  });
});
