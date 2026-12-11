/**
 * What the real registry and its fake twin share: the checks made before anything is stored.
 */
import { ObservationSchema, RegistryAliasSchema, RegistryEntitySchema, RegistryHoldSchema, SightingSchema } from '@modelora/contracts';
import type { Observation, RegistryAlias, RegistryEntity, RegistryHold, Sighting } from '@modelora/contracts';
import { InvariantError } from '@modelora/utilities';

import { validated } from '../db/index.ts';

function distinct<T>(what: string, items: readonly T[], keyOf: (item: T) => string): void {
  const seen = new Set<string>();
  for (const item of items) {
    const key = keyOf(item);
    if (seen.has(key)) throw new InvariantError(`one batch holds the same ${what} twice`, { [what]: key });
    seen.add(key);
  }
}

export function checkEntities(entities: readonly RegistryEntity[]): RegistryEntity[] {
  const checked = entities.map((entity, index) => validated(`registry entity ${String(index)}`, RegistryEntitySchema, entity));
  distinct('entity', checked, (entity) => entity.id);
  return checked;
}

export function checkAliases(aliases: readonly RegistryAlias[]): RegistryAlias[] {
  const checked = aliases.map((alias, index) => validated(`registry alias ${String(index)}`, RegistryAliasSchema, alias));
  distinct('alias', checked, (alias) => alias.alias);
  return checked;
}

/** An observation follows the previous one: observation numbers only rise. */
export function checkObservation(previous: Observation | null, observation: Observation, changed: readonly Sighting[]): { observation: Observation; changed: Sighting[] } {
  const checked = validated('an observation', ObservationSchema, observation);
  const sightings = changed.map((sighting, index) => validated(`sighting ${String(index)}`, SightingSchema, sighting));
  distinct('catalog id', sightings, (sighting) => sighting.catalogId);
  if (previous !== null && checked.seq <= previous.seq) {
    throw new InvariantError('an observation must follow the latest one', { latest: previous.seq, given: checked.seq });
  }
  return { observation: checked, changed: sightings };
}

/** A hold is opened open: nothing in it has been applied yet. */
export function checkNewHold(hold: RegistryHold): RegistryHold {
  const checked = validated('a registry hold', RegistryHoldSchema, hold);
  if (checked.status !== 'open' || checked.resolvedHour !== null) {
    throw new InvariantError('a hold is opened with status open and no resolved hour', { holdId: checked.id, status: checked.status });
  }
  return checked;
}

/** Only an open hold can be released or superseded. */
export function assertOpen(id: string, hold: RegistryHold | null): RegistryHold {
  if (hold === null) throw new InvariantError('no hold has this id', { holdId: id });
  if (hold.status !== 'open') throw new InvariantError('this hold is already resolved', { holdId: id, status: hold.status });
  return hold;
}
