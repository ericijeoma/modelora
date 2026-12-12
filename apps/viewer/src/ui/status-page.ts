/** The status page (MODELORA.md 10.11, 13.3): the nine tiles, drawn from the health report. */
import type { Health } from '@modelora/contracts/published';

import { tilesOf, type Tile } from '../status/tiles.ts';
import { el, fill } from './dom.ts';

export function tileElement(tile: Tile): HTMLElement {
  return el('li', { class: 'tile', attrs: { 'data-tile': tile.id, 'data-red': String(tile.red) } }, [
    // Colour is never the only cue: the state is also said in words.
    el('span', { class: 'tile-state', text: tile.red ? 'NEEDS A LOOK' : 'OK' }),
    el('h2', { text: tile.title }),
    el('ul', {}, tile.lines.map((line) => el('li', { text: line }))),
  ]);
}

export function renderStatus(root: { tiles: HTMLElement; asOf: HTMLElement; degradations: HTMLElement; degradationsPanel: HTMLElement }, health: Health, nowMs: number): void {
  const tiles = tilesOf(health, nowMs);
  fill(root.tiles, tiles.map(tileElement));
  const red = tiles.filter((tile) => tile.red).length;
  const verdict = red === 0 ? 'all tiles are fine' : `${String(red)} of ${String(tiles.length)} tiles need a look`;
  root.asOf.textContent = `Report of ${health.publishedAt.slice(0, 16).replace('T', ' ')} UTC · ${verdict}`;
  root.degradationsPanel.hidden = health.degradations.length === 0;
  fill(root.degradations, health.degradations.map((entry) => el('li', { text: `${entry.dependency}: ${entry.reason} (${String(entry.count)} times, last ${entry.lastAt.slice(0, 16).replace('T', ' ')})` })));
}
