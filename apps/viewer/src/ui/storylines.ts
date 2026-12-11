/** The Storylines panel (MODELORA.md 10.10): open storylines with a tension bar and who is involved. */
import type { PublishedStoryline } from '@modelora/contracts/published';

import { capitalised, el, fill, meter, words } from './dom.ts';

export function renderStorylines(list: HTMLElement, storylines: readonly PublishedStoryline[], nameOf: (subjectId: string) => string): void {
  if (storylines.length === 0) {
    fill(list, [el('li', { class: 'soft', text: 'No story is open just now.' })]);
    return;
  }
  const ordered = [...storylines].sort((a, b) => b.tension - a.tension || (a.id < b.id ? -1 : 1));
  fill(
    list,
    ordered.map((storyline) =>
      el('li', { class: 'storyline', attrs: { 'data-storyline': storyline.id } }, [
        el('span', { class: 'storyline-type', text: capitalised(words(storyline.type)) }),
        el('span', { class: 'storyline-stage soft', text: ` · ${words(storyline.stage)}` }),
        meter(`Tension ${String(Math.round(storyline.tension))} of 100`, storyline.tension),
        el('span', { class: 'storyline-who', text: storyline.subjectIds.map(nameOf).join(', ') }),
      ]),
    ),
  );
}
