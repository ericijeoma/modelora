/**
 * The polite, bounded GET used for every feed (MODELORA.md 6.1, 12.2): a descriptive User-Agent,
 * a timeout, a small number of retries with backoff and jitter, and every failure as an `ExternalError`.
 */
import { ExternalError, createRandom } from '@modelora/utilities';
import type { Clock } from '@modelora/utilities';

export type FetchFunction = typeof globalThis.fetch;

export type GetOptions = {
  sourceId: string;
  userAgent: string;
  timeoutSeconds: number;
  /** Extra attempts after the first. */
  maxRetries: number;
  accept: string;
};

const FIRST_BACKOFF_MS = 500;

/**
 * The wait before retry number `retriesDone + 1` of a URL: exponential backoff with "equal jitter",
 * half of the step fixed and half spread. The spread is drawn from a generator seeded by the URL and
 * the retry, so two sources failing together retry apart, and a test sees the same waits each run.
 */
export function backoffMs(url: string, retriesDone: number): number {
  const step = FIRST_BACKOFF_MS * 2 ** retriesDone;
  return Math.round(step / 2 + (step / 2) * createRandom(`backoff:${url}:${String(retriesDone)}`).next());
}
/** Bodies are read whole; nothing a feed legitimately sends is larger than this. */
const MAX_BODY_BYTES = 20 * 1024 * 1024;

function failure(sourceId: string, reason: string, retryable: boolean, cause?: unknown): ExternalError {
  return new ExternalError('feeds', `${sourceId}: ${reason}`, { retryable, context: { sourceId, reason }, ...(cause === undefined ? {} : { cause }) });
}

/** One attempt. Throws `ExternalError` marked retryable or not. */
async function attempt(fetchFunction: FetchFunction, url: string, options: GetOptions): Promise<string> {
  let response: Response;
  let text: string;
  try {
    response = await fetchFunction(url, {
      method: 'GET',
      headers: { 'user-agent': options.userAgent, accept: options.accept },
      redirect: 'follow',
      signal: AbortSignal.timeout(options.timeoutSeconds * 1000),
    });
    text = await response.text();
  } catch (cause) {
    const timedOut = cause instanceof Error && (cause.name === 'TimeoutError' || cause.name === 'AbortError');
    throw failure(options.sourceId, timedOut ? 'timeout' : 'network_error', true, cause);
  }
  if (!response.ok) {
    // 5xx and 429 may pass; any other status will be the same next time.
    throw failure(options.sourceId, `http_${String(response.status)}`, response.status >= 500 || response.status === 429);
  }
  if (text.length > MAX_BODY_BYTES) throw failure(options.sourceId, 'body_too_large', false);
  return text;
}

/**
 * GETs a URL and returns the body as text. Retries only what may pass on a second try, waiting
 * 0.5 s, then 1 s, and so on. The wait goes through the clock, so tests do not really wait.
 */
export async function politeGet(fetchFunction: FetchFunction, clock: Clock, url: string, options: GetOptions): Promise<string> {
  return attemptWithRetries(fetchFunction, clock, url, options, 0);
}

/** One attempt after `retriesDone` retries; on a failure that may pass, a wait and then the next. */
async function attemptWithRetries(fetchFunction: FetchFunction, clock: Clock, url: string, options: GetOptions, retriesDone: number): Promise<string> {
  try {
    return await attempt(fetchFunction, url, options);
  } catch (error) {
    if (!(error instanceof ExternalError) || !error.retryable || retriesDone >= options.maxRetries) throw error;
    await clock.sleep(backoffMs(url, retriesDone));
    return attemptWithRetries(fetchFunction, clock, url, options, retriesDone + 1);
  }
}

/** GETs a URL and parses the body as JSON. A body that is not JSON is an `ExternalError`. */
export async function politeGetJson(fetchFunction: FetchFunction, clock: Clock, url: string, options: Omit<GetOptions, 'accept'>): Promise<unknown> {
  const text = await politeGet(fetchFunction, clock, url, { ...options, accept: 'application/json' });
  try {
    return JSON.parse(text) as unknown;
  } catch (cause) {
    throw failure(options.sourceId, 'malformed_body', false, cause);
  }
}
