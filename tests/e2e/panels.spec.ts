// S7.15 the citizen card, S7.23 the panels, S7.24 the recap, S7.31 model text is text.
import { expect, test } from '@playwright/test';

import { clickACitizen, openVillage, probe, type Patch } from './village.ts';

const CARD_FIELDS = ['name', 'house', 'job', 'age', 'faculties', 'standing', 'emotion', 'ambition', 'relationships', 'events', 'follow'];

test('a click on a citizen opens their card, with every field of Section 10.8 (S7.15)', async ({ page }) => {
  await openVillage(page, { time: 'flowing' });
  const id = await clickACitizen(page);
  const card = page.locator(`#panel-body .card[data-citizen="${id}"]`);
  await expect(card).toBeVisible();
  // Only looked at, never changed: the fields are checked at the same time.
  await Promise.all(CARD_FIELDS.map((field) => expect(card.locator(`[data-field="${field}"]`), field).toBeVisible()));
  await expect(card.locator('[data-field="name"]')).not.toBeEmpty();
  await expect(card.locator('[data-field="house"] dd')).not.toBeEmpty();
  await expect(card.locator('[data-field="faculties"] dd')).not.toBeEmpty();

  // Follow from the card: the camera takes them up, and the button says so.
  await card.locator('[data-field="follow"]').click();
  await expect(page.locator('#panel-body [data-field="follow"]')).toHaveAttribute('aria-pressed', 'true');
  expect((await probe(page)).mode).toBe('follow');
  await expect(page.locator('#mode-follow')).toHaveAttribute('aria-pressed', 'true');
});

test('the Chronicle and the Storylines are filled from what is published (S7.23)', async ({ page, request }) => {
  await openVillage(page);
  const manifest = (await (await request.get('/api/v1/manifest')).json()) as { latestHour: string };
  const state = (await (await request.get('/api/v1/states/2026-12-10T12')).json()) as { storylines: { id: string }[] };
  const hour = (await (await request.get('/api/v1/hours/2026-12-10T12')).json()) as { ticker: { id: string; atMinute: number; text: string }[] };
  expect(manifest.latestHour >= '2026-12-10T12').toBe(true);

  // Every Chronicle entry is something that has happened by now; none is from the minutes to come.
  const entries = page.locator('#chronicle li');
  await expect(entries.first()).toBeVisible();
  // The clock stands still, so the Chronicle does not change while its entries are checked, all at once.
  await Promise.all(
    hour.ticker.map((item) => {
      const shown = page.locator(`#chronicle li[data-entry="${item.id}"]`);
      return item.atMinute <= 20 ? expect(shown).toContainText(item.text) : expect(shown).toHaveCount(0);
    }),
  );
  await expect(page.locator('#chronicle')).toHaveAttribute('aria-live', 'polite');

  await expect(page.locator('#storylines li')).toHaveCount(Math.min(state.storylines.length, await page.locator('#storylines li').count()));
  const shownStorylines = await page.locator('#storylines li').evaluateAll((rows) => rows.map((row) => row.getAttribute('data-storyline')));
  for (const shown of shownStorylines) expect(state.storylines.map((storyline) => storyline.id)).toContain(shown);
  if (state.storylines.length > 0) await expect(page.locator('#storylines li').first()).toBeVisible();
});

test('Episodes lists the closed days, and a click replays one (S7.23)', async ({ page, request }) => {
  await openVillage(page, { time: 'flowing' });
  const day = (await (await request.get('/api/v1/days/2026-12-09')).json()) as { episode: { title: string; summary: string } };
  await page.locator('#open-episodes').click();
  await expect(page.locator('#panel-title')).toHaveText('Episodes');
  const yesterday = page.locator('#panel-body [data-episode="2026-12-09"]');
  await expect(yesterday).toContainText(day.episode.title);
  await expect(yesterday).toContainText(day.episode.summary);
  await expect(page.locator('#panel-body [data-episode="2026-12-08"]')).toBeVisible();
  // Today has not closed, so it has no episode yet.
  await expect(page.locator('#panel-body [data-episode="2026-12-10"]')).toHaveCount(0);

  await yesterday.getByRole('button').first().click();
  await expect(page.locator('#panel')).toBeHidden();
  // The day's highlights play first, under their title; the replay controls wait until they are over or skipped (10.10).
  await expect(page.locator('#recap-title')).toContainText(day.episode.title);
  await expect(page.locator('#badge')).toHaveText('REPLAY 2026-12-09');
  await expect(page.locator('#replay-bar')).toBeHidden();
  await page.locator('#recap-skip').click();
  await expect(page.locator('#recap')).toBeHidden();
  await expect(page.locator('#replay-bar')).toBeVisible();
  await expect(page.locator('#clock')).toContainText('Day 3');
  await page.locator('#go-live').click();
  await expect(page.locator('#badge')).toHaveText('LIVE');
  await expect(page.locator('#replay-bar')).toBeHidden();
});

