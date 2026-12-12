import { describe, expect, it } from 'vitest';

import { compareText } from './order.ts';

describe('compareText', () => {
  it('answers -1, 0 or 1 by UTF-16 code units, whatever the language of the machine', () => {
    expect(compareText('a', 'b')).toBe(-1);
    expect(compareText('b', 'a')).toBe(1);
    expect(compareText('a', 'a')).toBe(0);
    expect(compareText('Z', 'a')).toBe(-1);
    expect(['tavern', 'Gate', 'hall', 'école'].sort(compareText)).toEqual(['Gate', 'hall', 'tavern', 'école']);
  });
});
