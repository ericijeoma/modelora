/**
 * Speech bubbles (MODELORA.md 10.6): each line of a scene is shown for at least 4 seconds, the
 * lines of a scene one after another, and no two bubbles ever overlap on screen. A scene with no
 * room for its bubble waits in the queue until there is room.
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
/** How far above the speaker's feet the tail of the bubble ends. */
const BUBBLE_LIFT = 44;

export type Rect = { x: number; y: number; width: number; height: number };
export type Size = { width: number; height: number };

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

export type Bubble = { sceneId: string; speakerId: string; text: string; rect: Rect; anchor: Point };

type Playing = { scene: PublishedScene; line: number; lineSince: number; rect: Rect | null };

export type BubbleFrame = {
  realMs: number;
  screen: Size;
  /** Where a speaker's feet are on screen. Null when they are out of sight. */
  anchorOf: (citizenId: string) => Point | null;
  /** The size a bubble needs for a text. */
  measure: (text: string) => Size;
};

export class BubbleQueue {
  #waiting: PublishedScene[] = [];
  #playing: Playing[] = [];
  readonly #seen = new Set<string>();

  /** Offers a scene whose moment has come. A scene is played once however often it is offered. */
  offer(scene: PublishedScene): void {
    if (this.#seen.has(scene.id)) return;
    this.#seen.add(scene.id);
    this.#waiting.push(scene);
    while (this.#waiting.length > MAX_WAITING) this.#waiting.shift();
  }

  /** Drops everything, and forgets what was played: used when the time is moved. */
  clear(): void {
    this.#waiting = [];
    this.#playing = [];
    this.#seen.clear();
  }

  get waiting(): number {
    return this.#waiting.length;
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
      const rect = placeBubble(anchor, frame.measure(line.text), bubbles.map((bubble) => bubble.rect), frame.screen);
      if (rect === null) return false;
      playing.rect = rect;
      bubbles.push({ sceneId: playing.scene.id, speakerId: line.speakerId, text: line.text, rect, anchor });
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
    return bubbles;
  }
}
