// S4.22 (the 40 hand-labelled ids), S4.23 (the whole saved catalog) and S4.24 (the backtest).
import { readFileSync, writeFileSync } from 'node:fs';

import { IDENTITY_CATEGORIES, IdentityExpectationsSchema, IdentitySchema } from '@modelora/contracts';
import type { CatalogEntry, IdentityCategory, RegistryEntity } from '@modelora/contracts';
import { FakeModel, FakeRegistry, readRepoJson, repoPath, rulesWith, sampleCatalogEntry, sampleRegistryEntity, savedCatalog, shippedRules } from '@modelora/testkit';
import { ManualClock, compareText, eachInOrder } from '@modelora/utilities';
import { describe, expect, it } from 'vitest';

import { canonicalFirst, capabilitiesOf, citizenIdOf, classifyId, compareGenerations, familyOfLine, isAtOrBelowFloor, lineIdOf, parseCatalogId, portraitOf, realNameOf, priceLevelOf, slugify, viewOf } from './identity.ts';
import { createInterpretingEngine } from './index.ts';

const rules = shippedRules();
const identity = rules.identity;
const NOTHING = viewOf([], identity);

function model(id: string, houseId: string, lineId: string, generation: string): RegistryEntity {
  return sampleRegistryEntity({ id, houseId, lineId, generation, portrait: null });
}

/** Registers what a classification found, as the catalog path does. */
function register(entities: RegistryEntity[], found: { citizenId: string | null; houseId: string | null; lineId: string | null; generation: string | null }): void {
  if (found.citizenId === null || found.houseId === null || found.lineId === null || found.generation === null) return;
  if (!entities.some((entity) => entity.id === found.citizenId)) entities.push(model(found.citizenId, found.houseId, found.lineId, found.generation));
}

const parsed = (catalogId: string) => {
  const result = parseCatalogId(catalogId, identity);
  return result.ok ? `${lineIdOf(result.parsed)} @ ${result.parsed.generation}` : `unreadable: ${result.reason}`;
};

describe('the identity classifier (S4.22)', () => {
  const expectations = IdentityExpectationsSchema.parse(readRepoJson('scenarios/fixtures/identity-expected.json'));

  it('matches all 40 hand-labelled expectations, classified in order against a registry that starts empty', () => {
    const entities: RegistryEntity[] = [];
    const wrong: string[] = [];
    for (const expected of expectations.entries) {
      const found = classifyId(expected.catalogId, viewOf(entities, identity), identity);
      const matches = found.category === expected.category && found.houseId === expected.houseId && found.lineId === expected.lineId && found.generation === expected.generation;
      if (!matches) wrong.push(`${expected.catalogId}: expected ${expected.category} ${String(expected.lineId)} ${String(expected.generation)}, got ${found.category} ${String(found.lineId)} ${String(found.generation)}`);
      expect(IdentitySchema.safeParse(found).success).toBe(true);
      register(entities, found);
    }
    expect(wrong).toEqual([]);
    expect(expectations.entries).toHaveLength(40);
  });

  it('covers every category in the labelled set', () => {
    expect([...new Set(expectations.entries.map((entry) => entry.category))].sort(compareText)).toEqual([...IDENTITY_CATEGORIES].sort(compareText));
  });
});

