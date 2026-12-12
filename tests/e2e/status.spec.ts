// S7.26: the status page shows the 9 tiles of Section 13.3, red when they should be.
import { expect, test } from '@playwright/test';

import { E2E_NOW, open, watch } from './village.ts';

const TILES = ['heartbeat', 'runs', 'feeds', 'model', 'intake', 'holds', 'village', 'storage', 'versions'];

test('the nine tiles, none red for a village that is well (S7.26)', async ({ page }) => {
  const seen = watch(page);
  // The demo village's last run was at seven minutes past noon.
  await open(page, { path: '/status/' });
  const tiles = page.locator('#tiles > li');
  await expect(tiles).toHaveCount(9);
  expect(await tiles.evaluateAll((items) => items.map((item) => item.getAttribute('data-tile')))).toEqual(TILES);
  // Only looked at: the tiles are checked at the same time.
  await Promise.all((await tiles.all()).map((tile) => expect(tile).not.toBeEmpty()));
  await expect(page.locator('#tiles li[data-tile="heartbeat"]')).toHaveAttribute('data-red', 'false');
  await expect(page.locator('#tiles li[data-tile="village"]')).toHaveAttribute('data-red', 'false');
  await expect(page.locator('#status-as-of')).toContainText('2026');
  await expect(page.locator('#problem')).toBeHidden();
  expect(seen.consoleErrors).toEqual([]);
});

test('a village behind the clock, a failed run and an open hold turn their tiles red (S7.26)', async ({ page }) => {
  await open(page, {
    path: '/status/',
    patches: [
      {
        address: /\/api\/v1\/health/,
        change: (body) => {
          // The village has fallen five hours behind the clock; the latest run failed; a hold is open.
          const stale = new Date(new Date(E2E_NOW).getTime() - 5 * 3_600_000).toISOString();
          body.heartbeat = { ...(body.heartbeat as Record<string, unknown>), lastSuccessfulTickAt: stale, leadHours: -5 };
          const runs = body.runs as Record<string, unknown>[];
          body.runs = [{ startedAt: E2E_NOW, exitCode: 1, durationMs: 1200, hoursSimulated: 0 }, ...runs].slice(0, 24);
          body.holds = [{ id: 'hold-1', reason: 'a signal was quarantined for review', openedAt: stale }];
          body.degradations = [{ dependency: 'feeds', reason: 'the feed did not answer', count: 3, lastAt: stale }];
        },
      },
    ],
  });
  await expect(page.locator('#tiles > li')).toHaveCount(9);
  await Promise.all(['heartbeat', 'runs', 'holds'].map((tile) => expect(page.locator(`#tiles li[data-tile="${tile}"]`), tile).toHaveAttribute('data-red', 'true')));
  await expect(page.locator('#tiles li[data-tile="versions"]')).toHaveAttribute('data-red', 'false');
  // Red is said in words as well as in colour.
  await expect(page.locator('#tiles li[data-tile="heartbeat"]')).toContainText('Last successful tick: 5 h 00 min ago');
  await expect(page.locator('#tiles li[data-tile="heartbeat"]')).toContainText('Lead: -5 h');
  await expect(page.locator('#tiles li[data-tile="holds"]')).toContainText('a signal was quarantined for review');
  await expect(page.locator('#degradations-panel')).toBeVisible();
  await expect(page.locator('#degradations')).toContainText('the feed did not answer');
});

test('a status that cannot be read is said so', async ({ page }) => {
  await page.route(/\/api\/v1\/health/, (route) => route.fulfill({ status: 503, json: { error: { code: 'unavailable', message: 'the village records cannot be read just now' } } }));
  await open(page, { path: '/status/' });
  await expect(page.locator('#problem')).toBeVisible();
});
