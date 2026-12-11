// Pictures of the page for a person to look at (HG-3): the village at several hours and in
// several moods, each panel, the status page, and a narrow screen. Run with `pnpm viewer:shots`;
// the pictures are written to `.data/review/`.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

import { expect, test, type Page } from '@playwright/test';

import { ambient, clickACitizen, open, openVillage, probe, type Patch } from '../e2e/village.ts';

const FOLDER = join(import.meta.dirname, '..', '..', '.data', 'review');
const CALM = { weather: 'clear', mood: 'calm', festival: false };

async function shot(page: Page, name: string): Promise<void> {
  mkdirSync(FOLDER, { recursive: true });
  // A moment for the fonts and the first pictures to settle.
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(FOLDER, `${name}.png`) });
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
    await shot(page, scene.name);
  });
}

test('the panels', async ({ page }) => {
  await openVillage(page);
  await clickACitizen(page);
  await page.locator('#panel-body .card [data-field="follow"]').waitFor();
  await shot(page, '10-citizen-card');
  await page.locator('#panel-close').click();

  for (const [opener, name] of [['open-about', '11-about'], ['open-episodes', '12-episodes'], ['mode-follow', '13-follow-list'], ['open-sound', '14-sound']] as const) {
    await page.locator(`#${opener}`).click();
    await page.locator('#panel').waitFor();
    if (opener === 'open-episodes') await page.locator('#panel-body [data-episode]').first().waitFor();
    await shot(page, name);
    await page.locator('#panel-close').click();
  }
});

test('the recap, and a replayed day', async ({ page }) => {
  await openVillage(page, { time: 'flowing', recapSeen: false });
  await page.locator('#recap-skip').waitFor();
  await shot(page, '15-recap');
  await page.locator('#recap-skip').click();

  await page.locator('#open-episodes').click();
  await page.locator('#panel-body [data-episode] button').first().click();
  await page.locator('#recap-skip').click();
  await page.locator('#replay-bar').waitFor();
  await shot(page, '16-replay');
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
  for (let turn = 0; turn < 6; turn += 1) await page.mouse.wheel(0, -240);
  await page.locator('#mode-follow').click();
  await page.locator(`#panel-body [data-citizen="${citizenId ?? ''}"]`).click();
  await page.locator('#panel-close').click();
  await page.waitForTimeout(1500);
  await shot(page, '19-inside-following');
  // Zoomed in on the street of halls and homes: every building in sight is seen inside.
  await page.locator('#mode-free').click();
  for (let turn = 0; turn < 3; turn += 1) await page.keyboard.press('ArrowLeft');
  await page.waitForTimeout(800);
  await shot(page, '20-inside-dollhouse');
});

test('the status page', async ({ page }) => {
  await open(page, { path: '/status/' });
  await page.locator('#tiles > li').first().waitFor();
  await shot(page, '17-status');
});

test('a narrow screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openVillage(page);
  await shot(page, '18-narrow-screen');
});
