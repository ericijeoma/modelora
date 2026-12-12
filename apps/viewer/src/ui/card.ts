/**
 * The citizen card (MODELORA.md 10.8): name, house, job, age in town days, faculties, standing
 * bars, dominant emotion, ambition, the top three relationships, the last five notable events,
 * and a "Follow" button.
 */
import type { PublishedCitizenProfile } from '@modelora/contracts/published';

import { MOOD_ICON_THRESHOLD } from '../world/scene.ts';
import { button, capitalised, el, meter, words } from './dom.ts';

export const CARD_EVENTS = 5;
const LEVELS = ['', 'novice', 'skilled', 'master'] as const;

/** The dominant emotion as the card says it: nothing strong enough is "indifferent" (10.2). */
export function emotionText(profile: Pick<PublishedCitizenProfile, 'dominantEmotion' | 'emotionStrength'>): string {
  if (profile.dominantEmotion === null || profile.emotionStrength < MOOD_ICON_THRESHOLD) return 'Indifferent';
  return `${capitalised(profile.dominantEmotion)} (${String(Math.round(profile.emotionStrength))} of 100)`;
}

function field(name: string, label: string, content: (Node | string)[]): HTMLElement {
  return el('div', { class: 'card-field', attrs: { 'data-field': name } }, [el('dt', { text: label }), el('dd', {}, content)]);
}

/** A few words on how the citizen is, after the name: died, ill, or living on the outskirts. */
function statusOf(profile: PublishedCitizenProfile): string {
  if (profile.status === 'dead') return ' · has died';
  if (profile.status === 'ill') return ' · is ill';
  if (profile.residence === 'outskirts') return ' · lives on the outskirts';
  return '';
}

/** A tie, with its affinity signed: "Ada: friend (+40)". */
function tieText(tie: PublishedCitizenProfile['relationships'][number]): string {
  const sign = tie.affinity > 0 ? '+' : '';
  return `${tie.name}: ${words(tie.label)} (${sign}${String(Math.round(tie.affinity))})`;
}

/** The citizen card. `portrait` is their picture (HG-3), when the page could paint one. */
export function citizenCard(profile: PublishedCitizenProfile, options: { following: boolean; onFollow: () => void; portrait?: HTMLCanvasElement | null }): HTMLElement {
  const status = statusOf(profile);
  return el('article', { class: 'card', attrs: { 'data-citizen': profile.id } }, [
    el('header', { class: 'card-top' }, [options.portrait ?? null, el('h3', { class: 'card-name', text: profile.name, attrs: { 'data-field': 'name' } })]),
    el('dl', {}, [
      field('house', 'House', [profile.houseName]),
      field('job', 'Job', [profile.job === null ? 'None' : capitalised(profile.job), status]),
      field('age', 'Age', [`${String(profile.ageDays)} town ${profile.ageDays === 1 ? 'day' : 'days'}`]),
      field('faculties', 'Faculties', [profile.faculties.length === 0 ? 'None yet' : profile.faculties.map((entry) => `${words(entry.faculty)} (${LEVELS[entry.level] ?? ''})`).join(', ')]),
      field('standing', 'Standing', [
        el('span', { class: 'standing' }, [el('span', { text: 'Skill ' }), meter(`Skill ${String(Math.round(profile.standing.skill))} of 100`, profile.standing.skill)]),
        el('span', { class: 'standing' }, [el('span', { text: 'Wealth ' }), meter(`Wealth ${String(Math.round(profile.standing.wealth))} of 100`, profile.standing.wealth)]),
        el('span', { class: 'standing' }, [el('span', { text: 'Fame ' }), meter(`Fame ${String(Math.round(profile.standing.fame))} of 100`, profile.standing.fame)]),
      ]),
      field('emotion', 'Feeling', [emotionText(profile)]),
      field('ambition', 'Ambition', profile.ambition === null ? ['None'] : [`${capitalised(words(profile.ambition.kind))} `, meter(`Progress ${String(Math.round(profile.ambition.progress))} of 100`, profile.ambition.progress)]),
      field('relationships', 'Closest ties', [
        profile.relationships.length === 0 ? 'Nobody yet' : el('ul', {}, profile.relationships.slice(0, 3).map((tie) => el('li', { text: tieText(tie) }))),
      ]),
      field('events', 'Lately', [
        profile.events.length === 0 ? 'Nothing of note yet' : el('ol', {}, profile.events.slice(0, CARD_EVENTS).map((event) => el('li', {}, [el('time', { class: 'soft', text: `${event.hourId.slice(5, 10)} ${event.hourId.slice(11)}:00 ` }), event.text]))),
      ]),
    ]),
    button(options.following ? 'Stop following' : 'Follow', options.onFollow, { class: 'follow', attrs: { 'data-field': 'follow', 'aria-pressed': String(options.following) } }),
  ]);
}
