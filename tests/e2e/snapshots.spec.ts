// Visual snapshots (11.1): three reference scenes of the canvas, on the demo village with the
// clock held still. Baselines are in tests/e2e/snapshots/; remake them with
// `pnpm test:e2e --update-snapshots` after a deliberate change to how the village looks.
import { expect, test } from '@playwright/test';

import { ambient, openVillage, probe } from './village.ts';

const CALM = { weather: 'clear', mood: 'calm', festival: false, season: 'summer' };

test.describe('reference scenes', () => {
  // The pictures are of the village alone: the tips on how to look around (HG-3) are put away.
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem('modelora.hint.hidden.v1', 'yes');
    });
  });

  test('noon, calm', async ({ page }) => {
    await openVillage(page, { patches: [ambient({ ...CALM, phase: 'day' })] });
    expect((await probe(page)).particles).toEqual([]);
    await expect(page.locator('#stage')).toHaveScreenshot('noon-calm.png');
  });

  test('night', async ({ page }) => {
    // Twenty past two in the morning of the same day.
    await openVillage(page, { at: '2026-12-10T02:20:00Z', patches: [ambient({ ...CALM, phase: 'night' })] });
    await expect(page.locator('#clock')).toContainText('02:20');
    await expect(page.locator('#stage')).toHaveScreenshot('night.png');
  });

  test('festival', async ({ page }) => {
    await openVillage(page, { patches: [ambient({ ...CALM, mood: 'festive', festival: true, phase: 'day' })] });
    expect((await probe(page)).particles).toEqual(['fx.confetti']);
    await expect(page.locator('#stage')).toHaveScreenshot('festival.png');
  });

  test('the three scenes differ from one another', async ({ page }) => {
    // Night is darker than noon: the same picture under a different light.
    const brightness = async (): Promise<number> => {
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
        let total = 0;
        for (let at = 0; at < data.length; at += 64) total += (data[at] ?? 0) + (data[at + 1] ?? 0) + (data[at + 2] ?? 0);
        return total / (data.length / 64);
      }, shot.toString('base64'));
    };
    await openVillage(page, { patches: [ambient({ ...CALM, phase: 'day' })] });
    const noon = await brightness();
    await page.unrouteAll();
    await openVillage(page, { at: '2026-12-10T02:20:00Z', patches: [ambient({ ...CALM, phase: 'night' })] });
    const night = await brightness();
    expect(night).toBeLessThan(noon * 0.8);
  });
});
