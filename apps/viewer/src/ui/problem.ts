/**
 * The error state (MODELORA.md S7.7): when data cannot be shown, the visitor is told so, in
 * words, where the village would be, with a way to try again.
 */
import { failureMessage } from '../data/client.ts';
import { button, el, fill } from './dom.ts';

export function showProblem(box: HTMLElement, error: unknown, onRetry: (() => void) | null): void {
  fill(box, [el('p', { text: failureMessage(error) }), onRetry === null ? null : button('Try again', onRetry)]);
  box.hidden = false;
}

export function clearProblem(box: HTMLElement): void {
  if (box.hidden) return;
  box.hidden = true;
  fill(box, []);
}
