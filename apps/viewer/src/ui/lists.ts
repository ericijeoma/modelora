/** Lists that open in the panel: whom to follow, and what the notice board says. */
import type { PublishedCitizenSummary, PublishedHouse, PublishedState } from '@modelora/contracts/published';

type PublishedNotice = PublishedState['notices'][number];

import { capitalised, el } from './dom.ts';

/** Everybody who can be followed, by name. Each is a button: the list is how a keyboard chooses a citizen (10.12). */
export function followList(citizens: readonly PublishedCitizenSummary[], houses: readonly PublishedHouse[], onPick: (citizenId: string) => void): HTMLElement {
  const about = citizens.filter((citizen) => citizen.status !== 'dead' && citizen.residence === 'town').sort((a, b) => a.name.localeCompare(b.name, 'en'));
  if (about.length === 0) return el('p', { class: 'soft', text: 'Nobody is in the village just now.' });
  const houseOf = new Map(houses.map((house) => [house.id, house]));
  return el('ul', { class: 'pick-list' },
    about.map((citizen) => {
      const house = houseOf.get(citizen.houseId);
      const emblem = el('span', { class: 'emblem', attrs: { 'aria-hidden': 'true' } });
      if (house !== undefined) emblem.style.background = house.colour;
      const job = citizen.job === null ? '' : ` · ${citizen.job}`;
      return el('li', {}, [
        el('button', { attrs: { type: 'button', 'data-citizen': citizen.id }, on: { click: () => { onPick(citizen.id); } } }, [emblem, citizen.name, el('span', { class: 'soft', text: ` · ${house?.name ?? 'no house'}${job}` })]),
      ]);
    }),
  );
}

/** The notice board (10.9): current rumors and announcements. */
export function noticeList(notices: readonly PublishedNotice[]): HTMLElement {
  if (notices.length === 0) return el('p', { class: 'soft', text: 'The board is bare.' });
  return el('ul', { class: 'notices' }, notices.map((notice) => el('li', { attrs: { 'data-notice': notice.kind } }, [el('strong', { text: `${capitalised(notice.kind)}: ` }), el('span', { text: notice.text })])));
}
