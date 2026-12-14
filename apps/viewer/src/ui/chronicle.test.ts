// S7.23: the Chronicle, newest first; S7.31: its text is text.
import type { PublishedHour } from '@modelora/contracts/published';
import { describe, expect, it } from 'vitest';

import { CHRONICLE_SHOWN, ChronicleView, chronicleEntries, type ChronicleEntry } from './chronicle.ts';
import { el } from './dom.ts';

function hour(hourId: string): PublishedHour {
  return {
    hourId,
    rev: 1,
    day: 12,
    actions: [],
    scenes: [{ id: `${hourId.slice(-2)}scene`.padEnd(16, '0'), hourId, atMinute: 20, placeId: 'square', participantIds: ['oak.ember.1', 'elm.rook.1'], lines: [{ speakerId: 'oak.ember.1', text: 'Good day.' }, { speakerId: 'elm.rook.1', text: 'Is it?' }, { speakerId: 'oak.ember.1', text: 'It is.' }], score: 9 }],
    ticker: [{ id: `${hourId.slice(-2)}tick`.padEnd(16, '0'), atMinute: 5, kind: 'work', text: 'Ember mends the well.', placeId: 'square', citizenIds: ['oak.ember.1'] }, { id: `${hourId.slice(-2)}late`.padEnd(16, '0'), atMinute: 50, kind: 'trade', text: 'Rook sells a map.', placeId: null, citizenIds: ['elm.rook.1'] }],
    ambient: { weather: 'clear', mood: 'calm', phase: 'day', season: 'winter', festival: false, crowds: [] },
    hints: [],
  };
}

const NAMES: Record<string, string> = { 'oak.ember.1': 'Ember', 'elm.rook.1': 'Rook' };
const nameOf = (id: string): string => NAMES[id] ?? id;
const at = (iso: string): number => Date.parse(iso);

describe('Chronicle entries (S7.23, 10.10)', () => {
  it('lists scenes and ticker items that have happened, newest first', () => {
    const entries = chronicleEntries([hour('2026-12-22T13'), hour('2026-12-22T14')], at('2026-12-22T14:30:00Z'), nameOf);
    expect(entries.map((entry) => `${entry.hourId.slice(-2)}:${String(entry.minute).padStart(2, '0')} ${entry.kind}`)).toEqual(['14:20 scene', '14:05 ticker', '13:50 ticker', '13:20 scene', '13:05 ticker']);
    expect(entries.every((entry, index) => index === 0 || (entries[index - 1]?.atMs ?? 0) >= entry.atMs)).toBe(true);
  });

  it('shows nothing that has not happened yet', () => {
    expect(chronicleEntries([hour('2026-12-22T14')], at('2026-12-22T14:04:59Z'), nameOf)).toEqual([]);
    expect(chronicleEntries([hour('2026-12-22T14')], at('2026-12-22T14:05:00Z'), nameOf)).toHaveLength(1);
    expect(chronicleEntries([], at('2026-12-22T14:05:00Z'), nameOf)).toEqual([]);
  });

  it('names who speaks in a scene, and keeps each line with its speaker', () => {
    const [scene] = chronicleEntries([hour('2026-12-22T14')], at('2026-12-22T14:20:00Z'), nameOf);
    expect(scene).toMatchObject({ kind: 'scene', title: 'Ember and Rook', placeId: 'square', citizenIds: ['oak.ember.1', 'elm.rook.1'], atMs: at('2026-12-22T14:20:00Z') });
    expect(scene?.lines).toEqual([{ speaker: 'Ember', text: 'Good day.' }, { speaker: 'Rook', text: 'Is it?' }, { speaker: 'Ember', text: 'It is.' }]);
    const ticker = chronicleEntries([hour('2026-12-22T14')], at('2026-12-22T14:10:00Z'), nameOf)[0];
    expect(ticker).toMatchObject({ kind: 'ticker', title: 'Ember mends the well.', lines: [] });
  });

  it('carries the real news behind a scene or an item, and none where the hour gives none (D-074)', () => {
    const told = hour('2026-12-22T14');
    told.scenes = told.scenes.map((scene) => ({ ...scene, about: 'A lab shows a new model.' }));
    told.ticker = told.ticker.map((item, index) => (index === 0 ? { ...item, about: 'A model learns to read maps.' } : item));
    const entries = chronicleEntries([told], at('2026-12-22T14:59:00Z'), nameOf);
    expect(entries.map((entry) => [entry.title, entry.about])).toEqual([
      ['Rook sells a map.', null],
      ['Ember and Rook', 'A lab shows a new model.'],
      ['Ember mends the well.', 'A model learns to read maps.'],
    ]);
  });

  it('orders entries of the same instant the same way every time', () => {
    const twin = hour('2026-12-22T14');
    twin.ticker = [{ id: 'b'.repeat(16), atMinute: 5, kind: 'x', text: 'B', placeId: null, citizenIds: [] }, { id: 'a'.repeat(16), atMinute: 5, kind: 'x', text: 'A', placeId: null, citizenIds: [] }];
    twin.scenes = [];
    expect(chronicleEntries([twin], at('2026-12-22T14:10:00Z'), nameOf).map((entry) => entry.title)).toEqual(['A', 'B']);
  });
});

