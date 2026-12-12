/**
 * Sound cues (MODELORA.md 10.3): which effects the minutes just played call for. Pure, so the
 * triggers are tested without a loudspeaker.
 */
import type { Job, TownMood, Verb } from '@modelora/contracts/published';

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

/** The effects of verbs heard only while the citizen is on the screen (work has its own, by job). */
const IN_VIEW_CUES: Partial<Record<Verb, string>> = { celebrate: 'sfx.cheer', argue: 'sfx.argue' };

type Activity = Track['activities'][number];

/** Whether a minute is among those played since the last frame: after `fromMinute`, up to `toMinute`. */
function justPlayed(minute: number, input: CueInput): boolean {
  return minute > input.fromMinute && minute <= input.toMinute;
}

/** The effects for one activity of a citizen, if it began between the two frames. */
function activityCues(citizenId: string, activity: Activity, input: CueInput): string[] {
  const { verb } = activity.action;
  // A newcomer is heard as they come through the gate; everything else as it begins at its spot.
  if (verb === 'arrive') return justPlayed(activity.startMinute, input) ? ['sfx.arrive'] : [];
  if (!justPlayed(activity.arriveMinute, input)) return [];
  // The funeral bell is heard all over the town; the rest only from someone on the screen.
  const cues = verb === 'mourn' ? ['sfx.bell.funeral'] : [];
  if (!input.inView(citizenId)) return cues;
  const job = input.jobOf(citizenId);
  const seen = verb === 'work' && job !== null ? workKey(job) : IN_VIEW_CUES[verb];
  if (seen !== undefined) cues.push(seen);
  return cues;
}

/** The effects for what began between two frames. */
export function cuesBetween(input: CueInput): string[] {
  const { fromMinute, toMinute } = input;
  if (toMinute <= fromMinute || toMinute - fromMinute > MAX_STEP_MINUTES) return [];
  const cues: string[] = [];
  for (const track of input.tracks.values()) {
    for (const activity of track.activities) cues.push(...activityCues(track.citizenId, activity, input));
  }
  // The same sound twice in a frame is one sound.
  return [...new Set(cues)].slice(0, MAX_CUES);
}

/** The jingle for a town mood that has just changed. Null when it has not changed, or is not yet known. */
export function moodCue(before: TownMood | null, now: TownMood): string | null {
  return before === null || before === now ? null : jingleKey(now);
}
