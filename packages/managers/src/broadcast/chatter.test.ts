import type { Citizen, NewsItem, StoredEvent, VillageState } from '@modelora/contracts';
import { BOUNDS } from '@modelora/contracts';
import { filterLine } from '@modelora/engines';
import { SAMPLE_HOUR, sampleActionEvent, sampleCitizen, sampleHash, sampleState, shippedRules } from '@modelora/testkit';
import { describe, expect, it } from 'vitest';

import { Teller } from '../telling.ts';
import { chatterOf, chatterSeed, gossipOf, outdoorPlaces } from './chatter.ts';

const rules = shippedRules();
const { chatter } = rules.templates;
const EMBER = 'oakhouse.ember.2';
const FLINT = 'oakhouse.flint.1';
const SUBJECT = 'windmere.heron.1';

type Action = Extract<StoredEvent, { type: 'action.performed' }>;

/** An action id whose small-talk seed is `seed`: kind `seed % 4`, template `floor(seed / 4)`. */
const idWithSeed = (seed: number): string => `${'0'.repeat(8)}${seed.toString(16).padStart(8, '0')}${'0'.repeat(48)}`;
const WEATHER = 0;
const PARTNER = 1;
const GOSSIP = 2;
const VERB = 3;

function act(seed: number, payload: Partial<Action['payload']> = {}): Action {
  const sample = sampleActionEvent();
  return { ...sample, id: idWithSeed(seed), seq: 1, payload: { ...sample.payload, citizenId: EMBER, verb: 'talk', partnerId: FLINT, placeId: 'square', ...payload } };
}

function news(overrides: Partial<NewsItem> = {}): NewsItem {
  return { signalId: sampleHash(0x7a), eventId: sampleHash(0x7b), kind: 'praise', subjectId: SUBJECT, houseId: 'windmere', valence: 0.8, loudness: 5, heard: 5, summary: 'Heron built a fine roof.', applyAt: SAMPLE_HOUR, ...overrides };
}

/** The village with Ember, Flint and Heron, Ember's view of Flint, and what Ember last heard. */
function village(options: { weather?: VillageState['weather']; label?: Citizen['relationships'][string]['label']; heard?: NewsItem | null } = {}): VillageState {
  const base = sampleState();
  const heard = options.heard ?? null;
  const ember = sampleCitizen({
    id: EMBER,
    displayName: 'Ember',
    relationships: options.label === undefined ? {} : { [FLINT]: { affinity: 0, trust: 0, label: options.label, met: true } },
    knowledge: heard === null ? [] : [heard.signalId],
  });
  const citizens = { ...base.citizens, [EMBER]: ember, [FLINT]: sampleCitizen({ id: FLINT, displayName: 'Flint' }), [SUBJECT]: sampleCitizen({ id: SUBJECT, displayName: 'Heron' }) };
  return { ...base, weather: options.weather ?? 'clear', citizens, news: heard === null ? {} : { [heard.signalId]: heard } };
}

function say(event: Action, state: VillageState, extra: { told?: boolean; outdoors?: boolean } = {}): string | undefined {
  return chatterOf({ event, state, rules, names: new Teller(rules, state), told: extra.told ?? false, outdoors: extra.outdoors ?? true });
}

