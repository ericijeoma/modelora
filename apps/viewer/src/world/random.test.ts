import { Buffer } from 'node:buffer';

import { describe, expect, it } from 'vitest';

import { hashOf } from './random.ts';

/** FNV-1a (32 bits) over the UTF-16 code units of a text, written out independently of `hashOf`. */
function codeUnitHash(text: string): number {
  const bytes = Buffer.from(text, 'utf16le');
  let hash = 0x811c9dc5;
  for (let offset = 0; offset < bytes.length; offset += 2) {
    hash ^= bytes.readUInt16LE(offset);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

const BMP_TEXTS = [
  '',
  'a',
  'modelora',
  'oak.ember.1',
  'tree:12,7',
  'look:house.line.42',
  'Zoë Brontë',
  'Ægir Þórsson',
  'café crème brûlée',
  'Łukasz Żółć',
  'Ševčík',
  '東京の村',
  '李小龍',
  '한국어',
  'Ελληνικά',
  'Русский',
  'עברית',
  'العربية',
  '¡¿«»—–…·•§¶†‡!?;:,.\'"()[]{}',
  ' \t\n',
  '\u00a0\u2028\uffff',
];

describe('hashOf', () => {
  it('for text inside the Basic Multilingual Plane, equals FNV-1a over UTF-16 code units', () => {
    for (const text of BMP_TEXTS) expect(hashOf(text), text).toBe(codeUnitHash(text));
  });

  it('agrees with the code-unit hash on many generated BMP texts', () => {
    // Code units spread over the plane, stepping over the surrogate range (which is not text on its own).
    const units = Array.from({ length: 400 }, (_unused, index) => (index * 163 + 32) % 0xd800);
    for (let start = 0; start < units.length; start += 7) {
      const text = String.fromCharCode(...units.slice(start, start + 9));
      expect(hashOf(text), text).toBe(codeUnitHash(text));
    }
  });

  it('hashes text outside the Basic Multilingual Plane deterministically, by code point', () => {
    const text = 'feast 🎉 at the 🏰';
    expect(hashOf(text)).toBe(hashOf(text));
    expect(hashOf(text)).toBe(hashOf(`feast ${String.fromCodePoint(0x1f389)} at the ${String.fromCodePoint(0x1f3f0)}`));
    expect(Number.isInteger(hashOf(text))).toBe(true);
    expect(hashOf(text)).toBeGreaterThanOrEqual(0);
    expect(hashOf(text)).toBeLessThan(2 ** 32);
    // Different emoji give different hashes.
    expect(hashOf('🎉')).not.toBe(hashOf('🏰'));
    // One step per code point, not per code unit: the emoji is folded in as a single value.
    expect(hashOf('🎉')).toBe(Math.imul(0x811c9dc5 ^ 0x1f389, 0x01000193) >>> 0);
  });
});
