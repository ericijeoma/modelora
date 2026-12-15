// S7.13: speech bubbles queue and never overlap.
import type { PublishedScene } from '@modelora/contracts/published';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { BUBBLE_GAP, BubbleQueue, MAX_CHATTER, bubbleSize, MAX_CHATTER_WAITING, MAX_WAITING, MIN_LINE_MS, MS_PER_CHARACTER, lineDurationMs, placeBubble, rectsOverlap, type Bubble, type BubbleFrame, type Chatter, type Rect } from './bubbles.ts';

const SCREEN = { width: 800, height: 600 };
const SIZE = { width: 160, height: 40 };

function scene(id: string, lines: [string, string][], over: Partial<PublishedScene> = {}): PublishedScene {
  return { id: id.padEnd(16, '0'), hourId: '2026-12-22T14', atMinute: 5, placeId: 'square', participantIds: lines.map(([speaker]) => speaker), lines: lines.map(([speakerId, text]) => ({ speakerId, text })), score: 10, ...over };
}

function frame(realMs: number, anchors: Record<string, { x: number; y: number } | null>, over: Partial<BubbleFrame> = {}): BubbleFrame {
  return { realMs, screen: SCREEN, anchorOf: (id) => anchors[id] ?? null, measure: () => SIZE, ...over };
}

/** A scene offered at a second of the run: `lines` lines, all spoken by one speaker. */
type Offer = { speaker: string; lines: number; offeredAt: number };

function offeredScene(offer: Offer, index: number): PublishedScene {
  const lines = Array.from({ length: offer.lines }, (_unused, line): [string, string] => [offer.speaker, `Line ${String(line)} of scene ${String(index)}.`]);
  return scene(`s${String(index)}`, lines);
}

function noOverlap(bubbles: readonly Bubble[]): boolean {
  return bubbles.every((a, i) => bubbles.every((b, j) => i >= j || !rectsOverlap(a.rect, b.rect)));
}

describe('bubble rectangles (S7.13, 10.6)', () => {
  it('knows when two rectangles overlap', () => {
    const a: Rect = { x: 0, y: 0, width: 10, height: 10 };
    expect(rectsOverlap(a, { x: 5, y: 5, width: 10, height: 10 })).toBe(true);
    expect(rectsOverlap(a, { x: 9.9, y: 0, width: 5, height: 5 })).toBe(true);
    // Touching edges do not overlap.
    expect(rectsOverlap(a, { x: 10, y: 0, width: 5, height: 5 })).toBe(false);
    expect(rectsOverlap(a, { x: 0, y: 10, width: 5, height: 5 })).toBe(false);
    expect(rectsOverlap(a, { x: -5, y: 0, width: 5, height: 5 })).toBe(false);
    expect(rectsOverlap(a, { x: 0, y: -5, width: 5, height: 5 })).toBe(false);
    expect(rectsOverlap(a, { x: 2, y: 2, width: 1, height: 1 })).toBe(true);
  });

  it('puts a bubble above its speaker, centred, when that place is free', () => {
    expect(placeBubble({ x: 400, y: 300 }, SIZE, [], SCREEN)).toEqual({ x: 320, y: 216, width: 160, height: 40 });
  });

  it('keeps a bubble on the screen', () => {
    expect(placeBubble({ x: 5, y: 10 }, SIZE, [], SCREEN)).toEqual({ x: BUBBLE_GAP, y: BUBBLE_GAP, width: 160, height: 40 });
    expect(placeBubble({ x: 799, y: 9999 }, SIZE, [], SCREEN)).toEqual({ x: 800 - 160 - BUBBLE_GAP, y: 600 - 40 - BUBBLE_GAP, width: 160, height: 40 });
  });

  it('moves a bubble off one that is in its place, and keeps a gap between them', () => {
    const first = placeBubble({ x: 400, y: 300 }, SIZE, [], SCREEN);
    expect(first).not.toBeNull();
    if (first === null) return;
    const second = placeBubble({ x: 410, y: 300 }, SIZE, [first], SCREEN);
    expect(second).not.toBeNull();
    if (second === null) return;
    expect(rectsOverlap(first, second)).toBe(false);
    // Moved up by its own height and the gap.
    expect(second).toEqual({ x: 330, y: 216 - 40 - BUBBLE_GAP, width: 160, height: 40 });
  });

  it('gives up when the screen has no room', () => {
    expect(placeBubble({ x: 50, y: 50 }, { width: 200, height: 40 }, [], { width: 200, height: 300 })).toBeNull();
    expect(placeBubble({ x: 50, y: 50 }, { width: 100, height: 100 }, [], { width: 300, height: 100 })).toBeNull();
    // A screen already full of bubbles.
    const wall: Rect[] = [{ x: 0, y: 0, width: 800, height: 600 }];
    expect(placeBubble({ x: 400, y: 300 }, SIZE, wall, SCREEN)).toBeNull();
  });

  it('never places a bubble over another, wherever the speakers stand', () => {
    fc.assert(
      fc.property(fc.array(fc.record({ x: fc.integer({ min: -50, max: 850 }), y: fc.integer({ min: -50, max: 650 }), width: fc.integer({ min: 60, max: 240 }), height: fc.integer({ min: 24, max: 80 }) }), { maxLength: 14 }), (wanted) => {
        const placed: Rect[] = [];
        for (const want of wanted) {
          const rect = placeBubble({ x: want.x, y: want.y }, { width: want.width, height: want.height }, placed, SCREEN);
          if (rect === null) continue;
          for (const other of placed) expect(rectsOverlap(rect, other)).toBe(false);
          expect(rect.x).toBeGreaterThanOrEqual(BUBBLE_GAP);
          expect(rect.y).toBeGreaterThanOrEqual(BUBBLE_GAP);
          expect(rect.x + rect.width).toBeLessThanOrEqual(SCREEN.width - BUBBLE_GAP);
          expect(rect.y + rect.height).toBeLessThanOrEqual(SCREEN.height - BUBBLE_GAP);
          placed.push(rect);
        }
      }),
    );
  });
});

