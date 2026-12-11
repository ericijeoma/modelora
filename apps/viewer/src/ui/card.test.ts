// S7.15: the citizen card shows every field of Section 10.8.
import type { PublishedCitizenProfile } from '@modelora/contracts/published';
import { describe, expect, it } from 'vitest';

import { CARD_EVENTS, citizenCard, emotionText } from './card.ts';

function profile(over: Partial<PublishedCitizenProfile> = {}): PublishedCitizenProfile {
  return {
    id: 'oak.ember.1',
    name: 'Ember',
    houseId: 'oak',
    houseName: 'House Oak',
    job: 'builder',
    status: 'alive',
    residence: 'town',
    bornHour: '2026-12-11T00',
    diedHour: null,
    ageDays: 12,
    faculties: [{ faculty: 'seeing', level: 2 }, { faculty: 'remembering', level: 3 }],
    standing: { skill: 71.6, wealth: 40, fame: 12 },
    dominantEmotion: 'pride',
    emotionStrength: 64.2,
    ambition: { kind: 'master_the_craft', progress: 35 },
    family: { parentId: null, heirIds: [], siblingIds: [] },
    relationships: [
      { citizenId: 'oak.ash.1', name: 'Ash', label: 'friend', affinity: 62 },
      { citizenId: 'elm.rook.1', name: 'Rook', label: 'rival', affinity: -48.4 },
      { citizenId: 'elm.wren.1', name: 'Wren', label: 'mentor', affinity: 30 },
    ],
    biography: 'A builder.',
    events: Array.from({ length: 7 }, (_unused, index) => ({ id: String(index).repeat(16), hourId: `2026-12-22T${String(14 - index).padStart(2, '0')}`, kind: 'work', text: `Event ${String(index)}` })),
    ...over,
  };
}

const fieldOf = (card: HTMLElement, name: string): HTMLElement | null => card.querySelector<HTMLElement>(`[data-field="${name}"]`);

describe('the citizen card (S7.15, 10.8)', () => {
  it('shows every field of Section 10.8', () => {
    const card = citizenCard(profile(), { following: false, onFollow: () => undefined });
    for (const name of ['name', 'house', 'job', 'age', 'faculties', 'standing', 'emotion', 'ambition', 'relationships', 'events', 'follow']) expect(fieldOf(card, name), name).not.toBeNull();
    expect(card.dataset.citizen).toBe('oak.ember.1');
    expect(fieldOf(card, 'name')?.textContent).toBe('Ember');
    expect(fieldOf(card, 'house')?.querySelector('dd')?.textContent).toBe('House Oak');
    expect(fieldOf(card, 'job')?.querySelector('dd')?.textContent).toBe('Builder');
    expect(fieldOf(card, 'age')?.querySelector('dd')?.textContent).toBe('12 town days');
    expect(fieldOf(card, 'faculties')?.querySelector('dd')?.textContent).toBe('seeing (skilled), remembering (master)');
    expect(fieldOf(card, 'emotion')?.querySelector('dd')?.textContent).toBe('Pride (64 of 100)');
    expect(fieldOf(card, 'ambition')?.querySelector('dd')?.textContent).toBe('Master the craft ');
    expect(fieldOf(card, 'ambition')?.querySelector('[role="meter"]')?.getAttribute('aria-valuenow')).toBe('35');
  });

  it('draws the three standing bars', () => {
    const bars = [...(fieldOf(citizenCard(profile(), { following: false, onFollow: () => undefined }), 'standing')?.querySelectorAll('[role="meter"]') ?? [])];
    expect(bars.map((bar) => bar.getAttribute('aria-label'))).toEqual(['Skill 72 of 100', 'Wealth 40 of 100', 'Fame 12 of 100']);
  });

  it('lists the top 3 relationships and the last 5 notable events', () => {
    const card = citizenCard(profile(), { following: false, onFollow: () => undefined });
    expect([...(fieldOf(card, 'relationships')?.querySelectorAll('li') ?? [])].map((item) => item.textContent)).toEqual(['Ash: friend (+62)', 'Rook: rival (-48)', 'Wren: mentor (+30)']);
    const events = [...(fieldOf(card, 'events')?.querySelectorAll('li') ?? [])].map((item) => item.textContent);
    expect(events).toHaveLength(CARD_EVENTS);
    expect(events[0]).toBe('12-22 14:00 Event 0');
    expect(events[4]).toBe('12-22 10:00 Event 4');
  });

  it('has a Follow button that says whether it is following', () => {
    let pressed = 0;
    const off = fieldOf(citizenCard(profile(), { following: false, onFollow: () => { pressed += 1; } }), 'follow');
    expect([off?.tagName, off?.textContent, off?.getAttribute('aria-pressed')]).toEqual(['BUTTON', 'Follow', 'false']);
    off?.click();
    expect(pressed).toBe(1);
    const on = fieldOf(citizenCard(profile(), { following: true, onFollow: () => undefined }), 'follow');
    expect([on?.textContent, on?.getAttribute('aria-pressed')]).toEqual(['Stop following', 'true']);
  });

  it('says so when there is nothing to show', () => {
    const card = citizenCard(profile({ job: null, ageDays: 1, faculties: [], ambition: null, relationships: [], events: [], dominantEmotion: null, emotionStrength: 0 }), { following: false, onFollow: () => undefined });
    const said = (name: string): string | null | undefined => fieldOf(card, name)?.querySelector('dd')?.textContent;
    expect([said('job'), said('age'), said('faculties'), said('emotion'), said('ambition'), said('relationships'), said('events')]).toEqual(['None', '1 town day', 'None yet', 'Indifferent', 'None', 'Nobody yet', 'Nothing of note yet']);
  });

  it('says when a citizen is ill, has died, or lives on the outskirts', () => {
    const job = (over: Partial<PublishedCitizenProfile>): string | null | undefined => fieldOf(citizenCard(profile(over), { following: false, onFollow: () => undefined }), 'job')?.querySelector('dd')?.textContent;
    expect(job({ status: 'ill' })).toBe('Builder · is ill');
    expect(job({ status: 'dead' })).toBe('Builder · has died');
    expect(job({ residence: 'outskirts' })).toBe('Builder · lives on the outskirts');
  });

  it('calls an emotion below 30 indifference', () => {
    expect(emotionText({ dominantEmotion: 'anger', emotionStrength: 29.9 })).toBe('Indifferent');
    expect(emotionText({ dominantEmotion: 'anger', emotionStrength: 30 })).toBe('Anger (30 of 100)');
    expect(emotionText({ dominantEmotion: null, emotionStrength: 90 })).toBe('Indifferent');
  });

  it('shows a name that is markup as the text it is', () => {
    const card = citizenCard(profile({ name: '<script>alert(1)</script>', events: [{ id: 'a'.repeat(16), hourId: '2026-12-22T14', kind: 'x', text: '<img src=x onerror=alert(1)>' }] }), { following: false, onFollow: () => undefined });
    expect(fieldOf(card, 'name')?.textContent).toBe('<script>alert(1)</script>');
    expect(card.querySelector('script, img')).toBeNull();
  });
});
