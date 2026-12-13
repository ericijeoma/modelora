/**
 * `pnpm viewer:icons`: draws the site's icons from the theme's colour tokens, so that no colour is
 * written down anywhere but `apps/viewer/src/theme/tokens.ts` (S7.2). The files are committed;
 * `tests/viewer/icons.test.ts` fails when they no longer match what this script draws.
 *
 *   apps/viewer/public/favicon.svg           the icon every current browser uses
 *   apps/viewer/public/favicon.ico           48 by 48, for whatever asks for /favicon.ico
 *   apps/viewer/public/apple-touch-icon.png  180 by 180, for a phone's home screen
 *
 * The drawing: a lit cottage at night, legible at 16 pixels.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { chromium } from '@playwright/test';

import { COLOURS } from '../apps/viewer/src/theme/tokens.ts';

const PUBLIC = resolve(import.meta.dirname, '..', 'apps', 'viewer', 'public');

/** The icon as SVG text, from the theme's colours only. */
export function faviconSvg(): string {
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">',
    `<rect width="64" height="64" rx="14" fill="${COLOURS.night}"/>`,
    `<path d="M15 33h34v19H15z" fill="${COLOURS.parchment}"/>`,
    `<path d="M9 35 32 13l23 22z" fill="${COLOURS.ember}"/>`,
    `<path d="M26 38h12v10H26z" fill="${COLOURS.lantern}"/>`,
    `<path d="M15 52h34v3H15z" fill="${COLOURS.moss}"/>`,
    '</svg>',
    '',
  ].join('\n');
}

/**
 * An .ico file holding one PNG image: the format every reader of /favicon.ico accepts since
 * Windows Vista. Layout: a 6-byte header, one 16-byte directory entry, then the PNG itself.
 */
export function icoOf(png: Buffer, size: number): Buffer {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // 1: an icon
  header.writeUInt16LE(1, 4); // one image
  const entry = Buffer.alloc(16);
  entry.writeUInt8(size >= 256 ? 0 : size, 0); // width (0 means 256)
  entry.writeUInt8(size >= 256 ? 0 : size, 1); // height
  entry.writeUInt8(0, 2); // no palette
  entry.writeUInt8(0, 3); // reserved
  entry.writeUInt16LE(1, 4); // colour planes
  entry.writeUInt16LE(32, 6); // bits per pixel
  entry.writeUInt32LE(png.length, 8);
  entry.writeUInt32LE(header.length + entry.length, 12);
  return Buffer.concat([header, entry, png]);
}

async function main(): Promise<void> {
  const svg = faviconSvg();
  mkdirSync(PUBLIC, { recursive: true });
  writeFileSync(join(PUBLIC, 'favicon.svg'), svg);
  const browser = await chromium.launch();
  try {
    const render = async (size: number): Promise<Buffer> => {
      const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
      const sized = svg.replace('<svg ', `<svg width="${String(size)}" height="${String(size)}" `);
      await page.setContent(`<html><body style="margin:0;background:transparent">${sized}</body></html>`);
      const png = await page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
      await page.close();
      return png;
    };
    writeFileSync(join(PUBLIC, 'favicon.ico'), icoOf(await render(48), 48));
    writeFileSync(join(PUBLIC, 'apple-touch-icon.png'), await render(180));
  } finally {
    await browser.close();
  }
  process.stdout.write('viewer:icons: favicon.svg, favicon.ico (48 px) and apple-touch-icon.png (180 px) written to apps/viewer/public\n');
}

if (import.meta.main) await main();
