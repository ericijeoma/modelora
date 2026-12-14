/**
 * The data client (MODELORA.md 9.4, 10.5, S7.7): the only way published data enters the viewer.
 * Every answer is checked against the published contract before anything uses it, and the first
 * manifest tells the viewer how far the visitor's clock is from the server's.
 */
import {
  API_PREFIX,
  ApiErrorSchema,
  CONTACT_PATH,
  HealthSchema,
  ManifestSchema,
  PublishedCitizenProfileSchema,
  PublishedDaySchema,
  PublishedHourSchema,
  PublishedStateSchema,
  RecapSchema,
  type DateId,
  type Health,
  type HourId,
  type Manifest,
  type PublishedCitizenProfile,
  type PublishedDay,
  type PublishedHour,
  type PublishedState,
  type Recap,
  type ContactMessage,
} from '@modelora/contracts/published';

import { clockOffsetMs } from '../clock/sync.ts';

/** Why data could not be had. `not_found` is ordinary: an hour not yet published, for one. */
/** `unfounded`: the village does not exist yet, so there is no map to draw. */
export type DataFailure = 'network' | 'not_found' | 'unavailable' | 'invalid' | 'unfounded';

/** What an error status from the API means for the page. */
function failureOf(status: number): DataFailure {
  if (status === 404) return 'not_found';
  if (status === 400) return 'invalid';
  return 'unavailable';
}

export class DataError extends Error {
  override readonly name = 'DataError';
  readonly failure: DataFailure;
  readonly path: string;

  constructor(failure: DataFailure, path: string, message: string, options?: ErrorOptions) {
    super(message, options);
    this.failure = failure;
    this.path = path;
  }
}

/** What a visitor is told, in place of the village, when data cannot be shown. */
export function failureMessage(error: unknown): string {
  if (!(error instanceof DataError)) return 'Something went wrong while drawing the village.';
  switch (error.failure) {
    case 'network':
      return 'The village cannot be reached. Check your connection and try again.';
    case 'unavailable':
      return 'The village records cannot be read just now. Try again in a minute.';
    case 'invalid':
      return 'The village sent something this page does not understand. Reload the page; if it stays, the page is out of date.';
    case 'not_found':
      return 'That part of the story has not been written.';
    case 'unfounded':
      return 'The village has not been founded yet. Come back soon.';
  }
}

type Parser<T> = { safeParse: (data: unknown) => { success: true; data: T } | { success: false; error: { issues: readonly { path: PropertyKey[]; message: string }[] } } };

export type FetchLike = (input: string, init?: { signal?: AbortSignal; method?: string; headers?: Record<string, string>; body?: string }) => Promise<Response>;
export type ClientOptions = {
  fetch: FetchLike;
  /** The visitor's clock. */
  now: () => number;
  /** Where the API is. Empty for the same origin. */
  base?: string;
  timeoutMs?: number;
};

const REQUEST_TIMEOUT_MS = 15_000;
/** Hours and states are kept by address; this many of each kind. */
export const KEPT = 6;

export class DataClient {
  readonly #options: ClientOptions;
  #offsetMs: number | null = null;
  readonly #hours = new Map<string, Promise<PublishedHour>>();
  readonly #states = new Map<string, Promise<PublishedState>>();

  constructor(options: ClientOptions) {
    this.#options = options;
  }

  /**
   * Milliseconds to add to the visitor's clock to get the server's. Worked out once, from the
   * first manifest; null until then, and null for good if that answer carried no time.
   */
  get clockOffsetMs(): number | null {
    return this.#offsetMs;
  }

  async manifest(): Promise<Manifest> {
    const sentAt = this.#options.now();
    const { data, response } = await this.#get('/manifest', ManifestSchema);
    if (this.#offsetMs === null) {
      this.#offsetMs = clockOffsetMs({ dateHeader: response.headers.get('date'), ageHeader: response.headers.get('age'), sentAt, receivedAt: this.#options.now() });
    }
    return data;
  }

