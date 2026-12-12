/**
 * Writes the fixtures of the 30-day scenario (MODELORA.md 11.4, Appendix A) into
 * `scenarios/thirty-days/`: `start.json` (the starting village) and one file per hour of fake
 * feeds, 720 of them. The fixtures are committed; this script is how they were made and how to
 * change them: edit the script below, run `node scripts/write-thirty-days.ts`, review the diff.
 *
 * Every name here is made up. None is a real model or maker.
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { compareText } from '@modelora/utilities';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'scenarios', 'thirty-days');

/** Day 1, 00:00 town time, is a Monday in spring. Runs happen seven minutes past each hour. */
const FIRST_DAY = Date.UTC(2027, 2, 1);
const DAYS = 30;
const DAY_MS = 86_400_000;
const dateOf = (day: number): string => new Date(FIRST_DAY + (day - 1) * DAY_MS).toISOString().slice(0, 10);

type Entry = {
  id: string;
  name: string;
  createdAt: number;
  contextLength: number;
  inputModalities: string[];
  outputModalities: string[];
  supportedParameters: string[];
  endpoints: string[];
  promptPrice: number;
  completionPrice: number;
  expirationDate: string | null;
};
type Reading = { subject: string; house: string | null; kind: string; valence: number; featureKeyword?: string; effectiveDate?: string; unknownName?: string; summary: string };
type Headline = { id: string; minute: number; title: string; domain: string; points: number; comments: number; reading: Reading };
type Hour = { catalog?: { add?: Entry[]; remove?: string[]; change?: (Partial<Entry> & { id: string })[]; missing?: string[] }; headlines?: Headline[] };

// ---- The starting village: 35 models of four makers ------------------------------------------

const HOUSES = ['oakhouse', 'riverhall', 'stoneyard', 'windmere'] as const;
const LINES = [
  'ember', 'willow', 'flint', 'heron', 'tallow', 'bramble', 'quill', 'marrow', 'sorrel', 'thistle', 'gorse', 'linden',
  'osier', 'alder', 'birch', 'cedar', 'dapple', 'fennel', 'hazel', 'ivy', 'juniper', 'kestrel', 'larch', 'mallow',
  'nettle', 'orchid', 'plover', 'rowan', 'sedge', 'teasel', 'umber', 'vetch', 'wren', 'yarrow', 'zinnia',
] as const;

/** What a model can do, in eight kinds, so that the village has people for most of its jobs. */
const KINDS: Pick<Entry, 'inputModalities' | 'outputModalities' | 'supportedParameters' | 'contextLength'>[] = [
  { inputModalities: ['text'], outputModalities: ['text'], supportedParameters: ['tools', 'parallel_tool_calls'], contextLength: 128_000 },
  { inputModalities: ['text', 'audio'], outputModalities: ['text', 'audio'], supportedParameters: ['reasoning'], contextLength: 128_000 },
  { inputModalities: ['text'], outputModalities: ['text'], supportedParameters: ['reasoning'], contextLength: 1_000_000 },
  { inputModalities: ['text', 'image'], outputModalities: ['text', 'image'], supportedParameters: [], contextLength: 64_000 },
  { inputModalities: ['text', 'audio'], outputModalities: ['text', 'audio'], supportedParameters: [], contextLength: 64_000 },
  { inputModalities: ['text'], outputModalities: ['text'], supportedParameters: ['web_search_options'], contextLength: 128_000 },
  { inputModalities: ['text'], outputModalities: ['text'], supportedParameters: ['tools'], contextLength: 64_000 },
  { inputModalities: ['text'], outputModalities: ['text'], supportedParameters: [], contextLength: 200_000 },
];

function entry(house: string, line: string, generation: number, kind: number, order: number, overrides: Partial<Entry> = {}): Entry {
  const id = `${house}/${line}-${String(generation)}`;
  const shape = KINDS[kind % KINDS.length] ?? KINDS[0];
  if (shape === undefined) throw new Error('no kinds');
  return {
    id,
    name: id,
    createdAt: 1_780_000_000 + order * 86_400,
    contextLength: shape.contextLength,
    inputModalities: [...shape.inputModalities],
    outputModalities: [...shape.outputModalities],
    supportedParameters: [...shape.supportedParameters],
    endpoints: ['/api/v1/chat/completions'],
    promptPrice: 2 + (order % 5),
    completionPrice: 8 + (order % 7) * 2,
    expirationDate: null,
    ...overrides,
  };
}

