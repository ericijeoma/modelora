// S4.25: the catalog diff, with the persistence windows 3, 3 and 72, and the quarantine of 6.3.
import { SignalSchema } from '@modelora/contracts';
import type { CatalogEntry, RegistryEntity, Rules, Sighting } from '@modelora/contracts';
import { FakeModel, FakeRegistry, rulesWith, sampleCatalogEntry, shippedRules } from '@modelora/testkit';
import { ManualClock, compareText } from '@modelora/utilities';
import { describe, expect, it } from 'vitest';

import { diffCatalog } from './catalog.ts';
import type { CatalogDiff, CatalogMemory } from './catalog.ts';
import { createInterpretingEngine } from './index.ts';

const rules = shippedRules();

/** What the registry would remember, kept in memory, with each applied diff folded in. */
class Memory implements CatalogMemory {
  observation: CatalogMemory['observation'] = null;
  readonly sightingsById = new Map<string, Sighting>();
  readonly entitiesById = new Map<string, RegistryEntity>();
  hour = 0;

  get sightings(): Sighting[] {
    return [...this.sightingsById.values()];
  }

  get entities(): RegistryEntity[] {
    return [...this.entitiesById.values()];
  }

  /** One more hourly observation. A diff that is not quarantined is applied. */
  observe(entries: CatalogEntry[], using: Rules = rules, options: { released?: boolean } = {}): CatalogDiff {
    this.hour += 1;
    const day = String(1 + Math.floor(this.hour / 24)).padStart(2, '0');
    const diff = diffCatalog(this, entries, `2026-03-${day}T${String(this.hour % 24).padStart(2, '0')}`, using, options);
    if (diff.breach === null) {
      this.observation = diff.observation;
      for (const sighting of diff.sightings) this.sightingsById.set(sighting.catalogId, sighting);
      for (const entity of diff.entities) this.entitiesById.set(entity.id, entity);
    }
    return diff;
  }

  /** The same catalog seen a number of times; returns every signal kind and subject along the way. */
  repeat(times: number, entries: CatalogEntry[], using: Rules = rules): string[] {
    const seen: string[] = [];
    for (let count = 0; count < times; count += 1) seen.push(...this.observe(entries, using).signals.map((signal) => `${signal.kind}:${signal.subjectId}`));
    return seen;
  }
}

const entry = (id: string, overrides: Partial<CatalogEntry> = {}): CatalogEntry => sampleCatalogEntry({ id, name: id, createdAt: 1_790_000_000, endpoints: ['/api/v1/chat/completions'], ...overrides });
const OPUS = entry('anthropic/claude-opus-4.8');
const SONNET = entry('anthropic/claude-sonnet-4.5');
const GPT = entry('openai/gpt-5');
const SMALL = [OPUS, SONNET, GPT];
/** Enough other models that one arrival or departure is a small change of catalog size. */
const FILLER = Array.from({ length: 37 }, (_unused, index) => entry(`old${String(index)}/model-1`));
/** The base catalog without the entry under test. */
const REST = [OPUS, SONNET, ...FILLER];
const BASE = [...REST, GPT];

/** A registry that has seen the base catalog once. */
function started(): Memory {
  const memory = new Memory();
  memory.observe(BASE);
  return memory;
}

