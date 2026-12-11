/**
 * What the viewer API reads (MODELORA.md 9.4): the published rows, each a JSON document that the
 * Town System validated before it wrote it. The API hands the stored text on unchanged.
 */
import { createClient, type Client } from '@libsql/client';
import { ConfigError, ContractError, ExternalError } from '@modelora/utilities';

import { SQL } from './sql.ts';

export type Stored = { body: string };

export interface PublishedReader {
  manifest(): Promise<Stored | null>;
  day(date: string): Promise<(Stored & { closed: boolean }) | null>;
  hour(hourId: string): Promise<(Stored & { rev: number }) | null>;
  state(hourId: string): Promise<Stored | null>;
  citizen(id: string): Promise<Stored | null>;
  recap(): Promise<Stored | null>;
  health(): Promise<Stored | null>;
}

export type ReaderOptions = {
  url: string;
  /** The read-only token (3.4). The write token is never given to the viewer API. */
  authToken?: string | undefined;
};

/** Opens the database for reading. */
export function openReader(options: ReaderOptions): { reader: PublishedReader; close: () => void } {
  let client: Client;
  try {
    client = createClient({ url: options.url, intMode: 'number', ...(options.authToken === undefined ? {} : { authToken: options.authToken }) });
  } catch (cause) {
    // The address may hold a secret, so it is not repeated here.
    throw new ConfigError('environment', 'TURSO_DATABASE_URL', 'is not a database address the client accepts', { cause });
  }
  return { reader: new SqlPublishedReader(client), close: () => { client.close(); } };
}

type Value = string | number | bigint | ArrayBuffer | null | undefined;

function text(value: Value, column: string): string {
  if (typeof value !== 'string') throw new ContractError(`column ${column} is not text`, { column, found: typeof value });
  return value;
}

function integer(value: Value, column: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) throw new ContractError(`column ${column} is not an integer`, { column, found: typeof value });
  return value;
}

export class SqlPublishedReader implements PublishedReader {
  readonly #client: Pick<Client, 'execute'>;

  constructor(client: Pick<Client, 'execute'>) {
    this.#client = client;
  }

  async manifest(): Promise<Stored | null> {
    const row = await this.#one(SQL.manifest, []);
    return row === null ? null : { body: text(row.body, 'body') };
  }

  async day(date: string): Promise<(Stored & { closed: boolean }) | null> {
    const row = await this.#one(SQL.day, [date]);
    return row === null ? null : { body: text(row.body, 'body'), closed: integer(row.closed, 'closed') === 1 };
  }

  async hour(hourId: string): Promise<(Stored & { rev: number }) | null> {
    const row = await this.#one(SQL.hour, [hourId]);
    return row === null ? null : { body: text(row.body, 'body'), rev: integer(row.rev, 'rev') };
  }

  async state(hourId: string): Promise<Stored | null> {
    const row = await this.#one(SQL.state, [hourId]);
    return row === null ? null : { body: text(row.body, 'body') };
  }

  async citizen(id: string): Promise<Stored | null> {
    const row = await this.#one(SQL.citizen, [id]);
    return row === null ? null : { body: text(row.body, 'body') };
  }

  async recap(): Promise<Stored | null> {
    const row = await this.#one(SQL.recap, []);
    return row === null ? null : { body: text(row.body, 'body') };
  }

  async health(): Promise<Stored | null> {
    const row = await this.#one(SQL.health, []);
    return row === null ? null : { body: text(row.body, 'body') };
  }

  async #one(sql: string, args: string[]): Promise<Record<string, Value> | null> {
    try {
      const result = await this.#client.execute({ sql, args });
      return result.rows[0] ?? null;
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      throw new ExternalError('database', `the database failed while reading published data: ${message}`, { retryable: true, cause });
    }
  }
}