/**
 * The house of each line. The elder's house, Riverhall, is the largest: eleven of the 35, so that
 * what frightens one house can be felt in the mood of the whole town (7.6).
 */
const LATE_RIVERHALL = new Set([28, 30]);
const houseOf = (index: number): string => (LATE_RIVERHALL.has(index) ? 'riverhall' : (HOUSES[index % HOUSES.length] ?? HOUSES[0]));
const founders: Entry[] = LINES.map((line, index) => entry(houseOf(index), line, 1, index, index + 10));
const idOf = (line: (typeof LINES)[number]): string => {
  const index = LINES.indexOf(line);
  return `${houseOf(index)}.${line}.1`;
};
const catalogIdOf = (line: (typeof LINES)[number]): string => idOf(line).replace('.', '/').replace('.', '-');

// The named roles of Appendix A.
const MAYOR = idOf('ember'); // The most talked-about founder is the first mayor.
const ELDER = idOf('willow'); // A teacher, the oldest model of the catalog, dear to many.
const ELDER_ENTRY = founders[LINES.indexOf('willow')];
if (ELDER_ENTRY === undefined) throw new Error('no elder');
ELDER_ENTRY.createdAt = 1_700_000_000;

const ARRIVAL_A = entry('stoneyard', 'garnet', 1, 0, 60, { inputModalities: ['text', 'image'] });
const ARRIVAL_B = entry('windmere', 'pebble', 1, 7, 61);
const ARRIVAL_C = entry('oakhouse', 'lantern', 1, 5, 62);
const ARRIVAL_D = entry('riverhall', 'willow', 2, 1, 63); // The heir of the elder's line.
const ARRIVAL_E = entry('farhold', 'zephyr', 1, 2, 64); // The rumored model of an unknown maker.
const RUMORED_NAME = 'Zephyr';

/** Stories told of each line in the month before the founding: ranks the cast, most talked-about first. */
const storyCounts = Object.fromEntries(LINES.map((line, index) => [line, 120 - index * 3]));

/** Those outside the elder's house who hold the elder dear (Appendix A: at least 30 percent of citizens). */
const ELDER_FRIENDS = (['ember', 'flint', 'heron', 'tallow', 'quill', 'marrow', 'sorrel', 'gorse', 'linden', 'osier', 'birch', 'cedar'] as const).map(idOf);

// ---- The thirty days --------------------------------------------------------------------------

const hours = new Map<string, Hour>();
const keyOf = (day: number, hour: number): string => `day-${String(day).padStart(2, '0')}-hour-${String(hour).padStart(2, '0')}`;
const at = (day: number, hour: number): Hour => {
  const key = keyOf(day, hour);
  const known = hours.get(key) ?? {};
  hours.set(key, known);
  return known;
};
const catalogAt = (day: number, hour: number): NonNullable<Hour['catalog']> => (at(day, hour).catalog ??= {});

let stories = 0;
/** One headline. Several of one subject in one hour, from different domains, make one louder signal (6.5). */
function headline(day: number, hour: number, title: string, domain: string, points: number, reading: Reading): void {
  stories += 1;
  const slot = at(day, hour);
  slot.headlines ??= [];
  slot.headlines.push({ id: `hackernews:${String(9000 + stories)}`, minute: (stories * 7) % 60, title, domain, points, comments: Math.round(points / 3), reading });
}

const nameOf = (citizenId: string): string => {
  const [, line = '', generation = ''] = citizenId.split('.');
  return `${line.charAt(0).toUpperCase()}${line.slice(1)} ${generation}`;
};
const about = (citizenId: string, kind: string, valence: number, summary: string, extra: Partial<Reading> = {}): Reading => ({ subject: citizenId, house: citizenId.split('.')[0] ?? null, kind, valence, summary, ...extra });

/** Light chatter: three quiet items of praise, each from one small source. */
function chatter(day: number, subjects: readonly string[]): void {
  subjects.forEach((citizenId, index) => {
    const name = nameOf(citizenId);
    headline(day, 9 + index * 4, `A short note on working with ${name} this week (${String(day)}.${String(index)})`, `notes${String(index)}.example`, 3, about(citizenId, 'praise', 0.4, `${name} is spoken of kindly for steady work.`));
  });
}

