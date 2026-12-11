/**
 * Registry access (MODELORA.md 4.1, 6.2, 6.3): the known makers, model lines, generations and
 * nicknames, the running record of catalog sightings, and quarantine holds.
 */
import { HourIdSchema, ObservationSchema, RegistryAliasSchema, RegistryEntitySchema, RegistryHoldSchema, SightingSchema } from '@modelora/contracts';
import type { HourId, Observation, RegistryAccess, RegistryAlias, RegistryEntity, RegistryHold, Sighting } from '@modelora/contracts';
import type { Clock } from '@modelora/utilities';

import { inTransaction, jsonColumn, parseStored, readFlag, tables, textColumn, validated, withDatabase, writeFlag } from '../db/index.ts';
import type { Database, InStatement, Queryable, Tables } from '../db/index.ts';

import { assertOpen, checkAliases, checkEntities, checkNewHold, checkObservation } from './shared.ts';

const LATEST_OBSERVATION = 'registry.observation';

export class SqlRegistry implements RegistryAccess {
  readonly #database: Database;
  readonly #clock: Clock;
  readonly #t: Tables;

  constructor(database: Database, clock: Clock, options: { tablePrefix?: string } = {}) {
    this.#database = database;
    this.#clock = clock;
    this.#t = tables(options.tablePrefix);
  }

  async listEntities(): Promise<RegistryEntity[]> {
    return withDatabase('listing registry entities', async () => {
      const result = await this.#database.execute(`SELECT body FROM ${this.#t.registryEntities} ORDER BY id`);
      return result.rows.map((row) => jsonColumn(row, 'body', RegistryEntitySchema));
    });
  }

  async getEntity(id: string): Promise<RegistryEntity | null> {
    return withDatabase('reading a registry entity', async () => {
      const result = await this.#database.execute({ sql: `SELECT body FROM ${this.#t.registryEntities} WHERE id = ?`, args: [id] });
      const [row] = result.rows;
      return row === undefined ? null : jsonColumn(row, 'body', RegistryEntitySchema);
    });
  }

  async upsertEntities(entities: RegistryEntity[]): Promise<void> {
    const checked = checkEntities(entities);
    if (checked.length === 0) return;
    await withDatabase('saving registry entities', () =>
      this.#database.batch(
        checked.map((entity) => ({
          sql: `INSERT INTO ${this.#t.registryEntities} (id, kind, status, house_id, body) VALUES (?, ?, ?, ?, ?)
                ON CONFLICT (id) DO UPDATE SET kind = excluded.kind, status = excluded.status, house_id = excluded.house_id, body = excluded.body`,
          args: [entity.id, entity.kind, entity.status, entity.houseId, JSON.stringify(entity)],
        })),
        'write',
      ),
    );
  }

  async listAliases(): Promise<RegistryAlias[]> {
    return withDatabase('listing registry aliases', async () => {
      const result = await this.#database.execute(`SELECT alias, entity_id, source FROM ${this.#t.registryAliases} ORDER BY alias`);
      return result.rows.map((row) =>
        validated('a stored alias', RegistryAliasSchema, {
          alias: textColumn(row, 'alias'),
          entityId: textColumn(row, 'entity_id'),
          source: textColumn(row, 'source'),
        }),
      );
    });
  }

  async upsertAliases(aliases: RegistryAlias[]): Promise<void> {
    const checked = checkAliases(aliases);
    if (checked.length === 0) return;
    await withDatabase('saving registry aliases', () =>
      this.#database.batch(
        checked.map((alias) => ({
          sql: `INSERT INTO ${this.#t.registryAliases} (alias, entity_id, source) VALUES (?, ?, ?)
                ON CONFLICT (alias) DO UPDATE SET entity_id = excluded.entity_id, source = excluded.source`,
          args: [alias.alias, alias.entityId, alias.source],
        })),
        'write',
      ),
    );
  }

  async listSightings(): Promise<Sighting[]> {
    return withDatabase('listing catalog sightings', async () => {
      const result = await this.#database.execute(`SELECT body FROM ${this.#t.registryObservations} ORDER BY catalog_id`);
      return result.rows.map((row) => jsonColumn(row, 'body', SightingSchema));
    });
  }

  async latestObservation(): Promise<Observation | null> {
    return withDatabase('reading the latest observation', () => this.#readLatestObservation(this.#database));
  }

  async saveObservation(observation: Observation, changed: Sighting[]): Promise<void> {
    await inTransaction(this.#database, 'saving an observation', async (transaction) => {
      const checked = checkObservation(await this.#readLatestObservation(transaction), observation, changed);
      await transaction.batch([
        writeFlag(this.#t.kv, LATEST_OBSERVATION, JSON.stringify(checked.observation), this.#clock.now()),
        ...checked.changed.map(
          (sighting): InStatement => ({
            sql: `INSERT INTO ${this.#t.registryObservations} (catalog_id, present, since_seq, body) VALUES (?, ?, ?, ?)
                  ON CONFLICT (catalog_id) DO UPDATE SET present = excluded.present, since_seq = excluded.since_seq, body = excluded.body`,
            args: [sighting.catalogId, sighting.present ? 1 : 0, sighting.sinceSeq, JSON.stringify(sighting)],
          }),
        ),
      ]);
    });
  }

  async openHold(hold: RegistryHold): Promise<void> {
    const checked = checkNewHold(hold);
    await withDatabase('opening a hold', () =>
      this.#database.execute({
        sql: `INSERT INTO ${this.#t.registryHolds} (id, status, opened_hour, resolved_hour, body) VALUES (?, 'open', ?, NULL, ?)
              ON CONFLICT (id) DO NOTHING`,
        args: [checked.id, checked.openedHour, JSON.stringify(checked)],
      }),
    );
  }

  async getHold(id: string): Promise<RegistryHold | null> {
    return withDatabase('reading a hold', () => this.#readHold(this.#database, id));
  }

  async listHolds(status: RegistryHold['status']): Promise<RegistryHold[]> {
    return withDatabase('listing holds', async () => {
      const result = await this.#database.execute({
        sql: `SELECT body FROM ${this.#t.registryHolds} WHERE status = ? ORDER BY opened_hour, id`,
        args: [status],
      });
      return result.rows.map((row) => jsonColumn(row, 'body', RegistryHoldSchema));
    });
  }

  async resolveHold(id: string, status: 'released' | 'superseded', hourId: HourId): Promise<void> {
    const resolvedHour = validated('the hour a hold was resolved', HourIdSchema, hourId);
    await inTransaction(this.#database, 'resolving a hold', async (transaction) => {
      const hold = assertOpen(id, await this.#readHold(transaction, id));
      const resolved = validated('a registry hold', RegistryHoldSchema, { ...hold, status, resolvedHour });
      await transaction.execute({
        sql: `UPDATE ${this.#t.registryHolds} SET status = ?, resolved_hour = ?, body = ? WHERE id = ?`,
        args: [status, resolvedHour, JSON.stringify(resolved), id],
      });
    });
  }

  async #readLatestObservation(database: Queryable): Promise<Observation | null> {
    const stored = await readFlag(database, this.#t.kv, LATEST_OBSERVATION);
    return stored === null ? null : parseStored('the stored latest observation', ObservationSchema, stored);
  }

  async #readHold(database: Queryable, id: string): Promise<RegistryHold | null> {
    const result = await database.execute({ sql: `SELECT body FROM ${this.#t.registryHolds} WHERE id = ?`, args: [id] });
    const [row] = result.rows;
    return row === undefined ? null : jsonColumn(row, 'body', RegistryHoldSchema);
  }
}
