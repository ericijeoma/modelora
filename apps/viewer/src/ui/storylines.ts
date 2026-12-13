/**
 * The Storylines panel (MODELORA.md 10.10): open storylines with a tension bar and who is involved.
 * Each citizen involved is a button that opens their card, as clicking them in the village does;
 * so the list, which scrolls, holds controls a keyboard can reach (D-064).
 */
import type { PublishedStoryline } from '@modelora/contracts/published';

import { capitalised, el, fill, meter, words, type Child } from './dom.ts';

/** Who a storyline is about: their names, and a way to meet those who are citizens. */
export type StorylinePeople = {
  nameOf: (subjectId: string) => string;
  /** Whether the subject is a citizen whose card can be opened. */
  canMeet: (subjectId: string) => boolean;
  meet: (citizenId: string) => void;
};

function subjectOf(subjectId: string, people: StorylinePeople): HTMLElement {
  const name = people.nameOf(subjectId);
  if (!people.canMeet(subjectId)) return el('span', { text: name });
  return el('button', { class: 'storyline-person', text: name, attrs: { type: 'button', title: `Meet ${name}` }, on: { click: () => { people.meet(subjectId); } } });
}

/** The subjects, each a name or a button, with ", " between them. */
function whoOf(subjectIds: readonly string[], people: StorylinePeople): Child[] {
  return subjectIds.flatMap((subjectId, index) => (index === 0 ? [subjectOf(subjectId, people)] : [', ', subjectOf(subjectId, people)]));
}

export function renderStorylines(list: HTMLElement, storylines: readonly PublishedStoryline[], people: StorylinePeople): void {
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
        el('span', { class: 'storyline-who' }, whoOf(storyline.subjectIds, people)),
      ]),
    ),
  );
}
