/**
 * The Chronicle (MODELORA.md 10.10): the narrated scenes and ticker items of the current day,
 * newest first. It is a live region, so a screen reader hears each new entry (10.12). An entry
 * that follows from real news says what the news is, under what the village made of it (D-074).
 */
import type { HourId, PublishedHour } from '@modelora/contracts/published';

import { hourStartMs, townHourMinute } from '../clock/town-time.ts';
import { el, fill } from './dom.ts';

export type ChronicleEntry = {
  id: string;
  kind: 'scene' | 'ticker';
  hourId: HourId;
  minute: number;
  /** Town time of the entry. */
  atMs: number;
  /** What the ticker says, or who speaks in the scene. */
  title: string;
  /** The lines of a scene, each with its speaker. */
  lines: { speaker: string; text: string }[];
  /** The real news behind the entry, in one line, when there is some. */
  about: string | null;
  placeId: string | null;
  citizenIds: string[];
};

/**
 * The entries of some hours that have happened by an instant of town time, newest first.
 * `nameOf` turns a citizen id into a name.
 */
export function chronicleEntries(hours: readonly PublishedHour[], untilMs: number, nameOf: (citizenId: string) => string): ChronicleEntry[] {
  const entries: ChronicleEntry[] = [];
  for (const hour of hours) {
    const start = hourStartMs(hour.hourId);
    for (const scene of hour.scenes) {
      entries.push({
        id: `scene:${scene.id}`,
        kind: 'scene',
        hourId: hour.hourId,
        minute: scene.atMinute,
        atMs: start + scene.atMinute * 60_000,
        title: [...new Set(scene.lines.map((line) => nameOf(line.speakerId)))].join(' and '),
        lines: scene.lines.map((line) => ({ speaker: nameOf(line.speakerId), text: line.text })),
        about: scene.about ?? null,
        placeId: scene.placeId,
        citizenIds: [...scene.participantIds],
      });
    }
    for (const item of hour.ticker) {
      entries.push({
        id: `ticker:${item.id}`,
        kind: 'ticker',
        hourId: hour.hourId,
        minute: item.atMinute,
        atMs: start + item.atMinute * 60_000,
        title: item.text,
        lines: [],
        about: item.about ?? null,
        placeId: item.placeId,
        citizenIds: [...item.citizenIds],
      });
    }
  }
  return entries.filter((entry) => entry.atMs <= untilMs).sort((a, b) => b.atMs - a.atMs || (a.id < b.id ? -1 : 1));
}

/** Only this many entries are kept on the page; the day's older ones scroll away. */
export const CHRONICLE_SHOWN = 60;

function entryElement(entry: ChronicleEntry, onPick: (entry: ChronicleEntry) => void): HTMLElement {
  return el('li', { class: `entry entry-${entry.kind}`, attrs: { 'data-entry': entry.id } }, [
    el('button', { class: 'entry-pick', attrs: { type: 'button', title: 'Show it in the village' }, on: { click: () => { onPick(entry); } } }, [
      el('time', { class: 'entry-time', text: townHourMinute(entry.atMs) }),
      el('span', { class: 'entry-title', text: entry.title }),
    ]),
    entry.about === null ? null : el('p', { class: 'entry-about' }, [el('span', { class: 'news-label', text: 'In the news: ' }), entry.about]),
    entry.lines.length === 0 ? null : el('ul', { class: 'entry-lines' }, entry.lines.map((line) => el('li', {}, [el('span', { class: 'speaker', text: `${line.speaker}: ` }), el('span', { class: 'line', text: line.text })]))),
  ]);
}

/**
 * The Chronicle on the page. New entries are added at the top, one by one, so a screen reader
 * hears only what is new; the list is written afresh only when the story is another one (a
 * different day, or a move back in time).
 */
export class ChronicleView {
  readonly #list: HTMLElement;
  readonly #onPick: (entry: ChronicleEntry) => void;
  #shown: string[] = [];
  #rendered = false;

  constructor(list: HTMLElement, onPick: (entry: ChronicleEntry) => void) {
    this.#list = list;
    this.#onPick = onPick;
  }

  /** Shows these entries, newest first. Returns how many were added at the top. */
  render(entries: readonly ChronicleEntry[]): number {
    const wanted = entries.slice(0, CHRONICLE_SHOWN);
    const ids = wanted.map((entry) => entry.id);
    // Nothing to do when the list already shows exactly this. The first time there is always something: the empty list says that it is empty.
    if (this.#rendered && ids.length === this.#shown.length && ids.every((id, index) => id === this.#shown[index])) return 0;
    this.#rendered = true;

    // How many of the wanted entries are new at the top, with everything already shown below them.
    const first = this.#shown[0];
    const added = first === undefined ? -1 : ids.indexOf(first);
    const grows = added > 0 && this.#shown.every((id, index) => ids[added + index] === undefined || ids[added + index] === id);
    if (grows) {
      const fresh = wanted.slice(0, added).map((entry) => entryElement(entry, this.#onPick));
      this.#list.prepend(...fresh);
      while (this.#list.children.length > CHRONICLE_SHOWN) this.#list.lastElementChild?.remove();
      this.#shown = ids;
      return added;
    }
    fill(this.#list, wanted.length === 0 ? [el('li', { class: 'soft', text: 'Nothing has been told yet today.' })] : wanted.map((entry) => entryElement(entry, this.#onPick)));
    this.#shown = ids;
    return 0;
  }
}
