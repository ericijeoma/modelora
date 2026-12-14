// D-073: the contact form in a browser, under the site's Content-Security-Policy. The local server
// writes the message to an outbox file instead of emailing it.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { AxeBuilder } from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

import { E2E_CONTACT_OUTBOX } from '../../playwright.config.ts';
import { openVillage } from './village.ts';

/** The messages the server has written to its outbox, newest last. */
function outbox(): { subject: string; text: string; replyTo: string | null }[] {
  const text = readFileSync(resolve(import.meta.dirname, '..', '..', E2E_CONTACT_OUTBOX), 'utf8');
  return text.split('\n').filter((line) => line !== '').map((line) => JSON.parse(line) as { subject: string; text: string; replyTo: string | null });
}

test('a visitor writes to the maintainer from the Contact panel, and is thanked (D-073)', async ({ page }) => {
  await openVillage(page);
  // The way in is the About panel: the control bar keeps its size on a phone (10.4).
  await page.locator('#open-about').click();
  await expect(page.locator('#panel-body')).not.toContainText('@');
  await page.locator('#open-contact').click();
  await expect(page.locator('#panel-title')).toHaveText('Write to the maintainer');

  // The panel meets WCAG 2.1 AA, its hidden field for robots included.
  const { violations } = await new AxeBuilder({ page }).include('#panel').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(violations.map((violation) => violation.id)).toEqual([]);

  // Too short: refused on the page, nothing sent.
  await page.locator('#contact-message').fill('hi');
  await page.locator('#contact-send').click();
  await expect(page.locator('#contact-status')).toContainText('at least 10 characters');

  const words = `The fog hides the market stalls (${String(Date.now())}).`;
  await page.getByLabel('Something is wrong').check();
  await page.locator('#contact-message').fill(words);
  await page.getByLabel('Your email, if you would like a reply (optional)').fill('ada@example.com');
  await page.locator('#contact-send').click();
  await expect(page.locator('#contact-thanks')).toHaveText('Thank you. Your message is on its way to the maintainer.');

  const sent = outbox().find((email) => email.text.includes(words));
  expect(sent).toMatchObject({ subject: 'Modelora: a problem from a visitor', replyTo: 'ada@example.com' });
});
