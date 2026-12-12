import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { compareText } from '../random/index.ts';
import { trimEdges } from './index.ts';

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

  it('sorts exactly as sort() with no compare function does', () => {
    fc.assert(
      fc.property(fc.array(fc.string({ unit: 'binary' })), (words) => {
        expect([...words].sort(compareText)).toEqual([...words].sort());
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