describe('reading a catalog id (6.2)', () => {
  it('takes the maker as the house and strips variant tags after a colon', () => {
    expect(parsed('anthropic/claude-opus-4.8')).toBe('anthropic.claude-opus @ 4.8');
    expect(parsed('anthropic/claude-opus-4.8:batch')).toBe('anthropic.claude-opus @ 4.8');
    expect(parsed('Meta_Llama/Llama-4-Scout:free')).toBe('meta-llama.llama-scout @ 4');
    expect(parsed('x-ai/grok-4.20-multi-agent')).toBe('x-ai.grok-multi-agent @ 4.20');
  });

  it('strips date stamps in every form they come in', () => {
    expect(parsed('openai/gpt-4o-2024-08-06')).toBe('openai.gpt-o @ 4');
    expect(parsed('qwen/qwen3.5-plus-20260420')).toBe('qwen.qwen-plus @ 3.5');
    expect(parsed('qwen/qwen3.5-plus-02-15')).toBe('qwen.qwen-plus @ 3.5');
    expect(parsed('deepseek/deepseek-chat-v3-0324')).toBe('deepseek.deepseek @ 3');
    expect(parsed('cohere/command-r-08-2024')).toBe('cohere.command-r @ 0');
    expect(parsed('cohere/command-r7b-12-2024')).toBe('cohere.command-r-7b @ 0');
    expect(parsed('mistralai/mistral-large-2512')).toBe('mistralai.mistral-large @ 0');
    expect(parsed('anthropic/claude-3-5-sonnet-240620')).toBe('anthropic.claude-sonnet @ 3.5');
    // A version number just before a date keeps its meaning.
    expect(parsed('openai/gpt-5-2026-01-01')).toBe('openai.gpt @ 5');
    expect(parsed('openai/gpt-5-12-2026')).toBe('openai.gpt @ 5');
    expect(parsed('vendor/model-3-15-06-2026')).toBe('vendor.model @ 3');
    // A lone short number is a version, not a date.
    expect(parsed('openai/model-12')).toBe('openai.model @ 12');
    expect(parsed('openai/model-12-4')).toBe('openai.model @ 12.4');
  });

  it('strips the noise words of the rules', () => {
    expect(parsed('google/gemini-2.5-pro-preview')).toBe('google.gemini-pro @ 2.5');
    expect(parsed('meta-llama/llama-3.3-70b-instruct')).toBe('meta-llama.llama-70b @ 3.3');
    expect(parsed('google/gemma-3-27b-it')).toBe('google.gemma-27b @ 3');
    const noisier = rulesWith((changed) => changed.identity.noise.push('opus')).identity;
    const result = parseCatalogId('anthropic/claude-opus-4.8', noisier);
    expect(result.ok && lineIdOf(result.parsed)).toBe('anthropic.claude');
  });

  it('splits family, version and tier: adjacent numbers are one version, a letter stuck to a number is its own word', () => {
    expect(parsed('mistralai/mistral-large-4-0')).toBe('mistralai.mistral-large @ 4.0');
    expect(parsed('mistralai/mistral-medium-3-5')).toBe('mistralai.mistral-medium @ 3.5');
    expect(parsed('openai/o3-pro')).toBe('openai.o-pro @ 3');
    expect(parsed('openai/gpt-4o-mini')).toBe('openai.gpt-o-mini @ 4');
    expect(parsed('moonshotai/kimi-k2.5')).toBe('moonshotai.kimi-k @ 2.5');
    expect(parsed('deepseek/deepseek-chat-v3.1')).toBe('deepseek.deepseek @ 3.1');
    expect(parsed('liquid/lfm-3-1.7b')).toBe('liquid.lfm-1-7b @ 3');
    expect(parsed('perplexity/sonar')).toBe('perplexity.sonar @ 0');
  });

  it('tells the family from the tier, so sibling lines can be recognised', () => {
    const family = (catalogId: string) => {
      const result = parseCatalogId(catalogId, identity);
      return result.ok ? result.parsed.family : null;
    };
    expect(family('anthropic/claude-opus-4.8')).toBe('claude');
    expect(family('openai/gpt-6.2-sol-pro')).toBe('gpt-sol');
    expect(family('google/gemini-3.1-flash-lite')).toBe('gemini');
    expect(family('google/gemma-3-27b-it')).toBe('gemma');
    expect(family('openai/gpt-4o')).toBe('gpt-o');
    expect(familyOfLine('google.gemini-flash-lite', 'google', identity)).toBe('gemini');
    expect(familyOfLine('google.gemma-27b', 'google', identity)).toBe('gemma');
    expect(familyOfLine('openai.gpt-sol-pro', 'openai', identity)).toBe('gpt-sol');
    expect(familyOfLine('liquid.lfm-1.7b', 'liquid', identity)).toBe('lfm');
    expect(familyOfLine('gpt-mini', 'openai', identity)).toBe('gpt');
  });

  it('says why an id cannot be read', () => {
    expect(parsed('amazon/nova-2-lite-v1')).toBe('unreadable: the id has version numbers in more than one place');
    expect(parsed('openai/gpt-5.4-image-2')).toBe('unreadable: the id has version numbers in more than one place');
    expect(parsed('no-slash-here')).toBe('unreadable: the id is not of the form maker/slug');
    expect(parsed('maker/')).toBe('unreadable: the id is not of the form maker/slug');
    expect(parsed('/slug-1')).toBe('unreadable: the id is not of the form maker/slug');
    expect(parsed('maker/:free')).toBe('unreadable: the id is not of the form maker/slug');
    expect(parsed('maker/pro-max-4')).toBe('unreadable: the id has no family name');
    expect(parsed('maker/4.5')).toBe('unreadable: the id has no family name');
    expect(parsed(`maker/${'verylongword-'.repeat(12)}1`)).toBe('unreadable: the id does not give a usable citizen id');
  });

  it('applies a hand correction from the rules to an id it cannot read', () => {
    const corrected = rulesWith((changed) => (changed.identity.overrides['amazon/nova-2-lite-v1'] = { family: 'Nova', generation: '2' })).identity;
    const result = parseCatalogId('amazon/nova-2-lite-v1', corrected);
    expect(result).toEqual({ ok: true, parsed: { houseId: 'amazon', lineSlug: 'nova-lite', family: 'nova', generation: '2' } });
    expect(classifyId('amazon/nova-2-lite-v1', NOTHING, corrected)).toMatchObject({ category: 'new_house', citizenId: 'amazon.nova-lite.2' });
  });

  it('builds ids from the parts: house, line, and the generation written with dashes (D-017)', () => {
    expect(lineIdOf({ houseId: 'anthropic', lineSlug: 'claude-opus' })).toBe('anthropic.claude-opus');
    expect(citizenIdOf({ houseId: 'anthropic', lineSlug: 'claude-opus', generation: '4.8' })).toBe('anthropic.claude-opus.4-8');
    expect(citizenIdOf({ houseId: 'x-ai', lineSlug: 'grok', generation: '0' })).toBe('x-ai.grok.0');
    expect(slugify('  Meta_Llama!! ')).toBe('meta-llama');
    expect(slugify('___')).toBe('');
    expect(slugify('A--B')).toBe('a-b');
  });

  it('compares generations number by number', () => {
    expect(compareGenerations('4.20', '4.8')).toBe(1);
    expect(compareGenerations('4.8', '4.20')).toBe(-1);
    expect(compareGenerations('5', '4.9')).toBe(1);
    expect(compareGenerations('4', '4.0')).toBe(0);
    expect(compareGenerations('4.0.1', '4')).toBe(1);
    expect(compareGenerations('0', '1')).toBe(-1);
    expect(['4.8', '5', '4.20', '4.1', '0'].sort(compareGenerations)).toEqual(['0', '4.1', '4.8', '4.20', '5']);
  });
});