describe('the bubble queue (S7.13, 10.6)', () => {
  it('shows each line for at least 4 seconds, a long line for longer', () => {
    expect(MIN_LINE_MS).toBe(4000);
    expect(lineDurationMs('Hello.')).toBe(4000);
    expect(lineDurationMs('x'.repeat(100))).toBe(100 * MS_PER_CHARACTER);
    expect(lineDurationMs('')).toBe(4000);
  });

  it('plays the lines of a scene one after another, each for its time', () => {
    const queue = new BubbleQueue();
    queue.offer(scene('s1', [['a', 'Good morning.'], ['b', 'Is it?'], ['a', 'It is.']]));
    const anchors = { a: { x: 200, y: 300 }, b: { x: 500, y: 300 } };
    expect(queue.update(frame(0, anchors)).map((bubble) => [bubble.speakerId, bubble.text])).toEqual([['a', 'Good morning.']]);
    expect(queue.update(frame(3999, anchors)).map((bubble) => bubble.text)).toEqual(['Good morning.']);
    expect(queue.update(frame(4000, anchors)).map((bubble) => [bubble.speakerId, bubble.text])).toEqual([['b', 'Is it?']]);
    expect(queue.update(frame(7999, anchors)).map((bubble) => bubble.text)).toEqual(['Is it?']);
    expect(queue.update(frame(8000, anchors)).map((bubble) => bubble.text)).toEqual(['It is.']);
    expect(queue.update(frame(12_000, anchors))).toEqual([]);
    expect(queue.waiting).toBe(0);
  });

  it('shows two scenes at once when there is room, and never lets their bubbles overlap', () => {
    const queue = new BubbleQueue();
    queue.offer(scene('s1', [['a', 'One.']]));
    queue.offer(scene('s2', [['b', 'Two.']]));
    // The speakers stand side by side: both bubbles want the same place.
    const bubbles = queue.update(frame(0, { a: { x: 400, y: 300 }, b: { x: 404, y: 300 } }));
    expect(bubbles.map((bubble) => bubble.text)).toEqual(['One.', 'Two.']);
    expect(noOverlap(bubbles)).toBe(true);
  });

  it('makes a scene wait when the screen has no room, and plays it when room comes', () => {
    const queue = new BubbleQueue();
    const big = { measure: () => ({ width: 780, height: 580 }) };
    queue.offer(scene('s1', [['a', 'First.']]));
    queue.offer(scene('s2', [['b', 'Second.']]));
    const anchors = { a: { x: 400, y: 300 }, b: { x: 400, y: 300 } };
    expect(queue.update(frame(0, anchors, big)).map((bubble) => bubble.text)).toEqual(['First.']);
    expect(queue.waiting).toBe(1);
    expect(queue.update(frame(3999, anchors, big)).map((bubble) => bubble.text)).toEqual(['First.']);
    // The first has had its four seconds: the second gets its full time from now.
    expect(queue.update(frame(4000, anchors, big)).map((bubble) => bubble.text)).toEqual(['Second.']);
    expect(queue.update(frame(7999, anchors, big)).map((bubble) => bubble.text)).toEqual(['Second.']);
    expect(queue.update(frame(8000, anchors, big))).toEqual([]);
  });

  it('waits for a speaker who is out of sight', () => {
    const queue = new BubbleQueue();
    queue.offer(scene('s1', [['a', 'Anyone there?']]));
    expect(queue.update(frame(0, { a: null }))).toEqual([]);
    expect(queue.waiting).toBe(1);
    expect(queue.update(frame(500, { a: { x: 100, y: 100 } })).map((bubble) => bubble.text)).toEqual(['Anyone there?']);
    // Its four seconds count from when it was first shown.
    expect(queue.update(frame(4499, { a: { x: 100, y: 100 } }))).toHaveLength(1);
    expect(queue.update(frame(4500, { a: { x: 100, y: 100 } }))).toEqual([]);
  });

  it('follows its speaker, and hides while they are out of sight without losing its turn', () => {
    const queue = new BubbleQueue();
    queue.offer(scene('s1', [['a', 'Walking.']]));
    const first = queue.update(frame(0, { a: { x: 100, y: 300 } }))[0];
    const moved = queue.update(frame(1000, { a: { x: 300, y: 300 } }))[0];
    expect(moved?.rect.x).toBe((first?.rect.x ?? 0) + 200);
    expect(moved?.anchor).toEqual({ x: 300, y: 300 });
    expect(queue.update(frame(2000, { a: null }))).toEqual([]);
    expect(queue.update(frame(3000, { a: { x: 300, y: 300 } }))).toHaveLength(1);
    expect(queue.update(frame(4000, { a: { x: 300, y: 300 } }))).toEqual([]);
  });

  it('plays a scene once however often it is offered', () => {
    const queue = new BubbleQueue();
    const once = scene('s1', [['a', 'Once.']]);
    queue.offer(once);
    queue.offer(once);
    expect(queue.waiting).toBe(1);
    queue.update(frame(0, { a: { x: 100, y: 100 } }));
    queue.update(frame(4000, { a: { x: 100, y: 100 } }));
    queue.offer(once);
    expect(queue.update(frame(4100, { a: { x: 100, y: 100 } }))).toEqual([]);
    // After the time is moved, everything may be played again.
    queue.clear();
    queue.offer(once);
    expect(queue.update(frame(5000, { a: { x: 100, y: 100 } }))).toHaveLength(1);
  });

  it('drops the oldest scenes when more wait than anyone could read', () => {
    const queue = new BubbleQueue();
    for (let index = 0; index < MAX_WAITING + 3; index += 1) queue.offer(scene(`s${String(index)}`, [['a', `Line ${String(index)}.`]]));
    expect(queue.waiting).toBe(MAX_WAITING);
    // The speaker is out of sight, so all of them wait; the first three were dropped.
    queue.update(frame(0, { a: null }));
    expect(queue.update(frame(1, { a: { x: 400, y: 300 } }))[0]?.text).toBe('Line 3.');
  });

  it('never shows overlapping bubbles, whatever is offered and wherever the speakers stand', () => {
    const speakers = ['a', 'b', 'c', 'd', 'e'];
    fc.assert(
      fc.property(
        fc.array(fc.record({ speaker: fc.constantFrom(...speakers), lines: fc.integer({ min: 1, max: 4 }), offeredAt: fc.integer({ min: 0, max: 20 }) }), { maxLength: 10 }),
        fc.array(fc.record({ x: fc.integer({ min: 0, max: 800 }), y: fc.integer({ min: 0, max: 600 }) }), { minLength: 5, maxLength: 5 }),
        (offers, places) => {
          const queue = new BubbleQueue();
          const anchors = Object.fromEntries(speakers.map((speaker, index) => [speaker, places[index] ?? null]));
          for (let second = 0; second <= 40; second += 1) {
            offers.forEach((offer, index) => {
              if (offer.offeredAt === second) queue.offer(offeredScene(offer, index));
            });
            const bubbles = queue.update(frame(second * 1000, anchors, { measure: (text) => ({ width: 40 + text.length * 6, height: 36 }) }));
            expect(noOverlap(bubbles)).toBe(true);
          }
        },
      ),
    );
  });
});

