// Pictures of the page for a person to look at (HG-3): the village at several hours and in
// several moods, each panel, the status page, and a narrow screen. Run with `pnpm viewer:shots`;
// the pictures are written to `.data/review/`.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

import { eachInOrder } from '@modelora/utilities';
import { expect, test, type Page } from '@playwright/test';

import { ambient, clickACitizen, open, openVillage, probe, repeatInOrder, type Patch } from '../e2e/village.ts';

const FOLDER = join(import.meta.dirname, '..', '..', '.data', 'review');
const CALM = { weather: 'clear', mood: 'calm', festival: false };

/** Takes a picture of the page, once its fonts are in and what was last asked for has been painted. Gives back the PNG. */
async function shot(page: Page, name: string): Promise<Buffer> {
  mkdirSync(FOLDER, { recursive: true });
  await page.evaluate(async () => {
    await document.fonts.ready;
    // Two frames: the one that lays out the last change, and the one that paints it.
    await new Promise((painted) => requestAnimationFrame(() => requestAnimationFrame(painted)));
  });
  return page.screenshot({ path: join(FOLDER, `${name}.png`) });
}

/** The width and height a PNG says it has, read from its header chunk. */
function pngSize(picture: Buffer): { width: number; height: number } {
  return { width: picture.readUInt32BE(16), height: picture.readUInt32BE(20) };
}

/** Checks that a picture is of the whole page as it is on the screen: a PNG the size of the viewport. */
function expectWholePage(page: Page, picture: Buffer): void {
  expect(pngSize(picture)).toEqual(page.viewportSize());
}

/**
 * Waits until the camera has come to rest: two frames drawn one after the other show every
 * building in sight at the same place, to the pixel.
 */
async function cameraAtRest(page: Page): Promise<void> {
  type Watched = { __modelora: () => { frames: number; roofs: { placeId: string; x: number; y: number }[] }; __lastLook?: { frames: number; roofs: string } };
  await page.evaluate(() => {
    delete (window as unknown as Watched).__lastLook;
  });
  await page.waitForFunction(() => {
    const watched = window as unknown as Watched;
    const seen = watched.__modelora();
    const look = { frames: seen.frames, roofs: seen.roofs.map((roof) => `${roof.placeId}@${String(Math.round(roof.x))},${String(Math.round(roof.y))}`).join(' ') };
    const before = watched.__lastLook;
    watched.__lastLook = look;
    return before !== undefined && look.frames > before.frames && look.roofs === before.roofs;
  }, null, { timeout: 30_000 });
}

const scenes: readonly { name: string; at?: string; patches: Patch[] }[] = [
  { name: '01-noon-as-seeded', patches: [] },
  { name: '02-night', at: '2026-12-10T02:20:00Z', patches: [] },
  { name: '03-dusk', at: '2026-12-09T18:40:00Z', patches: [] },
  { name: '04-summer-clear', patches: [ambient({ ...CALM, season: 'summer' })] },
  { name: '05-autumn-rain', patches: [ambient({ ...CALM, season: 'autumn', weather: 'rain' })] },
  { name: '06-winter-snow', patches: [ambient({ ...CALM, season: 'winter', weather: 'snow' })] },
  { name: '07-festival', patches: [ambient({ ...CALM, season: 'summer', mood: 'festive', festival: true })] },
  { name: '08-mourning', patches: [ambient({ ...CALM, mood: 'mourning' })] },
  { name: '09-unrest', patches: [ambient({ ...CALM, mood: 'unrest' })] },
];

for (const scene of scenes) {
  test(`the village: ${scene.name}`, async ({ page }) => {
    await openVillage(page, { ...(scene.at === undefined ? {} : { at: scene.at }), patches: scene.patches });
    await expect(page.locator('#stage')).toBeVisible();
    expectWholePage(page, await shot(page, scene.name));
  });
}

test('the panels', async ({ page }) => {
  await openVillage(page);
  await clickACitizen(page);
  await page.locator('#panel-body .card [data-field="follow"]').waitFor();
  expectWholePage(page, await shot(page, '10-citizen-card'));
  await page.locator('#panel-close').click();

  const panels = [['open-about', '11-about'], ['open-episodes', '12-episodes'], ['mode-follow', '13-follow-list'], ['open-sound', '14-sound']] as const;
  // One panel at a time: each is opened, pictured and closed before the next.
  await eachInOrder(panels, async ([opener, name]) => {
    await page.locator(`#${opener}`).click();
    await expect(page.locator('#panel')).toBeVisible();
    if (opener === 'open-episodes') await page.locator('#panel-body [data-episode]').first().waitFor();
    expectWholePage(page, await shot(page, name));
    await page.locator('#panel-close').click();
  });
});

test('the recap, and a replayed day', async ({ page }) => {
  await openVillage(page, { time: 'flowing', recapSeen: false });
  await expect(page.locator('#recap-skip')).toBeVisible();
  expectWholePage(page, await shot(page, '15-recap'));
  await page.locator('#recap-skip').click();

  await page.locator('#open-episodes').click();
  await page.locator('#panel-body [data-episode] button').first().click();
  await page.locator('#recap-skip').click();
  await expect(page.locator('#replay-bar')).toBeVisible();
  expectWholePage(page, await shot(page, '16-replay'));
});

test('inside the buildings', async ({ page }) => {
  await openVillage(page, { time: 'flowing' });
  // Follow somebody who is inside a building: the camera takes the roof off for them.
  await expect.poll(async () => Object.keys((await probe(page)).inside).length, { timeout: 30_000 }).toBeGreaterThan(0);
  const [citizenId] = Object.keys((await probe(page)).inside);
  await page.locator('#mode-follow').click();
  await page.locator(`#panel-body [data-citizen="${citizenId ?? ''}"]`).click();
  await page.locator('#panel-close').click();
  const stage = await page.locator('#stage').boundingBox();
  if (stage !== null) await page.mouse.move(stage.x + stage.width / 2, stage.y + stage.height / 2);
  await repeatInOrder(6, () => page.mouse.wheel(0, -240));
  await page.locator('#mode-follow').click();
  await page.locator(`#panel-body [data-citizen="${citizenId ?? ''}"]`).click();
  await page.locator('#panel-close').click();
  // The camera follows them, and has come to rest on them.
  await expect.poll(async () => (await probe(page)).mode).toBe('follow');
  await cameraAtRest(page);
  expectWholePage(page, await shot(page, '19-inside-following'));
  // Zoomed in on the street of halls and homes: every building in sight is seen inside.
  await page.locator('#mode-free').click();
  await repeatInOrder(3, () => page.keyboard.press('ArrowLeft'));
  await cameraAtRest(page);
  expect((await probe(page)).open.length).toBeGreaterThan(0);
  expectWholePage(page, await shot(page, '20-inside-dollhouse'));
});

test('the status page', async ({ page }) => {
  await open(page, { path: '/status/' });
  await expect(page.locator('#tiles > li')).toHaveCount(9);
  expectWholePage(page, await shot(page, '17-status'));
});

test('a narrow screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openVillage(page);
  await expect(page.locator('#stage')).toBeVisible();
  expectWholePage(page, await shot(page, '18-narrow-screen'));
});
