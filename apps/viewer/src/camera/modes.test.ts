// S7.20: the three camera modes and the resume button.
import { describe, expect, it } from 'vitest';

import { approach, nextMode, showsResume, type CameraMode } from './modes.ts';

const DIRECTOR: CameraMode = { kind: 'director' };
const FREE: CameraMode = { kind: 'free' };
const FOLLOW: CameraMode = { kind: 'follow', citizenId: 'a.b.1' };

describe('camera modes (S7.20, 10.7)', () => {
  it('follows a citizen who is chosen, from any mode', () => {
    for (const mode of [DIRECTOR, FREE, FOLLOW]) expect(nextMode(mode, { type: 'follow', citizenId: 'c.d.2' })).toEqual({ kind: 'follow', citizenId: 'c.d.2' });
  });

  it('goes free on any drag, wheel, pinch or key', () => {
    for (const mode of [DIRECTOR, FREE, FOLLOW]) expect(nextMode(mode, { type: 'manual' })).toEqual(FREE);
  });

  it('gives the camera back to the director when asked', () => {
    for (const mode of [DIRECTOR, FREE, FOLLOW]) expect(nextMode(mode, { type: 'resume-director' })).toEqual(DIRECTOR);
  });

  it('stops following only when it was following', () => {
    expect(nextMode(FOLLOW, { type: 'unfollow' })).toEqual(DIRECTOR);
    expect(nextMode(FREE, { type: 'unfollow' })).toEqual(FREE);
    expect(nextMode(DIRECTOR, { type: 'unfollow' })).toEqual(DIRECTOR);
  });

  it('returns to the director when the followed citizen is lost, and only then', () => {
    expect(nextMode(FOLLOW, { type: 'lost', citizenId: 'a.b.1' })).toEqual(DIRECTOR);
    expect(nextMode(FOLLOW, { type: 'lost', citizenId: 'someone.else.1' })).toEqual(FOLLOW);
    expect(nextMode(FREE, { type: 'lost', citizenId: 'a.b.1' })).toEqual(FREE);
  });

  it('shows the resume button whenever the director is not in charge', () => {
    expect([DIRECTOR, FREE, FOLLOW].map(showsResume)).toEqual([false, true, true]);
  });

  it('approaches a target by the same share in the same time, whatever the frame rate', () => {
    const from = { x: 0, y: 0 };
    const to = { x: 100, y: 50 };
    // One half-life covers half the way.
    expect(approach(from, to, 150)).toEqual({ x: 50, y: 25 });
    // Two frames of 75 ms get as far as one of 150 ms.
    const twice = approach(approach(from, to, 75), to, 75);
    expect(twice.x).toBeCloseTo(50, 9);
    expect(twice.y).toBeCloseTo(25, 9);
    expect(approach(from, to, 0)).toEqual(from);
    expect(approach(from, to, -20)).toEqual(from);
    expect(approach(from, to, 150, 75).x).toBeCloseTo(75, 9);
  });
});