/** A line of small talk by `speakerId`. */
const chat = (id: string, speakerId: string, text = `Small talk ${id}.`): Chatter => ({ id: `say:${id}`, speakerId, text });

/** Speakers spread over the screen, each with room for a bubble of their own. */
const SPREAD: Record<string, { x: number; y: number }> = { a: { x: 100, y: 300 }, b: { x: 300, y: 300 }, c: { x: 500, y: 300 }, d: { x: 700, y: 300 }, e: { x: 100, y: 550 }, f: { x: 300, y: 550 } };

describe('what the director is told is waiting to be said (D-077)', () => {
  it('lists the scenes being said, in the order they began, then those waiting, oldest first', () => {
    const queue = new BubbleQueue();
    const [a, b, c] = [scene('a', [['oak.ash.1', 'One.']]), scene('b', [['elm.rook.1', 'Two.']]), scene('c', [['oak.wren.1', 'Three.']])];
    for (const offered of [a, b, c]) queue.offer(offered);
    expect(queue.pending()).toEqual([{ scene: a, speaking: false }, { scene: b, speaking: false }, { scene: c, speaking: false }]);
    // Ash and Wren are in sight: their scenes are said; Rook's waits.
    queue.update(frame(0, { 'oak.ash.1': { x: 300, y: 300 }, 'oak.wren.1': { x: 600, y: 300 } }));
    expect(queue.pending()).toEqual([{ scene: a, speaking: true }, { scene: c, speaking: true }, { scene: b, speaking: false }]);
    // Said and done, they are gone; and nothing is left once everything is.
    queue.update(frame(10_000, { 'elm.rook.1': { x: 300, y: 300 } }));
    expect(queue.pending()).toEqual([{ scene: b, speaking: true }]);
    queue.clear();
    expect(queue.pending()).toEqual([]);
  });
});

