import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { savedCatalog, shippedRules } from '@modelora/testkit';
import * as now from './identity.ts';
import * as old from './identity-old.tmp.ts';

const rules = shippedRules().identity;
const unit = fc.constantFrom('-', '_', ' ', '.', '/', '(', ')', ':', 'a', 'b', 'z', 'O', '0', '1', '2', '3', '4', '7', 'v', 'é', '\t', '\n', 'x');

const runs = { numRuns: 100_000 };

describe('identity before and after the rewrite', () => {
  it('slugify', () => fc.assert(fc.property(fc.string({ unit, maxLength: 40 }), (t) => { expect(now.slugify(t)).toBe(old.slugify(t)); }), runs));
  it('parseCatalogId on random ids', () => fc.assert(fc.property(fc.string({ unit, maxLength: 40 }), fc.string({ unit, maxLength: 40 }), (a, b) => { const id = `${a}/${b}`; expect(now.parseCatalogId(id, rules)).toEqual(old.parseCatalogId(id, rules)); }), runs));
  it('realNameOf on random names', () => fc.assert(fc.property(fc.string({ unit, maxLength: 40 }), fc.string({ unit, maxLength: 12 }), (name, id) => { expect(now.realNameOf({ id, name })).toBe(old.realNameOf({ id, name })); }), runs));
  it('every real catalog entry', async () => {
    const catalog = await savedCatalog();
    expect(catalog.length).toBeGreaterThan(100);
    for (const entry of catalog) {
      expect(now.realNameOf(entry)).toBe(old.realNameOf(entry));
      expect(now.parseCatalogId(entry.id, rules)).toEqual(old.parseCatalogId(entry.id, rules));
      expect(now.slugify(entry.name)).toBe(old.slugify(entry.name));
    }
  });
  it('priceLevelOf', () => fc.assert(fc.property(fc.double(), (p) => { expect(now.priceLevelOf(p, rules.priceLevel)).toBe(old.priceLevelOf(p, rules.priceLevel)); }), runs));
});
describe('timing', () => {
  it('a name with a long run of spaces', () => {
    const name = `A${' '.repeat(40_000)}B`;
    let t = performance.now(); old.realNameOf({ id: 'x/y', name }); const before = performance.now() - t;
    t = performance.now(); now.realNameOf({ id: 'x/y', name }); const after = performance.now() - t;
    console.log(`TIMING old ${before.toFixed(1)} ms, new ${after.toFixed(1)} ms`);
  });
});
