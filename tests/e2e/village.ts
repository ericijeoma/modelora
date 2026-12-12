// What the end-to-end tests share: opening the village at a held instant, and asking the page about itself.
import { eachInOrder } from '@modelora/utilities';
import { expect, type Page, type Route } from '@playwright/test';

import { E2E_NOW } from '../../playwright.config.ts';

export { E2E_NOW };

/** What the page says of itself through `window.__modelora` (see apps/viewer/src/app/village.ts). */
export type Probe = {
  ready: boolean;
  frames: number;
  mode: string;
  zoom: number;
  sound: boolean;
  open: string[];
  roofs: { placeId: string; x: number; y: number }[];
  inside: Record<string, string>;
  soundOn: boolean;
  music: string | null;
  particles: string[];
  citizens: { id: string; name: string; x: number; y: number }[];
  board: { x: number; y: number } | null;
};

export type Watch = { consoleErrors: string[]; requests: string[] };

/** Notes every console error, page error and request of a page. */
export function watch(page: Page): Watch {
  const seen: Watch = { consoleErrors: [], requests: [] };
  page.on('console', (message) => {
    if (message.type() === 'error') seen.consoleErrors.push(message.text());
  });
  page.on('pageerror', (error) => seen.consoleErrors.push(String(error)));
  page.on('request', (request) => seen.requests.push(request.url()));
  return seen;
}

/** A change made to the JSON of every API answer whose address matches, before the page sees it. */
export type Patch = { address: RegExp; change: (body: Record<string, unknown>) => void };

export type OpenOptions = {
  /** `frozen`: the visitor's clock stands still. `flowing`: it starts at the held instant and runs. */
  /**
   * `frozen`: the visitor's clock stands still at the held instant. `flowing`: it runs on from it.
   * `real`: the browser's own clock, untouched; the page then takes the hour from the server.
   */
  time?: 'frozen' | 'flowing' | 'real';
  /** The instant to hold the village at, when it is not the one the server states. */
  at?: string;
  /** False to arrive as a first-time visitor, to whom the recap plays. */
  recapSeen?: boolean;
  patches?: readonly Patch[];
  path?: string;
};

/** Opens a page of the village at the held instant. */
export async function open(page: Page, options: OpenOptions = {}): Promise<void> {
  const at = options.at ?? E2E_NOW;
  if (options.time === 'flowing') await page.clock.install({ time: new Date(at) });
  else if (options.time !== 'real') await page.clock.setFixedTime(new Date(at));
  if (options.recapSeen !== false) {
    // A returning visitor: today's recap has been seen. The key is the one the page itself writes.
    await page.addInitScript((date) => {
      window.localStorage.setItem('modelora.recap.seen.v1', date);
    }, at.slice(0, 10));
  }
  const patches = options.patches ?? [];
  if (options.at !== undefined || patches.length > 0) {
    await page.route(/\/api\/v1\//, async (route: Route) => {
      const response = await route.fetch();
      const headers = { ...response.headers(), ...(options.at === undefined ? {} : { date: new Date(at).toUTCString() }) };
      const wanted = patches.filter((patch) => patch.address.test(route.request().url()));
      if (wanted.length === 0 || response.status() !== 200) {
        await route.fulfill({ response, headers });
        return;
      }
      const body = (await response.json()) as Record<string, unknown>;
      for (const patch of wanted) patch.change(body);
      await route.fulfill({ response, headers, json: body });
    });
  }
  await page.goto(options.path ?? '/');
}

/** Opens the village at the held instant and waits until it has drawn. */
export async function openVillage(page: Page, options: OpenOptions = {}): Promise<void> {
  await open(page, options);
  await page.waitForFunction(() => (window as unknown as { __modelora?: (() => { ready: boolean }) | null }).__modelora?.().ready === true, null, { timeout: 30_000 });
}

export function probe(page: Page): Promise<Probe> {
  return page.evaluate(() => (window as unknown as { __modelora: () => Probe }).__modelora());
}

/**
 * Does `act` `times` times, one after another. For input such as turns of the wheel or presses of a
 * key: each one reaches the page, and is acted on, before the next is sent.
 */
export async function repeatInOrder(times: number, act: () => Promise<void>): Promise<void> {
  await eachInOrder(
    Array.from({ length: times }, (_, index) => index),
    () => act(),
  );
}

/** A patch that sets fields of the ambience of every hour. */
export function ambient(fields: Record<string, unknown>): Patch {
  return {
    address: /\/api\/v1\/hours\//,
    change: (body) => {
      body.ambient = { ...(body.ambient as Record<string, unknown>), ...fields };
    },
  };
}

/** The share of the canvas, sampled on a grid, that is not the colour of its first pixel. */
export async function paintedShare(page: Page): Promise<number> {
  const shot = await page.locator('#stage').screenshot();
  return page.evaluate(async (base64) => {
    const image = new Image();
    image.src = `data:image/png;base64,${base64}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext('2d');
    if (context === null) return 0;
    context.drawImage(image, 0, 0);
    const { data } = context.getImageData(0, 0, image.width, image.height);
    let different = 0;
    let sampled = 0;
    for (let y = 0; y < image.height; y += 8) {
      for (let x = 0; x < image.width; x += 8) {
        const at = (y * image.width + x) * 4;
        sampled += 1;
        if (data[at] !== data[0] || data[at + 1] !== data[1] || data[at + 2] !== data[2]) different += 1;
      }
    }
    return different / sampled;
  }, shot.toString('base64'));
}

/** Opens a citizen's card by clicking them on the canvas. Returns the id of who was clicked. */
export async function clickACitizen(page: Page): Promise<string> {
  // Whoever is in sight; when the street is empty just here, follow someone so that they are.
  await expect
    .poll(async () => {
      const seen = await probe(page);
      if (seen.citizens.length === 0 && !(await page.locator('#panel').isVisible())) await page.locator('#mode-follow').click();
      if (seen.citizens.length === 0) await page.locator('#panel-body [data-citizen]').first().click();
      if (await page.locator('#panel').isVisible()) await page.locator('#panel-close').click();
      return (await probe(page)).citizens.length;
    })
    .toBeGreaterThan(0);
  const stage = await page.locator('#stage').boundingBox();
  if (stage === null) throw new Error('the canvas has no box');
  const { citizens } = await probe(page);
  // The one who stands clearest of everyone else, so that the click is theirs; whose card opens says who it was.
  const room = (one: Probe['citizens'][number]): number => Math.min(...citizens.filter((other) => other.id !== one.id).map((other) => Math.hypot((other.x - one.x) / 40, (other.y - one.y) / 60)), 99);
  const inside = citizens.filter((one) => one.x > 30 && one.y > 50 && one.x < stage.width - 30 && one.y < stage.height - 30);
  const [someone] = [...(inside.length > 0 ? inside : citizens)].sort((a, b) => room(b) - room(a));
  if (someone === undefined) throw new Error('no citizen is in sight');
  await page.mouse.click(stage.x + someone.x, stage.y + someone.y);
  const card = page.locator('#panel-body .card[data-citizen]');
  await expect(card).toBeVisible();
  const id = (await card.getAttribute('data-citizen')) ?? '';
  expect(citizens.map((one) => one.id)).toContain(id);
  return id;
}
