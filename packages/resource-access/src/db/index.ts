/**
 * The database connection and the migration runner (MODELORA.md 3.1, 9.3).
 *
 * This folder is shared plumbing for the resource access components that store rows. It is not a
 * component itself, so R6 (components never import each other) does not apply to it.
 *
 * Production uses Turso (libSQL over the network). Local development and tests use a local libSQL
 * file, so no account is needed.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import { compareText, ConfigError, ContractError, eachInOrder, ExternalError, ModeloraError } from '@modelora/utilities';
import { LibsqlError, createClient } from '@libsql/client';
import type { Client, InStatement, Row, Transaction } from '@libsql/client';
import type { z } from 'zod';

export type { Client as Database, InStatement, Row, Transaction };
export type { ResultSet } from '@libsql/client';

/** Where the database is when `TURSO_DATABASE_URL` is unset (3.4). */
export const LOCAL_DATABASE_URL = 'file:./.data/modelora.db';

export interface DatabaseOptions {
  url: string;
  /** Needed for a remote database. Never logged. */
  authToken?: string | undefined;
  /** How long one request to a remote database may take. Default `DATABASE_REQUEST_TIMEOUT_MS`. */
  requestTimeoutMs?: number;
}

/**
 * The longest one request to a remote database may take. A round trip to Turso takes about a
 * third of a second and the largest batch a few seconds: a request still open after this is hung,
 * and is ended as an outside failure (retryable) rather than holding a run until the job's own
 * timeout.
 */
export const DATABASE_REQUEST_TIMEOUT_MS = 30_000;

/** Opens a database. For a `file:` URL the parent folder is created when missing. */
export function openDatabase(options: DatabaseOptions): Client {
  if (options.url.startsWith('file:')) {
    const path = options.url.slice('file:'.length);
    if (path !== ':memory:' && path.length > 0) mkdirSync(dirname(resolve(path)), { recursive: true });
  }
  try {
    const timeoutMs = options.requestTimeoutMs ?? DATABASE_REQUEST_TIMEOUT_MS;
    return createClient({
      url: options.url,
      intMode: 'number',
      // Every request to a remote database ends by the timeout (a local file makes no requests).
      fetch: (request: Request) => fetch(request, { signal: AbortSignal.timeout(timeoutMs) }),
      ...(options.authToken === undefined ? {} : { authToken: options.authToken }),
    });
  } catch (cause) {
    // The client validates the URL when it is created. The URL may hold a secret, so it is not repeated here.
    throw new ConfigError('environment', 'TURSO_DATABASE_URL', 'is not a database URL the client accepts', { cause });
  }
}

/** SQLite result codes that mean our own statement or data is wrong, not that the database is unwell. */
const BUG_CODES = /^SQLITE_(CONSTRAINT|ERROR|MISMATCH|RANGE|MISUSE|SCHEMA|TOOBIG)/;
const RETRYABLE_CODES = /^(SQLITE_BUSY|SQLITE_LOCKED|SQLITE_IOERR|SERVER_ERROR|HRANA_|WEBSOCKET_|TIMEOUT)/;

/**
 * Converts what the database client threw into a typed error (12.1, 12.2).
 * A rejected statement is a bug of ours (`ContractError`). Anything else is the database being
 * unreachable or unwell (`ExternalError`). Errors that are already typed pass through unchanged.
 */
export function databaseError(error: unknown, doing: string): Error {
  if (error instanceof ModeloraError) return error;
  if (error instanceof LibsqlError && BUG_CODES.test(error.code)) {
    return new ContractError(`the database rejected a statement while ${doing}: ${error.message}`, { code: error.code }, { cause: error });
  }
  const code = error instanceof LibsqlError ? error.code : 'UNKNOWN';
  const message = error instanceof Error ? error.message : String(error);
  return new ExternalError('database', `the database failed while ${doing}: ${message}`, {
    retryable: !(error instanceof LibsqlError) || RETRYABLE_CODES.test(code),
    context: { code },
    cause: error,
  });
}

/** Runs database work and converts any failure with `databaseError`. */
export async function withDatabase<T>(doing: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    throw databaseError(error, doing);
  }
}

/**
 * Runs work in one write transaction: committed when the work returns, rolled back when it throws.
 * While it is open, use only the transaction, never the database itself.
 */
export async function inTransaction<T>(database: Client, doing: string, work: (transaction: Transaction) => Promise<T>): Promise<T> {
  return withDatabase(doing, async () => {
    const transaction = await database.transaction('write');
    try {
      const result = await work(transaction);
      await transaction.commit();
      return result;
    } catch (error) {
      await transaction.rollback();
      throw error;
    } finally {
      transaction.close();
    }
  });
}