describe('the baseline', () => {
  it('registers everything in the first observation ever, and announces nobody', () => {
    const memory = new Memory();
    const many = Array.from({ length: 30 }, (_unused, index) => entry(`maker${String(index)}/thing-1`));
    const diff = memory.observe([...SMALL, ...many]);
    expect(diff.signals).toEqual([]);
    expect(diff.breach).toBeNull();
    expect(diff.counts).toEqual({ births: 0, deaths: 0, sizeChangeFraction: 0 });
    expect(diff.observation).toEqual({ seq: 1, hourId: '2026-03-01T01', size: 33 });
    expect(diff.sightings).toHaveLength(33);
    expect(diff.sightings.every((sighting) => sighting.announced && sighting.present && sighting.sinceSeq === 1)).toBe(true);
    expect(diff.entities.filter((entity) => entity.kind === 'model')).toHaveLength(33);
    expect(diff.entities.filter((entity) => entity.kind === 'house').map((entity) => entity.id)).toContain('anthropic');
    expect(memory.entitiesById.get('anthropic.claude-opus.4-8')).toMatchObject({ kind: 'model', name: 'Claude Opus 4.8', houseId: 'anthropic', lineId: 'anthropic.claude-opus', generation: '4.8', status: 'registered', firstSeenHour: '2026-03-01T01', retirementDate: null });
    expect(memory.entitiesById.get('anthropic')).toMatchObject({ kind: 'house', name: 'Anthropic', portrait: null });
    expect(diff.aliases).toContainEqual({ alias: 'anthropic/claude-opus-4.8', entityId: 'anthropic.claude-opus.4-8', source: 'catalog' });
    expect(diff.aliases).toContainEqual({ alias: 'Anthropic Claude Opus 4.8', entityId: 'anthropic.claude-opus.4-8', source: 'name' });
    // Thirty makers each have a "Thing 1": the house name keeps their aliases apart.
    expect(new Set(diff.aliases.map((alias) => alias.alias)).size).toBe(diff.aliases.length);
  });

  it('changes nothing when the same catalog is seen again', () => {
    const memory = started();
    const diff = memory.observe(BASE);
    expect(diff).toMatchObject({ observation: { seq: 2, size: 40 }, sightings: [], entities: [], aliases: [], signals: [], unclassified: [], breach: null });
  });
});