describe('small talk, the lesser lane (D-067)', () => {
  it('shows a line of small talk over its speaker, marked as small talk', () => {
    const queue = new BubbleQueue();
    queue.say(chat('1', 'a'));
    const [bubble] = queue.update(frame(0, SPREAD));
    expect(bubble).toMatchObject({ kind: 'chatter', sceneId: 'say:1', speakerId: 'a', text: 'Small talk 1.' });
  });

  it('marks a scene\'s bubble as a scene', () => {
    const queue = new BubbleQueue();
    queue.offer(scene('s1', [['a', 'Hello.']]));
    expect(queue.update(frame(0, SPREAD))[0]?.kind).toBe('scene');
  });

  it('puts the scenes first, and small talk only in the room they leave', () => {
    const queue = new BubbleQueue();
    // One speaker, one place on screen: the scene takes it, the small talk waits.
    const one = { a: { x: 400, y: 300 } };
    queue.say(chat('1', 'a'));
    queue.offer(scene('s1', [['a', 'Hello.']]));
    expect(queue.update(frame(0, one, { screen: SIZE_SCREEN })).map((bubble) => bubble.kind)).toEqual(['scene']);
  });

  it('never puts small talk over someone who is speaking in a scene', () => {
    const queue = new BubbleQueue();
    queue.offer(scene('s1', [['a', 'Hello.']]));
    queue.say(chat('1', 'a'));
    queue.say(chat('2', 'b'));
    const shown = queue.update(frame(0, SPREAD));
    expect(shown.map((bubble) => `${bubble.kind}:${bubble.speakerId}`)).toEqual(['scene:a', 'chatter:b']);
  });

  it('shows at most a few lines of small talk at once, the oldest first, and never overlapping', () => {
    const queue = new BubbleQueue();
    for (const speaker of ['a', 'b', 'c', 'd', 'e']) queue.say(chat(speaker, speaker));
    const shown = queue.update(frame(0, SPREAD));
    expect(shown.map((bubble) => bubble.speakerId)).toEqual(['a', 'b', 'c'].slice(0, MAX_CHATTER));
    expect(noOverlap(shown)).toBe(true);
  });

  it('says a line once however often it is offered, and lets it go when its time is up', () => {
    const queue = new BubbleQueue();
    const line = chat('1', 'a');
    queue.say(line);
    expect(queue.update(frame(0, SPREAD))).toHaveLength(1);
    queue.say(line);
    expect(queue.update(frame(lineDurationMs(line.text) - 1, SPREAD))).toHaveLength(1);
    expect(queue.update(frame(lineDurationMs(line.text), SPREAD))).toHaveLength(0);
    queue.say(line);
    expect(queue.update(frame(lineDurationMs(line.text) + 10, SPREAD))).toHaveLength(0);
  });

  it('makes room for the next line when one is over', () => {
    const queue = new BubbleQueue();
    for (const speaker of ['a', 'b', 'c', 'd']) queue.say(chat(speaker, speaker));
    queue.update(frame(0, SPREAD));
    const later = queue.update(frame(lineDurationMs('Small talk a.'), SPREAD));
    expect(later.map((bubble) => bubble.speakerId)).toEqual(['d']);
  });

  it('drops the oldest small talk when too much waits, and never a scene', () => {
    const queue = new BubbleQueue();
    // Nobody is in sight, so nothing can be shown: everything waits.
    for (let index = 0; index < MAX_WAITING; index += 1) queue.offer(scene(`s${String(index)}`, [['a', 'Hello.']]));
    for (let index = 0; index < MAX_CHATTER_WAITING + 3; index += 1) queue.say(chat(String(index), 'b'));
    queue.update(frame(0, {}));
    expect(queue.waiting).toBe(MAX_WAITING);
    // Once the speaker is in sight, the small talk said first is the oldest that was kept.
    const shown = queue.update(frame(1, { b: { x: 400, y: 300 } }));
    expect(shown.map((bubble) => bubble.sceneId)).toEqual(['say:3']);
  });

  it('gives one person one bubble at a time: their next line waits for the last to end', () => {
    const queue = new BubbleQueue();
    queue.say(chat('1', 'a'));
    queue.say(chat('2', 'a'));
    expect(queue.update(frame(0, SPREAD)).map((bubble) => bubble.sceneId)).toEqual(['say:1']);
    expect(queue.update(frame(lineDurationMs('Small talk 1.'), SPREAD)).map((bubble) => bubble.sceneId)).toEqual(['say:2']);
  });

  it('drops a line whose speaker walks out of sight', () => {
    const queue = new BubbleQueue();
    queue.say(chat('1', 'a'));
    expect(queue.update(frame(0, SPREAD))).toHaveLength(1);
    expect(queue.update(frame(10, {}))).toHaveLength(0);
    expect(queue.update(frame(20, SPREAD))).toHaveLength(0);
  });

  it('forgets small talk when the time is moved', () => {
    const queue = new BubbleQueue();
    queue.say(chat('1', 'a'));
    queue.clear();
    expect(queue.update(frame(0, SPREAD))).toHaveLength(0);
    queue.say(chat('1', 'a'));
    expect(queue.update(frame(0, SPREAD))).toHaveLength(1);
  });
});