// ---- Reading columns ------------------------------------------------------------------------
// A stored value of the wrong type means our own data is malformed: a bug, so a ContractError.

/** A text column. */
export function textColumn(row: Row, column: string): string {
  const value = row[column];
  if (typeof value !== 'string') throw new ContractError(`column ${column} is not text`, { column, found: typeof value });
  return value;
}

/** A text column that may be NULL. */
export function nullableTextColumn(row: Row, column: string): string | null {
  return row[column] === null ? null : textColumn(row, column);
}

/** An integer column. */
export function integerColumn(row: Row, column: string): number {
  const value = row[column];
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
    throw new ContractError(`column ${column} is not an integer`, { column, found: typeof value });
  }
  return value;
}

// ---- Migrations -----------------------------------------------------------------------------

export type Migration = { version: number; name: string; sql: string; checksum: string };

const MIGRATION_FILE = /^(\d{4})_([a-z0-9_]+)\.sql$/;

/** Line endings differ between machines; the checksum must not. */
function checksumOf(sql: string): string {
  return createHash('sha256').update(sql.replaceAll('\r\n', '\n')).digest('hex');
}

/**
 * Reads the numbered `.sql` files of a folder, in order. Numbers must start at 1 and have no gaps,
 * so two people can never add the same number without it being noticed.
 */
export function readMigrations(directory: string): Migration[] {
  let names: string[];
  try {
    names = readdirSync(directory);
  } catch (cause) {
    throw new ConfigError('migrations', '(directory)', `cannot be read at ${directory}`, { cause });
  }
  const migrations: Migration[] = [];
  for (const fileName of names.filter((name) => name.endsWith('.sql')).sort(compareText)) {
    const match = MIGRATION_FILE.exec(fileName);
    if (match === null) throw new ConfigError(`migrations/${fileName}`, '(file name)', 'must look like 0001_name.sql');
    const sql = readFileSync(join(directory, fileName), 'utf8');
    migrations.push({ version: Number(match[1]), name: match[2] ?? '', sql, checksum: checksumOf(sql) });
  }
  migrations.forEach((migration, index) => {
    if (migration.version !== index + 1) {
      throw new ConfigError(
        `migrations/${String(migration.version).padStart(4, '0')}_${migration.name}.sql`,
        '(file name)',
        `is out of sequence: expected number ${String(index + 1)}`,
      );
    }
  });
  return migrations;
}

const CREATE_MIGRATIONS_TABLE = `
  CREATE TABLE IF NOT EXISTS schema_migrations (
    version    INTEGER PRIMARY KEY,
    name       TEXT NOT NULL,
    checksum   TEXT NOT NULL,
    applied_at TEXT NOT NULL
  ) STRICT`;

export type MigrationReport = { applied: string[]; alreadyApplied: number; schemaVersion: number };

/**
 * Applies every migration that has not been applied yet, each in its own transaction together with
 * its row in `schema_migrations`, so a migration is either fully applied and recorded or not at all.
 *
 * A migration that was applied and then edited is refused: history must not be rewritten.
 */
export async function migrate(database: Client, directory: string, now: Date): Promise<MigrationReport> {
  const migrations = readMigrations(directory);
  return withDatabase('migrating', async () => {
    await database.execute(CREATE_MIGRATIONS_TABLE);
    const stored = await database.execute('SELECT version, name, checksum FROM schema_migrations ORDER BY version');
    const applied = new Map(
      stored.rows.map((row) => [integerColumn(row, 'version'), { name: textColumn(row, 'name'), checksum: textColumn(row, 'checksum') }]),
    );

    for (const [version, record] of applied) {
      const migration = migrations.find((candidate) => candidate.version === version);
      if (migration === undefined) {
        throw new ContractError('the database has a migration this code does not know', { version, name: record.name });
      }
      if (migration.checksum !== record.checksum) {
        throw new ContractError('a migration was changed after it was applied', { version, name: migration.name });
      }
    }

    const report: MigrationReport = { applied: [], alreadyApplied: applied.size, schemaVersion: applied.size };
    const pending = migrations.filter((migration) => !applied.has(migration.version));
    // One after another, in version order: each migration builds on the schema the ones before it left.
    await eachInOrder(pending, async (migration) => {
      await applyMigration(database, migration, now);
      report.applied.push(`${String(migration.version).padStart(4, '0')}_${migration.name}`);
      report.schemaVersion = migration.version;
    });
    return report;
  });
}

/** One migration and its row in `schema_migrations`, in one transaction: applied and recorded, or neither. */
async function applyMigration(database: Client, migration: Migration, now: Date): Promise<void> {
  await inTransaction(database, 'migrating', async (transaction) => {
    await transaction.executeMultiple(migration.sql);
    await transaction.execute({
      sql: 'INSERT INTO schema_migrations (version, name, checksum, applied_at) VALUES (?, ?, ?, ?)',
      args: [migration.version, migration.name, migration.checksum, now.toISOString()],
    });
  });
}