describe('births: a new entry must be seen in 3 consecutive observations (S4.25)', () => {
  const NEW = entry('google/gemini-3.1-pro', { createdAt: 1_795_000_000 });

  it('announces the birth at the third sighting, once', () => {
    const memory = started();
    expect(memory.observe([...BASE, NEW]).signals).toEqual([]);
    expect(memory.observe([...BASE, NEW]).signals).toEqual([]);
    const third = memory.observe([...BASE, NEW]);
    expect(third.counts.births).toBe(1);
    const [birth] = third.signals;
    expect(SignalSchema.safeParse(birth).error?.issues).toBeUndefined();
    expect(birth).toMatchObject({
      kind: 'birth',
      subjectId: 'google.gemini-pro.3-1',
      houseId: 'google',
      // Loudness and valence of a data signal come from the rulebook.
      loudness: 2,
      valence: 0.6,
      previousLoudness: 0,
      revision: 0,
      summary: 'Gemini Pro 3.1 has appeared in the catalog of models.',
      feedItemIds: [],
      evidence: { domains: [], points: 0 },
      observedHour: third.observation.hourId,
      data: { portrait: { id: 'google.gemini-pro.3-1', houseName: 'Google', parentId: null, displayName: 'Gemini Pro 3.1' } },
    });
    expect(third.entities.map((entity) => [entity.id, entity.kind])).toEqual([
      ['google', 'house'],
      ['google.gemini-pro.3-1', 'model'],
    ]);
    expect(third.sightings).toMatchObject([{ catalogId: 'google/gemini-3.1-pro', announced: true, sinceSeq: 2 }]);
    expect(memory.repeat(5, [...BASE, NEW])).toEqual([]);
  });

  it('starts counting again when the entry goes missing in between', () => {
    const memory = started();
    memory.observe([...BASE, NEW]);
    memory.observe([...BASE, NEW]);
    memory.observe(BASE);
    expect(memory.repeat(2, [...BASE, NEW])).toEqual([]);
    expect(memory.repeat(1, [...BASE, NEW])).toEqual(['birth:google.gemini-pro.3-1']);
  });

  it('takes the window from the rules', () => {
    const quick = rulesWith((changed) => (changed.admission.persistence.birth = 1));
    const memory = started();
    expect(memory.repeat(1, [...BASE, NEW], quick)).toEqual(['birth:google.gemini-pro.3-1']);
  });

  it('announces a higher generation of a registered line as an heir, with its parent', () => {
    const memory = started();
    const heir = entry('anthropic/claude-opus-5', { createdAt: 1_796_000_000 });
    memory.repeat(2, [...BASE, heir]);
    const [born] = memory.observe([...BASE, heir]).signals;
    expect(born).toMatchObject({ kind: 'heir_born', subjectId: 'anthropic.claude-opus.5', loudness: 4, valence: 0.7, summary: 'Claude Opus 5 is the new generation of its line in the house of Anthropic.', data: { portrait: { parentId: 'anthropic.claude-opus.4-8' } } });
    // An older generation appearing late has no parent to be the heir of: it is simply born.
    const elder = entry('anthropic/claude-opus-4.1', { createdAt: 1_700_000_000 });
    expect(memory.repeat(3, [...BASE, heir, elder])).toEqual(['birth:anthropic.claude-opus.4-1']);
  });

  it('registers an heir after its parent when both appear together', () => {
    const memory = started();
    const parent = entry('google/gemini-3-pro', { createdAt: 1_791_000_000 });
    const child = entry('google/gemini-4-pro', { createdAt: 1_792_000_000 });
    expect(memory.repeat(3, [...BASE, child, parent])).toEqual(['birth:google.gemini-pro.3', 'heir_born:google.gemini-pro.4']);
  });

  it('treats a tagged variant or a dated snapshot of a registered model as the same citizen', () => {
    const memory = started();
    const variants = [entry('anthropic/claude-opus-4.8:batch', { endpoints: [] }), entry('openai/gpt-5-2026-01-01')];
    const first = memory.observe([...BASE, ...variants]);
    expect(first.signals).toEqual([]);
    expect(first.aliases).toEqual([
      { alias: 'anthropic/claude-opus-4.8:batch', entityId: 'anthropic.claude-opus.4-8', source: 'catalog' },
      { alias: 'openai/gpt-5-2026-01-01', entityId: 'openai.gpt.5', source: 'catalog' },
    ]);
    expect(first.sightings.every((sighting) => sighting.announced)).toBe(true);
    expect(memory.repeat(5, [...BASE, ...variants])).toEqual([]);
  });

  it('reports an id it cannot read once, registers routers as institutions, and passes over what the rules ignore', () => {
    const memory = started();
    const odd = [entry('amazon/nova-2-lite-v1'), entry('openrouter/auto', { name: 'Auto Router' }), entry('~anthropic/claude-opus-latest'), entry('openai/text-embedding-3-small')];
    const first = memory.observe([...BASE, ...odd]);
    expect(first.unclassified).toEqual([{ catalogId: 'amazon/nova-2-lite-v1', reason: 'the id has version numbers in more than one place' }]);
    expect(first.entities).toMatchObject([{ id: 'institution.openrouter-auto', kind: 'institution', name: 'Auto Router', institutionKind: 'guild', houseId: null }]);
    expect(first.aliases).toEqual([{ alias: 'openrouter/auto', entityId: 'institution.openrouter-auto', source: 'catalog' }]);
    const again = memory.observe([...BASE, ...odd]);
    expect(again).toMatchObject({ unclassified: [], entities: [], aliases: [], signals: [] });
    expect(memory.repeat(4, [...BASE, ...odd])).toEqual([]);
  });

  it('puts a model back in the registry without a second birth when it was announced but is missing there', () => {
    const memory = started();
    memory.entitiesById.delete('openai.gpt.5');
    const diff = memory.observe(BASE);
    expect(diff.signals).toEqual([]);
    expect(diff.counts.births).toBe(0);
    expect(diff.entities.map((entity) => entity.id)).toEqual(['openai.gpt.5']);
  });

  it('counts a catalog entry listed twice once', () => {
    const memory = new Memory();
    const diff = memory.observe([OPUS, OPUS]);
    expect(diff.sightings).toHaveLength(1);
  });
});

