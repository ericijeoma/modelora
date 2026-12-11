// S7.17: the badge beside the clock, as a table.
import { describe, expect, it } from 'vitest';

import { ASLEEP_AFTER_MS, PAUSED_BANNER, badgeOf, scriptEndMs, type BadgeInput } from './badge.ts';

const END = Date.parse('2026-12-22T15:00:00Z');
const live = (over: Partial<BadgeInput>): BadgeInput => ({ mode: 'live', nowMs: END - 1, latestHour: '2026-12-22T14', status: 'live', replayDate: null, ...over });

describe('the badge (S7.17, 10.5)', () => {
  it.each<[string, BadgeInput, string, string, string | null]>([
    ['inside the last published hour', live({}), 'live', 'LIVE', null],
    ['at the first instant of that hour', live({ nowMs: END - 3_600_000 }), 'live', 'LIVE', null],
    ['the instant the script runs out', live({ nowMs: END }), 'quiet', 'QUIET', null],
    ['two hours out of script', live({ nowMs: END + 2 * 3_600_000 }), 'quiet', 'QUIET', null],
    ['one millisecond short of three hours', live({ nowMs: END + ASLEEP_AFTER_MS - 1 }), 'quiet', 'QUIET', null],
    ['three hours out of script', live({ nowMs: END + ASLEEP_AFTER_MS }), 'asleep', 'ASLEEP since 15:00', null],
    ['a day out of script', live({ nowMs: END + 24 * 3_600_000 }), 'asleep', 'ASLEEP since 15:00', null],
    ['the village reports asleep but the script still covers now', live({ status: 'asleep' }), 'live', 'LIVE', null],
    ['nothing was ever published', live({ latestHour: null }), 'asleep', 'ASLEEP', null],
    ['paused', live({ status: 'paused' }), 'paused', 'PAUSED', PAUSED_BANNER],
    ['paused and long out of script', live({ status: 'paused', nowMs: END + 99 * 3_600_000 }), 'paused', 'PAUSED', PAUSED_BANNER],
    ['replaying a day', live({ mode: 'replay', replayDate: '2026-12-20' }), 'replay', 'REPLAY 2026-12-20', null],
    ['replaying while paused', live({ mode: 'replay', replayDate: '2026-12-20', status: 'paused' }), 'replay', 'REPLAY 2026-12-20', PAUSED_BANNER],
    ['replaying with no date yet', live({ mode: 'replay' }), 'replay', 'REPLAY', null],
    ['replaying when out of script', live({ mode: 'replay', replayDate: '2026-12-21', nowMs: END + 99 * 3_600_000 }), 'replay', 'REPLAY 2026-12-21', null],
  ])('%s', (_name, input, kind, text, banner) => {
    expect(badgeOf(input)).toEqual({ kind, text, banner });
  });

  it('puts the end of the script at the end of the last published hour', () => {
    expect(scriptEndMs('2026-12-22T14')).toBe(END);
    expect(scriptEndMs('2026-12-31T23')).toBe(Date.parse('2027-01-01T00:00:00Z'));
    expect(scriptEndMs(null)).toBeNull();
  });
});
