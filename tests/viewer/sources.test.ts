// Scans of the viewer's own source: colours live in one file (S7.2), and model text can only ever
// be put on the page as text (S7.31, 15.1).
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { repoPath } from '@modelora/testkit';
import { compareText } from '@modelora/utilities';
import { describe, expect, it } from 'vitest';

const VIEWER = repoPath('apps/viewer');
const TOKENS = 'src/theme/tokens.ts';
/** The tokens, and the test that pins their values: the only two files that may spell a colour out. */
const DEFINING = new Set([TOKENS, 'src/theme/tokens.test.ts']);

/** The viewer's own files with one of the endings, as paths below `apps/viewer` with forward slashes. */
function files(folder: string, endings: readonly string[]): string[] {
  return readdirSync(join(VIEWER, folder), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && endings.some((ending) => entry.name.endsWith(ending)))
    .map((entry) => `${entry.parentPath.slice(VIEWER.length + 1)}/${entry.name}`.replaceAll('\\', '/'))
    .toSorted(compareText);
}

const read = (file: string): string => readFileSync(join(VIEWER, file), 'utf8');

/** `file:line: text` for every line of a file that matches. */
function hits(file: string, pattern: RegExp): string[] {
  return read(file)
    .split(/\r?\n/)
    .flatMap((line, index) => (pattern.test(line) ? [`${file}:${String(index + 1)}: ${line.trim()}`] : []));
}

// A hex colour of 3, 4, 6 or 8 digits, or a colour written as a function of numbers.
const HEX = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![0-9a-zA-Z_-])/;
const COLOUR_FUNCTION = /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(\s*[\d.]/;

describe('colours are defined only in theme/tokens.ts (S7.2, 10.1)', () => {
  const sources = [...files('src', ['.ts', '.css']), 'index.html', 'status/index.html'];

  it('scans the whole viewer', () => {
    expect(sources).toContain(TOKENS);
    expect(sources).toContain('src/styles.css');
    expect(sources.length).toBeGreaterThan(60);
  });

  it('finds no hex colour anywhere else, the other tests included', () => {
    expect(sources.filter((file) => !DEFINING.has(file)).flatMap((file) => hits(file, HEX))).toEqual([]);
  });

  it('finds no colour written as numbers anywhere else', () => {
    expect(sources.filter((file) => !DEFINING.has(file)).flatMap((file) => hits(file, COLOUR_FUNCTION))).toEqual([]);
  });

  it('finds the colours where they belong', () => {
    expect(hits(TOKENS, /#[0-9a-fA-F]{6}\b/).length).toBeGreaterThanOrEqual(13);
  });

  it('would catch a colour that strayed', () => {
    for (const line of ['color: #1a2b3c;', "fill('#FFF')", 'background: #12345678', 'border: 1px solid #abcd;', 'tint = 0xff8800 /* #ff8800 */']) expect(HEX.test(line), line).toBe(true);
    for (const line of ['<a href="#chronicle">', "need('#badge')", '#village { display: grid }', 'issue #1234567', '#add-citizen']) expect(HEX.test(line), line).toBe(false);
    for (const line of ['rgb(12, 34, 56)', 'rgba(0,0,0,.5)', 'hsl(210 50% 40%)']) expect(COLOUR_FUNCTION.test(line), line).toBe(true);
    for (const line of ['rgba(colour, 0.5)', 'rgb(from var(--ink) r g b / 40%)', 'rgbOf(hex)']) expect(COLOUR_FUNCTION.test(line), line).toBe(false);
  });

  it('uses a number literal for a colour nowhere else either', () => {
    // Pixi takes colours as numbers; they too come from the tokens (`numberOf`).
    expect(sources.filter((file) => !DEFINING.has(file)).flatMap((file) => hits(file, /\b0x[0-9a-fA-F]{6}\b/))).toEqual([]);
  });
});

describe('text from the village is put on the page as text (S7.31, 15.1)', () => {
  const sources = files('src', ['.ts']).filter((file) => !file.endsWith('.test.ts'));
  const BANNED = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write|DOMParser|createContextualFragment|srcdoc)\b|\beval\(|new Function\(/;

  it('never builds markup from a string', () => {
    expect(sources.flatMap((file) => hits(file, BANNED))).toEqual([]);
  });

  it('would catch it', () => {
    for (const line of ['box.innerHTML = line.text', "el.insertAdjacentHTML('beforeend', text)", 'eval(text)', 'new Function(text)']) expect(BANNED.test(line), line).toBe(true);
    expect(BANNED.test('box.textContent = line.text')).toBe(false);
  });

  it('loads no script, style or font from another site', () => {
    const pages = ['index.html', 'status/index.html', ...files('src', ['.css'])];
    // An attribute, a CSS url() or an @import that points at another site.
    const elsewhere = [/(?:src|href)\s*=\s*["']?(?:https?:)?\/\//, /url\(\s*["']?(?:https?:)?\/\//, /@import\s+(?:url\()?["']https?:/];
    // One link loads nothing: the canonical address of the village itself, which search engines
    // need written out in full (D-071). Only that exact line is let through.
    const canonical = '<link rel="canonical" href="https://modelora-umber.vercel.app/" />';
    const found = pages.flatMap((file) => elsewhere.flatMap((pattern) => hits(file, pattern)));
    expect(found.filter((hit) => !hit.endsWith(`: ${canonical}`))).toEqual([]);
    expect(found.filter((hit) => hit.endsWith(`: ${canonical}`))).toEqual([`index.html:8: ${canonical}`]);
  });
});
