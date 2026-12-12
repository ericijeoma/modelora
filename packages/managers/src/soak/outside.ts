/**
 * The made-up outside world of the soak (MODELORA.md 11.5): a seeded generator of synthetic news.
 */
import { addDays, addHours, dateOfHour, hourOfDay, hoursBetween } from '@modelora/contracts';
import type { Citizen, DateId, HourId, ModelPortrait, Rules, Signal, SignalKind, VillageState } from '@modelora/contracts';
import { compareText, createRandom, hashValue } from '@modelora/utilities';
import type { Random } from '@modelora/utilities';

const MAKERS = ['amberfield', 'brookmoor', 'copperfen', 'dunmere', 'elmstead', 'foxhollow', 'greywater', 'hollin', 'ironvale', 'juniper-row'] as const;
const FOUNDING_MAKERS = 8;
const NAME_HEADS = ['al', 'bri', 'cor', 'del', 'el', 'fen', 'gal', 'hes', 'il', 'jor', 'kes', 'lun', 'mar', 'nev', 'or', 'pel', 'quin', 'ros', 'sel', 'tam'] as const;
const NAME_TAILS = ['a', 'an', 'ard', 'eth', 'ia', 'in', 'is', 'on', 'or', 'ra', 'ric', 'wyn'] as const;

const titled = (word: string): string => `${word.charAt(0).toUpperCase()}${word.slice(1)}`;

/** How often each thing happens, as a chance per hour. */
export const RATES = {
  chatter: 3 / 24,
  loud: 1 / 72,
  houseNews: 1 / 96,
  contest: 1 / 96,
  outage: 1 / 240,
  feature: 1 / 360,
  price: 1 / 240,
  newcomer: 1 / 240,
  retirement: 1 / 420,
  rumor: 1 / 720,
  alliance: 1 / 1080,
  scandal: 1 / 1440,
  scare: 1 / 400,
} as const;
export type Rates = Record<keyof typeof RATES, number>;

/** The first hour of the made-up year. */
export const FIRST_HOUR: HourId = '2027-01-01T00';
const HOURS_PER_WEEK = 168;

/** How the two kinds of talk about a citizen go: the chance it is kind, how loud and how strongly felt it is, and what is said. */
type Talk = { kindly: number; loudness: readonly [number, number]; valence: readonly [number, number]; praise: string; criticism: string };
const TALK: Record<'chatter' | 'loud', Talk> = {
  chatter: { kindly: 0.7, loudness: [2, 5], valence: [0.3, 0.6], praise: 'is spoken of kindly.', criticism: 'is grumbled about.' },
  loud: { kindly: 0.5, loudness: [6, 9.5], valence: [0.6, 1], praise: 'is the talk of everyone.', criticism: 'is loudly blamed.' },
};

/** One hour of the outside world as its happenings see it: the living and the houses by id, and how to speak of someone. */
type Hour = {
  hourId: HourId;
  random: Random;
  living: Citizen[];
  houses: string[];
  /** Someone among the living, drawn at random. */
  someone: () => Citizen;
  /** A signal about a citizen, with their portrait. */
  say: (kind: SignalKind, citizen: Citizen, loudness: number, valence: number, words: string, data?: Signal['data']) => Signal;
};

/** What the generator reads of the rules: the capabilities there are, and how loud data signals start. */
export type OutsideRules = Pick<Rules, 'features' | 'rulebook'>;

/**
 * The outside world of the soak: makers, their models, and a year of made-up news about them.
 * Everything comes from the seed, and each hour's news from the hour and the village as it stands.
 */
export class OutsideWorld {
  readonly #rules: OutsideRules;
  readonly #random: Random;
  readonly #rates: Rates;
  /** Every model ever listed, by citizen id. */
  readonly portraits = new Map<string, ModelPortrait>();
  readonly #later = new Map<HourId, ((state: VillageState, hourId: HourId) => Signal[])[]>();
  #lines = 0;
  #signals = 0;

