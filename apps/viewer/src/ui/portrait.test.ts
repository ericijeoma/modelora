// HG-3: "realistic human looking pictures". The portrait on a citizen's card.
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PORTRAIT_SIZE } from '../art/generators/people.ts';
import { HOUSE_COLOURS } from '../theme/tokens.ts';
import { citizenCard } from './card.ts';
import { portraitCanvas } from './portrait.ts';

/** A drawing surface that accepts whatever is drawn on it, and counts the strokes. */
function surface(): { context: CanvasRenderingContext2D; calls: () => number } {
  let calls = 0;
  const anything: unknown = new Proxy(() => undefined, {
    get: () => anything,
    set: () => true,
    apply: () => {
      calls += 1;
      return anything;
    },
  });
  return { context: anything as CanvasRenderingContext2D, calls: () => calls };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('a citizen portrait (HG-3)', () => {
  it('paints the person, head and shoulders, sharp on a dense screen, and names them for a screen reader', () => {
    const { context, calls } = surface();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => context);
    const canvas = portraitCanvas(4, HOUSE_COLOURS.leaf, 'GPT-5.5');
    expect(canvas).not.toBeNull();
    expect([canvas?.width, canvas?.height]).toEqual([PORTRAIT_SIZE * 2, PORTRAIT_SIZE * 2]);
    expect(canvas?.getAttribute('role')).toBe('img');
    expect(canvas?.getAttribute('aria-label')).toBe('Portrait of GPT-5.5');
    expect(canvas?.className).toBe('card-portrait');
    expect(calls()).toBeGreaterThan(50);
    expect(portraitCanvas(4, undefined, 'GPT-5.5')).not.toBeNull();
  });

  it('is left out when the browser gives nothing to paint on', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => null);
    expect(portraitCanvas(0, HOUSE_COLOURS.sun, 'o3')).toBeNull();
  });

  it('stands beside the name at the top of the card', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => surface().context);
    const profile = { id: 'openai.gpt.5-5', name: 'GPT-5.5' } as Parameters<typeof citizenCard>[0];
    const portrait = portraitCanvas(1, HOUSE_COLOURS.wave, 'GPT-5.5');
    const top = (card: HTMLElement): (string | null)[] => [...(card.querySelector('.card-top')?.children ?? [])].map((child) => child.getAttribute('class'));
    const withPortrait = (): HTMLElement => citizenCard({ ...complete, ...profile }, { following: false, onFollow: () => undefined, portrait });
    const without = (): HTMLElement => citizenCard({ ...complete, ...profile }, { following: false, onFollow: () => undefined });
    expect(top(withPortrait())).toEqual(['card-portrait', 'card-name']);
    expect(top(without())).toEqual(['card-name']);
  });
});

/** A whole profile, so the card can be made. */
const complete: Parameters<typeof citizenCard>[0] = {
  id: 'openai.gpt.5-5',
  name: 'GPT-5.5',
  houseId: 'openai',
  houseName: 'OpenAI',
  job: 'scholar',
  status: 'alive',
  residence: 'town',
  bornHour: '2026-12-07T13',
  diedHour: null,
  ageDays: 3,
  faculties: [{ faculty: 'knowing', level: 2 }],
  standing: { skill: 50, wealth: 40, fame: 60 },
  dominantEmotion: null,
  emotionStrength: 0,
  ambition: null,
  family: { parentId: null, heirIds: [], siblingIds: [] },
  relationships: [],
  biography: 'GPT-5.5 came to the village on day 1.',
  events: [],
};
