// S7.30: every downloaded asset is credited with its licence.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { readRepoText, repoPath } from '@modelora/testkit';
import { compareText } from '@modelora/utilities';
import { describe, expect, it } from 'vitest';

import { allSoundFiles } from '../../apps/viewer/src/audio/manifest.ts';

const PUBLIC = repoPath('apps/viewer/public');
const CREDITS = readRepoText('docs/CREDITS.md');

/** Every file under a folder of `public`, as a path with forward slashes below `public`. */
function filesUnder(folder: string): string[] {
  const from = join(PUBLIC, folder);
  if (!existsSync(from)) return [];
  return readdirSync(from, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => `${entry.parentPath.slice(PUBLIC.length + 1)}/${entry.name}`.replaceAll('\\', '/'))
    .toSorted(compareText);
}

/** The rows of the credits: a file and what is said of its licence. */
function credited(): Map<string, string> {
  const rows = new Map<string, string>();
  for (const match of CREDITS.matchAll(/^\| `((?:audio|art)\/[^`]+)` \| ([^|]+) \|$/gm)) rows.set(match[1] ?? '', (match[2] ?? '').trim());
  return rows;
}

describe('credits (S7.30, 10.2, 10.3)', () => {
  const assets = [...filesUnder('audio'), ...filesUnder('art')];
  const rows = credited();

  it('has assets to credit', () => {
    expect(assets.length).toBeGreaterThan(40);
    expect(rows.size).toBeGreaterThan(40);
  });

  it('lists every file under public/audio and public/art, each with its licence', () => {
    for (const file of assets) {
      expect(rows.has(file), `${file} is not credited in docs/CREDITS.md`).toBe(true);
      expect(rows.get(file), file).toMatch(/CC0 1\.0|CC BY 4\.0|licence/);
    }
  });

  it('lists nothing that is not there', () => {
    expect([...rows.keys()].filter((file) => !assets.includes(file))).toEqual([]);
  });

  it('keeps the licence text of each pack beside its files, and names the pack, its author and its source', () => {
    const packs = readdirSync(join(PUBLIC, 'audio')).toSorted(compareText);
    expect(packs).toEqual(['kenney-interface-sounds', 'kenney-music-jingles', 'kenney-rpg-audio', 'kevin-macleod-music']);
    const kenney = packs.filter((pack) => pack.startsWith('kenney-'));
    for (const pack of kenney) {
      const licence = readFileSync(join(PUBLIC, 'audio', pack, 'LICENSE.txt'), 'utf8');
      expect(licence, pack).toMatch(/CC0|creativecommons\.org\/publicdomain\/zero\/1\.0/);
      expect(licence, pack).toMatch(/Kenney/);
      expect(CREDITS).toContain(`apps/viewer/public/audio/${pack}/`);
    }
    expect(CREDITS).toMatch(/Author: Kenney/);
    expect(CREDITS.match(/Source: https:\/\/opengameart\.org\/content\/[a-z0-9-]+/g)).toHaveLength(kenney.length);
  });

  it('credits the music as its author asks, beside the files, in the credits and in the About panel (CC BY 4.0, HG-3)', () => {
    const licence = readFileSync(join(PUBLIC, 'audio', 'kevin-macleod-music', 'LICENSE.txt'), 'utf8');
    const pieces = filesUnder('audio/kevin-macleod-music').filter((file) => file.endsWith('.ogg'));
    expect(pieces).toHaveLength(7);
    // The author's own credit line for each piece, and the licence, word for word.
    const titles = [...licence.matchAll(/^"([^"]+)" Kevin MacLeod \(incompetech\.com\)$/gm)].map((match) => match[1] ?? '');
    expect(titles).toHaveLength(pieces.length);
    expect(licence.match(/^Licensed under Creative Commons: By Attribution 4\.0 License$/gm)).toHaveLength(pieces.length + 0);
    expect(licence).toContain('http://creativecommons.org/licenses/by/4.0/');
    expect(licence).toMatch(/re-encoded/);
    expect(CREDITS).toContain('Author: Kevin MacLeod (incompetech.com)');
    const about = readRepoText('apps/viewer/src/ui/about.ts');
    for (const title of titles) {
      expect(CREDITS, title).toContain(`"${title}" Kevin MacLeod (incompetech.com)`);
      expect(about, title).toContain(`"${title}"`);
    }
    expect(about).toContain('Licensed under Creative Commons: By Attribution 4.0 License');
  });

  it('holds exactly the files the sound manifest plays: none missing, none unused', () => {
    const sounds = filesUnder('audio').filter((file) => file.endsWith('.ogg')).map((file) => file.slice('audio/'.length));
    expect(sounds).toEqual(allSoundFiles());
    // Nothing but the sounds and the four licence texts.
    expect(filesUnder('audio').filter((file) => !file.endsWith('.ogg')).map((file) => file.split('/').at(-1))).toEqual(['LICENSE.txt', 'LICENSE.txt', 'LICENSE.txt', 'LICENSE.txt']);
  });

  it('credits the fonts, and every data source the village reads, by its address', () => {
    for (const name of ['Fraunces', 'Inter', 'SIL Open Font License 1.1', 'OpenRouter', 'Hacker News']) expect(CREDITS).toContain(name);
    const feeds = JSON.parse(readRepoText('config/feeds.json')) as { sources: { id: string; url: string; format: string }[] };
    expect(feeds.sources.length).toBeGreaterThanOrEqual(12);
    for (const source of feeds.sources.filter((one) => one.format === 'rss')) expect(CREDITS, source.id).toContain(source.url);
  });
});
