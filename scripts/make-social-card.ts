/**
 * `pnpm viewer:social-card`: makes the picture shown when a link to Modelora is shared (LinkedIn,
 * X, Slack, messages): `apps/viewer/public/social-card.png`, 1200 by 630, the size LinkedIn and X
 * ask for.
 *
 * It is a real picture of the village: the viewer is built, served on the demo village at noon,
 * and its village panel photographed, speech bubbles and all. The name and the line under it are
 * laid over it inside the same page, in the page's own fonts and theme colours (no colour is
 * written here, S7.2). The file is committed; run this again when the look of the village changes.
 */
import { spawn, spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';

import { chromium } from '@playwright/test';

const ROOT = resolve(import.meta.dirname, '..');
const OUT = join(ROOT, 'apps', 'viewer', 'public', 'social-card.png');
const PORT = 4187;
/** Noon on a day of the demo village (tests/e2e use the same instant): daylight, the square busy. */
const NOW = '2026-12-10T12:20:00Z';
export const CARD = { width: 1200, height: 630 } as const;
const TAGLINE = 'A village whose citizens are imaginary portraits of AI models. Live, every hour.';

function run(line: string): void {
  // A fixed command line from this file: the shell is how `pnpm` starts on every platform.
  const result = spawnSync(line, { cwd: ROOT, shell: true, stdio: 'inherit' });
  if (result.status !== 0) throw new Error(`\`${line}\` exited ${String(result.status)}`);
}

/** Resolves once the address answers 200; a refused connection means "not listening yet". */
async function waitFor(url: string, seconds: number, until = Date.now() + seconds * 1000): Promise<void> {
  const [answer] = await Promise.allSettled([fetch(url)]);
  if (answer.status === 'fulfilled' && answer.value.ok) return;
  if (Date.now() > until) throw new Error(`${url} did not answer within ${String(seconds)} s`);
  await new Promise((settle) => setTimeout(settle, 500));
  return waitFor(url, seconds, until);
}

async function main(): Promise<void> {
  run('pnpm --filter @modelora/viewer build');
  const server = spawn(process.execPath, [join(ROOT, 'scripts', 'serve.ts'), '--port', String(PORT), '--now', NOW], { cwd: ROOT, stdio: 'ignore' });
  const browser = await chromium.launch();
  try {
    await waitFor(`http://127.0.0.1:${String(PORT)}/api/v1/manifest`, 600);
    const page = await browser.newPage({ viewport: { width: 1640, height: 980 }, deviceScaleFactor: 1 });
    await page.goto(`http://127.0.0.1:${String(PORT)}/`, { waitUntil: 'networkidle' });
    const skip = page.getByRole('button', { name: 'Skip', exact: true });
    if ((await skip.count()) > 0) await skip.click();
    if (await page.locator('#hint').isVisible()) await page.click('#hint-close');
    // Until the page is ready and has drawn 540 frames (about nine seconds of play): by then the
    // director has settled on the square at noon, the village's busiest view.
    await page.waitForFunction(() => {
      const probe = (window as unknown as { __modelora?: (() => { ready: boolean; frames: number }) | null }).__modelora;
      return probe?.().ready === true && probe().frames > 540;
    }, null, { timeout: 120_000 });
    const village = (await page.locator('#village').screenshot()).toString('base64');
    await page.setViewportSize(CARD);
    await page.evaluate(
      ({ picture, size, tagline }) => {
        document.body.replaceChildren();
        document.body.style.margin = '0';
        const card = document.createElement('div');
        card.style.cssText = `position:relative;width:${String(size.width)}px;height:${String(size.height)}px;overflow:hidden;background:var(--night) url(data:image/png;base64,${picture}) center/cover no-repeat`;
        const band = document.createElement('div');
        band.style.cssText = 'position:absolute;left:0;right:0;bottom:0;padding:28px 48px 34px;background:color-mix(in srgb, var(--night) 86%, transparent);color:var(--parchment)';
        const name = document.createElement('div');
        name.textContent = 'Modelora';
        name.style.cssText = 'font-family:var(--font-display);font-size:72px;font-weight:600;line-height:1';
        const line = document.createElement('div');
        line.textContent = tagline;
        line.style.cssText = 'margin-top:12px;font-family:var(--font-body);font-size:28px;line-height:1.3;color:var(--lantern)';
        band.append(name, line);
        card.append(band);
        document.body.append(card);
      },
      { picture: village, size: CARD, tagline: TAGLINE },
    );
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: OUT, clip: { x: 0, y: 0, ...CARD } });
    process.stdout.write(`viewer:social-card: ${OUT} written, ${String(CARD.width)} by ${String(CARD.height)}\n`);
  } finally {
    await browser.close();
    server.kill();
  }
}

if (import.meta.main) await main();