test('About carries the whole disclaimer and the credits, no news sources and no contact (S7.23, 15.3, HG-3)', async ({ page }) => {
  await openVillage(page);
  await page.locator('#open-about').click();
  await expect(page.locator('#panel-title')).toHaveText('About Modelora');
  const body = page.locator('#panel-body');
  await expect(body.locator('#disclaimer-full')).toContainText('Modelora is a work of fiction generated by software.');
  await expect(body).not.toContainText('Hacker News');
  await expect(body).toContainText('Kenney');
  await expect(body).toContainText('Kevin MacLeod (incompetech.com)');
  await expect(body).toContainText('Licensed under Creative Commons: By Attribution 4.0 License');
  await expect(body.locator('#contact')).toHaveCount(0);
  await expect(body.locator('a[href="/status/"]')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#panel')).toBeHidden();
});

test('the recap plays by itself on the first visit of the day, can be skipped, and does not come back (S7.24)', async ({ page, request }) => {
  const recap = (await (await request.get('/api/v1/recap')).json()) as { episode: { title: string } };
  await openVillage(page, { time: 'flowing', recapSeen: false });
  const bar = page.locator('#recap');
  await expect(bar).toBeVisible();
  await expect(page.locator('#recap-title')).toHaveText(`Previously on Modelora: ${recap.episode.title}`);
  await expect(page.locator('#badge')).toContainText('REPLAY');

  await page.locator('#recap-skip').click();
  await expect(bar).toBeHidden();
  await expect(page.locator('#badge')).toHaveText('LIVE');

  // The same day, a second visit: no recap unless it is asked for.
  await page.reload();
  await page.waitForFunction(() => (window as unknown as { __modelora?: (() => { ready: boolean }) | null }).__modelora?.().ready === true);
  await expect(page.locator('#chronicle li').first()).toBeVisible();
  await expect(bar).toBeHidden();
  await page.locator('#open-recap').click();
  await expect(bar).toBeVisible();
  await page.locator('#recap-skip').click();
  await expect(bar).toBeHidden();
});

test('model text is shown as text and never run (S7.31)', async ({ page }) => {
  const ATTACK = '<script>alert(1)</script>';
  const dialogs: string[] = [];
  page.on('dialog', (dialog) => {
    dialogs.push(dialog.message());
    void dialog.dismiss();
  });
  const patches: Patch[] = [
    {
      // Every line spoken this hour, and every Chronicle text.
      address: /\/api\/v1\/hours\//,
      change: (body) => {
        for (const scene of body.scenes as { atMinute: number; lines: { text: string }[] }[]) for (const line of scene.lines) line.text = ATTACK;
        for (const item of body.ticker as { text: string }[]) item.text = ATTACK;
      },
    },
    {
      address: /\/api\/v1\/citizens\//,
      change: (body) => {
        // The card shows a citizen's latest notable events; the demo village's citizens may have none yet.
        body.events = [{ id: 'a'.repeat(32), hourId: '2026-12-10T12', kind: 'note', text: `${ATTACK}<img src=x onerror=alert(2)>` }, ...(body.events as { text: string }[]).map((event) => ({ ...event, text: ATTACK }))].slice(0, 50);
      },
    },
    {
      address: /\/api\/v1\/states\//,
      change: (body) => {
        for (const storyline of body.storylines as { stage: string }[]) storyline.stage = ATTACK;
        for (const notice of body.notices as { text: string }[]) notice.text = ATTACK;
      },
    },
  ];
  await openVillage(page, { time: 'flowing', patches });

  // It is there to read, exactly as written.
  await expect(page.locator('#chronicle li').first()).toContainText(ATTACK);
  const id = await clickACitizen(page);
  await expect(page.locator(`#panel-body .card[data-citizen="${id}"]`)).toContainText(ATTACK);

  // And it is only text: no element was made from it, and nothing ran.
  await expect(page.locator('#chronicle script, #panel script, #bubbles script, #storylines script, #panel img')).toHaveCount(0);
  expect(await page.evaluate(() => document.scripts.length)).toBe(await page.evaluate(() => document.querySelectorAll('head script, body > script').length));
  expect(dialogs).toEqual([]);
});

test('a click on a building lifts its roof, and a second puts it back; following someone inside lifts it too (HG-3)', async ({ page }) => {
  await openVillage(page, { time: 'flowing' });
  // Someone inside a building: follow them, and their building is seen inside.
  await expect.poll(async () => Object.keys((await probe(page)).inside).length, { timeout: 30_000 }).toBeGreaterThan(0);
  const [[citizenId, placeId] = ['', '']] = Object.entries((await probe(page)).inside);
  await page.locator('#mode-follow').click();
  await page.locator(`#panel-body [data-citizen="${citizenId}"]`).click();
  await page.locator('#panel-close').click();
  await expect.poll(async () => (await probe(page)).open).toContain(placeId);
  await expect.poll(async () => (await probe(page)).citizens.map((citizen) => citizen.id)).toContain(citizenId);
  // Back to the director, and a click on the roof of the hall opens it by hand.
  await page.locator('#mode-free').click();
  await expect.poll(async () => (await probe(page)).open).not.toContain(placeId);
  const stage = await page.locator('#stage').boundingBox();
  if (stage === null) throw new Error('the canvas has no box');
  const { roofs } = await probe(page);
  const [roof] = roofs;
  if (roof === undefined) throw new Error('no building is in sight');
  // Buildings stand close; the roof under the pointer is whichever is drawn in front there.
  await page.mouse.click(stage.x + roof.x, stage.y + roof.y);
  await expect.poll(async () => (await probe(page)).open).toHaveLength(1);
  const [opened = ''] = (await probe(page)).open;
  expect(roofs.map((one) => one.placeId)).toContain(opened);
  // A click on the open room itself, its walls, puts its roof back. (Where the roof was is now the
  // building behind it.)
  const walls = (await probe(page)).roofs.find((one) => one.placeId === opened);
  if (walls === undefined) throw new Error('the open room is not in sight');
  await page.mouse.click(stage.x + walls.x, stage.y + walls.y);
  await expect.poll(async () => (await probe(page)).open).toEqual([]);
});

