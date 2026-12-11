/**
 * The three camera modes (MODELORA.md 10.7): director, follow, and free.
 */
import type { Point } from '../iso/projection.ts';

export type CameraMode = { kind: 'director' } | { kind: 'follow'; citizenId: string } | { kind: 'free' };

export type CameraIntent =
  | { type: 'follow'; citizenId: string }
  | { type: 'unfollow' }
  /** A drag, the wheel, a pinch, an arrow key, plus or minus. */
  | { type: 'manual' }
  | { type: 'resume-director' }
  /** The followed citizen is no longer to be seen: they left, or died. */
  | { type: 'lost'; citizenId: string };

export function nextMode(mode: CameraMode, intent: CameraIntent): CameraMode {
  switch (intent.type) {
    case 'follow':
      return { kind: 'follow', citizenId: intent.citizenId };
    case 'unfollow':
      return mode.kind === 'follow' ? { kind: 'director' } : mode;
    case 'manual':
      return { kind: 'free' };
    case 'resume-director':
      return { kind: 'director' };
    case 'lost':
      return mode.kind === 'follow' && mode.citizenId === intent.citizenId ? { kind: 'director' } : mode;
  }
}

/** The "Resume director" button is shown whenever the director is not in charge (10.7). */
export function showsResume(mode: CameraMode): boolean {
  return mode.kind !== 'director';
}

/** A point moved toward another by a share that does not depend on the frame rate. */
export function approach(from: Point, to: Point, elapsedMs: number, halfLifeMs = 150): Point {
  const share = 1 - 0.5 ** (Math.max(0, elapsedMs) / halfLifeMs);
  return { x: from.x + (to.x - from.x) * share, y: from.y + (to.y - from.y) * share };
}
