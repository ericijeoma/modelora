/**
 * The viewer API as it is deployed (MODELORA.md 3.4, 14.3): it finds its database in the
 * environment, and reads it with the read-only token. The read and write token of the hourly job
 * is never looked at here, so it need not, and must not, be given to the viewer API.
 */
import { ConfigError, createLogger, type LogSink } from '@modelora/utilities';

import { createHandler, type Handler } from './handler.ts';
import { openReader, type PublishedReader, type ReaderOptions } from './reader.ts';

export type ApiEnvironment = Readonly<Record<string, string | undefined>>;

/** Where the village is kept when no remote database is named (3.4). */
export const LOCAL_DATABASE = 'file:./.data/modelora.db';

const set = (value: string | undefined): value is string => value !== undefined && value.trim() !== '';

/** Which database to read, and with what. */
export function readerOptions(environment: ApiEnvironment): ReaderOptions {
  const url = environment.TURSO_DATABASE_URL;
  if (!set(url)) return { url: LOCAL_DATABASE };
  if (url.startsWith('file:')) return { url };
  const authToken = environment.TURSO_READONLY_TOKEN;
  if (!set(authToken)) throw new ConfigError('environment', 'TURSO_READONLY_TOKEN', 'is not set: the viewer API reads the database with the read-only token');
  return { url, authToken };
}

/** A reader that opens its database at the first question, so a broken configuration is answered, not thrown at start-up. */
export function lazyReader(open: () => PublishedReader): PublishedReader {
  let opened: PublishedReader | null = null;
  const reader = (): PublishedReader => (opened ??= open());
  return {
    manifest: async () => reader().manifest(),
    day: async (date) => reader().day(date),
    hour: async (hourId) => reader().hour(hourId),
    state: async (hourId) => reader().state(hourId),
    citizen: async (id) => reader().citizen(id),
    recap: async () => reader().recap(),
    health: async () => reader().health(),
  };
}

/** The handler for an environment. Whatever is wrong with the environment is answered as 503 and logged. */
export function environmentHandler(environment: ApiEnvironment, sink?: LogSink): Handler {
  // The values are cut out of every log line, should one ever find its way into an error message.
  const scrub = [environment.TURSO_READONLY_TOKEN, environment.TURSO_DATABASE_URL].filter(set);
  const logger = createLogger({ runId: 'viewer-api', component: 'viewer-api', scrub, ...(sink === undefined ? {} : { sink }) });
  return createHandler({ reader: lazyReader(() => openReader(readerOptions(environment)).reader), logger });
}