describe('changes: a field change must be seen in 3 consecutive observations (S4.25)', () => {
  const withVision = { ...GPT, inputModalities: ['text', 'image', 'video'] };

  it('announces a gained capability at the third sighting of the change', () => {
    const memory = started();
    expect(memory.repeat(2, [...REST, withVision])).toEqual([]);
    const third = memory.observe([...REST, withVision]);
    expect(third.signals).toMatchObject([{ kind: 'feature_gained', subjectId: 'openai.gpt.5', loudness: 2, valence: 0.6, summary: 'Gpt 5 can now do something new (in:video).', data: { featureKeyword: 'in:video' } }]);
    expect(third.signals[0]?.data.portrait?.capabilities).toContain('in:video');
    expect(memory.entitiesById.get('openai.gpt.5')?.portrait?.capabilities).toContain('in:video');
    expect(third.sightings).toMatchObject([{ catalogId: 'openai/gpt-5', pendingEntry: null, pendingSinceSeq: null }]);
    expect(memory.repeat(4, [...REST, withVision])).toEqual([]);
  });

  it('forgets a change that is taken back, and starts again when the entry changes to something else', () => {
    const memory = started();
    memory.repeat(2, [...REST, withVision]);
    expect(memory.sightingsById.get('openai/gpt-5')).toMatchObject({ pendingSinceSeq: 2 });
    memory.observe(BASE);
    expect(memory.sightingsById.get('openai/gpt-5')).toMatchObject({ pendingEntry: null, pendingSinceSeq: null });
    expect(memory.repeat(2, [...REST, withVision])).toEqual([]);
    // Now it changes to a third description before the second was confirmed: the count restarts.
    const withAudio = { ...GPT, inputModalities: ['text', 'image', 'audio'] };
    expect(memory.repeat(2, [...REST, withAudio])).toEqual([]);
    expect(memory.repeat(1, [...REST, withAudio])).toEqual(['feature_gained:openai.gpt.5']);
  });

  it('announces a lost capability, a price cut and a price rise', () => {
    const lost = started();
    const blind = { ...GPT, inputModalities: ['text'] };
    const signals = [lost.observe([...REST, blind]), lost.observe([...REST, blind]), lost.observe([...REST, blind])].flatMap((diff) => diff.signals);
    expect(signals).toMatchObject([{ kind: 'feature_lost', valence: -0.5, summary: 'Gpt 5 can no longer do something it could (in:image).', data: { featureKeyword: 'in:image' } }]);

    const cheaper = started();
    const cut = { ...GPT, completionPrice: 1.5 };
    cheaper.repeat(2, [...REST, cut]);
    // Price level 75 at 15 dollars; 45 at 1.5 dollars.
    expect(cheaper.observe([...REST, cut]).signals).toMatchObject([{ kind: 'price_cut', summary: 'Gpt 5 now costs less than before.', data: { previousPriceLevel: 75, portrait: { priceLevel: 45 } } }]);
    const dearer = started();
    const rise = { ...GPT, completionPrice: 60 };
    expect(dearer.repeat(3, [...REST, rise])).toEqual(['price_rise:openai.gpt.5']);
  });

  it('announces several differences together, and a plain update when nothing else names the change', () => {
    const memory = started();
    const reworked = { ...GPT, inputModalities: ['text', 'audio'], completionPrice: 1.5 };
    expect(memory.repeat(3, [...REST, reworked]).sort(compareText)).toEqual(['feature_gained:openai.gpt.5', 'feature_lost:openai.gpt.5', 'price_cut:openai.gpt.5']);
    const longer = started();
    const stretched = { ...GPT, contextLength: 250_000 };
    const diffs = [longer.observe([...REST, stretched]), longer.observe([...REST, stretched]), longer.observe([...REST, stretched])];
    expect(diffs[2]?.signals).toMatchObject([{ kind: 'update', loudness: 1, summary: 'Gpt 5 has been revised by its maker.' }]);
    // A change that alters nothing the village knows of (the prompt price) is taken in silently.
    const quiet = started();
    expect(quiet.repeat(4, [...REST, { ...GPT, promptPrice: 9 }])).toEqual([]);
    expect(quiet.sightingsById.get('openai/gpt-5')?.entry.promptPrice).toBe(9);
  });

  it('reads the citizen from its plain entry, not from a variant', () => {
    const memory = new Memory();
    const batch = entry('openai/gpt-5:batch', { endpoints: [] });
    memory.observe([...BASE, batch]);
    expect(memory.repeat(4, [...BASE, { ...batch, completionPrice: 1 }])).toEqual([]);
    expect(memory.entitiesById.get('openai.gpt.5')?.portrait?.priceLevel).toBe(75);
  });

  it('remembers a retirement date the catalog gives', () => {
    const memory = started();
    const expiring = { ...GPT, expirationDate: '2026-04-01' };
    memory.repeat(3, [...REST, expiring]);
    expect(memory.entitiesById.get('openai.gpt.5')?.retirementDate).toBe('2026-04-01');
  });
});

