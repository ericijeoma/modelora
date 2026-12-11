/**
 * The theme "Lantern-light storybook" (MODELORA.md 10.1). This file is the only place in the
 * viewer where a colour is written down: everything else names a token (S7.2).
 */
import type { Emblem } from '@modelora/contracts/published';

export const COLOURS = {
  parchment: '#F4EBD9',
  ink: '#2B2622',
  inkSoft: '#6B6259',
  meadow: '#9DBF7A',
  moss: '#6F8F5B',
  path: '#D9C39A',
  water: '#6FA8C7',
  stone: '#A9A39A',
  timber: '#8A5A3B',
  lantern: '#F2B441',
  ember: '#D9603B',
  dusk: '#3B3F6B',
  night: '#1E2238',
} as const;
export type ColourToken = keyof typeof COLOURS;
export const COLOUR_TOKENS = Object.keys(COLOURS) as ColourToken[];

/** The colour-blind-safe house colours, each tied to the emblem it is always shown with (10.1). */
export const HOUSE_COLOURS: Readonly<Record<Emblem, string>> = {
  sun: '#E69F00',
  wave: '#56B4E9',
  leaf: '#009E73',
  star: '#F0E442',
  tower: '#0072B2',
  flame: '#D55E00',
  rose: '#CC79A7',
  anvil: '#999999',
};

/**
 * The people of the village (HG-3: "people who look like people"): the range of human skin, from
 * light to deep; natural hair colours, with grey for the old; and the plain cloth of trousers,
 * skirts and the townsfolk's clothes. A citizen's shirt is the colour of their house.
 */
export const SKIN_TONES = ['#F6D9C6', '#EBC3A3', '#D6A27E', '#B9825A', '#8D5A3C', '#5F3B27'] as const;
export const HAIR_COLOURS = ['#1F1A17', '#3B2A1E', '#6A4428', '#A0522D', '#D8B36A', '#B9B4AC'] as const;
export const CLOTH_COLOURS = ['#3A4256', '#4B3B2E', '#5A5F4A', '#6E6A64', '#7A4E3C', '#2F3A35', '#8C7B6A', '#55606E'] as const;
/** Shoes and boots: dark leather. */
export const LEATHER = '#3A2A20';
/** Lips and the blush of cheeks, laid thinly over the skin. */
export const BLUSH = '#C8706A';
/** The white of eyes and of teeth. */
export const EYE_WHITE = '#FBF8F2';

/** Type (10.1): two families, five sizes, two weights. */
export const TYPE = {
  display: "'Fraunces', Georgia, serif",
  body: "'Inter', system-ui, sans-serif",
  sizes: [12, 14, 16, 20, 28],
  weights: [400, 600],
} as const;

/** Panels (10.1): an 8-pixel radius and a 1-pixel soft-ink border at 30 percent. */
export const PANEL = { radius: 8, borderWidth: 1, borderOpacity: 0.3 } as const;

/** A colour as the three numbers 0 to 255 it is made of. */
export function rgbOf(hex: string): { r: number; g: number; b: number } {
  const value = Number.parseInt(hex.slice(1), 16);
  return { r: (value >> 16) & 0xff, g: (value >> 8) & 0xff, b: value & 0xff };
}

/** A colour as one number, the form a renderer takes for a tint. */
export function numberOf(hex: string): number {
  return Number.parseInt(hex.slice(1), 16);
}

/** `rgba(r, g, b, a)` for a colour at an opacity. */
export function rgba(hex: string, opacity: number): string {
  const { r, g, b } = rgbOf(hex);
  return `rgba(${String(r)}, ${String(g)}, ${String(b)}, ${String(opacity)})`;
}

/** A colour moved toward black (amount below 0) or white (above 0), by a share of the way. */
export function shade(hex: string, amount: number): string {
  const { r, g, b } = rgbOf(hex);
  const target = amount < 0 ? 0 : 255;
  const share = Math.min(1, Math.abs(amount));
  const mix = (channel: number): string => Math.round(channel + (target - channel) * share).toString(16).padStart(2, '0');
  return `#${mix(r)}${mix(g)}${mix(b)}`.toUpperCase();
}

/** A colour part of the way from one colour to another: 0 is the first, 1 the second. */
export function mix(from: string, to: string, share: number): string {
  const a = rgbOf(from);
  const b = rgbOf(to);
  const t = Math.min(1, Math.max(0, share));
  const part = (x: number, y: number): string => Math.round(x + (y - x) * t).toString(16).padStart(2, '0');
  return `#${part(a.r, b.r)}${part(a.g, b.g)}${part(a.b, b.b)}`.toUpperCase();
}

/** The contrast ratio of two colours, as WCAG defines it: 1 (none) to 21 (black on white). */
export function contrastRatio(first: string, second: string): number {
  const luminance = (hex: string): number => {
    const linear = (channel: number): number => {
      const share = channel / 255;
      return share <= 0.03928 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
    };
    const { r, g, b } = rgbOf(hex);
    return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
  };
  const [lighter, darker] = [luminance(first), luminance(second)].sort((a, b) => b - a) as [number, number];
  return (lighter + 0.05) / (darker + 0.05);
}

/** The custom properties the style sheet reads its colours and type from. */
export function cssVariables(): Record<string, string> {
  const variables: Record<string, string> = {};
  for (const token of COLOUR_TOKENS) variables[`--${token}`] = COLOURS[token];
  variables['--border'] = rgba(COLOURS.inkSoft, PANEL.borderOpacity);
  variables['--font-display'] = TYPE.display;
  variables['--font-body'] = TYPE.body;
  variables['--radius'] = `${String(PANEL.radius)}px`;
  return variables;
}
