import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { hashText } from './index.ts';

/**
 * hashText steps once per character (code point), D-064. Before, it stepped once per UTF-16 code
 * unit. The two agree on every text without characters outside the Basic Multilingual Plane, so
 * no id made from ordinary text changed; this file holds that, and pins the new behaviour.
 */

/** cyrb128 over UTF-16 code units, the definition hashText had before D-064. */
function hashOfCodeUnits(text: string): string {
  const bytes = Buffer.from(text, 'utf16le');
  let h1 = 1779033703;
  let h2 = 3144134277;
  let h3 = 1013904242;
  let h4 = 2773480762;
  for (let offset = 0; offset < bytes.length; offset += 2) {
    const code = bytes.readUInt16LE(offset);
    h1 = h2 ^ Math.imul(h1 ^ code, 597399067);
    h2 = h3 ^ Math.imul(h2 ^ code, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ code, 951274213);
    h4 = h1 ^ Math.imul(h4 ^ code, 2716044179);
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
  h1 ^= h2 ^ h3 ^ h4;
  h2 ^= h1;
  h3 ^= h1;
  h4 ^= h1;
  return [h1, h2, h3, h4].map((word) => (word >>> 0).toString(16).padStart(8, '0')).join('');
}

/** A character outside the Basic Multilingual Plane (a surrogate pair). */
const OUTSIDE_THE_PLANE = /[\u{10000}-\u{10FFFF}]/u;

describe('hashText steps once per character', () => {
  it('hashes text inside the Basic Multilingual Plane exactly as before', () => {
    for (const text of ['', 'modelora', 'Zoë Ångström', 'naïve café', '漢字かなカナ', 'Ελληνικά', 'a\u0000b', '￿', 'tab\tand\nnewline']) {
      expect(hashText(text)).toBe(hashOfCodeUnits(text));
    }
    fc.assert(
      fc.property(fc.string({ unit: 'binary', maxLength: 64 }).filter((text) => !OUTSIDE_THE_PLANE.test(text)), (text) => {
        expect(hashText(text)).toBe(hashOfCodeUnits(text));
      }),
    );
  });

  it('hashes a lone surrogate as the code unit it is', () => {
    expect(hashText('\ud83d')).toBe(hashOfCodeUnits('\ud83d'));
    expect(hashText('x\udc00y')).toBe(hashOfCodeUnits('x\udc00y'));
  });

  it('takes a character outside the plane as one step, not the two halves of its surrogate pair', () => {
    expect(hashText('a😀b')).not.toBe(hashOfCodeUnits('a😀b'));
    // Pinned: ids made from such names must not change again.
    expect([hashText('😀'), hashText('a😀b'), hashText('𝔐odelora')]).toMatchInlineSnapshot(`
      [
        "328bd830f77b2a9e4446675475a31a35",
        "ec12800c49f39948dd3e2fd1a184f369",
        "aa39a4804575a7cd36d6c8841143c795",
      ]
    `);
  });
});
