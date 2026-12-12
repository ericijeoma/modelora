// The bundle-size script (S7.33) reads a built page the way a browser would.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

import { TemporaryFolders } from '@modelora/testkit';
import { compareText } from '@modelora/utilities';
import { afterAll, describe, expect, it } from 'vitest';

import { LIMIT_BYTES, entryScripts, initialScripts, staticImports } from '../../scripts/bundle-size.ts';

const folders = new TemporaryFolders();
afterAll(() => folders.removeAll());

describe('the bundle-size script (S7.33, 10.12)', () => {
  it('allows 500 KB', () => {
    expect(LIMIT_BYTES).toBe(512_000);
  });

  it('finds the scripts and preloads of a page', () => {
    const html = '<link rel="stylesheet" href="/assets/a.css"><link rel="modulepreload" crossorigin href="/assets/shared-1.js"><script type="module" crossorigin src="/assets/main-2.js"></script><script type="module" src="/assets/main-2.js"></script>';
    expect(entryScripts(html)).toEqual(['/assets/main-2.js', '/assets/shared-1.js']);
    expect(entryScripts('<p>no scripts</p>')).toEqual([]);
  });

  it('follows static imports and not dynamic ones', () => {
    expect(staticImports('import{a as b}from"./shared-1.js";import"./side.js";const later=()=>import("./lazy-3.js");export{x}from"./again.js";export*from"./star.js";')).toEqual(['./shared-1.js', './side.js', './again.js', './star.js']);
    expect(staticImports('const text = "import x from \'y\'";')).toEqual([]);
    expect(staticImports('const a=1;')).toEqual([]);
  });

  it('adds up what a page loads at first, each file once', () => {
    const dist = folders.create('dist-');
    mkdirSync(join(dist, 'assets'));
    mkdirSync(join(dist, 'status'));
    const shared = `export const shared = "${'s'.repeat(400)}";`;
    const main = 'import{shared}from"./shared.js";import"./side.js";const lazy=()=>import("./lazy.js");console.log(shared,lazy);';
    writeFileSync(join(dist, 'assets', 'shared.js'), shared);
    writeFileSync(join(dist, 'assets', 'side.js'), 'import"./shared.js";');
    writeFileSync(join(dist, 'assets', 'lazy.js'), `export const lazy = "${'z'.repeat(5000)}";`);
    writeFileSync(join(dist, 'assets', 'main.js'), main);
    writeFileSync(join(dist, 'index.html'), '<script type="module" src="/assets/main.js"></script><link rel="modulepreload" href="/assets/shared.js">');
    writeFileSync(join(dist, 'status', 'index.html'), '<script type="module" src="../assets/side.js"></script>');

    const scripts = initialScripts(dist, 'index.html');
    expect(scripts.map((script) => script.file).toSorted(compareText)).toEqual(['assets/main.js', 'assets/shared.js', 'assets/side.js']);
    expect(scripts.find((script) => script.file === 'assets/main.js')?.gzipBytes).toBe(gzipSync(Buffer.from(main), { level: 9 }).length);
    // Largest first.
    expect(scripts.map((script) => script.gzipBytes)).toEqual([...scripts.map((script) => script.gzipBytes)].sort((a, b) => b - a));
    expect(initialScripts(dist, 'status/index.html').map((script) => script.file).toSorted(compareText)).toEqual(['assets/shared.js', 'assets/side.js']);
  });

  it('refuses a page that loads a script from elsewhere', () => {
    const dist = folders.create('dist-');
    writeFileSync(join(dist, 'main.js'), 'import"https://cdn.example/lib.js";');
    writeFileSync(join(dist, 'index.html'), '<script type="module" src="/main.js"></script>');
    expect(() => initialScripts(dist, 'index.html')).toThrow('must load nothing from elsewhere');
  });
});
