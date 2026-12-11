/**
 * The Episodes panel (MODELORA.md 10.10): the closed days, each with its title and summary.
 * Choosing one starts its replay, highlights first.
 */
import type { PublishedEpisode } from '@modelora/contracts/published';

import { button, el } from './dom.ts';

export function episodesPanel(episodes: readonly PublishedEpisode[], options: { onPick: (episode: PublishedEpisode) => void; more: (() => void) | null }): HTMLElement {
  if (episodes.length === 0) return el('p', { class: 'soft', text: 'No day has closed yet. The first episode is written at the end of the village\'s first day.' });
  const newestFirst = [...episodes].sort((a, b) => (a.date < b.date ? 1 : -1));
  return el('div', { class: 'episodes' }, [
    el('ol', { class: 'episode-list' },
      newestFirst.map((episode) =>
        el('li', { class: 'episode', attrs: { 'data-episode': episode.date } }, [
          el('h3', {}, [el('span', { class: 'soft', text: `Day ${String(episode.day)} · ` }), episode.title]),
          el('p', { text: episode.summary }),
          el('p', { class: 'cliffhanger', text: episode.cliffhanger }),
          button('Replay this day', () => { options.onPick(episode); }, { attrs: { 'aria-label': `Replay this day: day ${String(episode.day)}, ${episode.title}` } }),
        ]),
      ),
    ),
    options.more === null ? null : button('Show older days', options.more, { class: 'more' }),
  ]);
}
