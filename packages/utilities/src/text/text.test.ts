import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { compareText } from '../random/index.ts';
import { trimEdges } from './index.ts';

/** The UTF-16 code units of a text, read from its bytes. */
function codeUnitsOf(text: string): number[] {
  const bytes = Buffer.from(text, 'utf16le');
  return Array.from({ length: bytes.length / 2 }, (_, index) => bytes.readUInt16LE(index * 2));
}

/** Code-unit order written out on its own, as a reference for compareText: the first unit that differs decides, and a prefix comes first. */
function byCodeUnits(a: string, b: string): number {
  const left = codeUnitsOf(a);
  const right = codeUnitsOf(b);
  const differ = left.findIndex((unit, index) => unit !== right[index]);
  if (differ === -1) return left.length === right.length ? 0 : -1;
  const other = right[differ];
  if (other === undefined) return 1;
  return Math.sign((left[differ] ?? 0) - other);
}

describe('compareText (random/index.ts)', () => {
  it('answers -1, 0 or 1 by UTF-16 code units', () => {
    expect(compareText('a', 'b')).toBe(-1);
    expect(compareText('b', 'a')).toBe(1);
    expect(compareText('a', 'a')).toBe(0);
    expect(compareText('', 'a')).toBe(-1);
    expect(compareText('a', '')).toBe(1);
    // Code units, not the language of the machine: capitals before small letters, and "é" after "z".
    expect(compareText('Z', 'a')).toBe(-1);
    expect(compareText('é', 'z')).toBe(1);
    expect(compareText('2026-12-10T09', '2026-12-10T10')).toBe(-1);
  });

  it('sorts by UTF-16 code units, the order of sort() with no compare function (ECMA-262 23.1.3.30.2)', () => {
    fc.assert(
      fc.property(fc.array(fc.string({ unit: 'binary' })), (words) => {
        expect(words.toSorted(compareText)).toEqual(words.toSorted(byCodeUnits));
      }),
    );
  });
});

describe('trimEdges', () => {
  it('takes every run of the character off both ends, and nothing else', () => {
    expect(trimEdges('--a-b--', '-')).toBe('a-b');
    expect(trimEdges('a-b', '-')).toBe('a-b');
    expect(trimEdges('-a', '-')).toBe('a');
    expect(trimEdges('a-', '-')).toBe('a');
    expect(trimEdges('----', '-')).toBe('');
    expect(trimEdges('-', '-')).toBe('');
    expect(trimEdges('', '-')).toBe('');
    expect(trimEdges('..3.5..', '.')).toBe('3.5');
  });

  it('agrees with the regular expression it replaces', () => {
    fc.assert(
      fc.property(fc.string({ unit: fc.constantFrom('-', 'a', '.', ' ') }), (text) => {
        expect(trimEdges(text, '-')).toBe(text.replace(/^-+|-+$/g, ''));
        expect(trimEdges(text, '.')).toBe(text.replace(/^\.+|\.+$/g, ''));
      }),
    );
  });

  it('stays quick on a long run of the character in the middle', () => {
    const text = `a${'-'.repeat(200_000)}b`;
    const started = performance.now();
    expect(trimEdges(text, '-')).toBe(text);
    expect(performance.now() - started).toBeLessThan(200);
  });
});
