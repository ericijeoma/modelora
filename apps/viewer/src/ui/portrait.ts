/**
 * A citizen's portrait for their card (HG-3: "realistic human looking pictures"): the same person
 * the village draws, head and shoulders, in the colour of their house, painted onto a canvas the
 * card shows. Null when the browser gives no canvas to paint on: the card is whole without it.
 */
import { resolveArt } from '../art/manifest.ts';

/** Painted at twice its size, so it stays sharp on a dense screen. */
const SHARPNESS = 2;

export function portraitCanvas(look: number, colour: string | undefined, label: string): HTMLCanvasElement | null {
  const source = resolveArt(`portrait.${String(look)}`, colour === undefined ? {} : { colour });
  if (source.kind !== 'generator') return null;
  const { drawing } = source;
  const canvas = document.createElement('canvas');
  canvas.width = drawing.width * SHARPNESS;
  canvas.height = drawing.height * SHARPNESS;
  const context = canvas.getContext('2d');
  if (context === null) return null;
  context.scale(SHARPNESS, SHARPNESS);
  drawing.paint(context);
  canvas.className = 'card-portrait';
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', `Portrait of ${label}`);
  return canvas;
}
