/**
 * The viewer API (MODELORA.md 9.4): seven read-only endpoints under `/api/v1`, as one
 * web-standard handler that routes by pathname (V-14.3b). Beside them, `POST /api/v1/contact`
 * (D-073) emails a visitor's message to the maintainer: it never touches the database.
 *
 * Cache rules: each answer names its CDN lifetime in `Cache-Control`. An hour is immutable only
 * under the address that names its current `rev`; asked for without a `rev`, or with a stale one,
 * it is given a short life so a redaction is never pinned in a cache for a year.
 */
import { API_PREFIX, CONTACT_PATH, PUBLISHED_ENDPOINTS, PublishedCitizenProfileSchema, isDateId, isHourId, type ApiError } from '@modelora/contracts/published';
import type { Logger } from '@modelora/utilities';

import type { PublishedReader, Stored } from './reader.ts';

export type Handler = (request: Request) => Promise<Response>;
/** `contact`: the contact form's route, or null when the form is not set up (no email service configured). */
export type HandlerOptions = { reader: PublishedReader; logger: Logger; contact?: ((request: Request) => Promise<Response>) | null };

const JSON_TYPE = 'application/json; charset=utf-8';
/** A missing hour is usually one that is about to be published, so its absence is not kept long. */
export const NOT_FOUND_CACHE_SECONDS = 15;
/** An hour asked for without its current `rev`. */
export const UNPINNED_CACHE_SECONDS = 60;

export function cacheControl(seconds: number, immutable = false): string {
  return immutable ? `public, max-age=${String(seconds)}, s-maxage=${String(seconds)}, immutable` : `public, max-age=0, s-maxage=${String(seconds)}`;
}

function reply(status: number, body: string, cache: string, extra: Record<string, string> = {}): Response {
  return new Response(body, { status, headers: { 'content-type': JSON_TYPE, 'cache-control': cache, 'x-content-type-options': 'nosniff', ...extra } });
}

function failure(status: number, code: ApiError['error']['code'], message: string, cache = 'no-store', extra: Record<string, string> = {}): Response {
  const body: ApiError = { error: { code, message } };
  return reply(status, JSON.stringify(body), cache, extra);
}

const notFound = (what: string): Response => failure(404, 'not_found', `${what} is not published`, cacheControl(NOT_FOUND_CACHE_SECONDS));
const badRequest = (message: string): Response => failure(400, 'bad_request', message);

/**
 * The path below `/api/v1`, as a list of its parts. Vercel may hand the function the rewritten
 * address, so a `path` query parameter is accepted in place of the pathname (V-14.3b).
 * Null when the address is not under the prefix.
 */
export function routeOf(url: URL): string[] | null {
  const given = url.searchParams.get('path');
  let path: string;
  if (url.pathname.startsWith(`${API_PREFIX}/`) || url.pathname === API_PREFIX) path = url.pathname.slice(API_PREFIX.length);
  else if (given !== null) path = given;
  else return null;
  // The parts are passed on as they are written. Every id the API knows is plain letters, digits,
  // dots and dashes, so a part that carries an escape names nothing and is answered as malformed.
  return path.split('/').filter((part) => part.length > 0);
}

const noSuchEndpoint = (): Response => failure(404, 'not_found', 'no such endpoint');

/** A stored answer kept `seconds` by the CDN, or not found when there is none. */
function storedOrNotFound(seconds: number, stored: Stored | null, what: string): Response {
  return stored === null ? notFound(what) : reply(200, stored.body, cacheControl(seconds));
}

/** An endpoint with no id after its name: `/manifest`. */
type CollectionRoute = (reader: PublishedReader) => Promise<Response>;
/** An endpoint that names one item: `/days/{date}`. */
type ItemRoute = (reader: PublishedReader, id: string, url: URL) => Promise<Response>;

const COLLECTION_ROUTES: ReadonlyMap<string, CollectionRoute> = new Map<string, CollectionRoute>([
  ['manifest', async (reader) => storedOrNotFound(PUBLISHED_ENDPOINTS.manifest.cacheSeconds, await reader.manifest(), 'the manifest')],
  ['recap', async (reader) => storedOrNotFound(PUBLISHED_ENDPOINTS.recap.cacheSeconds, await reader.recap(), 'the recap')],
  ['health', async (reader) => storedOrNotFound(PUBLISHED_ENDPOINTS.health.cacheSeconds, await reader.health(), 'the health report')],
]);