/** The number of the newest applied migration. 0 when none has been applied. */
export async function schemaVersion(database: Client): Promise<number> {
  return withDatabase('reading the schema version', async () => {
    const exists = await database.execute("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'");
    if (exists.rows.length === 0) return 0;
    const result = await database.execute('SELECT COALESCE(MAX(version), 0) AS version FROM schema_migrations');
    const [row] = result.rows;
    if (row === undefined) throw new ContractError('an aggregate query returned no row');
    return integerColumn(row, 'version');
  });
}

/** The names of every table in the database, sorted. */
export async function listTables(database: Client): Promise<string[]> {
  return withDatabase('listing tables', async () => {
    const result = await database.execute("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name");
    return result.rows.map((row) => textColumn(row, 'name'));
  });
}

// ---- Stored JSON ----------------------------------------------------------------------------

function issuesOf(error: z.ZodError): string {
  return error.issues
    .slice(0, 5)
    .map((issue) => `${issue.path.length > 0 ? issue.path.map(String).join('.') : '(root)'}: ${issue.message}`)
    .join('; ');
}

/** The value, validated against its contract. A mismatch is a bug of ours, so a `ContractError` (12.1). */
export function validated<S extends z.ZodType>(what: string, schema: S, value: unknown): z.infer<S> {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  throw new ContractError(`${what} does not match its contract: ${issuesOf(result.error)}`, { what, issues: result.error.issues.length });
}

/** JSON text parsed and validated. Malformed stored data is a bug of ours, so a `ContractError`. */
export function parseStored<S extends z.ZodType>(what: string, schema: S, text: string): z.infer<S> {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (cause) {
    throw new ContractError(`${what} is not valid JSON`, { what }, { cause });
  }
  return validated(what, schema, value);
}

/** A JSON column, parsed and validated. */
export function jsonColumn<S extends z.ZodType>(row: Row, column: string, schema: S): z.infer<S> {
  return parseStored(`column ${column}`, schema, textColumn(row, column));
}

// ---- Table names ----------------------------------------------------------------------------

/** Every table of MODELORA.md 9.3, by the name the code uses for it. */
const TABLE_KEYS = {
  events: 'events',
  ticks: 'ticks',
  checkpoints: 'checkpoints',
  feedItems: 'feed_items',
  registryEntities: 'registry_entities',
  registryAliases: 'registry_aliases',
  registryObservations: 'registry_observations',
  registryHolds: 'registry_holds',
  llmUsage: 'llm_usage',
  runs: 'runs',
  kv: 'kv',
  publishedManifest: 'published_manifest',
  publishedHours: 'published_hours',
  publishedStates: 'published_states',
  publishedDays: 'published_days',
  publishedCitizens: 'published_citizens',
  publishedRecap: 'published_recap',
  publishedHealth: 'published_health',
} as const;

export type Tables = Readonly<Record<keyof typeof TABLE_KEYS, string>>;

/** The table names of Section 9.3, as created by the migrations. */
export const TABLE_NAMES: readonly string[] = Object.values(TABLE_KEYS);

const TABLE_PREFIX = /^[a-z][a-z0-9_]{0,40}$/;

/**
 * The names of the tables to use. Production uses no prefix. The contract suites pass a prefix so
 * they can run beside the real tables of a shared database without touching them (S3.12).
 * Names are placed into SQL text, so the prefix is checked strictly.
 */
export function tables(prefix = ''): Tables {
  if (prefix !== '' && !TABLE_PREFIX.test(prefix)) throw new ContractError('a table prefix must be lowercase letters, digits and underscores', { prefix });
  return Object.fromEntries(Object.entries(TABLE_KEYS).map(([key, name]) => [key, `${prefix}${name}`])) as Tables;
}

// ---- Small flags ----------------------------------------------------------------------------

/** Anything that can run one statement: the database itself or an open transaction. */
export type Queryable = Pick<Client, 'execute'>;

/** Reads one value of the `kv` table. Null when the key is absent. */
export async function readFlag(database: Queryable, kv: string, key: string): Promise<string | null> {
  const result = await database.execute({ sql: `SELECT value FROM ${kv} WHERE key = ?`, args: [key] });
  const [row] = result.rows;
  return row === undefined ? null : textColumn(row, 'value');
}

/** The statement that sets one value of the `kv` table. */
export function writeFlag(kv: string, key: string, value: string, now: Date): InStatement {
  return {
    sql: `INSERT INTO ${kv} (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    args: [key, value, now.toISOString()],
  };
}