describe('removals: must be seen in 72 consecutive observations (S4.25)', () => {
  it('announces the death at the 72nd observation without the entry, once', () => {
    const memory = started();
    expect(memory.repeat(71, REST)).toEqual([]);
    const last = memory.observe(REST);
    expect(last.signals).toMatchObject([{ kind: 'death', subjectId: 'openai.gpt.5', loudness: 6, valence: -1, summary: 'Gpt 5 is no longer listed in the catalog of models.' }]);
    expect(last.counts.deaths).toBe(1);
    expect(memory.entitiesById.get('openai.gpt.5')?.status).toBe('retired');
    expect(memory.repeat(80, REST)).toEqual([]);
  });

  it('starts counting again when the entry comes back', () => {
    const memory = started();
    memory.repeat(70, REST);
    memory.observe(BASE);
    expect(memory.repeat(71, REST)).toEqual([]);
    expect(memory.repeat(1, REST)).toEqual(['death:openai.gpt.5']);
  });

  it('keeps a citizen alive while any of its catalog ids is listed', () => {
    const memory = new Memory();
    const snapshot = entry('openai/gpt-5-2026-01-01');
    memory.observe([...BASE, snapshot]);
    expect(memory.repeat(100, [...REST, snapshot])).toEqual([]);
    // Once the last one goes, the count runs from then.
    expect(memory.repeat(71, REST)).toEqual([]);
    expect(memory.repeat(1, REST)).toEqual(['death:openai.gpt.5']);
  });

  it('believes a removal at once when the announced retirement date has come (D-013)', () => {
    const memory = new Memory();
    memory.observe([...REST, { ...GPT, expirationDate: '2026-03-02' }]);
    expect(memory.entitiesById.get('openai.gpt.5')?.retirementDate).toBe('2026-03-02');
    // Hours 2 to 22 are the first of March: before the date, absence alone is not enough.
    expect(memory.repeat(21, REST)).toEqual([]);
    expect(memory.hour).toBe(22);
    memory.observe(REST);
    // The next observation falls on the second of March.
    expect(memory.repeat(1, REST)).toEqual(['death:openai.gpt.5']);
    // Still listed on the date: nothing happens.
    const listed = new Memory();
    const expiring = { ...GPT, expirationDate: '2026-03-01' };
    listed.observe([...REST, expiring]);
    expect(listed.repeat(30, [...REST, expiring])).toEqual([]);
  });
});