describe('the situations of Section 6.2', () => {
  const registry = viewOf(
    [
      sampleRegistryEntity({ id: 'anthropic', kind: 'house', houseId: null, lineId: null, generation: null, portrait: null }),
      model('anthropic.claude-opus.4-5', 'anthropic', 'anthropic.claude-opus', '4.5'),
      model('anthropic.claude-opus.4-8', 'anthropic', 'anthropic.claude-opus', '4.8'),
      sampleRegistryEntity({ id: 'institution.router', kind: 'institution', houseId: null, lineId: null, generation: null, portrait: null }),
    ],
    identity,
  );
  const category = (catalogId: string, view = registry): IdentityCategory => classifyId(catalogId, view, identity).category;

  it('same line, same generation, different stamp or tag: the same citizen', () => {
    expect(category('anthropic/claude-opus-4.8')).toBe('same_citizen');
    expect(category('anthropic/claude-opus-4.8:batch')).toBe('same_citizen');
    expect(category('anthropic/claude-opus-4.8-20260101')).toBe('same_citizen');
  });

  it('same line, higher generation: an heir; lower than a registered one: an ancestor', () => {
    expect(classifyId('anthropic/claude-opus-5', registry, identity)).toEqual({ catalogId: 'anthropic/claude-opus-5', category: 'heir', houseId: 'anthropic', lineId: 'anthropic.claude-opus', generation: '5', citizenId: 'anthropic.claude-opus.5', reason: null });
    expect(category('anthropic/claude-opus-4.1')).toBe('ancestor');
    // Between two registered generations is not newest, so not an heir.
    expect(category('anthropic/claude-opus-4.6')).toBe('ancestor');
  });

  it('same house and family, different tier: a sibling line; a new family in a known house: a new line', () => {
    expect(category('anthropic/claude-sonnet-4.5')).toBe('sibling');
    expect(category('anthropic/claude-haiku-9')).toBe('sibling');
    expect(category('anthropic/harmony-1')).toBe('new_line');
    expect(category('anthropic/harmony-pro-1')).toBe('new_line');
  });

  it('a maker never seen before: a new house; a house registered without models counts as known', () => {
    expect(category('newmaker/thing-1')).toBe('new_house');
    expect(category('anthropic/claude-opus-4.8', NOTHING)).toBe('new_house');
    const emptyHouse = viewOf([sampleRegistryEntity({ id: 'newmaker', kind: 'house', houseId: null, lineId: null, generation: null, portrait: null })], identity);
    expect(category('newmaker/thing-1', emptyHouse)).toBe('new_line');
  });

  it('an entry that is not a single chat-capable model: ignored, or an institution', () => {
    expect(classifyId('~anthropic/claude-opus-latest', registry, identity)).toEqual({ catalogId: '~anthropic/claude-opus-latest', category: 'ignored', houseId: null, lineId: null, generation: null, citizenId: null, reason: 'an alias that points at another entry' });
    expect(classifyId('openai/gpt-chat-latest', registry, identity).reason).toBe('an alias for the newest model of a line');
    expect(category('meta-llama/llama-guard-4-12b')).toBe('ignored');
    expect(category('openai/text-embedding-3-small')).toBe('ignored');
    expect(classifyId('openrouter/auto', registry, identity)).toMatchObject({ category: 'institution', reason: 'a router, not a single model', citizenId: null });
    expect(category('nvidia/switchyard')).toBe('institution');
  });

  it('an entry the rules cannot parse: unclassified, with the reason', () => {
    expect(classifyId('amazon/nova-2-lite-v1', registry, identity)).toEqual({ catalogId: 'amazon/nova-2-lite-v1', category: 'unclassified', houseId: null, lineId: null, generation: null, citizenId: null, reason: 'the id has version numbers in more than one place' });
    expect(classifyId('', registry, identity)).toMatchObject({ catalogId: '(empty)', category: 'unclassified' });
    expect(classifyId('x'.repeat(500), registry, identity).catalogId).toHaveLength(200);
  });

  it('reads the registry into what the classifier needs', () => {
    expect([...registry.houses]).toEqual(['anthropic']);
    expect([...registry.models].sort(compareText)).toEqual(['anthropic.claude-opus.4-5', 'anthropic.claude-opus.4-8']);
    expect(registry.generationsOfLine.get('anthropic.claude-opus')).toEqual(['4.5', '4.8']);
    expect([...(registry.familiesOfHouse.get('anthropic') ?? [])]).toEqual(['claude']);
  });
});