/** A screen with room for one bubble only. */
const SIZE_SCREEN = { width: SIZE.width + 2 * BUBBLE_GAP, height: SIZE.height + 2 * BUBBLE_GAP + 50 };

describe('the size of a bubble: the name of who speaks is always read whole', () => {
  it('is as wide as the name when the name is longer than the line', () => {
    const name = 'Qwen3.8 Flash Thinking';
    const short = bubbleSize('Morning!', name);
    // The bold name needs about 7 px a character, and the bubble's padding 24 px.
    expect(short.width).toBeGreaterThanOrEqual(24 + name.length * 7);
    expect(short.width).toBeGreaterThan(bubbleSize('Morning!', '').width);
    expect(short.height).toBe(14 + 16 + 16);
  });

  it('is as wide as the line when the line is longer, and wraps a long line within the widest bubble', () => {
    expect(bubbleSize('A line longer than the name.', 'Hy4')).toEqual(bubbleSize('A line longer than the name.', ''));
    const long = bubbleSize('word '.repeat(40), 'Hy4');
    expect(long.width).toBe(220);
    expect(long.height).toBeGreaterThan(14 + 16 + 16);
  });

  it('is measured with the speaker of each line, scene and small talk alike', () => {
    const measured: [string, string][] = [];
    const queue = new BubbleQueue();
    queue.offer(scene('s1', [['a', 'Hello there.']]));
    queue.say({ id: 'say:1', speakerId: 'b', text: 'Wet day.' });
    queue.update(frame(0, { a: { x: 200, y: 300 }, b: { x: 600, y: 300 } }, { measure: (text, speakerId) => { measured.push([text, speakerId]); return SIZE; } }));
    expect(measured).toEqual([['Hello there.', 'a'], ['Wet day.', 'b']]);
  });
});