describe('quarantine (6.3)', () => {
  const newcomers = (count: number): CatalogEntry[] => Array.from({ length: count }, (_unused, index) => entry(`lab${String(index)}/model-1`, { createdAt: 1_795_000_000 + index }));
  const big = (): Memory => started();

  it('holds a diff with more than 3 births, and applies none of it', () => {
    const memory = big();
    const catalog = [...memory.sightings.map((sighting) => sighting.entry), ...newcomers(4)];
    memory.repeat(2, catalog);
    const held = memory.observe(catalog);
    expect(held.breach).toBe('4 births in one run, more than 3');
    expect(held.counts.births).toBe(4);
    // Not applied: the registry still stands at the observation before.
    expect(memory.observation?.seq).toBe(3);
    expect(memory.entities.filter((entity) => entity.id.startsWith('lab'))).toEqual([]);
    // Exactly three is allowed.
    const three = big();
    const fewer = [...three.sightings.map((sighting) => sighting.entry), ...newcomers(3)];
    expect(three.repeat(3, fewer).filter((signal) => signal.startsWith('birth:'))).toHaveLength(3);
  });
  it('holds a diff with more than 4 deaths', () => {
    const memory = big();
    const all = memory.sightings.map((sighting) => sighting.entry);
    const remaining = all.filter((candidate) => !['old0/model-1', 'old1/model-1', 'old2/model-1', 'old3/model-1', 'old4/model-1'].includes(candidate.id));
    memory.repeat(71, remaining);
    const held = memory.observe(remaining);
    expect(held.breach).toBe('5 deaths in one run, more than 4');
    expect(held.counts).toMatchObject({ births: 0, deaths: 5 });
    const four = big();
    const fewer = all.filter((candidate) => !['old0/model-1', 'old1/model-1', 'old2/model-1', 'old3/model-1'].includes(candidate.id));
    expect(four.repeat(72, fewer)).toEqual(['death:old0.model.1', 'death:old1.model.1', 'death:old2.model.1', 'death:old3.model.1']);
  });

  it('holds a diff when the catalog size changes by more than 20 percent, in either direction', () => {
    const memory = big();
    const all = memory.sightings.map((sighting) => sighting.entry);
    // 40 entries: 31 left is a change of 22.5 percent; 32 left is exactly 20 percent.
    expect(memory.observe(all.slice(0, 31)).breach).toBe('the catalog went from 40 to 31 entries, a change of more than 20 percent');
    expect(memory.observation?.seq).toBe(1);
    expect(memory.observe(all.slice(0, 32)).breach).toBeNull();
    const grown = big();
    expect(grown.observe([...all, ...newcomers(9)])).toMatchObject({ breach: 'the catalog went from 40 to 49 entries, a change of more than 20 percent', counts: { sizeChangeFraction: 0.225 } });
    expect(grown.observe([...all, ...newcomers(8)]).breach).toBeNull();
  });

  it('never yields a birth or a death from a glitch: 40 percent vanish for two observations, then return', () => {
    const memory = big();
    const all = memory.sightings.map((sighting) => sighting.entry);
    const signals = [memory.observe(all.slice(0, 24)), memory.observe(all.slice(0, 24)), memory.observe(all), memory.observe(all)];
    expect(signals.map((diff) => diff.breach !== null)).toEqual([true, true, false, false]);
    // What the engine would pass on: nothing from a held diff, and nothing at all here.
    expect(signals.filter((diff) => diff.breach === null).flatMap((diff) => diff.signals)).toEqual([]);
    expect(memory.sightings.every((sighting) => sighting.present && sighting.sinceSeq === 1)).toBe(true);
  });

  it('lets a released observation through, whatever its size', () => {
    const memory = big();
    const all = memory.sightings.map((sighting) => sighting.entry);
    expect(memory.observe(all.slice(0, 20)).breach).not.toBeNull();
    const released = memory.observe(all.slice(0, 20), rules, { released: true });
    expect(released.breach).toBeNull();
    expect(released.counts.sizeChangeFraction).toBe(0.5);
    expect(memory.observation).toMatchObject({ seq: 2, size: 20 });
  });

  it('takes its thresholds from the rules', () => {
    const strict = rulesWith((changed) => Object.assign(changed.admission.quarantine, { maxBirths: 0, maxCatalogChangeFraction: 0.01 }));
    const memory = big();
    const all = memory.sightings.map((sighting) => sighting.entry);
    expect(memory.observe(all.slice(0, 39), strict).breach).toContain('a change of more than 1 percent');
    memory.repeat(2, [...all, ...newcomers(1)], rulesWith((changed) => (changed.admission.quarantine.maxCatalogChangeFraction = 1)));
    expect(memory.observe([...all, ...newcomers(1)], rulesWith((changed) => Object.assign(changed.admission.quarantine, { maxBirths: 0, maxCatalogChangeFraction: 1 }))).breach).toBe('1 births in one run, more than 0');
  });
});