describe('small talk (D-067)', () => {
  it('reads its seed from the part of the id the caption does not use', () => {
    expect(chatterSeed(idWithSeed(0x1234))).toBe(0x1234);
    expect(chatterSeed(`ffffffff${idWithSeed(7).slice(8)}`)).toBe(7);
  });

  it('says nothing during an action that is part of a told scene: its lines are there', () => {
    expect(say(act(VERB), village(), { told: true })).toBeUndefined();
  });

  it('says the same line for the same action, every time it is published', () => {
    const state = village({ weather: 'rain', label: 'rival', heard: news() });
    for (const seed of [0, 1, 2, 3, 17, 4242]) expect(say(act(seed), state)).toBe(say(act(seed), state));
  });

  it('speaks of the rain outdoors, and of being out of it under a roof', () => {
    const wet = village({ weather: 'rain' });
    expect(say(act(WEATHER), wet, { outdoors: true })).toBe(chatter.weather.rain.outdoors[0]);
    expect(say(act(WEATHER + 4), wet, { outdoors: false })).toBe(chatter.weather.rain.indoors[1]);
    expect(say(act(WEATHER), village({ weather: 'snow' }))).toBe(chatter.weather.snow.outdoors[0]);
    expect(say(act(WEATHER), village({ weather: 'fog' }), { outdoors: false })).toBe(chatter.weather.fog.indoors[0]);
  });

  it('says its verb\'s line on a clear or cloudy day, when the weather is no talking point', () => {
    expect(say(act(WEATHER), village({ weather: 'clear' }))).toBe((chatter.verbs.talk[0] ?? '').replace('{partner}', 'Flint'));
    expect(say(act(WEATHER), village({ weather: 'cloudy' }))).toBe((chatter.verbs.talk[0] ?? '').replace('{partner}', 'Flint'));
  });

  it('needles a rival or an enemy, warms to a friend, and is plain with anyone else', () => {
    expect(say(act(PARTNER), village({ label: 'rival' }))).toBe((chatter.partners.rival[0] ?? '').replace('{partner}', 'Flint'));
    expect(say(act(PARTNER), village({ label: 'enemy' }))).toBe((chatter.partners.rival[0] ?? '').replace('{partner}', 'Flint'));
    expect(say(act(PARTNER), village({ label: 'close_friend' }))).toBe((chatter.partners.friend[0] ?? '').replace('{partner}', 'Flint'));
    expect(say(act(PARTNER), village({ label: 'stranger' }))).toBe((chatter.verbs.talk[0] ?? '').replace('{partner}', 'Flint'));
    expect(say(act(PARTNER, { partnerId: null }), village({ label: 'rival' }))).toBe((chatter.verbs.talk[0] ?? '').replace('{partner}', 'someone'));
  });

  it('passes on good or bad news about someone else, by name', () => {
    expect(say(act(GOSSIP), village({ heard: news({ valence: 0.8 }) }))).toBe((chatter.gossip.good[0] ?? '').replace('{subject}', 'Heron'));
    expect(say(act(GOSSIP), village({ heard: news({ valence: -0.6, kind: 'criticism' }) }))).toBe((chatter.gossip.bad[0] ?? '').replace('{subject}', 'Heron'));
  });

  it('does not gossip about itself, about news that is neither good nor bad, or while it does something else', () => {
    const plainTalk = (chatter.verbs.talk[0] ?? '').replace('{partner}', 'Flint');
    expect(say(act(GOSSIP), village({ heard: news({ subjectId: EMBER }) }))).toBe(plainTalk);
    expect(say(act(GOSSIP), village({ heard: news({ valence: 0 }) }))).toBe(plainTalk);
    expect(say(act(GOSSIP), village())).toBe(plainTalk);
    expect(say(act(GOSSIP, { verb: 'study', partnerId: null }), village({ heard: news() }))).toBe(chatter.verbs.study[0]);
  });

  it('takes the gossip from the latest news the citizen has heard', () => {
    const state = village({ heard: news() });
    expect(gossipOf(state.citizens[EMBER], state)?.subjectId).toBe(SUBJECT);
    expect(gossipOf(undefined, state)).toBeNull();
  });

  it('says its verb\'s lines in turn, by the action\'s id', () => {
    const state = village();
    const seen = chatter.verbs.work.map((_line, index) => say(act(VERB + 4 * index, { verb: 'work', partnerId: null }), state));
    expect(seen).toEqual(chatter.verbs.work);
  });

  it('knows which places are open to the sky: the square and the market, not the tavern or a home', () => {
    const outdoors = outdoorPlaces(rules);
    expect(outdoors.has('square')).toBe(true);
    expect(outdoors.has('market')).toBe(true);
    expect(outdoors.has('tavern')).toBe(false);
    expect(outdoors.has('oakhouse-home-1')).toBe(false);
  });
});

describe('the small-talk templates', () => {
  const every = [
    ...Object.values(chatter.verbs).flat(),
    ...Object.values(chatter.weather).flatMap((sides) => [...sides.outdoors, ...sides.indoors]),
    ...chatter.partners.rival,
    ...chatter.partners.friend,
    ...chatter.gossip.good,
    ...chatter.gossip.bad,
  ];

  it('pass the filter that every model line must pass, with names filled in, and fit a bubble', () => {
    for (const template of every) {
      const filled = template.replaceAll('{partner}', 'Claude Opus 5.5').replaceAll('{place}', 'the market').replaceAll('{subject}', 'GPT-6.3 Astra');
      expect(filled, template).not.toMatch(/[{}]/);
      expect(filled.length, template).toBeLessThanOrEqual(BOUNDS.lineChars);
      expect(filterLine(filled, rules.safety), template).toEqual({ ok: true, text: filled });
    }
  });

  it('would be caught by that filter if one held a link or markup: the check above can fail', () => {
    expect(filterLine('Visit example.com for more', rules.safety).ok).toBe(false);
    expect(filterLine('A <b>bold</b> claim', rules.safety).ok).toBe(false);
  });

  it('use only names, places and subjects, never the actor\'s own name', () => {
    for (const template of every) expect(template, template).not.toMatch(/\{(actor|name|house|summary|day|count)\}/);
  });
});
