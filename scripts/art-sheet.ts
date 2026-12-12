// `pnpm viewer:art [group...]`: draws the village's pictures, one sheet per family, into
// `.data/art/<group>.png` for a person to look at. Families: buildings, people, verbs, props,
// tiles, fx (all of them when none is named). It starts Vite on a free port and a headless browser.
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { eachInOrder } from '@modelora/utilities';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';

const ROOT = resolve(import.meta.dirname, '..');
const OUT = join(ROOT, '.data', 'art');
const GROUPS = ['buildings', 'rooms', 'people', 'portraits', 'verbs', 'props', 'tiles', 'fx'];

const wanted = process.argv.slice(2).filter((name) => !name.startsWith('--'));
const groups = wanted.length === 0 ? GROUPS : wanted;
mkdirSync(OUT, { recursive: true });

const vite = await createServer({ root: join(ROOT, 'apps', 'viewer'), configFile: join(ROOT, 'apps', 'viewer', 'vite.config.ts'), logLevel: 'warn', server: { host: '127.0.0.1', port: 0 } });
await vite.listen();
const address = vite.httpServer?.address();
const port = typeof address === 'object' && address !== null ? address.port : 0;
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  // One sheet after another, in the one page: each is opened, drawn and photographed before the next.
  await eachInOrder(groups, async (group) => {
    await page.goto(`http://127.0.0.1:${String(port)}/art-sheet.html?group=${group}`);
    await page.waitForSelector('body[data-done="true"]', { timeout: 60_000 });
    const path = join(OUT, `${group}.png`);
    await page.screenshot({ path, fullPage: true });
    process.stdout.write(`viewer:art: ${path}\n`);
  });
} finally {
  await browser.close();
  await vite.close();
}
