/**
 * The contract of the Registry access (MODELORA.md 11.1): one suite for the real implementation
 * and its fake twin.
 */
import type { RegistryAccess } from '@modelora/contracts';
import { ContractError, InvariantError } from '@modelora/utilities';
import { describe, expect, it } from 'vitest';

import { sampleCatalogEntry, sampleHash, sampleHold, sampleObservation, samplePortrait, sampleRegistryEntity, sampleSighting } from '../samples.ts';

/** Registers the suite. `make` returns a fresh, empty registry. */
export function registryContract(name: string, make: () => Promise<RegistryAccess>): void {
  describe(`registry contract: ${name}`, () => {
    describe('entities', () => {
      const house = sampleRegistryEntity({ id: 'oakhouse', kind: 'house', name: 'Oakhouse', houseId: null, lineId: null, generation: null, portrait: null });
      const ember = sampleRegistryEntity();
      const flint = sampleRegistryEntity({
        id: 'oakhouse.flint.1',
        name: 'Flint 1',
        lineId: 'oakhouse.flint',
        generation: '1',
        portrait: samplePortrait({ id: 'oakhouse.flint.1', lineId: 'oakhouse.flint', generation: '1', displayName: 'Flint 1' }),
      });

      it('stores entities and lists them by id', async () => {
        const registry = await make();
        expect(await registry.listEntities()).toEqual([]);
        expect(await registry.getEntity('oakhouse.ember.2')).toBeNull();
        await registry.upsertEntities([flint, house, ember]);
        await registry.upsertEntities([]);
        expect(await registry.listEntities()).toEqual([house, ember, flint]);
        expect(await registry.getEntity('oakhouse.ember.2')).toEqual(ember);
      });

      it('replaces an entity that is stored again', async () => {
        const registry = await make();
        await registry.upsertEntities([ember, flint]);
        const admitted = { ...ember, status: 'citizen' as const, retirementDate: '2027-06-30' };
        await registry.upsertEntities([admitted]);
        expect(await registry.getEntity(ember.id)).toEqual(admitted);
        expect(await registry.listEntities()).toEqual([admitted, flint]);
      });

      it('stores nothing of a batch with an invalid entity or a repeated id', async () => {
        const registry = await make();
        await expect(registry.upsertEntities([ember, { ...flint, status: 'famous' as never }])).rejects.toThrow(ContractError);
        await expect(registry.upsertEntities([ember, { ...ember, name: 'Twin' }])).rejects.toThrow(InvariantError);
        expect(await registry.listEntities()).toEqual([]);
      });
    });

    describe('aliases', () => {
      it('stores aliases, lists them by alias, and lets an alias be pointed elsewhere', async () => {
        const registry = await make();
        expect(await registry.listAliases()).toEqual([]);
        await registry.upsertAliases([
          { alias: 'oakhouse/ember-2', entityId: 'oakhouse.ember.2', source: 'catalog' },
          { alias: 'ember', entityId: 'oakhouse.ember.2', source: 'name' },
        ]);
        await registry.upsertAliases([{ alias: 'ember', entityId: 'oakhouse.ember.3', source: 'rules' }]);
        await registry.upsertAliases([]);
        expect(await registry.listAliases()).toEqual([
          { alias: 'ember', entityId: 'oakhouse.ember.3', source: 'rules' },
          { alias: 'oakhouse/ember-2', entityId: 'oakhouse.ember.2', source: 'catalog' },
        ]);
      });

      it('stores nothing of a batch with an invalid alias or a repeated alias', async () => {
        const registry = await make();
        const good = { alias: 'ember', entityId: 'oakhouse.ember.2', source: 'name' as const };
        await expect(registry.upsertAliases([good, { alias: '', entityId: 'oakhouse.ember.2', source: 'name' }])).rejects.toThrow(ContractError);
        await expect(registry.upsertAliases([good, { ...good, source: 'rules' }])).rejects.toThrow(InvariantError);
        expect(await registry.listAliases()).toEqual([]);
      });
    });

    describe('observations and sightings', () => {
      it('saves an observation together with the sightings it changed', async () => {
        const registry = await make();
        expect(await registry.latestObservation()).toBeNull();
        expect(await registry.listSightings()).toEqual([]);

        const ember = sampleSighting();
        const flint = sampleSighting({ catalogId: 'oakhouse/flint-1', entry: sampleCatalogEntry({ id: 'oakhouse/flint-1', name: 'Flint 1' }) });
        await registry.saveObservation(sampleObservation({ seq: 1 }), [flint, ember]);
        expect(await registry.latestObservation()).toEqual(sampleObservation({ seq: 1 }));
        expect(await registry.listSightings()).toEqual([ember, flint]);

        const gone = { ...flint, present: false, sinceSeq: 2 };
        const second = sampleObservation({ seq: 2, hourId: '2026-12-22T15', size: 473 });
        await registry.saveObservation(second, [gone]);
        expect(await registry.latestObservation()).toEqual(second);
        expect(await registry.listSightings()).toEqual([ember, gone]);

        await registry.saveObservation(sampleObservation({ seq: 3, hourId: '2026-12-22T16' }), []);
        expect((await registry.latestObservation())?.seq).toBe(3);
        expect(await registry.listSightings()).toEqual([ember, gone]);
      });

      it('refuses an observation that does not follow the latest one, and changes nothing', async () => {
        const registry = await make();
        const ember = sampleSighting();
        await registry.saveObservation(sampleObservation({ seq: 5 }), [ember]);
        const late = { ...ember, present: false, sinceSeq: 5 };
        await expect(registry.saveObservation(sampleObservation({ seq: 5 }), [late])).rejects.toThrow(InvariantError);
        await expect(registry.saveObservation(sampleObservation({ seq: 4 }), [late])).rejects.toThrow(InvariantError);
        expect(await registry.latestObservation()).toEqual(sampleObservation({ seq: 5 }));
        expect(await registry.listSightings()).toEqual([ember]);
      });

      it('refuses an invalid observation or sighting, and a catalog id given twice', async () => {
        const registry = await make();
        const ember = sampleSighting();
        await expect(registry.saveObservation(sampleObservation({ seq: 0 }), [ember])).rejects.toThrow(ContractError);
        await expect(registry.saveObservation(sampleObservation(), [{ ...ember, sinceSeq: 0 }])).rejects.toThrow(ContractError);
        await expect(registry.saveObservation(sampleObservation(), [ember, { ...ember, announced: true }])).rejects.toThrow(InvariantError);
        expect(await registry.latestObservation()).toBeNull();
        expect(await registry.listSightings()).toEqual([]);
      });
    });

    describe('holds', () => {
      it('opens a hold once and lists holds by status, oldest first', async () => {
        const registry = await make();
        expect(await registry.listHolds('open')).toEqual([]);
        expect(await registry.getHold(sampleHash(0x401d))).toBeNull();

        const later = sampleHold({ id: sampleHash(0x4002), openedHour: '2026-12-22T16' });
        const earlier = sampleHold({ id: sampleHash(0x4001), openedHour: '2026-12-22T15' });
        await registry.openHold(later);
        await registry.openHold(earlier);
        await registry.openHold({ ...later, reason: 'opened again by a retried run' });

        expect(await registry.listHolds('open')).toEqual([earlier, later]);
        expect(await registry.getHold(later.id)).toEqual(later);
        expect(await registry.listHolds('released')).toEqual([]);
      });

      it('resolves an open hold, once', async () => {
        const registry = await make();
        const first = sampleHold({ id: sampleHash(0x4001) });
        const second = sampleHold({ id: sampleHash(0x4002) });
        await registry.openHold(first);
        await registry.openHold(second);

        await registry.resolveHold(first.id, 'released', '2026-12-23T09');
        await registry.resolveHold(second.id, 'superseded', '2026-12-23T10');
        expect(await registry.getHold(first.id)).toEqual({ ...first, status: 'released', resolvedHour: '2026-12-23T09' });
        expect(await registry.listHolds('open')).toEqual([]);
        expect(await registry.listHolds('released')).toEqual([{ ...first, status: 'released', resolvedHour: '2026-12-23T09' }]);
        expect(await registry.listHolds('superseded')).toEqual([{ ...second, status: 'superseded', resolvedHour: '2026-12-23T10' }]);

        await expect(registry.resolveHold(first.id, 'superseded', '2026-12-23T11')).rejects.toThrow(InvariantError);
        await expect(registry.resolveHold(sampleHash(0x4bad), 'released', '2026-12-23T11')).rejects.toThrow('no hold has this id');
        expect((await registry.getHold(first.id))?.status).toBe('released');
      });

      it('refuses a hold that is not open when opened, a malformed hold, and a malformed hour', async () => {
        const registry = await make();
        await expect(registry.openHold(sampleHold({ status: 'released', resolvedHour: '2026-12-23T09' }))).rejects.toThrow(InvariantError);
        await expect(registry.openHold(sampleHold({ id: 'not a hash' }))).rejects.toThrow(ContractError);
        const hold = sampleHold();
        await registry.openHold(hold);
        await expect(registry.resolveHold(hold.id, 'released', 'tomorrow')).rejects.toThrow(ContractError);
        expect(await registry.listHolds('open')).toEqual([hold]);
      });
    });
  });
}
