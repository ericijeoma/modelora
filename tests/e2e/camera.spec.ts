// S7.20: Follow and Free modes, bounds, zoom limits, the keyboard, and the resume button.
import { expect, test, type Page } from '@playwright/test';

import { eachInOrder } from '@modelora/utilities';

import { openVillage, paintedShare, probe, repeatInOrder } from './village.ts';

const pressed = (page: Page, id: string) => page.locator(`#${id}`);

test('the director is in charge until the visitor takes the camera, and comes back when asked (S7.20)', async ({ page }) => {
  await openVillage(page, { time: 'flowing' });
  expect((await probe(page)).mode).toBe('director');
  await expect(pressed(page, 'mode-director')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#resume-director')).toBeHidden();

  // A drag is the visitor's hand on the camera: Free mode, and the way back is offered.
  const stage = await page.locator('#stage').boundingBox();
  if (stage === null) throw new Error('the canvas has no box');
  await page.mouse.move(stage.x + stage.width / 2, stage.y + stage.height / 2);
  await page.mouse.down();
  await page.mouse.move(stage.x + stage.width / 2 - 120, stage.y + stage.height / 2 - 60, { steps: 6 });
  await page.mouse.up();
  expect((await probe(page)).mode).toBe('free');
  await expect(pressed(page, 'mode-free')).toHaveAttribute('aria-pressed', 'true');
  await expect(pressed(page, 'mode-director')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#resume-director')).toBeVisible();

  await page.locator('#resume-director').click();
  expect((await probe(page)).mode).toBe('director');
  await expect(page.locator('#resume-director')).toBeHidden();
});

test('the wheel zooms between the limits and no further (S7.20)', async ({ page }) => {
  await openVillage(page, { time: 'flowing' });
  const stage = await page.locator('#stage').boundingBox();
  if (stage === null) throw new Error('the canvas has no box');
  await page.mouse.move(stage.x + stage.width / 2, stage.y + stage.height / 2);

  // Each turn of the wheel is a tenth: a dozen turns are more than the way from 1x to 2.5x,
  // and twenty more than the way back down to 0.5x (10.7).
  await repeatInOrder(12, () => page.mouse.wheel(0, -240));
  await expect.poll(async () => (await probe(page)).zoom).toBe(2.5);
  await repeatInOrder(20, () => page.mouse.wheel(0, 240));
  await expect.poll(async () => (await probe(page)).zoom).toBe(0.5);
  // The limits hold however long the wheel is turned.
  await page.mouse.wheel(0, 240);
  expect((await probe(page)).zoom).toBe(0.5);
  expect((await probe(page)).mode).toBe('free');
});

test('the camera cannot be dragged off the village (S7.20)', async ({ page }) => {
  await openVillage(page, { time: 'flowing' });
  const stage = await page.locator('#stage').boundingBox();
  if (stage === null) throw new Error('the canvas has no box');
  const [x, y] = [stage.x + stage.width / 2, stage.y + stage.height / 2];
  // Twenty long drags the same way: far further than the village is wide.
  await repeatInOrder(20, async () => {
    await page.mouse.move(x + 300, y + 150);
    await page.mouse.down();
    await page.mouse.move(x - 300, y - 150, { steps: 3 });
    await page.mouse.up();
  });
  // Some of the village is still in the picture.
  expect(await paintedShare(page)).toBeGreaterThan(0.05);
});

test('the keyboard moves and zooms the camera (S7.20)', async ({ page }) => {
  await openVillage(page, { time: 'flowing' });
  await page.locator('#stage').focus();
  const before = await probe(page);
  await page.keyboard.press('ArrowRight');
  expect((await probe(page)).mode).toBe('free');
  await page.keyboard.press('+');
  const closer = (await probe(page)).zoom;
  expect(closer).toBeGreaterThan(before.zoom);
  await page.keyboard.press('-');
  await page.keyboard.press('-');
  expect((await probe(page)).zoom).toBeLessThan(closer);
  await eachInOrder(['ArrowLeft', 'ArrowUp', 'ArrowDown'], (key) => page.keyboard.press(key));
  expect((await probe(page)).mode).toBe('free');

  // The resume button is reached and pressed from the keyboard too.
  await page.locator('#resume-director').focus();
  await page.keyboard.press('Enter');
  expect((await probe(page)).mode).toBe('director');
});

test('Follow keeps to a citizen chosen from the list, until the director is resumed (S7.20)', async ({ page }) => {
  await openVillage(page, { time: 'flowing' });
  await page.locator('#mode-follow').click();
  await expect(page.locator('#panel-title')).toHaveText('Follow a citizen');
  const first = page.locator('#panel-body [data-citizen]').first();
  const id = await first.getAttribute('data-citizen');
  await first.click();
  expect((await probe(page)).mode).toBe('follow');
  await expect(pressed(page, 'mode-follow')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator(`#panel-body .card[data-citizen="${id ?? ''}"]`)).toBeVisible();
  await page.locator('#panel-close').click();

  // Whoever is followed is in the picture.
  await expect.poll(async () => (await probe(page)).citizens.map((citizen) => citizen.id)).toContain(id);
  await expect(page.locator('#resume-director')).toBeVisible();
  await page.locator('#mode-director').click();
  expect((await probe(page)).mode).toBe('director');
});
