/**
 * The contract of the Published access (MODELORA.md 9.4, 11.1): one suite for the real
 * implementation and its fake twin.
 */
import type { PublishedAccess } from '@modelora/contracts';
import { ContractError } from '@modelora/utilities';
import { describe, expect, it } from 'vitest';

import {
  sampleCitizenProfile,
  sampleHealth,
  sampleManifest,
  samplePublishedDay,
  samplePublishedHour,
  samplePublishedState,
  sampleRecap,
} from '../samples.ts';

/** Registers the suite. `make` returns a fresh, empty store. */
export function publishedContract(name: string, make: () => Promise<PublishedAccess>): void {
  describe(`published contract: ${name}`, () => {
    it('is empty before anything is published', async () => {
      const store = await make();
      expect(await store.getManifest()).toBeNull();
      expect(await store.getDay('2026-12-22')).toBeNull();
      expect(await store.getHour('2026-12-22T14')).toBeNull();
      expect(await store.getState('2026-12-22T14')).toBeNull();
      expect(await store.getCitizen('oakhouse.ember.2')).toBeNull();
      expect(await store.getRecap()).toBeNull();
      expect(await store.getHealth()).toBeNull();
      expect(await store.countHours()).toBe(0);
    });

    it('writes and reads back each of the seven kinds, replacing what was there', async () => {
      const store = await make();
      await store.putManifest(sampleManifest());
      await store.putManifest(sampleManifest({ status: 'asleep', currentDay: 14 }));
      expect(await store.getManifest()).toEqual(sampleManifest({ status: 'asleep', currentDay: 14 }));

      await store.putDay(samplePublishedDay());
      await store.putDay(samplePublishedDay({ date: '2026-12-23', day: 14, weekday: 'wednesday', closed: true }));
      await store.putDay(samplePublishedDay({ closed: true }));
      expect(await store.getDay('2026-12-22')).toEqual(samplePublishedDay({ closed: true }));
      expect((await store.getDay('2026-12-23'))?.day).toBe(14);

      await store.putState(samplePublishedState());
      await store.putState(samplePublishedState({ hourId: '2026-12-22T15' }));
      expect(await store.getState('2026-12-22T14')).toEqual(samplePublishedState());
      expect((await store.getState('2026-12-22T15'))?.hourId).toBe('2026-12-22T15');

      await store.putCitizen(sampleCitizenProfile());
      await store.putCitizen(sampleCitizenProfile({ name: 'Ember the Second' }));
      await store.putCitizen(sampleCitizenProfile({ id: 'oakhouse.flint.1', name: 'Flint 1' }));
      expect((await store.getCitizen('oakhouse.ember.2'))?.name).toBe('Ember the Second');
      expect((await store.getCitizen('oakhouse.flint.1'))?.name).toBe('Flint 1');

      await store.putRecap(sampleRecap());
      await store.putRecap(sampleRecap({ highlights: [] }));
      expect(await store.getRecap()).toEqual(sampleRecap({ highlights: [] }));

      await store.putHealth(sampleHealth());
      await store.putHealth(sampleHealth({ publishedAt: '2026-12-22T13:07:31.000Z' }));
      expect(await store.getHealth()).toEqual(sampleHealth({ publishedAt: '2026-12-22T13:07:31.000Z' }));
    });

    it('gives a new hour revision 1, keeps it when the content is the same, and raises it when it changes', async () => {
      const store = await make();
      expect(await store.putHour(samplePublishedHour())).toEqual({ rev: 1, changed: true });
      expect(await store.putHour(samplePublishedHour())).toEqual({ rev: 1, changed: false });
      // The revision in the argument is ignored.
      expect(await store.putHour(samplePublishedHour({ rev: 9 }))).toEqual({ rev: 1, changed: false });
      expect((await store.getHour('2026-12-22T14'))?.rev).toBe(1);

      const redacted = samplePublishedHour({ scenes: [], rev: 1 });
      expect(await store.putHour(redacted)).toEqual({ rev: 2, changed: true });
      expect(await store.getHour('2026-12-22T14')).toEqual({ ...redacted, rev: 2 });
      expect(await store.putHour({ ...redacted, rev: 5 })).toEqual({ rev: 2, changed: false });
      expect(await store.putHour(samplePublishedHour())).toEqual({ rev: 3, changed: true });

      expect(await store.putHour(samplePublishedHour({ hourId: '2026-12-22T15' }))).toEqual({ rev: 1, changed: true });
      expect(await store.countHours()).toBe(2);
    });

    it('validates before writing: nothing invalid is stored', async () => {
      const store = await make();
      await expect(store.putManifest({ ...sampleManifest(), status: 'napping' as never })).rejects.toThrow(ContractError);
      await expect(store.putDay({ ...samplePublishedDay(), date: 'today' })).rejects.toThrow(ContractError);
      await expect(store.putHour({ ...samplePublishedHour(), hourId: '14 o clock' })).rejects.toThrow(ContractError);
      await expect(store.putHour({ ...samplePublishedHour(), secretNote: 'x' } as never)).rejects.toThrow(ContractError);
      await expect(store.putState({ ...samplePublishedState(), citizens: null as never })).rejects.toThrow(ContractError);
      await expect(store.putCitizen({ ...sampleCitizenProfile(), id: '' })).rejects.toThrow(ContractError);
      await expect(store.putRecap({ ...sampleRecap(), highlights: 'none' as never })).rejects.toThrow(ContractError);
      await expect(store.putHealth({ ...sampleHealth(), publishedAt: 'noon' })).rejects.toThrow(ContractError);

      expect(await store.getManifest()).toBeNull();
      expect(await store.getDay('2026-12-22')).toBeNull();
      expect(await store.getState('2026-12-22T14')).toBeNull();
      expect(await store.getCitizen('oakhouse.ember.2')).toBeNull();
      expect(await store.getRecap()).toBeNull();
      expect(await store.getHealth()).toBeNull();
      expect(await store.countHours()).toBe(0);
    });
  });
}
