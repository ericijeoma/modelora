/**
 * The badge beside the clock (MODELORA.md 10.5): `LIVE`, `REPLAY`, `QUIET`, `ASLEEP`, or paused.
 */
import type { DateId, HourId, VillageStatus } from '@modelora/contracts/published';

import { HOUR_MS, hourStartMs, townHourMinute } from './town-time.ts';

/** Out of script for this long, the village is called asleep (10.5). */
export const ASLEEP_AFTER_MS = 3 * HOUR_MS;

export const PAUSED_BANNER = 'Modelora is paused. The village rests until its keeper returns.';

type BadgeKind = 'live' | 'replay' | 'quiet' | 'asleep' | 'paused';
export type Badge = {
  kind: BadgeKind;
  text: string;
  /** Said across the top of the page while the manifest status is `paused`. */
  banner: string | null;
};

export type BadgeInput = {
  mode: 'live' | 'replay';
  /** Town time now, in live mode. */
  nowMs: number;
  /** The last published hour. Null when nothing is published. */
  latestHour: HourId | null;
  status: VillageStatus;
  /** The day being replayed, in replay mode. */
  replayDate: DateId | null;
};

/** The instant the published script runs out: the end of the last published hour. */
export function scriptEndMs(latestHour: HourId | null): number | null {
  return latestHour === null ? null : hourStartMs(latestHour) + HOUR_MS;
}

export function badgeOf(input: BadgeInput): Badge {
  const banner = input.status === 'paused' ? PAUSED_BANNER : null;
  if (input.mode === 'replay') return { kind: 'replay', text: input.replayDate === null ? 'REPLAY' : `REPLAY ${input.replayDate}`, banner };
  if (input.status === 'paused') return { kind: 'paused', text: 'PAUSED', banner };

  const end = scriptEndMs(input.latestHour);
  if (end === null) return { kind: 'asleep', text: 'ASLEEP', banner };
  if (input.nowMs < end) return { kind: 'live', text: 'LIVE', banner };
  if (input.nowMs - end < ASLEEP_AFTER_MS) return { kind: 'quiet', text: 'QUIET', banner };
  return { kind: 'asleep', text: `ASLEEP since ${townHourMinute(end)}`, banner };
}
