// S7.27, changed at HG-3: the sound is on by default, and starts at the visitor's first click or key press.
import { expect, test } from '@playwright/test';

import { openVillage, probe, watch } from './village.ts';

type Contexts = { made: number; states: string[] };

test('the sound is on by default: nothing before the first click, and the first click anywhere starts it (S7.27, HG-3)', async ({ page, baseURL }) => {
  const seen = watch(page);
  // Every audio context the page makes is counted from the outside.
  await page.addInitScript(() => {
    const made: AudioContext[] = [];
    const Original = window.AudioContext;
    window.AudioContext = class extends Original {
      constructor(options?: AudioContextOptions) {
        super(options);
        made.push(this);
      }
    };
    (window as unknown as { __audio: () => Contexts }).__audio = () => ({ made: made.length, states: made.map((context) => context.state) });
  });
  const contexts = (): Promise<Contexts> => page.evaluate(() => (window as unknown as { __audio: () => Contexts }).__audio());

  await openVillage(page, { time: 'flowing' });
  // Drawn, but not yet touched: browsers let no page sound before a gesture, so none is made.
  expect(await contexts()).toEqual({ made: 0, states: [] });
  expect(await probe(page)).toMatchObject({ sound: false, soundOn: true });
  await expect(page.locator('#open-sound')).toHaveAttribute('aria-pressed', 'true');
  expect(seen.requests.filter((address) => /\.(ogg|mp3|wav)(\?|$)/.test(address))).toEqual([]);

  // The first click, on the village itself, starts the sound and the music of the moment.
  await page.locator('#stage').click({ position: { x: 5, y: 5 } });
  await expect.poll(contexts).toEqual({ made: 1, states: ['running'] });
  await expect.poll(async () => (await probe(page)).music).toBe('music.day');
  await expect.poll(() => seen.requests.filter((address) => address.includes('/audio/kevin-macleod-music/')).length).toBeGreaterThan(0);
  for (const address of seen.requests.filter((found) => found.includes('/audio/'))) expect(new URL(address).origin).toBe(new URL(baseURL ?? '').origin);

  // The Sound button opens the switch and the sliders; turned off, it is off, and stays off on the next visit.
  await page.locator('#open-sound').click();
  await expect(page.locator('#sound-state')).toHaveText('Sound is on.');
  await page.locator('#sound-toggle').click();
  await expect(page.locator('#sound-state')).toHaveText('Sound is off.');
  expect(await probe(page)).toMatchObject({ sound: false, soundOn: false });
  await expect.poll(async () => (await contexts()).states).not.toContain('running');
  await page.reload();
  await page.waitForFunction(() => (window as unknown as { __modelora?: (() => { ready: boolean }) | null }).__modelora?.().ready === true);
  await page.locator('#stage').click({ position: { x: 5, y: 5 } });
  expect(await contexts()).toEqual({ made: 0, states: [] });
  await expect(page.locator('#open-sound')).toHaveAttribute('aria-pressed', 'false');
  expect(seen.consoleErrors).toEqual([]);
});

test('the volumes a visitor sets are kept for the next visit (S7.29)', async ({ page }) => {
  await openVillage(page, { time: 'flowing' });
  await page.locator('#open-sound').click();
  const sliders = page.locator('#panel-body input[type="range"]');
  await expect(sliders).toHaveCount(4);
  await sliders.first().fill('25');
  await page.reload();
  await page.waitForFunction(() => (window as unknown as { __modelora?: (() => { ready: boolean }) | null }).__modelora?.().ready === true);
  // A new visit is silent until its first click, with the volume as it was left.
  expect((await probe(page)).sound).toBe(false);
  await page.locator('#open-sound').click();
  await expect(page.locator('#panel-body input[type="range"]').first()).toHaveValue('25');
});
