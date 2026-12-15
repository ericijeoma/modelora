/**
 * Speech bubbles (MODELORA.md 10.6): each line of a scene is shown for at least 4 seconds, the
 * lines of a scene one after another, and no two bubbles ever overlap on screen. A scene with no
 * room for its bubble waits in the queue until there is room.
 *
 * Small talk (D-067) is a second, lesser lane: one bubble a person at a time, at most
 * MAX_CHATTER on screen, placed only in room the scenes leave, and never over someone speaking
 * in a scene. It waits for room as scenes do, but never takes a scene's place in the queue.
 */
import type { PublishedScene } from '@modelora/contracts/published';

import type { Point } from '../iso/projection.ts';

export const MIN_LINE_MS = 4000;
/** A long line stays longer: this much for each character, when that comes to more than the minimum. */
export const MS_PER_CHARACTER = 55;
/** Scenes waiting for room. When more are offered, the oldest are dropped: at replay speed the town talks faster than anyone reads. */
export const MAX_WAITING = 6;
/** Bubbles are kept this far apart, and this far from the edge of the screen. */
export const BUBBLE_GAP = 6;
/** Small-talk bubbles on screen at once, after every scene's. */
export const MAX_CHATTER = 3;
/** Small talk waiting for room; when more is said, the oldest is dropped. */
export const MAX_CHATTER_WAITING = 6;
/** How far above the speaker's feet the tail of the bubble ends. */
const BUBBLE_LIFT = 44;

export type Rect = { x: number; y: number; width: number; height: number };
export type Size = { width: number; height: number };

const BUBBLE_WIDTH = 220;
/** The mean width of a character of a line, at the bubble's 12 px. */
const CHARACTER_WIDTH = 6.4;
/** The same for the speaker's name, which is bold and so a little wider. */
const NAME_CHARACTER_WIDTH = 7;

/**
 * The size a bubble needs for a line and the name of who says it. It is as wide as the longer of
 * the two, so that the name of whoever speaks is always read whole, even over a short line.
 */
export function bubbleSize(text: string, speaker: string): Size {
  const width = Math.min(BUBBLE_WIDTH, 24 + Math.max(text.length * CHARACTER_WIDTH, speaker.length * NAME_CHARACTER_WIDTH));
  const lines = Math.max(1, Math.ceil((text.length * CHARACTER_WIDTH) / (width - 18)));
  return { width, height: 14 + 16 + lines * 16 };
}