  async day(date: DateId): Promise<PublishedDay> {
    return (await this.#get(`/days/${date}`, PublishedDaySchema)).data;
  }

  /** An hour by its `rev`, so that a redacted hour is fetched afresh (9.4). */
  hour(hourId: HourId, rev: number | null = null): Promise<PublishedHour> {
    const query = rev === null ? '' : `?rev=${String(rev)}`;
    const path = `/hours/${hourId}${query}`;
    return this.#kept(this.#hours, path, async () => (await this.#get(path, PublishedHourSchema)).data);
  }

  state(hourId: HourId): Promise<PublishedState> {
    const path = `/states/${hourId}`;
    return this.#kept(this.#states, path, async () => (await this.#get(path, PublishedStateSchema)).data);
  }

  async citizen(id: string): Promise<PublishedCitizenProfile> {
    return (await this.#get(`/citizens/${encodeURIComponent(id)}`, PublishedCitizenProfileSchema)).data;
  }

  async recap(): Promise<Recap> {
    return (await this.#get('/recap', RecapSchema)).data;
  }

  async health(): Promise<Health> {
    return (await this.#get('/health', HealthSchema)).data;
  }

  /**
   * Sends a message of the contact form (D-073). Resolves once the server says it was sent; a
   * refusal is a `DataError` carrying the server's own words (too short, too many, not set up).
   */
  async contact(message: ContactMessage): Promise<void> {
    const address = `${this.#options.base ?? ''}${API_PREFIX}${CONTACT_PATH}`;
    const [answer] = await Promise.allSettled([
      this.#options.fetch(address, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(message),
        signal: AbortSignal.timeout(this.#options.timeoutMs ?? REQUEST_TIMEOUT_MS),
      }),
    ]);
    if (answer.status === 'rejected') throw new DataError('network', CONTACT_PATH, 'the message could not reach the village; check the connection and try again', { cause: answer.reason });
    const response = answer.value;
    if (response.ok) return;
    const [read] = await Promise.allSettled([response.json() as Promise<unknown>]);
    const told = read.status === 'fulfilled' ? ApiErrorSchema.safeParse(read.value) : null;
    throw new DataError(failureOf(response.status), CONTACT_PATH, told?.success === true ? told.data.error.message : `the message could not be sent (${String(response.status)})`);
  }

  #kept<T>(kept: Map<string, Promise<T>>, path: string, load: () => Promise<T>): Promise<T> {
    const known = kept.get(path);
    if (known !== undefined) return known;
    const loading = load();
    kept.set(path, loading);
    // A failure is not kept: the next call asks again.
    void loading.then(undefined, () => {
      kept.delete(path);
    });
    const [oldest] = kept.keys();
    if (kept.size > KEPT && oldest !== undefined) kept.delete(oldest);
    return loading;
  }

  async #get<T>(path: string, schema: Parser<T>): Promise<{ data: T; response: Response }> {
    const address = `${this.#options.base ?? ''}${API_PREFIX}${path}`;
    const [answer] = await Promise.allSettled([this.#options.fetch(address, { signal: AbortSignal.timeout(this.#options.timeoutMs ?? REQUEST_TIMEOUT_MS) })]);
    if (answer.status === 'rejected') throw new DataError('network', path, `no answer from ${path}`, { cause: answer.reason });
    const response = answer.value;
    const [read] = await Promise.allSettled([response.json() as Promise<unknown>]);

    if (!response.ok) {
      const told = read.status === 'fulfilled' ? ApiErrorSchema.safeParse(read.value) : null;
      const failure = failureOf(response.status);
      throw new DataError(failure, path, told?.success === true ? told.data.error.message : `${path} answered ${String(response.status)}`);
    }
    if (read.status === 'rejected') throw new DataError('invalid', path, `${path} did not answer with JSON`, { cause: read.reason });
    const parsed = schema.safeParse(read.value);
    if (!parsed.success) {
      const [issue] = parsed.error.issues;
      const where = issue === undefined ? '' : `: ${issue.path.map(String).join('.')} ${issue.message}`;
      throw new DataError('invalid', path, `${path} does not match the published contract${where}`);
    }
    return { data: parsed.data, response };
  }
}
