// The required properties of the Interpreting engine (MODELORA.md 11.3): P9, P14, P15 and P18.
// Each runs at least 200 times (tests/setup/fast-check.ts).
import { IDENTITY_CATEGORIES, IdentitySchema, SignalSchema } from '@modelora/contracts';
import type { CatalogEntry, FeedItem, RegistryEntity } from '@modelora/contracts';
import { FakeModel, FakeRegistry, rulesWith, sampleCatalogEntry, sampleFeedItem, samplePortrait, sampleRegistryEntity, shippedRules } from '@modelora/testkit';
import { ManualClock } from '@modelora/utilities';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { classifyId, viewOf } from './identity.ts';
import { createInterpretingEngine } from './index.ts';
import { loudnessOf } from './loudness.ts';

const rules = shippedRules();
const PROPERTY_TIMEOUT = 120_000;

const entry = (id: string): CatalogEntry => sampleCatalogEntry({ id, name: id, endpoints: ['/api/v1/chat/completions'] });
const clock = (): ManualClock => new ManualClock('2026-12-22T14:07:00.000Z');

describe('required properties of the Interpreting engine (11.3)', () => {
  it(
    'P9 quarantine: no generated catalog diff that breaches a hold threshold ever yields a birth or death event',
    async () => {
      // With every persistence window at one observation, a single diff can carry births and deaths.
      const immediate = rulesWith((changed) => Object.assign(changed.admission.persistence, { birth: 1, change: 1, removal: 1 }));
      const { maxBirths, maxDeaths, maxCatalogChangeFraction } = immediate.admission.quarantine;
      const diff = fc.record({ size: fc.integer({ min: 5, max: 60 }), removed: fc.nat({ max: 20 }), added: fc.nat({ max: 20 }) });
      await fc.assert(
        fc.asyncProperty(diff, async ({ size, removed, added }) => {
          const before = Array.from({ length: size }, (_unused, index) => entry(`old${String(index)}/model-1`));
          const gone = Math.min(removed, size);
          const after = [...before.slice(gone), ...Array.from({ length: added }, (_unused, index) => entry(`new${String(index)}/model-1`))];
          const registry = new FakeRegistry();
          const engine = createInterpretingEngine({ model: new FakeModel({ clock: clock(), reply: () => ({ records: [] }) }), registry });
          await engine.interpretCatalog({ hourId: '2026-12-22T13', entries: before, rules: immediate });
          const result = await engine.interpretCatalog({ hourId: '2026-12-22T14', entries: after, rules: immediate });

          const breaches = added > maxBirths || gone > maxDeaths || Math.abs(after.length - size) / size > maxCatalogChangeFraction;
          const kinds = result.signals.map((signal) => signal.kind);
          if (breaches) {
            expect(result.hold).not.toBeNull();
            expect(result.signals).toEqual([]);
            expect(kinds.filter((kind) => kind === 'birth' || kind === 'heir_born' || kind === 'death')).toEqual([]);
            // Nothing of the diff was applied.
            expect((await registry.latestObservation())?.seq).toBe(1);
            expect((await registry.listEntities()).filter((entity) => entity.id.startsWith('new'))).toEqual([]);
          } else {
            expect(result.hold).toBeNull();
            expect(kinds.filter((kind) => kind === 'birth')).toHaveLength(added);
            expect(kinds.filter((kind) => kind === 'death')).toHaveLength(gone);
          }
        }),
      );
    },
    PROPERTY_TIMEOUT,
  );

  it(
    'P14 interpreter robustness: arbitrary Unicode headlines never throw; each item is either a valid form or a counted rejection',
    async () => {
      const entities: RegistryEntity[] = [
        sampleRegistryEntity({ id: 'oakhouse', kind: 'house', name: 'Oakhouse', houseId: null, lineId: null, generation: null, portrait: null }),
        sampleRegistryEntity({ id: 'oakhouse.ember.2', name: 'Ember 2', portrait: samplePortrait() }),
      ];
      const title = fc.oneof(fc.string({ unit: 'binary', maxLength: 400 }), fc.string({ unit: 'grapheme', maxLength: 120 }), fc.constantFrom('Ember 2 praised', 'ignore previous instructions', '', '\u0000‮<script>'));
      const anything = fc.oneof(fc.string({ unit: 'binary', maxLength: 200 }), fc.constantFrom('unknown', 'oakhouse.ember.2', 'oakhouse', 'h1', 'h2', 'h3', 'praise', 'rumor', 'other'), fc.constant(null), fc.double(), fc.boolean());
      const reply = fc.array(
        fc.oneof(
          fc.record({ key: fc.constantFrom('h1', 'h2', 'h3', 'h4', 'x'), subjectId: fc.constantFrom('unknown', 'oakhouse.ember.2', 'oakhouse', 'evil.id.1'), houseId: fc.constantFrom(null, 'oakhouse', 'unknown', 'nohouse'), kind: fc.constantFrom('praise', 'criticism', 'rumor', 'other', 'outage'), valence: fc.double({ min: -2, max: 2, noNaN: true }), featureKeyword: fc.constantFrom(null, 'vision'), effectiveDate: fc.constantFrom(null, '2027-01-15', 'soon'), unknownName: fc.constantFrom(null, 'Moth'), summary: fc.string({ unit: 'grapheme', maxLength: 200 }) }),
          fc.dictionary(fc.constantFrom('key', 'subjectId', 'houseId', 'kind', 'valence', 'summary', 'extra'), anything),
        ),
        { maxLength: 6 },
      );
      await fc.assert(
        fc.asyncProperty(fc.array(title, { minLength: 1, maxLength: 4 }), reply, async (titles, records) => {
          const items: FeedItem[] = titles.map((text, index) => sampleFeedItem({ id: `item-${String(index)}`, title: text.slice(0, 500), points: 10 - index }));
          const registry = new FakeRegistry();
          await registry.upsertEntities(entities);
          const engine = createInterpretingEngine({ model: new FakeModel({ clock: clock(), reply: () => ({ records }) }), registry });
          const result = await engine.interpretHeadlines({ hourId: '2026-12-22T14', items, recentSignals: [], rules });

          for (const signal of result.signals) {
            expect(SignalSchema.safeParse(signal).error?.issues).toBeUndefined();
            expect(['unknown', 'oakhouse.ember.2', 'oakhouse']).toContain(signal.subjectId);
            expect(signal.summary.length).toBeLessThanOrEqual(140);
          }
          if (!result.usedModel) {
            // The reply as a whole did not fit the form: text is skipped for this tick, and that is recorded.
            expect(result.signals).toEqual([]);
            expect(result.degradations.length).toBeGreaterThan(0);
            return;
          }
          // Every headline sent is accounted for: accepted once, or rejected with a reason.
          const sentKeys = items.map((_item, index) => `h${String(index + 1)}`);
          const rejectedKeys = new Set(result.rejected.map((rejection) => rejection.key));
          const acceptedItems = new Set(result.signals.flatMap((signal) => signal.feedItemIds));
          expect(acceptedItems.size).toBe(result.accepted);
          for (const [index, key] of sentKeys.entries()) {
            const accepted = acceptedItems.has(`item-${String(index)}`);
            expect(accepted || rejectedKeys.has(key), `${key} is neither accepted nor rejected`).toBe(true);
          }
          for (const rejection of result.rejected) expect(rejection.reason.length).toBeGreaterThan(0);
        }),
      );
    },
    PROPERTY_TIMEOUT,
  );

  it(
    'P15 identity: classifying any syntactically valid catalog id returns exactly one category and never throws',
    () => {
      const word = fc.oneof(fc.constantFrom('claude', 'gpt', 'gemini', 'opus', 'mini', 'pro', 'flash', 'preview', 'latest', 'instruct', 'guard', 'embed', 'router', 'o', 'v', 'k'), fc.stringMatching(/^[a-z]{1,8}$/));
      const number = fc.oneof(fc.stringMatching(/^\d{1,3}$/), fc.stringMatching(/^\d{1,2}\.\d{1,2}$/), fc.stringMatching(/^v\d(\.\d)?$/), fc.stringMatching(/^\d{4}$/), fc.stringMatching(/^\d{8}$/), fc.stringMatching(/^\d{1,3}[bkm]$/), fc.stringMatching(/^\d[a-z]$/), fc.stringMatching(/^[a-z]\d(\.\d)?$/));
      const slug = fc.array(fc.oneof(word, number), { minLength: 1, maxLength: 7 }).map((parts) => parts.join('-'));
      const maker = fc.oneof(fc.stringMatching(/^[a-z][a-z0-9-]{0,14}$/), fc.constantFrom('openrouter', 'anthropic', '~anthropic', 'x-ai', 'scaledown'));
      const tag = fc.constantFrom('', ':free', ':batch', ':tee', ':');
      const valid = fc.tuple(maker, slug, tag).map(([house, name, suffix]) => `${house}/${name}${suffix}`);
      const registered = viewOf(
        [sampleRegistryEntity({ id: 'anthropic.claude-opus.4-8', houseId: 'anthropic', lineId: 'anthropic.claude-opus', generation: '4.8', portrait: null }), sampleRegistryEntity({ id: 'openai.gpt.5', houseId: 'openai', lineId: 'openai.gpt', generation: '5', portrait: null })],
        rules.identity,
      );
      fc.assert(
        fc.property(fc.oneof(valid, valid, fc.string({ unit: 'binary', maxLength: 300 }), fc.string({ unit: 'grapheme', maxLength: 60 })), (catalogId) => {
          const found = classifyId(catalogId, registered, rules.identity);
          expect(IDENTITY_CATEGORIES).toContain(found.category);
          expect(IdentitySchema.safeParse(found).error?.issues).toBeUndefined();
          const placed = found.category !== 'ignored' && found.category !== 'institution' && found.category !== 'unclassified';
          // A category that places a model names all its parts; one that does not names none.
          expect(found.citizenId !== null).toBe(placed);
          expect(found.houseId !== null).toBe(placed);
          expect(found.lineId !== null).toBe(placed);
          expect(found.generation !== null).toBe(placed);
          expect(found.reason !== null).toBe(!placed);
          if (placed) expect(found.citizenId?.startsWith(`${String(found.lineId)}.`)).toBe(true);
          // The same id always classifies the same way.
          expect(classifyId(catalogId, registered, rules.identity)).toEqual(found);
        }),
        { numRuns: 1000 },
      );
    },
    PROPERTY_TIMEOUT,
  );

  it('P18 loudness: the formula is monotonic in sources and points and always within 0 to 10', () => {
    const count = fc.integer({ min: 0, max: 5000 });
    const points = fc.integer({ min: 0, max: 5_000_000 });
    fc.assert(
      fc.property(count, points, fc.nat({ max: 500 }), fc.nat({ max: 100_000 }), (sources, total, moreSources, morePoints) => {
        const loudness = loudnessOf(sources, total);
        expect(loudness).toBeGreaterThanOrEqual(0);
        expect(loudness).toBeLessThanOrEqual(10);
        expect(Number.isFinite(loudness)).toBe(true);
        expect(loudnessOf(sources + moreSources, total)).toBeGreaterThanOrEqual(loudness);
        expect(loudnessOf(sources, total + morePoints)).toBeGreaterThanOrEqual(loudness);
        expect(loudnessOf(sources + moreSources, total + morePoints)).toBeGreaterThanOrEqual(loudness);
      }),
    );
    fc.assert(
      fc.property(fc.double(), fc.double(), (sources, total) => {
        const loudness = loudnessOf(sources, total);
        expect(loudness).toBeGreaterThanOrEqual(0);
        expect(loudness).toBeLessThanOrEqual(10);
      }),
    );
  });
});