export function rectsOverlap(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

export function lineDurationMs(text: string): number {
  return Math.max(MIN_LINE_MS, text.length * MS_PER_CHARACTER);
}

/**
 * A place for a bubble of this size above a speaker: centred over them when that is free, and
 * otherwise the nearest free place found by moving up, then to either side. Null when the screen
 * has no room for it.
 */
export function placeBubble(anchor: Point, size: Size, taken: readonly Rect[], screen: Size): Rect | null {
  if (size.width + 2 * BUBBLE_GAP > screen.width || size.height + 2 * BUBBLE_GAP > screen.height) return null;
  const clampX = (x: number): number => Math.min(screen.width - BUBBLE_GAP - size.width, Math.max(BUBBLE_GAP, x));
  const clampY = (y: number): number => Math.min(screen.height - BUBBLE_GAP - size.height, Math.max(BUBBLE_GAP, y));
  const padded = taken.map((rect) => ({ x: rect.x - BUBBLE_GAP, y: rect.y - BUBBLE_GAP, width: rect.width + 2 * BUBBLE_GAP, height: rect.height + 2 * BUBBLE_GAP }));
  const homeX = anchor.x - size.width / 2;
  const homeY = anchor.y - BUBBLE_LIFT - size.height;
  const stepY = size.height + BUBBLE_GAP;
  const stepX = size.width / 2 + BUBBLE_GAP;

  for (let ring = 0; ring <= 6; ring += 1) {
    for (const [across, up] of ring === 0 ? [[0, 0]] : [[0, ring], [-ring, 0], [ring, 0], [-ring, ring], [ring, ring], [0, -ring]]) {
      const rect = { x: clampX(homeX + (across ?? 0) * stepX), y: clampY(homeY - (up ?? 0) * stepY), width: size.width, height: size.height };
      if (!padded.some((other) => rectsOverlap(rect, other))) return rect;
    }
  }
  return null;
}

export type Bubble = { kind: 'scene' | 'chatter'; sceneId: string; speakerId: string; text: string; rect: Rect; anchor: Point };

/** A line of small talk: `id` names it, so it is said once however often it is offered. */
export type Chatter = { id: string; speakerId: string; text: string };

type Playing = { scene: PublishedScene; line: number; lineSince: number; rect: Rect | null };
type Saying = { chatter: Chatter; since: number };

export type BubbleFrame = {
  realMs: number;
  screen: Size;
  /** Where a speaker's feet are on screen. Null when they are out of sight. */
  anchorOf: (citizenId: string) => Point | null;
  /** The size a bubble needs for a line and the name of who says it. */
  measure: (text: string, speakerId: string) => Size;
};

export class BubbleQueue {
  #waiting: PublishedScene[] = [];
  #playing: Playing[] = [];
  #unsaid: Chatter[] = [];
  #saying: Saying[] = [];
  readonly #seen = new Set<string>();

  /** Offers a scene whose moment has come. A scene is played once however often it is offered. */
  offer(scene: PublishedScene): void {
    if (this.#seen.has(scene.id)) return;
    this.#seen.add(scene.id);
    this.#waiting.push(scene);
    while (this.#waiting.length > MAX_WAITING) this.#waiting.shift();
  }

  /** Offers a line of small talk whose moment has come. It is said once however often it is offered. */
  say(chatter: Chatter): void {
    if (this.#seen.has(chatter.id)) return;
    this.#seen.add(chatter.id);
    this.#unsaid.push(chatter);
    while (this.#unsaid.length > MAX_CHATTER_WAITING) this.#unsaid.shift();
  }

  /** Drops everything, and forgets what was played: used when the time is moved. */
  clear(): void {
    this.#waiting = [];
    this.#playing = [];
    this.#unsaid = [];
    this.#saying = [];
    this.#seen.clear();
  }

  get waiting(): number {
    return this.#waiting.length;
  }

  /** The told scenes being said, in the order they began, then those waiting, oldest first: where the director should look (D-077). */
  pending(): { scene: PublishedScene; speaking: boolean }[] {
    return [...this.#playing.map((playing) => ({ scene: playing.scene, speaking: true })), ...this.#waiting.map((scene) => ({ scene, speaking: false }))];
  }

  /** The bubbles to show this frame. No two of them overlap. */
  update(frame: BubbleFrame): Bubble[] {
    // Lines that have had their time give way to the next line of their scene.
    for (const playing of this.#playing) {
      const text = playing.scene.lines[playing.line]?.text ?? '';
      if (frame.realMs - playing.lineSince >= lineDurationMs(text)) {
        playing.line += 1;
        playing.lineSince = frame.realMs;
        playing.rect = null;
      }
    }
    this.#playing = this.#playing.filter((playing) => playing.line < playing.scene.lines.length);

    const bubbles: Bubble[] = [];
    const place = (playing: Playing): boolean => {
      const line = playing.scene.lines[playing.line];
      const anchor = line === undefined ? null : frame.anchorOf(line.speakerId);
      if (line === undefined || anchor === null) return false;
      const rect = placeBubble(anchor, frame.measure(line.text, line.speakerId), bubbles.map((bubble) => bubble.rect), frame.screen);
      if (rect === null) return false;
      playing.rect = rect;
      bubbles.push({ kind: 'scene', sceneId: playing.scene.id, speakerId: line.speakerId, text: line.text, rect, anchor });
      return true;
    };

    // Scenes already speaking keep their turn, in the order they began.
    for (const playing of this.#playing) place(playing);

    // Then scenes that were waiting, oldest first, while there is room.
    const still: PublishedScene[] = [];
    for (const scene of this.#waiting) {
      const playing: Playing = { scene, line: 0, lineSince: frame.realMs, rect: null };
      if (place(playing)) this.#playing.push(playing);
      else still.push(scene);
    }
    this.#waiting = still;
    return [...bubbles, ...this.#chatter(frame, bubbles)];
  }

  /** The small talk to show this frame, in the room the scenes' bubbles leave. */
  #chatter(frame: BubbleFrame, scenes: readonly Bubble[]): Bubble[] {
    this.#saying = this.#saying.filter((saying) => frame.realMs - saying.since < lineDurationMs(saying.chatter.text));
    // One bubble a person: nobody says small talk over their own scene line, or two things at once.
    const speaking = new Set(scenes.map((bubble) => bubble.speakerId));
    const shown: Bubble[] = [];
    const place = (chatter: Chatter): boolean => {
      const anchor = speaking.has(chatter.speakerId) ? null : frame.anchorOf(chatter.speakerId);
      if (anchor === null) return false;
      const rect = placeBubble(anchor, frame.measure(chatter.text, chatter.speakerId), [...scenes, ...shown].map((bubble) => bubble.rect), frame.screen);
      if (rect === null) return false;
      shown.push({ kind: 'chatter', sceneId: chatter.id, speakerId: chatter.speakerId, text: chatter.text, rect, anchor });
      speaking.add(chatter.speakerId);
      return true;
    };
    // What is being said keeps going while it can be shown; then new lines, oldest first, while there is room.
    this.#saying = this.#saying.filter((saying) => place(saying.chatter));
    const still: Chatter[] = [];
    for (const chatter of this.#unsaid) {
      if (this.#saying.length < MAX_CHATTER && place(chatter)) this.#saying.push({ chatter, since: frame.realMs });
      else still.push(chatter);
    }
    this.#unsaid = still;
    return shown;
  }
}
