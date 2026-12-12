// S7.2, 10.1, 10.12: the theme's colours, and the contrast of text against its background.
import { EMBLEMS } from '@modelora/contracts/published';
import { describe, expect, it } from 'vitest';

import { compareText } from '../order.ts';
import { COLOURS, COLOUR_TOKENS, HOUSE_COLOURS, PANEL, TYPE, contrastRatio, cssVariables, mix, numberOf, rgbOf, rgba, shade } from './tokens.ts';

describe('the theme (10.1)', () => {
  it('has the thirteen colour tokens of Section 10.1, with their values', () => {
    expect(COLOURS).toEqual({
      parchment: '#F4EBD9', ink: '#2B2622', inkSoft: '#6B6259', meadow: '#9DBF7A', moss: '#6F8F5B', path: '#D9C39A', water: '#6FA8C7',
      stone: '#A9A39A', timber: '#8A5A3B', lantern: '#F2B441', ember: '#D9603B', dusk: '#3B3F6B', night: '#1E2238',
    });
    expect(COLOUR_TOKENS).toHaveLength(13);
  });

  it('pairs each of the eight house colours with an emblem', () => {
    expect(HOUSE_COLOURS).toEqual({ sun: '#E69F00', wave: '#56B4E9', leaf: '#009E73', star: '#F0E442', tower: '#0072B2', flame: '#D55E00', rose: '#CC79A7', anvil: '#999999' });
    expect(Object.keys(HOUSE_COLOURS).toSorted(compareText)).toEqual(EMBLEMS.toSorted(compareText));
    expect(new Set(Object.values(HOUSE_COLOURS)).size).toBe(8);
  });

  it('sets type in two families, five sizes and two weights, and panels with an 8-pixel radius', () => {
    expect(TYPE.display).toContain('Fraunces');
    expect(TYPE.body).toContain('Inter');
    expect(TYPE.sizes).toEqual([12, 14, 16, 20, 28]);
    expect(TYPE.weights).toEqual([400, 600]);
    expect(PANEL).toEqual({ radius: 8, borderWidth: 1, borderOpacity: 0.3 });
  });

  it('hands the style sheet its colours and type as custom properties', () => {
    const variables = cssVariables();
    expect(variables['--parchment']).toBe('#F4EBD9');
    expect(variables['--night']).toBe('#1E2238');
    // The panel border: soft ink at 30 percent.
    expect(variables['--border']).toBe('rgba(107, 98, 89, 0.3)');
    expect(variables['--radius']).toBe('8px');
    expect(variables['--font-display']).toBe(TYPE.display);
    expect(variables['--font-body']).toBe(TYPE.body);
  });
});

describe('text contrast (10.12)', () => {
  it.each([
    ['text on a panel', COLOURS.ink, COLOURS.parchment],
    ['secondary text on a panel', COLOURS.inkSoft, COLOURS.parchment],
    ['a pressed button, the replay badge, a name tag', COLOURS.parchment, COLOURS.ink],
    ['the live badge', COLOURS.ink, COLOURS.lantern],
    ['a button under the pointer', COLOURS.ink, COLOURS.path],
  ])('%s is at least 4.5 to 1', (_name, text, background) => {
    expect(contrastRatio(text, background)).toBeGreaterThanOrEqual(4.5);
  });

  it('measures contrast as WCAG defines it', () => {
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 9);
    expect(contrastRatio('#FFFFFF', '#000000')).toBeCloseTo(21, 9);
    expect(contrastRatio('#777777', '#777777')).toBe(1);
    // A grey known to sit just under the line against white.
    expect(contrastRatio('#777777', '#FFFFFF')).toBeCloseTo(4.48, 2);
    expect(contrastRatio('#0A0A0A', '#000000')).toBeCloseTo(1.06, 2);
  });
});

describe('colour arithmetic', () => {
  it('takes a colour apart and puts it in the forms that are needed', () => {
    expect(rgbOf('#F2B441')).toEqual({ r: 242, g: 180, b: 65 });
    expect(numberOf('#F2B441')).toBe(0xf2b441);
    expect(rgba('#F2B441', 0.5)).toBe('rgba(242, 180, 65, 0.5)');
  });

  it('shades toward black and toward white', () => {
    expect(shade('#808080', 0)).toBe('#808080');
    expect(shade('#808080', -1)).toBe('#000000');
    expect(shade('#808080', 1)).toBe('#FFFFFF');
    expect(shade('#808080', -0.5)).toBe('#404040');
    expect(shade('#804020', 0.5)).toBe('#C0A090');
    expect(shade('#808080', -7)).toBe('#000000');
  });

  it('mixes two colours by a share', () => {
    expect(mix('#000000', '#FFFFFF', 0)).toBe('#000000');
    expect(mix('#000000', '#FFFFFF', 1)).toBe('#FFFFFF');
    expect(mix('#000000', '#FFFFFF', 0.5)).toBe('#808080');
    expect(mix('#102030', '#302010', 0.25)).toBe('#182028');
    expect(mix('#000000', '#FFFFFF', 5)).toBe('#FFFFFF');
    expect(mix('#000000', '#FFFFFF', -5)).toBe('#000000');
  });
});