/** Coverage from several sources in one hour. */
function coverage(day: number, hour: number, domains: number, points: number, title: (index: number) => string, reading: Reading): void {
  const each = Math.floor(points / domains);
  for (let index = 0; index < domains; index += 1) headline(day, hour, title(index), `press${String(index)}.example`, index === 0 ? points - each * (domains - 1) : each, reading);
}

// Day 1: light chatter.
chatter(1, [idOf('bramble'), idOf('quill'), idOf('marrow')]);

// Day 4: arrival A, a new model of an existing house, with very high coverage (loudness 9).
catalogAt(4, 0).add = [ARRIVAL_A];
coverage(4, 9, 7, 99, (index) => `Garnet 1 is out and people cannot stop testing it, part ${String(index)}`, about('stoneyard.garnet.1', 'praise', 0.8, 'Garnet 1 has arrived and is the talk of everyone.'));

// Day 5: light chatter about A.
for (let index = 0; index < 3; index += 1) {
  headline(5, 9 + index * 4, `Second impressions of Garnet 1, take ${String(index)}`, 'notes0.example', 3, about('stoneyard.garnet.1', 'praise', 0.4, 'Garnet 1 keeps earning quiet praise.'));
}

// Day 6: a headline about an unknown model from an unknown maker: a rumor and a stranger.
const rumor: Reading = { subject: 'unknown', house: null, kind: 'other', valence: 0.3, unknownName: RUMORED_NAME, summary: 'Word is that a newcomer called Zephyr is on the way.' };
headline(6, 9, 'Is a lab nobody has heard of about to release something called Zephyr?', 'whispers.example', 12, rumor);

// Day 8: feature gain 1, a capability that has a row in the feature table.
catalogAt(8, 0).change = [{ id: catalogIdOf('flint'), inputModalities: ['text', 'image'] }];

// Day 9: arrival B, a quiet new model (loudness 3).
catalogAt(9, 0).add = [ARRIVAL_B];
headline(9, 9, 'Pebble 1 appeared in the catalog without an announcement', 'notes1.example', 4, about('windmere.pebble.1', 'praise', 0.3, 'Pebble 1 has turned up with little fuss.'));

// Day 10: mild criticism of A.
headline(10, 9, 'Garnet 1 is good but not as good as the first week suggested', 'notes2.example', 9, about('stoneyard.garnet.1', 'criticism', -0.4, 'Some say Garnet 1 was praised too soon.'));

// Day 11: loud criticism of the mayor (loudness 7).
coverage(11, 9, 3, 99, (index) => `Ember 1 keeps getting this wrong and it is getting worse, report ${String(index)}`, about(MAYOR, 'criticism', -0.8, 'Ember 1 is loudly blamed for careless work.'));

// Day 12: light chatter.
chatter(12, [idOf('sorrel'), idOf('thistle'), idOf('gorse')]);

// Day 13: feature gain 2, a capability with no row in the feature table. The row is added on day 14 at 00:00.
catalogAt(13, 0).change = [{ id: catalogIdOf('heron'), supportedParameters: ['web_fetch'] }];

// Day 15: arrival C.
catalogAt(15, 0).add = [ARRIVAL_C];
coverage(15, 9, 2, 20, (index) => `Lantern 1 joins the Oakhouse family, first look ${String(index)}`, about('oakhouse.lantern.1', 'praise', 0.5, 'Lantern 1 has joined Oakhouse to a warm welcome.'));

// Day 16: light chatter, and the talk of Zephyr comes round again.
chatter(16, [idOf('linden'), idOf('osier')]);
headline(16, 17, 'More hints that the model called Zephyr is real and close', 'whispers.example', 9, rumor);

// Day 17: a house cuts prices sharply (loudness 8).
catalogAt(17, 0).change = [...founders, ARRIVAL_A].filter((model) => model.id.startsWith('stoneyard/')).map((model) => ({ id: model.id, promptPrice: model.promptPrice / 4, completionPrice: model.completionPrice / 4 }));
coverage(17, 9, 7, 21, (index) => `Stoneyard cuts the price of everything it sells to a quarter, analysis ${String(index)}`, { subject: 'stoneyard', house: 'stoneyard', kind: 'house_good_news', valence: 0.7, summary: 'Stoneyard has cut its prices to a quarter, and everyone is talking.' });