describe('the Chronicle on the page (S7.23, S7.31, 10.12)', () => {
  const entry = (id: string, minute: number, over: Partial<ChronicleEntry> = {}): ChronicleEntry => ({ id, kind: 'ticker', hourId: '2026-12-22T14', minute, atMs: at('2026-12-22T14:00:00Z') + minute * 60_000, title: `Entry ${id}`, lines: [], about: null, placeId: null, citizenIds: [], ...over });
  const shown = (list: HTMLElement): (string | undefined)[] => [...list.querySelectorAll<HTMLElement>('[data-entry]')].map((item) => item.dataset.entry);

  it('says so when nothing has been told', () => {
    const list = el('ol');
    expect(new ChronicleView(list, () => undefined).render([])).toBe(0);
    expect(list.textContent).toBe('Nothing has been told yet today.');
  });

  it('shows each entry with its time, and its lines under it', () => {
    const list = el('ol');
    new ChronicleView(list, () => undefined).render([entry('s', 20, { kind: 'scene', title: 'Ember and Rook', lines: [{ speaker: 'Ember', text: 'Good day.' }] }), entry('t', 5)]);
    const [scene, ticker] = [...list.children];
    expect(scene?.querySelector('time')?.textContent).toBe('14:20');
    expect(scene?.querySelector('.entry-title')?.textContent).toBe('Ember and Rook');
    expect(scene?.querySelector('.entry-lines li')?.textContent).toBe('Ember: Good day.');
    expect(scene?.className).toBe('entry entry-scene');
    expect(ticker?.querySelector('.entry-lines')).toBeNull();
    // The button is named by the words on it: the time and the title, as a visitor sees them.
    expect(ticker?.querySelector('button')?.hasAttribute('aria-label')).toBe(false);
    expect(ticker?.querySelector('button')?.title).toBe('Show it in the village');
  });

  it('says what news an entry follows from, under its title and outside its button (D-074)', () => {
    const list = el('ol');
    new ChronicleView(list, () => undefined).render([entry('s', 20, { kind: 'scene', title: 'Ember and Rook', lines: [{ speaker: 'Ember', text: 'Good day.' }], about: 'A lab shows a new model.' }), entry('t', 5)]);
    const [scene, ticker] = [...list.children];
    expect(scene?.querySelector('.entry-about')?.textContent).toBe('In the news: A lab shows a new model.');
    expect(scene?.querySelector('button .entry-about')).toBeNull();
    // It comes after the title and before the lines.
    expect([...(scene?.children ?? [])].map((child) => child.className)).toEqual(['entry-pick', 'entry-about', 'entry-lines']);
    expect(ticker?.querySelector('.entry-about')).toBeNull();
  });

  it('adds only what is new at the top, so a screen reader hears each entry once', () => {
    const list = el('ol');
    const view = new ChronicleView(list, () => undefined);
    view.render([entry('b', 10), entry('a', 5)]);
    const kept = list.querySelector('[data-entry="a"]');
    expect(view.render([entry('d', 20), entry('c', 15), entry('b', 10), entry('a', 5)])).toBe(2);
    expect(shown(list)).toEqual(['d', 'c', 'b', 'a']);
    // What was there was not written again: it is the same element.
    expect(list.querySelector('[data-entry="a"]')).toBe(kept);
    // The same entries again change nothing.
    expect(view.render([entry('d', 20), entry('c', 15), entry('b', 10), entry('a', 5)])).toBe(0);
    expect(list.querySelector('[data-entry="a"]')).toBe(kept);
  });

  it('writes the list afresh when the story is another one', () => {
    const list = el('ol');
    const view = new ChronicleView(list, () => undefined);
    view.render([entry('b', 10), entry('a', 5)]);
    // A move back in time: fewer entries.
    expect(view.render([entry('a', 5)])).toBe(0);
    expect(shown(list)).toEqual(['a']);
    // Another day altogether.
    expect(view.render([entry('z', 30), entry('y', 20)])).toBe(0);
    expect(shown(list)).toEqual(['z', 'y']);
    expect(view.render([])).toBe(0);
    expect(list.textContent).toBe('Nothing has been told yet today.');
  });

  it(`keeps no more than ${String(CHRONICLE_SHOWN)} entries on the page`, () => {
    const list = el('ol');
    const view = new ChronicleView(list, () => undefined);
    const many = Array.from({ length: CHRONICLE_SHOWN + 10 }, (_unused, index) => entry(`e${String(index)}`, index)).reverse();
    view.render(many.slice(5));
    expect(list.children).toHaveLength(CHRONICLE_SHOWN);
    view.render(many);
    expect(list.children).toHaveLength(CHRONICLE_SHOWN);
    expect(shown(list)[0]).toBe(`e${String(CHRONICLE_SHOWN + 9)}`);
  });

  it('tells which entry was chosen', () => {
    const list = el('ol');
    const picked: string[] = [];
    new ChronicleView(list, (chosen) => picked.push(chosen.id)).render([entry('b', 10), entry('a', 5)]);
    list.querySelectorAll('button')[1]?.click();
    expect(picked).toEqual(['a']);
  });

  it('renders a line that is markup as the text it is, and runs nothing', () => {
    const list = el('ol');
    const attack = '<script>alert(1)</script>';
    new ChronicleView(list, () => undefined).render([entry('s', 20, { kind: 'scene', title: attack, lines: [{ speaker: attack, text: attack }], about: attack })]);
    expect(list.querySelector('script')).toBeNull();
    expect(list.querySelector('.entry-about')?.textContent).toBe(`In the news: ${attack}`);
    expect(list.querySelector('.line')?.textContent).toBe(attack);
    expect(list.querySelector('.entry-title')?.textContent).toBe(attack);
  });
});
