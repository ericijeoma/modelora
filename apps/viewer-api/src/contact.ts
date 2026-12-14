/**
 * The contact form's endpoint (D-073): `POST /api/v1/contact`. A visitor's message is checked and
 * emailed to the maintainer; nothing is stored, and the database is never touched.
 *
 * In order: only POST; only JSON; a body of at most `CONTACT_MAX_BYTES`; a message of the
 * published form; a robot that fills in the hidden field is told "sent" and nothing is sent; at
 * most `CONTACT_RATE.messages` messages from one address in `CONTACT_RATE.windowMs` (counted in
 * this instance of the function: a burst is held back; a determined flood needs the host's
 * firewall too). The maintainer's address and the email service's key never appear in an answer
 * or a log line.
 */
import { CONTACT_KINDS, ContactMessageSchema, type ApiError, type ContactKind, type ContactMessage, type ContactReceipt } from '@modelora/contracts/published';
import type { Logger } from '@modelora/utilities';

/** One email to the maintainer: plain text only, so nothing a visitor writes is ever read as markup. */
export type OutgoingEmail = { subject: string; text: string; replyTo: string | null };
/** What sending came to. A failure is a value: the visitor is told to try later, the reason is logged. */
export type SendOutcome = { sent: true } | { sent: false; reason: string };
export type Sender = (email: OutgoingEmail) => Promise<SendOutcome>;

export const CONTACT_MAX_BYTES = 16_384;
export const CONTACT_RATE = { messages: 3, windowMs: 10 * 60_000 } as const;

const KIND_LABELS: Readonly<Record<ContactKind, string>> = { problem: 'A problem', idea: 'An idea', other: 'A message' };

const JSON_TYPE = 'application/json; charset=utf-8';
const NO_STORE = { 'content-type': JSON_TYPE, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };

function answer(status: number, body: ApiError | ContactReceipt, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...NO_STORE, ...extra } });
}

const refuse = (status: number, code: ApiError['error']['code'], message: string, extra: Record<string, string> = {}): Response => answer(status, { error: { code, message } }, extra);

/** The address a request came from, as the host reports it. Every request without one shares a single allowance. */
export function senderOf(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? '';
  return forwarded === '' ? (request.headers.get('x-real-ip') ?? 'unknown') : forwarded;
}

/** The email a message becomes. The subject carries only the kind; everything the visitor wrote is in the body. */
export function emailOf(message: ContactMessage): OutgoingEmail {
  const from = message.name === '' ? 'someone who left no name' : message.name;
  const reply = message.email === '' ? 'No reply address was given.' : `Reply to: ${message.email}`;
  const text = [`${KIND_LABELS[message.kind]} from ${from}, through the contact form of Modelora.`, reply, '', message.message, ''].join('\n');
  return { subject: `Modelora: ${KIND_LABELS[message.kind].toLowerCase()} from a visitor`, text, replyTo: message.email === '' ? null : message.email };
}

/** JSON text as a value; undefined when it does not parse. What a visitor sends is untrusted. */
function parsedJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
}

/** How many messages each address has sent lately, within the window. */
class RateLimit {
  readonly #sent = new Map<string, number[]>();

  /** True when one more message from the address is allowed now; it is then counted. */
  take(address: string, nowMs: number): boolean {
    const recent = (this.#sent.get(address) ?? []).filter((at) => nowMs - at < CONTACT_RATE.windowMs);
    if (recent.length >= CONTACT_RATE.messages) {
      this.#sent.set(address, recent);
      return false;
    }
    this.#sent.set(address, [...recent, nowMs]);
    // Forget addresses that have gone quiet, so the map stays small.
    for (const [known, times] of this.#sent) if (times.every((at) => nowMs - at >= CONTACT_RATE.windowMs)) this.#sent.delete(known);
    return true;
  }
}

export type ContactOptions = { send: Sender; logger: Logger; now: () => number };

/** The answer to a request to `/contact`. */
export function contactRoute(options: ContactOptions): (request: Request) => Promise<Response> {
  const limit = new RateLimit();
  return async (request) => {
    if (request.method !== 'POST') return refuse(405, 'bad_request', 'send a message with POST', { allow: 'POST' });
    if (!(request.headers.get('content-type') ?? '').startsWith('application/json')) return refuse(415, 'bad_request', 'the message must be sent as JSON');
    const declared = Number(request.headers.get('content-length') ?? '0');
    if (declared > CONTACT_MAX_BYTES) return refuse(413, 'bad_request', 'the message is too long');
    const text = await request.text();
    if (new TextEncoder().encode(text).length > CONTACT_MAX_BYTES) return refuse(413, 'bad_request', 'the message is too long');
    const checked = ContactMessageSchema.safeParse(parsedJson(text));
    if (!checked.success) return refuse(400, 'bad_request', `the message needs a kind (${CONTACT_KINDS.join(', ')}) and 10 to 4,000 characters of text; a reply address, when given, must be an email address`);
    const message = checked.data;

    if (message.website !== '') {
      // A robot: told it worked, so it does not try again another way. Nothing is sent.
      options.logger.info('contact.robot');
      return answer(200, { sent: true });
    }
    if (!limit.take(senderOf(request), options.now())) {
      options.logger.warn('contact.rate_limited');
      return refuse(429, 'rate_limited', 'too many messages from here; please try again in a few minutes', { 'retry-after': String(CONTACT_RATE.windowMs / 1000) });
    }
    const outcome = await options.send(emailOf(message));
    if (!outcome.sent) {
      options.logger.error('contact.not_sent', { reason: outcome.reason });
      return refuse(503, 'unavailable', 'the message could not be sent just now; please try again later', { 'retry-after': '60' });
    }
    options.logger.info('contact.sent', { kind: message.kind });
    return answer(200, { sent: true });
  };
}