  constructor(rules: OutsideRules, seed: string, rates: Partial<Rates> = {}) {
    this.#rules = rules;
    this.#random = createRandom(seed).fork('outside');
    this.#rates = { ...RATES, ...rates };
  }

  /** A new model of a house: the first of a new line, or the next generation of a line the village knows. */
  model(houseId: string, random: Random, parent: ModelPortrait | null): ModelPortrait {
    const line = parent === null ? this.#newLine() : (parent.lineId.split('.').at(-1) ?? 'line');
    const generation = parent === null ? '1' : String(Number(parent.generation) + 1);
    const capabilities = ['base:chat', ...this.#rules.features.rows.flatMap((row) => (row.capability !== null && row.capability !== 'base:chat' && random.chance(0.3) ? [row.capability] : []))];
    const portrait: ModelPortrait = {
      id: `${houseId}.${line}.${generation}`,
      houseId,
      houseName: houseId.split('-').map(titled).join(' '),
      lineId: `${houseId}.${line}`,
      generation,
      displayName: `${titled(line)} ${generation}`,
      parentId: parent?.id ?? null,
      capabilities: [...new Set(capabilities)].sort(compareText),
      contextLength: random.pick([64_000, 128_000, 200_000, 1_000_000]),
      priceLevel: random.int(5, 95),
      createdAt: 1_790_000_000 + this.portraits.size,
    };
    this.portraits.set(portrait.id, portrait);
    return portrait;
  }

  #newLine(): string {
    const index = this.#lines;
    this.#lines += 1;
    const name = `${NAME_HEADS[index % NAME_HEADS.length] ?? 'al'}${NAME_TAILS[Math.floor(index / NAME_HEADS.length) % NAME_TAILS.length] ?? 'a'}`;
    const round = Math.floor(index / (NAME_HEADS.length * NAME_TAILS.length));
    return round === 0 ? name : `${name}-${String(round + 1)}`;
  }

  /** The founding cast, most talked-about first. */
  cast(size: number): ModelPortrait[] {
    const random = this.#random.fork('cast');
    return Array.from({ length: size }, (_unused, index) => this.model(MAKERS[index % FOUNDING_MAKERS] ?? MAKERS[0], random, null));
  }

  #signal(hourId: HourId, kind: SignalKind, subject: { id: string; houseId: string | null }, loudness: number, valence: number, summary: string, data: Signal['data'] = {}): Signal {
    this.#signals += 1;
    return {
      id: hashValue(['soak', this.#signals]),
      kind,
      subjectId: subject.id,
      houseId: subject.houseId,
      valence: Math.round(valence * 100) / 100,
      loudness: Math.round(Math.min(10, Math.max(0, loudness)) * 100) / 100,
      previousLoudness: 0,
      revision: 0,
      summary,
      feedItemIds: [],
      evidence: { domains: [], points: 0 },
      observedHour: hourId,
      data,
    };
  }

  #at(hourId: HourId, make: (state: VillageState, hourId: HourId) => Signal[]): void {
    this.#later.set(hourId, [...(this.#later.get(hourId) ?? []), make]);
  }

