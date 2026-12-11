/**
 * Sound cues (MODELORA.md 10.3): which effects the minutes just played call for. Pure, so the
 * triggers are tested without a loudspeaker.
 */
import type { Job, TownMood } from '@modelora/contracts/published';

import type { Track } from '../playback/timeline.ts';
import { jingleKey, workKey } from './manifest.ts';

/** No more than this many effects start in one frame, however much happens at once. */
export const MAX_CUES = 3;
/** A longer step than this is a jump in time, not playback: nothing that was skipped is sounded. */
const MAX_STEP_MINUTES = 2;

export type CueInput = {
  tracks: ReadonlyMap<string, Track>;
  /** The minutes of the hour played since the last frame: after `fromMinute`, up to `toMinute`. */
  fromMinute: number;
  toMinute: number;
  /** Whether a citizen is on the screen. */
  inView: (citizenId: string) => boolean;
  jobOf: (citizenId: string) => Job | null;
};

/** The effects for what began between two frames. */
export function cuesBetween(input: CueInput): string[] {
  const { fromMinute, toMinute } = input;
  if (toMinute <= fromMinute || toMinute - fromMinute > MAX_STEP_MINUTES) return [];
  const cues: string[] = [];
  for (const track of input.tracks.values()) {
    for (const activity of track.activities) {
      const { verb } = activity.action;
      // A newcomer is heard as they come through the gate; everything else as it begins at its spot.
      if (verb === 'arrive') {
        if (activity.startMinute > fromMinute && activity.startMinute <= toMinute) cues.push('sfx.arrive');
        continue;
      }
      if (activity.arriveMinute <= fromMinute || activity.arriveMinute > toMinute) continue;
      if (verb === 'mourn') cues.push('sfx.bell.funeral');
      if (!input.inView(track.citizenId)) continue;
      if (verb === 'celebrate') cues.push('sfx.cheer');
      if (verb === 'argue') cues.push('sfx.argue');
      const job = input.jobOf(track.citizenId);
      if (verb === 'work' && job !== null) cues.push(workKey(job));
    }
  }
  // The same sound twice in a frame is one sound.
  return [...new Set(cues)].slice(0, MAX_CUES);
}

/** The jingle for a town mood that has just changed. Null when it has not changed, or is not yet known. */
export function moodCue(before: TownMood | null, now: TownMood): string | null {
  return before === null || before === now ? null : jingleKey(now);
}
