// S7.7: the clock offset is computed from the server's answer, never from the visitor's clock alone.
import { describe, expect, it } from 'vitest';

import { OFFSET_NOISE_MS, clockOffsetMs } from './sync.ts';

const SERVER = Date.parse('2026-12-22T14:05:00Z');
const header = new Date(SERVER).toUTCString();

describe('the clock offset (S7.7, 10.5)', () => {
  it('is nothing when the visitor\'s clock agrees with the server to within what the header can tell', () => {
    expect(clockOffsetMs({ dateHeader: header, ageHeader: null, sentAt: SERVER - 100, receivedAt: SERVER + 100 })).toBe(0);
    expect(clockOffsetMs({ dateHeader: header, ageHeader: null, sentAt: SERVER + OFFSET_NOISE_MS, receivedAt: SERVER + OFFSET_NOISE_MS })).toBe(0);
    expect(clockOffsetMs({ dateHeader: header, ageHeader: null, sentAt: SERVER - OFFSET_NOISE_MS, receivedAt: SERVER - OFFSET_NOISE_MS })).toBe(0);
  });

  it('corrects a visitor\'s clock that is behind or ahead', () => {
    // Two hours behind: add two hours.
    expect(clockOffsetMs({ dateHeader: header, ageHeader: null, sentAt: SERVER - 7_200_000 - 50, receivedAt: SERVER - 7_200_000 + 50 })).toBe(7_200_000);
    // Ten minutes ahead: take ten minutes off.
    expect(clockOffsetMs({ dateHeader: header, ageHeader: null, sentAt: SERVER + 600_000, receivedAt: SERVER + 600_000 })).toBe(-600_000);
    // Just past the noise, the correction is the whole difference.
    expect(clockOffsetMs({ dateHeader: header, ageHeader: null, sentAt: SERVER - OFFSET_NOISE_MS - 1, receivedAt: SERVER - OFFSET_NOISE_MS - 1 })).toBe(OFFSET_NOISE_MS + 1);
  });

  it('takes the middle of the exchange as the moment the answer was made', () => {
    expect(clockOffsetMs({ dateHeader: header, ageHeader: null, sentAt: SERVER - 10_000, receivedAt: SERVER - 6_000 })).toBe(8_000);
  });

  it('believes a visitor\'s clock anywhere inside the window an answer from a cache allows', () => {
    // The answer waited 40 seconds in a cache: the server's time is somewhere in those 40 seconds.
    const cached = { dateHeader: header, ageHeader: '40' };
    expect(clockOffsetMs({ ...cached, sentAt: SERVER + 20_000, receivedAt: SERVER + 20_000 })).toBe(0);
    expect(clockOffsetMs({ ...cached, sentAt: SERVER + 40_000 + OFFSET_NOISE_MS, receivedAt: SERVER + 40_000 + OFFSET_NOISE_MS })).toBe(0);
    // Outside it, the correction is to the nearer end.
    expect(clockOffsetMs({ ...cached, sentAt: SERVER + 100_000, receivedAt: SERVER + 100_000 })).toBe(-60_000);
    expect(clockOffsetMs({ ...cached, sentAt: SERVER - 100_000, receivedAt: SERVER - 100_000 })).toBe(100_000);
  });

  it('ignores an age that is not a positive number', () => {
    for (const ageHeader of ['-5', 'soon', '', '0']) {
      expect(clockOffsetMs({ dateHeader: header, ageHeader, sentAt: SERVER + 100_000, receivedAt: SERVER + 100_000 })).toBe(-100_000);
    }
  });

  it('gives null when the answer carries no usable time', () => {
    expect(clockOffsetMs({ dateHeader: null, ageHeader: null, sentAt: SERVER, receivedAt: SERVER })).toBeNull();
    expect(clockOffsetMs({ dateHeader: 'yesterday-ish', ageHeader: null, sentAt: SERVER, receivedAt: SERVER })).toBeNull();
  });
});