  /** What earlier news set in motion and falls due this hour: a follow-up, a retirement carried out, the next blow of a scandal. */
  due(hourId: HourId, state: VillageState): Signal[] {
    const signals = (this.#later.get(hourId) ?? []).flatMap((make) => make(state, hourId));
    this.#later.delete(hourId);
    return signals;
  }

  /** What the outside world says in one hour, given the village as it is: what falls due, then what is new. */
  signalsFor(hourId: HourId, state: VillageState): Signal[] {
    const random = this.#random.fork(hourId);
    const living = Object.values(state.citizens)
      .filter((citizen) => citizen.status !== 'dead')
      .sort((a, b) => (a.id < b.id ? -1 : 1));
    const signals = this.due(hourId, state);
    if (living.length === 0) return signals;
    const hour: Hour = {
      hourId,
      random,
      living,
      houses: Object.keys(state.houses).sort(compareText),
      someone: () => random.pick(living),
      say: (kind, citizen, loudness, valence, words, data = {}) => this.#signal(hourId, kind, citizen, loudness, valence, `${citizen.displayName} ${words}`, { portrait: this.portraits.get(citizen.id), ...data }),
    };
    // Each happening draws from the hour's randomness in turn: their order is part of the seed's year.
    return [
      ...signals,
      ...this.#talk(hour, 'chatter'),
      ...this.#talk(hour, 'loud'),
      ...this.#houseNews(hour),
      ...this.#contest(hour),
      ...this.#outage(hour),
      ...this.#feature(hour),
      ...this.#price(hour),
      ...this.#newcomer(hour),
      ...this.#retirement(hour),
      ...this.#rumor(hour),
      ...this.#alliance(hour),
      ...this.#scare(hour),
      ...this.#scandal(hour),
    ];
  }

  /** Someone is talked about, kindly or not. */
  #talk(hour: Hour, kind: keyof typeof TALK): Signal[] {
    const { random } = hour;
    if (!random.chance(this.#rates[kind])) return [];
    const talk = TALK[kind];
    const good = random.chance(talk.kindly);
    return [hour.say(good ? 'praise' : 'criticism', hour.someone(), random.float(...talk.loudness), (good ? 1 : -1) * random.float(...talk.valence), good ? talk.praise : talk.criticism)];
  }

  #houseNews({ hourId, random, houses }: Hour): Signal[] {
    if (!random.chance(this.#rates.houseNews)) return [];
    const good = random.chance(0.5);
    const houseId = random.pick(houses);
    return [this.#signal(hourId, good ? 'house_good_news' : 'house_bad_news', { id: houseId, houseId }, random.float(4, 8), (good ? 1 : -1) * random.float(0.5, 0.9), good ? 'Good fortune for the house.' : 'Hard times for the house.')];
  }

  /** Two citizens, of one job when there are rivals, meet in a contest: one wins, one loses. */
  #contest(hour: Hour): Signal[] {
    const { random, living } = hour;
    if (!random.chance(this.#rates.contest) || living.length <= 1) return [];
    const first = hour.someone();
    const rivals = living.filter((citizen) => citizen.id !== first.id && citizen.job === first.job);
    const second = random.pick(rivals.length > 0 ? rivals : living.filter((citizen) => citizen.id !== first.id));
    const loudness = random.float(4, 7);
    return [
      hour.say('contest_win', first, loudness, 0.7, `beat ${second.displayName} in a contest.`, { otherId: second.id }),
      hour.say('contest_loss', second, loudness, -0.6, `lost a contest to ${first.displayName}.`, { otherId: first.id }),
    ];
  }

  #outage(hour: Hour): Signal[] {
    const { random } = hour;
    return random.chance(this.#rates.outage) ? [hour.say('outage', hour.someone(), random.float(3, 6), -0.5, 'is under the weather today.')] : [];
  }

  /** Someone learns a capability they did not have. */
  #feature(hour: Hour): Signal[] {
    const { random } = hour;
    if (!random.chance(this.#rates.feature)) return [];
    const citizen = hour.someone();
    const portrait = this.portraits.get(citizen.id);
    if (portrait === undefined) return [];
    const missing = this.#rules.features.rows.flatMap((row) => (row.capability !== null && !portrait.capabilities.includes(row.capability) ? [row.capability] : []));
    if (missing.length === 0) return [];
    const capability = random.pick(missing);
    const updated = { ...portrait, capabilities: [...portrait.capabilities, capability].sort(compareText) };
    this.portraits.set(citizen.id, updated);
    return [this.#signal(hour.hourId, 'feature_gained', citizen, this.#rules.rulebook.signals.feature_gained.baseLoudness ?? 2, 0.6, `${citizen.displayName} has learned something new.`, { featureKeyword: capability, portrait: updated })];
  }

  /** Someone's price is cut or raised. */
  #price(hour: Hour): Signal[] {
    const { random } = hour;
    if (!random.chance(this.#rates.price)) return [];
    const citizen = hour.someone();
    const portrait = this.portraits.get(citizen.id);
    if (portrait === undefined) return [];
    const cut = random.chance(0.5);
    const priceLevel = Math.round(Math.min(100, Math.max(0, portrait.priceLevel + (cut ? -1 : 1) * random.float(8, 30))));
    if (priceLevel === portrait.priceLevel) return [];
    const updated = { ...portrait, priceLevel };
    this.portraits.set(citizen.id, updated);
    const kind = priceLevel < portrait.priceLevel ? 'price_cut' : 'price_rise';
    return [this.#signal(hour.hourId, kind, citizen, this.#rules.rulebook.signals[kind].baseLoudness ?? 2, kind === 'price_cut' ? 0.4 : -0.3, `${citizen.displayName} changed prices.`, { previousPriceLevel: portrait.priceLevel, portrait: updated })];
  }

  /** The portraits of the living that are the newest generation of their line: only those have an heir. */
  #newestOfLines(living: readonly Citizen[]): ModelPortrait[] {
    return living.flatMap((citizen) => {
      const portrait = this.portraits.get(citizen.id);
      return portrait !== undefined && !this.portraits.has(`${portrait.lineId}.${String(Number(portrait.generation) + 1)}`) ? [portrait] : [];
    });
  }

  /** A newcomer appears: an heir, a new line, or a new house. The makers keep a cadence: something new most weeks, at an hour nobody can predict. */
  #newcomer(hour: Hour): Signal[] {
    const { hourId, random, houses } = hour;
    const week = Math.floor(hoursBetween(FIRST_HOUR, hourId) / HOURS_PER_WEEK);
    const releaseHour = addHours(FIRST_HOUR, week * HOURS_PER_WEEK + this.#random.fork(`release:${String(week)}`).int(0, HOURS_PER_WEEK - 13));
    const scheduled = hourId === releaseHour;
    if (!scheduled && !random.chance(this.#rates.newcomer)) return [];
    const kind = random.weighted(['heir', 'line', 'house'] as const, (choice) => ({ heir: 5, line: 4, house: houses.length < MAKERS.length ? 1 : 0 })[choice]);
    const parents = this.#newestOfLines(hour.living);
    const parent = kind === 'heir' && parents.length > 0 ? random.pick(parents) : null;
    const houseId = parent?.houseId ?? (kind === 'house' ? (MAKERS.find((maker) => !houses.includes(maker)) ?? random.pick(houses)) : random.pick(houses));
    const portrait = this.model(houseId, random, parent);
    const born = parent === null ? 'birth' : 'heir_born';
    const appeared = this.#signal(hourId, born, portrait, this.#rules.rulebook.signals[born].baseLoudness ?? 2, 0.6, `${portrait.displayName} has appeared.`, { portrait });
    // Most newcomers are written about within the day; a few arrive unnoticed.
    if (scheduled || random.chance(0.85)) {
      const loudness = random.float(scheduled ? 3 : 2, 9);
      this.#at(addHours(hourId, random.int(2, 12)), (_state, later) => [this.#signal(later, 'praise', portrait, loudness, 0.6, `${portrait.displayName} is being tried by everyone.`, { portrait })]);
    }
    return [appeared];
  }

  /** A retirement is announced, and carried out on the day named if the citizen still lives. */
  #retirement(hour: Hour): Signal[] {
    const { random } = hour;
    if (!random.chance(this.#rates.retirement)) return [];
    const candidates = hour.living.filter((citizen) => citizen.status === 'alive' && citizen.illness === null);
    if (candidates.length === 0) return [];
    // The old go first: an earlier generation, or a line long in the village.
    const citizen = random.weighted(candidates, (candidate) => 1 + (hourOfDay(candidate.bornHour) === 0 ? 2 : 0) + Math.max(0, 5 - Number(this.portraits.get(candidate.id)?.generation ?? '1')));
    const lastDay: DateId = addDays(dateOfHour(hour.hourId), random.int(3, 8));
    const announced = hour.say('retirement_announced', citizen, random.float(4, 8), -0.6, 'is to be retired soon.', { effectiveDate: lastDay });
    this.#at(`${lastDay}T00`, (now, later) => {
      const still = now.citizens[citizen.id];
      return still === undefined || still.status === 'dead' ? [] : [this.#signal(later, 'death', citizen, this.#rules.rulebook.signals.death.baseLoudness ?? 6, -1, `${citizen.displayName} has been retired.`, { portrait: this.portraits.get(citizen.id) })];
    });
    return [announced];
  }

  #rumor({ hourId, random }: Hour): Signal[] {
    if (!random.chance(this.#rates.rumor)) return [];
    const name = titled(this.#newLine());
    return [this.#signal(hourId, 'rumor', { id: 'unknown', houseId: null }, random.float(2, 6), 0.3, `Word is that a newcomer called ${name} is on the way.`, { strangerName: name })];
  }

  #alliance({ hourId, random, houses }: Hour): Signal[] {
    if (!random.chance(this.#rates.alliance) || houses.length <= 1) return [];
    const [first, second] = random.shuffle(houses);
    if (first === undefined || second === undefined) return [];
    return [this.#signal(hourId, 'alliance', { id: first, houseId: first }, random.float(4, 8), 0.6, 'Two houses have agreed to work together.', { otherId: second })];
  }

  /** A scare that names several houses at once, told twice: the day it breaks and the morning after. Nothing is said this hour. */
  #scare({ hourId, random, houses }: Hour): Signal[] {
    if (!random.chance(this.#rates.scare) || houses.length <= 1) return [];
    const struck = random.shuffle(houses).slice(0, Math.max(2, Math.round(houses.length * random.float(0.25, 0.75))));
    for (const wave of [0, random.int(8, 20)]) {
      const loudness = random.float(8, 10);
      this.#at(addHours(hourId, 1 + wave), (now, later) =>
        struck.flatMap((houseId) => (houseId in now.houses ? [this.#signal(later, 'house_bad_news', { id: houseId, houseId }, loudness, -0.9, 'A scare has every house it names looking over its shoulder.')] : [])),
      );
    }
    return [];
  }

  /** A bad week for one house: blow after blow within two days. Nothing is said this hour. */
  #scandal({ hourId, random, houses }: Hour): Signal[] {
    if (!random.chance(this.#rates.scandal)) return [];
    const houseId = random.pick(houses);
    for (let blow = 0; blow < 5; blow += 1) {
      const loudness = random.float(8, 10);
      this.#at(addHours(hourId, 1 + blow * random.int(3, 8)), (now, later) => this.#blow({ now, later, houseId, blow, loudness }));
    }
    return [];
  }

  /** One blow of a scandal: every other blow falls on one member of the house, the rest on the house as a whole. */
  #blow(input: { now: VillageState; later: HourId; houseId: string; blow: number; loudness: number }): Signal[] {
    const { now, later, houseId, blow, loudness } = input;
    const members = Object.values(now.citizens)
      .filter((citizen) => citizen.status !== 'dead' && citizen.houseId === houseId)
      .sort((a, b) => (a.id < b.id ? -1 : 1));
    const target = members[blow % Math.max(1, members.length)];
    if (target === undefined) return [this.#signal(later, 'house_bad_news', { id: houseId, houseId }, loudness, -0.9, 'Hard times for the house.')];
    if (blow % 2 === 0) return [this.#signal(later, 'criticism', target, loudness, -0.95, `${target.displayName} is at the heart of a scandal.`, { portrait: this.portraits.get(target.id) })];
    return [this.#signal(later, 'house_bad_news', { id: houseId, houseId }, loudness, -0.95, 'The scandal of the house grows.', {})];
  }
}