describe('portraits', () => {
  const entry = sampleCatalogEntry({ id: 'anthropic/claude-opus-4.8', name: 'Anthropic: Claude Opus 4.8', createdAt: 1_779_905_091, contextLength: 1_000_000, inputModalities: ['text', 'Image', 'file'], outputModalities: ['text'], supportedParameters: ['tools', 'reasoning'], completionPrice: 25 });
  const older = viewOf([model('anthropic.claude-opus.4-5', 'anthropic', 'anthropic.claude-opus', '4.5'), model('anthropic.claude-opus.4-1', 'anthropic', 'anthropic.claude-opus', '4.1'), model('anthropic.claude-opus.5', 'anthropic', 'anthropic.claude-opus', '5')], identity);

  it('turn a catalog entry into everything the village needs to know of a model', () => {
    const result = parseCatalogId(entry.id, identity);
    if (!result.ok) throw new Error('expected a readable id');
    expect(portraitOf(entry, result.parsed, older, identity)).toEqual({
      id: 'anthropic.claude-opus.4-8',
      houseId: 'anthropic',
      houseName: 'Anthropic',
      lineId: 'anthropic.claude-opus',
      generation: '4.8',
      displayName: 'Claude Opus 4.8',
      // The newest registered generation older than this one.
      parentId: 'anthropic.claude-opus.4-5',
      capabilities: ['base:chat', 'ctx:long', 'ctx:vast', 'in:file', 'in:image', 'in:text', 'out:text', 'param:reasoning', 'param:tools'],
      contextLength: 1_000_000,
      priceLevel: 82,
      createdAt: 1_779_905_091,
    });
    expect(portraitOf(entry, result.parsed, NOTHING, identity).parentId).toBeNull();
  });

  it('name a model as its maker does, without the maker and without a variant tag', () => {
    expect(realNameOf({ id: 'openai/gpt-4o-mini', name: 'OpenAI: GPT-4o-mini' })).toBe('GPT-4o-mini');
    expect(realNameOf({ id: 'meta-llama/llama-3.3-70b-instruct', name: 'Meta: Llama 3.3 70B Instruct' })).toBe('Llama 3.3 70B Instruct');
    expect(realNameOf({ id: 'google/gemma-4-26b-a4b-it:free', name: 'Google: Gemma 4 26B A4B  (free)' })).toBe('Gemma 4 26B A4B');
    expect(realNameOf({ id: 'z-ai/glm-5.3-flash:batch', name: 'Z.ai: GLM 5.3 Flash (batch)' })).toBe('GLM 5.3 Flash');
    // Some names carry no maker at all; they are used as they are.
    expect(realNameOf({ id: 'reka/reka-edge', name: 'Reka Edge' })).toBe('Reka Edge');
    // A brand with a colon in it loses only its first part.
    expect(realNameOf({ id: 'lab/x', name: 'Lab: Model: Turbo' })).toBe('Model: Turbo');
    expect(realNameOf({ id: 'lab/very-long', name: `Lab: ${'Long '.repeat(30)}` })).toHaveLength(80);
    // Only a bracketed tag at the very end goes, with the spaces around it.
    expect(realNameOf({ id: 'lab/x', name: 'Lab: Model (free)   ' })).toBe('Model');
    expect(realNameOf({ id: 'lab/x', name: 'Lab: Model (beta) Turbo' })).toBe('Model (beta) Turbo');
    expect(realNameOf({ id: 'lab/x', name: 'Lab: Model (a) b)' })).toBe('Model (a) b)');
    expect(realNameOf({ id: 'lab/x', name: 'Lab: Model b)' })).toBe('Model b)');
    // A slash in a name of several words is part of the name, not an id.
    expect(realNameOf({ id: 'lab/x', name: 'Lab: Coder 2 / Mini' })).toBe('Coder 2 / Mini');
  });

  it('read a name from the catalog in time that grows with its length, not its square', () => {
    // The regular expression this replaced took about 3 seconds on such a name (D-063).
    const started = performance.now();
    expect(realNameOf({ id: 'lab/x', name: `Lab: A${' '.repeat(200_000)}B (free)` })).toBe('A B');
    expect(performance.now() - started).toBeLessThan(500);
  });

  it('make a name from the id when the catalog gives no real one', () => {
    // A name that is the id again, empty, or only a tag, is no name.
    expect(realNameOf({ id: 'oakhouse/ember-1', name: 'oakhouse/ember-1' })).toBeNull();
    expect(realNameOf({ id: 'lab/x', name: '' })).toBeNull();
    expect(realNameOf({ id: 'lab/x', name: 'Lab: (free)' })).toBeNull();
    expect(realNameOf({ id: 'lab/x', name: 'Lab: lab/x' })).toBeNull();
    const result = parseCatalogId('some-new-lab/glimpse', identity);
    if (!result.ok) throw new Error('expected a readable id');
    expect(portraitOf(sampleCatalogEntry({ id: 'some-new-lab/glimpse', name: 'some-new-lab/glimpse' }), result.parsed, NOTHING, identity)).toMatchObject({ houseName: 'Some New Lab', displayName: 'Glimpse', generation: '0' });
    const sized = parseCatalogId('meta-llama/llama-3.3-70b-instruct', identity);
    if (!sized.ok) throw new Error('expected a readable id');
    expect(portraitOf(sampleCatalogEntry({ id: 'meta-llama/llama-3.3-70b-instruct', name: '' }), sized.parsed, NOTHING, identity).displayName).toBe('Llama 70B 3.3');
  });

  it('map the completion price to a level from 0 to 100 on a log scale', () => {
    const scale = identity.priceLevel;
    expect(priceLevelOf(0.05, scale)).toBe(0);
    expect(priceLevelOf(100, scale)).toBe(100);
    expect(priceLevelOf(1000, scale)).toBe(100);
    expect(priceLevelOf(0.01, scale)).toBe(0);
    expect(priceLevelOf(0, scale)).toBe(0);
    expect(priceLevelOf(-1, scale)).toBe(0);
    // The geometric middle of 0.05 and 100 is about 2.24.
    expect(priceLevelOf(Math.sqrt(0.05 * 100), scale)).toBe(50);
    expect(priceLevelOf(15, scale)).toBe(75);
    expect(priceLevelOf(Number.NaN, scale)).toBe(0);
    // A floor that is not a number gives 0 too, whatever the price.
    expect(priceLevelOf(15, { ...scale, floorPrice: Number.NaN })).toBe(0);
    expect(priceLevelOf(Number.NaN, { ...scale, floorPrice: Number.NaN })).toBe(0);
  });

  it('call a price at or below the floor exactly when it is not above it, NaN on either side included', () => {
    const values = [Number.NaN, Number.NEGATIVE_INFINITY, -1, -0, 0, 0.05, 0.0500001, 1, 100, Number.POSITIVE_INFINITY];
    for (const price of values) {
      for (const floor of values) expect(isAtOrBelowFloor(price, floor), `${String(price)} against ${String(floor)}`).not.toBe(price > floor);
    }
    expect(isAtOrBelowFloor(Number.NaN, 0.05)).toBe(true);
    expect(isAtOrBelowFloor(15, Number.NaN)).toBe(true);
    expect(isAtOrBelowFloor(0.05, 0.05)).toBe(true);
    expect(isAtOrBelowFloor(0.06, 0.05)).toBe(false);
  });

  it('normalise capability keys, with context length as a capability', () => {
    expect(capabilitiesOf(sampleCatalogEntry({ contextLength: 199_999, inputModalities: [' Text '], outputModalities: [], supportedParameters: [] }), identity)).toEqual(['base:chat', 'in:text']);
    expect(capabilitiesOf(sampleCatalogEntry({ contextLength: 200_000, inputModalities: [], outputModalities: [], supportedParameters: [] }), identity)).toEqual(['base:chat', 'ctx:long']);
    expect(capabilitiesOf(sampleCatalogEntry({ contextLength: 0, inputModalities: ['text', 'text'], outputModalities: ['text'], supportedParameters: ['x'.repeat(100)] }), identity)).toEqual(['base:chat', 'in:text', 'out:text', `param:${'x'.repeat(54)}`]);
  });

  it('prefer the plain id over tagged variants and dated snapshots when several stand for one citizen', () => {
    const ids = ['openai/gpt-4o:batch', 'openai/gpt-4o-2024-08-06', 'openai/gpt-4o', 'openai/gpt-4o-2024-05-13', 'openai/gpt-4o-2024-08-06:tee'];
    expect([...ids].sort(canonicalFirst)).toEqual(['openai/gpt-4o', 'openai/gpt-4o-2024-05-13', 'openai/gpt-4o-2024-08-06', 'openai/gpt-4o:batch', 'openai/gpt-4o-2024-08-06:tee']);
    expect(canonicalFirst('a/b', 'a/b')).toBe(0);
    expect(canonicalFirst('a/bb', 'a/c')).toBe(1);
  });
});

