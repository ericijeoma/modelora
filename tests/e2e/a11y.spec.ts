// S7.32: accessibility (10.12): an automated scan, the keyboard alone, and reduced motion.
import { AxeBuilder } from '@axe-core/playwright';
import { compareText, eachInOrder } from '@modelora/utilities';
import { expect, test, type Page } from '@playwright/test';

import { ambient, open, openVillage, probe } from './village.ts';

/** The serious and critical findings of a scan, as short lines. */
async function findings(page: Page): Promise<string[]> {
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice']).analyze();
  return violations.filter((violation) => violation.impact === 'serious' || violation.impact === 'critical').map((violation) => `${violation.id}: ${violation.help} (${violation.nodes.map((node) => node.target.join(' ')).join('; ')})`);
}

/** What has taken the focus so far while tabbing through the page. */
type Tabbed = { reached: Set<string>; chronicleEntries: number };

/** The element that has the focus: its id, whether it is in the Chronicle, and whether it shows a ring. Null when no element has it. */
function focusedElement(page: Page): Promise<{ id: string; inChronicle: boolean; ring: boolean } | null> {
  return page.evaluate(() => {
    const element = document.activeElement;
    if (element === null || element === document.body) return null;
    const style = getComputedStyle(element);
    return { id: element.id, inChronicle: element.closest('#chronicle') !== null, ring: style.outlineStyle !== 'none' && Number.parseFloat(style.outlineWidth) >= 2 };
  });
}

/**
 * Presses Tab, one press at a time, until every control and a Chronicle entry have taken the focus
 * or 200 presses have been made. Each element that takes it must show a focus ring.
 */
async function tabThrough(page: Page, controls: readonly string[], tabbed: Tabbed, presses = 0): Promise<void> {
  if (presses >= 200 || (controls.every((id) => tabbed.reached.has(id)) && tabbed.chronicleEntries > 0)) return;
  await page.keyboard.press('Tab');
  const focused = await focusedElement(page);
  if (focused !== null) {
    expect(focused.ring, `the focus ring of ${focused.id === '' ? 'a Chronicle entry' : focused.id}`).toBe(true);
    if (focused.id !== '') tabbed.reached.add(focused.id);
    if (focused.inChronicle) tabbed.chronicleEntries += 1;
  }
  await tabThrough(page, controls, tabbed, presses + 1);
}