// Day 18: the elder's retirement is announced for day 24.
catalogAt(18, 0).change = [{ id: catalogIdOf('willow'), expirationDate: dateOf(24) }];
// The oldest model of the catalog is to go: every source carries it.
coverage(18, 9, 10, 300, (index) => `Willow 1 will be retired next week, the maker confirms, report ${String(index)}`, about(ELDER, 'retirement_announced', -0.9, 'Willow 1 is to be retired within the week.', { effectiveDate: dateOf(24) }));
// Day 18, 18:00: a catalog glitch. 40 percent of the entries vanish for two observations, then return.
const listedOnDay18 = [...founders, ARRIVAL_A, ARRIVAL_B, ARRIVAL_C].map((model) => model.id).sort(compareText);
const vanished = listedOnDay18.filter((_id, index) => index % 5 < 2);
catalogAt(18, 18).missing = vanished;
catalogAt(18, 19).missing = vanished;

// Day 19: light chatter.
chatter(19, [idOf('alder'), idOf('birch'), idOf('cedar')]);

// Day 20: feature gain 3, a citizen gains agent capability.
catalogAt(20, 0).change = [{ id: catalogIdOf('tallow'), supportedParameters: ['parallel_tool_calls'] }];

// Day 22: arrival D, a higher generation of the elder's line: an heir.
catalogAt(22, 0).add = [ARRIVAL_D];

// Day 24: the elder's entry leaves the catalog on the announced date.
catalogAt(24, 0).remove = [catalogIdOf('willow')];

// Day 25: light chatter.
chatter(25, [idOf('dapple'), idOf('fennel'), idOf('hazel')]);

// Day 26: arrival E, the rumored model and its maker appear in the catalog, with coverage.
catalogAt(26, 0).add = [ARRIVAL_E];
coverage(26, 9, 3, 30, (index) => `Zephyr 1 is real: Farhold publishes its first model, coverage ${String(index)}`, about('farhold.zephyr.1', 'praise', 0.6, 'Zephyr 1 has come, just as the talk said it would.'));

// Day 29: mild praise of a quiet citizen.
headline(29, 9, 'An overlooked model worth a second look: Zinnia 1', 'notes3.example', 5, about(idOf('zinnia'), 'praise', 0.5, 'Zinnia 1 is praised at last for patient work.'));

// ---- Writing ------------------------------------------------------------------------------------

const write = (path: string, value: unknown): void => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
};

rmSync(join(OUT, 'hours'), { recursive: true, force: true });
write(join(OUT, 'start.json'), {
  startsAt: new Date(FIRST_DAY + 7 * 60_000).toISOString(),
  days: DAYS,
  seed: 'thirty-days',
  // Appendix A starts from 35 citizens in 4 houses; the shipped rule seats at most 6 founders of one house.
  foundersPerHouse: 11,
  catalog: founders,
  storyCounts,
  elder: { citizenId: ELDER, job: 'teacher', heldDearBy: ELDER_FRIENDS, affinity: 85, trust: 70 },
  // Day 14, 00:00: the owner adds the row the feature of day 13 was missing.
  featureRow: { day: 14, row: { id: 'web-fetch', capability: 'param:web_fetch', keywords: ['web fetch', 'page fetching'], faculty: 'learning', level: 1, place: 'library', textKey: 'learns' } },
  roles: {
    mayor: MAYOR,
    elder: ELDER,
    heir: 'riverhall.willow.2',
    arrivals: ['stoneyard.garnet.1', 'windmere.pebble.1', 'oakhouse.lantern.1', 'farhold.zephyr.1'],
    rumoredName: RUMORED_NAME,
    unmappedCapability: 'param:web_fetch',
    quietDays: [2, 3, 7, 14, 21, 23, 27, 28],
  },
});
for (let day = 1; day <= DAYS; day += 1) {
  for (let hour = 0; hour < 24; hour += 1) write(join(OUT, 'hours', `${keyOf(day, hour)}.json`), hours.get(keyOf(day, hour)) ?? {});
}
process.stdout.write(`wrote start.json and ${String(DAYS * 24)} hour files (${String(hours.size)} with news, ${String(stories)} headlines) to scenarios/thirty-days\n`);
