/**
 * Published access (MODELORA.md 4.1, 9.4): the viewer's data, one table per endpoint.
 * This is the only writer of the `published_*` tables. Everything is validated before it is written.
 */
import type { DateId, HourId, PublishedAccess } from '@modelora/contracts';
import type { Health, Manifest, PublishedCitizenProfile, PublishedDay, PublishedHour, PublishedState, Recap } from '@modelora/contracts/published';
import type { Clock } from '@modelora/utilities';
import type { z } from 'zod';

import { inTransaction, integerColumn, jsonColumn, tables, validated, withDatabase } from '../db/index.ts';
import type { Database, Queryable, Tables } from '../db/index.ts';

import { SCHEMAS, nextRevision } from './shared.ts';

const SINGLE_ROW = 1;

export class SqlPublished implements PublishedAccess {
  readonly #database: Database;
  readonly #clock: Clock;
  readonly #t: Tables;

  constructor(database: Database, clock: Clock, options: { tablePrefix?: string } = {}) {
    this.#database = database;
    this.#clock = clock;
    this.#t = tables(options.tablePrefix);
  }

  // ---- Writing ------------------------------------------------------------------------------

  async putManifest(manifest: Manifest): Promise<void> {
    await this.#put('the manifest', this.#t.publishedManifest, 'id', SINGLE_ROW, validated('the manifest', SCHEMAS.manifest, manifest));
  }

  async putDay(day: PublishedDay): Promise<void> {
    const checked = validated('a published day', SCHEMAS.day, day);
    await withDatabase('publishing a day', () =>
      this.#database.execute({
        sql: `INSERT INTO ${this.#t.publishedDays} (date, closed, body, updated_at) VALUES (?, ?, ?, ?)
              ON CONFLICT (date) DO UPDATE SET closed = excluded.closed, body = excluded.body, updated_at = excluded.updated_at`,
        args: [checked.date, checked.closed ? 1 : 0, JSON.stringify(checked), this.#now()],
      }),
    );
  }

  async putHour(hour: PublishedHour): Promise<{ rev: number; changed: boolean }> {
    const checked = validated('a published hour', SCHEMAS.hour, hour);
    return inTransaction(this.#database, 'publishing an hour', async (transaction) => {
      const next = nextRevision(await this.#get(transaction, this.#t.publishedHours, 'hour_id', checked.hourId, SCHEMAS.hour), checked);
      if (next.changed) {
        await transaction.execute({
          sql: `INSERT INTO ${this.#t.publishedHours} (hour_id, rev, body, updated_at) VALUES (?, ?, ?, ?)
                ON CONFLICT (hour_id) DO UPDATE SET rev = excluded.rev, body = excluded.body, updated_at = excluded.updated_at`,
          args: [next.hour.hourId, next.hour.rev, JSON.stringify(next.hour), this.#now()],
        });
      }
      return { rev: next.hour.rev, changed: next.changed };
    });
  }

  async putState(state: PublishedState): Promise<void> {
    const checked = validated('a published state', SCHEMAS.state, state);
    await this.#put('a state', this.#t.publishedStates, 'hour_id', checked.hourId, checked);
  }

  async putCitizen(profile: PublishedCitizenProfile): Promise<void> {
    const checked = validated('a citizen profile', SCHEMAS.citizen, profile);
    await this.#put('a citizen profile', this.#t.publishedCitizens, 'id', checked.id, checked);
  }

  async putRecap(recap: Recap): Promise<void> {
    await this.#put('the recap', this.#t.publishedRecap, 'id', SINGLE_ROW, validated('the recap', SCHEMAS.recap, recap));
  }

  async putHealth(health: Health): Promise<void> {
    await this.#put('the health record', this.#t.publishedHealth, 'id', SINGLE_ROW, validated('the health record', SCHEMAS.health, health));
  }

  // ---- Reading ------------------------------------------------------------------------------

  async getManifest(): Promise<Manifest | null> {
    return this.#read('the manifest', this.#t.publishedManifest, 'id', SINGLE_ROW, SCHEMAS.manifest);
  }

  async getDay(date: DateId): Promise<PublishedDay | null> {
    return this.#read('a published day', this.#t.publishedDays, 'date', date, SCHEMAS.day);
  }

  async getHour(hourId: HourId): Promise<PublishedHour | null> {
    return this.#read('a published hour', this.#t.publishedHours, 'hour_id', hourId, SCHEMAS.hour);
  }

  async getState(hourId: HourId): Promise<PublishedState | null> {
    return this.#read('a published state', this.#t.publishedStates, 'hour_id', hourId, SCHEMAS.state);
  }

  async getCitizen(id: string): Promise<PublishedCitizenProfile | null> {
    return this.#read('a citizen profile', this.#t.publishedCitizens, 'id', id, SCHEMAS.citizen);
  }

  async getRecap(): Promise<Recap | null> {
    return this.#read('the recap', this.#t.publishedRecap, 'id', SINGLE_ROW, SCHEMAS.recap);
  }

  async getHealth(): Promise<Health | null> {
    return this.#read('the health record', this.#t.publishedHealth, 'id', SINGLE_ROW, SCHEMAS.health);
  }

  async countHours(): Promise<number> {
    return withDatabase('counting published hours', async () => {
      const result = await this.#database.execute(`SELECT COUNT(*) AS hours FROM ${this.#t.publishedHours}`);
      const [row] = result.rows;
      return row === undefined ? 0 : integerColumn(row, 'hours');
    });
  }

  // ---- Private ------------------------------------------------------------------------------

  #now(): string {
    return this.#clock.now().toISOString();
  }

  async #put(what: string, table: string, keyColumn: string, key: string | number, body: unknown): Promise<void> {
    await withDatabase(`publishing ${what}`, () =>
      this.#database.execute({
        sql: `INSERT INTO ${table} (${keyColumn}, body, updated_at) VALUES (?, ?, ?)
              ON CONFLICT (${keyColumn}) DO UPDATE SET body = excluded.body, updated_at = excluded.updated_at`,
        args: [key, JSON.stringify(body), this.#now()],
      }),
    );
  }

  async #get<S extends z.ZodType>(database: Queryable, table: string, keyColumn: string, key: string | number, schema: S): Promise<z.infer<S> | null> {
    const result = await database.execute({ sql: `SELECT body FROM ${table} WHERE ${keyColumn} = ?`, args: [key] });
    const [row] = result.rows;
    return row === undefined ? null : jsonColumn(row, 'body', schema);
  }

  async #read<S extends z.ZodType>(what: string, table: string, keyColumn: string, key: string | number, schema: S): Promise<z.infer<S> | null> {
    return withDatabase(`reading ${what}`, () => this.#get(this.#database, table, keyColumn, key, schema));
  }
}