describe('the saved real catalog (S4.23)', () => {
  it('puts every entry in exactly one category, with at most 5 percent unclassified, and records the counts', async () => {
    const catalog = (await savedCatalog()).sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));
    const entities: RegistryEntity[] = [];
    const counts = Object.fromEntries(IDENTITY_CATEGORIES.map((category) => [category, 0])) as Record<IdentityCategory, number>;
    const unclassified: string[] = [];
    for (const entry of catalog) {
      const found = classifyId(entry.id, viewOf(entities, identity), identity);
      expect(IDENTITY_CATEGORIES).toContain(found.category);
      counts[found.category] += 1;
      if (found.category === 'unclassified') unclassified.push(entry.id);
      register(entities, found);
    }
    const total = catalog.length;
    expect(total).toBe(474);
    expect(Object.values(counts).reduce((sum, count) => sum + count, 0)).toBe(total);
    expect(counts.unclassified / total).toBeLessThanOrEqual(0.05);

    const listed = unclassified.map((id) => `\`${id}\``).join(', ') || 'none';
    const lines = [
      `Entries: ${String(total)}, read in order of creation date against a registry that starts empty.`,
      '',
      '| Category | Entries |',
      '|---|---|',
      ...IDENTITY_CATEGORIES.map((category) => `| \`${category}\` | ${String(counts[category])} |`),
      '',
      `Unclassified: ${((100 * counts.unclassified) / total).toFixed(1)} percent (${listed}).`,
      `Distinct citizens: ${String(entities.length)}. Distinct lines: ${String(new Set(entities.map((entity) => entity.lineId)).size)}. Houses: ${String(new Set(entities.map((entity) => entity.houseId)).size)}.`,
    ].join('\n');
    const path = repoPath('docs/DECISIONS.md');
    const decisions = readFileSync(path, 'utf8');
    const block = /<!-- S4\.23:start -->\n[\s\S]*?\n<!-- S4\.23:end -->/;
    expect(block.test(decisions)).toBe(true);
    const updated = decisions.replace(block, `<!-- S4.23:start -->\n${lines}\n<!-- S4.23:end -->`);
    // Written only when the counts have changed, so the test leaves a clean tree behind.
    if (updated !== decisions) writeFileSync(path, updated);
    expect(readFileSync(path, 'utf8')).toContain(`| \`unclassified\` | ${String(counts.unclassified)} |`);
  });
});