async function dayRoute(reader: PublishedReader, id: string): Promise<Response> {
  if (!isDateId(id)) return badRequest('the date must have the form YYYY-MM-DD');
  const day = await reader.day(id);
  if (day === null) return notFound(`day ${id}`);
  return reply(200, day.body, cacheControl(day.closed ? PUBLISHED_ENDPOINTS.day.closedCacheSeconds : PUBLISHED_ENDPOINTS.day.cacheSeconds));
}

async function hourRoute(reader: PublishedReader, id: string, url: URL): Promise<Response> {
  if (!isHourId(id)) return badRequest('the hour must have the form YYYY-MM-DDTHH');
  const asked = url.searchParams.get('rev');
  if (asked !== null && !/^[1-9]\d{0,8}$/.test(asked)) return badRequest('rev must be a whole number of 1 or more');
  const hour = await reader.hour(id);
  if (hour === null) return notFound(`hour ${id}`);
  const pinned = asked !== null && Number(asked) === hour.rev;
  return reply(200, hour.body, pinned ? cacheControl(PUBLISHED_ENDPOINTS.hour.cacheSeconds, true) : cacheControl(UNPINNED_CACHE_SECONDS));
}

async function stateRoute(reader: PublishedReader, id: string): Promise<Response> {
  if (!isHourId(id)) return badRequest('the hour must have the form YYYY-MM-DDTHH');
  const state = await reader.state(id);
  return state === null ? notFound(`the state of hour ${id}`) : reply(200, state.body, cacheControl(PUBLISHED_ENDPOINTS.state.cacheSeconds, true));
}

async function citizenRoute(reader: PublishedReader, id: string): Promise<Response> {
  if (!PublishedCitizenProfileSchema.shape.id.safeParse(id).success) return badRequest('that is not a citizen id');
  return storedOrNotFound(PUBLISHED_ENDPOINTS.citizen.cacheSeconds, await reader.citizen(id), 'that citizen');
}

const ITEM_ROUTES: ReadonlyMap<string, ItemRoute> = new Map<string, ItemRoute>([
  ['days', dayRoute],
  ['hours', hourRoute],
  ['states', stateRoute],
  ['citizens', citizenRoute],
]);

/** The answer to a request for `resource`, or for the item `id` in it. Undefined when no endpoint has that shape. */
function answerFor(reader: PublishedReader, url: URL, resource: string | undefined, id: string | undefined): Promise<Response> | undefined {
  if (resource === undefined) return undefined;
  if (id === undefined) return COLLECTION_ROUTES.get(resource)?.(reader);
  return ITEM_ROUTES.get(resource)?.(reader, id, url);
}

export function createHandler(options: HandlerOptions): Handler {
  const { reader, logger } = options;
  const contact = options.contact ?? null;

  async function route(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const parts = routeOf(url);
    if (parts === null) return noSuchEndpoint();
    const [resource, id, ...rest] = parts;
    if (resource === CONTACT_PATH.slice(1) && id === undefined) {
      return contact === null ? failure(503, 'unavailable', 'the contact form is not set up', 'no-store') : contact(request);
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') return failure(405, 'bad_request', 'only GET is supported', 'no-store', { allow: 'GET, HEAD' });
    if (rest.length > 0) return noSuchEndpoint();
    return (await answerFor(reader, url, resource, id)) ?? noSuchEndpoint();
  }

  return async (request) => {
    const [outcome] = await Promise.allSettled([route(request)]);
    let answer: Response;
    if (outcome.status === 'fulfilled') {
      answer = outcome.value;
    } else {
      // The visitor is told only that the data is unavailable; the cause goes to the log.
      logger.error('viewer-api.failed', { error: outcome.reason as unknown, path: new URL(request.url).pathname });
      answer = failure(503, 'unavailable', 'the village records cannot be read just now', 'no-store', { 'retry-after': '30' });
    }
    // A HEAD answer carries the headers of the GET and no body.
    return request.method === 'HEAD' ? new Response(null, { status: answer.status, headers: answer.headers }) : answer;
  };
}
