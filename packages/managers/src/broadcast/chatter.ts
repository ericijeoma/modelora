/**
 * Small talk (D-067): the line a citizen says during an action that is not part of a told scene,
 * written from `rules/templates.json` `chatter` when the hour is published. Nothing is stored: the
 * same action gives the same line every time it is published.
 *
 * Each action takes, by its id, one of four kinds of line, and its verb's own line whenever that
 * kind does not fit: the weather, in rain, snow or fog, outdoors or under a roof; its partner, a
 * rival or a friend; gossip about the latest news it has heard of someone else; or its verb.
 */
import type { Citizen, NewsItem, Rules, StoredEvent, VillageState } from '@modelora/contracts';
import { BOUNDS } from '@modelora/contracts';

import { fillSlots } from '../telling.ts';
import type { Teller } from '../telling.ts';

type ActionEvent = Extract<StoredEvent, { type: 'action.performed' }>;
type Lines = readonly string[];

/** The actions after which gossip is passed on. */
const GOSSIP_VERBS = new Set(['talk', 'visit', 'rest', 'work', 'trade', 'celebrate']);
const KINDS = ['weather', 'partner', 'gossip', 'verb'] as const;

/** A number from an action's id that the caption does not use (it reads the first 8 digits). */
export function chatterSeed(actionId: string): number {
  return Number.parseInt(actionId.slice(8, 16), 16);
}

/** The places open to the sky (`form: ground`): every other place, and every home, has a roof. */
export function outdoorPlaces(rules: Rules): ReadonlySet<string> {
  return new Set(rules.map.places.filter((place) => place.form === 'ground').map((place) => place.id));
}

function weatherLines(rules: Rules, state: VillageState, outdoors: boolean): Lines | null {
  const { weather } = state;
  if (weather !== 'rain' && weather !== 'snow' && weather !== 'fog') return null;
  return rules.templates.chatter.weather[weather][outdoors ? 'outdoors' : 'indoors'];
}

function partnerLines(rules: Rules, citizen: Citizen | undefined, partnerId: string | null): Lines | null {
  const label = partnerId === null ? undefined : citizen?.relationships[partnerId]?.label;
  if (label === 'rival' || label === 'enemy') return rules.templates.chatter.partners.rival;
  if (label === 'friend' || label === 'close_friend') return rules.templates.chatter.partners.friend;
  return null;
}

/** The latest news the citizen has heard about someone else, when it is good or bad. */
export function gossipOf(citizen: Citizen | undefined, state: VillageState): NewsItem | null {
  const latest = citizen?.knowledge.at(-1);
  const item = latest === undefined ? undefined : state.news[latest];
  if (item === undefined || item.subjectId === citizen?.id || item.valence === 0) return null;
  return item;
}

function gossipLines(rules: Rules, item: NewsItem | null, verb: string): Lines | null {
  if (item === null || !GOSSIP_VERBS.has(verb)) return null;
  return item.valence > 0 ? rules.templates.chatter.gossip.good : rules.templates.chatter.gossip.bad;
}

/** What the citizen of `event` says during it; undefined when the action is part of a told scene. */
export function chatterOf(input: { event: ActionEvent; state: VillageState; rules: Rules; names: Teller; told: boolean; outdoors: boolean }): string | undefined {
  if (input.told) return undefined;
  const { event, state, rules, names } = input;
  const { payload } = event;
  const citizen = state.citizens[payload.citizenId];
  const heard = gossipOf(citizen, state);
  const seed = chatterSeed(event.id);
  // The kinds that may not fit this action; its verb's lines always do.
  const fitting: Record<Exclude<(typeof KINDS)[number], 'verb'>, Lines | null> = {
    weather: weatherLines(rules, state, input.outdoors),
    partner: partnerLines(rules, citizen, payload.partnerId),
    gossip: gossipLines(rules, heard, payload.verb),
  };
  const kind = KINDS[seed % KINDS.length] ?? 'verb';
  const lines = (kind === 'verb' ? null : fitting[kind]) ?? rules.templates.chatter.verbs[payload.verb];
  const template = lines[Math.floor(seed / KINDS.length) % lines.length] ?? '';
  const actor = names.nameOf(payload.citizenId);
  return fillSlots(template, {
    actor,
    name: actor,
    partner: names.nameOf(payload.partnerId),
    place: names.placeName(payload.placeId),
    subject: heard === null ? 'someone' : names.nameOf(heard.subjectId),
    house: 'a house',
    summary: 'something happened',
    day: '1',
    count: '1',
  }).slice(0, BOUNDS.lineChars);
}
