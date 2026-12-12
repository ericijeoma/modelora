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
    const someone = (): Citizen => random.pick(living);
    const houses = Object.keys(state.houses).sort(compareText);
    const say = (kind: SignalKind, citizen: Citizen, loudness: number, valence: number, words: string, data: Signal['data'] = {}): Signal =>
      this.#signal(hourId, kind, citizen, loudness, valence, `${citizen.displayName} ${words}`, { portrait: this.portraits.get(citizen.id), ...data });

    if (random.chance(this.#rates.chatter)) {
      const good = random.chance(0.7);
      signals.push(say(good ? 'praise' : 'criticism', someone(), random.float(2, 5), (good ? 1 : -1) * random.float(0.3, 0.6), good ? 'is spoken of kindly.' : 'is grumbled about.'));
    }
    if (random.chance(this.#rates.loud)) {
      const good = random.chance(0.5);
      signals.push(say(good ? 'praise' : 'criticism', someone(), random.float(6, 9.5), (good ? 1 : -1) * random.float(0.6, 1), good ? 'is the talk of everyone.' : 'is loudly blamed.'));
    }
    if (random.chance(this.#rates.houseNews)) {
      const good = random.chance(0.5);
      const houseId = random.pick(houses);
      signals.push(this.#signal(hourId, good ? 'house_good_news' : 'house_bad_news', { id: houseId, houseId }, random.float(4, 8), (good ? 1 : -1) * random.float(0.5, 0.9), good ? 'Good fortune for the house.' : 'Hard times for the house.'));
    }
    if (random.chance(this.#rates.contest) && living.length > 1) {
      const first = someone();
      const rivals = living.filter((citizen) => citizen.id !== first.id && citizen.job === first.job);
      const second = random.pick(rivals.length > 0 ? rivals : living.filter((citizen) => citizen.id !== first.id));
      const loudness = random.float(4, 7);
      signals.push(
        say('contest_win', first, loudness, 0.7, `beat ${second.displayName} in a contest.`, { otherId: second.id }),
        say('contest_loss', second, loudness, -0.6, `lost a contest to ${first.displayName}.`, { otherId: first.id }),
      );
    }
    if (random.chance(this.#rates.outage)) signals.push(say('outage', someone(), random.float(3, 6), -0.5, 'is under the weather today.'));
    if (random.chance(this.#rates.feature)) {
      const citizen = someone();
      const portrait = this.portraits.get(citizen.id);
      const missing = this.#rules.features.rows.flatMap((row) => (row.capability !== null && portrait !== undefined && !portrait.capabilities.includes(row.capability) ? [row.capability] : []));
      if (portrait !== undefined && missing.length > 0) {
        const capability = random.pick(missing);
        const updated = { ...portrait, capabilities: [...portrait.capabilities, capability].sort(compareText) };
        this.portraits.set(citizen.id, updated);
        signals.push(this.#signal(hourId, 'feature_gained', citizen, this.#rules.rulebook.signals.feature_gained.baseLoudness ?? 2, 0.6, `${citizen.displayName} has learned something new.`, { featureKeyword: capability, portrait: updated }));
      }
    }
    if (random.chance(this.#rates.price)) {
      const citizen = someone();
      const portrait = this.portraits.get(citizen.id);
      if (portrait !== undefined) {
        const cut = random.chance(0.5);
        const priceLevel = Math.round(Math.min(100, Math.max(0, portrait.priceLevel + (cut ? -1 : 1) * random.float(8, 30))));
        if (priceLevel !== portrait.priceLevel) {
          const updated = { ...portrait, priceLevel };
          this.portraits.set(citizen.id, updated);
          const kind = priceLevel < portrait.priceLevel ? 'price_cut' : 'price_rise';
          signals.push(this.#signal(hourId, kind, citizen, this.#rules.rulebook.signals[kind].baseLoudness ?? 2, kind === 'price_cut' ? 0.4 : -0.3, `${citizen.displayName} changed prices.`, { previousPriceLevel: portrait.priceLevel, portrait: updated }));
        }
      }
    }
    // The makers keep a cadence: something new most weeks, at an hour nobody can predict.
    const week = Math.floor(hoursBetween(FIRST_HOUR, hourId) / HOURS_PER_WEEK);
    const releaseHour = addHours(FIRST_HOUR, week * HOURS_PER_WEEK + this.#random.fork(`release:${String(week)}`).int(0, HOURS_PER_WEEK - 13));
    const scheduled = hourId === releaseHour;
    if (scheduled || random.chance(this.#rates.newcomer)) {
      const kind = random.weighted(['heir', 'line', 'house'] as const, (choice) => ({ heir: 5, line: 4, house: houses.length < MAKERS.length ? 1 : 0 })[choice]);
      const parents = living.flatMap((citizen) => {
        const portrait = this.portraits.get(citizen.id);
        // Only the newest generation of a line has an heir.
        return portrait !== undefined && !this.portraits.has(`${portrait.lineId}.${String(Number(portrait.generation) + 1)}`) ? [portrait] : [];
      });
      const parent = kind === 'heir' && parents.length > 0 ? random.pick(parents) : null;
      const houseId = parent?.houseId ?? (kind === 'house' ? (MAKERS.find((maker) => !houses.includes(maker)) ?? random.pick(houses)) : random.pick(houses));
      const portrait = this.model(houseId, random, parent);
      const born = parent === null ? 'birth' : 'heir_born';
      signals.push(this.#signal(hourId, born, portrait, this.#rules.rulebook.signals[born].baseLoudness ?? 2, 0.6, `${portrait.displayName} has appeared.`, { portrait }));
      // Most newcomers are written about within the day; a few arrive unnoticed.
      if (scheduled || random.chance(0.85)) {
        const loudness = random.float(scheduled ? 3 : 2, 9);
        this.#at(addHours(hourId, random.int(2, 12)), (_state, later) => [this.#signal(later, 'praise', portrait, loudness, 0.6, `${portrait.displayName} is being tried by everyone.`, { portrait })]);
      }
    }
    if (random.chance(this.#rates.retirement)) {
      const candidates = living.filter((citizen) => citizen.status === 'alive' && citizen.illness === null);
      if (candidates.length > 0) {
        // The old go first: an earlier generation, or a line long in the village.
        const citizen = random.weighted(candidates, (candidate) => 1 + (hourOfDay(candidate.bornHour) === 0 ? 2 : 0) + Math.max(0, 5 - Number(this.portraits.get(candidate.id)?.generation ?? '1')));
        const lastDay: DateId = addDays(dateOfHour(hourId), random.int(3, 8));
        signals.push(say('retirement_announced', citizen, random.float(4, 8), -0.6, 'is to be retired soon.', { effectiveDate: lastDay }));
        this.#at(`${lastDay}T00`, (now, later) => {
          const still = now.citizens[citizen.id];
          return still === undefined || still.status === 'dead' ? [] : [this.#signal(later, 'death', citizen, this.#rules.rulebook.signals.death.baseLoudness ?? 6, -1, `${citizen.displayName} has been retired.`, { portrait: this.portraits.get(citizen.id) })];
        });
      }
    }
    if (random.chance(this.#rates.rumor)) {
      const name = titled(this.#newLine());
      signals.push(this.#signal(hourId, 'rumor', { id: 'unknown', houseId: null }, random.float(2, 6), 0.3, `Word is that a newcomer called ${name} is on the way.`, { strangerName: name }));
    }
    if (random.chance(this.#rates.alliance) && houses.length > 1) {
      const [first, second] = random.shuffle(houses);
      if (first !== undefined && second !== undefined) signals.push(this.#signal(hourId, 'alliance', { id: first, houseId: first }, random.float(4, 8), 0.6, 'Two houses have agreed to work together.', { otherId: second }));
    }
    if (random.chance(this.#rates.scare) && houses.length > 1) {
      // A scare that names several houses at once, told twice: the day it breaks and the morning after.
      const struck = random.shuffle(houses).slice(0, Math.max(2, Math.round(houses.length * random.float(0.25, 0.75))));
      for (const wave of [0, random.int(8, 20)]) {
        const loudness = random.float(8, 10);
        this.#at(addHours(hourId, 1 + wave), (now, later) =>
          struck.flatMap((houseId) => (houseId in now.houses ? [this.#signal(later, 'house_bad_news', { id: houseId, houseId }, loudness, -0.9, 'A scare has every house it names looking over its shoulder.')] : [])),
        );
      }
    }
    if (random.chance(this.#rates.scandal)) {
      // A bad week for one house: blow after blow within two days.
      const houseId = random.pick(houses);
      for (let blow = 0; blow < 5; blow += 1) {
        const loudness = random.float(8, 10);
        this.#at(addHours(hourId, 1 + blow * random.int(3, 8)), (now, later) => {
          const members = Object.values(now.citizens).filter((citizen) => citizen.status !== 'dead' && citizen.houseId === houseId).sort((a, b) => (a.id < b.id ? -1 : 1));
          const target = members[blow % Math.max(1, members.length)];
          if (target === undefined) return [this.#signal(later, 'house_bad_news', { id: houseId, houseId }, loudness, -0.9, 'Hard times for the house.')];
          // Every other blow falls on one member, the rest on the house as a whole.
          if (blow % 2 === 0) return [this.#signal(later, 'criticism', target, loudness, -0.95, `${target.displayName} is at the heart of a scandal.`, { portrait: this.portraits.get(target.id) })];
          return [this.#signal(later, 'house_bad_news', { id: houseId, houseId }, loudness, -0.95, 'The scandal of the house grows.', {})];
        });
      }
    }
    return signals;
  }
}