describe('interpretCatalog, with the registry', () => {
  const engineWith = (registry: FakeRegistry) => createInterpretingEngine({ model: new FakeModel({ clock: new ManualClock('2026-03-01T00:00:00.000Z'), reply: () => ({ records: [] }) }), registry });
  const forty = BASE;

  it('stores each observation, and returns the signals of confirmed differences', async () => {
    const registry = new FakeRegistry();
    const engine = engineWith(registry);
    expect(await engine.interpretCatalog({ hourId: '2026-03-01T01', entries: BASE, rules })).toEqual({ signals: [], unclassified: [], hold: null });
    expect(await registry.latestObservation()).toEqual({ seq: 1, hourId: '2026-03-01T01', size: 40 });
    expect((await registry.listSightings()).map((sighting) => sighting.catalogId)).toEqual(BASE.map((candidate) => candidate.id).sort(compareText));
    expect((await registry.listEntities()).map((entity) => entity.id)).toEqual(expect.arrayContaining(['anthropic', 'anthropic.claude-opus.4-8', 'anthropic.claude-sonnet.4-5', 'openai', 'openai.gpt.5']));
    expect((await registry.listAliases()).length).toBeGreaterThanOrEqual(80);
    const newcomer = entry('google/gemini-3.1-pro');
    await engine.interpretCatalog({ hourId: '2026-03-01T02', entries: [...BASE, newcomer], rules });
    await engine.interpretCatalog({ hourId: '2026-03-01T03', entries: [...BASE, newcomer], rules });
    const third = await engine.interpretCatalog({ hourId: '2026-03-01T04', entries: [...BASE, newcomer], rules });
    expect(third.signals.map((signal) => signal.kind)).toEqual(['birth']);
    expect(await registry.getEntity('google.gemini-pro.3-1')).toMatchObject({ kind: 'model', status: 'registered' });
    expect((await registry.latestObservation())?.seq).toBe(4);
  });

  it('writes a hold for a quarantined diff, applies nothing, and returns no signals', async () => {
    const registry = new FakeRegistry();
    const engine = engineWith(registry);
    await engine.interpretCatalog({ hourId: '2026-03-01T01', entries: forty, rules });
    const held = await engine.interpretCatalog({ hourId: '2026-03-01T02', entries: forty.slice(0, 24), rules });
    expect(held.signals).toEqual([]);
    expect(held.unclassified).toEqual([]);
    expect(held.hold).toMatchObject({ openedHour: '2026-03-01T02', status: 'open', resolvedHour: null, reason: 'the catalog went from 40 to 24 entries, a change of more than 20 percent', observation: { seq: 2, size: 24 }, counts: { births: 0, deaths: 0, sizeChangeFraction: 0.4 } });
    expect(held.hold?.sightings).toHaveLength(16);
    expect(await registry.listHolds('open')).toHaveLength(1);
    // The registry keeps its last good observation.
    expect((await registry.latestObservation())?.seq).toBe(1);
    expect((await registry.listSightings()).every((sighting) => sighting.present)).toBe(true);
  });

  it('replaces an open hold by the next look at the catalog, held or not', async () => {
    const registry = new FakeRegistry();
    const engine = engineWith(registry);
    await engine.interpretCatalog({ hourId: '2026-03-01T01', entries: forty, rules });
    const first = await engine.interpretCatalog({ hourId: '2026-03-01T02', entries: forty.slice(0, 24), rules });
    const second = await engine.interpretCatalog({ hourId: '2026-03-01T03', entries: forty.slice(0, 24), rules });
    expect(second.hold?.id).not.toBe(first.hold?.id);
    expect((await registry.listHolds('open')).map((hold) => hold.id)).toEqual([second.hold?.id]);
    expect((await registry.listHolds('superseded')).map((hold) => hold.id)).toEqual([first.hold?.id]);
    const normal = await engine.interpretCatalog({ hourId: '2026-03-01T04', entries: forty, rules });
    expect(normal.hold).toBeNull();
    expect(await registry.listHolds('open')).toEqual([]);
    expect(await registry.listHolds('superseded')).toHaveLength(2);
    expect((await registry.latestObservation())?.seq).toBe(2);
  });

  it('applies the next observation after the owner releases a hold, and only that one', async () => {
    const registry = new FakeRegistry();
    const engine = engineWith(registry);
    await engine.interpretCatalog({ hourId: '2026-03-01T01', entries: forty, rules });
    const held = await engine.interpretCatalog({ hourId: '2026-03-01T02', entries: forty.slice(0, 24), rules });
    await registry.resolveHold(held.hold?.id ?? '', 'released', '2026-03-01T02');
    const applied = await engine.interpretCatalog({ hourId: '2026-03-01T03', entries: forty.slice(0, 24), rules });
    expect(applied.hold).toBeNull();
    expect(await registry.latestObservation()).toEqual({ seq: 2, hourId: '2026-03-01T03', size: 24 });
    // The release is used up: the next oversized change is held again.
    const again = await engine.interpretCatalog({ hourId: '2026-03-01T04', entries: forty.slice(0, 10), rules });
    expect(again.hold).not.toBeNull();
  });

  it('classifies an entry against what is registered', async () => {
    const registry = new FakeRegistry();
    const engine = engineWith(registry);
    expect(await engine.classify(OPUS, rules)).toMatchObject({ category: 'new_house', citizenId: 'anthropic.claude-opus.4-8' });
    await engine.interpretCatalog({ hourId: '2026-03-01T01', entries: BASE, rules });
    expect((await engine.classify(OPUS, rules)).category).toBe('same_citizen');
    expect((await engine.classify(entry('anthropic/claude-opus-5'), rules)).category).toBe('heir');
    expect((await engine.classify(entry('anthropic/claude-haiku-4.5'), rules)).category).toBe('sibling');
  });
});
