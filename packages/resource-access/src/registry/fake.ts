/**
 * The fake twin of the registry (MODELORA.md 11.2): the same behaviour, held in memory.
 */
import { HourIdSchema } from '@modelora/contracts';
import type { HourId, Observation, RegistryAccess, RegistryAlias, RegistryEntity, RegistryHold, Sighting } from '@modelora/contracts';

import { validated } from '../db/index.ts';

import { assertOpen, checkAliases, checkEntities, checkNewHold, checkObservation } from './shared.ts';

function copy<T>(value: T): T {
  return structuredClone(value);
}

/** Runs plain code as a promise, so that a thrown error rejects the promise, as it does for the real registry. */
function attempt<T>(work: () => T): Promise<T> {
  // NOSONAR below: the work runs now, as it does in the real one, and a throw becomes a rejection.
  // An async function would need an await to pass the lint (require-await), and would add none here.
  return new Promise((resolve) => { // NOSONAR
    resolve(work());
  });
}

function sortedBy<T>(items: Iterable<T>, keyOf: (item: T) => string): T[] {
  return [...items].sort((a, b) => (keyOf(a) < keyOf(b) ? -1 : 1));
}

export class FakeRegistry implements RegistryAccess {
  readonly #entities = new Map<string, RegistryEntity>();
  readonly #aliases = new Map<string, RegistryAlias>();
  readonly #sightings = new Map<string, Sighting>();
  readonly #holds = new Map<string, RegistryHold>();
  #latest: Observation | null = null;

  listEntities(): Promise<RegistryEntity[]> {
    return attempt(() => copy(sortedBy(this.#entities.values(), (entity) => entity.id)));
  }

  getEntity(id: string): Promise<RegistryEntity | null> {
    return attempt(() => copy(this.#entities.get(id) ?? null));
  }

  upsertEntities(entities: RegistryEntity[]): Promise<void> {
    return attempt(() => {
      for (const entity of checkEntities(entities)) this.#entities.set(entity.id, copy(entity));
    });
  }

  listAliases(): Promise<RegistryAlias[]> {
    return attempt(() => copy(sortedBy(this.#aliases.values(), (alias) => alias.alias)));
  }

  upsertAliases(aliases: RegistryAlias[]): Promise<void> {
    return attempt(() => {
      for (const alias of checkAliases(aliases)) this.#aliases.set(alias.alias, copy(alias));
    });
  }

  listSightings(): Promise<Sighting[]> {
    return attempt(() => copy(sortedBy(this.#sightings.values(), (sighting) => sighting.catalogId)));
  }

  latestObservation(): Promise<Observation | null> {
    return attempt(() => copy(this.#latest));
  }

  saveObservation(observation: Observation, changed: Sighting[]): Promise<void> {
    return attempt(() => {
      const checked = checkObservation(this.#latest, observation, changed);
      this.#latest = copy(checked.observation);
      for (const sighting of checked.changed) this.#sightings.set(sighting.catalogId, copy(sighting));
    });
  }

  openHold(hold: RegistryHold): Promise<void> {
    return attempt(() => {
      const checked = checkNewHold(hold);
      if (!this.#holds.has(checked.id)) this.#holds.set(checked.id, copy(checked));
    });
  }

  getHold(id: string): Promise<RegistryHold | null> {
    return attempt(() => copy(this.#holds.get(id) ?? null));
  }

  listHolds(status: RegistryHold['status']): Promise<RegistryHold[]> {
    return attempt(() =>
      copy(sortedBy([...this.#holds.values()].filter((hold) => hold.status === status), (hold) => `${hold.openedHour}\u001f${hold.id}`)),
    );
  }

  resolveHold(id: string, status: 'released' | 'superseded', hourId: HourId): Promise<void> {
    return attempt(() => {
      const resolvedHour = validated('the hour a hold was resolved', HourIdSchema, hourId);
      const hold = assertOpen(id, this.#holds.get(id) ?? null);
      this.#holds.set(id, { ...hold, status, resolvedHour });
    });
  }
}