describe('the backtest (S4.24)', () => {
  it('feeds the saved catalog in order of creation date over the last 12 months and never throws', async () => {
    const catalog = await savedCatalog();
    const newest = Math.max(...catalog.map((entry) => entry.createdAt));
    const yearAgo = newest - 365 * 24 * 60 * 60;
    const registry = new FakeRegistry();
    const engine = createInterpretingEngine({ model: new FakeModel({ clock: new ManualClock('2026-12-10T12:00:00.000Z'), reply: () => ({ records: [] }) }), registry });
    const asOf = (time: number): CatalogEntry[] => catalog.filter((entry) => entry.createdAt <= time);

    // The catalog as it stood a year ago is the baseline. Then the catalog as it stood every two
    // weeks, each seen four hours running, so that the persistence rule is met and a held diff can
    // be released and applied.
    let hour = 0;
    const observe = async (entries: CatalogEntry[]) => {
      hour += 1;
      const day = String(1 + Math.floor(hour / 24)).padStart(2, '0');
      return engine.interpretCatalog({ hourId: `2026-01-${day}T${String(hour % 24).padStart(2, '0')}`, entries, rules });
    };
    const baseline = await observe(asOf(yearAgo));
    // The baseline registers what is there without announcing anyone; an id it cannot read is still reported.
    expect(baseline.signals).toEqual([]);
    expect(baseline.hold).toBeNull();
    expect(baseline.unclassified.map((entry) => entry.catalogId)).toEqual(['amazon/nova-2-lite-v1']);

    const kinds: Record<string, number> = {};
    let holds = 0;
    const fortnights = Array.from({ length: 26 }, (_, index) => asOf(yearAgo + (index + 1) * 14 * 24 * 60 * 60));
    const looks = fortnights.flatMap((entries) => [entries, entries, entries, entries]);
    // One after another: each observation is diffed against what the one before left in the registry.
    await eachInOrder(looks, async (entries) => {
      const result = await observe(entries);
      if (result.hold !== null) {
        holds += 1;
        // The owner looks at the hold and releases it: the next observation is applied.
        await registry.resolveHold(result.hold.id, 'released', result.hold.openedHour);
      }
      for (const signal of result.signals) kinds[signal.kind] = (kinds[signal.kind] ?? 0) + 1;
    });
    // A year of real catalog history yields births and heirs, and trips the quarantine when many arrive at once.
    expect((kinds.birth ?? 0) + (kinds.heir_born ?? 0)).toBeGreaterThan(100);
    expect(holds).toBeGreaterThan(0);
    expect(kinds.death).toBeUndefined();
    const entities = await registry.listEntities();
    expect(entities.filter((entity) => entity.kind === 'model').length).toBeGreaterThan(100);
    expect(entities.filter((entity) => entity.kind === 'house').length).toBeGreaterThan(20);
  }, 120_000);
});