/** Opens a panel with Enter from its button, checks it holds the focus, and closes it with Escape. */
async function openAndCloseByKeyboard(page: Page, opener: string, title: string): Promise<void> {
  await page.locator(`#${opener}`).focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#panel-title')).toHaveText(title);
  expect(await page.evaluate(() => document.activeElement?.closest('#panel') !== null)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(page.locator('#panel')).toBeHidden();
  // The focus goes back to where it came from.
  expect(await page.evaluate(() => document.activeElement?.id)).toBe(opener);
}

test('an automated scan finds nothing serious on the village page, its panels, or the status page (S7.32)', async ({ page }) => {
  await openVillage(page);
  expect(await findings(page)).toEqual([]);

  // One panel at a time: each is opened, scanned and closed before the next.
  await eachInOrder(['open-about', 'open-episodes', 'mode-follow'], async (opener) => {
    await page.locator(`#${opener}`).click();
    await expect(page.locator('#panel')).toBeVisible();
    expect(await findings(page), opener).toEqual([]);
    await page.locator('#panel-close').click();
  });

  // On a narrow screen, where the side panels become a sheet.
  await page.setViewportSize({ width: 390, height: 780 });
  expect(await findings(page)).toEqual([]);

  await open(page, { path: '/status/' });
  await expect(page.locator('#tiles > li')).toHaveCount(9);
  expect(await findings(page)).toEqual([]);
});

test('the keyboard alone reaches and works every control (S7.32)', async ({ page }) => {
  await openVillage(page, { time: 'flowing' });
  const CONTROLS = ['clock', 'stage', 'mode-director', 'mode-follow', 'mode-free', 'open-episodes', 'open-recap', 'open-sound', 'open-about'];

  // Tab from the top of the page: every control takes the focus in turn, and shows that it has it.
  const tabbed: Tabbed = { reached: new Set<string>(), chronicleEntries: 0 };
  await tabThrough(page, CONTROLS, tabbed);
  expect([...tabbed.reached].toSorted(compareText)).toEqual(expect.arrayContaining(CONTROLS.toSorted(compareText)));
  expect(tabbed.chronicleEntries).toBeGreaterThan(0);

  // Each one works from the keyboard. A panel opens with Enter, holds the focus, and closes with Escape.
  const panels = [['open-about', 'About Modelora'], ['open-episodes', 'Episodes'], ['mode-follow', 'Follow a citizen'], ['open-sound', 'Sound']] as const;
  // One at a time: each panel is closed before the next is opened.
  await eachInOrder(panels, ([opener, title]) => openAndCloseByKeyboard(page, opener, title));

  // A citizen's card, without a mouse: Follow, pick a name with Enter, and the card opens.
  await page.locator('#mode-follow').focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await page.locator('#panel-body [data-citizen]').first().focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#panel-body .card')).toBeVisible();
  await page.keyboard.press('Escape');

  // The camera, and the way back to the director.
  await page.locator('#stage').focus();
  await page.keyboard.press('ArrowLeft');
  expect((await probe(page)).mode).toBe('free');
  await page.locator('#resume-director').focus();
  await page.keyboard.press('Space');
  expect((await probe(page)).mode).toBe('director');

  // A Chronicle entry is a control too.
  await page.locator('#chronicle li button, #chronicle li a').first().focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#problem')).toBeHidden();
});

test('the canvas has a text alternative, and the Chronicle is a live region (S7.32)', async ({ page }) => {
  await openVillage(page);
  const stage = page.locator('#stage');
  // The canvas takes focus, drags and keys, so it carries no non-interactive role such as `img` or
  // `application` (SonarQube Web:S6843), and no ARIA widget role describes a picture to look
  // around in. Its name and the scene summary are its text alternative (10.12).
  await expect(stage).not.toHaveAttribute('role');
  await expect(stage).toHaveAttribute('tabindex', '0');
  await expect(stage).toHaveAccessibleName(/^The village of Modelora/);
  await expect(stage).toHaveAttribute('aria-describedby', 'scene-summary');
  const summary = await page.locator('#scene-summary').textContent();
  expect((summary ?? '').length).toBeGreaterThan(20);
  await expect(page.locator('#chronicle')).toHaveAttribute('aria-live', 'polite');
});

test('reduced motion: no particles, no confetti, and the camera cuts (S7.32)', async ({ page, browser }) => {
  const weather = [ambient({ weather: 'rain', mood: 'festive', festival: true, season: 'autumn' })];

  // With motion allowed, the rain falls, the leaves blow and the confetti flies.
  await openVillage(page, { patches: weather });
  expect((await probe(page)).particles.toSorted(compareText)).toEqual(['fx.confetti', 'fx.leaves', 'fx.rain']);

  // With reduced motion asked for, none of them does.
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  const still = await context.newPage();
  await openVillage(still, { time: 'flowing', patches: weather });
  expect((await probe(still)).particles).toEqual([]);
  expect(await still.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(true);

  // The camera cuts: asked to follow someone, it is there within a frame or two, with no glide.
  await still.locator('#mode-follow').click();
  const first = still.locator('#panel-body [data-citizen]').first();
  const id = await first.getAttribute('data-citizen');
  await first.click();
  await still.locator('#panel-close').click();
  const framesBefore = (await probe(still)).frames;
  await expect.poll(async () => (await probe(still)).frames).toBeGreaterThan(framesBefore + 2);
  const stage = await still.locator('#stage').boundingBox();
  const followed = (await probe(still)).citizens.find((citizen) => citizen.id === id);
  expect(followed).toBeDefined();
  // Within a third of the picture of its middle.
  expect(Math.abs((followed?.x ?? 0) - (stage?.width ?? 0) / 2)).toBeLessThan((stage?.width ?? 0) / 3);
  expect(Math.abs((followed?.y ?? 0) - (stage?.height ?? 0) / 2)).toBeLessThan((stage?.height ?? 0) / 3);
  // No CSS animation or transition runs either.
  expect(await still.evaluate(() => document.getAnimations().filter((animation) => animation.playState === 'running').length)).toBe(0);
  await context.close();
});
